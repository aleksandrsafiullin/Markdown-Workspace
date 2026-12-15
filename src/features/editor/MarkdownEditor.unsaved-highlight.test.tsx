import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { EditorView } from "@codemirror/view";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProviders } from "../../app/providers/AppProviders";
import { UNSAVED_DIFF_MAX_LINES } from "../../domain/document/unsaved-line-diff";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { MarkdownEditor, UNSAVED_HIGHLIGHT_DEBOUNCE_MS } from "./MarkdownEditor";

type HostProps = {
  readonly value: string;
  readonly baseText: string;
  readonly showUnsavedHighlight: boolean;
  readonly isDirty: boolean;
};

function EditorHarness({
  value,
  baseText,
  showUnsavedHighlight,
  isDirty,
  onViewReady,
}: HostProps & { readonly onViewReady: (view: EditorView) => void }) {
  return (
    <I18nextProvider i18n={i18n}>
      <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
        <MarkdownEditor
          documentId="doc-uchg-04"
          value={value}
          baseText={baseText}
          showUnsavedHighlight={showUnsavedHighlight}
          isDirty={isDirty}
          isReadOnly={false}
          onChange={vi.fn()}
          onViewReady={onViewReady}
        />
      </AppProviders>
    </I18nextProvider>
  );
}

describe("MarkdownEditor unsaved highlight host (UCHG-04)", () => {
  let view: EditorView | null = null;

  beforeEach(async () => {
    await initI18n("en");
    view = null;
  });

  afterEach(() => {
    cleanup();
    view = null;
    vi.useRealTimers();
  });

  async function waitForView(): Promise<EditorView> {
    await waitFor(() => {
      expect(view).not.toBeNull();
    });
    return view!;
  }

  function host(): HTMLElement {
    return screen.getByTestId("markdown-editor");
  }

  it("updates search labels in place without losing selection or source", async () => {
    render(
      <EditorHarness
        value="sample"
        baseText="sample"
        showUnsavedHighlight={false}
        isDirty={false}
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    const editor = await waitForView();
    editor.dispatch({ selection: { anchor: 0, head: 3 } });
    await act(async () => {
      await initI18n("ar");
    });
    expect(editor.state.phrase("Find")).toBe(i18n.t("editor.search.find"));
    expect(editor.state.doc.toString()).toBe("sample");
    expect(editor.state.selection.main.to).toBe(3);
    await act(async () => {
      await initI18n("en");
    });
    expect(editor.state.phrase("Find")).toBe("Find");
  });

  it("debounces CM doc-change recompute by 120ms when toggle ON + dirty", async () => {
    render(
      <EditorHarness
        value={"keep\n"}
        baseText={"keep\n"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    const cm = await waitForView();

    vi.useFakeTimers();

    act(() => {
      cm.dispatch({
        changes: { from: cm.state.doc.length, insert: "added\n" },
      });
    });

    expect(host().querySelector(".cm-unsaved-add")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(UNSAVED_HIGHLIGHT_DEBOUNCE_MS - 1);
    });
    expect(host().querySelector(".cm-unsaved-add")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(host().querySelector(".cm-unsaved-add")).not.toBeNull();
  });

  it("flushes immediately on toggle ON and clears immediately on toggle OFF", async () => {
    const { rerender } = render(
      <EditorHarness
        value={"base\nadded"}
        baseText={"base"}
        showUnsavedHighlight={false}
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();
    expect(host().querySelector(".cm-unsaved-add")).toBeNull();

    rerender(
      <EditorHarness
        value={"base\nadded"}
        baseText={"base"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).not.toBeNull();
    });

    rerender(
      <EditorHarness
        value={"base\nadded"}
        baseText={"base"}
        showUnsavedHighlight={false}
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).toBeNull();
    });
  });

  it("clears immediately when !isDirty even if toggle remains ON (W7)", async () => {
    const { rerender } = render(
      <EditorHarness
        value={"base\nadded"}
        baseText={"base"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();
    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).not.toBeNull();
    });

    rerender(
      <EditorHarness
        value={"base\nadded"}
        baseText={"base\nadded"}
        showUnsavedHighlight
        isDirty={false}
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).toBeNull();
    });
  });

  it("CR-only dirty yields no chrome while isDirty may remain true (W7)", async () => {
    render(
      <EditorHarness
        value={"same\r\nline"}
        baseText={"same\nline"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).toBeNull();
      expect(host().querySelector(".cm-unsaved-del")).toBeNull();
    });
  });

  it("refreshes from baseText change without remounting editor view", async () => {
    const { rerender } = render(
      <EditorHarness
        value={"old\nnew"}
        baseText={"old"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    const first = await waitForView();
    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).not.toBeNull();
    });

    rerender(
      <EditorHarness
        value={"old\nnew"}
        baseText={"old\nnew"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );

    expect(view).toBe(first);
    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).toBeNull();
    });
  });

  it("truncated model: empty markers + non-blocking truncated indicator", async () => {
    // Oversized baseline only — CM doc stays small so the host stays fast.
    const huge = Array.from(
      { length: UNSAVED_DIFF_MAX_LINES + 1 },
      (_, i) => `L${i}`,
    ).join("\n");
    render(
      <EditorHarness
        value={"small"}
        baseText={huge}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add")).toBeNull();
      expect(host()).toHaveAttribute("data-unsaved-highlight-truncated", "true");
      expect(host()).toHaveAttribute(
        "title",
        i18n.t("shell.statusBar.unsavedHighlightTruncated"),
      );
    });
  });

  it("shows delete gutter markers for removed baseline lines", async () => {
    render(
      <EditorHarness
        value={"keep\nafter"}
        baseText={"keep\nremoved\nafter"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();

    await waitFor(() => {
      const del = host().querySelector(".cm-unsaved-del") as HTMLElement | null;
      expect(del).not.toBeNull();
      expect(del?.dataset.unsavedDeleteCount).toBe("1");
      expect(host().querySelector(".cm-unsaved-del-block")?.textContent).toContain(
        "removed",
      );
    });
  });

  it("append-at-EOL highlights only the suffix mark, not the whole line", async () => {
    render(
      <EditorHarness
        value={"hello!"}
        baseText={"hello"}
        showUnsavedHighlight
        isDirty
        onViewReady={(ready) => {
          view = ready;
        }}
      />,
    );
    await waitForView();

    await waitFor(() => {
      expect(host().querySelector(".cm-unsaved-add-mark")?.textContent).toBe("!");
      expect(host().querySelector(".cm-line.cm-unsaved-add")).toBeNull();
    });
  });
});
