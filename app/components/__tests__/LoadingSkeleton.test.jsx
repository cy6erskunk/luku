// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import LoadingSkeleton, { SKELETON_DELAY_MS } from "../LoadingSkeleton.jsx";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("LoadingSkeleton", () => {
  it("announces loading at once, before anything is drawn", () => {
    render(<LoadingSkeleton />);
    expect(screen.getByRole("status").textContent).toContain("Loading…");
    expect(screen.queryByTestId("loading-skeleton")).toBeNull();
  });

  it("stays plain until the delay has passed", () => {
    render(<LoadingSkeleton />);
    act(() => { vi.advanceTimersByTime(SKELETON_DELAY_MS - 1); });
    expect(screen.queryByTestId("loading-skeleton")).toBeNull();
  });

  it("draws the skeleton once the delay has passed, hidden from assistive technology", () => {
    render(<LoadingSkeleton />);
    act(() => { vi.advanceTimersByTime(SKELETON_DELAY_MS); });
    const skeleton = screen.getByTestId("loading-skeleton");
    expect(skeleton.getAttribute("aria-hidden")).toBe("true");
    // The status text is still the one thing a screen reader hears.
    expect(screen.getByRole("status").textContent).toContain("Loading…");
  });

  it("clears its timer when it goes before the delay", () => {
    // React keeps timers of its own, so this follows the skeleton's one
    // rather than counting them all.
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const { unmount } = render(<LoadingSkeleton />);
    const call = setSpy.mock.calls.findIndex(([, ms]) => ms === SKELETON_DELAY_MS);
    expect(call).toBeGreaterThanOrEqual(0);
    const id = setSpy.mock.results[call].value;
    unmount();
    expect(clearSpy).toHaveBeenCalledWith(id);
  });
});
