import { describe, expect, it } from "vitest";
import { ClosedTabStack, CLOSED_TAB_STACK_CAP } from "./closed-tab-stack";

describe("ClosedTabStack", () => {
  it("pushes and pops LIFO", () => {
    const stack = new ClosedTabStack();
    stack.push("/a.md");
    stack.push("/b.md");
    expect(stack.peek()).toBe("/b.md");
    expect(stack.pop()).toBe("/b.md");
    expect(stack.pop()).toBe("/a.md");
    expect(stack.isEmpty()).toBe(true);
  });

  it("ignores empty paths (untitled)", () => {
    const stack = new ClosedTabStack();
    stack.push("  ");
    stack.push("");
    expect(stack.isEmpty()).toBe(true);
  });

  it("caps at CLOSED_TAB_STACK_CAP and drops oldest", () => {
    const stack = new ClosedTabStack();
    for (let i = 0; i < CLOSED_TAB_STACK_CAP + 3; i += 1) {
      stack.push(`/file-${i}.md`);
    }
    expect(stack.size()).toBe(CLOSED_TAB_STACK_CAP);
    expect(stack.peek()).toBe(`/file-${CLOSED_TAB_STACK_CAP + 2}.md`);
    // Oldest three dropped
    const remaining: string[] = [];
    while (!stack.isEmpty()) {
      remaining.unshift(stack.pop()!);
    }
    expect(remaining[0]).toBe("/file-3.md");
  });

  it("deduplicates by moving path to top", () => {
    const stack = new ClosedTabStack();
    stack.push("/a.md");
    stack.push("/b.md");
    stack.push("/a.md");
    expect(stack.size()).toBe(2);
    expect(stack.pop()).toBe("/a.md");
    expect(stack.pop()).toBe("/b.md");
  });

  it("notifies subscribers on push/pop", () => {
    const stack = new ClosedTabStack();
    let ticks = 0;
    const unsub = stack.subscribe(() => {
      ticks += 1;
    });
    stack.push("/a.md");
    stack.pop();
    unsub();
    stack.push("/b.md");
    expect(ticks).toBe(2);
  });
});
