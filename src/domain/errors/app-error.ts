export type AppErrorCode =
  | "FILE_NOT_FOUND"
  | "PERMISSION_DENIED"
  | "OUTSIDE_AUTHORIZED_SCOPE"
  | "UNSUPPORTED_ENCODING"
  | "INVALID_PATH"
  | "READ_FAILED"
  | "WRITE_FAILED"
  | "DISK_CHANGED"
  | "ATOMIC_REPLACE_FAILED"
  | "RECOVERY_UNAVAILABLE"
  | "SEARCH_CANCELLED"
  | "SEARCH_FAILED"
  | "WATCH_FAILED"
  | "EXPORT_FAILED"
  | "UPDATE_FAILED"
  | "INVALID_SETTINGS"
  | "INVALID_ARGUMENT"
  | "PATH_ALREADY_EXISTS"
  | "CROSS_ROOT_MOVE"
  | "UNKNOWN";

export interface AppErrorDto {
  readonly code: AppErrorCode;
  readonly messageKey: string;
  readonly safeDetails?: Record<string, string | number | boolean>;
  readonly retryable: boolean;
  readonly causeId?: string;
}

export const APP_ERROR_CODES: readonly AppErrorCode[] = [
  "FILE_NOT_FOUND",
  "PERMISSION_DENIED",
  "OUTSIDE_AUTHORIZED_SCOPE",
  "UNSUPPORTED_ENCODING",
  "INVALID_PATH",
  "READ_FAILED",
  "WRITE_FAILED",
  "DISK_CHANGED",
  "ATOMIC_REPLACE_FAILED",
  "RECOVERY_UNAVAILABLE",
  "SEARCH_CANCELLED",
  "SEARCH_FAILED",
  "WATCH_FAILED",
  "EXPORT_FAILED",
  "UPDATE_FAILED",
  "INVALID_SETTINGS",
  "INVALID_ARGUMENT",
  "PATH_ALREADY_EXISTS",
  "CROSS_ROOT_MOVE",
  "UNKNOWN",
] as const;

export function isAppErrorCode(value: unknown): value is AppErrorCode {
  return (
    typeof value === "string" && (APP_ERROR_CODES as readonly string[]).includes(value)
  );
}

export function isAppErrorDto(value: unknown): value is AppErrorDto {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    isAppErrorCode(record.code) &&
    typeof record.messageKey === "string" &&
    typeof record.retryable === "boolean"
  );
}
