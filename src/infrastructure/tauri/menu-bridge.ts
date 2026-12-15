import { listen } from "@tauri-apps/api/event";
import type { CommandId } from "../../application/commands/command-ids";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { i18n } from "../localization/init-i18n";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";
import { setupMenuEnablementSync } from "./menu-enablement";
import { logger } from "../logging/logger";

export async function setupMenuBridge(): Promise<() => void> {
  if (!isTauri()) {
    return () => undefined;
  }

  const unlisten = await listen<string>("menu://action", async (event) => {
    const commandId = event.payload as CommandId;
    logger.debug(`Menu action received: ${commandId}`);
    await getCommandRegistry().execute(commandId);
  });

  const unsubEnablement = setupMenuEnablementSync();
  // Keep native menu titles in the same locale as the WebView, including
  // startup and live settings changes. Serialize rapid switches so an older
  // IPC completion cannot overwrite the last choice.
  let pending = Promise.resolve();
  let lastLocale: string | undefined;
  const updateLocale = (locale: string) => {
    if (lastLocale === locale) {
      return;
    }
    lastLocale = locale;
    pending = pending
      .then(() => invokeCommand<void>("menu_set_locale", { locale }))
      .catch(() => {
        if (lastLocale === locale) {
          lastLocale = undefined;
        }
        logger.warn("Could not update native menu language");
      });
  };
  i18n.on("languageChanged", updateLocale);
  updateLocale(i18n.resolvedLanguage ?? i18n.language);
  await pending;

  return () => {
    i18n.off("languageChanged", updateLocale);
    unsubEnablement();
    unlisten();
  };
}
