// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";
// Mocked wherever the module graph reaches it: the real package pulls in a
// Next build plugin that Vitest cannot load. app/lib/__tests__/report.test.js
// is where the reporting contract itself is tested.
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import { useWords, REFRESH_MIN_INTERVAL_MS } from "../useWords.js";

const WORD_A = { id: 1, base: "juosta", translations: ["to run"], pos: "verb" };
const WORD_B = { id: 2, base: "koira", translations: ["dog"], pos: "noun" };

function mockFetch(response) {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(response)));
}

function mockFetchJson(data) {
  mockFetch({ ok: true, json: () => Promise.resolve(data) });
}

afterEach(() => vi.unstubAllGlobals());

describe("useWords – initial fetch", () => {
  it("loads words for the given userId", async () => {
    mockFetchJson({ words: [WORD_A, WORD_B] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));
    expect(result.current.dbWords).toEqual([WORD_A, WORD_B]);
  });

  it("starts with loadingWords true while fetching", () => {
    let resolve;
    vi.stubGlobal("fetch", vi.fn(() => new Promise((r) => { resolve = r; })));
    const { result } = renderHook(() => useWords("user-1"));
    expect(result.current.loadingWords).toBe(true);
    act(() => resolve({ ok: true, json: () => Promise.resolve({ words: [] }) }));
  });

  it("clears words and stops loading when userId is null", async () => {
    const { result, rerender } = renderHook(({ uid }) => useWords(uid), {
      initialProps: { uid: "user-1" },
    });
    mockFetchJson({ words: [WORD_A] });
    await waitFor(() => expect(result.current.loadingWords).toBe(false));
    rerender({ uid: null });
    await waitFor(() => expect(result.current.loadingWords).toBe(false));
    expect(result.current.dbWords).toEqual([]);
  });

  it("clears dbWords before re-fetching when userId changes", async () => {
    mockFetchJson({ words: [WORD_A] });
    const { result, rerender } = renderHook(({ uid }) => useWords(uid), {
      initialProps: { uid: "user-1" },
    });
    await waitFor(() => expect(result.current.dbWords).toEqual([WORD_A]));
    mockFetchJson({ words: [WORD_B] });
    rerender({ uid: "user-2" });
    // Immediately after rerender, before new fetch resolves, words should be cleared.
    expect(result.current.dbWords).toEqual([]);
    await waitFor(() => expect(result.current.dbWords).toEqual([WORD_B]));
  });
});

describe("useWords – a load that fails", () => {
  it("reports the failure instead of settling on an empty list", async () => {
    // Swallowed, this is indistinguishable from an account with no words —
    // which is what a deployment missing a migration looked like.
    mockFetch({ ok: false, status: 500, json: () => Promise.reject(new SyntaxError("not JSON")) });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));
    expect(result.current.loadError).toBe(true);
    expect(result.current.dbWords).toEqual([]);
  });

  it("does not parse the body of a failed response", async () => {
    // A route handler that threw answers with a bare 500 carrying no JSON, so
    // reading the body first would replace the real failure with a parse error.
    const json = vi.fn(() => Promise.reject(new SyntaxError("not JSON")));
    mockFetch({ ok: false, status: 500, json });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadError).toBe(true));
    expect(json).not.toHaveBeenCalled();
  });

  it("clears the error and loads the list when retried", async () => {
    mockFetch({ ok: false, status: 500, json: () => Promise.reject(new SyntaxError("not JSON")) });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadError).toBe(true));

    mockFetchJson({ words: [WORD_A] });
    await act(async () => { result.current.reloadWords(); });
    await waitFor(() => expect(result.current.dbWords).toEqual([WORD_A]));
    expect(result.current.loadError).toBe(false);
  });

  it("discards the load a retry superseded", async () => {
    // The flag the effect used to close over could not see a retry: the
    // superseded load and the retry would both count as current, and whichever
    // landed last would win.
    const resolvers = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { resolvers.push(resolve); })));
    const { result } = renderHook(() => useWords("user-1"));

    await act(async () => { result.current.reloadWords(); });
    const respond = (resolve, words) =>
      act(async () => { resolve({ ok: true, status: 200, json: () => Promise.resolve({ words }) }); });
    await respond(resolvers[1], [WORD_B]);
    await respond(resolvers[0], [WORD_A]);

    expect(result.current.dbWords).toEqual([WORD_B]);
  });
});

describe("useWords – saveWord", () => {
  it("appends the saved word to dbWords", async () => {
    mockFetchJson({ words: [] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));

    mockFetchJson({ word: WORD_A });
    await act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: ["to run"], pos: "verb" }));
    expect(result.current.dbWords).toContainEqual(WORD_A);
  });

  it("deduplicates by id when saving", async () => {
    mockFetchJson({ words: [WORD_A] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));

    mockFetchJson({ word: { ...WORD_A, translations: ["to run fast"] } });
    await act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: ["to run fast"], pos: "verb" }));
    expect(result.current.dbWords).toHaveLength(1);
    expect(result.current.dbWords[0].translations).toEqual(["to run fast"]);
  });

  it("keeps a re-added word's reverse card, which the insert's reply does not carry", async () => {
    const REVERSE = { next_review_at: "2026-10-14T06:00:00.000Z", review_count: 1 };
    mockFetchJson({ words: [{ ...WORD_A, reverse: REVERSE }] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));

    mockFetchJson({ word: { ...WORD_A, translations: ["to run fast"] } });
    await act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: ["to run fast"], pos: "verb" }));
    expect(result.current.dbWords[0]).toEqual({ ...WORD_A, translations: ["to run fast"], reverse: REVERSE });
  });

  it("throws on non-ok response", async () => {
    mockFetchJson({ words: [] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));

    mockFetch({ ok: false, status: 500 });
    await expect(
      act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: [], pos: "verb" }))
    ).rejects.toThrow("Failed to save word (500)");
  });

  it("sends the form translation in the request body", async () => {
    mockFetchJson({ words: [] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.loadingWords).toBe(false));

    let body;
    vi.stubGlobal("fetch", vi.fn((_url, opts) => {
      body = JSON.parse(opts.body);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ word: WORD_A }) });
    }));
    await act(() => result.current.saveWord({ original: "juoksin", base: "juosta", translations: ["to run"], pos: "verb", formTranslation: "I ran" }));
    expect(body).toEqual({ word: "juoksin", base: "juosta", translations: ["to run"], pos: "verb", formTranslation: "I ran", example: null, example_translation: null });
  });
});

describe("useWords – applySchedule", () => {
  const GRADED = { id: 1, ease_factor: "2.6", interval_days: 6, next_review_at: "2026-10-14T06:00:00.000Z", review_count: 3 };

  it("applies the schedule columns to the matching word", async () => {
    mockFetchJson({ words: [WORD_A, WORD_B] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(2));

    act(() => result.current.applySchedule(GRADED));
    expect(result.current.dbWords.find((w) => w.id === 1)).toEqual({ ...WORD_A, ...GRADED });
    expect(result.current.dbWords.find((w) => w.id === 2)).toEqual(WORD_B);
  });

  it("ignores everything else in a grade's reply, so a late one cannot undo a newer example", async () => {
    mockFetchJson({ words: [{ ...WORD_A, example: "Hän juoksee." }] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    mockFetchJson({ word: { id: 1, example: "Koira juoksee puistossa.", example_translation: "The dog runs in the park." } });
    await act(() => result.current.saveExample(1, "Koira juoksee puistossa.", "The dog runs in the park."));
    // The grade was answered before the save landed, so its row still has the old example.
    act(() => result.current.applySchedule({ ...WORD_A, ...GRADED, example: "Hän juoksee.", translations: ["stale"] }));

    const word = result.current.dbWords[0];
    expect(word.example).toBe("Koira juoksee puistossa.");
    expect(word.translations).toEqual(WORD_A.translations);
    expect(word.interval_days).toBe(6);
  });

  it("keeps a column the reply lacks instead of blanking it", async () => {
    mockFetchJson({ words: [{ ...WORD_A, review_count: 2, ease_factor: "2.5" }] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    act(() => result.current.applySchedule({ id: 1, interval_days: 6, next_review_at: GRADED.next_review_at }));
    const word = result.current.dbWords[0];
    expect(word.review_count).toBe(2);
    expect(word.ease_factor).toBe("2.5");
    expect(word.interval_days).toBe(6);
  });

  it("merges a reverse grade into the word's reverse card, leaving the forward schedule alone", async () => {
    const FORWARD = { ...WORD_A, interval_days: 15, next_review_at: "2026-12-01T06:00:00.000Z" };
    mockFetchJson({ words: [FORWARD] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    act(() => result.current.applySchedule({ id: 1, reverse: { interval_days: 1, next_review_at: "2026-10-14T06:00:00.000Z", review_count: 1, created_at: "2026-10-13T06:00:00.000Z", base: "stale" } }));
    expect(result.current.dbWords[0]).toEqual({
      ...FORWARD,
      reverse: { interval_days: 1, next_review_at: "2026-10-14T06:00:00.000Z", review_count: 1, created_at: "2026-10-13T06:00:00.000Z" },
    });
  });
});

describe("useWords – saveExample", () => {
  it("sends a PATCH and merges only the example fields", async () => {
    mockFetchJson({ words: [{ ...WORD_A, example: "Hän juoksee.", interval_days: 3 }] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    mockFetchJson({ word: { id: 1, example: "Koira juoksee puistossa.", example_translation: "The dog runs in the park." } });
    await act(() => result.current.saveExample(1, "Koira juoksee puistossa.", "The dog runs in the park."));

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("/api/words");
    expect(opts.method).toBe("PATCH");
    expect(JSON.parse(opts.body)).toEqual({ id: 1, example: "Koira juoksee puistossa.", example_translation: "The dog runs in the park." });
    expect(result.current.dbWords[0]).toEqual({
      ...WORD_A, interval_days: 3, example: "Koira juoksee puistossa.", example_translation: "The dog runs in the park.",
    });
  });

  it("throws and leaves the word unchanged on a refused save", async () => {
    mockFetchJson({ words: [{ ...WORD_A, example: "Hän juoksee." }] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    mockFetch({ ok: false, status: 500 });
    await expect(result.current.saveExample(1, "Uusi.", null)).rejects.toThrow("500");
    expect(result.current.dbWords[0].example).toBe("Hän juoksee.");
  });
});

describe("useWords – labels", () => {
  const loaded = async (words) => {
    mockFetchJson({ words });
    const hook = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(hook.result.current.dbWords).toHaveLength(words.length));
    return hook.result;
  };

  it("saves a word with the labels it was given, and sends none when there are none", async () => {
    const result = await loaded([]);
    const bodies = [];
    vi.stubGlobal("fetch", vi.fn((_url, opts) => {
      bodies.push(JSON.parse(opts.body));
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ word: WORD_A }) });
    }));
    await act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: ["to run"], pos: "verb", labels: ["Chapter 3"] }));
    await act(() => result.current.saveWord({ original: "juosta", base: "juosta", translations: ["to run"], pos: "verb", labels: [] }));

    expect(bodies[0].labels).toEqual(["Chapter 3"]);
    // An empty list is left out, so the save also works on a database that
    // has not had the labels migration.
    expect("labels" in bodies[1]).toBe(false);
  });

  it("sends changes, not the whole list, and takes the list the server computed", async () => {
    const result = await loaded([{ ...WORD_A, labels: ["Food"] }, WORD_B]);
    // Differs from what local arithmetic would give, so the test can tell the
    // reply was used: another tab added "Animals" meanwhile.
    mockFetchJson({ word: { id: 1, labels: ["Animals", "Chapter 3"] } });
    await act(() => result.current.setLabels(1, { add: ["Chapter 3"], remove: ["Food"] }));

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("/api/words");
    expect(opts.method).toBe("PATCH");
    expect(JSON.parse(opts.body)).toEqual({ id: 1, addLabels: ["Chapter 3"], removeLabels: ["Food"] });
    expect(result.current.dbWords[0]).toEqual({ ...WORD_A, labels: ["Animals", "Chapter 3"] });
    expect(result.current.dbWords[1]).toEqual(WORD_B);
  });

  it("keeps a grade that lands while a label change is out", async () => {
    const result = await loaded([{ ...WORD_A, labels: [], interval_days: 1 }]);
    let resolve;
    vi.stubGlobal("fetch", vi.fn(() => new Promise((r) => { resolve = r; })));
    let pending;
    act(() => { pending = result.current.setLabels(1, { add: ["Food"] }); });
    act(() => result.current.applySchedule({ id: 1, interval_days: 6 }));
    // The reply carries a stale schedule; only its labels may be taken.
    await act(async () => {
      resolve({ ok: true, json: () => Promise.resolve({ word: { id: 1, labels: ["Food"], interval_days: 1 } }) });
      await pending;
    });

    expect(result.current.dbWords[0]).toEqual({ ...WORD_A, labels: ["Food"], interval_days: 6 });
  });

  it("throws and leaves the labels unchanged on a refused change", async () => {
    const result = await loaded([{ ...WORD_A, labels: ["Food"] }]);
    mockFetch({ ok: false, status: 422 });
    await expect(result.current.setLabels(1, { add: ["Chapter 3"] })).rejects.toThrow("Failed to change labels (422)");
    expect(result.current.dbWords[0].labels).toEqual(["Food"]);
  });

  it("renames across the words the server changed, and only their labels", async () => {
    const result = await loaded([
      { ...WORD_A, labels: ["chapter 3"], interval_days: 4 },
      { ...WORD_B, labels: ["Chapter 3", "Food"] },
      { id: 3, base: "talo", labels: ["Food"] },
    ]);
    mockFetchJson({ words: [{ id: 1, labels: ["Chapter III"] }, { id: 2, labels: ["Chapter III", "Food"] }] });
    await act(() => result.current.renameLabel("chapter 3", "Chapter III"));

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("/api/words/labels");
    expect(opts.method).toBe("PATCH");
    expect(JSON.parse(opts.body)).toEqual({ from: "chapter 3", to: "Chapter III" });
    expect(result.current.dbWords.map((w) => w.labels)).toEqual([["Chapter III"], ["Chapter III", "Food"], ["Food"]]);
    expect(result.current.dbWords[0].interval_days).toBe(4);
  });

  it("deletes a label from the words the server changed", async () => {
    const result = await loaded([{ ...WORD_A, labels: ["Food", "Chapter 3"] }, { ...WORD_B, labels: ["Animals"] }]);
    mockFetchJson({ words: [{ id: 1, labels: ["Chapter 3"] }] });
    await act(() => result.current.deleteLabel("Food & drink"));

    const [url, opts] = fetch.mock.calls[0];
    expect(url).toBe("/api/words/labels?name=Food%20%26%20drink");
    expect(opts.method).toBe("DELETE");
    expect(result.current.dbWords.map((w) => w.labels)).toEqual([["Chapter 3"], ["Animals"]]);
  });

  it("throws on a refused rename or delete, leaving the list as it was", async () => {
    const result = await loaded([{ ...WORD_A, labels: ["Food"] }]);
    mockFetch({ ok: false, status: 500 });
    await expect(result.current.renameLabel("Food", "Ruoka")).rejects.toThrow("Failed to rename label (500)");
    await expect(result.current.deleteLabel("Food")).rejects.toThrow("Failed to delete label (500)");
    expect(result.current.dbWords[0].labels).toEqual(["Food"]);
  });
});

describe("useWords – removeWord / restoreWord", () => {
  it("removes the word with the given id", async () => {
    mockFetchJson({ words: [WORD_A, WORD_B] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(2));

    act(() => result.current.removeWord(1));
    expect(result.current.dbWords).toEqual([WORD_B]);
  });

  it("restores a word that was removed", async () => {
    mockFetchJson({ words: [WORD_B] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    act(() => result.current.restoreWord(WORD_A));
    expect(result.current.dbWords).toContainEqual(WORD_A);
  });

  it("does not duplicate when restoring a word that already exists", async () => {
    mockFetchJson({ words: [WORD_A] });
    const { result } = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(result.current.dbWords).toHaveLength(1));

    act(() => result.current.restoreWord(WORD_A));
    expect(result.current.dbWords).toHaveLength(1);
  });
});

describe("useWords – account changes mid-flight", () => {
  /** fetch that hands each call's resolver to the caller, newest last. */
  function deferredFetch() {
    const resolvers = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise((resolve) => { resolvers.push(resolve); })));
    return resolvers;
  }

  const respond = (resolve, words) =>
    act(async () => { resolve({ ok: true, json: () => Promise.resolve({ words }) }); });

  it("discards the previous account's list when it lands after a re-login", async () => {
    const resolvers = deferredFetch();
    const { result, rerender } = renderHook(({ uid }) => useWords(uid), {
      initialProps: { uid: "user-1" },
    });

    // Sign out, then straight back in as somebody else. The page is never
    // unmounted, so user-1's request is still outstanding.
    rerender({ uid: null });
    rerender({ uid: "user-2" });

    await respond(resolvers[1], [WORD_B]);
    await respond(resolvers[0], [WORD_A]);

    expect(result.current.dbWords).toEqual([WORD_B]);
  });

  it("keeps the new account loading when the previous account's request settles", async () => {
    const resolvers = deferredFetch();
    const { result, rerender } = renderHook(({ uid }) => useWords(uid), {
      initialProps: { uid: "user-1" },
    });

    rerender({ uid: "user-2" });
    await respond(resolvers[0], [WORD_A]);

    expect(result.current.dbWords).toEqual([]);
    expect(result.current.loadingWords).toBe(true);
  });
});

describe("useWords – background refresh when the tab comes back", () => {
  let now;
  const comeBack = () => act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  const later = (ms) => { now += ms; };

  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });
  // Unmounted after each test: a hook left mounted keeps its listener, and its
  // refresh would land on the next test's fetch mock.
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  async function loaded(words = [WORD_A, WORD_B]) {
    const fetchMock = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ words }) }));
    vi.stubGlobal("fetch", fetchMock);
    const hook = renderHook(() => useWords("user-1"));
    await waitFor(() => expect(hook.result.current.loadingWords).toBe(false));
    return { ...hook, fetchMock };
  }

  it("replaces the list in place, without a loading state", async () => {
    const { result, fetchMock } = await loaded();
    const GRADED_ELSEWHERE = { ...WORD_A, next_review_at: "2026-11-14T09:00:00.000Z" };
    let resolve;
    fetchMock.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.loadingWords).toBe(false);
    expect(result.current.dbWords).toEqual([WORD_A, WORD_B]);
    await act(async () => resolve({ ok: true, json: () => Promise.resolve({ words: [GRADED_ELSEWHERE] }) }));
    expect(result.current.dbWords).toEqual([GRADED_ELSEWHERE]);
  });

  it("does not refresh again within the minimum interval", async () => {
    const { fetchMock } = await loaded();
    later(REFRESH_MIN_INTERVAL_MS - 1);
    comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores the tab being hidden", async () => {
    const { fetchMock } = await loaded();
    later(REFRESH_MIN_INTERVAL_MS);
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("drops a reply sent before a local grade landed", async () => {
    // The refresh left before the grade was written, so its copy carries the
    // old schedule; taking it would undo the grade on screen.
    const { result, fetchMock } = await loaded();
    let resolve;
    fetchMock.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();
    act(() => result.current.applySchedule({ id: 1, next_review_at: "2026-11-20T00:00:00.000Z" }));
    await act(async () => resolve({ ok: true, json: () => Promise.resolve({ words: [WORD_A, WORD_B] }) }));
    expect(result.current.dbWords[0].next_review_at).toBe("2026-11-20T00:00:00.000Z");
  });

  it("lets the next return try again when a reply was dropped", async () => {
    const { result, fetchMock } = await loaded();
    let resolve;
    fetchMock.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();
    act(() => result.current.applySchedule({ id: 1, next_review_at: "2026-11-20T00:00:00.000Z" }));
    await act(async () => resolve({ ok: true, json: () => Promise.resolve({ words: [WORD_A, WORD_B] }) }));

    later(1_000);
    comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("starts no second refresh while one is out", async () => {
    const { fetchMock } = await loaded();
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();
    comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the list as it was when the refresh fails", async () => {
    const { result, fetchMock } = await loaded();
    fetchMock.mockImplementationOnce(() => Promise.resolve({ ok: false, status: 500 }));
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();
    await act(async () => {});
    expect(result.current.dbWords).toEqual([WORD_A, WORD_B]);
    expect(result.current.loadError).toBe(false);
  });

  it("stops listening once unmounted", async () => {
    const { fetchMock, unmount } = await loaded();
    unmount();
    later(REFRESH_MIN_INTERVAL_MS);
    comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
