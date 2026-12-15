import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentService } from "../../application/documents/document-store";
import { AppProviders } from "../../app/providers/AppProviders";
import { DEFAULT_APP_SETTINGS_V1 } from "../../domain/settings/app-settings-v1";
import { initI18n, i18n } from "../../infrastructure/localization/init-i18n";
import { ContentRegion } from "./ContentRegion";

vi.mock("../editor/MarkdownEditor", () => ({
  MarkdownEditor: ({
    hidden,
    documentId,
  }: {
    readonly hidden?: boolean;
    readonly documentId: string;
  }) => (
    <div data-testid="mock-editor" data-document-id={documentId} hidden={hidden}>
      editor
    </div>
  ),
}));

vi.mock("../preview/PreviewPane", () => ({
  PreviewPane: ({
    enabled,
    documentId,
  }: {
    readonly enabled: boolean;
    readonly documentId: string;
  }) => (
    <section
      data-testid="mock-preview"
      data-document-id={documentId}
      data-enabled={String(enabled)}
      hidden={!enabled}
    >
      preview
    </section>
  ),
}));

function fileWithOptionalPath(name: string, content: string, path?: string): File {
  const file = new File([content], name, { type: "text/markdown" });
  if (path !== undefined) {
    Object.defineProperty(file, "path", { value: path });
  }
  return file;
}

function dropOnContent(files: File[]): void {
  const region = screen.getByRole("main");
  fireEvent.drop(region, {
    dataTransfer: { files },
  });
}

describe("ContentRegion drop", () => {
  beforeEach(async () => {
    await initI18n("en");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    for (const doc of documentService.getCollection().documents) {
      documentService.closeDocument(doc.id);
    }
  });

  async function renderReady(): Promise<{
    openFromBrowserFiles: ReturnType<typeof vi.spyOn>;
  }> {
    const openFromBrowserFiles = vi
      .spyOn(documentService, "openFromBrowserFiles")
      .mockResolvedValue(undefined);

    documentService.createUntitled();
    render(
      <I18nextProvider i18n={i18n}>
        <AppProviders initialSettings={DEFAULT_APP_SETTINGS_V1}>
          <ContentRegion />
        </AppProviders>
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("mock-editor")).toBeInTheDocument();
    });
    return { openFromBrowserFiles };
  }

  it("ignores renderer File.path and opens browser file contents", async () => {
    const { openFromBrowserFiles } = await renderReady();

    dropOnContent([
      fileWithOptionalPath("note.md", "# hi", "/Users/me/note.md"),
      fileWithOptionalPath("other.mdown", "x", "/Users/me/other.mdown"),
    ]);

    expect(openFromBrowserFiles).toHaveBeenCalledTimes(1);
    expect(openFromBrowserFiles.mock.calls[0]![0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "note.md" }),
        expect.objectContaining({ name: "other.mdown" }),
      ]),
    );
  });

  it("routes browser File drops without path through openFromBrowserFiles", async () => {
    const { openFromBrowserFiles } = await renderReady();

    const md = fileWithOptionalPath("a.md", "a");
    const mdown = fileWithOptionalPath("b.mdown", "b");
    const mkd = fileWithOptionalPath("c.mkd", "c");
    const markdown = fileWithOptionalPath("d.markdown", "d");
    const svg = fileWithOptionalPath("icon.svg", "<svg/>");
    const txt = fileWithOptionalPath("skip.txt", "nope");

    dropOnContent([md, mdown, mkd, markdown, svg, txt]);

    expect(openFromBrowserFiles).toHaveBeenCalledTimes(1);
    const passed = openFromBrowserFiles.mock.calls[0]![0] as File[];
    expect(passed.map((f) => f.name)).toEqual([
      "a.md",
      "b.mdown",
      "c.mkd",
      "d.markdown",
      "icon.svg",
    ]);
  });

  it("opens browser .svg File drops and skips .png", async () => {
    const { openFromBrowserFiles } = await renderReady();

    const svg = fileWithOptionalPath("logo.SVG", "<svg/>");
    const png = fileWithOptionalPath("photo.png", "bin");

    dropOnContent([svg, png]);

    expect(openFromBrowserFiles).toHaveBeenCalledTimes(1);
    const passed = openFromBrowserFiles.mock.calls[0]![0] as File[];
    expect(passed.map((f) => f.name)).toEqual(["logo.SVG"]);
  });

  it("ignores browser drops with no openable text documents", async () => {
    const { openFromBrowserFiles } = await renderReady();

    dropOnContent([
      fileWithOptionalPath("readme.txt", "plain"),
      fileWithOptionalPath("photo.png", "bin"),
    ]);

    expect(openFromBrowserFiles).not.toHaveBeenCalled();
  });
});
