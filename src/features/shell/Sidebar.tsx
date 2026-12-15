import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  FilePlus,
  Folder,
  FolderPlus,
  Maximize2,
  Minimize2,
  SquareArrowDown,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppContext } from "../../app/providers/AppProviders";
import { COMMAND_IDS, type CommandId } from "../../application/commands/command-ids";
import { getCommandRegistry } from "../../application/commands/command-registry";
import {
  dispatchOutlineNavigate,
  type OutlineNavigateDetail,
} from "../../application/shell/outline-navigation";
import { SIDEBAR_TOGGLE_EVENT } from "../../application/shell/sidebar-toggle";
import { ENSURE_EXPLORER_SIDEBAR_EVENT } from "../../application/shell/reveal-in-tree";
import { useDocumentStore } from "../../application/documents/document-store";
import { useWorkspaceStore } from "../../application/workspace/workspace-store";
import { WorkspaceRootConflictError } from "../../application/workspace/workspace-service";
import { IconButton } from "../../components/ui/IconButton";
import { getActiveDocument } from "../../domain/document/document-collection";
import { TauriInvokeError } from "../../infrastructure/tauri/invoke";
import type { SettingsCategoryId } from "../../application/settings/apply-settings-patch";
import { FileTree } from "../explorer/FileTree";
import { OutlinePanel } from "../outline/OutlinePanel";
import {
  DIAGNOSTICS_FOCUS_EVENT,
  SourceDiagnosticsPanel,
} from "../diagnostics/SourceDiagnosticsPanel";
import { SearchPanel } from "../search/SearchPanel";
import { SettingsSidebar } from "../settings/SettingsSidebar";
import { filterCategoriesByQuery } from "../settings/settings-categories";
import { PaneVisibilityControl } from "./PaneVisibilityControl";
import { SidebarPane, SidebarPaneGroup } from "./SidebarPaneGroup";
import type { ShellView } from "./shell-view";
import {
  readSidebarSectionExpanded,
  writeSidebarSectionExpanded,
  type SidebarSectionId,
} from "./sidebar-section-expanded";
import "./Sidebar.css";

const iconProps = {
  size: 16 as const,
  "aria-hidden": true as const,
};

const sectionChevronProps = {
  size: 11 as const,
  "aria-hidden": true as const,
  className: "sidebar__section-toggle-chevron",
};

interface SidebarSectionProps {
  readonly sectionId: SidebarSectionId;
  readonly title: string;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly className?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

function SectionHeading({
  title,
  expanded,
  onExpandedChange,
  panelId,
}: Pick<SidebarSectionProps, "title" | "expanded" | "onExpandedChange"> & {
  readonly panelId: string;
}) {
  return (
    <h3 className="sidebar__section-heading" id={`${panelId}-heading`}>
      <button
        type="button"
        className="sidebar__section-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => onExpandedChange(!expanded)}
      >
        <ChevronDown {...sectionChevronProps} />
        <span className="sidebar__section-toggle-label">{title}</span>
      </button>
    </h3>
  );
}

function SidebarSection({
  sectionId,
  title,
  expanded,
  onExpandedChange,
  className,
  action,
  children,
}: SidebarSectionProps) {
  const panelId = `sidebar-section-${sectionId}`;
  const sectionClassName = [
    "sidebar__section",
    className,
    expanded ? undefined : "sidebar__section--collapsed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <SidebarPane
      paneId={sectionId}
      title={title}
      collapsed={!expanded}
      className={sectionClassName}
    >
      <div className="sidebar__section-header" data-sidebar-header>
        <SectionHeading
          title={title}
          expanded={expanded}
          onExpandedChange={onExpandedChange}
          panelId={panelId}
        />
        {action}
      </div>
      <div
        id={panelId}
        className="sidebar__section-body"
        hidden={!expanded}
        data-sidebar-body
      >
        <div className="sidebar__section-content" data-sidebar-content>
          {children}
        </div>
      </div>
    </SidebarPane>
  );
}

function runCommand(id: CommandId): void {
  void getCommandRegistry().execute(id);
}

interface DiagnosticsSidebarSectionProps {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly floating: boolean;
  readonly onFloatingChange: (floating: boolean) => void;
  readonly onFloatingNavigate: (detail: OutlineNavigateDetail) => void;
  readonly overlayOnly?: boolean;
}

/**
 * Floating temporarily reveals the same ProblemsList, independently of
 * whether the user has folded the docked section.
 */
function DiagnosticsSidebarSection({
  expanded,
  onExpandedChange,
  floating,
  onFloatingChange,
  onFloatingNavigate,
  overlayOnly = false,
}: DiagnosticsSidebarSectionProps) {
  const { t } = useTranslation();
  const hidden = overlayOnly && !floating;
  const bodyVisible = floating || (expanded && !hidden);
  const closeInsteadOfDock = overlayOnly || !expanded;
  const title = t("shell.diagnostics.title");
  const panelId = "sidebar-diagnostics-body";
  const sectionClassName = [
    "sidebar__section",
    "sidebar__section--diagnostics",
    floating ? "sidebar__section--diagnostics-expanded" : undefined,
    bodyVisible ? undefined : "sidebar__section--collapsed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <SidebarPane
      paneId="diagnostics"
      title={title}
      collapsed={!bodyVisible}
      detached={floating || hidden}
      className={sectionClassName}
      hidden={hidden}
      data-testid="diagnostics-section"
      aria-labelledby={`${panelId}-heading`}
    >
      <div
        className="sidebar__section-header sidebar__diagnostics-header"
        data-sidebar-header
      >
        {overlayOnly ? (
          <h3 id={`${panelId}-heading`}>{title}</h3>
        ) : (
          <SectionHeading
            panelId={panelId}
            title={title}
            expanded={bodyVisible}
            onExpandedChange={(open) => {
              onExpandedChange(open);
              if (floating) onFloatingChange(false);
            }}
          />
        )}
        <IconButton
          className="sidebar__diagnostics-expand"
          label={
            !floating
              ? t("shell.diagnostics.expand")
              : closeInsteadOfDock
                ? t("shell.diagnostics.collapseAria")
                : t("shell.diagnostics.collapse")
          }
          aria-pressed={floating}
          data-testid="diagnostics-expand-toggle"
          onClick={() => onFloatingChange(!floating)}
        >
          {!floating ? (
            <Maximize2 {...iconProps} />
          ) : closeInsteadOfDock ? (
            <X {...iconProps} />
          ) : (
            <Minimize2 {...iconProps} />
          )}
        </IconButton>
      </div>
      <div
        id={panelId}
        hidden={!bodyVisible}
        className="sidebar__diagnostics-body"
        data-testid="diagnostics-body"
        data-sidebar-body
      >
        <div data-sidebar-content>
          <SourceDiagnosticsPanel
            overlayExpanded={floating}
            onNavigate={floating ? onFloatingNavigate : undefined}
          />
        </div>
      </div>
    </SidebarPane>
  );
}

function SidebarFileActions() {
  const { t } = useTranslation();
  const { settings } = useAppContext();
  const registry = getCommandRegistry();
  const [, setRegistryEpoch] = useState(0);
  const collection = useDocumentStore((state) => state.collection);
  const toggleEditorPane = useDocumentStore((state) => state.toggleEditorPane);
  const togglePreviewPane = useDocumentStore((state) => state.togglePreviewPane);
  const active = getActiveDocument(collection);
  const paneOrder = settings.appearance.paneOrder;
  const leftIsEditor = paneOrder === "editor-preview";

  useEffect(() => {
    return registry.subscribe(() => {
      setRegistryEpoch((epoch) => epoch + 1);
    });
  }, [registry]);

  const saveEnabled = registry.isEnabled(COMMAND_IDS.FILE_SAVE);

  return (
    <section
      className="sidebar__file-actions"
      role="group"
      aria-label={t("shell.sidebar.fileActions")}
    >
      <div className="sidebar__file-actions-primary">
        <IconButton
          label={t("shell.toolbar.new")}
          onClick={() => runCommand(COMMAND_IDS.FILE_NEW)}
        >
          <FilePlus {...iconProps} />
        </IconButton>
        <IconButton
          label={t("shell.toolbar.open")}
          onClick={() => runCommand(COMMAND_IDS.FILE_OPEN)}
        >
          <Folder {...iconProps} />
        </IconButton>
        <IconButton
          label={t("shell.toolbar.save")}
          disabled={!saveEnabled}
          onClick={() => runCommand(COMMAND_IDS.FILE_SAVE)}
        >
          <SquareArrowDown {...iconProps} />
        </IconButton>
      </div>
      <PaneVisibilityControl
        editorVisible={active?.editorVisible ?? false}
        previewVisible={active?.previewVisible ?? true}
        paneOrder={paneOrder}
        disabled={!active}
        onToggleLeft={() => {
          if (!active) {
            return;
          }
          if (leftIsEditor) {
            toggleEditorPane(active.id);
          } else {
            togglePreviewPane(active.id);
          }
        }}
        onToggleRight={() => {
          if (!active) {
            return;
          }
          if (leftIsEditor) {
            togglePreviewPane(active.id);
          } else {
            toggleEditorPane(active.id);
          }
        }}
      />
    </section>
  );
}

interface SidebarProps {
  readonly shellView: ShellView;
  readonly onShowDocument: () => void;
  readonly searchInputRef: React.RefObject<HTMLInputElement | null>;
  readonly settingsCategory: SettingsCategoryId;
  readonly settingsSearchQuery: string;
  readonly settingsSearchInputRef: React.RefObject<HTMLInputElement | null>;
  readonly onSettingsCategoryChange: (category: SettingsCategoryId) => void;
  readonly onSettingsSearchChange: (query: string) => void;
}

export function Sidebar({
  shellView,
  onShowDocument,
  searchInputRef,
  settingsCategory,
  settingsSearchQuery,
  settingsSearchInputRef,
  onSettingsCategoryChange,
  onSettingsSearchChange,
}: SidebarProps) {
  const { t } = useTranslation();
  const recent = useDocumentStore((state) => state.recent);
  const openRecent = useDocumentStore((state) => state.openRecent);
  const workspaceInitialized = useWorkspaceStore((state) => state.initialized);
  const initializeWorkspace = useWorkspaceStore((state) => state.initialize);
  const session = useWorkspaceStore((state) => state.session);
  const addFolder = useWorkspaceStore((state) => state.addFolder);
  const removeRoot = useWorkspaceStore((state) => state.removeRoot);
  const reorderRoots = useWorkspaceStore((state) => state.reorderRoots);
  const [sectionExpanded, setSectionExpanded] = useState(readSidebarSectionExpanded);
  const [diagnosticsFloating, setDiagnosticsFloating] = useState(false);
  const diagnosticsTrigger = useRef<HTMLElement | null>(null);
  const activeDocumentId = useDocumentStore(
    (state) => state.collection.activeDocumentId,
  );
  const pendingNavigation = useRef<OutlineNavigateDetail | null>(null);

  useEffect(() => {
    void initializeWorkspace();
  }, [initializeWorkspace]);

  useEffect(() => {
    writeSidebarSectionExpanded(sectionExpanded);
  }, [sectionExpanded]);

  const changeDiagnosticsFloating = useCallback(
    (floating: boolean) => {
      setDiagnosticsFloating(floating);
      if (floating) return;
      const trigger = diagnosticsTrigger.current;
      diagnosticsTrigger.current = null;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
      } else {
        const fallback =
          shellView === "explorer"
            ? document.querySelector<HTMLElement>(".sidebar__diagnostics-expand")
            : document.getElementById("sidebar-toggle");
        fallback?.focus({ preventScroll: true });
      }
    },
    [shellView],
  );

  const navigateFromOverlay = (detail: OutlineNavigateDetail) => {
    // Let document navigation own focus instead of returning to the status bar.
    diagnosticsTrigger.current = null;
    pendingNavigation.current = detail;
    setDiagnosticsFloating(false);
    if (shellView === "settings") onShowDocument();
  };

  useEffect(() => {
    const target = pendingNavigation.current;
    if (!target || diagnosticsFloating || shellView === "settings") return;
    pendingNavigation.current = null;
    // Wait for the document host to be visible and the docked layout restored.
    const frame = requestAnimationFrame(() => dispatchOutlineNavigate(target));
    return () => cancelAnimationFrame(frame);
  }, [diagnosticsFloating, shellView, activeDocumentId]);

  useEffect(() => {
    const onDiagnosticsFocus = () => {
      const trigger = document.activeElement;
      diagnosticsTrigger.current =
        trigger instanceof HTMLElement && trigger !== document.body ? trigger : null;
      setDiagnosticsFloating(true);
    };
    const onSidebarToggle = () => {
      diagnosticsTrigger.current = null;
      setDiagnosticsFloating(false);
    };
    const onEnsureExplorer = () => {
      setSectionExpanded((state) => (state.files ? state : { ...state, files: true }));
    };
    window.addEventListener(DIAGNOSTICS_FOCUS_EVENT, onDiagnosticsFocus, true);
    window.addEventListener(SIDEBAR_TOGGLE_EVENT, onSidebarToggle);
    window.addEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsureExplorer);
    return () => {
      window.removeEventListener(DIAGNOSTICS_FOCUS_EVENT, onDiagnosticsFocus, true);
      window.removeEventListener(SIDEBAR_TOGGLE_EVENT, onSidebarToggle);
      window.removeEventListener(ENSURE_EXPLORER_SIDEBAR_EVENT, onEnsureExplorer);
    };
  }, []);

  useEffect(() => {
    if (!diagnosticsFloating) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const section = document.getElementById("sidebar-pane-diagnostics");
      const target = event.target;
      const focusInside =
        section != null &&
        ((target instanceof Node && section.contains(target)) ||
          (document.activeElement instanceof Node &&
            section.contains(document.activeElement)));
      if (!focusInside) {
        return;
      }
      event.preventDefault();
      changeDiagnosticsFloating(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [diagnosticsFloating, changeDiagnosticsFloating]);

  const setSectionOpen = (id: SidebarSectionId, expanded: boolean) => {
    setSectionExpanded((prev) => ({ ...prev, [id]: expanded }));
  };

  const settingsFilter = useMemo(
    () =>
      filterCategoriesByQuery(settingsSearchQuery, (key) =>
        t(key as "settings.categories.general"),
      ),
    [settingsSearchQuery, t],
  );

  useEffect(() => {
    if (shellView !== "settings") {
      return;
    }
    if (!settingsFilter.matchedCategoryIds.includes(settingsCategory)) {
      const first = settingsFilter.matchedCategoryIds[0];
      if (first) {
        onSettingsCategoryChange(first);
      }
    }
  }, [
    shellView,
    settingsCategory,
    settingsFilter.matchedCategoryIds,
    onSettingsCategoryChange,
  ]);

  const handleAddFolder = async () => {
    try {
      await addFolder();
    } catch (error) {
      if (error instanceof WorkspaceRootConflictError) {
        window.dispatchEvent(
          new CustomEvent("workspace-error", {
            detail: t(
              error.conflict === "duplicate"
                ? "errors.workspaceDuplicateRoot"
                : "errors.workspaceNestedRoot",
            ),
          }),
        );
        return;
      }
      if (error instanceof TauriInvokeError) {
        window.dispatchEvent(
          new CustomEvent("workspace-error", {
            detail: t(error.dto.messageKey as "errors.workspaceDuplicateRoot"),
          }),
        );
      }
    }
  };

  const moveRoot = async (index: number, direction: "up" | "down") => {
    const roots = session.roots;
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= roots.length) {
      return;
    }
    const ordered = [...roots];
    const [moved] = ordered.splice(index, 1);
    ordered.splice(targetIndex, 0, moved);
    await reorderRoots(ordered.map((root) => root.id));
  };

  const diagnostics = (
    <DiagnosticsSidebarSection
      expanded={sectionExpanded.diagnostics}
      onExpandedChange={(expanded) => setSectionOpen("diagnostics", expanded)}
      floating={diagnosticsFloating}
      onFloatingChange={changeDiagnosticsFloating}
      onFloatingNavigate={navigateFromOverlay}
      overlayOnly={shellView !== "explorer"}
    />
  );

  if (shellView === "settings") {
    return (
      <aside className="sidebar" aria-label={t("settings.title")}>
        <SettingsSidebar
          activeCategory={settingsCategory}
          searchQuery={settingsSearchQuery}
          onSearchChange={onSettingsSearchChange}
          onCategoryChange={onSettingsCategoryChange}
          searchInputRef={settingsSearchInputRef}
        />
        {/* Keep diagnostics mounted so status-bar focus still works in Settings. */}
        {diagnostics}
      </aside>
    );
  }

  return (
    <aside
      className="sidebar"
      aria-label={t(
        shellView === "search" ? "shell.search.title" : "shell.sidebar.title",
      )}
    >
      <SidebarFileActions />
      <SidebarPaneGroup
        enabled={shellView !== "search"}
        title={
          shellView === "search" ? t("shell.search.title") : t("shell.sidebar.title")
        }
      >
        {shellView === "search" ? (
          <SearchPanel inputRef={searchInputRef} />
        ) : (
          <>
            <SidebarSection
              sectionId="roots"
              title={t("shell.sidebar.roots")}
              expanded={sectionExpanded.roots}
              onExpandedChange={(expanded) => setSectionOpen("roots", expanded)}
              action={
                <IconButton
                  label={t("shell.sidebar.addFolder")}
                  onClick={() => void handleAddFolder()}
                  disabled={!workspaceInitialized}
                >
                  <FolderPlus {...iconProps} />
                </IconButton>
              }
            >
              {session.roots.length === 0 ? (
                <p className="sidebar__empty">{t("shell.sidebar.rootsEmpty")}</p>
              ) : (
                <ul className="sidebar__list">
                  {session.roots.map((root, index) => (
                    <li key={root.id} className="sidebar__root-item">
                      <span
                        className={
                          root.authorized
                            ? "sidebar__root-label"
                            : "sidebar__root-label sidebar__root-label--unavailable"
                        }
                      >
                        <bdi>{root.displayName}</bdi>
                        {!root.authorized ? (
                          <span className="sidebar__root-status">
                            {t("shell.sidebar.rootUnavailable")}
                          </span>
                        ) : null}
                      </span>
                      <div className="sidebar__root-actions">
                        <button
                          type="button"
                          className="sidebar__root-move"
                          aria-label={t("shell.sidebar.moveRootUp", {
                            name: root.displayName,
                          })}
                          disabled={index === 0}
                          onClick={() => void moveRoot(index, "up")}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="sidebar__root-move"
                          aria-label={t("shell.sidebar.moveRootDown", {
                            name: root.displayName,
                          })}
                          disabled={index === session.roots.length - 1}
                          onClick={() => void moveRoot(index, "down")}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="sidebar__root-remove"
                          aria-label={t("shell.sidebar.removeRoot", {
                            name: root.displayName,
                          })}
                          onClick={() => void removeRoot(root.id)}
                        >
                          {t("shell.sidebar.removeRootAction")}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SidebarSection>
            <SidebarSection
              sectionId="files"
              title={t("shell.fileTree.title")}
              expanded={sectionExpanded.files}
              onExpandedChange={(expanded) => setSectionOpen("files", expanded)}
              className="sidebar__section--tree"
            >
              <FileTree />
            </SidebarSection>
            <SidebarSection
              sectionId="outline"
              title={t("shell.outline.title")}
              expanded={sectionExpanded.outline}
              onExpandedChange={(expanded) => setSectionOpen("outline", expanded)}
              className="sidebar__section--outline"
            >
              <OutlinePanel />
            </SidebarSection>
            <SidebarSection
              sectionId="recent"
              title={t("shell.sidebar.recent")}
              expanded={sectionExpanded.recent}
              onExpandedChange={(expanded) => setSectionOpen("recent", expanded)}
            >
              {recent.items.length === 0 ? (
                <p className="sidebar__empty">{t("shell.sidebar.empty")}</p>
              ) : (
                <ul className="sidebar__list">
                  {recent.items.map((item) => (
                    <li key={item.canonicalPath}>
                      <button
                        type="button"
                        className="sidebar__item"
                        onClick={() => void openRecent(item.canonicalPath)}
                      >
                        <bdi>{item.displayName}</bdi>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SidebarSection>
          </>
        )}
        {/* Keep diagnostics mounted across shell views so status count stays live. */}
        {diagnostics}
      </SidebarPaneGroup>
    </aside>
  );
}
