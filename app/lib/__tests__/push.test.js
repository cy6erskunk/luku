// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureSubscription, isIos, pushSupport } from "../push.js";
import { IPHONE, OTHER_KEY, PUBLIC_KEY, clearPush, fakeDevice, fakePush } from "./helpers/pushEnv.js";

afterEach(() => { clearPush(); vi.unstubAllGlobals(); });

describe("pushSupport", () => {
  it("asks an iPhone in a browser tab to install first, though Safari has no push there at all", () => {
    fakeDevice({ userAgent: IPHONE });
    expect(pushSupport()).toBe("install");
  });
  it("is ready in the app on an iPhone's Home Screen", () => {
    fakePush();
    fakeDevice({ userAgent: IPHONE, standalone: true });
    expect(pushSupport()).toBe("ready");
  });
  it("is unsupported in a Home Screen app on an iOS too old for push", () => {
    fakeDevice({ userAgent: IPHONE, standalone: true });
    expect(pushSupport()).toBe("unsupported");
  });
  it("needs no install elsewhere", () => {
    fakePush();
    expect(pushSupport()).toBe("ready");
  });
  it("tells an iPad from the Mac it says it is", () => {
    fakeDevice({ platform: "MacIntel", maxTouchPoints: 5 });
    expect(isIos()).toBe(true);
    fakeDevice({ maxTouchPoints: 0 });
    expect(isIos()).toBe(false);
  });
});

describe("ensureSubscription", () => {
  it("subscribes with the deployment's key, promising visible notifications", async () => {
    const env = fakePush();
    await ensureSubscription(PUBLIC_KEY);
    const options = env.pushManager.subscribe.mock.calls[0][0];
    expect(options.userVisibleOnly).toBe(true);
    expect(Buffer.from(options.applicationServerKey).toString("base64url")).toBe(PUBLIC_KEY);
  });
  it("keeps a subscription made with the same key", async () => {
    const env = fakePush({ subscribedWith: PUBLIC_KEY });
    expect(await ensureSubscription(PUBLIC_KEY)).toBe(env.subscription);
    expect(env.pushManager.subscribe).not.toHaveBeenCalled();
  });
  it("replaces one made with a key the deployment no longer has", async () => {
    const env = fakePush({ subscribedWith: OTHER_KEY });
    const { endpoint } = await ensureSubscription(PUBLIC_KEY);
    expect(env.unsubscribed).toHaveLength(1);
    expect(endpoint).not.toBe(env.unsubscribed[0]);
  });
});
