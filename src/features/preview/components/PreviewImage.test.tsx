import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { initI18n, i18n } from "../../../infrastructure/localization/init-i18n";
import type { PreviewContextValue } from "../preview-context";
import { PreviewImage } from "./PreviewImage";
import {
  allow,
  allowAll,
  resetRemoteImageAllowlistForTests,
} from "../../../application/preview/remote-image-allowlist";

const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_B64}`;

const copyImageToClipboard = vi.fn();
const savePreviewMedia = vi.fn();
const resolvePreviewImageLeaveBytes = vi.fn();
const rasterBlobToPng = vi.fn();
const readAuthorizedAsset = vi.fn();
const isTauri = vi.fn(() => false);
const downloadBlob = vi.fn();
const saveFile = vi.fn();
const selectSaveLease = vi.fn();

vi.mock("../media/clipboard-image", () => ({
  copyImageToClipboard: (...args: unknown[]) => copyImageToClipboard(...args),
}));

vi.mock("../../../application/preview/save-preview-media", () => ({
  savePreviewMedia: (...args: unknown[]) => savePreviewMedia(...args),
}));

vi.mock("../media/preview-image-export", async () => {
  const actual = await vi.importActual<typeof import("../media/preview-image-export")>(
    "../media/preview-image-export",
  );
  return {
    ...actual,
    resolvePreviewImageLeaveBytes: (...args: unknown[]) =>
      resolvePreviewImageLeaveBytes(...args),
    rasterBlobToPng: (...args: unknown[]) => rasterBlobToPng(...args),
  };
});

vi.mock("../../../infrastructure/tauri/asset-adapter", () => ({
  readAuthorizedAsset: (...args: unknown[]) => readAuthorizedAsset(...args),
}));

vi.mock("../../../infrastructure/tauri/is-tauri", () => ({
  isTauri: () => isTauri(),
}));

vi.mock("../../../infrastructure/browser/browser-download", () => ({
  downloadBlob: (...args: unknown[]) => downloadBlob(...args),
}));

vi.mock("../../../infrastructure/tauri/dialog-adapter", () => ({
  dialogAdapter: {
    openFile: vi.fn(),
    openFolder: vi.fn(),
    saveFile: (...args: unknown[]) => saveFile(...args),
  },
}));

vi.mock("../../../infrastructure/tauri/document-io-adapter", () => ({
  selectSaveLease: (...args: unknown[]) => selectSaveLease(...args),
}));

vi.mock("../../../infrastructure/tauri/preview-media-write-adapter", () => ({
  createPreviewMediaWriteAdapter: () => ({
    writePreviewMedia: vi.fn(),
  }),
}));

function ctx(overrides: Partial<PreviewContextValue> = {}): PreviewContextValue {
  return {
    documentId: "doc-1",
    documentPath: "/docs/note.md",
    markdown: "",
    remoteImagePolicy: "allow",
    remoteImageAllowlistRevision: 0,
    onOpenMarkdown: vi.fn(),
    onNavigateAnchor: vi.fn(),
    ...overrides,
  };
}

describe("PreviewImage", () => {
  beforeAll(async () => {
    await initI18n("en");
  });

  beforeEach(() => {
    copyImageToClipboard.mockReset();
    savePreviewMedia.mockReset();
    resolvePreviewImageLeaveBytes.mockReset();
    rasterBlobToPng.mockReset();
    readAuthorizedAsset.mockReset();
    isTauri.mockReset();
    isTauri.mockReturnValue(false);
    downloadBlob.mockReset();
    saveFile.mockReset();
    selectSaveLease.mockReset();
    resetRemoteImageAllowlistForTests();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows copy/save overlay for ready remote images", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx()}
        />
      </I18nextProvider>,
    );
    expect(screen.getByTestId("preview-image-copy")).toBeTruthy();
    expect(screen.getByTestId("preview-image-save")).toBeTruthy();
    const img = screen.getByRole("img", { name: "photo" });
    expect(img).toHaveAttribute("src", "https://cdn.example/photo.png");
    expect(img).toHaveAttribute("referrerPolicy", "no-referrer");
  });

  it("ignores leftover session allowlist under block — no unblock UI, no img src", () => {
    allow("doc-1", "https://cdn.example/photo.png");
    allowAll("doc-1");
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx({ remoteImagePolicy: "block" })}
        />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId("preview-image-unblock-this")).toBeNull();
    expect(screen.queryByTestId("preview-image-unblock-all")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/remote image blocked/i)).toBeTruthy();
  });

  it("hides copy/save when remote images are blocked", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx({ remoteImagePolicy: "block" })}
        />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId("preview-image-copy")).toBeNull();
    expect(screen.queryByTestId("preview-image-save")).toBeNull();
    expect(screen.queryByTestId("preview-image-unblock-this")).toBeNull();
    expect(screen.queryByTestId("preview-image-unblock-all")).toBeNull();
    expect(screen.getByText(/remote image blocked/i)).toBeTruthy();
  });

  it("shows unblock actions under ask and loads the https src after unblock", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx({ remoteImagePolicy: "ask" })}
        />
      </I18nextProvider>,
    );
    expect(screen.getByTestId("preview-image-unblock-this")).toBeTruthy();
    expect(screen.getByTestId("preview-image-unblock-all")).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();

    await userEvent.click(screen.getByTestId("preview-image-unblock-this"));

    await waitFor(() => {
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        "https://cdn.example/photo.png",
      );
    });
    expect(screen.queryByTestId("preview-image-unblock-this")).toBeNull();
  });

  it("unblocks every remote image in the document from one placeholder", async () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <>
          <PreviewImage
            src="https://cdn.example/photo.png"
            alt="photo"
            previewContext={ctx({ remoteImagePolicy: "ask" })}
          />
          <PreviewImage
            src="https://cdn.example/other.jpg"
            alt="other"
            previewContext={ctx({ remoteImagePolicy: "ask" })}
          />
        </>
      </I18nextProvider>,
    );

    await userEvent.click(screen.getAllByTestId("preview-image-unblock-all")[0]!);

    await waitFor(() => {
      const srcs = [...container.querySelectorAll("img")].map((img) =>
        img.getAttribute("src"),
      );
      expect(srcs).toEqual([
        "https://cdn.example/photo.png",
        "https://cdn.example/other.jpg",
      ]);
    });
  });

  it("does not offer unblock for javascript: URLs", () => {
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="javascript:alert(1)"
          alt="xss"
          previewContext={ctx({ remoteImagePolicy: "ask" })}
        />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId("preview-image-unblock-this")).toBeNull();
    expect(screen.queryByTestId("preview-image-unblock-all")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("hides copy/save while loading local asset and on error", async () => {
    readAuthorizedAsset.mockRejectedValue(new Error("missing"));
    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage src="./missing.png" alt="missing" previewContext={ctx()} />
      </I18nextProvider>,
    );
    expect(screen.queryByTestId("preview-image-copy")).toBeNull();
    await waitFor(() => {
      expect(screen.getByText(/image unavailable/i)).toBeTruthy();
    });
    expect(screen.queryByTestId("preview-image-copy")).toBeNull();
  });

  it("copies via MEDIA-01 helpers after local asset resolves", async () => {
    const pngBlob = new Blob([new Uint8Array([1])], { type: "image/png" });
    readAuthorizedAsset.mockResolvedValue({
      dataUrl: PNG_DATA_URL,
      mimeType: "image/png",
      byteLength: 68,
    });
    resolvePreviewImageLeaveBytes.mockResolvedValue({
      ok: true,
      value: {
        blob: pngBlob,
        mediaKind: "png",
        defaultName: "image.png",
      },
    });
    copyImageToClipboard.mockResolvedValue({ kind: "copied" });

    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage src="./local.png" alt="local" previewContext={ctx()} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("preview-image-copy")).toBeTruthy();
    });
    await userEvent.click(screen.getByTestId("preview-image-copy"));

    await waitFor(() => {
      expect(copyImageToClipboard).toHaveBeenCalledWith(pngBlob);
      expect(screen.getByTestId("preview-image-copy")).toHaveTextContent("Copied");
    });
  });

  it("saves via frozen savePreviewMedia with real adapter deps", async () => {
    const pngBlob = new Blob([new Uint8Array([9])], { type: "image/png" });
    resolvePreviewImageLeaveBytes.mockResolvedValue({
      ok: true,
      value: {
        blob: pngBlob,
        mediaKind: "png",
        defaultName: "photo.png",
      },
    });
    savePreviewMedia.mockResolvedValue({ kind: "saved", via: "download" });

    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx()}
        />
      </I18nextProvider>,
    );

    await userEvent.click(screen.getByTestId("preview-image-save"));

    await waitFor(() => {
      expect(savePreviewMedia).toHaveBeenCalledTimes(1);
    });
    const [input, deps] = savePreviewMedia.mock.calls[0] as [
      {
        blob: Blob;
        mediaKind: string;
        defaultName: string;
      },
      {
        isTauri: () => boolean;
        writePort: unknown;
        selectSaveLease: unknown;
        downloadBlob: unknown;
      },
    ];
    expect(input.mediaKind).toBe("png");
    expect(input.defaultName).toBe("photo.png");
    expect(input.blob).toBe(pngBlob);
    expect(deps.isTauri()).toBe(false);
    expect(deps.writePort).toBeTruthy();
    expect(deps.selectSaveLease).toBeTruthy();
    expect(deps.downloadBlob).toBeTruthy();
  });

  it("silently ignores cancelled Save As", async () => {
    resolvePreviewImageLeaveBytes.mockResolvedValue({
      ok: true,
      value: {
        blob: new Blob([new Uint8Array([1])], { type: "image/png" }),
        mediaKind: "png",
        defaultName: "image.png",
      },
    });
    savePreviewMedia.mockResolvedValue({ kind: "cancelled" });

    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx()}
        />
      </I18nextProvider>,
    );

    await userEvent.click(screen.getByTestId("preview-image-save"));

    await waitFor(() => {
      expect(savePreviewMedia).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("preview-image-action-error")).toBeNull();
  });

  it("shows in-component soft failure on copy error", async () => {
    resolvePreviewImageLeaveBytes.mockResolvedValue({
      ok: false,
      kind: "canvasFailed",
    });

    render(
      <I18nextProvider i18n={i18n}>
        <PreviewImage
          src="https://cdn.example/photo.png"
          alt="photo"
          previewContext={ctx()}
        />
      </I18nextProvider>,
    );

    await userEvent.click(screen.getByTestId("preview-image-copy"));

    await waitFor(() => {
      expect(screen.getByTestId("preview-image-action-error")).toHaveTextContent(
        /could not copy image/i,
      );
    });
  });
});
