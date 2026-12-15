import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useRef, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceLineEntry } from "../../domain/preview/types";
import type { MeasuredSourceLine } from "./source-line-dom";
import { useScrollSync, type StickyScrollAlign } from "./useScrollSync";

const ENTRIES: readonly MeasuredSourceLine[] = [
  { line: 1, offsetTop: 16, height: 40 },
  { line: 20, offsetTop: 320, height: 40 },
  { line: 50, offsetTop: 800, height: 40 },
];

/** Mutable measure stub — default warm map; empty→ready tests clear first. */
let measuredEntriesForTest: readonly MeasuredSourceLine[] = ENTRIES;

/** start: offsetTop - paddingTop */
const LINE_20_START_SCROLL_TOP = 320 - 16;
const LINE_50_START_SCROLL_TOP = 800 - 16;
/** center: offsetTop + height/2 - clientHeight/2 */
const LINE_50_CENTER_SCROLL_TOP = 800 + 40 / 2 - 200 / 2;

vi.mock("./source-line-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./source-line-dom")>();
  return {
    ...actual,
    measureSourceLineOffsets: () => [...measuredEntriesForTest],
    readPaddingTop: () => 16,
  };
});

interface HarnessProps {
  readonly enabled: boolean;
  readonly editorLine: number;
  readonly sourceMap?: readonly SourceLineEntry[];
  readonly suspendSyncRef?: RefObject<boolean>;
  readonly stickyAlignRef?: RefObject<StickyScrollAlign | null>;
  readonly freeScrollIntentRef?: RefObject<boolean>;
  readonly stickyEpoch?: number;
  readonly editorEditEpoch?: number;
  readonly onPreviewReady?: (node: HTMLElement) => void;
  readonly onEditorReady?: (node: HTMLElement) => void;
}

function ScrollSyncHarness({
  enabled,
  editorLine,
  sourceMap = [],
  suspendSyncRef,
  stickyAlignRef,
  freeScrollIntentRef,
  stickyEpoch = 0,
  editorEditEpoch = 0,
  onPreviewReady,
  onEditorReady,
}: HarnessProps) {
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);

  useScrollSync({
    enabled,
    sourceMap,
    editorScrollRef,
    previewScrollRef,
    editorLine,
    suspendSyncRef,
    stickyAlignRef,
    freeScrollIntentRef,
    stickyEpoch,
    editorEditEpoch,
  });

  return (
    <div>
      <div
        ref={(node) => {
          editorScrollRef.current = node;
          if (node) {
            onEditorReady?.(node);
          }
        }}
        data-testid="editor-scroll"
      />
      <div
        ref={(node) => {
          previewScrollRef.current = node;
          if (node) {
            Object.defineProperty(node, "scrollHeight", {
              configurable: true,
              value: 1200,
            });
            Object.defineProperty(node, "clientHeight", {
              configurable: true,
              value: 200,
            });
            onPreviewReady?.(node);
          }
        }}
        data-testid="preview-scroll"
        style={{ overflow: "auto", height: "200px" }}
      />
    </div>
  );
}

async function flushAnimationFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function attachEditorLineStub(
  editor: HTMLElement,
  scrollIntoView: ReturnType<typeof vi.fn>,
  lineCount = 60,
): void {
  editor.replaceChildren();
  for (let i = 0; i < lineCount; i += 1) {
    const line = document.createElement("div");
    line.className = "cm-line";
    line.scrollIntoView = scrollIntoView as unknown as typeof line.scrollIntoView;
    editor.appendChild(line);
  }
}

describe("useScrollSync ALS-03 sticky center vs continuous start", () => {
  let preview: HTMLElement | null = null;

  beforeEach(() => {
    preview = null;
    measuredEntriesForTest = ENTRIES;
  });

  afterEach(() => {
    cleanup();
  });

  it("ALS-03: sticky center — post-center top-visible editorLine does not start-drive off midline", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };
    const suspendSyncRef = { current: false };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        suspendSyncRef={suspendSyncRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);

    // Simulate post-center getTopVisibleLine noise (≠ caret) after suspend end.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        suspendSyncRef={suspendSyncRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      // Must stay center — not LINE_20_START_SCROLL_TOP
      expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(preview!.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);
  });

  it("ALS-03: after sticky clears, free-scroll editorLine still start-syncs", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });

    // Free-scroll intent clears sticky; continuous start-drive resumes.
    stickyAlignRef.current = null;
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
  });

  it("ALS-03: without sticky, editorLine start-syncs (baseline continuous policy)", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
  });

  it("syncScroll disabled — continuous idle (no start-drive)", async () => {
    render(
      <ScrollSyncHarness
        enabled={false}
        editorLine={50}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = 0;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    expect(preview!.scrollTop).toBe(0);
  });

  it("ALS-03: programmatic preview scroll does not clear sticky", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    expect(stickyAlignRef.current?.mode).toBe("center");

    // Co-align / layout wrote scrollTop — no wheel/pointer latch.
    preview!.scrollTop = 100;
    preview!.dispatchEvent(new Event("scroll"));

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(stickyAlignRef.current?.mode).toBe("center");
  });

  it("ALS-03: intent alone does not clear sticky", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });

    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(stickyAlignRef.current?.mode).toBe("center");
    expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
  });

  it("ALS-03: preview free-scroll (intent + scroll) clears sticky then reverse can run", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };
    const scrollIntoView = vi.fn();

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
          // Editor fallback path uses querySelector + scrollIntoView
          const editor = document.querySelector(
            '[data-testid="editor-scroll"]',
          ) as HTMLElement;
          const line = document.createElement("div");
          line.className = "cm-line";
          line.scrollIntoView = scrollIntoView;
          editor.appendChild(line);
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    expect(stickyAlignRef.current?.mode).toBe("center");

    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = 100;
    preview!.dispatchEvent(new Event("scroll"));

    await waitFor(() => {
      expect(stickyAlignRef.current).toBeNull();
    });
  });

  it("ALS-03: co-align clears stale preview latch when scrollTop unchanged", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };
    const freeScrollIntentRef: RefObject<boolean> = { current: false };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        freeScrollIntentRef={freeScrollIntentRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });

    // Preview click latches before activate/co-align.
    preview!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(freeScrollIntentRef.current).toBe(true);

    // Same-position co-align: no scrollTop change → no scroll event under suspend.
    // ContentRegion.coAlignToSourceLine clears the shared latch + rearms sticky.
    freeScrollIntentRef.current = false;
    stickyAlignRef.current = { line: 50, mode: "center" };

    // Deferred/layout scroll after settle must not wipe sticky.
    preview!.dispatchEvent(new Event("scroll"));

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(stickyAlignRef.current?.mode).toBe("center");
    expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
  });
});

describe("useScrollSync peer free-scroll driver", () => {
  let preview: HTMLElement | null = null;
  let editor: HTMLElement | null = null;

  beforeEach(() => {
    preview = null;
    editor = null;
    measuredEntriesForTest = ENTRIES;
  });

  afterEach(() => {
    cleanup();
  });

  it("preview free-scroll updates editor without rewriting preview to start-of-window", async () => {
    const scrollIntoView = vi.fn();
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        onEditorReady={(node) => {
          editor = node;
          attachEditorLineStub(node, scrollIntoView);
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    // User free-scrolls preview within/past the mapped block (tall content).
    const freeScrollTop = LINE_20_START_SCROLL_TOP + 120;
    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = freeScrollTop;
    preview!.dispatchEvent(new Event("scroll"));

    await flushAnimationFrame();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // Editor follow updates outlineLine (same or nearby line) — must NOT
    // start-drive preview back to block start while preview is peer driver.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={1}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);
    expect(preview!.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);
  });

  it("editor→preview start-drive stays off after preview drive until editor free-scroll intent", async () => {
    const scrollIntoView = vi.fn();
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        onEditorReady={(node) => {
          editor = node;
          attachEditorLineStub(node, scrollIntoView);
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    const freeScrollTop = 450;
    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = freeScrollTop;
    preview!.dispatchEvent(new Event("scroll"));
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // outlineLine noise from preview-driven CM scrollIntoView — still no snap.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // User free-scrolls the editor — peer lock releases; start-drive resumes.
    editor!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={2}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
  });

  it("editor keyboard free-scroll (PageDown) releases preview peer lock so start-drive resumes", async () => {
    const scrollIntoView = vi.fn();
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        onEditorReady={(node) => {
          editor = node;
          attachEditorLineStub(node, scrollIntoView);
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    const freeScrollTop = 450;
    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = freeScrollTop;
    preview!.dispatchEvent(new Event("scroll"));
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // Preview peer still holds — outlineLine/stickyEpoch alone must not snap.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={1}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // Keyboard free-scroll (same key set as ContentRegion) releases peer lock.
    editor!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }),
    );
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={2}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
  });

  it("ALS-03: sticky clear via preview free-scroll does not start-drive snap via stickyEpoch", async () => {
    const scrollIntoView = vi.fn();
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={0}
        onEditorReady={(node) => {
          editor = node;
          attachEditorLineStub(node, scrollIntoView);
        }}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });

    const freeScrollTop = 100;
    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = freeScrollTop;
    preview!.dispatchEvent(new Event("scroll"));

    await waitFor(() => {
      expect(stickyAlignRef.current).toBeNull();
    });
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // ContentRegion-style stickyEpoch bump with unchanged editorLine must not
    // yank preview back to start-of-window while preview is still the driver.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={1}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });

  it("sourceMap remasure alone does not rewrite preview scrollTop (EOF typing)", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };
    const sourceMapA: readonly SourceLineEntry[] = [
      { line: 1, elementId: "a" },
      { line: 20, elementId: "b" },
      { line: 50, elementId: "c" },
    ];

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={sourceMapA}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    // Typing at EOF: peerDriver=editor from prior start-drive, sticky null,
    // preview near max scroll (content below the mapped block / last lines).
    const nearMaxScroll = 1000; // scrollHeight 1200 - clientHeight 200
    preview!.scrollTop = nearMaxScroll;

    // Preview re-render remasures → new sourceMap array identity; editorLine
    // unchanged. Must not re-apply start-of-window (would yank upward).
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[
          { line: 1, elementId: "a" },
          { line: 20, elementId: "b" },
          { line: 50, elementId: "c" },
        ]}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(nearMaxScroll);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });

  it("sticky warm remasure re-centers sticky line (layout growth above)", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };
    const sourceMapA: readonly SourceLineEntry[] = [
      { line: 1, elementId: "a" },
      { line: 20, elementId: "b" },
      { line: 50, elementId: "c" },
    ];

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={sourceMapA}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    // Sticky remasure on mount may re-apply same center.
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);

    // Images/KaTeX above grow: formula block shifts down. Frozen scrollTop
    // would leave Local assets in view — must re-center sticky.line.
    measuredEntriesForTest = [
      { line: 1, offsetTop: 16, height: 40 },
      { line: 20, offsetTop: 320, height: 40 },
      { line: 50, offsetTop: 950, height: 40 },
    ];
    const grownCenter = 950 + 40 / 2 - 200 / 2;

    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[
          { line: 1, elementId: "a" },
          { line: 20, elementId: "b" },
          { line: 50, elementId: "c" },
        ]}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(grownCenter);
    });
    expect(preview!.scrollTop).not.toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });

  it("sticky warm remasure does not yank when sticky line still in view", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };
    const sourceMapA: readonly SourceLineEntry[] = [
      { line: 1, elementId: "a" },
      { line: 20, elementId: "b" },
      { line: 50, elementId: "c" },
    ];

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={sourceMapA}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          // Slight free-scroll: line 50 (800..840) still in viewport 650..850.
          node.scrollTop = 650;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(650);

    // Warm remasure, same geometry — must not snap back to center (720).
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[
          { line: 1, elementId: "a" },
          { line: 20, elementId: "b" },
          { line: 50, elementId: "c" },
        ]}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(650);
    expect(preview!.scrollTop).not.toBe(LINE_50_CENTER_SCROLL_TOP);
  });

  it("editorEditEpoch does not release preview peer (no start-drive yank)", async () => {
    const scrollIntoView = vi.fn();
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={20}
        stickyAlignRef={stickyAlignRef}
        editorEditEpoch={0}
        onEditorReady={(node) => {
          editor = node;
          attachEditorLineStub(node, scrollIntoView);
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    const freeScrollTop = 450;
    preview!.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    preview!.scrollTop = freeScrollTop;
    preview!.dispatchEvent(new Event("scroll"));
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);

    // Edit epoch + editorLine noise must not start-drive while preview peer holds.
    // Out-of-view follow is ContentRegion co-align, not peer release.
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        stickyEpoch={2}
        editorEditEpoch={1}
        onEditorReady={(node) => {
          editor = node;
        }}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(freeScrollTop);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });

  it("empty→ready sourceMap runs one start-drive for stable editorLine", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };
    measuredEntriesForTest = [];

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[]}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = 0;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(0);

    // Map/DOM becomes measurable; editorLine unchanged — cold start must apply
    // start-of-window (scroll-writing effect alone would not re-fire).
    measuredEntriesForTest = ENTRIES;
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[
          { line: 1, elementId: "a" },
          { line: 20, elementId: "b" },
          { line: 50, elementId: "c" },
        ]}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
  });

  it("second empty→ready remasure does not cold-start-drive (edit remount)", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };
    const keptScrollTop = 650;

    const { rerender } = render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        editorEditEpoch={0}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    // User free-scroll, then edit remount clears measurements (wasEmpty) and
    // may reset scrollTop to 0 before ready — must not second cold-start.
    preview!.scrollTop = keptScrollTop;
    measuredEntriesForTest = [];
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[]}
        stickyAlignRef={stickyAlignRef}
        editorEditEpoch={1}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );
    await flushAnimationFrame();
    preview!.scrollTop = 0;

    measuredEntriesForTest = ENTRIES;
    rerender(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        sourceMap={[
          { line: 1, elementId: "a" },
          { line: 20, elementId: "b" },
          { line: 50, elementId: "c" },
        ]}
        stickyAlignRef={stickyAlignRef}
        editorEditEpoch={2}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await flushAnimationFrame();
    // One-shot cold start already consumed on first mount — stay at 0 (or
    // whatever remount left), do not start-drive to line 50.
    expect(preview!.scrollTop).toBe(0);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });
});

describe("useScrollSync ResizeObserver sticky re-center", () => {
  let preview: HTMLElement | null = null;
  let resizeCallbacks: ResizeObserverCallback[] = [];
  let OriginalResizeObserver: typeof ResizeObserver;

  beforeEach(() => {
    preview = null;
    measuredEntriesForTest = ENTRIES;
    resizeCallbacks = [];
    OriginalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = OriginalResizeObserver;
  });

  async function fireResizeObservers(): Promise<void> {
    await act(async () => {
      for (const cb of resizeCallbacks) {
        cb([] as unknown as ResizeObserverEntry[], {} as ResizeObserver);
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
  }

  it("sticky ResizeObserver re-centers without sourceMap change", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = LINE_50_CENTER_SCROLL_TOP;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(resizeCallbacks.length).toBeGreaterThan(0);

    // Layout growth above sticky line — no React sourceMap remasure.
    measuredEntriesForTest = [
      { line: 1, offsetTop: 16, height: 40 },
      { line: 20, offsetTop: 320, height: 40 },
      { line: 50, offsetTop: 950, height: 40 },
    ];
    const grownCenter = 950 + 40 / 2 - 200 / 2;

    await fireResizeObservers();

    expect(preview!.scrollTop).toBe(grownCenter);
    expect(preview!.scrollTop).not.toBe(LINE_50_CENTER_SCROLL_TOP);
  });

  it("warm non-sticky ResizeObserver does not start-yank", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: null,
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview!.scrollTop).toBe(LINE_50_START_SCROLL_TOP);
    });
    await flushAnimationFrame();

    const nearMaxScroll = 1000;
    preview!.scrollTop = nearMaxScroll;

    measuredEntriesForTest = [
      { line: 1, offsetTop: 16, height: 40 },
      { line: 20, offsetTop: 320, height: 40 },
      { line: 50, offsetTop: 950, height: 40 },
    ];

    await fireResizeObservers();

    expect(preview!.scrollTop).toBe(nearMaxScroll);
    expect(preview!.scrollTop).not.toBe(LINE_50_START_SCROLL_TOP);
  });

  it("sticky ResizeObserver does not yank when sticky line still in view", async () => {
    const stickyAlignRef: RefObject<StickyScrollAlign | null> = {
      current: { line: 50, mode: "center" },
    };

    render(
      <ScrollSyncHarness
        enabled
        editorLine={50}
        stickyAlignRef={stickyAlignRef}
        onPreviewReady={(node) => {
          preview = node;
          node.scrollTop = 650;
        }}
      />,
    );

    await waitFor(() => {
      expect(preview).not.toBeNull();
    });
    await flushAnimationFrame();
    expect(preview!.scrollTop).toBe(650);
    expect(resizeCallbacks.length).toBeGreaterThan(0);

    await fireResizeObservers();

    expect(preview!.scrollTop).toBe(650);
    expect(preview!.scrollTop).not.toBe(LINE_50_CENTER_SCROLL_TOP);
  });
});
