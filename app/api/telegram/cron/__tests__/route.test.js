import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import vercelConfig from "../../../../../vercel.json";

const mocks = vi.hoisted(() => ({ result: null, throwWith: null, runs: 0, push: null, deferred: [] }));

vi.mock("@/lib/db", () => ({ getDb: () => "sql" }));
vi.mock("@/lib/telegram/reminders", () => ({
  sendReminders: () => {
    mocks.runs += 1;
    if (mocks.throwWith) return Promise.reject(mocks.throwWith);
    return Promise.resolve(mocks.result);
  },
}));
vi.mock("@/lib/push/reminders", () => ({ sendPushReminders: (...args) => mocks.push(...args) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureCheckIn: vi.fn(), flush: vi.fn() }));
vi.mock("next/server", () => ({ after: (task) => mocks.deferred.push(task) }));

const { POST } = await import("../route.js");
const Sentry = await import("@sentry/nextjs");

const SECRET = "cron-s3cret";
const OLD_SECRET = "val-town-s3cret";

const makeRequest = (auth, extra = {}) => ({
  headers: { get: (name) => ({ authorization: auth, ...extra })[name] ?? null },
});

/** A run as Vercel Schedules sends it. */
const scheduledRequest = () => makeRequest(`Bearer ${SECRET}`, { "x-vercel-cron-schedule": "0 * * * *" });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("TELEGRAM_CRON_SECRET", OLD_SECRET);
  mocks.result = { considered: 2, sent: 1, skipped: 1, blocked: 0, failed: 0 };
  mocks.throwWith = null;
  mocks.runs = 0;
  mocks.deferred = [];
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
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("TELEGRAM_CRON_SECRET", "");
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(401);
    expect((await POST(makeRequest("Bearer "))).status).toBe(401);
    expect((await POST(makeRequest("Bearer undefined"))).status).toBe(401);
    expect(mocks.runs).toBe(0);
  });

  it("still accepts the secret the Val Town val sends", async () => {
    expect((await POST(makeRequest(`Bearer ${OLD_SECRET}`))).status).toBe(200);
    expect(mocks.runs).toBe(1);
  });

  it("accepts either secret when only that one is configured", async () => {
    vi.stubEnv("TELEGRAM_CRON_SECRET", "");
    expect((await POST(makeRequest(`Bearer ${SECRET}`))).status).toBe(200);
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("TELEGRAM_CRON_SECRET", OLD_SECRET);
    expect((await POST(makeRequest(`Bearer ${OLD_SECRET}`))).status).toBe(200);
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

describe("the Sentry cron monitor", () => {
  const statuses = () => Sentry.captureCheckIn.mock.calls.map(([checkIn]) => checkIn.status);

  it("hears that a scheduled run succeeded", async () => {
    await POST(scheduledRequest());
    expect(statuses()).toEqual(["ok"]);
  });

  it("hears once that a scheduled run failed, even when both passes did", async () => {
    mocks.throwWith = new Error("telegram pass broke");
    mocks.push = vi.fn().mockRejectedValue(new Error("push pass broke"));
    await POST(scheduledRequest());
    expect(statuses()).toEqual(["error"]);
  });

  it("is sent before the function can be frozen, whichever way the run went", async () => {
    await POST(scheduledRequest());
    mocks.throwWith = new Error("telegram pass broke");
    await POST(scheduledRequest());
    expect(mocks.deferred).toHaveLength(2);
    await Promise.all(mocks.deferred.map((task) => task()));
    expect(Sentry.flush).toHaveBeenCalledTimes(2);
  });

  it("does not count a run from another scheduler", async () => {
    await POST(makeRequest(`Bearer ${OLD_SECRET}`));
    expect(mocks.runs).toBe(1);
    expect(statuses()).toEqual([]);
  });

  it("does not count a refused run, so a wrong secret shows as a missed one", async () => {
    await POST(makeRequest("Bearer nope", { "x-vercel-cron-schedule": "0 * * * *" }));
    expect(statuses()).toEqual([]);
  });

  it("expects runs on the schedule vercel.json sets, for the path this route is at", async () => {
    await POST(scheduledRequest());
    const [, monitor] = Sentry.captureCheckIn.mock.calls[0];
    const { reminders } = vercelConfig.schedules;
    expect(monitor.schedule.value).toBe(reminders.schedule);
    expect(reminders.path).toBe("/api/telegram/cron");
  });
});
