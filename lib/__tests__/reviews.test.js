import { describe, it, expect, vi } from "vitest";
import {
  countDueWords,
  getReverseCard,
  getWord,
  gradeWord,
  isValidGrade,
  isValidWordId,
  listDueWords,
  nextDueWord,
  SITTING_MINUTES,
} from "../reviews.js";
import { fakeSql } from "./helpers/fakeSql.js";
import { SCHEDULE_FIELDS } from "../shared/schedule.js";

const CARD = {
  id: 7,
  user_id: "u1",
  base: "juosta",
  translations: ["to run"],
  ease_factor: 2.5,
  interval_days: 6,
  review_count: 2,
  next_review_at: "2026-08-13T06:00:00.000Z",
};

describe("isValidGrade", () => {
  it("accepts only the three grades the UI offers", () => {
    expect(isValidGrade(1)).toBe(true);
    expect(isValidGrade(3)).toBe(true);
    expect(isValidGrade(5)).toBe(true);
  });

  it("rejects out-of-range, non-numeric and missing grades", () => {
    for (const bad of [0, 2, 4, 6, 100, -1, "5", null, undefined, NaN, {}]) {
      expect(isValidGrade(bad)).toBe(false);
    }
  });
});

describe("isValidWordId", () => {
  it("accepts positive safe integers", () => {
    expect(isValidWordId(1)).toBe(true);
    expect(isValidWordId(9999)).toBe(true);
  });

  it("rejects zero, negatives, floats, strings and missing ids", () => {
    for (const bad of [0, -3, 1.5, "7", null, undefined, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(isValidWordId(bad)).toBe(false);
    }
  });
});

describe("countDueWords", () => {
  it("returns the count for the user", async () => {
    const sql = fakeSql([[{ count: 4 }]]);
    expect(await countDueWords(sql, "u1")).toBe(4);
    expect(sql.calls[0].values).toEqual(["u1"]);
  });

  it("returns 0 when the query yields no row", async () => {
    expect(await countDueWords(fakeSql([[]]), "u1")).toBe(0);
  });
});

describe("listDueWords", () => {
  it("scopes to the user and passes the limit", async () => {
    const sql = fakeSql([[CARD]]);
    const rows = await listDueWords(sql, "u1", 25);
    expect(rows).toEqual([CARD]);
    expect(sql.calls[0].values).toEqual(["u1", SITTING_MINUTES, 25]);
    expect(sql.calls[0].text).toContain("next_review_at <= NOW()");
  });

  it("defaults to a limit of 50", async () => {
    const sql = fakeSql([[]]);
    await listDueWords(sql, "u1");
    expect(sql.calls[0].values).toEqual(["u1", SITTING_MINUTES, 50]);
  });

  // Oldest-first replayed one order every session, because cards graded in a
  // sitting are scheduled seconds apart and come due together.
  it("draws due cards at random rather than oldest first", async () => {
    const sql = fakeSql([[]]);
    await listDueWords(sql, "u1");
    const { text } = sql.calls[0];
    expect(text).toMatch(/ORDER BY[\s\S]*random\(\)/);
    expect(text).not.toMatch(/ORDER BY\s+next_review_at ASC/);
  });

  // What Again writes: interval 0 and a lapse. A never-graded card shares the
  // interval but has no lapse, so it must not be held back with them.
  it("holds cards failed this sitting back, in the order they failed", async () => {
    const sql = fakeSql([[]]);
    await listDueWords(sql, "u1");
    const { text } = sql.calls[0];
    expect(text).toMatch(/WHEN interval_days = 0 AND lapses > 0\s+AND next_review_at > NOW\(\) - \(\$2 \|\| ' minutes'\)::interval\s+THEN next_review_at\s+END ASC NULLS FIRST,\s+random\(\)/);
  });
});

describe("nextDueWord", () => {
  it("returns a single due card", async () => {
    const sql = fakeSql([[CARD]]);
    expect(await nextDueWord(sql, "u1")).toEqual(CARD);
    expect(sql.calls[0].values).toEqual(["u1", SITTING_MINUTES, 1]);
  });

  it("returns null when nothing is due", async () => {
    expect(await nextDueWord(fakeSql([[]]), "u1")).toBeNull();
  });
});

describe("getWord", () => {
  it("scopes the lookup by both id and user", async () => {
    const sql = fakeSql([[CARD]]);
    await getWord(sql, "u1", 7);
    expect(sql.calls[0].values).toEqual([7, "u1"]);
  });

  it("returns null for a word belonging to someone else", async () => {
    expect(await getWord(fakeSql([[]]), "u2", 7)).toBeNull();
  });
});

describe("gradeWord", () => {
  it("returns null and does not update when the word is not found", async () => {
    const sql = fakeSql([[]]);
    expect(await gradeWord(sql, "u1", 7, 5)).toBeNull();
    expect(sql.calls).toHaveLength(1);
  });

  it("writes the SRS result computed from the loaded card", async () => {
    const updated = { ...CARD, interval_days: 15 };
    const sql = fakeSql([[CARD], [updated]]);

    expect(await gradeWord(sql, "u1", 7, 5)).toEqual(updated);

    const [easeFactor, intervalDays, nextReviewAt, reviewCount, lapses, id, userId] = sql.calls[1].values;
    expect(intervalDays).toBe(15);
    expect(reviewCount).toBe(3);
    expect(easeFactor).toBeGreaterThan(2.5);
    expect(nextReviewAt).toBeInstanceOf(Date);
    expect(lapses).toBe(0);
    expect(id).toBe(7);
    expect(userId).toBe("u1");
  });

  it("guards the update on the schedule it read, so a duplicate cannot re-apply", async () => {
    const sql = fakeSql([[CARD], [CARD]]);
    await gradeWord(sql, "u1", 7, 5);

    expect(sql.calls[1].text).toContain("date_trunc('milliseconds', next_review_at) = ");
    // The guard value is the card's schedule as it stood before grading.
    expect(sql.calls[1].values).toContain(CARD.next_review_at);
  });

  it("compares at the millisecond resolution the driver can actually round-trip", async () => {
    // TIMESTAMPTZ keeps microseconds but the driver hands JS a Date, so the
    // guard can only ever carry milliseconds. Comparing the stored value
    // as-is matched zero rows for every word still on `DEFAULT NOW()` — its
    // first review silently failed and the card came back next session.
    const card = { ...CARD, next_review_at: new Date("2026-08-13T06:00:00.123456Z") };
    const sql = fakeSql([[card], [card]]);
    await gradeWord(sql, "u1", 7, 1);

    expect(sql.calls[1].text).toContain("date_trunc('milliseconds', next_review_at) = ");
    expect(sql.calls[1].values).toContain("2026-08-13T06:00:00.123Z");
  });

  it("uses a caller-supplied guard when given one", async () => {
    const sql = fakeSql([[CARD], [CARD]]);
    await gradeWord(sql, "u1", 7, 5, { expectedNextReviewAt: "2026-01-01T00:00:00.000Z" });

    expect(sql.calls[1].values).toContain("2026-01-01T00:00:00.000Z");
  });

  it("refuses to write when the caller's guard is not a timestamp at all", async () => {
    const sql = fakeSql([[CARD], [CARD]]);
    expect(await gradeWord(sql, "u1", 7, 5, { expectedNextReviewAt: "not a date" })).toBeNull();
    expect(sql.calls).toHaveLength(1);
  });

  it("returns null when the guard matches nothing, meaning someone else graded it", async () => {
    const sql = fakeSql([[CARD], []]);
    expect(await gradeWord(sql, "u1", 7, 5)).toBeNull();
  });

  it("persists the incremented lapse count on a failure", async () => {
    // review_count is reset by the same write, so this column is the only
    // record that the failure happened at all.
    const sql = fakeSql([[{ ...CARD, lapses: 2 }], [CARD]]);
    await gradeWord(sql, "u1", 7, 1);
    const set = sql.calls[1].text.match(/\bSET\b([\s\S]*?)\bWHERE\b/i)[1];
    const position = [...set.matchAll(/(?:^|,)\s*(\w+)\s*=/g)].map((m) => m[1]).indexOf("lapses");

    expect(position).toBeGreaterThanOrEqual(0);
    expect(sql.calls[1].values[position]).toBe(3);
  });

  it("guards the lapse increment on the schedule it read, so a redelivery cannot re-count it", async () => {
    // Telegram redelivers an update on its own schedule, so the same Again can
    // arrive twice, and a counter is the sort of column a double-apply
    // corrupts silently rather than visibly.
    //
    // Asserted on the statement, not on a null return: fakeSql does not
    // evaluate the WHERE clause, so a test that only watched the reply would
    // stay green with the compare-and-swap deleted. What has to be true is
    // that the write carries the guard and sets the count to a value computed
    // once from the row it read.
    const sql = fakeSql([[{ ...CARD, lapses: 2 }], [CARD]]);
    await gradeWord(sql, "u1", 7, 1);

    const { text, values } = sql.calls[1];
    expect(text).toContain("date_trunc('milliseconds', next_review_at) =");
    const set = text.match(/\bSET\b([\s\S]*?)\bWHERE\b/i)[1];
    const written = [...set.matchAll(/(?:^|,)\s*(\w+)\s*=/g)].map((m) => m[1]);
    expect(values[written.indexOf("lapses")]).toBe(3);
  });

  it("resets the schedule on a failing grade", async () => {
    const sql = fakeSql([[CARD], [CARD]]);
    await gradeWord(sql, "u1", 7, 1);
    const [, intervalDays, , reviewCount] = sql.calls[1].values;
    expect(intervalDays).toBe(0);
    expect(reviewCount).toBe(0);
  });

  // /api/reviews sends the browser only SCHEDULE_FIELDS, so a column this
  // UPDATE starts writing without being added there would never reach it.
  // Read from the query that runs rather than the file, so layout and
  // refactoring do not matter.
  it("writes exactly the columns its reply to the browser carries", async () => {
    const sql = fakeSql([[CARD], [CARD]]);
    await gradeWord(sql, "u1", 7, 5);
    const update = sql.calls.find((c) => /^\s*UPDATE\b/i.test(c.text));
    const set = update.text.match(/\bSET\b([\s\S]*?)\bWHERE\b/i)[1];
    const written = [...set.matchAll(/(?:^|,)\s*(\w+)\s*=/g)].map((m) => m[1]);
    expect(written.sort()).toEqual([...SCHEDULE_FIELDS].sort());
  });
});

describe("gradeWord – review log", () => {
  it("appends the grade and the schedule it was computed from, once the update lands", async () => {
    const sql = fakeSql([[CARD], [CARD], []]);
    await gradeWord(sql, "u1", 7, 3);

    const log = sql.calls[2];
    expect(log.text).toMatch(/^INSERT INTO review_log/);
    expect(log.values).toEqual(["u1", 7, "forward", 3, 2.5, 6, 2]);
  });

  it("logs nothing when the guard refuses the grade", async () => {
    const sql = fakeSql([[CARD], []]);
    await gradeWord(sql, "u1", 7, 5);
    expect(sql.calls.some((c) => /review_log/.test(c.text))).toBe(false);
  });

  it("still answers with the graded row when the append fails, and hands the error over", async () => {
    // The schedule is written by then; failing the grade would only send the
    // caller into the guard on retry.
    const boom = new Error("relation \"review_log\" does not exist");
    const onLogError = vi.fn();
    const sql = fakeSql([[CARD], [CARD], boom]);
    expect(await gradeWord(sql, "u1", 7, 5, { onLogError })).toEqual(CARD);
    expect(onLogError).toHaveBeenCalledWith(boom);
  });
});

describe("gradeWord – deferring the log", () => {
  it("hands the append to defer, and returns without running it", async () => {
    const tasks = [];
    const sql = fakeSql([[CARD], [CARD], []]);
    expect(await gradeWord(sql, "u1", 7, 5, { defer: (t) => { tasks.push(t); } })).toEqual(CARD);
    expect(sql.calls).toHaveLength(2);

    await tasks[0]();
    expect(sql.calls[2].text).toMatch(/^INSERT INTO review_log/);
  });

  it("still reports a failed append once deferred", async () => {
    const tasks = [];
    const onLogError = vi.fn();
    const boom = new Error("gone");
    const sql = fakeSql([[CARD], [CARD], boom]);
    await gradeWord(sql, "u1", 7, 5, { defer: (t) => { tasks.push(t); }, onLogError });
    await tasks[0]();
    expect(onLogError).toHaveBeenCalledWith(boom);
  });
});

describe("gradeWord – reverse", () => {
  const REV = {
    word_id: 7,
    direction: "reverse",
    user_id: "u1",
    ease_factor: 2.2,
    interval_days: 3,
    review_count: 2,
    lapses: 1,
    next_review_at: "2026-08-20T06:00:00.000Z",
  };

  it("reads the card from cards, scoped by user and direction", async () => {
    const sql = fakeSql([[REV]]);
    expect(await getReverseCard(sql, "u1", 7)).toEqual(REV);
    expect(sql.calls[0].text).toMatch(/FROM cards\s+WHERE word_id = \$1 AND user_id = \$2 AND direction = 'reverse'/);
  });

  it("updates the cards row, never the words row, guarded on its own schedule", async () => {
    const sql = fakeSql([[REV], [REV], []]);
    await gradeWord(sql, "u1", 7, 5, { direction: "reverse", expectedNextReviewAt: REV.next_review_at });

    const update = sql.calls[1];
    expect(update.text).toMatch(/^UPDATE cards SET/);
    expect(update.text).toContain("date_trunc('milliseconds', next_review_at) = ");
    expect(update.values).toContain(REV.next_review_at);
    expect(sql.calls.some((c) => /UPDATE words/.test(c.text))).toBe(false);
    // Computed from the reverse card's schedule, not a forward one.
    const [ease, interval, , count] = update.values;
    expect(interval).toBe(Math.round(3 * 2.2));
    expect(count).toBe(3);
    expect(ease).toBeCloseTo(2.3);
    expect(sql.calls[2].values.slice(0, 4)).toEqual(["u1", 7, "reverse", 5]);
  });

  it("writes exactly the columns its reply to the browser carries", async () => {
    const sql = fakeSql([[REV], [REV], []]);
    await gradeWord(sql, "u1", 7, 5, { direction: "reverse" });
    const update = sql.calls.find((c) => /^\s*UPDATE\b/i.test(c.text));
    const set = update.text.match(/\bSET\b([\s\S]*?)\bWHERE\b/i)[1];
    const written = [...set.matchAll(/(?:^|,)\s*(\w+)\s*=/g)].map((m) => m[1]);
    expect(written.sort()).toEqual([...SCHEDULE_FIELDS].sort());
  });

  it("creates the card with its first grade, in one insert that is its own guard", async () => {
    const created = { ...REV, interval_days: 1, review_count: 1 };
    const sql = fakeSql([[created], []]);
    expect(await gradeWord(sql, "u1", 7, 5, { direction: "reverse", expectedNextReviewAt: null })).toEqual(created);

    // No read first: a card created in between must not be graded from a
    // schedule the caller never saw.
    const insert = sql.calls[0];
    expect(insert.text).toMatch(/^INSERT INTO cards/);
    expect(insert.text).toMatch(/FROM words WHERE id = \$\d+ AND user_id = \$\d+/);
    expect(insert.text).toContain("ON CONFLICT (word_id, direction) DO NOTHING");
    const [ease, interval, , count, lapses, id, user] = insert.values;
    expect([interval, count, lapses, id, user]).toEqual([1, 1, 0, 7, "u1"]);
    expect(ease).toBeCloseTo(2.6);
    // Logged with no prior schedule.
    expect(sql.calls[1].values).toEqual(["u1", 7, "reverse", 5, null, null, null]);
  });

  it("answers null when the first-review insert finds a card already there", async () => {
    const sql = fakeSql([[]]);
    expect(await gradeWord(sql, "u1", 7, 5, { direction: "reverse", expectedNextReviewAt: null })).toBeNull();
    expect(sql.calls).toHaveLength(1);
  });

  it("refuses a guard naming a schedule when there is no card", async () => {
    const sql = fakeSql([[]]);
    expect(await gradeWord(sql, "u1", 7, 5, { direction: "reverse", expectedNextReviewAt: REV.next_review_at })).toBeNull();
    expect(sql.calls).toHaveLength(1);
  });

  it("creates the card when the caller sent no guard and none exists", async () => {
    const sql = fakeSql([[], [REV], []]);
    expect(await gradeWord(sql, "u1", 7, 3, { direction: "reverse" })).toEqual(REV);
    expect(sql.calls[1].text).toMatch(/^INSERT INTO cards/);
  });
});
