import { useTranslation } from "react-i18next";
import type { DocumentId } from "../../domain/document/types";
import "./MissingDocumentBanner.css";

interface MissingDocumentBannerProps {
  readonly documentId: DocumentId;
  readonly onRecreate: (documentId: DocumentId) => void;
  readonly onSaveAs: (documentId: DocumentId) => void;
  readonly onClose: (documentId: DocumentId) => void;
}

export function MissingDocumentBanner({
  documentId,
  onRecreate,
  onSaveAs,
  onClose,
}: MissingDocumentBannerProps) {
  const { t } = useTranslation();

  return (
    <div
      className="missing-document-banner"
      role="status"
      data-testid="missing-document-banner"
    >
      <span className="missing-document-banner__message">
        {t("files.missing.banner")}
      </span>
      <div className="missing-document-banner__actions">
        <button
          type="button"
          className="missing-document-banner__button"
          onClick={() => onRecreate(documentId)}
        >
          {t("files.missing.recreate")}
        </button>
        <button
          type="button"
          className="missing-document-banner__button missing-document-banner__button--secondary"
          onClick={() => onSaveAs(documentId)}
        >
          {t("files.missing.saveAs")}
        </button>
        <button
          type="button"
          className="missing-document-banner__button missing-document-banner__button--secondary"
          onClick={() => onClose(documentId)}
        >
          {t("files.missing.close")}
        </button>
      </div>
    </div>
  );
}
