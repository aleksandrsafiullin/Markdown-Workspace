import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { documentService } from "../../application/documents/document-store";
import {
  preparePrintDocument,
  type PreparedPrintDocument,
} from "../../application/print/prepare-print-document";
import { PRINT_VIEW_FOCUS_EVENT } from "../../application/print/print-view-focus";
import { useAppContext } from "../../app/providers/AppProviders";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { validateCustomCss } from "../../domain/preview/custom-css-policy";
import {
  createDefaultPrintViewOptions,
  printPageRuleCss,
  type PrintViewOptions,
} from "../../domain/print/print-options";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import { canonicalizeAuthorizedPath } from "../../infrastructure/tauri/document-io-adapter";
import { readAuthorizedAsset } from "../../infrastructure/tauri/asset-adapter";
import { loadExportStyles } from "../export/load-export-styles";
import { renderMermaidElementForExport } from "../export/mermaid-to-svg";
import { highlightCodeElementForExport } from "../export/shiki-export";
import { processMarkdown } from "../preview/pipeline/markdown-pipeline";
import { dismissPrintFallback, invokePrint } from "./print-invoke";
import { PrintDocument } from "./PrintDocument";
import { PrintOptionsDialog } from "./PrintOptionsDialog";
import "../../styles/print.css";

/** Dynamic `@page { size; margin }` rule — nothing else (D3). */
const PAGE_STYLE_ID = "mw-print-page";
/** P8-01 export stylesheets, each `prepareExportStylesheet`-processed (D12). */
const EXPORT_STYLE_ID = "mw-print-export-styles";

function upsertStyle(id: string, css: string): void {
  let element = document.getElementById(id);
  if (!(element instanceof HTMLStyleElement)) {
    element?.remove();
    element = document.createElement("style");
    element.id = id;
    document.head.append(element);
  }
  element.textContent = css;
}

function removeStyle(id: string): void {
  document.getElementById(id)?.remove();
}

function warningMessage(t: (key: TranslationKey) => string, code: string): string {
  const key = `export.html.warnings.${code}` as TranslationKey;
  try {
    return t(key);
  } catch {
    return code;
  }
}

export function PrintViewHost() {
  const { t } = useTranslation();
  const { settings, notifications } = useAppContext();
  const [options, setOptions] = useState<PrintViewOptions | null>(null);
  const [prepared, setPrepared] = useState<PreparedPrintDocument | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const requestRef = useRef(0);
  /** Latest options for the prepare effect, which must not re-run on every keystroke. */
  const optionsRef = useRef<PrintViewOptions | null>(null);
  /** Application title to restore when the overlay closes (see the title effect). */
  const restoreTitleRef = useRef<string | null>(null);
  const isOpen = options !== null;

  const cssValidation = validateCustomCss(settings.preview.customCss);
  const hasValidCustomCss =
    cssValidation.ok && settings.preview.customCss.trim().length > 0;

  useEffect(() => {
    const onFocus = () => {
      const active = documentService.getActiveDocument();
      // SVG-04: refuse Markdown print prepare on SVG tabs.
      if (!active || isSvgDocumentRef(active)) {
        return;
      }
      setPrepared(null);
      setPrintError(null);
      setOptions(
        createDefaultPrintViewOptions({
          markdown: active.text,
          displayName: active.displayName,
          previewTheme: settings.appearance.previewTheme,
          showFrontMatter: settings.preview.showFrontMatter,
          customCssAvailable:
            validateCustomCss(settings.preview.customCss).ok &&
            settings.preview.customCss.trim().length > 0,
        }),
      );
    };
    window.addEventListener(PRINT_VIEW_FOCUS_EVENT, onFocus);
    return () => {
      window.removeEventListener(PRINT_VIEW_FOCUS_EVENT, onFocus);
    };
  }, [settings]);

  const close = useCallback(() => {
    requestRef.current += 1;
    // A fallback frame whose dialog never reported `afterprint` must not outlive the
    // overlay; there is no blind timeout doing this for us (P8-02 review M4).
    dismissPrintFallback();
    setOptions(null);
    setPrepared(null);
    setPrintError(null);
  }, []);

  /*
   * Only the fields that change the prepared document. The page-title control feeds
   * `document.title` and the page-geometry controls feed the `@page` rule, so neither
   * may restart the sanitize + highlight + asset pipeline — which a title keystroke did
   * on every character (P8-02 review M6).
   */
  const prepareSignature = options
    ? JSON.stringify([
        options.theme,
        options.includeFrontMatter,
        options.includeSourceFilename,
        options.includePrintDate,
        options.includeCustomCss,
      ])
    : null;

  // Declared before the prepare effect so that it always reads the committed options.
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  // Prepare the sanitized document for the current options; stale runs are discarded.
  useEffect(() => {
    const currentOptions = optionsRef.current;
    if (prepareSignature === null || !currentOptions) {
      return undefined;
    }
    const active = documentService.getActiveDocument();
    if (!active || isSvgDocumentRef(active)) {
      return undefined;
    }
    requestRef.current += 1;
    const token = requestRef.current;
    let cancelled = false;

    void (async () => {
      try {
        const result = await preparePrintDocument(
          {
            markdown: active.text,
            documentPath: active.location?.canonicalPath ?? null,
            displayName: active.displayName,
          },
          currentOptions,
          {
            processMarkdown,
            loadStyles: loadExportStyles,
            hast: {
              highlightCode: highlightCodeElementForExport,
              renderMermaid: renderMermaidElementForExport,
              resolveAssetPath: async (absolutePath) => {
                try {
                  const canonical = await canonicalizeAuthorizedPath(absolutePath);
                  return canonical.canonicalPath;
                } catch {
                  return null;
                }
              },
              readAsset: async (absolutePath) => {
                try {
                  const asset = await readAuthorizedAsset(absolutePath);
                  if (!asset.dataUrl) {
                    return null;
                  }
                  return { dataUrl: asset.dataUrl, byteLength: asset.byteLength };
                } catch {
                  return null;
                }
              },
              labels: {
                imageOmitted: t("export.html.imageOmitted"),
                mermaidFailed: t("preview.mermaid.error"),
              },
            },
            settingsCustomCss: settings.preview.customCss,
            // Footer prefixes, not the option checkbox labels (P8-02 review M5).
            footerLabels: {
              sourceFile: t("print.footer.source"),
              exportDate: t("print.footer.printedAt"),
            },
          },
        );
        if (cancelled || token !== requestRef.current) {
          return;
        }
        // Warnings surface inside the options panel; a toast would sit under the
        // print overlay (P8-02 review M2).
        setPrepared(result);
      } catch {
        if (cancelled || token !== requestRef.current) {
          return;
        }
        notifications.show({
          id: `print-fail-${Date.now()}`,
          level: "error",
          message: t("print.errors.prepareFailed"),
        });
        setOptions(null);
        setPrepared(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [notifications, prepareSignature, settings, t]);

  /*
   * `document.title` is what the print dialog uses for its page header and for the
   * default "Save as PDF" file name, so the page-title control drives it while the
   * overlay is open and the application title is restored on dismiss (P8-02 review H2).
   */
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    restoreTitleRef.current = document.title;
    return () => {
      if (restoreTitleRef.current !== null) {
        document.title = restoreTitleRef.current;
        restoreTitleRef.current = null;
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!options) {
      return undefined;
    }
    const trimmed = options.title.trim();
    document.title = trimmed.length > 0 ? trimmed : (restoreTitleRef.current ?? "");
    return undefined;
  }, [options]);

  // Page geometry updates immediately, independent of the (async) document prepare.
  useEffect(() => {
    if (!options) {
      return undefined;
    }
    upsertStyle(PAGE_STYLE_ID, printPageRuleCss(options));
    return undefined;
  }, [options]);

  useEffect(() => {
    if (!options || !prepared) {
      return undefined;
    }
    upsertStyle(EXPORT_STYLE_ID, prepared.css);
    return undefined;
  }, [options, prepared]);

  // Never leak print styles into the running application after the overlay closes.
  useEffect(() => {
    if (!options) {
      removeStyle(PAGE_STYLE_ID);
      removeStyle(EXPORT_STYLE_ID);
      return undefined;
    }
    return () => {
      removeStyle(PAGE_STYLE_ID);
      removeStyle(EXPORT_STYLE_ID);
    };
  }, [options]);

  // A fallback frame must never outlive the host either.
  useEffect(() => {
    return () => {
      dismissPrintFallback();
    };
  }, []);

  const onPrint = useCallback(() => {
    if (!options || !prepared) {
      return;
    }
    setPrintError(null);
    // OS dialog owns destination and paper; "Save as PDF" there produces the PDF.
    // `invokePrint` calls `window.print()` first and only falls back to the hidden
    // frame when the webview reports no print lifecycle at all.
    void (async () => {
      const outcome = await invokePrint({
        html: prepared.html,
        // Geometry no longer restarts the prepare pipeline, so read it from the live
        // options rather than from the (possibly older) prepared document.
        pageCss: printPageRuleCss(options),
        css: prepared.css,
        theme: options.theme,
        title: options.title,
      });
      if (outcome === "unavailable") {
        // A toast would render under the `z-index: 10000` print surface, so the failure
        // is reported inside the options panel (P8-02 review H2).
        setPrintError(t("print.errors.printUnavailable"));
      }
    })();
  }, [options, prepared, t]);

  if (!options) {
    return null;
  }

  return (
    <>
      <div className="mw-print-chrome">
        <PrintOptionsDialog
          options={options}
          hasValidCustomCss={hasValidCustomCss}
          ready={prepared !== null}
          warnings={(prepared?.warnings ?? []).map((code) => warningMessage(t, code))}
          error={printError}
          onChange={setOptions}
          onPrint={onPrint}
          onCancel={close}
        />
      </div>
      {prepared ? <PrintDocument theme={options.theme} html={prepared.html} /> : null}
    </>
  );
}
