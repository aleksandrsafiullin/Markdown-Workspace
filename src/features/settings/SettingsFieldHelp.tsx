import { useTranslation } from "react-i18next";
import { Tooltip } from "../../components/ui/Tooltip";
import "./SettingsFieldHelp.css";

interface SettingsFieldHelpProps {
  readonly helpId: string;
  readonly helpText: string;
  readonly label?: string;
}

export function SettingsFieldHelp({ helpId, helpText, label }: SettingsFieldHelpProps) {
  const { t } = useTranslation();
  const accessibleName = label
    ? t("settings.help.aboutField", { label })
    : t("settings.help.aboutThisSetting");

  return (
    <Tooltip
      className="settings-field-help"
      variant="help"
      id={helpId}
      content={helpText}
    >
      <button
        type="button"
        className="settings-field-help__button"
        aria-label={accessibleName}
      >
        ?
      </button>
    </Tooltip>
  );
}
