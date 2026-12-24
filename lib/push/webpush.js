/**
 * Sending one Web Push message: RFC 8291 payload encryption, the RFC 8292
 * VAPID header that says who is sending, and the POST itself.
 *
 * Hand-rolled on node:crypto rather than taken from the `web-push` package:
 * what is left once GCM keys, legacy encodings and proxies are dropped is the
 * two functions below, and RFC 8291's own worked example is a test for them.
 *
 * VAPID_PRIVATE_KEY is the only secret. The public key browsers subscribe
 * with is derived from it, so the two cannot be configured out of step.
 * Changing it orphans every existing subscription: a push service accepts a
 * message only from the key the browser subscribed with. The app subscribes
 * again by itself the next time it is opened (app/lib/push.js).
 */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

const CURVE = "prime256v1";
const b64url = (value) => Buffer.from(value).toString("base64url");

/** Record size announced in the header; one record carries the whole message. */
const RECORD_SIZE = 4096;
/** Push services must accept 4096 bytes in all: 86 of header, 16 of tag, 1 of padding. */
export const MAX_PAYLOAD_BYTES = RECORD_SIZE - 86 - 16 - 1;

/** Apple refuses a token dated more than a day ahead. */
const JWT_LIFETIME_S = 12 * 60 * 60;
/** Apple also asks that a token not be remade more than hourly, so one is kept until this is left. */
const JWT_REFRESH_S = 6 * 60 * 60;

/** A push service that never answers must not hold up everyone after it. */
const TIMEOUT_MS = 10_000;

/**
 * The contact the VAPID token names. Apple refuses a subject that is not a
 * real URL, and http://localhost:3000 is no way to reach anyone.
 */
function contactUrl() {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return [process.env.APP_URL, vercel && `https://${vercel}`]
    .map((url) => (url ?? "").trim())
    .find((url) => /^https:\/\/\S+$/.test(url)) ?? null;
}

/**
 * `{ publicKey, signingKey, subject }`, or null when push is not configured.
 * Any 32 random bytes are a P-256 private key, short of a one-in-four-billion
 * miss, so `openssl rand -base64 32` makes one.
 */
export function pushConfig() {
  const secret = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  if (!secret) return null;
  const subject = contactUrl();
  if (!subject) {
    console.error("[push] VAPID_PRIVATE_KEY is set but APP_URL is not an https URL, so push stays off");
    return null;
  }

  // Buffer reads base64 and base64url alike.
  const d = Buffer.from(secret, "base64");
  const ecdh = createECDH(CURVE);
  try {
    if (d.length !== 32) throw new Error("wrong length");
    ecdh.setPrivateKey(d);
  } catch {
    // The variable's name and never its value. The cause adds nothing: the
    // only thing to do about any of them is to generate another key.
    console.error("[push] VAPID_PRIVATE_KEY is not a 32-byte base64 key, so push stays off");
    return null;
  }

  const pub = ecdh.getPublicKey();
  const signingKey = createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", d: b64url(d), x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) },
  });
  return { publicKey: b64url(pub), signingKey, subject };
}

const jwtCache = new Map();

/** The Authorization header for one push service, reused while it is fresh. */
export function vapidHeader(config, endpoint, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const cacheKey = `${config.publicKey} ${config.subject} ${aud}`;
  const nowS = Math.floor(now / 1000);

  let entry = jwtCache.get(cacheKey);
  if (!entry || entry.exp - nowS < JWT_REFRESH_S) {
    const exp = nowS + JWT_LIFETIME_S;
    const unsigned = `${b64url(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${b64url(JSON.stringify({ aud, exp, sub: config.subject }))}`;
    // JOSE wants the bare r||s pair, not the DER node signs with by default.
    const signature = sign("sha256", Buffer.from(unsigned), { key: config.signingKey, dsaEncoding: "ieee-p1363" });
    entry = { exp, token: `${unsigned}.${b64url(signature)}` };
    jwtCache.set(cacheKey, entry);
  }
  return `vapid t=${entry.token}, k=${config.publicKey}`;
}

/**
 * Encrypts a payload so only the subscribed browser can read it (RFC 8291,
 * aes128gcm). `salt` and `senderKey` are for the RFC's test vector; a real
 * message must never reuse either.
 */
export function encryptPayload(payload, { p256dh, auth }, { salt = randomBytes(16), senderKey } = {}) {
  const receiver = Buffer.from(p256dh, "base64url");
  const ecdh = createECDH(CURVE);
  if (senderKey) ecdh.setPrivateKey(senderKey); else ecdh.generateKeys();
  const sender = ecdh.getPublicKey();

  const info = (label, ...rest) => Buffer.concat([Buffer.from(`${label}\0`), ...rest]);
  const derive = (secret, saltBytes, infoBytes, length) => Buffer.from(hkdfSync("sha256", secret, saltBytes, infoBytes, length));

  const ikm = derive(ecdh.computeSecret(receiver), Buffer.from(auth, "base64url"), info("WebPush: info", receiver, sender), 32);
  const key = derive(ikm, salt, info("Content-Encoding: aes128gcm"), 16);
  const nonce = derive(ikm, salt, info("Content-Encoding: nonce"), 12);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  return Buffer.concat([
    salt, recordSize, Buffer.from([sender.length]), sender,
    // 0x02 marks the last record; nothing pads it.
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/**
 * Sends `message` (an object the service worker reads as JSON) to one device.
 *
 * Resolves `{ ok: true }`, or `{ ok: false, gone, status, reason }` when the
 * push service answered with a refusal — the message was definitely not
 * delivered. Rejects when there was no answer, and then it may have been.
 *
 * `ttl` is how long the service keeps trying a phone that is off. `topic`
 * makes a newer undelivered message replace an older one.
 */
export async function sendPush(config, subscription, message, { ttl, topic } = {}) {
  const body = encryptPayload(JSON.stringify(message), subscription);
  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidHeader(config, subscription.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl ?? 0),
      Urgency: "normal",
      ...(topic ? { Topic: topic } : {}),
    },
    body,
    // The host was checked when the subscription was stored; a redirect would
    // go somewhere that never was.
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return { ok: true };

  // The status is the answer; the body only helps whoever reads the report.
  const reason = (await res.text().catch(() => "")).slice(0, 200);
  return { ok: false, gone: res.status === 404 || res.status === 410, status: res.status, reason };
}
