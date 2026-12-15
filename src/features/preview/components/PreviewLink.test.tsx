import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import { TauriInvokeError } from "../../../infrastructure/tauri/invoke";
import { PreviewLink } from "./PreviewLink";
import type { PreviewContextValue } from "../preview-context";

vi.mock("../../../infrastructure/tauri/link-adapter", () => ({
  openExternalUrl: vi.fn(),
  openAuthorizedPath: vi.fn(),
}));

import {
  openAuthorizedPath,
  openExternalUrl,
} from "../../../infrastructure/tauri/link-adapter";

const previewContext: PreviewContextValue = {
  documentId: "doc-1",
  documentPath: "/workspace/docs/note.md",
  markdown: "# Title",
  remoteImagePolicy: "ask",
  remoteImageAllowlistRevision: 0,
  onOpenMarkdown: vi.fn(),
  onNavigateAnchor: vi.fn(),
};

describe("PreviewLink", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it.each(["docs/example.md#section", "../assets/doc.pdf"])(
    "keeps %s neutral and inert without a document path",
    async (href) => {
      await initI18n("en");
      const onClick = vi.fn();
      render(
        <I18nextProvider i18n={i18n}>
          <PreviewLink
            href={href}
            title="decoy title"
            previewContext={{ ...previewContext, documentPath: null }}
            onClick={onClick}
          >
            example
          </PreviewLink>
        </I18nextProvider>,
      );
      const label = screen.getByText("example");
      expect(label).not.toHaveClass("preview-link--blocked");
      expect(label).not.toHaveAttribute("href");
      expect(label).toHaveAttribute("title", i18n.t("shell.diagnostics.fix.scope"));
      await userEvent.setup().click(label);
      expect(onClick).not.toHaveBeenCalled();
      expect(openAuthorizedPath).not.toHaveBeenCalled();
      expect(previewContext.onOpenMarkdown).not.toHaveBeenCalled();
    },
  );

  it.each(["javascript:alert(1)", "custom:path", "//example.org", "/file.md"])(
    "retains the blocked warning for %s without a document path",
    async (href) => {
      await initI18n("en");
      render(
        <I18nextProvider i18n={i18n}>
          <PreviewLink
            href={href}
            previewContext={{ ...previewContext, documentPath: null }}
          >
            blocked
          </PreviewLink>
        </I18nextProvider>,
      );
      expect(screen.getByText("blocked")).toHaveClass("preview-link--blocked");
      expect(screen.getByText("blocked")).not.toHaveAttribute("href");
    },
  );

  it("toasts messageKey when openExternalUrl rejects", async () => {
    const user = userEvent.setup();
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    vi.mocked(openExternalUrl).mockRejectedValue(
      new TauriInvokeError({
        code: "INVALID_PATH",
        messageKey: "errors.invalidPath",
        retryable: false,
      }),
    );

    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="https://example.com" previewContext={previewContext}>
          link
        </PreviewLink>
      </I18nextProvider>,
    );

    await user.click(screen.getByRole("link", { name: "link" }));

    await vi.waitFor(() => {
      expect(events).toEqual(["The path is not valid."]);
    });
    window.removeEventListener("workspace-error", listener);
  });

  it("opens relative-asset via absolute path IPC", async () => {
    const user = userEvent.setup();
    vi.mocked(openAuthorizedPath).mockResolvedValue(undefined);

    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="../assets/doc.pdf" previewContext={previewContext}>
          pdf
        </PreviewLink>
      </I18nextProvider>,
    );

    await user.click(screen.getByRole("link", { name: "pdf" }));

    await vi.waitFor(() => {
      expect(openAuthorizedPath).toHaveBeenCalledWith("/workspace/assets/doc.pdf");
    });
  });

  it("scrolls to getElementById when resolveAnchorLine is null (footnotes)", async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    const target = document.createElement("li");
    target.id = "user-content-fn-1";
    target.scrollIntoView = scrollIntoView;
    document.body.appendChild(target);

    const onNavigateAnchor = vi.fn();
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink
          href="#user-content-fn-1"
          previewContext={{
            ...previewContext,
            markdown: "See note[^1].\n\n[^1]: body\n",
            onNavigateAnchor,
          }}
        >
          ref
        </PreviewLink>
      </I18nextProvider>,
    );

    await user.click(screen.getByRole("link", { name: "ref" }));

    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    expect(onNavigateAnchor).toHaveBeenCalledWith("user-content-fn-1", null);
    target.remove();
  });

  it("sets title to classified https URL", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="https://example.com/path" previewContext={previewContext}>
          link
        </PreviewLink>
      </I18nextProvider>,
    );

    expect(screen.getByRole("link", { name: "link" })).toHaveAttribute(
      "title",
      "https://example.com/path",
    );
  });

  it("sets title to resolved path for relative links when documentPath is present", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="../guide.md" previewContext={previewContext}>
          rel
        </PreviewLink>
      </I18nextProvider>,
    );

    expect(screen.getByRole("link", { name: "rel" })).toHaveAttribute(
      "title",
      "/workspace/guide.md",
    );
  });

  it("sets title to hash for anchor links", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="#section-2" previewContext={previewContext}>
          jump
        </PreviewLink>
      </I18nextProvider>,
    );

    expect(screen.getByRole("link", { name: "jump" })).toHaveAttribute(
      "title",
      "#section-2",
    );
  });

  it("keeps blocked i18n title and does not render navigable javascript: href", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink href="javascript:alert(1)" previewContext={previewContext}>
          bad
        </PreviewLink>
      </I18nextProvider>,
    );

    expect(screen.queryByRole("link")).toBeNull();
    const blocked = screen.getByText("bad");
    expect(blocked.tagName).toBe("SPAN");
    expect(blocked).toHaveAttribute("title", "Blocked link");
    expect(blocked).not.toHaveAttribute("href");
    expect(document.body.innerHTML).not.toMatch(/javascript:/i);
  });

  it("does not let author title override classified URL tooltip", async () => {
    await initI18n("en");
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewLink
          href="https://example.com"
          title="decoy author title"
          previewContext={previewContext}
        >
          link
        </PreviewLink>
      </I18nextProvider>,
    );

    expect(screen.getByRole("link", { name: "link" })).toHaveAttribute(
      "title",
      "https://example.com",
    );
    expect(screen.getByRole("link", { name: "link" })).not.toHaveAttribute(
      "title",
      "decoy author title",
    );
  });
});
