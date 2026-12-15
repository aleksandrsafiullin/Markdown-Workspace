import { describe, expect, it } from "vitest";
import { DocumentService } from "../../src/application/documents/document-service";
import { FakeDocumentIoPort } from "../../src/test/fakes/fake-document-io";
import { FakeDialogPort } from "../../src/test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../src/test/fakes/fake-session-port";
import { FakeRecoveryStore } from "../../src/test/fakes/fake-recovery-store";
import { sha256HexUtf8 } from "../../src/domain/recovery/content-hash";
import type { RecoverySnapshot } from "../../src/domain/recovery/recovery-types";

async function seedBlob(
  partial: Partial<RecoverySnapshot> & {
    snapshotId: string;
    documentId: string;
    text: string;
  },
): Promise<RecoverySnapshot> {
  const contentHash = await sha256HexUtf8(partial.text);
  return {
    schemaVersion: 1,
    snapshotId: partial.snapshotId,
    documentId: partial.documentId,
    displayName: partial.displayName ?? "note.md",
    canonicalPath: partial.canonicalPath ?? null,
    revision: partial.revision ?? 1,
    capturedAtMs: partial.capturedAtMs ?? Date.now(),
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    baseContentHash: partial.baseContentHash ?? null,
    contentHash,
    text: partial.text,
    checksum: contentHash,
  };
}

function makeService(recovery: FakeRecoveryStore, io?: FakeDocumentIoPort): DocumentService {
  return new DocumentService({
    io: io ?? new FakeDocumentIoPort(),
    dialogs: new FakeDialogPort(),
    session: new FakeSessionPort(),
    recovery,
    authorizeParentOfFile: async (path) => path,
    getRecoverySettings: () => ({
      enabled: true,
      idleMs: 2000,
      retentionDays: 14,
    }),
  });
}

describe("recovery restart simulation (P6-11 A9/A10)", () => {
  it("A9: forced write succeeds then restart sees new durable blob via gate", async () => {
    const store = new FakeRecoveryStore();
    store.seed(
      await seedBlob({
        snapshotId: "old-snap",
        documentId: "doc-u",
        text: "pre-restore",
        canonicalPath: null,
      }),
    );

    const serviceA = makeService(store);
    serviceA.beginStartup();
    expect(await serviceA.probeRecoveryStartup()).toBe(true);
    expect(await serviceA.restoreFromRecoverySnapshot("old-snap")).toBe(true);
    expect(store.snapshotIds()).not.toContain("old-snap");
    const afterRestore = await store.listSnapshots({ retentionDays: 14 });
    expect(afterRestore.snapshots.length).toBeGreaterThanOrEqual(1);
    const newId = afterRestore.snapshots[0]!.snapshotId;
    expect(newId).not.toBe("old-snap");
    const durable = await store.readSnapshot(newId);
    expect(durable.text).toBe("pre-restore");

    // Process B: new DocumentService + same Map-backed port
    const serviceB = makeService(store);
    serviceB.beginStartup();
    expect(await serviceB.probeRecoveryStartup()).toBe(true);
    const pending = serviceB.getPendingRecoverySnapshots();
    expect(pending.some((s) => s.snapshotId === newId)).toBe(true);
    expect(await serviceB.restoreFromRecoverySnapshot(newId)).toBe(true);
    expect(serviceB.getActiveDocument()?.text).toBe("pre-restore");
  });

  it("A10: path-backed + untitled dirty survive restart; Restore/Discard work", async () => {
    const store = new FakeRecoveryStore();
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/path.md", {
      text: "disk",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 4,
        modifiedAtMs: 1,
        contentHash: "disk-hash",
      },
      canonicalPath: "/tmp/path.md",
      displayPath: "path.md",
      softSizeWarning: false,
      isReadOnly: false,
    });

    store.seed(
      await seedBlob({
        snapshotId: "snap-path",
        documentId: "doc-path",
        text: "path-dirty-local",
        canonicalPath: "/tmp/path.md",
        displayName: "path.md",
        capturedAtMs: 2000,
      }),
    );
    store.seed(
      await seedBlob({
        snapshotId: "snap-untitled",
        documentId: "doc-untitled",
        text: "untitled-dirty",
        canonicalPath: null,
        displayName: "Untitled.md",
        capturedAtMs: 1000,
      }),
    );

    // Lifetime 1 ended with durable snapshots only (simulated crash after flush).
    const serviceB = makeService(store, io);
    serviceB.beginStartup();
    expect(await serviceB.probeRecoveryStartup()).toBe(true);
    const pending = serviceB.getPendingRecoverySnapshots();
    expect(pending.map((s) => s.snapshotId).sort()).toEqual([
      "snap-path",
      "snap-untitled",
    ]);

    const pathBlob = await store.readSnapshot("snap-path");
    const untitledBlob = await store.readSnapshot("snap-untitled");
    expect(pathBlob.text).toBe("path-dirty-local");
    expect(untitledBlob.text).toBe("untitled-dirty");

    expect(await serviceB.discardRecoverySnapshot("snap-untitled")).toBe(true);
    expect(store.snapshotIds()).not.toContain("snap-untitled");

    expect(await serviceB.restoreFromRecoverySnapshot("snap-path")).toBe(true);
    expect(serviceB.getActiveDocument()?.text).toBe("path-dirty-local");
    expect(serviceB.getActiveDocument()?.isDirty).toBe(true);
    expect(serviceB.getPendingRecoverySnapshots()).toHaveLength(0);

    await serviceB.completeRecoveryStartup();
    expect(serviceB.getStartupPhase()).toBe("ready");
  });

  it("A8-shaped: kill before forced write completes keeps old snapshot listable", async () => {
    const store = new FakeRecoveryStore();
    store.seed(
      await seedBlob({
        snapshotId: "snap-kill",
        documentId: "doc-kill",
        text: "must-survive",
        canonicalPath: null,
      }),
    );
    const { release } = store.armWriteGate();

    const serviceA = makeService(store);
    serviceA.beginStartup();
    await serviceA.probeRecoveryStartup();

    let settled = false;
    const restorePromise = serviceA.restoreFromRecoverySnapshot("snap-kill").then((ok) => {
      settled = true;
      return ok;
    });

    // Mid-write: abandon process A without awaiting (simulated kill -9).
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    expect(store.snapshotIds()).toContain("snap-kill");

    // Process B with same durable store — old id still listable, no silent loss.
    const serviceB = makeService(store);
    serviceB.beginStartup();
    expect(await serviceB.probeRecoveryStartup()).toBe(true);
    expect(
      serviceB.getPendingRecoverySnapshots().some((s) => s.snapshotId === "snap-kill"),
    ).toBe(true);
    expect((await store.readSnapshot("snap-kill")).text).toBe("must-survive");

    release();
    // Orphaned restore from A may complete; must not leave empty store without reason.
    await restorePromise.catch(() => undefined);
  });
});
