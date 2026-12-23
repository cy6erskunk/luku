import { reportClientError } from "./report.js";

/**
 * The browser's side of push reminders: what this device can do, its
 * subscription, and the calls that store it. The state built on top is
 * app/hooks/useReminders.js.
 */

/** How long signing out waits for this device's reminders to be stopped. */
export const RELEASE_TIMEOUT_MS = 3000;

export function isIos() {
  if (typeof navigator === "undefined") return false;
  // An iPad calls itself a Mac; no Mac has a touch screen.
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Whether this is the installed app rather than a browser tab. */
export function isInstalledApp() {
  if (typeof window === "undefined") return false;
  return navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
}

/**
 * "ready", "install" (iOS in a browser tab: push exists only for an app on the
 * Home Screen) or "unsupported".
 */
export function pushSupport() {
  if (typeof window === "undefined") return "unsupported";
  if (isIos() && !isInstalledApp()) return "install";
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window ? "ready" : "unsupported";
}

const bytesOf = (base64url) =>
  Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function sameKey(buffer, key) {
  // A browser that does not say which key it subscribed with gets the benefit
  // of the doubt; the test button still finds a dead subscription out.
  if (!buffer) return true;
  const bytes = new Uint8Array(buffer);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

/** The subscription this device already has, or null. Registers nothing. */
export async function currentSubscription() {
  const registration = await navigator.serviceWorker?.getRegistration("/");
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

/**
 * This device's subscription, made if there is none. One made with another
 * key, from before the deployment's was changed, is replaced: nothing can be
 * sent to it any more. `renew` replaces it regardless.
 */
export async function ensureSubscription(publicKey, { renew = false } = {}) {
  await navigator.serviceWorker.register("/sw.js");
  // Subscribing needs an active worker, which a first registration is not yet.
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytesOf(publicKey);
  const existing = await pushManager.getSubscription();
  if (existing) {
    if (!renew && sameKey(existing.options?.applicationServerKey, key)) return existing;
    await existing.unsubscribe();
  }
  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

async function call(url, method, body, what) {
  const res = await fetch(url, {
    method,
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw Object.assign(new Error(`Failed to ${what} (${res.status})`), { status: res.status });
  return res.json();
}

export const loadPushConfig = () => call("/api/push", "GET", null, "load reminder settings");

export const storeSubscription = (subscription, reminderHour) =>
  call("/api/push", "POST", {
    subscription: subscription.toJSON(),
    reminderHour,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }, "save reminder settings");

export const removeSubscription = (endpoint) => call("/api/push", "DELETE", { endpoint }, "turn off reminders");

export const sendTestPush = (endpoint) => call("/api/push/test", "POST", { endpoint }, "send a test notification");

/**
 * Stops this device's reminders. Either half is enough on its own: with no
 * subscription nothing can be delivered, and with no row nothing is sent. So
 * it fails only when both did.
 */
export async function stopDevice() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const [local, remote] = await Promise.allSettled([subscription.unsubscribe(), removeSubscription(subscription.endpoint)]);
  if (remote.status === "rejected") reportClientError("remove push subscription", remote.reason);
  if (remote.status === "rejected" && local.value !== true) throw remote.reason;
}

export function clearBadge() {
  // Nobody needs to hear: a number left on the icon goes with the next one.
  navigator.clearAppBadge?.().catch(() => {});
}

/**
 * For signing out, on every screen that offers it: this device must not go on
 * showing one reader's count to whoever has it next. Never holds up or fails
 * the sign-out. `stop` lets a caller with requests of its own out put this
 * after them.
 */
export async function releaseDevice(stop = stopDevice) {
  const stopped = stop().then(clearBadge).catch((e) => reportClientError("release reminders", e));
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS))]);
}
