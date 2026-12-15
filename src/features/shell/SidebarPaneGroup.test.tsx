import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n, initI18n } from "../../infrastructure/localization/init-i18n";
import { SidebarPane, SidebarPaneGroup } from "./SidebarPaneGroup";
import { SIDEBAR_HEIGHTS_STORAGE_KEY, type SidebarPaneId } from "./sidebar-pane-layout";

let availableHeight = 800;
let notifyResize = () => {};
const capture = vi.fn();

function Fixture({
  outlineHeight = 300,
  fileHeight = 24,
  diagnosticsHeight = 24,
  collapsedOutline = false,
  detachedDiagnostics = false,
  compact = false,
  enabled = true,
}: {
  outlineHeight?: number;
  fileHeight?: number;
  diagnosticsHeight?: number;
  collapsedOutline?: boolean;
  detachedDiagnostics?: boolean;
  compact?: boolean;
  enabled?: boolean;
}) {
  return (
    <I18nextProvider i18n={i18n}>
      <SidebarPaneGroup enabled={enabled} title="Explorer">
        {(["roots", "files", "outline", "recent", "diagnostics"] as const).map((id) => (
          <SidebarPane
            key={id}
            paneId={id}
            title={id}
            style={{
              borderWidth: 0,
              borderStyle: "solid",
              padding: compact ? "6px 8px" : "12px 8px",
            }}
            collapsed={id === "outline" && collapsedOutline}
            detached={id === "diagnostics" && detachedDiagnostics}
          >
            <div data-sidebar-header>{id}</div>
            <div
              data-sidebar-body
              style={{ marginTop: compact ? 4 : 8 }}
              hidden={id === "outline" && collapsedOutline}
            >
              <div
                data-sidebar-content
                data-height={
                  id === "outline"
                    ? outlineHeight
                    : id === "diagnostics"
                      ? diagnosticsHeight
                      : 24
                }
              >
                {id === "files" ? (
                  <>
                    <div data-sidebar-measure data-height={28}>
                      Filter
                    </div>
                    <div data-sidebar-measure data-height={fileHeight}>
                      Virtual file list
                    </div>
                  </>
                ) : (
                  id
                )}
              </div>
            </div>
          </SidebarPane>
        ))}
      </SidebarPaneGroup>
    </I18nextProvider>
  );
}

function height(id: SidebarPaneId): number {
  return parseFloat(document.getElementById(`sidebar-pane-${id}`)?.style.height ?? "0");
}

function pointer(target: HTMLElement, type: string, y: number, id = 7) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientY: y });
  Object.defineProperty(event, "pointerId", { value: id });
  fireEvent(target, event);
}

beforeEach(async () => {
  availableHeight = 800;
  localStorage.removeItem(SIDEBAR_HEIGHTS_STORAGE_KEY);
  localStorage.removeItem("markdown-workspace.sidebar.heights.v1");
  await initI18n("en");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return {
      height: this.hasAttribute("data-sidebar-header")
        ? 24
        : Number(this.dataset.height ?? 0),
    } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("sidebar__panes") ? availableHeight : 0;
  });
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", {
    configurable: true,
    value: capture,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notifyResize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
  localStorage.removeItem(SIDEBAR_HEIGHTS_STORAGE_KEY);
  localStorage.removeItem("markdown-workspace.sidebar.heights.v1");
});

describe("SidebarPaneGroup", () => {
  it("uses compact window spacing to fit the first diagnostic and its action", () => {
    availableHeight = 526;
    render(<Fixture compact outlineHeight={96} diagnosticsHeight={89} />);
    expect(height("diagnostics")).toBeGreaterThanOrEqual(89 + 40);
    expect(height("files")).toBeGreaterThanOrEqual(60 + 40);
    const total = ["roots", "files", "outline", "recent", "diagnostics"] as const;
    expect(total.reduce((sum, id) => sum + height(id), 24)).toBeCloseTo(526);
  });

  it("keeps sparse Files compact and grows Outline when its content changes", async () => {
    const view = render(<Fixture />);
    expect(height("files")).toBe(116);
    expect(height("outline")).toBe(356);
    expect(screen.getAllByRole("separator")).toHaveLength(4);
    view.rerender(<Fixture fileHeight={24_000} outlineHeight={600} />);
    act(() => notifyResize());
    await waitFor(() => expect(height("files")).toBeGreaterThan(200));
    expect(height("outline")).toBeGreaterThan(200);
    expect(height("recent")).toBe(88);
    const total = ["roots", "files", "outline", "recent", "diagnostics"] as const;
    expect(total.reduce((sum, id) => sum + height(id), 24)).toBeCloseTo(800);
  });

  it("supports keyboard steps, extrema and automatic reset without losing focus", () => {
    render(<Fixture />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    divider.focus();
    expect(divider).toHaveAttribute("aria-orientation", "horizontal");
    expect(divider).toHaveAttribute("aria-controls", "sidebar-pane-files");
    expect(divider).toHaveAttribute("aria-valuenow", "204");
    fireEvent.keyDown(divider, { key: "ArrowDown", shiftKey: true });
    expect(height("files")).toBe(148);
    expect(height("outline")).toBe(324);
    expect(divider).toHaveFocus();
    fireEvent.keyDown(divider, { key: "End" });
    expect(divider.getAttribute("aria-valuenow")).toBe(
      divider.getAttribute("aria-valuemax"),
    );
    fireEvent.keyDown(divider, { key: "Home" });
    expect(divider.getAttribute("aria-valuenow")).toBe(
      divider.getAttribute("aria-valuemin"),
    );
    fireEvent.keyDown(divider, { key: "Enter" });
    expect(height("files")).toBe(116);
    expect(height("outline")).toBe(356);
  });

  it("captures pointer drags, saves on release, and restores automatic sizing by double-click", () => {
    render(<Fixture />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    pointer(divider, "pointerdown", 100);
    pointer(divider, "pointermove", 160);
    expect(capture).toHaveBeenCalledWith(7);
    expect(height("files")).toBe(176);
    expect(JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!)).toEqual({});
    pointer(divider, "pointerup", 160);
    expect(
      JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!).files.height,
    ).toBe(176);
    fireEvent.doubleClick(divider);
    expect(height("files")).toBe(116);
    expect(JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!)).toEqual({});
  });

  it.each(["pointercancel", "Escape", "blur"])(
    "cancels unfinished drag on %s",
    (action) => {
      render(<Fixture />);
      const divider = screen.getByRole("separator", { name: "Resize files section" });
      pointer(divider, "pointerdown", 100);
      pointer(divider, "pointermove", 140);
      expect(height("files")).toBe(156);
      if (action === "Escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (action === "blur") fireEvent.blur(window);
      else pointer(divider, action, 140);
      expect(height("files")).toBe(116);
      expect(JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!)).toEqual(
        {},
      );
    },
  );

  it("restores preferences after remount and a temporary small window", async () => {
    const view = render(<Fixture />);
    fireEvent.keyDown(screen.getByRole("separator", { name: "Resize files section" }), {
      key: "ArrowDown",
      shiftKey: true,
    });
    view.unmount();
    render(<Fixture />);
    expect(height("files")).toBe(148);
    availableHeight = 330;
    fireEvent.resize(window);
    await waitFor(() => expect(height("files")).toBeLessThan(148));
    expect(
      JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!).files.height,
    ).toBe(148);
    availableHeight = 800;
    fireEvent.resize(window);
    await waitFor(() => expect(height("files")).toBe(148));
    fireEvent.click(screen.getByRole("button", { name: "Fit sections to content" }));
    expect(height("outline")).toBe(356);
  });

  it("cancels a drag when switching views and keeps the saved preferences", () => {
    const view = render(<Fixture />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    fireEvent.keyDown(divider, { key: "ArrowDown", shiftKey: true });
    pointer(divider, "pointerdown", 100);
    pointer(divider, "pointermove", 140);
    expect(height("files")).toBe(188);
    view.rerender(<Fixture enabled={false} />);
    expect(document.querySelector(".sidebar__panes")).not.toHaveClass(
      "sidebar__panes--resizing",
    );
    expect(
      JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!).files.height,
    ).toBe(148);
    view.rerender(<Fixture />);
    expect(height("files")).toBe(148);
  });

  it("ignores other pointers while the active pointer is captured", () => {
    render(<Fixture />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    pointer(divider, "pointerdown", 100);
    pointer(divider, "pointermove", 140);
    pointer(divider, "pointerup", 140, 8);
    pointer(divider, "pointercancel", 140, 8);
    pointer(divider, "pointermove", 160);
    expect(height("files")).toBe(176);
    pointer(divider, "pointerup", 160);
    expect(
      JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!).files.height,
    ).toBe(176);
  });

  it("keeps collapsed children mounted, excludes floating diagnostics, and suspends handles in search", async () => {
    const view = render(<Fixture collapsedOutline detachedDiagnostics />);
    expect(height("outline")).toBe(48);
    expect(screen.getAllByRole("separator")).toHaveLength(2);
    expect(document.getElementById("sidebar-pane-diagnostics")).not.toHaveClass(
      "sidebar__pane",
    );
    expect(
      document
        .getElementById("sidebar-pane-outline")
        ?.querySelector("[data-sidebar-body]"),
    ).toHaveAttribute("hidden");
    view.rerender(<Fixture enabled={false} />);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Fit sections to content" }),
    ).not.toBeInTheDocument();
    view.rerender(<Fixture />);
    await waitFor(() => expect(screen.getAllByRole("separator")).toHaveLength(4));
  });

  it("localizes the resize controls and instructions", async () => {
    await initI18n("ru");
    render(<Fixture />);
    expect(
      screen.getByRole("button", { name: "Подогнать секции по содержимому" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("separator", { name: "Изменить высоту секции «files»" }),
    ).toHaveAttribute("aria-describedby", "sidebar-resize-help");
    expect(document.getElementById("sidebar-resize-help")).toHaveTextContent(
      "Перетащите границу",
    );
  });

  it("recalculates Outline and Diagnostics when a manually resized empty layout gets content", async () => {
    const view = render(<Fixture outlineHeight={24} />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    fireEvent.keyDown(divider, { key: "ArrowDown", shiftKey: true });
    const before = { outline: height("outline"), diagnostics: height("diagnostics") };
    expect(before).toEqual({ outline: 88, diagnostics: 88 });
    view.rerender(<Fixture outlineHeight={96} diagnosticsHeight={120} />);
    act(() => notifyResize());
    await waitFor(() => expect(height("outline")).toBe(152));
    expect(height("diagnostics")).toBe(176);
    expect(height("files")).toBe(148);

    view.rerender(<Fixture outlineHeight={24} />);
    act(() => notifyResize());
    await waitFor(() => expect(height("outline")).toBe(88));
    expect(height("diagnostics")).toBe(88);
  });

  it("recalculates changed content after reload and ignores undersized legacy storage", () => {
    localStorage.setItem(
      "markdown-workspace.sidebar.heights.v1",
      JSON.stringify({ outline: 24, diagnostics: 24 }),
    );
    localStorage.setItem(
      SIDEBAR_HEIGHTS_STORAGE_KEY,
      JSON.stringify({
        outline: { height: 88, contentHeight: 88 },
        diagnostics: { height: 88, contentHeight: 88 },
      }),
    );
    render(<Fixture outlineHeight={96} diagnosticsHeight={120} />);
    expect(height("outline")).toBe(152);
    expect(height("diagnostics")).toBe(176);
  });

  it("cancels obsolete drag geometry if content changes while a pointer is captured", async () => {
    const view = render(<Fixture />);
    const divider = screen.getByRole("separator", { name: "Resize files section" });
    fireEvent.keyDown(divider, { key: "ArrowDown", shiftKey: true });
    pointer(divider, "pointerdown", 100);
    pointer(divider, "pointermove", 140);
    expect(height("files")).toBe(188);
    view.rerender(<Fixture outlineHeight={500} diagnosticsHeight={120} />);
    act(() => notifyResize());
    await waitFor(() =>
      expect(document.querySelector(".sidebar__panes")).not.toHaveClass(
        "sidebar__panes--resizing",
      ),
    );
    expect(height("files")).toBe(148);
    pointer(divider, "pointermove", 180);
    expect(height("files")).toBe(148);
    expect(
      JSON.parse(localStorage.getItem(SIDEBAR_HEIGHTS_STORAGE_KEY)!).files.height,
    ).toBe(148);
  });

  it("keeps safe minimum heights even before header geometry is available", () => {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
      height: 0,
    } as DOMRect);
    render(<Fixture outlineHeight={24} />);
    expect(height("files")).toBe(116);
    expect(height("outline")).toBe(88);
    expect(height("diagnostics")).toBe(88);
  });
});
