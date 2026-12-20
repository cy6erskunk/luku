// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useActiveLabel, activeLabelStorageKey } from "../useActiveLabel.js";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("useActiveLabel", () => {
  it("starts with none", () => {
    const { result } = renderHook(() => useActiveLabel("u1"));
    expect(result.current.activeLabel).toBeNull();
  });

  it("reads this account's label, and not another account's", () => {
    localStorage.setItem(activeLabelStorageKey("u1"), "Chapter 3");
    expect(renderHook(() => useActiveLabel("u1")).result.current.activeLabel).toBe("Chapter 3");
    expect(renderHook(() => useActiveLabel("u2")).result.current.activeLabel).toBeNull();
  });

  it("stores the label it applied, normalized, under the account's key", () => {
    const { result } = renderHook(() => useActiveLabel("u1"));
    act(() => result.current.setActiveLabel("  Chapter   3 "));

    expect(result.current.activeLabel).toBe("Chapter 3");
    expect(localStorage.getItem(activeLabelStorageKey("u1"))).toBe("Chapter 3");
  });

  it("forgets the stored label when cleared", () => {
    localStorage.setItem(activeLabelStorageKey("u1"), "Chapter 3");
    const { result } = renderHook(() => useActiveLabel("u1"));
    act(() => result.current.setActiveLabel(null));

    expect(result.current.activeLabel).toBeNull();
    expect(localStorage.getItem(activeLabelStorageKey("u1"))).toBeNull();
  });

  it("ignores a stored value that is not a valid label", () => {
    localStorage.setItem(activeLabelStorageKey("u1"), "x".repeat(200));
    expect(renderHook(() => useActiveLabel("u1")).result.current.activeLabel).toBeNull();
  });
});
