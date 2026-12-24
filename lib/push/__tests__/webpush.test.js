import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPublicKey, createECDH, randomBytes, verify } from "node:crypto";
import { MAX_PAYLOAD_BYTES, encryptPayload, pushConfig, sendPush, vapidHeader } from "../webpush.js";

const KEY = randomBytes(32).toString("base64");

function device(endpoint = "https://web.push.apple.com/abc") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

beforeEach(() => {
  vi.stubEnv("VAPID_PRIVATE_KEY", KEY);
  vi.stubEnv("APP_URL", "https://luku.example");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("pushConfig", () => {
  it("is off, quietly, without a key", () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(pushConfig()).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("derives the public key browsers subscribe with", () => {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(KEY, "base64"));
    expect(pushConfig().publicKey).toBe(ecdh.getPublicKey().toString("base64url"));
  });

  it("names the variable and not its value when the key is malformed", () => {
    const hex = randomBytes(32).toString("hex"); // the other habit: -hex
    vi.stubEnv("VAPID_PRIVATE_KEY", hex);
    expect(pushConfig()).toBeNull();
    const logged = console.error.mock.calls.flat().join(" ");
    expect(logged).toContain("VAPID_PRIVATE_KEY");
    expect(logged).not.toContain(hex);
  });

  it("falls back to Vercel's production URL, and stays off with no https URL at all", () => {
    vi.stubEnv("APP_URL", "http://localhost:3000");
    expect(pushConfig()).toBeNull();
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "luku.vercel.app");
    expect(pushConfig().subject).toBe("https://luku.vercel.app");
  });
});

describe("encryptPayload", () => {
  it("reproduces the worked example in RFC 8291", () => {
    const body = encryptPayload("When I grow up, I want to be a watermelon", {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    }, {
      salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
      senderKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"),
    });
    expect(body.toString("base64url")).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  });

  it("never reuses a salt or a sender key", () => {
    const to = device();
    const [a, b] = [encryptPayload("x", to), encryptPayload("x", to)];
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false);
  });

  it("fits the largest payload in the 4096 bytes a push service must take", () => {
    expect(encryptPayload("x".repeat(MAX_PAYLOAD_BYTES), device())).toHaveLength(4096);
  });
});

describe("vapidHeader", () => {
  const NOW = Date.UTC(2026, 0, 1);
  const parse = (header) => {
    const [, token, k] = /^vapid t=(.+), k=(.+)$/.exec(header);
    const [head, claims, signature] = token.split(".");
    return { signed: `${head}.${claims}`, claims: JSON.parse(Buffer.from(claims, "base64url")), signature, k, token };
  };

  it("signs a token for the push service's own origin with the advertised key", () => {
    const config = pushConfig();
    const { signed, claims, signature, k } = parse(vapidHeader(config, "https://web.push.apple.com/abc", NOW));
    expect(claims).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://luku.example" });
    // Apple refuses anything dated over a day ahead.
    expect(claims.exp - NOW / 1000).toBeLessThanOrEqual(24 * 3600);

    const raw = Buffer.from(k, "base64url");
    const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(signed), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("keeps a token for hours, then makes a new one before it runs out", () => {
    const config = pushConfig();
    const at = (hours) => parse(vapidHeader(config, "https://fcm.googleapis.com/x", NOW + hours * 3600e3)).token;
    const first = at(0);
    expect(at(2)).toBe(first);
    expect(at(7)).not.toBe(first);
  });
});

describe("sendPush", () => {
  const answer = (status, body = "") => {
    const fetchMock = vi.fn(async () => new Response(body, { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("posts an encrypted body to the device's endpoint, and follows no redirect", async () => {
    const fetchMock = answer(201);
    const to = device();
    expect(await sendPush(pushConfig(), to, { title: "secret words" }, { ttl: 60, topic: "t" })).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(to.endpoint);
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({ TTL: "60", Topic: "t", "Content-Encoding": "aes128gcm" });
    expect(init.body.includes("secret words")).toBe(false);
  });

  it.each([404, 410])("reports a %i as a device that is gone", async (status) => {
    answer(status);
    expect(await sendPush(pushConfig(), device(), {})).toMatchObject({ ok: false, gone: true });
  });

  it("reports any other refusal with the service's reason", async () => {
    answer(403, '{"reason":"BadJwtToken"}');
    expect(await sendPush(pushConfig(), device(), {})).toEqual({ ok: false, gone: false, status: 403, reason: '{"reason":"BadJwtToken"}' });
  });

  it("rejects when there was no answer, since the message may have arrived", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(sendPush(pushConfig(), device(), {})).rejects.toThrow("fetch failed");
  });
});
