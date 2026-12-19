/**
 * Labels group saved words (a book chapter, a topic), so a review or a
 * practice pass can be narrowed to one group. They live in words.labels, a
 * plain TEXT[] (db/schema.sql).
 *
 * A label keeps the spelling it was typed with, but two labels that differ
 * only in case are the same label: every comparison here, and every SQL
 * statement that writes the column, matches on lower(). That lets a reader
 * write "Seitsemän veljestä" and still find it as "seitsemän veljestä".
 *
 * In lib/shared/ because the API routes validate with it and the browser
 * builds its chips from it. No imports, per lib/shared/'s rule.
 */

/** Longest label, in characters, after whitespace is collapsed. */
export const MAX_LABEL = 40;

/**
 * Most labels one word may carry. db/schema.sql holds the same number as a
 * CHECK on the column, which is what actually enforces it: an add can land on
 * a row another request has just grown, so only the database sees the total.
 */
export const MAX_LABELS_PER_WORD = 20;

/** A label trimmed with its inner whitespace collapsed, or null if none is left or it is too long. */
export function normalizeLabel(value) {
  if (typeof value !== "string") return null;
  const label = value.trim().replace(/\s+/g, " ");
  if (label === "" || label.length > MAX_LABEL) return null;
  return label;
}

/**
 * A request's list of labels, each normalized and deduplicated
 * case-insensitively (the first spelling wins), or null if it is not an
 * array, holds anything that is not a valid label, or is longer than one word
 * may carry. Refused whole rather than filtered, so a caller never stores
 * less than it asked for without being told.
 */
export function normalizeLabels(value) {
  if (!Array.isArray(value) || value.length > MAX_LABELS_PER_WORD) return null;
  const out = [];
  for (const item of value) {
    const label = normalizeLabel(item);
    if (label == null) return null;
    if (!out.some((l) => sameLabel(l, label))) out.push(label);
  }
  return out;
}

/** Whether two labels are the same label. */
export function sameLabel(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * A word's labels, or an empty list. Guarded because a deployment that has
 * not re-run db/schema.sql serves words with no labels column at all.
 */
export function wordLabels(word) {
  return Array.isArray(word?.labels) ? word.labels : [];
}

/** Whether a word carries a label. */
export function hasLabel(word, label) {
  return wordLabels(word).some((l) => sameLabel(l, label));
}

/**
 * Every label in use, each with how many words carry it, in alphabetical
 * order. Labels differing only in case count as one, under the first spelling
 * met; two words can disagree on case because an add checks only its own
 * word's labels, and a rename brings them back into line.
 */
export function allLabels(words) {
  const byKey = new Map();
  for (const w of words) {
    for (const l of wordLabels(w)) {
      const key = l.toLowerCase();
      const entry = byKey.get(key);
      if (entry) entry.count++;
      else byKey.set(key, { name: l, count: 1 });
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, "fi", { sensitivity: "base" }));
}
