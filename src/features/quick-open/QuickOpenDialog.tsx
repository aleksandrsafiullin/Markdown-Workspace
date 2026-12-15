import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { UseQuickOpenResult } from "../../application/quick-open/use-quick-open";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import "./QuickOpenDialog.css";

interface QuickOpenDialogProps {
  readonly quickOpen: UseQuickOpenResult;
}

export function QuickOpenDialog({ quickOpen }: QuickOpenDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useFocusTrap(containerRef, {
    enabled: quickOpen.isOpen,
    initialFocusRef: inputRef,
    onEscape: () => quickOpen.close(),
  });

  useEffect(() => {
    if (quickOpen.isOpen) {
      window.requestAnimationFrame(() => {
        inputRef.current?.select();
      });
    }
  }, [quickOpen.isOpen]);

  useEffect(() => {
    if (!quickOpen.isOpen || quickOpen.focusedIndex < 0) {
      return;
    }
    const list = listRef.current;
    if (!list) {
      return;
    }
    const item = list.querySelector<HTMLElement>(
      `[data-index="${quickOpen.focusedIndex}"]`,
    );
    item?.scrollIntoView?.({ block: "nearest" });
  }, [quickOpen.focusedIndex, quickOpen.isOpen]);

  if (!quickOpen.isOpen) {
    return null;
  }

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        quickOpen.moveFocus(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        quickOpen.moveFocus(-1);
        break;
      case "Enter":
        event.preventDefault();
        void quickOpen.openFocused();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className="quick-open">
      <button
        type="button"
        className="quick-open__backdrop"
        tabIndex={-1}
        aria-label={t("shell.quickOpen.close")}
        onClick={() => quickOpen.close()}
      />
      <div
        className="quick-open__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-open-title"
      >
        <h2 id="quick-open-title" className="sr-only">
          {t("shell.quickOpen.title")}
        </h2>
        <input
          ref={inputRef}
          className="quick-open__input"
          type="search"
          role="combobox"
          aria-expanded={quickOpen.results.length > 0}
          aria-controls="quick-open-results"
          aria-activedescendant={
            quickOpen.focusedIndex >= 0
              ? `quick-open-option-${quickOpen.focusedIndex}`
              : undefined
          }
          value={quickOpen.query}
          onChange={(event) => quickOpen.setQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder={t("shell.quickOpen.placeholder")}
          aria-label={t("shell.quickOpen.label")}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="quick-open__status" aria-live="polite">
          {quickOpen.status === "loading" && t("shell.quickOpen.loading")}
          {quickOpen.error && t(quickOpen.error)}
          {quickOpen.status === "ready" &&
            quickOpen.results.length === 0 &&
            quickOpen.query.trim().length > 0 &&
            t("shell.quickOpen.noResults")}
          {quickOpen.truncated && t("shell.quickOpen.truncated")}
        </div>
        <ul
          ref={listRef}
          id="quick-open-results"
          className="quick-open__results"
          role="listbox"
          aria-label={t("shell.quickOpen.results")}
        >
          {quickOpen.results.map((result, index) => (
            <li key={result.entry.path} data-index={index} role="presentation">
              <button
                type="button"
                id={`quick-open-option-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === quickOpen.focusedIndex}
                className={
                  index === quickOpen.focusedIndex
                    ? "quick-open__item quick-open__item--focused"
                    : "quick-open__item"
                }
                onMouseEnter={() => quickOpen.setFocusedIndex(index)}
                onClick={() => {
                  void quickOpen.openResult(result);
                }}
              >
                <span className="quick-open__label">{result.label}</span>
                {result.detail ? (
                  <span className="quick-open__detail">{result.detail}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
