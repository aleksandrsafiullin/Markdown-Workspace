import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { notifyInvokeError } from "../../application/notifications/notify-invoke-error";
import { classifyUrl } from "../../domain/preview/url-policy";
import type { PreviewTheme } from "../../domain/settings/app-settings-v1";
import { openExternalUrl } from "../../infrastructure/tauri/link-adapter";

export interface PrintDocumentProps {
  readonly theme: PreviewTheme;
  /**
   * Article markup produced by `preparePrintDocument`: `processMarkdown`
   * (rehype-sanitize + `previewSanitizeSchema`) → export HAST transforms →
   * `hast-util-to-html`. Raw Markdown or unsanitized HTML must never reach this prop.
   */
  readonly html: string;
}

/**
 * Printable tree, portaled to `document.body` so it is a **sibling of `#root`** (D11).
 * `@media print { #root { display: none } }` therefore hides the application chrome
 * without hiding the document.
 */
export function PrintDocument({ theme, html }: PrintDocumentProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();

  /*
   * The article is plain sanitized HTML, so its anchors are real anchors and a click
   * would navigate the application webview itself — which has no address bar and no back
   * button, so an untrusted document could replace the app (P8-02 review H1). Navigation
   * is always cancelled; http(s) and `mailto:` targets are handed to the OS through the
   * same constrained opener the preview uses. Listeners are native and capturing so
   * nothing inside the injected markup can pre-empt them.
   */
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) {
      return undefined;
    }
    const onActivate = (event: MouseEvent) => {
      const { target } = event;
      if (!(target instanceof Element)) {
        return;
      }
      const anchor = target.closest("a[href]");
      if (!anchor) {
        return;
      }
      event.preventDefault();
      const classification = classifyUrl(anchor.getAttribute("href") ?? "", null);
      if (classification.kind === "safe-external" || classification.kind === "mailto") {
        void openExternalUrl(classification.href).catch((error: unknown) => {
          notifyInvokeError(error, (key) => t(key as "errors.invalidPath"));
        });
      }
    };
    surface.addEventListener("click", onActivate, { capture: true });
    surface.addEventListener("auxclick", onActivate, { capture: true });
    return () => {
      surface.removeEventListener("click", onActivate, { capture: true });
      surface.removeEventListener("auxclick", onActivate, { capture: true });
    };
  }, [t]);

  return createPortal(
    <div className="mw-print" data-testid="print-surface" ref={surfaceRef}>
      <article
        className={`mw-export mw-export--${theme}`}
        id="mw-print-root"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>,
    document.body,
  );
}
