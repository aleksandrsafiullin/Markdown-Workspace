import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clampSourceLineToDocument,
  findNearestSourceLineHost,
  isBlockSourceLineElement,
  measureSourceLineOffsets,
  parseSourceLineAttr,
  previewHasNonCollapsedSelection,
  resolvePreviewSourceLineFromTarget,
} from "./source-line-dom";

describe("source-line-dom", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parses and clamps data-source-line integers", () => {
    expect(parseSourceLineAttr("12")).toBe(12);
    expect(parseSourceLineAttr("0")).toBe(1);
    expect(parseSourceLineAttr("-3")).toBeNull();
    expect(parseSourceLineAttr("12abc")).toBeNull();
    expect(parseSourceLineAttr(" 12")).toBeNull();
    expect(parseSourceLineAttr("nope")).toBeNull();
    expect(parseSourceLineAttr(null)).toBeNull();
  });

  it("detects non-collapsed selection inside preview root (EPX-02)", () => {
    const root = document.createElement("article");
    const p = document.createElement("p");
    p.textContent = "Selectable text";
    root.appendChild(p);
    document.body.appendChild(root);
    const text = p.firstChild!;
    const outside = document.createTextNode("outside");
    document.body.appendChild(outside);

    const getSelection = vi.spyOn(window, "getSelection");

    getSelection.mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: text,
      focusNode: text,
    } as unknown as Selection);
    expect(previewHasNonCollapsedSelection(root)).toBe(true);

    getSelection.mockReturnValue({
      isCollapsed: true,
      rangeCount: 1,
      anchorNode: text,
      focusNode: text,
    } as unknown as Selection);
    expect(previewHasNonCollapsedSelection(root)).toBe(false);

    getSelection.mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: outside,
      focusNode: outside,
    } as unknown as Selection);
    expect(previewHasNonCollapsedSelection(root)).toBe(false);

    root.remove();
    outside.remove();
  });

  it("treats headings as block source-line hosts (not wrappers)", () => {
    const heading = document.createElement("h2");
    heading.setAttribute("data-source-line", "8");
    expect(isBlockSourceLineElement(heading)).toBe(true);

    const wrapper = document.createElement("div");
    wrapper.className = "preview-heading";
    expect(isBlockSourceLineElement(wrapper)).toBe(true);
  });

  it("measures offsets from [data-source-line] on h* inside wrappers", () => {
    const root = document.createElement("section");
    Object.defineProperty(root, "scrollTop", { value: 0, writable: true });

    const wrapper = document.createElement("div");
    wrapper.className = "preview-heading";
    Object.defineProperty(wrapper, "offsetTop", { value: 100 });

    const heading = document.createElement("h2");
    heading.setAttribute("data-source-line", "14");
    Object.defineProperty(heading, "offsetTop", { value: 0 });
    Object.defineProperty(heading, "offsetHeight", { value: 32 });

    wrapper.appendChild(heading);
    root.appendChild(wrapper);

    const measured = measureSourceLineOffsets(root);
    expect(measured).toEqual([{ line: 14, offsetTop: 100, height: 32 }]);
  });

  it("pairs height with the winning (smaller offsetTop) host for a line", () => {
    const root = document.createElement("article");
    Object.defineProperty(root, "scrollTop", { value: 0, writable: true });

    const first = document.createElement("p");
    first.setAttribute("data-source-line", "5");
    Object.defineProperty(first, "offsetTop", { value: 200 });
    Object.defineProperty(first, "offsetHeight", { value: 50 });

    const winner = document.createElement("p");
    winner.setAttribute("data-source-line", "5");
    Object.defineProperty(winner, "offsetTop", { value: 80 });
    Object.defineProperty(winner, "offsetHeight", { value: 44 });

    root.append(first, winner);

    const measured = measureSourceLineOffsets(root);
    expect(measured).toEqual([{ line: 5, offsetTop: 80, height: 44 }]);
  });

  it("reads host height from getBoundingClientRect when layout is present", () => {
    const root = document.createElement("article");
    Object.defineProperty(root, "scrollTop", { value: 0, writable: true });
    const p = document.createElement("p");
    p.setAttribute("data-source-line", "3");
    root.appendChild(p);

    vi.spyOn(root, "getBoundingClientRect").mockReturnValue({
      top: 0,
      left: 0,
      bottom: 400,
      right: 300,
      width: 300,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(p, "getBoundingClientRect").mockReturnValue({
      top: 120,
      left: 0,
      bottom: 180,
      right: 300,
      width: 300,
      height: 60,
      x: 0,
      y: 120,
      toJSON: () => ({}),
    });

    expect(measureSourceLineOffsets(root)).toEqual([
      { line: 3, offsetTop: 120, height: 60 },
    ]);
  });

  it("clamps source lines to document bounds", () => {
    expect(clampSourceLineToDocument(50, 20)).toBe(20);
    expect(clampSourceLineToDocument(0, 20)).toBe(1);
    expect(clampSourceLineToDocument(1.9, 20)).toBe(1);
  });

  it("finds nearest host with data-source-line ≤ target (heading on h*)", () => {
    const root = document.createElement("article");
    const wrapper = document.createElement("div");
    wrapper.className = "preview-heading";
    const h1 = document.createElement("h1");
    h1.setAttribute("data-source-line", "2");
    h1.textContent = "Title";
    wrapper.appendChild(h1);
    const p = document.createElement("p");
    p.setAttribute("data-source-line", "10");
    p.textContent = "Body";
    root.append(wrapper, p);

    expect(findNearestSourceLineHost(root, 5)).toBe(h1);
    expect(findNearestSourceLineHost(root, 10)).toBe(p);
    expect(findNearestSourceLineHost(root, 100)).toBe(p);
  });

  it("resolves preview clicks via closest block data-source-line and skips interactives", () => {
    const root = document.createElement("article");
    const wrapper = document.createElement("div");
    wrapper.className = "preview-heading";
    const h2 = document.createElement("h2");
    h2.setAttribute("data-source-line", "7");
    const span = document.createElement("span");
    span.textContent = "Heading text";
    h2.appendChild(span);
    wrapper.appendChild(h2);

    const link = document.createElement("a");
    link.href = "#x";
    link.setAttribute("data-source-line", "9");
    link.textContent = "link";

    const p = document.createElement("p");
    p.setAttribute("data-source-line", "12");
    const button = document.createElement("button");
    button.textContent = "Copy";
    p.appendChild(button);

    root.append(wrapper, link, p);

    expect(resolvePreviewSourceLineFromTarget(span)).toBe(7);
    expect(resolvePreviewSourceLineFromTarget(link)).toBeNull();
    expect(resolvePreviewSourceLineFromTarget(button)).toBeNull();
  });

  it("skips inline data-source-line and walks to block host", () => {
    const p = document.createElement("p");
    p.setAttribute("data-source-line", "15");
    const inline = document.createElement("span");
    inline.setAttribute("data-source-line", "99");
    inline.textContent = "forged inline";
    p.appendChild(inline);

    expect(resolvePreviewSourceLineFromTarget(inline)).toBe(15);
  });

  it("does not activate from code-block toolbar chrome", () => {
    const block = document.createElement("div");
    block.className = "code-block";
    block.setAttribute("data-source-line", "20");
    const toolbar = document.createElement("div");
    toolbar.className = "code-block__toolbar";
    const lang = document.createElement("span");
    lang.className = "code-block__lang";
    lang.textContent = "ts";
    toolbar.appendChild(lang);
    block.appendChild(toolbar);

    expect(resolvePreviewSourceLineFromTarget(lang)).toBeNull();
    expect(resolvePreviewSourceLineFromTarget(toolbar)).toBeNull();
  });
});
