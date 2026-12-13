import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ session: null, sql: null, afterTasks: [] }));

// after() needs a live request scope; collecting the callbacks lets a test
// run them, and shows that the reply did not wait for them.
vi.mock("next/server", () => ({ after: (fn) => mocks.afterTasks.push(fn) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: () => Promise.resolve({ data: mocks.session }) }),
}));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));

const { POST } = await import("../route.js");

const makeRequest = (body) => ({ json: () => Promise.resolve(body) });

// next_review_at is NOT NULL in the schema, and the guarded update compares
// against it, so a fixture without one is not a row this route can see.
const CARD = {
  id: 7,
  user_id: "u1",
  base: "juosta",
  ease_factor: 2.5,
  interval_days: 6,
  review_count: 2,
  next_review_at: new Date("2026-08-13T06:00:00.123456Z"),
};

describe("POST /api/reviews", () => {
  beforeEach(() => {
    mocks.session = { user: { id: "u1" } };
    mocks.sql = fakeSql();
    mocks.afterTasks.length = 0;
  });

  it("returns 401 when signed out", async () => {
    mocks.session = null;
    const res = await POST(makeRequest({ wordId: 7, grade: 5 }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
  });

  it("rejects a non-numeric grade instead of writing NaN", async () => {
    const res = await POST(makeRequest({ wordId: 7, grade: "x" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid grade");
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("rejects an out-of-range grade", async () => {
    const res = await POST(makeRequest({ wordId: 7, grade: 100 }));
    expect(res.status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("rejects a missing or malformed wordId", async () => {
    for (const wordId of [undefined, "7", 1.5, -2]) {
      mocks.sql = fakeSql();
      const res = await POST(makeRequest({ wordId, grade: 5 }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid wordId");
    }
  });

  it("returns 404 when the word belongs to someone else", async () => {
    mocks.sql = fakeSql([[]]);
    const res = await POST(makeRequest({ wordId: 7, grade: 5 }));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not found");
  });

  it("grades the card and returns only its new schedule", async () => {
    // RETURNING * hands back the whole row, example included; none of it but
    // the schedule may reach the browser, where it could overwrite a newer edit.
    // Every schedule column differs from CARD, so a reply built from the
    // pre-grade read would not match.
    const NEXT = new Date("2026-08-28T06:00:00.123Z");
    const updated = { ...CARD, ease_factor: 2.6, interval_days: 15, next_review_at: NEXT, review_count: 3, example: "Hän juoksee.", translations: ["to run"] };
    mocks.sql = fakeSql([[CARD], [updated]]);

    const res = await POST(makeRequest({ wordId: 7, grade: 5 }));
    expect(res.status).toBe(200);
    // Compared after a JSON round-trip: timestamps reach the client as strings.
    expect((await res.json()).word).toEqual(JSON.parse(JSON.stringify({
      id: 7, ease_factor: 2.6, interval_days: 15, next_review_at: NEXT, review_count: 3,
    })));
  });

  it("scopes both queries to the signed-in user", async () => {
    mocks.sql = fakeSql([[CARD], [CARD]]);
    await POST(makeRequest({ wordId: 7, grade: 3 }));

    expect(mocks.sql.calls[0].values).toEqual([7, "u1"]);
    expect(mocks.sql.calls[1].values).toContain("u1");
  });
  describe("with the schedule the tab showed", () => {
    const SHOWN = "2026-08-13T06:00:00.123Z";

    it("guards the write on it", async () => {
      // The stored row is the card as the tab saw it: the read and the guard agree.
      mocks.sql = fakeSql([[CARD], [{ ...CARD, interval_days: 15 }]]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, expectedNextReviewAt: SHOWN }));
      expect(res.status).toBe(200);
      expect(mocks.sql.calls[1].values).toContain(SHOWN);
    });

    it("answers 409 with the current schedule when the card was graded since", async () => {
      // Graded on the bot after the tab loaded: the stored row has moved on, so
      // the guarded update matches nothing, and the re-read is what comes back.
      const MOVED = { ...CARD, interval_days: 15, review_count: 3, next_review_at: new Date("2026-08-28T06:00:00.123Z"), example: "Hän juoksee." };
      mocks.sql = fakeSql([[MOVED], [], [MOVED]]);
      const res = await POST(makeRequest({ wordId: 7, grade: 1, expectedNextReviewAt: SHOWN }));
      expect(res.status).toBe(409);
      expect((await res.json()).word).toEqual(JSON.parse(JSON.stringify({
        id: 7, ease_factor: 2.5, interval_days: 15, next_review_at: MOVED.next_review_at, review_count: 3,
      })));
      expect(mocks.sql.calls[2].values).toEqual([7, "u1"]);
    });

    it("still answers 404 for a card that is gone", async () => {
      mocks.sql = fakeSql([[]]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, expectedNextReviewAt: SHOWN }));
      expect(res.status).toBe(404);
    });

    it("rejects a malformed value before any query", async () => {
      for (const expectedNextReviewAt of ["soon", "1", "2024", 12345, null]) {
        mocks.sql = fakeSql();
        const res = await POST(makeRequest({ wordId: 7, grade: 5, expectedNextReviewAt }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe("Invalid expectedNextReviewAt");
        expect(mocks.sql.calls).toHaveLength(0);
      }
    });
  });

  describe("in reverse", () => {
    const REV = {
      word_id: 7, direction: "reverse", user_id: "u1",
      ease_factor: 2.2, interval_days: 3, review_count: 2, lapses: 1,
      next_review_at: new Date("2026-08-20T06:00:00.123Z"),
      created_at: new Date("2026-08-01T06:00:00.000Z"),
    };
    const nested = (row) => JSON.parse(JSON.stringify({
      id: 7,
      reverse: {
        ease_factor: row.ease_factor, interval_days: row.interval_days, next_review_at: row.next_review_at,
        review_count: row.review_count, lapses: row.lapses, created_at: row.created_at,
      },
    }));

    it("requires the guard, null or a timestamp, before any query", async () => {
      for (const expectedNextReviewAt of [undefined, "soon", 12345]) {
        mocks.sql = fakeSql();
        const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt }));
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe("Invalid expectedNextReviewAt");
        expect(mocks.sql.calls).toHaveLength(0);
      }
    });

    it("answers before the review log is written, and writes it afterwards", async () => {
      mocks.sql = fakeSql([[REV], []]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt: null }));
      expect(res.status).toBe(200);
      expect(mocks.sql.calls).toHaveLength(1);
      await Promise.all(mocks.afterTasks.splice(0).map((fn) => fn()));
      expect(mocks.sql.calls[1].text).toMatch(/^INSERT INTO review_log/);
    });

    it("rejects an unknown direction before any query", async () => {
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "sideways" }));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid direction");
      expect(mocks.sql.calls).toHaveLength(0);
    });

    it("answers with the card's schedule nested under reverse, and nothing of the word", async () => {
      const graded = { ...REV, interval_days: 7, review_count: 3, next_review_at: new Date("2026-08-27T06:00:00.123Z") };
      mocks.sql = fakeSql([[REV], [graded], []]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt: "2026-08-20T06:00:00.123Z" }));
      expect(res.status).toBe(200);
      expect((await res.json()).word).toEqual(nested(graded));
      expect(mocks.sql.calls[1].text).toMatch(/^UPDATE cards/);
    });

    it("takes null as a first reverse review", async () => {
      mocks.sql = fakeSql([[REV], []]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt: null }));
      expect(res.status).toBe(200);
      expect(mocks.sql.calls[0].text).toMatch(/^INSERT INTO cards/);
    });

    it("answers 409 with the card that appeared since a first review was shown", async () => {
      mocks.sql = fakeSql([[], [REV]]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt: null }));
      expect(res.status).toBe(409);
      expect((await res.json()).word).toEqual(nested(REV));
      expect(mocks.sql.calls[1].text).toMatch(/FROM cards/);
    });

    it("answers 404 when the word is not the reader's", async () => {
      mocks.sql = fakeSql([[], []]);
      const res = await POST(makeRequest({ wordId: 7, grade: 5, direction: "reverse", expectedNextReviewAt: null }));
      expect(res.status).toBe(404);
    });
  });
});
