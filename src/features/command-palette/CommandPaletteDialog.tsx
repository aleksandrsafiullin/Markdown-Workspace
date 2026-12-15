import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { UseCommandPaletteResult } from "../../application/commands/use-command-palette";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { formatShortcut } from "../help/format-shortcut";
import "./CommandPaletteDialog.css";

interface CommandPaletteDialogProps {
  readonly palette: UseCommandPaletteResult;
}

export function CommandPaletteDialog({ palette }: CommandPaletteDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useFocusTrap(containerRef, {
    enabled: palette.isOpen,
    initialFocusRef: inputRef,
    onEscape: () => palette.close(),
  });

  useEffect(() => {
    if (palette.isOpen) {
      window.requestAnimationFrame(() => {
        inputRef.current?.select();
      });
    }
  }, [palette.isOpen]);

  useEffect(() => {
    if (!palette.isOpen || palette.focusedIndex < 0) {
      return;
    }
    const list = listRef.current;
    if (!list) {
      return;
    }
    const item = list.querySelector<HTMLElement>(
      `[data-index="${palette.focusedIndex}"]`,
    );
    item?.scrollIntoView?.({ block: "nearest" });
  }, [palette.focusedIndex, palette.isOpen]);

  if (!palette.isOpen) {
    return null;
  }

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        palette.moveFocus(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        palette.moveFocus(-1);
        break;
      case "Enter":
        event.preventDefault();
        void palette.executeFocused();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={containerRef} className="command-palette">
      <button
        type="button"
        className="command-palette__backdrop"
        tabIndex={-1}
        aria-label={t("shell.commandPalette.close")}
        onClick={() => palette.close()}
      />
      <div
        className="command-palette__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
      >
        <h2 id="command-palette-title" className="sr-only">
          {t("shell.commandPalette.title")}
        </h2>
        <input
          ref={inputRef}
          className="command-palette__input"
          type="search"
          role="combobox"
          aria-expanded={palette.results.length > 0}
          aria-controls="command-palette-results"
          aria-activedescendant={
            palette.focusedIndex >= 0
              ? `command-palette-option-${palette.focusedIndex}`
              : undefined
          }
          value={palette.query}
          onChange={(event) => palette.setQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder={t("shell.commandPalette.placeholder")}
          aria-label={t("shell.commandPalette.label")}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="command-palette__status" aria-live="polite">
          {palette.results.length === 0 &&
            palette.query.trim().length > 0 &&
            t("shell.commandPalette.noResults")}
        </div>
        <ul
          ref={listRef}
          id="command-palette-results"
          className="command-palette__results"
          role="listbox"
          aria-label={t("shell.commandPalette.results")}
        >
          {palette.results.map((result, index) => {
            const disabled = !result.entry.enabled;
            const focused = index === palette.focusedIndex;
            return (
              <li key={result.entry.id} data-index={index} role="presentation">
                <button
                  type="button"
                  id={`command-palette-option-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={focused}
                  aria-disabled={disabled || undefined}
                  className={[
                    "command-palette__item",
                    focused ? "command-palette__item--focused" : "",
                    disabled ? "command-palette__item--disabled" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onMouseEnter={() => palette.setFocusedIndex(index)}
                  onClick={() => {
                    void palette.executeResult(result);
                  }}
                >
                  <span className="command-palette__row">
                    <span className="command-palette__label">{result.entry.label}</span>
                    {result.entry.shortcuts[0] ? (
                      <kbd className="command-palette__shortcut">
                        {formatShortcut(result.entry.shortcuts[0])}
                      </kbd>
                    ) : null}
                  </span>
                  <span className="command-palette__meta">
                    <span className="command-palette__category">
                      {t(
                        `shell.commandPalette.categories.${result.entry.category}` as "shell.commandPalette.categories.file",
                      )}
                    </span>
                    {disabled && result.entry.disabledReason ? (
                      <span className="command-palette__reason">
                        {result.entry.disabledReason}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
