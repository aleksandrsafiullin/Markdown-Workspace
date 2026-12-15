import type { PathProbePort } from "../../application/ports/path-probe-port";
import type { PathProbeResult } from "../../domain/diagnostics/link-diagnostics";
import type { ProbeAuthorizedPathsRequest } from "./contracts";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriPathProbeAdapter implements PathProbePort {
  async probePaths(
    paths: readonly string[],
    signal?: AbortSignal,
  ): Promise<PathProbeResult[]> {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (!isTauri()) {
      throw new Error("Path probe requires the Tauri runtime");
    }

    const request: ProbeAuthorizedPathsRequest = { paths };
    const results = await invokeCommand<PathProbeResult[]>("probe_authorized_paths", {
      request,
    });

    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    return results;
  }
}

export const pathProbeAdapter = new TauriPathProbeAdapter();
