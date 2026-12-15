import { useTranslation } from "react-i18next";
import type { DocumentId } from "../../domain/document/types";
import "./ExternalReloadBanner.css";

interface ExternalReloadBannerProps {
  readonly documentId: DocumentId;
  readonly onReload: (documentId: DocumentId) => void;
  readonly onKeep: (documentId: DocumentId) => void;
}

export function ExternalReloadBanner({
  documentId,
  onReload,
  onKeep,
}: ExternalReloadBannerProps) {
  const { t } = useTranslation();

  return (
    <div
      className="external-reload-banner"
      role="status"
      data-testid="external-reload-banner"
    >
      <span className="external-reload-banner__message">
        {t("files.externalReloadPrompt")}
      </span>
      <div className="external-reload-banner__actions">
        <button
          type="button"
          className="external-reload-banner__button"
          onClick={() => onReload(documentId)}
        >
          {t("files.externalReloadAction")}
        </button>
        <button
          type="button"
          className="external-reload-banner__button external-reload-banner__button--secondary"
          onClick={() => onKeep(documentId)}
        >
          {t("files.externalKeepAction")}
        </button>
      </div>
    </div>
  );
}
