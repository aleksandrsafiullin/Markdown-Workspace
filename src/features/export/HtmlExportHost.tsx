import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import { HTML_EXPORT_FOCUS_EVENT } from "../../application/export/html-export-focus";
import { exportDocumentHtml } from "../../application/export/export-document-html";
import { documentService } from "../../application/documents/document-store";
import { useAppContext } from "../../app/providers/AppProviders";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { validateCustomCss } from "../../domain/preview/custom-css-policy";
import type { HtmlExportOptions } from "../../domain/export/export-options";
import { processMarkdown } from "../preview/pipeline/markdown-pipeline";
import { loadExportStyles } from "./load-export-styles";
import { highlightCodeElementForExport } from "./shiki-export";
import { renderMermaidElementForExport } from "./mermaid-to-svg";
import { exportAdapter } from "../../infrastructure/tauri/export-adapter";
import { selectSaveLease } from "../../infrastructure/tauri/document-io-adapter";
import { readAuthorizedAsset } from "../../infrastructure/tauri/asset-adapter";
import { canonicalizeAuthorizedPath } from "../../infrastructure/tauri/document-io-adapter";
import { HtmlExportDialog } from "./HtmlExportDialog";

function warningMessage(t: (key: TranslationKey) => string, code: string): string {
  const key = `export.html.warnings.${code}` as TranslationKey;
  try {
    return t(key);
  } catch {
    return code;
  }
}

export function HtmlExportHost() {
  const { t } = useTranslation();
  const { settings, notifications } = useAppContext();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onFocus = () => {
      const doc = documentService.getActiveDocument();
      // SVG-04: refuse Markdown export pipeline on SVG tabs.
      if (!doc || isSvgDocumentRef(doc)) {
        return;
      }
      setOpen(true);
    };
    window.addEventListener(HTML_EXPORT_FOCUS_EVENT, onFocus);
    return () => {
      window.removeEventListener(HTML_EXPORT_FOCUS_EVENT, onFocus);
    };
  }, []);

  const onCancel = useCallback(() => {
    if (!busy) {
      setOpen(false);
    }
  }, [busy]);

  const onExport = useCallback(
    async (options: HtmlExportOptions) => {
      const doc = documentService.getActiveDocument();
      if (!doc || isSvgDocumentRef(doc)) {
        setOpen(false);
        return;
      }
      setBusy(true);
      try {
        const outcome = await exportDocumentHtml(
          {
            markdown: doc.text,
            documentPath: doc.location?.canonicalPath ?? null,
            displayName: doc.displayName,
          },
          options,
          {
            exportPort: exportAdapter,
            selectSaveLease,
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
            remoteImagePolicy: settings.preview.remoteImagePolicy,
            codeTheme:
              document.documentElement.dataset.theme === "dark" ? "dark" : "light",
            lang: document.documentElement.lang || "en",
            footerLabels: {
              sourceFile: t("export.html.includeSourceFilename"),
              exportDate: t("export.html.includeExportDate"),
            },
            generator: "Markdown Workspace",
            saveDialogTitle: t("export.html.title"),
          },
        );

        if (outcome.kind === "cancelled") {
          return;
        }
        if (outcome.kind === "failed") {
          notifications.show({
            id: `html-export-fail-${Date.now()}`,
            level: "error",
            message: t(outcome.messageKey as TranslationKey),
          });
          return;
        }

        setOpen(false);
        if (outcome.warnings.length > 0) {
          notifications.show({
            id: `html-export-warn-${Date.now()}`,
            level: "warning",
            message: t("export.html.successWithWarnings", {
              count: outcome.warnings.length,
              detail: outcome.warnings.map((w) => warningMessage(t, w)).join("; "),
            }),
          });
        } else {
          notifications.show({
            id: `html-export-ok-${Date.now()}`,
            level: "info",
            message: t("export.html.success"),
          });
        }
      } catch {
        notifications.show({
          id: `html-export-fail-${Date.now()}`,
          level: "error",
          message: t("errors.exportFailed"),
        });
      } finally {
        setBusy(false);
      }
    },
    [notifications, settings, t],
  );

  const active = open ? documentService.getActiveDocument() : null;
  if (!open || !active || isSvgDocumentRef(active)) {
    return null;
  }

  const cssValidation = validateCustomCss(settings.preview.customCss);
  const hasValidCustomCss =
    cssValidation.ok && settings.preview.customCss.trim().length > 0;

  return (
    <HtmlExportDialog
      markdown={active.text}
      displayName={active.displayName}
      theme={settings.appearance.previewTheme}
      showFrontMatter={settings.preview.showFrontMatter}
      hasValidCustomCss={hasValidCustomCss}
      busy={busy}
      onExport={(opts) => {
        void onExport(opts);
      }}
      onCancel={onCancel}
    />
  );
}
