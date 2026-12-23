import { beforeEach, expect, it, vi } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ user: null, sql: null, config: {}, sendPush: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ getAuth: () => ({ getSession: async () => ({ data: mocks.user ? { user: mocks.user } : null }) }) }));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));
vi.mock("@/lib/push/webpush", () => ({ pushConfig: () => mocks.config, sendPush: mocks.sendPush }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const { POST } = await import("../route.js");
const Sentry = await import("@sentry/nextjs");

const endpoint = "https://web.push.apple.com/abc";
const row = { endpoint, p256dh: "k", auth: "a" };
const post = (body = { endpoint }) => POST({ json: async () => body });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: "u1" };
  mocks.config = {};
  mocks.sql = fakeSql([[row]]);
  mocks.sendPush.mockResolvedValue({ ok: true });
});

it("needs a session", async () => {
  mocks.user = null;
  expect((await post()).status).toBe(401);
  expect(mocks.sql.calls).toHaveLength(0);
});

it("sends to the reader's own device", async () => {
  expect((await post()).status).toBe(200);
  expect(mocks.sql.calls[0].values).toEqual([endpoint, "u1"]);
  expect(mocks.sendPush.mock.calls[0][1]).toEqual(row);
});

it("sends nothing to a device that is not the reader's", async () => {
  mocks.sql = fakeSql([[]]);
  expect((await post()).status).toBe(404);
  expect(mocks.sendPush).not.toHaveBeenCalled();
});

it("forgets a device that is gone and says so", async () => {
  mocks.sendPush.mockResolvedValue({ ok: false, gone: true, status: 410, reason: "" });
  expect((await post()).status).toBe(410);
  expect(mocks.sql.calls[1].text).toMatch(/^DELETE/);
});

it.each([
  ["a refusal", () => mocks.sendPush.mockResolvedValue({ ok: false, gone: false, status: 403, reason: "BadJwtToken" })],
  ["no answer", () => mocks.sendPush.mockRejectedValue(new TypeError("fetch failed"))],
])("answers 502 and reports %s", async (_, arrange) => {
  arrange();
  expect((await post()).status).toBe(502);
  expect(Sentry.captureException).toHaveBeenCalledTimes(1);
});
