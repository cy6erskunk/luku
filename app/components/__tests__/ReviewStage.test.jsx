// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import ReviewStage from "../ReviewStage.jsx";

afterEach(cleanup);

const WORD = { id: 1, base: "juosta", translations: ["to run", "run"], pos: "verb", interval_days: 3, ease_factor: "2.5" };
const WORD_NO_BASE = { id: 2, base: "koira", translations: ["dog"], pos: "noun", interval_days: 0, ease_factor: "2.5" };

function setup(props = {}) {
  const defaults = {
    queue: [1], revIdx: 0, showAnswer: false, setShowAnswer: vi.fn(),
    grading: false, dbWords: [WORD], loadingWords: false,
    onGrade: vi.fn(), onScanAnother: vi.fn(),
  };
  render(<ReviewStage {...defaults} {...props} />);
  return { ...defaults, ...props };
}

describe("ReviewStage – loading", () => {
  it("shows a loading indicator", () => {
    setup({ loadingWords: true });
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("does not show the word card while loading", () => {
    setup({ loadingWords: true });
    expect(screen.queryByText("juosta")).toBeNull();
  });
});

describe("ReviewStage – empty queue", () => {
  it("shows the all-caught-up message", () => {
    setup({ queue: [], dbWords: [WORD] });
    expect(screen.getByText(/all caught up/i)).toBeTruthy();
  });

  it("shows vocabulary word count", () => {
    setup({ queue: [], dbWords: [WORD, WORD_NO_BASE] });
    expect(screen.getByText(/2 words/)).toBeTruthy();
  });

  it("uses singular for one word", () => {
    setup({ queue: [], dbWords: [WORD] });
    expect(screen.getByText(/1 word in your vocabulary/)).toBeTruthy();
  });

  it("calls onScanAnother when Back to Scan is clicked", () => {
    const onScanAnother = vi.fn();
    setup({ queue: [], onScanAnother });
    fireEvent.click(screen.getByRole("button", { name: /back to scan/i }));
    expect(onScanAnother).toHaveBeenCalled();
  });
});

describe("ReviewStage – session complete", () => {
  it("shows the session-complete screen when revIdx >= queue.length", () => {
    setup({ queue: [1], revIdx: 1, dbWords: [WORD] });
    expect(screen.getByText(/session complete/i)).toBeTruthy();
  });

  it("shows the correct reviewed card count", () => {
    setup({ queue: [1, 2], revIdx: 2, dbWords: [WORD, WORD_NO_BASE] });
    expect(screen.getByText("2")).toBeTruthy();
  });

  it("uses singular 'card' for one card", () => {
    setup({ queue: [1], revIdx: 1, dbWords: [WORD] });
    const el = screen.getByText((_, node) => node.nodeName === "P" && /1\s*card(?!s)/i.test(node?.textContent ?? ""));
    expect(el).toBeTruthy();
  });

  it("calls onScanAnother when Scan Another Page is clicked", () => {
    const onScanAnother = vi.fn();
    setup({ queue: [1], revIdx: 1, onScanAnother });
    fireEvent.click(screen.getByRole("button", { name: /scan another page/i }));
    expect(onScanAnother).toHaveBeenCalled();
  });

  it("calls onGoHome, not onScanAnother, when Back to Home is clicked", () => {
    const onScanAnother = vi.fn();
    const onGoHome = vi.fn();
    setup({ queue: [1], revIdx: 1, onScanAnother, onGoHome });
    fireEvent.click(screen.getByRole("button", { name: /back to home/i }));
    expect(onGoHome).toHaveBeenCalled();
    expect(onScanAnother).not.toHaveBeenCalled();
  });
});

describe("ReviewStage – card in progress", () => {
  it("renders the current word", () => {
    setup();
    expect(screen.getByText("juosta")).toBeTruthy();
  });

  it("shows progress counter", () => {
    setup({ queue: [1, 2], revIdx: 0, dbWords: [WORD, WORD_NO_BASE] });
    expect(screen.getByText("1 / 2")).toBeTruthy();
  });

  it("shows only the base form on the card front", () => {
    setup({ queue: [2], dbWords: [WORD_NO_BASE] });
    const matches = screen.queryAllByText(/koira/);
    expect(matches.length).toBe(1);
  });

  it("shows the base form as the card front for an inflected word", () => {
    const inflected = { ...WORD, id: 3, base: "juosta", forms: [{ word: "juoksin", translation: "I ran" }] };
    setup({ queue: [3], dbWords: [inflected] });
    expect(screen.getByText("juosta")).toBeTruthy();
    expect(screen.queryByText(/juoksin/)).toBeNull();
  });

  it("shows scanned forms with their translations after the answer is revealed", () => {
    const inflected = { ...WORD, id: 3, base: "juosta", forms: [{ word: "juoksin", translation: "I ran" }] };
    setup({ queue: [3], dbWords: [inflected], showAnswer: true });
    expect(screen.getByText(/seen in text/i)).toBeTruthy();
    expect(screen.getByText("juoksin")).toBeTruthy();
    expect(screen.getByText(/I ran/)).toBeTruthy();
  });

  it("hides the seen-in-text block when no inflections are recorded", () => {
    setup({ queue: [2], dbWords: [WORD_NO_BASE], showAnswer: true });
    expect(screen.queryByText(/seen in text/i)).toBeNull();
  });

  it("keeps the example behind a spoiler on the card front until it is tapped", () => {
    const withExample = { ...WORD, example: "Minä juoksen.", example_translation: "I run." };
    const { setShowAnswer } = setup({ dbWords: [withExample], showAnswer: false });
    const spoiler = screen.getByRole("button", { name: "Show example" });
    // Hidden from assistive tech as well as blurred, so it is not read out.
    expect(screen.getByText("Minä juoksen.").closest("[aria-hidden='true']")).toBeTruthy();
    fireEvent.click(spoiler);
    expect(screen.queryByRole("button", { name: "Show example" })).toBeNull();
    const revealed = screen.getByText("Minä juoksen.");
    expect(revealed.closest("[aria-hidden='true']")).toBeNull();
    // Focus follows the button that was removed.
    expect(document.activeElement).toBe(revealed);
    // Revealing the context does not turn the card over.
    expect(setShowAnswer).not.toHaveBeenCalled();
    expect(screen.queryByText("I run.")).toBeNull();
  });

  it("hides the next card's example again after one was revealed", () => {
    const a = { ...WORD, example: "Minä juoksen." };
    const b = { ...WORD_NO_BASE, example: "Iso koira." };
    const props = {
      queue: [1, 2], revIdx: 0, showAnswer: false, setShowAnswer: vi.fn(),
      grading: false, dbWords: [a, b], loadingWords: false, onGrade: vi.fn(), onScanAnother: vi.fn(),
    };
    const { rerender } = render(<ReviewStage {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Show example" }));
    rerender(<ReviewStage {...props} revIdx={1} />);
    expect(screen.getByRole("button", { name: "Show example" })).toBeTruthy();
  });

  it("hides the example again when a pass restarts on the same word", () => {
    // Same word, same position, new pass: a key on queue position would match
    // and leave the example revealed.
    const a = { ...WORD, example: "Minä juoksen." };
    const props = {
      queue: [1], revIdx: 0, showAnswer: false, setShowAnswer: vi.fn(),
      grading: false, dbWords: [a], loadingWords: false, onGrade: vi.fn(), onScanAnother: vi.fn(),
    };
    const { rerender } = render(<ReviewStage {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Show example" }));
    rerender(<ReviewStage {...props} />);
    expect(screen.queryByRole("button", { name: "Show example" })).toBeNull();
    rerender(<ReviewStage {...props} queue={[1]} />);
    expect(screen.getByRole("button", { name: "Show example" })).toBeTruthy();
  });

  it("shows the example plainly once the answer is revealed", () => {
    const withExample = { ...WORD, example: "Minä juoksen." };
    setup({ dbWords: [withExample], showAnswer: true });
    expect(screen.queryByRole("button", { name: "Show example" })).toBeNull();
    expect(screen.getByText("Minä juoksen.").closest("[aria-hidden='true']")).toBeNull();
  });

  it("shows the example translation on the answer side after reveal", () => {
    const withExample = { ...WORD, example: "Minä juoksen.", example_translation: "I run." };
    setup({ dbWords: [withExample], showAnswer: true });
    expect(screen.getByText("Minä juoksen.")).toBeTruthy();
    expect(screen.getByText("I run.")).toBeTruthy();
  });

  it("hides the example block when no example is recorded", () => {
    setup({ showAnswer: false });
    expect(screen.queryByText(/Minä/)).toBeNull();
  });

  it("shows Show answer button before answer is revealed", () => {
    setup();
    expect(screen.getByRole("button", { name: /show answer/i })).toBeTruthy();
  });

  it("calls setShowAnswer(true) when Show answer is clicked", () => {
    const setShowAnswer = vi.fn();
    setup({ setShowAnswer });
    fireEvent.click(screen.getByRole("button", { name: /show answer/i }));
    expect(setShowAnswer).toHaveBeenCalledWith(true);
  });

  it("shows grade buttons after answer is revealed", () => {
    setup({ showAnswer: true });
    expect(screen.getByRole("button", { name: /again/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /hard/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /easy/i })).toBeTruthy();
  });

  it("shows translations when answer is revealed", () => {
    setup({ showAnswer: true });
    expect(screen.getByText("to run")).toBeTruthy();
  });

  it("shows part of speech when answer is revealed", () => {
    setup({ showAnswer: true });
    expect(screen.getByText("verb")).toBeTruthy();
  });

  it("calls onGrade(1) when Again is clicked", () => {
    const onGrade = vi.fn();
    setup({ showAnswer: true, onGrade });
    fireEvent.click(screen.getByRole("button", { name: /again/i }));
    expect(onGrade).toHaveBeenCalledWith(1);
  });

  it("calls onGrade(3) when Hard is clicked", () => {
    const onGrade = vi.fn();
    setup({ showAnswer: true, onGrade });
    fireEvent.click(screen.getByRole("button", { name: /hard/i }));
    expect(onGrade).toHaveBeenCalledWith(3);
  });

  it("calls onGrade(5) when Easy is clicked", () => {
    const onGrade = vi.fn();
    setup({ showAnswer: true, onGrade });
    fireEvent.click(screen.getByRole("button", { name: /easy/i }));
    expect(onGrade).toHaveBeenCalledWith(5);
  });

  it("disables grade buttons while grading", () => {
    setup({ showAnswer: true, grading: true });
    expect(screen.getByRole("button", { name: /again/i }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /easy/i }).disabled).toBe(true);
  });

  it("shows SRS stats when answer is revealed and interval > 0", () => {
    setup({ showAnswer: true });
    expect(screen.getByText(/last interval: 3d/)).toBeTruthy();
  });

  it("keeps the ease line for a just-failed card, whose interval is 0", () => {
    const failed = { ...WORD_NO_BASE, lapses: 1, ease_factor: "1.96" };
    setup({ showAnswer: true, queue: [2], dbWords: [failed] });
    expect(screen.getByText(/just missed · ease: 2\.0/)).toBeTruthy();
  });

  it("hides SRS stats when interval is 0", () => {
    setup({ showAnswer: true, queue: [2], dbWords: [WORD_NO_BASE] });
    expect(screen.queryByText(/last interval/)).toBeNull();
  });

  it("returns null when the queued word is missing from dbWords", () => {
    const { container } = render(
      <ReviewStage queue={[99]} revIdx={0} showAnswer={false} setShowAnswer={vi.fn()}
        grading={false} dbWords={[]} loadingWords={false} onGrade={vi.fn()} onScanAnother={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("ReviewStage – new-review mode", () => {
  it("shows the New words heading", () => {
    setup({ isNewReview: true });
    // Both the step label and the mode heading contain "New words".
    expect(screen.getAllByText(/new words/i).length).toBeGreaterThanOrEqual(1);
    // The badge says the word is already saved; the pass only offers Remove.
    expect(screen.getByText(/saved · remove\?/i)).toBeTruthy();
    expect(screen.queryByText(/keep or remove/i)).toBeNull();
  });

  it("shows Keep and Remove buttons after reveal", () => {
    setup({ isNewReview: true, showAnswer: true });
    expect(screen.getByRole("button", { name: /keep/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /remove/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /again/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /hard/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /easy/i })).toBeNull();
  });

  it("calls onKeepNew with the word id when Keep is clicked", () => {
    const onKeepNew = vi.fn();
    const onGrade = vi.fn();
    setup({ isNewReview: true, showAnswer: true, onKeepNew, onGrade });
    fireEvent.click(screen.getByRole("button", { name: /keep/i }));
    expect(onKeepNew).toHaveBeenCalledWith(WORD.id);
    expect(onGrade).not.toHaveBeenCalled();
  });

  it("calls onRemoveNew with the word id when Remove is clicked", () => {
    const onRemoveNew = vi.fn();
    setup({ isNewReview: true, showAnswer: true, onRemoveNew });
    fireEvent.click(screen.getByRole("button", { name: /remove/i }));
    expect(onRemoveNew).toHaveBeenCalledWith(WORD.id);
  });

  it("hides SRS stats block regardless of interval", () => {
    setup({ isNewReview: true, showAnswer: true });
    expect(screen.queryByText(/last interval/)).toBeNull();
  });

  it("session complete offers Continue → Review N due when due words remain", () => {
    const onStartReview = vi.fn();
    setup({
      isNewReview: true,
      queue: [1], revIdx: 1, dbWords: [WORD],
      dueWords: [WORD_NO_BASE],
      onStartReview,
    });
    const btn = screen.getByRole("button", { name: /continue.*review 1 due/i });
    fireEvent.click(btn);
    expect(onStartReview).toHaveBeenCalled();
  });

  it("session complete says 'New words triaged'", () => {
    setup({
      isNewReview: true,
      queue: [1], revIdx: 1, dbWords: [WORD],
    });
    expect(screen.getByText(/new words triaged/i)).toBeTruthy();
  });

  it("session complete hides Continue button when no due words remain", () => {
    setup({
      isNewReview: true,
      queue: [1], revIdx: 1, dbWords: [WORD],
      dueWords: [],
    });
    expect(screen.queryByRole("button", { name: /continue.*review/i })).toBeNull();
  });
});

describe("ReviewStage – new-review mode with preexisting words", () => {
  it("shows the 'in your list' badge when the current card is preexisting", () => {
    setup({
      isNewReview: true,
      preexistingNewIds: new Set([WORD.id]),
    });
    expect(screen.getByText(/in your list/i)).toBeTruthy();
  });

  it("does not show the badge when the current card is not preexisting", () => {
    setup({
      isNewReview: true,
      preexistingNewIds: new Set(),
    });
    expect(screen.queryByText(/in your list/i)).toBeNull();
  });

  it("shows Skip instead of Remove for a preexisting card", () => {
    setup({
      isNewReview: true, showAnswer: true,
      preexistingNewIds: new Set([WORD.id]),
    });
    expect(screen.getByRole("button", { name: /^skip$/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^remove$/i })).toBeNull();
  });

  it("offers Skip and Again, not Keep, for a preexisting card", () => {
    setup({
      isNewReview: true, showAnswer: true,
      preexistingNewIds: new Set([WORD.id]),
    });
    expect(screen.getByRole("button", { name: /^skip$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^again$/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^keep$/i })).toBeNull();
  });

  it("Again calls onAgainNew with the word id, not onKeepNew or onGrade", () => {
    const onAgainNew = vi.fn();
    const onKeepNew = vi.fn();
    const onGrade = vi.fn();
    setup({
      isNewReview: true, showAnswer: true,
      preexistingNewIds: new Set([WORD.id]),
      onAgainNew, onKeepNew, onGrade,
    });
    fireEvent.click(screen.getByRole("button", { name: /^again$/i }));
    expect(onAgainNew).toHaveBeenCalledWith(WORD.id);
    expect(onKeepNew).not.toHaveBeenCalled();
    expect(onGrade).not.toHaveBeenCalled();
  });

  it("Skip calls onRemoveNew with the word id (parent branches by preexistence)", () => {
    const onRemoveNew = vi.fn();
    setup({
      isNewReview: true, showAnswer: true,
      preexistingNewIds: new Set([WORD.id]),
      onRemoveNew,
    });
    fireEvent.click(screen.getByRole("button", { name: /^skip$/i }));
    expect(onRemoveNew).toHaveBeenCalledWith(WORD.id);
  });

  it("hides the badge in regular due review even if preexistingNewIds includes the id", () => {
    setup({
      isNewReview: false,
      preexistingNewIds: new Set([WORD.id]),
    });
    expect(screen.queryByText(/in your list/i)).toBeNull();
  });
});

describe("ReviewStage – disables Remove/Skip while a delete is in flight", () => {
  it("disables Remove when the current word id is in deletingIds", () => {
    setup({
      isNewReview: true, showAnswer: true,
      deletingIds: new Set([WORD.id]),
    });
    expect(screen.getByRole("button", { name: /remove/i }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /keep/i }).disabled).toBe(true);
  });

  it("disables Skip for a preexisting card while its delete is in flight", () => {
    setup({
      isNewReview: true, showAnswer: true,
      preexistingNewIds: new Set([WORD.id]),
      deletingIds: new Set([WORD.id]),
    });
    expect(screen.getByRole("button", { name: /skip/i }).disabled).toBe(true);
  });

  it("leaves Remove enabled when a different word's delete is in flight", () => {
    setup({
      isNewReview: true, showAnswer: true,
      deletingIds: new Set([WORD_NO_BASE.id]),
    });
    expect(screen.getByRole("button", { name: /remove/i }).disabled).toBe(false);
  });
});

describe("ReviewStage – session-complete step label", () => {
  it("uses 'Step 3 — New words' on the session-complete screen in new-review mode", () => {
    setup({
      isNewReview: true,
      queue: [1], revIdx: 1, dbWords: [WORD],
    });
    expect(screen.getByText(/step 3 — new words/i)).toBeTruthy();
  });

  it("uses 'Step 3 — Review' on the session-complete screen in due-review mode", () => {
    setup({
      isNewReview: false,
      queue: [1], revIdx: 1, dbWords: [WORD],
    });
    expect(screen.getByText(/step 3 — review/i)).toBeTruthy();
  });
});

describe("ReviewStage – reverse practice", () => {
  const REV = { ...WORD, example: "Hän juoksee kotiin.", example_translation: "She runs home.", forms: [{ word: "juoksee" }] };

  it("asks with the English side and hides the Finnish word", () => {
    setup({ isReverse: true, dbWords: [REV] });
    expect(screen.getByText("to run")).toBeTruthy();
    expect(screen.getByText("verb")).toBeTruthy();
    expect(screen.queryByText("juosta")).toBeNull();
    expect(screen.queryByText("Hän juoksee kotiin.")).toBeNull();
  });

  it("is labelled as reverse practice, with no tag", () => {
    setup({ isReverse: true, dbWords: [REV] });
    expect(screen.getByText("Reverse practice")).toBeTruthy();
    expect(screen.queryByText(/^beta$/i)).toBeNull();
    expect(screen.queryByText(/^not graded$/i)).toBeNull();
  });

  it("answers with the Finnish word, its example and the forms seen", () => {
    setup({ isReverse: true, dbWords: [REV], showAnswer: true });
    expect(screen.getByText("juosta")).toBeTruthy();
    expect(screen.getByText("Hän juoksee kotiin.")).toBeTruthy();
    expect(screen.getByText("juoksee")).toBeTruthy();
  });

  it("grades with the same three grades as a forward card", () => {
    // A reverse card has a schedule of its own now, so Hard means what it
    // means on the forward side.
    const onGrade = vi.fn();
    setup({ isReverse: true, dbWords: [REV], showAnswer: true, onGrade });
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    fireEvent.click(screen.getByRole("button", { name: "Hard" }));
    fireEvent.click(screen.getByRole("button", { name: "Easy" }));
    expect(onGrade.mock.calls).toEqual([[1], [3], [5]]);
  });

  it("holds the grades while one is out", () => {
    setup({ isReverse: true, dbWords: [REV], showAnswer: true, grading: true });
    expect(screen.getByRole("button", { name: "Easy" }).disabled).toBe(true);
  });

  it("does not offer a new example", () => {
    setup({ isReverse: true, dbWords: [REV], showAnswer: true, onSuggestExample: vi.fn(), onAcceptExample: vi.fn() });
    expect(screen.queryByRole("button", { name: /suggest/i })).toBeNull();
  });

  it("offers more when the pass is done and cards are still waiting", () => {
    const onStartReverse = vi.fn();
    setup({ isReverse: true, dbWords: [REV], revIdx: 1, reverseCount: 12, onStartReverse });
    expect(screen.getByText(/reviewed/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /keep going/i }));
    expect(onStartReverse).toHaveBeenCalled();
  });

  it("labels the ungraded practice pass as not graded, and offers Again and Got it", () => {
    const onGrade = vi.fn();
    setup({ isReverse: true, isReversePractice: true, dbWords: [REV], showAnswer: true, onGrade });
    expect(screen.getByText(/^not graded$/i)).toBeTruthy();
    expect(screen.queryByText(/^beta$/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Hard" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(onGrade.mock.calls).toEqual([[1], [5]]);
  });

  it("offers another ungraded session when a practice pass is done", () => {
    const onStartReverse = vi.fn();
    setup({ isReverse: true, isReversePractice: true, dbWords: [REV], revIdx: 1, reverseCount: 12, reverseGraded: false, onStartReverse });
    expect(screen.getByText(/practised/i)).toBeTruthy();
    const button = screen.getByRole("button", { name: /another session/i });
    expect(button.textContent).toMatch(/not graded/i);
    fireEvent.click(button);
    expect(onStartReverse).toHaveBeenCalled();
  });

  it("offers ungraded practice when a graded pass ends with nothing left to grade", () => {
    setup({ isReverse: true, dbWords: [REV], revIdx: 1, reverseCount: 12, reverseGraded: false, onStartReverse: vi.fn() });
    expect(screen.getByRole("button", { name: /another session.*not graded/i })).toBeTruthy();
  });

  it("does not offer another reverse session after a regular review", () => {
    setup({ dbWords: [REV], revIdx: 1, reverseCount: 12, onStartReverse: vi.fn() });
    expect(screen.queryByRole("button", { name: /keep going/i })).toBeNull();
  });
});
