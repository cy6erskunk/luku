/**
 * Val Town scheduled val: hourly trigger for the reminder endpoint, which
 * sends both the Telegram and the push reminders.
 *
 * TypeScript, unlike the rest of the repo: this file is never built, linted or
 * imported here — it is pasted into Val Town, whose runtime is Deno and whose
 * examples are all TS. See the exception noted in CONTRIBUTING.md.
 *
 * Paste this into a new val at https://val.town, set its type to "Cron" with
 * the schedule `7 * * * *`, and add two environment variables to your Val Town
 * account (Settings -> Environment Variables):
 *
 *   LUKU_APP_URL          the deployment's public base URL — the same value as
 *                         its own APP_URL, renamed because a Val Town account
 *                         is one shared namespace across every val
 *   TELEGRAM_CRON_SECRET  the same value the deployment has
 *
 * This replaced a GitHub Actions `schedule:` workflow, which silently dropped
 * most of its runs — as few as 1-2 of 24 a day, with gaps long enough to skip a
 * user's whole reminder window and no failed run to show for it. Val Town runs
 * crons on a dedicated scheduler and notifies when one throws, which is why the
 * non-2xx path below throws rather than logging: a swallowed 401 from a rotated
 * secret looks exactly like an hour with nobody due.
 *
 * The endpoint is idempotent per chat and per device, per local day
 * (`last_reminded_on`), so a second trigger can be added alongside this one
 * without double-messaging anyone if one scheduler ever proves not to be
 * enough.
 */

/** Retries transport failures only. An HTTP error is a real answer — surface it. */
async function postWithRetry(url: string, init: RequestInit, attempts = 3): Promise<Response> {
  let lastError: unknown;

  for (let i = 0; i < attempts; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      lastError = e;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
    }
  }

  throw lastError;
}

export default async function () {
  const appUrl = Deno.env.get("LUKU_APP_URL");
  const secret = Deno.env.get("TELEGRAM_CRON_SECRET");

  // Names the variable, never its value: a thrown message lands in the run log.
  if (!appUrl) throw new Error("LUKU_APP_URL is not set");
  if (!secret) throw new Error("TELEGRAM_CRON_SECRET is not set");

  // Strips every trailing slash, not just one: a pasted URL ending in `//`
  // would otherwise build a `//api/...` path.
  const response = await postWithRetry(`${appUrl.replace(/\/+$/, "")}/api/telegram/cron`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}` },
  });

  const body = await response.text();

  // Throwing is what makes a broken deployment visible: Val Town marks the run
  // as errored and notifies, where a 401 or 500 swallowed here would look
  // exactly like a quiet day with nobody due.
  if (!response.ok) {
    throw new Error(`Reminder run failed: HTTP ${response.status} ${body}`);
  }

  console.log(`HTTP ${response.status} ${body}`);
  return body;
}
