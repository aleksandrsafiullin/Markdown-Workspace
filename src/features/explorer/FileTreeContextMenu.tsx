import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import { parentDirectory } from "../../domain/workspace/file-operations";
import type { FileTreeRow } from "../../domain/workspace/file-tree";
import { notifyInvokeError } from "../../application/notifications/notify-invoke-error";
import { fileOperationsService } from "../../application/workspace/workspace-store";
import { dialogAdapter } from "../../infrastructure/tauri/dialog-adapter";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { revealInFileManager } from "../../infrastructure/tauri/reveal-adapter";
import "./FileTreeContextMenu.css";

export interface FileTreeContextTarget {
  readonly path: string;
  readonly kind: FileTreeRow["kind"];
  readonly isDir: boolean;
  readonly name: string;
}

interface FileTreeContextMenuProps {
  readonly target: FileTreeContextTarget | null;
  readonly position: { readonly x: number; readonly y: number } | null;
  readonly onClose: () => void;
  readonly onRefresh: (parentPath: string, previousParentPath?: string) => void;
  readonly onOpenPath: (path: string) => void;
}

const VIEWPORT_GAP = 8;

function placeMenu(menu: HTMLElement, x: number, y: number) {
  const { width, height } = menu.getBoundingClientRect();
  const rtl = menu.closest("[dir]")?.getAttribute("dir") === "rtl";
  const clamp = (start: number, size: number, limit: number) =>
    Math.max(VIEWPORT_GAP, Math.min(start, limit - size - VIEWPORT_GAP));
  // Pointer coordinates are physical viewport pixels in both directions.
  menu.style.left = `${clamp(rtl ? x - width : x, width, window.innerWidth)}px`;
  menu.style.top = `${clamp(y, height, window.innerHeight)}px`;
}

export function FileTreeContextMenu({
  target,
  position,
  onClose,
  onRefresh,
  onOpenPath,
}: FileTreeContextMenuProps) {
  const { t, i18n } = useTranslation();
  const menuRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(true);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<"rename" | "trash" | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const titleId = useId();
  const messageId = useId();
  const active = Boolean(target && position);
  const menuOpen = active && !dialog;

  // The menu is removed before a dialog appears. Restore the original tree
  // focus once, when the entire interaction ends, instead of focusing a removed item.
  useLayoutEffect(() => {
    if (!active) return;
    const previous = document.activeElement;
    const opener =
      previous instanceof HTMLElement && previous !== document.body
        ? previous
        : menuRef.current
            ?.closest(".file-tree")
            ?.querySelector<HTMLElement>('[role="tree"]');
    restoreFocus.current = true;
    return () => {
      if (restoreFocus.current && opener?.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [active]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menuOpen || !menu || !position) return;
    const place = () => placeMenu(menu, position.x, position.y);
    place();
    if (!menu.contains(document.activeElement))
      menu
        .querySelector<HTMLButtonElement>('[role="menuitem"]')
        ?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    observer?.observe(menu);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [menuOpen, position, i18n.resolvedLanguage]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        restoreFocus.current = false;
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen, onClose]);

  // FileOperationsService may open the unsaved-changes prompt. Let that
  // dialog own Tab and Escape while the operation is pending.
  useFocusTrap(dialogRef, {
    enabled: active && !!dialog && !busy,
    initialFocusRef: dialog === "rename" ? renameInputRef : cancelRef,
    restoreFocus: false,
    onEscape: () => {
      if (!submitting.current) onClose();
    },
  });
  useEffect(() => {
    if (dialog !== "rename" || !target) return;
    const dot = target.name.lastIndexOf(".");
    renameInputRef.current?.setSelectionRange(
      0,
      !target.isDir && dot > 0 ? dot : target.name.length,
    );
  }, [dialog, target]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    const index = items.findIndex((item) => item === document.activeElement);
    let next: number;
    switch (event.key) {
      case "Escape":
      case "Tab":
        if (event.key === "Escape") event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      case "ArrowDown":
        next = (index + 1) % items.length;
        break;
      case "ArrowUp":
        next = (index + items.length - 1) % items.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  }

  if (!target || !position) {
    return null;
  }

  const closeLabels = {
    title: t("shell.closePrompt.title"),
    unsavedMessage: t("shell.closePrompt.unsaved"),
    conflictMessage: t("shell.closePrompt.conflict"),
  };

  const showError = (error: unknown) => {
    const message =
      error instanceof TauriInvokeError
        ? t(error.dto.messageKey as "errors.pathAlreadyExists")
        : t("errors.fileOperationFailed");
    window.dispatchEvent(new CustomEvent("workspace-error", { detail: message }));
  };

  const parentPath =
    target.isDir || target.kind === "root" ? target.path : parentDirectory(target.path);

  const runRefresh = (parent: string, previousParent?: string) => {
    onRefresh(parent, previousParent);
  };

  const handleCreateFile = async () => {
    onClose();
    try {
      const completed = await fileOperationsService.createFile(
        parentPath,
        "Untitled.md",
      );
      if (completed) {
        runRefresh(completed.refresh.parentPath);
        onOpenPath(completed.result.canonicalPath);
      }
    } catch (error) {
      showError(error);
    }
  };

  const handleCreateFolder = async () => {
    onClose();
    try {
      const completed = await fileOperationsService.createFolder(
        parentPath,
        "New Folder",
      );
      if (completed) {
        runRefresh(completed.refresh.parentPath);
      }
    } catch (error) {
      showError(error);
    }
  };

  const handleDuplicate = async () => {
    onClose();
    if (target.kind === "root") {
      return;
    }
    try {
      const completed = await fileOperationsService.duplicatePath(target.path);
      if (completed) {
        runRefresh(completed.refresh.parentPath);
      }
    } catch (error) {
      showError(error);
    }
  };

  const handleRevealInFileManager = async () => {
    onClose();
    try {
      await revealInFileManager(target.path);
    } catch (error) {
      notifyInvokeError(error, (key) => t(key as "errors.fileNotFound"));
    }
  };

  const handleMove = async () => {
    onClose();
    if (target.kind === "root") {
      return;
    }
    const paths = await dialogAdapter.openFolder({
      title: t("shell.fileTree.movePrompt"),
    });
    if (!paths || paths.length === 0) {
      return;
    }
    try {
      const completed = await fileOperationsService.movePath(
        target.path,
        paths[0],
        closeLabels,
      );
      if (completed) {
        runRefresh(completed.refresh.parentPath, completed.refresh.previousParentPath);
      }
    } catch (error) {
      showError(error);
    }
  };

  const canRename = renameValue.trim() !== "" && renameValue.trim() !== target.name;

  const submitDialog = async () => {
    if (submitting.current || !dialog || (dialog === "rename" && !canRename)) return;
    submitting.current = true;
    setBusy(true);
    try {
      const completed =
        dialog === "rename"
          ? await fileOperationsService.renamePath(
              target.path,
              renameValue.trim(),
              closeLabels,
            )
          : await fileOperationsService.trashPath(target.path, closeLabels);
      if (completed) {
        runRefresh(completed.refresh.parentPath, completed.refresh.previousParentPath);
      }
    } catch (error) {
      showError(error);
    } finally {
      onClose();
    }
  };

  if (dialog) {
    const rename = dialog === "rename";
    return (
      <div
        ref={dialogRef}
        className="file-tree-rename-dialog"
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby={titleId}
        aria-describedby={rename ? undefined : messageId}
      >
        <form
          className="file-tree-rename-dialog__panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (rename) void submitDialog();
          }}
        >
          <h2 id={titleId}>
            {rename
              ? t("shell.fileTree.rename")
              : t("shell.fileTree.trashConfirmTitle")}
          </h2>
          {rename ? (
            <label>
              {t("shell.fileTree.renamePrompt")}
              <input
                ref={renameInputRef}
                type="text"
                dir="auto"
                value={renameValue}
                disabled={busy}
                onChange={(event) => setRenameValue(event.target.value)}
              />
            </label>
          ) : (
            <p id={messageId}>
              {t("shell.fileTree.trashConfirmMessage", {
                name:
                  i18n.dir() === "rtl"
                    ? "\u2068" + target.name + "\u2069"
                    : target.name,
              })}
            </p>
          )}
          <div className="file-tree-rename-dialog__actions">
            <button
              ref={cancelRef}
              type="button"
              className="ui-button ui-button--ghost"
              disabled={busy}
              onClick={onClose}
            >
              {rename
                ? t("shell.closePrompt.cancel")
                : t("shell.fileTree.trashConfirmCancel")}
            </button>
            {rename ? (
              <Button type="submit" disabled={busy || !canRename}>
                {t("shell.fileTree.renameConfirm")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="file-tree-context-menu__danger"
                disabled={busy}
                onClick={() => void submitDialog()}
              >
                {t("shell.fileTree.trashConfirmAction")}
              </Button>
            )}
          </div>
        </form>
      </div>
    );
  }

  const actions = [
    { label: t("shell.fileTree.newFile"), run: handleCreateFile },
    { label: t("shell.fileTree.newFolder"), run: handleCreateFolder },
    { label: t("shell.fileTree.revealInFileManager"), run: handleRevealInFileManager },
    ...(target.kind !== "root"
      ? [
          {
            label: t("shell.fileTree.rename"),
            run: () => {
              setRenameValue(target.name);
              setDialog("rename");
            },
          },
          { label: t("shell.fileTree.move"), run: handleMove },
          { label: t("shell.fileTree.duplicate"), run: handleDuplicate },
          {
            label: t("shell.fileTree.trash"),
            run: () => setDialog("trash"),
            danger: true,
          },
        ]
      : []),
  ];
  return (
    <div
      ref={menuRef}
      className="file-tree-context-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t("shell.fileTree.contextMenu")}
      onKeyDown={onMenuKeyDown}
    >
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={
            "danger" in action && action.danger
              ? "file-tree-context-menu__danger"
              : undefined
          }
          onClick={() => void action.run()}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
