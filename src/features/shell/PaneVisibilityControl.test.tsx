import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { PaneVisibilityControl } from "./PaneVisibilityControl";

describe("PaneVisibilityControl", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("renders leading/trailing toggles with pressed state", () => {
    const onToggleLeft = vi.fn();
    const onToggleRight = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <PaneVisibilityControl
          editorVisible
          previewVisible
          paneOrder="editor-preview"
          onToggleLeft={onToggleLeft}
          onToggleRight={onToggleRight}
        />
      </I18nextProvider>,
    );

    const group = screen.getByRole("group", { name: /pane visibility/i });
    expect(group).toBeInTheDocument();
    const editor = screen.getByRole("button", { name: /source pane/i });
    const preview = screen.getByRole("button", { name: /preview pane/i });
    expect(editor).toHaveAttribute("aria-pressed", "true");
    expect(preview).toHaveAttribute("aria-pressed", "true");
    expect(editor).not.toBeDisabled();
    expect(preview).not.toBeDisabled();
    expect(editor.querySelector('[data-icon="inset-leading-half"]')).not.toBeNull();
    expect(preview.querySelector('[data-icon="inset-trailing-half"]')).not.toBeNull();

    fireEvent.click(editor);
    expect(onToggleLeft).toHaveBeenCalledOnce();
    fireEvent.click(preview);
    expect(onToggleRight).toHaveBeenCalledOnce();
  });

  it("locks the sole visible pane toggle (pressed + disabled)", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PaneVisibilityControl
          editorVisible={false}
          previewVisible
          paneOrder="editor-preview"
          onToggleLeft={vi.fn()}
          onToggleRight={vi.fn()}
        />
      </I18nextProvider>,
    );

    const editor = screen.getByRole("button", { name: /source pane/i });
    const preview = screen.getByRole("button", {
      name: /at least one pane must stay visible/i,
    });
    expect(editor).toHaveAttribute("aria-pressed", "false");
    expect(editor).not.toBeDisabled();
    expect(preview).toHaveAttribute("aria-pressed", "true");
    expect(preview).toBeDisabled();
    expect(editor.querySelector('[data-icon="inset-left-third"]')).not.toBeNull();
    expect(preview.querySelector('[data-icon="inset-trailing-half"]')).not.toBeNull();
  });

  it("uses right-third icon when trailing pane is hidden", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PaneVisibilityControl
          editorVisible
          previewVisible={false}
          paneOrder="editor-preview"
          onToggleLeft={vi.fn()}
          onToggleRight={vi.fn()}
        />
      </I18nextProvider>,
    );

    const editor = screen.getByRole("button", {
      name: /at least one pane must stay visible/i,
    });
    const preview = screen.getByRole("button", { name: /preview pane/i });
    expect(editor.querySelector('[data-icon="inset-leading-half"]')).not.toBeNull();
    expect(preview.querySelector('[data-icon="inset-right-third"]')).not.toBeNull();
  });

  it("maps leading/trailing to roles after paneOrder swap", () => {
    const onToggleLeft = vi.fn();
    const onToggleRight = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <PaneVisibilityControl
          editorVisible
          previewVisible={false}
          paneOrder="preview-editor"
          onToggleLeft={onToggleLeft}
          onToggleRight={onToggleRight}
        />
      </I18nextProvider>,
    );

    // Left = preview (off), right = editor (sole visible → locked)
    const preview = screen.getByRole("button", { name: /preview pane/i });
    const editor = screen.getByRole("button", {
      name: /at least one pane must stay visible/i,
    });
    expect(preview).toHaveAttribute("aria-pressed", "false");
    expect(editor).toHaveAttribute("aria-pressed", "true");
    expect(editor).toBeDisabled();
    expect(preview.querySelector('[data-icon="inset-left-third"]')).not.toBeNull();
    expect(editor.querySelector('[data-icon="inset-trailing-half"]')).not.toBeNull();

    fireEvent.click(preview);
    expect(onToggleLeft).toHaveBeenCalledOnce();
  });
});
