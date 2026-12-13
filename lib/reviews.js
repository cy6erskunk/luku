/**
 * Shared review data access.
 *
 * Used by both the web app (app/api/reviews/route.js) and the Telegram bot, so
 * that a card graded in the chat and a card graded in the browser move the same
 * SRS state through the same code path.
 */
import { calcSRS } from "./srs.js";

/** Grades accepted by the review UI: Again / Hard / Easy. */
export const GRADES = [1, 3, 5];

export function isValidGrade(grade) {
  return GRADES.includes(grade);
}

/** words.id is SERIAL, so anything past int4 range errors in Postgres rather
 *  than simply not matching — reject it here as a 400 instead of a 500. */
export const MAX_WORD_ID = 2147483647;

export function isValidWordId(wordId) {
  return Number.isSafeInteger(wordId) && wordId > 0 && wordId <= MAX_WORD_ID;
}

export async function countDueWords(sql, userId) {
  const rows = await sql`
    SELECT count(*)::int AS count FROM words
    WHERE user_id = ${userId} AND next_review_at <= NOW()
  `;
  return rows[0]?.count ?? 0;
}

/**
 * What a finished session still has coming, in one query:
 *
 * - `missed` — cards just failed, due again within `againMinutes`.
 *   `review_count = 0` is what makes these *failed* cards: a card passed days
 *   ago can fall due inside the same window by coincidence, and counting it
 *   told the reader they had missed words they had not. Nothing else puts a
 *   card with no streak into the future — a new card is due from the moment it
 *   is saved.
 * - `later` / `nextAt` — every other card falling due before the end of the
 *   reader's local day, and when the first of them does. Without it, a session
 *   that failed nothing closed with "nothing else is due today" while cards
 *   scheduled days ago came due minutes later.
 *
 * `timezone` must already be valid: Postgres throws on an unknown zone. The
 * `::timestamp` is load-bearing: `date AT TIME ZONE` casts the date to
 * timestamptz first and so converts the wrong way, landing hours off midnight.
 */
export async function countComingDue(sql, userId, { againMinutes, timezone }) {
  const rows = await sql`
    SELECT
      count(*) FILTER (
        WHERE review_count = 0
          AND next_review_at <= NOW() + (${againMinutes} || ' minutes')::interval
      )::int AS missed,
      count(*) FILTER (WHERE review_count > 0)::int AS later,
      min(next_review_at) FILTER (WHERE review_count > 0) AS next_at
    FROM words
    WHERE user_id = ${userId} AND next_review_at > NOW()
      AND (review_count = 0
           OR next_review_at < ((NOW() AT TIME ZONE ${timezone})::date + 1)::timestamp AT TIME ZONE ${timezone})
  `;
  const row = rows[0] ?? {};
  return { missed: row.missed ?? 0, later: row.later ?? 0, nextAt: row.next_at ?? null };
}

/**
 * How long a failed card counts as failed "in this sitting" — long enough to
 * cover the AGAIN_DELAY_MINUTES it waits plus a slow session after it, short
 * enough that a card failed yesterday and never touched since is back among
 * the rest.
 */
export const SITTING_MINUTES = 60;

/**
 * Due cards in random order, apart from cards failed in this sitting, which
 * come last and in the order they were failed.
 *
 * Random, because cards graded in one sitting are scheduled seconds apart and
 * so come due together, in the same order, review after review; oldest-first
 * replayed that order every time. Drawing at random each turn is still a
 * proper shuffle without any stored session: a graded card leaves the due set,
 * so nothing is drawn twice.
 *
 * A just-failed card is recognised from what Again writes — interval_days 0
 * and one more lapse, due AGAIN_DELAY_MINUTES out — and held back so it comes
 * round once the rest are answered, as it did under oldest-first. A card that
 * has never been graded also has interval_days 0, but no lapse. Its
 * next_review_at is the failure time plus the delay, so ordering on it keeps
 * failures in the order they happened.
 */
export async function listDueWords(sql, userId, limit = 50) {
  return sql`
    SELECT * FROM words
    WHERE user_id = ${userId} AND next_review_at <= NOW()
    ORDER BY
      CASE
        WHEN interval_days = 0 AND lapses > 0
          AND next_review_at > NOW() - (${SITTING_MINUTES} || ' minutes')::interval
        THEN next_review_at
      END ASC NULLS FIRST,
      random()
    LIMIT ${limit}
  `;
}

/** One due card, drawn as listDueWords orders them, or null when nothing is due. */
export async function nextDueWord(sql, userId) {
  const rows = await listDueWords(sql, userId, 1);
  return rows[0] ?? null;
}

export async function getWord(sql, userId, wordId) {
  const rows = await sql`
    SELECT * FROM words WHERE id = ${wordId} AND user_id = ${userId}
  `;
  return rows[0] ?? null;
}

/**
 * The schedule a caller saw, as a value Postgres can be asked to match.
 *
 * TIMESTAMPTZ keeps microseconds; a JS Date keeps milliseconds. The driver
 * truncates on the way out and sends milliseconds back on the way in, so the
 * value a caller read from a row is *not* equal to the row — a word still
 * carrying Postgres' own NOW() from `DEFAULT NOW()` (every word before its
 * first review) can never match itself. Milliseconds are therefore the only
 * resolution both sides share, and the resolution the compare-and-swap below
 * has to work at. It is also what the Telegram callback signature covers
 * (lib/telegram/callback.js hashes `Date.getTime()`), so the two guards agree.
 */
function scheduleGuard(value) {
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * Apply a grade to a card and persist the new schedule.
 *
 * `direction` picks the card: "forward" is the schedule on the words row,
 * "reverse" a row in `cards`. Returns the updated row — the words row for
 * forward, the cards row for reverse — or null when the word doesn't exist
 * for this user or its schedule is no longer `expectedNextReviewAt`: the
 * schedule the caller showed, which both the bot and the web send so that a
 * card graded since, anywhere, is not graded again from its new schedule.
 *
 * For a reverse card, `expectedNextReviewAt: null` says the caller saw no
 * card at all — a word being reviewed in reverse for the first time — and the
 * grade is then an insert, which fails the same way if a card has appeared
 * since.
 *
 * Every grade that lands is appended to review_log. A failed append is handed
 * to `onLogError` and does not fail the grade: the schedule has been written
 * by then, and reporting the grade as failed would only make the caller retry
 * into the guard. `defer` decides when the append runs — the web route hands
 * it to `after()`, so the reply does not wait on a second round trip.
 */
export async function gradeWord(sql, userId, wordId, grade, {
  direction = "forward", expectedNextReviewAt, onLogError = defaultLogError, defer = (task) => task(),
} = {}) {
  const graded = direction === "reverse"
    ? await gradeReverse(sql, userId, wordId, grade, expectedNextReviewAt)
    : await gradeForward(sql, userId, wordId, grade, expectedNextReviewAt);
  if (!graded) return null;
  await defer(async () => {
    try {
      await logReview(sql, { userId, wordId, direction, grade, before: graded.before });
    } catch (e) {
      onLogError(e);
    }
  });
  return graded.row;
}

function defaultLogError(e) {
  console.error("[review_log]", e?.message ?? e);
}

async function gradeForward(sql, userId, wordId, grade, expectedNextReviewAt) {
  const card = await getWord(sql, userId, wordId);
  if (!card) return null;

  const { ease_factor, interval_days, next_review_at, review_count, lapses } = calcSRS(card, grade);

  // Compare-and-swap on the schedule this grade was computed from. The HTTP
  // driver has no transactions, so the read above cannot be held against the
  // write below; guarding on next_review_at is what makes a duplicate delivery
  // lose — the second update matches zero rows instead of grading twice.
  const guard = scheduleGuard(expectedNextReviewAt ?? card.next_review_at);
  // Only an unparseable caller-supplied guard gets here; the column is NOT NULL.
  if (!guard) return null;

  // The whole row comes back for the bot's receipt. The browser gets only the
  // columns in lib/shared/schedule.js, so a column added to this SET that the
  // browser should see goes in that list too — `lapses` included, because the
  // word list is loaded with `SELECT *` and so already holds that column; a
  // grade that did not return it would leave the cached copy one behind. The
  // compare-and-swap below is also what stops a duplicate delivery counting
  // one failure twice.
  const rows = await sql`
    UPDATE words SET
      ease_factor    = ${ease_factor},
      interval_days  = ${interval_days},
      next_review_at = ${next_review_at},
      review_count   = ${review_count},
      lapses         = ${lapses}
    WHERE id = ${wordId} AND user_id = ${userId}
      AND date_trunc('milliseconds', next_review_at) = ${guard}::timestamptz
    RETURNING *
  `;
  // Null now means "gone or already graded by a concurrent delivery"; callers
  // report both as the card having moved on.
  return rows[0] ? { row: rows[0], before: card } : null;
}

/** A word's reverse card, or null when it has never been reviewed in reverse. */
export async function getReverseCard(sql, userId, wordId) {
  const rows = await sql`
    SELECT * FROM cards
    WHERE word_id = ${wordId} AND user_id = ${userId} AND direction = 'reverse'
  `;
  return rows[0] ?? null;
}

async function gradeReverse(sql, userId, wordId, grade, expectedNextReviewAt) {
  // A caller that saw no card is answered with an insert and nothing else:
  // reading first would let a card created in between be graded from a
  // schedule the caller never showed.
  const card = expectedNextReviewAt === null ? null : await getReverseCard(sql, userId, wordId);
  if (!card) {
    // A guard names a schedule, and there is none to match it.
    if (expectedNextReviewAt != null) return null;
    return firstReverseGrade(sql, userId, wordId, grade);
  }

  const { ease_factor, interval_days, next_review_at, review_count, lapses } = calcSRS(card, grade);
  const guard = scheduleGuard(expectedNextReviewAt ?? card.next_review_at);
  if (!guard) return null;

  // The same compare-and-swap as gradeForward, on the cards row.
  const rows = await sql`
    UPDATE cards SET
      ease_factor    = ${ease_factor},
      interval_days  = ${interval_days},
      next_review_at = ${next_review_at},
      review_count   = ${review_count},
      lapses         = ${lapses}
    WHERE word_id = ${wordId} AND user_id = ${userId} AND direction = 'reverse'
      AND date_trunc('milliseconds', next_review_at) = ${guard}::timestamptz
    RETURNING *
  `;
  return rows[0] ? { row: rows[0], before: card } : null;
}

/**
 * The first reverse review of a word, as one statement. Selecting from words
 * scopes it to the user's own word and copies its user_id; ON CONFLICT is the
 * compare-and-swap for "no card yet", so a second first review — a retry, or
 * another tab — inserts nothing and is refused like any stale grade.
 */
async function firstReverseGrade(sql, userId, wordId, grade) {
  const { ease_factor, interval_days, next_review_at, review_count, lapses } = calcSRS({}, grade);
  const rows = await sql`
    INSERT INTO cards (word_id, direction, user_id, ease_factor, interval_days, next_review_at, review_count, lapses)
    SELECT id, 'reverse', user_id, ${ease_factor}, ${interval_days}, ${next_review_at}, ${review_count}, ${lapses}
    FROM words WHERE id = ${wordId} AND user_id = ${userId}
    ON CONFLICT (word_id, direction) DO NOTHING
    RETURNING *
  `;
  return rows[0] ? { row: rows[0], before: null } : null;
}

/** Appends one graded review to review_log. `before` is the schedule it was computed from. */
async function logReview(sql, { userId, wordId, direction, grade, before }) {
  await sql`
    INSERT INTO review_log (user_id, word_id, direction, grade, ease_before, interval_before, review_count_before)
    VALUES (${userId}, ${wordId}, ${direction}, ${grade},
            ${before ? Number(before.ease_factor) : null},
            ${before ? Number(before.interval_days) : null},
            ${before ? Number(before.review_count) : null})
  `;
}
