import { describe, expect, it, vi } from "vitest";
import { completeConflictReview } from "./conflict-review-focus";

describe("completeConflictReview", () => {
  it("resolves review, focuses the prompted document, then requests panel focus", async () => {
    const order: string[] = [];
    const resolveReview = vi.fn(async () => {
      order.push("resolve");
      return false;
    });
    const focusDocument = vi.fn((documentId: string) => {
      order.push(`focus:${documentId}`);
    });
    const requestFocus = vi.fn(() => {
      order.push("requestFocus");
    });

    await completeConflictReview({
      documentId: "conflicted-doc",
      resolveReview,
      focusDocument,
      requestFocus,
    });

    expect(resolveReview).toHaveBeenCalledOnce();
    expect(focusDocument).toHaveBeenCalledWith("conflicted-doc");
    expect(requestFocus).toHaveBeenCalledOnce();
    expect(order).toEqual(["resolve", "focus:conflicted-doc", "requestFocus"]);
  });

  it("focuses a non-active prompted id (not whatever was previously active)", async () => {
    const focusDocument = vi.fn();
    await completeConflictReview({
      documentId: "inactive-conflict",
      resolveReview: async () => false,
      focusDocument,
      requestFocus: () => undefined,
    });
    expect(focusDocument).toHaveBeenCalledWith("inactive-conflict");
  });
});
