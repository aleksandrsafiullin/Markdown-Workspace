import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DOCUMENT_COLLECTION,
  upsertDocument,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";
import type { DocumentCollection } from "../../domain/document/document-collection";
import type { DocumentSession } from "../../domain/document/types";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { OutlinePanel } from "./OutlinePanel";

function sessionWithText(text: string): DocumentSession {
  return {
    ...createUntitledDocument("doc-1", "notes.md"),
    text,
    baseText: text,
    location: {
      canonicalPath: "/workspace/notes.md",
      displayPath: "notes.md",
    },
  };
}

let collection: DocumentCollection = upsertDocument(
  EMPTY_DOCUMENT_COLLECTION,
  sessionWithText("# Intro\n## Section\n### Detail\n"),
);

const { navigateTo } = vi.hoisted(() => ({
  navigateTo: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection,
    }),
}));

vi.mock("../../application/navigation/navigation-history-store", () => ({
  navigationHistoryService: {
    navigateTo,
  },
}));

async function renderOutlinePanel() {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <OutlinePanel />
    </I18nextProvider>,
  );
}

describe("OutlinePanel", () => {
  beforeEach(() => {
    navigateTo.mockClear();
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWithText("# Intro\n## Section\n### Detail\n"),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders an accessible outline tree after debounce", async () => {
    await renderOutlinePanel();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await waitFor(() => {
      expect(screen.getByRole("tree", { name: "Document outline" })).toBeTruthy();
    });
    expect(screen.getByRole("treeitem", { name: /Intro/ })).toBeTruthy();
    expect(screen.getByRole("treeitem", { name: /Section/ })).toBeTruthy();
  });

  it("highlights the active heading from editor status", async () => {
    await renderOutlinePanel();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await waitFor(() => {
      expect(screen.getByRole("treeitem", { name: /Section/ })).toBeTruthy();
    });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("editor-status", {
          detail: { line: 2, outlineLine: 2 },
        }),
      );
    });

    const section = screen.getByRole("treeitem", { name: /Section/ });
    expect(section.getAttribute("aria-selected")).toBe("true");
  });

  it("navigates via navigation history when a heading is clicked", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await renderOutlinePanel();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await waitFor(() => {
      expect(screen.getByRole("treeitem", { name: /Detail/ })).toBeTruthy();
    });

    await user.click(screen.getByRole("treeitem", { name: /Detail/ }));

    expect(navigateTo).toHaveBeenCalledWith({
      documentId: "doc-1",
      path: "/workspace/notes.md",
      line: 3,
      source: "outline",
    });
  });

  it("shows an empty state for documents without headings", async () => {
    collection = upsertDocument(
      EMPTY_DOCUMENT_COLLECTION,
      sessionWithText("Plain paragraph\n"),
    );

    await renderOutlinePanel();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(screen.getByText("No headings in this document.")).toBeTruthy();
  });
});
