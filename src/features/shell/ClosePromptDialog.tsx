import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { Button } from "../../components/ui/Button";
import type {
  ClosePromptChoice,
  ClosePromptState,
} from "../../application/documents/close-coordinator";
import "./ClosePromptDialog.css";

interface ClosePromptDialogProps {
  readonly prompt: ClosePromptState;
  readonly onChoice: (choice: ClosePromptChoice) => void;
}

export function ClosePromptDialog({ prompt, onChoice }: ClosePromptDialogProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const isConflict = prompt.kind === "conflict";

  useFocusTrap(containerRef, {
    initialFocusRef: cancelRef,
    onEscape: () => onChoice("cancel"),
  });

  return (
    <div
      ref={containerRef}
      className="close-prompt"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-prompt-title"
    >
      <div className="close-prompt__panel">
        <h2 id="close-prompt-title">{prompt.title}</h2>
        <p>{prompt.message}</p>
        <div className="close-prompt__actions">
          {isConflict ? (
            <Button type="button" variant="primary" onClick={() => onChoice("review")}>
              {t("shell.closePrompt.review")}
            </Button>
          ) : (
            <Button type="button" variant="primary" onClick={() => onChoice("save")}>
              {t("shell.closePrompt.save")}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => onChoice("discard")}>
            {t("shell.closePrompt.discard")}
          </Button>
          <button
            ref={cancelRef}
            type="button"
            className="ui-button ui-button--ghost"
            onClick={() => onChoice("cancel")}
          >
            {t("shell.closePrompt.cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
