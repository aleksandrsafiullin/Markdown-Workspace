import { useTranslation } from "react-i18next";
import { getActiveDocument } from "../../domain/document/document-collection";
import {
  closeCoordinator,
  useDocumentStore,
} from "../../application/documents/document-store";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import "./TabStrip.css";

export function TabStrip() {
  const { t, i18n } = useTranslation();
  const collection = useDocumentStore((state) => state.collection);
  const service = useDocumentStore((state) => state.service);
  const active = getActiveDocument(collection);

  const navigateToTab = (documentId: string) => {
    // Same-tab re-click must not push: destination has no line/column and would
    // equal a synthetic L1 tip after snapshotting the real caret.
    if (active?.id === documentId) {
      return;
    }
    const doc = collection.documents.find((item) => item.id === documentId);
    void navigationHistoryService.navigateTo({
      documentId,
      path: doc?.location?.canonicalPath,
      source: "tab",
    });
  };

  const requestClose = (documentId: string) => {
    void closeCoordinator.requestCloseTab(service, documentId, {
      title: t("shell.closePrompt.title"),
      unsavedMessage: t("shell.closePrompt.unsaved"),
      conflictMessage: t("shell.closePrompt.conflict"),
    });
  };

  /** Browser/IDE convention: middle-click closes the tab (same path as ×). */
  const handleItemAuxClick = (
    event: React.MouseEvent<HTMLDivElement>,
    documentId: string,
  ) => {
    if (event.button !== 1) {
      return;
    }
    event.preventDefault();
    requestClose(documentId);
  };

  /** Block middle-click autoscroll / default browser behaviors. */
  const handleItemMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  };

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const forward = i18n.dir() === "rtl" ? -1 : 1;
    const target =
      event.key === "ArrowRight"
        ? index + forward
        : event.key === "ArrowLeft"
          ? index - forward
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? collection.tabOrder.length - 1
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = collection.tabOrder[target];
    if (next) {
      const tabs = event.currentTarget
        .closest('[role="tablist"]')
        ?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      tabs?.[target]?.focus();
      navigateToTab(next);
    }
  };

  return (
    <div className="tab-strip" role="tablist" aria-label={t("shell.tabs.label")}>
      {collection.tabOrder.map((documentId, index) => {
        const doc = collection.documents.find((item) => item.id === documentId);
        if (!doc) {
          return null;
        }
        const isActive = active?.id === documentId;
        const inConflict = doc.externalChange.kind === "conflict";
        const isMissing = doc.externalChange.kind === "deleted";
        const tabClass = inConflict
          ? "tab-strip__tab tab-strip__tab--conflict"
          : isMissing
            ? "tab-strip__tab tab-strip__tab--missing"
            : "tab-strip__tab";
        const displayName =
          !doc.location && doc.displayName === "Untitled"
            ? t("files.recovery.startup.untitled")
            : doc.displayName;
        const accessibleName = inConflict
          ? t("shell.tabs.conflict", { name: displayName })
          : isMissing
            ? t("shell.tabs.missing", { name: displayName })
            : displayName;
        return (
          // Middle-click close is pointer-only chrome (not a keyboard/focus target);
          // tab + close buttons remain the accessible controls.
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- container catches middle-click over label/close gap
          <div
            key={documentId}
            className="tab-strip__item"
            onAuxClick={(event) => handleItemAuxClick(event, documentId)}
            onMouseDown={handleItemMouseDown}
          >
            <button
              type="button"
              role="tab"
              className={tabClass}
              aria-selected={isActive}
              aria-label={accessibleName}
              tabIndex={isActive ? 0 : -1}
              onClick={() => navigateToTab(documentId)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {doc.isDirty ? <span aria-hidden="true">• </span> : null}
              {inConflict ? <span aria-hidden="true">⚠ </span> : null}
              {isMissing ? <span aria-hidden="true">∅ </span> : null}
              {doc.isReadOnly ? <span aria-hidden="true">🔒 </span> : null}
              <bdi className="tab-strip__label">{displayName}</bdi>
            </button>
            <button
              type="button"
              className="tab-strip__close"
              aria-label={t("shell.tabs.close", { name: displayName })}
              onClick={() => requestClose(documentId)}
            >
              ×
            </button>
          </div>
        );
      })}
      {collection.tabOrder.length === 0 ? (
        <span className="tab-strip__empty">{t("shell.tabs.placeholder")}</span>
      ) : null}
    </div>
  );
}
