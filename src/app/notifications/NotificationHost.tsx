import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { NotificationPayload } from "../../application/notifications/notification-coordinator";
import "./NotificationHost.css";

/** Auto-hide delay for toast notifications (4–6s target). */
export const NOTIFICATION_AUTO_DISMISS_MS = 5_000;

const SETTINGS_QUARANTINED_ID = "settings-quarantined";

function contentSignature(level: string, message: string): string {
  return `${level}\0${message}`;
}

interface NotificationHostProps {
  readonly notifications: readonly NotificationPayload[];
  readonly onDismiss: (id: string) => void;
  readonly settingsQuarantined: boolean;
}

export function NotificationHost({
  notifications,
  onDismiss,
  settingsQuarantined,
}: NotificationHostProps) {
  const { t } = useTranslation();
  const [quarantineBannerDismissed, setQuarantineBannerDismissed] = useState(false);
  const timersRef = useRef(new Map<string, number>());
  const contentSignaturesRef = useRef(new Map<string, string>());
  const onDismissRef = useRef(onDismiss);
  const resetQuarantineBanner = useCallback(() => {
    setQuarantineBannerDismissed(false);
  }, []);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!settingsQuarantined) {
      startTransition(resetQuarantineBanner);
      return;
    }
    // Drop any coordinator duplicate so only the synthetic banner is shown.
    onDismissRef.current(SETTINGS_QUARANTINED_ID);
  }, [resetQuarantineBanner, settingsQuarantined]);

  const allNotifications = useMemo(() => {
    const showQuarantine = settingsQuarantined && !quarantineBannerDismissed;
    return showQuarantine
      ? [
          {
            id: SETTINGS_QUARANTINED_ID,
            level: "warning" as const,
            message: t("errors.settingsQuarantined"),
          },
          ...notifications,
        ]
      : notifications;
  }, [settingsQuarantined, quarantineBannerDismissed, notifications, t]);

  const clearTimer = (id: string) => {
    const timer = timersRef.current.get(id);
    if (timer === undefined) {
      return;
    }
    window.clearTimeout(timer);
    timersRef.current.delete(id);
  };

  const handleDismiss = useCallback((id: string) => {
    clearTimer(id);
    contentSignaturesRef.current.delete(id);
    if (id === SETTINGS_QUARANTINED_ID) {
      setQuarantineBannerDismissed(true);
    }
    onDismissRef.current(id);
  }, []);

  // Per-id timers: only start/restart when an id is new or its content changed.
  // Unchanged siblings keep their remaining time.
  useEffect(() => {
    const nextSignatures = new Map(
      allNotifications.map((item) => [
        item.id,
        contentSignature(item.level, item.message),
      ]),
    );

    for (const id of [...contentSignaturesRef.current.keys()]) {
      if (!nextSignatures.has(id)) {
        clearTimer(id);
        contentSignaturesRef.current.delete(id);
      }
    }

    for (const notification of allNotifications) {
      const signature = nextSignatures.get(notification.id)!;
      if (
        contentSignaturesRef.current.get(notification.id) === signature &&
        timersRef.current.has(notification.id)
      ) {
        continue;
      }

      clearTimer(notification.id);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(notification.id);
        contentSignaturesRef.current.delete(notification.id);
        handleDismiss(notification.id);
      }, NOTIFICATION_AUTO_DISMISS_MS);
      timersRef.current.set(notification.id, timer);
      contentSignaturesRef.current.set(notification.id, signature);
    }
  }, [allNotifications, handleDismiss]);

  // Unmount-only: clear every outstanding timer.
  useEffect(() => {
    const timers = timersRef.current;
    const contentSignatures = contentSignaturesRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
      contentSignatures.clear();
    };
  }, []);

  if (allNotifications.length === 0) {
    return null;
  }

  return (
    <div className="notification-host" aria-live="polite">
      {allNotifications.map((notification) => (
        <div
          key={notification.id}
          className={`notification-host__item notification-host__item--${notification.level}`}
          role="status"
        >
          <span>{notification.message}</span>
          <button
            type="button"
            onClick={() => handleDismiss(notification.id)}
            aria-label={t("notifications.dismiss")}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
