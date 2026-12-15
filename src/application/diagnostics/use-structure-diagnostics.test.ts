import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DOCUMENT_COLLECTION,
  upsertDocument,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentSession } from "../../domain/document/types";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/structure-diagnostics";
import { StructureDiagnosticsService } from "./structure-diagnostics-service";
import { useStructureDiagnostics } from "./use-structure-diagnostics";

function sessionWith(text: string): DocumentSession {
  const base = createUntitledDocument("doc-1", "notes.md");
  return {
    ...base,
    text,
    baseText: text,
  };
}

let collection: DocumentCollection = EMPTY_DOCUMENT_COLLECTION;

vi.mock("../documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection,
    }),
}));

describe("useStructureDiagnostics", () => {
  beforeEach(() => {
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("```js\nopen\n"),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("debounces and surfaces unclosed fence diagnostics", async () => {
    const service = new StructureDiagnosticsService(false);
    const { result } = renderHook(() =>
      useStructureDiagnostics(service, { debounceMs: 300 }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.diagnostics.some((d) => d.kind === "code-fence")).toBe(true);
  });

  it("pauses for large documents until scanNow", async () => {
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("x".repeat(LARGE_FILE_CHAR_THRESHOLD + 1)),
    );
    const service = new StructureDiagnosticsService(false);
    const { result } = renderHook(() =>
      useStructureDiagnostics(service, { debounceMs: 50 }),
    );

    expect(result.current.status).toBe("paused");

    await act(async () => {
      result.current.scanNow();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
  });
});
