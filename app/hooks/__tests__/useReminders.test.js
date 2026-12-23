// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { IPHONE, PUBLIC_KEY, clearPush, fakeDevice, fakePush } from "../../lib/__tests__/helpers/pushEnv.js";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
const { remindersStorageKey, reminderNudgeStorageKey, useAppBadge, useReminders } = await import("../useReminders.js");

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** `answers` maps "METHOD /path" to a reply, or to a function making one. */
function mockApi(answers = {}) {
  const all = {
    "GET /api/push": reply({ configured: true, publicKey: PUBLIC_KEY }),
    "POST /api/push": reply({}), "DELETE /api/push": reply({ ok: true }), "POST /api/push/test": reply({ ok: true }),
    ...answers,
  };
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, { method = "GET", body } = {}) => {
    calls.push({ what: `${method} ${url}`, body: body && JSON.parse(body) });
    const answer = all[`${method} ${url}`];
    return typeof answer === "function" ? answer() : answer;
  }));
  return { calls, of: (what) => calls.filter((c) => c.what === what) };
}

const remember = (hour, user = "u1") => localStorage.setItem(remindersStorageKey(user), JSON.stringify({ hour }));
const start = async () => {
  const view = renderHook(() => useReminders("u1"));
  await act(() => view.result.current.check());
  return view;
};

beforeEach(() => { localStorage.clear(); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); clearPush(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("useReminders on opening the app", () => {
  it("costs no request for a reader who never turned them on", async () => {
    fakePush();
    const { calls } = mockApi();
    const { result } = renderHook(() => useReminders("u1"));
    await act(async () => {});
    expect(calls).toHaveLength(0);
    expect(result.current.status).toBe("idle");
  });

  it("restores a subscription the browser dropped, at the hour remembered", async () => {
    const env = fakePush();
    remember(21);
    const api = mockApi();
    const { result } = renderHook(() => useReminders("u1"));
    await waitFor(() => expect(result.current.status).toBe("on"));
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(api.of("POST /api/push")[0].body).toMatchObject({ reminderHour: 21, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  });

  it("stops reminders left here by a reader whose session ended without a sign-out", async () => {
    const env = fakePush({ subscribedWith: PUBLIC_KEY });
    remember(21, "someone-else");
    const api = mockApi();
    const { result } = renderHook(() => useReminders("u1"));
    await waitFor(() => expect(env.unsubscribed).toHaveLength(1));
    expect(api.of("POST /api/push")).toHaveLength(0);
    expect(result.current.status).toBe("idle");
    // Theirs again when they are back.
    expect(localStorage.getItem(remindersStorageKey("someone-else"))).not.toBeNull();
  });
});

describe("check", () => {
  it.each([
    ["unconfigured", {}, {}, { "GET /api/push": reply({ configured: false }) }],
    ["denied", { permission: "denied" }, {}, {}],
    ["off", { permission: "default" }, {}, {}],
    ["install", {}, { userAgent: IPHONE }, {}],
    ["error", {}, {}, { "GET /api/push": reply(null, 500) }],
  ])("finds %s", async (status, push, device, answers) => {
    fakePush(push);
    fakeDevice(device);
    mockApi(answers);
    expect((await start()).result.current.status).toBe(status);
  });
});

describe("turning on", () => {
  it("asks for permission before anything is awaited, or Safari would not show the question", async () => {
    const env = fakePush({ permission: "default" });
    const { result } = await (mockApi(), start());
    act(() => { result.current.turnOn(8); expect(env.Notification.requestPermission).toHaveBeenCalledTimes(1); });
    await waitFor(() => expect(result.current.status).toBe("on"));
    expect(result.current.hour).toBe(8);
    expect(JSON.parse(localStorage.getItem(remindersStorageKey("u1")))).toEqual({ hour: 8 });
  });

  it("stores nothing when the reader says no", async () => {
    fakePush({ permission: "default", answer: "denied" });
    const api = mockApi();
    const { result } = await start();
    await act(async () => { expect(await result.current.turnOn(8)).toBe(false); });
    expect(result.current.status).toBe("denied");
    expect(api.of("POST /api/push")).toHaveLength(0);
  });

  it("stays off, and is not remembered as on, when the server refuses", async () => {
    fakePush({ permission: "default" });
    mockApi({ "POST /api/push": reply({}, 500) });
    const { result } = await start();
    await act(async () => { await expect(result.current.turnOn(8)).rejects.toMatchObject({ status: 500 }); });
    expect(result.current.status).toBe("off");
    expect(localStorage.getItem(remindersStorageKey("u1"))).toBeNull();
  });
});

describe("once on", () => {
  const on = async (answers, push = {}) => {
    const env = fakePush({ subscribedWith: PUBLIC_KEY, ...push });
    remember(9);
    const api = mockApi(answers);
    const view = await start();
    expect(view.result.current.status).toBe("on");
    return { env, api, ...view };
  };

  it("puts the old hour back when the new one is refused", async () => {
    let fail = false;
    const { result } = await on({ "POST /api/push": () => reply({}, fail ? 500 : 200) });
    fail = true;
    await act(async () => { await expect(result.current.changeHour(20)).rejects.toThrow(); });
    expect(result.current.hour).toBe(9);
    expect(JSON.parse(localStorage.getItem(remindersStorageKey("u1")))).toEqual({ hour: 9 });
  });

  it("stores the new hour last, even when a check was already under way", async () => {
    const { result, api } = await on();
    await act(async () => { result.current.check(); await result.current.changeHour(20); });
    expect(api.of("POST /api/push").at(-1).body.reminderHour).toBe(20);
  });

  it("turns off on both sides, clears the badge, and does not offer itself again", async () => {
    const { env, api, result } = await on();
    await act(() => result.current.turnOff());
    expect(result.current.status).toBe("off");
    expect(env.unsubscribed).toHaveLength(1);
    expect(api.of("DELETE /api/push")[0].body).toEqual({ endpoint: env.unsubscribed[0] });
    expect(env.clearBadge).toHaveBeenCalled();
    expect(localStorage.getItem(reminderNudgeStorageKey("u1"))).not.toBeNull();
    expect(localStorage.getItem(remindersStorageKey("u1"))).toBeNull();
  });

  it("is off when the server could not be told, since the browser no longer listens", async () => {
    const { result } = await on({ "DELETE /api/push": reply({}, 500) });
    await act(() => result.current.turnOff());
    expect(result.current.status).toBe("off");
  });

  it("stays on, and says so, when neither side could be stopped", async () => {
    const { env, result } = await on({ "DELETE /api/push": reply({}, 500) });
    env.subscription.unsubscribe = async () => false;
    await act(async () => { await expect(result.current.turnOff()).rejects.toThrow(); });
    expect(result.current.status).toBe("on");
  });

  it("repairs a device the push service has forgotten when testing it", async () => {
    let tests = 0;
    const { env, api, result } = await on({ "POST /api/push/test": () => (++tests === 1 ? reply({}, 410) : reply({ ok: true })) });
    await act(() => result.current.sendTest());
    const [first, second] = api.of("POST /api/push/test").map((c) => c.body.endpoint);
    expect(second).not.toBe(first);
    expect(second).toBe(env.subscription.endpoint);
    expect(api.of("POST /api/push").at(-1).body.subscription.endpoint).toBe(second);
  });

  it("signing out stops this device but remembers the choice for next time", async () => {
    const { env, result } = await on();
    await act(() => result.current.release());
    expect(env.unsubscribed).toHaveLength(1);
    expect(localStorage.getItem(remindersStorageKey("u1"))).not.toBeNull();
  });

  it("does not hold up a sign-out for a server that never answers", async () => {
    const { result } = await on({ "DELETE /api/push": () => new Promise(() => {}) });
    vi.useFakeTimers();
    const released = vi.fn();
    result.current.release().then(released);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(released).toHaveBeenCalled();
  });
});

describe("useAppBadge", () => {
  it("follows the count while on, and leaves the icon alone until it is known", () => {
    const env = fakePush();
    const { rerender } = renderHook(({ on, n }) => useAppBadge(on, n), { initialProps: { on: false, n: 3 } });
    rerender({ on: true, n: null });
    expect(env.badge).not.toHaveBeenCalled();
    expect(env.clearBadge).not.toHaveBeenCalled();
    rerender({ on: true, n: 3 });
    expect(env.badge).toHaveBeenLastCalledWith(3);
    rerender({ on: true, n: 0 });
    expect(env.clearBadge).toHaveBeenCalledTimes(1);
  });
});
