import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { notifyInvokeError } from "../../../application/notifications/notify-invoke-error";
import {
  classifyUrl,
  resolveRelativePath,
  toAbsoluteIpcPath,
  type UrlClassification,
} from "../../../domain/preview/url-policy";
import { resolveAnchorLine } from "../../../application/navigation/navigation-history-service";
import {
  openAuthorizedPath,
  openExternalUrl,
} from "../../../infrastructure/tauri/link-adapter";
import type { PreviewContextValue } from "../preview-context";

interface PreviewLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  readonly previewContext: PreviewContextValue;
}

/** Classified display string for native `title` tooltips (never author decoy). */
export function previewLinkTitle(
  classification: UrlClassification,
  documentPath: string | null,
): string | null {
  switch (classification.kind) {
    case "blocked":
      return null;
    case "relative-md":
    case "relative-asset":
      return documentPath
        ? resolveRelativePath(documentPath, classification.href)
        : classification.href;
    case "safe-external":
    case "mailto":
    case "anchor":
    case "remote-image":
      return classification.href;
  }
}

export function PreviewLink({
  href,
  children,
  previewContext,
  onClick,
  ...rest
}: PreviewLinkProps) {
  const { t } = useTranslation();
  const safeHref = typeof href === "string" ? href : "";
  const classification = classifyUrl(safeHref, previewContext.documentPath);
  const controlledTitle = previewLinkTitle(classification, previewContext.documentPath);

  const handleClick = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      switch (classification.kind) {
        case "safe-external":
        case "mailto":
          void openExternalUrl(classification.href).catch((error: unknown) => {
            notifyInvokeError(error, (key) => t(key as "errors.invalidPath"));
          });
          break;
        case "relative-md":
          if (previewContext.documentPath) {
            previewContext.onOpenMarkdown(
              resolveRelativePath(previewContext.documentPath, classification.href),
            );
          }
          break;
        case "relative-asset":
          if (previewContext.documentPath) {
            const resolved = resolveRelativePath(
              previewContext.documentPath,
              classification.href,
            );
            const absolute = toAbsoluteIpcPath(resolved);
            if (!absolute) {
              notifyInvokeError(
                new Error("invalid-path"),
                (key) => t(key as "errors.invalidPath"),
                "errors.invalidPath",
              );
              break;
            }
            void openAuthorizedPath(absolute).catch((error: unknown) => {
              notifyInvokeError(error, (key) => t(key as "errors.invalidPath"));
            });
          }
          break;
        case "anchor": {
          const id = classification.href.slice(1);
          // Prefer outline slug/id parity with rehype-slug via assignUniqueSlugs.
          const line = resolveAnchorLine(previewContext.markdown, id);
          if (line == null) {
            document
              .getElementById(id)
              ?.scrollIntoView({ behavior: "smooth", block: "start" });
          }
          previewContext.onNavigateAnchor(id, line);
          break;
        }
        default:
          break;
      }
    },
    [classification, onClick, previewContext, t],
  );

  if (classification.kind === "blocked") {
    // A document opened without a local path has no base for relative links.
    // Keep them inert without marking them as unsafe or exposing author titles.
    const path = safeHref.trim().split(/[?#]/, 1)[0] ?? "";
    if (
      classification.reason === "no-document-context" &&
      path.length > 0 &&
      !/^[\\/]/.test(path) &&
      !path.includes(":")
    ) {
      return (
        <span className="preview-link" title={t("shell.diagnostics.fix.scope")}>
          {children}
        </span>
      );
    }
    return (
      <span
        className="preview-link preview-link--blocked"
        title={t("preview.link.blocked")}
      >
        {children}
      </span>
    );
  }

  const rel =
    classification.kind === "safe-external" ? "noopener noreferrer" : undefined;

  return (
    <a
      {...rest}
      href={safeHref}
      rel={rel}
      className="preview-link"
      onClick={handleClick}
      title={controlledTitle ?? undefined}
    >
      {children}
    </a>
  );
}
