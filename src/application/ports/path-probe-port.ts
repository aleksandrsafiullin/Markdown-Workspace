import type { PathProbeResult } from "../../domain/diagnostics/link-diagnostics";

export interface PathProbePort {
  probePaths(
    paths: readonly string[],
    signal?: AbortSignal,
  ): Promise<PathProbeResult[]>;
}
