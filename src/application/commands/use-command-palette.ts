import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  rankCommands,
  type CommandPaletteEntry,
  type RankedCommandPaletteEntry,
} from "../../domain/commands/command-palette";
import { COMMAND_IDS } from "./command-ids";
import {
  getCommandRegistry,
  type CommandRegistry,
  type RegisteredCommand,
} from "./command-registry";

export interface UseCommandPaletteResult {
  readonly isOpen: boolean;
  readonly query: string;
  readonly results: readonly RankedCommandPaletteEntry[];
  readonly focusedIndex: number;
  readonly open: () => void;
  readonly close: () => void;
  readonly setQuery: (query: string) => void;
  readonly setFocusedIndex: (index: number) => void;
  readonly moveFocus: (delta: number) => void;
  readonly executeFocused: () => Promise<boolean>;
  readonly executeResult: (result: RankedCommandPaletteEntry) => Promise<boolean>;
}

function toPaletteEntry(command: RegisteredCommand): CommandPaletteEntry {
  return {
    id: command.id,
    label: command.label,
    category: command.category,
    shortcuts: command.shortcuts,
    enabled: command.enabled,
    disabledReason: command.disabledReason,
  };
}

export function useCommandPalette(
  registry: CommandRegistry = getCommandRegistry(),
): UseCommandPaletteResult {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [commands, setCommands] = useState<readonly CommandPaletteEntry[]>(() =>
    registry.list().map(toPaletteEntry),
  );
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const sync = () => {
      setCommands(registry.list().map(toPaletteEntry));
    };
    sync();
    return registry.subscribe(sync);
  }, [registry]);

  const visibleCommands = useMemo(() => {
    if (!isOpen) {
      return commands;
    }
    return commands.filter((command) => command.id !== COMMAND_IDS.COMMAND_PALETTE);
  }, [commands, isOpen]);

  const results = useMemo(
    () => rankCommands(query, visibleCommands),
    [query, visibleCommands],
  );

  const resolvedFocusedIndex = useMemo(() => {
    if (results.length === 0) {
      return -1;
    }
    return Math.min(Math.max(0, focusedIndex), results.length - 1);
  }, [focusedIndex, results.length]);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
    setFocusedIndex(0);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    window.requestAnimationFrame(() => {
      previous?.focus?.();
    });
  }, []);

  const open = useCallback(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIsOpen(true);
    setQuery("");
    setFocusedIndex(0);
  }, []);

  const setQueryAndResetFocus = useCallback((value: string) => {
    setQuery(value);
    setFocusedIndex(0);
  }, []);

  const executeResult = useCallback(
    async (result: RankedCommandPaletteEntry): Promise<boolean> => {
      const executed = await registry.execute(result.entry.id as never);
      if (executed) {
        close();
      }
      return executed;
    },
    [close, registry],
  );

  const executeFocused = useCallback(async () => {
    if (resolvedFocusedIndex < 0 || resolvedFocusedIndex >= results.length) {
      return false;
    }
    return executeResult(results[resolvedFocusedIndex]!);
  }, [executeResult, resolvedFocusedIndex, results]);

  const moveFocus = useCallback(
    (delta: number) => {
      if (results.length === 0) {
        setFocusedIndex(-1);
        return;
      }
      setFocusedIndex((current) => {
        const start = current < 0 ? (delta > 0 ? -1 : results.length) : current;
        return Math.min(Math.max(0, start + delta), results.length - 1);
      });
    },
    [results.length],
  );

  return {
    isOpen,
    query,
    results,
    focusedIndex: resolvedFocusedIndex,
    open,
    close,
    setQuery: setQueryAndResetFocus,
    setFocusedIndex,
    moveFocus,
    executeFocused,
    executeResult,
  };
}
