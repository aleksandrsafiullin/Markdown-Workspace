import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentService } from "./document-service";
import { clampLayoutToText, EXTERNAL_RELOAD_COALESCE_MS } from "./external-reload";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { createNotificationCoordinator } from "../notifications/notification-coordinator";
import type { FileWatchReconciledEvent } from "../../domain/watch/file-watch-reconcile";
import type { DiskFingerprint } from "../../domain/document/types";
import type { FileWatchService } from "../watch/file-watch-service";
import type { NotificationPayload } from "../notifications/notification-coordinator";
import { isDocumentSaveBlocked } from "../../domain/document/lifecycle";

const path = "/tmp/readme.md";

const baseFp: DiskFingerprint = {
  byteLength: 5,
  modifiedAtMs: 1,
  contentHash: "hash-v1",
};

const sampleFile = {
  text: "hello",
  encoding: "utf-8" as const,
  lineEnding: "lf" as const,
  hadFinalNewline: true,
  fingerprint: baseFp,
  canonicalPath: path,
  displayPath: "readme.md",
  softSizeWarning: false,
  isReadOnly: false,
};

function makeExternalEvent(
  overrides: Partial<FileWatchReconciledEvent> = {},
): FileWatchReconciledEvent {
  return {
    subscriptionId: "sub-1",
    path,
    outcome: "externalChange",
    fingerprint: {
      byteLength: 11,
      modifiedAtMs: 2,
      contentHash: "hash-v2",
    },
    observedAtMs: 2,
    readStatus: "ok",
    sourceKinds: ["modified"],
    previousPath: null,
    candidatePath: null,
    ...overrides,
  };
}

async function flushCoalesce(): Promise<void> {
  await vi.advanceTimersByTimeAsync(EXTERNAL_RELOAD_COALESCE_MS + 5);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("DocumentService external reload (P6-03)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function openAndStart(options?: {
    clean?: "auto-reload" | "prompt";
    ackFails?: number;
    readOnly?: boolean;
  }) {
    const io = new FakeDocumentIoPort();
    io.seed(path, { ...sampleFile, isReadOnly: options?.readOnly ?? false });
    let ackCalls = 0;
    const notifications: NotificationPayload[] = [];
    const coordinator = createNotificationCoordinator((items) => {
      notifications.length = 0;
      notifications.push(...items);
    });

    let reconcileListener:
      | ((batch: {
          subscriptionId: string;
          events: readonly FileWatchReconciledEvent[];
        }) => void)
      | null = null;

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (p) => p,
      getCleanExternalChange: () => options?.clean ?? "auto-reload",
      notifications: coordinator,
      translate: (key) => key,
      acknowledgeDiskContent: async () => {
        ackCalls += 1;
        if (ackCalls <= (options?.ackFails ?? 0)) {
          throw new Error("ack failed");
        }
      },
      fileWatch: {
        watchFiles: async () => ({
          subscriptionId: "sub-1",
          events: (async function* () {
            /* empty */
          })(),
        }),
        unwatch: async () => undefined,
        stopAll: async () => ({ stoppedCount: 0 }),
      } as unknown as FileWatchService,
      fileWatchReconcile: {
        subscribeReconciled: async (listener) => {
          reconcileListener = listener;
          return () => {
            reconcileListener = null;
          };
        },
      },
    });

    service.startExternalChangeHandling();
    await service.openPath(path);
    // Wait until watch coordinator attaches reconcile subscription.
    for (let i = 0; i < 20 && !reconcileListener; i += 1) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(reconcileListener).not.toBeNull();

    const emit = (event: FileWatchReconciledEvent) => {
      reconcileListener?.({
        subscriptionId: "sub-1",
        events: [event],
      });
    };

    return { io, service, notifications, emit, getAckCalls: () => ackCalls };
  }

  it("auto-reloads clean document and advances fingerprint", async () => {
    const { io, service, notifications, emit } = await openAndStart();
    io.seed(path, {
      ...sampleFile,
      text: "from disk",
      lineEnding: "crlf",
      fingerprint: {
        byteLength: 9,
        modifiedAtMs: 3,
        contentHash: "hash-v2",
      },
    });

    emit(makeExternalEvent());
    await flushCoalesce();

    const active = service.getActiveDocument();
    expect(active?.text).toBe("from disk");
    expect(active?.baseText).toBe("from disk");
    expect(active?.isDirty).toBe(false);
    expect(active?.lineEnding).toBe("crlf");
    expect(active?.diskFingerprint?.contentHash).toBe("hash-v2");
    expect(active?.externalChange.kind).toBe("none");
    expect(notifications.some((n) => n.message === "files.externalReloaded")).toBe(
      true,
    );
  });

  it("reloads an earlier external hash after an explicit save advances the baseline", async () => {
    const { io, service, emit, getAckCalls } = await openAndStart();
    const external = {
      ...sampleFile,
      text: "external B",
      fingerprint: {
        byteLength: 10,
        modifiedAtMs: 2,
        contentHash: "external-B",
      },
    };
    io.seed(path, external);
    emit(makeExternalEvent({ fingerprint: external.fingerprint }));
    await flushCoalesce();
    expect(service.getActiveDocument()?.text).toBe(external.text);
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "saved C");
    expect(await service.saveDocument(id)).toBe(true);
    const savedHash = service.getActiveDocument()?.diskFingerprint?.contentHash;
    expect(savedHash).not.toBe(external.fingerprint.contentHash);
    expect(service.getActiveDocument()).toMatchObject({
      text: "saved C",
      baseText: "saved C",
      isDirty: false,
    });

    const read = vi.spyOn(io, "read");
    io.seed(path, external);
    emit(makeExternalEvent({ fingerprint: external.fingerprint }));
    await flushCoalesce();
    expect(service.getActiveDocument()).toMatchObject({
      text: external.text,
      baseText: external.text,
      isDirty: false,
      diskFingerprint: external.fingerprint,
      externalChange: { kind: "none" },
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(getAckCalls()).toBe(2);
    // Once the current baseline actually is B, duplicate B is a no-op again.
    emit(makeExternalEvent({ fingerprint: external.fingerprint }));
    await flushCoalesce();
    expect(read).toHaveBeenCalledTimes(1);
    expect(getAckCalls()).toBe(2);
  });

  it.each(["explicit save", "keep-local conflict resolution"] as const)(
    "keeps dirty edits and detects restoration of an earlier hash after %s",
    async (saveMode) => {
      const { io, service, emit } = await openAndStart();
      const id = service.getActiveDocument()!.id;
      const external = {
        ...sampleFile,
        text: "external B",
        fingerprint: {
          byteLength: 10,
          modifiedAtMs: 2,
          contentHash: "external-B",
        },
      };
      if (saveMode === "keep-local conflict resolution") {
        service.applyChange(id, "saved C");
      }
      io.seed(path, external);
      emit(makeExternalEvent({ fingerprint: external.fingerprint }));
      await flushCoalesce();
      if (saveMode === "explicit save") {
        expect(service.getActiveDocument()?.text).toBe(external.text);
        service.applyChange(id, "saved C");
        expect(await service.saveDocument(id)).toBe(true);
      } else {
        expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
        expect(await service.resolveConflictKeepLocal(id)).toBe(true);
      }
      const savedFingerprint = service.getActiveDocument()!.diskFingerprint;
      expect(service.getActiveDocument()).toMatchObject({
        text: "saved C",
        baseText: "saved C",
        isDirty: false,
        externalChange: { kind: "none" },
      });
      expect(savedFingerprint?.contentHash).not.toBe(external.fingerprint.contentHash);
      service.applyChange(id, "local D remains protected");
      const read = vi.spyOn(io, "read");
      const save = vi.spyOn(io, "saveAtomic");
      io.seed(path, external);
      emit(makeExternalEvent({ fingerprint: external.fingerprint }));
      await flushCoalesce();
      const active = service.getActiveDocument()!;
      expect(active).toMatchObject({
        text: "local D remains protected",
        baseText: "saved C",
        isDirty: true,
        diskFingerprint: savedFingerprint,
        externalChange: {
          kind: "conflict",
          baseText: "saved C",
          localText: "local D remains protected",
          diskText: external.text,
          diskFingerprint: external.fingerprint,
        },
      });
      expect(isDocumentSaveBlocked(active)).toBe(true);
      service.applyChange(id, "attempted edit during conflict");
      expect(await service.saveDocument(id)).toBe(false);
      expect(service.getActiveDocument()?.text).toBe("local D remains protected");
      expect(save).not.toHaveBeenCalled();
      // Current conflict B is also a handled baseline, even though clean base is C.
      emit(makeExternalEvent({ fingerprint: external.fingerprint }));
      await flushCoalesce();
      expect(read).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("refreshes a dirty read-only conflict when disk returns to the clean baseline", async () => {
    const { io, service, emit, getAckCalls } = await openAndStart({ readOnly: true });
    const id = service.getActiveDocument()!.id;
    // A recovered in-memory buffer may be dirty even when the file is read-only.
    service.applyChange(id, "recovered local text");
    const external = {
      ...sampleFile,
      text: "external B",
      isReadOnly: true,
      fingerprint: {
        byteLength: 10,
        modifiedAtMs: 2,
        contentHash: "external-B",
      },
    };
    io.seed(path, external);
    emit(makeExternalEvent({ fingerprint: external.fingerprint }));
    await flushCoalesce();
    expect(service.getActiveDocument()?.externalChange).toMatchObject({
      kind: "conflict",
      diskText: external.text,
      diskFingerprint: external.fingerprint,
    });
    const read = vi.spyOn(io, "read");
    const save = vi.spyOn(io, "saveAtomic");
    io.seed(path, { ...sampleFile, isReadOnly: true });
    emit(makeExternalEvent({ fingerprint: baseFp }));
    await flushCoalesce();
    expect(service.getActiveDocument()).toMatchObject({
      text: "recovered local text",
      baseText: sampleFile.text,
      diskFingerprint: baseFp,
      isDirty: true,
      isReadOnly: true,
      externalChange: {
        kind: "conflict",
        localText: "recovered local text",
        diskText: sampleFile.text,
        diskFingerprint: baseFp,
      },
    });
    expect(await service.saveDocument(id)).toBe(false);
    emit(makeExternalEvent({ fingerprint: baseFp }));
    await flushCoalesce();
    expect(read).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(getAckCalls()).toBe(0);
  });

  it("prompt mode waits for accept; keep dismisses without ack", async () => {
    const { io, service, emit, getAckCalls } = await openAndStart({ clean: "prompt" });
    io.seed(path, {
      ...sampleFile,
      text: "prompt disk",
      fingerprint: {
        byteLength: 11,
        modifiedAtMs: 3,
        contentHash: "hash-v2",
      },
    });

    emit(makeExternalEvent());
    await flushCoalesce();

    expect(service.getActiveDocument()?.text).toBe("hello");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("reloading");

    const id = service.getActiveDocument()!.id;
    service.dismissExternalReload(id);
    expect(service.getActiveDocument()?.text).toBe("hello");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
    expect(getAckCalls()).toBe(0);

    // Re-prompt and accept
    emit(makeExternalEvent());
    await flushCoalesce();
    await service.acceptExternalReload(service.getActiveDocument()!.id);
    await Promise.resolve();
    await Promise.resolve();

    expect(service.getActiveDocument()?.text).toBe("prompt disk");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
    expect(getAckCalls()).toBe(1);
  });

  it("dirty document gets conflict stub without text overwrite", async () => {
    const { io, service, emit, notifications } = await openAndStart();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local edit");
    io.seed(path, {
      ...sampleFile,
      text: "disk edit",
      fingerprint: {
        byteLength: 9,
        modifiedAtMs: 4,
        contentHash: "hash-v2",
      },
    });

    emit(makeExternalEvent());
    await flushCoalesce();

    const active = service.getActiveDocument();
    expect(active?.text).toBe("local edit");
    expect(active?.externalChange.kind).toBe("conflict");
    if (active?.externalChange.kind === "conflict") {
      expect(active.externalChange.diskText).toBe("disk edit");
      expect(active.externalChange.localText).toBe("local edit");
      expect(active.externalChange.baseText).toBe("hello");
    }
    expect(notifications.some((n) => n.message === "files.externalConflict")).toBe(
      true,
    );
  });

  it("stale coalesce after externallyDeleted must not emit conflict_detected", async () => {
    const { io, service, emit } = await openAndStart();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local edit");
    io.seed(path, {
      ...sampleFile,
      text: "disk edit",
      fingerprint: {
        byteLength: 9,
        modifiedAtMs: 4,
        contentHash: "hash-v2",
      },
    });

    // Schedule ExternalReload coalesce (dirty → would become conflict).
    emit(makeExternalEvent());

    // Enter Missing before coalesce fires; must cancel pending reload work.
    emit(
      makeExternalEvent({
        outcome: "externallyDeleted",
        fingerprint: null,
        readStatus: "skipped",
        sourceKinds: ["removed"],
        previousPath: path,
        candidatePath: null,
      }),
    );
    await flushCoalesce();
    // Path-lifecycle also coalesces; allow both windows to settle.
    await flushCoalesce();

    const active = service.getActiveDocument();
    expect(active?.text).toBe("local edit");
    expect(active?.externalChange.kind).toBe("deleted");
    expect(active?.externalChange.kind).not.toBe("conflict");
  });

  it("hash mismatch reschedules via coalesce instead of tight-loop", async () => {
    const { io, service, emit } = await openAndStart();
    let reads = 0;
    io.read = async () => {
      reads += 1;
      if (reads === 1) {
        return {
          ...sampleFile,
          text: "mid-flight",
          fingerprint: {
            byteLength: 10,
            modifiedAtMs: 9,
            contentHash: "hash-mid",
          },
        };
      }
      return {
        ...sampleFile,
        text: "from disk",
        fingerprint: {
          byteLength: 10,
          modifiedAtMs: 9,
          contentHash: "hash-mid",
        },
      };
    };

    emit(makeExternalEvent());
    await flushCoalesce();

    // First read mismatched — still not applied; no tight-loop.
    expect(reads).toBe(1);
    expect(service.getActiveDocument()?.text).toBe("hello");

    await flushCoalesce();
    expect(reads).toBe(2);
    expect(service.getActiveDocument()?.text).toBe("from disk");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
  });

  it("refreshes diskText on repeat dirty external while conflicted", async () => {
    const { io, service, emit } = await openAndStart();
    const id = service.getActiveDocument()!.id;
    service.applyChange(id, "local edit");
    io.seed(path, {
      ...sampleFile,
      text: "disk-1",
      fingerprint: {
        byteLength: 6,
        modifiedAtMs: 4,
        contentHash: "hash-v2",
      },
    });
    emit(makeExternalEvent());
    await flushCoalesce();

    io.seed(path, {
      ...sampleFile,
      text: "disk-2",
      fingerprint: {
        byteLength: 6,
        modifiedAtMs: 5,
        contentHash: "hash-v3",
      },
    });
    emit(
      makeExternalEvent({
        fingerprint: {
          byteLength: 6,
          modifiedAtMs: 5,
          contentHash: "hash-v3",
        },
      }),
    );
    await flushCoalesce();

    const active = service.getActiveDocument();
    expect(active?.text).toBe("local edit");
    expect(active?.externalChange.kind).toBe("conflict");
    if (active?.externalChange.kind === "conflict") {
      expect(active.externalChange.diskText).toBe("disk-2");
      expect(active.externalChange.diskFingerprint.contentHash).toBe("hash-v3");
    }
  });

  it("auto-reload failure clears to none via reload_aborted", async () => {
    const { io, service, emit, notifications } = await openAndStart();
    io.read = async () => {
      throw new Error("boom");
    };

    emit(makeExternalEvent());
    await flushCoalesce();

    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
    expect(service.getActiveDocument()?.text).toBe("hello");
    expect(notifications.some((n) => n.message === "files.externalReloadFailed")).toBe(
      true,
    );
  });

  it("dirty at accept-after-read becomes conflict stub", async () => {
    const io = new FakeDocumentIoPort();
    io.seed(path, sampleFile);

    let reloadGate: Promise<void> = Promise.resolve();
    let releaseReload: (() => void) | undefined;
    let openReads = 0;
    const originalRead = io.read.bind(io);
    io.read = async (p) => {
      openReads += 1;
      // First read is openPath; subsequent reads are reload — hold those.
      if (openReads > 1) {
        await reloadGate;
      }
      return originalRead(p);
    };

    let reconcileListener:
      | ((batch: {
          subscriptionId: string;
          events: readonly FileWatchReconciledEvent[];
        }) => void)
      | null = null;

    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (p) => p,
      getCleanExternalChange: () => "auto-reload",
      translate: (key) => key,
      acknowledgeDiskContent: async () => undefined,
      fileWatch: {
        watchFiles: async () => ({
          subscriptionId: "sub-1",
          events: (async function* () {
            /* empty */
          })(),
        }),
        unwatch: async () => undefined,
        stopAll: async () => ({ stoppedCount: 0 }),
      } as unknown as FileWatchService,
      fileWatchReconcile: {
        subscribeReconciled: async (listener) => {
          reconcileListener = (batch) => {
            listener(batch);
          };
          return () => {
            reconcileListener = null;
          };
        },
      },
    });
    service.startExternalChangeHandling();
    await service.openPath(path);
    for (let i = 0; i < 20 && !reconcileListener; i += 1) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1);
    }
    if (!reconcileListener) {
      throw new Error("reconcile listener not attached");
    }
    const emitExternal: (batch: {
      subscriptionId: string;
      events: readonly FileWatchReconciledEvent[];
    }) => void = reconcileListener;

    reloadGate = new Promise<void>((resolve) => {
      releaseReload = resolve;
    });

    io.seed(path, {
      ...sampleFile,
      text: "disk",
      fingerprint: {
        byteLength: 4,
        modifiedAtMs: 5,
        contentHash: "hash-v2",
      },
    });

    emitExternal({
      subscriptionId: "sub-1",
      events: [makeExternalEvent()],
    });
    await flushCoalesce();

    // Read is in-flight behind the gate; mark dirty then release.
    service.applyChange(service.getActiveDocument()!.id, "raced dirty");
    expect(service.getActiveDocument()?.isDirty).toBe(true);
    releaseReload?.();
    await vi.waitFor(() => {
      expect(service.getActiveDocument()?.externalChange.kind).toBe("conflict");
    });

    const active = service.getActiveDocument();
    expect(active?.text).toBe("raced dirty");
    if (active?.externalChange.kind === "conflict") {
      expect(active.externalChange.diskText).toBe("disk");
    }
  });

  it("ack retries once; same-hash suppress after accept", async () => {
    const { io, service, emit, getAckCalls, notifications } = await openAndStart({
      ackFails: 2,
    });
    io.seed(path, {
      ...sampleFile,
      text: "from disk",
      fingerprint: {
        byteLength: 9,
        modifiedAtMs: 3,
        contentHash: "hash-v2",
      },
    });

    emit(makeExternalEvent());
    await flushCoalesce();

    expect(service.getActiveDocument()?.text).toBe("from disk");
    expect(getAckCalls()).toBe(2);
    expect(notifications.some((n) => n.message === "files.externalAckFailed")).toBe(
      true,
    );

    // Same hash must not re-enter reload.
    const textBefore = service.getActiveDocument()?.text;
    emit(makeExternalEvent());
    await flushCoalesce();
    expect(service.getActiveDocument()?.text).toBe(textBefore);
  });

  it("failed readStatus does not reload", async () => {
    const { service, emit } = await openAndStart();
    emit(
      makeExternalEvent({
        readStatus: "failed",
        fingerprint: null,
      }),
    );
    await flushCoalesce();
    expect(service.getActiveDocument()?.text).toBe("hello");
    expect(service.getActiveDocument()?.externalChange.kind).toBe("none");
  });

  it("coalesces rapid externals to latest fingerprint", async () => {
    const { io, service, emit } = await openAndStart();
    io.seed(path, {
      ...sampleFile,
      text: "latest",
      fingerprint: {
        byteLength: 6,
        modifiedAtMs: 9,
        contentHash: "hash-v3",
      },
    });

    emit(
      makeExternalEvent({
        fingerprint: { byteLength: 2, modifiedAtMs: 2, contentHash: "hash-v2" },
      }),
    );
    emit(
      makeExternalEvent({
        fingerprint: { byteLength: 6, modifiedAtMs: 9, contentHash: "hash-v3" },
      }),
    );
    await flushCoalesce();
    // Mismatch restart may schedule another coalesce.
    await flushCoalesce();

    expect(service.getActiveDocument()?.text).toBe("latest");
    expect(service.getActiveDocument()?.diskFingerprint?.contentHash).toBe("hash-v3");
  });

  it("B3 stress: N external reconciles — dirty conflicts once; clean coalesces; no silent overwrite", async () => {
    const { io, service, emit } = await openAndStart();
    const id = service.getActiveDocument()!.id;
    const localText = "local-edit-protected";
    service.applyChange(id, localText);

    for (let i = 0; i < 12; i += 1) {
      const hash = `hash-storm-${i}`;
      io.seed(path, {
        ...sampleFile,
        text: `disk-${i}`,
        fingerprint: {
          byteLength: 6 + i,
          modifiedAtMs: 10 + i,
          contentHash: hash,
        },
      });
      emit(
        makeExternalEvent({
          fingerprint: {
            byteLength: 6 + i,
            modifiedAtMs: 10 + i,
            contentHash: hash,
          },
          observedAtMs: 10 + i,
        }),
      );
    }
    await flushCoalesce();
    await flushCoalesce();

    const active = service.getActiveDocument();
    expect(active?.text).toBe(localText);
    expect(active?.isDirty).toBe(true);
    expect(active?.externalChange.kind).toBe("conflict");

    // Clean doc: rapid storm coalesces to latest without conflict.
    const clean = await openAndStart();
    for (let i = 0; i < 8; i += 1) {
      const hash = `clean-${i}`;
      clean.io.seed(path, {
        ...sampleFile,
        text: `clean-${i}`,
        fingerprint: {
          byteLength: 7 + i,
          modifiedAtMs: 20 + i,
          contentHash: hash,
        },
      });
      clean.emit(
        makeExternalEvent({
          fingerprint: {
            byteLength: 7 + i,
            modifiedAtMs: 20 + i,
            contentHash: hash,
          },
          observedAtMs: 20 + i,
        }),
      );
    }
    await flushCoalesce();
    await flushCoalesce();
    expect(clean.service.getActiveDocument()?.text).toBe("clean-7");
    expect(clean.service.getActiveDocument()?.externalChange.kind).toBe("none");
    expect(clean.service.getActiveDocument()?.isDirty).toBe(false);
  });
});

describe("clampLayoutToText", () => {
  it("clamps line and selection to document bounds", () => {
    const clamped = clampLayoutToText(
      {
        scrollTop: 0,
        scrollLeft: 0,
        selectionAnchor: 100,
        selectionHead: 200,
        topVisibleLine: 99,
      },
      "a\nb\nc",
    );
    expect(clamped.topVisibleLine).toBe(3);
    expect(clamped.selectionAnchor).toBe(5);
    expect(clamped.selectionHead).toBe(5);
  });
});
