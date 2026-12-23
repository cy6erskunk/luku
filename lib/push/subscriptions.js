/**
 * Devices that get a daily push reminder. One row per browser, or per app
 * added to a Home Screen, each with its own reminder hour and timezone.
 *
 * The endpoint is a URL the server will later POST to and it comes from the
 * browser, so it is only accepted on the hosts browsers really use: otherwise
 * storing one would be a way to make this server call any address.
 */
import { createECDH } from "node:crypto";

/** Enough for anyone's devices. Dead ones are dropped when a send finds them gone. */
export const MAX_DEVICES_PER_USER = 10;

const PUSH_HOSTS = [
  "push.apple.com", // Safari and every Home Screen app on iOS
  "fcm.googleapis.com", // Chrome and most of its relatives
  "push.services.mozilla.com", // Firefox
  "notify.windows.com", // Edge
];

const MAX_ENDPOINT_LENGTH = 2048;

export function isPushEndpoint(value) {
  if (typeof value !== "string" || value.length > MAX_ENDPOINT_LENGTH) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return false;
  return PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

/** Whether the browser's public key is a point a message can be encrypted to. */
function isPublicKey(value) {
  if (typeof value !== "string") return false;
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length !== 65 || bytes[0] !== 4) return false;
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    ecdh.computeSecret(bytes); // throws for a point off the curve
    return true;
  } catch { return false; }
}

const isAuthSecret = (value) => typeof value === "string" && Buffer.from(value, "base64url").length === 16;

/** A PushSubscription's JSON as `{ endpoint, p256dh, auth }`, or null when it is not one. */
export function parseSubscription(value) {
  const { endpoint, keys } = value ?? {};
  if (!isPushEndpoint(endpoint) || !isPublicKey(keys?.p256dh) || !isAuthSecret(keys?.auth)) return null;
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/**
 * Stores a device, or brings its row up to date; the app calls this on every
 * open, so it has to be safe to repeat. Returns the row's settings, or null
 * when the reader already has MAX_DEVICES_PER_USER others.
 *
 * last_reminded_on is what decides the first reminder. The cron sends once
 * the hour has *passed*, so a device added at 15:00 for 09:00 would be
 * notified within the hour; stamping today makes the first one tomorrow's,
 * which is what the panel tells the reader. A changed hour starts over the
 * same way. An unchanged one keeps its stamp, or opening the app would earn a
 * second reminder.
 *
 * An endpoint already stored for another account moves to this one: it is the
 * same browser, and whoever is signed in there now is whose words it should
 * count.
 */
export async function saveSubscription(sql, userId, { endpoint, p256dh, auth }, { reminderHour, timezone }) {
  const rows = await sql`
    INSERT INTO push_subscriptions AS p
      (endpoint, user_id, p256dh, auth, reminder_hour, timezone, last_reminded_on)
    SELECT ${endpoint}::text, ${userId}::text, ${p256dh}::text, ${auth}::text, ${reminderHour}::int, ${timezone}::text,
           CASE WHEN EXTRACT(hour FROM NOW() AT TIME ZONE ${timezone}::text) >= ${reminderHour}::int
                THEN (NOW() AT TIME ZONE ${timezone}::text)::date END
    WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint = ${endpoint} AND user_id = ${userId})
       OR (SELECT count(*) FROM push_subscriptions WHERE user_id = ${userId}) < ${MAX_DEVICES_PER_USER}::int
    ON CONFLICT (endpoint) DO UPDATE SET
      user_id          = EXCLUDED.user_id,
      p256dh           = EXCLUDED.p256dh,
      auth             = EXCLUDED.auth,
      reminder_hour    = EXCLUDED.reminder_hour,
      timezone         = EXCLUDED.timezone,
      last_reminded_on = CASE
        WHEN p.user_id <> EXCLUDED.user_id OR p.reminder_hour <> EXCLUDED.reminder_hour
        THEN EXCLUDED.last_reminded_on
        ELSE p.last_reminded_on END
    RETURNING reminder_hour, timezone
  `;
  return rows[0] ?? null;
}

export async function getSubscription(sql, userId, endpoint) {
  const rows = await sql`
    SELECT endpoint, p256dh, auth FROM push_subscriptions
    WHERE endpoint = ${endpoint} AND user_id = ${userId}
  `;
  return rows[0] ?? null;
}

export async function deleteSubscription(sql, userId, endpoint) {
  await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint} AND user_id = ${userId}`;
}
