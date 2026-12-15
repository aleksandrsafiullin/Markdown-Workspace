import { describe, expect, it, vi, afterEach } from "vitest";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import { createNotificationCoordinator } from "./notification-coordinator";
import { notifyInvokeError, workspaceErrorToastId } from "./notify-invoke-error";
import en from "../../infrastructure/localization/locales/en.json";
import ru from "../../infrastructure/localization/locales/ru.json";

describe("notifyInvokeError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("toasts TauriInvokeError.messageKey via workspace-error", () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    notifyInvokeError(
      new TauriInvokeError({
        code: "FILE_NOT_FOUND",
        messageKey: "errors.fileNotFound",
        retryable: false,
      }),
      (key) => `t:${key}`,
    );

    expect(events).toEqual(["t:errors.fileNotFound"]);
    window.removeEventListener("workspace-error", listener);
  });

  it("falls back for unknown errors", () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    notifyInvokeError(new Error("boom"), (key) => `t:${key}`);

    expect(events).toEqual(["t:errors.fileOperationFailed"]);
    window.removeEventListener("workspace-error", listener);
  });

  it("honors plain errors that expose messageKey", () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    notifyInvokeError(
      Object.assign(new Error("dialog"), { messageKey: "errors.dialogDesktopOnly" }),
      (key) => `t:${key}`,
    );

    expect(events).toEqual(["t:errors.dialogDesktopOnly"]);
    window.removeEventListener("workspace-error", listener);
  });

  it("maps unsupportedEncoding to a localized toast message key", () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<string>).detail);
    };
    window.addEventListener("workspace-error", listener);

    notifyInvokeError(
      new TauriInvokeError({
        code: "UNSUPPORTED_ENCODING",
        messageKey: "errors.unsupportedEncoding",
        retryable: false,
      }),
      (key) => `t:${key}`,
    );

    expect(events).toEqual(["t:errors.unsupportedEncoding"]);
    window.removeEventListener("workspace-error", listener);
  });
});

describe("workspaceErrorToastId", () => {
  it("is stable for identical messages and distinct otherwise", () => {
    expect(workspaceErrorToastId("same")).toBe(workspaceErrorToastId("same"));
    expect(workspaceErrorToastId("a")).not.toBe(workspaceErrorToastId("b"));
    expect(workspaceErrorToastId("msg")).toBe("workspace-error:msg");
  });

  it("replaces identical workspace-error toasts instead of stacking", () => {
    const coordinator = createNotificationCoordinator(() => undefined);
    const message = en.errors.unsupportedEncoding;

    coordinator.show({
      id: workspaceErrorToastId(message),
      level: "error",
      message,
    });
    coordinator.show({
      id: workspaceErrorToastId(message),
      level: "error",
      message,
    });
    coordinator.show({
      id: workspaceErrorToastId("other"),
      level: "error",
      message: "other",
    });

    expect(coordinator.getNotifications()).toEqual([
      {
        id: workspaceErrorToastId(message),
        level: "error",
        message,
      },
      {
        id: workspaceErrorToastId("other"),
        level: "error",
        message: "other",
      },
    ]);
  });
});

describe("AppError encoding locale keys", () => {
  it("resolves unsupportedEncoding in EN and RU (not raw key)", () => {
    expect(en.errors.unsupportedEncoding).toBeTruthy();
    expect(en.errors.unsupportedEncoding).not.toBe("errors.unsupportedEncoding");
    expect(ru.errors.unsupportedEncoding).toBeTruthy();
    expect(ru.errors.unsupportedEncoding).not.toBe("errors.unsupportedEncoding");
    expect(ru.errors.unsupportedEncoding).not.toBe(en.errors.unsupportedEncoding);
  });
});
