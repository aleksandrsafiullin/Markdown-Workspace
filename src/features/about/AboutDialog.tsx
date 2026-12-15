import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpRight } from "lucide-react";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import { useAppContext } from "../../app/providers/AppProviders";
import { requestSettingsFocus } from "../../application/shell/settings-focus";
import {
  runUpdaterCheck,
  runUpdaterInstallAndRestart,
} from "../../application/updates/run-updater";
import type { AvailableUpdate } from "../../infrastructure/tauri/updater-adapter";
import type { UpdaterErrorCode } from "../../domain/updates/updater-errors";
import {
  displayMetadataValue,
  formatBuildInfoClipboard,
  type BuildMetadata,
} from "../../domain/about/build-metadata";
import {
  AUTHOR_PROFILE,
  getSafeAuthorLinks,
  type AuthorProfileLinkId,
} from "../../domain/about/author-profile";
import { THIRD_PARTY_NOTICES_URL } from "../../domain/about/third-party-notices";
import {
  BuildMetadataUnavailableError,
  fetchBuildMetadata,
} from "../../infrastructure/tauri/build-metadata-adapter";
import { openExternalUrl } from "../../infrastructure/tauri/link-adapter";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import "./AboutDialog.css";

export type AboutDialogMode = "application" | "author";

interface AboutDialogProps {
  readonly onClose: () => void;
  readonly mode?: AboutDialogMode;
}

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly meta: BuildMetadata }
  | { readonly status: "error"; readonly messageKey: TranslationKey };

type UpdateUiState =
  | { readonly kind: "idle" }
  | { readonly kind: "checking" }
  | { readonly kind: "up_to_date" }
  | { readonly kind: "available"; readonly update: AvailableUpdate }
  | { readonly kind: "installing" }
  | { readonly kind: "deferred" }
  | { readonly kind: "error"; readonly code: UpdaterErrorCode };

function updaterErrorKey(code: UpdaterErrorCode): TranslationKey {
  switch (code) {
    case "disabled":
      return "about.updater.errors.disabled";
    case "browser_only":
      return "about.updater.errors.browserOnly";
    case "offline":
      return "about.updater.errors.offline";
    case "network":
      return "about.updater.errors.network";
    case "signature":
      return "about.updater.errors.signature";
    case "malformed":
      return "about.updater.errors.malformed";
    case "platform_mismatch":
      return "about.updater.errors.platformMismatch";
    case "dirty_blocked":
      return "about.updater.errors.dirtyBlocked";
    case "cancelled":
      return "about.updater.errors.cancelled";
    default:
      return "about.updater.errors.unknown";
  }
}

function updateStatusLabel(
  state: UpdateUiState,
  t: (key: TranslationKey) => string,
): string {
  switch (state.kind) {
    case "idle":
      return t("about.updater.status.idle");
    case "checking":
      return t("about.updater.status.checking");
    case "up_to_date":
      return t("about.updater.status.upToDate");
    case "available":
      return t("about.updater.status.available").replace(
        "{version}",
        state.update.version,
      );
    case "installing":
      return t("about.updater.status.installing");
    case "deferred":
      return t("about.updater.status.deferred");
    case "error":
      return t(updaterErrorKey(state.code));
  }
}

function authorLinkLabelKey(id: AuthorProfileLinkId): TranslationKey {
  switch (id) {
    case "github":
      return "about.author.links.github";
    case "linkedin":
      return "about.author.links.linkedin";
    case "website":
      return "about.author.links.website";
    case "travelTracker":
      return "about.author.links.travelTracker";
    case "grindpay":
      return "about.author.links.grindpay";
  }
}

export function AboutDialog({ onClose, mode = "application" }: AboutDialogProps) {
  const { t } = useTranslation();
  const { notifications, settings } = useAppContext();
  const titleId = useId();
  const applicationSectionId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(true);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [updateUi, setUpdateUi] = useState<UpdateUiState>({ kind: "idle" });
  const safeAuthorLinks = getSafeAuthorLinks();
  const profileLinks = safeAuthorLinks.filter(
    ({ id }) => id !== "travelTracker" && id !== "grindpay",
  );
  const appLinks = safeAuthorLinks.filter(
    ({ id }) => id === "travelTracker" || id === "grindpay",
  );

  useFocusTrap(containerRef, {
    initialFocusRef: closeRef,
    onEscape: onClose,
    restoreFocusRef,
  });

  useEffect(() => {
    if (mode !== "application") {
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const meta = await fetchBuildMetadata();
        if (!cancelled) {
          setState({ status: "ready", meta });
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        const messageKey: TranslationKey =
          error instanceof BuildMetadataUnavailableError
            ? "about.desktopOnly"
            : "about.loadError";
        setState({ status: "error", messageKey });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const copyBuildInfo = async () => {
    if (state.status !== "ready") {
      return;
    }
    try {
      await navigator.clipboard.writeText(formatBuildInfoClipboard(state.meta));
      notifications.show({
        id: `about-copy-${Date.now()}`,
        level: "info",
        message: t("about.copySuccess"),
      });
    } catch {
      notifications.show({
        id: `about-copy-fail-${Date.now()}`,
        level: "error",
        message: t("about.copyFailed"),
      });
    }
  };

  const openPrivacy = () => {
    restoreFocusRef.current = false;
    onClose();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        requestSettingsFocus({ category: "privacy" });
      });
    });
  };

  const openThirdPartyNotices = async () => {
    try {
      await openExternalUrl(THIRD_PARTY_NOTICES_URL);
    } catch {
      notifications.show({
        id: `about-notices-fail-${Date.now()}`,
        level: "error",
        message: t("about.thirdPartyOpenFailed"),
      });
    }
  };

  const openAuthorLink = async (href: string) => {
    try {
      await openExternalUrl(href);
    } catch {
      notifications.show({
        id: "about-author-open-fail",
        level: "error",
        message: t("about.author.openFailed"),
      });
    }
  };

  const checkUpdates = async () => {
    setUpdateUi({ kind: "checking" });
    const result = await runUpdaterCheck({
      automaticChecks: settings.updates.automaticChecks,
      source: "manual",
    });
    if (result.kind === "up_to_date") {
      setUpdateUi({ kind: "up_to_date" });
      notifications.show({
        id: `about-update-ok-${Date.now()}`,
        level: "info",
        message: t("about.updater.status.upToDate"),
      });
      return;
    }
    if (result.kind === "available") {
      setUpdateUi({ kind: "available", update: result.update });
      return;
    }
    const code = result.code;
    setUpdateUi({ kind: "error", code });
    notifications.show({
      id: `about-update-err-${Date.now()}`,
      level: code === "disabled" || code === "browser_only" ? "info" : "error",
      message: t(updaterErrorKey(code)),
    });
  };

  const deferUpdate = () => {
    setUpdateUi({ kind: "deferred" });
    notifications.show({
      id: `about-update-defer-${Date.now()}`,
      level: "info",
      message: t("about.updater.status.deferred"),
    });
  };

  const installUpdate = async () => {
    if (updateUi.kind !== "available") {
      return;
    }
    const pending = updateUi.update;
    setUpdateUi({ kind: "installing" });
    const result = await runUpdaterInstallAndRestart(pending);
    if (result.kind === "installed") {
      return;
    }
    if (result.kind === "blocked" && result.code === "dirty_blocked") {
      setUpdateUi({ kind: "available", update: pending });
      notifications.show({
        id: `about-update-dirty-${Date.now()}`,
        level: "info",
        message: t("about.updater.errors.dirtyBlocked"),
      });
      return;
    }
    setUpdateUi({ kind: "error", code: result.code });
    notifications.show({
      id: `about-update-install-err-${Date.now()}`,
      level: "error",
      message: t(updaterErrorKey(result.code)),
    });
  };

  const unknown = t("about.unknown");
  const busy = updateUi.kind === "checking" || updateUi.kind === "installing";
  const authorSection = (
    <section
      aria-label={t("about.author.profileLabel")}
      className="about-dialog__author"
      data-testid="about-author-content"
    >
      <section className="about-dialog__author-intro">
        <p className="about-dialog__author-name">{AUTHOR_PROFILE.displayName}</p>
        <p className="about-dialog__author-bio">{t("about.author.bio")}</p>
      </section>
      {profileLinks.length > 0 ? (
        <section className="about-dialog__author-contact">
          {mode === "author" ? (
            <>
              <h3 className="about-dialog__author-section-title">
                {t("about.author.contactTitle")}
              </h3>
              <p className="about-dialog__author-invitation">
                {t("about.author.invitation")}
              </p>
            </>
          ) : null}
          <div
            role="group"
            aria-label={t("about.author.linksLabel")}
            className="about-dialog__author-links"
          >
            {profileLinks.map(({ id, href }) => (
              <button
                key={id}
                type="button"
                className="about-dialog__author-link"
                aria-label={t(authorLinkLabelKey(id))}
                onClick={() => {
                  void openAuthorLink(href);
                }}
              >
                {t(authorLinkLabelKey(id))}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {mode === "author" && appLinks.length > 0 ? (
        <section>
          <h3 className="about-dialog__author-section-title">
            {t("about.author.appsTitle")}
          </h3>
          <ul className="about-dialog__app-list">
            {appLinks.map(({ id, href }) => (
              <li key={id}>
                <button
                  type="button"
                  className="about-dialog__app-link"
                  onClick={() => {
                    void openAuthorLink(href);
                  }}
                >
                  <span className="about-dialog__app-details">
                    <span className="about-dialog__app-name">
                      {t(authorLinkLabelKey(id))}
                    </span>
                    <span className="about-dialog__app-store">
                      {t("about.author.appStore")}
                    </span>
                  </span>
                  <ArrowUpRight size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );

  return (
    <div
      ref={containerRef}
      className="about-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="about-dialog"
      data-mode={mode}
    >
      <button
        type="button"
        className="about-dialog__backdrop"
        tabIndex={-1}
        aria-label={t("about.close")}
        onClick={onClose}
      />
      <div className="about-dialog__panel">
        <header className="about-dialog__header">
          <h2 id={titleId}>
            {mode === "author" ? t("about.author.dialogTitle") : t("about.title")}
          </h2>
          <button
            ref={closeRef}
            type="button"
            className="ui-button ui-button--ghost"
            onClick={onClose}
          >
            {t("about.close")}
          </button>
        </header>
        <div className="about-dialog__body">
          {mode === "application" ? (
            <section aria-labelledby={applicationSectionId}>
              <h3 id={applicationSectionId} className="about-dialog__section-title">
                {t("about.sections.application")}
              </h3>
              <p className="about-dialog__product">{t("about.productName")}</p>
              {state.status === "loading" ? (
                <p className="about-dialog__status" aria-live="polite">
                  {t("about.loading")}
                </p>
              ) : null}
              {state.status === "error" ? (
                <p className="about-dialog__error" role="alert">
                  {t(state.messageKey)}
                </p>
              ) : null}
              {state.status === "ready" ? (
                <dl className="about-dialog__meta">
                  <div>
                    <dt>{t("about.fields.version")}</dt>
                    <dd>{state.meta.version}</dd>
                  </div>
                  <div>
                    <dt>{t("about.fields.gitCommit")}</dt>
                    <dd>{displayMetadataValue(state.meta.gitCommit, unknown)}</dd>
                  </div>
                  <div>
                    <dt>{t("about.fields.buildTimeUtc")}</dt>
                    <dd>{displayMetadataValue(state.meta.buildTimeUtc, unknown)}</dd>
                  </div>
                  <div>
                    <dt>{t("about.fields.targetTriple")}</dt>
                    <dd>{displayMetadataValue(state.meta.targetTriple, unknown)}</dd>
                  </div>
                  <div>
                    <dt>{t("about.fields.updateChannel")}</dt>
                    <dd>{state.meta.updateChannel}</dd>
                  </div>
                  <div>
                    <dt>{t("about.fields.updateStatus")}</dt>
                    <dd aria-live="polite">
                      {import.meta.env.VITE_MW_MANUAL_BETA === "1"
                        ? t("about.updater.manualBeta")
                        : updateStatusLabel(updateUi, t)}
                    </dd>
                  </div>
                </dl>
              ) : null}
              {updateUi.kind === "available" ? (
                <div
                  className="about-dialog__update"
                  data-testid="about-update-available"
                >
                  <p className="about-dialog__update-title">
                    {t("about.updater.availableTitle").replace(
                      "{version}",
                      updateUi.update.version,
                    )}
                  </p>
                  {updateUi.update.body ? (
                    <pre className="about-dialog__notes">{updateUi.update.body}</pre>
                  ) : (
                    <p className="about-dialog__status">{t("about.updater.noNotes")}</p>
                  )}
                  <div className="about-dialog__update-actions">
                    <Button
                      type="button"
                      variant="primary"
                      disabled={busy}
                      onClick={() => void installUpdate()}
                    >
                      {t("about.actions.installUpdate")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={deferUpdate}
                    >
                      {t("about.actions.deferUpdate")}
                    </Button>
                  </div>
                </div>
              ) : null}
              <p className="about-dialog__copyright">{t("about.copyright")}</p>
              <p className="about-dialog__third-party">{t("about.thirdPartyStub")}</p>
            </section>
          ) : null}
          {authorSection}
        </div>
        {mode === "application" ? (
          <footer className="about-dialog__footer">
            <Button
              type="button"
              variant="ghost"
              disabled={state.status !== "ready"}
              onClick={() => void copyBuildInfo()}
            >
              {t("about.actions.copyBuildInfo")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => void openThirdPartyNotices()}
            >
              {t("about.actions.openThirdPartyNotices")}
            </Button>
            <Button type="button" variant="ghost" onClick={openPrivacy}>
              {t("about.actions.openPrivacy")}
            </Button>
            {import.meta.env.VITE_MW_MANUAL_BETA !== "1" ? (
              <Button
                type="button"
                variant="ghost"
                disabled={state.status !== "ready" || busy}
                onClick={() => void checkUpdates()}
              >
                {t("about.actions.checkUpdates")}
              </Button>
            ) : null}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
