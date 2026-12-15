import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";
import type { AcknowledgeDiskContentArgs } from "../../application/documents/external-reload";

export async function acknowledgeDiskContent(
  args: AcknowledgeDiskContentArgs,
): Promise<void> {
  if (!isTauri()) {
    return;
  }
  await invokeCommand<void>("acknowledge_disk_content", {
    request: {
      path: args.path,
      contentHash: args.contentHash,
      byteLength: args.byteLength,
    },
  });
}
