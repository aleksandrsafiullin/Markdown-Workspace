import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { CommandId } from "../../application/commands/command-ids";
import { IconButton } from "../../components/ui/IconButton";

const VIEWPORT_MARGIN_PX = 8;

export type ToolbarFormatMenuItem = {
  readonly id: CommandId;
  readonly label: string;
  readonly disabled: boolean;
};

export type ToolbarFormatMenuAlign = "start" | "end";

type ToolbarFormatMenuProps = {
  readonly label: string;
  readonly icon: ReactNode;
  readonly items: readonly ToolbarFormatMenuItem[];
  readonly onSelect: (id: CommandId) => void;
  readonly align?: ToolbarFormatMenuAlign;
  readonly rootClassName?: string;
  readonly menuClassName?: string;
  readonly itemClassName?: string;
};

/**
 * Horizontal shift to keep an in-tree absolute menu inside the viewport.
 * Prefers showing the left edge when the menu is wider than the viewport.
 */
export function computeFormatMenuTranslateX(
  rect: Pick<DOMRect, "left" | "right">,
  viewportWidth: number,
  marginPx = VIEWPORT_MARGIN_PX,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 0;
  }
  const minX = marginPx;
  const maxX = viewportWidth - marginPx;
  if (maxX <= minX) {
    return 0;
  }
  let dx = 0;
  if (rect.right > maxX) {
    dx -= rect.right - maxX;
  }
  if (rect.left + dx < minX) {
    dx += minX - (rect.left + dx);
  }
  return dx;
}

/** In-tree clamp: flip left/right if needed, then translate remaining overflow. */
export function clampFormatMenuToViewport(menu: HTMLElement): void {
  const rect = menu.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  if (rect.width <= 0 || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return;
  }

  const overflowingRight = rect.right > viewportWidth - VIEWPORT_MARGIN_PX;
  const overflowingLeft = rect.left < VIEWPORT_MARGIN_PX;
  if (overflowingRight && !overflowingLeft) {
    menu.style.left = "auto";
    menu.style.right = "0";
  } else if (overflowingLeft) {
    menu.style.left = "0";
    menu.style.right = "auto";
  }

  const next = menu.getBoundingClientRect();
  const dx = computeFormatMenuTranslateX(next, viewportWidth);
  menu.style.transform = dx === 0 ? "none" : `translateX(${dx}px)`;
}

function classNames(...parts: Array<string | undefined>): string {
  return parts.filter((part) => part !== undefined && part.length > 0).join(" ");
}

/**
 * Shared in-tree `role="menu"` primitive for AlertFormatMenu and group overflow.
 * Containment uses `rootRef.contains` (W4 — no portal).
 */
export function ToolbarFormatMenu({
  label,
  icon,
  items,
  onSelect,
  align = "start",
  rootClassName,
  menuClassName,
  itemClassName,
}: ToolbarFormatMenuProps) {
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const triggerDisabled = !items.some((item) => !item.disabled);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const focusTrigger = (afterSelection = false) => {
    requestAnimationFrame(() => {
      if (
        afterSelection &&
        document.activeElement?.closest("[data-preview-editable], .cm-editor")
      )
        return;
      rootRef.current
        ?.querySelector<HTMLButtonElement>("button.toolbar__format-button")
        ?.focus();
    });
  };

  const choose = (id: CommandId) => {
    if (!openRef.current) {
      return;
    }
    openRef.current = false;
    // Select before unmount so WKWebView focusout cannot swallow the action.
    onSelect(id);
    setOpen(false);
    focusTrigger(true);
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        openRef.current = false;
        setOpen(false);
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      // WKWebView often reports relatedTarget=null on menuitem pointerdown.
      // Ignore that; window pointerdown still dismisses true outside clicks.
      if (!(next instanceof Node)) {
        return;
      }
      if (rootRef.current && !rootRef.current.contains(next)) {
        openRef.current = false;
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        openRef.current = false;
        setOpen(false);
        focusTrigger();
        return;
      }

      const menuOwnsFocus = menuRef.current?.contains(document.activeElement) === true;
      if (!menuOwnsFocus) {
        return;
      }

      const enabledItems = Array.from(
        menuRef.current!.querySelectorAll<HTMLButtonElement>(
          '[role="menuitem"]:not(:disabled)',
        ),
      );
      if (enabledItems.length === 0) {
        return;
      }

      const currentIndex = enabledItems.indexOf(
        document.activeElement as HTMLButtonElement,
      );
      if (event.key === "ArrowDown") {
        event.preventDefault();
        enabledItems[
          (currentIndex + 1 + enabledItems.length) % enabledItems.length
        ]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        enabledItems[
          (currentIndex - 1 + enabledItems.length) % enabledItems.length
        ]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        enabledItems[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        enabledItems[enabledItems.length - 1]?.focus();
      }
    };

    const root = rootRef.current;
    window.addEventListener("pointerdown", onPointerDown);
    root?.addEventListener("focusout", onFocusOut);
    window.addEventListener("keydown", onKeyDown);
    requestAnimationFrame(() => {
      const menu = menuRef.current;
      if (menu) {
        clampFormatMenuToViewport(menu);
        menu
          .querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
          ?.focus();
      }
    });

    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      root?.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      className={classNames("toolbar__format-menu-host", rootClassName)}
      ref={rootRef}
    >
      <IconButton
        className="toolbar__format-button"
        label={label}
        disabled={triggerDisabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setOpen((wasOpen) => {
            if (wasOpen) {
              focusTrigger();
            }
            return !wasOpen;
          });
        }}
      >
        {icon}
      </IconButton>
      {open ? (
        <div
          id={menuId}
          ref={menuRef}
          className={classNames(
            "toolbar__format-menu",
            align === "end"
              ? "toolbar__format-menu--align-end"
              : "toolbar__format-menu--align-start",
            menuClassName,
          )}
          role="menu"
          aria-label={label}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={classNames("toolbar__format-menu-item", itemClassName)}
              disabled={item.disabled}
              onPointerDown={(event) => {
                if (item.disabled || event.button !== 0) {
                  return;
                }
                event.preventDefault();
                choose(item.id);
              }}
              onClick={() => choose(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
