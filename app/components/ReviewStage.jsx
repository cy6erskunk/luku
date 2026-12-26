import { useState, useRef, useEffect } from "react";
import { Bp, Bg } from "../lib/styles.js";
import { plural } from "../../lib/shared/plural.js";
import { wordForms } from "../lib/utils.js";
import ExamplePicker from "./ExamplePicker.jsx";
import ReverseButton, { NotGradedTag } from "./ReverseButton.jsx";

const POS_CLR = { verb: "#7a9e7e", noun: "#9e8a7a", adjective: "#7a8a9e", adverb: "#9e7a9e" };
const EXAMPLE_STYLE = { fontSize: 13, color: "#6b645e", fontStyle: "italic" };

// The example on the question side, blurred until tapped — as the Telegram
// card's spoiler does — so the word can be recalled without its context first
// and the context revealed without turning the card over. One-way: a stray tap
// on the revealed sentence should not hide it again.
function SpoilerExample({ text, revealed, onReveal }) {
  const revealedRef = useRef(null);
  // Revealing removes the button that had focus; hand it to the sentence
  // instead, so a keyboard reader is not dropped back to the top of the page.
  const focusRef = useRef(false);
  useEffect(() => {
    if (!revealed || !focusRef.current) return;
    focusRef.current = false;
    revealedRef.current?.focus();
  }, [revealed]);
  if (revealed) {
    return <div ref={revealedRef} tabIndex={-1} style={{ ...EXAMPLE_STYLE, outline: "none" }}>{text}</div>;
  }
  return (
    <button
      type="button"
      onClick={() => { focusRef.current = true; onReveal(); }}
      aria-label="Show example"
      title="Show example"
      style={{ ...EXAMPLE_STYLE, background: "rgba(255,255,255,0.04)", border: "none", borderRadius: 6, padding: "1px 4px", margin: "-1px -4px", cursor: "pointer", fontFamily: "inherit" }}
    >
      {/* Blurred rather than replaced, so the sentence's length shows and the
          card does not shift on reveal. Hidden from screen readers, which
          would otherwise read the spoiler out. */}
      <span aria-hidden="true" style={{ filter: "blur(5px)", userSelect: "none" }}>{text}</span>
    </button>
  );
}

// A reverse-practice card (app/lib/reverse.js): the English side asks, the
// Finnish side answers. The part of speech is on the question side because
// "run" alone could be juosta or juoksu. The English example is a tappable
// hint, as the Finnish one is on a forward card; the Finnish example stays on
// the answer side, since it contains the word being recalled.
function ReverseCard({ w, forms, showAnswer, revealed, onReveal }) {
  const [first, ...rest] = w.translations || [];
  return (
    <>
      {w.pos && <div style={{ fontSize: 10, color: POS_CLR[w.pos] ?? "#666", marginBottom: 10 }}>{w.pos}</div>}
      <div style={{ fontSize: 26, marginBottom: 4 }}>{first}</div>
      {rest.length > 0 && <div style={{ fontSize: 13, color: "#6b645e" }}>{rest.join(", ")}</div>}
      {w.example_translation && (
        <div style={{ marginTop: 10 }}>
          {showAnswer
            ? <div style={EXAMPLE_STYLE}>{w.example_translation}</div>
            : <SpoilerExample text={w.example_translation} revealed={revealed} onReveal={onReveal} />}
        </div>
      )}
      {showAnswer && (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.06)", width: "100%", paddingTop: 18, marginTop: 14 }}>
          <div lang="fi" style={{ fontSize: 30, marginBottom: 4 }}>{w.base}</div>
          {w.example && <div lang="fi" style={{ ...EXAMPLE_STYLE, marginTop: 8 }}>{w.example}</div>}
          {forms.length > 0 && (
            <div style={{ marginTop: 14, fontSize: 12, color: "#6b645e" }}>
              <span style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "#4a7c9e", fontFamily: "monospace", marginRight: 6 }}>seen as</span>
              <span lang="fi" style={{ color: "#a89f93" }}>{forms.map((f) => f.word).join(", ")}</span>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default function ReviewStage({
  queue, revIdx, showAnswer, setShowAnswer, grading,
  dbWords, loadingWords,
  onGrade, onScanAnother, onGoHome, onRemoveNew, onKeepNew, onAgainNew,
  isRepeat, isNewReview, isReverse, isReversePractice = false, scopeLabel = null,
  reverseCount, reverseGraded = true, onStartReverse,
  repeatWords, onStartRepeat,
  dueWords, onStartReview,
  preexistingNewIds,
  deletingIds,
  onSuggestExample, onAcceptExample, onExampleSaveLost,
  nudge = null,
}) {
  // Which card's example popup is open, as queue position plus word id rather
  // than a flag: moving on closes it without an effect, and a failed card
  // coming round again later in the session does not reopen it.
  const [pickingFor, setPickingFor] = useState(null);
  // The ids of the words whose accepted examples are being saved — a set, since
  // a header restart can leave one save running while another word's starts,
  // and each must release only its own hold. The reader stays on such a card
  // until its save settles: every way off it — Again/Hard/Easy, Keep,
  // Remove — unmounts the popup, the only place a refused save is told beside
  // the card it was about. A grade's reply could not undo the save
  // (useWords.applySchedule), so this is about telling, not ordering. The
  // header can still leave mid-save (`onExampleSaveLost` covers that), and the
  // hold stays with the word rather than following the reader.
  const [savingIds, setSavingIds] = useState(() => new Set());
  // Closing the popup from inside removes the button that had focus, which
  // would drop a keyboard reader back to the top of the page. Focus goes back
  // to the ↻ that opened it instead — after the close has rendered, since the
  // trigger stays disabled while its card is held (here, until the accepted
  // save's own render) and a disabled button cannot take focus.
  const triggerRef = useRef(null);
  // Suggestions already shown, per word, for as long as this screen is up —
  // so closing the popup and opening it again does not offer back a sentence
  // the reader just rejected. A Map held in state is a stable container; the
  // popup appends to the array it is handed.
  const [seenByWord] = useState(() => new Map());
  const seenFor = (id) => {
    if (!seenByWord.has(id)) seenByWord.set(id, []);
    return seenByWord.get(id);
  };
  // Which card's example spoiler was tapped: the word, and the queue it was
  // tapped in. useReview replaces the queue array on every restart and every
  // requeue, so neither the same word heading the next pass nor a failed card
  // coming round again matches — they start hidden, without an effect. Queue
  // position would collide exactly there.
  const [revealedIn, setRevealedIn] = useState(null);
  const restoreFocusRef = useRef(false);
  useEffect(() => {
    if (!restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    triggerRef.current?.focus();
  });
  // Offered on the answer side only: on the question side a new example would
  // give the answer away before the reader has tried.
  // Not in reverse practice either: that card's Finnish side is the answer,
  // and an example offered there would be chosen with the answer in view.
  const canSuggest = showAnswer && !isReverse && !!onSuggestExample && !!onAcceptExample;
  // Every way off a card closes the popup, at the click rather than when the
  // grade comes back.
  const leaving = (fn) => (...args) => { setPickingFor(null); return fn?.(...args); };
  // And so does anything that hides the answer — a grade, a skip, a session
  // started from the header — since the popup only exists on the answer side,
  // or that takes away the means to suggest (the key cleared mid-session).
  // Otherwise a pass restarted, or a skipped word that is still due turning
  // up at the same position in the next pass, would match the stale key and
  // reopen it, sending a request nobody asked for. Adjusted during render
  // rather than in an effect so the stale popup never paints.
  if (!canSuggest && pickingFor !== null) setPickingFor(null);
  const stepLabel = isNewReview ? "Step 3 — New words" : "Step 3 — Review";
  if (loadingWords) {
    return (
      <div style={{ padding: "24px 18px 36px", maxWidth: 460, margin: "0 auto" }}>
        <div style={{ fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4a7c9e", marginBottom: 14, fontFamily: "monospace" }}>{stepLabel}</div>
        <div style={{ textAlign: "center", padding: "60px 0", color: "#4a7c9e" }}>Loading…</div>
      </div>
    );
  }

  if (queue.length === 0) {
    return (
      <div style={{ padding: "24px 18px 36px", maxWidth: 460, margin: "0 auto" }}>
        <div style={{ fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4a7c9e", marginBottom: 14, fontFamily: "monospace" }}>{stepLabel}</div>
        <div style={{ textAlign: "center", padding: "50px 0" }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>✓</div>
          {/* Narrowed to a label, "no words due" would be false while words under
              other labels wait. */}
          <div style={{ color: "#6b645e", fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>All caught up!<br />{scopeLabel ? `No words labelled “${scopeLabel}” are due.` : "No words due for review."}</div>
          <div style={{ color: "#4a4040", fontSize: 12, marginBottom: 20 }}>{dbWords.length} {plural(dbWords.length, "word", "words")} in your vocabulary.</div>
          {repeatWords?.length > 0 && (
            <button onClick={onStartRepeat} style={{ ...Bp, padding: "9px 20px", marginBottom: 10, width: "100%" }}>
              Repeat {repeatWords.length} {plural(repeatWords.length, "word", "words")}
            </button>
          )}
          <button onClick={onScanAnother} style={{ ...Bg, padding: "9px 20px" }}>← Back to Scan</button>
        </div>
      </div>
    );
  }

  if (revIdx >= queue.length) {
    const dueRemaining = (dueWords?.length ?? 0);
    return (
      <div style={{ padding: "24px 18px 36px", maxWidth: 460, margin: "0 auto" }}>
        <div style={{ fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4a7c9e", marginBottom: 14, fontFamily: "monospace" }}>{stepLabel}</div>
        <div style={{ textAlign: "center", padding: "36px 0" }}>
          <div style={{ fontSize: 46, marginBottom: 12 }}>🎉</div>
          <h2 style={{ fontSize: 20, fontWeight: 400, marginBottom: 6 }}>
            {isNewReview ? "New words triaged" : "Session complete"}
          </h2>
          <p style={{ color: "#6b645e", marginBottom: 24 }}>
            {isNewReview ? "Went through " : isReversePractice ? "Practised " : "Reviewed "}
            <strong style={{ color: "#4a7c9e" }}>{queue.length}</strong> {plural(queue.length, "card", "cards")}.
          </p>
          {isNewReview && dueRemaining > 0 && onStartReview && (
            <button onClick={onStartReview} style={{ ...Bp, width: "100%", marginBottom: 10 }}>
              Continue → Review {dueRemaining} due {plural(dueRemaining, "word", "words")}
            </button>
          )}
          {isReverse && reverseCount > 0 && onStartReverse && (
            <ReverseButton count={reverseCount} onClick={onStartReverse} graded={reverseGraded} label={reverseGraded ? "Keep going" : "Another session"} style={{ width: "100%", marginBottom: 10 }} />
          )}
          <button onClick={onScanAnother} style={{ ...(isNewReview && dueRemaining > 0 ? Bg : Bp), width: "100%", marginBottom: 10 }}>📸 Scan Another Page</button>
          {onGoHome && (
            <button onClick={onGoHome} style={{ ...Bg, width: "100%" }}>← Back to Home</button>
          )}
          {nudge}
        </div>
      </div>
    );
  }

  const w = dbWords.find((dw) => dw.id === queue[revIdx]);
  if (!w) return null;
  const forms = wordForms(w);
  const cardKey = `${revIdx}:${w.id}`;
  const picking = canSuggest && pickingFor === cardKey;
  const savingExample = savingIds.has(w.id);
  // Every way off the card waits for its grade to land and its example to save.
  const held = grading || savingExample;

  const heading = isNewReview ? "New words" : isRepeat ? "Extra practice" : isReverse ? "Reverse practice" : "Review";
  const isPreexisting = isNewReview && !!preexistingNewIds && preexistingNewIds.has(w.id);

  return (
    <div style={{ padding: "24px 18px 36px", maxWidth: 460, margin: "0 auto" }}>
      <div style={{ fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4a7c9e", marginBottom: 14, fontFamily: "monospace" }}>{stepLabel}</div>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 400, flexShrink: 0 }}>{heading}</div>
          {/* The label this pass was narrowed to on the home screen. */}
          {scopeLabel && <div title={scopeLabel} style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11, color: "#7ab4d4", background: "rgba(74,124,158,0.12)", border: "1px solid rgba(74,124,158,0.3)", borderRadius: 10, padding: "1px 8px", fontFamily: "monospace" }}>{scopeLabel}</div>}
          {isReversePractice && <NotGradedTag />}
          {isRepeat && <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "#6a9ebe", background: "rgba(74,124,158,0.12)", border: "1px solid rgba(74,124,158,0.25)", borderRadius: 10, padding: "2px 7px", fontFamily: "monospace" }}>no schedule update</div>}
          {/* Not a gate: the word was written to the database the moment it
              was added, and this pass is only an offer to undo. The bucket
              driving it is session state, so a refresh or a new scan drops
              the offer and the word simply stays — which is why the badge
              says "saved" rather than asking to keep. */}
          {isNewReview && <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "#7ab4d4", background: "rgba(74,124,158,0.12)", border: "1px solid rgba(74,124,158,0.25)", borderRadius: 10, padding: "2px 7px", fontFamily: "monospace" }}>saved · remove?</div>}
        </div>
        <div style={{ fontSize: 12, color: "#555", whiteSpace: "nowrap", flexShrink: 0, marginLeft: 8 }}>{revIdx + 1} / {queue.length}</div>
      </div>
      <div style={{ height: 3, background: "rgba(255,255,255,0.06)", borderRadius: 2, marginBottom: 24, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${(revIdx / queue.length) * 100}%`, background: isRepeat || isNewReview || isReversePractice ? "rgba(74,124,158,0.5)" : "#4a7c9e", transition: "width 0.3s" }} />
      </div>
      <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 18, padding: "32px 24px", textAlign: "center", marginBottom: 18, minHeight: 180, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        {isReverse ? <ReverseCard w={w} forms={forms} showAnswer={showAnswer} revealed={revealedIn?.queue === queue && revealedIn.id === w.id} onReveal={() => setRevealedIn({ queue, id: w.id })} /> : <>
        <div style={{ fontSize: 32, marginBottom: 4 }}>{w.base}</div>
        {isPreexisting && (
          <div
            aria-label="already in your list"
            title="Already in your list — Skip keeps study history"
            style={{ marginTop: 6, display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, letterSpacing: "0.05em", color: "#7ab4d4", background: "rgba(74,124,158,0.12)", border: "1px solid rgba(74,124,158,0.3)", borderRadius: 10, padding: "2px 7px", fontFamily: "monospace" }}
          >
            <span aria-hidden="true">✓</span> in your list
          </div>
        )}
        {(w.example || canSuggest) && (
          <div style={{ marginTop: 10, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            {w.example && (showAnswer
              ? <div style={EXAMPLE_STYLE}>{w.example}</div>
              : <SpoilerExample
                  text={w.example}
                  revealed={revealedIn?.queue === queue && revealedIn.id === w.id}
                  onReveal={() => setRevealedIn({ queue, id: w.id })}
                />)}
            {canSuggest && (
              <button
                ref={triggerRef}
                onClick={() => setPickingFor(picking ? null : cardKey)}
                // Focus stays here after opening, so Escape has to close the
                // popup from here too, now that it no longer listens on the window.
                onKeyDown={(e) => { if (e.key === "Escape" && picking) setPickingFor(null); }}
                // Closing mid-save would unmount the only place a failed save
                // is told, and reopening would allow a second, overlapping one.
                // Opening mid-grade would send a paid request whose popup the
                // grade's reply then closes, before anyone sees the answer.
                disabled={held}
                aria-label={w.example ? "Suggest a different example" : "Suggest an example"}
                aria-expanded={picking}
                title={w.example ? "Suggest a different example" : "Suggest an example"}
                style={{ background: "none", border: "1px solid rgba(74,124,158,0.3)", borderRadius: 8, color: picking ? "#7ab4d4" : "#4a7c9e", cursor: "pointer", fontSize: 12, lineHeight: 1, padding: "3px 6px", flexShrink: 0 }}
              >
                {w.example ? "↻" : "+ example"}
              </button>
            )}
          </div>
        )}
        {picking && (
          <ExamplePicker
            key={cardKey}
            seen={seenFor(w.id)}
            // The stored example first: it is the one the reader wants replaced.
            onFetch={(shown) => onSuggestExample(w, [...new Set([w.example, ...shown].filter(Boolean))])}
            onAccept={async (s) => {
              const id = w.id;
              setSavingIds((prev) => new Set(prev).add(id));
              try { await onAcceptExample(id, s); }
              finally {
                setSavingIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
              }
            }}
            onClose={() => { restoreFocusRef.current = true; setPickingFor(null); }}
            onSaveLost={onExampleSaveLost}
          />
        )}
        {showAnswer && (
          <div style={{ borderTop: "1px solid rgba(255,255,255,0.06)", width: "100%", paddingTop: 18, marginTop: 14 }}>
            {w.pos && <div style={{ fontSize: 10, color: POS_CLR[w.pos] ?? "#666", marginBottom: 10 }}>{w.pos}</div>}
            {(w.translations || []).map((t, i) => (
              <div key={i} style={{ fontSize: i === 0 ? 18 : 13, color: i === 0 ? "#c8c0b5" : "#6b645e", marginBottom: 4 }}>{t}</div>
            ))}
            {w.example_translation && (
              <div style={{ marginTop: 8, fontSize: 12, color: "#6b645e", fontStyle: "italic" }}>{w.example_translation}</div>
            )}
            {forms.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                <div style={{ fontSize: 9, letterSpacing: "0.12em", textTransform: "uppercase", color: "#4a7c9e", fontFamily: "monospace", marginBottom: 6 }}>seen in text</div>
                {forms.map((f, i) => (
                  <div key={i} style={{ fontSize: 12, color: "#6b645e", marginBottom: 2 }}>
                    <span style={{ color: "#a89f93" }}>{f.word}</span>
                    {f.translation && <span> — {f.translation}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        </>}
      </div>
      {!showAnswer
        ? <button onClick={() => setShowAnswer(true)} style={{ ...Bp, width: "100%" }}>Show answer</button>
        : isReversePractice
        ? (
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => onGrade(1)} style={{ ...Bg, flex: 1, borderColor: "rgba(180,80,80,0.4)", color: "#c48a8a", fontSize: 13 }}>Again</button>
            <button onClick={() => onGrade(5)} style={{ ...Bp, flex: 1, fontSize: 13 }}>Got it</button>
          </div>
        )
        : isNewReview
        ? (() => {
          const isDeleting = !!deletingIds && deletingIds.has(w.id);
          const busy = held || isDeleting;
          return (
            <div style={{ display: "flex", gap: 8, opacity: busy ? 0.5 : 1 }}>
              <button
                onClick={leaving(() => onRemoveNew?.(w.id))}
                disabled={busy}
                title={isPreexisting ? "Skip: keep study history and drop from the new-words bucket" : "Delete this word from your list"}
                style={isPreexisting
                  ? { ...Bg, flex: 1, fontSize: 13 }
                  : { ...Bg, flex: 1, borderColor: "rgba(180,80,80,0.4)", color: "#c48a8a", fontSize: 13 }}
              >
                {isPreexisting ? "Skip" : "Remove"}
              </button>
              {isPreexisting
                ? <button onClick={leaving(() => onAgainNew?.(w.id))} disabled={busy} title="Again: grade it as forgotten, so it comes back soon" style={{ ...Bg, flex: 1, borderColor: "rgba(180,80,80,0.4)", color: "#c48a8a", fontSize: 13 }}>Again</button>
                : <button onClick={leaving(() => onKeepNew?.(w.id))} disabled={busy} style={{ ...Bp, flex: 1, fontSize: 13 }}>Keep</button>}
            </div>
          );
        })()
        : (
          <div style={{ display: "flex", gap: 8, opacity: held ? 0.5 : 1 }}>
            <button onClick={leaving(() => onGrade(1))} disabled={held} style={{ ...Bg, flex: 1, borderColor: "rgba(180,80,80,0.4)", color: "#c48a8a", fontSize: 13 }}>Again</button>
            <button onClick={leaving(() => onGrade(3))} disabled={held} style={{ ...Bg, flex: 1, borderColor: "rgba(158,138,80,0.4)", color: "#c4b870", fontSize: 13 }}>Hard</button>
            <button onClick={leaving(() => onGrade(5))} disabled={held} style={{ ...Bp, flex: 1, fontSize: 13 }}>Easy</button>
          </div>
        )
      }
      {/* Says why the buttons above are held. Always mounted, so a screen
          reader announces the text when it appears. */}
      <div role="status" style={{ textAlign: "center", fontSize: 11, color: "#7ab4d4" }}>
        {savingExample && showAnswer && <div style={{ marginTop: 10 }}>Saving the new example…</div>}
      </div>
      {/* A failed card has interval 0 like a new one, but its ease is the
          difficulty signal worth seeing when it comes back in the same pass. */}
      {!isNewReview && !isReverse && (w.interval_days > 0 || w.lapses > 0) && showAnswer && (
        <div style={{ textAlign: "center", marginTop: 12, fontSize: 11, color: "#3a4550" }}>
          {w.interval_days > 0 ? `last interval: ${w.interval_days}d` : "just missed"} · ease: {Number(w.ease_factor).toFixed(1)}
        </div>
      )}
    </div>
  );
}
