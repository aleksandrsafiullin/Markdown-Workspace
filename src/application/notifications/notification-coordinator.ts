export type NotificationLevel = "info" | "warning" | "error";

export interface NotificationPayload {
  readonly id: string;
  readonly level: NotificationLevel;
  readonly message: string;
}

export interface NotificationCoordinator {
  show(payload: NotificationPayload): void;
  dismiss(id: string): void;
  clear(): void;
}

export function createNotificationCoordinator(
  onChange: (notifications: readonly NotificationPayload[]) => void,
): NotificationCoordinator & { getNotifications(): readonly NotificationPayload[] } {
  let notifications: NotificationPayload[] = [];

  const emit = () => onChange(notifications);

  return {
    getNotifications() {
      return notifications;
    },
    show(payload) {
      notifications = [
        ...notifications.filter((item) => item.id !== payload.id),
        payload,
      ];
      emit();
    },
    dismiss(id) {
      notifications = notifications.filter((item) => item.id !== id);
      emit();
    },
    clear() {
      notifications = [];
      emit();
    },
  };
}
