import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { validateCustomCss } from "../../domain/preview/custom-css-policy";
import { SettingsFieldHelp } from "./SettingsFieldHelp";

const DEBOUNCE_MS = 300;

interface CustomCssEditorProps {
  readonly value: string;
  readonly baseId: string;
  readonly markClass: string;
  readonly onPersist: (css: string) => Promise<void>;
}

/**
 * Advanced custom CSS editor: live validation, block unsafe/oversize saves,
 * quarantine notice for invalid stored CSS without clearing draft.
 */
export function CustomCssEditor({
  value,
  baseId,
  markClass,
  onPersist,
}: CustomCssEditorProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [draft, setDraft] = useState(value);
  const [prevValue, setPrevValue] = useState(value);

  // Sync draft when settings value changes externally (e.g. Advanced reset).
  if (value !== prevValue) {
    setPrevValue(value);
    setDraft(value);
  }

  const validation = useMemo(() => validateCustomCss(draft), [draft]);
  const errors = validation.ok ? [] : validation.errors;
  const quarantined = draft.length > 0 && !validation.ok;

  const persistIfValid = useCallback(
    async (next: string) => {
      const result = validateCustomCss(next);
      if (!result.ok) {
        return;
      }
      // Persist comment-stripped normalized CSS from the validator.
      if (result.css !== value) {
        await onPersist(result.css);
      }
    },
    [onPersist, value],
  );

  useEffect(() => {
    if (draft === value) {
      return;
    }
    const timer = window.setTimeout(() => {
      void persistIfValid(draft);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, persistIfValid, value]);

  const helpId = `${baseId}-customCss-help`;
  const cssLabel = t("settings.fields.customCss.label");
  const describedBy = [
    helpId,
    errors.length > 0 ? listId : null,
    quarantined ? `${baseId}-customCss-quarantine` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={markClass}>
      <span className="settings-detail__label-line">
        <label htmlFor={`${baseId}-customCss`}>{cssLabel}</label>
        <SettingsFieldHelp
          helpId={helpId}
          helpText={t("settings.fields.customCss.description")}
          label={cssLabel}
        />
      </span>
      {quarantined ? (
        <p
          id={`${baseId}-customCss-quarantine`}
          className="settings-detail__banner settings-detail__banner--inline"
          data-testid="custom-css-quarantine"
          role="status"
        >
          {t("settings.customCss.disabledNotice")}
        </p>
      ) : null}
      <textarea
        dir="ltr"
        id={`${baseId}-customCss`}
        className="settings-detail__textarea"
        value={draft}
        rows={8}
        spellCheck={false}
        aria-invalid={errors.length > 0}
        aria-describedby={describedBy}
        data-testid="custom-css-editor"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          void persistIfValid(draft);
        }}
      />
      {errors.length > 0 ? (
        <ul
          id={listId}
          className="settings-detail__error-list"
          data-testid="custom-css-errors"
          role="alert"
        >
          {errors.map((error) => (
            <li key={error.code}>
              {t(error.messageKey as "settings.customCss.errors.import")}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
