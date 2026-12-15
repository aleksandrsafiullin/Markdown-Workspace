import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { getCommandRegistry } from "../../application/commands/command-registry";
import {
  filterShortcutReference,
  sortShortcutReference,
  type ShortcutReferenceEntry,
} from "../../domain/help/shortcut-reference";
import { HelpArticleDialog, type HelpArticleId } from "../settings/HelpArticleDialog";
import { formatShortcut } from "./format-shortcut";
import "./HelpHubDialog.css";

type HelpHubSection = "home" | "shortcuts";

interface HelpHubDialogProps {
  readonly onClose: () => void;
  readonly onShowOnboarding: () => void;
}

function collectShortcutEntries(): ShortcutReferenceEntry[] {
  return getCommandRegistry()
    .list()
    .map((command) => ({
      id: command.id,
      label: command.label,
      category: command.category,
      shortcuts: command.shortcuts,
    }));
}

export function HelpHubDialog({ onClose, onShowOnboarding }: HelpHubDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [section, setSection] = useState<HelpHubSection>("home");
  const [query, setQuery] = useState("");
  const [articleId, setArticleId] = useState<HelpArticleId | null>(null);
  const [entries, setEntries] = useState<ShortcutReferenceEntry[]>(() =>
    collectShortcutEntries(),
  );

  useFocusTrap(containerRef, {
    enabled: articleId === null,
    initialFocusRef: closeRef,
    onEscape: onClose,
  });

  useEffect(() => {
    const refresh = () => setEntries(collectShortcutEntries());
    refresh();
    return getCommandRegistry().subscribe(refresh);
  }, []);

  useEffect(() => {
    if (section === "shortcuts" && articleId === null) {
      window.requestAnimationFrame(() => {
        searchRef.current?.focus();
      });
    }
  }, [section, articleId]);

  const filtered = useMemo(
    () => sortShortcutReference(filterShortcutReference(entries, query)),
    [entries, query],
  );

  return (
    <>
      <div
        ref={containerRef}
        className="help-hub"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="help-hub-dialog"
        aria-hidden={articleId !== null || undefined}
        inert={articleId !== null ? true : undefined}
      >
        <button
          type="button"
          className="help-hub__backdrop"
          tabIndex={-1}
          aria-label={t("help.hub.close")}
          onClick={onClose}
        />
        <div className="help-hub__panel">
          <header className="help-hub__header">
            <h2 id={titleId}>{t("help.hub.title")}</h2>
            <button
              ref={closeRef}
              type="button"
              className="ui-button ui-button--ghost"
              onClick={onClose}
            >
              {t("help.hub.close")}
            </button>
          </header>
          <nav className="help-hub__nav" aria-label={t("help.hub.navLabel")}>
            <button
              type="button"
              className={
                section === "home"
                  ? "help-hub__nav-item help-hub__nav-item--active"
                  : "help-hub__nav-item"
              }
              aria-current={section === "home" ? "page" : undefined}
              onClick={() => setSection("home")}
            >
              {t("help.hub.sections.home")}
            </button>
            <button
              type="button"
              className={
                section === "shortcuts"
                  ? "help-hub__nav-item help-hub__nav-item--active"
                  : "help-hub__nav-item"
              }
              aria-current={section === "shortcuts" ? "page" : undefined}
              onClick={() => setSection("shortcuts")}
            >
              {t("help.hub.sections.shortcuts")}
            </button>
          </nav>
          <div className="help-hub__body">
            {section === "home" ? (
              <ul className="help-hub__topics">
                <li>
                  <button
                    type="button"
                    className="help-hub__topic"
                    aria-label={t("help.hub.topics.gettingStarted")}
                    onClick={() => {
                      onClose();
                      onShowOnboarding();
                    }}
                  >
                    <span className="help-hub__topic-title">
                      {t("help.hub.topics.gettingStarted")}
                    </span>
                    <span className="help-hub__topic-desc">
                      {t("help.hub.topics.gettingStartedDesc")}
                    </span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    className="help-hub__topic"
                    aria-label={t("help.hub.topics.shortcuts")}
                    onClick={() => setSection("shortcuts")}
                  >
                    <span className="help-hub__topic-title">
                      {t("help.hub.topics.shortcuts")}
                    </span>
                    <span className="help-hub__topic-desc">
                      {t("help.hub.topics.shortcutsDesc")}
                    </span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    className="help-hub__topic"
                    aria-label={t("help.hub.topics.privacy")}
                    onClick={() => setArticleId("privacy")}
                  >
                    <span className="help-hub__topic-title">
                      {t("help.hub.topics.privacy")}
                    </span>
                    <span className="help-hub__topic-desc">
                      {t("help.hub.topics.privacyDesc")}
                    </span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    className="help-hub__topic"
                    aria-label={t("help.hub.topics.dataSafety")}
                    onClick={() => setArticleId("data-safety")}
                  >
                    <span className="help-hub__topic-title">
                      {t("help.hub.topics.dataSafety")}
                    </span>
                    <span className="help-hub__topic-desc">
                      {t("help.hub.topics.dataSafetyDesc")}
                    </span>
                  </button>
                </li>
              </ul>
            ) : (
              <div className="help-hub__shortcuts">
                <label
                  className="help-hub__search-label"
                  htmlFor="help-hub-shortcut-search"
                >
                  {t("help.hub.shortcutSearch")}
                </label>
                <input
                  ref={searchRef}
                  id="help-hub-shortcut-search"
                  className="help-hub__search"
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("help.hub.shortcutSearchPlaceholder")}
                  autoComplete="off"
                  spellCheck={false}
                />
                <div className="help-hub__shortcut-status" aria-live="polite">
                  {filtered.length === 0
                    ? t("help.hub.shortcutNoResults")
                    : t("help.hub.shortcutCount", { count: filtered.length })}
                </div>
                <ul className="help-hub__shortcut-list">
                  {filtered.map((entry) => (
                    <li key={entry.id} className="help-hub__shortcut-row">
                      <div className="help-hub__shortcut-meta">
                        <span className="help-hub__shortcut-label">{entry.label}</span>
                        <span className="help-hub__shortcut-category">
                          {t(
                            `shell.commandPalette.categories.${entry.category}` as "shell.commandPalette.categories.file",
                          )}
                        </span>
                      </div>
                      <div className="help-hub__shortcut-keys">
                        {entry.shortcuts.map((shortcut) => (
                          <kbd key={shortcut}>{formatShortcut(shortcut)}</kbd>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>
      {articleId ? (
        <HelpArticleDialog
          key={articleId}
          articleId={articleId}
          onClose={() => setArticleId(null)}
        />
      ) : null}
    </>
  );
}
