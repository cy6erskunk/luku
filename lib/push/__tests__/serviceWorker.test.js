import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reminderMessage } from "../reminders.js";

const source = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");

let handlers, self;
beforeEach(() => {
  handlers = {};
  self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    location: { origin: "https://luku.example" },
    registration: { showNotification: vi.fn(async () => {}) },
    navigator: { setAppBadge: vi.fn(async () => {}) },
    clients: { matchAll: vi.fn(async () => []), openWindow: vi.fn(async () => {}) },
  };
  runInNewContext(source, { self, URL });
});

async function fire(type, event) {
  let done;
  handlers[type]({ ...event, waitUntil: (p) => { done = p; } });
  await done;
}
const push = (json) => fire("push", { data: { json } });
const tap = (url) => fire("notificationclick", { notification: { close: vi.fn(), data: { url } } });
const client = (path, over = {}) => ({ url: `https://luku.example${path}`, focus: vi.fn(async () => {}), postMessage: vi.fn(), ...over });

describe("a push", () => {
  it("shows the reminder the server built, and badges the icon", async () => {
    await push(() => reminderMessage(4));
    const [title, options] = self.registration.showNotification.mock.calls[0];
    expect(title).toBe("4 words are due");
    expect(options).toMatchObject({ body: "Tap to review them.", tag: "luku-due", renotify: true, data: { url: "/?review=due" } });
    expect(self.navigator.setAppBadge).toHaveBeenCalledWith(4);
  });

  it("shows something even when it cannot be read, or Safari withdraws permission", async () => {
    await push(() => { throw new SyntaxError("not JSON"); });
    expect(self.registration.showNotification).toHaveBeenCalledTimes(1);
  });

  it("still shows where icon badges are missing or refused", async () => {
    self.navigator.setAppBadge = vi.fn().mockRejectedValue(new Error("no"));
    await push(() => reminderMessage(1));
    delete self.navigator.setAppBadge;
    await push(() => reminderMessage(1));
    expect(self.registration.showNotification).toHaveBeenCalledTimes(2);
  });
});

describe("a tap", () => {
  it("starts the app at the review when it is not running", async () => {
    await tap("/?review=due");
    expect(self.clients.openWindow).toHaveBeenCalledWith("https://luku.example/?review=due");
  });

  it("brings a running app forward and tells it, without reloading it", async () => {
    const consent = client("/oauth/consent");
    const app = client("/");
    self.clients.matchAll.mockResolvedValue([consent, app]);
    await tap("/?review=due");
    expect(app.focus).toHaveBeenCalled();
    expect(app.postMessage).toHaveBeenCalledWith({ type: "luku:review-due" });
    expect(consent.focus).not.toHaveBeenCalled();
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("starts a review only for a reminder, not for the test notification", async () => {
    const app = client("/");
    self.clients.matchAll.mockResolvedValue([app]);
    await tap("/");
    expect(app.postMessage).not.toHaveBeenCalled();
  });

  it("opens a new window when the running one cannot be focused", async () => {
    self.clients.matchAll.mockResolvedValue([client("/", { focus: vi.fn().mockRejectedValue(new Error("gone")) })]);
    await tap("/?review=due");
    expect(self.clients.openWindow).toHaveBeenCalledTimes(1);
  });
});
