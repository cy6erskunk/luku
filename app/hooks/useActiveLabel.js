import { useState, useEffect } from "react";
import { normalizeLabel } from "../../lib/shared/labels.js";

/**
 * The label the reader is tagging new words with while reading ("Chapter 3"),
 * or null for none. Every word added from the popup gets it.
 *
 * Kept across visits, because a book is read over many sittings, and under the
 * account's own localStorage key, so it never carries over to whoever signs in
 * next on the same browser.
 */
export const activeLabelStorageKey = (userId) => `luku_active_label:${userId}`;

function readLabel(userId) {
  if (!userId) return null;
  try {
    return normalizeLabel(localStorage.getItem(activeLabelStorageKey(userId)));
  } catch { return null; }
}

export function useActiveLabel(userId) {
  const [activeLabel, setActiveLabelState] = useState(() => readLabel(userId));

  // Written from the state once React has applied it, not from the setter:
  // a setter that persists what it was handed stores a value the next render
  // may never show.
  useEffect(() => {
    if (!userId) return;
    try {
      const name = activeLabelStorageKey(userId);
      if (activeLabel) localStorage.setItem(name, activeLabel); else localStorage.removeItem(name);
    } catch {
      // Storage refused (quota, private mode). The label still applies for
      // this visit; the reader sets it again next time.
    }
  }, [userId, activeLabel]);

  // Takes a value or, like a state setter, a function of the current one.
  const setActiveLabel = (value) => setActiveLabelState((current) => {
    const next = typeof value === "function" ? value(current) : value;
    return next == null ? null : normalizeLabel(next);
  });

  return { activeLabel, setActiveLabel };
}
