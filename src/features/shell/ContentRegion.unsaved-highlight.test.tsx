import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetUnsavedHighlightUiStoreForTests,
  setUnsavedHighlightEnabled,
} from "../../application/editor/unsaved-highlight-ui-store";
import { documentService } from "../../application/documents/document-store";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ContentRegion } from "./ContentRegion";

vi.mock("../editor/MarkdownEditor", () => ({
  MarkdownEditor: ({
    hidden,
    documentId,
    baseText,
    isDirty,
    showUnsavedHighlight,
    language,
  }: {
    readonly hidden?: boolean;
    readonly documentId: string;
    readonly baseText?: string;
    readonly isDirty?: boolean;
    readonly showUnsavedHighlight?: boolean;
    readonly language?: string;
  }) => (
    <div
      data-testid="mock-editor"
      data-document-id={documentId}
      data-base-text={baseText ?? ""}
      data-is-dirty={String(Boolean(isDirty))}
      data-show-unsaved={String(Boolean(showUnsavedHighlight))}
      data-language={language ?? "markdown"}
      hidden={hidden}
    >
      editor
    </div>
  ),
}));

vi.mock("../preview/PreviewPane", () => ({
  PreviewPane: ({
    enabled,
    documentId,
  }: {
    readonly enabled: boolean;
    readonly documentId: string;
  }) => (
    <section
      data-testid="mock-preview"
      data-document-id={documentId}
      data-enabled={String(enabled)}
      hidden={!enabled}
    >
      preview
    </section>
  ),
}));

describe("ContentRegion unsaved highlight wiring (UCHG-04)", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetUnsavedHighlightUiStoreForTests();
  });

  afterEach(() => {
    cleanup();
    resetUnsavedHighlightUiStoreForTests();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  async function renderReady() {
    documentService.createUntitled();
    documentService.setPaneVisibility(documentService.getActiveDocument()!.id, {
      editorVisible: true,
      previewVisible: true,
    });
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <ContentRegion />
        </AppProviders>
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toBeInTheDocument();
    });
  }

  it("passes baseText + isDirty and keeps showUnsavedHighlight false by default", async () => {
    await renderReady();
    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();

    const editor = screen.getByTestId("mock-editor");
    expect(editor).toHaveAttribute("data-base-text", active!.baseText);
    expect(editor).toHaveAttribute("data-is-dirty", String(active!.isDirty));
    expect(editor).toHaveAttribute("data-show-unsaved", "false");
    expect(editor).toHaveAttribute("data-language", "markdown");
  });

  it("subscribes to ephemeral toggle: ON only when editorVisible", async () => {
    await renderReady();
    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();

    setUnsavedHighlightEnabled(true);
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toHaveAttribute(
        "data-show-unsaved",
        "true",
      );
    });

    documentService.toggleEditorPane(active!.id);
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toHaveAttribute("hidden");
      expect(screen.getByTestId("mock-editor")).toHaveAttribute(
        "data-show-unsaved",
        "false",
      );
    });

    documentService.toggleEditorPane(active!.id);
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).not.toHaveAttribute("hidden");
      expect(screen.getByTestId("mock-editor")).toHaveAttribute(
        "data-show-unsaved",
        "true",
      );
    });
  });

  it("updates isDirty after applyChange; baseText stays baseline until save", async () => {
    await renderReady();
    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();
    const editorBefore = screen.getByTestId("mock-editor");
    const documentId = active!.id;
    const baseline = active!.baseText;

    documentService.applyChange(documentId, `${active!.text}\nextra`);

    await waitFor(() => {
      const editor = screen.getByTestId("mock-editor");
      expect(editor).toBe(editorBefore);
      expect(editor).toHaveAttribute("data-document-id", documentId);
      expect(editor).toHaveAttribute("data-is-dirty", "true");
      expect(editor).toHaveAttribute("data-base-text", baseline);
    });
  });
});
