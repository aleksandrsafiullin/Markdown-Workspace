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
import { documentService } from "../../application/documents/document-store";
import { requestPrintViewFocus } from "../../application/print/print-view-focus";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { i18n, initI18n } from "../../infrastructure/localization/init-i18n";
import { PrintViewHost } from "./PrintViewHost";

/** URLs handed to the constrained external opener by the print surface (review H1). */
const externalOpens = vi.hoisted(() => [] as string[]);

vi.mock("../../infrastructure/tauri/link-adapter", () => ({
  openExternalUrl: (url: string) => {
    externalOpens.push(url);
    return Promise.resolve();
  },
}));

/** Counts real pipeline runs so re-preparation can be asserted (review M6). */
const pipelineRuns = vi.hoisted(() => ({ count: 0 }));

vi.mock("../preview/pipeline/markdown-pipeline", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../preview/pipeline/markdown-pipeline")>();
  return {
    ...actual,
    processMarkdown: (...args: Parameters<typeof actual.processMarkdown>) => {
      pipelineRuns.count += 1;
      return actual.processMarkdown(...args);
    },
  };
});

function renderHost() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
        {/* The real shell renders this inside `.app-shell`; the portal must escape it. */}
        <div className="app-shell">
          <PrintViewHost />
        </div>
      </AppProviders>
    </I18nextProvider>,
  );
}

async function openPrintView() {
  renderHost();
  await act(async () => {
    requestPrintViewFocus();
  });
  return screen.findByTestId("print-surface");
}

describe("PrintViewHost", () => {
  beforeEach(async () => {
    await initI18n("en");
    externalOpens.length = 0;
    pipelineRuns.count = 0;
    document.title = "Markdown Workspace";
    documentService.createUntitled();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.applyChange(
        active.id,
        "# Printed heading\n\nBody text with a [link](https://example.com).",
      );
    }
    // A webview that really prints dispatches the print lifecycle; the host only falls
    // back to the hidden frame when nothing at all is dispatched (see print-invoke).
    vi.stubGlobal(
      "print",
      vi.fn(() => {
        window.dispatchEvent(new Event("beforeprint"));
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.getElementById("mw-print-page")?.remove();
    document.getElementById("mw-print-export-styles")?.remove();
    document.querySelector(".mw-print-fallback-frame")?.remove();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  it("does nothing without an active document", async () => {
    // The service always keeps one untitled buffer open, so the empty state is stubbed.
    vi.spyOn(documentService, "getActiveDocument").mockReturnValue(null);
    renderHost();
    await act(async () => {
      requestPrintViewFocus();
    });
    expect(screen.queryByTestId("print-options-dialog")).not.toBeInTheDocument();
    expect(document.querySelector(".mw-print")).toBeNull();
  });

  it("portals the printable tree to document.body outside the app shell", async () => {
    const surface = await openPrintView();
    expect(surface.parentElement).toBe(document.body);
    expect(surface.closest(".app-shell")).toBeNull();
    expect(surface.closest("#root")).toBeNull();

    const article = surface.querySelector("article");
    expect(article).not.toBeNull();
    expect(article).toHaveClass("mw-export");
    expect(article).toHaveClass("mw-export--reading");
    expect(article?.innerHTML).toContain("Printed heading");
  });

  it("keeps the options chrome inside the shell so print CSS can hide it", async () => {
    await openPrintView();
    const chrome = document.querySelector(".mw-print-chrome");
    expect(chrome).not.toBeNull();
    expect(chrome?.closest(".app-shell")).not.toBeNull();
    expect(screen.getByRole("dialog", { name: "Print" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
  });

  it("injects one dynamic @page rule and updates it when options change", async () => {
    await openPrintView();
    const pageStyle = document.getElementById("mw-print-page");
    expect(pageStyle?.tagName).toBe("STYLE");
    expect(pageStyle?.textContent).toBe("@page {\n  size: A4;\n  margin: 20mm;\n}");

    fireEvent.change(screen.getByLabelText("Page size"), {
      target: { value: "legal" },
    });
    fireEvent.change(screen.getByLabelText("Margins"), {
      target: { value: "narrow" },
    });

    await waitFor(() => {
      expect(document.getElementById("mw-print-page")?.textContent).toBe(
        "@page {\n  size: legal;\n  margin: 10mm;\n}",
      );
    });
    expect(document.querySelectorAll("#mw-print-page")).toHaveLength(1);
    expect(
      document.getElementById("mw-print-page")?.textContent?.match(/@page/g),
    ).toHaveLength(1);
  });

  it("injects export styles while open and removes both styles on cancel", async () => {
    await openPrintView();
    await waitFor(() => {
      expect(document.getElementById("mw-print-export-styles")?.textContent).toContain(
        ".mw-export",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(document.querySelector(".mw-print")).toBeNull();
    });
    expect(document.getElementById("mw-print-export-styles")).toBeNull();
    expect(document.getElementById("mw-print-page")).toBeNull();
  });

  it("dismisses on Escape without printing", async () => {
    await openPrintView();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(document.querySelector(".mw-print")).toBeNull();
    });
    expect(window.print).not.toHaveBeenCalled();
  });

  it("calls window.print() and keeps the overlay open afterwards", async () => {
    await openPrintView();
    const printButton = await screen.findByRole("button", { name: "Print…" });
    expect(printButton).not.toBeDisabled();
    fireEvent.click(printButton);
    expect(window.print).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".mw-print")).not.toBeNull();
    await waitFor(() => {
      expect(document.querySelector(".mw-print-fallback-frame")).toBeNull();
    });
  });

  it("drives document.title from the page title field and restores it on cancel", async () => {
    await openPrintView();
    await waitFor(() => {
      expect(document.title).toBe("Printed heading");
    });

    fireEvent.change(screen.getByLabelText("Page title"), {
      target: { value: "Quarterly report" },
    });
    await waitFor(() => {
      expect(document.title).toBe("Quarterly report");
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(document.title).toBe("Markdown Workspace");
    });
  });

  it("cancels link navigation on the print surface and routes http(s) to the OS", async () => {
    const surface = await openPrintView();
    const link = surface.querySelector<HTMLAnchorElement>("a[href]");
    expect(link).not.toBeNull();

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link?.dispatchEvent(click);
    // The webview has no address bar: an untrusted link must never navigate the app.
    expect(click.defaultPrevented).toBe(true);
    expect(externalOpens).toEqual(["https://example.com"]);

    const auxClick = new MouseEvent("auxclick", {
      bubbles: true,
      cancelable: true,
      button: 1,
    });
    link?.dispatchEvent(auxClick);
    expect(auxClick.defaultPrevented).toBe(true);
  });

  it("blocks a link the URL policy does not allow instead of opening it", async () => {
    const active = documentService.getActiveDocument();
    if (active) {
      // Untitled buffer ⇒ no document context ⇒ the relative target is blocked.
      documentService.applyChange(active.id, "[notes](notes.md)");
    }
    const surface = await openPrintView();
    const link = surface.querySelector<HTMLAnchorElement>("a[href]");
    expect(link).not.toBeNull();

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(externalOpens).toEqual([]);
  });

  it("reports an unavailable print dialog inside the options panel", async () => {
    // No lifecycle from the window and no lifecycle from the frame ⇒ "unavailable".
    vi.stubGlobal("print", vi.fn());
    await openPrintView();
    const printButton = await screen.findByRole("button", { name: "Print…" });
    fireEvent.click(printButton);

    const error = await screen.findByTestId("print-error", undefined, {
      timeout: 5000,
    });
    expect(error).toHaveTextContent("could not open a print dialog");
    expect(error.closest("[data-testid='print-options-dialog']")).not.toBeNull();
    expect(document.querySelector(".mw-print-fallback-frame")).toBeNull();
  });

  it("does not re-prepare the document when only the title or geometry changes", async () => {
    await openPrintView();
    await waitFor(() => {
      expect(document.getElementById("mw-print-export-styles")).not.toBeNull();
    });
    const before = pipelineRuns.count;

    fireEvent.change(screen.getByLabelText("Page title"), {
      target: { value: "Quarterly report" },
    });
    fireEvent.change(screen.getByLabelText("Page size"), {
      target: { value: "legal" },
    });
    await waitFor(() => {
      expect(document.title).toBe("Quarterly report");
    });
    expect(pipelineRuns.count).toBe(before);

    fireEvent.change(screen.getByLabelText("Theme"), {
      target: { value: "technical" },
    });
    await waitFor(() => {
      expect(pipelineRuns.count).toBeGreaterThan(before);
    });
  });

  it("shows preparation warnings inside the options panel, not as a toast", async () => {
    const active = documentService.getActiveDocument();
    if (active) {
      // Untitled buffer + relative image ⇒ `imageOmittedNoDocumentPath`.
      documentService.applyChange(active.id, "![shot](img/shot.png)");
    }
    await openPrintView();

    const warnings = await screen.findByTestId("print-warnings");
    expect(warnings).toHaveTextContent("Prepared with 1 warning");
    expect(warnings.closest("[data-testid='print-options-dialog']")).not.toBeNull();
  });
});
