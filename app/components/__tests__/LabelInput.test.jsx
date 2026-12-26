// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import LabelInput from "../LabelInput.jsx";

afterEach(cleanup);

const setup = (props = {}) => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<LabelInput label="Label" onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  return { onSubmit, onCancel, input: screen.getByRole("combobox", { name: "Label" }) };
};

describe("LabelInput", () => {
  it("is focused when it opens", () => {
    const { input } = setup();
    expect(document.activeElement).toBe(input);
  });

  it("submits the label normalized", () => {
    const { onSubmit, input } = setup();
    fireEvent.change(input, { target: { value: "  Chapter   3 " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith("Chapter 3");
  });

  it("uses the spelling already in use for a label typed in another case", () => {
    const { onSubmit, input } = setup({ suggestions: ["Food", "Chapter 3"] });
    fireEvent.change(input, { target: { value: "food" } });
    fireEvent.submit(input.closest("form"));
    expect(onSubmit).toHaveBeenCalledWith("Food");
  });

  it("will not submit a blank or overlong label", () => {
    const { onSubmit, input } = setup();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form"));
    fireEvent.change(input, { target: { value: "x".repeat(41) } });
    fireEvent.submit(input.closest("form"));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" }).disabled).toBe(true);
  });

  it("cancels on Escape, and keeps the key from going further", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    const { onCancel, input } = setup();
    fireEvent.keyDown(input, { key: "Escape" });
    document.removeEventListener("keydown", outer);

    expect(onCancel).toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
  });

  it("starts from the value it is given", () => {
    const { input } = setup({ initial: "Food" });
    expect(input.value).toBe("Food");
  });
});
