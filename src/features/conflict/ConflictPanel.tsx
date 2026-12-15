import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { useTranslation } from "react-i18next";
import { useDocumentStore } from "../../application/documents/document-store";
import { diffLines, type LineDiffHunk } from "../../domain/conflict/line-diff";
import {
  MAX_CONFLICT_DIFF_LINES,
  isMergeInputTooLarge,
} from "../../domain/conflict/limits";
import type { DiskFingerprint, LineEnding } from "../../domain/document/types";
import {
  ConflictConfirmDialog,
  type ConflictConfirmKind,
} from "./ConflictConfirmDialog";
import { MergeEditor } from "./MergeEditor";
import "./ConflictPanel.css";

export type ConflictPair = "local-disk" | "local-base" | "disk-base";

export interface ConflictPanelProps {
  readonly documentId: string;
  readonly baseText: string;
  readonly localText: string;
  readonly diskText: string;
  readonly diskFingerprint: DiskFingerprint;
  /** Bumped to re-focus the panel (e.g. after Review). */
  readonly focusNonce?: number;
  /** Optional override for tests; defaults to session line ending from the store. */
  readonly lineEnding?: LineEnding;
}

function countLines(text: string): number {
  return text.split("\n").length;
}

function truncateText(text: string): { text: string; truncated: boolean } {
  const lines = text.split("\n");
  if (lines.length <= MAX_CONFLICT_DIFF_LINES) {
    return { text, truncated: false };
  }
  return { text: lines.slice(0, MAX_CONFLICT_DIFF_LINES).join("\n"), truncated: true };
}

function pairSides(
  pair: ConflictPair,
  baseText: string,
  localText: string,
  diskText: string,
): {
  left: string;
  right: string;
  leftRole: "base" | "local" | "disk";
  rightRole: "base" | "local" | "disk";
} {
  switch (pair) {
    case "local-disk":
      return { left: localText, right: diskText, leftRole: "local", rightRole: "disk" };
    case "local-base":
      return { left: localText, right: baseText, leftRole: "local", rightRole: "base" };
    case "disk-base":
      return { left: diskText, right: baseText, leftRole: "disk", rightRole: "base" };
    default: {
      const _exhaustive: never = pair;
      return _exhaustive;
    }
  }
}

function roleLabelKey(
  role: "base" | "local" | "disk",
): "files.conflict.base" | "files.conflict.local" | "files.conflict.disk" {
  switch (role) {
    case "base":
      return "files.conflict.base";
    case "local":
      return "files.conflict.local";
    case "disk":
      return "files.conflict.disk";
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

function renderColumnLines(
  hunks: readonly LineDiffHunk[],
  side: "left" | "right",
): { kind: "equal" | "add" | "remove"; text: string }[] {
  const rows: { kind: "equal" | "add" | "remove"; text: string }[] = [];
  for (const hunk of hunks) {
    if (hunk.kind === "equal") {
      rows.push({ kind: "equal", text: hunk.text });
    } else if (hunk.kind === "remove" && side === "left") {
      rows.push({ kind: "remove", text: hunk.text });
    } else if (hunk.kind === "add" && side === "right") {
      rows.push({ kind: "add", text: hunk.text });
    }
  }
  return rows;
}

export function ConflictPanel({
  documentId,
  baseText,
  localText,
  diskText,
  diskFingerprint,
  focusNonce = 0,
  lineEnding: lineEndingProp,
}: ConflictPanelProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const leftScrollRef = useRef<HTMLPreElement>(null);
  const rightScrollRef = useRef<HTMLPreElement>(null);
  const keepLocalBtnRef = useRef<HTMLButtonElement>(null);
  const acceptDiskBtnRef = useRef<HTMLButtonElement>(null);
  const saveElsewhereBtnRef = useRef<HTMLButtonElement>(null);
  const diskScrollTopRef = useRef(0);
  const [pair, setPair] = useState<ConflictPair>("local-disk");
  const [mode, setMode] = useState<"comparison" | "merge">("comparison");
  const [mergeEntryDisk, setMergeEntryDisk] = useState<{
    hash: string;
    text: string;
  } | null>(null);
  const [liveMessage, setLiveMessage] = useState("");
  const [confirmKind, setConfirmKind] = useState<ConflictConfirmKind | null>(null);
  const [confirmedDiskHash, setConfirmedDiskHash] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const lastAnnouncedHashRef = useRef<string | null>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(false);

  const sessionLineEnding = useDocumentStore(
    (state) =>
      state.collection.documents.find((doc) => doc.id === documentId)?.lineEnding ??
      "lf",
  );
  const isReadOnly = useDocumentStore(
    (state) =>
      state.collection.documents.find((doc) => doc.id === documentId)?.isReadOnly ??
      false,
  );
  const applyMergedResolution = useDocumentStore(
    (state) => state.applyMergedResolution,
  );
  const resolveConflictKeepLocal = useDocumentStore(
    (state) => state.resolveConflictKeepLocal,
  );
  const resolveConflictAcceptDisk = useDocumentStore(
    (state) => state.resolveConflictAcceptDisk,
  );
  const resolveConflictSaveElsewhere = useDocumentStore(
    (state) => state.resolveConflictSaveElsewhere,
  );
  const service = useDocumentStore((state) => state.service);
  const lineEnding = lineEndingProp ?? sessionLineEnding;

  const mergeTooLarge = isMergeInputTooLarge(baseText, localText, diskText);
  const mergeStaleKey = `${diskFingerprint.contentHash}:${diskText.length}:${diskText.slice(0, 64)}`;
  const actionsDisabled = resolving || confirmKind !== null || isReadOnly;

  useEffect(() => {
    if (mode === "merge") {
      return;
    }
    panelRef.current?.focus();
  }, [documentId, focusNonce, mode]);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      lastAnnouncedHashRef.current = diskFingerprint.contentHash;
      return;
    }
    if (lastAnnouncedHashRef.current === diskFingerprint.contentHash) {
      return;
    }
    lastAnnouncedHashRef.current = diskFingerprint.contentHash;
    if (announceTimerRef.current) {
      clearTimeout(announceTimerRef.current);
    }
    announceTimerRef.current = setTimeout(() => {
      setLiveMessage(t("files.conflict.diskUpdated"));
      announceTimerRef.current = null;
    }, 300);
    return () => {
      if (announceTimerRef.current) {
        clearTimeout(announceTimerRef.current);
        announceTimerRef.current = null;
      }
    };
  }, [diskFingerprint.contentHash, t]);

  const sides = pairSides(pair, baseText, localText, diskText);
  const leftTrunc = truncateText(sides.left);
  const rightTrunc = truncateText(sides.right);
  const truncated =
    leftTrunc.truncated ||
    rightTrunc.truncated ||
    countLines(sides.left) > MAX_CONFLICT_DIFF_LINES ||
    countLines(sides.right) > MAX_CONFLICT_DIFF_LINES;

  const hunks = useMemo(
    () => diffLines(leftTrunc.text, rightTrunc.text),
    [leftTrunc.text, rightTrunc.text],
  );

  const leftRows = useMemo(() => renderColumnLines(hunks, "left"), [hunks]);
  const rightRows = useMemo(() => renderColumnLines(hunks, "right"), [hunks]);

  // Preserve disk column scroll across disk refreshes (best-effort).
  useEffect(() => {
    const leftIsDisk = sides.leftRole === "disk";
    const rightIsDisk = sides.rightRole === "disk";
    const diskEl = leftIsDisk
      ? leftScrollRef.current
      : rightIsDisk
        ? rightScrollRef.current
        : null;
    if (diskEl) {
      diskEl.scrollTop = diskScrollTopRef.current;
    }
  }, [diskText, diskFingerprint.contentHash, pair, sides.leftRole, sides.rightRole]);

  const mergeStaleBanner =
    mode === "merge" &&
    mergeEntryDisk !== null &&
    (mergeEntryDisk.hash !== diskFingerprint.contentHash ||
      mergeEntryDisk.text !== diskText);

  const onDiskScroll = (
    event: UIEvent<HTMLPreElement>,
    role: "base" | "local" | "disk",
  ) => {
    if (role === "disk") {
      diskScrollTopRef.current = event.currentTarget.scrollTop;
    }
  };

  const openMerge = () => {
    if (mergeTooLarge) {
      return;
    }
    setMergeEntryDisk({
      hash: diskFingerprint.contentHash,
      text: diskText,
    });
    setMode("merge");
  };

  const focusTrigger = (kind: ConflictConfirmKind) => {
    queueMicrotask(() => {
      if (kind === "keepLocal") {
        keepLocalBtnRef.current?.focus();
      } else if (kind === "acceptDisk") {
        acceptDiskBtnRef.current?.focus();
      } else {
        saveElsewhereBtnRef.current?.focus();
      }
    });
  };

  const openConfirm = (kind: ConflictConfirmKind) => {
    if (actionsDisabled) {
      return;
    }
    if (kind === "keepLocal") {
      setConfirmedDiskHash(diskFingerprint.contentHash);
    } else {
      setConfirmedDiskHash(null);
    }
    setConfirmKind(kind);
  };

  const closeConfirm = (kind: ConflictConfirmKind) => {
    setConfirmKind(null);
    setConfirmedDiskHash(null);
    focusTrigger(kind);
  };

  const runResolution = async (kind: ConflictConfirmKind) => {
    if (kind === "keepLocal") {
      if (
        confirmedDiskHash !== null &&
        diskFingerprint.contentHash !== confirmedDiskHash
      ) {
        service.warnConflictDiskChangedBeforeCommit(documentId);
        setLiveMessage(t("files.conflict.diskChangedBeforeCommit"));
        closeConfirm(kind);
        return;
      }
    }

    setResolving(true);
    try {
      if (kind === "keepLocal") {
        await resolveConflictKeepLocal(documentId);
      } else if (kind === "acceptDisk") {
        await resolveConflictAcceptDisk(documentId);
      } else {
        await resolveConflictSaveElsewhere(documentId);
      }
    } finally {
      setResolving(false);
      setConfirmKind(null);
      setConfirmedDiskHash(null);
    }
  };

  if (mode === "merge" && !mergeTooLarge) {
    return (
      <div
        ref={panelRef}
        className="conflict-panel"
        data-testid="conflict-panel"
        tabIndex={-1}
      >
        {mergeStaleBanner ? (
          <p
            className="conflict-panel__truncated"
            role="status"
            data-testid="conflict-merge-stale"
          >
            {t("files.conflict.mergeStale")}
          </p>
        ) : null}
        <MergeEditor
          key={mergeStaleKey}
          baseText={baseText}
          localText={localText}
          diskText={diskText}
          lineEnding={lineEnding}
          onBack={() => {
            setMode("comparison");
            setMergeEntryDisk(null);
            queueMicrotask(() => panelRef.current?.focus());
          }}
          onApply={(mergedText) => {
            applyMergedResolution(documentId, mergedText);
          }}
        />
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      className="conflict-panel"
      role="region"
      aria-label={t("files.conflict.panelLabel")}
      data-testid="conflict-panel"
      tabIndex={-1}
    >
      <div
        className="conflict-panel__toolbar"
        role="tablist"
        aria-label={t("files.conflict.panelLabel")}
      >
        <button
          type="button"
          role="tab"
          className={
            pair === "local-disk"
              ? "conflict-panel__pair conflict-panel__pair--active"
              : "conflict-panel__pair"
          }
          aria-selected={pair === "local-disk"}
          onClick={() => setPair("local-disk")}
        >
          {t("files.conflict.pairLocalDisk")}
        </button>
        <button
          type="button"
          role="tab"
          className={
            pair === "local-base"
              ? "conflict-panel__pair conflict-panel__pair--active"
              : "conflict-panel__pair"
          }
          aria-selected={pair === "local-base"}
          onClick={() => setPair("local-base")}
        >
          {t("files.conflict.pairLocalBase")}
        </button>
        <button
          type="button"
          role="tab"
          className={
            pair === "disk-base"
              ? "conflict-panel__pair conflict-panel__pair--active"
              : "conflict-panel__pair"
          }
          aria-selected={pair === "disk-base"}
          onClick={() => setPair("disk-base")}
        >
          {t("files.conflict.pairDiskBase")}
        </button>
      </div>

      {truncated ? (
        <p className="conflict-panel__truncated" role="status">
          {t("files.conflict.truncated")}
        </p>
      ) : null}

      {mergeTooLarge ? (
        <p className="conflict-panel__truncated" role="status">
          {t("files.conflict.mergeTooLarge")}
        </p>
      ) : null}

      <div className="conflict-panel__columns" aria-live="off">
        <div className="conflict-panel__column">
          <div className="conflict-panel__column-label">
            {t(roleLabelKey(sides.leftRole))}
          </div>
          <pre
            ref={leftScrollRef}
            className="conflict-panel__lines"
            onScroll={(event) => onDiskScroll(event, sides.leftRole)}
          >
            {leftRows.length === 0 ? (
              <span className="conflict-panel__line conflict-panel__line--equal">
                {"\u00a0"}
              </span>
            ) : (
              leftRows.map((row, index) => (
                <span
                  key={`L-${index}`}
                  className={`conflict-panel__line conflict-panel__line--${row.kind}`}
                >
                  {row.text.length === 0 ? "\u00a0" : row.text}
                </span>
              ))
            )}
          </pre>
        </div>
        <div className="conflict-panel__column">
          <div className="conflict-panel__column-label">
            {t(roleLabelKey(sides.rightRole))}
          </div>
          <pre
            ref={rightScrollRef}
            className="conflict-panel__lines"
            onScroll={(event) => onDiskScroll(event, sides.rightRole)}
          >
            {rightRows.length === 0 ? (
              <span className="conflict-panel__line conflict-panel__line--equal">
                {"\u00a0"}
              </span>
            ) : (
              rightRows.map((row, index) => (
                <span
                  key={`R-${index}`}
                  className={`conflict-panel__line conflict-panel__line--${row.kind}`}
                >
                  {row.text.length === 0 ? "\u00a0" : row.text}
                </span>
              ))
            )}
          </pre>
        </div>
      </div>

      <div className="conflict-panel__footer">
        <div className="conflict-panel__actions">
          <button
            ref={keepLocalBtnRef}
            type="button"
            disabled={actionsDisabled}
            className={actionsDisabled ? undefined : "conflict-panel__action--enabled"}
            onClick={() => openConfirm("keepLocal")}
          >
            {t("files.conflict.actionKeepLocal")}
          </button>
          <button
            ref={acceptDiskBtnRef}
            type="button"
            disabled={actionsDisabled}
            className={actionsDisabled ? undefined : "conflict-panel__action--enabled"}
            onClick={() => openConfirm("acceptDisk")}
          >
            {t("files.conflict.actionAcceptDisk")}
          </button>
          <button
            ref={saveElsewhereBtnRef}
            type="button"
            disabled={actionsDisabled}
            className={actionsDisabled ? undefined : "conflict-panel__action--enabled"}
            onClick={() => openConfirm("saveElsewhere")}
          >
            {t("files.conflict.actionSaveElsewhere")}
          </button>
          <button
            type="button"
            disabled={mergeTooLarge || actionsDisabled}
            title={mergeTooLarge ? t("files.conflict.mergeTooLarge") : undefined}
            className={
              mergeTooLarge || actionsDisabled
                ? undefined
                : "conflict-panel__action--enabled"
            }
            onClick={openMerge}
          >
            {t("files.conflict.actionOpenMerge")}
          </button>
        </div>
      </div>

      {confirmKind ? (
        <ConflictConfirmDialog
          kind={confirmKind}
          busy={resolving}
          onCancel={() => {
            if (!resolving && confirmKind) {
              closeConfirm(confirmKind);
            }
          }}
          onConfirm={() => {
            if (!resolving && confirmKind) {
              void runResolution(confirmKind);
            }
          }}
        />
      ) : null}

      <div className="conflict-panel__live" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
    </div>
  );
}
