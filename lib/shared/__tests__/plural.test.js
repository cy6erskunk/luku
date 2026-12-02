import { describe, it, expect } from "vitest";
import { plural } from "../plural.js";

describe("plural", () => {
  it("picks the singular form for exactly one", () => {
    expect(plural(1, "word", "words")).toBe("word");
  });

  it("picks the plural form for zero and for more than one", () => {
    expect(plural(0, "word", "words")).toBe("words");
    expect(plural(2, "word", "words")).toBe("words");
  });

  it("takes whole phrases, so the verb can agree as well", () => {
    expect(plural(1, "word is", "words are")).toBe("word is");
    expect(plural(3, "word is", "words are")).toBe("words are");
  });
});
