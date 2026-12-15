import { useEffect, useState, type ReactNode } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COMMAND_IDS, type CommandId } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  type CommandRegistry,
} from "../../application/commands/command-registry";
import { formatShortcut } from "../help/format-shortcut";
import { IconButton } from "../../components/ui/IconButton";
import type { TranslationKey } from "../../infrastructure/localization/keys";

const iconProps = {
  size: 12 as const,
  "aria-hidden": true as const,
};

const HISTORY_ACTIONS = [
  {
    commandId: COMMAND_IDS.EDIT_UNDO,
    labelKey: "commands.editUndo",
    icon: () => <Undo2 {...iconProps} />,
  },
  {
    commandId: COMMAND_IDS.EDIT_REDO,
    labelKey: "commands.editRedo",
    icon: () => <Redo2 {...iconProps} />,
  },
] as const satisfies readonly {
  readonly commandId: CommandId;
  readonly labelKey: TranslationKey;
  readonly icon: () => ReactNode;
}[];

function historyButtonLabel(
  registry: CommandRegistry,
  commandId: CommandId,
  name: string,
): string {
  const shortcut = registry.get(commandId)?.shortcuts[0];
  return shortcut ? `${name} (${formatShortcut(shortcut)})` : name;
}

function runCommand(id: CommandId): void {
  void getCommandRegistry().execute(id);
}

export function HistoryToolbar() {
  const { t } = useTranslation();
  const registry = getCommandRegistry();
  const [, setRegistryEpoch] = useState(0);

  useEffect(() => {
    return registry.subscribe(() => {
      setRegistryEpoch((epoch) => epoch + 1);
    });
  }, [registry]);

  return (
    <div
      className="toolbar__history"
      role="group"
      aria-label={t("shell.toolbar.history")}
    >
      {HISTORY_ACTIONS.map((action) => {
        const name = t(action.labelKey);
        const label = historyButtonLabel(registry, action.commandId, name);
        const Icon = action.icon;
        return (
          <IconButton
            key={action.commandId}
            className="toolbar__history-button"
            label={label}
            disabled={!registry.isEnabled(action.commandId)}
            onClick={() => runCommand(action.commandId)}
          >
            <Icon />
          </IconButton>
        );
      })}
      <span className="toolbar__history-separator" aria-hidden="true" />
    </div>
  );
}
