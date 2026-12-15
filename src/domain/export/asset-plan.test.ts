import { describe, expect, it } from "vitest";
import { planExportAssets, safeAssetBaseName } from "./asset-plan";

describe("planExportAssets", () => {
  it("linked uses {stem}-assets/ and name-2 collision", () => {
    const plan = planExportAssets({
      candidates: [
        { id: "1", src: "./a/photo.png" },
        { id: "2", src: "./b/photo.png" },
      ],
      assetMode: "linked",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "block",
      htmlStem: "report",
    });
    expect(plan.copies.map((c) => c.relativeDest)).toEqual([
      "report-assets/photo.png",
      "report-assets/photo-2.png",
    ]);
    expect(plan.actions.every((a) => a.kind === "link-local")).toBe(true);
  });

  it("portable plans embed-local for relative assets", () => {
    const plan = planExportAssets({
      candidates: [{ id: "1", src: "./pic.png" }],
      assetMode: "portable",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "ask",
      htmlStem: "note",
    });
    expect(plan.actions[0]).toMatchObject({
      kind: "embed-local",
      sourcePath: "/docs/pic.png",
    });
    expect(plan.copies).toHaveLength(0);
  });

  it("unauthorized context without document path omits", () => {
    const plan = planExportAssets({
      candidates: [{ id: "1", src: "./secret.png" }],
      assetMode: "portable",
      documentPath: null,
      remoteImagePolicy: "allow",
      htmlStem: "note",
    });
    expect(plan.actions[0]?.kind).toBe("omit");
    expect(plan.warnings).toContain("imageOmittedNoDocumentPath");
  });

  it("ask remote policy omits remote images", () => {
    const plan = planExportAssets({
      candidates: [{ id: "1", src: "https://example.com/x.png" }],
      assetMode: "portable",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "ask",
      htmlStem: "note",
    });
    expect(plan.warnings).toContain("remoteImageOmittedAskPolicy");
  });

  /** M1: `assetMode: "omit"` is an explicit user choice, not a degraded outcome. */
  it("omit mode drops local images without a warning", () => {
    const plan = planExportAssets({
      candidates: [{ id: "1", src: "./pic.png" }],
      assetMode: "omit",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "block",
      htmlStem: "note",
    });
    expect(plan.actions[0]).toEqual({ kind: "omit", id: "1", warning: null });
    expect(plan.warnings).toEqual([]);
  });

  /** SEC-P8-01-008: the plan reports which remote schemes the CSP must allow. */
  it("reports kept remote image schemes", () => {
    const none = planExportAssets({
      candidates: [{ id: "1", src: "./pic.png" }],
      assetMode: "linked",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "allow",
      htmlStem: "note",
    });
    expect(none.remoteImages).toEqual({ https: false, http: false });

    const remote = planExportAssets({
      candidates: [
        { id: "1", src: "https://cdn.example/a.png" },
        { id: "2", src: "http://cdn.example/b.png" },
      ],
      assetMode: "linked",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "allow",
      htmlStem: "note",
    });
    expect(remote.remoteImages).toEqual({ https: true, http: true });

    const blocked = planExportAssets({
      candidates: [{ id: "1", src: "https://cdn.example/a.png" }],
      assetMode: "linked",
      documentPath: "/docs/note.md",
      remoteImagePolicy: "block",
      htmlStem: "note",
    });
    expect(blocked.remoteImages).toEqual({ https: false, http: false });
  });

  it("safeAssetBaseName strips traversal-ish characters", () => {
    expect(safeAssetBaseName("/tmp/weird name!!.png")).toBe("weird-name.png");
  });
});
