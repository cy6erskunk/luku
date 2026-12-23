/**
 * Scrubs secrets out of anything on its way to an error reporter.
 *
 * Sentry collects request headers and full URLs by default, both as request
 * context on events and as attributes on streamed spans — so they travel with
 * any handler error and any sampled trace. Six credentials ride along:
 *
 *   - the Bot API token, which Telegram requires in the URL path
 *   - TELEGRAM_WEBHOOK_SECRET, which Telegram echoes in a header on every
 *     legitimate delivery
 *   - the Vercel protection-bypass token, which the documented preview setup
 *     puts in the webhook's query string
 *   - the reader's own Anthropic API key, which /api/claude takes in the
 *     request body and forwards in an x-api-key header. That route's session
 *     check runs *outside* its try/catch, so a throw there is reported with
 *     request context attached rather than turned into a 500 by the route.
 *   - the database password, inside the connection string the Neon HTTP
 *     driver sends as a Neon-Connection-String header on every query. The
 *     configs also deny that header through dataCollection; this is the
 *     tested copy of the same rule, so neither alone is load-bearing.
 *   - a reader's push endpoint, the URL lib/push/webpush.js posts a reminder
 *     to. Its path is what addresses one person's device.
 *
 * The key is matched two ways, because either can be the one that fires: by
 * field name, which covers the body field and the outbound header, and by the
 * sk-ant- shape, which covers it anywhere else — quoted in a message, logged
 * as part of a serialized request, or under a field name nobody thought of.
 *
 * One place this cannot reach: Sentry copies the root span's name into the
 * envelope's trace header (`transaction` in the dynamic sampling context),
 * which never passes through beforeSendSpan. SDK-made fetch spans are named
 * by method alone ("POST"), so nothing leaks today — but a manual
 * `Sentry.startSpan({ name })` must never be named after a URL that can carry
 * a bot token or bypass secret.
 */
const BOT_TOKEN_IN_URL = /\/bot\d+:[A-Za-z0-9_-]+/g;
// A span's url.query attribute holds the query string without its "?".
const BYPASS_IN_QUERY = /((?:^|[?&])x-vercel-protection-bypass=)[^&\s]+/gi;
// A device's push address; the host is kept, since it names the service.
const PUSH_HOST = "(?:[\\w-]+\\.)*(?:push\\.apple\\.com|fcm\\.googleapis\\.com|push\\.services\\.mozilla\\.com|notify\\.windows\\.com)";
const PUSH_ENDPOINT = new RegExp(`(https://${PUSH_HOST})/[^\\s"'<>]+`, "gi");
// A span also records the address in pieces: the host in server.address, the
// rest under these names. The pieces are only a credential beside that host.
const NAMES_PUSH_HOST = new RegExp(`^(?:https://)?${PUSH_HOST}(?:[:/]|$)`, "i");
const URL_PIECE = /^(?:url\.(?:path|query)|http\.(?:target|query))$/i;
// Every Anthropic key carries this prefix, admin keys (sk-ant-admin…) included.
const ANTHROPIC_KEY = /sk-ant-[A-Za-z0-9_-]+/g;

/**
 * Header and field names whose value is a credential whatever its shape —
 * bare, or as the last segment of a span attribute such as
 * `http.request.header.authorization`.
 */
const SECRET_KEYS = /(?:^|\.)(x-telegram-bot-api-secret-token|x-vercel-protection-bypass|authorization|cookie|apikey|x-api-key|neon-connection-string)$/i;

export const REDACTED = "[REDACTED]";

export function redactString(value) {
  if (typeof value !== "string") return value;
  return value
    .replace(BOT_TOKEN_IN_URL, "/bot[REDACTED]")
    .replace(PUSH_ENDPOINT, `$1/${REDACTED}`)
    .replace(BYPASS_IN_QUERY, `$1${REDACTED}`)
    .replace(ANTHROPIC_KEY, `sk-ant-${REDACTED}`);
}

/**
 * Walks an event in place — Sentry events are plain JSON, and mutating rather
 * than rebuilding keeps object identity intact for the SDK. Keys are checked
 * before values so array-valued headers are covered too.
 */
export function redactDeep(value, depth = 0) {
  if (depth > 8 || !value || typeof value !== "object") return value;
  const toPushHost = Object.values(value).some((v) => typeof v === "string" && NAMES_PUSH_HOST.test(v));
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEYS.test(key) || (toPushHost && URL_PIECE.test(key))) value[key] = REDACTED;
    else if (typeof child === "string") value[key] = redactString(child);
    else redactDeep(child, depth + 1);
  }
  return value;
}
