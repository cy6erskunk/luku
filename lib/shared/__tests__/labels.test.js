import { describe, it, expect } from "vitest";
import {
  MAX_LABEL, MAX_LABELS_PER_WORD,
  normalizeLabel, normalizeLabels, sameLabel, wordLabels, hasLabel, allLabels,
} from "../labels.js";

describe("normalizeLabel", () => {
  it("trims and collapses inner whitespace, keeping the case it was typed in", () => {
    expect(normalizeLabel("  Seitsemän \t veljestä \n")).toBe("Seitsemän veljestä");
  });

  it.each([
    ["an empty string", ""],
    ["whitespace only", "   "],
    ["a number", 3],
    ["null", null],
    ["an array", ["a"]],
  ])("refuses %s", (_label, value) => {
    expect(normalizeLabel(value)).toBeNull();
  });

  it("accepts a label at the length limit and refuses one past it", () => {
    expect(normalizeLabel("a".repeat(MAX_LABEL))).toBe("a".repeat(MAX_LABEL));
    expect(normalizeLabel("a".repeat(MAX_LABEL + 1))).toBeNull();
  });

  it("measures the length after collapsing whitespace", () => {
    const padded = `a${" ".repeat(10)}${"b".repeat(MAX_LABEL - 2)}`;
    expect(normalizeLabel(padded)).toBe(`a ${"b".repeat(MAX_LABEL - 2)}`);
  });
});

describe("normalizeLabels", () => {
  it("normalizes each label and drops case-insensitive duplicates, first spelling winning", () => {
    expect(normalizeLabels([" Food ", "food", "Chapter  3", "FOOD"])).toEqual(["Food", "Chapter 3"]);
  });

  it("accepts an empty list", () => {
    expect(normalizeLabels([])).toEqual([]);
  });

  it("refuses the whole list when any one label is invalid, rather than storing less than asked", () => {
    expect(normalizeLabels(["Food", "  "])).toBeNull();
    expect(normalizeLabels(["Food", 7])).toBeNull();
  });

  it("refuses something that is not an array", () => {
    expect(normalizeLabels("Food")).toBeNull();
    expect(normalizeLabels(undefined)).toBeNull();
  });

  it("refuses more labels than one word may carry", () => {
    const many = Array.from({ length: MAX_LABELS_PER_WORD + 1 }, (_, i) => `l${i}`);
    expect(normalizeLabels(many.slice(0, MAX_LABELS_PER_WORD))).toHaveLength(MAX_LABELS_PER_WORD);
    expect(normalizeLabels(many)).toBeNull();
  });
});

describe("sameLabel / hasLabel", () => {
  it("matches labels case-insensitively, including Finnish letters", () => {
    expect(sameLabel("Äiti", "äiti")).toBe(true);
    expect(sameLabel("Food", "Foods")).toBe(false);
  });

  it("finds a label on a word whatever its case", () => {
    expect(hasLabel({ labels: ["Chapter 3"] }, "chapter 3")).toBe(true);
    expect(hasLabel({ labels: ["Chapter 3"] }, "Chapter 4")).toBe(false);
  });
});

describe("wordLabels", () => {
  it("reads a word with no labels column as having none", () => {
    // Served by a deployment whose schema has not been re-run.
    expect(wordLabels({ id: 1 })).toEqual([]);
    expect(hasLabel({ id: 1 }, "Food")).toBe(false);
  });
});

describe("allLabels", () => {
  it("counts the words under each label, alphabetically, case-insensitive", () => {
    const words = [
      { labels: ["Food", "chapter 3"] },
      { labels: ["food"] },
      { labels: ["Äänet"] },
      { id: 4 },
    ];
    expect(allLabels(words)).toEqual([
      { name: "chapter 3", count: 1 },
      { name: "Food", count: 2 },
      { name: "Äänet", count: 1 },
    ]);
  });
});

describe("MAX_LABELS_PER_WORD", () => {
  it("is the number db/schema.sql enforces on the column", async () => {
    // The CHECK is what actually holds the cap; the constant is what the
    // routes validate a request against and what the 422 says.
    const fs = await import("node:fs");
    const schema = fs.readFileSync(new URL("../../../db/schema.sql", import.meta.url), "utf8");
    expect(schema).toContain(`CHECK (cardinality(labels) <= ${MAX_LABELS_PER_WORD})`);
  });
});
