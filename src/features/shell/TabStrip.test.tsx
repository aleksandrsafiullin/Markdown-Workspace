import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_DOCUMENT_COLLECTION,
  upsertDocument,
  type DocumentCollection,
} from "../../domain/document/document-collection";
import { createUntitledDocument } from "../../domain/document/lifecycle";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { TabStrip } from "./TabStrip";

const service = { id: "mock-document-service" };

const { navigateTo, requestCloseTab } = vi.hoisted(() => ({
  navigateTo: vi.fn().mockResolvedValue(undefined),
  requestCloseTab: vi.fn().mockResolvedValue(true),
}));

let collection: DocumentCollection = EMPTY_DOCUMENT_COLLECTION;

vi.mock("../../application/documents/document-store", () => ({
  useDocumentStore: (selector: (state: unknown) => unknown) =>
    selector({
      collection,
      service,
    }),
  closeCoordinator: {
    requestCloseTab,
  },
}));

vi.mock("../../application/navigation/navigation-history-store", () => ({
  navigationHistoryService: {
    navigateTo,
  },
}));

function buildTwoTabCollection(): DocumentCollection {
  const first = createUntitledDocument("doc-1", "alpha.md");
  const second = createUntitledDocument("doc-2", "beta.md");
  let next = upsertDocument(EMPTY_DOCUMENT_COLLECTION, first, { activate: true });
  next = upsertDocument(next, second, { activate: false });
  return next;
}

async function renderTabStrip() {
  await initI18n("en");
  return render(
    <I18nextProvider i18n={i18n}>
      <TabStrip />
    </I18nextProvider>,
  );
}

function dispatchAuxClick(element: Element, button: number): MouseEvent {
  const event = new MouseEvent("auxclick", {
    bubbles: true,
    cancelable: true,
    button,
  });
  element.dispatchEvent(event);
  return event;
}

describe("TabStrip middle-click close", () => {
  beforeEach(() => {
    navigateTo.mockClear();
    requestCloseTab.mockClear();
    collection = buildTwoTabCollection();
  });

  afterEach(() => {
    cleanup();
  });

  it("closes the tab via requestCloseTab on middle-click (auxclick button 1)", async () => {
    await renderTabStrip();

    const item = document.querySelectorAll(".tab-strip__item")[1];
    expect(item).toBeTruthy();

    const auxClick = dispatchAuxClick(item!, 1);
    expect(auxClick.defaultPrevented).toBe(true);

    expect(requestCloseTab).toHaveBeenCalledOnce();
    expect(requestCloseTab).toHaveBeenCalledWith(
      service,
      "doc-2",
      expect.objectContaining({
        title: expect.any(String),
        unsavedMessage: expect.any(String),
        conflictMessage: expect.any(String),
      }),
    );
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("middle-clicks the tab button close without activating/navigating", async () => {
    await renderTabStrip();

    const inactiveTab = screen.getByRole("tab", { name: "beta.md" });
    dispatchAuxClick(inactiveTab, 1);

    expect(requestCloseTab).toHaveBeenCalledOnce();
    expect(requestCloseTab.mock.calls[0]?.[1]).toBe("doc-2");
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("left-click still navigates an inactive tab", async () => {
    await renderTabStrip();

    fireEvent.click(screen.getByRole("tab", { name: "beta.md" }));

    expect(navigateTo).toHaveBeenCalledOnce();
    expect(navigateTo).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "doc-2",
        source: "tab",
      }),
    );
    expect(requestCloseTab).not.toHaveBeenCalled();
  });

  it("close button still closes via the same requestCloseTab path", async () => {
    await renderTabStrip();

    fireEvent.click(screen.getByRole("button", { name: /close beta\.md/i }));

    expect(requestCloseTab).toHaveBeenCalledOnce();
    expect(requestCloseTab.mock.calls[0]?.[1]).toBe("doc-2");
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("middle-click on close button closes once (no double-fire with onClick)", async () => {
    await renderTabStrip();

    const closeBtn = screen.getByRole("button", { name: /close beta\.md/i });
    dispatchAuxClick(closeBtn, 1);

    expect(requestCloseTab).toHaveBeenCalledOnce();
    expect(requestCloseTab.mock.calls[0]?.[1]).toBe("doc-2");
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("prevents default on middle-button mousedown (autoscroll)", async () => {
    await renderTabStrip();

    const item = document.querySelectorAll(".tab-strip__item")[0];
    expect(item).toBeTruthy();

    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 1,
    });
    item!.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
  });

  it("ignores non-middle auxclick buttons", async () => {
    await renderTabStrip();

    const item = document.querySelectorAll(".tab-strip__item")[0];
    dispatchAuxClick(item!, 2);

    expect(requestCloseTab).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
