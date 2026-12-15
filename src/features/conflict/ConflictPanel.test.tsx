import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ConflictPanel } from "./ConflictPanel";
import { useDocumentStore } from "../../application/documents/document-store";
import {
  EMPTY_DOCUMENT_COLLECTION,
  updateDocument,
  upsertDocument,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";

const fingerprint = {
  byteLength: 4,
  modifiedAtMs: 1,
  contentHash: "hash-1",
};

const {
  applyMergedResolution,
  resolveConflictKeepLocal,
  resolveConflictAcceptDisk,
  resolveConflictSaveElsewhere,
  warnConflictDiskChangedBeforeCommit,
} = vi.hoisted(() => ({
  applyMergedResolution: vi.fn(() => true),
  resolveConflictKeepLocal: vi.fn(async () => true),
  resolveConflictAcceptDisk: vi.fn(async () => true),
  resolveConflictSaveElsewhere: vi.fn(async () => true),
  warnConflictDiskChangedBeforeCommit: vi.fn(),
}));

const originalStoreState = useDocumentStore.getState();

async function renderPanel(props: Partial<ComponentProps<typeof ConflictPanel>> = {}) {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <ConflictPanel
        documentId="doc-1"
        baseText={"base line\nshared"}
        localText={"local line\nshared"}
        diskText={"disk line\nshared"}
        diskFingerprint={fingerprint}
        lineEnding="lf"
        {...props}
      />
    </I18nextProvider>,
  );
}

describe("ConflictPanel", () => {
  beforeEach(() => {
    // Keep the actual Zustand subscription: mocking the hook hides unstable
    // useSyncExternalStore snapshots and native maximum-update-depth crashes.
    useDocumentStore.setState({
      collection: upsertDocument(
        EMPTY_DOCUMENT_COLLECTION,
        createUntitledDocument("doc-1"),
      ),
      applyMergedResolution,
      resolveConflictKeepLocal,
      resolveConflictAcceptDisk,
      resolveConflictSaveElsewhere,
    });
    vi.spyOn(
      originalStoreState.service,
      "warnConflictDiskChangedBeforeCommit",
    ).mockImplementation(warnConflictDiskChangedBeforeCommit);
  });

  afterEach(() => {
    cleanup();
    useDocumentStore.setState(originalStoreState, true);
    vi.restoreAllMocks();
    vi.useRealTimers();
    applyMergedResolution.mockClear();
    resolveConflictKeepLocal.mockClear();
    resolveConflictAcceptDisk.mockClear();
    resolveConflictSaveElsewhere.mockClear();
    warnConflictDiskChangedBeforeCommit.mockClear();
  });

  it("mounts with real store snapshots and responds to read-only metadata changes", async () => {
    await renderPanel();
    const panel = screen.getByTestId("conflict-panel");
    expect(panel).toHaveFocus();
    expect(screen.getByRole("button", { name: /Keep local/i })).toBeEnabled();
    act(() => {
      useDocumentStore.setState((state) => ({
        collection: updateDocument(state.collection, "doc-1", (doc) => ({
          ...doc,
          lineEnding: "crlf",
          isReadOnly: true,
        })),
      }));
    });
    expect(panel).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Keep local/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Accept disk/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Save elsewhere/i })).toBeDisabled();
    act(() => {
      useDocumentStore.setState((state) => ({
        collection: updateDocument(state.collection, "doc-1", (doc) => ({
          ...doc,
          isReadOnly: false,
        })),
      }));
    });
    expect(screen.getByRole("button", { name: /Keep local/i })).toBeEnabled();
    expect(resolveConflictKeepLocal).not.toHaveBeenCalled();
  });

  it("defaults to Local vs Disk and switches pairs", async () => {
    const user = userEvent.setup();
    await renderPanel();
    expect(screen.getByTestId("conflict-panel")).toHaveFocus();
    expect(screen.getByRole("tab", { name: /Local vs Disk/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("local line")).toBeInTheDocument();
    expect(screen.getByText("disk line")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Local vs Base/i }));
    expect(screen.getByRole("tab", { name: /Local vs Base/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("base line")).toBeInTheDocument();
  });

  it("re-renders disk column when disk text refreshes", async () => {
    const { rerender } = await renderPanel();
    expect(screen.getByText("disk line")).toBeInTheDocument();

    await act(async () => {
      rerender(
        <I18nextProvider i18n={i18n}>
          <ConflictPanel
            documentId="doc-1"
            baseText={"base line\nshared"}
            localText={"local line\nshared"}
            diskText={"disk refreshed\nshared"}
            diskFingerprint={{ ...fingerprint, contentHash: "hash-2" }}
            lineEnding="lf"
          />
        </I18nextProvider>,
      );
    });

    expect(screen.getByText("disk refreshed")).toBeInTheDocument();
    expect(screen.queryByText("disk line")).not.toBeInTheDocument();
    expect(screen.getByText("local line")).toBeInTheDocument();
  });

  it("enables Keep/Accept/Elsewhere and Open merge", async () => {
    await renderPanel();
    expect(screen.getByRole("button", { name: /Keep local/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Accept disk/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Save elsewhere/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Open merge/i })).toBeEnabled();
  });

  it("confirm Cancel keeps conflict and does not resolve", async () => {
    const user = userEvent.setup();
    await renderPanel();
    await user.click(screen.getByRole("button", { name: /Keep local/i }));
    expect(screen.getByTestId("conflict-confirm-dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByTestId("conflict-confirm-dialog")).not.toBeInTheDocument();
    expect(resolveConflictKeepLocal).not.toHaveBeenCalled();
    expect(screen.getByTestId("conflict-panel")).toBeInTheDocument();
  });

  it("aborts Keep local when disk hash changes while confirm is open", async () => {
    const user = userEvent.setup();
    const { rerender } = await renderPanel();
    await user.click(screen.getByRole("button", { name: /Keep local/i }));
    expect(screen.getByTestId("conflict-confirm-dialog")).toBeInTheDocument();

    await act(async () => {
      rerender(
        <I18nextProvider i18n={i18n}>
          <ConflictPanel
            documentId="doc-1"
            baseText={"base line\nshared"}
            localText={"local line\nshared"}
            diskText={"disk refreshed\nshared"}
            diskFingerprint={{ ...fingerprint, contentHash: "hash-2" }}
            lineEnding="lf"
          />
        </I18nextProvider>,
      );
    });

    await user.click(screen.getByRole("button", { name: /Overwrite with local/i }));
    expect(resolveConflictKeepLocal).not.toHaveBeenCalled();
    expect(warnConflictDiskChangedBeforeCommit).toHaveBeenCalledWith("doc-1");
    expect(screen.queryByTestId("conflict-confirm-dialog")).not.toBeInTheDocument();
  });

  it("B5 stress: Keep-local hash abort stays conflicted across N confirm loops", async () => {
    const user = userEvent.setup();
    for (let i = 0; i < 5; i += 1) {
      cleanup();
      resolveConflictKeepLocal.mockClear();
      warnConflictDiskChangedBeforeCommit.mockClear();

      const { rerender } = await renderPanel({
        diskFingerprint: { ...fingerprint, contentHash: `hash-base-${i}` },
      });
      await user.click(screen.getByRole("button", { name: /Keep local/i }));
      expect(screen.getByTestId("conflict-confirm-dialog")).toBeInTheDocument();

      await act(async () => {
        rerender(
          <I18nextProvider i18n={i18n}>
            <ConflictPanel
              documentId="doc-1"
              baseText={"base line\nshared"}
              localText={"local line\nshared"}
              diskText={`disk drifted ${i}\nshared`}
              diskFingerprint={{
                ...fingerprint,
                contentHash: `hash-drift-${i}`,
              }}
              lineEnding="lf"
            />
          </I18nextProvider>,
        );
      });

      await user.click(screen.getByRole("button", { name: /Overwrite with local/i }));
      expect(resolveConflictKeepLocal).not.toHaveBeenCalled();
      expect(warnConflictDiskChangedBeforeCommit).toHaveBeenCalledWith("doc-1");
      expect(screen.getByTestId("conflict-panel")).toBeInTheDocument();
    }
  });

  it("opens merge editor from Open merge", async () => {
    const user = userEvent.setup();
    await renderPanel({
      baseText: "A\nB\nC\nD",
      localText: "A-local\nB\nC\nD",
      diskText: "A\nB-disk\nC\nD",
    });
    await user.click(screen.getByRole("button", { name: /Open merge/i }));
    expect(screen.getByTestId("conflict-merge-editor")).toBeInTheDocument();
    expect(
      screen.getByText(/Non-overlapping changes were combined/i),
    ).toBeInTheDocument();
  });

  it("is a focus target with conflict-panel test id", async () => {
    await renderPanel({ focusNonce: 1 });
    const panel = screen.getByTestId("conflict-panel");
    expect(panel).toHaveAttribute("tabIndex", "-1");
    expect(panel).toHaveFocus();
  });
});
