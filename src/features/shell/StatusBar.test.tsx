import { cleanup, render, screen, act } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { DIAGNOSTICS_STATUS_EVENT } from "../../application/diagnostics/use-link-diagnostics";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/link-diagnostics";
import { EDITOR_STATUS_EVENT, type EditorStatusDetail } from "./editor-status";
import { StatusBar } from "./StatusBar";

vi.mock("../../app/providers/ThemeProvider", () => ({
  useTheme: () => ({ themePreference: "system" }),
}));

vi.mock("../../application/documents/document-store", () => ({
  useRecoveryProtectionStatus: vi.fn(() => ({ kind: "clean" as const })),
}));

import { useRecoveryProtectionStatus } from "../../application/documents/document-store";

function emitStatus(partial: Partial<EditorStatusDetail>): void {
  window.dispatchEvent(
    new CustomEvent(EDITOR_STATUS_EVENT, {
      detail: {
        line: 1,
        column: 1,
        isDirty: false,
        isReadOnly: false,
        isConflict: false,
        isMissing: false,
        encoding: "utf-8",
        lineEnding: "lf",
        words: "3",
        chars: "12",
        displayName: "note.md",
        paneVisibility: "both",
        selectionLength: 0,
        isLargeFile: false,
        previewError: null,
        ...partial,
      } satisfies EditorStatusDetail,
    }),
  );
}

describe("StatusBar", () => {
  beforeEach(async () => {
    await initI18n("en");
    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({ kind: "clean" });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows selection length, pane summary, and large-file chip", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <StatusBar />
      </I18nextProvider>,
    );

    act(() => {
      emitStatus({
        selectionLength: 7,
        paneVisibility: "editor",
        isLargeFile: true,
        words: "10",
        chars: String(LARGE_FILE_CHAR_THRESHOLD + 1),
      });
    });

    expect(screen.getByTestId("status-bar-counts").textContent).toContain("7 selected");
    expect(screen.getByTestId("status-bar-pane-visibility").textContent).toBe("Source");
    expect(screen.getByTestId("status-bar-large-file").textContent).toBe("Large file");
  });

  it("shows Both / Preview pane summaries", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <StatusBar />
      </I18nextProvider>,
    );

    act(() => {
      emitStatus({ paneVisibility: "both" });
    });
    expect(screen.getByTestId("status-bar-pane-visibility").textContent).toBe("Both");

    act(() => {
      emitStatus({ paneVisibility: "preview" });
    });
    expect(screen.getByTestId("status-bar-pane-visibility").textContent).toBe(
      "Preview",
    );
  });

  it("shows recovery chip when protection is pending", async () => {
    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({
      kind: "pending",
      documentIds: ["doc-1"],
    });

    render(
      <I18nextProvider i18n={i18n}>
        <StatusBar />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("status-bar-recovery")).toHaveAttribute(
      "data-recovery",
      "pending",
    );
    expect(screen.getByTestId("status-bar-recovery").textContent).toBe(
      "Recovery pending",
    );
  });

  it("surfaces preview error indicator", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <StatusBar />
      </I18nextProvider>,
    );

    act(() => {
      emitStatus({ previewError: "worker boom" });
    });

    expect(screen.getByTestId("status-bar-preview-error").textContent).toBe(
      "Preview error",
    );
  });

  it("keeps problems status button", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <StatusBar />
      </I18nextProvider>,
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent(DIAGNOSTICS_STATUS_EVENT, {
          detail: { brokenCount: 2, status: "ready" },
        }),
      );
    });

    expect(screen.getByTestId("status-bar-problems").textContent).toContain(
      "Problems (2)",
    );
  });
});
