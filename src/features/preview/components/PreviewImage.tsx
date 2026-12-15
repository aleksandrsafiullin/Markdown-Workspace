import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import type { TranslationKey } from "../../../infrastructure/localization/keys";
import { savePreviewMedia } from "../../../application/preview/save-preview-media";
import { downloadBlob } from "../../../infrastructure/browser/browser-download";
import { selectSaveLease } from "../../../infrastructure/tauri/document-io-adapter";
import { isTauri } from "../../../infrastructure/tauri/is-tauri";
import { createPreviewMediaWriteAdapter } from "../../../infrastructure/tauri/preview-media-write-adapter";
import { readAuthorizedAsset } from "../../../infrastructure/tauri/asset-adapter";
import { classifyUrl, resolveRelativePath } from "../../../domain/preview/url-policy";
import type { PreviewContextValue } from "../preview-context";
import {
  allow,
  allowAll,
  getRemoteImageAllowlistRevision,
  shouldLoadRemoteImage,
  subscribeRemoteImageAllowlist,
} from "../../../application/preview/remote-image-allowlist";
import { copyImageToClipboard } from "../media/clipboard-image";
import {
  rasterBlobToPng,
  resolvePreviewImageLeaveBytes,
  saveFiltersForMediaKind,
} from "../media/preview-image-export";

interface PreviewImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  readonly previewContext: PreviewContextValue;
}

type ImageStatus = "loading" | "ready" | "blocked" | "error";

type ActionFeedback =
  | { readonly kind: "idle" }
  | { readonly kind: "copied" }
  | { readonly kind: "error"; readonly messageKey: TranslationKey };

const COPY_FEEDBACK_MS = 2000;

const previewMediaWritePort = createPreviewMediaWriteAdapter();

export function PreviewImage({ src, alt, previewContext, ...rest }: PreviewImageProps) {
  const { t } = useTranslation();
  const imgRef = useRef<HTMLImageElement>(null);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rawSrc = typeof src === "string" ? src : "";
  const classification = useMemo(
    () => classifyUrl(rawSrc, previewContext.documentPath),
    [previewContext.documentPath, rawSrc],
  );
  const allowlistRevision = useSyncExternalStore(
    subscribeRemoteImageAllowlist,
    getRemoteImageAllowlistRevision,
    getRemoteImageAllowlistRevision,
  );
  const loadRemote =
    classification.kind === "remote-image" &&
    shouldLoadRemoteImage(
      previewContext.remoteImagePolicy,
      previewContext.documentId,
      classification.href,
    );
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState<ImageStatus>(() => {
    if (!rawSrc) {
      return "error";
    }
    if (classification.kind === "remote-image") {
      return loadRemote ? "ready" : "blocked";
    }
    if (classification.kind === "relative-asset" && previewContext.documentPath) {
      return "loading";
    }
    return "error";
  });
  const [feedback, setFeedback] = useState<ActionFeedback>({ kind: "idle" });
  const [busyAction, setBusyAction] = useState<"copy" | "save" | null>(null);

  useEffect(() => {
    if (classification.kind !== "relative-asset" || !previewContext.documentPath) {
      return;
    }
    let cancelled = false;
    const absolute = resolveRelativePath(
      previewContext.documentPath,
      classification.href,
    );
    void readAuthorizedAsset(absolute)
      .then((asset) => {
        if (!cancelled) {
          setResolvedSrc(asset.dataUrl);
          setLocalStatus("ready");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLocalStatus("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [classification, previewContext.documentPath]);

  const status = useMemo(() => {
    if (classification.kind === "remote-image") {
      // The external-store revision is a render token for allowlist changes.
      // It is monotonic by contract, so a negative value fails closed.
      if (allowlistRevision < 0) {
        return "blocked";
      }
      return loadRemote ? "ready" : "blocked";
    }
    return localStatus;
  }, [allowlistRevision, classification.kind, loadRemote, localStatus]);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) {
        clearTimeout(copyResetRef.current);
      }
    };
  }, []);

  const remoteSrc =
    classification.kind === "remote-image" && loadRemote ? classification.href : null;
  const imageSrc = resolvedSrc ?? remoteSrc;

  const showUnblockActions =
    classification.kind === "remote-image" &&
    previewContext.remoteImagePolicy === "ask" &&
    previewContext.documentId != null;

  const handleUnblockThis = useCallback(
    (event: React.MouseEvent | React.KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (!previewContext.documentId || classification.kind !== "remote-image") {
        return;
      }
      allow(previewContext.documentId, classification.href);
    },
    [classification, previewContext.documentId],
  );

  const handleUnblockAll = useCallback(
    (event: React.MouseEvent | React.KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (!previewContext.documentId) {
        return;
      }
      allowAll(previewContext.documentId);
    },
    [previewContext.documentId],
  );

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
    if (status !== "ready" || !imageSrc || busyAction) {
      return;
    }
    setBusyAction("copy");
    try {
      const resolved = await resolvePreviewImageLeaveBytes({
        imageSrc,
        imgEl: imgRef.current,
      });
      if (!resolved.ok) {
        showError("preview.image.copyFailed");
        return;
      }

      // Prefer original MIME (JPEG/WebP/GIF when clipboard accepts); else PNG.
      let outcome = await copyImageToClipboard(resolved.value.blob);
      if (outcome.kind !== "copied" && resolved.value.mediaKind !== "png") {
        const png = await rasterBlobToPng(resolved.value.blob);
        if (png) {
          outcome = await copyImageToClipboard({ png });
        }
      }

      if (outcome.kind === "copied") {
        showCopied();
        return;
      }
      showError("preview.image.copyFailed");
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, imageSrc, showCopied, showError, status]);

  const handleSave = useCallback(async () => {
    if (status !== "ready" || !imageSrc || busyAction) {
      return;
    }
    setBusyAction("save");
    try {
      const resolved = await resolvePreviewImageLeaveBytes({
        imageSrc,
        imgEl: imgRef.current,
      });
      if (!resolved.ok) {
        showError("preview.image.saveFailed");
        return;
      }

      const outcome = await savePreviewMedia(
        {
          blob: resolved.value.blob,
          mediaKind: resolved.value.mediaKind,
          defaultName: resolved.value.defaultName,
          filters: [...saveFiltersForMediaKind(resolved.value.mediaKind)],
          saveDialogTitle: t("preview.image.saveDialogTitle"),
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
        showError("preview.image.saveFailed");
      }
    } finally {
      setBusyAction(null);
    }
  }, [busyAction, imageSrc, showError, status, t]);

  if (status === "blocked") {
    return (
      <span className="preview-image preview-image--blocked">
        <span role="img" aria-label={alt ?? t("preview.image.remoteBlocked")}>
          {t("preview.image.remoteBlocked")}
        </span>
        {showUnblockActions ? (
          <span className="preview-image__unblock">
            <button
              type="button"
              className="preview-image__unblock-btn"
              data-testid="preview-image-unblock-this"
              aria-label={t("preview.image.unblockThisAria")}
              onClick={handleUnblockThis}
            >
              {t("preview.image.unblockThis")}
            </button>
            <button
              type="button"
              className="preview-image__unblock-btn"
              data-testid="preview-image-unblock-all"
              aria-label={t("preview.image.unblockAllAria")}
              onClick={handleUnblockAll}
            >
              {t("preview.image.unblockAll")}
            </button>
          </span>
        ) : null}
      </span>
    );
  }

  if (status === "error") {
    return (
      <span
        className="preview-image preview-image--error"
        role="img"
        aria-label={alt ?? ""}
      >
        {t("preview.image.missing")}
      </span>
    );
  }

  if (status === "loading" || !imageSrc) {
    return <span className="preview-image preview-image--loading" aria-busy="true" />;
  }

  const copied = feedback.kind === "copied";
  const liveMessage =
    feedback.kind === "copied"
      ? t("preview.image.copiedAria")
      : feedback.kind === "error"
        ? t(feedback.messageKey)
        : "";

  return (
    <span className="preview-image-wrap">
      <img
        {...rest}
        ref={imgRef}
        src={imageSrc}
        alt={alt ?? ""}
        className="preview-image"
        loading="lazy"
        referrerPolicy={remoteSrc ? "no-referrer" : rest.referrerPolicy}
        onError={() => {
          setLocalStatus("error");
          setResolvedSrc(null);
        }}
      />
      <span className="preview-image__overlay">
        <button
          type="button"
          className={
            copied
              ? "preview-image__copy preview-image__copy--copied"
              : "preview-image__copy"
          }
          data-testid="preview-image-copy"
          aria-label={
            copied ? t("preview.image.copiedAria") : t("preview.image.copyAria")
          }
          disabled={busyAction !== null}
          onClick={(event) => {
            event.stopPropagation();
            void handleCopy();
          }}
        >
          {copied ? t("preview.image.copied") : t("preview.image.copy")}
        </button>
        <button
          type="button"
          className="preview-image__save"
          data-testid="preview-image-save"
          aria-label={t("preview.image.saveAria")}
          disabled={busyAction !== null}
          onClick={(event) => {
            event.stopPropagation();
            void handleSave();
          }}
        >
          {t("preview.image.save")}
        </button>
      </span>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </span>
      {feedback.kind === "error" ? (
        <span
          className="preview-image__feedback"
          role="status"
          data-testid="preview-image-action-error"
        >
          {t(feedback.messageKey)}
        </span>
      ) : null}
    </span>
  );
}
