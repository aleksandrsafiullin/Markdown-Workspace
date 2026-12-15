import { isTauri } from "./is-tauri";
import { invokeCommand } from "./invoke";

export async function openAuthorizedPath(path: string): Promise<void> {
  if (!isTauri()) {
    throw new Error("Open with OS requires the desktop app.");
  }
  await invokeCommand("open_authorized_path", { path });
}
