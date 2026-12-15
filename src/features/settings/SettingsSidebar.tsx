import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";
import { categoryTitleKey, filterCategoriesByQuery } from "./settings-categories";
import "./SettingsSidebar.css";

interface SettingsSidebarProps {
  readonly activeCategory: SettingsCategoryId;
  readonly searchQuery: string;
  readonly onSearchChange: (query: string) => void;
  readonly onCategoryChange: (category: SettingsCategoryId) => void;
  readonly searchInputRef?: React.RefObject<HTMLInputElement | null>;
}

export function SettingsSidebar({
  activeCategory,
  searchQuery,
  onSearchChange,
  onCategoryChange,
  searchInputRef,
}: SettingsSidebarProps) {
  const { t } = useTranslation();

  const { matchedCategoryIds } = useMemo(
    () =>
      filterCategoriesByQuery(searchQuery, (key) =>
        t(key as "settings.categories.general"),
      ),
    [searchQuery, t],
  );

  return (
    <div className="settings-sidebar" data-testid="settings-sidebar">
      <header className="sidebar__header">
        <h2>{t("settings.title")}</h2>
      </header>
      <div className="settings-sidebar__search">
        <label className="settings-sidebar__search-label" htmlFor="settings-search">
          {t("settings.search.label")}
        </label>
        <input
          ref={searchInputRef}
          id="settings-search"
          type="search"
          className="settings-sidebar__search-input"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t("settings.search.placeholder")}
          autoComplete="off"
        />
      </div>
      <nav
        className="settings-sidebar__nav"
        aria-label={t("settings.categories.label")}
      >
        {matchedCategoryIds.length === 0 ? (
          <p className="settings-sidebar__empty">{t("settings.search.noResults")}</p>
        ) : (
          <ul className="settings-sidebar__list">
            {matchedCategoryIds.map((categoryId) => {
              const selected = categoryId === activeCategory;
              return (
                <li key={categoryId}>
                  <button
                    type="button"
                    className={
                      selected
                        ? "settings-sidebar__item settings-sidebar__item--active"
                        : "settings-sidebar__item"
                    }
                    aria-current={selected ? "page" : undefined}
                    onClick={() => onCategoryChange(categoryId)}
                  >
                    {t(categoryTitleKey(categoryId) as "settings.categories.general")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </div>
  );
}
