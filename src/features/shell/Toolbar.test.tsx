import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  resetCommandRegistryForTests,
} from "../../application/commands/command-registry";
import { documentService } from "../../application/documents/document-store";
import {
  getUnsavedHighlightEnabled,
  resetUnsavedHighlightUiStoreForTests,
  toggleUnsavedHighlightEnabled,
} from "../../application/editor/unsaved-highlight-ui-store";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { Toolbar } from "./Toolbar";

const FORMAT_FIXTURE_IDS = [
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
] as const;

describe("Toolbar command registry", () => {
  beforeEach(async () => {
    await initI18n("en");
    resetCommandRegistryForTests();
    resetUnsavedHighlightUiStoreForTests();
    const registry = getCommandRegistry();
    for (const id of FORMAT_FIXTURE_IDS) {
      registry.register({
        id,
        label: id,
        category: "format",
        shortcuts: id === COMMAND_IDS.FORMAT_BOLD ? ["Mod+Shift+B"] : [],
        enabled: true,
        handler: vi.fn(),
      });
    }
    registry.register({
      id: COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
      label: "Show unsaved changes",
      category: "view",
      shortcuts: [],
      enabled: true,
      handler: () => {
        toggleUnsavedHighlightEnabled();
      },
    });
    registry.register({
      id: COMMAND_IDS.EDIT_UNDO,
      label: "Undo",
      category: "edit",
      shortcuts: ["Mod+Z"],
      enabled: true,
      handler: vi.fn(),
    });
    registry.register({
      id: COMMAND_IDS.EDIT_REDO,
      label: "Redo",
      category: "edit",
      shortcuts: ["Mod+Shift+Z"],
      enabled: true,
      handler: vi.fn(),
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

  it("toggles only the preview gutter via the shared command", async () => {
    const handler = vi.fn();
    getCommandRegistry().register({
      id: COMMAND_IDS.PREVIEW_TOGGLE_LINE_NUMBERS,
      label: "Preview line numbers",
      category: "view",
      shortcuts: [],
      enabled: true,
      handler,
    });
    const tree = (lineNumbers: boolean) => (
      <AppProviders
        key={String(lineNumbers)}
        initialSettings={{
          ...DEFAULT_APP_SETTINGS_V1,
          preview: { ...DEFAULT_APP_SETTINGS_V1.preview, lineNumbers },
        }}
      >
        <Toolbar />
      </AppProviders>
    );
    const { rerender } = render(tree(false));
    const button = () => screen.getByRole("button", { name: "Preview line numbers" });
    expect(button()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button());
    expect(handler).toHaveBeenCalledOnce();
    rerender(tree(true));
    expect(button()).toHaveAttribute("aria-pressed", "true");
  });

  it("does not render New/Open/Save file actions", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Toolbar" });
    expect(
      within(toolbar).queryByRole("button", { name: /^New$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Open$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Save$/i }),
    ).not.toBeInTheDocument();
  });

  it("renders undo/redo history cluster left of formatting toolkit", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Toolbar" });
    const history = within(toolbar).getByRole("group", { name: "History" });
    const formatting = within(toolbar).getByRole("group", { name: "Formatting" });
    expect(
      history.compareDocumentPosition(formatting) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(history).getByRole("button", { name: /^Undo/i })).not.toBeDisabled();
    expect(within(history).getByRole("button", { name: /^Redo/i })).not.toBeDisabled();
  });

  it("routes undo/redo clicks through registry.execute", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Undo/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.EDIT_UNDO);
    fireEvent.click(screen.getByRole("button", { name: /^Redo/i }));
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.EDIT_REDO);
  });

  it("disables undo/redo from registry.isEnabled", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(COMMAND_IDS.EDIT_UNDO, "Nothing to undo");
    registry.setDisabled(COMMAND_IDS.EDIT_REDO, "Nothing to redo");

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    expect(screen.getByRole("button", { name: /^Undo/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Redo/i })).toBeDisabled();
  });

  it("renders formatting toolkit without pane visibility control", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Toolbar" });
    expect(
      within(toolbar).getByRole("group", { name: "Formatting" }),
    ).toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("group", { name: /pane visibility/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Read$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Split$/i }),
    ).not.toBeInTheDocument();
    expect(
      within(toolbar).queryByRole("button", { name: /^Edit$/i }),
    ).not.toBeInTheDocument();
  });

  it("routes format button clicks through registry.execute", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const bold = screen.getByRole("button", { name: /Bold/i });
    expect(bold).not.toBeDisabled();
    expect(bold).toHaveAttribute("aria-label", expect.stringContaining("Ctrl+Shift+B"));
    fireEvent.click(bold);
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.FORMAT_BOLD);
  });

  it("disables format buttons from registry.isEnabled (W6 Read-mode gate)", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(
      COMMAND_IDS.FORMAT_BOLD,
      "Switch to Edit or Split mode to format",
    );
    registry.setDisabled(
      COMMAND_IDS.FORMAT_LINK,
      "Switch to Edit or Split mode to format",
    );

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    expect(screen.getByRole("button", { name: /Bold/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Insert Link/i })).toBeDisabled();
  });

  it("omits shortcut from tooltip when format command is palette-only", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const code = screen.getByRole("button", { name: /^Inline Code$/i });
    expect(code).toHaveAttribute("aria-label", "Inline Code");
    expect(code.getAttribute("aria-label")).not.toMatch(/Mod\+/);
  });

  it("toggles Show unsaved changes with aria-pressed and registry.execute", () => {
    const registry = getCommandRegistry();
    const executeSpy = vi.spyOn(registry, "execute");

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Toolbar" });
    const toggle = within(toolbar).getByRole("button", {
      name: /Show unsaved changes/i,
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).not.toBeDisabled();
    expect(getUnsavedHighlightEnabled()).toBe(false);
    const outline = toggle.querySelector('[data-icon="file-pen"]');
    expect(outline).not.toBeNull();
    expect(outline).toHaveAttribute("width", "20");
    expect(outline).toHaveAttribute("height", "20");
    expect(toggle.querySelector('[data-icon="file-pen-line"]')).toBeNull();

    fireEvent.click(toggle);
    expect(executeSpy).toHaveBeenCalledWith(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(getUnsavedHighlightEnabled()).toBe(true);
    expect(toggle.querySelector('[data-icon="file-pen-line"]')).not.toBeNull();
    expect(toggle.querySelector('[data-icon="file-pen"]')).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(getUnsavedHighlightEnabled()).toBe(false);
    expect(toggle.querySelector('[data-icon="file-pen"]')).not.toBeNull();
  });

  it("disables Show unsaved changes when registry reports disabled", () => {
    const registry = getCommandRegistry();
    registry.setDisabled(
      COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT,
      "Show the source pane to use Find",
    );

    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <Toolbar />
        </AppProviders>
      </I18nextProvider>,
    );

    expect(
      screen.getByRole("button", { name: /Show unsaved changes/i }),
    ).toBeDisabled();
  });
});
