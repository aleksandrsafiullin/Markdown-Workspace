import { isTauri } from "./is-tauri";
import { invokeCommand } from "./invoke";

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    await invokeCommand("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export { openAuthorizedPath } from "./open-path-adapter";
