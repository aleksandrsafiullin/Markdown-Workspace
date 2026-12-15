import { isTauri } from "./is-tauri";
import { invokeCommand } from "./invoke";

export async function revealInFileManager(path: string): Promise<void> {
  if (!isTauri()) {
    throw new Error("Reveal in file manager requires the desktop app.");
  }
  await invokeCommand("reveal_in_file_manager", { path });
}
