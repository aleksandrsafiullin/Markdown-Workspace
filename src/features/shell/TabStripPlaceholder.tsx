import { useTranslation } from "react-i18next";
import "./TabStripPlaceholder.css";

export function TabStripPlaceholder() {
  const { t } = useTranslation();

  return (
    <div className="tab-strip" role="tablist" aria-label={t("shell.tabs.placeholder")}>
      <button
        type="button"
        role="tab"
        className="tab-strip__tab"
        aria-selected="true"
        tabIndex={0}
        disabled
      >
        {t("shell.tabs.placeholder")}
      </button>
    </div>
  );
}
