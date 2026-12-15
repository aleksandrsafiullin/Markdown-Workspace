import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS, type CommandId } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { documentService } from "../../application/documents/document-store";
import {
  resetUnsavedHighlightUiStoreForTests,
  toggleUnsavedHighlightEnabled,
} from "../../application/editor/unsaved-highlight-ui-store";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { FormattingToolbar } from "../shell/FormattingToolbar";
import { Toolbar } from "../shell/Toolbar";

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

function registerFormatCommands(enabled: boolean): void {
  const registry = getCommandRegistry();
  for (const id of FORMAT_IDS) {
    registry.register({
      id,
      label: id,
      category: "format",
      shortcuts: id === COMMAND_IDS.FORMAT_BOLD ? ["Mod+Shift+B"] : [],
      enabled,
      handler: vi.fn(),
    });
  }
}

describe("Formatting toolbar a11y (W5)", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerFormatCommands(true);
    documentService.createUntitled();
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  function renderToolkit() {
    return render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <FormattingToolbar />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  it("exposes accessible names for primary toolkit controls", () => {
    renderToolkit();
    const group = screen.getByRole("group", { name: /Formatting/i });
    expect(within(group).getByRole("button", { name: /Bold/i })).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Bold"),
    );
    expect(
      within(group).getByRole("button", { name: /Heading 3/i }),
    ).toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Blockquote/i }),
    ).toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: /More formatting/i }),
    ).not.toBeInTheDocument();
  });

  it("disables toolkit controls when registry reports disabled", () => {
    const registry = getCommandRegistry();
    for (const id of FORMAT_IDS) {
      registry.setDisabled(id, "Switch to Edit or Split mode to format");
    }
    renderToolkit();
    expect(screen.getByRole("button", { name: /Bold/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Heading 1/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Heading 3/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Blockquote/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Insert Alert$/i })).toBeDisabled();
  });

  it("surfaces H1–H3 and block actions as primary buttons", () => {
    renderToolkit();
    const group = screen.getByRole("group", { name: /Formatting/i });
    expect(
      within(group).getByRole("button", { name: /Heading 1/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Heading 2/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Heading 3/i }),
    ).toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: /Heading 5/i }),
    ).not.toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: /Heading 6/i }),
    ).not.toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Blockquote/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Insert Table/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Inline Math/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Display Math/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Mermaid Diagram/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Insert Footnote/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Insert Details/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Superscript/i }),
    ).toBeInTheDocument();
    expect(
      within(group).getByRole("button", { name: /Subscript/i }),
    ).toBeInTheDocument();

    const alertTrigger = within(group).getByRole("button", {
      name: /^Insert Alert$/i,
    });
    expect(alertTrigger).toHaveAttribute("aria-haspopup", "menu");
    expect(alertTrigger).toHaveAttribute("aria-label", "Insert Alert");

    fireEvent.click(alertTrigger);
    const menu = screen.getByRole("menu", { name: /^Insert Alert$/i });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(5);
    expect(
      within(menu).getByRole("menuitem", { name: /Insert Tip Alert/i }),
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    const bold = within(group).getByRole("button", { name: /Bold/i });
    fireEvent.focus(bold);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Bold/);
  });

  it("keeps keyboard focus cycling and click activation on alert menuitems", () => {
    renderToolkit();
    const alertTrigger = screen.getByRole("button", { name: /^Insert Alert$/i });
    fireEvent.click(alertTrigger);

    const menu = screen.getByRole("menu", { name: /^Insert Alert$/i });
    const items = within(menu).getAllByRole("menuitem");
    items[0].focus();
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.click(items[1]);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("Formatting toolbar a11y collapsed overflow (TBADAPT-03)", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    registerFormatCommands(true);
    documentService.createUntitled();
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  function renderCollapsed(forceCollapsedGroups: readonly string[]) {
    return render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <FormattingToolbar forceCollapsedGroups={forceCollapsedGroups} />
        </AppProviders>
      </I18nextProvider>,
    );
  }

  it("opens headings overflow from the trigger click and restores focus on Escape", async () => {
    renderCollapsed(["headings"]);
    const trigger = screen.getByRole("button", { name: /^Headings$/i });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAccessibleName("Headings");

    fireEvent.click(trigger);
    const menu = screen.getByRole("menu", { name: /^Headings$/i });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    expect(
      within(menu).queryByRole("menuitem", { name: /Heading 4/i }),
    ).not.toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Heading 1/i }),
    ).toHaveAccessibleName(/Heading 1/i);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("exposes accessible names on suite overflow trigger and menuitems", () => {
    renderCollapsed(["suite"]);
    const trigger = screen.getByRole("button", { name: /^Extra$/i });
    expect(trigger).toHaveAccessibleName("Extra");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");

    fireEvent.click(trigger);
    const menu = screen.getByRole("menu", { name: /^Extra$/i });
    expect(
      within(menu).getByRole("menuitem", { name: /Inline Math/i }),
    ).toBeInTheDocument();
    expect(
      within(menu).getByRole("menuitem", { name: /Insert Note Alert/i }),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("Show unsaved changes toolbar toggle a11y (UCHG-03)", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    resetUnsavedHighlightUiStoreForTests();
    registerFormatCommands(true);
    getCommandRegistry().register({
      id: COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
      label: "Show unsaved changes",
      category: "view",
      shortcuts: [],
      enabled: true,
      handler: () => {
        toggleUnsavedHighlightEnabled();
      },
    });
    documentService.createUntitled();
  });

  afterEach(() => {
    cleanup();
    resetCommandRegistryForTests();
    resetUnsavedHighlightUiStoreForTests();
    const active = documentService.getActiveDocument();
    if (active) {
      documentService.closeDocument(active.id);
    }
  });

  it("exposes focusable pressed toggle after the formatting toolkit", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const toolbar = screen.getByRole("toolbar", { name: /Toolbar/i });
    const toggle = within(toolbar).getByRole("button", {
      name: /Show unsaved changes/i,
    });
    expect(toggle).toHaveAttribute("aria-label", "Show unsaved changes");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toBeDisabled();

    fireEvent.focus(toggle);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/Show unsaved changes/i);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });
});
