import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationPayload } from "../../application/notifications/notification-coordinator";
import { NOTIFICATION_AUTO_DISMISS_MS, NotificationHost } from "./NotificationHost";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

describe("NotificationHost", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("auto-dismisses a notification after NOTIFICATION_AUTO_DISMISS_MS", () => {
    const onDismiss = vi.fn();
    const notifications: NotificationPayload[] = [
      { id: "recovery-warn", level: "warning", message: "Recovery unavailable" },
    ];

    const { rerender } = render(
      <NotificationHost
        notifications={notifications}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Recovery unavailable");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledWith("recovery-warn");

    rerender(
      <NotificationHost
        notifications={[]}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("manual dismiss cancels the pending auto-dismiss timer", () => {
    const onDismiss = vi.fn();
    const notifications: NotificationPayload[] = [
      { id: "n1", level: "info", message: "Hello" },
    ];

    render(
      <NotificationHost
        notifications={notifications}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "notifications.dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith("n1");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS * 2);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("restarts the auto-dismiss timer when the same id is replaced", () => {
    const onDismiss = vi.fn();

    const { rerender } = render(
      <NotificationHost
        notifications={[{ id: "dup", level: "info", message: "First" }]}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS - 500);
    });

    rerender(
      <NotificationHost
        notifications={[{ id: "dup", level: "warning", message: "Replaced" }]}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledWith("dup");
  });

  it("hides settings-quarantined banner on dismiss without requiring quarantine flag clear", () => {
    const onDismiss = vi.fn();

    const { rerender } = render(
      <NotificationHost
        notifications={[]}
        onDismiss={onDismiss}
        settingsQuarantined={true}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("errors.settingsQuarantined");

    fireEvent.click(screen.getByRole("button", { name: "notifications.dismiss" }));
    expect(onDismiss).toHaveBeenCalledWith("settings-quarantined");

    // Parent still reports quarantined; banner must stay hidden for the session.
    rerender(
      <NotificationHost
        notifications={[]}
        onDismiss={onDismiss}
        settingsQuarantined={true}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("auto-dismisses the settings-quarantined banner while quarantine remains true", () => {
    const onDismiss = vi.fn();

    const { rerender } = render(
      <NotificationHost
        notifications={[]}
        onDismiss={onDismiss}
        settingsQuarantined={true}
      />,
    );

    expect(screen.getByRole("status")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS);
    });
    expect(onDismiss).toHaveBeenCalledWith("settings-quarantined");

    rerender(
      <NotificationHost
        notifications={[]}
        onDismiss={onDismiss}
        settingsQuarantined={true}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("cleans up timers on unmount", () => {
    const onDismiss = vi.fn();
    const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");

    const { unmount } = render(
      <NotificationHost
        notifications={[{ id: "n1", level: "error", message: "Boom" }]}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    clearTimeoutSpy.mockRestore();
  });

  it("preserves role=status and dismiss aria-label", () => {
    render(
      <NotificationHost
        notifications={[{ id: "a11y", level: "info", message: "Accessible" }]}
        onDismiss={vi.fn()}
        settingsQuarantined={false}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Accessible");
    expect(screen.getByRole("button", { name: "notifications.dismiss" })).toBeTruthy();
  });

  it("keeps sibling toast timers independent when stacking", () => {
    const toastA: NotificationPayload = {
      id: "a",
      level: "info",
      message: "Alpha",
    };
    const toastB: NotificationPayload = {
      id: "b",
      level: "warning",
      message: "Bravo",
    };
    const toastC: NotificationPayload = {
      id: "c",
      level: "error",
      message: "Charlie",
    };

    let items: NotificationPayload[] = [toastA];
    const onDismiss = vi.fn((id: string) => {
      items = items.filter((item) => item.id !== id);
      rerender(
        <NotificationHost
          notifications={items}
          onDismiss={onDismiss}
          settingsQuarantined={false}
        />,
      );
    });

    const { rerender } = render(
      <NotificationHost
        notifications={items}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(2_000);
    });

    items = [toastA, toastB];
    rerender(
      <NotificationHost
        notifications={items}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith("a");
    expect(screen.getByRole("status")).toHaveTextContent("Bravo");

    items = [toastB, toastC];
    rerender(
      <NotificationHost
        notifications={items}
        onDismiss={onDismiss}
        settingsQuarantined={false}
      />,
    );

    // B had ~2s remaining; adding C must not reset B.
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(onDismiss).toHaveBeenLastCalledWith("b");
    expect(screen.getByRole("status")).toHaveTextContent("Charlie");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_AUTO_DISMISS_MS);
    });
    expect(onDismiss).toHaveBeenCalledTimes(3);
    expect(onDismiss).toHaveBeenLastCalledWith("c");
  });
});
