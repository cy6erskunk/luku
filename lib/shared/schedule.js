/**
 * The columns a grade writes, and the only ones its reply carries.
 *
 * In lib/shared/ because both sides of /api/reviews need the same list: the
 * route projects its reply through it and useWords.applySchedule merges
 * through it, so the two cannot disagree. A column added to gradeWord's
 * UPDATE (lib/reviews.js) that the browser should see is added here. No
 * imports, per lib/shared/'s rule.
 *
 * `lapses` is here even though nothing on screen shows it. The browser's row
 * comes from `SELECT *`, so it already carries the column: leaving it out of
 * this list would not keep it from the browser, it would just let the cached
 * copy drift one behind the database on every failed review. A field worth
 * loading is worth keeping correct.
 */
export const SCHEDULE_FIELDS = ["ease_factor", "interval_days", "next_review_at", "review_count", "lapses"];

/**
 * A grade's reply cut down to the word's id and its schedule. A field missing
 * from `row` is left out rather than set to undefined, so merging the result
 * never blanks a value the reply did not carry.
 */
export function pickSchedule(row) {
  const out = { id: row.id };
  for (const f of SCHEDULE_FIELDS) if (f in row) out[f] = row[f];
  return out;
}

/**
 * The directions a card can be reviewed in. "forward" (Finnish → English) is
 * the schedule on the words row; every other direction is a row in `cards`,
 * and reaches the browser nested under its own name on the word — `reverse`
 * — so the forward fields keep the names everything already reads.
 */
export const DIRECTIONS = ["forward", "reverse"];

/**
 * A card row's schedule, for nesting under the word. `created_at` comes too:
 * it is the date of the card's first review, which the daily cap on new
 * reverse cards counts, and it never changes once written, so merging it
 * cannot put anything back.
 */
export function pickCardSchedule(row) {
  const out = {};
  for (const f of [...SCHEDULE_FIELDS, "created_at"]) if (f in row) out[f] = row[f];
  return out;
}
