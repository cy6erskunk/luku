import { describe, it, expect } from "vitest";
import {
  REVERSE_MIN_REVIEW_COUNT,
  REVERSE_PRACTICE_SIZE,
  pickReversePractice,
  reversePracticePool,
  reverseOffer,
  REVERSE_NEW_PER_DAY,
  isReverseDue,
  pickReversePass,
  reverseCounts,
  reverseDue,
  reverseEligible,
  reverseNewLeft,
  reverseUnlocked,
} from "../reverse.js";

// Local noon, so "today" has room on both sides whatever the test machine's zone.
const NOW = new Date(2026, 11, 13, 12, 0, 0).getTime();
const HOUR = 60 * 60 * 1000;
const at = (offsetMs) => new Date(NOW + offsetMs).toISOString();

// Forward card not due (a day out), so the sibling rule stays out of the way
// unless a test brings it in.
const word = (id, review_count = REVERSE_MIN_REVIEW_COUNT, extra = {}) => ({
  id, base: `w${id}`, translations: [`t${id}`], review_count, next_review_at: at(24 * HOUR), reverse: null, ...extra,
});
const card = (next, created = at(-30 * 24 * HOUR)) => ({ next_review_at: next, created_at: created, review_count: 1, interval_days: 1, ease_factor: 2.5, lapses: 0 });
const many = (n, extra) => Array.from({ length: n }, (_, i) => word(i + 1, REVERSE_MIN_REVIEW_COUNT, extra));
const ids = (ws) => ws.map((w) => w.id).sort((a, b) => a - b);

describe("reverseEligible", () => {
  it("keeps only words with two consecutive forward passes", () => {
    const words = [word(1, 0), word(2, 1), word(3, 2), word(4, 7)];
    expect(ids(reverseEligible(words, NOW))).toEqual([3, 4]);
  });

  it("reads a count the driver returned as a string", () => {
    expect(reverseEligible([word(1, "3")], NOW)).toHaveLength(1);
  });

  it("treats a missing count as never reviewed", () => {
    expect(reverseEligible([{ id: 1, next_review_at: at(HOUR) }], NOW)).toHaveLength(0);
  });

  it("leaves out a word that already has a reverse card", () => {
    expect(reverseEligible([word(1, 5, { reverse: card(at(HOUR)) })], NOW)).toHaveLength(0);
  });

  it("holds a word back while its forward card is due", () => {
    expect(reverseEligible([word(1, 5, { next_review_at: at(-HOUR) })], NOW)).toHaveLength(0);
  });
});

describe("reverseDue", () => {
  it("takes reverse cards whose own schedule has passed", () => {
    const words = [word(1, 5, { reverse: card(at(-HOUR)) }), word(2, 5, { reverse: card(at(HOUR)) }), word(3)];
    expect(ids(reverseDue(words, NOW))).toEqual([1]);
  });

  it("ignores the forward count once a card exists, so a forward lapse does not take it away", () => {
    expect(reverseDue([word(1, 0, { reverse: card(at(-HOUR)) })], NOW)).toHaveLength(1);
  });

  it("holds a due card back while its forward card is due too", () => {
    expect(reverseDue([word(1, 5, { next_review_at: at(-HOUR), reverse: card(at(-HOUR)) })], NOW)).toHaveLength(0);
  });

  it("is never due without a card", () => {
    expect(isReverseDue(word(1), NOW)).toBe(false);
  });
});

describe("reverseNewLeft", () => {
  it("starts each day at the cap", () => {
    expect(REVERSE_NEW_PER_DAY).toBe(10);
    expect(reverseNewLeft([], NOW)).toBe(REVERSE_NEW_PER_DAY);
  });

  it("counts cards first reviewed since local midnight", () => {
    const today = many(3, { reverse: card(at(HOUR), at(-2 * HOUR)) });
    const yesterday = many(4, { reverse: card(at(HOUR), at(-13 * HOUR)) }).map((w) => ({ ...w, id: w.id + 10 }));
    expect(reverseNewLeft([...today, ...yesterday], NOW)).toBe(REVERSE_NEW_PER_DAY - 3);
  });

  it("never goes below zero", () => {
    expect(reverseNewLeft(many(15, { reverse: card(at(HOUR), at(-HOUR)) }), NOW)).toBe(0);
  });
});

describe("reverseCounts", () => {
  it("counts every due card and the new ones today's cap still allows", () => {
    const due = many(14, { reverse: card(at(-HOUR)) });
    const fresh = many(30).map((w) => ({ ...w, id: w.id + 100 }));
    expect(reverseCounts([...due, ...fresh], NOW)).toEqual({ due: 14, fresh: REVERSE_NEW_PER_DAY });
  });
});

describe("reverseUnlocked", () => {
  it("is false until a word is eligible or has a card", () => {
    expect(reverseUnlocked([word(1, 0), word(2, 1)])).toBe(false);
    expect(reverseUnlocked([word(1, 2)])).toBe(true);
    expect(reverseUnlocked([word(1, 0, { reverse: card(at(HOUR)) })])).toBe(true);
  });
});

describe("pickReversePass", () => {
  it("puts every due card before the new ones", () => {
    const due = many(3, { reverse: card(at(-HOUR)) });
    const fresh = many(3).map((w) => ({ ...w, id: w.id + 100 }));
    const pass = pickReversePass([...fresh, ...due], { now: NOW });
    expect(ids(pass.slice(0, 3))).toEqual([1, 2, 3]);
    expect(ids(pass.slice(3))).toEqual([101, 102, 103]);
  });

  it("takes no more new cards than are left today", () => {
    const introduced = many(8, { reverse: card(at(HOUR), at(-HOUR)) });
    const fresh = many(10).map((w) => ({ ...w, id: w.id + 100 }));
    expect(pickReversePass([...introduced, ...fresh], { now: NOW })).toHaveLength(2);
  });

  it("shuffles the due cards", () => {
    const due = many(5, { reverse: card(at(-HOUR)) });
    // A random() of 0 swaps each element with the first: a fixed, non-identity order.
    const pass = pickReversePass(due, { now: NOW, random: () => 0 });
    expect(pass.map((w) => w.id)).not.toEqual([1, 2, 3, 4, 5]);
  });

  it("is empty when nothing is due and nothing is eligible", () => {
    expect(pickReversePass([word(1, 0), word(2, 5, { reverse: card(at(HOUR)) })], { now: NOW })).toEqual([]);
  });
});

describe("reversePracticePool", () => {
  it("takes words with a reverse card and words ready for their first", () => {
    const words = [word(1, 0), word(2, 1), word(3, 2), word(4, 0, { reverse: card(at(HOUR)) })];
    expect(ids(reversePracticePool(words, NOW))).toEqual([3, 4]);
  });

  it("takes a card whether or not its reverse schedule is due", () => {
    const words = [word(1, 5, { reverse: card(at(-HOUR)) }), word(2, 5, { reverse: card(at(HOUR)) })];
    expect(ids(reversePracticePool(words, NOW))).toEqual([1, 2]);
  });

  it("holds back a word whose forward card is due, as the graded pass does", () => {
    const words = [word(1, 5, { next_review_at: at(-HOUR) }), word(2, 5, { next_review_at: at(-HOUR), reverse: card(at(HOUR)) }), word(3, 5)];
    expect(ids(reversePracticePool(words, NOW))).toEqual([3]);
    // Held back is not locked: the home screen still says nothing about unlocking.
    expect(reverseUnlocked(words.slice(0, 2))).toBe(true);
  });
});

describe("pickReversePractice", () => {
  it("caps a pass at the session size", () => {
    expect(REVERSE_PRACTICE_SIZE).toBe(12);
    expect(pickReversePractice(many(30), new Set(), { now: NOW })).toHaveLength(12);
  });

  it("never picks a word reverse practice has not reached", () => {
    const words = [...many(3), word(99, 1)];
    expect(ids(pickReversePractice(words, new Set(), { now: NOW }))).toEqual([1, 2, 3]);
  });

  it("returns nothing when no word qualifies", () => {
    const seen = new Set();
    expect(pickReversePractice([word(1, 0), word(2, 1)], seen, { now: NOW })).toEqual([]);
    expect(seen.size).toBe(0);
  });

  it("moves on to unseen words in the next session", () => {
    const words = many(24);
    const seen = new Set();
    const first = ids(pickReversePractice(words, seen, { now: NOW }));
    const second = ids(pickReversePractice(words, seen, { now: NOW }));
    expect(first.filter((id) => second.includes(id))).toEqual([]);
    expect(seen.size).toBe(24);
  });

  it("tops a short last round up from words already seen", () => {
    const words = many(15);
    const seen = new Set();
    const first = ids(pickReversePractice(words, seen, { now: NOW }));
    const leftOver = ids(words).filter((id) => !first.includes(id));
    const second = ids(pickReversePractice(words, seen, { now: NOW }));
    expect(second).toHaveLength(12);
    expect(new Set(second).size).toBe(12);
    // The three not drawn the first time are all in.
    expect(leftOver).toHaveLength(3);
    for (const id of leftOver) expect(second).toContain(id);
  });

  it("starts the cycle over once every word has been seen", () => {
    const words = many(5);
    const seen = new Set([1, 2, 3, 4, 5]);
    expect(ids(pickReversePractice(words, seen, { now: NOW }))).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("reverseOffer", () => {
  it("offers the graded pass while it has cards", () => {
    const words = [word(1, 5, { reverse: card(at(-HOUR)) }), word(2, 5, { reverse: card(at(HOUR)) })];
    expect(reverseOffer(words, NOW)).toEqual({ graded: true, count: 1 });
  });

  it("falls back to ungraded practice once nothing is left to grade", () => {
    // Nothing due, and today's new cards used up.
    const words = many(15, { reverse: card(at(HOUR), at(-HOUR)) });
    expect(reverseOffer(words, NOW)).toEqual({ graded: false, count: REVERSE_PRACTICE_SIZE });
  });

  it("offers nothing before reverse practice is unlocked", () => {
    expect(reverseOffer([word(1, 0), word(2, 1)], NOW)).toEqual({ graded: false, count: 0 });
  });
});

describe("scope", () => {
  const chapter = (w) => w.labels?.includes("Ch 3");
  const tagged = (w) => ({ ...w, labels: ["Ch 3"] });

  it("draws a graded pass only from words in scope", () => {
    const ws = [tagged(word(1)), word(2), tagged(word(3, 0, { reverse: card(at(-HOUR)) })), word(4, 0, { reverse: card(at(-HOUR)) })];
    expect(ids(pickReversePass(ws, { now: NOW, scope: chapter }))).toEqual([1, 3]);
    expect(reverseCounts(ws, NOW, { scope: chapter })).toEqual({ due: 1, fresh: 1 });
  });

  it("counts today's cap over the whole list, so switching scope starts no extra cards", () => {
    // The cap is spent by cards started today outside the scope.
    const startedToday = many(REVERSE_NEW_PER_DAY, { reverse: card(at(24 * HOUR), at(-HOUR)) });
    const ws = [...startedToday.map((w) => ({ ...w, id: w.id + 100 })), tagged(word(1))];
    expect(reverseCounts(ws, NOW, { scope: chapter }).fresh).toBe(0);
    expect(pickReversePass(ws, { now: NOW, scope: chapter })).toEqual([]);
  });

  it("draws ungraded practice only from words in scope", () => {
    const ws = [tagged(word(1)), word(2), word(3)];
    const offer = reverseOffer(ws.map((w) => ({ ...w, reverse: card(at(24 * HOUR)) })), NOW, { scope: chapter });
    expect(offer).toEqual({ graded: false, count: 1 });
    expect(ids(pickReversePractice(ws, new Set(), { now: NOW, scope: chapter }))).toEqual([1]);
  });
});
