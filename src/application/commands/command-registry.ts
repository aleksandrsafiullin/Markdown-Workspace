import type { TranslationKey } from "../../infrastructure/localization/keys";
import { i18n } from "../../infrastructure/localization/init-i18n";
import { notifyInvokeError } from "../notifications/notify-invoke-error";
import type { CommandId } from "./command-ids";

export type CommandHandler = () => void | Promise<void>;

export type CommandCategory =
  | "file"
  | "edit"
  | "view"
  | "navigate"
  | "format"
  | "search"
  | "window"
  | "help"
  | "app";

export interface RegisteredCommand {
  readonly id: CommandId;
  readonly label: string;
  readonly labelKey?: TranslationKey;
  readonly disabledReasonKey?: TranslationKey;
  readonly category: CommandCategory;
  readonly shortcuts: readonly string[];
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly handler?: CommandHandler;
}

export type NotificationFn = (message: string) => void;
export type CommandRegistryListener = () => void;

export interface CommandRegistryOptions {
  readonly onUnavailable?: NotificationFn;
}

export class CommandRegistry {
  private readonly commands = new Map<CommandId, RegisteredCommand>();
  private readonly listeners = new Set<CommandRegistryListener>();
  private onUnavailable: NotificationFn = () => undefined;

  constructor(options: CommandRegistryOptions = {}) {
    if (options.onUnavailable) {
      this.onUnavailable = options.onUnavailable;
    }
  }

  register(command: RegisteredCommand): void {
    if (this.commands.has(command.id)) {
      throw new Error(`Command already registered: ${command.id}`);
    }
    this.commands.set(command.id, {
      ...command,
      shortcuts: command.shortcuts ?? [],
      disabledReason: command.enabled ? undefined : command.disabledReason,
    });
    this.notify();
  }

  registerMany(commands: readonly RegisteredCommand[]): void {
    for (const command of commands) {
      this.register(command);
    }
  }

  setUnavailableHandler(handler: NotificationFn): void {
    this.onUnavailable = handler;
  }

  get(id: CommandId): RegisteredCommand | undefined {
    return this.commands.get(id);
  }

  isEnabled(id: CommandId): boolean {
    return this.commands.get(id)?.enabled ?? false;
  }

  setEnabled(id: CommandId, enabled: boolean, disabledReason?: string): void {
    const command = this.commands.get(id);
    if (!command) {
      return;
    }
    this.commands.set(id, {
      ...command,
      enabled,
      disabledReason: enabled ? undefined : (disabledReason ?? command.disabledReason),
    });
    this.notify();
  }

  setDisabled(id: CommandId, reason: string): void {
    this.setEnabled(id, false, reason);
  }

  refreshTranslations(): void {
    for (const [id, command] of this.commands) {
      if (!command.labelKey) continue;
      this.commands.set(id, {
        ...command,
        label: i18n.t(command.labelKey),
        disabledReason:
          !command.enabled && command.disabledReasonKey
            ? i18n.t(command.disabledReasonKey)
            : command.disabledReason,
      });
    }
    this.notify();
  }

  updateLabel(id: CommandId, label: string): void {
    const command = this.commands.get(id);
    if (!command || command.label === label) {
      return;
    }
    this.commands.set(id, { ...command, label });
    this.notify();
  }

  subscribe(listener: CommandRegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async execute(id: CommandId): Promise<boolean> {
    const command = this.commands.get(id);
    if (!command) {
      this.onUnavailable(i18n.t("commands.unavailable", { label: id }));
      return false;
    }
    if (!command.enabled || !command.handler) {
      // Prefer explicit disabledReason; wrap bare labels with the unavailable template.
      this.onUnavailable(
        command.disabledReason ??
          i18n.t("commands.unavailable", { label: command.label }),
      );
      return false;
    }
    try {
      await command.handler();
      return true;
    } catch (error) {
      // Single surface for Toolbar / palette / shortcuts / menu — avoid silent void rejects.
      notifyInvokeError(error, (key) => i18n.t(key as "errors.fileOperationFailed"));
      return false;
    }
  }

  list(): readonly RegisteredCommand[] {
    return [...this.commands.values()];
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

let globalRegistry: CommandRegistry | null = null;

export function getCommandRegistry(): CommandRegistry {
  if (!globalRegistry) {
    globalRegistry = new CommandRegistry();
  }
  return globalRegistry;
}

export function resetCommandRegistryForTests(): void {
  globalRegistry = null;
}
