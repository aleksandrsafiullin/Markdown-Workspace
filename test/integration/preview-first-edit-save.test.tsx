import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { EditorView } from "@codemirror/view";
import userEvent from "@testing-library/user-event";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../src/app/providers/AppProviders";
import { DocumentService } from "../../src/application/documents/document-service";
import { useDocumentStore } from "../../src/application/documents/document-store";
import type { FileWatchService } from "../../src/application/watch/file-watch-service";
import {
  applyFormatViaActiveEditor,
  applyRedoViaActiveEditor,
  applyUndoViaActiveEditor,
  clearActiveEditorView,
  getActiveEditorView,
  setActiveEditorView,
} from "../../src/application/editor/editor-format-bridge";
import { getActiveDocument } from "../../src/domain/document/document-collection";
import { isDocumentSaveBlocked } from "../../src/domain/document/lifecycle";
import type {
  FileWatchReconciledBatch,
  FileWatchReconciledEvent,
} from "../../src/domain/watch/file-watch-reconcile";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../src/domain/diagnostics/link-diagnostics";
import type { ReadDocumentResult } from "../../src/domain/document/types";
import { DEFAULT_APP_SETTINGS_V1 } from "../../src/domain/settings/app-settings-v1";
import { MarkdownEditor } from "../../src/features/editor/MarkdownEditor";
import { FormattingToolbar } from "../../src/features/shell/FormattingToolbar";
import { COMMAND_IDS } from "../../src/application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../src/application/commands/command-registry";
import { ConflictPanel } from "../../src/features/conflict/ConflictPanel";
import { PreviewPane } from "../../src/features/preview/PreviewPane";
import { resetPreviewWorkerForTests } from "../../src/features/preview/usePreviewRender";
import { i18n, initI18n } from "../../src/infrastructure/localization/init-i18n";
import { FakeDialogPort } from "../../src/test/fakes/fake-dialog-port";
import { FakeDocumentIoPort } from "../../src/test/fakes/fake-document-io";
import { FakeSessionPort } from "../../src/test/fakes/fake-session-port";
import * as tauriRuntime from "../../src/infrastructure/tauri/is-tauri";

// This suite uses real parsing, preview input, CodeMirror transactions/history,
// and DocumentService. Persistence is a fake port, not native atomic-save proof.
const PATH = "/tmp/preview-integration.md";
// Match the bounded worker fallback when asynchronous rendering is under load.
const RENDER_WAIT_OPTIONS = { timeout: 5_000 };
const fixtureStoreCleanups: (() => void)[] = [];
const browserApiDescriptors = [
  [HTMLElement.prototype, "contentEditable"],
  [Range.prototype, "getClientRects"],
  [Range.prototype, "getBoundingClientRect"],
] as const;
const originalBrowserApis = browserApiDescriptors.map(([target, name]) => ({
  target,
  name,
  descriptor: Object.getOwnPropertyDescriptor(target, name),
}));
const SETTINGS = {
  ...DEFAULT_APP_SETTINGS_V1,
  preview: { ...DEFAULT_APP_SETTINGS_V1.preview, syncScroll: false },
};
const MIXED_SOURCE = [
  "---",
  "title: 'Exact YAML'",
  "---",
  "",
  "# Heading",
  "",
  "Prefix alpha [label][ref] and __bold__ with \\*literal\\* and $x^2$.",
  "",
  "- list first",
  "- list second",
  "",
  "| name | value |",
  "| --- | --- |",
  "| row | cell |",
  "",
  "```mermaid",
  "flowchart LR",
  "  A-->B",
  "```",
  "",
  "<details><summary>Details</summary><p>Raw HTML stays exact.</p></details>",
  "",
  '[ref]: https://example.com/keep?q=1 "Exact title"',
].join("\n");

function file(text: string, isReadOnly = false): ReadDocumentResult {
  return {
    text,
    encoding: "utf-8",
    lineEnding: "lf",
    hadFinalNewline: text.endsWith("\n"),
    fingerprint: {
      byteLength: new TextEncoder().encode(text).byteLength,
      modifiedAtMs: 1,
      contentHash: "initial-fingerprint",
    },
    canonicalPath: PATH,
    displayPath: "preview-integration.md",
    softSizeWarning: false,
    isReadOnly,
  };
}

async function setup(
  text: string,
  isReadOnly = false,
  explicitNew = false,
  withExternalWatch = false,
) {
  const io = new FakeDocumentIoPort();
  io.seed(PATH, file(text, isReadOnly));
  const save = vi.spyOn(io, "saveAtomic");
  const dialogs = new FakeDialogPort();
  let reconcileListener: ((batch: FileWatchReconciledBatch) => void) | null = null;
  const service = new DocumentService({
    io,
    dialogs,
    session: new FakeSessionPort(),
    testOnlyResolvePath: async (path) => path,
    ...(withExternalWatch
      ? {
          acknowledgeDiskContent: async () => undefined,
          fileWatch: {
            watchFiles: async () => ({
              subscriptionId: "sub-preview-integration",
              events: (async function* () {
                /* The test injects reconciled events through the real port. */
              })(),
            }),
            unwatch: async () => undefined,
            stopAll: async () => ({ stoppedCount: 0 }),
          } as unknown as FileWatchService,
          fileWatchReconcile: {
            subscribeReconciled: async (
              listener: (batch: FileWatchReconciledBatch) => void,
            ) => {
              reconcileListener = listener;
              return () => {
                reconcileListener = null;
              };
            },
          },
        }
      : {}),
  });
  if (withExternalWatch) service.startExternalChangeHandling();
  if (explicitNew) service.createUntitled();
  else await service.openPath(PATH);
  if (withExternalWatch) {
    // ConflictPanel uses the actual production Zustand store. Bind this isolated
    // fake-I/O service so its subscription and metadata transitions stay real.
    const originalStoreState = useDocumentStore.getState();
    useDocumentStore.setState({
      collection: service.getCollection(),
      service,
      applyMergedResolution: service.applyMergedResolution.bind(service),
      resolveConflictKeepLocal: service.resolveConflictKeepLocal.bind(service),
      resolveConflictAcceptDisk: service.resolveConflictAcceptDisk.bind(service),
      resolveConflictSaveElsewhere: service.resolveConflictSaveElsewhere.bind(service),
    });
    const unsubscribe = service.subscribe((collection) =>
      useDocumentStore.setState({ collection }),
    );
    fixtureStoreCleanups.push(() => {
      unsubscribe();
      useDocumentStore.setState(originalStoreState, true);
    });
    if (!explicitNew) await waitFor(() => expect(reconcileListener).not.toBeNull());
  }
  const rendering = render(documentTree(service));
  await waitFor(() => expect(getActiveEditorView()).not.toBeNull());
  const emitExternal = (event: FileWatchReconciledEvent) => {
    if (!reconcileListener) throw new Error("No active reconciled-event subscription");
    reconcileListener({ subscriptionId: event.subscriptionId, events: [event] });
  };
  const waitForWatching = () => waitFor(() => expect(reconcileListener).not.toBeNull());
  return { io, save, service, dialogs, rendering, emitExternal, waitForWatching };
}

function documentTree(service: DocumentService, previewSource?: string) {
  return (
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={SETTINGS}>
        <DocumentHarness
          service={service}
          {...(previewSource === undefined ? {} : { previewSource })}
        />
      </AppProviders>
    </I18nextProvider>
  );
}

function DocumentHarness({
  service,
  previewSource,
}: {
  readonly service: DocumentService;
  readonly previewSource?: string;
}) {
  const subscribe = useCallback(
    (notify: () => void) => service.subscribe(notify),
    [service],
  );
  const snapshot = useCallback(() => service.getCollection(), [service]);
  const collection = useSyncExternalStore(subscribe, snapshot);
  const active = getActiveDocument(collection);
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  const onViewReady = useCallback((view: EditorView) => {
    editorScrollRef.current = view.scrollDOM;
    setActiveEditorView(view);
  }, []);
  const onViewDestroyed = useCallback(() => {
    clearActiveEditorView();
    editorScrollRef.current = null;
  }, []);
  if (!active) return null;
  if (active.externalChange.kind === "conflict") {
    // Match ContentRegion: conflicting files unmount both editable panes and
    // mount the real conflict view, rather than leaving writable DOM behind.
    return (
      <ConflictPanel
        documentId={active.id}
        baseText={active.externalChange.baseText}
        localText={active.externalChange.localText}
        diskText={active.externalChange.diskText}
        diskFingerprint={active.externalChange.diskFingerprint}
      />
    );
  }
  return (
    <>
      <MarkdownEditor
        documentId={active.id}
        value={active.text}
        baseText={active.baseText}
        isDirty={active.isDirty}
        isReadOnly={active.isReadOnly}
        documentPath={active.location?.canonicalPath ?? null}
        layoutRestore={collection.layouts[active.id] ?? null}
        hidden={!active.editorVisible}
        onChange={(text) => service.applyChange(active.id, text)}
        onViewReady={onViewReady}
        onViewDestroyed={onViewDestroyed}
      />
      <PreviewPane
        documentId={active.id}
        markdown={previewSource ?? active.text}
        documentPath={active.location?.canonicalPath ?? null}
        editorLine={1}
        editorScrollRef={editorScrollRef}
        previewScrollRef={previewScrollRef}
        readOnly={active.isReadOnly}
        enabled={active.previewVisible}
        onRequestSource={() => {
          if (!active.editorVisible) service.toggleEditorPane(active.id);
        }}
      />
    </>
  );
}

async function blockContaining(text: string): Promise<HTMLElement> {
  let block: HTMLElement | undefined;
  await waitFor(() => {
    block = screen
      .getAllByRole("textbox", { name: "Edit rendered text" })
      .find((node) => node.textContent?.includes(text));
    expect(block).toBeDefined();
  }, RENDER_WAIT_OPTIONS);
  return block!;
}

function textNodeContaining(root: HTMLElement, text: string): Text {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.textContent?.includes(text)) return node as Text;
  }
  throw new Error(`No text node contains ${text}`);
}

function select(root: HTMLElement, node: Text, from: number, to = from): void {
  root.focus();
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.mouseUp(root);
}

/** jsdom does not perform native contenteditable mutation, so emulate that
 * mutation before dispatching the production input handler. */
function replaceText(
  root: HTMLElement,
  node: Text,
  from: number,
  to: number,
  insert: string,
  isComposing = false,
): void {
  select(root, node, from, to);
  node.replaceData(from, to - from, insert);
  select(root, node, from + insert.length);
  fireEvent.input(root, {
    inputType: "insertText",
    data: insert,
    isComposing,
  });
}

/** Emulate one native insertion using the current caret, without refocusing or
 * repairing a detached selection between keystrokes. */
function typeAtCurrentCaret(root: HTMLElement, character: string): void {
  const selection = window.getSelection();
  expect(document.activeElement).toBe(root);
  expect(selection?.isCollapsed).toBe(true);
  expect(selection?.anchorNode).toBeInstanceOf(Text);
  const text = selection!.anchorNode as Text;
  expect(root.contains(text)).toBe(true);
  const offset = selection!.anchorOffset;
  expect(fireEvent.keyDown(root, { key: character })).toBe(true);
  text.insertData(offset, character);
  selection!.collapse(text, offset + character.length);
  fireEvent.input(root, { inputType: "insertText", data: character });
  fireEvent.keyUp(root, { key: character });
}

function expectCaretAfterRenderedText(root: HTMLElement, prefix: string): void {
  expect(document.activeElement).toBe(root);
  const selection = window.getSelection();
  expect(selection?.isCollapsed).toBe(true);
  expect(selection?.rangeCount).toBe(1);
  expect(root.contains(selection?.anchorNode ?? null)).toBe(true);
  const beforeCaret = document.createRange();
  beforeCaret.selectNodeContents(root);
  beforeCaret.setEnd(selection!.anchorNode!, selection!.anchorOffset);
  expect(beforeCaret.toString()).toBe(prefix);
}

describe(
  "preview-first edit/save integration (browser/jsdom, fake I/O)",
  { timeout: 15_000 },
  () => {
    beforeEach(async () => {
      await initI18n("en");
      // jsdom lacks these browser APIs; geometry is not evidence in this suite.
      Object.defineProperty(HTMLElement.prototype, "contentEditable", {
        configurable: true,
        get(this: HTMLElement) {
          return this.getAttribute("contenteditable") ?? "inherit";
        },
        set(this: HTMLElement, value: string) {
          this.setAttribute("contenteditable", value);
        },
      });
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value: () => [],
      });
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(),
      });
    });

    afterEach(() => {
      cleanup();
      for (const restoreStore of fixtureStoreCleanups.splice(0).reverse()) {
        restoreStore();
      }
      clearActiveEditorView();
      resetPreviewWorkerForTests();
      window.getSelection()?.removeAllRanges();
      vi.restoreAllMocks();
      for (const { target, name, descriptor } of originalBrowserApis) {
        if (descriptor) Object.defineProperty(target, name, descriptor);
        else Reflect.deleteProperty(target, name);
      }
    });

    it("commits rendered input before immediate Save and reopens exact surrounding source", async () => {
      const { io, save, service } = await setup(MIXED_SOURCE);
      const id = service.getActiveDocument()!.id;
      expect(service.getActiveDocument()).toMatchObject({
        editorVisible: false,
        previewVisible: true,
      });
      const paragraph = await blockContaining("Prefix alpha");
      expect(paragraph.querySelectorAll(".preview-editing__atom")).toHaveLength(1);
      const text = textNodeContaining(paragraph, "Prefix alpha");
      const expected = MIXED_SOURCE.replace("Prefix alpha", "Prefix omega");
      let pendingSave: Promise<boolean> | undefined;
      act(() => {
        replaceText(paragraph, text, 7, 12, "omega");
        // Save starts in the same turn, before the debounced preview can render.
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(service.getActiveDocument()?.isDirty).toBe(true);
        pendingSave = service.saveDocument(id);
      });
      await act(async () => expect(await pendingSave).toBe(true));
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ text: expected, hadFinalNewline: false }),
      );
      expect((await io.read(PATH)).text).toBe(expected);
      expect(service.getActiveDocument()?.isDirty).toBe(false);
      act(() => service.closeDocument(id));
      expect(service.getActiveDocument()).toBeNull();
      await act(async () => void (await service.openPath(PATH)));
      expect(service.getActiveDocument()?.text).toBe(expected);
      expect(await blockContaining("Prefix omega")).toBeInTheDocument();
      // Real Mermaid/KaTeX rendering may contend with the parallel native build.
    }, 15_000);

    it("reverses bold during the DOM replacement before delayed selection restoration", async () => {
      const original = "Select target carefully.";
      const { service } = await setup(original);
      const paragraph = await blockContaining("Select target");
      let reversed = false;
      const observer = new MutationObserver(() => {
        if (!paragraph.querySelector("strong")) return;
        observer.disconnect();
        reversed = applyFormatViaActiveEditor("bold");
      });
      observer.observe(paragraph, { childList: true, subtree: true });
      try {
        act(() => {
          select(paragraph, textNodeContaining(paragraph, "target"), 7, 13);
          expect(applyFormatViaActiveEditor("bold")).toBe(true);
        });
        await waitFor(() => {
          expect(reversed).toBe(true);
          expect(service.getActiveDocument()?.text).toBe(original);
          expect(paragraph.querySelector("strong")).toBeNull();
          expect(window.getSelection()?.toString()).toBe("target");
        }, RENDER_WAIT_OPTIONS);
      } finally {
        observer.disconnect();
      }
    });

    it.each([
      "heading1",
      "blockquote",
      "taskList",
      "unorderedList",
      "orderedList",
    ] as const)(
      "starts an editable, reversible %s on an empty preview",
      async (action) => {
        const { service } = await setup("", false, true);
        const tail = screen.getByRole("textbox", { name: "Edit rendered text" });
        act(() => {
          tail.focus();
          fireEvent.mouseUp(tail);
          expect(applyFormatViaActiveEditor(action)).toBe(true);
        });
        expect(service.getActiveDocument()?.text).toContain("New paragraph");
        await waitFor(() => {
          expect(document.activeElement).not.toBe(tail);
          expect(window.getSelection()?.toString()).toBe("New paragraph");
        }, RENDER_WAIT_OPTIONS);
        act(() => expect(applyFormatViaActiveEditor(action)).toBe(true));
        expect(service.getActiveDocument()?.text).toBe("");
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
      },
    );

    it("toggles a selected word twice from the toolbar before and after rendering", async () => {
      const source = "Select target carefully.\n\nKeep __this__ intact.";
      const { service } = await setup(source);
      const paragraph = await blockContaining("Select target");
      const text = textNodeContaining(paragraph, "Select target");
      resetCommandRegistryForTests();
      fixtureStoreCleanups.push(resetCommandRegistryForTests);
      getCommandRegistry().register({
        id: COMMAND_IDS.FORMAT_BOLD,
        category: "format",
        label: "Bold",
        shortcuts: ["Mod+B"],
        enabled: true,
        handler: () => {
          applyFormatViaActiveEditor("bold");
        },
      });
      render(
        <I18nextProvider i18n={i18n}>
          <FormattingToolbar forceCollapsedGroups={[]} />
        </I18nextProvider>,
      );
      const button = screen.getByRole("button", { name: /Bold/ });
      const user = userEvent.setup();
      act(() => select(paragraph, text, 7, 13));
      for (const waitForRender of [false, true]) {
        await user.click(button);
        expect(service.getActiveDocument()?.text).toBe(
          source.replace("target", "**target**"),
        );
        if (waitForRender) {
          await waitFor(() => {
            expect(paragraph.querySelector("strong")).toHaveTextContent("target");
            expect(window.getSelection()?.toString()).toBe("target");
          }, RENDER_WAIT_OPTIONS);
        }
        await user.click(button);
        expect(service.getActiveDocument()?.text).toBe(source);
        expect(service.getActiveDocument()?.editorVisible).toBe(false);
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(window.getSelection()?.toString()).toBe("target");
      }
      await waitFor(
        () => expect(paragraph.querySelector("strong")).toBeNull(),
        RENDER_WAIT_OPTIONS,
      );
      act(() => expect(applyUndoViaActiveEditor()).toBe(true));
      expect(service.getActiveDocument()?.text).toBe(
        source.replace("target", "**target**"),
      );
    });

    it.each([
      ["italic", "em"],
      ["strikethrough", "del"],
      ["heading1", "h1"],
      ["orderedList", "ol"],
      ["unorderedList", "ul"],
      ["taskList", 'input[type="checkbox"]'],
      ["blockquote", "blockquote"],
      ["link", "a"],
      ["superscript", "sup"],
      ["subscript", "sub"],
      ["inlineCode", "code"],
      ["inlineMath", ".katex"],
      ["alertNote", ".markdown-alert"],
      ["fencedCode", "pre"],
      ["horizontalRule", "hr"],
      ["table", "table"],
    ] as const)(
      "keeps %s reversible after the rich view settles",
      async (action, selector) => {
        const source = "Target\n\nKeep this intact.";
        const { service } = await setup(source);
        const paragraph = await blockContaining("Target");
        act(() => {
          select(paragraph, textNodeContaining(paragraph, "Target"), 0, 6);
          expect(applyFormatViaActiveEditor(action)).toBe(true);
        });
        expect(service.getActiveDocument()?.text).not.toBe(source);
        const pane = screen.getByRole("region", { name: "Preview" });
        await waitFor(
          () => expect(pane.querySelector(selector)).toBeInTheDocument(),
          RENDER_WAIT_OPTIONS,
        );
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        act(() => expect(applyFormatViaActiveEditor(action)).toBe(true));
        expect(service.getActiveDocument()?.text).toBe(source);
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        await waitFor(() => {
          expect(pane.querySelector(selector)).toBeNull();
          expect(window.getSelection()?.toString()).toBe("Target");
          expect(document.activeElement).toHaveAttribute(
            "data-preview-editable",
            "true",
          );
        }, RENDER_WAIT_OPTIONS);
      },
    );

    it.each([true, false])(
      "never formats a stale or hidden selection when selecting a code block (prior paragraph: %s)",
      async (prior) => {
        const original = "Keep target text.\n\n```\nselected code\n```";
        const { service } = await setup(original);
        const paragraph = await blockContaining("Keep target");
        if (prior) {
          act(() => {
            select(paragraph, textNodeContaining(paragraph, "target"), 5, 11);
            paragraph.blur();
          });
        }
        const code = screen
          .getByRole("region", { name: "Preview" })
          .querySelector("pre code")!;
        expect(code).toBeInTheDocument();
        act(() => {
          const range = document.createRange();
          range.selectNodeContents(code);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
          fireEvent.mouseUp(code);
          expect(applyFormatViaActiveEditor("bold")).toBe(false);
          window.getSelection()?.removeAllRanges();
          expect(applyFormatViaActiveEditor("table")).toBe(false);
        });
        expect(service.getActiveDocument()?.text).toBe(original);
        expect(service.getActiveDocument()?.isDirty).toBe(false);
        expect(screen.getByRole("status")).toBeInTheDocument();
        act(() => {
          select(paragraph, textNodeContaining(paragraph, "target"), 5, 11);
          expect(applyFormatViaActiveEditor("bold")).toBe(true);
        });
        expect(service.getActiveDocument()?.text).toBe(
          original.replace("target", "**target**"),
        );
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
      },
    );

    it("can remove pre-existing inline code only when the entire atom is selected", async () => {
      const original = "Keep `code` intact.";
      const { service } = await setup(original);
      const paragraph = await blockContaining("Keep code");
      const code = textNodeContaining(paragraph, "code");
      act(() => {
        select(paragraph, code, 0, 3);
        expect(applyFormatViaActiveEditor("inlineCode")).toBe(false);
        expect(service.getActiveDocument()?.text).toBe(original);
        select(paragraph, code, 0, 4);
        expect(applyFormatViaActiveEditor("bold")).toBe(false);
        expect(applyFormatViaActiveEditor("inlineCode")).toBe(true);
      });
      expect(service.getActiveDocument()?.text).toBe("Keep code intact.");
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      await waitFor(() => {
        expect(paragraph.querySelector("code")).toBeNull();
        expect(window.getSelection()?.toString()).toBe("code");
      }, RENDER_WAIT_OPTIONS);
    });

    it("formats across a complete emphasis run while preserving its delimiters", async () => {
      const original = "Plain **strong** tail.";
      const { service } = await setup(original);
      const paragraph = await blockContaining("Plain strong");
      act(() => {
        paragraph.focus();
        const range = document.createRange();
        range.setStart(textNodeContaining(paragraph, "Plain"), 0);
        range.setEnd(textNodeContaining(paragraph, "strong"), 6);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        fireEvent.mouseUp(paragraph);
        expect(applyFormatViaActiveEditor("italic")).toBe(true);
      });
      expect(service.getActiveDocument()?.text).toBe("*Plain **strong*** tail.");
      await waitFor(() => {
        expect(paragraph.querySelector("em strong")).toHaveTextContent("strong");
        expect(window.getSelection()?.toString()).toBe("Plain strong");
      }, RENDER_WAIT_OPTIONS);
      act(() => expect(applyFormatViaActiveEditor("italic")).toBe(true));
      expect(service.getActiveDocument()?.text).toBe(original);
    });

    it("formats rendered selection after blur and retains one history across source visibility", async () => {
      const original = "Select target carefully.\n\nAnother untouched paragraph.";
      const { service } = await setup(original);
      const id = service.getActiveDocument()!.id;
      const view = getActiveEditorView();
      const paragraph = await blockContaining("Select target");
      const text = textNodeContaining(paragraph, "Select target");
      act(() => {
        select(paragraph, text, 7, 13);
        paragraph.blur();
        window.getSelection()?.removeAllRanges();
        expect(applyFormatViaActiveEditor("bold")).toBe(true);
      });
      const formatted = "Select **target** carefully.\n\nAnother untouched paragraph.";
      expect(service.getActiveDocument()?.text).toBe(formatted);
      await waitFor(
        () =>
          expect(
            screen
              .getAllByRole("textbox", { name: "Edit rendered text" })
              .find((node) => node.textContent?.includes("Select target"))
              ?.querySelector("strong"),
          ).toBeInTheDocument(),
        RENDER_WAIT_OPTIONS,
      );
      await waitFor(() => {
        const rendered = screen
          .getAllByRole("textbox", { name: "Edit rendered text" })
          .find((node) => node.textContent?.includes("Select target"));
        expect(document.activeElement).toBe(rendered);
        expect(window.getSelection()?.toString()).toBe("target");
      }, RENDER_WAIT_OPTIONS);
      act(() => service.toggleEditorPane(id));
      expect(getActiveEditorView()).toBe(view);
      act(() => expect(applyUndoViaActiveEditor()).toBe(true));
      expect(service.getActiveDocument()?.text).toBe(original);
      act(() => service.toggleEditorPane(id));
      expect(getActiveEditorView()).toBe(view);
      act(() => expect(applyRedoViaActiveEditor()).toBe(true));
      expect(service.getActiveDocument()?.text).toBe(formatted);
      await act(async () => expect(await service.saveDocument(id)).toBe(true));
      expect(service.getActiveDocument()?.baseText).toBe(formatted);
    });

    it("retains formatted dirty content and mounts a stable real-store conflict view on external change", async () => {
      const { io, save, service, emitExternal } = await setup(
        "first",
        false,
        false,
        true,
      );
      const id = service.getActiveDocument()!.id;
      const paragraph = await blockContaining("first");
      const initialText = textNodeContaining(paragraph, "first");
      act(() => select(paragraph, initialText, initialText.length));
      const user = userEvent.setup({ delay: 15 });
      await user.keyboard("{Meta>}b{/Meta}second");
      const saved = "first**second**";
      expect(service.getActiveDocument()?.text).toBe(saved);
      const baselineSave = service.saveDocument(id);
      await act(async () => expect(await baselineSave).toBe(true));
      expect((await io.read(PATH)).text).toBe(saved);
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
          "aria-busy",
          "false",
        );
        expect(paragraph.querySelector("strong")).toHaveTextContent("second");
      }, RENDER_WAIT_OPTIONS);

      // This deliberate new selection represents editing the settled formatted
      // paragraph; the delayed-caret regressions above cover no-click handoffs.
      const formattedText = textNodeContaining(paragraph, "second");
      act(() => select(paragraph, formattedText, formattedText.length));
      await user.keyboard(" unsaved");
      const local = "first**second unsaved**";
      expect(service.getActiveDocument()?.text).toBe(local);
      expect(getActiveEditorView()?.state.doc.toString()).toBe(local);
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
          "aria-busy",
          "false",
        );
        expect(paragraph.querySelector("strong")).toHaveTextContent("second unsaved");
      }, RENDER_WAIT_OPTIONS);
      expect(service.getActiveDocument()?.isDirty).toBe(true);
      expect(save).toHaveBeenCalledTimes(1);

      const external = "# Native external conflict\n\nExternal changed file.\n";
      const externalFile = {
        ...file(external),
        hadFinalNewline: true,
        fingerprint: {
          byteLength: new TextEncoder().encode(external).byteLength,
          modifiedAtMs: 10,
          contentHash: "formatted-dirty-external-change",
        },
      };
      io.seed(PATH, externalFile);
      act(() => {
        emitExternal({
          subscriptionId: "sub-preview-integration",
          path: PATH,
          outcome: "externalChange",
          fingerprint: externalFile.fingerprint,
          observedAtMs: 10,
          readStatus: "ok",
          sourceKinds: ["modified"],
          previousPath: null,
          candidatePath: null,
        });
      });
      await waitFor(() => {
        expect(service.getActiveDocument()?.externalChange).toMatchObject({
          kind: "conflict",
          baseText: saved,
          localText: local,
          diskText: external,
          diskFingerprint: externalFile.fingerprint,
        });
        expect(screen.getByTestId("conflict-panel")).toHaveFocus();
      }, RENDER_WAIT_OPTIONS);
      expect(useDocumentStore.getState().service).toBe(service);
      expect(useDocumentStore.getState().collection).toBe(service.getCollection());
      expect(screen.getByText(local)).toBeInTheDocument();
      expect(screen.getByText("External changed file.")).toBeInTheDocument();
      expect(service.getActiveDocument()?.text).toBe(local);
      expect(service.getActiveDocument()?.isDirty).toBe(true);
      expect(isDocumentSaveBlocked(service.getActiveDocument()!)).toBe(true);
      expect(getActiveEditorView()).toBeNull();
      expect(screen.queryByRole("region", { name: "Preview" })).toBeNull();
      expect(
        screen.queryAllByRole("textbox", { name: "Edit rendered text" }),
      ).toHaveLength(0);
      expect(document.querySelector(".cm-editor")).toBeNull();
      act(() => service.applyChange(id, "Unsafe replacement while conflicted"));
      expect(service.getActiveDocument()?.text).toBe(local);
      await act(async () => expect(await service.saveDocument(id)).toBe(false));
      expect(save).toHaveBeenCalledTimes(1);
      expect((await io.read(PATH)).text).toBe(external);
      expect(screen.getByTestId("conflict-panel")).toHaveFocus();
    });

    it("keeps composition text canonical without duplicate final input and preserves the caret after render", async () => {
      const { io, service } = await setup("Hello");
      const paragraph = await blockContaining("Hello");
      const text = textNodeContaining(paragraph, "Hello");
      act(() => {
        fireEvent.compositionStart(paragraph, { data: "" });
        replaceText(paragraph, text, 5, 5, "n", true);
        replaceText(paragraph, text, 5, 6, "你", true);
        fireEvent.compositionEnd(paragraph, { data: "你" });
        fireEvent.input(paragraph, { inputType: "insertText", data: "你" });
        expect(service.getActiveDocument()?.text).toBe("Hello你");
      });
      const selection = window.getSelection();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
          "aria-busy",
          "false",
        );
        expect(paragraph.isConnected).toBe(true);
        expect(selection?.anchorNode).toBe(text);
        expect(selection?.anchorOffset).toBe(6);
      }, RENDER_WAIT_OPTIONS);
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe("Hello你");
    });

    it.each([
      { lagPreview: false, context: "live preview" },
      { lagPreview: true, context: "one-revision-lagging preview props" },
    ])(
      "keeps every rapid character after a clean reload with $context",
      async ({ lagPreview }) => {
        const { io, save, service, rendering } = await setup("Before reload");
        const id = service.getActiveDocument()!.id;
        const initial = "External clean update.";
        const external = file(initial);
        io.seed(PATH, {
          ...external,
          fingerprint: {
            ...external.fingerprint,
            modifiedAtMs: 2,
            contentHash: "external-fingerprint",
          },
        });
        service.configureExternalReload({
          getCleanExternalChange: () => "auto-reload",
          acknowledgeDiskContent: async () => undefined,
        });
        // Exercise the actual clean-reload application flow; the disk is a fake port.
        await act(async () => void (await service.acceptExternalReload(id)));
        await waitFor(() => {
          expect(service.getActiveDocument()).toMatchObject({
            text: initial,
            baseText: initial,
            isDirty: false,
          });
          expect(getActiveEditorView()?.state.doc.toString()).toBe(initial);
        }, RENDER_WAIT_OPTIONS);
        const paragraph = await blockContaining(initial);
        const text = textNodeContaining(paragraph, initial);
        act(() => select(paragraph, text, initial.length));
        const characters = [..." Local unsaved."];
        let typed = "";
        let expected = initial;
        let pendingSave: Promise<boolean> | undefined;
        function assertCurrentCaret() {
          expect(paragraph.isConnected).toBe(true);
          expect(paragraph.textContent).toBe(initial + typed);
          expect(document.activeElement).toBe(paragraph);
          expect(window.getSelection()?.anchorNode).toBe(text);
          expect(window.getSelection()?.anchorOffset).toBe(
            initial.length + typed.length,
          );
          expect(service.getActiveDocument()?.text).toBe(expected);
          expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        }
        for (const [index, character] of characters.entries()) {
          const previous = expected;
          typed += character;
          // Typed punctuation must remain literal Markdown when saved.
          expected = initial + typed.replace(/\./g, "\\.");
          act(() => {
            typeAtCurrentCaret(paragraph, character);
            expect(service.getActiveDocument()?.text).toBe(expected);
            if (lagPreview) {
              // Real CM/service updates remain synchronous; deliberately deliver an
              // older React snapshot while native input owns the live editable DOM.
              rendering.rerender(documentTree(service, previous));
            }
            if (index === characters.length - 1) {
              pendingSave = service.saveDocument(id);
            }
          });
          assertCurrentCaret();
          if (index !== characters.length - 1) {
            await act(async () => {
              // Cross an actual worker/render refresh midway through the sequence.
              await new Promise((resolve) =>
                setTimeout(resolve, index === 6 ? 250 : 15),
              );
            });
            assertCurrentCaret();
          }
        }
        await act(async () => expect(await pendingSave).toBe(true));
        if (lagPreview) act(() => rendering.rerender(documentTree(service)));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
        });
        assertCurrentCaret();
        expect(expected).toBe(String.raw`External clean update. Local unsaved\.`);
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ text: expected }));
        expect((await io.read(PATH)).text).toBe(expected);
        expect(service.getActiveDocument()?.baseText).toBe(expected);
        expect(service.getActiveDocument()?.isDirty).toBe(false);
      },
    );

    it("uses plain-text paste, leaves HTML inert, and saves the literal text", async () => {
      const { io, service } = await setup("Start");
      const paragraph = await blockContaining("Start");
      const text = textNodeContaining(paragraph, "Start");
      act(() => {
        select(paragraph, text, text.length);
        fireEvent.paste(paragraph, {
          clipboardData: {
            getData: (type: string) =>
              type === "text/plain" ? "<b>literal</b>" : '<img src=x onerror="evil()">',
          },
        });
      });
      const expected = String.raw`Start\<b\>literal\<\/b\>`;
      expect(service.getActiveDocument()?.text).toBe(expected);
      expect(paragraph.querySelector("b,img,script")).toBeNull();
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe(expected);
    });

    it.each([
      { multiline: false, context: "single-line" },
      { multiline: true, context: "multiline" },
    ])(
      "saves an accepted $context paste across the rich-editing size limit before Source fallback",
      async ({ multiline }) => {
        const original = "Keep **format** unchanged.\n\nStart";
        const { io, save, service } = await setup(original);
        const paragraph = await blockContaining("Start");
        const text = textNodeContaining(paragraph, "Start");
        const largeText = "x".repeat(LARGE_FILE_CHAR_THRESHOLD + 1);
        const pasted = multiline ? `One\n${largeText}` : largeText;
        const expected = original + (multiline ? `One\n\n${largeText}` : largeText);
        let pendingSave: Promise<boolean> | undefined;
        act(() => {
          select(paragraph, text, text.length);
          fireEvent.paste(paragraph, {
            clipboardData: { getData: () => pasted },
          });
          expect(service.getActiveDocument()?.text).toBe(expected);
          expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
          pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        });
        await act(async () => expect(await pendingSave).toBe(true));
        expect(save).toHaveBeenCalledWith(expect.objectContaining({ text: expected }));
        expect((await io.read(PATH)).text).toBe(expected);
        await waitFor(() => {
          expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
            "aria-busy",
            "false",
          );
          expect(screen.getByRole("status")).toHaveTextContent(
            "Edit this large document in Source. Preview remains available.",
          );
          expect(
            screen.queryAllByRole("textbox", { name: "Edit rendered text" }),
          ).toHaveLength(0);
          expect(
            document.querySelector(".preview-document__body")?.textContent,
          ).toContain(largeText);
        }, RENDER_WAIT_OPTIONS);
        fireEvent.click(screen.getByRole("button", { name: "Open source" }));
        expect(service.getActiveDocument()?.editorVisible).toBe(true);
        expect(getActiveEditorView()?.state.readOnly).toBe(false);
        expect(service.getActiveDocument()?.text).toBe(expected);
      },
    );

    it.each([
      { marker: "**", tag: "strong", key: "b" },
      { marker: "*", tag: "em", key: "i" },
    ])(
      "refreshes $tag after rapid toggle, End and typing without losing the caret",
      async ({ marker, tag, key }) => {
        const { service, io } = await setup(marker + "Amber QA" + marker);
        const paragraph = await blockContaining("Amber QA");
        const text = textNodeContaining(paragraph, "Amber QA");
        act(() => {
          select(paragraph, text, 0, text.length);
          fireEvent.keyDown(paragraph, { key, ctrlKey: true });
          window.getSelection()!.collapse(text, text.length);
          fireEvent.keyUp(paragraph, { key: "End" });
          typeAtCurrentCaret(paragraph, "x");
          typeAtCurrentCaret(paragraph, "y");
        });
        expect(service.getActiveDocument()?.text).toBe("Amber QAxy");
        await act(async () => {
          expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(
            true,
          );
        });
        expect((await io.read(PATH)).text).toBe("Amber QAxy");
        await waitFor(() => {
          expect(paragraph.querySelector(tag)).toBeNull();
          expectCaretAfterRenderedText(paragraph, "Amber QAxy");
        }, RENDER_WAIT_OPTIONS);
        act(() => typeAtCurrentCaret(paragraph, "z"));
        expect(service.getActiveDocument()?.text).toBe("Amber QAxyz");
      },
    );

    it.each([false, true])(
      "formats the new paragraph during rapid keyboard navigation (undo: %s)",
      async (undo) => {
        const { service, io } = await setup("Amber QA\n\nBlue sky\n\nBlue sky");
        const amber = await blockContaining("Amber QA");
        const blue = await blockContaining("Blue sky");
        const initial = undo ? blue : amber;
        const destination = undo ? amber : blue;
        const first = textNodeContaining(initial, initial.textContent!);
        const second = textNodeContaining(destination, destination.textContent!);
        act(() => {
          if (undo) {
            select(initial, first, 0, first.length);
            fireEvent.keyDown(initial, { key: "b", ctrlKey: true });
          } else {
            select(initial, first, first.length);
            fireEvent.keyDown(initial, { key: "Backspace" });
            first.deleteData(first.length - 1, 1);
            fireEvent.input(initial, { inputType: "deleteContentBackward" });
          }
        });
        if (undo) {
          await waitFor(
            () => expect(blue.querySelector("strong")).toHaveTextContent("Blue sky"),
            RENDER_WAIT_OPTIONS,
          );
        }
        act(() => {
          if (undo) fireEvent.keyDown(initial, { key: "z", ctrlKey: true });
          destination.focus();
          window.getSelection()!.collapse(second, second.length);
          fireEvent.keyUp(destination, { key: "End" });
          window.getSelection()!.extend(second, 0);
          fireEvent.keyUp(destination, { key: "Home", shiftKey: true });
          fireEvent.keyDown(destination, { key: "b", ctrlKey: true });
        });
        const expected = undo
          ? "**Amber QA**\n\nBlue sky\n\nBlue sky"
          : "Amber Q\n\n**Blue sky**\n\nBlue sky";
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(document.querySelector(".preview-editing__message")).toBeNull();
        await act(async () => {
          expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(
            true,
          );
        });
        expect((await io.read(PATH)).text).toBe(expected);
        await waitFor(() => {
          expect(destination.querySelector("strong")).toHaveTextContent(
            undo ? "Amber QA" : "Blue sky",
          );
          expect(document.activeElement).toBe(destination);
        }, RENDER_WAIT_OPTIONS);
        expect(initial.querySelector("strong")).toBeNull();
      },
    );

    it("maps multiple rapid changes to the correct repeated paragraph and leaves a backward selection intact", async () => {
      const { service } = await setup("One\n\nSame\n\nSame");
      const first = await blockContaining("One");
      const [second, third] = screen
        .getAllByRole("textbox", { name: "Edit rendered text" })
        .slice(1);
      act(() => {
        const one = textNodeContaining(first, "One");
        select(first, one, 3);
        typeAtCurrentCaret(first, "x");
        const two = textNodeContaining(second!, "Same");
        select(second!, two, 4);
        typeAtCurrentCaret(second!, "y");
        const three = textNodeContaining(third!, "Same");
        select(third!, three, 0, 4);
        fireEvent.keyDown(third!, { key: "b", ctrlKey: true });
        window.getSelection()!.setBaseAndExtent(three, 3, three, 1);
        fireEvent.keyUp(third!, { key: "Home", shiftKey: true });
      });
      expect(service.getActiveDocument()?.text).toBe("Onex\n\nSamey\n\n**Same**");
      await waitFor(
        () => expect(third!.querySelector("strong")).toHaveTextContent("Same"),
        RENDER_WAIT_OPTIONS,
      );
      expect(window.getSelection()!.toString()).toBe("am");
      expect(window.getSelection()!.anchorOffset).toBe(3);
      expect(window.getSelection()!.focusOffset).toBe(1);
      expect(document.querySelector(".preview-editing__message")).toBeNull();
    });

    it.each([false, true])(
      "remaps a previously typed paragraph after a worker refresh (undo: %s)",
      async (undo) => {
        const { service } = await setup("One\n\nTwo");
        const a = await blockContaining("One");
        const b = await blockContaining("Two");
        act(() => {
          select(a, textNodeContaining(a, "One"), 3);
          typeAtCurrentCaret(a, "x");
        });
        await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
        await waitFor(
          () =>
            expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
              "aria-busy",
              "false",
            ),
          RENDER_WAIT_OPTIONS,
        );
        act(() => {
          if (undo) fireEvent.keyDown(a, { key: "z", ctrlKey: true });
          select(b, textNodeContaining(b, "Two"), 3);
          typeAtCurrentCaret(b, "y");
          if (!undo) {
            select(a, textNodeContaining(a, "Onex"), 0, 4);
            fireEvent.keyDown(a, { key: "b", ctrlKey: true });
          }
        });
        expect(service.getActiveDocument()?.text).toBe(
          undo ? "One\n\nTwoy" : "**Onex**\n\nTwoy",
        );
        expect(document.querySelector(".preview-editing__message")).toBeNull();
      },
    );

    it("defers a pending format repaint until composition ends even without a final input", async () => {
      const { service } = await setup("**Amber**");
      const root = await blockContaining("Amber");
      const text = textNodeContaining(root, "Amber");
      act(() => {
        select(root, text, 0, 5);
        fireEvent.keyDown(root, { key: "b", ctrlKey: true });
        window.getSelection()!.collapse(text, 5);
        fireEvent.keyUp(root, { key: "End" });
        fireEvent.compositionStart(root);
        typeAtCurrentCaret(root, "字");
      });
      await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
      await waitFor(
        () =>
          expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
            "aria-busy",
            "false",
          ),
        RENDER_WAIT_OPTIONS,
      );
      expect(root.querySelector("strong")).toContainElement(text.parentElement);
      expect(window.getSelection()?.anchorNode).toBe(text);
      fireEvent.compositionEnd(root);
      await waitFor(
        () => expect(root.querySelector("strong")).toBeNull(),
        RENDER_WAIT_OPTIONS,
      );
      expectCaretAfterRenderedText(root, "Amber字");
      expect(service.getActiveDocument()?.text).toBe("Amber字");
    });

    it("does not rebase a sibling onto an externally replaced revision after a preview edit", async () => {
      const { service } = await setup("One\n\nSame");
      const first = await blockContaining("One");
      const second = await blockContaining("Same");
      act(() => {
        select(first, textNodeContaining(first, "One"), 3);
        typeAtCurrentCaret(first, "x");
      });
      act(() =>
        service.applyChange(service.getActiveDocument()!.id, "External\n\nSame"),
      );
      act(() => {
        select(second, textNodeContaining(second, "Same"), 0, 4);
        fireEvent.keyDown(second, { key: "b", ctrlKey: true });
      });
      expect(service.getActiveDocument()?.text).toBe("External\n\nSame");
      expect(document.querySelector(".preview-editing__message")).toBeInTheDocument();
    });

    it("rejects stale rendered input after canonical source changes", async () => {
      const { service } = await setup("Original paragraph");
      const paragraph = await blockContaining("Original");
      const text = textNodeContaining(paragraph, "Original");
      act(() => select(paragraph, text, text.length));
      act(() =>
        service.applyChange(service.getActiveDocument()!.id, "External replacement"),
      );
      // The old worker result still exists until the 200 ms rendering delay.
      act(() => {
        text.appendData(" stale edit");
        fireEvent.input(paragraph, { inputType: "insertText", data: " stale edit" });
      });
      expect(service.getActiveDocument()?.text).toBe("External replacement");
      expect(await blockContaining("External replacement")).toBeInTheDocument();
    });

    it.each([
      {
        source: "## Heading\n\nUntouched tail",
        needle: "Heading",
        expected: "## HeadingX\n\nUntouched tail",
        tag: "H2",
      },
      {
        source: "- First\n- Untouched second",
        needle: "First",
        expected: "- FirstX\n- Untouched second",
        tag: "LI",
      },
      {
        source: "| A | B |\n| --- | --- |\n| Cell | Untouched |",
        needle: "Cell",
        expected: "| A | B |\n| --- | --- |\n| CellX | Untouched |",
        tag: "TD",
      },
    ])(
      "edits rendered $tag through the same immediate-save flow",
      async ({ source, needle, expected, tag }) => {
        const { io, service } = await setup(source);
        const block = await blockContaining(needle);
        expect(block.tagName).toBe(tag);
        const text = textNodeContaining(block, needle);
        let pendingSave: Promise<boolean> | undefined;
        act(() => {
          replaceText(block, text, text.length, text.length, "X");
          expect(service.getActiveDocument()?.text).toBe(expected);
          pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        });
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(expected);
      },
    );

    it("inserts a paragraph break without losing the suffix", async () => {
      const { io, service } = await setup("Alpha beta");
      const paragraph = await blockContaining("Alpha beta");
      const text = textNodeContaining(paragraph, "Alpha beta");
      act(() => {
        select(paragraph, text, 6);
        fireEvent.keyDown(paragraph, { key: "Enter" });
        expect(service.getActiveDocument()?.text).toBe("Alpha \n\nbeta");
      });
      expect(await blockContaining("beta")).toBeInTheDocument();
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe("Alpha \n\nbeta");
    });

    it("keeps rapid keyboard text after Enter focused and canonical before immediate Save", async () => {
      const { io, service } = await setup("first");
      const paragraph = await blockContaining("first");
      const text = textNodeContaining(paragraph, "first");
      act(() => select(paragraph, text, text.length));
      const user = userEvent.setup({ delay: 15 });
      // userEvent targets the actual focused element for every key. Do not wait for
      // a rendered paragraph or repair focus/selection after Enter.
      await user.keyboard("{Enter}second");
      expect(service.getActiveDocument()?.text).toBe("first\n\nsecond");
      expect(getActiveEditorView()?.state.doc.toString()).toBe("first\n\nsecond");
      expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
      expect(window.getSelection()?.isCollapsed).toBe(true);
      expect(window.getSelection()?.anchorNode?.textContent).toBe("second");
      expect(window.getSelection()?.anchorOffset).toBe(6);
      const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
      await act(async () => expect(await pendingSave).toBe(true));
      expect((await io.read(PATH)).text).toBe("first\n\nsecond");
    });

    it.each([
      {
        source: "first\n\nnext",
        expected: "first\n\nsecond\n\nnext",
        idleBeforeTyping: false,
        timing: "immediate",
        context: "between existing paragraphs",
      },
      {
        source: "first\n\nnext",
        expected: "first\n\nsecond\n\nnext",
        idleBeforeTyping: true,
        timing: "after 300 ms renderer idle",
        context: "between existing paragraphs",
      },
      {
        source: "first\n",
        expected: "first\n\nsecond\n",
        idleBeforeTyping: false,
        timing: "immediate",
        context: "before a preserved final newline",
      },
      {
        source: "first\n",
        expected: "first\n\nsecond\n",
        idleBeforeTyping: true,
        timing: "after 300 ms renderer idle",
        context: "before a preserved final newline",
      },
    ])(
      "keeps $timing Enter typing $context without moving surrounding source",
      async ({ source, expected, idleBeforeTyping }) => {
        const { io, save, service } = await setup(source);
        const hadFinalNewline = source.endsWith("\n");
        expect(service.getActiveDocument()?.hadFinalNewline).toBe(hadFinalNewline);
        const first = await blockContaining("first");
        const text = textNodeContaining(first, "first");
        act(() => select(first, text, text.length));
        const user = userEvent.setup({ delay: 15 });
        // Neither schedule may repair focus or caret after Return. The idle case
        // also exercises the still-empty provisional paragraph after worker commit.
        if (idleBeforeTyping) {
          await user.keyboard("{Enter}");
          const pendingOwner = document.activeElement;
          await waitFor(() => {
            expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
              "aria-busy",
              "false",
            );
          }, RENDER_WAIT_OPTIONS);
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 300));
          });
          expect(document.activeElement).toBe(pendingOwner);
          expect(pendingOwner).toHaveAttribute("data-preview-editable", "true");
          await user.keyboard("second");
        } else {
          await user.keyboard("{Enter}second");
        }
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
        expect(window.getSelection()?.isCollapsed).toBe(true);
        expect(window.getSelection()?.anchorNode?.textContent).toBe("second");
        expect(window.getSelection()?.anchorOffset).toBe(6);
        const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect(save).toHaveBeenCalledWith(
          expect.objectContaining({ text: expected, hadFinalNewline }),
        );
        expect(await io.read(PATH)).toMatchObject({ text: expected, hadFinalNewline });
        if (!hadFinalNewline) {
          expect((await blockContaining("next")).textContent).toBe("next");
        }
      },
    );

    it("keeps immediate keyboard text after Bold in the canonical formatted selection", async () => {
      const { io, service } = await setup("first");
      const paragraph = await blockContaining("first");
      const text = textNodeContaining(paragraph, "first");
      act(() => select(paragraph, text, text.length));
      const user = userEvent.setup({ delay: 15 });
      // The next native-style keys use the application's formatting handoff, with
      // no focus/selection repair and no wait for the async renderer.
      await user.keyboard("{Meta>}b{/Meta}second");
      const expected = "first**second**";
      expect(service.getActiveDocument()?.text).toBe(expected);
      expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
      expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
      expect(window.getSelection()?.isCollapsed).toBe(true);
      expect(window.getSelection()?.anchorNode?.textContent).toBe("second");
      expect(window.getSelection()?.anchorOffset).toBe(6);
      const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
      await act(async () => expect(await pendingSave).toBe(true));
      expect((await io.read(PATH)).text).toBe(expected);
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
          "aria-busy",
          "false",
        );
        expect(paragraph.querySelector("strong")).toHaveTextContent("second");
      }, RENDER_WAIT_OPTIONS);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      // The committed formatted tree must retain the real caret before the next
      // burst; no user click or selection repair may hide a late DOM replacement.
      expectCaretAfterRenderedText(paragraph, "firstsecond");
      await user.keyboard(" more");
      const continued = "first**second more**";
      expect(service.getActiveDocument()?.text).toBe(continued);
      const continuedSave = service.saveDocument(service.getActiveDocument()!.id);
      await act(async () => expect(await continuedSave).toBe(true));
      expect((await io.read(PATH)).text).toBe(continued);
    });

    it("keeps immediate keyboard text after list Enter in the new list item", async () => {
      const { io, service } = await setup("- first");
      const item = await blockContaining("first");
      const text = textNodeContaining(item, "first");
      act(() => select(item, text, text.length));
      const user = userEvent.setup({ delay: 15 });
      await user.keyboard("{Enter}second");
      const expected = "- first\n- second";
      expect(service.getActiveDocument()?.text).toBe(expected);
      expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
      expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
      expect(window.getSelection()?.isCollapsed).toBe(true);
      expect(window.getSelection()?.anchorNode?.textContent).toBe("second");
      expect(window.getSelection()?.anchorOffset).toBe(6);
      const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
      await act(async () => expect(await pendingSave).toBe(true));
      expect((await io.read(PATH)).text).toBe(expected);
    });

    it.each([
      {
        command: "{Meta>}z{/Meta}",
        expected: "firstsecond",
        beforeTyping: "first",
        history: "Undo",
      },
      {
        command: "{Meta>}z{/Meta}{Meta>}{Shift>}z{/Shift}{/Meta}",
        // CM history restores its canonical caret after the closing delimiters.
        expected: "first**bold**second",
        beforeTyping: "first**bold**",
        history: "Redo",
      },
    ])(
      "keeps immediate keyboard text after pending-format $history canonical",
      async ({ command, expected, beforeTyping }) => {
        const { io, service } = await setup("first");
        const paragraph = await blockContaining("first");
        const text = textNodeContaining(paragraph, "first");
        act(() => select(paragraph, text, text.length));
        const user = userEvent.setup({ delay: 5 });
        await user.keyboard("{Meta>}b{/Meta}");
        expect(service.getActiveDocument()?.text).toBe("first**bold**");
        await user.keyboard(command);
        expect(service.getActiveDocument()?.text).toBe(beforeTyping);
        expect(getActiveEditorView()?.state.selection.main).toMatchObject({
          from: beforeTyping.length,
          to: beforeTyping.length,
        });
        const owner = document.activeElement;
        const selection = window.getSelection();
        const handoff = {
          owner: owner?.tagName,
          tail: owner?.getAttribute("data-preview-tail"),
          renderedText: owner?.textContent,
          anchorText: selection?.anchorNode?.textContent,
          anchorOffset: selection?.anchorOffset,
          selectedText: selection?.toString(),
        };
        await user.keyboard("second");
        expect(service.getActiveDocument()?.text, JSON.stringify(handoff)).toBe(
          expected,
        );
        expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        expect(getActiveEditorView()?.state.selection.main.head).toBe(expected.length);
        expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
        expect(window.getSelection()?.isCollapsed).toBe(true);
        const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(expected);
        await waitFor(() => {
          expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
            "aria-busy",
            "false",
          );
          expect(paragraph.textContent).toBe(expected.split("**").join(""));
          if (beforeTyping.includes("**")) {
            expect(paragraph.querySelector("strong")).toHaveTextContent("bold");
          }
        }, RENDER_WAIT_OPTIONS);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 300));
        });
        expectCaretAfterRenderedText(paragraph, expected.split("**").join(""));
        await user.keyboard(" more");
        const continued = `${expected} more`;
        expect(service.getActiveDocument()?.text).toBe(continued);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(continued);
        const continuedSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await continuedSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(continued);
      },
    );

    it.each([
      { attemptStaleInput: true, context: "after refusing an immediate stale input" },
      { attemptStaleInput: false, context: "without any intervening input" },
    ])(
      "starts fresh mappings after pending external source renders $context",
      async ({ attemptStaleInput }) => {
        const { io, service } = await setup("first");
        const paragraph = await blockContaining("first");
        const text = textNodeContaining(paragraph, "first");
        act(() => select(paragraph, text, text.length));
        const user = userEvent.setup({ delay: 5 });
        await user.keyboard("{Enter}");
        expect(service.getActiveDocument()?.text).toBe("first\n\n");
        const external = "firstabcd";
        act(() => service.applyChange(service.getActiveDocument()!.id, external));
        // The second variant leaves the old pending token untouched until the
        // external render; a rejected input must not accidentally clear it first.
        if (attemptStaleInput) await user.keyboard("unsafe");
        expect(service.getActiveDocument()?.text).toBe(external);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(external);
        const fresh = await blockContaining(external);
        await waitFor(
          () => expect(fresh.textContent).toBe(external),
          RENDER_WAIT_OPTIONS,
        );
        const freshText = textNodeContaining(fresh, external);
        // A new click may activate the fresh tree, but cannot revive old pending
        // domStart/source positions belonging to the discarded paragraph break.
        act(() => select(fresh, freshText, freshText.length));
        await user.keyboard("x");
        expect(service.getActiveDocument()?.text).toBe("firstabcdx");
        expect(getActiveEditorView()?.state.doc.toString()).toBe("firstabcdx");
        expect(window.getSelection()?.anchorNode).toBe(freshText);
        expect(window.getSelection()?.anchorOffset).toBe(10);
        const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe("firstabcdx");
      },
    );

    it("retains a composing native owner across render refresh during a pending Enter handoff", async () => {
      const { io, service } = await setup("first");
      const paragraph = await blockContaining("first");
      act(() => {
        const text = textNodeContaining(paragraph, "first");
        select(paragraph, text, text.length);
      });
      await userEvent.setup({ delay: 5 }).keyboard("{Enter}");
      expect(document.activeElement).toBe(paragraph);
      const selection = window.getSelection()!;
      expect(selection.anchorNode).toBeInstanceOf(Text);
      const composingText = selection.anchorNode as Text;
      expect(composingText.textContent).toBe("");
      act(() => {
        fireEvent.compositionStart(paragraph, { data: "" });
        composingText.insertData(selection.anchorOffset, "n");
        selection.collapse(composingText, 1);
        fireEvent.input(paragraph, {
          inputType: "insertCompositionText",
          data: "n",
          isComposing: true,
        });
        expect(service.getActiveDocument()?.text).toBe("first\n\nn");
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
      expect(document.activeElement).toBe(paragraph);
      expect(composingText.isConnected).toBe(true);
      expect(selection.anchorNode).toBe(composingText);
      expect(selection.anchorOffset).toBe(1);
      let pendingSave: Promise<boolean> | undefined;
      act(() => {
        composingText.replaceData(0, 1, "你");
        selection.collapse(composingText, 1);
        fireEvent.input(paragraph, {
          inputType: "insertCompositionText",
          data: "你",
          isComposing: true,
        });
        fireEvent.compositionEnd(paragraph, { data: "你" });
        fireEvent.input(paragraph, { inputType: "insertText", data: "你" });
        expect(service.getActiveDocument()?.text).toBe("first\n\n你");
        expect(getActiveEditorView()?.state.doc.toString()).toBe("first\n\n你");
        pendingSave = service.saveDocument(service.getActiveDocument()!.id);
      });
      await act(async () => expect(await pendingSave).toBe(true));
      expect((await io.read(PATH)).text).toBe("first\n\n你");
    });

    it("keeps immediate keyboard text after a multiline paste at the pasted paragraph caret", async () => {
      const { io, service } = await setup("first");
      const paragraph = await blockContaining("first");
      const text = textNodeContaining(paragraph, "first");
      act(() => {
        select(paragraph, text, text.length);
        fireEvent.paste(paragraph, {
          clipboardData: { getData: () => "One\nTwo" },
        });
      });
      const user = userEvent.setup({ delay: 5 });
      await user.keyboard("after");
      const expected = "firstOne\n\nTwoafter";
      expect(service.getActiveDocument()?.text).toBe(expected);
      expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
      expect(document.activeElement).toHaveAttribute("data-preview-editable", "true");
      expect(window.getSelection()?.anchorNode?.textContent).toBe("Twoafter");
      expect(window.getSelection()?.anchorOffset).toBe(8);
      const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
      await act(async () => expect(await pendingSave).toBe(true));
      expect((await io.read(PATH)).text).toBe(expected);
    });

    it("continues writing in the empty end paragraph created by Enter", async () => {
      const { io, service } = await setup("End");
      const paragraph = await blockContaining("End");
      const text = textNodeContaining(paragraph, "End");
      act(() => {
        select(paragraph, text, text.length);
        fireEvent.keyDown(paragraph, { key: "Enter" });
      });
      expect(service.getActiveDocument()?.text).toBe("End\n\n");
      let tail: HTMLElement | null = null;
      await waitFor(() => {
        tail = document.querySelector<HTMLElement>("[data-preview-tail=true]");
        expect(tail).not.toBeNull();
        expect(document.activeElement).toBe(tail);
      }, RENDER_WAIT_OPTIONS);
      act(() => {
        fireEvent.paste(tail!, {
          clipboardData: { getData: () => "Next" },
        });
        expect(service.getActiveDocument()?.text).toBe("End\n\nNext");
      });
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe("End\n\nNext");
    });

    it("writes explicit New and saves without persisting the localized placeholder", async () => {
      const { io, service, dialogs } = await setup("", false, true);
      expect(service.getActiveDocument()?.location).toBeNull();
      const tail = document.querySelector<HTMLElement>("[data-preview-tail=true]")!;
      expect(tail).toHaveAttribute("data-placeholder", "Start writing");
      act(() => {
        tail.focus();
        const range = document.createRange();
        range.selectNodeContents(tail);
        range.collapse(true);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        fireEvent.paste(tail, {
          clipboardData: { getData: () => "New document" },
        });
        expect(service.getActiveDocument()?.text).toBe("New document");
      });
      dialogs.setSaveResult(PATH);
      // Exercise the fake native-dialog Save As branch; no real native I/O runs.
      vi.spyOn(tauriRuntime, "isTauri").mockReturnValue(true);
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe("New document");
    });

    it.each([
      { nativeRangeLost: false, context: "ordinary empty click" },
      { nativeRangeLost: true, context: "native empty click with no caret range" },
    ])(
      "writes explicit New after $context and saves each typed prefix without caret repair",
      async ({ nativeRangeLost }) => {
        const { io, save, service, dialogs } = await setup("", false, true);
        const id = service.getActiveDocument()!.id;
        expect(service.getActiveDocument()).toMatchObject({
          text: "",
          location: null,
          editorVisible: false,
          previewVisible: true,
        });
        expect(getActiveEditorView()?.state.doc.toString()).toBe("");
        const tail = document.querySelector<HTMLElement>("[data-preview-tail=true]")!;
        expect(tail).toHaveAttribute("data-placeholder", "Start writing");
        expect(tail).toHaveAttribute("data-preview-empty");
        expect(tail.querySelector("[data-preview-caret-filler]")?.tagName).toBe("BR");
        expect(tail.textContent).toBe("");
        const user = userEvent.setup({ delay: 15 });
        // A normal empty-surface click must establish the native editing target.
        // Do not focus it or manufacture a Range before any of the typed keys.
        await user.click(tail);
        expect(document.activeElement).toBe(tail);
        if (nativeRangeLost) {
          // WK inspection found a focused empty p><span> with rangeCount=0.
          // Invalidate userEvent's range; the application must establish its own
          // trusted empty caret when the pointer activation completes.
          act(() => {
            window.getSelection()?.removeAllRanges();
            fireEvent.mouseUp(tail);
          });
          expect(window.getSelection()?.rangeCount).toBe(1);
          expectCaretAfterRenderedText(tail, "");
          expect(service.getActiveDocument()?.text).toBe("");
        }
        const expected = "Новый текст";
        let prefix = "";
        for (const character of expected) {
          await user.keyboard(character);
          prefix += character;
          expect(service.getActiveDocument()?.text).toBe(prefix);
          expect(getActiveEditorView()?.state.doc.toString()).toBe(prefix);
          expect(tail.querySelector("span")?.textContent).toBe(prefix);
          expect(tail).not.toHaveAttribute("data-preview-empty");
          expect(tail.querySelector("[data-preview-caret-filler]")).toBeNull();
          expect(document.activeElement).toBe(tail);
          expect(window.getSelection()?.isCollapsed).toBe(true);
          expectCaretAfterRenderedText(tail, prefix);
        }
        expect(
          screen.queryByText(
            "Select text within a single paragraph, heading, list item or table cell. Nothing was changed.",
          ),
        ).toBeNull();
        expect(service.getActiveDocument()?.isDirty).toBe(true);
        const savedPath = "/tmp/preview-new-click.md";
        dialogs.setSaveResult(savedPath);
        // This is the fake native-dialog Save As branch, not native persistence.
        vi.spyOn(tauriRuntime, "isTauri").mockReturnValue(true);
        const pendingSave = service.saveDocumentAs(id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect(save).toHaveBeenCalledWith(
          expect.objectContaining({ path: savedPath, text: expected }),
        );
        expect((await io.read(savedPath)).text).toBe(expected);
        expect(service.getActiveDocument()).toMatchObject({
          text: expected,
          baseText: expected,
          isDirty: false,
          location: { canonicalPath: savedPath },
        });
        expect((await io.read(savedPath)).text).not.toContain("Start writing");
      },
    );

    it.each([
      { typing: "", word: "Новый", context: "without subsequent input" },
      { typing: "Жирный", word: "Жирный", context: "with immediate typing" },
    ])(
      "renders keyboard Bold in a newly typed document $context without requiring blur",
      async ({ typing, word }) => {
        const { io, service, dialogs } = await setup("", false, true);
        const tail = document.querySelector<HTMLElement>("[data-preview-tail=true]")!;
        const user = userEvent.setup({ delay: 15 });
        await user.click(tail);
        await user.keyboard("Новый текст");
        expect(service.getActiveDocument()?.text).toBe("Новый текст");
        act(() => {
          const range = document.createRange();
          const walker = document.createTreeWalker(tail, NodeFilter.SHOW_TEXT);
          let text = walker.nextNode() as Text;
          range.setStart(text, 0);
          let left = 5;
          while (left > text.length) {
            left -= text.length;
            text = walker.nextNode() as Text;
          }
          range.setEnd(text, left);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
          fireEvent.mouseUp(tail);
        });
        expect(window.getSelection()?.toString()).toBe("Новый");
        await user.keyboard(`{Meta>}b{/Meta}${typing}`);
        const expected = `**${word}** текст`;
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        dialogs.setSaveResult(PATH);
        vi.spyOn(tauriRuntime, "isTauri").mockReturnValue(true);
        const pendingSave = service.saveDocumentAs(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(expected);
        await waitFor(() => {
          expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
            "aria-busy",
            "false",
          );
          expect(
            document.querySelector("[data-preview-editable] strong"),
          ).toHaveTextContent(word);
        }, RENDER_WAIT_OPTIONS);
      },
    );

    it.each([
      { pauseMs: 0, context: "without waiting for the renderer" },
      { pauseMs: 300, context: "after the renderer settles" },
    ])(
      "keeps rapid bold replacement and reauthorizes a plain-suffix click $context",
      async ({ pauseMs }) => {
        const { io, service } = await setup("**Новый** текст");
        const paragraph = await blockContaining("Новый текст");
        const bold = textNodeContaining(paragraph, "Новый");
        act(() => select(paragraph, bold, 0, bold.length));
        const user = userEvent.setup({ delay: 5 });
        await user.keyboard("Жирный");
        const replaced = "**Жирный** текст";
        expect(service.getActiveDocument()?.text).toBe(replaced);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(replaced);
        if (pauseMs) {
          await act(async () => new Promise((resolve) => setTimeout(resolve, pauseMs)));
          await waitFor(() => {
            expect(screen.getByRole("region", { name: "Preview" })).toHaveAttribute(
              "aria-busy",
              "false",
            );
            expect(paragraph.querySelector("strong")).toHaveTextContent("Жирный");
          }, RENDER_WAIT_OPTIONS);
        }

        // This is a genuine new pointer selection in a different parser token.
        // The temporary before-delimiter mapping must yield to the fresh full block.
        const suffix = textNodeContaining(paragraph, " текст");
        act(() => select(paragraph, suffix, suffix.length));
        await user.keyboard(" ещё");
        const expected = "**Жирный** текст ещё";
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        expect(
          screen.queryByText(
            "Select text within a single paragraph, heading, list item or table cell. Nothing was changed.",
          ),
        ).toBeNull();
        const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(expected);
        expect(paragraph.querySelector("strong")).toHaveTextContent("Жирный");
        expect(paragraph.querySelector("strong")).not.toHaveTextContent("ещё");
      },
    );

    it.each([
      { pauseMs: 0, context: "before the renderer catches up" },
      { pauseMs: 300, context: "after the renderer settles" },
    ])(
      "reauthorizes an intentional ArrowRight from a replaced bold word into plain text $context",
      async ({ pauseMs }) => {
        const { io, service } = await setup("**Новый** текст");
        const paragraph = await blockContaining("Новый текст");
        const bold = textNodeContaining(paragraph, "Новый");
        act(() => select(paragraph, bold, 0, bold.length));
        const user = userEvent.setup({ delay: 5 });
        await user.keyboard("Жирный");
        expect(service.getActiveDocument()?.text).toBe("**Жирный** текст");
        if (pauseMs)
          await act(async () => new Promise((resolve) => setTimeout(resolve, pauseMs)));
        // Native caret movement must reclaim the complete source-backed block;
        // no pointer, manual Range, focus repair, or render wait follows it.
        await user.keyboard("{ArrowRight}плюс ");
        const expected = "**Жирный** плюс текст";
        expect(service.getActiveDocument()?.text).toBe(expected);
        expect(getActiveEditorView()?.state.doc.toString()).toBe(expected);
        expect(
          screen.queryByText(
            "Select text within a single paragraph, heading, list item or table cell. Nothing was changed.",
          ),
        ).toBeNull();
        const pendingSave = service.saveDocument(service.getActiveDocument()!.id);
        await act(async () => expect(await pendingSave).toBe(true));
        expect((await io.read(PATH)).text).toBe(expected);
        await waitFor(() => {
          expect(paragraph.querySelector("strong")).toHaveTextContent("Жирный");
          expect(paragraph.querySelector("strong")).not.toHaveTextContent("плюс");
          expect(paragraph.textContent).toBe("Жирный плюс текст");
        }, RENDER_WAIT_OPTIONS);
      },
    );

    it("renders clean external content after saving a newly typed synthetic document", async () => {
      const { io, service, dialogs, emitExternal, waitForWatching } = await setup(
        "",
        false,
        true,
        true,
      );
      const tail = document.querySelector<HTMLElement>("[data-preview-tail=true]")!;
      const user = userEvent.setup({ delay: 15 });
      await user.click(tail);
      await user.keyboard("Новый текст");
      expect(service.getActiveDocument()?.text).toBe("Новый текст");
      dialogs.setSaveResult(PATH);
      vi.spyOn(tauriRuntime, "isTauri").mockReturnValue(true);
      const pendingSave = service.saveDocumentAs(service.getActiveDocument()!.id);
      await act(async () => expect(await pendingSave).toBe(true));
      expect(service.getActiveDocument()).toMatchObject({
        text: "Новый текст",
        baseText: "Новый текст",
        isDirty: false,
        location: { canonicalPath: PATH },
      });
      expect((await io.read(PATH)).text).toBe("Новый текст");

      await waitForWatching();

      const external = "External saved New update";
      const externalFile = {
        ...file(external),
        fingerprint: {
          byteLength: new TextEncoder().encode(external).byteLength,
          modifiedAtMs: 100,
          contentHash: "new-save-clean-external",
        },
      };
      io.seed(PATH, externalFile);
      act(() =>
        emitExternal({
          subscriptionId: "sub-preview-integration",
          path: PATH,
          outcome: "externalChange",
          fingerprint: externalFile.fingerprint,
          observedAtMs: 100,
          readStatus: "ok",
          sourceKinds: ["modified"],
          previousPath: null,
          candidatePath: null,
        }),
      );
      await waitFor(() => {
        expect(service.getActiveDocument()).toMatchObject({
          text: external,
          baseText: external,
          isDirty: false,
        });
        expect(getActiveEditorView()?.state.doc.toString()).toBe(external);
      }, RENDER_WAIT_OPTIONS);
      const rendered = await blockContaining(external);
      expect(rendered).not.toHaveAttribute("data-preview-tail");
      expect(rendered.textContent).toBe(external);
      expect((await io.read(PATH)).text).toBe(external);
    });

    it("renders source-authored text after clearing and leaving an empty New tail", async () => {
      const { service } = await setup("", false, true);
      const tail = document.querySelector<HTMLElement>("[data-preview-tail=true]")!;
      const user = userEvent.setup({ delay: 15 });
      await user.click(tail);
      await user.keyboard("Новый");
      act(() => {
        const range = document.createRange();
        range.selectNodeContents(tail.querySelector("span")!);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        fireEvent.mouseUp(tail);
      });
      await user.keyboard("{Backspace}");
      expect(service.getActiveDocument()?.text).toBe("");
      act(() => service.toggleEditorPane(service.getActiveDocument()!.id));
      const view = getActiveEditorView()!;
      await user.click(view.contentDOM);
      act(() =>
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: "Source paragraph" },
        }),
      );
      expect(service.getActiveDocument()?.text).toBe("Source paragraph");
      const rendered = await blockContaining("Source paragraph");
      expect(rendered).not.toHaveAttribute("data-preview-tail");
    });

    it("pastes multiple plain-text lines as paragraphs and preserves existing suffix", async () => {
      const { io, service } = await setup("Before after");
      const paragraph = await blockContaining("Before after");
      const text = textNodeContaining(paragraph, "Before after");
      act(() => {
        select(paragraph, text, 7);
        fireEvent.paste(paragraph, {
          clipboardData: {
            getData: (type: string) => (type === "text/plain" ? "One\r\nTwo" : ""),
          },
        });
        expect(service.getActiveDocument()?.text).toBe("Before One\n\nTwoafter");
      });
      await act(async () =>
        expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(true),
      );
      expect((await io.read(PATH)).text).toBe("Before One\n\nTwoafter");
    });

    it.each([
      {
        source: "> Before after",
        expected: "> Before One\n> Twoafter",
        context: "blockquote",
      },
      {
        source: "- Outer\n  - Before after",
        expected: "- Outer\n  - Before One\n  - Twoafter",
        context: "nested list",
      },
    ])(
      "preserves $context prefixes on multiline paste",
      async ({ source, expected }) => {
        const { io, service } = await setup(source);
        const paragraph = await blockContaining("Before after");
        const text = textNodeContaining(paragraph, "Before after");
        act(() => {
          select(paragraph, text, 7);
          fireEvent.paste(paragraph, {
            clipboardData: {
              getData: (type: string) => (type === "text/plain" ? "One\nTwo" : ""),
            },
          });
          expect(service.getActiveDocument()?.text).toBe(expected);
        });
        await act(async () =>
          expect(await service.saveDocument(service.getActiveDocument()!.id)).toBe(
            true,
          ),
        );
        expect((await io.read(PATH)).text).toBe(expected);
      },
    );

    it("keeps Enter inside a nested list at the same nesting depth", async () => {
      const { service } = await setup("- Outer\n  - Inner tail");
      const item = await blockContaining("Inner tail");
      const text = textNodeContaining(item, "Inner tail");
      act(() => {
        select(item, text, 5);
        fireEvent.keyDown(item, { key: "Enter" });
      });
      expect(service.getActiveDocument()?.text).toBe("- Outer\n  - Inner\n  -  tail");
    });

    it("refuses a cross-block delete visibly and offers the source pane", async () => {
      const original = "First paragraph\n\nSecond paragraph";
      const { service } = await setup(original);
      const first = await blockContaining("First");
      const second = await blockContaining("Second");
      const firstText = textNodeContaining(first, "First");
      const secondText = textNodeContaining(second, "Second");
      act(() => {
        first.focus();
        const range = document.createRange();
        range.setStart(firstText, 5);
        range.setEnd(secondText, 6);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        expect(fireEvent.keyDown(first, { key: "Delete" })).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe(original);
      expect(screen.getByRole("status")).toHaveTextContent(
        "Select text within a single paragraph, heading, list item or table cell. Nothing was changed.",
      );
      fireEvent.click(screen.getByRole("button", { name: "Open source" }));
      expect(service.getActiveDocument()?.editorVisible).toBe(true);
    });

    it("refuses a deletion across inline tokens without flattening the rendered formatting", async () => {
      const original = "Safe **bold** tail";
      const { service } = await setup(original);
      const paragraph = await blockContaining("Safe bold");
      const plain = textNodeContaining(paragraph, "Safe");
      const bold = textNodeContaining(paragraph, "bold");
      const before = paragraph.innerHTML;
      act(() => {
        paragraph.focus();
        const range = document.createRange();
        range.setStart(plain, 0);
        range.setEnd(bold, 2);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        expect(fireEvent.keyDown(paragraph, { key: "Delete" })).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe(original);
      expect(paragraph.innerHTML).toBe(before);
      expect(screen.getByRole("status")).toBeInTheDocument();
    });

    it("refuses mixed link/prose formatting without corrupting the link delimiters", async () => {
      const original = "Read [label](https://example.com) tail.";
      const { service } = await setup(original);
      const paragraph = await blockContaining("Read label");
      const label = textNodeContaining(paragraph, "label");
      const tail = textNodeContaining(paragraph, " tail.");
      const before = paragraph.innerHTML;
      act(() => {
        paragraph.focus();
        const range = document.createRange();
        range.setStart(label, 0);
        range.setEnd(tail, 5);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        fireEvent.mouseUp(paragraph);
        expect(applyFormatViaActiveEditor("italic")).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe(original);
      expect(paragraph.innerHTML).toBe(before);
      expect(screen.getByRole("status")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open source" }));
      expect(service.getActiveDocument()?.editorVisible).toBe(true);
    });

    it("refuses structural formatting in a table cell without rewriting the row", async () => {
      const original = "| A | B |\n| --- | --- |\n| Alpha | Beta |";
      const { service } = await setup(original);
      const cell = await blockContaining("Alpha");
      const text = textNodeContaining(cell, "Alpha");
      const before = cell.closest("table")!.innerHTML;
      act(() => {
        select(cell, text, 0, text.length);
        expect(applyFormatViaActiveEditor("heading1")).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe(original);
      expect(cell.closest("table")!.innerHTML).toBe(before);
      expect(screen.getByRole("status")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open source" }));
      expect(service.getActiveDocument()?.editorVisible).toBe(true);
    });

    it("retains canonical undo and redo after hiding the preview", async () => {
      const original = "Undo this";
      const { service } = await setup(original);
      const id = service.getActiveDocument()!.id;
      const view = getActiveEditorView();
      const paragraph = await blockContaining("Undo this");
      const text = textNodeContaining(paragraph, "Undo this");
      act(() => {
        replaceText(paragraph, text, text.length, text.length, "X");
        service.toggleEditorPane(id);
        service.togglePreviewPane(id);
      });
      expect(service.getActiveDocument()).toMatchObject({
        text: "Undo thisX",
        editorVisible: true,
        previewVisible: false,
      });
      expect(getActiveEditorView()).toBe(view);
      act(() => expect(applyUndoViaActiveEditor()).toBe(true));
      expect(service.getActiveDocument()?.text).toBe(original);
      act(() => expect(applyRedoViaActiveEditor()).toBe(true));
      expect(service.getActiveDocument()?.text).toBe("Undo thisX");
    });

    it("prevents table-cell boundary deletion and Enter from changing adjacent cells", async () => {
      const original = "| A | B |\n| --- | --- |\n| Alpha | Beta |";
      const { service } = await setup(original);
      const cell = await blockContaining("Alpha");
      const text = textNodeContaining(cell, "Alpha");
      act(() => {
        select(cell, text, 0);
        expect(fireEvent.keyDown(cell, { key: "Backspace" })).toBe(false);
        expect(fireEvent.keyDown(cell, { key: "Enter" })).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe(original);
      expect(cell.textContent).toBe("Alpha");
      expect(screen.getByRole("status")).toBeInTheDocument();
    });

    it("allows Save shortcuts to reach the application while rendered text has focus", async () => {
      await setup("Save this paragraph");
      const paragraph = await blockContaining("Save this");
      const reachedApplication = vi.fn();
      window.addEventListener("keydown", reachedApplication);
      try {
        paragraph.focus();
        expect(fireEvent.keyDown(paragraph, { key: "s", metaKey: true })).toBe(true);
        expect(reachedApplication).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener("keydown", reachedApplication);
      }
    });

    it("preserves heading semantics in a read-only preview", async () => {
      await setup("# Read heading", true);
      expect(
        await screen.findByRole("heading", { name: "Read heading" }),
      ).toBeVisible();
      expect(document.querySelector(".preview-heading__anchor")).toHaveAttribute(
        "tabindex",
        "-1",
      );
    });

    it.each([
      ["KeyB", "и", "**"],
      ["KeyI", "ш", "*"],
    ])("ignores held %s in a focused block", async (code, key, marker) => {
      const { service } = await setup("Word");
      const paragraph = await blockContaining("Word");
      act(() => {
        select(paragraph, textNodeContaining(paragraph, "Word"), 0, 4);
        fireEvent.keyDown(paragraph, { ctrlKey: true, key, code });
        fireEvent.keyDown(paragraph, { ctrlKey: true, key, code, repeat: true });
      });
      expect(service.getActiveDocument()?.text).toBe(marker + "Word" + marker);
    });

    it("renders read-only content without accepting synthetic input or formatting", async () => {
      const { service } = await setup("Read only", true);
      const paragraph = await screen.findByText("Read only", {
        selector: ".preview-pane p",
      });
      expect(paragraph).not.toHaveAttribute("contenteditable");
      expect(paragraph).not.toHaveAttribute("role", "textbox");
      act(() => {
        textNodeContaining(paragraph, "Read only").appendData(" attempted overwrite");
        fireEvent.input(paragraph, { inputType: "insertText" });
        expect(applyFormatViaActiveEditor("bold")).toBe(false);
      });
      expect(service.getActiveDocument()?.text).toBe("Read only");
      expect(service.getActiveDocument()?.isDirty).toBe(false);
    });
  },
);
