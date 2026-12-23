import * as Sentry from "@sentry/nextjs";
import { getDb } from "@/lib/db";
import { sendPushReminders } from "@/lib/push/reminders";
import { sha256, timingSafeEqualHex } from "@/lib/telegram/link";
import { sendReminders } from "@/lib/telegram/reminders";

/**
 * Authorizes the scheduler. Compared as hashes so the timing-safe path always
 * gets two equal-length inputs regardless of the token supplied.
 */
function isAuthorized(request) {
  const expected = process.env.TELEGRAM_CRON_SECRET;
  if (!expected) return false;

  const header = request.headers.get("authorization") || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!provided) return false;

  return timingSafeEqualHex(sha256(provided), sha256(expected));
}

/**
 * The hourly reminder pass, for both channels: Telegram chats and devices with
 * push reminders on. The path predates push and stays, because the scheduler
 * that calls it is configured outside this repository.
 *
 * The two are independent. One failing must not cost the other's readers their
 * reminder, but it still answers 500, which is what makes the scheduler notify.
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
      return Response.json({ error: "Reminder run failed" }, { status: 500 });
    }
    // `push` is null on a deployment without a VAPID key.
    return Response.json({ ...telegram.value, push: push.value });
  } catch (e) {
    Sentry.captureException(e);
    return Response.json({ error: "Reminder run failed" }, { status: 500 });
  }
}
