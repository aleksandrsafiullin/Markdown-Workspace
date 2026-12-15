import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { registerDefaultCommands } from "../../application/commands/register-default-commands";
import {
  documentService,
  useDocumentStore,
} from "../../application/documents/document-store";
import { requestEditorFindFocus } from "../../application/editor/editor-find-focus";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { AppShell } from "./AppShell";

const originals = ["getClientRects", "getBoundingClientRect"].map((key) => ({
  key,
  descriptor: Object.getOwnPropertyDescriptor(Range.prototype, key),
}));
const documents: string[] = [];

beforeEach(async () => {
  await initI18n("en");
  resetCommandRegistryForTests();
  registerDefaultCommands({ onUnavailable: () => undefined, documentService });
  await useDocumentStore.getState().initialize();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect(10, 50, 60, 16)],
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(10, 50, 60, 16),
  });
});

afterEach(() => {
  cleanup();
  for (const id of documents.splice(0)) documentService.closeDocument(id);
  resetCommandRegistryForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const { key, descriptor } of originals) {
    if (descriptor) Object.defineProperty(Range.prototype, key, descriptor);
    else Reflect.deleteProperty(Range.prototype, key);
  }
});

function createDocument() {
  documentService.createUntitled();
  const doc = documentService.getActiveDocument()!;
  documents.push(doc.id);
  documentService.applyChange(doc.id, "# Find note\n\nAlpha **alpha** ALPHA\n");
  documentService.setPaneVisibility(doc.id, {
    editorVisible: false,
    previewVisible: true,
  });
  return doc.id;
}

async function renderDocument() {
  const id = createDocument();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
        <AppShell />
      </AppProviders>
    </I18nextProvider>,
  );
  await waitFor(
    () =>
      expect(
        result.container.querySelector(".preview-document__body h1"),
      ).toHaveTextContent("Find note"),
    { timeout: 15000 },
  );
  return { ...result, id };
}

describe("current-document Find routing", () => {
  it("opens reader Find through Cmd/Ctrl+F, restores focus, and preserves source/history", async () => {
    const { container } = await renderDocument();
    const before = documentService.getActiveDocument()!;
    const preview = screen.getByRole("region", { name: "Preview" });
    preview.focus();
    fireEvent.keyDown(preview, { key: "f", metaKey: true });
    const input = await screen.findByRole("textbox", { name: "Find in document" });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(screen.getByText("1 / 3")).toBeInTheDocument());
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("2 / 3")).toBeInTheDocument();
    expect(documentService.getActiveDocument()).toMatchObject({
      text: before.text,
      isDirty: before.isDirty,
      recoveryRevision: before.recoveryRevision,
      editorVisible: false,
    });
    expect(container.querySelector(".cm-search")).toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Find in document" })).toBeNull();
    expect(preview).toHaveFocus();
    expect(container.querySelector(".document-find__highlights")).toBeNull();
    fireEvent.keyDown(preview, { key: "f", ctrlKey: true });
    expect(
      await screen.findByRole("textbox", { name: "Find in document" }),
    ).toHaveFocus();
  });

  it("routes native/palette Find, closes on tab changes, and uses CodeMirror in source", async () => {
    const { container, id } = await renderDocument();
    await act(async () => {
      await getCommandRegistry().execute(COMMAND_IDS.EDIT_FIND);
    });
    expect(
      await screen.findByRole("textbox", { name: "Find in document" }),
    ).toHaveFocus();
    act(() => createDocument());
    await waitFor(() =>
      expect(screen.queryByRole("search", { name: "Find in document" })).toBeNull(),
    );
    act(() => {
      documentService.focusDocument(id);
      documentService.setPaneVisibility(id, {
        editorVisible: true,
        previewVisible: true,
      });
    });
    act(() => requestEditorFindFocus());
    await waitFor(() =>
      expect(container.querySelector(".cm-search input[name=search]")).toHaveFocus(),
    );
    expect(container.querySelector(".cm-search input[name=replace]")).not.toBeNull();
    expect(screen.queryByRole("search", { name: "Find in document" })).toBeNull();
  });

  it("executes Find from the command palette after it closes", async () => {
    await renderDocument();
    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    const dialog = screen.getByRole("dialog", { name: "Command Palette" });
    const input = dialog.querySelector("input")!;
    fireEvent.change(input, { target: { value: "Find" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Command Palette" })).toBeNull(),
    );
    expect(
      await screen.findByRole("textbox", { name: "Find in document" }),
    ).toHaveFocus();
  });
});
