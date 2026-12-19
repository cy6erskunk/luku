/**
 * The vocabulary route — the one place user data is written. Every case here
 * is about the two things a caller must not be able to influence: whose rows
 * are read, written and deleted, and what a malformed body or query is allowed
 * to store.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ session: null, sql: null }));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: () => Promise.resolve({ data: mocks.session }) }),
}));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));

const { GET, POST, DELETE, PATCH } = await import("../route.js");

const WORD = {
  id: 7,
  user_id: "u1",
  base: "juosta",
  translations: ["to run"],
  pos: "verb",
  forms: [{ word: "juoksin", translation: "I ran" }],
  example: "Minä juoksin.",
  example_translation: "I ran.",
  next_review_at: "2026-08-13T06:00:00.000Z",
};

const postRequest = (body) => ({ json: () => Promise.resolve(body) });
const deleteRequest = (id) =>
  ({ url: `https://luku.test/api/words${id === undefined ? "" : `?id=${encodeURIComponent(id)}`}` });

beforeEach(() => {
  mocks.session = { user: { id: "u1" } };
  mocks.sql = fakeSql();
});

describe("GET /api/words", () => {
  it("returns 401 when signed out", async () => {
    mocks.session = null;
    const res = await GET();

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("returns the saved words", async () => {
    mocks.sql = fakeSql([[WORD]]);
    const res = await GET();

    expect(res.status).toBe(200);
    // A row with no card columns at all reads as a word with no reverse card.
    expect((await res.json()).words).toEqual([{ ...WORD, reverse: null }]);
  });

  it("scopes the list to the signed-in user and orders it by when it is next due", async () => {
    mocks.sql = fakeSql([[]]);
    await GET();

    expect(mocks.sql.calls[0].values).toEqual(["u1"]);
    expect(mocks.sql.calls[0].text).toContain("ORDER BY w.next_review_at ASC");
  });

  it("nests each word's reverse card, scoped to the same user and direction", async () => {
    mocks.sql = fakeSql([[]]);
    await GET();

    const { text } = mocks.sql.calls[0];
    expect(text).toMatch(/LEFT JOIN cards c ON c\.word_id = w\.id AND c\.user_id = w\.user_id AND c\.direction = 'reverse'/);
    expect(text).toContain("c.next_review_at AS reverse_next_review_at");
  });

  it("nests the card's columns under reverse, and gives null to a word without one", async () => {
    // Dates, as the driver returns them, so they reach the browser in the
    // same millisecond form as the forward schedule.
    const NEXT = new Date("2026-12-20T06:00:00.123Z");
    const CREATED = new Date("2026-12-01T06:00:00.000Z");
    const withCard = {
      ...WORD, reverse_word_id: WORD.id, reverse_ease_factor: 2.6, reverse_interval_days: 6,
      reverse_review_count: 2, reverse_lapses: 1, reverse_next_review_at: NEXT, reverse_created_at: CREATED,
    };
    const without = {
      ...WORD, id: 99, reverse_word_id: null, reverse_ease_factor: null, reverse_interval_days: null,
      reverse_review_count: null, reverse_lapses: null, reverse_next_review_at: null, reverse_created_at: null,
    };
    mocks.sql = fakeSql([[withCard, without]]);
    const { words } = await (await GET()).json();

    expect(words[0]).toEqual(JSON.parse(JSON.stringify({
      ...WORD,
      reverse: { ease_factor: 2.6, interval_days: 6, review_count: 2, lapses: 1, next_review_at: NEXT, created_at: CREATED },
    })));
    expect(words[0].reverse.next_review_at).toBe("2026-12-20T06:00:00.123Z");
    expect(words[1]).toEqual({ ...WORD, id: 99, reverse: null });
  });

  it("still serves the list when the database has no cards table yet", async () => {
    const missing = Object.assign(new Error('relation "cards" does not exist'), { code: "42P01" });
    mocks.sql = fakeSql([missing, [WORD]]);
    const res = await GET();

    expect(res.status).toBe(200);
    expect((await res.json()).words).toEqual([WORD]);
    expect(mocks.sql.calls[1].text).not.toContain("cards");
  });

  it("does not hide any other failure behind that fallback", async () => {
    mocks.sql = fakeSql([Object.assign(new Error("boom"), { code: "57P01" })]);
    await expect(GET()).rejects.toThrow("boom");
    expect(mocks.sql.calls).toHaveLength(1);
  });
});

describe("DELETE /api/words", () => {
  it("returns 401 when signed out", async () => {
    mocks.session = null;
    const res = await DELETE(deleteRequest(7));

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("returns 400 when no id was given", async () => {
    for (const missing of [undefined, ""]) {
      mocks.sql = fakeSql();
      const res = await DELETE(deleteRequest(missing));

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Missing id");
      expect(mocks.sql.calls).toHaveLength(0);
    }
  });

  it("rejects an id that is not a plain positive integer, without touching the database", async () => {
    // Number.parseInt alone would read "7abc" as 7 and "1.5" as 1, so the
    // round-trip check is what keeps a partial parse out of the query.
    for (const bad of ["abc", "1.5", "-2", "0", "007", "7abc", " 7"]) {
      mocks.sql = fakeSql();
      const res = await DELETE(deleteRequest(bad));

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid id");
      expect(mocks.sql.calls).toHaveLength(0);
    }
  });

  it("returns 404 when the row is not the caller's to delete", async () => {
    mocks.sql = fakeSql([[]]);
    const res = await DELETE(deleteRequest(42));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not found");
  });

  it("deletes the row for the signed-in user only", async () => {
    // Two digits on purpose: a wrong parse radix reads "42" as something else
    // and the round-trip check then rejects an id that is perfectly valid.
    mocks.sql = fakeSql([[{ id: 42 }]]);
    const res = await DELETE(deleteRequest(42));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mocks.sql.calls[0].text).toContain("DELETE FROM words");
    expect(mocks.sql.calls[0].values).toEqual([42, "u1"]);
  });
});

describe("POST /api/words", () => {
  const BODY = {
    word: "juoksin",
    base: "juosta",
    translations: ["to run"],
    pos: "verb",
    formTranslation: "I ran",
    example: "Minä juoksin.",
    example_translation: "I ran.",
  };

  /** The insert's bound values, in the order route.js supplies them. */
  const inserted = () => {
    const [userId, base, translations, pos, forms, example, exampleTranslation] = mocks.sql.calls[0].values;
    return { userId, base, translations, pos, forms: JSON.parse(forms), example, exampleTranslation };
  };

  it("returns 401 when signed out", async () => {
    mocks.session = null;
    const res = await POST(postRequest(BODY));

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("Unauthorized");
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("returns the stored row", async () => {
    mocks.sql = fakeSql([[WORD]]);
    const res = await POST(postRequest(BODY));

    expect(res.status).toBe(200);
    expect((await res.json()).word).toEqual(WORD);
  });

  it("returns null rather than undefined when the write returned no row", async () => {
    mocks.sql = fakeSql([[]]);
    expect((await (await POST(postRequest(BODY))).json()).word).toBeNull();
  });

  it("stores the row against the session's user, not anything the body claims", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, user_id: "someone-else" }));

    expect(inserted().userId).toBe("u1");
    expect(mocks.sql.calls[0].values).not.toContain("someone-else");
  });

  it("records the tapped inflection and its translation", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));

    const { base, forms } = inserted();
    expect(base).toBe("juosta");
    expect(forms).toEqual([{ word: "juoksin", translation: "I ran" }]);
  });

  it("records the inflection with a null translation when none came back", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, formTranslation: undefined }));

    expect(inserted().forms).toEqual([{ word: "juoksin", translation: null }]);
  });

  it("records no inflection when the tapped word is the base form", async () => {
    mocks.sql = fakeSql([[WORD]]);
    // Capitalised at the start of a sentence — still the base form, not an
    // inflection worth listing under "seen in text".
    await POST(postRequest({ ...BODY, word: "Juosta" }));

    expect(inserted().forms).toEqual([]);
  });

  it("falls back to the tapped word when no base form was resolved", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, base: undefined }));

    const { base, forms } = inserted();
    expect(base).toBe("juoksin");
    expect(forms).toEqual([]);
  });

  it("defaults an unknown part of speech instead of writing null", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, pos: undefined }));

    expect(inserted().pos).toBe("other");
  });

  it("writes a missing example as null", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, example: undefined, example_translation: undefined }));

    const { example, exampleTranslation } = inserted();
    expect(example).toBeNull();
    expect(exampleTranslation).toBeNull();
  });

  it("upserts on the word rather than duplicating it", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));

    expect(mocks.sql.calls[0].text).toContain("ON CONFLICT (user_id, base) DO UPDATE");
  });

  it("keeps the inflections already recorded, and does not list one twice", async () => {
    // Tapping the same word again must not wipe the forms collected on earlier
    // scans, and tapping the same inflection twice must not list it twice.
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));

    const { text } = mocks.sql.calls[0];
    expect(text).toContain("WHEN jsonb_array_length(EXCLUDED.forms) = 0 THEN words.forms");
    expect(text).toContain("lower(f->>'word') = lower(EXCLUDED.forms->0->>'word')");
    expect(text).toContain("ELSE words.forms || EXCLUDED.forms");
  });

  it("keeps the stored example when the new one is empty", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));

    const { text } = mocks.sql.calls[0];
    expect(text).toContain("example = COALESCE(EXCLUDED.example, words.example)");
  });

  it("writes one statement, so a half-applied save is not possible", async () => {
    // The HTTP driver has no transactions: anything split across two tagged
    // templates can land half-done.
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));

    expect(mocks.sql.calls).toHaveLength(1);
  });
});

describe("POST /api/words – labels", () => {
  const BODY = { word: "koira", base: "koira", translations: ["dog"], pos: "noun" };

  it("does not name the labels column when the save carries none", async () => {
    // A database that has not had the labels migration must still take
    // ordinary saves; naming the column there would fail every one.
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest(BODY));
    await POST(postRequest({ ...BODY, labels: [] }));

    for (const call of mocks.sql.calls) expect(call.text).not.toContain("labels");
  });

  it("stores the normalized labels in the same statement as the word", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, labels: ["  Chapter   3 ", "chapter 3", "Food"] }));

    expect(mocks.sql.calls).toHaveLength(1);
    const { text, values } = mocks.sql.calls[0];
    expect(text).toContain("INSERT INTO words (user_id, base, translations, pos, forms, example, example_translation, labels)");
    expect(values.at(-1)).toEqual(["Chapter 3", "Food"]);
    expect(values[0]).toBe("u1");
  });

  it("adds to a re-saved word's labels instead of replacing them", async () => {
    mocks.sql = fakeSql([[WORD]]);
    await POST(postRequest({ ...BODY, labels: ["Food"] }));

    const { text } = mocks.sql.calls[0];
    expect(text).toContain("labels = words.labels || ARRAY(");
    expect(text).toContain("WHERE lower(a) NOT IN (SELECT lower(l) FROM unnest(words.labels) AS l)");
  });

  it.each([
    ["a non-array", "Food"],
    ["a blank label", ["Food", " "]],
    ["an overlong label", ["a".repeat(41)]],
    ["too many labels", Array.from({ length: 21 }, (_, i) => `l${i}`)],
  ])("rejects %s without touching the database", async (_label, labels) => {
    const res = await POST(postRequest({ ...BODY, labels }));

    expect(res.status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("answers 422 when the word would carry more labels than allowed", async () => {
    mocks.sql = fakeSql([Object.assign(new Error("check"), { code: "23514" })]);
    const res = await POST(postRequest({ ...BODY, labels: ["Food"] }));

    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/at most 20 labels/);
  });

  it("does not turn any other failure into a 422", async () => {
    mocks.sql = fakeSql([Object.assign(new Error("boom"), { code: "42703" })]);
    await expect(POST(postRequest({ ...BODY, labels: ["Food"] }))).rejects.toThrow("boom");
  });
});

describe("PATCH /api/words", () => {
  // The body arrives padded, as text pasted from elsewhere would; the row is
  // what the database hands back after the route has trimmed it. Kept
  // different on purpose, so a route echoing its input cannot pass for one
  // returning the stored row.
  const BODY = { id: 7, example: "  Isä toipuu flunssasta.  ", example_translation: " Dad is recovering from the flu. " };
  const ROW = { id: 7, example: "Isä toipuu flunssasta.", example_translation: "Dad is recovering from the flu." };

  it("returns 401 when signed out", async () => {
    mocks.session = null;
    const res = await PATCH(postRequest(BODY));

    expect(res.status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("stores the trimmed example against the session's user", async () => {
    mocks.sql = fakeSql([[ROW]]);
    await PATCH(postRequest({ ...BODY, user_id: "someone-else" }));

    expect(mocks.sql.calls[0].values).toEqual([ROW.example, ROW.example_translation, 7, "u1"]);
  });

  it("returns the stored row, not the body it was sent", async () => {
    mocks.sql = fakeSql([[ROW]]);
    const res = await PATCH(postRequest(BODY));

    expect(res.status).toBe(200);
    expect((await res.json()).word).toEqual(ROW);
  });

  it("writes only the example columns, leaving the schedule alone", async () => {
    mocks.sql = fakeSql([[ROW]]);
    await PATCH(postRequest(BODY));

    const { text } = mocks.sql.calls[0];
    expect(text).toMatch(/^UPDATE words SET example = \$1, example_translation = \$2\s+WHERE/);
    expect(text).not.toContain("next_review_at");
  });

  it("stores a missing translation as null", async () => {
    mocks.sql = fakeSql([[ROW]]);
    await PATCH(postRequest({ ...BODY, example_translation: undefined }));

    expect(mocks.sql.calls[0].values[1]).toBeNull();
  });

  it("returns 404 when the word is not the user's", async () => {
    mocks.sql = fakeSql([[]]);
    expect((await PATCH(postRequest(BODY))).status).toBe(404);
  });

  it.each([
    ["a missing id", { ...BODY, id: undefined }],
    ["a string id", { ...BODY, id: "7" }],
    ["an empty example", { ...BODY, example: "  " }],
    ["a non-string example", { ...BODY, example: 5 }],
    ["an overlong example", { ...BODY, example: "a".repeat(501) }],
    ["a non-string translation", { ...BODY, example_translation: ["x"] }],
  ])("rejects %s without touching the database", async (_label, body) => {
    const res = await PATCH(postRequest(body));

    expect(res.status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });
});

describe("PATCH /api/words – labels", () => {
  // The body arrives unnormalized; the row is what the database computed.
  // Kept different, so a route echoing its input cannot pass.
  const BODY = { id: 7, addLabels: ["  Chapter  3 "], removeLabels: ["food"] };
  const ROW = { id: 7, labels: ["Animals", "Chapter 3"] };

  it("returns 401 when signed out", async () => {
    mocks.session = null;
    expect((await PATCH(postRequest(BODY))).status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("sends the changes, normalized, scoped to the session's user", async () => {
    mocks.sql = fakeSql([[ROW]]);
    await PATCH(postRequest({ ...BODY, user_id: "someone-else" }));

    expect(mocks.sql.calls[0].values).toEqual([["food"], ["Chapter 3"], 7, "u1"]);
  });

  it("returns the stored labels, not the body it was sent", async () => {
    mocks.sql = fakeSql([[ROW]]);
    const res = await PATCH(postRequest(BODY));

    expect(res.status).toBe(200);
    expect((await res.json()).word).toEqual(ROW);
  });

  it("computes the list from the row's own column, and writes nothing else", async () => {
    // Computed inside the UPDATE, so two edits racing onto one row both land.
    mocks.sql = fakeSql([[ROW]]);
    await PATCH(postRequest(BODY));

    const { text } = mocks.sql.calls[0];
    expect(text).toMatch(/^UPDATE words SET labels = ARRAY\(\s+SELECT l FROM unnest\(labels\)/);
    expect(text).toContain("RETURNING id, labels");
    expect(text).not.toMatch(/example|next_review_at|translations/);
  });

  it("takes only additions, or only removals", async () => {
    mocks.sql = fakeSql([[ROW], [ROW]]);
    await PATCH(postRequest({ id: 7, addLabels: ["Food"] }));
    await PATCH(postRequest({ id: 7, removeLabels: ["Food"] }));

    expect(mocks.sql.calls.map((c) => c.values.slice(0, 2))).toEqual([[[], ["Food"]], [["Food"], []]]);
  });

  it("returns 404 when the word is not the user's", async () => {
    mocks.sql = fakeSql([[]]);
    expect((await PATCH(postRequest(BODY))).status).toBe(404);
  });

  it("answers 422 when the word would carry more labels than allowed", async () => {
    mocks.sql = fakeSql([Object.assign(new Error("check"), { code: "23514" })]);
    expect((await PATCH(postRequest(BODY))).status).toBe(422);
  });

  it.each([
    ["a missing id", { ...BODY, id: undefined }],
    ["nothing to change", { id: 7, addLabels: [], removeLabels: [] }],
    ["a blank label", { id: 7, addLabels: [" "] }],
    ["a non-array", { id: 7, addLabels: "Food" }],
    ["the same label added and removed", { id: 7, addLabels: ["Food"], removeLabels: ["FOOD"] }],
    ["an example change alongside", { ...BODY, example: "Minä juoksin." }],
    ["a null body", null],
    ["a string body", "Food"],
  ])("rejects %s without touching the database", async (_label, body) => {
    const res = await PATCH(postRequest(body));

    expect(res.status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });
});
