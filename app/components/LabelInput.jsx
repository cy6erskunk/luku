"use client";
import { useId, useState } from "react";
import { normalizeLabel, sameLabel } from "../../lib/shared/labels.js";

const fieldStyle = { flex: 1, minWidth: 0, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(74,124,158,0.4)", borderRadius: 6, color: "#e8e0d5", fontSize: 12, padding: "4px 8px", fontFamily: "Georgia,serif" };
const buttonStyle = { background: "none", border: "1px solid rgba(74,124,158,0.4)", color: "#7ab4d4", borderRadius: 6, padding: "4px 9px", fontSize: 11, cursor: "pointer", fontFamily: "Georgia,serif", flexShrink: 0 };

/**
 * One line for typing a label: the word list's "+ label" and rename, and the
 * reader's active label all use it. Suggests the labels already in use, and
 * a label typed in another case is saved under the spelling already in use,
 * so "food" joins "Food" instead of starting a near-duplicate.
 *
 * Escape cancels this line only. `data-own-escape` tells useDialog to leave
 * the key alone, so inside the word list it does not also close the list.
 * The caller decides where focus goes once it closes.
 */
export default function LabelInput({ suggestions = [], initial = "", label, submitText = "Save", onSubmit, onCancel }) {
  const [value, setValue] = useState(initial);
  const listId = useId();
  const normalized = normalizeLabel(value);

  const submit = (e) => {
    e.preventDefault();
    if (normalized == null) return;
    onSubmit(suggestions.find((s) => sameLabel(s, normalized)) ?? normalized);
  };

  const onKeyDown = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onCancel();
  };

  return (
    <form onSubmit={submit} onClick={(e) => e.stopPropagation()} style={{ display: "flex", gap: 5, alignItems: "center", width: "100%" }}>
      <input
        // Focused on open: the button that opened it asked for typing.
        autoFocus
        data-own-escape=""
        aria-label={label}
        list={listId}
        value={value}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
        style={fieldStyle}
      />
      <datalist id={listId}>
        {suggestions.map((s) => <option key={s} value={s} />)}
      </datalist>
      <button type="submit" disabled={normalized == null} style={{ ...buttonStyle, opacity: normalized == null ? 0.4 : 1, cursor: normalized == null ? "default" : "pointer" }}>{submitText}</button>
      <button type="button" onClick={onCancel} style={{ ...buttonStyle, color: "#6b645e", borderColor: "rgba(255,255,255,0.1)" }}>Cancel</button>
    </form>
  );
}
