import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentService } from "../../application/documents/document-store";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ContentRegion } from "./ContentRegion";

vi.mock("../editor/MarkdownEditor", () => ({
  MarkdownEditor: ({
    hidden,
    documentId,
  }: {
    readonly hidden?: boolean;
    readonly documentId: string;
  }) => (
    <div data-testid="mock-editor" data-document-id={documentId} hidden={hidden}>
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

describe("ContentRegion pane visibility layout", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  async function renderReady(
    settings: typeof DEFAULT_APP_SETTINGS_V1 = DEFAULT_APP_SETTINGS_V1,
  ) {
    documentService.createUntitled();
    documentService.setPaneVisibility(documentService.getActiveDocument()!.id, {
      editorVisible: true,
      previewVisible: true,
    });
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
  }

  it("preserves editor/preview DOM identity across both→one→both (W3)", async () => {
    await renderReady();

    const editorBefore = screen.getByTestId("mock-editor");
    const previewBefore = screen.getByTestId("mock-preview");
    expect(editorBefore).not.toHaveAttribute("hidden");
    expect(previewBefore).not.toHaveAttribute("hidden");
    expect(screen.getByRole("separator", { name: /resize/i })).toBeInTheDocument();

    const active = documentService.getActiveDocument();
    expect(active).not.toBeNull();

    // both → one (hide editor)
    documentService.toggleEditorPane(active!.id);
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toHaveAttribute("hidden");
    });
    const editorMid = screen.getByTestId("mock-editor");
    const previewMid = screen.getByTestId("mock-preview");
    expect(editorMid).toBe(editorBefore);
    expect(previewMid).toBe(previewBefore);
    expect(previewMid).not.toHaveAttribute("hidden");
    expect(previewMid).toHaveAttribute("data-enabled", "true");
    expect(
      screen.queryByRole("separator", { name: /resize/i }),
    ).not.toBeInTheDocument();

    // one → both
    documentService.toggleEditorPane(active!.id);
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).not.toHaveAttribute("hidden");
    });
    expect(screen.getByTestId("mock-editor")).toBe(editorBefore);
    expect(screen.getByTestId("mock-preview")).toBe(previewBefore);
    expect(screen.getByRole("separator", { name: /resize/i })).toBeInTheDocument();
  });

  it("uses CSS order for paneOrder without swapping host parents", async () => {
    await renderReady({
      ...DEFAULT_APP_SETTINGS_V1,
      appearance: {
        ...DEFAULT_APP_SETTINGS_V1.appearance,
        paneOrder: "preview-editor",
      },
    });

    const editor = screen.getByTestId("mock-editor");
    const preview = screen.getByTestId("mock-preview");
    const editorSlot = editor.closest(".split-pane__pane--editor");
    const previewSlot = preview.closest(".split-pane__pane--preview");
    expect(editorSlot).not.toBeNull();
    expect(previewSlot).not.toBeNull();
    expect(editorSlot).toHaveStyle({ order: "2" });
    expect(previewSlot).toHaveStyle({ order: "0" });
    expect(screen.getByRole("separator", { name: /resize/i })).toBeInTheDocument();

    // DOM parent slots stay editor-then-preview regardless of visual order.
    expect(
      editorSlot!.compareDocumentPosition(previewSlot!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
