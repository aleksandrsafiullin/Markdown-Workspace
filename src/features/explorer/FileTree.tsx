import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useTranslation } from "react-i18next";
import type { FileTreeRow } from "../../domain/workspace/file-tree";
import { FILE_TREE_ROW_HEIGHT_PX } from "../../domain/workspace/file-tree";
import { useFileTree } from "../../application/workspace/use-file-tree";
import { useDocumentStore } from "../../application/documents/document-store";
import { FileTreeContextMenu, type FileTreeContextTarget } from "./FileTreeContextMenu";
import "./FileTree.css";

function rowIcon(row: FileTreeRow): string {
  if (row.isSymlink) return "🔗";
  if (row.kind === "root") {
    return row.authorized ? "📁" : "⛔";
  }
  if (row.isDir) {
    return row.isExpanded ? "📂" : "📁";
  }
  return "📄";
}

export function FileTree() {
  const { t } = useTranslation();
  const openPath = useDocumentStore((state) => state.openPath);
  const {
    rows,
    filter,
    setFilter,
    focusedIndex,
    setFocusedIndex,
    toggleExpand,
    activateRow,
    onKeyDown,
    loadMore,
    invalidateDirectory,
  } = useFileTree();

  const [contextTarget, setContextTarget] = useState<FileTreeContextTarget | null>(
    null,
  );
  const [contextPosition, setContextPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);

  const parentRef = useRef<HTMLDivElement>(null);
  // TanStack Virtual returns unstable function refs; safe for this scroll container.
  // eslint-disable-next-line react-hooks/incompatible-library -- virtualization API by design
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => FILE_TREE_ROW_HEIGHT_PX,
    overscan: 12,
  });

  useEffect(() => {
    if (focusedIndex >= 0 && focusedIndex < rows.length) {
      virtualizer.scrollToIndex(focusedIndex, { align: "auto" });
    }
  }, [focusedIndex, rows.length, virtualizer]);

  const handleRowClick = (row: FileTreeRow, index: number) => {
    setFocusedIndex(index);
    if (row.kind === "load-more") {
      loadMore(row.path);
      return;
    }
    if (row.hasChildren && row.kind !== "file") {
      toggleExpand(row.nodeId);
      return;
    }
    activateRow(row);
  };

  const handleRowContextMenu = (event: React.MouseEvent, row: FileTreeRow) => {
    event.preventDefault();
    if (
      row.isSymlink ||
      row.kind === "loading" ||
      row.kind === "error" ||
      row.kind === "load-more"
    ) {
      return;
    }
    setContextTarget({
      path: row.path,
      kind: row.kind,
      isDir: row.kind !== "file",
      name: row.name,
    });
    setContextPosition({ x: event.clientX, y: event.clientY });
  };

  const closeContextMenu = () => {
    setContextTarget(null);
    setContextPosition(null);
  };

  return (
    <section className="file-tree" aria-label={t("shell.fileTree.label")}>
      <div className="file-tree__toolbar" data-sidebar-measure>
        <label className="file-tree__filter-label">
          <span className="sr-only">{t("shell.fileTree.filter")}</span>
          <input
            type="search"
            className="file-tree__filter"
            value={filter}
            placeholder={t("shell.fileTree.filterPlaceholder")}
            onChange={(event) => setFilter(event.target.value)}
            aria-label={t("shell.fileTree.filter")}
          />
        </label>
      </div>
      {rows.length === 0 ? (
        <p className="file-tree__empty" data-sidebar-measure>
          {t("shell.fileTree.empty")}
        </p>
      ) : (
        <div
          ref={parentRef}
          className="file-tree__viewport"
          role="tree"
          aria-label={t("shell.fileTree.label")}
          tabIndex={0}
          onKeyDown={(event) => {
            // Rows handle their own navigation. Unmatched shortcuts must keep
            // bubbling to the shell, even when focus is inside the tree.
            if (event.target === event.currentTarget) onKeyDown(event);
          }}
        >
          <div
            className="file-tree__list"
            data-sidebar-measure
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const row = rows[virtualRow.index];
              if (!row) {
                return null;
              }
              const isFocused = virtualRow.index === focusedIndex;
              const label =
                row.kind === "loading"
                  ? t("shell.fileTree.loading")
                  : row.kind === "error"
                    ? t("shell.fileTree.error")
                    : row.kind === "load-more"
                      ? t("shell.fileTree.loadMore")
                      : row.name;

              return (
                <div
                  key={row.key}
                  className="file-tree__row-host"
                  style={{
                    transform: `translateY(${virtualRow.start}px)`,
                    height: `${virtualRow.size}px`,
                  }}
                >
                  <div
                    role="treeitem"
                    aria-expanded={row.hasChildren ? row.isExpanded : undefined}
                    aria-selected={row.isActive}
                    aria-level={row.depth + 1}
                    aria-disabled={(row.isSymlink && row.isDir) || undefined}
                    title={
                      row.isSymlink
                        ? t(
                            row.isDir
                              ? "shell.fileTree.linkedFolder"
                              : "shell.fileTree.linkedFile",
                            { name: row.name },
                          )
                        : undefined
                    }
                    aria-label={
                      row.isSymlink
                        ? t(
                            row.isDir
                              ? "shell.fileTree.linkedFolder"
                              : "shell.fileTree.linkedFile",
                            { name: row.name },
                          )
                        : row.kind === "root"
                          ? t("shell.fileTree.rootLabel", { name: row.name })
                          : row.isDir
                            ? t("shell.fileTree.folderLabel", { name: row.name })
                            : t("shell.fileTree.fileLabel", { name: row.name })
                    }
                    tabIndex={isFocused ? 0 : -1}
                    className={[
                      "file-tree__row",
                      row.isRoot ? "file-tree__row--root" : "",
                      row.isActive ? "file-tree__row--active" : "",
                      isFocused ? "file-tree__row--focused" : "",
                      row.kind === "error" ? "file-tree__row--error" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      paddingInlineStart: `calc(${row.depth} * 0.625rem + 0.25rem)`,
                    }}
                    onClick={() => handleRowClick(row, virtualRow.index)}
                    onKeyDown={onKeyDown}
                    onContextMenu={(event) => handleRowContextMenu(event, row)}
                    onFocus={() => setFocusedIndex(virtualRow.index)}
                  >
                    {row.kind === "loading" ? (
                      <span className="file-tree__status">{label}</span>
                    ) : row.kind === "error" ? (
                      <span className="file-tree__status file-tree__status--error">
                        {label}
                      </span>
                    ) : row.kind === "load-more" ? (
                      <span className="file-tree__load-more">{label}</span>
                    ) : (
                      <>
                        <span className="file-tree__icon" aria-hidden="true">
                          {rowIcon(row)}
                        </span>
                        <bdi className="file-tree__name">{row.name}</bdi>
                        {row.isRoot && !row.authorized ? (
                          <span className="file-tree__badge">
                            {t("shell.sidebar.rootUnavailable")}
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <FileTreeContextMenu
        key={contextTarget?.path ?? "closed"}
        target={contextTarget}
        position={contextPosition}
        onClose={closeContextMenu}
        onRefresh={(parentPath, previousParentPath) =>
          invalidateDirectory(parentPath, previousParentPath)
        }
        onOpenPath={(path) => void openPath(path)}
      />
    </section>
  );
}
