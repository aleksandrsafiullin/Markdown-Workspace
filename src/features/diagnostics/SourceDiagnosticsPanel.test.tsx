import { cleanup, render, screen, act } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { EDITOR_STATUS_EVENT } from "../shell/editor-status";
import {
  DIAGNOSTICS_FOCUS_EVENT,
  SourceDiagnosticsPanel,
} from "./SourceDiagnosticsPanel";

vi.mock("../../application/diagnostics/use-problems-diagnostics", () => ({
  useProblemsDiagnostics: () => ({
    diagnostics: [],
    status: "ready",
    error: null,
    problemCount: 0,
    scanNow: vi.fn(),
    discardDiagnostic: vi.fn(),
  }),
}));

describe("SourceDiagnosticsPanel", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("shows preview render errors from editor-status", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SourceDiagnosticsPanel />
      </I18nextProvider>,
    );

    expect(screen.queryByTestId("preview-render-error")).toBeNull();

    act(() => {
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
            words: "0",
            chars: "0",
            displayName: "",
            paneVisibility: "both",
            selectionLength: 0,
            isLargeFile: false,
            previewError: "render-failed",
          },
        }),
      );
    });

    const row = screen.getByTestId("preview-render-error");
    expect(row.textContent).toContain("Preview render error");
    expect(row.textContent).toContain("render-failed");
  });

  it("focuses preview error on diagnostics-focus", async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SourceDiagnosticsPanel />
      </I18nextProvider>,
    );

    act(() => {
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
            words: "0",
            chars: "0",
            displayName: "",
            paneVisibility: "both",
            selectionLength: 0,
            isLargeFile: false,
            previewError: "boom",
          },
        }),
      );
    });

    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    expect(focusSpy).toHaveBeenCalled();
    focusSpy.mockRestore();
  });

  it("defers focus until overlayExpanded becomes true", () => {
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <SourceDiagnosticsPanel overlayExpanded={false} />
      </I18nextProvider>,
    );

    act(() => {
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
            words: "0",
            chars: "0",
            displayName: "",
            paneVisibility: "both",
            selectionLength: 0,
            isLargeFile: false,
            previewError: "boom",
          },
        }),
      );
    });

    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    expect(focusSpy).not.toHaveBeenCalled();

    rerender(
      <I18nextProvider i18n={i18n}>
        <SourceDiagnosticsPanel overlayExpanded={true} />
      </I18nextProvider>,
    );
    expect(focusSpy).toHaveBeenCalled();
    focusSpy.mockRestore();
  });

  it("keeps pending focus until a focusable row appears", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <SourceDiagnosticsPanel overlayExpanded={true} />
      </I18nextProvider>,
    );

    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    act(() => {
      window.dispatchEvent(new Event(DIAGNOSTICS_FOCUS_EVENT));
    });
    // Empty problems list + no preview error → pending remains, no focus yet.
    expect(focusSpy).not.toHaveBeenCalled();

    act(() => {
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
            words: "0",
            chars: "0",
            displayName: "",
            paneVisibility: "both",
            selectionLength: 0,
            isLargeFile: false,
            previewError: "late-error",
          },
        }),
      );
    });

    expect(focusSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId("preview-render-error"));
    focusSpy.mockRestore();
  });
});
