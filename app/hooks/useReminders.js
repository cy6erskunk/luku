import { useCallback, useEffect, useRef, useState } from "react";
import { reportClientError } from "../lib/report.js";
import {
  clearBadge, ensureSubscription, loadPushConfig, pushSupport,
  releaseDevice, sendTestPush, stopDevice, storeSubscription,
} from "../lib/push.js";

export const DEFAULT_REMINDER_HOUR = 9;

export const remindersStorageKey = (userId) => `luku_reminders:${userId}`;
export const reminderNudgeStorageKey = (userId) => `luku_reminders_nudge:${userId}`;

function readPref(userId) {
  try {
    const { hour } = JSON.parse(localStorage.getItem(remindersStorageKey(userId))) ?? {};
    return Number.isInteger(hour) ? { hour } : null;
  } catch { return null; }
}

function writePref(userId, pref) {
  try {
    const key = remindersStorageKey(userId);
    if (pref) localStorage.setItem(key, JSON.stringify(pref)); else localStorage.removeItem(key);
  } catch {
    // Storage refused. Reminders work until the next visit, which finds no
    // sign that they were wanted and stops them; the panel then says off.
  }
}

function readDismissed(userId) {
  try { return localStorage.getItem(reminderNudgeStorageKey(userId)) != null; } catch { return false; }
}

/**
 * Daily push reminders on this device.
 *
 * `status` is one of:
 *   idle          not looked at yet
 *   checking      asking the browser and the server
 *   unconfigured  this deployment has no push key
 *   unsupported   this browser has no push
 *   install       iOS in a browser tab: the app has to be on the Home Screen
 *   denied        notifications are blocked for Luku
 *   off / on
 *   error         the check failed, so none of the above is known
 *
 * That reminders are on is remembered here, per account and per device, and
 * the subscription and the server's row are made to follow it on every visit
 * (`check`). Browsers drop subscriptions of their own accord, and a reminder
 * that never comes looks exactly like a day with nothing due, so the visit is
 * what repairs it. It also keeps the timezone current for a reader who
 * travels.
 *
 * Every action rejects when it fails, for the panel that asked to tell.
 */
export function useReminders(userId) {
  const [status, setStatus] = useState("idle");
  const [hour, setHourState] = useState(() => readPref(userId)?.hour ?? DEFAULT_REMINDER_HOUR);
  const [nudgeDismissed, setNudgeDismissed] = useState(() => readDismissed(userId));
  const configRef = useRef(null);

  // One at a time, in the order asked for: a check that began before the hour
  // was changed would otherwise store the old hour after the new one.
  const queueRef = useRef(Promise.resolve());
  const enqueue = useCallback((task) => {
    const run = queueRef.current.then(task);
    // A fork, not suppression: the caller still gets the rejection from `run`.
    queueRef.current = run.catch(() => {});
    return run;
  }, []);

  const getConfig = useCallback(async () => {
    if (!configRef.current?.configured) configRef.current = await loadPushConfig();
    return configRef.current;
  }, []);

  const check = useCallback(() => enqueue(async () => {
    const support = pushSupport();
    if (support === "unsupported") { setStatus("unsupported"); return; }
    setStatus((s) => (s === "idle" || s === "error" ? "checking" : s));
    try {
      const config = await getConfig();
      if (!config.configured) { setStatus("unconfigured"); return; }
      if (support === "install") { setStatus("install"); return; }
      if (Notification.permission === "denied") { setStatus("denied"); return; }
      const pref = readPref(userId);
      if (!pref || Notification.permission !== "granted") { setStatus("off"); return; }
      await storeSubscription(await ensureSubscription(config.publicKey), pref.hour);
      setStatus("on");
    } catch (e) {
      reportClientError("check reminders", e);
      setStatus("error");
    }
  }), [enqueue, getConfig, userId]);

  // A reader who has them on is checked. For anyone else a subscription still
  // here is not theirs: the reader before them lost their session rather than
  // signing out. It is stopped, or its count would go on arriving with no
  // way to turn it off. With none here, which is the usual case, this costs
  // no request.
  useEffect(() => {
    if (readPref(userId)) check();
    else enqueue(async () => {
      try { if (!readPref(userId)) await stopDevice(); } catch (e) { reportClientError("stop stray reminders", e); }
    });
  }, [check, enqueue, userId]);

  /**
   * Asks for permission and turns reminders on. Call it straight from the tap:
   * Safari shows its question only while the tap is being handled, so nothing
   * may be awaited before it. Resolves false when the reader said no.
   */
  const turnOn = async (atHour) => {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setStatus(permission === "denied" ? "denied" : "off");
      return false;
    }
    return enqueue(async () => {
      const config = await getConfig();
      await storeSubscription(await ensureSubscription(config.publicKey), atHour);
      writePref(userId, { hour: atHour });
      setHourState(atHour);
      setStatus("on");
      return true;
    });
  };

  const changeHour = (atHour) => {
    const previous = hour;
    setHourState(atHour);
    return enqueue(async () => {
      try {
        const config = await getConfig();
        await storeSubscription(await ensureSubscription(config.publicKey), atHour);
        writePref(userId, { hour: atHour });
      } catch (e) {
        setHourState(previous);
        throw e;
      }
    });
  };

  const dismissNudge = () => {
    setNudgeDismissed(true);
    try { localStorage.setItem(reminderNudgeStorageKey(userId), "1"); } catch {
      // Storage refused: it stays away for this visit and is offered again
      // on another.
    }
  };

  const turnOff = () => enqueue(async () => {
    await stopDevice();
    writePref(userId, null);
    clearBadge();
    // Someone who has just turned them off should not be asked to turn them on.
    dismissNudge();
    setStatus("off");
  });

  /**
   * Sends a test notification. A device the push service has forgotten is
   * subscribed again and tried once more, which is the repair a reader
   * pressing this because nothing arrives is after.
   */
  const sendTest = () => enqueue(async () => {
    const { publicKey } = await getConfig();
    const subscription = await ensureSubscription(publicKey);
    try {
      await sendTestPush(subscription.endpoint);
    } catch (e) {
      if (e.status !== 410 && e.status !== 404) throw e;
      const renewed = await ensureSubscription(publicKey, { renew: true });
      await storeSubscription(renewed, hour);
      await sendTestPush(renewed.endpoint);
    }
  });

  /** The preference is kept, so signing back in brings the reminders back. */
  const release = () => releaseDevice(() => enqueue(stopDevice));

  return { status, hour, check, turnOn, turnOff, changeHour, sendTest, release, nudgeDismissed, dismissNudge };
}

/**
 * Keeps the number on the app's icon at `count` while reminders are on, so
 * reviewing takes it down rather than leaving it where the reminder put it.
 * `count` is null while it is not known.
 */
export function useAppBadge(on, count) {
  useEffect(() => {
    if (!on || count == null) return;
    // Without badges, or with them turned off in Settings, there is nothing
    // to show and nothing lost.
    if (count > 0) navigator.setAppBadge?.(count).catch(() => {});
    else navigator.clearAppBadge?.().catch(() => {});
  }, [on, count]);
}
