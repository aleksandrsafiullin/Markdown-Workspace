import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AppSettingsV1, AppTheme } from "../../domain/settings/app-settings-v1";
import { logger } from "../../infrastructure/logging/logger";

export type ResolvedTheme = "light" | "dark";

interface ThemeContextValue {
  readonly themePreference: AppTheme;
  readonly resolvedTheme: ResolvedTheme;
  readonly reducedMotion: boolean;
  readonly setThemePreference: (theme: AppTheme) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function resolveTheme(theme: AppTheme, systemPrefersDark: boolean): ResolvedTheme {
  if (theme === "light") {
    return "light";
  }
  if (theme === "dark") {
    return "dark";
  }
  return systemPrefersDark ? "dark" : "light";
}

function resolveReducedMotion(
  value: AppSettingsV1["appearance"]["reducedMotion"],
  systemPrefersReduced: boolean,
): boolean {
  if (value === "on") {
    return true;
  }
  if (value === "off") {
    return false;
  }
  return systemPrefersReduced;
}

function useMediaQuery(query: string, fallback = false): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window.matchMedia !== "function") {
      return fallback;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return undefined;
    }
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

interface ThemeProviderProps {
  readonly children: ReactNode;
  readonly initialSettings: AppSettingsV1;
  readonly onSettingsChange: (settings: AppSettingsV1) => Promise<void>;
}

export function ThemeProvider({
  children,
  initialSettings,
  onSettingsChange,
}: ThemeProviderProps) {
  const systemPrefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const systemPrefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const themePreference = initialSettings.appearance.appTheme;
  const resolvedTheme = useMemo(
    () => resolveTheme(themePreference, systemPrefersDark),
    [themePreference, systemPrefersDark],
  );
  const reducedMotion = useMemo(
    () =>
      resolveReducedMotion(
        initialSettings.appearance.reducedMotion,
        systemPrefersReducedMotion,
      ),
    [initialSettings.appearance.reducedMotion, systemPrefersReducedMotion],
  );

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? "true" : "false";
  }, [reducedMotion]);

  const setThemePreference = useCallback(
    async (theme: AppTheme) => {
      await onSettingsChange({
        ...initialSettings,
        appearance: {
          ...initialSettings.appearance,
          appTheme: theme,
        },
      });
    },
    [initialSettings, onSettingsChange],
  );

  const value = useMemo(
    () => ({
      themePreference,
      resolvedTheme,
      reducedMotion,
      setThemePreference,
    }),
    [themePreference, resolvedTheme, reducedMotion, setThemePreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

export function useThemeOptional(): ThemeContextValue | null {
  return useContext(ThemeContext);
}

export function applyThemeClass(theme: ResolvedTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  logger.debug(`Theme applied: ${theme}`);
}
