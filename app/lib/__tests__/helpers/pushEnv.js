import { vi } from "vitest";

/** A real key's shape: 65 bytes, base64url. */
export const PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString("base64url");
export const OTHER_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 9)]).toString("base64url");

/**
 * Stand-in for the browser's push APIs, which jsdom has none of: permission,
 * one service worker registration and the subscription it holds.
 */
export function fakePush({ permission = "granted", answer = "granted", subscribedWith = null } = {}) {
  let made = 0;
  const env = { subscription: null, unsubscribed: [], badge: vi.fn(async () => {}), clearBadge: vi.fn(async () => {}) };
  const create = (key) => {
    const endpoint = `https://web.push.apple.com/${++made}`;
    env.subscription = {
      endpoint,
      options: { applicationServerKey: new Uint8Array(key).buffer },
      toJSON: () => ({ endpoint, keys: { p256dh: "k", auth: "a" } }),
      unsubscribe: vi.fn(async () => { env.unsubscribed.push(endpoint); env.subscription = null; return true; }),
    };
    return env.subscription;
  };
  if (subscribedWith) create(Buffer.from(subscribedWith, "base64url"));

  env.pushManager = {
    getSubscription: vi.fn(async () => env.subscription),
    subscribe: vi.fn(async ({ applicationServerKey }) => create(applicationServerKey)),
  };
  const registration = { pushManager: env.pushManager };
  const worker = new EventTarget();
  Object.assign(worker, {
    register: vi.fn(async () => registration),
    getRegistration: vi.fn(async () => registration),
    ready: Promise.resolve(registration),
  });
  env.worker = worker;
  env.Notification = { permission, requestPermission: vi.fn(async () => (env.Notification.permission = answer)) };

  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", env.Notification);
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: worker });
  Object.defineProperty(navigator, "setAppBadge", { configurable: true, value: env.badge });
  Object.defineProperty(navigator, "clearAppBadge", { configurable: true, value: env.clearBadge });
  return env;
}

/** Undoes what fakePush and fakeDevice put on navigator; the globals go with vi.unstubAllGlobals(). */
export function clearPush() {
  for (const key of ["serviceWorker", "setAppBadge", "clearAppBadge", "userAgent", "standalone", "platform", "maxTouchPoints"]) delete navigator[key];
}

export const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";

export function fakeDevice(props) {
  for (const [key, value] of Object.entries(props)) Object.defineProperty(navigator, key, { configurable: true, value });
}
