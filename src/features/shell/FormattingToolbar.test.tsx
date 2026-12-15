import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS, type CommandId } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { documentService } from "../../application/documents/document-store";
import {
  applyFormatViaActiveEditor,
  clearActiveEditorView,
  setActiveEditorView,
} from "../../application/editor/editor-format-bridge";
import { AppProviders } from "../../app/providers/AppProviders";
import type { FormattingAction } from "../../domain/editor/formatting";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { FORMAT_TOOLBAR_COLLAPSE_ORDER } from "../../domain/shell/format-toolbar-overflow";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { computeFormatMenuTranslateX } from "./FormatToolbarMenu";
import { FORMAT_TOOLKIT_GROUPS, FormattingToolbar } from "./FormattingToolbar";

const FORMAT_IDS: CommandId[] = [
  COMMAND_IDS.FORMAT_BOLD,
  COMMAND_IDS.FORMAT_ITALIC,
  COMMAND_IDS.FORMAT_STRIKETHROUGH,
  COMMAND_IDS.FORMAT_INLINE_CODE,
  COMMAND_IDS.FORMAT_FENCED_CODE,
  COMMAND_IDS.FORMAT_LINK,
  COMMAND_IDS.FORMAT_IMAGE,
  COMMAND_IDS.FORMAT_BLOCKQUOTE,
  COMMAND_IDS.FORMAT_ORDERED_LIST,
  COMMAND_IDS.FORMAT_UNORDERED_LIST,
  COMMAND_IDS.FORMAT_TASK_LIST,
  COMMAND_IDS.FORMAT_HEADING1,
  COMMAND_IDS.FORMAT_HEADING2,
  COMMAND_IDS.FORMAT_HEADING3,
  COMMAND_IDS.FORMAT_HORIZONTAL_RULE,
  COMMAND_IDS.FORMAT_TABLE,
  COMMAND_IDS.FORMAT_INLINE_MATH,
  COMMAND_IDS.FORMAT_DISPLAY_MATH,
  COMMAND_IDS.FORMAT_MERMAID_FENCE,
  COMMAND_IDS.FORMAT_FOOTNOTE,
  COMMAND_IDS.FORMAT_HTML_DETAILS,
  COMMAND_IDS.FORMAT_SUPERSCRIPT,
  COMMAND_IDS.FORMAT_SUBSCRIPT,
  COMMAND_IDS.FORMAT_ALERT_NOTE,
  COMMAND_IDS.FORMAT_ALERT_TIP,
  COMMAND_IDS.FORMAT_ALERT_IMPORTANT,
  COMMAND_IDS.FORMAT_ALERT_WARNING,
  COMMAND_IDS.FORMAT_ALERT_CAUTION,
];

function registerFixtureCommands(): void {
  const registry = getCommandRegistry();
  for (const id of FORMAT_IDS) {
    registry.register({
      id,
      label: id,
      category: "format",
      shortcuts: id === COMMAND_IDS.FORMAT_BOLD ? ["Mod+Shift+B"] : [],
      enabled: true,
      handler: vi.fn(),
    });
  }
}

describe("FormattingToolbar", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerFixtureCommands();
    documentService.createUntitled();
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
    vi.restoreAllMocks();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  function renderFormattingToolbar(
    props: { forceCollapsedGroups?: readonly string[] } = {},
  ) {
    return render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <FormattingToolbar {...props} />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  it("executes primary format actions via registry", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    renderFormattingToolbar();

    fireEvent.click(screen.getByRole("button", { name: /Heading 1/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_HEADING1);

    fireEvent.click(screen.getByRole("button", { name: /Task List/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_TASK_LIST);

    fireEvent.click(screen.getByRole("button", { name: /Insert Image/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_IMAGE);
  });

  it("exposes every FR-EDIT-004 action as a primary IconButton", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    renderFormattingToolbar();

    const formattingGroup = screen.getByRole("group", { name: /Formatting/i });
    expect(within(formattingGroup).getAllByRole("button")).toHaveLength(24);
    expect(
      screen.queryByRole("button", { name: /More formatting/i }),
    ).not.toBeInTheDocument();

    const bold = within(formattingGroup).getByRole("button", { name: /Bold/i });
    expect(bold).toHaveAttribute(
      "aria-label",
      expect.stringMatching(/Bold.*Ctrl\+Shift\+B/i),
    );
    fireEvent.mouseEnter(bold.closest(".ui-tooltip")!);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Bold.*Ctrl\+Shift\+B/i);

    fireEvent.click(screen.getByRole("button", { name: /Heading 3/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_HEADING3);

    fireEvent.click(screen.getByRole("button", { name: /Blockquote/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BLOCKQUOTE);

    fireEvent.click(screen.getByRole("button", { name: /Fenced Code/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_FENCED_CODE);

    fireEvent.click(screen.getByRole("button", { name: /Horizontal Rule/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_HORIZONTAL_RULE);

    fireEvent.click(screen.getByRole("button", { name: /Insert Table/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_TABLE);

    fireEvent.click(screen.getByRole("button", { name: /Inline Math/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_INLINE_MATH);

    fireEvent.click(screen.getByRole("button", { name: /Display Math/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_DISPLAY_MATH);

    fireEvent.click(screen.getByRole("button", { name: /Mermaid Diagram/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_MERMAID_FENCE);

    fireEvent.click(screen.getByRole("button", { name: /Insert Footnote/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_FOOTNOTE);

    fireEvent.click(screen.getByRole("button", { name: /Insert Details/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_HTML_DETAILS);

    fireEvent.click(screen.getByRole("button", { name: /Superscript/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_SUPERSCRIPT);

    fireEvent.click(screen.getByRole("button", { name: /Subscript/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_SUBSCRIPT);

    const alertTrigger = screen.getByRole("button", { name: /^Insert Alert$/i });
    expect(alertTrigger).toHaveAttribute("aria-haspopup", "menu");
    expect(alertTrigger).toHaveAttribute("aria-expanded", "false");
  });

  it("opens alert dropdown and executes chosen alert kind commands", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    renderFormattingToolbar();

    const alertTrigger = screen.getByRole("button", { name: /^Insert Alert$/i });
    fireEvent.click(alertTrigger);

    const menu = screen.getByRole("menu", { name: /^Insert Alert$/i });
    expect(alertTrigger).toHaveAttribute("aria-expanded", "true");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(5);

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Insert Note Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_NOTE);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(alertTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Insert Tip Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_TIP);

    fireEvent.click(alertTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Insert Important Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_IMPORTANT);

    fireEvent.click(alertTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Insert Warning Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_WARNING);

    fireEvent.click(alertTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Insert Caution Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_CAUTION);
  });

  it("closes alert menu on Escape and click outside", () => {
    renderFormattingToolbar();
    const alertTrigger = screen.getByRole("button", { name: /^Insert Alert$/i });

    fireEvent.click(alertTrigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(alertTrigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("dismisses alert menu on focus leave and cycles ArrowDown inside menu", () => {
    renderFormattingToolbar();
    const alertTrigger = screen.getByRole("button", { name: /^Insert Alert$/i });
    fireEvent.click(alertTrigger);

    const menu = screen.getByRole("menu", { name: /^Insert Alert$/i });
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(5);
    items[0].focus();
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(items[2]).toHaveFocus();

    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "outside";
    document.body.appendChild(outside);
    fireEvent.focusOut(items[2], { relatedTarget: outside });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    outside.remove();
  });

  it("keeps alert kinds other than NOTE off the primary strip", () => {
    renderFormattingToolbar();
    expect(
      screen.queryByRole("button", { name: /Insert Tip Alert/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Insert Important Alert/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Insert Warning Alert/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Insert Caution Alert/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps H1–H3 as primary IconButtons and omits H4–H6", () => {
    renderFormattingToolbar();
    expect(screen.getByRole("button", { name: /Heading 1/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Heading 2/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Heading 3/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 5/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 6/i }),
    ).not.toBeInTheDocument();
  });

  it("shows tooltip on hover including when disabled", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(
      COMMAND_IDS.FORMAT_BLOCKQUOTE,
      "Switch to Edit or Split mode to format",
    );
    renderFormattingToolbar();

    const blockquote = screen.getByRole("button", { name: /Blockquote/i });
    expect(blockquote).toBeDisabled();
    const wrapper = blockquote.closest(".ui-tooltip");
    expect(wrapper).not.toBeNull();
    fireEvent.mouseEnter(wrapper!);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Blockquote/i);
  });

  it("collapses headings into a group overflow menu when forced", async () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    renderFormattingToolbar({ forceCollapsedGroups: ["headings"] });

    const headingsTrigger = screen.getByRole("button", { name: /^Headings$/i });
    expect(headingsTrigger).toHaveAttribute("aria-haspopup", "menu");
    expect(
      screen.queryByRole("button", { name: /Heading 1/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 2/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 3/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 5/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Heading 6/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(headingsTrigger);
    const menu = screen.getByRole("menu", { name: /^Headings$/i });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    expect(
      within(menu).queryByRole("menuitem", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Heading 1/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_HEADING1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(headingsTrigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await waitFor(() => expect(headingsTrigger).toHaveFocus());

    fireEvent.click(headingsTrigger);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("cycles ArrowDown inside a collapsed headings overflow menu", () => {
    renderFormattingToolbar({ forceCollapsedGroups: ["headings"] });
    fireEvent.click(screen.getByRole("button", { name: /^Headings$/i }));

    const menu = screen.getByRole("menu", { name: /^Headings$/i });
    const items = within(menu).getAllByRole("menuitem");
    items[0].focus();
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
  });

  it("flattens alert commands into the suite overflow menu when suite is collapsed", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");
    renderFormattingToolbar({ forceCollapsedGroups: ["suite"] });

    const suiteTrigger = screen.getByRole("button", { name: /^Extra$/i });
    expect(suiteTrigger).toHaveAttribute("aria-haspopup", "menu");
    expect(
      screen.queryByRole("button", { name: /^Insert Alert$/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(suiteTrigger);
    const menu = screen.getByRole("menu", { name: /^Extra$/i });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(12);
    expect(
      within(menu).getByRole("menuitem", { name: /Inline Math/i }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Insert Note Alert/i }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Insert Caution Alert/i }),
    ).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Insert Note Alert/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_ALERT_NOTE);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Insert Alert$/i }),
    ).not.toBeInTheDocument();
  });

  it("disables overflow menuitems when the registry disables that command", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(
      COMMAND_IDS.FORMAT_HEADING2,
      "Switch to Edit or Split mode to format",
    );
    renderFormattingToolbar({ forceCollapsedGroups: ["headings"] });

    fireEvent.click(screen.getByRole("button", { name: /^Headings$/i }));
    expect(screen.getByRole("menuitem", { name: /Heading 2/i })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: /Heading 1/i })).not.toBeDisabled();
  });

  it("keeps FORMAT_TOOLKIT_GROUPS ids aligned with collapse order", () => {
    expect(new Set(FORMAT_TOOLKIT_GROUPS.map((group) => group.id))).toEqual(
      new Set(FORMAT_TOOLBAR_COLLAPSE_ORDER),
    );
  });

  it("clamps a left-edge group menu inside the viewport (W5)", async () => {
    const viewportWidth = 400;
    const menuWidth = 220;
    const margin = 8;
    const unclampedLeft = -48;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: viewportWidth,
    });

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        if (this.getAttribute("role") !== "menu") {
          return new DOMRect(0, 0, 0, 0);
        }
        let left = unclampedLeft;
        if (this.style.left === "0px" || this.style.left === "0") {
          left = 0;
        }
        const match = /translateX\((-?\d+(?:\.\d+)?)px\)/u.exec(this.style.transform);
        if (match) {
          left += Number(match[1]);
        }
        return new DOMRect(left, 40, menuWidth, 180);
      },
    );

    renderFormattingToolbar({ forceCollapsedGroups: ["emphasis"] });
    fireEvent.click(screen.getByRole("button", { name: /^Emphasis$/i }));

    await act(async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });

    const menu = screen.getByRole("menu", { name: /^Emphasis$/i });
    const rect = menu.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(margin);
    expect(rect.right).toBeLessThanOrEqual(viewportWidth - margin);
  });
});

const ALERT_INSERT_SPECS = [
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_NOTE,
    action: "alertNote" as const satisfies FormattingAction,
    kind: "NOTE",
    menuName: /Insert Note Alert/i,
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_TIP,
    action: "alertTip" as const satisfies FormattingAction,
    kind: "TIP",
    menuName: /Insert Tip Alert/i,
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_IMPORTANT,
    action: "alertImportant" as const satisfies FormattingAction,
    kind: "IMPORTANT",
    menuName: /Insert Important Alert/i,
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_WARNING,
    action: "alertWarning" as const satisfies FormattingAction,
    kind: "WARNING",
    menuName: /Insert Warning Alert/i,
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_CAUTION,
    action: "alertCaution" as const satisfies FormattingAction,
    kind: "CAUTION",
    menuName: /Insert Caution Alert/i,
  },
] as const;

describe("FormattingToolbar alert insert mutates editor text", () => {
  let view: EditorView;

  function registerMutatingAlertCommands(): void {
    const registry = getCommandRegistry();
    const actionById = new Map<CommandId, FormattingAction>(
      ALERT_INSERT_SPECS.map((spec) => [spec.commandId, spec.action]),
    );
    for (const id of FORMAT_IDS) {
      const action = actionById.get(id);
      registry.register({
        id,
        label: id,
        category: "format",
        shortcuts: [],
        enabled: true,
        handler: action
          ? () => {
              applyFormatViaActiveEditor(action);
            }
          : vi.fn(),
      });
    }
  }

  function renderToolbar(
    props: { forceCollapsedGroups?: readonly string[] } = {},
  ): void {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <FormattingToolbar {...props} />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  function selectAlert(menuName: RegExp): void {
    const item = screen.getByRole("menuitem", { name: menuName });
    fireEvent.pointerDown(item);
    fireEvent.focusOut(item, { relatedTarget: null });
    if (item.isConnected) {
      fireEvent.click(item);
    }
  }

  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerMutatingAlertCommands();
    documentService.createUntitled();
    const parent = document.createElement("div");
    view = new EditorView({
      parent,
      state: EditorState.create({
        doc: "hello",
        selection: EditorSelection.single(5),
      }),
    });
    setActiveEditorView(view);
  });

  afterEach(() => {
    cleanup();
    clearActiveEditorView(view);
    view.destroy();
    resetCommandRegistryForTests();
    vi.restoreAllMocks();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  it.each(ALERT_INSERT_SPECS)(
    "expanded Insert Alert $kind inserts > [!$kind] under WebView focusout(null)",
    ({ kind, menuName }) => {
      renderToolbar();
      fireEvent.click(screen.getByRole("button", { name: /^Insert Alert$/i }));
      selectAlert(menuName);
      expect(view.state.doc.toString()).toBe(`hello\n\n> [!${kind}]\n> `);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    },
  );

  it("collapsed suite overflow inserts Caution alert markdown", () => {
    renderToolbar({ forceCollapsedGroups: ["suite"] });
    fireEvent.click(screen.getByRole("button", { name: /^Extra$/i }));
    selectAlert(/Insert Caution Alert/i);
    expect(view.state.doc.toString()).toBe("hello\n\n> [!CAUTION]\n> ");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Insert Alert$/i }),
    ).not.toBeInTheDocument();
  });
});

describe("computeFormatMenuTranslateX", () => {
  it("shifts left when the menu overflows the right viewport edge", () => {
    expect(computeFormatMenuTranslateX({ left: 900, right: 1100 }, 1000)).toBe(-108);
  });

  it("shifts right when the menu overflows the left viewport edge", () => {
    expect(computeFormatMenuTranslateX({ left: -20, right: 160 }, 1000)).toBe(28);
  });
});

const NATURAL_GROUP_WIDTHS: Readonly<Record<string, number>> = {
  emphasis: 80,
  headings: 140,
  lists: 90,
  insert: 70,
  blocks: 110,
  suite: 160,
};

function styleWith(
  base: CSSStyleDeclaration,
  overrides: Record<string, string>,
): CSSStyleDeclaration {
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (
        typeof prop === "string" &&
        Object.prototype.hasOwnProperty.call(overrides, prop)
      ) {
        return overrides[prop];
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

describe("FormattingToolbar overflow (ResizeObserver)", () => {
  let resizeCallbacks: ResizeObserverCallback[] = [];
  let observedNodes: Element[] = [];
  let OriginalResizeObserver: typeof ResizeObserver;

  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerFixtureCommands();
    documentService.createUntitled();
    resizeCallbacks = [];
    observedNodes = [];
    OriginalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallbacks.push(callback);
      }
      observe(target: Element): void {
        observedNodes.push(target);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
    vi.restoreAllMocks();
    globalThis.ResizeObserver = OriginalResizeObserver;
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  function renderOverflowToolbar(): void {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <FormattingToolbar />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  async function fireFormatResize(width: number): Promise<void> {
    const live =
      observedNodes.find(
        (node) =>
          node instanceof HTMLElement &&
          node.classList.contains("toolbar__format") &&
          !node.classList.contains("toolbar__format--measure") &&
          !node.classList.contains("toolbar__format-measure-host"),
      ) ?? observedNodes[0];
    const entry = {
      contentRect: {
        width,
        height: 32,
        top: 0,
        left: 0,
        bottom: 32,
        right: width,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      },
      target: live ?? document.createElement("div"),
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    } as unknown as ResizeObserverEntry;

    await act(async () => {
      for (const callback of resizeCallbacks) {
        callback([entry], {} as ResizeObserver);
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    });
  }

  function liveFormat(): HTMLElement {
    return screen.getByRole("group", { name: /Formatting/i });
  }

  describe("with natural widths stubbed", () => {
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
          const groupId = this.getAttribute("data-format-group");
          if (groupId && this.closest(".toolbar__format--measure")) {
            return NATURAL_GROUP_WIDTHS[groupId] ?? 0;
          }
          if (groupId) {
            return 32;
          }
          if (this.classList.contains("toolbar__format-button")) {
            return 28;
          }
          if (this.classList.contains("toolbar__format-separator")) {
            return 1;
          }
          return 0;
        },
      );

      const originalGcs = window.getComputedStyle.bind(window);
      vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
        const original = originalGcs(element);
        const classList = (element as HTMLElement).classList;
        if (
          classList.contains("toolbar__format") ||
          classList.contains("toolbar__format--measure")
        ) {
          return styleWith(original, { columnGap: "4px", gap: "4px" });
        }
        if (classList.contains("toolbar__format-group")) {
          return styleWith(original, { columnGap: "4px", gap: "4px" });
        }
        if (classList.contains("toolbar__format-separator")) {
          return styleWith(original, {
            marginLeft: "4px",
            marginRight: "4px",
          });
        }
        return original;
      });
    });

    it("observes the live .toolbar__format cluster, not the measure row", () => {
      renderOverflowToolbar();
      expect(observedNodes.length).toBeGreaterThan(0);
      const live = observedNodes[0];
      expect(live).toBeInstanceOf(HTMLElement);
      expect((live as HTMLElement).classList.contains("toolbar__format")).toBe(true);
      expect((live as HTMLElement).classList.contains("toolbar__format--measure")).toBe(
        false,
      );
      expect((live as HTMLElement).getAttribute("role")).toBe("group");
    });

    it("keeps the full primary toolkit when the container is wide", async () => {
      renderOverflowToolbar();
      await fireFormatResize(10_000);
      expect(within(liveFormat()).getAllByRole("button")).toHaveLength(24);
      expect(
        screen.queryByRole("button", { name: /^Extra$/i }),
      ).not.toBeInTheDocument();
    });

    it("collapses suite first, then keeps remaining primary actions", async () => {
      const registry = getCommandRegistry();
      const executeSpy = vi.spyOn(registry, "execute");
      renderOverflowToolbar();
      await fireFormatResize(600);

      await waitFor(() => {
        expect(screen.getByRole("button", { name: /^Extra$/i })).toBeInTheDocument();
      });
      expect(screen.queryByRole("button", { name: /Heading 1/i })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^Insert Alert$/i }),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^Extra$/i }));
      fireEvent.click(screen.getByRole("menuitem", { name: /Inline Math/i }));
      expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_INLINE_MATH);
    });

    it("wraps overflow triggers when every group is collapsed (W3)", async () => {
      renderOverflowToolbar();
      await fireFormatResize(200);
      await waitFor(() => {
        expect(liveFormat().classList.contains("toolbar__format--wrap")).toBe(true);
      });
      expect(screen.getByRole("button", { name: /^Emphasis$/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Headings$/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /^Extra$/i })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Heading 1/i }),
      ).not.toBeInTheDocument();
    });

    it("does not treat live collapsed widths as natural (W2)", async () => {
      renderOverflowToolbar();
      await fireFormatResize(200);
      await waitFor(() => {
        expect(liveFormat().classList.contains("toolbar__format--wrap")).toBe(true);
      });

      await fireFormatResize(400);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: /^Headings$/i })).toBeInTheDocument();
      });
      expect(within(liveFormat()).getAllByRole("button").length).toBeLessThan(24);
      expect(
        screen.queryByRole("button", { name: /Heading 1/i }),
      ).not.toBeInTheDocument();
    });

    it("keeps last good collapse when ResizeObserver reports width 0", async () => {
      renderOverflowToolbar();
      await fireFormatResize(200);
      await waitFor(() => {
        expect(liveFormat().classList.contains("toolbar__format--wrap")).toBe(true);
      });

      await fireFormatResize(0);
      expect(liveFormat().classList.contains("toolbar__format--wrap")).toBe(true);
      expect(screen.getByRole("button", { name: /^Extra$/i })).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Heading 1/i }),
      ).not.toBeInTheDocument();
    });

    it("does not collapse on initial width 0", async () => {
      renderOverflowToolbar();
      await fireFormatResize(0);
      expect(within(liveFormat()).getAllByRole("button")).toHaveLength(24);
      expect(liveFormat().classList.contains("toolbar__format--wrap")).toBe(false);
    });
  });

  it("keeps the full toolkit when group widths are still 0", async () => {
    renderOverflowToolbar();
    await fireFormatResize(200);
    expect(within(liveFormat()).getAllByRole("button")).toHaveLength(24);
    expect(screen.queryByRole("button", { name: /^Extra$/i })).not.toBeInTheDocument();
  });
});
