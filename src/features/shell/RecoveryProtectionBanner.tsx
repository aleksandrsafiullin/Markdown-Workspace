import { useTranslation } from "react-i18next";
import { useRecoveryProtectionStatus } from "../../application/documents/document-store";
import "./RecoveryProtectionBanner.css";

export function RecoveryProtectionBanner() {
  const { t } = useTranslation();
  const status = useRecoveryProtectionStatus();

  if (status.kind !== "unavailable") {
    return null;
  }

  return (
    <div
      className="recovery-protection-banner"
      role="status"
      data-testid="recovery-protection-banner"
    >
      <span className="recovery-protection-banner__message">
        {t("files.recovery.unavailableBanner")}
      </span>
    </div>
  );
}
