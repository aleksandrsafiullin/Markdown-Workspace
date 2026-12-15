import type {
  ImageAssetPort,
  WriteImageAssetParams,
  WriteImageAssetResult,
} from "../../application/editor/import-image-asset";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export async function writeAuthorizedImageAsset(
  params: WriteImageAssetParams,
): Promise<WriteImageAssetResult> {
  if (!isTauri()) {
    throw new Error("editor.imagePaste.desktopOnly");
  }
  return invokeCommand<WriteImageAssetResult>("write_authorized_image_asset", {
    request: {
      documentPath: params.documentPath,
      relativeDir: params.relativeDir,
      fileStem: params.fileStem,
      extension: params.extension,
      bytesBase64: params.bytesBase64,
    },
  });
}

export async function rollbackAuthorizedImageAsset(
  rollbackToken: string,
): Promise<void> {
  if (!isTauri()) {
    return;
  }
  await invokeCommand<{ ok: boolean }>("rollback_authorized_image_asset", {
    request: { rollbackToken },
  });
}

export function createImageAssetAdapter(): ImageAssetPort {
  return {
    write: writeAuthorizedImageAsset,
    rollback: rollbackAuthorizedImageAsset,
  };
}
