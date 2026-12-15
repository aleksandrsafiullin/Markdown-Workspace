import { describe, expect, it } from "vitest";
import { APP_ERROR_CODES, isAppErrorDto } from "./app-error";

describe("app error model", () => {
  it("recognizes valid AppErrorDto", () => {
    expect(
      isAppErrorDto({
        code: "FILE_NOT_FOUND",
        messageKey: "errors.fileNotFound",
        retryable: false,
      }),
    ).toBe(true);
  });

  it("rejects invalid payloads", () => {
    expect(isAppErrorDto({ code: "NOPE", messageKey: "x", retryable: true })).toBe(
      false,
    );
  });

  it("lists all error codes", () => {
    expect(APP_ERROR_CODES).toContain("DISK_CHANGED");
    expect(APP_ERROR_CODES).toContain("WATCH_FAILED");
    expect(APP_ERROR_CODES).toContain("UNKNOWN");
    expect(APP_ERROR_CODES).toContain("INVALID_ARGUMENT");
  });
});
