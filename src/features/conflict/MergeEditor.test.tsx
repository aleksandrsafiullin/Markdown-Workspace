import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ConflictPanel } from "./ConflictPanel";
import { MergeEditor } from "./MergeEditor";

const fingerprint = {
  byteLength: 4,
  modifiedAtMs: 1,
  contentHash: "hash-1",
};

const { applyMergedResolution } = vi.hoisted(() => ({
  applyMergedResolution: vi.fn(() => true),
}));

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection: {
        documents: [{ id: "doc-1", lineEnding: "lf" }],
      },
      applyMergedResolution,
    }),
}));

async function renderMerge(props: Partial<ComponentProps<typeof MergeEditor>> = {}) {
  await initI18n("en");
  const onApply = vi.fn();
  const onBack = vi.fn();
  const view = render(
    <I18nextProvider i18n={i18n}>
      <MergeEditor
        baseText={"A\nB\nC"}
        localText={"A\nB-local\nC"}
        diskText={"A\nB-disk\nC"}
        lineEnding="lf"
        onBack={onBack}
        onApply={onApply}
        {...props}
      />
    </I18nextProvider>,
  );
  return { ...view, onApply, onBack };
}

async function renderPanel(props: Partial<ComponentProps<typeof ConflictPanel>> = {}) {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <ConflictPanel
        documentId="doc-1"
        baseText={"A\nB\nC\nD"}
        localText={"A-local\nB\nC\nD"}
        diskText={"A\nB-disk\nC\nD"}
        diskFingerprint={fingerprint}
        lineEnding="lf"
        {...props}
      />
    </I18nextProvider>,
  );
}

describe("MergeEditor", () => {
  afterEach(() => {
    cleanup();
    applyMergedResolution.mockClear();
    applyMergedResolution.mockImplementation(() => true);
  });

  it("clean path shows summary and Apply calls onApply with merged text", async () => {
    const user = userEvent.setup();
    const { onApply } = await renderMerge({
      baseText: "A\nB\nC\nD",
      localText: "A-local\nB\nC\nD",
      diskText: "A\nB-disk\nC\nD",
    });
    expect(
      screen.getByText(/Non-overlapping changes were combined/i),
    ).toBeInTheDocument();
    const apply = screen.getByRole("button", { name: /Apply to document/i });
    expect(apply).toBeEnabled();
    await user.click(apply);
    expect(onApply).toHaveBeenCalledWith("A-local\nB-disk\nC\nD");
  });

  it("conflict path disables Apply until pick; Alt+Down moves hunk", async () => {
    const user = userEvent.setup();
    await renderMerge({
      baseText: "A\nB\nC\nD",
      localText: "A\nB-local\nC-local\nD",
      diskText: "A\nB-disk\nC-disk\nD",
    });
    expect(screen.getByRole("button", { name: /Apply to document/i })).toBeDisabled();
    expect(
      screen.getByText(/conflicting regions need resolution/i),
    ).toBeInTheDocument();

    screen.getByTestId("conflict-merge-editor").focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(screen.getByText(/Conflict \d+ of \d+/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Use local/i }));
    const textarea = screen.getByLabelText(/Resolved output/i);
    await user.clear(textarea);
    await user.type(textarea, "resolved");
    expect(screen.getByRole("button", { name: /Apply to document/i })).toBeEnabled();
  });

  it("Apply enabled after resolving current hunks via picks", async () => {
    const user = userEvent.setup();
    const { onApply } = await renderMerge({
      baseText: "A\nB\nC",
      localText: "A\nB-local\nC",
      diskText: "A\nB-disk\nC",
    });
    const apply = screen.getByRole("button", { name: /Apply to document/i });
    expect(apply).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Use local/i }));
    expect(apply).toBeEnabled();
    await user.click(apply);
    expect(onApply).toHaveBeenCalledWith("A\nB-local\nC");
  });

  it("manualEdit stays effective after a hunk pick (D5)", async () => {
    const user = userEvent.setup();
    await renderMerge({
      baseText: "A\nB\nC\nD",
      localText: "A\nB-local\nC-local\nD",
      diskText: "A\nB-disk\nC-disk\nD",
    });
    const apply = screen.getByRole("button", { name: /Apply to document/i });
    expect(apply).toBeDisabled();

    const textarea = screen.getByLabelText(/Resolved output/i);
    fireEvent.change(textarea, { target: { value: "manual-override" } });
    expect(apply).toBeEnabled();

    // One pick leaves another conflict unresolved; manualEdit must keep Apply enabled.
    await user.click(screen.getByRole("button", { name: /Use local/i }));
    expect(apply).toBeEnabled();
  });
});

describe("ConflictPanel merge gates", () => {
  afterEach(() => {
    cleanup();
    applyMergedResolution.mockClear();
    applyMergedResolution.mockImplementation(() => true);
  });

  it("too_large disables Open merge", async () => {
    const limits = await import("../../domain/conflict/limits");
    const spy = vi.spyOn(limits, "isMergeInputTooLarge").mockReturnValue(true);
    await renderPanel({
      baseText: "a",
      localText: "b",
      diskText: "c",
    });
    expect(screen.getByRole("button", { name: /Open merge/i })).toBeDisabled();
    expect(screen.getByText(/too large to merge/i)).toBeInTheDocument();
    spy.mockRestore();
  });

  it("Open merge from panel mounts merge editor and Apply uses store", async () => {
    const user = userEvent.setup();
    await renderPanel();
    await user.click(screen.getByRole("button", { name: /Open merge/i }));
    expect(screen.getByTestId("conflict-merge-editor")).toBeInTheDocument();
    const apply = screen.getByRole("button", { name: /Apply to document/i });
    expect(apply).toBeEnabled();
    expect(screen.getByLabelText(/Resolved output/i)).toHaveValue(
      "A-local\nB-disk\nC\nD",
    );
    fireEvent.click(apply);
    expect(applyMergedResolution).toHaveBeenCalledWith(
      "doc-1",
      "A-local\nB-disk\nC\nD",
    );
  });

  it("mergeStale: disk refresh recomputes and resets while staying in merge mode", async () => {
    const user = userEvent.setup();
    await initI18n("en");
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ConflictPanel
          documentId="doc-1"
          baseText={"A\nB\nC\nD"}
          localText={"A-local\nB\nC\nD"}
          diskText={"A\nB-disk\nC\nD"}
          diskFingerprint={fingerprint}
          lineEnding="lf"
        />
      </I18nextProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Open merge/i }));
    expect(screen.getByTestId("conflict-merge-editor")).toBeInTheDocument();
    expect(screen.getByLabelText(/Resolved output/i)).toHaveValue(
      "A-local\nB-disk\nC\nD",
    );

    fireEvent.change(screen.getByLabelText(/Resolved output/i), {
      target: { value: "manual" },
    });
    expect(screen.getByLabelText(/Resolved output/i)).toHaveValue("manual");

    await act(async () => {
      rerender(
        <I18nextProvider i18n={i18n}>
          <ConflictPanel
            documentId="doc-1"
            baseText={"A\nB\nC\nD"}
            localText={"A-local\nB\nC\nD"}
            diskText={"A\nB-disk2\nC\nD"}
            diskFingerprint={{ ...fingerprint, contentHash: "hash-2" }}
            lineEnding="lf"
          />
        </I18nextProvider>,
      );
    });

    expect(screen.getByTestId("conflict-merge-editor")).toBeInTheDocument();
    expect(screen.getByTestId("conflict-merge-stale")).toHaveTextContent(
      /Disk version changed\. Merge recalculated/i,
    );
    expect(screen.getByLabelText(/Resolved output/i)).toHaveValue(
      "A-local\nB-disk2\nC\nD",
    );
    expect(applyMergedResolution).not.toHaveBeenCalled();
  });
});

describe("MergeEditor keyboard discard", () => {
  afterEach(() => {
    cleanup();
  });

  it("Escape confirms discard when dirty", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { onBack } = await renderMerge({
      baseText: "A\nB\nC\nD",
      localText: "A-local\nB\nC\nD",
      diskText: "A\nB-disk\nC\nD",
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Resolved output/i), "x");
    fireEvent.keyDown(screen.getByTestId("conflict-merge-editor"), { key: "Escape" });
    expect(confirmSpy).toHaveBeenCalled();
    expect(onBack).toHaveBeenCalled();
  });
});
