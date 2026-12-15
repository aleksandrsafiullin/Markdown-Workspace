import { afterEach, describe, expect, it } from "vitest";
import { FakeDocumentIoPort } from "../../test/fakes/fake-document-io";
import { FakeDialogPort } from "../../test/fakes/fake-dialog-port";
import { FakeSessionPort } from "../../test/fakes/fake-session-port";
import { DocumentService } from "../documents/document-service";
import {
  allow,
  allowAll,
  clear,
  isAllowed,
  resetRemoteImageAllowlistForTests,
  shouldLoadRemoteImage,
} from "./remote-image-allowlist";

const HTTPS_PNG = "https://cdn.example/photo.png";
const HTTPS_OTHER = "https://cdn.example/other.jpg";
const JAVASCRIPT_URL = "javascript:alert(1)";

afterEach(() => {
  resetRemoteImageAllowlistForTests();
});

describe("remote-image-allowlist", () => {
  it("allowlists a single https image URL", () => {
    allow("doc-1", HTTPS_PNG);
    expect(isAllowed("doc-1", HTTPS_PNG)).toBe(true);
    expect(isAllowed("doc-1", HTTPS_OTHER)).toBe(false);
    expect(isAllowed("doc-2", HTTPS_PNG)).toBe(false);
  });

  it("allowAll covers every remote URL for that document", () => {
    allowAll("doc-1");
    expect(isAllowed("doc-1", HTTPS_PNG)).toBe(true);
    expect(isAllowed("doc-1", HTTPS_OTHER)).toBe(true);
    expect(isAllowed("doc-2", HTTPS_PNG)).toBe(false);
  });

  it("clear removes the document session override", () => {
    allow("doc-1", HTTPS_PNG);
    allowAll("doc-2");
    clear("doc-1");
    expect(isAllowed("doc-1", HTTPS_PNG)).toBe(false);
    expect(isAllowed("doc-2", HTTPS_PNG)).toBe(true);
  });

  it("refuses to store javascript: or unsafe data: URLs", () => {
    allow("doc-1", JAVASCRIPT_URL);
    allow("doc-1", "data:text/html,hi");
    expect(isAllowed("doc-1", JAVASCRIPT_URL)).toBe(false);
    expect(isAllowed("doc-1", "data:text/html,hi")).toBe(false);
  });

  it("fail-closes allowAll and settings-allow unless the href is a remote image", () => {
    allowAll("doc-1");
    expect(isAllowed("doc-1", JAVASCRIPT_URL)).toBe(false);
    expect(isAllowed("doc-1", "https://example.com/page")).toBe(false);
    expect(shouldLoadRemoteImage("allow", "doc-1", JAVASCRIPT_URL)).toBe(false);
    expect(shouldLoadRemoteImage("allow", "doc-1", HTTPS_PNG)).toBe(true);
  });

  it("loads remotes under allow or ask+allowlist, never under block", () => {
    allow("doc-1", HTTPS_PNG);
    expect(shouldLoadRemoteImage("allow", "doc-1", HTTPS_PNG)).toBe(true);
    expect(shouldLoadRemoteImage("ask", "doc-1", HTTPS_PNG)).toBe(true);
    expect(shouldLoadRemoteImage("ask", "doc-1", HTTPS_OTHER)).toBe(false);
    expect(shouldLoadRemoteImage("block", "doc-1", HTTPS_PNG)).toBe(false);
    expect(shouldLoadRemoteImage("ask", null, HTTPS_PNG)).toBe(false);
  });

  it("clears the session allowlist when the document tab closes", async () => {
    const io = new FakeDocumentIoPort();
    io.seed("/tmp/readme.md", {
      text: "hello",
      encoding: "utf-8",
      lineEnding: "lf",
      hadFinalNewline: true,
      fingerprint: {
        byteLength: 5,
        modifiedAtMs: 1,
        contentHash: "hash",
      },
      canonicalPath: "/tmp/readme.md",
      displayPath: "readme.md",
      softSizeWarning: false,
      isReadOnly: false,
    });
    const service = new DocumentService({
      io,
      dialogs: new FakeDialogPort(),
      session: new FakeSessionPort(),
      testOnlyResolvePath: async (path) => path,
    });
    await service.openPath("/tmp/readme.md");
    const id = service.getActiveDocument()!.id;
    allow(id, HTTPS_PNG);
    allowAll(id);
    expect(isAllowed(id, HTTPS_PNG)).toBe(true);

    service.closeDocument(id);

    expect(isAllowed(id, HTTPS_PNG)).toBe(false);
  });
});
