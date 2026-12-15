/** Atomic rendered math/images/code count as one protected projection character. */
function atom(node: Node): boolean {
  return (
    node instanceof HTMLElement &&
    (node.contentEditable === "false" ||
      node.getAttribute("contenteditable") === "false")
  );
}
export function editableDomText(root: Node): string {
  if (atom(root)) return "\uFFFC";
  if (root.nodeType === Node.TEXT_NODE) return root.textContent ?? "";
  if (root instanceof HTMLBRElement) return "";
  return [...root.childNodes].map(editableDomText).join("");
}
export function editableDomSelection(
  root: HTMLElement,
  allowWholeAtom = false,
): { from: number; to: number } | null {
  const selection = window.getSelection();
  if (
    !selection?.anchorNode ||
    !selection.focusNode ||
    !root.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  )
    return null;
  function containingAtom(endpoint: Node): Node | null {
    let current: Node | null = endpoint;
    while (current && current !== root) {
      if (atom(current)) return current;
      current = current.parentNode;
    }
    return null;
  }
  function offsetAt(target: Node, at: number): number {
    let offset = 0;
    let found = false;
    function walk(node: Node) {
      if (found) return;
      if (node === target) {
        offset +=
          node.nodeType === Node.TEXT_NODE
            ? at
            : [...node.childNodes].slice(0, at).map(editableDomText).join("").length;
        found = true;
        return;
      }
      if (atom(node)) {
        offset++;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        offset += node.textContent?.length ?? 0;
        return;
      }
      for (const child of node.childNodes) walk(child);
    }
    walk(root);
    return offset;
  }
  const startAtom = containingAtom(selection.anchorNode);
  const endAtom = containingAtom(selection.focusNode);
  if (startAtom || endAtom) {
    if (
      !allowWholeAtom ||
      !startAtom ||
      startAtom !== endAtom ||
      selection.isCollapsed ||
      !startAtom.textContent ||
      selection.toString() !== startAtom.textContent
    )
      return null;
    const from = offsetAt(startAtom, 0);
    return { from, to: from + 1 };
  }
  const a = offsetAt(selection.anchorNode, selection.anchorOffset);
  const b = offsetAt(selection.focusNode, selection.focusOffset);
  return { from: Math.min(a, b), to: Math.max(a, b) };
}
export function restoreEditableSelection(
  root: HTMLElement,
  from: number,
  to = from,
  backward = false,
): void {
  const range = document.createRange();
  let at = 0;
  let start = false;
  let end = false;
  function visit(node: Node) {
    if (atom(node)) {
      at++;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0;
      if (!start && from <= at + length) {
        range.setStart(node, Math.max(0, from - at));
        start = true;
      }
      if (!end && to <= at + length) {
        range.setEnd(node, Math.max(0, to - at));
        end = true;
      }
      at += length;
      return;
    }
    for (const child of node.childNodes) visit(child);
  }
  visit(root);
  if (!start) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else if (!end) range.collapse(false);
  const selection = window.getSelection();
  if (backward && selection && !range.collapsed) {
    selection.setBaseAndExtent(
      range.endContainer,
      range.endOffset,
      range.startContainer,
      range.startOffset,
    );
    return;
  }
  selection?.removeAllRanges();
  selection?.addRange(range);
}
export function insertEditablePlainText(root: HTMLElement, text: string): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !editableDomSelection(root)) return false;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStart(node, node.length);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}
