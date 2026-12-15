const PATH_PATTERN = /(?:[A-Za-z]:\\|\/)(?:[^\s"'<>|*?]+[\\/]){2,}[^\s"'<>|*?]+/g;
const HOME_PATTERN = /\/Users\/[^\s"'<>|]+/g;

function redactMessage(message: string): string {
  return message.replace(PATH_PATTERN, "[path]").replace(HOME_PATTERN, "[path]");
}

function redactArgs(args: unknown[]): unknown[] {
  return args.map((arg) => {
    if (typeof arg === "string") {
      return redactMessage(arg);
    }
    if (arg instanceof Error) {
      return new Error(redactMessage(arg.message));
    }
    return arg;
  });
}

export const logger = {
  debug(message: string, ...args: unknown[]): void {
    console.debug(redactMessage(message), ...redactArgs(args));
  },
  info(message: string, ...args: unknown[]): void {
    console.info(redactMessage(message), ...redactArgs(args));
  },
  warn(message: string, ...args: unknown[]): void {
    console.warn(redactMessage(message), ...redactArgs(args));
  },
  error(message: string, ...args: unknown[]): void {
    console.error(redactMessage(message), ...redactArgs(args));
  },
};
