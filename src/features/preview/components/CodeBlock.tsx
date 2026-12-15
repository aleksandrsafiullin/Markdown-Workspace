import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createHighlighter, type BundledLanguage, type Highlighter } from "shiki";

interface CodeBlockProps {
  readonly code: string;
  readonly language: string;
  readonly sourceLine?: string;
}

const COPY_FEEDBACK_MS = 2000;

/** Static langs for first paint; everything else loads via `loadLanguage`. */
const BOOTSTRAP_LANGS = [
  "text",
  "javascript",
  "typescript",
  "rust",
  "json",
  "markdown",
  "bash",
  "html",
  "css",
] as const;

/** Common fence aliases → Shiki bundled ids. */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
  sh: "shell",
  shellscript: "shell",
  yml: "yaml",
  csharp: "c#",
  "c++": "cpp",
  rs: "rust",
  md: "markdown",
};

let highlighterPromise: Promise<Highlighter> | null = null;

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: [...BOOTSTRAP_LANGS],
    });
  }
  return highlighterPromise;
}

function normalizeLanguage(raw: string): string {
  const trimmed = (raw || "text").trim().toLowerCase();
  if (!trimmed) {
    return "text";
  }
  return LANGUAGE_ALIASES[trimmed] ?? trimmed;
}

function readHighlightTheme(): "github-dark" | "github-light" {
  return document.documentElement.dataset.theme === "dark"
    ? "github-dark"
    : "github-light";
}

function isLanguageLoaded(highlighter: Highlighter, lang: string): boolean {
  return highlighter.getLoadedLanguages().some((loaded) => loaded === lang);
}

async function resolveLanguage(
  highlighter: Highlighter,
  language: string,
): Promise<string> {
  const lang = normalizeLanguage(language);
  if (lang === "text" || lang === "plain" || lang === "plaintext") {
    return "text";
  }
  if (isLanguageLoaded(highlighter, lang)) {
    return lang;
  }
  try {
    await highlighter.loadLanguage(lang as BundledLanguage);
    if (isLanguageLoaded(highlighter, lang)) {
      return lang;
    }
  } catch {
    // Unknown / unloaded grammar — keep chrome, fall back to plain text.
  }
  return "text";
}

/** Test-only: drop the singleton so suites can re-bootstrap cleanly. */
export function resetCodeBlockHighlighterForTests(): void {
  highlighterPromise = null;
}

export function CodeBlock({ code, language, sourceLine }: CodeBlockProps) {
  const { t } = useTranslation();
  const [html, setHtml] = useState<string | null>(null);
  const [theme, setTheme] = useState<"github-dark" | "github-light">(
    readHighlightTheme,
  );
  const [copied, setCopied] = useState(false);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const displayLang = language || "text";
  const highlightKey = `${code}\0${language}\0${theme}`;
  const [prevHighlightKey, setPrevHighlightKey] = useState(highlightKey);
  if (prevHighlightKey !== highlightKey) {
    setPrevHighlightKey(highlightKey);
    setHtml(null);
  }

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      setTheme(readHighlightTheme());
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyResetRef.current) {
        clearTimeout(copyResetRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const highlighter = await getHighlighter();
        const lang = await resolveLanguage(highlighter, language);
        // Only Shiki HTML — never author HTML.
        const highlighted = highlighter.codeToHtml(code, { lang, theme });
        if (!cancelled) {
          setHtml(highlighted);
        }
      } catch {
        if (!cancelled) {
          setHtml(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, language, theme]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copyResetRef.current) {
        clearTimeout(copyResetRef.current);
      }
      copyResetRef.current = setTimeout(() => {
        setCopied(false);
        copyResetRef.current = null;
      }, COPY_FEEDBACK_MS);
    } catch {
      // Clipboard may be unavailable in tests / denied permission.
      setCopied(false);
    }
  }, [code]);

  return (
    <div className="code-block" data-source-line={sourceLine}>
      <div className="code-block__toolbar">
        <span className="code-block__lang">{displayLang}</span>
        <button
          type="button"
          className={
            copied ? "code-block__copy code-block__copy--copied" : "code-block__copy"
          }
          data-testid="code-block-copy"
          aria-label={
            copied ? t("preview.code.copiedAria") : t("preview.code.copyAria")
          }
          onClick={() => void copy()}
        >
          {copied ? t("preview.code.copied") : t("preview.code.copy")}
        </button>
      </div>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copied ? t("preview.code.copiedAria") : ""}
      </span>
      {html ? (
        <div
          className="code-block__highlight"
          // Security: `html` is produced only by Shiki `codeToHtml`, never from Markdown.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="code-block__fallback">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
