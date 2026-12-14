// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import ScanStage from "../ScanStage.jsx";

afterEach(cleanup);

const image = (over = {}) => ({ busy: false, fileRef: { current: null }, camRef: { current: null }, onFile: vi.fn(), onDrop: vi.fn(), ...over });
const words = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

describe("ScanStage", () => {
  it("offers reverse practice when nothing is due or repeatable", () => {
    // Every due word added this session is held out of both lists, but the
    // words already learned can still be practised in reverse.
    const onStartReverse = vi.fn();
    render(<ScanStage image={image()} dueWords={[]} repeatWords={[]} reverseCount={3} onStartReverse={onStartReverse} />);

    fireEvent.click(screen.getByRole("button", { name: /Reverse practice/ }));
    expect(onStartReverse).toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "All caught up" })).toBeNull();
  });

  it("says when reverse practice unlocks while no word is ready for it", () => {
    const { rerender } = render(<ScanStage image={image()} dueWords={words(2)} repeatWords={[]} reverseCount={0} onStartReverse={vi.fn()} />);
    expect(screen.getByText(/Reverse practice .* unlocks once a word has passed 2 reviews in a row/)).toBeTruthy();

    rerender(<ScanStage image={image()} dueWords={words(2)} repeatWords={[]} reverseCount={3} reverseUnlocked onStartReverse={vi.fn()} />);
    expect(screen.queryByText(/unlocks once/)).toBeNull();
    expect(screen.getByRole("button", { name: /Reverse practice/ })).toBeTruthy();
  });

  it("says nothing about unlocking once reverse practice has started, even with nothing to practise now", () => {
    // All reverse cards scheduled for later and today's new ones used up:
    // the count is 0, but the feature is not locked.
    render(<ScanStage image={image()} dueWords={words(2)} repeatWords={[]} reverseCount={0} reverseUnlocked onStartReverse={vi.fn()} />);
    expect(screen.queryByText(/unlocks once/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Reverse practice/ })).toBeNull();
  });

  it("offers the ungraded practice pass, tagged as such, when nothing is left to grade", () => {
    const onStartReverse = vi.fn();
    render(<ScanStage image={image()} dueWords={[]} repeatWords={words(2)} reverseCount={12} reverseGraded={false} reverseUnlocked onStartReverse={onStartReverse} />);
    const button = screen.getByRole("button", { name: /Reverse practice.*\(12\).*not graded/ });
    fireEvent.click(button);
    expect(onStartReverse).toHaveBeenCalled();
  });

  it("sizes its hidden stand-ins for the wider not-graded tag", () => {
    const { container } = render(<ScanStage image={image()} loadingWords dueWords={[]} repeatWords={[]} />);
    for (const sizer of container.querySelectorAll('[aria-hidden="true"][inert]')) {
      expect(sizer.textContent).toMatch(/not graded/);
    }
  });

  it("caps the reverse count it shows, so a long break cannot widen the button", () => {
    render(<ScanStage image={image()} dueWords={[]} repeatWords={[]} reverseCount={140} reverseUnlocked onStartReverse={vi.fn()} />);
    expect(screen.getByRole("button", { name: /English → Finnish \(99\+\)/ })).toBeTruthy();
  });

  it("says the word list is loading rather than offering no review at all", () => {
    render(<ScanStage image={image()} loadingWords dueWords={[]} repeatWords={[]} />);

    expect(screen.getByText("Loading your words…")).toBeTruthy();
  });

  it("lays out every review state hidden, so the section keeps one height", () => {
    // The visible state sits over invisible copies of the tallest due and
    // caught-up layouts; they must stay out of reach of keyboard and reader.
    const { container } = render(<ScanStage image={image()} loadingWords dueWords={[]} repeatWords={[]} />);

    const sizers = container.querySelectorAll('[aria-hidden="true"][inert]');
    expect(sizers.length).toBe(2);
    expect(sizers[0].textContent).toMatch(/words due/);
    expect(sizers[1].textContent).toMatch(/All caught up/);
    expect(screen.queryAllByRole("button", { name: /Review|Repeat|Reverse/ })).toHaveLength(0);
  });

  it("takes a dropped image anywhere on the screen", () => {
    const img = image();
    render(<ScanStage image={img} dueWords={words(2)} repeatWords={[]} />);

    fireEvent.drop(screen.getByText("Photograph a Finnish page"), { dataTransfer: { files: [], types: ["Files"] } });
    expect(img.onDrop).toHaveBeenCalled();
  });

  it("leaves a drag of text or a link to the browser", () => {
    const img = image();
    render(<ScanStage image={img} dueWords={[]} repeatWords={[]} />);

    fireEvent.drop(screen.getByText("Photograph a Finnish page"), { dataTransfer: { files: [], types: ["text/plain"] } });
    expect(img.onDrop).not.toHaveBeenCalled();
  });

  it("keeps the failed photo on screen beside the error", () => {
    const { container } = render(<ScanStage image={image({ preview: "data:image/png;base64,x", err: "No text found" })} dueWords={[]} repeatWords={[]} />);

    expect(container.querySelector("img")).toBeTruthy();
  });

  it("ignores a drop while a scan is running", () => {
    const img = image({ busy: true, step: "Reading…" });
    render(<ScanStage image={img} dueWords={[]} repeatWords={[]} />);

    // false: the default was prevented, so the browser doesn't navigate away
    // to the dropped file mid-scan.
    const notPrevented = fireEvent.drop(screen.getByText("Photograph a Finnish page"), { dataTransfer: { files: [], types: ["Files"] } });
    expect(notPrevented).toBe(false);
    expect(img.onDrop).not.toHaveBeenCalled();
  });
});
