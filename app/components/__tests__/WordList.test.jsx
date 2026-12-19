// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import WordList from "../WordList.jsx";

afterEach(cleanup);

const WORDS = [
  { id: 1, base: "juosta", pos: "verb", translations: ["I ran", "ran"], forms: [{ word: "juoksin", translation: "I ran" }] },
  { id: 2, base: "koira", pos: "noun", translations: ["dog"], forms: [] },
  { id: 3, base: "nopea", pos: "adjective", translations: ["fast", "quick", "rapid"], forms: [] },
];

const setup = (props = {}) => {
  const onClose = props.onClose ?? vi.fn();
  // A delete resolves true when nothing needs reporting; the default models
  // one that worked.
  const onDelete = props.onDelete ?? vi.fn(() => true);
  const words = props.words ?? WORDS;
  render(<WordList words={words} onClose={onClose} onDelete={onDelete} />);
  return { onClose, onDelete };
};

describe("WordList", () => {
  it("renders a row for each word", () => {
    setup();
    expect(screen.getByText("juosta")).toBeTruthy();
    expect(screen.getByText("koira")).toBeTruthy();
    expect(screen.getByText("nopea")).toBeTruthy();
  });

  it("shows scanned inflections under the base form", () => {
    setup();
    expect(screen.getByText(/juoksin — I ran/)).toBeTruthy();
  });

  it("renders only the base when no inflections are recorded", () => {
    setup();
    expect(screen.getAllByText("koira")).toHaveLength(1);
  });

  it("shows part of speech for each word", () => {
    setup();
    expect(screen.getByText("verb")).toBeTruthy();
    expect(screen.getByText("noun")).toBeTruthy();
    expect(screen.getByText("adjective")).toBeTruthy();
  });

  it("shows up to two translations", () => {
    setup();
    // nopea has 3 translations; only first two should appear
    expect(screen.getByText("fast, quick")).toBeTruthy();
    expect(screen.queryByText(/rapid/)).toBeNull();
  });

  it("shows a Delete button for each word", () => {
    setup();
    expect(screen.getAllByRole("button", { name: /^delete$/i })).toHaveLength(WORDS.length);
  });

  it("calls onClose when the close button is clicked", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onClose when the backdrop is clicked", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByTestId("wordlist-backdrop"));
    expect(onClose).toHaveBeenCalled();
  });

  it("does not call onClose when the panel itself is clicked", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByText(/vocabulary \(\d+\)/i));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows empty state when words list is empty", () => {
    setup({ words: [] });
    expect(screen.getByText(/no words saved yet/i)).toBeTruthy();
  });

  it("shows correct count in heading", () => {
    setup();
    expect(screen.getByText(`Vocabulary (${WORDS.length})`)).toBeTruthy();
  });

  it("shows count of 0 in heading for empty list", () => {
    setup({ words: [] });
    expect(screen.getByText("Vocabulary (0)")).toBeTruthy();
  });

  describe("delete confirmation", () => {
    it("does not call onDelete immediately when Delete is clicked", () => {
      const { onDelete } = setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      expect(onDelete).not.toHaveBeenCalled();
    });

    it("shows Sure? and Cancel buttons after Delete is clicked", () => {
      setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      expect(screen.getByRole("button", { name: /sure\?/i })).toBeTruthy();
      expect(screen.getByRole("button", { name: /cancel/i })).toBeTruthy();
    });

    it("hides the Delete button for the pending row while confirming", () => {
      setup();
      const deleteButtons = screen.getAllByRole("button", { name: /^delete$/i });
      fireEvent.click(deleteButtons[0]);
      expect(screen.getAllByRole("button", { name: /^delete$/i })).toHaveLength(WORDS.length - 1);
    });

    it("calls onDelete with the correct id when Sure? is confirmed", () => {
      const { onDelete } = setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[1]);
      fireEvent.click(screen.getByRole("button", { name: /sure\?/i }));
      expect(onDelete).toHaveBeenCalledWith(WORDS[1].id);
    });

    it("reports a refused delete inside its own panel", async () => {
      // Inside the dialog, so it is within the focus trap and the subtree
      // aria-modal declares inert. The page's banner is a sibling of both.
      setup({ onDelete: vi.fn(() => false) });
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[1]);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /sure\?/i })); });

      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("may still be on your list");
      expect(screen.getByRole("dialog").contains(alert)).toBe(true);
    });

    it("says nothing when the delete succeeds", async () => {
      setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[1]);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /sure\?/i })); });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("clears a previous failure when the next delete is attempted", async () => {
      const onDelete = vi.fn(() => false);
      setup({ onDelete });
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[1]);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /sure\?/i })); });
      expect(screen.getByRole("alert")).toBeTruthy();

      onDelete.mockImplementation(() => true);
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /sure\?/i })); });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("cancels and restores Delete button when Cancel is clicked", () => {
      setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
      expect(screen.queryByRole("button", { name: /sure\?/i })).toBeNull();
      expect(screen.getAllByRole("button", { name: /^delete$/i })).toHaveLength(WORDS.length);
    });

    it("cancels pending delete when clicking elsewhere on the panel", () => {
      setup();
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      fireEvent.click(screen.getByText(/vocabulary \(\d+\)/i));
      expect(screen.queryByRole("button", { name: /sure\?/i })).toBeNull();
    });

    it("only one row shows confirmation at a time", () => {
      setup();
      const deleteButtons = screen.getAllByRole("button", { name: /^delete$/i });
      fireEvent.click(deleteButtons[0]);
      // clicking a second Delete while one is pending switches to the new row
      fireEvent.click(screen.getAllByRole("button", { name: /^delete$/i })[0]);
      expect(screen.getAllByRole("button", { name: /sure\?/i })).toHaveLength(1);
    });
  });
});

describe("WordList – labels", () => {
  const LABELLED = [
    { id: 1, base: "juosta", pos: "verb", translations: ["to run"], forms: [], labels: ["Chapter 3"] },
    { id: 2, base: "koira", pos: "noun", translations: ["dog"], forms: [], labels: ["Chapter 3", "Animals"] },
    { id: 3, base: "talo", pos: "noun", translations: ["house"], forms: [] },
  ];

  const labelSetup = (props = {}) => {
    const handlers = {
      onClose: vi.fn(),
      onDelete: vi.fn(() => true),
      onSetLabels: vi.fn(() => Promise.resolve(true)),
      onRenameLabel: vi.fn(() => Promise.resolve(true)),
      onDeleteLabel: vi.fn(() => Promise.resolve(true)),
      onLost: vi.fn(),
      ...props,
    };
    const view = render(<WordList words={props.words ?? LABELLED} {...handlers} />);
    return { ...handlers, view };
  };

  const rows = () => screen.getAllByRole("button", { name: /^delete$/i }).length;

  it("shows each word's labels, and none of the tools without label handlers", () => {
    labelSetup();
    expect(screen.getByRole("button", { name: "Remove label Animals from koira" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Remove label Chapter 3 from/ })).toHaveLength(2);
    cleanup();

    render(<WordList words={LABELLED} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Add a label/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Show words with label" })).toBeNull();
  });

  it("adds a label to one word, in the spelling already in use", async () => {
    const { onSetLabels } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Add a label to talo" }));
    const input = screen.getByRole("combobox", { name: "New label for talo" });
    fireEvent.change(input, { target: { value: "chapter 3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });

    expect(onSetLabels).toHaveBeenCalledWith(3, { add: ["Chapter 3"] });
  });

  it("returns focus to the word's + label once the label has landed", async () => {
    labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Add a label to talo" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Food" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add" })); });

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a label to talo" }));
  });

  it("closes the label field on Escape without closing the list", () => {
    const { onClose } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Add a label to talo" }));
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });

    expect(screen.queryByRole("combobox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add a label to talo" }));
    // Escape anywhere else still closes the list.
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps focus inside the list when the row it would return to is filtered away", async () => {
    // As in the app: the word list takes the server's labels before the
    // write resolves, so the row has left the filtered view by the time focus
    // is placed, and the chip's button went with the label.
    let finish;
    const handlers = { onClose: vi.fn(), onDelete: vi.fn(), onSetLabels: vi.fn(() => new Promise((r) => { finish = r; })), onRenameLabel: vi.fn(), onDeleteLabel: vi.fn() };
    const view = render(<WordList words={LABELLED} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3 2" }));
    const chip = screen.getByRole("button", { name: "Remove label Chapter 3 from koira" });
    chip.focus();
    fireEvent.click(chip);
    view.rerender(<WordList words={LABELLED.map((w) => w.id === 2 ? { ...w, labels: ["Animals"] } : w)} {...handlers} />);
    await act(async () => { finish(true); });

    // Still filtered to the label juosta carries; koira has left the view.
    expect(screen.queryByText("koira")).toBeNull();

    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  });

  it("removes a label from one word", async () => {
    const { onSetLabels } = labelSetup();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove label Animals from koira" })); });
    expect(onSetLabels).toHaveBeenCalledWith(2, { remove: ["Animals"] });
  });

  it("holds every label control while one change is out", async () => {
    let finish;
    const { onSetLabels } = labelSetup({ onSetLabels: vi.fn(() => new Promise((r) => { finish = r; })) });
    fireEvent.click(screen.getByRole("button", { name: "Remove label Animals from koira" }));

    expect(screen.getByRole("button", { name: "Add a label to talo" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove label Chapter 3 from juosta" }));
    expect(onSetLabels).toHaveBeenCalledTimes(1);
    await act(async () => { finish(true); });
    expect(screen.getByRole("button", { name: "Add a label to talo" }).disabled).toBe(false);
  });

  it("tells a refused label change inside its own panel", async () => {
    labelSetup({ onSetLabels: vi.fn(() => Promise.resolve(false)) });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove label Animals from koira" })); });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Couldn't confirm “Animals” was removed from koira");
    expect(screen.getByRole("dialog").contains(alert)).toBe(true);
  });

  it("hands a failure that lands after the list closed to the page", async () => {
    let finish;
    const { onLost, view } = labelSetup({ onSetLabels: vi.fn(() => new Promise((r) => { finish = r; })) });
    fireEvent.click(screen.getByRole("button", { name: "Remove label Animals from koira" }));
    view.unmount();
    await act(async () => { finish(false); });

    expect(onLost).toHaveBeenCalledWith("Couldn't confirm “Animals” was removed from koira.");
  });

  it("says nothing to the page about a change that landed after the list closed", async () => {
    let finish;
    const { onLost, view } = labelSetup({ onSetLabels: vi.fn(() => new Promise((r) => { finish = r; })) });
    fireEvent.click(screen.getByRole("button", { name: "Remove label Animals from koira" }));
    view.unmount();
    await act(async () => { finish(true); });

    expect(onLost).not.toHaveBeenCalled();
  });

  it("narrows the list to one label, with its count, and back", () => {
    labelSetup();
    const filters = screen.getByRole("group", { name: "Show words with label" });
    expect(filters.textContent).toContain("Chapter 3 2");
    expect(rows()).toBe(3);

    fireEvent.click(screen.getByRole("button", { name: "Animals 1" }));
    expect(rows()).toBe(1);
    expect(screen.getByText("koira")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(rows()).toBe(3);
  });

  it("shows every word again once no word carries the chosen label", () => {
    const { view } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Animals 1" }));
    view.rerender(<WordList words={LABELLED.map((w) => ({ ...w, labels: (w.labels ?? []).filter((l) => l !== "Animals") }))} onClose={vi.fn()} onDelete={vi.fn()} onSetLabels={vi.fn()} onRenameLabel={vi.fn()} onDeleteLabel={vi.fn()} />);

    expect(rows()).toBe(3);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("renames the chosen label, including a change of case only", async () => {
    const { onRenameLabel } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename “Chapter 3”" }));
    const input = screen.getByRole("combobox", { name: "New name for Chapter 3" });
    expect(input.value).toBe("Chapter 3");
    fireEvent.change(input, { target: { value: "chapter 3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rename" })); });

    expect(onRenameLabel).toHaveBeenCalledWith("Chapter 3", "chapter 3");
  });

  it("sends nothing for a rename to the same name", async () => {
    const { onRenameLabel } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename “Chapter 3”" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rename" })); });

    expect(onRenameLabel).not.toHaveBeenCalled();
  });

  it("removes the chosen label from every word only once confirmed", async () => {
    const { onDeleteLabel } = labelSetup();
    fireEvent.click(screen.getByRole("button", { name: "Animals 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove label" }));
    expect(onDeleteLabel).not.toHaveBeenCalled();
    expect(screen.getByText(/Remove “Animals” from every word\? The words stay\./)).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Remove label" })); });
    expect(onDeleteLabel).toHaveBeenCalledWith("Animals");
  });

  it("tells a refused rename inside its own panel", async () => {
    labelSetup({ onRenameLabel: vi.fn(() => Promise.resolve(false)) });
    fireEvent.click(screen.getByRole("button", { name: "Chapter 3 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename “Chapter 3”" }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Luku 3" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rename" })); });

    expect(screen.getByRole("alert").textContent).toContain("Couldn't confirm “Chapter 3” was renamed");
  });
});
