import type { CommandId } from "./command-ids";
import type { CommandRegistry } from "./command-registry";

export interface ParsedModChord {
  readonly requireMod: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly keyToken: string;
}

/**
 * Parse registry Mod+ chords (`Mod+Shift+B`, `Mod+Alt+1`, `Mod+Shift+.`).
 * Returns null for empty / unparseable strings.
 */
export function parseModShortcut(shortcut: string): ParsedModChord | null {
  const parts = shortcut.split("+").filter(Boolean);
  if (parts.length === 0) {
    return null;
  }
  let requireMod = false;
  let shift = false;
  let alt = false;
  let keyToken: string | null = null;
  for (const part of parts) {
    const token = part.trim();
    if (/^Mod$/i.test(token)) {
      requireMod = true;
      continue;
    }
    if (/^Shift$/i.test(token)) {
      shift = true;
      continue;
    }
    if (/^Alt$/i.test(token)) {
      alt = true;
      continue;
    }
    if (keyToken !== null) {
      return null;
    }
    keyToken = token.length === 1 ? token.toLowerCase() : token.toLowerCase();
  }
  if (!requireMod || keyToken === null) {
    return null;
  }
  return { requireMod, shift, alt, keyToken };
}

function codeMatchesToken(code: string, token: string): boolean {
  if (/^[a-z]$/.test(token)) {
    return code === `Key${token.toUpperCase()}`;
  }
  if (/^[0-9]$/.test(token)) {
    return code === `Digit${token}` || code === `Numpad${token}`;
  }
  if (token === ".") {
    return code === "Period" || code === "NumpadDecimal";
  }
  if (token === ",") {
    return code === "Comma";
  }
  if (token === "[") {
    return code === "BracketLeft";
  }
  if (token === "]") {
    return code === "BracketRight";
  }
  return false;
}

export function eventMatchesModChord(
  event: KeyboardEvent,
  chord: ParsedModChord,
): boolean {
  const mod = event.metaKey || event.ctrlKey;
  if (chord.requireMod !== mod) {
    return false;
  }
  if (event.shiftKey !== chord.shift) {
    return false;
  }
  if (event.altKey !== chord.alt) {
    return false;
  }
  const key =
    event.key.length === 1 ? event.key.toLowerCase() : event.key.toLowerCase();
  if (key === chord.keyToken) {
    return true;
  }
  // Shift/Alt can remmap event.key (e.g. Shift+Digit7 → "&"); prefer code.
  return codeMatchesToken(event.code, chord.keyToken);
}

export function isNonEditorTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export interface FormatShortcutBinding {
  readonly commandId: CommandId;
  readonly shortcut: string;
  readonly chord: ParsedModChord;
}

/**
 * Build dispatch map from registry: format.* commands including legacy aliases.
 * Registry is the source of truth — no parallel shortcut table.
 */
export function buildFormatShortcutBindings(
  registry: CommandRegistry,
): readonly FormatShortcutBinding[] {
  const bindings: FormatShortcutBinding[] = [];
  for (const command of registry.list()) {
    if (!command.id.startsWith("format.")) {
      continue;
    }
    for (const shortcut of command.shortcuts) {
      const chord = parseModShortcut(shortcut);
      if (chord) bindings.push({ commandId: command.id, shortcut, chord });
    }
  }
  return bindings;
}

/** Primary shortcut text for tooltips — only when the chord is dispatcher-backed. */
export function getDispatchableFormatShortcut(
  registry: CommandRegistry,
  commandId: CommandId,
): string | undefined {
  if (!commandId.startsWith("format.")) {
    return undefined;
  }
  const command = registry.get(commandId);
  const shortcut = command?.shortcuts[0];
  if (!shortcut) {
    return undefined;
  }
  return parseModShortcut(shortcut) ? shortcut : undefined;
}

export interface TryDispatchFormatShortcutOptions {
  readonly registry: CommandRegistry;
  readonly event: KeyboardEvent;
  /** Optional precomputed bindings; rebuilt from registry when omitted. */
  readonly bindings?: readonly FormatShortcutBinding[];
}

/**
 * If the event matches an enabled format.* chord, preventDefault + execute.
 * Disabled commands: no-op (do not steal the key). Non-editor INPUT/TEXTAREA: ignore.
 */
export function tryDispatchFormatShortcut(
  options: TryDispatchFormatShortcutOptions,
): boolean {
  const { registry, event } = options;
  if (event.defaultPrevented || event.isComposing) {
    return false;
  }
  if (isNonEditorTextField(event.target)) {
    return false;
  }
  const bindings = options.bindings ?? buildFormatShortcutBindings(registry);
  for (const binding of bindings) {
    if (!eventMatchesModChord(event, binding.chord)) {
      continue;
    }
    if (!registry.isEnabled(binding.commandId)) {
      return false;
    }
    event.preventDefault();
    if (!event.repeat) void registry.execute(binding.commandId);
    return true;
  }
  return false;
}
