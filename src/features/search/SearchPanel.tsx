import { useEffect, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Type } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspaceSearch } from "../../application/search/use-workspace-search";
import type { SearchService } from "../../application/search/search-store";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import { useWorkspaceStore } from "../../application/workspace/workspace-store";
import { getFocusableElements } from "../../components/a11y/focus-trap";
import { IconButton } from "../../components/ui/IconButton";
import { SEARCH_RESULT_ROW_HEIGHT_PX } from "../../domain/search/search-result-rows";
import { MAX_SEARCH_RESULTS } from "../../domain/search/workspace-search";
import "./SearchPanel.css";

interface SearchPanelProps {
  readonly inputRef?: React.RefObject<HTMLInputElement | null>;
  readonly searchServiceOverride?: SearchService;
}

const iconProps = {
  size: 12 as const,
  "aria-hidden": true as const,
};

export function SearchPanel({ inputRef, searchServiceOverride }: SearchPanelProps) {
  const { t } = useTranslation();
  const workspaceRoots = useWorkspaceStore((state) => state.session.roots);
  const roots = useMemo(
    () =>
      workspaceRoots
        .filter((root) => root.authorized)
        .map((root) => root.canonicalPath),
    [workspaceRoots],
  );
  const {
    query,
    options,
    status,
    rows,
    matchCount,
    truncated,
    error,
    focusedIndex,
    setQuery,
    toggleOption,
    setPathGlob,
    cancelSearch,
    setFocusedIndex,
    moveFocus,
  } = useWorkspaceSearch(roots, searchServiceOverride);

  const panelRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement>(null);
  const queryInputRef = inputRef ?? localInputRef;

  // TanStack Virtual returns unstable function refs; safe for this scroll container.
  // eslint-disable-next-line react-hooks/incompatible-library -- virtualization API by design
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => resultsRef.current,
    estimateSize: () => SEARCH_RESULT_ROW_HEIGHT_PX,
    overscan: 10,
  });

  useEffect(() => {
    if (focusedIndex >= 0 && focusedIndex < rows.length) {
      virtualizer.scrollToIndex(focusedIndex, { align: "auto" });
    }
    // virtualizer identity changes each render by design; scroll when focus/rows change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TanStack Virtual API
  }, [focusedIndex, rows.length]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") {
        return;
      }
      const focusable = getFocusableElements(panel);
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    panel.addEventListener("keydown", onKeyDown);
    return () => {
      panel.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const openResult = async (index: number) => {
    const row = rows[index];
    if (!row) {
      return;
    }
    await navigationHistoryService.navigateTo({
      path: row.match.path,
      line: row.match.lineNumber,
      column: row.match.column,
      matchLength: row.match.matchText.length,
      source: "search",
    });
  };

  const handleResultsKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (rows.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(-1);
      return;
    }
    if (event.key === "Enter" && focusedIndex >= 0) {
      event.preventDefault();
      void openResult(focusedIndex);
    }
  };

  const statusMessage = useMemo(() => {
    if (status === "loading") {
      return t("shell.search.loading");
    }
    if (status === "error") {
      if (error?.messageKey) {
        return t(error.messageKey as "shell.search.error");
      }
      return t("shell.search.error");
    }
    if (status === "done" && rows.length === 0) {
      return t("shell.search.noResults");
    }
    if (matchCount > 0) {
      return t("shell.search.resultCount", { count: matchCount });
    }
    return null;
  }, [error, matchCount, rows.length, status, t]);

  const showTruncated = truncated || matchCount >= MAX_SEARCH_RESULTS;

  return (
    <section
      ref={panelRef}
      className="search-panel"
      role="search"
      aria-label={t("shell.search.label")}
    >
      <form className="search-panel__form" onSubmit={(event) => event.preventDefault()}>
        <div className="search-panel__query-row">
          <label className="sr-only" htmlFor="workspace-search-query">
            {t("shell.search.query")}
          </label>
          <input
            ref={queryInputRef}
            id="workspace-search-query"
            type="search"
            className="search-panel__query"
            value={query}
            placeholder={t("shell.search.queryPlaceholder")}
            onChange={(event) => setQuery(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-controls="workspace-search-results"
            aria-describedby="workspace-search-status"
          />
          <button
            type="button"
            className="search-panel__cancel"
            onClick={cancelSearch}
            disabled={status !== "loading" && query.length === 0}
            aria-label={t("shell.search.cancel")}
          >
            {t("shell.search.cancel")}
          </button>
        </div>
        <fieldset className="search-panel__options">
          <legend className="sr-only">{t("shell.search.options")}</legend>
          <div className="search-panel__option-toggles" role="group">
            <IconButton
              className="search-panel__option-toggle"
              label={t("shell.search.caseSensitive")}
              aria-pressed={options.caseSensitive}
              onClick={() => toggleOption("caseSensitive")}
            >
              <Type {...iconProps} data-icon="textformat-size" />
            </IconButton>
            <IconButton
              className="search-panel__option-toggle"
              label={t("shell.search.wholeWord")}
              aria-pressed={options.wholeWord}
              onClick={() => toggleOption("wholeWord")}
            >
              <span className="search-panel__option-toggle-glyph" aria-hidden="true">
                W
              </span>
            </IconButton>
            <IconButton
              className="search-panel__option-toggle"
              label={t("shell.search.regex")}
              aria-pressed={options.useRegex}
              onClick={() => toggleOption("useRegex")}
            >
              <span className="search-panel__option-toggle-glyph" aria-hidden="true">
                .*
              </span>
            </IconButton>
          </div>
          <label className="search-panel__glob">
            <span className="search-panel__glob-label">{t("shell.search.glob")}</span>
            <input
              type="text"
              className="search-panel__glob-input"
              value={options.pathGlob ?? ""}
              placeholder={t("shell.search.globPlaceholder")}
              onChange={(event) => setPathGlob(event.target.value)}
              spellCheck={false}
              aria-label={t("shell.search.glob")}
            />
          </label>
        </fieldset>
      </form>

      <div
        id="workspace-search-status"
        className={
          status === "error"
            ? "search-panel__status search-panel__status--error"
            : "search-panel__status"
        }
        aria-live="polite"
      >
        {statusMessage}
        {showTruncated ? (
          <p>{t("shell.search.truncated", { limit: MAX_SEARCH_RESULTS })}</p>
        ) : null}
      </div>

      {query.trim().length === 0 ? (
        <p className="search-panel__empty">{t("shell.search.prompt")}</p>
      ) : null}

      <div
        ref={resultsRef}
        id="workspace-search-results"
        className="search-panel__viewport"
        role="listbox"
        aria-label={t("shell.search.results")}
        aria-busy={status === "loading"}
        tabIndex={rows.length > 0 ? 0 : -1}
        aria-hidden={rows.length === 0}
        onKeyDown={handleResultsKeyDown}
      >
        {rows.length > 0 ? (
          <div
            className="search-panel__list"
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) {
                return null;
              }
              const isFocused = virtualRow.index === focusedIndex;
              const { match } = row;
              const linePrefix = match.lineText.slice(0, Math.max(0, match.column - 1));
              const lineSuffix = match.lineText.slice(
                Math.max(0, match.column - 1 + match.matchText.length),
              );

              return (
                <div
                  key={row.key}
                  className="search-panel__row"
                  style={{
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={isFocused}
                    tabIndex={isFocused ? 0 : -1}
                    className={
                      isFocused
                        ? "search-panel__result search-panel__result--focused"
                        : "search-panel__result"
                    }
                    onClick={() => {
                      setFocusedIndex(virtualRow.index);
                      void openResult(virtualRow.index);
                    }}
                    onFocus={() => setFocusedIndex(virtualRow.index)}
                  >
                    <span className="search-panel__path">
                      {match.rootRelativePath} ·{" "}
                      {t("shell.search.line", { line: match.lineNumber })}
                    </span>
                    <span className="search-panel__line">
                      {linePrefix}
                      <span className="search-panel__match">{match.matchText}</span>
                      {lineSuffix}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
