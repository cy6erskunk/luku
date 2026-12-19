import { useEffect, useRef, useState } from "react";
import TranslationPopup from "./TranslationPopup.jsx";
import LabelInput from "./LabelInput.jsx";
import { Bp, Bg } from "../lib/styles.js";
import { plural } from "../../lib/shared/plural.js";
import Spinner from "./Spinner.jsx";

export default function ReadStage({
  tokens, session, savedBases, xlating,
  popup,
  ocrSource, busy, err,
  loadingWords, dueWords, newWords = [],
  onWord, onAddWord, onSwitchBase, onRescanWithAI, onStartReview, onStartNewReview, onAddApiKey,
  activeLabel = null, labelNames = [], onSetActiveLabel, labelOffer = null,
}) {
  const containerRef = useRef();

  return (
    <div ref={containerRef} style={{ position: "relative", padding: "24px 18px 100px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 10, letterSpacing: "0.15em", textTransform: "uppercase", color: "#4a7c9e", fontFamily: "monospace" }}>Step 2 — Read</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {xlating && (
            <span style={{ fontSize: 11, color: "#4a7c9e", display: "flex", alignItems: "center", gap: 4 }}>
              <Spinner size={11} />translating…
            </span>
          )}
          <span style={{ fontSize: 11, color: "#555", background: "rgba(74,124,158,0.08)", padding: "2px 9px", borderRadius: 20 }}>tap any word</span>
        </div>
      </div>

      {onSetActiveLabel && <ActiveLabelBar activeLabel={activeLabel} labelNames={labelNames} onSetActiveLabel={onSetActiveLabel} />}

      <div style={{ display: "flex", gap: 12, marginBottom: 14, fontSize: 10, color: "#555" }}>
        {[["#4a7c9e", "rgba(74,124,158,0.15)", "added"], ["#7a9e7e", "rgba(122,158,126,0.1)", "seen"]].map(([c, bg, l]) => (
          <div key={l} style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <div style={{ width: 7, height: 7, background: bg, border: `1.5px solid ${c}`, borderRadius: 2 }} />{l}
          </div>
        ))}
      </div>

      {ocrSource === "local" && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 9, padding: "8px 13px", marginBottom: 14, fontSize: 12 }}>
          <span style={{ color: "#6b645e" }}>Scanned locally with Tesseract</span>
          <button onClick={onRescanWithAI} disabled={busy} style={{ ...Bg, padding: "5px 12px", fontSize: 11, opacity: busy ? 0.5 : 1 }}>
            {busy ? "Scanning…" : "Re-scan with AI"}
          </button>
        </div>
      )}
      {ocrSource === "ai" && (
        <div style={{ background: "rgba(74,124,158,0.08)", border: "1px solid rgba(74,124,158,0.15)", borderRadius: 9, padding: "8px 13px", marginBottom: 14, fontSize: 11, color: "#4a7c9e" }}>
          Scanned with AI (Claude Vision)
        </div>
      )}
      {err && (
        <div style={{ marginBottom: 14, background: "rgba(180,80,80,0.1)", border: "1px solid rgba(180,80,80,0.3)", borderRadius: 10, padding: "11px 14px", fontSize: 12, color: "#c48a8a" }}>
          ⚠ {err}
        </div>
      )}

      <div style={{ background: "rgba(255,255,255,0.015)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 14, padding: "20px 16px", lineHeight: 2.1, fontSize: 17 }}>
        {tokens.map((tok, i) => {
          if (tok.t === "br") return <br key={i} />;
          if (tok.t === "sp") return <span key={i}> </span>;
          if (tok.t === "pu") return <span key={i} style={{ color: "#333" }}>{tok.v}</span>;
          const added = session[tok.k]?.added || savedBases.has(session[tok.k]?.base);
          const seen = !!session[tok.k] && !added;
          const loading = xlating === tok.k;
          return (
            <span
              key={i}
              onClick={(e) => onWord(e, tok, containerRef)}
              title={tok.w}
              style={{ cursor: "pointer", borderRadius: 3, padding: "1px 2px", background: loading ? "rgba(74,124,158,0.3)" : added ? "rgba(74,124,158,0.15)" : seen ? "rgba(122,158,126,0.1)" : "transparent", color: added ? "#7ab4d4" : seen ? "#8eba92" : "#e0d8cf", borderBottom: !added && !seen && !loading ? "1px dotted rgba(232,224,213,0.12)" : "none", transition: "all 0.12s" }}
            >
              {tok.v}
            </span>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
        {[{ n: Object.keys(session).length, l: "looked up" }, { n: Object.values(session).filter((w) => w.added).length, l: "added" }].map(({ n, l }) => (
          <div key={l} style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 9, padding: "7px 13px" }}>
            <div style={{ fontSize: 18, fontWeight: 600, color: "#4a7c9e" }}>{n}</div>
            <div style={{ fontSize: 10, color: "#555" }}>{l}</div>
          </div>
        ))}
      </div>

      <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, padding: "12px 18px", background: "linear-gradient(to top,#0f1117 60%,transparent)", zIndex: 50, display: "flex", flexDirection: "column", gap: 8, alignItems: "center" }}>
        {newWords.length > 0 && (
          <button onClick={onStartNewReview} disabled={loadingWords} style={{ ...Bp, width: "100%", maxWidth: 480, display: "block", opacity: loadingWords ? 0.5 : 1 }}>
            Done Reading → Review {newWords.length} new {plural(newWords.length, "word", "words")}
          </button>
        )}
        {(newWords.length === 0 || dueWords.length > 0) && (
          <button onClick={onStartReview} disabled={loadingWords} style={{ ...(newWords.length > 0 ? Bg : Bp), width: "100%", maxWidth: 480, display: "block", opacity: loadingWords ? 0.5 : 1 }}>
            {newWords.length > 0
              ? `Skip to due review (${dueWords.length} due)`
              : `Done Reading → Review${loadingWords ? "…" : dueWords.length > 0 ? ` (${dueWords.length} due)` : ""}`}
          </button>
        )}
      </div>

      <TranslationPopup
        popup={popup}
        containerRef={containerRef}
        session={session}
        onAddWord={onAddWord}
        onSwitchBase={onSwitchBase}
        onAddApiKey={onAddApiKey}
        labelOffer={labelOffer}
      />
    </div>
  );
}

const barButton = { background: "none", border: "1px solid rgba(255,255,255,0.1)", color: "#8a837c", borderRadius: 6, padding: "3px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif", flexShrink: 0 };

/**
 * The label words added from this text are tagged with: a book's chapter,
 * say. Set here, kept across visits by useActiveLabel, and applied by the
 * popup's Add. Clicks stay inside, since a click reaching the page closes the
 * popup.
 */
function ActiveLabelBar({ activeLabel, labelNames, onSetActiveLabel }) {
  const [editing, setEditing] = useState(false);
  // Focus returns to the button that opened the field, after the render that
  // brings it back.
  const openerRef = useRef(null);
  const refocusRef = useRef(false);
  // Every render, not keyed on `editing`: Stop changes only the label, and
  // the button it leaves behind is a different one.
  useEffect(() => {
    if (!refocusRef.current || editing) return;
    refocusRef.current = false;
    openerRef.current?.focus();
  });
  const close = () => { refocusRef.current = true; setEditing(false); };

  return (
    <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 14, fontSize: 12, color: "#8a837c", minHeight: 28 }}>
      {editing
        ? <LabelInput
            label="Label for words you add"
            initial={activeLabel ?? ""}
            suggestions={labelNames}
            submitText="Use"
            onSubmit={(l) => { onSetActiveLabel(l); close(); }}
            onCancel={close}
          />
        : activeLabel
        ? (<>
            <span style={{ flexShrink: 0 }}>Words you add are labelled</span>
            {/* The chip and its × sit together and never wrap: the name opens
                the field to change it, the × beside it stops labelling. A long
                name is cut with an ellipsis rather than broken across lines. */}
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0, maxWidth: "100%", whiteSpace: "nowrap" }}>
              <button
                ref={openerRef}
                onClick={() => setEditing(true)}
                aria-label={`${activeLabel}, change label`}
                title="Change label"
                style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: "pointer", color: "#7ab4d4", background: "rgba(74,124,158,0.12)", border: "1px solid rgba(74,124,158,0.3)", borderRadius: 12, padding: "3px 10px", fontFamily: "monospace", fontSize: 11 }}
              >
                {activeLabel}
              </button>
              <button
                onClick={() => { onSetActiveLabel(null); refocusRef.current = true; }}
                aria-label={`Stop labelling words ${activeLabel}`}
                title="Stop labelling"
                style={{ ...barButton, flexShrink: 0, width: 24, height: 24, padding: 0, borderRadius: 12, display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              >
                {/* Drawn rather than typed: a × glyph sits on the font's
                    baseline, off the circle's centre. */}
                <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                  <path d="M1 1L7 7M7 1L1 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              </button>
            </span>
          </>)
        : <button ref={openerRef} onClick={() => setEditing(true)} style={{ ...barButton, borderStyle: "dashed", color: "#5a8aa8", borderColor: "rgba(74,124,158,0.35)" }}>+ Label the words you add</button>}
    </div>
  );
}
