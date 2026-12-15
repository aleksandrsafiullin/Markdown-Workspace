import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Asterisk,
  Bold,
  Braces,
  ChevronDown,
  Code,
  GitBranch,
  Image,
  Info,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Sigma,
  SquareFunction,
  Strikethrough,
  Table,
  TextQuote,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { COMMAND_IDS, type CommandId } from "../../application/commands/command-ids";
import {
  getCommandRegistry,
  type CommandRegistry,
} from "../../application/commands/command-registry";
import { getDispatchableFormatShortcut } from "../../application/commands/format-shortcut-dispatcher";
import { IconButton } from "../../components/ui/IconButton";
import { formatShortcut } from "../help/format-shortcut";
import type { FormatToolbarGroupId } from "../../domain/shell/format-toolbar-overflow";
import type { TranslationKey } from "../../infrastructure/localization/keys";
import {
  ToolbarFormatMenu,
  type ToolbarFormatMenuAlign,
  type ToolbarFormatMenuItem,
} from "./FormatToolbarMenu";
import { useFormatToolbarOverflow } from "./useFormatToolbarOverflow";

type FormatIcon = () => ReactNode;

interface FormatToolkitAction {
  readonly commandId: CommandId;
  readonly labelKey: TranslationKey;
  readonly icon: FormatIcon;
}

interface FormatToolkitGroup {
  readonly id: FormatToolbarGroupId;
  readonly actions: readonly FormatToolkitAction[];
}

const FORMAT_GROUP_LABEL_KEYS = {
  emphasis: "shell.toolbar.formatGroup.emphasis",
  headings: "shell.toolbar.formatGroup.headings",
  lists: "shell.toolbar.formatGroup.lists",
  insert: "shell.toolbar.formatGroup.insert",
  blocks: "shell.toolbar.formatGroup.blocks",
  suite: "shell.toolbar.formatGroup.suite",
} as const satisfies Record<FormatToolbarGroupId, TranslationKey>;

const iconProps = {
  size: 12 as const,
  "aria-hidden": true as const,
};

function IconHeading({ level }: { readonly level: 1 | 2 | 3 }) {
  return (
    <span className="toolbar__heading-glyph" aria-hidden="true">
      {`H${level}`}
    </span>
  );
}

function IconGlyph({ label }: { readonly label: string }) {
  return (
    <span className="toolbar__heading-glyph" aria-hidden="true">
      {label}
    </span>
  );
}

export const FORMAT_TOOLKIT_GROUPS: readonly FormatToolkitGroup[] = [
  {
    id: "emphasis",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_BOLD,
        labelKey: "commands.formatBold",
        icon: () => <Bold {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_ITALIC,
        labelKey: "commands.formatItalic",
        icon: () => <Italic {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_STRIKETHROUGH,
        labelKey: "commands.formatStrikethrough",
        icon: () => <Strikethrough {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_INLINE_CODE,
        labelKey: "commands.formatInlineCode",
        icon: () => <Code {...iconProps} />,
      },
    ],
  },
  {
    id: "headings",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_HEADING1,
        labelKey: "commands.formatHeading1",
        icon: () => <IconHeading level={1} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_HEADING2,
        labelKey: "commands.formatHeading2",
        icon: () => <IconHeading level={2} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_HEADING3,
        labelKey: "commands.formatHeading3",
        icon: () => <IconHeading level={3} />,
      },
    ],
  },
  {
    id: "lists",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_UNORDERED_LIST,
        labelKey: "commands.formatUnorderedList",
        icon: () => <List {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_ORDERED_LIST,
        labelKey: "commands.formatOrderedList",
        icon: () => <ListOrdered {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_TASK_LIST,
        labelKey: "commands.formatTaskList",
        icon: () => <ListChecks {...iconProps} />,
      },
    ],
  },
  {
    id: "insert",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_LINK,
        labelKey: "commands.formatLink",
        icon: () => <Link {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_IMAGE,
        labelKey: "commands.formatImage",
        icon: () => <Image {...iconProps} />,
      },
    ],
  },
  {
    id: "blocks",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_BLOCKQUOTE,
        labelKey: "commands.formatBlockquote",
        icon: () => <TextQuote {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_FENCED_CODE,
        labelKey: "commands.formatFencedCode",
        icon: () => <Braces {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_HORIZONTAL_RULE,
        labelKey: "commands.formatHorizontalRule",
        icon: () => <Minus {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_TABLE,
        labelKey: "commands.formatTable",
        icon: () => <Table {...iconProps} />,
      },
    ],
  },
  {
    id: "suite",
    actions: [
      {
        commandId: COMMAND_IDS.FORMAT_INLINE_MATH,
        labelKey: "commands.formatInlineMath",
        icon: () => <SquareFunction {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_DISPLAY_MATH,
        labelKey: "commands.formatDisplayMath",
        icon: () => <Sigma {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_MERMAID_FENCE,
        labelKey: "commands.formatMermaidFence",
        icon: () => <GitBranch {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_FOOTNOTE,
        labelKey: "commands.formatFootnote",
        icon: () => <Asterisk {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_HTML_DETAILS,
        labelKey: "commands.formatHtmlDetails",
        icon: () => <ChevronDown {...iconProps} />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_SUPERSCRIPT,
        labelKey: "commands.formatSuperscript",
        icon: () => <IconGlyph label="x²" />,
      },
      {
        commandId: COMMAND_IDS.FORMAT_SUBSCRIPT,
        labelKey: "commands.formatSubscript",
        icon: () => <IconGlyph label="x₂" />,
      },
    ],
  },
];

const ALERT_MENU_ACTIONS: readonly {
  readonly commandId: CommandId;
  readonly labelKey: TranslationKey;
}[] = [
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_NOTE,
    labelKey: "commands.formatAlertNote",
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_TIP,
    labelKey: "commands.formatAlertTip",
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_IMPORTANT,
    labelKey: "commands.formatAlertImportant",
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_WARNING,
    labelKey: "commands.formatAlertWarning",
  },
  {
    commandId: COMMAND_IDS.FORMAT_ALERT_CAUTION,
    labelKey: "commands.formatAlertCaution",
  },
];

function accessibleLabel(
  registry: CommandRegistry,
  commandId: CommandId,
  name: string,
): string {
  const shortcut = getDispatchableFormatShortcut(registry, commandId);
  return shortcut ? `${name} (${formatShortcut(shortcut)})` : name;
}

function runCommand(id: CommandId): void {
  void getCommandRegistry().execute(id);
}

function menuItemsForActions(
  registry: CommandRegistry,
  t: (key: TranslationKey) => string,
  actions: readonly {
    readonly commandId: CommandId;
    readonly labelKey: TranslationKey;
  }[],
): ToolbarFormatMenuItem[] {
  return actions.map((action) => ({
    id: action.commandId,
    label: accessibleLabel(registry, action.commandId, t(action.labelKey)),
    disabled: !registry.isEnabled(action.commandId),
  }));
}

function AlertFormatMenu({ registry }: { readonly registry: CommandRegistry }) {
  const { t } = useTranslation();
  const triggerLabel = t("shell.toolbar.insertAlert");
  const items = menuItemsForActions(registry, (key) => t(key), ALERT_MENU_ACTIONS);

  return (
    <ToolbarFormatMenu
      label={triggerLabel}
      icon={<Info {...iconProps} />}
      items={items}
      align="end"
      rootClassName="toolbar__format-alert"
      menuClassName="toolbar__format-alert-menu"
      itemClassName="toolbar__format-alert-menu-item"
      onSelect={runCommand}
    />
  );
}

/**
 * Collapsed-group trigger icons (TBADAPT-02):
 * emphasis → Bold SF; headings → H1 glyph (`IconHeading`); lists → bullet list SF;
 * insert → link SF; blocks → table SF; suite → function SF.
 */
function groupOverflowIcon(groupId: FormatToolbarGroupId): ReactNode {
  switch (groupId) {
    case "emphasis":
      return <Bold {...iconProps} />;
    case "headings":
      return <IconHeading level={1} />;
    case "lists":
      return <List {...iconProps} />;
    case "insert":
      return <Link {...iconProps} />;
    case "blocks":
      return <Table {...iconProps} />;
    case "suite":
      return <SquareFunction {...iconProps} />;
  }
}

function groupMenuAlign(groupId: FormatToolbarGroupId): ToolbarFormatMenuAlign {
  return groupId === "emphasis" || groupId === "headings" || groupId === "lists"
    ? "start"
    : "end";
}

function FormatGroupOverflowMenu({
  groupId,
  actions,
  registry,
  extraActions = [],
}: {
  readonly groupId: FormatToolbarGroupId;
  readonly actions: readonly FormatToolkitAction[];
  readonly registry: CommandRegistry;
  readonly extraActions?: readonly {
    readonly commandId: CommandId;
    readonly labelKey: TranslationKey;
  }[];
}) {
  const { t } = useTranslation();
  const translate = (key: TranslationKey) => t(key);
  const items = [
    ...menuItemsForActions(registry, translate, actions),
    ...menuItemsForActions(registry, translate, extraActions),
  ];

  return (
    <ToolbarFormatMenu
      label={t(FORMAT_GROUP_LABEL_KEYS[groupId])}
      icon={groupOverflowIcon(groupId)}
      items={items}
      align={groupMenuAlign(groupId)}
      onSelect={runCommand}
    />
  );
}

function FormatGroupCluster({
  group,
  groupIndex,
  collapsed,
  registry,
  labelled,
}: {
  readonly group: FormatToolkitGroup;
  readonly groupIndex: number;
  readonly collapsed: boolean;
  readonly registry: CommandRegistry;
  readonly labelled: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div
      className="toolbar__format-group"
      role={labelled ? "group" : undefined}
      data-format-group={group.id}
    >
      {groupIndex > 0 ? (
        <span className="toolbar__format-separator" aria-hidden="true" />
      ) : null}
      {collapsed ? (
        <FormatGroupOverflowMenu
          groupId={group.id}
          actions={group.actions}
          registry={registry}
          extraActions={group.id === "suite" ? ALERT_MENU_ACTIONS : undefined}
        />
      ) : (
        <>
          {group.actions.map((action) => {
            const name = t(action.labelKey);
            const label = accessibleLabel(registry, action.commandId, name);
            const Icon = action.icon;
            return (
              <IconButton
                key={action.commandId}
                className="toolbar__format-button"
                label={label}
                disabled={!registry.isEnabled(action.commandId)}
                onMouseDown={(event) => {
                  if (event.button === 0) event.preventDefault();
                }}
                onClick={() => runCommand(action.commandId)}
              >
                <Icon />
              </IconButton>
            );
          })}
          {group.id === "suite" ? <AlertFormatMenu registry={registry} /> : null}
        </>
      )}
    </div>
  );
}

export type FormattingToolbarProps = {
  /** Test override: wins over ResizeObserver / overflow policy. */
  readonly forceCollapsedGroups?: readonly string[];
};

export function FormattingToolbar({
  forceCollapsedGroups,
}: FormattingToolbarProps = {}) {
  const { t } = useTranslation();
  const registry = getCommandRegistry();
  const liveRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [, setRegistryEpoch] = useState(0);
  const { collapsedGroupIds, wrap } = useFormatToolbarOverflow(
    liveRef,
    measureRef,
    forceCollapsedGroups,
  );

  useEffect(() => {
    return registry.subscribe(() => {
      setRegistryEpoch((epoch) => epoch + 1);
    });
  }, [registry]);

  const liveClassName = wrap
    ? "toolbar__format toolbar__format--wrap"
    : "toolbar__format";

  return (
    <div
      ref={liveRef}
      className={liveClassName}
      role="group"
      aria-label={t("shell.toolbar.formatting")}
    >
      <div className="toolbar__format-measure-host" aria-hidden="true" inert>
        <div ref={measureRef} className="toolbar__format toolbar__format--measure">
          {FORMAT_TOOLKIT_GROUPS.map((group, groupIndex) => (
            <FormatGroupCluster
              key={group.id}
              group={group}
              groupIndex={groupIndex}
              collapsed={false}
              registry={registry}
              labelled={false}
            />
          ))}
        </div>
      </div>
      {FORMAT_TOOLKIT_GROUPS.map((group, groupIndex) => (
        <FormatGroupCluster
          key={group.id}
          group={group}
          groupIndex={groupIndex}
          collapsed={collapsedGroupIds.has(group.id)}
          registry={registry}
          labelled
        />
      ))}
    </div>
  );
}
