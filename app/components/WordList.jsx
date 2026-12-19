"use client";
import { useEffect, useRef, useState } from "react";
import { wordForms } from "../lib/utils.js";
import { useDialog } from "../hooks/useDialog.js";
import { allLabels, hasLabel, sameLabel, wordLabels } from "../../lib/shared/labels.js";
import LabelInput from "./LabelInput.jsx";

const POS_CLR = { verb: "#7a9e7e", noun: "#9e8a7a", adjective: "#7a8a9e", adverb: "#9e7a9e" };

const smallButton = { background: "none", border: "1px solid rgba(255,255,255,0.1)", color: "#6b645e", borderRadius: 6, padding: "4px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif", flexShrink: 0 };
const filterChip = (on) => ({ fontSize: 11, padding: "3px 9px", borderRadius: 20, cursor: "pointer", fontFamily: "Georgia,serif", whiteSpace: "nowrap", background: on ? "rgba(74,124,158,0.25)" : "rgba(255,255,255,0.03)", border: `1px solid ${on ? "rgba(74,124,158,0.6)" : "rgba(255,255,255,0.08)"}`, color: on ? "#b8d6e8" : "#8a837c" });
const labelChip = { display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10, color: "#7ab4d4", background: "rgba(74,124,158,0.1)", border: "1px solid rgba(74,124,158,0.25)", borderRadius: 10, padding: "1px 4px 1px 7px", fontFamily: "monospace" };

/**
 * The vocabulary overlay: every word, its labels, and the label tools.
 *
 * Label changes go through `onSetLabels(id, { add, remove })`,
 * `onRenameLabel(from, to)` and `onDeleteLabel(name)`, each resolving false
 * when the write did not land. A failure is told here, inside the dialog,
 * because the page's banner sits beneath it, unreachable. Closed before the
 * write answered, the list hands the message to `onLost` instead, which the
 * page shows once the dialog is gone.
 */
export default function WordList({ words, onClose, onDelete, onSetLabels, onRenameLabel, onDeleteLabel, onLost }) {
  const [pendingId, setPendingId] = useState(null);
  // A delete refused here is reported here. The page's own banner is a sibling
  // of this dialog, so it would sit outside the focus trap and inside the
  // subtree aria-modal declares inert: visible, announced to nobody, and its
  // buttons unreachable by keyboard.
  const [err, setErr] = useState("");
  // The label the list is narrowed to, or null for every word.
  const [filter, setFilter] = useState(null);
  // Which label tool is open: { kind: "add", id } for a row's "+ label",
  // { kind: "rename" } or { kind: "delete" } for the filtered label. One at a
  // time, so a key press or a click has one place it can mean.
  const [editing, setEditing] = useState(null);
  // A label write is out. Every label control waits for it, so two changes
  // never race from this list and a failure is told about the one it was.
  const [labelBusy, setLabelBusy] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    const mounted = mountedRef;
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const handleBackdropClick = () => { setPendingId(null); onClose(); };
  const panelRef = useDialog(handleBackdropClick);

  // Focus goes back to whatever opened a label tool once it closes, after
  // the render that removes the tool: the opener is not on screen until then.
  const panelRefs = useRef(new Map());
  const focusAfterRef = useRef(null);
  useEffect(() => {
    const key = focusAfterRef.current;
    if (key == null) return;
    const el = panelRefs.current.get(key);
    // Disabled while a label write is out, and a disabled button cannot take
    // focus: wait for the render that enables it. Gone altogether (a row the
    // filter no longer shows, or the filter row with the last label), the
    // panel takes it, so focus stays inside the dialog rather than on <body>.
    if (el?.disabled) return;
    (el ?? panelRef.current)?.focus();
    focusAfterRef.current = null;
  });
  const refFor = (key) => (el) => { if (el) panelRefs.current.set(key, el); else panelRefs.current.delete(key); };
  const closeTool = (focusKey) => { focusAfterRef.current = focusKey; setEditing(null); };

  const handlePanelClick = () => setPendingId(null);

  const labels = allLabels(words);
  const names = labels.map((l) => l.name);
  // A label that every word has since lost (renamed, deleted, or removed one
  // chip at a time) shows the whole list again rather than an empty one.
  const current = filter == null ? null : labels.find((l) => sameLabel(l.name, filter))?.name ?? null;
  const shown = current == null ? words : words.filter((w) => hasLabel(w, current));

  /** Runs one label write, telling a failure wherever the reader still is. */
  const runLabelWrite = async (write, failure) => {
    setLabelBusy(true);
    setErr("");
    const ok = await write();
    if (!mountedRef.current) {
      if (!ok) onLost?.(failure);
      return ok;
    }
    setLabelBusy(false);
    if (!ok) setErr(failure);
    return ok;
  };

  const addLabel = async (w, label) => {
    closeTool(`add:${w.id}`);
    await runLabelWrite(() => onSetLabels(w.id, { add: [label] }), `Couldn't confirm “${label}” was added to ${w.base}.`);
  };

  const removeLabel = async (w, label) => {
    // The chip goes with the label, so focus moves to the row's "+ label".
    focusAfterRef.current = `add:${w.id}`;
    await runLabelWrite(() => onSetLabels(w.id, { remove: [label] }), `Couldn't confirm “${label}” was removed from ${w.base}.`);
  };

  const rename = async (to) => {
    closeTool("rename");
    if (to === current) return;
    const from = current;
    if (await runLabelWrite(() => onRenameLabel(from, to), `Couldn't confirm “${from}” was renamed.`)) setFilter(to);
  };

  const removeEverywhere = async () => {
    const name = current;
    closeTool("filter:all");
    if (await runLabelWrite(() => onDeleteLabel(name), `Couldn't confirm “${name}” was removed from every word.`)) setFilter(null);
  };

  const labelTools = onSetLabels != null;

  return (
    <>
    <style>{`@keyframes wl-fadeUp { from { opacity:0; transform:translateY(5px); } to { opacity:1; transform:translateY(0); } }`}</style>
    <div
      data-testid="wordlist-backdrop"
      onClick={handleBackdropClick}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 300, display: "flex", alignItems: "flex-end", justifyContent: "center" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        ref={panelRef}
        tabIndex={-1}
        aria-labelledby="wordlist-heading"
        onClick={(e) => { e.stopPropagation(); handlePanelClick(); }}
        style={{ background: "#181d2a", borderRadius: 18, width: "100%", maxWidth: 520, maxHeight: "90vh", display: "flex", flexDirection: "column", overflow: "hidden", alignSelf: "center", animation: "wl-fadeUp 0.15s ease" }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "18px 20px 14px", borderBottom: "1px solid rgba(255,255,255,0.07)" }}>
          <div id="wordlist-heading" style={{ fontSize: 14, fontWeight: 600 }}>Vocabulary ({words.length})</div>
          <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", color: "#555", fontSize: 18, cursor: "pointer", lineHeight: 1, padding: "0 4px" }}>✕</button>
        </div>
        {labelTools && labels.length > 0 && (
          <div style={{ padding: "10px 20px", borderBottom: "1px solid rgba(255,255,255,0.07)", display: "flex", flexDirection: "column", gap: 8 }}>
            <div role="group" aria-label="Show words with label" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button ref={refFor("filter:all")} aria-pressed={current == null} onClick={() => { setFilter(null); setEditing(null); }} style={filterChip(current == null)}>All</button>
              {labels.map((l) => (
                <button key={l.name} aria-pressed={current === l.name} onClick={() => { setFilter(l.name); setEditing(null); }} style={filterChip(current === l.name)}>
                  {l.name} <span style={{ opacity: 0.6 }}>{l.count}</span>
                </button>
              ))}
            </div>
            {current != null && (
              editing?.kind === "rename"
                ? <LabelInput label={`New name for ${current}`} initial={current} suggestions={names.filter((n) => n !== current)} submitText="Rename" onSubmit={rename} onCancel={() => closeTool("rename")} />
                : editing?.kind === "delete"
                ? (
                  <div style={{ display: "flex", gap: 5, alignItems: "center", fontSize: 11, color: "#8a837c" }}>
                    <span style={{ flex: 1 }}>Remove “{current}” from every word? The words stay.</span>
                    <button autoFocus onClick={removeEverywhere} disabled={labelBusy} style={{ ...smallButton, background: "rgba(180,80,80,0.15)", border: "1px solid rgba(180,80,80,0.45)", color: "#c48a8a" }}>Remove label</button>
                    <button onClick={() => closeTool("delete")} style={smallButton}>Cancel</button>
                  </div>
                )
                : (
                  <div style={{ display: "flex", gap: 5 }}>
                    <button ref={refFor("rename")} disabled={labelBusy} onClick={() => setEditing({ kind: "rename" })} style={smallButton}>Rename “{current}”</button>
                    <button ref={refFor("delete")} disabled={labelBusy} onClick={() => setEditing({ kind: "delete" })} style={{ ...smallButton, color: "#c48a8a", borderColor: "rgba(180,80,80,0.25)" }}>Remove label</button>
                  </div>
                )
            )}
          </div>
        )}
        {err && (
          <div role="alert" style={{ padding: "10px 20px", fontSize: 12, color: "#c48a8a", background: "rgba(180,80,80,0.1)", borderBottom: "1px solid rgba(180,80,80,0.25)" }}>
            ⚠ {err}
          </div>
        )}
        <div style={{ overflowY: "auto", flex: 1, minHeight: 0, padding: "8px 0" }}>
          {words.length === 0
            ? <div style={{ padding: "32px 20px", textAlign: "center", color: "#555", fontSize: 13 }}>No words saved yet.</div>
            : shown.map((w) => (
              <div key={w.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 20px", borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span style={{ fontSize: 15, color: "#e8e0d5" }}>{w.base}</span>
                    {w.pos && (
                      <span style={{ fontSize: 9, color: POS_CLR[w.pos] ?? "#666", fontFamily: "monospace" }}>{w.pos}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "#6b645e", marginTop: 2 }}>
                    {(w.translations || []).slice(0, 2).join(", ")}
                  </div>
                  {wordForms(w).length > 0 && (
                    <div style={{ fontSize: 11, color: "#4a7c9e", fontFamily: "monospace", marginTop: 2 }}>
                      {wordForms(w).map((f) => f.translation ? `${f.word} — ${f.translation}` : f.word).join(" · ")}
                    </div>
                  )}
                  {labelTools && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 5, alignItems: "center" }}>
                      {wordLabels(w).map((l) => (
                        <span key={l} style={labelChip}>
                          {l}
                          <button
                            aria-label={`Remove label ${l} from ${w.base}`}
                            disabled={labelBusy}
                            onClick={(e) => { e.stopPropagation(); removeLabel(w, l); }}
                            style={{ background: "none", border: "none", color: "#5a8aa8", cursor: labelBusy ? "default" : "pointer", fontSize: 11, lineHeight: 1, padding: "0 2px" }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      {editing?.kind === "add" && editing.id === w.id
                        ? <LabelInput
                            label={`New label for ${w.base}`}
                            suggestions={names.filter((n) => !hasLabel(w, n))}
                            submitText="Add"
                            onSubmit={(l) => addLabel(w, l)}
                            onCancel={() => closeTool(`add:${w.id}`)}
                          />
                        : <button
                            ref={refFor(`add:${w.id}`)}
                            aria-label={`Add a label to ${w.base}`}
                            disabled={labelBusy}
                            onClick={(e) => { e.stopPropagation(); setPendingId(null); setEditing({ kind: "add", id: w.id }); }}
                            style={{ background: "none", border: "1px dashed rgba(74,124,158,0.35)", color: "#5a8aa8", borderRadius: 10, padding: "1px 7px", fontSize: 10, cursor: labelBusy ? "default" : "pointer", fontFamily: "monospace" }}
                          >
                            + label
                          </button>}
                    </div>
                  )}
                </div>
                {pendingId === w.id
                  ? <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 5, flexShrink: 0 }}>
                      <button
                        onClick={async () => {
                          setPendingId(null);
                          setErr("");
                          if (!await onDelete(w.id)) {
                            setErr("Couldn't confirm that deletion — the word may still be on your list.");
                          }
                        }}
                        style={{ background: "rgba(180,80,80,0.15)", border: "1px solid rgba(180,80,80,0.45)", color: "#c48a8a", borderRadius: 6, padding: "4px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif" }}
                      >
                        Sure?
                      </button>
                      <button
                        onClick={() => setPendingId(null)}
                        style={{ background: "none", border: "1px solid rgba(255,255,255,0.1)", color: "#555", borderRadius: 6, padding: "4px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif" }}
                      >
                        Cancel
                      </button>
                    </div>
                  : <button
                      onClick={(e) => { e.stopPropagation(); setPendingId(w.id); }}
                      style={{ background: "none", border: "1px solid rgba(180,80,80,0.25)", color: "#c48a8a", borderRadius: 6, padding: "4px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif", flexShrink: 0 }}
                    >
                      Delete
                    </button>}
              </div>
            ))}
        </div>
      </div>
    </div>
    </>
  );
}
