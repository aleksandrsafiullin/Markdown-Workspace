import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutosaveScheduler, type AutosaveAttemptResult } from "./autosave-scheduler";
import type { DocumentSession } from "../../domain/document/types";
import { createNotificationCoordinator } from "../notifications/notification-coordinator";

function session(partial: Partial<DocumentSession> & { id: string }): DocumentSession {
  return {
    id: partial.id,
    displayName: partial.displayName ?? "note.md",
    location:
      partial.location === undefined
        ? { canonicalPath: "/tmp/note.md", displayPath: "note.md" }
        : partial.location,
    text: partial.text ?? "hello",
    baseText: partial.baseText ?? "base",
    encoding: partial.encoding ?? "utf-8",
    lineEnding: partial.lineEnding ?? "lf",
    hadFinalNewline: partial.hadFinalNewline ?? true,
    isDirty: partial.isDirty ?? true,
    isReadOnly: partial.isReadOnly ?? false,
    editorVisible: true,
    previewVisible: false,
    diskFingerprint: partial.diskFingerprint ?? {
      byteLength: 4,
      modifiedAtMs: 1,
      contentHash: "h",
    },
    lastExplicitSaveAtMs: null,
    externalChange: partial.externalChange ?? { kind: "none" },
    recoveryRevision: partial.recoveryRevision ?? 1,
  };
}

describe("AutosaveScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("OFF → no save", async () => {
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "saved",
    }));
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: false, idleMs: 1000 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(5000);
    expect(autosave).not.toHaveBeenCalled();
  });

  it("ON + idle → save", async () => {
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "saved",
    }));
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 1000 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(999);
    expect(autosave).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(autosave).toHaveBeenCalledTimes(1);
    expect(autosave).toHaveBeenCalledWith("d1");
  });

  it("exclusion → skip (untitled / conflict)", async () => {
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "saved",
    }));
    const untitled = session({ id: "u1", location: null });
    const conflicted = session({
      id: "c1",
      externalChange: {
        kind: "conflict",
        baseText: "a",
        localText: "b",
        diskText: "c",
        diskFingerprint: { byteLength: 1, modifiedAtMs: 1, contentHash: "x" },
      },
    });
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 100 }),
      (id) => (id === "u1" ? untitled : conflicted),
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged([untitled, conflicted]);
    await vi.advanceTimersByTimeAsync(500);
    expect(autosave).not.toHaveBeenCalled();
  });

  it("in-flight → reschedule not double-write", async () => {
    let resolveSave!: (value: AutosaveAttemptResult) => void;
    const autosave = vi.fn(
      () =>
        new Promise<AutosaveAttemptResult>((resolve) => {
          resolveSave = resolve;
        }),
    );
    const docs = new Map([["d1", session({ id: "d1" })]]);
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 100 }),
      (id) => docs.get(id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged([...docs.values()]);
    await vi.advanceTimersByTimeAsync(100);
    expect(autosave).toHaveBeenCalledTimes(1);

    // Second flush while in-flight queues trailing
    void scheduler.flushDocument("d1");
    resolveSave({ kind: "saved" });
    await Promise.resolve();
    await Promise.resolve();
    expect(autosave).toHaveBeenCalledTimes(2);
  });

  it("global saveInFlight skip reschedules trailing idle", async () => {
    const autosave = vi
      .fn()
      .mockResolvedValueOnce({ kind: "skipped", reason: "in_flight" })
      .mockResolvedValueOnce({ kind: "saved" });
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 200 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(200);
    expect(autosave).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(autosave).toHaveBeenCalledTimes(2);
  });

  it("failure → suppress + no second attempt; applyChange does not clear", async () => {
    const shown: string[] = [];
    const notifications = createNotificationCoordinator(() => undefined);
    const originalShow = notifications.show.bind(notifications);
    notifications.show = (payload) => {
      shown.push(payload.message);
      originalShow(payload);
    };

    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "failed",
      error: new Error("io"),
      code: "WRITE_FAILED",
    }));
    const docs = new Map([["d1", session({ id: "d1", displayName: "note.md" })]]);
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 50 }),
      (id) => docs.get(id) ?? null,
      () => "ready",
      autosave,
      notifications,
      (key, opts) => `${key}:${String(opts?.name ?? "")}`,
    );

    scheduler.onDocumentsChanged([...docs.values()]);
    await vi.advanceTimersByTimeAsync(50);
    expect(autosave).toHaveBeenCalledTimes(1);
    expect(scheduler.isSuppressed("d1")).toBe(true);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toContain("files.autosave.failedNotification");

    // Continued typing / onDocumentsChanged must not clear suppress
    docs.set("d1", session({ id: "d1", text: "more edits" }));
    scheduler.onDocumentsChanged([...docs.values()]);
    await vi.advanceTimersByTimeAsync(200);
    expect(autosave).toHaveBeenCalledTimes(1);
  });

  it("clears suppress on re-enable", async () => {
    let enabled = true;
    const autosave = vi
      .fn()
      .mockResolvedValueOnce({ kind: "failed", error: new Error("x") })
      .mockResolvedValueOnce({ kind: "saved" });
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled, idleMs: 50 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(50);
    expect(scheduler.isSuppressed("d1")).toBe(true);

    enabled = false;
    scheduler.onDocumentsChanged(docs);
    expect(scheduler.isSuppressed("d1")).toBe(true);

    enabled = true;
    scheduler.onDocumentsChanged(docs);
    expect(scheduler.isSuppressed("d1")).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    expect(autosave).toHaveBeenCalledTimes(2);
  });

  it("clearSuppression allows retry after explicit clear", async () => {
    const autosave = vi
      .fn()
      .mockResolvedValueOnce({ kind: "failed", error: new Error("x") })
      .mockResolvedValueOnce({ kind: "saved" });
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 50 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(50);
    expect(scheduler.isSuppressed("d1")).toBe(true);

    scheduler.clearSuppression("d1");
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(50);
    expect(autosave).toHaveBeenCalledTimes(2);
  });

  it("removes suppression when document leaves collection", async () => {
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "failed",
      error: new Error("x"),
    }));
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 50 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(50);
    expect(scheduler.isSuppressed("d1")).toBe(true);

    scheduler.onDocumentsChanged([]);
    expect(scheduler.isSuppressed("d1")).toBe(false);
  });

  it("idleMs reschedule uses latest delay", async () => {
    let idleMs = 1000;
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "saved",
    }));
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "ready",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    idleMs = 100;
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(100);
    expect(autosave).toHaveBeenCalledTimes(1);
  });

  it("startup not ready → no save", async () => {
    const autosave = vi.fn(async (): Promise<AutosaveAttemptResult> => ({
      kind: "saved",
    }));
    const docs = [session({ id: "d1" })];
    const scheduler = new AutosaveScheduler(
      () => ({ enabled: true, idleMs: 50 }),
      (id) => docs.find((d) => d.id === id) ?? null,
      () => "probing",
      autosave,
    );
    scheduler.onDocumentsChanged(docs);
    await vi.advanceTimersByTimeAsync(200);
    expect(autosave).not.toHaveBeenCalled();
  });
});
