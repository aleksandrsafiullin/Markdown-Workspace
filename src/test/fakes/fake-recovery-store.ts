import type {
  ListRecoverySnapshotsInput,
  ListRecoverySnapshotsResult,
  RecoveryPort,
  WriteRecoverySnapshotInput,
  WriteRecoverySnapshotResult,
} from "../../application/ports/recovery-port";
import { sha256HexUtf8 } from "../../domain/recovery/content-hash";
import type {
  RecoverySnapshot,
  RecoverySnapshotSummary,
} from "../../domain/recovery/recovery-types";

/**
 * Map-backed durable recovery store for restart simulation (P6-11).
 * Shared across DocumentService lifetimes to model process A → process B.
 */
export class FakeRecoveryStore implements RecoveryPort {
  private readonly blobs = new Map<string, RecoverySnapshot>();
  private seq = 0;
  /** When set, next writeSnapshot hangs until the gate resolves (mid-write kill). */
  private writeGate: Promise<void> | null = null;

  /** Hold the next write open until `releaseWriteGate()` — simulates kill mid-force-write. */
  armWriteGate(): { release: () => void } {
    let release!: () => void;
    this.writeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      release: () => {
        release();
        this.writeGate = null;
      },
    };
  }

  seed(snapshot: RecoverySnapshot): void {
    this.blobs.set(snapshot.snapshotId, snapshot);
  }

  snapshotIds(): string[] {
    return [...this.blobs.keys()];
  }

  async writeSnapshot(
    input: WriteRecoverySnapshotInput,
  ): Promise<WriteRecoverySnapshotResult> {
    if (this.writeGate) {
      await this.writeGate;
    }
    const contentHash = await sha256HexUtf8(input.text);
    this.seq += 1;
    const snapshotId = `fake-snap-${this.seq}-${input.documentId}`;
    const capturedAtMs = Date.now();
    const blob: RecoverySnapshot = {
      schemaVersion: 1,
      snapshotId,
      documentId: input.documentId,
      displayName: input.displayName,
      canonicalPath: input.canonicalPath,
      revision: input.revision,
      capturedAtMs,
      encoding: input.encoding,
      lineEnding: input.lineEnding,
      hadFinalNewline: input.hadFinalNewline,
      baseContentHash: input.baseContentHash,
      contentHash,
      text: input.text,
      checksum: contentHash,
    };

    // Demote prior current for same documentId to previous; keep ≤2 gens.
    const sameDoc = [...this.blobs.values()].filter(
      (entry) => entry.documentId === input.documentId,
    );
    const ordered = sameDoc.sort((a, b) => b.capturedAtMs - a.capturedAtMs);
    const keepPrevious = ordered[0];
    for (const entry of sameDoc) {
      this.blobs.delete(entry.snapshotId);
    }
    if (keepPrevious) {
      this.blobs.set(keepPrevious.snapshotId, keepPrevious);
    }
    this.blobs.set(snapshotId, blob);

    // Drop older than previous (≤2).
    const remaining = [...this.blobs.values()]
      .filter((entry) => entry.documentId === input.documentId)
      .sort((a, b) => b.capturedAtMs - a.capturedAtMs);
    for (const entry of remaining.slice(2)) {
      this.blobs.delete(entry.snapshotId);
    }

    return {
      snapshotId,
      contentHash,
      capturedAtMs,
      generation: "current",
      totalBlobBytes: input.text.length,
      deletedDocumentIds: [],
    };
  }

  async listSnapshots(
    input: ListRecoverySnapshotsInput,
  ): Promise<ListRecoverySnapshotsResult> {
    let entries = [...this.blobs.values()];
    if (input.documentId) {
      entries = entries.filter((entry) => entry.documentId === input.documentId);
    }
    entries.sort((a, b) => b.capturedAtMs - a.capturedAtMs);

    const byDoc = new Map<string, RecoverySnapshot[]>();
    for (const entry of entries) {
      const list = byDoc.get(entry.documentId) ?? [];
      list.push(entry);
      byDoc.set(entry.documentId, list);
    }

    const snapshots: RecoverySnapshotSummary[] = [];
    for (const group of byDoc.values()) {
      group.forEach((entry, index) => {
        snapshots.push({
          snapshotId: entry.snapshotId,
          documentId: entry.documentId,
          displayName: entry.displayName,
          canonicalPath: entry.canonicalPath,
          revision: entry.revision,
          capturedAtMs: entry.capturedAtMs,
          contentHash: entry.contentHash,
          byteLength: entry.text.length,
          encoding: entry.encoding,
          lineEnding: entry.lineEnding,
          hadFinalNewline: entry.hadFinalNewline,
          baseContentHash: entry.baseContentHash,
          generation: index === 0 ? "current" : "previous",
        });
      });
    }
    snapshots.sort((a, b) => b.capturedAtMs - a.capturedAtMs);
    return { snapshots, deletedDocumentIds: [] };
  }

  async readSnapshot(snapshotId: string): Promise<RecoverySnapshot> {
    const blob = this.blobs.get(snapshotId);
    if (!blob) {
      throw new Error(`recovery snapshot not found: ${snapshotId}`);
    }
    return blob;
  }

  async deleteSnapshot(
    selector: { snapshotId: string } | { documentId: string },
  ): Promise<void> {
    if ("snapshotId" in selector) {
      this.blobs.delete(selector.snapshotId);
      return;
    }
    for (const [id, blob] of this.blobs) {
      if (blob.documentId === selector.documentId) {
        this.blobs.delete(id);
      }
    }
  }

  async clearAll(): Promise<void> {
    this.blobs.clear();
  }
}
