import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ config: {}, sendPush: vi.fn() }));
vi.mock("../webpush.js", () => ({ pushConfig: () => mocks.config, sendPush: mocks.sendPush }));

const { findDueDevices, reminderMessage, sendPushReminders } = await import("../reminders.js");

const device = (over = {}) => ({
  endpoint: "https://web.push.apple.com/one", user_id: "u1", p256dh: "k", auth: "a",
  last_reminded_on: "2026-08-12", due_count: 3, ...over,
});
const CLAIMED = [{ endpoint: "x" }];

beforeEach(() => { mocks.config = {}; mocks.sendPush.mockReset().mockResolvedValue({ ok: true }); });

describe("reminderMessage", () => {
  it("counts, and opens the review", () => {
    expect(reminderMessage(1)).toMatchObject({ title: "1 word is due", body: "Tap to review it.", badge: 1, url: "/?review=due" });
    expect(reminderMessage(4)).toMatchObject({ title: "4 words are due", body: "Tap to review them.", badge: 4 });
  });
});

describe("findDueDevices", () => {
  it("catches up on an hour already passed, once per local day", async () => {
    const sql = fakeSql([[]]);
    await findDueDevices(sql);
    expect(sql.calls[0].text).toContain("EXTRACT(hour FROM NOW() AT TIME ZONE p.timezone) >= p.reminder_hour");
    expect(sql.calls[0].text).toContain("p.last_reminded_on < (NOW() AT TIME ZONE p.timezone)::date");
  });
});

describe("sendPushReminders", () => {
  it("asks the database nothing on a deployment without push", async () => {
    mocks.config = null;
    const sql = fakeSql();
    expect(await sendPushReminders(sql)).toBeNull();
    expect(sql.calls).toHaveLength(0);
  });

  it("claims the day, then sends", async () => {
    const sql = fakeSql([[device()], CLAIMED]);
    mocks.sendPush.mockImplementation(async () => { expect(sql.calls).toHaveLength(2); return { ok: true }; });
    expect(await sendPushReminders(sql)).toMatchObject({ considered: 1, sent: 1 });
    expect(sql.calls[1].text).toContain("SET last_reminded_on = (NOW() AT TIME ZONE timezone)::date");
    expect(mocks.sendPush.mock.calls[0][2]).toEqual(reminderMessage(3));
  });

  it("sends nothing to a device another run claimed", async () => {
    expect(await sendPushReminders(fakeSql([[device()], []]))).toMatchObject({ raced: 1, sent: 0 });
    expect(mocks.sendPush).not.toHaveBeenCalled();
  });

  it("leaves the day unclaimed when nothing is due, so a later hour can still remind", async () => {
    const sql = fakeSql([[device({ due_count: 0 })]]);
    expect(await sendPushReminders(sql)).toMatchObject({ skipped: 1 });
    expect(sql.calls).toHaveLength(1);
  });

  it("forgets a device that is gone, without calling it a failure", async () => {
    mocks.sendPush.mockResolvedValue({ ok: false, gone: true, status: 410, reason: "" });
    const onFailure = vi.fn();
    const sql = fakeSql([[device()], CLAIMED, []]);
    expect(await sendPushReminders(sql, { onFailure })).toMatchObject({ gone: 1, failed: 0 });
    expect(sql.calls[2].text).toMatch(/^DELETE FROM push_subscriptions/);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("hands the day back after a refusal, and reports it without the endpoint", async () => {
    mocks.sendPush.mockResolvedValue({ ok: false, gone: false, status: 403, reason: "BadJwtToken" });
    const onFailure = vi.fn();
    const sql = fakeSql([[device()], CLAIMED, []]);
    expect(await sendPushReminders(sql, { onFailure })).toMatchObject({ failed: 1 });
    expect(sql.calls[2].values).toEqual(["2026-08-12", device().endpoint, "u1"]);
    expect(onFailure.mock.calls[0][0].message).toBe("Push refused by web.push.apple.com: 403 BadJwtToken");
  });

  it("keeps the claim when there was no answer, and carries on with the next device", async () => {
    mocks.sendPush.mockRejectedValueOnce(new TypeError("fetch failed"));
    const sql = fakeSql([[device(), device({ endpoint: "https://web.push.apple.com/two" })], CLAIMED, CLAIMED]);
    expect(await sendPushReminders(sql)).toMatchObject({ considered: 2, failed: 1, sent: 1 });
    expect(sql.calls).toHaveLength(3); // select and two claims, no release
  });
});
