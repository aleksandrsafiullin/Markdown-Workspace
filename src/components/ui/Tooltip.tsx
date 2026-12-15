import { createPortal } from "react-dom";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import "./Tooltip.css";

interface TooltipProps {
  readonly content: string;
  readonly children: ReactNode;
  readonly className?: string;
  /**
   * Stable id for the description node (help) or the open popup (default).
   * Consumers that need `aria-describedby` must pass this id onto the
   * described control — Tooltip never auto-injects it onto children.
   */
  readonly id?: string;
  /**
   * `default` — short centered popup (`width: max-content`, max 16rem),
   * mounted only while open (IconButton).
   * `help` — SETTIPS W2 **(A)**: always-mounted visually-hidden description
   * with this id, plus a wider start-aligned visual-only `role="tooltip"`
   * popup (`aria-hidden`) when open (`width: max-content`, max 32rem).
   */
  readonly variant?: "default" | "help";
}

/**
 * Lightweight hover/focus tooltip. Wraps the trigger so disabled controls
 * still receive pointer events (native `title` often does not).
 *
 * ## SETTIPS W2 DOM — locked choice **(A)**
 *
 * Help text must remain in the tree when the popup is closed so Settings
 * controls can keep `aria-describedby` working. Choice (A): always-mounted
 * visually-hidden description node with a stable `id`, plus a visually shown
 * `role="tooltip"` popup only while open. Under (A) that popup is
 * **visual-only** (`aria-hidden="true"`) so SR uses the description node
 * and does not hear the same string twice while open.
 *
 * - Pass optional `id`; defaults to `useId()`.
 * - Consumers pass that id to `aria-describedby` on the described control
 *   (`SettingsFieldHelp` in SETTIPS-03). Do **not** expect Tooltip to clone
 *   or wrap children with `aria-describedby` — IconButton uses
 *   `aria-label={label}` with tooltip content equal to the label, so
 *   auto-describedby would duplicate SR announcement.
 * - `variant="help"` mounts the hidden description whenever `content` is
 *   non-empty. `variant="default"` (IconButton) keeps the historic popup-only
 *   DOM; visual/API behavior is unchanged aside from these optional props.
 */
export function Tooltip({
  content,
  children,
  className = "",
  id,
  variant = "default",
}: TooltipProps) {
  const generatedId = useId();
  const tooltipId = id ?? generatedId;
  const [open, setOpen] = useState(false);
  const isHelp = variant === "help";
  const anchor = useRef<HTMLSpanElement>(null);
  const floating = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const popup = floating.current;
    const trigger = anchor.current;
    if (!open || !popup || !trigger) return;
    const position = () => {
      const box = trigger.getBoundingClientRect();
      const { width, height } = popup.getBoundingClientRect();
      const center = (box.left + box.right) / 2;
      const preferred = isHelp
        ? getComputedStyle(trigger).direction === "rtl"
          ? box.right - width
          : box.left
        : center - width / 2;
      const x = Math.max(8, Math.min(preferred, window.innerWidth - width - 8));
      const above =
        box.bottom + height + 12 > window.innerHeight && box.top > height + 12;
      popup.style.left = `${x}px`;
      popup.style.top = `${above ? box.top - height - 6 : box.bottom + 6}px`;
      popup.style.setProperty("--tooltip-arrow", `${center - x}px`);
      popup.dataset.side = above ? "top" : "bottom";
    };
    const dismiss = () => setOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, content, isHelp]);

  const show = () => {
    if (content) {
      setOpen(true);
    }
  };
  const hide = () => setOpen(false);

  const onBlurCapture = (event: FocusEvent<HTMLSpanElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) {
      return;
    }
    hide();
  };

  const popupClass = isHelp
    ? "ui-tooltip__content ui-tooltip__content--help"
    : "ui-tooltip__content";

  const popup =
    open && content ? (
      <span
        ref={floating}
        role="tooltip"
        className={popupClass}
        id={isHelp ? undefined : tooltipId}
        aria-hidden={isHelp ? true : undefined}
      >
        {content}
      </span>
    ) : null;

  return (
    <span
      ref={anchor}
      className={`ui-tooltip ${className}`.trim()}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocusCapture={show}
      onBlurCapture={onBlurCapture}
      onPointerDownCapture={hide}
    >
      <span className="ui-tooltip__trigger">{children}</span>
      {isHelp && content ? (
        <span id={tooltipId} className="ui-tooltip__description">
          {content}
        </span>
      ) : null}
      {isHelp || !popup ? popup : createPortal(popup, document.body)}
    </span>
  );
}
