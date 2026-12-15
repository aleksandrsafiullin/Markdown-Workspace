import { describe, expect, it } from "vitest";
import {
  EXTERNAL_CHANGE_NONE,
  transitionExternalChange,
  type ExternalChangeEvent,
  type ExternalChangeState,
} from "./external-change";
import type { DiskFingerprint } from "../document/types";

const fingerprint: DiskFingerprint = {
  byteLength: 10,
  modifiedAtMs: 1_700_000_000_000,
  contentHash: "abc123",
};

const fingerprint2: DiskFingerprint = {
  byteLength: 12,
  modifiedAtMs: 1_700_000_000_100,
  contentHash: "def456",
};

const conflictPayload = {
  baseText: "base",
  localText: "local",
  diskText: "disk",
  diskFingerprint: fingerprint,
} as const;

const transitions: Array<{
  from: ExternalChangeState;
  event: ExternalChangeEvent;
  to: ExternalChangeState;
}> = [
  {
    from: EXTERNAL_CHANGE_NONE,
    event: { kind: "external_modified", fingerprint },
    to: { kind: "reloading", detectedFingerprint: fingerprint },
  },
  {
    from: { kind: "reloading", detectedFingerprint: fingerprint },
    event: { kind: "reload_accepted" },
    to: EXTERNAL_CHANGE_NONE,
  },
  {
    from: { kind: "reloading", detectedFingerprint: fingerprint },
    event: { kind: "reload_aborted" },
    to: EXTERNAL_CHANGE_NONE,
  },
  {
    from: EXTERNAL_CHANGE_NONE,
    event: { kind: "reload_aborted" },
    to: EXTERNAL_CHANGE_NONE,
  },
  {
    from: EXTERNAL_CHANGE_NONE,
    event: { kind: "conflict_detected", ...conflictPayload },
    to: { kind: "conflict", ...conflictPayload },
  },
  {
    from: { kind: "reloading", detectedFingerprint: fingerprint },
    event: { kind: "conflict_detected", ...conflictPayload },
    to: { kind: "conflict", ...conflictPayload },
  },
  {
    from: {
      kind: "conflict",
      baseText: "base",
      localText: "local",
      diskText: "old-disk",
      diskFingerprint: fingerprint,
    },
    event: {
      kind: "conflict_detected",
      baseText: "ignored-base",
      localText: "ignored-local",
      diskText: "new-disk",
      diskFingerprint: fingerprint2,
    },
    to: {
      kind: "conflict",
      baseText: "base",
      localText: "local",
      diskText: "new-disk",
      diskFingerprint: fingerprint2,
    },
  },
  {
    from: EXTERNAL_CHANGE_NONE,
    event: { kind: "external_deleted", lastKnownPath: "/tmp/a.md" },
    to: { kind: "deleted", lastKnownPath: "/tmp/a.md" },
  },
  {
    from: { kind: "deleted", lastKnownPath: "/tmp/a.md" },
    event: { kind: "conflict_resolved_keep_local" },
    to: EXTERNAL_CHANGE_NONE,
  },
  {
    from: {
      kind: "conflict",
      baseText: "base",
      localText: "local",
      diskText: "disk",
      diskFingerprint: fingerprint,
    },
    event: { kind: "conflict_resolved_accept_disk" },
    to: EXTERNAL_CHANGE_NONE,
  },
  {
    from: { kind: "deleted", lastKnownPath: "/tmp/a.md" },
    event: {
      kind: "conflict_detected",
      ...conflictPayload,
    },
    to: { kind: "conflict", ...conflictPayload },
  },
  {
    from: {
      kind: "conflict",
      ...conflictPayload,
    },
    event: { kind: "external_deleted", lastKnownPath: "/tmp/a.md" },
    to: { kind: "deleted", lastKnownPath: "/tmp/a.md" },
  },
];

describe("transitionExternalChange", () => {
  it.each(transitions)(
    "moves from $from.kind via $event.kind to $to.kind",
    ({ from, event, to }) => {
      expect(transitionExternalChange(from, event)).toEqual(to);
    },
  );

  it("ignores impossible reload events from none", () => {
    expect(
      transitionExternalChange(EXTERNAL_CHANGE_NONE, { kind: "reload_accepted" }),
    ).toEqual(EXTERNAL_CHANGE_NONE);
  });

  it("keeps reloading sticky on reload_failed (prompt path)", () => {
    const reloading = {
      kind: "reloading" as const,
      detectedFingerprint: fingerprint,
    };
    expect(transitionExternalChange(reloading, { kind: "reload_failed" })).toEqual(
      reloading,
    );
  });
});
