import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIAGNOSTICS_STATUS_EVENT } from "../../application/diagnostics/use-link-diagnostics";
import {
  EMPTY_DOCUMENT_COLLECTION,
  upsertDocument,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ProblemsList } from "./ProblemsList";

let active = createUntitledDocument("doc-1", "guide.md");
let authorized = false;
const addFolder = vi.fn(async () => {
  authorized = true;
});
const probePaths = vi.fn(async (paths: readonly string[]) =>
  paths.map((path) => ({
    path,
    status: authorized ? "missing" : "outside_scope",
    caseMismatch: false,
  })),
);

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (select: (state: unknown) => unknown) =>
    select({ collection: upsertDocument(EMPTY_DOCUMENT_COLLECTION, active) }),
}));

vi.mock("../../application/workspace/workspace-store", () => ({
  useWorkspaceStore: (select: (state: unknown) => unknown) =>
    select({
      session: { roots: [{ authorized, canonicalPath: "/workspace" }] },
      addFolder,
    }),
}));

vi.mock("../../infrastructure/tauri/path-probe-adapter", () => ({
  pathProbeAdapter: { probePaths: (paths: string[]) => probePaths(paths) },
}));

function list() {
  return (
    <I18nextProvider i18n={i18n}>
      <ProblemsList />
    </I18nextProvider>
  );
}

describe("diagnostics and user-confirmed actions", () => {
  beforeEach(async () => {
    await initI18n("en");
    active = createUntitledDocument("doc-1", "guide.md");
    authorized = false;
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("groups unchecked links, preserves navigation, and rechecks only after folder selection", async () => {
    const user = userEvent.setup();
    active = {
      ...active,
      text: "[one](docs/one.md)\n[two](docs/two.md)",
      location: { canonicalPath: "/workspace/guide.md", displayPath: "guide.md" },
    };
    const counts: number[] = [];
    const onStatus = (event: Event) =>
      counts.push((event as CustomEvent).detail.brokenCount);
    window.addEventListener(DIAGNOSTICS_STATUS_EVENT, onStatus);
    try {
      const { rerender } = render(list());
      const summary = await screen.findByText("Unchecked local links (2)");
      expect(screen.queryByText("Error")).toBeNull();
      expect(counts.every((count) => count === 0)).toBe(true);
      expect(addFolder).not.toHaveBeenCalled();
      await user.click(summary);
      expect(screen.getByText("docs/one.md")).toBeVisible();
      expect(screen.getByText("docs/two.md")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Add folder" }));
      expect(addFolder).toHaveBeenCalledOnce();
      rerender(list());
      await waitFor(() => expect(screen.getAllByText("Error")).toHaveLength(2));
      expect(screen.queryByText("Unchecked local links (2)")).toBeNull();
      expect(screen.getAllByText(/Check the file name/)).toHaveLength(2);
      expect(screen.queryByRole("button", { name: /Apply fix/ })).toBeNull();
      expect(probePaths).toHaveBeenCalledTimes(2);
      expect(counts).toContain(2);
    } finally {
      window.removeEventListener(DIAGNOSTICS_STATUS_EVENT, onStatus);
    }
  });

  it("offers in-memory syntax fixes without disk access and hides Apply in read-only mode", async () => {
    active = { ...active, text: "***bold*\n\n[link](https://example.com" };
    const { rerender } = render(list());
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /Apply fix/ })).toHaveLength(2),
    );
    expect(screen.getByText("Unpaired emphasis marks")).toBeVisible();
    expect(
      screen.getByText("Close the formatting at the end of the line."),
    ).toBeVisible();
    expect(probePaths).not.toHaveBeenCalled();
    active = { ...active, isReadOnly: true };
    rerender(list());
    expect(screen.queryByRole("button", { name: /Apply fix/ })).toBeNull();
    expect(screen.getByText("Insert a closing parenthesis.")).toBeVisible();
  });

  it("uses translated advice and labels instead of scanner messages", async () => {
    await initI18n("ru");
    active = { ...active, text: "**слово" };
    render(list());
    const action = await screen.findByRole("button", {
      name: i18n.t("shell.diagnostics.applyAria", {
        title: i18n.t("shell.diagnostics.fix.inline"),
      }),
    });
    expect(action).toBeVisible();
    expect(
      screen.getByText(i18n.t("shell.diagnostics.kindUnmatchedBold")),
    ).toBeVisible();
    expect(screen.queryByText(/Close inline formatting|Unmatched bold/)).toBeNull();
  });
});
