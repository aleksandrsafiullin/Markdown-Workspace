import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTrap } from "../../components/a11y/focus-trap";
import { processMarkdown } from "../preview/pipeline/markdown-pipeline";
import { renderHastToReact } from "../preview/render-hast";
import type { PreviewContextValue } from "../preview/preview-context";
import privacyMarkdownEn from "../../../docs/user/privacy.md?raw";
import privacyMarkdownRu from "../../../docs/user/ru/privacy.md?raw";
import dataSafetyMarkdownEn from "../../../docs/user/data-safety-and-recovery.md?raw";
import dataSafetyMarkdownRu from "../../../docs/user/ru/data-safety-and-recovery.md?raw";
import {
  resolveLocale,
  type SupportedLocale,
} from "../../infrastructure/localization/i18n";
import privacyMarkdownAr from "../../../docs/user/ar/privacy.md?raw";
import dataSafetyMarkdownAr from "../../../docs/user/ar/data-safety-and-recovery.md?raw";
import privacyMarkdownEs from "../../../docs/user/es/privacy.md?raw";
import dataSafetyMarkdownEs from "../../../docs/user/es/data-safety-and-recovery.md?raw";
import privacyMarkdownFr from "../../../docs/user/fr/privacy.md?raw";
import dataSafetyMarkdownFr from "../../../docs/user/fr/data-safety-and-recovery.md?raw";
import privacyMarkdownZh from "../../../docs/user/zh/privacy.md?raw";
import dataSafetyMarkdownZh from "../../../docs/user/zh/data-safety-and-recovery.md?raw";
import "./HelpArticleDialog.css";

export type HelpArticleId = "privacy" | "data-safety";

interface HelpArticleDialogProps {
  readonly articleId: HelpArticleId;
  readonly onClose: () => void;
}

const ARTICLES_BY_LOCALE: Record<SupportedLocale, Record<HelpArticleId, string>> = {
  en: {
    privacy: privacyMarkdownEn,
    "data-safety": dataSafetyMarkdownEn,
  },
  ru: {
    privacy: privacyMarkdownRu,
    "data-safety": dataSafetyMarkdownRu,
  },
  ar: { privacy: privacyMarkdownAr, "data-safety": dataSafetyMarkdownAr },
  es: { privacy: privacyMarkdownEs, "data-safety": dataSafetyMarkdownEs },
  fr: { privacy: privacyMarkdownFr, "data-safety": dataSafetyMarkdownFr },
  zh: { privacy: privacyMarkdownZh, "data-safety": dataSafetyMarkdownZh },
};

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly content: React.ReactNode };

interface ArticleLoadState {
  readonly key: string;
  readonly state: LoadState;
}

export function HelpArticleDialog({ articleId, onClose }: HelpArticleDialogProps) {
  const { t, i18n } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const articleLocale = resolveLocale("system", i18n.language);
  const markdown = ARTICLES_BY_LOCALE[articleLocale][articleId];
  const articleKey = `${articleLocale}:${articleId}`;
  const [articleLoad, setArticleLoad] = useState<ArticleLoadState>({
    key: "",
    state: { status: "loading" },
  });
  const loadState =
    articleLoad.key === articleKey ? articleLoad.state : { status: "loading" as const };

  const title =
    articleId === "privacy"
      ? t("settings.privacy.helpPrivacy")
      : t("settings.privacy.helpDataSafety");

  const previewContext = useMemo<PreviewContextValue>(
    () => ({
      documentId: null,
      documentPath: null,
      markdown,
      remoteImagePolicy: "block",
      remoteImageAllowlistRevision: 0,
      onOpenMarkdown: () => undefined,
      onNavigateAnchor: () => undefined,
    }),
    [markdown],
  );

  useFocusTrap(containerRef, {
    initialFocusRef: closeRef,
    onEscape: onClose,
  });

  useEffect(() => {
    let cancelled = false;
    void processMarkdown(markdown, { showFrontMatter: false })
      .then((result) => {
        if (cancelled) {
          return;
        }
        setArticleLoad({
          key: articleKey,
          state: {
            status: "ready",
            content: renderHastToReact(result.hast, previewContext),
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setArticleLoad({ key: articleKey, state: { status: "error" } });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [articleKey, markdown, previewContext]);

  return (
    <div
      ref={containerRef}
      className="help-article"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-article-title"
      data-testid="help-article-dialog"
      data-article-locale={articleLocale}
    >
      <div className="help-article__panel">
        <header className="help-article__header">
          <h2 id="help-article-title">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="ui-button ui-button--ghost"
            onClick={onClose}
            aria-label={t("settings.help.close")}
          >
            {t("settings.help.close")}
          </button>
        </header>
        <div className="help-article__body preview-content">
          {loadState.status === "error" ? <p>{t("settings.help.loadError")}</p> : null}
          {loadState.status === "loading" ? <p>{t("settings.help.loading")}</p> : null}
          {loadState.status === "ready" ? loadState.content : null}
        </div>
      </div>
    </div>
  );
}
