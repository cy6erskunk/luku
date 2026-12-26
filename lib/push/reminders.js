/**
 * Daily push reminders, sent by the same hourly cron as the Telegram ones and
 * on the same rules (lib/telegram/reminders.js explains each): chosen in the
 * device's own timezone, claimed before sending, released only when the push
 * service definitely refused.
 */
import { plural } from "../shared/plural.js";
import { pushConfig, sendPush } from "./webpush.js";

/** A phone that is off gets the reminder when it wakes, but not on the next day. */
const REMINDER_TTL_S = 12 * 60 * 60;
const REMINDER_TOPIC = "due-reminder";

/**
 * What public/sw.js shows. No words from the list: this appears on a lock
 * screen. `badge` is the number on the app's icon.
 */
export function reminderMessage(count) {
  return {
    title: `${count} ${plural(count, "word is", "words are")} due`,
    body: `Tap to review ${plural(count, "it", "them")}.`,
    tag: REMINDER_TOPIC,
    url: "/?review=due",
    badge: count,
  };
}

export const TEST_MESSAGE = {
  title: "Reminders are working",
  body: "This is how Luku will tell you words are due.",
  tag: "test-reminder",
  url: "/",
};

/** Every device whose reminder hour has passed today and that has not had one yet. */
export async function findDueDevices(sql) {
  return sql`
    SELECT p.endpoint, p.user_id, p.p256dh, p.auth, p.last_reminded_on,
           (SELECT count(*)::int FROM words w
            WHERE w.user_id = p.user_id AND w.next_review_at <= NOW()) AS due_count
    FROM push_subscriptions p
    WHERE EXTRACT(hour FROM NOW() AT TIME ZONE p.timezone) >= p.reminder_hour
      AND (p.last_reminded_on IS NULL
           OR p.last_reminded_on < (NOW() AT TIME ZONE p.timezone)::date)
  `;
}

/**
 * Stamps today's date only if nobody else has. Zero rows means another run
 * got there first, or the device was turned off or moved to another account
 * since it was selected.
 */
async function claimDevice(sql, { endpoint, user_id }) {
  const rows = await sql`
    UPDATE push_subscriptions
    SET last_reminded_on = (NOW() AT TIME ZONE timezone)::date
    WHERE endpoint = ${endpoint} AND user_id = ${user_id}
      AND (last_reminded_on IS NULL
           OR last_reminded_on < (NOW() AT TIME ZONE timezone)::date)
    RETURNING endpoint
  `;
  return rows.length > 0;
}

async function releaseDevice(sql, { endpoint, user_id, last_reminded_on }) {
  await sql`
    UPDATE push_subscriptions SET last_reminded_on = ${last_reminded_on ?? null}
    WHERE endpoint = ${endpoint} AND user_id = ${user_id}
  `;
}

/** Forgets a device its push service no longer knows: the app was deleted, or permission withdrawn. */
export async function dropDeadDevice(sql, endpoint) {
  await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`;
}

/**
 * Sends one reminder per eligible device. Returns null when push is not
 * configured, without asking the database: a deployment that does not use it
 * may never have made the table.
 *
 * `onFailure` hears about each send that failed for a reason other than the
 * device being gone. Refusals are otherwise invisible — a push service that
 * turns this server away looks just like a day with nothing due.
 */
export async function sendPushReminders(sql, { onFailure = () => {} } = {}) {
  const config = pushConfig();
  if (!config) return null;

  const devices = await findDueDevices(sql);
  const result = { considered: devices.length, sent: 0, skipped: 0, raced: 0, gone: 0, failed: 0 };

  for (const device of devices) {
    // Nothing due: leave the day unclaimed so a later hour can still remind.
    if (!device.due_count) { result.skipped += 1; continue; }
    if (!(await claimDevice(sql, device))) { result.raced += 1; continue; }

    let outcome;
    try {
      outcome = await sendPush(config, device, reminderMessage(device.due_count), { ttl: REMINDER_TTL_S, topic: REMINDER_TOPIC });
    } catch (e) {
      // No answer, so it may have been delivered: keep the claim. A missed
      // reminder beats a duplicate one.
      result.failed += 1;
      onFailure(e);
      continue;
    }

    if (outcome.ok) {
      result.sent += 1;
    } else if (outcome.gone) {
      await dropDeadDevice(sql, device.endpoint);
      result.gone += 1;
    } else {
      await releaseDevice(sql, device);
      result.failed += 1;
      onFailure(new Error(`Push refused by ${new URL(device.endpoint).host}: ${outcome.status} ${outcome.reason}`));
    }
  }

  return result;
}
