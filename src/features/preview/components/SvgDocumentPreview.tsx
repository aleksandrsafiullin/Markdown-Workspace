import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { sanitizeStandaloneSvg } from "../../export/svg-sanitize";
import "./SvgDocumentPreview.css";

/**
 * Sanitized visual preview for standalone SVG documents (SVG-03).
 *
 * Document SVGs use the standalone strict sanitizer. In particular, style
 * elements and foreignObject are removed so an arbitrary SVG cannot restyle
 * app chrome or reintroduce active HTML when inserted into the WebView.
 *
 * Never inserts unsanitized source via `dangerouslySetInnerHTML`, and never uses
 * unsanitized `data:image/svg+xml` from editor text.
 */

interface SvgDocumentPreviewProps {
  readonly source: string;
  /** Optional path — used only for accessible naming / diagnostics. */
  readonly documentPath?: string | null;
  /** Filename shown as the graphic's accessible name. */
  readonly displayName?: string;
  readonly enabled: boolean;
  readonly previewScrollRef?: React.RefObject<HTMLElement | null>;
  readonly onPreviewScrollRef?: (node: HTMLElement | null) => void;
  /** Preview error string for status, or null when healthy / disabled. */
  readonly onRenderErrorChange?: (error: string | null) => void;
}

type PreviewPhase = "loading" | "ready" | "invalid" | "blocked";

/** Mirror Markdown preview worker debounce (`usePreviewRender`). */
const DEBOUNCE_MS = 200;

/**
 * When sanitize returns null, distinguish broken markup from security rejection.
 * Both paths must show non-crashing error UI — never blank “success”.
 */
function classifySanitizeFailure(source: string): "invalid" | "blocked" {
  const trimmed = source.trim();
  if (!trimmed || !trimmed.startsWith("<")) {
    return "invalid";
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(trimmed)) {
    return "blocked";
  }
  if (/<\s*script\b|\son[a-z-]+\s*=|javascript\s*:/i.test(trimmed)) {
    return "blocked";
  }
  return "invalid";
}

function accessibleName(
  displayName: string | undefined,
  documentPath: string | null | undefined,
): string {
  if (displayName && displayName.trim().length > 0) {
    return displayName.trim();
  }
  if (documentPath && documentPath.trim().length > 0) {
    const segments = documentPath.split(/[/\\]/);
    const leaf = segments[segments.length - 1];
    if (leaf) {
      return leaf;
    }
  }
  return "SVG";
}

export function SvgDocumentPreview({
  source,
  documentPath = null,
  displayName,
  enabled,
  previewScrollRef,
  onPreviewScrollRef,
  onRenderErrorChange,
}: SvgDocumentPreviewProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<PreviewPhase>("loading");
  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (prevEnabled !== enabled) {
    setPrevEnabled(enabled);
    if (!enabled) {
      setPhase("loading");
    }
  }

  const handlePaneRef = useCallback(
    (node: HTMLElement | null) => {
      if (previewScrollRef) {
        previewScrollRef.current = node;
      }
      onPreviewScrollRef?.(node);
    },
    [onPreviewScrollRef, previewScrollRef],
  );

  useEffect(() => {
    if (!enabled) {
      const host = containerRef.current;
      if (host) {
        host.innerHTML = "";
      }
      onRenderErrorChange?.(null);
      return;
    }

    let cancelled = false;

    const debounceTimer = setTimeout(() => {
      const host = containerRef.current;
      if (host) {
        host.innerHTML = "";
      }

      const trimmed = source.trim();
      if (!trimmed) {
        if (!cancelled) {
          setPhase("invalid");
          onRenderErrorChange?.(t("preview.svg.invalid"));
        }
        return;
      }

      const clean = sanitizeStandaloneSvg(source);
      if (cancelled) {
        return;
      }

      if (!clean || clean.trim().length === 0) {
        const kind = classifySanitizeFailure(source);
        setPhase(kind);
        onRenderErrorChange?.(
          t(kind === "blocked" ? "preview.svg.blocked" : "preview.svg.invalid"),
        );
        return;
      }

      const target = containerRef.current;
      if (!target) {
        setPhase("invalid");
        onRenderErrorChange?.(t("preview.svg.invalid"));
        return;
      }

      target.innerHTML = clean;
      setPhase("ready");
      onRenderErrorChange?.(null);
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
    };
  }, [enabled, onRenderErrorChange, source, t]);

  useEffect(() => {
    return () => {
      onRenderErrorChange?.(null);
    };
  }, [onRenderErrorChange]);

  const label = accessibleName(displayName, documentPath);
  const busy = enabled && phase === "loading";
  const className = [
    "svg-document-preview",
    phase === "loading" ? "svg-document-preview--loading" : null,
    phase === "invalid" || phase === "blocked" ? "svg-document-preview--error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section
      ref={handlePaneRef}
      className={className}
      aria-label={t("preview.title")}
      aria-busy={busy}
      hidden={!enabled}
      aria-hidden={!enabled}
    >
      {phase === "invalid" ? (
        <p className="svg-document-preview__error" role="status">
          {t("preview.svg.invalid")}
        </p>
      ) : null}
      {phase === "blocked" ? (
        <p className="svg-document-preview__error" role="status">
          {t("preview.svg.blocked")}
        </p>
      ) : null}
      <div
        ref={containerRef}
        className="svg-document-preview__graphic"
        role="img"
        aria-label={label}
        hidden={phase !== "ready"}
      />
    </section>
  );
}
