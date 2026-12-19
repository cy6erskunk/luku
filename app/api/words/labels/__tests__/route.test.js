/**
 * Renaming and deleting a label across every word that carries it. What a
 * caller must not influence: whose words are touched, and whether a change
 * can land on some words and not others.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeSql } from "@/lib/__tests__/helpers/fakeSql.js";

const mocks = vi.hoisted(() => ({ session: null, sql: null }));

vi.mock("@/lib/auth/server", () => ({
  getAuth: () => ({ getSession: () => Promise.resolve({ data: mocks.session }) }),
}));
vi.mock("@/lib/db", () => ({ getDb: () => mocks.sql }));

const { PATCH, DELETE } = await import("../route.js");

const patchRequest = (body) => ({ json: () => Promise.resolve(body) });
const deleteRequest = (name) =>
  ({ url: `https://luku.test/api/words/labels${name === undefined ? "" : `?name=${encodeURIComponent(name)}`}` });

// What the database answers: the changed words' labels, already rewritten.
const CHANGED = [{ id: 7, labels: ["Chapter III", "Food"] }, { id: 9, labels: ["Chapter III"] }];

beforeEach(() => {
  mocks.session = { user: { id: "u1" } };
  mocks.sql = fakeSql();
});

describe("PATCH /api/words/labels (rename)", () => {
  it("returns 401 when signed out", async () => {
    mocks.session = null;
    expect((await PATCH(patchRequest({ from: "a", to: "b" }))).status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("renames in one statement, scoped to the session's user", async () => {
    mocks.sql = fakeSql([CHANGED]);
    await PATCH(patchRequest({ from: " chapter  3 ", to: "Chapter III", user_id: "someone-else" }));

    expect(mocks.sql.calls).toHaveLength(1);
    const { text, values } = mocks.sql.calls[0];
    expect(text).toMatch(/^UPDATE words SET labels = CASE/);
    expect(text).toContain("RETURNING id, labels");
    expect(values).toContain("u1");
    expect(values).not.toContain("someone-else");
    // Normalized before it is matched or stored.
    expect(values).toContain("chapter 3");
    expect(values).not.toContain(" chapter  3 ");
  });

  it("touches only the words carrying the label, matched case-insensitively", async () => {
    mocks.sql = fakeSql([CHANGED]);
    await PATCH(patchRequest({ from: "chapter 3", to: "Chapter III" }));

    expect(mocks.sql.calls[0].text).toMatch(/AND EXISTS \(SELECT 1 FROM unnest\(labels\) AS l WHERE lower\(l\) = lower\(\$\d+\)\)\s+RETURNING/);
  });

  it("merges onto a label the word already carries instead of listing it twice", async () => {
    mocks.sql = fakeSql([CHANGED]);
    await PATCH(patchRequest({ from: "new", to: "Food" }));

    const { text } = mocks.sql.calls[0];
    expect(text).toMatch(/WHEN EXISTS \(SELECT 1 FROM unnest\(labels\) AS l WHERE lower\(l\) = lower\(\$\d+\) AND lower\(l\) <> lower\(\$\d+\)\)/);
  });

  it("answers with the changed words' labels alone", async () => {
    mocks.sql = fakeSql([CHANGED]);
    const res = await PATCH(patchRequest({ from: "chapter 3", to: "Chapter III" }));

    expect(res.status).toBe(200);
    expect((await res.json()).words).toEqual(CHANGED);
  });

  it.each([
    ["a missing from", { to: "b" }],
    ["a blank to", { from: "a", to: "  " }],
    ["an overlong to", { from: "a", to: "x".repeat(41) }],
    ["a non-string", { from: ["a"], to: "b" }],
  ])("rejects %s without touching the database", async (_label, body) => {
    expect((await PATCH(patchRequest(body))).status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });
});

describe("DELETE /api/words/labels", () => {
  it("returns 401 when signed out", async () => {
    mocks.session = null;
    expect((await DELETE(deleteRequest("Food"))).status).toBe(401);
    expect(mocks.sql.calls).toHaveLength(0);
  });

  it("removes the label in one statement, scoped to the session's user, keeping the words", async () => {
    mocks.sql = fakeSql([CHANGED]);
    const res = await DELETE(deleteRequest(" Chapter  3 "));

    expect(mocks.sql.calls).toHaveLength(1);
    const { text, values } = mocks.sql.calls[0];
    expect(text).toMatch(/^UPDATE words SET labels = ARRAY\(/);
    expect(text).not.toContain("DELETE");
    expect(values).toEqual(["Chapter 3", "u1", "Chapter 3"]);
    expect((await res.json()).words).toEqual(CHANGED);
  });

  it.each([
    ["no name", undefined],
    ["a blank name", "  "],
  ])("rejects %s without touching the database", async (_label, name) => {
    expect((await DELETE(deleteRequest(name))).status).toBe(400);
    expect(mocks.sql.calls).toHaveLength(0);
  });
});
