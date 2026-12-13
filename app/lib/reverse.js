/**
 * Reverse practice: English on the front, Finnish on the back.
 *
 * Graded on a schedule of its own — a word's reverse card is a row in `cards`
 * (db/schema.sql), arriving on the word as `w.reverse`, null until its first
 * reverse review. Recalling a word is a harder skill than recognising it, so
 * the two directions never share one schedule.
 *
 * A pass is the reverse cards that are due, then a few new ones.
 */
import { isDue, shuffle } from "./utils.js";

/**
 * How far along a word has to be before it gets a reverse card: two
 * consecutive forward passes, i.e. it has survived its second review.
 * Producing a word the reader cannot yet reliably recognise is mostly
 * guessing. Only the *first* reverse review waits on this: once a card
 * exists it keeps its own schedule, whatever the forward one does next.
 */
export const REVERSE_MIN_REVIEW_COUNT = 2;

/**
 * New reverse cards per local day. Without a cap, a long-used list would
 * unlock hundreds at once, and each comes back the next day.
 */
export const REVERSE_NEW_PER_DAY = 10;

/** Whether a word's reverse card is due. A word with none is never due. */
export function isReverseDue(w, now = Date.now()) {
  return w.reverse != null && new Date(w.reverse.next_review_at).getTime() <= now;
}

/**
 * Held out of reverse practice while its forward card is due: the reverse
 * answer is the forward question, so practising it first would give the due
 * review away.
 */
function heldBySibling(w, now) {
  return isDue(w, now);
}

/** Words ready for their first reverse review. */
export function reverseEligible(words, now = Date.now()) {
  return words.filter((w) => w.reverse == null && Number(w.review_count ?? 0) >= REVERSE_MIN_REVIEW_COUNT && !heldBySibling(w, now));
}

/** How many new reverse cards are left today, counted from today's first reviews. */
export function reverseNewLeft(words, now = Date.now()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const introduced = words.filter((w) => w.reverse?.created_at && new Date(w.reverse.created_at).getTime() >= midnight.getTime()).length;
  return Math.max(0, REVERSE_NEW_PER_DAY - introduced);
}

/** Reverse cards due now, apart from those whose forward card is due too. */
export function reverseDue(words, now = Date.now()) {
  return words.filter((w) => isReverseDue(w, now) && !heldBySibling(w, now));
}

/** What a reverse pass started now would hold: `due` and `fresh` counts. */
export function reverseCounts(words, now = Date.now()) {
  return {
    due: reverseDue(words, now).length,
    fresh: Math.min(reverseNewLeft(words, now), reverseEligible(words, now).length),
  };
}

/**
 * Whether reverse practice has started for this reader at all: some word has
 * a reverse card, or is ready for one. Distinguishes "nothing to practise
 * right now" from "not unlocked yet".
 */
export function reverseUnlocked(words) {
  return words.some((w) => w.reverse != null || Number(w.review_count ?? 0) >= REVERSE_MIN_REVIEW_COUNT);
}

/**
 * One reverse pass: every due reverse card, shuffled — cards graded in one
 * sitting come due together and would otherwise replay their order — then
 * up to today's remaining new ones, shuffled too.
 */
export function pickReversePass(words, { now = Date.now(), random = Math.random } = {}) {
  const due = shuffle(reverseDue(words, now), random);
  const fresh = shuffle(reverseEligible(words, now), random).slice(0, reverseNewLeft(words, now));
  return [...due, ...fresh];
}
