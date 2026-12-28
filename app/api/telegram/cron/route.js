import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { getDb } from "@/lib/db";
import { sendPushReminders } from "@/lib/push/reminders";
import { sha256, timingSafeEqualHex } from "@/lib/telegram/link";
import { sendReminders } from "@/lib/telegram/reminders";

/**
 * Authorizes the scheduler. Vercel Schedules sends CRON_SECRET, a name Vercel
 * fixes. TELEGRAM_CRON_SECRET is what the Val Town val sends; it can go once
 * Val Town has shut down (10 January 2027).
 *
 * Compared as hashes so the timing-safe path always gets two equal-length
 * inputs regardless of the token supplied.
 */
function isAuthorized(request) {
  const header = request.headers.get("authorization") || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided) return false;

  return [process.env.CRON_SECRET, process.env.TELEGRAM_CRON_SECRET].some(
    (expected) => expected && timingSafeEqualHex(sha256(provided), sha256(expected))
  );
}

/**
 * Tells Sentry's cron monitor how a run from Vercel Schedules went, because a
 * run that never came leaves nothing else to notice. A 401 never gets this far,
 * so a CRON_SECRET that stops matching shows as missed runs too. The first
 * check-in creates the monitor: until one run has succeeded or failed, nothing
 * is watching.
 *
 * Only runs carrying Vercel's own header count: a run from anywhere else would
 * hide a schedule that has stopped.
 */
function checkIn(request, status) {
  if (!request.headers.get("x-vercel-cron-schedule")) return;
  Sentry.captureCheckIn(
    { monitorSlug: "reminders", status },
    {
      schedule: { type: "crontab", value: "0 * * * *" }, // as in vercel.json
      // Minutes. Hobby starts a run up to 15 late, and this is sent when it ends.
      checkinMargin: 25,
      timezone: "Etc/UTC",
    }
  );
  // Vercel can freeze the function once it has replied, and a check-in still
  // queued then would be reported as a run that never came.
  after(() => Sentry.flush(2000));
}

/**
 * The hourly reminder pass, for both channels: Telegram chats and devices with
 * push reminders on. Triggered by the schedule in vercel.json. The path predates
 * push and stays while the Val Town val still calls it.
 *
 * The two are independent. One failing must not cost the other's readers their
 * reminder, but it still answers 500, so the run shows as failed.
 */
export async function POST(request) {
  if (!isAuthorized(request)) return new Response(null, { status: 401 });

  try {
    const sql = getDb();
    const [telegram, push] = await Promise.allSettled([
      sendReminders(sql),
      sendPushReminders(sql, { onFailure: (e) => Sentry.captureException(e) }),
    ]);
    const failures = [telegram, push].filter((r) => r.status === "rejected");
    if (failures.length > 0) {
      for (const { reason } of failures) Sentry.captureException(reason);
      checkIn(request, "error");
      return Response.json({ error: "Reminder run failed" }, { status: 500 });
    }
    checkIn(request, "ok");
    // `push` is null on a deployment without a VAPID key.
    const result = { ...telegram.value, push: push.value };
    // Nobody reads the scheduler's reply, so the counts go to the runtime log.
    console.log(`Reminder run: ${JSON.stringify(result)}`);
    return Response.json(result);
  } catch (e) {
    Sentry.captureException(e);
    checkIn(request, "error");
    return Response.json({ error: "Reminder run failed" }, { status: 500 });
  }
}
