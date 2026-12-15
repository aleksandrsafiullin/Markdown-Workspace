import { describe, expect, it } from "vitest";
import {
  FILE_WATCH_BATCH_EVENT,
  isFileWatchErrorEvent,
  isNormalizedFileEventBatch,
  isNormalizedFileEventKind,
  MAX_ACTIVE_SUBSCRIPTIONS,
  WATCH_COALESCE_WINDOW_MS,
} from "./file-watch";

describe("file-watch domain", () => {
  it("recognizes camelCase event kinds", () => {
    expect(isNormalizedFileEventKind("created")).toBe(true);
    expect(isNormalizedFileEventKind("metadataChanged")).toBe(true);
    expect(isNormalizedFileEventKind("MetadataChanged")).toBe(false);
  });

  it("validates batch payloads", () => {
    expect(
      isNormalizedFileEventBatch({
        subscriptionId: "s1",
        overflowDropped: false,
        events: [
          {
            subscriptionId: "s1",
            kind: "modified",
            path: "/a.md",
            previousPath: null,
            observedAtMs: 1,
            isDirectory: false,
          },
        ],
      }),
    ).toBe(true);
    expect(isNormalizedFileEventBatch({ subscriptionId: "s1" })).toBe(false);
  });

  it("validates error payloads", () => {
    expect(
      isFileWatchErrorEvent({
        subscriptionId: "s1",
        error: {
          code: "WATCH_FAILED",
          messageKey: "errors.watchFailed",
          retryable: false,
        },
      }),
    ).toBe(true);
  });

  it("exports locked constants and event name", () => {
    expect(WATCH_COALESCE_WINDOW_MS).toBe(75);
    expect(MAX_ACTIVE_SUBSCRIPTIONS).toBe(64);
    expect(FILE_WATCH_BATCH_EVENT).toBe("file-watch://batch");
  });
});
