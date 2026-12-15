//! Native command IDs and keyboard accelerators stay stable when the user
//! changes languages. Retitle the existing OS items without rebuilding menus.
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

const MENU_EVENT: &str = "menu://action";
const ENGLISH: &str = include_str!("../../src/infrastructure/localization/locales/en.json");

/// Locale codes select a bundled dictionary. Neither a filename nor any
/// user-provided title can cross the IPC boundary into the native menus.
pub fn dictionary(locale: &str) -> Option<&'static str> {
    match locale {
        "en" => Some(ENGLISH),
        "ru" => Some(include_str!(
            "../../src/infrastructure/localization/locales/ru.json"
        )),
        "ar" => Some(include_str!(
            "../../src/infrastructure/localization/locales/ar.json"
        )),
        "es" => Some(include_str!(
            "../../src/infrastructure/localization/locales/es.json"
        )),
        "fr" => Some(include_str!(
            "../../src/infrastructure/localization/locales/fr.json"
        )),
        "zh" => Some(include_str!(
            "../../src/infrastructure/localization/locales/zh.json"
        )),
        _ => None,
    }
}

type NativeRole = fn(&AppHandle, Option<&str>) -> tauri::Result<PredefinedMenuItem<Wry>>;

#[derive(Clone, Copy)]
enum Entry {
    // Registry ID, translation key, initial enablement, optional native shortcut.
    Command(&'static str, &'static str, bool, Option<&'static str>),
    Role(&'static str, NativeRole),
    Separator,
}

use Entry::{Command, Role, Separator};

// Keys are JSON pointers into the same resources used by the WebView.
// macOS has a dedicated application menu whose title is the product name.
const SECTIONS: &[(Option<&str>, &[Entry])] = &[
    #[cfg(target_os = "macos")]
    (
        None,
        &[
            Command("help.about", "/commands/helpAbout", true, None),
            Separator,
            Command(
                "view.settings",
                "/commands/viewSettings",
                true,
                Some("CmdOrCtrl+Comma"),
            ),
            Separator,
            Role("/nativeMenu/services", PredefinedMenuItem::services),
            Separator,
            Role("/nativeMenu/hide", PredefinedMenuItem::hide),
            Role("/nativeMenu/hideOthers", PredefinedMenuItem::hide_others),
            Role("/nativeMenu/showAll", PredefinedMenuItem::show_all),
            Separator,
            Role("/nativeMenu/quit", PredefinedMenuItem::quit),
        ],
    ),
    (
        Some("/nativeMenu/file"),
        &[
            Command("file.new", "/commands/fileNew", true, Some("CmdOrCtrl+N")),
            Command("file.open", "/commands/fileOpen", true, Some("CmdOrCtrl+O")),
            Command(
                "file.open-folder",
                "/commands/fileOpenFolder",
                true,
                Some("CmdOrCtrl+Shift+O"),
            ),
            Separator,
            Command(
                "file.save",
                "/commands/fileSave",
                false,
                Some("CmdOrCtrl+S"),
            ),
            Command(
                "file.save-as",
                "/commands/fileSaveAs",
                false,
                Some("CmdOrCtrl+Shift+S"),
            ),
            Command(
                "file.save-all",
                "/commands/fileSaveAll",
                false,
                Some("CmdOrCtrl+Alt+S"),
            ),
            Separator,
            Command("file.export-html", "/commands/fileExportHtml", false, None),
            Command(
                "file.print",
                "/commands/filePrint",
                false,
                Some("CmdOrCtrl+Alt+P"),
            ),
            Separator,
            Command(
                "file.close",
                "/commands/fileClose",
                false,
                Some("CmdOrCtrl+W"),
            ),
            Command(
                "file.reopen-closed-tab",
                "/commands/fileReopenClosedTab",
                false,
                Some("CmdOrCtrl+Shift+T"),
            ),
            #[cfg(not(target_os = "macos"))]
            Separator,
            #[cfg(not(target_os = "macos"))]
            Role("/nativeMenu/exit", PredefinedMenuItem::quit),
        ],
    ),
    (
        Some("/nativeMenu/edit"),
        &[
            Role("/commands/editUndo", PredefinedMenuItem::undo),
            Role("/commands/editRedo", PredefinedMenuItem::redo),
            Separator,
            Role("/commands/editCut", PredefinedMenuItem::cut),
            Role("/commands/editCopy", PredefinedMenuItem::copy),
            Role("/commands/editPaste", PredefinedMenuItem::paste),
            Role("/nativeMenu/selectAll", PredefinedMenuItem::select_all),
            Separator,
            Command(
                "edit.find",
                "/commands/editFind",
                false,
                Some("CmdOrCtrl+F"),
            ),
            Command(
                "search.workspace",
                "/commands/searchWorkspace",
                true,
                Some("CmdOrCtrl+Shift+F"),
            ),
        ],
    ),
    (
        Some("/nativeMenu/view"),
        &[
            Command(
                "command.palette",
                "/commands/commandPalette",
                true,
                Some("CmdOrCtrl+Shift+P"),
            ),
            Command(
                "quick.open",
                "/commands/quickOpen",
                true,
                Some("CmdOrCtrl+P"),
            ),
            Separator,
            Command(
                "view.toggle-sidebar",
                "/commands/viewToggleSidebar",
                true,
                Some("CmdOrCtrl+Alt+B"),
            ),
            Command(
                "view.toggle-editor",
                "/commands/viewToggleEditor",
                false,
                None,
            ),
            Command(
                "view.toggle-preview",
                "/commands/viewTogglePreview",
                false,
                None,
            ),
            Separator,
            Command(
                "view.panes-preview-only",
                "/commands/viewPanesPreviewOnly",
                false,
                Some("CmdOrCtrl+1"),
            ),
            Command(
                "view.panes-both",
                "/commands/viewPanesBoth",
                false,
                Some("CmdOrCtrl+2"),
            ),
            Command(
                "view.panes-editor-only",
                "/commands/viewPanesEditorOnly",
                false,
                Some("CmdOrCtrl+3"),
            ),
            Command(
                "preview.toggleLineNumbers",
                "/commands/previewToggleLineNumbers",
                false,
                None,
            ),
            Separator,
            Command("view.theme-light", "/commands/viewThemeLight", true, None),
            Command("view.theme-dark", "/commands/viewThemeDark", true, None),
            Command("view.theme-system", "/commands/viewThemeSystem", true, None),
            Separator,
            Command(
                "editor.toggleLineWrap",
                "/commands/editorToggleLineWrap",
                true,
                None,
            ),
            Command(
                "editor.toggleLineNumbers",
                "/commands/editorToggleLineNumbers",
                true,
                None,
            ),
            Command(
                "editor.toggleActiveLineHighlight",
                "/commands/editorToggleActiveLineHighlight",
                true,
                None,
            ),
            #[cfg(not(target_os = "macos"))]
            Separator,
            #[cfg(not(target_os = "macos"))]
            Command(
                "view.settings",
                "/commands/viewSettings",
                true,
                Some("CmdOrCtrl+Comma"),
            ),
        ],
    ),
    (
        Some("/nativeMenu/navigate"),
        &[
            Command(
                "navigate.back",
                "/commands/navigateBack",
                false,
                Some("CmdOrCtrl+["),
            ),
            Command(
                "navigate.forward",
                "/commands/navigateForward",
                false,
                Some("CmdOrCtrl+]"),
            ),
        ],
    ),
    (
        Some("/nativeMenu/window"),
        &[
            Role("/commands/windowMinimize", PredefinedMenuItem::minimize),
            Role("/commands/windowZoom", PredefinedMenuItem::maximize),
            #[cfg(target_os = "macos")]
            Role("/nativeMenu/fullscreen", PredefinedMenuItem::fullscreen),
            #[cfg(target_os = "macos")]
            Separator,
            #[cfg(target_os = "macos")]
            Role(
                "/nativeMenu/bringAllToFront",
                PredefinedMenuItem::bring_all_to_front,
            ),
        ],
    ),
    (
        Some("/nativeMenu/help"),
        &[
            Command(
                "help.documentation",
                "/commands/helpDocumentation",
                true,
                None,
            ),
            Command(
                "help.getting-started",
                "/commands/helpGettingStarted",
                true,
                None,
            ),
            #[cfg(not(target_os = "macos"))]
            Separator,
            #[cfg(not(target_os = "macos"))]
            Command("help.about", "/commands/helpAbout", true, None),
        ],
    ),
];

fn label<'a>(labels: &'a Value, key: &str) -> tauri::Result<&'a str> {
    labels
        .pointer(key)
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| tauri::Error::AssetNotFound(key.to_owned()))
}

/// Capture the current language once per native dialog. Never hold a lock
/// while a picker or a folder confirmation waits for the user.
#[derive(Clone)]
pub struct DialogLabels {
    pub open_file: String,
    pub markdown_files: String,
    pub save: String,
    pub open_folder: String,
    pub add_folder: String,
    pub selected_folder: String,
    confirm_folder: String,
}

impl DialogLabels {
    fn from_dictionary(labels: &Value) -> tauri::Result<Self> {
        Ok(Self {
            open_file: label(labels, "/commands/fileOpen")?
                .trim_end_matches('…')
                .to_owned(),
            markdown_files: label(labels, "/nativeDialog/markdownFiles")?.to_owned(),
            save: label(labels, "/commands/fileSave")?.to_owned(),
            open_folder: label(labels, "/commands/fileOpenFolder")?
                .trim_end_matches('…')
                .to_owned(),
            add_folder: label(labels, "/shell/sidebar/addFolder")?.to_owned(),
            selected_folder: label(labels, "/nativeDialog/selectedFolder")?.to_owned(),
            confirm_folder: label(labels, "/nativeDialog/confirmFolder")?.to_owned(),
        })
    }

    pub fn workspace_confirmation(&self, name: &str) -> String {
        // Keep the filename's direction separate from surrounding punctuation.
        self.confirm_folder
            .replace("{{name}}", &format!("\u{2068}{name}\u{2069}"))
    }
}

pub fn dialog_labels(app: &AppHandle) -> DialogLabels {
    app.state::<MenuItemHandles>()
        .dialogs
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

pub struct MenuItemHandles {
    commands: HashMap<&'static str, (&'static str, MenuItem<Wry>)>,
    headings: Vec<(&'static str, Submenu<Wry>)>,
    roles: Vec<(&'static str, PredefinedMenuItem<Wry>)>,
    dialogs: Mutex<DialogLabels>,
}

impl MenuItemHandles {
    fn new(labels: &Value) -> tauri::Result<Self> {
        Ok(Self {
            commands: HashMap::new(),
            headings: Vec::new(),
            roles: Vec::new(),
            dialogs: Mutex::new(DialogLabels::from_dictionary(labels)?),
        })
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> tauri::Result<()> {
        if let Some((_, item)) = self.commands.get(id) {
            item.set_enabled(enabled)?;
        }
        Ok(())
    }

    pub fn set_labels(&self, resource: &str) -> tauri::Result<()> {
        let labels: Value = serde_json::from_str(resource)?;
        let dialogs = DialogLabels::from_dictionary(&labels)?;
        for (key, item) in &self.headings {
            item.set_text(label(&labels, key)?)?;
        }
        for (key, item) in self.commands.values() {
            item.set_text(label(&labels, key)?)?;
        }
        for (key, item) in &self.roles {
            item.set_text(label(&labels, key)?)?;
        }
        *self.dialogs.lock().unwrap_or_else(PoisonError::into_inner) = dialogs;
        Ok(())
    }
}

pub fn build_menu(app: &AppHandle) -> tauri::Result<()> {
    let labels: Value = serde_json::from_str(ENGLISH)?;
    let mut handles = MenuItemHandles::new(&labels)?;
    let menu = Menu::new(app)?;
    for &(heading, entries) in SECTIONS {
        let title = match heading {
            Some(key) => label(&labels, key)?,
            None => "Markdown Workspace",
        };
        let submenu = Submenu::new(app, title, true)?;
        for &entry in entries {
            match entry {
                Command(id, key, enabled, accelerator) => {
                    let item =
                        MenuItem::with_id(app, id, label(&labels, key)?, enabled, accelerator)?;
                    submenu.append(&item)?;
                    handles.commands.insert(id, (key, item));
                }
                Role(key, create) => {
                    let item = create(app, Some(label(&labels, key)?))?;
                    submenu.append(&item)?;
                    handles.roles.push((key, item));
                }
                Separator => submenu.append(&PredefinedMenuItem::separator(app)?)?,
            }
        }
        menu.append(&submenu)?;
        if let Some(key) = heading {
            handles.headings.push((key, submenu));
        }
    }

    app.set_menu(menu)?;
    app.manage(handles);
    app.on_menu_event(|app, event| {
        let id = event.id().0.as_str();
        if app.state::<MenuItemHandles>().commands.contains_key(id) {
            let _ = app.emit(MENU_EVENT, id);
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn every_menu_label_is_present_in_each_dictionary() -> tauri::Result<()> {
        for locale in ["en", "ru", "ar", "es", "fr", "zh"] {
            let Some(resource) = dictionary(locale) else {
                panic!("missing locale {locale}");
            };
            let labels: Value = serde_json::from_str(resource)?;
            for &(heading, entries) in SECTIONS {
                if let Some(key) = heading {
                    label(&labels, key)?;
                }
                for &entry in entries {
                    if let Command(_, key, _, _) | Role(key, _) = entry {
                        label(&labels, key)?;
                    }
                }
            }
        }
        Ok(())
    }

    #[test]
    fn native_dialogs_follow_locale_and_keep_folder_names_literal() -> tauri::Result<()> {
        let handles = MenuItemHandles::new(&serde_json::from_str(ENGLISH)?)?;
        for locale in ["ru", "ar", "es", "fr", "zh", "en"] {
            let Some(resource) = dictionary(locale) else {
                panic!("missing locale {locale}");
            };
            handles.set_labels(resource)?;
            let labels: Value = serde_json::from_str(resource)?;
            let dialogs = handles
                .dialogs
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            assert_eq!(dialogs.save, label(&labels, "/commands/fileSave")?);
            assert_eq!(
                dialogs.markdown_files,
                label(&labels, "/nativeDialog/markdownFiles")?
            );
            assert_eq!(
                dialogs.open_file,
                label(&labels, "/commands/fileOpen")?.trim_end_matches('…')
            );
            assert_eq!(
                dialogs.open_folder,
                label(&labels, "/commands/fileOpenFolder")?.trim_end_matches('…')
            );
            assert_eq!(
                dialogs.add_folder,
                label(&labels, "/shell/sidebar/addFolder")?
            );
            assert_eq!(
                dialogs.selected_folder,
                label(&labels, "/nativeDialog/selectedFolder")?
            );
            let name = "فريق {{name}} <Notes> 2026";
            let message = dialogs.workspace_confirmation(name);
            assert!(message.contains(&format!("\u{2068}{name}\u{2069}")));
            assert_eq!(message.matches(name).count(), 1);
        }
        Ok(())
    }

    #[test]
    fn accepts_only_bundled_locale_codes() {
        for value in [
            "",
            "system",
            "ru-RU",
            "en\0",
            "../en.json",
            "Injected title",
        ] {
            assert!(dictionary(value).is_none());
        }
    }

    #[test]
    fn command_ids_and_accelerators_are_unique() {
        let mut ids = HashSet::new();
        let mut accelerators = HashSet::new();
        for &(_, entries) in SECTIONS {
            for &entry in entries {
                if let Command(id, _, _, accelerator) = entry {
                    assert!(ids.insert(id), "duplicate command {id}");
                    if let Some(chord) = accelerator {
                        assert!(accelerators.insert(chord), "duplicate shortcut {chord}");
                    }
                }
            }
        }
        assert!(!accelerators.contains("CmdOrCtrl+B"), "reserved for Bold");
    }
}
