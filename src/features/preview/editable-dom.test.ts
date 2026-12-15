import { afterEach, describe, expect, it } from "vitest";
import {
  editableDomSelection,
  editableDomText,
  restoreEditableSelection,
} from "./editable-dom";
afterEach(() => {
  document.body.replaceChildren();
  window.getSelection()?.removeAllRanges();
});
function fixture() {
  const root = document.createElement("p");
  root.append(document.createTextNode("prefix"));
  const atom = document.createElement("span");
  atom.setAttribute("contenteditable", "false");
  atom.textContent = "x";
  root.append(atom, document.createTextNode(" tail"));
  document.body.append(root);
  return { root, atom };
}
describe("trusted editable DOM selection", () => {
  it("rejects an endpoint inside a protected rendered atom", () => {
    const { root, atom } = fixture();
    const range = document.createRange();
    range.selectNodeContents(atom);
    window.getSelection()?.addRange(range);
    expect(editableDomSelection(root)).toBeNull();
    expect(editableDomText(root)).toBe("prefix\uFFFC tail");
  });
  it("maps surrounding text without counting generated atom chrome", () => {
    const { root } = fixture();
    restoreEditableSelection(root, 8, 12);
    expect(window.getSelection()?.toString()).toBe("tail");
    expect(editableDomSelection(root)).toEqual({ from: 8, to: 12 });
  });
  it("rejects a selection crossing editable blocks", () => {
    const { root } = fixture();
    const other = document.createElement("p");
    other.textContent = "Other";
    document.body.append(other);
    const range = document.createRange();
    range.setStart(root.firstChild!, 0);
    range.setEnd(other.firstChild!, 5);
    window.getSelection()?.addRange(range);
    expect(editableDomSelection(root)).toBeNull();
  });
});
