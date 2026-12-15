import { beforeEach, describe, expect, it, vi } from "vitest";
import { DialogUnavailableError, TauriDialogAdapter } from "./dialog-adapter";
import { initI18n } from "../localization/init-i18n";
import * as isTauriModule from "./is-tauri";

const openMock = vi.fn();
const saveMock = vi.fn();

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => openMock(...args),
  save: (...args: unknown[]) => saveMock(...args),
}));

describe("TauriDialogAdapter", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    openMock.mockReset();
    saveMock.mockReset();
  });

  it("throws DialogUnavailableError when isTauri is false (not silent null)", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(false);
    const adapter = new TauriDialogAdapter();

    await expect(adapter.openFile()).rejects.toBeInstanceOf(DialogUnavailableError);
    await expect(adapter.openFolder()).rejects.toBeInstanceOf(DialogUnavailableError);
    await expect(adapter.saveFile()).rejects.toBeInstanceOf(DialogUnavailableError);
    expect(openMock).not.toHaveBeenCalled();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("returns null on user cancel without treating it as failure", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    openMock.mockResolvedValue(null);
    saveMock.mockResolvedValue(null);
    const adapter = new TauriDialogAdapter();

    await expect(adapter.openFile()).resolves.toBeNull();
    await expect(adapter.openFolder()).resolves.toBeNull();
    await expect(adapter.saveFile()).resolves.toBeNull();
  });

  it("propagates plugin throws (do not coerce to cancel null)", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    openMock.mockRejectedValue(new Error("plugin denied"));
    saveMock.mockRejectedValue(new Error("plugin denied"));
    const adapter = new TauriDialogAdapter();

    await expect(adapter.openFile()).rejects.toThrow("plugin denied");
    await expect(adapter.saveFile()).rejects.toThrow("plugin denied");
  });

  it("normalizes single open path to a string array", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    openMock.mockResolvedValue("/tmp/notes.md");
    const adapter = new TauriDialogAdapter();
    await expect(adapter.openFile()).resolves.toEqual(["/tmp/notes.md"]);
    expect(openMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [
          { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] },
          { name: "SVG", extensions: ["svg"] },
          { name: "All files", extensions: ["*"] },
        ],
      }),
    );
  });

  it("localizes wildcard filters while retaining the extension allowlist", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    openMock.mockResolvedValue(null);
    try {
      await initI18n("ar");
      await new TauriDialogAdapter().openFile();
      expect(openMock).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: expect.arrayContaining([{ name: "كل الملفات", extensions: ["*"] }]),
        }),
      );
    } finally {
      await initI18n("en");
    }
  });

  it("saveFile defaults to Markdown+All filters (not SVG)", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    saveMock.mockResolvedValue("/tmp/out.md");
    const adapter = new TauriDialogAdapter();
    await expect(adapter.saveFile({ defaultName: "out.md" })).resolves.toBe(
      "/tmp/out.md",
    );
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [
          { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] },
          { name: "All files", extensions: ["*"] },
        ],
      }),
    );
  });

  it("saveFile honors explicit SVG filters", async () => {
    vi.spyOn(isTauriModule, "isTauri").mockReturnValue(true);
    saveMock.mockResolvedValue("/tmp/icon.svg");
    const adapter = new TauriDialogAdapter();
    await adapter.saveFile({
      defaultName: "icon.svg",
      filters: [
        { name: "SVG", extensions: ["svg"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: [
          { name: "SVG", extensions: ["svg"] },
          { name: "All files", extensions: ["*"] },
        ],
      }),
    );
  });
});
