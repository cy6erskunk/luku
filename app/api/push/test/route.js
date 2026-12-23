import * as Sentry from "@sentry/nextjs";
import { getAuth } from "@/lib/auth/server";
import { getDb } from "@/lib/db";
import { pushConfig, sendPush } from "@/lib/push/webpush";
import { TEST_MESSAGE, dropDeadDevice } from "@/lib/push/reminders";
import { getSubscription, isPushEndpoint } from "@/lib/push/subscriptions";

/** Long enough for a phone to wake; a test arriving much later would only puzzle. */
const TEST_TTL_S = 60;

/**
 * Sends a test notification to one of the reader's own devices. A device the
 * push service no longer knows is forgotten and answered with a 410, which
 * tells the app to subscribe again.
 */
export async function POST(request) {
  const { data: session } = await getAuth().getSession();
  const user = session?.user;
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!isPushEndpoint(body?.endpoint)) return Response.json({ error: "Invalid endpoint" }, { status: 400 });

  const config = pushConfig();
  if (!config) return Response.json({ error: "Push reminders are not configured" }, { status: 503 });

  const sql = getDb();
  const device = await getSubscription(sql, user.id, body.endpoint);
  if (!device) return Response.json({ error: "Not found" }, { status: 404 });

  let outcome;
  try {
    outcome = await sendPush(config, device, TEST_MESSAGE, { ttl: TEST_TTL_S });
  } catch (e) {
    Sentry.captureException(e);
    return Response.json({ error: "The push service did not answer" }, { status: 502 });
  }
  if (outcome.ok) return Response.json({ ok: true });
  if (outcome.gone) {
    await dropDeadDevice(sql, device.endpoint);
    return Response.json({ error: "This device is no longer subscribed" }, { status: 410 });
  }
  Sentry.captureException(new Error(`Test push refused by ${new URL(device.endpoint).host}: ${outcome.status} ${outcome.reason}`));
  return Response.json({ error: "The push service refused the message" }, { status: 502 });
}
