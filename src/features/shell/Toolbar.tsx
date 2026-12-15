import { useEffect, useState } from "react";
import { FilePen, FilePenLine, Hash } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { useUnsavedHighlightEnabled } from "../../application/editor/unsaved-highlight-ui-store";
import { useAppContext } from "../../app/providers/AppProviders";
import { useDocumentStore } from "../../application/documents/document-store";
import { getActiveDocument } from "../../domain/document/document-collection";
import { isSvgDocumentRef } from "../../domain/document/svg-filename";
import { IconButton } from "../../components/ui/IconButton";
import { FormattingToolbar } from "./FormattingToolbar";
import { HistoryToolbar } from "./HistoryToolbar";
import "./Toolbar.css";

/* Optical match to 12px format glyphs: this symbol’s viewBox is ~2× Bold’s. */
const iconProps = {
  size: 20 as const,
  "aria-hidden": true as const,
};

function UnsavedHighlightToggle() {
  const { t } = useTranslation();
  const registry = getCommandRegistry();
  const [, setRegistryEpoch] = useState(0);
  const pressed = useUnsavedHighlightEnabled();
  const label = t("shell.toolbar.showUnsavedChanges");
  const enabled = registry.isEnabled(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT);

  useEffect(() => {
    return registry.subscribe(() => {
      setRegistryEpoch((epoch) => epoch + 1);
    });
  }, [registry]);

  return (
    <IconButton
      className="toolbar__unsaved-highlight"
      label={label}
      aria-pressed={pressed}
      disabled={!enabled}
      onClick={() => {
        void registry.execute(COMMAND_IDS.VIEW_TOGGLE_UNSAVED_HIGHLIGHT);
      }}
    >
      {pressed ? (
        <FilePenLine {...iconProps} data-icon="file-pen-line" />
      ) : (
        <FilePen {...iconProps} data-icon="file-pen" />
      )}
    </IconButton>
  );
}

function PreviewLineNumbersToggle() {
  const { t } = useTranslation();
  const { settings } = useAppContext();
  const visible = useDocumentStore((state) => {
    const active = getActiveDocument(state.collection);
    return !!active?.previewVisible && !isSvgDocumentRef(active);
  });
  const registry = getCommandRegistry();
  if (!visible) return null;
  return (
    <IconButton
      className="toolbar__line-numbers"
      label={t("commands.previewToggleLineNumbers")}
      aria-pressed={settings.preview.lineNumbers}
      disabled={!registry.isEnabled(COMMAND_IDS.PREVIEW_TOGGLE_LINE_NUMBERS)}
      onClick={() => {
        void registry.execute(COMMAND_IDS.PREVIEW_TOGGLE_LINE_NUMBERS);
      }}
    >
      <Hash size={16} aria-hidden="true" />
    </IconButton>
  );
}

export function Toolbar() {
  const { t } = useTranslation();

  return (
    <div className="toolbar" role="toolbar" aria-label={t("shell.toolbar.title")}>
      <HistoryToolbar />
      <FormattingToolbar />
      <div className="toolbar__view">
        <PreviewLineNumbersToggle />
        <UnsavedHighlightToggle />
      </div>
    </div>
  );
}
