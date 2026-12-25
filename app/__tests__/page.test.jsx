// @vitest-environment jsdom
/**
 * Covers the orchestration page.jsx actually owns: the gates it renders
 * behind, and the actions that touch two hooks at once and therefore live
 * here rather than in either of them. The hooks and components have their own
 * suites; this one exercises the wiring between them.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act, within } from "@testing-library/react";
import { PUBLIC_KEY, clearPush, fakeDevice, fakePush } from "../lib/__tests__/helpers/pushEnv.js";

const mocks = vi.hoisted(() => ({
  session: { data: null, isPending: false },
  translateWord: vi.fn(),
}));

// Mocked wherever the module graph reaches it: the real package pulls in a
// Next build plugin that Vitest cannot load. app/lib/__tests__/report.test.js
// is where the reporting contract itself is tested.
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

vi.mock("../lib/authClient.js", () => ({
  authClient: {
    useSession: () => mocks.session,
    signOut: vi.fn(),
  },
}));

// Tesseract is loaded from a CDN at runtime; nothing here scans an image.
vi.mock("../lib/ocr.js", () => ({
  ocrLocal: vi.fn(),
  resetTesseractWorker: vi.fn(),
}));

vi.mock("../lib/api.js", () => ({
  ocrImage: vi.fn(),
  translateWord: (...args) => mocks.translateWord(...args),
}));

// Both need a canvas; neither is what these tests are about.
vi.mock("../lib/image.js", () => ({
  fileToBase64: () => Promise.resolve({ base64: "AAAA", mediaType: "image/jpeg" }),
  getCroppedImg: () => Promise.resolve({ base64: "AAAA", mediaType: "image/jpeg" }),
}));

vi.mock("react-easy-crop", () => ({ default: () => null }));

const Luku = (await import("../page.jsx")).default;
const { apiKeyStorageKey } = await import("../hooks/useApiKey.js");
const { remindersStorageKey } = await import("../hooks/useReminders.js");

const WORD = {
  id: 1,
  base: "juosta",
  translations: ["to run"],
  pos: "verb",
  forms: [],
  interval_days: 6,
  next_review_at: "2020-01-01T00:00:00.000Z", // long overdue
};

const signedIn = (id = "u1") => { mocks.session = { data: { user: { id } }, isPending: false }; };
const signedOut = () => { mocks.session = { data: null, isPending: false }; };

/** A key already saved by the given account. */
const saveKey = (key = "sk-ant-test", id = "u1") => localStorage.setItem(apiKeyStorageKey(id), key);

/**
 * What a route handler that threw actually returns: a 500 whose body is not
 * JSON. Every failure option below uses it, so a test proves the client
 * survives the real shape rather than a tidy `{ error }` it will never see.
 * This is the shape a database missing a migration produces.
 */
const failed = () => Promise.resolve({
  ok: false,
  status: 500,
  statusText: "Internal Server Error",
  json: () => Promise.reject(new SyntaxError("Unexpected token '<'")),
});

/** Routes by URL and method so a test can fail one call and not the others. */
function mockApi({ words = [], wordsOk = true, deleteOk = true, saveOk = true, gradeOk = true, saved = null } = {}) {
  const fetchMock = vi.fn((url, opts = {}) => {
    if (String(url).startsWith("/api/reviews")) {
      return gradeOk
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) })
        : failed();
    }
    if (String(url).startsWith("/api/words") && opts.method === "POST") {
      return saveOk
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ word: saved }) })
        : failed();
    }
    if (String(url).startsWith("/api/words") && opts.method === "DELETE") {
      return deleteOk
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) })
        : failed();
    }
    if (String(url).startsWith("/api/words")) {
      return wordsOk
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words }) })
        : failed();
    }
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  mocks.session = { data: null, isPending: false };
  mocks.translateWord.mockReset();
  localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("page gates", () => {
  it("shows the loading state while auth resolves", () => {
    mocks.session = { data: null, isPending: true };
    mockApi();
    render(<Luku />);
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("shows sign-in when nobody is signed in", () => {
    mockApi();
    render(<Luku />);
    expect(screen.getByRole("button", { name: "Sign in with email" })).toBeTruthy();
  });

  it("asks a signed-in user for a key, then lets them in", async () => {
    signedIn();
    mockApi();
    render(<Luku />);

    fireEvent.change(await screen.findByLabelText("Anthropic API key"), { target: { value: "sk-ant-test" } });
    fireEvent.click(screen.getByRole("button", { name: /Start reading/ }));

    expect(await screen.findByText("Photograph a Finnish page")).toBeTruthy();
    expect(localStorage.getItem(apiKeyStorageKey("u1"))).toBe("sk-ant-test");
  });

  it("does not make a user who has a key wait for the deployment probe", () => {
    // The probe only decides whether to offer the deployment's key. Someone
    // who already has one of their own must not sit behind a spinner for an
    // answer that cannot change what they see.
    signedIn();
    saveKey();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));

    render(<Luku />);

    expect(screen.getByText("Photograph a Finnish page")).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();
  });

  it("never probes for a development key when the user has one saved", async () => {
    signedIn();
    saveKey();
    const fetchMock = mockApi({ words: [] });

    render(<Luku />);
    await screen.findByText("Photograph a Finnish page");

    // The probe's answer cannot change anything here — a saved key wins over
    // the development one — so asking is pure cost on every visit.
    const probes = fetchMock.mock.calls.filter(([url, opts]) => String(url) === "/api/claude" && !opts?.method);
    expect(probes).toHaveLength(0);
  });

  it("probes once the key screen is opened, so it can offer the development key", async () => {
    signedIn();
    saveKey();
    const fetchMock = vi.fn((url, opts = {}) => {
      if (String(url) === "/api/claude" && !opts.method) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ serverKey: true }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [] }) });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<Luku />);
    await screen.findByText("Photograph a Finnish page");
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "API key" }));

    // Deferring the probe must not cost the option to switch back to it.
    expect(await screen.findByRole("button", { name: /Use this deployment's key/ })).toBeTruthy();
  });

  it("lets a user skip the key and scan locally", async () => {
    signedIn();
    mockApi();
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Skip — use local OCR only/ }));

    expect(await screen.findByText("Photograph a Finnish page")).toBeTruthy();
  });
});

describe("page with a signed-in user", () => {
  beforeEach(() => {
    signedIn();
    saveKey();
  });

  it("loads the user's words and offers the due review", async () => {
    mockApi({ words: [WORD] });
    render(<Luku />);

    expect(await screen.findByRole("button", { name: "1 words" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Review 1 due word/ })).toBeTruthy();
  });

  it("offers extra practice, not a due review, when nothing is due", async () => {
    mockApi({ words: [{ ...WORD, next_review_at: "2999-01-01T00:00:00.000Z" }] });
    render(<Luku />);

    // By role, not text: the scan stage keeps an invisible copy of this
    // layout to hold its height, and a text query finds that copy even while
    // the list is still loading.
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Repeat 1 word/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /due word/ })).toBeNull();
  });

  it("starts a review session from the scan stage", async () => {
    mockApi({ words: [WORD] });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));

    expect(screen.getByText("juosta")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show answer" })).toBeTruthy();
  });

  it("removes a deleted word from the list", async () => {
    mockApi({ words: [WORD] });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));

    await waitFor(() => expect(screen.getByText("No words saved yet.")).toBeTruthy());
  });

  it("puts a word back when the server refuses to delete it", async () => {
    // The optimistic removal is only honest if the rollback works; this is the
    // path a reviewer cannot see by reading either hook alone.
    mockApi({ words: [WORD], deleteOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));

    await waitFor(() => expect(screen.getByText("juosta")).toBeTruthy());
    expect(screen.getByText("Vocabulary (1)")).toBeTruthy();
  });

  it("ignores a second delete of the same word while the first is in flight", async () => {
    let release;
    const fetchMock = vi.fn((url, opts = {}) => {
      if (String(url).startsWith("/api/words") && opts.method === "DELETE") {
        return new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) }); });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [WORD] }) });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));
    await waitFor(() => expect(screen.getByText("No words saved yet.")).toBeTruthy());

    const deletes = () => fetchMock.mock.calls.filter(([, o]) => o?.method === "DELETE").length;
    expect(deletes()).toBe(1);
    await act(async () => { release(); });
    expect(deletes()).toBe(1);
  });

  it("says the word list failed rather than looking like an account with no words", async () => {
    // The silent version of this is indistinguishable from a new account: an
    // empty list, no review offered, and nothing to say the request failed.
    // A deployment whose database never had db/schema.sql re-run lands here.
    mockApi({ words: [WORD], wordsOk: false });
    render(<Luku />);

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Couldn't load your word list.");
    expect(screen.queryByRole("button", { name: "1 words" })).toBeNull();
  });

  it("loads the word list on retry after a failed load", async () => {
    const fetchMock = mockApi({ words: [WORD], wordsOk: false });
    render(<Luku />);
    await screen.findByRole("alert");

    // Only the retry succeeds, so a list on screen can only have come from it.
    fetchMock.mockImplementation(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [WORD] }) }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "1 words" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a refused delete inside the dialog that asked for it", async () => {
    // The page's own banner is a sibling of this dialog: it would render
    // outside the focus trap and inside the subtree aria-modal calls inert.
    mockApi({ words: [WORD], deleteOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("may still be on your list");
    expect(screen.getByRole("dialog").contains(alert)).toBe(true);
  });

  it("does not float the page banner over an open dialog", async () => {
    mockApi({ words: [WORD], gradeOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "1 words" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // Withheld, not lost: the card it is about is still on screen behind.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("alert").textContent).toContain("Couldn't confirm that answer was saved");
  });

  describe("reverse practice", () => {
    // Forward card well ahead, so neither the due review nor the sibling rule
    // comes into it; two passes in a row unlocks reverse practice.
    const AHEAD = "2999-01-01T00:00:00.000Z";
    const UNLOCKED = { ...WORD, review_count: 2, next_review_at: AHEAD };
    const reverseCalls = (fetchMock) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/reviews"));

    it("starts the graded pass while there is a card to grade, and grades it", async () => {
      const fetchMock = mockApi({ words: [{ ...UNLOCKED, reverse: null }] });
      render(<Luku />);

      const button = await screen.findByRole("button", { name: /Reverse practice.*\(1\)/ });
      expect(button.textContent).not.toMatch(/beta|not graded/);
      fireEvent.click(button);
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });

      expect(JSON.parse(reverseCalls(fetchMock)[0][1].body)).toMatchObject({ wordId: 1, direction: "reverse", expectedNextReviewAt: null });
    });

    it("falls back to the ungraded pass once nothing is left to grade, and writes nothing", async () => {
      // Its reverse card is days out, so the graded pass is empty.
      const fetchMock = mockApi({ words: [{ ...UNLOCKED, reverse: { next_review_at: AHEAD, created_at: "2020-01-01T00:00:00.000Z" } }] });
      render(<Luku />);

      const button = await screen.findByRole("button", { name: /Reverse practice.*\(1\)/ });
      expect(button.textContent).toMatch(/not graded/);
      fireEvent.click(button);
      fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Got it" })); });

      expect(reverseCalls(fetchMock)).toEqual([]);
      expect(screen.getByText(/Practised/)).toBeTruthy();
    });
  });

  it("says so when a graded card is not saved", async () => {
    // Without this the card simply does not advance, which reads as a button
    // that did nothing.
    mockApi({ words: [WORD], gradeOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Couldn't confirm that answer was saved");
  });

  it("clears a failed delete's notice when the next delete succeeds", async () => {
    let deleteOk = false;
    const fetchMock = vi.fn((url, opts = {}) => {
      if (String(url).startsWith("/api/words") && opts.method === "DELETE") {
        return deleteOk
          ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) })
          : failed();
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [WORD] }) });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));
    await screen.findByRole("alert");

    // Left standing, the banner claims the word is still on the list while the
    // reader watches it disappear.
    deleteOk = true;
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Sure?" }));

    await waitFor(() => expect(screen.getByText("No words saved yet.")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("retires a notice when the reader leaves the screen it was about", async () => {
    mockApi({ words: [WORD], gradeOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });
    expect(screen.getByRole("alert").textContent).toContain("Couldn't confirm that answer was saved");

    // "The card stays due" means nothing on the scan screen...
    fireEvent.click(screen.getByText("Luku"));
    expect(screen.queryByRole("alert")).toBeNull();

    // ...and it is retired, not merely hidden: coming back to the review must
    // not resurrect a complaint about a grade the reader has moved past.
    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not raise a notice about a card the reader has already left", async () => {
    // The grade is still in flight when the reader returns to Scan, so the
    // failure lands tagged with a stage they are no longer on.
    let failGrade;
    vi.stubGlobal("fetch", vi.fn((url) => {
      if (String(url).startsWith("/api/reviews")) {
        return new Promise((resolve) => { failGrade = () => resolve(failed()); });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [WORD] }) });
    }));
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    fireEvent.click(screen.getByRole("button", { name: "Easy" }));
    fireEvent.click(screen.getByText("Luku"));

    await act(async () => { failGrade(); });

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lets the reader dismiss a notice", async () => {
    mockApi({ words: [WORD], gradeOk: false });
    render(<Luku />);

    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the key screen again from the header menu", async () => {
    mockApi({ words: [WORD] });
    render(<Luku />);

    await screen.findByRole("button", { name: "1 words" });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "API key" }));

    expect(screen.getByLabelText("Anthropic API key")).toBeTruthy();
  });
});

describe("reading a scanned page", () => {
  const SCANNED = "Koira juoksee.";

  beforeEach(() => {
    signedIn();
    saveKey();
  });

  /** Walks the scan stage far enough to reach the tappable text. */
  async function scan(ocr) {
    ocr.mockResolvedValue(SCANNED);
    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    const input = document.querySelector('input[type="file"]');
    expect(input).toBeTruthy();

    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
  }

  it("moves to the read stage with the scanned text tappable", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    mockApi();
    render(<Luku />);

    await scan(ocrLocal);

    expect(screen.getByText("juoksee")).toBeTruthy();
    expect(screen.getByText("Scanned locally with Tesseract")).toBeTruthy();
  });

  it("translates a tapped word and adds it to the review list", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    mocks.translateWord.mockResolvedValue({
      base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun",
      example: "Iso koira.", example_translation: "A big dog.",
    });
    mockApi({ saved: { ...WORD, id: 2, base: "koira", translations: ["dog"], pos: "noun" } });
    render(<Luku />);

    await scan(ocrLocal);
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });

    // The whole sentence goes along as context, dehyphenated.
    expect(mocks.translateWord).toHaveBeenCalledWith("sk-ant-test", "Koira", SCANNED);

    fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ }));

    expect(await screen.findByText("✓ Added to review")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "1 new" })).toBeTruthy();
  });

  it("takes back the ✓ when the server refuses to save the word", async () => {
    // The ✓ is optimistic, and it was never withdrawn. A deployment missing
    // the `example` columns rejects every insert while the word list still
    // loads, so the reader is told each word was added and finds none of them
    // there later.
    const { ocrLocal } = await import("../lib/ocr.js");
    mocks.translateWord.mockResolvedValue({
      base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun",
    });
    mockApi({ saveOk: false });
    render(<Luku />);

    await scan(ocrLocal);
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ }));
    });

    expect(screen.queryByText("✓ Added to review")).toBeNull();
    expect(screen.getByRole("button", { name: /Add to review list/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "1 new" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Adding it again is safe");
  });

  it("does not claim the word is gone when only a new form failed to save", async () => {
    // The base form was already saved, so a refused POST loses the inflection
    // and nothing else. Saying it is not on the review list is a lie the
    // reader's own list contradicts.
    const { ocrLocal } = await import("../lib/ocr.js");
    mocks.translateWord.mockResolvedValue({
      base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun",
    });
    mockApi({ words: [{ ...WORD, id: 3, base: "koira", translations: ["dog"], pos: "noun" }], saveOk: false });
    render(<Luku />);

    await scan(ocrLocal);
    await screen.findByRole("button", { name: "1 words" });
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ }));
    });

    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain("still on your review list");
    expect(screen.getByRole("button", { name: "1 words" })).toBeTruthy();
  });

  it("ignores a save that fails after the reader has moved to a new scan", async () => {
    // The save outlives the page it was started from. Landing late, it used to
    // withdraw the ✓ and raise a banner on the scan that came after it.
    const { ocrLocal } = await import("../lib/ocr.js");
    mocks.translateWord.mockResolvedValue({
      base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun",
    });
    let rejectSave;
    vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
      if (String(url).startsWith("/api/words") && opts.method === "POST") {
        return new Promise((_resolve, reject) => { rejectSave = () => reject(new Error("offline")); });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [WORD] }) });
    }));
    render(<Luku />);

    await scan(ocrLocal);
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ }));

    // Back to scan, into the due review, and out again through Scan Another —
    // the only route to handleScanAnother — then scan and tap the same word.
    fireEvent.click(screen.getByText("Luku"));
    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show answer" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Easy" })); });
    fireEvent.click(screen.getByRole("button", { name: /Scan Another Page/ }));
    await scan(ocrLocal);
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });

    await act(async () => { rejectSave(); });

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the stored translation at once for a word already on the list", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    // Never resolves: the popup is inspected while the lookup is still in flight.
    mocks.translateWord.mockReturnValue(new Promise(() => {}));
    mockApi({ words: [{ ...WORD, id: 3, base: "koira", translations: ["dog"], pos: "noun" }] });
    render(<Luku />);

    await scan(ocrLocal);
    await screen.findByRole("button", { name: "1 words" });
    fireEvent.click(screen.getByText("Koira"));

    expect(await screen.findByText(/dog/)).toBeTruthy();
    expect(screen.getByText(/in your list/i)).toBeTruthy();
    expect(screen.getByText(/checking this form/i)).toBeTruthy();
    // The fresh lookup still runs — the stored entry is a head start, not a
    // replacement for translating the form in front of the reader.
    expect(mocks.translateWord).toHaveBeenCalledWith("sk-ant-test", "Koira", SCANNED);
  });

  it("answers from the list without a key when the word is already saved", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    saveKey("__skip__");
    mockApi({ words: [{ ...WORD, id: 3, base: "koira", translations: ["dog"], pos: "noun" }] });
    render(<Luku />);

    await scan(ocrLocal);
    await screen.findByRole("button", { name: "1 words" });
    fireEvent.click(screen.getByText("Koira"));

    expect(await screen.findByText(/dog/)).toBeTruthy();
    expect(screen.getByText(/in your list/i)).toBeTruthy();
    expect(mocks.translateWord).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add API key" })).toBeNull();
  });

  it("leaves the popup closed when the reader dismisses it mid-lookup", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    let resolve;
    mocks.translateWord.mockReturnValue(new Promise((r) => { resolve = r; }));
    mockApi();
    render(<Luku />);

    await scan(ocrLocal);
    fireEvent.click(screen.getByText("Koira"));
    await screen.findByText(/analysing/i);
    // Tapping outside the popup closes it.
    fireEvent.click(screen.getByText("tap any word"));
    expect(screen.queryByText(/analysing/i)).toBeNull();

    await act(async () => {
      resolve({ base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun" });
    });

    expect(screen.queryByText(/dog/)).toBeNull();
    // The lookup is not wasted: it landed in the session cache, so tapping the
    // word again answers from there without a second request.
    fireEvent.click(screen.getByText("Koira"));
    expect(await screen.findByText(/dog/)).toBeTruthy();
    expect(mocks.translateWord).toHaveBeenCalledTimes(1);
  });

  it("leaves the popup closed when a mid-lookup failure lands after dismissal", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    let reject;
    mocks.translateWord.mockReturnValue(new Promise((_, r) => { reject = r; }));
    mockApi();
    render(<Luku />);

    await scan(ocrLocal);
    fireEvent.click(screen.getByText("Koira"));
    await screen.findByText(/analysing/i);
    fireEvent.click(screen.getByText("tap any word"));

    await act(async () => { reject(new Error("network down")); });

    expect(screen.queryByText(/network down/)).toBeNull();
  });

  describe("switching to the alternative base", () => {
    // Stand-ins: the tapped word is "Koira" because that is what the scan
    // holds; what matters is that the two lookups name different bases.
    const FIRST = {
      base: "koiramainen", translations: ["doglike"], formTranslation: "dog", pos: "adj",
      example: "Koiramainen into.", example_translation: "Doglike enthusiasm.",
      altBase: { base: "koira", pos: "noun", relation: "root noun" },
    };
    const SWITCHED = {
      base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun",
      example: "Iso koira.", example_translation: "A big dog.", altBase: null,
    };

    it("re-files the word under the alternative and saves it there", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(SWITCHED);
      const fetchMock = mockApi({ saved: { ...WORD, id: 2, base: "koira" } });
      render(<Luku />);

      await scan(ocrLocal);
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Use koira/ })); });

      expect(mocks.translateWord).toHaveBeenLastCalledWith("sk-ant-test", "Koira", SCANNED, { forceBase: "koira" });
      expect(screen.getByText(/→ dog/)).toBeTruthy();
      // The way back is offered even though the second reply named none.
      expect(screen.getByRole("button", { name: /Use koiramainen/ })).toBeTruthy();

      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Add to review list/ })); });
      const post = fetchMock.mock.calls.find(([url, opts]) => String(url).startsWith("/api/words") && opts?.method === "POST");
      const body = JSON.parse(post[1].body);
      // The tapped form travels as `word`, so the route records it as an
      // inflection of the base it was switched to.
      expect(body).toMatchObject({ word: "Koira", base: "koira", translations: ["dog"], pos: "noun", example: "Iso koira." });
      expect(screen.queryByRole("button", { name: /Use / })).toBeNull();
    });

    it("keeps the first lookup and says so when the switch fails", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockRejectedValueOnce(new Error("offline"));
      const fetchMock = mockApi();
      render(<Luku />);

      await scan(ocrLocal);
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Use koira/ })); });

      expect(screen.getByText(/Couldn't switch to koira \(offline\)/)).toBeTruthy();
      expect(screen.getByText(/→ doglike/)).toBeTruthy();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Add to review list/ })); });
      const post = fetchMock.mock.calls.find(([url, opts]) => String(url).startsWith("/api/words") && opts?.method === "POST");
      expect(JSON.parse(post[1].body).base).toBe("koiramainen");
    });

    it("counts a reply that ignored the forced base as a failed switch", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockResolvedValueOnce({ ...FIRST, altBase: null });
      mockApi();
      render(<Luku />);

      await scan(ocrLocal);
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Use koira/ })); });

      expect(screen.getByText(/Couldn't switch to koira/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Use koiramainen/ })).toBeNull();
    });

    it("does not badge the new base with a card saved under the one it left", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(SWITCHED);
      // A card whose base is the tapped form itself: it matches the form, not "koira".
      mockApi({ words: [{ ...WORD, id: 5, base: "Koira-form", forms: [{ word: "Koira" }] }] });
      render(<Luku />);

      await scan(ocrLocal);
      await screen.findByRole("button", { name: "1 words" });
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      expect(screen.getByText(/in your list/i)).toBeTruthy();
      await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Use koira/ })); });

      expect(screen.getByText(/→ dog/)).toBeTruthy();
      expect(screen.queryByText(/in your list/i)).toBeNull();
    });

    it("holds Add until the switch lands", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      let resolve;
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockReturnValueOnce(new Promise((r) => { resolve = r; }));
      const fetchMock = mockApi();
      render(<Luku />);

      await scan(ocrLocal);
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      fireEvent.click(await screen.findByRole("button", { name: /Use koira/ }));
      fireEvent.click(screen.getByRole("button", { name: /Add to review list/ }));
      expect(fetchMock.mock.calls.some(([, opts]) => opts?.method === "POST")).toBe(false);

      await act(async () => { resolve(SWITCHED); });
      expect(screen.getByRole("button", { name: /Add to review list/ }).disabled).toBe(false);
    });

    it("keeps a switch that lands after the popup was closed, without reopening it", async () => {
      const { ocrLocal } = await import("../lib/ocr.js");
      let resolve;
      mocks.translateWord.mockResolvedValueOnce(FIRST).mockReturnValueOnce(new Promise((r) => { resolve = r; }));
      mockApi();
      render(<Luku />);

      await scan(ocrLocal);
      await act(async () => { fireEvent.click(screen.getByText("Koira")); });
      fireEvent.click(await screen.findByRole("button", { name: /Use koira/ }));
      fireEvent.click(screen.getByText("tap any word"));

      await act(async () => { resolve(SWITCHED); });
      expect(screen.queryByText(/→ dog/)).toBeNull();

      fireEvent.click(screen.getByText("Koira"));
      expect(await screen.findByText(/→ dog/)).toBeTruthy();
      expect(mocks.translateWord).toHaveBeenCalledTimes(2);
    });
  });

  it("offers the key screen instead of translating when the key was skipped", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    saveKey("__skip__");
    mockApi();
    render(<Luku />);

    await scan(ocrLocal);
    fireEvent.click(screen.getByText("Koira"));

    expect(mocks.translateWord).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Add API key" }));
    expect(screen.getByLabelText("Anthropic API key")).toBeTruthy();
  });
});


/**
 * A sign-out and a sign-in as somebody else never reload the page, so
 * everything the first reader accumulated has to go with their session rather
 * than sit in state the next one inherits.
 */
describe("labelling words while reading", () => {
  const KOIRA = { ...WORD, id: 3, base: "koira", translations: ["dog"], pos: "noun", labels: [] };

  beforeEach(() => {
    signedIn();
    saveKey();
    localStorage.setItem("luku_active_label:u1", "Chapter 3");
    mocks.translateWord.mockResolvedValue({ base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun" });
  });

  /** Routes the calls these tests make; `patch` answers the label PATCH. */
  function stubFetch({ words = [], saved = null, patch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ word: { id: 3, labels: ["Chapter 3"] } }) }) } = {}) {
    const fetchMock = vi.fn((url, opts = {}) => {
      if (String(url).startsWith("/api/words") && opts.method === "POST") {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ word: saved }) });
      }
      if (String(url).startsWith("/api/words") && opts.method === "PATCH") return patch();
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words }) });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  async function scan() {
    const { ocrLocal } = await import("../lib/ocr.js");
    ocrLocal.mockResolvedValue("Koira juoksee.");
    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    await act(async () => { fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } }); });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
  }

  const bodyOf = (fetchMock, method) => JSON.parse(fetchMock.mock.calls.find(([, o]) => o?.method === method)[1].body);

  it("saves a word with the label in use, which the bar names", async () => {
    const fetchMock = stubFetch({ saved: { ...KOIRA, labels: ["Chapter 3"] } });
    render(<Luku />);
    await scan();
    expect(screen.getByText(/Words you add are labelled/).parentElement.textContent).toContain("Chapter 3");

    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ })); });

    expect(bodyOf(fetchMock, "POST").labels).toEqual(["Chapter 3"]);
    expect(await screen.findByText("✓ labelled Chapter 3")).toBeTruthy();
  });

  it("saves a word without labels once labelling is stopped", async () => {
    const fetchMock = stubFetch({ saved: KOIRA });
    render(<Luku />);
    await scan();
    fireEvent.click(screen.getByRole("button", { name: "Stop labelling words Chapter 3" }));

    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ })); });

    expect("labels" in bodyOf(fetchMock, "POST")).toBe(false);
    expect(localStorage.getItem("luku_active_label:u1")).toBeNull();
  });

  it("labels a word already on the list from its popup", async () => {
    const fetchMock = stubFetch({ words: [KOIRA] });
    render(<Luku />);
    await scan();
    await screen.findByRole("button", { name: "1 words" });

    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "+ Label Chapter 3" })); });

    expect(bodyOf(fetchMock, "PATCH")).toEqual({ id: 3, addLabels: ["Chapter 3"], removeLabels: [] });
    expect(await screen.findByText("✓ labelled Chapter 3")).toBeTruthy();
  });

  it("labels a second word while the first is still being labelled", async () => {
    const JUOSTA = { ...WORD, id: 4, labels: [] };
    mocks.translateWord.mockImplementation((_k, form) => Promise.resolve(form === "Koira"
      ? { base: "koira", translations: ["dog"], pos: "noun" }
      : { base: "juosta", translations: ["to run"], pos: "verb" }));
    const patches = [];
    const fetchMock = stubFetch({
      words: [KOIRA, JUOSTA],
      patch: () => new Promise((resolve) => patches.push(resolve)),
    });
    render(<Luku />);
    await scan();
    await screen.findByRole("button", { name: "2 words" });

    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "+ Label Chapter 3" })); });
    await act(async () => { fireEvent.click(screen.getByText("juoksee")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "+ Label Chapter 3" })); });

    expect(fetchMock.mock.calls.filter(([, o]) => o?.method === "PATCH").map(([, o]) => JSON.parse(o.body).id)).toEqual([3, 4]);
    await act(async () => { for (const p of patches) p({ ok: true, status: 200, json: () => Promise.resolve({ word: { id: 0, labels: [] } }) }); });
  });

  it("follows a rename of the label in use, and drops it once removed everywhere", async () => {
    // Left behind, the old name came back with the next word added.
    stubFetch({ words: [{ ...KOIRA, labels: ["Chapter 3"] }] });
    render(<Luku />);
    await scan();
    fireEvent.click(await screen.findByRole("button", { name: "1 words" }));

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [{ id: 3, labels: ["Luku 3"] }] }) })));
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename “Chapter 3”" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Luku 3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rename" })); });
    expect(localStorage.getItem("luku_active_label:u1")).toBe("Luku 3");

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [{ id: 3, labels: [] }] }) })));
    fireEvent.click(screen.getByRole("button", { name: "Remove label" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove label" })); });
    expect(localStorage.getItem("luku_active_label:u1")).toBeNull();
  });

  it("says so when labelling a saved word did not land", async () => {
    stubFetch({ words: [KOIRA], patch: failed });
    render(<Luku />);
    await scan();
    await screen.findByRole("button", { name: "1 words" });

    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "+ Label Chapter 3" })); });

    expect(screen.getByRole("alert").textContent).toContain("Couldn't confirm “Chapter 3” was added to koira");
    expect(screen.getByRole("button", { name: "+ Label Chapter 3" })).toBeTruthy();
  });
});

describe("narrowing review to a label", () => {
  const AHEAD = "2999-01-01T00:00:00.000Z";
  // Two due words, one in "Ch 3"; a third with a label but not due.
  const WORDS = [
    { ...WORD, id: 1, base: "juosta", labels: ["Ch 3"] },
    { ...WORD, id: 2, base: "talo", translations: ["house"], labels: [] },
    { ...WORD, id: 3, base: "metsä", translations: ["forest"], labels: ["Luonto"], next_review_at: AHEAD },
  ];
  const scopeRow = () => screen.getByRole("group", { name: "Review words with label" });

  beforeEach(() => { signedIn(); saveKey(); });

  it("offers every label with its due count, and none for a reader without labels", async () => {
    mockApi({ words: WORDS });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });
    const chips = within(scopeRow()).getAllByRole("button").map((b) => b.textContent);
    expect(chips).toEqual(["All", "Ch 3 · 1 due", "Luonto"]);
    expect(within(scopeRow()).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();

    mockApi({ words: WORDS.map((w) => ({ ...w, labels: [] })) });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });
    expect(screen.queryByRole("group", { name: "Review words with label" })).toBeNull();
  });

  it("lists labels with the most words due first, so they are in view before the row scrolls", async () => {
    mockApi({ words: [
      { ...WORD, id: 1, labels: ["Aamu"], next_review_at: AHEAD },
      { ...WORD, id: 2, labels: ["Zeta"] },
      { ...WORD, id: 3, labels: ["Myöhä", "Zeta"] },
      { ...WORD, id: 4, labels: ["Myöhä"], next_review_at: AHEAD },
    ] });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });
    expect(within(scopeRow()).getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Zeta · 2 due", "Myöhä · 1 due", "Aamu"]);
  });

  it("draws the due pass only from the label's words, and names the label in the pass", async () => {
    mockApi({ words: WORDS });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });

    fireEvent.click(within(scopeRow()).getByRole("button", { name: /^Ch 3/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review 1 due word" }));

    expect(screen.getByText("juosta")).toBeTruthy();
    expect(screen.getByText("1 / 1")).toBeTruthy();
    expect(screen.getByTitle("Ch 3").textContent).toBe("Ch 3");
  });

  it("repeats only the label's words once none of them is due", async () => {
    mockApi({ words: WORDS });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });

    fireEvent.click(within(scopeRow()).getByRole("button", { name: "Luonto" }));
    // Not "nothing is due": the row shows Ch 3 with a word due.
    expect(screen.getAllByText(/Nothing with this label is due right now/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Repeat 1 word" }));
    expect(screen.getByText("metsä")).toBeTruthy();
  });

  it("says an empty narrowed pass has nothing due for the label, not for every word", async () => {
    // Reached from the read stage's review button while the label has nothing due.
    const { ocrLocal } = await import("../lib/ocr.js");
    ocrLocal.mockResolvedValue("Koira juoksee.");
    mockApi({ words: WORDS });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });
    fireEvent.click(within(scopeRow()).getByRole("button", { name: "Luonto" }));

    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    await act(async () => { fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } }); });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
    fireEvent.click(screen.getByRole("button", { name: "Done Reading → Review" }));

    expect(screen.getByText(/No words labelled “Luonto” are due/)).toBeTruthy();
    expect(screen.queryByText(/No words due for review/)).toBeNull();
  });

  it("narrows reverse practice to the label too", async () => {
    const unlocked = { review_count: 2, next_review_at: AHEAD, reverse: null };
    mockApi({ words: [{ ...WORDS[0], ...unlocked }, { ...WORDS[1], ...unlocked }, WORDS[2]] });
    render(<Luku />);
    await screen.findByRole("button", { name: /Reverse practice.*\(2\)/ });

    fireEvent.click(within(scopeRow()).getByRole("button", { name: /^Ch 3/ }));
    fireEvent.click(screen.getByRole("button", { name: /Reverse practice.*\(1\)/ }));
    expect(screen.getByText("1 / 1")).toBeTruthy();
  });

  it("follows a rename of the label, and goes back to every word once it is removed", async () => {
    mockApi({ words: WORDS });
    render(<Luku />);
    await screen.findByRole("button", { name: /Review 2 due words/ });
    fireEvent.click(within(scopeRow()).getByRole("button", { name: /^Ch 3/ }));
    fireEvent.click(screen.getByRole("button", { name: "3 words" }));

    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [{ id: 1, labels: ["Luku 3"] }] }) })));
    fireEvent.click(screen.getByRole("button", { name: "Ch 3 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename “Ch 3”" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Luku 3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rename" })); });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(within(scopeRow()).getByRole("button", { name: /^Luku 3/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Review 1 due word" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "3 words" }));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ words: [{ id: 1, labels: [] }] }) })));
    fireEvent.click(screen.getByRole("button", { name: "Luku 3 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove label" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove label" })); });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(within(scopeRow()).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Review 2 due words" })).toBeTruthy();
  });
});

describe("switching accounts", () => {
  const SCANNED = "Koira juoksee.";

  async function scan(ocr) {
    ocr.mockResolvedValue(SCANNED);
    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [file] } });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
  }

  /** Sign out, then in as `id`, without the page ever reloading. */
  async function switchTo(id, rerender) {
    signedOut();
    await act(async () => { rerender(<Luku />); });
    expect(screen.getByRole("button", { name: "Sign in with email" })).toBeTruthy();
    signedIn(id);
    await act(async () => { rerender(<Luku />); });
  }

  it("does not hand the previous reader's API key to the next one", async () => {
    signedIn("u1");
    saveKey("sk-ant-u1", "u1");
    mockApi({ words: [] });
    const { rerender } = render(<Luku />);
    await screen.findByText("Photograph a Finnish page");

    await switchTo("u2", rerender);

    // u1's credit is not u2's to spend, so u2 is asked for their own key.
    expect(await screen.findByLabelText("Anthropic API key")).toBeTruthy();
  });

  it("does not show the previous reader's scanned page or word list", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    signedIn("u1");
    saveKey("sk-ant-u1", "u1");
    saveKey("sk-ant-u2", "u2");
    mockApi({ words: [WORD] });
    const { rerender } = render(<Luku />);

    await scan(ocrLocal);
    await screen.findByRole("button", { name: "1 words" });

    mockApi({ words: [] });
    await switchTo("u2", rerender);

    expect(await screen.findByText("Photograph a Finnish page")).toBeTruthy();
    expect(screen.queryByText("juoksee")).toBeNull();
    expect(screen.queryByRole("button", { name: "1 words" })).toBeNull();
  });
});

describe("reminders", () => {
  let env;
  beforeEach(() => { env = fakePush({ subscribedWith: PUBLIC_KEY }); });
  afterEach(() => { clearPush(); window.history.replaceState(null, "", "/"); });

  const open = async (words = [WORD]) => {
    signedIn();
    saveKey();
    const fetchMock = mockApi({ words });
    render(<Luku />);
    await screen.findByText("Photograph a Finnish page");
    return fetchMock;
  };
  // What public/sw.js posts to an app that is already running.
  const tapReminder = () => act(async () => {
    env.worker.dispatchEvent(new MessageEvent("message", { data: { type: "luku:review-due" } }));
  });

  it("starts the due review when opened from a reminder, and only the once", async () => {
    window.history.replaceState(null, "", "/?review=due");
    signedIn();
    saveKey();
    mockApi({ words: [WORD] });
    render(<Luku />);
    expect(await screen.findByRole("button", { name: "Show answer" })).toBeTruthy();
    // Gone from the address, so a reload comes back to the home screen.
    expect(window.location.search).toBe("");
  });

  it("stays home when what was due has been reviewed since", async () => {
    window.history.replaceState(null, "", "/?review=due");
    await open([{ ...WORD, next_review_at: "2999-01-01T00:00:00.000Z" }]);
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show answer" })).toBeNull();
  });

  it("starts a review in an app left open on a finished one", async () => {
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /Review 1 due word/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Show answer" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Easy" })));
    expect(await screen.findByText("Session complete")).toBeTruthy();
    await tapReminder();
    expect(await screen.findByRole("button", { name: "Show answer" })).toBeTruthy();
  });

  it("leaves a reader who is in the middle of a page where they were", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    ocrLocal.mockResolvedValue("Koira juoksee.");
    await open();
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(["x"], "p.jpg", { type: "image/jpeg" })] } });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
    await tapReminder();
    expect(screen.getByText("Koira")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show answer" })).toBeNull();
  });

  it("reviews words added since the app was opened, which the reminder counted", async () => {
    const { ocrLocal } = await import("../lib/ocr.js");
    mocks.translateWord.mockResolvedValue({ base: "koira", translations: ["dog"], formTranslation: "dog", pos: "noun" });
    signedIn();
    saveKey();
    mockApi({ saved: { ...WORD, id: 2, base: "koira", translations: ["dog"], pos: "noun" } });
    render(<Luku />);
    ocrLocal.mockResolvedValue("Koira juoksee.");
    await screen.findByText("Photograph a Finnish page");
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(["x"], "p.jpg", { type: "image/jpeg" })] } });
    });
    fireEvent.click(await screen.findByRole("button", { name: "Skip crop" }));
    await screen.findByText("Koira");
    await act(async () => { fireEvent.click(screen.getByText("Koira")); });
    fireEvent.click(await screen.findByRole("button", { name: /Add to review list/ }));
    await screen.findByRole("button", { name: "1 new" });
    fireEvent.click(screen.getByText("Luku"));
    await screen.findByText("Photograph a Finnish page");
    await tapReminder();
    expect(await screen.findByRole("button", { name: "Show answer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "1 new" })).toBeNull();
  });

  it("leaves focus on the menu once the offer it was opened from is gone", async () => {
    fakeDevice({ standalone: true });
    env = fakePush({ permission: "default" });
    signedIn();
    saveKey();
    mockApi({ words: [WORD] });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url, init) => (String(url).startsWith("/api/push")
      ? Promise.resolve({ ok: true, status: 200, json: async () => ({ configured: true, publicKey: PUBLIC_KEY }) }) : inner(url, init))));
    render(<Luku />);
    const setUp = await screen.findByRole("button", { name: "Set up" });
    setUp.focus();
    fireEvent.click(setUp);
    fireEvent.click(await screen.findByRole("button", { name: "Turn on reminders" }));
    await screen.findByText(/Reminders are on/);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Menu" }));
  });

  it("waits for the list when the first load failed", async () => {
    window.history.replaceState(null, "", "/?review=due");
    signedIn();
    saveKey();
    mockApi({ words: [WORD] });
    const working = globalThis.fetch;
    let down = true;
    vi.stubGlobal("fetch", vi.fn((url, init) => (down && url === "/api/words" ? Promise.resolve({ ok: false, status: 500 }) : working(url, init))));
    render(<Luku />);
    const retry = await screen.findByRole("button", { name: /retry|try again/i });
    down = false;
    fireEvent.click(retry);
    expect(await screen.findByRole("button", { name: "Show answer" })).toBeTruthy();
  });

  it("gives up waiting for due words, rather than starting a review out of nowhere", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const soon = new Date(Date.now() + 60_000).toISOString();
      await open([{ ...WORD, next_review_at: soon }]);
      await tapReminder();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      // Any render at all looks at the request again.
      fireEvent.click(screen.getByRole("button", { name: "Menu" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Telegram" }));
      expect(screen.queryByRole("button", { name: "Show answer" })).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("keeps the reader's reminders when signing out fails", async () => {
    const { authClient } = await import("../lib/authClient.js");
    localStorage.setItem(remindersStorageKey("u1"), JSON.stringify({ hour: 9 }));
    signedIn();
    saveKey();
    mockApi({ words: [WORD] });
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn((url, init) => (String(url).startsWith("/api/push")
      ? Promise.resolve({ ok: true, status: 200, json: async () => ({ configured: true, publicKey: PUBLIC_KEY }) }) : inner(url, init))));
    render(<Luku />);
    await screen.findByText("Photograph a Finnish page");
    authClient.signOut.mockResolvedValue({ error: new Error("down") });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" })));
    expect(await screen.findByText(/Couldn't confirm you were signed out/)).toBeTruthy();
    await waitFor(() => { expect(env.unsubscribed).toHaveLength(1); expect(env.subscription).not.toBeNull(); });
  });

  it("stops this device's reminders before signing out", async () => {
    const { authClient } = await import("../lib/authClient.js");
    localStorage.setItem(remindersStorageKey("u1"), JSON.stringify({ hour: 9 }));
    await open();
    authClient.signOut.mockImplementation(async () => { expect(env.unsubscribed).toHaveLength(1); });
    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" })));
    await waitFor(() => expect(authClient.signOut).toHaveBeenCalled());
  });
});
