import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getActiveDocument } from "../../domain/document/document-collection";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { findActiveHeadingId } from "../../domain/outline/document-outline";
import { useDocumentOutline } from "../../application/outline/use-document-outline";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import { useDocumentStore } from "../../application/documents/document-store";
import { EDITOR_STATUS_EVENT } from "../shell/editor-status";
import "./OutlinePanel.css";

interface EditorStatusDetail {
  readonly line: number;
  readonly outlineLine: number;
}

export function OutlinePanel() {
  const { t } = useTranslation();
  const collection = useDocumentStore((state) => state.collection);
  const active = getActiveDocument(collection);
  const isSvg = Boolean(active && isSvgDocumentRef(active));
  // SVG-04: do not parse Markdown ATX headings from SVG source.
  const { rows, isStale } = useDocumentOutline(
    isSvg ? null : (active?.id ?? null),
    isSvg ? "" : (active?.text ?? ""),
  );
  const [referenceLine, setReferenceLine] = useState(1);
  const listRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<EditorStatusDetail>).detail;
      setReferenceLine(detail.outlineLine ?? detail.line);
    };
    window.addEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
    return () => {
      window.removeEventListener(EDITOR_STATUS_EVENT, onStatus as EventListener);
    };
  }, []);

  const activeId = findActiveHeadingId(rows, referenceLine);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activeId, rows]);

  const handleNavigate = (line: number) => {
    if (!active) {
      return;
    }
    void navigationHistoryService.navigateTo({
      documentId: active.id,
      path: active.location?.canonicalPath,
      line,
      source: "outline",
    });
  };

  if (!active) {
    return (
      <section className="outline-panel" aria-label={t("shell.outline.label")}>
        <p className="outline-panel__empty" data-sidebar-measure>
          {t("shell.outline.noDocument")}
        </p>
      </section>
    );
  }

  return (
    <section className="outline-panel" aria-label={t("shell.outline.label")}>
      {rows.length === 0 ? (
        <p className="outline-panel__empty" data-sidebar-measure>
          {t("shell.outline.empty")}
        </p>
      ) : (
        <div
          ref={listRef}
          className="outline-panel__viewport"
          role="tree"
          aria-label={t("shell.outline.label")}
          aria-busy={isStale}
        >
          <ul className="outline-panel__list" role="group" data-sidebar-measure>
            {rows.map((row) => {
              const isActive = row.id === activeId;
              return (
                <li
                  key={`${row.id}-${row.line}`}
                  className="outline-panel__item"
                  role="none"
                  style={
                    {
                      "--outline-depth": row.depth,
                    } as React.CSSProperties
                  }
                >
                  <button
                    type="button"
                    ref={isActive ? activeItemRef : undefined}
                    className={
                      isActive
                        ? "outline-panel__button outline-panel__button--active"
                        : "outline-panel__button"
                    }
                    role="treeitem"
                    aria-level={row.level}
                    aria-selected={isActive}
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => handleNavigate(row.line)}
                  >
                    <span className="outline-panel__level" dir="ltr" aria-hidden="true">
                      H{row.level}
                    </span>
                    <bdi className="outline-panel__text">{row.text}</bdi>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
