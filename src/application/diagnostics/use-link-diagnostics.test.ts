import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DOCUMENT_COLLECTION,
  upsertDocument,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentSession } from "../../domain/document/types";
import { LARGE_FILE_CHAR_THRESHOLD } from "../../domain/diagnostics/link-diagnostics";
import type { PathProbePort } from "../ports/path-probe-port";
import { LinkDiagnosticsService } from "./link-diagnostics-service";
import { useLinkDiagnostics } from "./use-link-diagnostics";

function sessionWith(text: string, path: string | null): DocumentSession {
  const base = createUntitledDocument("doc-1", "notes.md");
  return {
    ...base,
    text,
    baseText: text,
    location: path
      ? {
          canonicalPath: path,
          displayPath: "notes.md",
        }
      : null,
  };
}

let collection: DocumentCollection = EMPTY_DOCUMENT_COLLECTION;

vi.mock("../documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection,
    }),
}));

describe("useLinkDiagnostics", () => {
  beforeEach(() => {
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("[a](./Gone.md)\n", "/workspace/notes.md"),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("debounces and surfaces broken link diagnostics", async () => {
    const probe: PathProbePort = {
      async probePaths(paths) {
        return paths.map((path) => ({
          path,
          status: "missing" as const,
          caseMismatch: false,
        }));
      },
    };
    const service = new LinkDiagnosticsService(probe, false);
    const { result } = renderHook(() => useLinkDiagnostics(service, 300));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.brokenCount).toBe(1);
    expect(result.current.diagnostics[0]?.kind).toBe("missing");
  });

  it("idles for untitled documents without a path", async () => {
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("[a](./Gone.md)\n[x](#missing)\n", null),
    );
    const probePaths = vi.fn(async () => []);
    const service = new LinkDiagnosticsService({ probePaths }, false);
    const { result } = renderHook(() => useLinkDiagnostics(service, 300));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.diagnostics).toEqual([]);
    expect(probePaths).not.toHaveBeenCalled();
  });

  it("pauses auto-scan for soft-large documents", async () => {
    const huge = `${"a".repeat(LARGE_FILE_CHAR_THRESHOLD + 1)}[x](./a.md)\n`;
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith(huge, "/workspace/notes.md"),
    );
    const probePaths = vi.fn(async () => []);
    const service = new LinkDiagnosticsService({ probePaths }, false);
    const { result } = renderHook(() => useLinkDiagnostics(service, 300));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(result.current.status).toBe("paused");
    expect(probePaths).not.toHaveBeenCalled();
  });

  it("clears diagnostics immediately on document switch during debounce", async () => {
    const probe: PathProbePort = {
      async probePaths(paths) {
        return paths.map((path) => ({
          path,
          status: "missing" as const,
          caseMismatch: false,
        }));
      },
    };
    const service = new LinkDiagnosticsService(probe, false);
    const { result, rerender } = renderHook(() => useLinkDiagnostics(service, 300));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await waitFor(() => {
      expect(result.current.brokenCount).toBe(1);
    });

    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("# clean\n", "/workspace/other.md"),
    );
    rerender();

    expect(result.current.diagnostics).toEqual([]);
    expect(result.current.brokenCount).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.brokenCount).toBe(0);
  });

  it("ignores stale generations on rapid document switches", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const probe: PathProbePort = {
      async probePaths(paths) {
        await gate;
        return paths.map((path) => ({
          path,
          status: "missing" as const,
          caseMismatch: false,
        }));
      },
    };
    const service = new LinkDiagnosticsService(probe, false);
    const { result, rerender } = renderHook(() => useLinkDiagnostics(service, 300));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWith("[b](./b.md)\n", "/workspace/other.md"),
    );
    rerender();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    release();

    await waitFor(() => {
      expect(result.current.diagnostics[0]?.href).toBe("./b.md");
    });
  });
});
