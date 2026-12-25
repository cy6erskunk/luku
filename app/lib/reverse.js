/**
 * Reverse practice: English on the front, Finnish on the back.
 *
 * Graded on a schedule of its own — a word's reverse card is a row in `cards`
 * (db/schema.sql), arriving on the word as `w.reverse`, null until its first
 * reverse review. Recalling a word is a harder skill than recognising it, so
 * the two directions never share one schedule.
 *
 * A pass is the reverse cards that are due, then a few new ones. Once there
 * is nothing left to grade, an ungraded practice pass stands in for it
 * (pickReversePractice), drawn from every word reverse practice has reached.
 *
 * Every pass takes an optional `scope`, a predicate on a word (a label, say),
 * which narrows what the pass draws from. The daily cap on new cards is still
 * counted over the whole list: a cap per scope would let switching labels
 * start ten new cards per label each day.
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

/** The words a pass may draw from: all of them, or those `scope` accepts. */
const within = (words, scope) => (scope ? words.filter(scope) : words);

/** What a reverse pass started now would hold: `due` and `fresh` counts. */
export function reverseCounts(words, now = Date.now(), { scope } = {}) {
  const drawn = within(words, scope);
  return {
    due: reverseDue(drawn, now).length,
    fresh: Math.min(reverseNewLeft(words, now), reverseEligible(drawn, now).length),
  };
}

/** Words reverse practice has reached: those with a reverse card, and those ready for their first. */
function reached(w) {
  return w.reverse != null || Number(w.review_count ?? 0) >= REVERSE_MIN_REVIEW_COUNT;
}

/**
 * The pool an ungraded pass draws from: every word reverse practice has
 * reached, apart from those whose forward card is due — the same sibling
 * rule the graded pass keeps, since practising them would give the due
 * review away just as surely.
 */
export function reversePracticePool(words, now = Date.now()) {
  return words.filter((w) => reached(w) && !heldBySibling(w, now));
}

/**
 * Whether reverse practice has started for this reader at all. Distinguishes
 * "nothing to grade right now" from "not unlocked yet", so a word held back
 * by the sibling rule still counts.
 */
export function reverseUnlocked(words) {
  return words.some(reached);
}

/**
 * What the one reverse entry point offers: the graded pass while it has
 * cards, otherwise the ungraded practice pass. `count` is what the button
 * shows — every card the graded pass would hold, or a practice pass's size.
 */
export function reverseOffer(words, now = Date.now(), { scope } = {}) {
  const { due, fresh } = reverseCounts(words, now, { scope });
  if (due + fresh > 0) return { graded: true, count: due + fresh };
  return { graded: false, count: Math.min(REVERSE_PRACTICE_SIZE, reversePracticePool(within(words, scope), now).length) };
}

/** Cards per ungraded practice pass. */
export const REVERSE_PRACTICE_SIZE = 12;

/**
 * One ungraded practice pass, for when nothing is left to grade: up to `size`
 * words from the practice pool, the ones not yet practised in this sitting
 * first, so "another session" moves on to new words rather than drawing the
 * same ones again. Once every word has been seen, `seen` is cleared and the
 * cycle starts over. Nothing in it is graded, so nothing here reads or
 * touches a schedule.
 *
 * `seen` is a Set of word ids, mutated here so it outlives the pass.
 */
export function pickReversePractice(words, seen, { size = REVERSE_PRACTICE_SIZE, random = Math.random, now = Date.now(), scope } = {}) {
  const pool = reversePracticePool(within(words, scope), now);
  if (pool.length === 0) return [];
  let unseen = pool.filter((w) => !seen.has(w.id));
  if (unseen.length === 0) {
    seen.clear();
    unseen = pool;
  }
  const picked = shuffle(unseen, random).slice(0, size);
  // A short last round is topped up from words already seen, so a pass is
  // always full while there are enough words.
  if (picked.length < size) {
    const pickedIds = new Set(picked.map((w) => w.id));
    const rest = shuffle(pool.filter((w) => !pickedIds.has(w.id)), random);
    picked.push(...rest.slice(0, size - picked.length));
  }
  for (const w of picked) seen.add(w.id);
  return picked;
}

/**
 * One reverse pass: every due reverse card, shuffled — cards graded in one
 * sitting come due together and would otherwise replay their order — then
 * up to today's remaining new ones, shuffled too.
 */
export function pickReversePass(words, { now = Date.now(), random = Math.random, scope } = {}) {
  const drawn = within(words, scope);
  const due = shuffle(reverseDue(drawn, now), random);
  const fresh = shuffle(reverseEligible(drawn, now), random).slice(0, reverseNewLeft(words, now));
  return [...due, ...fresh];
}
