import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";
import { getCommandRegistry } from "../../application/commands/command-registry";
import type { CommandId } from "../../application/commands/command-ids";
import { logger } from "../logging/logger";

/** Custom menu ids mirrored in Rust handle map (sync these only). */
export const MENU_ENABLEMENT_IDS: readonly CommandId[] = [
  "file.new",
  "file.open",
  "file.open-folder",
  "file.save",
  "file.save-as",
  "file.save-all",
  "file.export-html",
  "file.print",
  "file.close",
  "file.reopen-closed-tab",
  "edit.find",
  "search.workspace",
  "quick.open",
  "command.palette",
  "view.toggle-sidebar",
  "view.toggle-editor",
  "view.toggle-preview",
  "view.panes-preview-only",
  "view.panes-both",
  "view.panes-editor-only",
  "preview.toggleLineNumbers",
  "view.theme-light",
  "view.theme-dark",
  "view.theme-system",
  "editor.toggleLineWrap",
  "editor.toggleLineNumbers",
  "editor.toggleActiveLineHighlight",
  "view.settings",
  "navigate.back",
  "navigate.forward",
  "help.documentation",
  "help.getting-started",
  "help.about",
];

/**
 * PRIMARY enablement path (D6): registry → `menu_set_enabled` → Rust MenuItem handle map.
 * Do not use FE `Menu.get` for Rust-built application menus.
 */
export function setupMenuEnablementSync(): () => void {
  if (!isTauri()) {
    return () => undefined;
  }

  const registry = getCommandRegistry();
  let raf = 0;
  const lastSent = new Map<string, boolean>();

  const flush = (): void => {
    raf = 0;
    for (const id of MENU_ENABLEMENT_IDS) {
      const enabled = registry.isEnabled(id);
      if (lastSent.get(id) === enabled) {
        continue;
      }
      // Only record success — delete on failure so the next sync retries.
      void invokeCommand("menu_set_enabled", { id, enabled })
        .then(() => {
          if (registry.isEnabled(id) === enabled) {
            lastSent.set(id, enabled);
          }
        })
        .catch((error) => {
          lastSent.delete(id);
          logger.debug(`menu_set_enabled failed for ${id}: ${String(error)}`);
        });
    }
  };

  const schedule = (): void => {
    if (raf !== 0) {
      return;
    }
    raf = window.requestAnimationFrame(flush);
  };

  schedule();
  const unsub = registry.subscribe(schedule);

  return () => {
    unsub();
    if (raf !== 0) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
  };
}
