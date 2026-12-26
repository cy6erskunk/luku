// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { IPHONE, clearPush, fakeDevice } from "../../lib/__tests__/helpers/pushEnv.js";

vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
const { default: RemindersPanel, nextReminderDay } = await import("../RemindersPanel.jsx");
const { default: ReminderNudge } = await import("../ReminderNudge.jsx");

const make = (over = {}) => ({
  status: "off", hour: 9, check: vi.fn(), turnOn: vi.fn(async () => true), turnOff: vi.fn(async () => {}),
  changeHour: vi.fn(async () => {}), sendTest: vi.fn(async () => {}), nudgeDismissed: false, dismissNudge: vi.fn(), ...over,
});
const show = (over, props = {}) => {
  const reminders = make(over);
  const all = { reminders, onClose: vi.fn(), onLost: vi.fn(), ...props };
  return { reminders, ...all, ...render(<RemindersPanel {...all} />) };
};
const button = (name) => screen.getByRole("button", { name });

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => { cleanup(); clearPush(); vi.restoreAllMocks(); });

describe("RemindersPanel", () => {
  it("walks an iPhone reader through adding the app", () => {
    show({ status: "install" });
    const steps = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toContain("Share");
    expect(steps[1]).toContain("Add to Home Screen");
    expect(screen.queryByRole("button", { name: "Turn on reminders" })).toBeNull();
  });

  it("points a blocked iPhone reader to Settings, and looks again on their return", () => {
    fakeDevice({ userAgent: IPHONE, standalone: true });
    const { reminders } = show({ status: "denied" });
    expect(screen.getByText("Allow Notifications")).toBeTruthy();
    expect(reminders.check).toHaveBeenCalledTimes(1);
    fireEvent(document, new Event("visibilitychange"));
    expect(reminders.check).toHaveBeenCalledTimes(2);
  });

  it("turns on at the hour chosen", async () => {
    const { reminders } = show();
    fireEvent.change(screen.getByLabelText("Remind me at"), { target: { value: "20" } });
    await act(async () => fireEvent.click(button("Turn on reminders")));
    expect(reminders.turnOn).toHaveBeenCalledWith(20);
  });

  it("says reminders are still off when the question was waved away", async () => {
    show({ turnOn: vi.fn(async () => false) });
    await act(async () => fireEvent.click(button("Turn on reminders")));
    expect(screen.getByRole("status").textContent).toContain("still off");
  });

  it.each([
    ["Send a test", "sendTest", "Couldn't send a test notification."],
    ["Turn off", "turnOff", "Couldn't confirm reminders were turned off."],
  ])("tells a failure of %s inside the dialog", async (name, action, message) => {
    const { onLost } = show({ status: "on", [action]: vi.fn().mockRejectedValue(new Error("x")) });
    await act(async () => fireEvent.click(button(name)));
    expect(screen.getByRole("alert").textContent).toContain(message);
    expect(onLost).not.toHaveBeenCalled();
    expect(button(name).disabled).toBe(false);
  });

  it("hands on a failure that arrives after it was closed", async () => {
    let fail;
    const { onLost, unmount } = show({ status: "on", changeHour: () => new Promise((_, reject) => { fail = reject; }) });
    fireEvent.change(screen.getByLabelText("Remind me at"), { target: { value: "20" } });
    unmount();
    await act(async () => fail(new Error("x")));
    expect(onLost).toHaveBeenCalledWith("Couldn't confirm the new reminder time.");
  });

  it("keeps focus in the dialog when the button pressed goes away", async () => {
    const { rerender, reminders, onClose } = show();
    button("Turn on reminders").focus();
    rerender(<RemindersPanel reminders={{ ...reminders, status: "on" }} onClose={onClose} />);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("promises today only for an hour still to come", () => {
    const now = new Date(2026, 0, 1, 9, 30);
    expect(nextReminderDay(10, now)).toBe("today");
    expect(nextReminderDay(9, now)).toBe("tomorrow");
  });
});

describe("ReminderNudge", () => {
  const nudge = (over) => { const reminders = make(over); const onOpen = vi.fn(); render(<ReminderNudge reminders={reminders} onOpen={onOpen} />); return { reminders, onOpen }; };

  it("offers reminders to a reader without them, and can be declined", () => {
    const { reminders, onOpen } = nudge();
    fireEvent.click(button("Set up"));
    expect(onOpen).toHaveBeenCalled();
    fireEvent.click(button("Not now"));
    expect(reminders.dismissNudge).toHaveBeenCalled();
  });

  it.each(["idle", "checking", "on", "denied", "unsupported", "unconfigured", "error"])("is not there when %s", (status) => {
    nudge({ status });
    expect(screen.queryByRole("region", { name: "Reminders" })).toBeNull();
  });

  it("neither shows nor checks once declined", () => {
    const { reminders } = nudge({ status: "idle", nudgeDismissed: true });
    expect(reminders.check).not.toHaveBeenCalled();
  });
});
