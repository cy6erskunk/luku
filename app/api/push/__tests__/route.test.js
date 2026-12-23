import { beforeEach, describe, expect, it, vi } from "vitest";
import { createECDH, randomBytes } from "node:crypto";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ user: null, sql: null, config: null }));
vi.mock("@/lib/auth/server", () => ({ getAuth: () => ({ getSession: async () => ({ data: mocks.user ? { user: mocks.user } : null }) }) }));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));
vi.mock("@/lib/push/webpush", () => ({ pushConfig: () => mocks.config }));

const { GET, POST, DELETE } = await import("../route.js");

const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const endpoint = "https://web.push.apple.com/abc";
const subscription = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
const valid = { subscription, reminderHour: 21, timezone: "Europe/Helsinki" };
const req = (body) => ({ json: async () => body });

beforeEach(() => {
  mocks.user = { id: "u1" };
  mocks.config = { publicKey: "PUB", signingKey: "SECRET", subject: "https://x" };
  mocks.sql = fakeSql([[{ reminder_hour: 21, timezone: "Europe/Helsinki" }]]);
});

it.each([["GET", GET], ["POST", POST], ["DELETE", DELETE]])("%s needs a session, and touches nothing without one", async (_, handler) => {
  mocks.user = null;
  expect((await handler(req(valid))).status).toBe(401);
  expect(mocks.sql.calls).toHaveLength(0);
});

describe("GET /api/push", () => {
  it("hands out the public key and nothing else of the configuration", async () => {
    expect(await (await GET()).json()).toEqual({ configured: true, publicKey: "PUB" });
  });
  it("says when push is not configured", async () => {
    mocks.config = null;
    expect(await (await GET()).json()).toEqual({ configured: false });
  });
});

describe("POST /api/push", () => {
  it("stores the device for the session's user, whatever the body claims", async () => {
    const res = await POST(req({ ...valid, user_id: "someone-else", userId: "someone-else" }));
    expect(await res.json()).toEqual({ reminderHour: 21, timezone: "Europe/Helsinki" });
    expect(mocks.sql.calls[0].values).toContain("u1");
    expect(mocks.sql.calls[0].values).not.toContain("someone-else");
  });

  it.each([
    ["no body", undefined],
    ["a foreign endpoint", { ...valid, subscription: { ...subscription, endpoint: "https://evil.example/x" } }],
    ["an hour out of range", { ...valid, reminderHour: 24 }],
    ["an hour as text", { ...valid, reminderHour: "9" }],
    ["an unknown timezone", { ...valid, timezone: "Mars/Base" }],
    ["a bare offset", { ...valid, timezone: "+03:00" }],
  ])("refuses %s without a query", async (_, body) => {
    expect((await POST(req(body))).status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("answers 400 for a timezone only Node knows", async () => {
    mocks.sql = fakeSql([Object.assign(new Error("time zone not recognized"), { code: "22023" })]);
    expect((await POST(req(valid))).status).toBe(400);
  });

  it("answers 409 at the device cap and 503 without a key", async () => {
    mocks.sql = fakeSql([[]]);
    expect((await POST(req(valid))).status).toBe(409);
    mocks.config = null;
    expect((await POST(req(valid))).status).toBe(503);
  });
});

describe("DELETE /api/push", () => {
  it("removes the reader's own device, and calls one already gone a success", async () => {
    mocks.sql = fakeSql([[]]);
    expect((await DELETE(req({ endpoint }))).status).toBe(200);
    expect(mocks.sql.calls[0].values).toEqual([endpoint, "u1"]);
  });
  it("refuses a body with no endpoint", async () => {
    expect((await DELETE(req({}))).status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });
});
