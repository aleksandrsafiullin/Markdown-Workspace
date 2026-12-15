import { COMMAND_IDS, type CommandId } from "./command-ids";
import type { CommandRegistry } from "./command-registry";
import { eventMatchesModChord, parseModShortcut } from "./format-shortcut-dispatcher";

/**
 * Convert registry Mod+ chords to muda accelerator strings.
 * `Mod` → `CmdOrCtrl`; `,` → `Comma`; single letters uppercased.
 */
export function modShortcutToMuda(shortcut: string): string {
  return shortcut
    .split("+")
    .map((part) => {
      if (part === "Mod") {
        return "CmdOrCtrl";
      }
      if (part === ",") {
        return "Comma";
      }
      if (part.length === 1 && /[a-z]/i.test(part)) {
        return part.toUpperCase();
      }
      return part;
    })
    .join("+");
}

/** Expected native-menu accelerator bindings (must match Rust `menu.rs`). */
export const EXPECTED_MENU_ACCEL_BINDINGS: ReadonlyArray<{
  readonly id: CommandId;
  readonly modShortcut: string;
  readonly muda: string;
}> = [
  { id: COMMAND_IDS.FILE_NEW, modShortcut: "Mod+N", muda: "CmdOrCtrl+N" },
  { id: COMMAND_IDS.FILE_OPEN, modShortcut: "Mod+O", muda: "CmdOrCtrl+O" },
  {
    id: COMMAND_IDS.FILE_OPEN_FOLDER,
    modShortcut: "Mod+Shift+O",
    muda: "CmdOrCtrl+Shift+O",
  },
  { id: COMMAND_IDS.FILE_SAVE, modShortcut: "Mod+S", muda: "CmdOrCtrl+S" },
  {
    id: COMMAND_IDS.FILE_SAVE_AS,
    modShortcut: "Mod+Shift+S",
    muda: "CmdOrCtrl+Shift+S",
  },
  {
    id: COMMAND_IDS.FILE_SAVE_ALL,
    modShortcut: "Mod+Alt+S",
    muda: "CmdOrCtrl+Alt+S",
  },
  {
    id: COMMAND_IDS.FILE_PRINT,
    modShortcut: "Mod+Alt+P",
    muda: "CmdOrCtrl+Alt+P",
  },
  { id: COMMAND_IDS.FILE_CLOSE, modShortcut: "Mod+W", muda: "CmdOrCtrl+W" },
  {
    id: COMMAND_IDS.FILE_REOPEN_CLOSED_TAB,
    modShortcut: "Mod+Shift+T",
    muda: "CmdOrCtrl+Shift+T",
  },
  { id: COMMAND_IDS.EDIT_FIND, modShortcut: "Mod+F", muda: "CmdOrCtrl+F" },
  {
    id: COMMAND_IDS.SEARCH_WORKSPACE,
    modShortcut: "Mod+Shift+F",
    muda: "CmdOrCtrl+Shift+F",
  },
  {
    id: COMMAND_IDS.COMMAND_PALETTE,
    modShortcut: "Mod+Shift+P",
    muda: "CmdOrCtrl+Shift+P",
  },
  { id: COMMAND_IDS.QUICK_OPEN, modShortcut: "Mod+P", muda: "CmdOrCtrl+P" },
  {
    id: COMMAND_IDS.VIEW_TOGGLE_SIDEBAR,
    modShortcut: "Mod+Alt+B",
    muda: "CmdOrCtrl+Alt+B",
  },
  {
    id: COMMAND_IDS.VIEW_PANES_PREVIEW_ONLY,
    modShortcut: "Mod+1",
    muda: "CmdOrCtrl+1",
  },
  {
    id: COMMAND_IDS.VIEW_PANES_BOTH,
    modShortcut: "Mod+2",
    muda: "CmdOrCtrl+2",
  },
  {
    id: COMMAND_IDS.VIEW_PANES_EDITOR_ONLY,
    modShortcut: "Mod+3",
    muda: "CmdOrCtrl+3",
  },
  {
    id: COMMAND_IDS.VIEW_SETTINGS,
    modShortcut: "Mod+,",
    muda: "CmdOrCtrl+Comma",
  },
  {
    id: COMMAND_IDS.NAVIGATE_BACK,
    modShortcut: "Mod+[",
    muda: "CmdOrCtrl+[",
  },
  {
    id: COMMAND_IDS.NAVIGATE_FORWARD,
    modShortcut: "Mod+]",
    muda: "CmdOrCtrl+]",
  },
];

// WebView2 can own keyboard focus in a child window. Accelerators handled by
// the native message loop are consumed there. Route the remaining keydowns
// through the same commands as the menu, leaving existing shell handlers alone.
const webviewBindings = EXPECTED_MENU_ACCEL_BINDINGS.flatMap(({ id, modShortcut }) => {
  if (id === COMMAND_IDS.FILE_PRINT || !/^(file|view|navigate)\./.test(id)) {
    return [];
  }
  const chord = parseModShortcut(modShortcut);
  return chord ? [{ id, chord }] : [];
});

export function dispatchWindowsMenuShortcut(
  event: KeyboardEvent,
  registry: CommandRegistry,
): boolean {
  if (
    !event.ctrlKey ||
    event.metaKey ||
    event.defaultPrevented ||
    event.isComposing ||
    event.key === "Process" ||
    event.key === "Dead" ||
    event.keyCode === 229 ||
    event.getModifierState("AltGraph")
  ) {
    return false;
  }
  // On AZERTY, Ctrl+Z has code KeyW. Never turn Undo into Close. For other
  // scripts keep the physical fallback, e.g. Russian Ctrl+ы on KeyS.
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : undefined;
  const match = webviewBindings.find(
    ({ chord }) =>
      (!letter || chord.keyToken === letter) && eventMatchesModChord(event, chord),
  );
  if (!match) {
    return false;
  }
  event.preventDefault();
  if (!event.repeat && registry.isEnabled(match.id)) {
    void registry.execute(match.id);
  }
  return true;
}
