import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { RecoveryStartupScreen } from "./RecoveryStartupScreen";
import type { RecoverySnapshotSummary } from "../../domain/recovery/recovery-types";

function summary(
  partial: Partial<RecoverySnapshotSummary> & { snapshotId: string },
): RecoverySnapshotSummary {
  return {
    snapshotId: partial.snapshotId,
    documentId: partial.documentId ?? "doc-1",
    displayName: partial.displayName ?? "note.md",
    canonicalPath: partial.canonicalPath ?? "/tmp/note.md",
    revision: partial.revision ?? 1,
    capturedAtMs: partial.capturedAtMs ?? 1_700_000_000_000,
    contentHash: "h",
    byteLength: partial.byteLength ?? 32,
    encoding: "utf-8",
    lineEnding: "lf",
    hadFinalNewline: true,
    baseContentHash: null,
    generation: partial.generation ?? "current",
  };
}

describe("RecoveryStartupScreen", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("lists snapshots and disables continue until empty", async () => {
    const onContinue = vi.fn(async () => undefined);
    const onRestore = vi.fn(async () => undefined);
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <RecoveryStartupScreen
          snapshots={[
            summary({ snapshotId: "aaaaaaaa", displayName: "a.md" }),
            summary({
              snapshotId: "bbbbbbbb",
              displayName: "a.md",
              generation: "previous",
            }),
          ]}
          rowErrors={{}}
          busySnapshotId={null}
          onRestore={onRestore}
          onSaveAs={async () => undefined}
          onDiscard={async () => undefined}
          onContinue={onContinue}
        />
      </I18nextProvider>,
    );

    expect(screen.getByTestId("recovery-startup-screen")).toBeTruthy();
    expect(screen.getByTestId("recovery-continue")).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    expect(onRestore).toHaveBeenCalledWith("aaaaaaaa");

    rerender(
      <I18nextProvider i18n={i18n}>
        <RecoveryStartupScreen
          snapshots={[]}
          rowErrors={{}}
          busySnapshotId={null}
          onRestore={onRestore}
          onSaveAs={async () => undefined}
          onDiscard={async () => undefined}
          onContinue={onContinue}
        />
      </I18nextProvider>,
    );
    expect(screen.getByTestId("recovery-continue")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("recovery-continue"));
    expect(onContinue).toHaveBeenCalled();
  });

  it("disables all row mutating actions while any snapshot is busy", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <RecoveryStartupScreen
          snapshots={[
            summary({ snapshotId: "aaaaaaaa", displayName: "a.md" }),
            summary({ snapshotId: "bbbbbbbb", displayName: "b.md" }),
          ]}
          rowErrors={{}}
          busySnapshotId="aaaaaaaa"
          onRestore={async () => undefined}
          onSaveAs={async () => undefined}
          onDiscard={async () => undefined}
          onContinue={async () => undefined}
        />
      </I18nextProvider>,
    );

    for (const name of ["Restore", "Save As…", "Discard"] as const) {
      for (const button of screen.getAllByRole("button", { name })) {
        expect(button).toBeDisabled();
      }
    }
  });

  it("confirms discard permanently", async () => {
    const onDiscard = vi.fn(async () => undefined);
    render(
      <I18nextProvider i18n={i18n}>
        <RecoveryStartupScreen
          snapshots={[summary({ snapshotId: "cccccccc" })]}
          rowErrors={{}}
          busySnapshotId={null}
          onRestore={async () => undefined}
          onSaveAs={async () => undefined}
          onDiscard={onDiscard}
          onContinue={async () => undefined}
        />
      </I18nextProvider>,
    );

    const row = screen.getByTestId("recovery-row-cccccccc");
    fireEvent.click(within(row).getByRole("button", { name: "Discard" }));
    expect(screen.getByTestId("recovery-discard-confirm")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("recovery-discard-confirm")).toBeNull();
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole("button", { name: "Discard" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard permanently" }));
    expect(onDiscard).toHaveBeenCalledWith("cccccccc");
  });
});
