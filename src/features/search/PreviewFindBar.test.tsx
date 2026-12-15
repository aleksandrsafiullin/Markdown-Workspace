import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { PreviewFindBar } from "./PreviewFindBar";

const originalRects = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getClientRects",
);
const originalBounds = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);

beforeEach(async () => {
  await initI18n("en");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(20, 50, 50, 16),
  });
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect(20, 50, 50, 16)],
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 400, 200),
  );
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const [key, original] of [
    ["getClientRects", originalRects],
    ["getBoundingClientRect", originalBounds],
  ] as const) {
    if (original) Object.defineProperty(Range.prototype, key, original);
    else Reflect.deleteProperty(Range.prototype, key);
  }
});

function mount(initialQuery = "", html = "<p>Alpha <strong>alpha</strong> ALPHA</p>") {
  const scrollRoot = document.createElement("section");
  scrollRoot.innerHTML = `<article class="preview-document__body">${html}</article>`;
  scrollRoot.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
  Object.defineProperty(scrollRoot, "clientHeight", { value: 200 });
  document.body.append(scrollRoot);
  const onClose = vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <PreviewFindBar
        scrollRoot={scrollRoot}
        initialQuery={initialQuery}
        focusRequest={0}
        onClose={onClose}
      />
    </I18nextProvider>,
  );
  return { ...result, onClose, scrollRoot };
}

describe("PreviewFindBar", () => {
  it("focuses and selects the query before paint on open and repeated Find", () => {
    const preview = document.createElement("section");
    preview.tabIndex = -1;
    document.body.append(preview);
    const observed: (number | null)[][] = [];
    function FindHost({ request }: { request: number }) {
      useLayoutEffect(() => {
        const input = document.activeElement;
        observed.push(
          input instanceof HTMLInputElement
            ? [input.selectionStart, input.selectionEnd]
            : [],
        );
      }, [request]);
      return (
        <I18nextProvider i18n={i18n}>
          <PreviewFindBar
            scrollRoot={preview}
            initialQuery="alpha"
            focusRequest={request}
            onClose={vi.fn()}
          />
        </I18nextProvider>
      );
    }
    preview.focus();
    const { rerender } = render(<FindHost request={0} />);
    expect(observed).toEqual([[0, 5]]);
    preview.focus();
    rerender(<FindHost request={1} />);
    expect(observed).toEqual([
      [0, 5],
      [0, 5],
    ]);
  });

  it("focuses Find, highlights without modifying content, and wraps both directions", async () => {
    const { scrollRoot, onClose, unmount } = mount();
    const body = scrollRoot.querySelector("article")!;
    const original = body.innerHTML;
    const input = screen.getByRole("textbox", { name: "Find in document" });
    expect(input).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Enter text to find");
    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 / 3"));
    expect(scrollRoot.querySelectorAll(".document-find__match")).toHaveLength(3);
    expect(body.innerHTML).toBe(original);
    expect(body.querySelector(".document-find__highlights")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("3 / 3");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Next match (Enter)" }));
    expect(screen.getByRole("status")).toHaveTextContent("2 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Match case" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 / 1");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    expect(scrollRoot.querySelector(".document-find__highlights")).toBeNull();
    expect(body.innerHTML).toBe(original);
  });

  it("updates matches when asynchronous preview/code text is replaced", async () => {
    const { scrollRoot } = mount("beta");
    expect(screen.getByRole("status")).toHaveTextContent("No results");
    scrollRoot.querySelector("article")!.innerHTML =
      "<pre><code>beta beta</code></pre>";
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 / 2"));
    await waitFor(() =>
      expect(scrollRoot.querySelectorAll(".document-find__match")).toHaveLength(2),
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    expect(screen.getByRole("status")).toHaveTextContent("Enter text to find");
    expect(scrollRoot.querySelectorAll(".document-find__match")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Next match (Enter)" })).toBeDisabled();
  });

  it("reports the result limit explicitly", () => {
    mount("x", `<p>${"x ".repeat(1001)}</p>`);
    expect(screen.getByRole("status")).toHaveTextContent("1 / 1000+");
    expect(screen.getByRole("status")).toHaveTextContent("first 1000 matches");
  });

  it("refreshes passive changes without moving the reading/editing viewport", async () => {
    const { scrollRoot } = mount("alpha");
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3");
    scrollRoot.scrollTop = 123;
    scrollRoot.querySelector("article")!.append(document.createTextNode(" alpha"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 / 4"));
    expect(scrollRoot.scrollTop).toBe(123);
  });

  it("scrolls to the new query after navigating a previous query", () => {
    const { scrollRoot } = mount("alpha", "<p>alpha alpha beta</p>");
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: function (this: Range) {
        return new DOMRect(20, this.startOffset * 100, 50, 16);
      },
    });
    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("2 / 2");
    scrollRoot.scrollTop = 0;
    fireEvent.change(input, { target: { value: "beta" } });
    expect(screen.getByRole("status")).toHaveTextContent("1 / 1");
    expect(scrollRoot.scrollTop).toBe(1200 - (200 - 16) / 2);
  });

  it("reveals results inside collapsed details without rewriting content", () => {
    const { scrollRoot } = mount(
      "inside",
      "<details><summary>More</summary><p>inside</p></details>",
    );
    expect(scrollRoot.querySelector("details")).toHaveAttribute("open");
    expect(scrollRoot.querySelector("p")?.textContent).toBe("inside");
  });

  it("localizes Find and its empty-result state in Russian", async () => {
    await initI18n("ru");
    mount("нет");
    expect(screen.getByRole("textbox", { name: "Найти в документе" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Ничего не найдено");
    expect(
      screen.getByRole("button", { name: "Учитывать регистр" }),
    ).toBeInTheDocument();
  });
});
