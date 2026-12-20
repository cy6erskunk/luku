// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import TranslationPopup from "../TranslationPopup.jsx";

afterEach(cleanup);

const SESSION_ENTRY = { base: "juosta", translations: ["to run"], pos: "verb", added: false };

function setup(popup, session = {}, props = {}) {
  const onAddWord = props.onAddWord ?? vi.fn();
  const onAddApiKey = props.onAddApiKey ?? vi.fn();
  render(
    <TranslationPopup
      popup={popup}
      containerRef={{ current: { offsetWidth: 400 } }}
      session={session}
      onAddWord={onAddWord}
      onAddApiKey={onAddApiKey}
    />
  );
  return { onAddWord, onAddApiKey };
}

describe("TranslationPopup – null popup", () => {
  it("renders nothing when popup is null", () => {
    const { container } = render(
      <TranslationPopup popup={null} containerRef={null} session={{}} onAddWord={vi.fn()} onAddApiKey={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });
});

describe("TranslationPopup – no-key branch", () => {
  const popup = { word: "juosta", k: "juosta", x: 100, y: 80, noKey: true };

  it("shows the tapped word", () => {
    setup(popup);
    expect(screen.getByText("juosta")).toBeTruthy();
  });

  it("prompts to add an API key", () => {
    setup(popup);
    expect(screen.getByText(/add your api key/i)).toBeTruthy();
  });

  it("calls onAddApiKey when the button is clicked", () => {
    const { onAddApiKey } = setup(popup);
    fireEvent.click(screen.getByRole("button", { name: /add api key/i }));
    expect(onAddApiKey).toHaveBeenCalled();
  });
});

describe("TranslationPopup – loading branch", () => {
  const popup = { word: "koira", k: "koira", x: 100, y: 80, loading: true };

  it("shows a loading indicator", () => {
    setup(popup);
    expect(screen.getByText(/analysing/i)).toBeTruthy();
  });

  it("includes the word being analysed in the message", () => {
    setup(popup);
    expect(screen.getByText(/koira/)).toBeTruthy();
  });

  it("does not show the Add button while loading", () => {
    setup(popup, { koira: SESSION_ENTRY });
    expect(screen.queryByRole("button", { name: /add to review/i })).toBeNull();
  });
});

describe("TranslationPopup – translation branch", () => {
  const popup = { word: "juosta", k: "juosta", x: 100, y: 80, base: "juosta", translations: ["to run", "run"], pos: "verb" };

  it("shows the word", () => {
    setup(popup, { juosta: SESSION_ENTRY });
    expect(screen.getByText("juosta")).toBeTruthy();
  });

  it("shows translations", () => {
    setup(popup, { juosta: SESSION_ENTRY });
    // "→ to run" is the first translation, "   run" the second
    expect(screen.getAllByText(/run/).length).toBeGreaterThanOrEqual(2);
  });

  it("shows the part of speech badge", () => {
    setup(popup, { juosta: SESSION_ENTRY });
    expect(screen.getByText("verb")).toBeTruthy();
  });

  it("hides the in-text block when the word matches the base (case-insensitive)", () => {
    setup(popup, { juosta: SESSION_ENTRY });
    expect(screen.queryByText(/in text/i)).toBeNull();
  });

  it("uses the base form as the headline when the tapped word is inflected", () => {
    const p = { ...popup, word: "juoksin", base: "juosta" };
    setup(p, { juosta: SESSION_ENTRY });
    expect(screen.getByText("juosta")).toBeTruthy();
  });

  it("shows the tapped form in the in-text block when it differs from the base", () => {
    const p = { ...popup, word: "juoksin", base: "juosta" };
    setup(p, { juosta: SESSION_ENTRY });
    expect(screen.getByText(/in text/i)).toBeTruthy();
    expect(screen.getByText(/juoksin/)).toBeTruthy();
  });

  it("shows the form translation next to the tapped form when available", () => {
    const p = { ...popup, word: "juoksin", base: "juosta", formTranslation: "I ran" };
    setup(p, { juosta: SESSION_ENTRY });
    expect(screen.getByText(/I ran/)).toBeTruthy();
  });

  it("shows Add button when session has an entry and word is not added", () => {
    setup(popup, { juosta: SESSION_ENTRY });
    expect(screen.getByRole("button", { name: /add to review list/i })).toBeTruthy();
  });

  it("calls onAddWord when Add button is clicked", () => {
    const { onAddWord } = setup(popup, { juosta: SESSION_ENTRY });
    fireEvent.click(screen.getByRole("button", { name: /add to review list/i }));
    expect(onAddWord).toHaveBeenCalled();
  });

  it("shows Added badge when popup.added is true", () => {
    setup({ ...popup, added: true }, { juosta: SESSION_ENTRY });
    expect(screen.getByText(/added to review/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /add to review list/i })).toBeNull();
  });

  it("shows Added badge when session entry is marked added", () => {
    setup(popup, { juosta: { ...SESSION_ENTRY, added: true } });
    expect(screen.getByText(/added to review/i)).toBeTruthy();
  });

  it("hides both Add button and Added badge when there is no session entry (translation error)", () => {
    setup(popup, {});
    expect(screen.queryByRole("button", { name: /add to review list/i })).toBeNull();
    expect(screen.queryByText(/added to review/i)).toBeNull();
  });
});

describe("TranslationPopup – existsInDb indicator", () => {
  const popup = { word: "juosta", k: "juosta", x: 100, y: 80, base: "juosta", translations: ["to run"], pos: "verb" };

  it("shows the 'in your list' badge when existsInDb is true", () => {
    setup({ ...popup, existsInDb: true }, { juosta: SESSION_ENTRY });
    expect(screen.getByText(/in your list/i)).toBeTruthy();
  });

  it("hides the badge when existsInDb is false", () => {
    setup({ ...popup, existsInDb: false }, { juosta: SESSION_ENTRY });
    expect(screen.queryByText(/in your list/i)).toBeNull();
  });

  it("shows the badge in the loading branch when existsInDb is true", () => {
    setup({ word: "juosta", k: "juosta", x: 100, y: 80, loading: true, existsInDb: true });
    expect(screen.getByText(/in your list/i)).toBeTruthy();
    expect(screen.getByText(/analysing/i)).toBeTruthy();
  });

  it("does not show the badge in the no-key branch", () => {
    setup({ word: "juosta", k: "juosta", x: 100, y: 80, noKey: true, existsInDb: true });
    expect(screen.queryByText(/in your list/i)).toBeNull();
  });
});

describe("TranslationPopup – saved translation while loading", () => {
  const popup = {
    word: "juoksin", k: "juoksin", x: 100, y: 80, loading: true, existsInDb: true,
    base: "juosta", translations: ["to run"], pos: "verb", formTranslation: "I ran",
  };

  it("shows the stored translation instead of the bare spinner", () => {
    setup(popup);
    expect(screen.getByText(/to run/)).toBeTruthy();
    expect(screen.queryByText(/analysing/i)).toBeNull();
  });

  it("keeps the 'in your list' badge alongside it", () => {
    setup(popup);
    expect(screen.getByText(/in your list/i)).toBeTruthy();
  });

  it("says the tapped form is still being checked", () => {
    setup(popup);
    expect(screen.getByText(/checking this form/i)).toBeTruthy();
  });

  it("shows the stored translation of the tapped form", () => {
    setup(popup);
    expect(screen.getByText(/I ran/)).toBeTruthy();
  });

  it("offers no Add button while the lookup is still running", () => {
    setup(popup);
    expect(screen.queryByRole("button", { name: /add to review list/i })).toBeNull();
  });

  it("falls back to the spinner when there is nothing stored to show", () => {
    setup({ word: "koira", k: "koira", x: 100, y: 80, loading: true, existsInDb: true, translations: [] });
    expect(screen.getByText(/analysing/i)).toBeTruthy();
    expect(screen.queryByText(/checking this form/i)).toBeNull();
  });

  it("drops the checking note once the lookup has landed", () => {
    setup({ ...popup, loading: false });
    expect(screen.queryByText(/checking this form/i)).toBeNull();
    expect(screen.getByText(/to run/)).toBeTruthy();
  });
});

describe("TranslationPopup – failed form lookup", () => {
  const popup = {
    word: "juoksin", k: "juoksin", x: 100, y: 80, existsInDb: true,
    base: "juosta", translations: ["to run"], pos: "verb", formError: "network down",
  };

  it("keeps the stored translation and explains what failed", () => {
    setup(popup);
    expect(screen.getByText(/to run/)).toBeTruthy();
    expect(screen.getByText(/couldn't check this form/i)).toBeTruthy();
    expect(screen.getByText(/network down/)).toBeTruthy();
  });
});

describe("TranslationPopup – alternative base", () => {
  const ALT = { base: "kirjoittaa", pos: "verb", relation: "past passive participle of the verb" };
  const ENTRY = { base: "kirjoitettu", translations: ["written"], pos: "adj", altBase: ALT, added: false };
  const popup = { ...ENTRY, word: "kirjoitettu", k: "w1", x: 100, y: 80 };

  function setupAlt(p, entry = ENTRY) {
    const onSwitchBase = vi.fn();
    render(
      <TranslationPopup
        popup={p}
        containerRef={{ current: { offsetWidth: 400 } }}
        session={{ w1: entry }}
        onAddWord={vi.fn()}
        onSwitchBase={onSwitchBase}
        onAddApiKey={vi.fn()}
      />
    );
    return { onSwitchBase };
  }

  it("offers the alternative with how the word relates to it", () => {
    const { onSwitchBase } = setupAlt(popup);
    const chip = screen.getByRole("button", { name: /Use kirjoittaa/ });
    expect(chip.textContent).toContain("(verb)");
    expect(chip.textContent).toContain("kirjoitettu is the past passive participle of the verb");
    fireEvent.click(chip);
    expect(onSwitchBase).toHaveBeenCalled();
  });

  it("offers nothing once the word is added", () => {
    // Switching then would leave the first card behind and make a second.
    setupAlt({ ...popup, added: true }, { ...ENTRY, added: true });
    expect(screen.queryByRole("button", { name: /Use kirjoittaa/ })).toBeNull();
  });

  it("offers nothing while the form is still being looked up", () => {
    setupAlt({ ...popup, loading: true });
    expect(screen.queryByRole("button", { name: /Use kirjoittaa/ })).toBeNull();
  });

  it("offers nothing without an alternative", () => {
    const { altBase: _, ...plain } = ENTRY;
    setupAlt({ ...popup, altBase: undefined }, plain);
    expect(screen.queryByRole("button", { name: /Use / })).toBeNull();
  });

  it("holds Add and ignores the chip while a switch is in flight", () => {
    const { onSwitchBase } = setupAlt({ ...popup, switching: true });
    const chip = screen.getByRole("button", { name: /Use kirjoittaa/ });
    expect(chip.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(chip);
    expect(onSwitchBase).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Add to review list/ }).disabled).toBe(true);
    expect(screen.getByText(/looking up kirjoittaa/)).toBeTruthy();
  });

  it("says when a switch failed", () => {
    setupAlt({ ...popup, switchError: "offline" });
    expect(screen.getByText(/Couldn't switch to kirjoittaa \(offline\)/)).toBeTruthy();
  });
});

describe("TranslationPopup – label offer", () => {
  const popup = { word: "koira", k: "koira", x: 100, y: 80, base: "koira", translations: ["dog"] };
  const entry = { koira: { base: "koira", translations: ["dog"], added: false } };
  const render2 = (labelOffer, session = entry) => render(
    <TranslationPopup popup={popup} containerRef={{ current: { offsetWidth: 400 } }} session={session} onAddWord={vi.fn()} onAddApiKey={vi.fn()} labelOffer={labelOffer} />
  );

  it("says Add will label a word not yet saved", () => {
    render2({ label: "Chapter 3", saved: false, has: false });
    expect(screen.getByRole("button", { name: /Add to review list/ }).textContent).toContain("labelled Chapter 3");
    expect(screen.queryByRole("button", { name: /\+ Label/ })).toBeNull();
  });

  it("offers the label for a saved word without it", () => {
    const onAdd = vi.fn();
    render2({ label: "Chapter 3", saved: true, has: false, onAdd }, {});
    fireEvent.click(screen.getByRole("button", { name: "+ Label Chapter 3" }));
    expect(onAdd).toHaveBeenCalled();
  });

  it("does not offer it twice while it is being added", () => {
    const onAdd = vi.fn();
    render2({ label: "Chapter 3", saved: true, has: false, pending: true, onAdd }, {});
    const button = screen.getByRole("button", { name: "Labelling Chapter 3…" });
    fireEvent.click(button);
    expect(onAdd).not.toHaveBeenCalled();
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("says so when the saved word already has it", () => {
    render2({ label: "Chapter 3", saved: true, has: true }, {});
    expect(screen.getByText("✓ labelled Chapter 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Label Chapter 3/ })).toBeNull();
  });

  it("shows nothing about labels without an active label", () => {
    render2(null);
    expect(screen.queryByText(/labelled/)).toBeNull();
  });
});
