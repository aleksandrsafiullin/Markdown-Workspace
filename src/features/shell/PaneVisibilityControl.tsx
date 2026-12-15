import { PanelLeft, PanelLeftClose, PanelRight, PanelRightClose } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "../../components/ui/IconButton";
import type { PaneOrder } from "../../domain/settings/app-settings-v1";
import "./PaneVisibilityControl.css";

type PaneRole = "editor" | "preview";

const iconProps = {
  size: 16 as const,
  "aria-hidden": true as const,
};

function roleForSide(side: "left" | "right", paneOrder: PaneOrder): PaneRole {
  const leftIsEditor = paneOrder === "editor-preview";
  if (side === "left") {
    return leftIsEditor ? "editor" : "preview";
  }
  return leftIsEditor ? "preview" : "editor";
}

function isRoleVisible(
  role: PaneRole,
  editorVisible: boolean,
  previewVisible: boolean,
): boolean {
  return role === "editor" ? editorVisible : previewVisible;
}

interface PaneVisibilityControlProps {
  readonly editorVisible: boolean;
  readonly previewVisible: boolean;
  readonly paneOrder: PaneOrder;
  readonly disabled?: boolean;
  readonly onToggleLeft: () => void;
  readonly onToggleRight: () => void;
}

export function PaneVisibilityControl({
  editorVisible,
  previewVisible,
  paneOrder,
  disabled = false,
  onToggleLeft,
  onToggleRight,
}: PaneVisibilityControlProps) {
  const { t } = useTranslation();

  const leftRole = roleForSide("left", paneOrder);
  const rightRole = roleForSide("right", paneOrder);
  const leftVisible = isRoleVisible(leftRole, editorVisible, previewVisible);
  const rightVisible = isRoleVisible(rightRole, editorVisible, previewVisible);
  const leftLocked = leftVisible && !rightVisible;
  const rightLocked = rightVisible && !leftVisible;

  const roleLabel = (role: PaneRole): string =>
    t(
      role === "editor"
        ? "preview.paneVisibility.editor"
        : "preview.paneVisibility.preview",
    );

  const buttonLabel = (role: PaneRole, locked: boolean): string =>
    locked ? t("preview.paneVisibility.lastPaneRequired") : roleLabel(role);

  return (
    <div
      className="pane-visibility-control"
      role="group"
      aria-label={t("preview.paneVisibility.label")}
    >
      <IconButton
        className="pane-visibility-control__button"
        label={buttonLabel(leftRole, leftLocked)}
        aria-pressed={leftVisible}
        disabled={disabled || leftLocked}
        onClick={onToggleLeft}
      >
        {leftVisible ? (
          <PanelLeft {...iconProps} data-icon="inset-leading-half" />
        ) : (
          <PanelLeftClose {...iconProps} data-icon="inset-left-third" />
        )}
      </IconButton>
      <IconButton
        className="pane-visibility-control__button"
        label={buttonLabel(rightRole, rightLocked)}
        aria-pressed={rightVisible}
        disabled={disabled || rightLocked}
        onClick={onToggleRight}
      >
        {rightVisible ? (
          <PanelRight {...iconProps} data-icon="inset-trailing-half" />
        ) : (
          <PanelRightClose {...iconProps} data-icon="inset-right-third" />
        )}
      </IconButton>
    </div>
  );
}
