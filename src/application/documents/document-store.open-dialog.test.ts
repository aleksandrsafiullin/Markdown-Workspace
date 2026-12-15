import { afterEach, describe, expect, it, vi } from "vitest";
import { documentService, useDocumentStore } from "./document-store";
import { WebOpenTooLargeError } from "./document-service";
import { i18n } from "../../infrastructure/localization/init-i18n";

describe("document-store openDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("surfaces WebOpenTooLargeError via notifyInvokeError (no unhandled reject)", async () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    vi.spyOn(documentService, "openDialog").mockRejectedValue(
      new WebOpenTooLargeError(),
    );

    await expect(useDocumentStore.getState().openDialog()).resolves.toBeUndefined();

    const expected = String(i18n.t("errors.webOpenTooLarge"));
    expect(events).toEqual([expected]);

    window.removeEventListener("workspace-error", listener);
  });
});
