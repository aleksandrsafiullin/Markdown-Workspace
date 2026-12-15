import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/Button";
import "./StartupErrorScreen.css";

interface StartupErrorScreenProps {
  readonly error: Error;
}

export function StartupErrorScreen({ error }: StartupErrorScreenProps) {
  const { t } = useTranslation();

  return (
    <div className="startup-error" role="alert">
      <h1>{t("errors.startupTitle")}</h1>
      <p>{t("errors.startupDescription")}</p>
      <pre className="startup-error__details">{error.message}</pre>
      <Button type="button" onClick={() => window.location.reload()}>
        {t("errors.reload")}
      </Button>
    </div>
  );
}
