import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TranslationKey } from "../../../infrastructure/localization/keys";
import { savePreviewMedia } from "../../../application/preview/save-preview-media";
import { downloadBlob } from "../../../infrastructure/browser/browser-download";
import { selectSaveLease } from "../../../infrastructure/tauri/document-io-adapter";
import { isTauri } from "../../../infrastructure/tauri/is-tauri";
import { createPreviewMediaWriteAdapter } from "../../../infrastructure/tauri/preview-media-write-adapter";
import { renderMermaidSecurely } from "../../../infrastructure/mermaid/secure-mermaid-render";
import { sanitizePreviewSvg } from "../mermaid-svg-sanitize";
import { sanitizeStandaloneSvg } from "../../export/svg-sanitize";
import { copyImageToClipboard } from "../media/clipboard-image";
import { extractMermaidSvgForLeave } from "../media/extract-mermaid-svg";
import { SVG_TO_PNG_MIN_EDGE, svgToPngBlob } from "../media/svg-to-png";

interface MermaidBlockProps {
  readonly source: string;
  readonly sourceLine?: string;
}

type RenderPhase = "loading" | "ready" | "error";

type ActionFeedback =
  | { readonly kind: "idle" }
  | { readonly kind: "copied" }
  | { readonly kind: "error"; readonly messageKey: TranslationKey };

const COPY_FEEDBACK_MS = 2000;
const DEFAULT_SVG_NAME = "mermaid-diagram.svg";

/** Mermaid leave is SVG-only — PNG raster at intrinsic ~300px is unusable. */
const MERMAID_SAVE_FILTERS = [{ name: "SVG", extensions: ["svg"] }] as const;

const previewMediaWritePort = createPreviewMediaWriteAdapter();

/** Module-global counter — suite `04` mounts two blocks; per-instance refs collide (W2). */
let mermaidRenderSeq = 0;

function nextMermaidRenderId(): string {
  mermaidRenderSeq += 1;
  return `mw-mermaid-${mermaidRenderSeq}`;
}

function readAppTheme(): "dark" | "default" {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "default";
}

/**
 * Prepare leave SVG from the already preview-sanitized DOM.
 *
 * Render path already ran preview sanitize for on-screen labels. Standalone
 * output is intentionally stricter and has no normalized/preview fallback.
 */
function normalizeMermaidLeaveMarkup(markup: string): string {
  let next = markup.replace(/foreignobject/gi, "foreignObject");
  // HTML DOM serialization can emit duplicate xmlns on the same element
  // (`xmlns redefined` — browsers/Quick Look refuse to render).
  next = next.replace(/(\sxmlns(?::[\w-]+)?\s*=\s*(["'])[^"']*\2)\s*\1/g, "$1");
  return next;
}

function prepareMermaidLeaveSvg(host: HTMLElement | null): string | null {
  const stamped = extractMermaidSvgForLeave(host);
  if (!stamped) {
    return null;
  }
  const normalized = normalizeMermaidLeaveMarkup(stamped);
  const cleaned = sanitizeStandaloneSvg(normalized);
  if (cleaned) {
    return normalizeMermaidLeaveMarkup(cleaned);
  }
  return null;
}

export function MermaidBlock({ source, sourceLine }: MermaidBlockProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<RenderPhase>("loading");
  const [theme, setTheme] = useState<"dark" | "default">(readAppTheme);
  const [feedback, setFeedback] = useState<ActionFeedback>({ kind: "idle" });
  const [busyAction, setBusyAction] = useState<"copy" | "save" | null>(null);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renderKey = `${theme}::${source}`;
  const [prevRenderKey, setPrevRenderKey] = useState(renderKey);
  if (prevRenderKey !== renderKey) {
    setPrevRenderKey(renderKey);
    setPhase("loading");
    setFeedback({ kind: "idle" });
  }

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      setTheme(readAppTheme());
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) {
        clearTimeout(copyResetRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const renderToken = nextMermaidRenderId();
    const host = containerRef.current;

    if (host) {
      host.innerHTML = "";
    }

    void (async () => {
      try {
        const rendered = await renderMermaidSecurely(renderToken, source, theme);
        if (!rendered) {
          throw new Error("mermaid-render-rejected");
        }
        const { svg } = rendered;
        if (cancelled) {
          return;
        }
        const clean = sanitizePreviewSvg(svg);
        if (!clean || clean.trim().length === 0) {
          setPhase("error");
          return;
        }
        const target = containerRef.current;
        if (!target) {
          setPhase("error");
          return;
        }
        target.innerHTML = clean;
        setPhase("ready");
      } catch {
        if (!cancelled) {
          setPhase("error");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [source, theme]);

  const showCopied = useCallback(() => {
    setFeedback({ kind: "copied" });
    if (copyResetRef.current) {
      clearTimeout(copyResetRef.current);
    }
    copyResetRef.current = setTimeout(() => {
      setFeedback({ kind: "idle" });
      copyResetRef.current = null;
    }, COPY_FEEDBACK_MS);
  }, []);

  const showError = useCallback((messageKey: TranslationKey) => {
    setFeedback({ kind: "error", messageKey });
  }, []);

  const handleCopy = useCallback(async () => {
    if (phase !== "ready" || busyAction) {
      return;
    }
    setBusyAction("copy");
    try {
      // Rasterize leave SVG (FO labels kept). Office/Notes/chat need image/png —
      // SVG/text clipboard leaves Paste disabled.
      const leaveSvg = prepareMermaidLeaveSvg(rootRef.current);
      if (!leaveSvg) {
        showError("preview.mermaid.copyFailed");
        return;
      }

      const dpr =
        typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
          ? Math.max(1, window.devicePixelRatio)
          : 1;
      const png = await svgToPngBlob(leaveSvg, {
        scale: Math.max(2, dpr),
        minEdge: SVG_TO_PNG_MIN_EDGE,
        // Opaque bg — transparent PNG often pastes as empty/black in PPT/Notes.
        background: theme === "dark" ? "#1e1e2e" : "#ffffff",
      });
      if (!png.ok) {
        showError("preview.mermaid.copyFailed");
        return;
      }

      const outcome = await copyImageToClipboard({ png: png.blob });
      if (outcome.kind === "copied") {
        showCopied();
        return;
      }
      showError("preview.mermaid.copyFailed");
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, phase, showCopied, showError, theme]);

  const handleSave = useCallback(async () => {
    if (phase !== "ready" || busyAction) {
      return;
    }
    setBusyAction("save");
    try {
      const leaveSvg = prepareMermaidLeaveSvg(rootRef.current);
      if (!leaveSvg) {
        showError("preview.mermaid.saveFailed");
        return;
      }

      const saveDialogTitle = t("preview.mermaid.saveDialogTitle");
      const blob = new Blob([leaveSvg], {
        type: "image/svg+xml;charset=utf-8",
      });

      if (!isTauri()) {
        const outcome = await savePreviewMedia(
          {
            blob,
            mediaKind: "svg",
            defaultName: DEFAULT_SVG_NAME,
            filters: [...MERMAID_SAVE_FILTERS],
            saveDialogTitle,
          },
          {
            writePort: previewMediaWritePort,
            downloadBlob,
            isTauri,
            selectSaveLease,
          },
        );
        if (outcome.kind === "cancelled") {
          return;
        }
        if (outcome.kind === "failed") {
          showError("preview.mermaid.saveFailed");
        }
        return;
      }

      const outcome = await savePreviewMedia(
        {
          blob,
          mediaKind: "svg",
          defaultName: DEFAULT_SVG_NAME,
          filters: [...MERMAID_SAVE_FILTERS],
          saveDialogTitle,
        },
        {
          writePort: previewMediaWritePort,
          downloadBlob,
          isTauri,
          selectSaveLease,
        },
      );
      if (outcome.kind === "cancelled") {
        return;
      }
      if (outcome.kind === "failed") {
        showError("preview.mermaid.saveFailed");
      }
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, phase, showError, t]);

  const busy = phase === "loading";
  const className = [
    "mermaid-block",
    phase === "loading" ? "mermaid-block--loading" : null,
    phase === "error" ? "mermaid-block--error" : null,
  ]
    .filter(Boolean)
    .join(" ");

  const copied = feedback.kind === "copied";
  const liveMessage =
    feedback.kind === "copied"
      ? t("preview.mermaid.copiedAria")
      : feedback.kind === "error"
        ? t(feedback.messageKey)
        : "";

  return (
    <div
      ref={rootRef}
      className={className}
      data-source-line={sourceLine}
      aria-busy={busy}
    >
      {phase === "ready" ? (
        <div className="mermaid-block__toolbar">
          <span className="mermaid-block__label">{t("preview.mermaid.label")}</span>
          <div className="mermaid-block__actions">
            <button
              type="button"
              className={
                copied
                  ? "mermaid-block__copy mermaid-block__copy--copied"
                  : "mermaid-block__copy"
              }
              data-testid="mermaid-copy"
              aria-label={
                copied ? t("preview.mermaid.copiedAria") : t("preview.mermaid.copyAria")
              }
              disabled={busyAction !== null}
              onClick={(event) => {
                event.stopPropagation();
                void handleCopy();
              }}
            >
              {copied ? t("preview.mermaid.copied") : t("preview.mermaid.copy")}
            </button>
            <button
              type="button"
              className="mermaid-block__save"
              data-testid="mermaid-save"
              aria-label={t("preview.mermaid.saveAria")}
              disabled={busyAction !== null}
              onClick={(event) => {
                event.stopPropagation();
                void handleSave();
              }}
            >
              {t("preview.mermaid.save")}
            </button>
          </div>
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </span>
      {feedback.kind === "error" ? (
        <p
          className="mermaid-block__feedback"
          role="status"
          data-testid="mermaid-action-error"
        >
          {t(feedback.messageKey)}
        </p>
      ) : null}
      {phase === "loading" ? (
        <p className="mermaid-block__loading">{t("preview.mermaid.loading")}</p>
      ) : null}
      {phase === "error" ? (
        <>
          <p>{t("preview.mermaid.error")}</p>
          <pre className="mermaid-block__source">{source}</pre>
        </>
      ) : null}
      <div
        ref={containerRef}
        className="mermaid-block__diagram"
        hidden={phase !== "ready"}
      />
    </div>
  );
}
