import { describe, expect, it, vi } from "vitest";
import { TauriFileOperationsAdapter } from "./file-operations-adapter";
import { TauriInvokeError } from "./invoke";
import * as invokeModule from "./invoke";
import * as isTauriModule from "./is-tauri";

describe("TauriFileOperationsAdapter", () => {
  it("rejects outside Tauri", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter = new TauriFileOperationsAdapter();
    await expect(adapter.duplicatePath("/tmp/note.md")).rejects.toThrow(
      "File operations require the desktop runtime.",
    );
  });

  it("maps duplicate_path invoke rejection to TauriInvokeError", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    vi.spyOn(invokeModule, "invokeCommand").mockRejectedValue(
      new TauriInvokeError({
        code: "WRITE_FAILED",
        messageKey: "errors.writeFailed",
        safeDetails: undefined,
        retryable: false,
        causeId: undefined,
      }),
    );

    const adapter = new TauriFileOperationsAdapter();
    await expect(adapter.duplicatePath("/tmp/note.md")).rejects.toBeInstanceOf(
      TauriInvokeError,
    );
  });

  it("maps trash_path invoke rejection to TauriInvokeError", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    vi.spyOn(invokeModule, "invokeCommand").mockRejectedValue(
      new TauriInvokeError({
        code: "WRITE_FAILED",
        messageKey: "errors.writeFailed",
        safeDetails: undefined,
        retryable: false,
        causeId: undefined,
      }),
    );

    const adapter = new TauriFileOperationsAdapter();
    await expect(adapter.trashPath("/tmp/note.md")).rejects.toBeInstanceOf(
      TauriInvokeError,
    );
  });
});
