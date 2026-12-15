import type {
  ListRecoverySnapshotsInput,
  ListRecoverySnapshotsResult,
  RecoveryPort,
  WriteRecoverySnapshotInput,
  WriteRecoverySnapshotResult,
} from "../../application/ports/recovery-port";
import type { RecoverySnapshot } from "../../domain/recovery/recovery-types";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

function requireTauri(): void {
  if (!isTauri()) {
    throw new Error("Recovery storage requires the Tauri runtime");
  }
}

function normalizeDeletedIds(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

export class TauriRecoveryAdapter implements RecoveryPort {
  async writeSnapshot(
    input: WriteRecoverySnapshotInput,
  ): Promise<WriteRecoverySnapshotResult> {
    requireTauri();
    const result = await invokeCommand<
      WriteRecoverySnapshotResult & {
        deletedDocumentIds?: readonly string[];
      }
    >("write_recovery_snapshot", {
      request: input,
    });
    return {
      ...result,
      deletedDocumentIds: normalizeDeletedIds(result.deletedDocumentIds),
    };
  }

  async listSnapshots(
    input: ListRecoverySnapshotsInput,
  ): Promise<ListRecoverySnapshotsResult> {
    requireTauri();
    const response = await invokeCommand<{
      snapshots: ListRecoverySnapshotsResult["snapshots"];
      deletedDocumentIds?: readonly string[];
    }>("list_recovery_snapshots", { request: input });
    return {
      snapshots: response.snapshots,
      deletedDocumentIds: normalizeDeletedIds(response.deletedDocumentIds),
    };
  }

  async readSnapshot(snapshotId: string): Promise<RecoverySnapshot> {
    requireTauri();
    return invokeCommand<RecoverySnapshot>("read_recovery_snapshot", {
      request: { snapshotId },
    });
  }

  async deleteSnapshot(
    selector: { snapshotId: string } | { documentId: string },
  ): Promise<void> {
    requireTauri();
    const request =
      "snapshotId" in selector
        ? { snapshotId: selector.snapshotId, documentId: null }
        : { snapshotId: null, documentId: selector.documentId };
    await invokeCommand<{ ok: boolean }>("delete_recovery_snapshot", { request });
  }

  async clearAll(): Promise<void> {
    requireTauri();
    await invokeCommand<{ ok: boolean }>("clear_recovery_snapshots");
  }
}

export const recoveryAdapter = new TauriRecoveryAdapter();
