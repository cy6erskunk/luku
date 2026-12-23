/*
 * Luku's service worker. It shows push reminders and opens the app when one
 * is tapped, and nothing else: no fetch handler and no cache, so it can never
 * serve a stale app.
 *
 * Served as is, outside the bundle, so it imports nothing. The message it
 * reads is built in lib/push/reminders.js.
 */

// A new version replaces the old one straight away: there is no cached state
// for two versions to disagree about.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Unreadable. Something still has to be shown: Safari withdraws the
    // permission from a site whose push shows nothing.
  }
  const { title = "Luku", body = "Words are waiting for review.", tag = "luku", url = "/", badge } = message;

  event.waitUntil(Promise.all([
    self.registration.showNotification(title, {
      body,
      tag,
      // Without this a reminder replacing yesterday's, still in the tray,
      // would arrive with no sound and no banner.
      renotify: true,
      lang: "en",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      data: { url },
    }),
    // Not everywhere has icon badges, and iOS lets the reader turn them off.
    // The notification above is what matters.
    Number.isInteger(badge) && self.navigator.setAppBadge
      ? self.navigator.setAppBadge(badge).catch(() => {})
      : undefined,
  ]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data?.url ?? "/"));
});

/**
 * Brings the app forward if it is already running, and starts it otherwise.
 * A running app is told rather than navigated: loading the URL into it would
 * throw away the page the reader had scanned (app/hooks/useReviewRequest.js
 * decides what to do instead).
 */
async function openApp(path) {
  const url = new URL(path, self.location.origin);
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const app = windows.find((client) => new URL(client.url).pathname === "/");
  if (app) {
    try {
      await app.focus();
      if (url.searchParams.get("review") === "due") app.postMessage({ type: "luku:review-due" });
      return;
    } catch {
      // The window went away, or may not be focused: start a new one.
    }
  }
  await self.clients.openWindow(url.href);
}
