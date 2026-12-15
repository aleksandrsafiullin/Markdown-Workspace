import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { LineEnding } from "../../domain/document/types";
import {
  mergeThreeWay,
  serializeMergedLines,
  type MergeResult,
  type MergeSegment,
} from "../../domain/conflict/three-way-merge";
import "./MergeEditor.css";

export type MergeEditorProps = {
  readonly baseText: string;
  readonly localText: string;
  readonly diskText: string;
  readonly lineEnding: LineEnding;
  readonly onBack: () => void;
  readonly onApply: (mergedText: string) => void;
};

type ConflictPick = "local" | "disk" | "base" | "both" | null;

function conflictIndices(segments: readonly MergeSegment[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i]!.kind === "conflict") {
      indices.push(i);
    }
  }
  return indices;
}

function linesForPick(
  segment: Extract<MergeSegment, { kind: "conflict" }>,
  pick: Exclude<ConflictPick, null>,
  lineEnding: LineEnding,
): readonly string[] {
  switch (pick) {
    case "local":
      return segment.localLines;
    case "disk":
      return segment.diskLines;
    case "base":
      return segment.baseLines;
    case "both": {
      const sep = lineEnding === "crlf" ? "\r\n" : "\n";
      const localBlock = serializeMergedLines(segment.localLines, lineEnding);
      const diskBlock = serializeMergedLines(segment.diskLines, lineEnding);
      if (localBlock.length === 0) {
        return segment.diskLines;
      }
      if (diskBlock.length === 0) {
        return segment.localLines;
      }
      return `${localBlock}${sep}${diskBlock}`
        .split("\n")
        .map((l) => l.replace(/\r$/, ""));
    }
    default: {
      const _exhaustive: never = pick;
      return _exhaustive;
    }
  }
}

function buildResolvedText(
  result: MergeResult,
  picks: ReadonlyMap<number, ConflictPick>,
  lineEnding: LineEnding,
): string {
  if (result.status === "too_large") {
    return "";
  }
  if (result.status === "clean") {
    return result.mergedText;
  }

  const lines: string[] = [];
  result.segments.forEach((segment, index) => {
    if (segment.kind === "stable") {
      if (segment.text.length > 0) {
        lines.push(...segment.text.split("\n"));
      }
      return;
    }
    const pick = picks.get(index) ?? null;
    if (pick === null) {
      return;
    }
    lines.push(...linesForPick(segment, pick, lineEnding));
  });
  return serializeMergedLines(lines, lineEnding);
}

function initialOutput(result: MergeResult): string {
  if (result.status === "clean") {
    return result.mergedText;
  }
  if (result.status === "conflicts") {
    return result.partialText;
  }
  return "";
}

export function MergeEditor({
  baseText,
  localText,
  diskText,
  lineEnding,
  onBack,
  onApply,
}: MergeEditorProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [mergeResult] = useState<MergeResult>(() =>
    mergeThreeWay(baseText, localText, diskText, { lineEnding }),
  );
  const [resolvedText, setResolvedText] = useState(() =>
    initialOutput(mergeThreeWay(baseText, localText, diskText, { lineEnding })),
  );
  const [picks, setPicks] = useState<Map<number, ConflictPick>>(() => new Map());
  const [manualEdit, setManualEdit] = useState(false);
  const [currentHunk, setCurrentHunk] = useState(0);
  const [dirty, setDirty] = useState(false);

  const conflicts = useMemo(
    () =>
      mergeResult.status === "too_large" ? [] : conflictIndices(mergeResult.segments),
    [mergeResult],
  );

  const conflictCount =
    mergeResult.status === "conflicts" ? mergeResult.conflictCount : 0;

  const allPicked =
    conflictCount === 0 ||
    conflicts.every((index) => {
      const pick = picks.get(index);
      return pick !== null && pick !== undefined;
    });

  const applyEnabled = conflictCount === 0 || allPicked || manualEdit;

  const hunkStatus =
    conflicts.length === 0
      ? ""
      : t("files.conflict.mergeHunkStatus", {
          current: Math.min(currentHunk + 1, conflicts.length),
          total: conflicts.length,
        });

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  const selectHunk = useCallback(
    (direction: 1 | -1) => {
      if (conflicts.length === 0) {
        return;
      }
      const unresolved = conflicts.filter((index) => {
        const pick = picks.get(index);
        return pick === null || pick === undefined;
      });
      const pool = unresolved.length > 0 ? unresolved : conflicts;
      const currentSeg = conflicts[currentHunk] ?? pool[0]!;
      const poolPos = pool.indexOf(currentSeg);
      const start = poolPos >= 0 ? poolPos : 0;
      const nextPos = (start + direction + pool.length) % pool.length;
      const nextSeg = pool[nextPos]!;
      const nextHunk = conflicts.indexOf(nextSeg);
      setCurrentHunk(nextHunk >= 0 ? nextHunk : 0);
    },
    [conflicts, currentHunk, picks],
  );

  const applyPick = useCallback(
    (pick: Exclude<ConflictPick, null>) => {
      if (conflicts.length === 0 || mergeResult.status === "too_large") {
        return;
      }
      const segmentIndex = conflicts[currentHunk];
      if (segmentIndex === undefined) {
        return;
      }
      const nextPicks = new Map(picks);
      nextPicks.set(segmentIndex, pick);
      // Keep manualEdit: D5 Apply enablement is clean | allPicked | manualEdit.
      setDirty(true);
      setPicks(nextPicks);
      setResolvedText(buildResolvedText(mergeResult, nextPicks, lineEnding));
    },
    [conflicts, currentHunk, picks, mergeResult, lineEnding],
  );

  const handleBack = useCallback(() => {
    if (dirty || manualEdit) {
      const ok = window.confirm(t("files.conflict.mergeDiscardConfirm"));
      if (!ok) {
        return;
      }
    }
    onBack();
  }, [dirty, manualEdit, onBack, t]);

  const handleApply = useCallback(() => {
    if (!applyEnabled) {
      return;
    }
    onApply(resolvedText);
  }, [applyEnabled, onApply, resolvedText]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mod = event.metaKey || event.ctrlKey;
    if (event.altKey && event.key === "ArrowDown") {
      event.preventDefault();
      selectHunk(1);
      return;
    }
    if (event.altKey && event.key === "ArrowUp") {
      event.preventDefault();
      selectHunk(-1);
      return;
    }
    if (event.altKey && event.key === "1") {
      event.preventDefault();
      applyPick("local");
      return;
    }
    if (event.altKey && event.key === "2") {
      event.preventDefault();
      applyPick("disk");
      return;
    }
    if (event.altKey && event.key === "3") {
      event.preventDefault();
      applyPick("base");
      return;
    }
    if (event.altKey && event.key === "4") {
      event.preventDefault();
      applyPick("both");
      return;
    }
    if (mod && event.key === "Enter") {
      event.preventDefault();
      handleApply();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      handleBack();
    }
  };

  const currentSegmentIndex = conflicts[currentHunk];
  const currentSegment =
    currentSegmentIndex !== undefined && mergeResult.status !== "too_large"
      ? mergeResult.segments[currentSegmentIndex]
      : undefined;
  const currentConflict =
    currentSegment?.kind === "conflict" ? currentSegment : undefined;

  return (
    // Keyboard chords (D6) are handled on the focused merge surface.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- custom merge widget with Alt/Mod shortcuts
    <div
      ref={rootRef}
      className="merge-editor"
      role="application"
      aria-label={t("files.conflict.mergeEditorLabel")}
      data-testid="conflict-merge-editor"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="merge-editor__toolbar">
        <button type="button" onClick={handleBack}>
          {t("files.conflict.mergeBack")}
        </button>
        <button type="button" disabled={!applyEnabled} onClick={handleApply}>
          {t("files.conflict.mergeApply")}
        </button>
      </div>

      {mergeResult.status === "clean" ? (
        <p className="merge-editor__banner" role="status">
          {t("files.conflict.mergeAutoSummary", {
            regions: mergeResult.autoMergedRegionCount,
          })}
        </p>
      ) : null}

      {mergeResult.status === "conflicts" ? (
        <p className="merge-editor__banner" role="status">
          {t("files.conflict.mergeConflictsSummary", {
            count: mergeResult.conflictCount,
          })}
        </p>
      ) : null}

      {conflicts.length > 0 ? (
        <div className="merge-editor__hunks">
          <div className="merge-editor__hunk-nav" aria-live="polite" aria-atomic="true">
            {hunkStatus}
          </div>
          {currentConflict ? (
            <div
              className="merge-editor__hunk merge-editor__hunk--current"
              data-testid="conflict-merge-hunk"
            >
              <div className="merge-editor__hunk-actions">
                <button type="button" onClick={() => applyPick("local")}>
                  {t("files.conflict.mergeUseLocal")}
                </button>
                <button type="button" onClick={() => applyPick("disk")}>
                  {t("files.conflict.mergeUseDisk")}
                </button>
                <button type="button" onClick={() => applyPick("base")}>
                  {t("files.conflict.mergeUseBase")}
                </button>
                <button type="button" onClick={() => applyPick("both")}>
                  {t("files.conflict.mergeUseBoth")}
                </button>
              </div>
              <div className="merge-editor__hunk-previews">
                <div>
                  <div className="merge-editor__hunk-label">
                    {t("files.conflict.base")}
                  </div>
                  <pre className="merge-editor__preview">
                    {currentConflict.baseLines.join("\n") || "\u00a0"}
                  </pre>
                </div>
                <div>
                  <div className="merge-editor__hunk-label">
                    {t("files.conflict.local")}
                  </div>
                  <pre className="merge-editor__preview">
                    {currentConflict.localLines.join("\n") || "\u00a0"}
                  </pre>
                </div>
                <div>
                  <div className="merge-editor__hunk-label">
                    {t("files.conflict.disk")}
                  </div>
                  <pre className="merge-editor__preview">
                    {currentConflict.diskLines.join("\n") || "\u00a0"}
                  </pre>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <label className="merge-editor__output-label" htmlFor="conflict-merge-output">
        {t("files.conflict.mergeOutputLabel")}
      </label>
      <textarea
        id="conflict-merge-output"
        className="merge-editor__output"
        value={resolvedText}
        spellCheck={false}
        onChange={(event) => {
          setManualEdit(true);
          setDirty(true);
          setResolvedText(event.target.value);
        }}
      />
    </div>
  );
}
