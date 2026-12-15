import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentOutline } from "./use-document-outline";

type OutlineHookProps = {
  documentId: string | null;
  content: string;
};

describe("useDocumentOutline", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces outline updates from document content", () => {
    const { result, rerender } = renderHook(
      ({ documentId, content }) => useDocumentOutline(documentId, content, 100),
      {
        initialProps: {
          documentId: "doc-1",
          content: "# Hello",
        },
      },
    );

    expect(result.current.outline).toEqual([]);
    expect(result.current.isStale).toBe(true);

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.outline).toHaveLength(1);
    expect(result.current.rows[0]?.text).toBe("Hello");
    expect(result.current.isStale).toBe(false);

    rerender({ documentId: "doc-1", content: "# Hello\n## World" });
    expect(result.current.isStale).toBe(true);

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.rows).toHaveLength(2);
  });

  it("cancels pending work when the active document changes", () => {
    const { result, rerender } = renderHook(
      ({ documentId, content }) => useDocumentOutline(documentId, content, 100),
      {
        initialProps: {
          documentId: "doc-1",
          content: "# One",
        },
      },
    );

    rerender({ documentId: "doc-2", content: "# Two" });

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(result.current.rows[0]?.text).toBe("Two");
  });

  it("clears outline when no document is active", () => {
    const { result, rerender } = renderHook(
      (props: OutlineHookProps) =>
        useDocumentOutline(props.documentId, props.content, 50),
      {
        initialProps: {
          documentId: "doc-1" as string | null,
          content: "# Hello",
        },
      },
    );

    act(() => {
      vi.advanceTimersByTime(50);
    });

    rerender({ documentId: null, content: "" });

    expect(result.current.outline).toEqual([]);
    expect(result.current.rows).toEqual([]);
    expect(result.current.isStale).toBe(false);
  });
});
