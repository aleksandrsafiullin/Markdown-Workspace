import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadBlob, downloadTextFile } from "./browser-download";

function stubDownloadAnchor(): {
  createObjectURL: ReturnType<typeof vi.fn>;
  revokeObjectURL: ReturnType<typeof vi.fn>;
  click: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  const createObjectURL = vi.fn(() => "blob:mock");
  const revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", {
    createObjectURL,
    revokeObjectURL,
  });

  const click = vi.fn();
  const remove = vi.fn();
  vi.spyOn(document.body, "appendChild").mockImplementation((node) => node);
  vi.spyOn(document, "createElement").mockReturnValue({
    href: "",
    download: "",
    rel: "",
    style: { display: "" },
    click,
    remove,
  } as unknown as HTMLAnchorElement);

  return { createObjectURL, revokeObjectURL, click, remove };
}

describe("downloadTextFile", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates an object URL and clicks a download anchor", () => {
    const { createObjectURL, revokeObjectURL, click, remove } = stubDownloadAnchor();

    downloadTextFile("note.md", "hello\n");

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });
});

describe("downloadBlob", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("creates an object URL and clicks a download anchor for binary", () => {
    const { createObjectURL, revokeObjectURL, click, remove } = stubDownloadAnchor();

    const blob = new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" });
    downloadBlob("diagram.png", blob);

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock");
  });
});
