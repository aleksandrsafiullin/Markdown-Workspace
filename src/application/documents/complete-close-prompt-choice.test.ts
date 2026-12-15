import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentService } from "./document-service";

const terminateAfterQuitApproved = vi.fn();
const isQuitPending = vi.fn();
const resolvePrompt = vi.fn();

vi.mock("../../infrastructure/tauri/window-close-handler", () => ({
  terminateAfterQuitApproved: (...args: unknown[]) =>
    terminateAfterQuitApproved(...args),
}));

vi.mock("./close-coordinator", () => ({
  closeCoordinator: {
    isQuitPending: () => isQuitPending(),
    resolvePrompt: (...args: unknown[]) => resolvePrompt(...args),
  },
}));

import { completeClosePromptChoice } from "./complete-close-prompt-choice";

const service = {} as DocumentService;
const labels = {
  title: "Save changes?",
  unsavedMessage: "unsaved",
  conflictMessage: "conflict",
};

describe("completeClosePromptChoice", () => {
  beforeEach(() => {
    terminateAfterQuitApproved.mockReset();
    isQuitPending.mockReset();
    resolvePrompt.mockReset();
    terminateAfterQuitApproved.mockResolvedValue(undefined);
    resolvePrompt.mockResolvedValue(true);
  });

  it("quitting + resolve true → terminate", async () => {
    isQuitPending.mockReturnValue(true);
    resolvePrompt.mockResolvedValue(true);
    await completeClosePromptChoice(service, "save", labels);
    expect(isQuitPending).toHaveBeenCalledOnce();
    expect(resolvePrompt).toHaveBeenCalledWith(service, "save", labels);
    expect(terminateAfterQuitApproved).toHaveBeenCalledOnce();
  });

  it("quitting + resolve false → no terminate", async () => {
    isQuitPending.mockReturnValue(true);
    resolvePrompt.mockResolvedValue(false);
    await completeClosePromptChoice(service, "cancel", labels);
    expect(terminateAfterQuitApproved).not.toHaveBeenCalled();
  });

  it("not quitting + resolve true (tab close) → no terminate", async () => {
    isQuitPending.mockReturnValue(false);
    resolvePrompt.mockResolvedValue(true);
    await completeClosePromptChoice(service, "discard", labels);
    expect(terminateAfterQuitApproved).not.toHaveBeenCalled();
  });

  it("reads isQuitPending before resolvePrompt", async () => {
    const order: string[] = [];
    isQuitPending.mockImplementation(() => {
      order.push("pending");
      return true;
    });
    resolvePrompt.mockImplementation(async () => {
      order.push("resolve");
      return true;
    });
    await completeClosePromptChoice(service, "save", labels);
    expect(order).toEqual(["pending", "resolve"]);
  });
});
