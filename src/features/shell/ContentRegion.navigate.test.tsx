import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useRef, type RefObject } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView as CMEditorView } from "@codemirror/view";
import { documentService } from "../../application/documents/document-store";
import { dispatchOutlineNavigate } from "../../application/shell/outline-navigation";
import { AppProviders, useAppContext } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { useScrollSync } from "../preview/useScrollSync";
import { ContentRegion } from "./ContentRegion";
import { EDITOR_STATUS_EVENT, type EditorStatusDetail } from "./editor-status";

const DOC_TEXT = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join("\n");

/** Fixture: offsetTop 800, height 40, clientHeight 200 → center scrollTop = 720 */
const LINE_50_CENTER_SCROLL_TOP = 800 + 40 / 2 - 200 / 2;
/** Fixture: offsetTop 320, height 40, clientHeight 200 → center scrollTop = 240 */
const LINE_20_CENTER_SCROLL_TOP = 320 + 40 / 2 - 200 / 2;
/** Continuous start-of-window: offsetTop - paddingTop */
const LINE_20_START_SCROLL_TOP = 320 - 16;

vi.mock("../editor/MarkdownEditor", () => ({
  MarkdownEditor: ({
    hidden,
    documentId,
    onViewReady,
    onSelectionChange,
    onChange,
    value,
  }: {
    readonly hidden?: boolean;
    readonly documentId: string;
    readonly onViewReady?: (view: {
      state: {
        doc: {
          lines: number;
          line: (n: number) => { from: number; to: number; number: number };
          lineAt: (pos: number) => { from: number; to: number; number: number };
        };
        selection: { main: { anchor: number; head: number } };
      };
      dispatch: (tr: unknown) => void;
      focus: () => void;
      scrollDOM: HTMLElement;
      dom: HTMLElement;
      lineBlockAtHeight: (height: number) => { from: number };
    }) => void;
    readonly onSelectionChange?: (
      line: number,
      column: number,
      selectionLength: number,
    ) => void;
    readonly onChange?: (text: string) => void;
    readonly value: string;
  }) => {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const onSelectionChangeRef = useRef(onSelectionChange);
    onSelectionChangeRef.current = onSelectionChange;
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const valueRef = useRef(value);
    valueRef.current = value;
    /** Test seam: mock-set-top-visible-line CustomEvent detail.line */
    const topVisibleLineRef = useRef(1);
    /** Track caret so click co-align reads the real head line (not always 1). */
    const selectionHeadRef = useRef(0);
    const viewRef = useRef<{
      state: {
        doc: {
          lines: number;
          line: (n: number) => { from: number; to: number; number: number };
          lineAt: (pos: number) => { from: number; to: number; number: number };
        };
        selection: { main: { anchor: number; head: number } };
      };
      dispatch: (tr: unknown) => void;
      focus: () => void;
      scrollDOM: HTMLElement;
      dom: HTMLElement;
      lineBlockAtHeight: (height: number) => { from: number };
    } | null>(null);

    useEffect(() => {
      const lines = Math.max(1, value.split(/\n/u).length);
      const scrollDOM = scrollRef.current ?? document.createElement("div");
      scrollDOM.scrollTop = 0;

      const lineAtNumber = (n: number) => {
        const clamped = Math.min(Math.max(1, n), lines);
        let offset = 0;
        for (let i = 1; i < clamped; i += 1) {
          offset += `Line ${i}\n`.length;
        }
        const text = `Line ${clamped}`;
        return {
          from: offset,
          to: offset + text.length,
          number: clamped,
        };
      };

      const lineAtPos = (pos: number) => {
        let offset = 0;
        for (let i = 1; i <= lines; i += 1) {
          const text = i < lines ? `Line ${i}\n` : `Line ${i}`;
          const end = offset + text.length;
          if (pos < end || i === lines) {
            return lineAtNumber(i);
          }
          offset = end;
        }
        return lineAtNumber(lines);
      };

      const view = {
        state: {
          doc: {
            lines,
            line: lineAtNumber,
            lineAt: lineAtPos,
          },
          get selection() {
            const head = selectionHeadRef.current;
            return { main: { anchor: head, head } };
          },
        },
        dispatch: () => undefined,
        focus: () => undefined,
        scrollDOM,
        dom: scrollDOM,
        lineBlockAtHeight: () => ({
          from: lineAtNumber(topVisibleLineRef.current).from,
        }),
      };
      viewRef.current = view;
      onViewReady?.(view);
    }, [onViewReady, value]);

    useEffect(() => {
      const node = scrollRef.current;
      if (!node) {
        return;
      }
      const onMockSelection = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            line: number;
            column?: number;
            selectionLength?: number;
          }>
        ).detail;
        const view = viewRef.current;
        if (view) {
          const docLine = view.state.doc.line(detail.line);
          const column = Math.max(1, detail.column ?? 1);
          selectionHeadRef.current = Math.min(docLine.to, docLine.from + (column - 1));
        }
        onSelectionChangeRef.current?.(
          detail.line,
          detail.column ?? 1,
          detail.selectionLength ?? 0,
        );
      };
      const onMockTopVisible = (event: Event) => {
        const detail = (event as CustomEvent<{ line: number }>).detail;
        topVisibleLineRef.current = detail.line;
        node.dispatchEvent(new Event("scroll"));
      };
      const onMockDocChange = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            text?: string;
            line?: number;
            column?: number;
          }>
        ).detail;
        const nextText = detail?.text ?? `${valueRef.current}x`;
        onChangeRef.current?.(nextText);
        // Mirror CM: docChanged also reports selection (same caret line).
        const line =
          detail?.line ??
          viewRef.current?.state.doc.lineAt(selectionHeadRef.current).number ??
          1;
        onSelectionChangeRef.current?.(line, detail?.column ?? 1, 0);
      };
      node.addEventListener("mock-selection-change", onMockSelection);
      node.addEventListener("mock-set-top-visible-line", onMockTopVisible);
      node.addEventListener("mock-doc-change", onMockDocChange);
      return () => {
        node.removeEventListener("mock-selection-change", onMockSelection);
        node.removeEventListener("mock-set-top-visible-line", onMockTopVisible);
        node.removeEventListener("mock-doc-change", onMockDocChange);
      };
    }, []);

    return (
      <div
        ref={scrollRef}
        data-testid="mock-editor"
        data-document-id={documentId}
        hidden={hidden}
      >
        editor
      </div>
    );
  },
}));

vi.mock("../preview/PreviewPane", () => {
  /** Stable identity — a fresh `[]` each render would re-fire warm remasure. */
  const emptySourceMap: readonly never[] = [];

  return {
    PreviewPane: ({
      enabled,
      documentId,
      previewScrollRef,
      onPreviewScrollRef,
      editorScrollRef,
      editorLine,
      highlightLine,
      onSourceLineActivate,
      suspendScrollSyncRef,
      stickyAlignRef,
      freeScrollIntentRef,
      stickyEpoch,
      editorEditEpoch,
    }: {
      readonly enabled: boolean;
      readonly documentId: string;
      readonly previewScrollRef: RefObject<HTMLElement | null>;
      readonly editorScrollRef: RefObject<HTMLElement | null>;
      readonly onPreviewScrollRef?: (node: HTMLElement | null) => void;
      readonly editorLine: number;
      readonly highlightLine?: number | null;
      readonly onSourceLineActivate?: (line: number) => void;
      readonly suspendScrollSyncRef?: RefObject<boolean>;
      readonly stickyAlignRef?: RefObject<{
        readonly line: number;
        readonly mode: "center";
      } | null>;
      readonly freeScrollIntentRef?: RefObject<boolean>;
      readonly stickyEpoch?: number;
      readonly editorEditEpoch?: number;
    }) => {
      const localRef = useRef<HTMLElement | null>(null);
      const { settings } = useAppContext();

      useScrollSync({
        enabled: enabled && settings.preview.syncScroll,
        sourceMap: emptySourceMap,
        editorScrollRef,
        previewScrollRef,
        editorLine,
        suspendSyncRef: suspendScrollSyncRef,
        stickyAlignRef,
        freeScrollIntentRef,
        stickyEpoch,
        editorEditEpoch,
      });

      useEffect(() => {
        const node = localRef.current;
        if (!node) {
          return;
        }
        previewScrollRef.current = node;
        onPreviewScrollRef?.(node);
        return () => {
          if (previewScrollRef.current === node) {
            previewScrollRef.current = null;
          }
          onPreviewScrollRef?.(null);
        };
      }, [onPreviewScrollRef, previewScrollRef]);

      return (
        // Mock preview surface: click/keyboard activate mirrors PreviewPane SYNC-04.
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- test double for source-line activate
        <section
          ref={(node) => {
            localRef.current = node;
            if (node) {
              Object.defineProperty(node, "scrollHeight", {
                configurable: true,
                value: 1200,
              });
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 200,
              });
            }
          }}
          data-testid="mock-preview"
          data-document-id={documentId}
          data-enabled={String(enabled)}
          data-editor-line={String(editorLine)}
          data-highlight-line={highlightLine == null ? "" : String(highlightLine)}
          data-sticky-mode={stickyAlignRef?.current?.mode ?? ""}
          data-activate-wired={onSourceLineActivate ? "true" : "false"}
          hidden={!enabled}
          style={{ overflow: "auto", height: "200px", paddingTop: "16px" }}
          onClick={(event) => {
            if (!onSourceLineActivate) {
              return;
            }
            const host = (event.target as HTMLElement | null)?.closest?.(
              "[data-source-line]",
            );
            if (!(host instanceof HTMLElement)) {
              return;
            }
            const raw = Number(host.getAttribute("data-source-line"));
            if (!Number.isFinite(raw) || raw < 1) {
              return;
            }
            onSourceLineActivate(raw);
          }}
          onKeyDown={(event) => {
            if (!onSourceLineActivate) {
              return;
            }
            if (event.key !== "Enter" && event.key !== " ") {
              return;
            }
            const host = (event.target as HTMLElement | null)?.closest?.(
              "[data-source-line]",
            );
            if (!(host instanceof HTMLElement)) {
              return;
            }
            const raw = Number(host.getAttribute("data-source-line"));
            if (!Number.isFinite(raw) || raw < 1) {
              return;
            }
            event.preventDefault();
            onSourceLineActivate(raw);
          }}
        >
          {/* Synthetic offsets/heights via data-test-* consumed by measure mock */}
          <h1 data-source-line="1" data-test-offset="16" data-test-height="40">
            One
          </h1>
          <h2 data-source-line="20" data-test-offset="320" data-test-height="40">
            Twenty
          </h2>
          <h2 data-source-line="50" data-test-offset="800" data-test-height="40">
            Fifty
          </h2>
        </section>
      );
    },
  };
});

vi.mock("../preview/source-line-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../preview/source-line-dom")>();
  return {
    ...actual,
    measureSourceLineOffsets: (root: HTMLElement) => {
      const nodes = root.querySelectorAll("[data-source-line]");
      return [...nodes].flatMap((node) => {
        if (!(node instanceof HTMLElement)) {
          return [];
        }
        const line = actual.parseSourceLineAttr(node.getAttribute("data-source-line"));
        if (line === null) {
          return [];
        }
        const rawOffset = node.getAttribute("data-test-offset");
        const rawHeight = node.getAttribute("data-test-height");
        const offsetTop = rawOffset != null ? Number(rawOffset) : 0;
        const height = rawHeight != null ? Number(rawHeight) : 0;
        return [{ line, offsetTop, height }];
      });
    },
    readPaddingTop: () => 16,
  };
});

describe("ContentRegion outline navigate dual-align (SYNC-02 / ALS-02)", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.spyOn(CMEditorView, "scrollIntoView").mockReturnValue(
      // effect token unused by fake dispatch
      {} as ReturnType<typeof CMEditorView.scrollIntoView>,
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  async function renderWithSyncScroll(
    syncScroll: boolean,
    options?: { readonly hideEditor?: boolean },
  ) {
    const settings = {
      ...DEFAULT_APP_SETTINGS_V1,
      preview: {
        ...DEFAULT_APP_SETTINGS_V1.preview,
        syncScroll,
      },
    };

    documentService.createUntitled();
    documentService.setPaneVisibility(documentService.getActiveDocument()!.id, {
      editorVisible: true,
      previewVisible: true,
    });
    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();
    documentService.applyChange(active!.id, DOC_TEXT);

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={settings}>
          <ContentRegion />
        </AppProviders>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toBeInTheDocument();
    });

    const preview = screen.getByTestId("mock-preview");
    expect(preview).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("mock-editor")).not.toHaveAttribute("hidden");
    await waitFor(() => {
      expect(preview.querySelector('[data-source-line="50"]')).not.toBeNull();
    });

    if (options?.hideEditor) {
      documentService.toggleEditorPane(active!.id);
      await waitFor(() => {
        expect(screen.getByTestId("mock-editor")).toHaveAttribute("hidden");
      });
      expect(preview).not.toHaveAttribute("hidden");
      // VM keep-mounted: editor host stays mounted (view ref still truthy).
      expect(screen.getByTestId("mock-editor")).toBeInTheDocument();
    }

    return preview;
  }

  it("reports the beginning of a new Preview tab before the first edit", async () => {
    await renderWithSyncScroll(false, { hideEditor: true });
    const statuses: EditorStatusDetail[] = [];
    const lastStatus = () => statuses[statuses.length - 1];
    const record = (event: Event) => {
      statuses.push((event as CustomEvent<EditorStatusDetail>).detail);
    };
    window.addEventListener(EDITOR_STATUS_EVENT, record);
    const previous = documentService.getActiveDocument()!.id;
    try {
      fireEvent(
        screen.getByTestId("mock-editor"),
        new CustomEvent("mock-selection-change", {
          detail: { line: 20, column: 4, selectionLength: 2 },
        }),
      );
      expect(lastStatus()).toMatchObject({
        line: 20,
        column: 4,
        selectionLength: 2,
      });

      statuses.length = 0;
      act(() => documentService.createUntitled());
      expect(documentService.getActiveDocument()!.id).not.toBe(previous);
      expect(statuses[0]).toMatchObject({ line: 1, column: 1, selectionLength: 0 });
      expect(lastStatus()).toMatchObject({ line: 1, column: 1, selectionLength: 0 });

      const blank = documentService.getActiveDocument()!.id;
      act(() => documentService.closeDocument(blank));
      expect(documentService.getActiveDocument()!.id).toBe(previous);
      fireCaretLineChange(50);
      expect(lastStatus()).toMatchObject({ line: 50, column: 1 });
    } finally {
      window.removeEventListener(EDITOR_STATUS_EVENT, record);
      const current = documentService.getActiveDocument();
      if (current && current.id !== previous) {
        act(() => documentService.closeDocument(current.id));
      }
    }
  });

  function fireCaretLineChange(line: number) {
    fireEvent(
      screen.getByTestId("mock-editor"),
      new CustomEvent("mock-selection-change", {
        detail: { line, column: 1, selectionLength: 0 },
      }),
    );
  }

  function fireEditorTopVisibleLine(line: number) {
    fireEvent(
      screen.getByTestId("mock-editor"),
      new CustomEvent("mock-set-top-visible-line", {
        detail: { line },
      }),
    );
  }

  async function waitForAlignSettle() {
    // Match ContentRegion: double-rAF suspend clear after center preview.
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        });
      });
    });
  }

  /** Edit-follow uses a 120ms debounce after docChanged before in-view check. */
  async function waitForEditFollowSettle() {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 160);
      });
    });
    await waitForAlignSettle();
  }

  function fireEditorFreeScrollIntent() {
    fireEvent.wheel(screen.getByTestId("mock-editor"));
  }

  function fireEditorPointerIntent() {
    fireEvent.pointerDown(screen.getByTestId("mock-editor"));
  }

  function fireDocChange() {
    fireEvent(
      screen.getByTestId("mock-editor"),
      new CustomEvent("mock-doc-change", { detail: {} }),
    );
  }

  it("applyNavigate with both panes + syncScroll false center-aligns preview", async () => {
    const preview = await renderWithSyncScroll(false);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(CMEditorView.scrollIntoView).toHaveBeenCalledWith(expect.any(Number), {
      y: "center",
    });
  });

  it("applyNavigate with both panes + syncScroll true still center-aligns via navigate owner", async () => {
    const preview = await renderWithSyncScroll(true);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(CMEditorView.scrollIntoView).toHaveBeenCalledWith(expect.any(Number), {
      y: "center",
    });
  });

  it("Outline navigate sets highlightLine for preview (SYNC-04)", async () => {
    const preview = await renderWithSyncScroll(false);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("50");
    });
  });

  it("EPX-01: editor hidden + syncScroll false center-aligns preview without CM scrollIntoView", async () => {
    const preview = await renderWithSyncScroll(false, { hideEditor: true });
    const scrollIntoView = vi.mocked(CMEditorView.scrollIntoView);
    scrollIntoView.mockClear();

    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(preview.getAttribute("data-highlight-line")).toBe("");
  });

  it("EPX-01: editor hidden + syncScroll true center-aligns preview without CM scrollIntoView", async () => {
    const preview = await renderWithSyncScroll(true, { hideEditor: true });
    const scrollIntoView = vi.mocked(CMEditorView.scrollIntoView);
    scrollIntoView.mockClear();

    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "keeps the explicit Outline target through preview-only scroll echoes (syncScroll=%s)",
    async (syncScroll) => {
      const preview = await renderWithSyncScroll(syncScroll, { hideEditor: true });
      dispatchOutlineNavigate({ line: 50 });
      await waitFor(() => expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP));

      // Centering line 50 puts line 20 at the top of the viewport. Neither an
      // immediate nor a delayed programmatic scroll may select that earlier heading.
      fireEvent.scroll(preview);
      expect(preview.getAttribute("data-editor-line")).toBe("50");
      await waitForAlignSettle();
      fireEvent.scroll(preview);
      expect(preview.getAttribute("data-editor-line")).toBe("50");
    },
  );

  it.each([
    [false, "wheel"],
    [true, "wheel"],
    [false, "pointer"],
    [true, "pointer"],
    [false, "keyboard"],
    [true, "keyboard"],
  ] as const)(
    "resumes preview-only Outline tracking after user %s/%s scroll and preserves the next jump",
    async (syncScroll, intent) => {
      const preview = await renderWithSyncScroll(syncScroll, { hideEditor: true });
      dispatchOutlineNavigate({ line: 50 });
      await waitFor(() => expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP));
      await waitForAlignSettle();

      if (intent === "wheel") fireEvent.wheel(preview);
      else if (intent === "pointer") fireEvent.pointerDown(preview);
      else fireEvent.keyDown(preview, { key: "PageUp" });
      expect(preview.getAttribute("data-editor-line")).toBe("50");

      preview.scrollTop = LINE_20_START_SCROLL_TOP;
      fireEvent.scroll(preview);
      expect(preview.getAttribute("data-editor-line")).toBe("20");

      dispatchOutlineNavigate({ line: 50 });
      await waitFor(() => expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP));
      await waitForAlignSettle();
      fireEvent.scroll(preview);
      expect(preview.getAttribute("data-editor-line")).toBe("50");
    },
  );

  it("ALS-02: caret/onSelectionChange line change co-aligns preview to center", async () => {
    const preview = await renderWithSyncScroll(false);
    expect(preview.scrollTop).toBe(0);

    fireCaretLineChange(50);

    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(preview.getAttribute("data-highlight-line")).toBe("50");
    expect(CMEditorView.scrollIntoView).toHaveBeenCalledWith(expect.any(Number), {
      y: "center",
    });

    // Same-line column-only change must not re-align / spam
    const scrollIntoView = vi.mocked(CMEditorView.scrollIntoView);
    scrollIntoView.mockClear();
    preview.scrollTop = 0;
    fireEvent(
      screen.getByTestId("mock-editor"),
      new CustomEvent("mock-selection-change", {
        detail: { line: 50, column: 4, selectionLength: 0 },
      }),
    );
    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("50");
    });
    expect(preview.scrollTop).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("ALS-02: caret line change co-aligns with syncScroll true", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(20);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_20_CENTER_SCROLL_TOP);
    });
  });

  it("ALS-03: after center co-align, post-center top-visible outlineLine does not start-drive off midline", async () => {
    const preview = await renderWithSyncScroll(true);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Post-center CM top-visible noise (≠ caret 50) — continuous would start-map to line 20.
    fireEditorTopVisibleLine(20);

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(preview.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);
    // Sticky: outlineLine stays on co-align/selection line, not top-visible.
    expect(preview.getAttribute("data-editor-line")).toBe("50");
  });

  it("ALS-03: free-scroll after sticky clears still start-syncs preview", async () => {
    const preview = await renderWithSyncScroll(true);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Post-center noise while sticky — must not start-drive.
    fireEditorTopVisibleLine(20);
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    // Sticky keeps selection/co-align outlineLine — top-visible must not pollute.
    expect(preview.getAttribute("data-editor-line")).toBe("50");

    // Intent alone (wheel / pointerdown) must NOT clear sticky / start-drive
    // with the polluted top-visible outlineLine.
    fireEditorFreeScrollIntent();
    fireEditorPointerIntent();
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(preview.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);

    // Intent + subsequent top-visible scroll → clear sticky + start-sync.
    fireEditorFreeScrollIntent();
    fireEditorTopVisibleLine(20);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
  });

  it("ALS-03: post-align programmatic preview scroll does not wipe sticky", async () => {
    const preview = await renderWithSyncScroll(true);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Deferred co-align scroll event (no wheel/pointer latch) + top-visible noise.
    // Must not clear sticky or start-drive off midline.
    fireEvent(preview, new Event("scroll"));
    fireEditorTopVisibleLine(20);

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(preview.getAttribute("data-sticky-mode")).toBe("center");
    expect(preview.getAttribute("data-editor-line")).toBe("50");
    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(preview.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);
  });

  it("ALS-03: same-line selection re-co-aligns after sticky cleared", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Free-scroll clears sticky and start-syncs to top-visible 20.
    fireEditorFreeScrollIntent();
    fireEditorTopVisibleLine(20);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    expect(preview.getAttribute("data-editor-line")).toBe("20");

    // Same caret line again (line unchanged) — must re-co-align because
    // outlineLine diverged from caret while sticky was null.
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
  });

  it("edit/docChanged releases peer and follows caret after preview desync", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Preview free-scroll away: clears sticky, peerDriver=preview, shows early content.
    // Caret block is out of view → edit-follow must center co-align.
    fireEvent.wheel(preview);
    preview.scrollTop = 0;
    fireEvent(preview, new Event("scroll"));
    await waitForAlignSettle();
    expect(preview.scrollTop).toBe(0);

    // Same caret line typing — no selectionSet. Must center follow when out of view.
    fireDocChange();
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(preview.getAttribute("data-editor-line")).toBe("50");
    expect(preview.getAttribute("data-highlight-line")).toBe("50");
  });

  it("edit/docChanged does not yank when caret still in view after slight free-scroll", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Slight free-scroll: sticky clears, peer=preview, but line 50 block
    // (offset 800..840) still intersects viewport 650..850.
    const slightScrollTop = 650;
    fireEvent.wheel(preview);
    preview.scrollTop = slightScrollTop;
    fireEvent(preview, new Event("scroll"));
    await waitForAlignSettle();
    expect(preview.scrollTop).toBe(slightScrollTop);

    // Visibility gate: sticky null + in-view must NOT center-yank on edit.
    fireDocChange();
    await waitForEditFollowSettle();
    expect(preview.scrollTop).toBe(slightScrollTop);
    expect(preview.scrollTop).not.toBe(LINE_50_CENTER_SCROLL_TOP);
  });

  it("ALS-03: same-line editor click recovers co-align without selection change", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Free-scroll desync: sticky cleared, continuous start-sync to top-visible.
    fireEditorFreeScrollIntent();
    fireEditorTopVisibleLine(20);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
    expect(preview.getAttribute("data-editor-line")).toBe("20");

    // Re-click caret line: CM emits no selectionSet when anchor unchanged.
    // pointerdown latches free-scroll; click must still force center co-align.
    const editor = screen.getByTestId("mock-editor");
    fireEvent.pointerDown(editor);
    fireEvent.click(editor);

    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    expect(preview.getAttribute("data-editor-line")).toBe("50");
    expect(preview.getAttribute("data-highlight-line")).toBe("50");
  });

  it("ALS-03: same-line click spam-gates when sticky already center-aligned", async () => {
    const preview = await renderWithSyncScroll(true);
    fireCaretLineChange(50);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    const scrollIntoView = vi.mocked(CMEditorView.scrollIntoView);
    scrollIntoView.mockClear();

    const editor = screen.getByTestId("mock-editor");
    fireEvent.pointerDown(editor);
    fireEvent.click(editor);

    await waitForAlignSettle();
    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("ALS-03: preview pointerdown + same-line co-align (no scrollTop change) keeps sticky", async () => {
    const preview = await renderWithSyncScroll(true);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
    await waitForAlignSettle();

    // Click same source line: pointerdown latches, activate co-aligns at same
    // scrollTop (no scroll event). Shared latch must be cleared by coAlign.
    fireEvent.pointerDown(preview);
    fireEvent.click(preview.querySelector('[data-source-line="50"]')!);
    await waitForAlignSettle();

    // Deferred layout scroll + top-visible noise — sticky must hold midline.
    fireEvent(preview, new Event("scroll"));
    fireEditorTopVisibleLine(20);
    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    expect(preview.scrollTop).not.toBe(LINE_20_START_SCROLL_TOP);
    expect(preview.getAttribute("data-editor-line")).toBe("50");

    // Real free-scroll after co-align still clears sticky + start-syncs.
    fireEditorFreeScrollIntent();
    fireEditorTopVisibleLine(20);
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_20_START_SCROLL_TOP);
    });
  });

  it("EPX-03: editor hidden — preview click does not set highlightLine", async () => {
    const preview = await renderWithSyncScroll(false, { hideEditor: true });
    expect(preview.getAttribute("data-activate-wired")).toBe("false");
    expect(preview.getAttribute("data-highlight-line")).toBe("");

    fireEvent.click(preview.querySelector('[data-source-line="50"]')!);

    expect(preview.getAttribute("data-highlight-line")).toBe("");
    expect(vi.mocked(CMEditorView.scrollIntoView)).not.toHaveBeenCalled();
  });

  it("EPX-03: both panes — preview click still sets highlightLine", async () => {
    const preview = await renderWithSyncScroll(false);
    expect(preview.getAttribute("data-activate-wired")).toBe("true");

    fireEvent.click(preview.querySelector('[data-source-line="50"]')!);

    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("50");
    });
    await waitFor(() => {
      expect(preview.scrollTop).toBe(LINE_50_CENTER_SCROLL_TOP);
    });
  });

  it("reveals a rendered selection in Source without disturbing the selection", async () => {
    const preview = await renderWithSyncScroll(false);
    const block = preview.querySelector('[data-source-line="50"]')!;
    const range = document.createRange();
    range.selectNodeContents(block);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent(document, new Event("selectionchange"));
    await waitFor(() => expect(preview).toHaveAttribute("data-highlight-line", "50"));
    expect(selection.toString()).toBe("Fifty");
    expect(preview.scrollTop).toBe(0);
    expect(CMEditorView.scrollIntoView).toHaveBeenCalledWith(expect.any(Number), {
      y: "nearest",
    });
    selection.removeAllRanges();
  });

  it("preview-only outline jumps and hidden CM transactions never show a line cue", async () => {
    const preview = await renderWithSyncScroll(false, { hideEditor: true });
    expect(preview.getAttribute("data-activate-wired")).toBe("false");

    dispatchOutlineNavigate({ line: 20 });
    await waitFor(() => {
      expect(preview.getAttribute("data-editor-line")).toBe("20");
    });
    expect(preview.getAttribute("data-highlight-line")).toBe("");
    fireCaretLineChange(50);
    expect(preview.getAttribute("data-highlight-line")).toBe("");
    expect(preview.getAttribute("data-editor-line")).toBe("20");
  });

  it("clears sync highlight on Escape", async () => {
    const preview = await renderWithSyncScroll(false);
    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("50");
    });

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("");
    });
  });

  it("clears sync highlight when the editor pane is hidden", async () => {
    const preview = await renderWithSyncScroll(false);
    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();

    dispatchOutlineNavigate({ line: 50 });
    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("50");
    });

    act(() => {
      documentService.toggleEditorPane(active!.id);
    });

    await waitFor(() => {
      expect(preview.getAttribute("data-highlight-line")).toBe("");
    });
  });
});
