import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityRail } from "./ActivityRail";
import { ContentRegion } from "./ContentRegion";
import { ResizablePanel } from "./ResizablePanel";
import { Sidebar } from "./Sidebar";
import { DIAGNOSTICS_FOCUS_EVENT } from "../diagnostics/SourceDiagnosticsPanel";
import {
  readSidebarLayout,
  writeSidebarLayout,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
} from "./sidebar-layout";
import { StatusBar } from "./StatusBar";
import { TabStrip } from "./TabStrip";
import { Toolbar } from "./Toolbar";
import {
  requestSearchPanelFocus,
  requestSettingsFocus,
  SEARCH_PANEL_FOCUS_EVENT,
  SETTINGS_FOCUS_EVENT,
  type ShellView,
} from "./shell-view";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";
import { useQuickOpen } from "../../application/quick-open/use-quick-open";
import { useCommandPalette } from "../../application/commands/use-command-palette";
import { QUICK_OPEN_FOCUS_EVENT } from "../../application/shell/quick-open-focus";
import { COMMAND_PALETTE_FOCUS_EVENT } from "../../application/commands/command-palette-focus";
import {
  requestSidebarToggle,
  SIDEBAR_TOGGLE_EVENT,
} from "../../application/shell/sidebar-toggle";
import { ENSURE_EXPLORER_SIDEBAR_EVENT } from "../../application/shell/reveal-in-tree";
import { HELP_DOCUMENTATION_FOCUS_EVENT } from "../../application/help/help-focus";
import { ONBOARDING_FOCUS_EVENT } from "../../application/help/onboarding-focus";
import { ABOUT_FOCUS_EVENT } from "../../application/about/about-focus";
import { navigationHistoryService } from "../../application/navigation/navigation-history-store";
import { useDocumentStore } from "../../application/documents/document-store";
import { useWorkspaceStore } from "../../application/workspace/workspace-store";
import { useAppContext } from "../../app/providers/AppProviders";
import { QuickOpenDialog } from "../quick-open/QuickOpenDialog";
import { CommandPaletteDialog } from "../command-palette/CommandPaletteDialog";
import { HelpHubDialog } from "../help/HelpHubDialog";
import { OnboardingDialog } from "../help/OnboardingDialog";
import { AboutDialog, type AboutDialogMode } from "../about/AboutDialog";
import { HtmlExportHost } from "../export/HtmlExportHost";
import { PrintViewHost } from "../print/PrintViewHost";
import { StartupArgsHost } from "./StartupArgsHost";
import { requestPrintViewFocus } from "../../application/print/print-view-focus";
import { tryDispatchFormatShortcut } from "../../application/commands/format-shortcut-dispatcher";
import { getCommandRegistry } from "../../application/commands/command-registry";
import { dispatchWindowsMenuShortcut } from "../../application/commands/menu-shortcut-map";
import { COMMAND_IDS } from "../../application/commands/command-ids";
import { isTauri } from "../../infrastructure/tauri/is-tauri";
import type { SettingsFocusDetail } from "../../application/shell/settings-focus";
import "./AppShell.css";

export function AppShell() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppContext();
  const [sidebar, setSidebar] = useState(readSidebarLayout);
  const [shellView, setShellView] = useState<ShellView>("explorer");
  const [settingsCategory, setSettingsCategory] =
    useState<SettingsCategoryId>("general");
  const [settingsSearchQuery, setSettingsSearchQuery] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [aboutMode, setAboutMode] = useState<AboutDialogMode>("application");
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const settingsSearchInputRef = useRef<HTMLInputElement>(null);
  const recentItems = useDocumentStore((state) => state.recent.items);
  const workspaceRoots = useWorkspaceStore((state) => state.session.roots);
  const roots = useMemo(
    () =>
      workspaceRoots
        .filter((root) => root.authorized)
        .map((root) => root.canonicalPath),
    [workspaceRoots],
  );
  const recentPaths = useMemo(
    () => recentItems.map((item) => item.canonicalPath),
    [recentItems],
  );
  const quickOpen = useQuickOpen(roots, recentPaths, async (path) => {
    await navigationHistoryService.navigateTo({ path, source: "quick-open" });
  });
  const palette = useCommandPalette();
  const openQuickOpen = quickOpen.open;
  const closeQuickOpen = quickOpen.close;
  const openPalette = palette.open;
  const closePalette = palette.close;

  const showSidebar = useCallback(() => {
    setSidebar((value) => (value.collapsed ? { ...value, collapsed: false } : value));
  }, []);

  useEffect(() => {
    writeSidebarLayout(sidebar);
  }, [sidebar]);

  const dismissOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    if (!settings.onboardingDismissed) {
      void updateSettings({ ...settings, onboardingDismissed: true });
    }
  }, [settings, updateSettings]);

  const showOnboarding = useCallback(() => {
    setHelpOpen(false);
    setAboutOpen(false);
    setOnboardingOpen(true);
  }, []);

  useEffect(() => {
    const onFocusSearch = () => {
      showSidebar();
      setShellView("search");
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };
    window.addEventListener(SEARCH_PANEL_FOCUS_EVENT, onFocusSearch);
    return () => {
      window.removeEventListener(SEARCH_PANEL_FOCUS_EVENT, onFocusSearch);
    };
  }, [showSidebar]);

  useEffect(() => {
    const onFocusSettings = (event: Event) => {
      const detail = (event as CustomEvent<SettingsFocusDetail>).detail;
      showSidebar();
      setShellView("settings");
      if (detail?.category) {
        setSettingsCategory(detail.category);
      }
      window.requestAnimationFrame(() => {
        settingsSearchInputRef.current?.focus();
      });
    };
    window.addEventListener(SETTINGS_FOCUS_EVENT, onFocusSettings);
    return () => {
      window.removeEventListener(SETTINGS_FOCUS_EVENT, onFocusSettings);
    };
  }, [showSidebar]);

  useEffect(() => {
    const onFocusAbout = () => {
      closeQuickOpen();
      closePalette();
      setHelpOpen(false);
      setOnboardingOpen(false);
      setAboutMode("application");
      setAboutOpen(true);
    };
    window.addEventListener(ABOUT_FOCUS_EVENT, onFocusAbout);
    return () => {
      window.removeEventListener(ABOUT_FOCUS_EVENT, onFocusAbout);
    };
  }, [closePalette, closeQuickOpen]);

  useEffect(() => {
    const onFocusQuickOpen = () => {
      closePalette();
      setHelpOpen(false);
      setAboutOpen(false);
      openQuickOpen();
    };
    window.addEventListener(QUICK_OPEN_FOCUS_EVENT, onFocusQuickOpen);
    return () => {
      window.removeEventListener(QUICK_OPEN_FOCUS_EVENT, onFocusQuickOpen);
    };
  }, [closePalette, openQuickOpen]);

  useEffect(() => {
    const onFocusPalette = () => {
      closeQuickOpen();
      setHelpOpen(false);
      setAboutOpen(false);
      openPalette();
    };
    window.addEventListener(COMMAND_PALETTE_FOCUS_EVENT, onFocusPalette);
    return () => {
      window.removeEventListener(COMMAND_PALETTE_FOCUS_EVENT, onFocusPalette);
    };
  }, [closeQuickOpen, openPalette]);

  useEffect(() => {
    const onFocusHelp = () => {
      closeQuickOpen();
      closePalette();
      setAboutOpen(false);
      setHelpOpen(true);
    };
    window.addEventListener(HELP_DOCUMENTATION_FOCUS_EVENT, onFocusHelp);
    return () => {
      window.removeEventListener(HELP_DOCUMENTATION_FOCUS_EVENT, onFocusHelp);
    };
  }, [closePalette, closeQuickOpen]);

  useEffect(() => {
    const onFocusOnboarding = () => {
      closeQuickOpen();
      closePalette();
      setHelpOpen(false);
      setAboutOpen(false);
      setOnboardingOpen(true);
    };
    window.addEventListener(ONBOARDING_FOCUS_EVENT, onFocusOnboarding);
    return () => {
      window.removeEventListener(ONBOARDING_FOCUS_EVENT, onFocusOnboarding);
    };
  }, [closePalette, closeQuickOpen]);

  useEffect(() => {
    const onToggleSidebar = () => {
      if (document.getElementById("sidebar-panel")?.contains(document.activeElement)) {
        document.getElementById("sidebar-toggle")?.focus();
      }
      setSidebar((value) => ({ ...value, collapsed: !value.collapsed }));
    };
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, onToggleSidebar);
    window.addEventListener(DIAGNOSTICS_FOCUS_EVENT, showSidebar);
    return () => {
      window.removeEventListener(SIDEBAR_TOGGLE_EVENT, onToggleSidebar);
      window.removeEventListener(DIAGNOSTICS_FOCUS_EVENT, showSidebar);
    };
  }, [showSidebar]);

  useEffect(() => {
    const onEnsureExplorer = () => {
      showSidebar();
      setShellView("explorer");
    };
    window.addEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsureExplorer);
    return () => {
      window.removeEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsureExplorer);
    };
  }, [showSidebar]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (
        event.ctrlKey &&
        isTauri() &&
        navigator.platform.startsWith("Win") &&
        shellView !== "settings" &&
        !document.querySelector('[aria-modal="true"], dialog[open]') &&
        dispatchWindowsMenuShortcut(event, getCommandRegistry())
      ) {
        return;
      }
      // Tauri dispatches this toggle from its native menu. Running it twice
      // would immediately undo the user's action. AltGr is text input.
      if (
        mod &&
        event.altKey &&
        !event.shiftKey &&
        (event.key.toLowerCase() === "b" || event.code === "KeyB") &&
        !event.getModifierState("AltGraph") &&
        !event.isComposing &&
        !event.defaultPrevented &&
        !isTauri() &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        event.preventDefault();
        if (!event.repeat) {
          void getCommandRegistry().execute(COMMAND_IDS.VIEW_TOGGLE_SIDEBAR);
        }
        return;
      }
      const findKey = event.key.toLowerCase() === "f" || event.code === "KeyF";
      if (
        mod &&
        findKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.isComposing &&
        shellView !== "settings" &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        // CodeMirror consumes its own Find chord; other surfaces need a global route.
        if (!event.defaultPrevented) {
          const registry = getCommandRegistry();
          if (registry.isEnabled(COMMAND_IDS.EDIT_FIND)) {
            event.preventDefault();
            void registry.execute(COMMAND_IDS.EDIT_FIND);
          }
        }
        return;
      }
      // Alt+P can produce a non-"p" key value (e.g. macOS "π"), so fall back to code.
      const printKey = event.key.toLowerCase() === "p" || event.code === "KeyP";
      // Print (Mod+Alt+P) is checked first: Quick Open must not swallow the Alt chord.
      if (mod && event.altKey && !event.shiftKey && printKey) {
        event.preventDefault();
        closeQuickOpen();
        closePalette();
        setHelpOpen(false);
        setAboutOpen(false);
        requestPrintViewFocus();
        return;
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        closeQuickOpen();
        setHelpOpen(false);
        setAboutOpen(false);
        openPalette();
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        closePalette();
        setHelpOpen(false);
        setAboutOpen(false);
        openQuickOpen();
        return;
      }
      if (mod && event.shiftKey && !event.altKey && findKey) {
        event.preventDefault();
        requestSearchPanelFocus();
        return;
      }
      // FR-EDIT-005: format.* chords → registry.execute (C1); preserve chords above.
      if (
        shellView !== "settings" &&
        !document.querySelector('[aria-modal="true"], dialog[open]') &&
        tryDispatchFormatShortcut({ registry: getCommandRegistry(), event })
      ) {
        return;
      }
      if (event.key === "Escape" && quickOpen.isOpen) {
        event.preventDefault();
        closeQuickOpen();
      }
      if (event.key === "Escape" && palette.isOpen) {
        event.preventDefault();
        closePalette();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    closePalette,
    closeQuickOpen,
    openPalette,
    openQuickOpen,
    palette.isOpen,
    quickOpen.isOpen,
    shellView,
  ]);

  const handleShellViewChange = (view: ShellView) => {
    if (view === "search") {
      requestSearchPanelFocus();
      return;
    }
    if (view === "settings") {
      requestSettingsFocus();
      return;
    }
    showSidebar();
    setShellView(view);
  };

  const openAuthorAbout = () => {
    closeQuickOpen();
    closePalette();
    setHelpOpen(false);
    setOnboardingOpen(false);
    setAboutMode("author");
    setAboutOpen(true);
  };

  return (
    <div className="app-shell">
      <QuickOpenDialog quickOpen={quickOpen} />
      <CommandPaletteDialog palette={palette} />
      {helpOpen ? (
        <HelpHubDialog
          onClose={() => setHelpOpen(false)}
          onShowOnboarding={showOnboarding}
        />
      ) : null}
      {onboardingOpen ? <OnboardingDialog onDismiss={dismissOnboarding} /> : null}
      {aboutOpen ? (
        <AboutDialog mode={aboutMode} onClose={() => setAboutOpen(false)} />
      ) : null}
      <HtmlExportHost />
      <PrintViewHost />
      <StartupArgsHost />
      <ActivityRail
        active={shellView}
        sidebarCollapsed={sidebar.collapsed}
        onToggleSidebar={requestSidebarToggle}
        onChange={handleShellViewChange}
        onAbout={openAuthorAbout}
      />
      <ResizablePanel
        id="sidebar-panel"
        label={t("shell.sidebar.resize")}
        minWidth={SIDEBAR_MIN_WIDTH}
        maxWidth={SIDEBAR_MAX_WIDTH}
        defaultWidth={SIDEBAR_DEFAULT_WIDTH}
        width={sidebar.width}
        onWidthChange={(width) => setSidebar((value) => ({ ...value, width }))}
        collapsed={sidebar.collapsed}
      >
        <Sidebar
          shellView={shellView}
          onShowDocument={() => setShellView("explorer")}
          searchInputRef={searchInputRef}
          settingsCategory={settingsCategory}
          settingsSearchQuery={settingsSearchQuery}
          settingsSearchInputRef={settingsSearchInputRef}
          onSettingsCategoryChange={setSettingsCategory}
          onSettingsSearchChange={setSettingsSearchQuery}
        />
      </ResizablePanel>
      <div className="app-shell__main">
        {shellView !== "settings" ? <TabStrip /> : null}
        {shellView !== "settings" ? <Toolbar /> : null}
        <ContentRegion
          shellView={shellView}
          settingsCategory={settingsCategory}
          settingsSearchQuery={settingsSearchQuery}
        />
        <StatusBar />
      </div>
    </div>
  );
}
