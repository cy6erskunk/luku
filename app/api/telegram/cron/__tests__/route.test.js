import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({ result: null, throwWith: null, runs: 0, push: null }));

vi.mock("@/lib/db", () => ({ getDb: () => "sql" }));
vi.mock("@/lib/telegram/reminders", () => ({
  sendReminders: () => {
    mocks.runs += 1;
    if (mocks.throwWith) return Promise.reject(mocks.throwWith);
    return Promise.resolve(mocks.result);
  },
}));
vi.mock("@/lib/push/reminders", () => ({ sendPushReminders: (...args) => mocks.push(...args) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const { POST } = await import("../route.js");
const Sentry = await import("@sentry/nextjs");

const SECRET = "cron-s3cret";

const makeRequest = (auth) => ({
  headers: { get: (name) => (name === "authorization" ? auth ?? null : null) },
});

beforeEach(() => {
  vi.stubEnv("TELEGRAM_CRON_SECRET", SECRET);
  mocks.result = { considered: 2, sent: 1, skipped: 1, blocked: 0, failed: 0 };
  mocks.throwWith = null;
  mocks.runs = 0;
  mocks.push = vi.fn().mockResolvedValue({ considered: 1, sent: 1 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("POST /api/telegram/cron", () => {
  it("rejects a request with no Authorization header", async () => {
    expect((await POST(makeRequest(undefined))).status).toBe(401);
    expect(mocks.runs).toBe(0);
  });

  it("rejects a wrong bearer token", async () => {
    expect((await POST(makeRequest("Bearer nope"))).status).toBe(401);
    expect(mocks.runs).toBe(0);
  });

  it("rejects a token that only shares a prefix", async () => {
    expect((await POST(makeRequest(`Bearer ${SECRET.slice(0, -1)}`))).status).toBe(401);
  });

  it("rejects a correct token sent without the Bearer scheme", async () => {
    expect((await POST(makeRequest(SECRET))).status).toBe(401);
  });

  it("refuses everything when no cron secret is configured", async () => {
    vi.stubEnv("TELEGRAM_CRON_SECRET", "");
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(401);
    expect(mocks.runs).toBe(0);
  });

  it("runs the reminder pass and reports what it did", async () => {
    const res = await POST(makeRequest(`Bearer ${SECRET}`));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ considered: 2, sent: 1, skipped: 1, blocked: 0, failed: 0, push: { considered: 1, sent: 1 } });
    expect(mocks.runs).toBe(1);
  });

  it("returns 500 and reports to Sentry when the run throws", async () => {
    mocks.throwWith = new Error("database unreachable");

    const res = await POST(makeRequest(`Bearer ${SECRET}`));

    expect(res.status).toBe(500);
    expect(Sentry.captureException).toHaveBeenCalledWith(mocks.throwWith);
  });

  it("sends push reminders even when the Telegram pass fails, and still answers 500", async () => {
    mocks.throwWith = new Error("telegram pass broke");
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(500);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("answers 500 when only the push pass fails, with Telegram's sent", async () => {
    const error = new Error('relation "push_subscriptions" does not exist');
    mocks.push = vi.fn().mockRejectedValue(error);
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(500);
    expect(mocks.runs).toBe(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });

  it("reports a refused push without failing the run", async () => {
    const refusal = new Error("Push refused");
    mocks.push = vi.fn(async (_sql, { onFailure }) => { onFailure(refusal); return { failed: 1 }; });
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(200);
    expect(Sentry.captureException).toHaveBeenCalledWith(refusal);
  });
});
