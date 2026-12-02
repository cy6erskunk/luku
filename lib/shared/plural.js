/**
 * The English form that agrees with a count: `one` when n is exactly 1,
 * `many` otherwise (including 0). It returns the form only, not the number,
 * so the caller places the count itself.
 *
 * Both forms are spelled out rather than derived by adding an "s", so whole
 * phrases fit as well as single words when the verb agrees too:
 * `plural(n, "word is", "words are")`.
 *
 * In lib/shared/ because the web UI and the Telegram bot both write counts.
 * No imports, per lib/shared/'s rule.
 */
export function plural(n, one, many) {
  return n === 1 ? one : many;
}
