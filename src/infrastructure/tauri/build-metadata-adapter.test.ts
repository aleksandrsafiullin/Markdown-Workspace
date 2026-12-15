import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BuildMetadataUnavailableError,
  fetchBuildMetadata,
} from "./build-metadata-adapter";

vi.mock("./is-tauri", () => ({
  isTauri: vi.fn(),
}));

vi.mock("./invoke", () => ({
  invokeCommand: vi.fn(),
}));

import { isTauri } from "./is-tauri";
import { invokeCommand } from "./invoke";

describe("fetchBuildMetadata", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("throws desktop-only when not Tauri", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    await expect(fetchBuildMetadata()).rejects.toBeInstanceOf(
      BuildMetadataUnavailableError,
    );
    expect(invokeCommand).not.toHaveBeenCalled();
  });

  it("invokes get_build_metadata in Tauri", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    const dto = {
      version: "0.1.0-beta.1",
      gitCommit: "abcdef0",
      buildTimeUtc: "2026-08-01T02:28:00Z",
      targetTriple: "aarch64-apple-darwin",
      updateChannel: "dev",
    };
    vi.mocked(invokeCommand).mockResolvedValue(dto);
    await expect(fetchBuildMetadata()).resolves.toEqual(dto);
    expect(invokeCommand).toHaveBeenCalledWith("get_build_metadata");
  });
});
