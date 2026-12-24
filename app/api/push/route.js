import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { pushConfig } from "@/lib/push/webpush";
import { deleteSubscription, isPushEndpoint, parseSubscription, saveSubscription } from "@/lib/push/subscriptions";
import { isValidReminderHour, isValidTimezone } from "@/lib/telegram/link";

/** Postgres' code for a timezone it does not know, which Node's list may include. */
const INVALID_PARAMETER = "22023";

/** Whether push reminders exist on this deployment, and the key to subscribe with. */
export async function GET() {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const config = pushConfig();
  return Response.json(config ? { configured: true, publicKey: config.publicKey } : { configured: false });
}

/** Turns reminders on for a device, changes its hour, or refreshes its timezone. */
export async function POST(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const subscription = parseSubscription(body?.subscription);
  if (!subscription) return Response.json({ error: "Invalid push subscription" }, { status: 400 });
  if (!isValidReminderHour(body.reminderHour)) return Response.json({ error: "Invalid reminder hour" }, { status: 400 });
  if (!isValidTimezone(body.timezone)) return Response.json({ error: "Invalid timezone" }, { status: 400 });
  if (!pushConfig()) return Response.json({ error: "Push reminders are not configured" }, { status: 503 });

  let saved;
  try {
    saved = await saveSubscription(getDb(), user.id, subscription, { reminderHour: body.reminderHour, timezone: body.timezone });
  } catch (e) {
    if (e?.code === INVALID_PARAMETER) return Response.json({ error: "Invalid timezone" }, { status: 400 });
    throw e;
  }
  if (!saved) return Response.json({ error: "Too many devices have reminders on" }, { status: 409 });
  return Response.json({ reminderHour: saved.reminder_hour, timezone: saved.timezone });
}

/**
 * Turns reminders off for a device. The endpoint travels in the body, since a
 * query string ends up in logs. A device that is already off is a success:
 * off is what was asked for.
 */
export async function DELETE(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!isPushEndpoint(body?.endpoint)) return Response.json({ error: "Invalid endpoint" }, { status: 400 });

  await deleteSubscription(getDb(), user.id, body.endpoint);
  return Response.json({ ok: true });
}
