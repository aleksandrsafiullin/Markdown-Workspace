import { useTranslation } from "react-i18next";
import "./ConflictBanner.css";

export function ConflictBanner() {
  const { t } = useTranslation();

  return (
    <div className="conflict-banner" role="status" data-testid="conflict-banner">
      <span className="conflict-banner__message">{t("files.conflict.banner")}</span>
    </div>
  );
}
