import type { BuildMetadata } from "../../domain/about/build-metadata";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class BuildMetadataUnavailableError extends Error {
  readonly messageKey = "about.desktopOnly";

  constructor() {
    super("about.desktopOnly");
    this.name = "BuildMetadataUnavailableError";
  }
}

export async function fetchBuildMetadata(): Promise<BuildMetadata> {
  if (!isTauri()) {
    throw new BuildMetadataUnavailableError();
  }
  return invokeCommand<BuildMetadata>("get_build_metadata");
}
