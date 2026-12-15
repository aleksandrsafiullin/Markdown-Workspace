import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  findPreviewRanges,
  previewFindRects,
  scrollPreviewRangeIntoView,
  type PreviewFindRect,
} from "./preview-find";
import "./PreviewFindBar.css";

interface PreviewFindBarProps {
  readonly scrollRoot: HTMLElement | null;
  readonly focusRequest: number;
  readonly initialQuery: string;
  readonly onClose: () => void;
}

export function PreviewFindBar({
  scrollRoot,
  focusRequest,
  initialQuery,
  onClose,
}: PreviewFindBarProps) {
  const { t } = useTranslation();
  const barRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingScrollRef = useRef(true);
  const [scrollRequest, setScrollRequest] = useState(0);
  const [query, setQuery] = useState(initialQuery);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matches, setMatches] = useState<{
    ranges: Range[];
    truncated: boolean;
    query: string;
    caseSensitive: boolean;
    scrollRoot: HTMLElement | null;
  }>({
    ranges: [],
    truncated: false,
    query: "",
    caseSensitive: false,
    scrollRoot: null,
  });
  const [activeIndex, setActiveIndex] = useState(0);
  const [rects, setRects] = useState<PreviewFindRect[]>([]);

  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.isComposing &&
        !event.defaultPrevented &&
        event.target instanceof Node &&
        scrollRoot?.contains(event.target) &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [scrollRoot, onClose]);

  useEffect(() => {
    if (!scrollRoot) return;
    let frame: number | null = null;
    const refresh = () => {
      const root = scrollRoot.querySelector<HTMLElement>(".preview-document__body");
      const next = root
        ? findPreviewRanges(root, query, caseSensitive)
        : { ranges: [], truncated: false };
      setMatches({ ...next, query, caseSensitive, scrollRoot });
      setActiveIndex((index) => Math.min(index, Math.max(0, next.ranges.length - 1)));
    };
    refresh();
    const observer = new MutationObserver((records) => {
      // The portal is outside author/editable DOM. Its updates must not trigger search.
      if (
        records.every(
          (record) =>
            record.target instanceof Element &&
            record.target.closest(".document-find__highlights"),
        )
      )
        return;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    });
    observer.observe(scrollRoot, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [scrollRoot, query, caseSensitive]);

  useEffect(() => {
    if (!pendingScrollRef.current) return;
    if (
      matches.query !== query ||
      matches.caseSensitive !== caseSensitive ||
      matches.scrollRoot !== scrollRoot
    )
      return;
    if (!barRef.current?.contains(document.activeElement)) {
      pendingScrollRef.current = false;
      return;
    }
    const match = matches.ranges[activeIndex];
    if (match?.startContainer.isConnected && scrollRoot) {
      pendingScrollRef.current = false;
      scrollPreviewRangeIntoView(match, scrollRoot);
    }
  }, [matches, activeIndex, scrollRoot, scrollRequest, query, caseSensitive]);

  useEffect(() => {
    if (!scrollRoot) return;
    let frame: number | null = null;
    const measure = () => {
      setRects(previewFindRects(matches.ranges, activeIndex, scrollRoot));
    };
    const schedule = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(scrollRoot);
    const body = scrollRoot.querySelector(".preview-document__body");
    if (body) observer.observe(body);
    scrollRoot.addEventListener("scroll", schedule, true);
    scrollRoot.addEventListener("load", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      scrollRoot.removeEventListener("scroll", schedule, true);
      scrollRoot.removeEventListener("load", schedule, true);
      window.removeEventListener("resize", schedule);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [scrollRoot, matches, activeIndex]);

  const move = useCallback(
    (direction: number) => {
      const total = matches.ranges.length;
      if (total) {
        pendingScrollRef.current = true;
        setActiveIndex((index) => (index + direction + total) % total);
        setScrollRequest((value) => value + 1);
      }
    },
    [matches.ranges.length],
  );
  const total = matches.ranges.length;
  const status = !query
    ? t("documentFind.hint")
    : total === 0
      ? t("documentFind.noResults")
      : t(matches.truncated ? "documentFind.countLimited" : "documentFind.count", {
          current: activeIndex + 1,
          total,
        });

  return (
    <>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Search form owns Escape and Enter navigation for its controls. */}
      <form
        ref={barRef}
        className="document-find"
        role="search"
        aria-label={t("documentFind.title")}
        onSubmit={(event) => {
          event.preventDefault();
          move(1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Enter" && event.target === inputRef.current) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }}
      >
        <label className="document-find__query">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">{t("documentFind.title")}</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            maxLength={2000}
            placeholder={t("documentFind.title")}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              pendingScrollRef.current = true;
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
        </label>
        <span className="document-find__count" role="status" aria-live="polite">
          {status}
        </span>
        <button
          type="button"
          title={t("documentFind.matchCase")}
          aria-label={t("documentFind.matchCase")}
          aria-pressed={caseSensitive}
          onClick={() => {
            pendingScrollRef.current = true;
            setCaseSensitive((value) => !value);
            setActiveIndex(0);
          }}
        >
          Aa
        </button>
        <button
          type="button"
          title={t("documentFind.previous")}
          aria-label={t("documentFind.previous")}
          disabled={!total}
          onClick={() => move(-1)}
        >
          <ArrowUp size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          title={t("documentFind.next")}
          aria-label={t("documentFind.next")}
          disabled={!total}
          onClick={() => move(1)}
        >
          <ArrowDown size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          title={t("documentFind.close")}
          aria-label={t("documentFind.close")}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </form>
      {scrollRoot
        ? createPortal(
            <div className="document-find__highlights" aria-hidden="true">
              {rects.map((rect, index) => (
                <span
                  key={index}
                  className={`document-find__match${rect.active ? " document-find__match--active" : ""}`}
                  style={{
                    top: rect.top,
                    left: rect.left,
                    width: rect.width,
                    height: rect.height,
                  }}
                />
              ))}
            </div>,
            scrollRoot,
          )
        : null}
    </>
  );
}
