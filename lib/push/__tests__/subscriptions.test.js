import { describe, expect, it } from "vitest";
import { createECDH, randomBytes } from "node:crypto";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";
import { deleteSubscription, getSubscription, isPushEndpoint, parseSubscription, saveSubscription } from "../subscriptions.js";

const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const keys = { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
const endpoint = "https://web.push.apple.com/abc";

describe("isPushEndpoint", () => {
  it.each([
    endpoint,
    "https://fcm.googleapis.com/fcm/send/abc:def",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("accepts %s", (url) => expect(isPushEndpoint(url)).toBe(true));

  // Whatever is stored here, the server will POST to.
  it.each([
    "http://web.push.apple.com/abc",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/x",
    "https://evil.example/web.push.apple.com",
    "https://notpush.apple.com.evil.example/x",
    "https://evilpush.apple.com/x",
    "https://web.push.apple.com:8443/x",
    "https://web.push.apple.com@evil.example/x",
    "https://user:pw@web.push.apple.com/x",
    `${endpoint}${"a".repeat(3000)}`,
    "not a url", "", null, undefined, 7, {},
  ])("refuses %s", (url) => expect(isPushEndpoint(url)).toBe(false));
});

describe("parseSubscription", () => {
  it("takes the three fields a browser's subscription carries", () => {
    expect(parseSubscription({ endpoint, expirationTime: null, keys })).toEqual({ endpoint, ...keys });
  });

  it.each([
    ["no subscription", null],
    ["no keys", { endpoint }],
    ["a short auth secret", { endpoint, keys: { ...keys, auth: "abcd" } }],
    ["a public key of the wrong length", { endpoint, keys: { ...keys, p256dh: "BAAA" } }],
    ["a point that is not on the curve", { endpoint, keys: { ...keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") } }],
    ["a host no browser uses", { endpoint: "https://evil.example/x", keys }],
  ])("refuses %s", (_, value) => expect(parseSubscription(value)).toBeNull());
});

// What the statements do was run against a real Postgres; these hold the
// parts whose loss would not show up as an error.
describe("the stored device", () => {
  it("is saved for the reader, capped, and stamped only when the hour or the account changes", async () => {
    const sql = fakeSql([[{ reminder_hour: 9, timezone: "Europe/Helsinki" }]]);
    const saved = await saveSubscription(sql, "u1", { endpoint, ...keys }, { reminderHour: 9, timezone: "Europe/Helsinki" });
    expect(saved).toEqual({ reminder_hour: 9, timezone: "Europe/Helsinki" });
    const { text } = sql.calls[0];
    expect(text).toContain("ON CONFLICT (endpoint) DO UPDATE");
    expect(text).toContain("p.user_id <> EXCLUDED.user_id OR p.reminder_hour <> EXCLUDED.reminder_hour");
    expect(text).toContain("SELECT count(*) FROM push_subscriptions WHERE user_id");
  });

  it("answers null when the reader is at the cap", async () => {
    expect(await saveSubscription(fakeSql([[]]), "u1", { endpoint, ...keys }, { reminderHour: 9, timezone: "UTC" })).toBeNull();
  });

  it("is only read or deleted by its own reader", async () => {
    const sql = fakeSql([[], []]);
    await getSubscription(sql, "u1", endpoint);
    await deleteSubscription(sql, "u1", endpoint);
    for (const call of sql.calls) {
      expect(call.text).toMatch(/WHERE endpoint = \$1 AND user_id = \$2/);
      expect(call.values).toEqual([endpoint, "u1"]);
    }
  });
});
