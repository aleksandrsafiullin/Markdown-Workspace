import type { ReactElement } from "react";
import {
  Folder,
  Info,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { IconButton } from "../../components/ui/IconButton";
import { formatShortcut, isApplePlatform } from "../help/format-shortcut";
import type { ShellView } from "./shell-view";
import "./ActivityRail.css";

const iconProps = {
  size: 16 as const,
  "aria-hidden": true as const,
};

interface ActivityRailProps {
  readonly active: ShellView;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onChange: (view: ShellView) => void;
  readonly onAbout: () => void;
}

export function ActivityRail({
  active,
  sidebarCollapsed,
  onToggleSidebar,
  onChange,
  onAbout,
}: ActivityRailProps) {
  const { t } = useTranslation();
  const sidebarLabel = t(
    sidebarCollapsed ? "shell.sidebar.show" : "shell.sidebar.hide",
  );
  const shortcut = getCommandRegistry().get(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR)
    ?.shortcuts[0];

  const items: {
    id: ShellView;
    label: string;
    icon: ReactElement;
  }[] = [
    {
      id: "explorer",
      label: t("shell.activityRail.explorer"),
      icon: <Folder {...iconProps} />,
    },
    {
      id: "search",
      label: t("shell.activityRail.search"),
      icon: <Search {...iconProps} />,
    },
    {
      id: "settings",
      label: t("shell.activityRail.settings"),
      icon: <Settings {...iconProps} />,
    },
  ];

  return (
    <nav className="activity-rail" aria-label={t("shell.activityRail.label")}>
      <div className="activity-rail__primary" data-testid="activity-rail-primary">
        <IconButton
          id="sidebar-toggle"
          className="activity-rail__sidebar-toggle"
          label={
            shortcut ? `${sidebarLabel} (${formatShortcut(shortcut)})` : sidebarLabel
          }
          aria-label={sidebarLabel}
          aria-keyshortcuts={shortcut?.replace(
            "Mod",
            isApplePlatform() ? "Meta" : "Control",
          )}
          aria-controls="sidebar-panel"
          aria-expanded={!sidebarCollapsed}
          onClick={onToggleSidebar}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen {...iconProps} />
          ) : (
            <PanelLeftClose {...iconProps} />
          )}
        </IconButton>
        {items.map((item) => (
          <IconButton
            key={item.id}
            label={item.label}
            aria-pressed={
              active === item.id && (!sidebarCollapsed || item.id === "settings")
            }
            onClick={() => onChange(item.id)}
          >
            {item.icon}
          </IconButton>
        ))}
      </div>
      <div className="activity-rail__footer" data-testid="activity-rail-footer">
        <IconButton
          className="activity-rail__about"
          label={t("shell.activityRail.aboutMe")}
          onClick={onAbout}
        >
          <Info {...iconProps} />
        </IconButton>
      </div>
    </nav>
  );
}
