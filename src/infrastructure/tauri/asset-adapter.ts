import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export interface AuthorizedAssetResult {
  readonly dataUrl: string;
  readonly mimeType: string;
  readonly byteLength: number;
}

export async function readAuthorizedAsset(
  path: string,
): Promise<AuthorizedAssetResult> {
  if (!isTauri()) {
    return {
      dataUrl: "",
      mimeType: "application/octet-stream",
      byteLength: 0,
    };
  }
  return invokeCommand<AuthorizedAssetResult>("read_authorized_asset_command", {
    path,
  });
}
