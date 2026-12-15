use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const WINDOW_STATE_FILE: &str = "window-state.json";
const MIN_WIDTH: u32 = 800;
const MIN_HEIGHT: u32 = 600;
const MIN_VISIBLE_WIDTH: u32 = 100;
const MIN_VISIBLE_HEIGHT: u32 = 40;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub monitor_name: Option<String>,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            width: 960,
            height: 640,
            x: 100,
            y: 100,
            maximized: false,
            monitor_name: None,
        }
    }
}

/// Synthetic monitor bounds for clamp unit tests and restore.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MonitorBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub name: Option<String>,
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join(WINDOW_STATE_FILE))
}

fn enforce_min_size(mut state: WindowState) -> WindowState {
    state.width = state.width.max(MIN_WIDTH);
    state.height = state.height.max(MIN_HEIGHT);
    state
}

fn rect_intersection(
    wx: i32,
    wy: i32,
    ww: u32,
    wh: u32,
    monitor: &MonitorBounds,
) -> Option<(u32, u32)> {
    let left = wx.max(monitor.x);
    let top = wy.max(monitor.y);
    let right =
        (wx.saturating_add_unsigned(ww)).min(monitor.x.saturating_add_unsigned(monitor.width));
    let bottom =
        (wy.saturating_add_unsigned(wh)).min(monitor.y.saturating_add_unsigned(monitor.height));
    if right > left && bottom > top {
        Some((
            (right - left).cast_unsigned(),
            (bottom - top).cast_unsigned(),
        ))
    } else {
        None
    }
}

fn max_intersection(state: &WindowState, monitors: &[MonitorBounds]) -> Option<(u32, u32)> {
    let mut best: Option<(u32, u32)> = None;
    for monitor in monitors {
        if let Some((w, h)) =
            rect_intersection(state.x, state.y, state.width, state.height, monitor)
        {
            let area = u64::from(w) * u64::from(h);
            let replace = match best {
                None => true,
                Some((bw, bh)) => area > u64::from(bw) * u64::from(bh),
            };
            if replace {
                best = Some((w, h));
            }
        }
    }
    best
}

fn meets_min_visibility(intersection: Option<(u32, u32)>) -> bool {
    matches!(
        intersection,
        Some((w, h)) if w >= MIN_VISIBLE_WIDTH && h >= MIN_VISIBLE_HEIGHT
    )
}

fn primary_centered_default(monitors: &[MonitorBounds]) -> WindowState {
    let Some(primary) = monitors.first() else {
        return WindowState {
            maximized: false,
            ..WindowState::default()
        };
    };
    let width = if primary.width >= MIN_WIDTH {
        WindowState::default()
            .width
            .min(primary.width)
            .max(MIN_WIDTH)
    } else {
        primary.width.max(1)
    };
    let height = if primary.height >= MIN_HEIGHT {
        WindowState::default()
            .height
            .min(primary.height)
            .max(MIN_HEIGHT)
    } else {
        primary.height.max(1)
    };
    WindowState {
        width,
        height,
        x: primary.x
            + (i32::try_from(primary.width).unwrap_or(0) - i32::try_from(width).unwrap_or(0)) / 2,
        y: primary.y
            + (i32::try_from(primary.height).unwrap_or(0) - i32::try_from(height).unwrap_or(0)) / 2,
        maximized: false,
        monitor_name: primary.name.clone(),
    }
}

fn nearest_monitor<'a>(
    state: &WindowState,
    monitors: &'a [MonitorBounds],
) -> Option<&'a MonitorBounds> {
    let mut best: Option<(&MonitorBounds, i64)> = None;
    let cx = i64::from(state.x) + i64::from(state.width) / 2;
    let cy = i64::from(state.y) + i64::from(state.height) / 2;
    for monitor in monitors {
        let mx = i64::from(monitor.x) + i64::from(monitor.width) / 2;
        let my = i64::from(monitor.y) + i64::from(monitor.height) / 2;
        let dist = (cx - mx).pow(2) + (cy - my).pow(2);
        match best {
            None => best = Some((monitor, dist)),
            Some((_, best_dist)) if dist < best_dist => best = Some((monitor, dist)),
            _ => {}
        }
    }
    best.map(|(m, _)| m)
}

fn fit_to_monitor(mut state: WindowState, monitor: &MonitorBounds) -> WindowState {
    if state.width > monitor.width {
        state.width = monitor.width.max(MIN_WIDTH.min(monitor.width)).max(1);
        if monitor.width >= MIN_WIDTH {
            state.width = state.width.max(MIN_WIDTH);
        }
    }
    if state.height > monitor.height {
        state.height = monitor.height.max(MIN_HEIGHT.min(monitor.height)).max(1);
        if monitor.height >= MIN_HEIGHT {
            state.height = state.height.max(MIN_HEIGHT);
        }
    }

    let mon_right = monitor.x.saturating_add_unsigned(monitor.width);
    let mon_bottom = monitor.y.saturating_add_unsigned(monitor.height);
    let win_right = state.x.saturating_add_unsigned(state.width);
    let win_bottom = state.y.saturating_add_unsigned(state.height);

    if state.x < monitor.x {
        state.x = monitor.x;
    } else if win_right > mon_right {
        state.x = mon_right.saturating_sub_unsigned(state.width);
    }

    if state.y < monitor.y {
        state.y = monitor.y;
    } else if win_bottom > mon_bottom {
        state.y = mon_bottom.saturating_sub_unsigned(state.height);
    }

    state.monitor_name.clone_from(&monitor.name);
    state
}

/// Clamp persisted geometry so the window keeps ≥100×40 visibility on some monitor.
pub fn clamp_to_monitors(state: WindowState, monitors: &[MonitorBounds]) -> WindowState {
    let state = enforce_min_size(state);
    if monitors.is_empty() {
        return WindowState {
            maximized: false,
            ..WindowState::default()
        };
    }

    let intersection = max_intersection(&state, monitors);
    if intersection.is_none() {
        return primary_centered_default(monitors);
    }

    let Some(target) = nearest_monitor(&state, monitors) else {
        return primary_centered_default(monitors);
    };

    let shifted = fit_to_monitor(state.clone(), target);
    let after = max_intersection(&shifted, monitors);
    if meets_min_visibility(after) {
        let mut result = shifted;
        // Preserve maximized only when the restore rect remains valid.
        result.maximized = state.maximized;
        return result;
    }

    primary_centered_default(monitors)
}

fn monitors_from_window(window: &WebviewWindow) -> Vec<MonitorBounds> {
    window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|monitor| {
            let work = monitor.work_area();
            MonitorBounds {
                x: work.position.x,
                y: work.position.y,
                width: work.size.width,
                height: work.size.height,
                name: monitor.name().cloned(),
            }
        })
        .collect()
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "window state directory missing".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let temp_path = parent.join(format!(".window-state.{}.tmp", stamp()));
    fs::write(&temp_path, content).map_err(|error| error.to_string())?;
    fs::rename(&temp_path, path).map_err(|error| {
        let _ = fs::remove_file(&temp_path);
        error.to_string()
    })
}

fn stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_millis())
}

fn capture_window_state(window: &WebviewWindow) -> Result<WindowState, String> {
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let maximized = window.is_maximized().map_err(|error| error.to_string())?;
    let monitors = monitors_from_window(window);
    let current = MonitorBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        name: None,
    };
    let monitor_name = nearest_monitor(
        &WindowState {
            width: current.width,
            height: current.height,
            x: current.x,
            y: current.y,
            maximized: false,
            monitor_name: None,
        },
        &monitors,
    )
    .and_then(|m| m.name.clone());

    Ok(clamp_to_monitors(
        WindowState {
            width: size.width,
            height: size.height,
            x: position.x,
            y: position.y,
            maximized,
            monitor_name,
        },
        &monitors,
    ))
}

fn apply_window_state(
    window: &WebviewWindow,
    state: &WindowState,
    monitors: &[MonitorBounds],
) -> Result<(), String> {
    let state = clamp_to_monitors(state.clone(), monitors);
    // Physical units — matches capture (`inner_size` / `outer_position`).
    window
        .set_size(PhysicalSize::new(state.width, state.height))
        .map_err(|error| error.to_string())?;
    window
        .set_position(PhysicalPosition::new(state.x, state.y))
        .map_err(|error| error.to_string())?;
    if state.maximized {
        window.maximize().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn window_state_read(app: AppHandle) -> Result<WindowState, String> {
    let path = state_path(&app)?;
    if !path.exists() {
        return Ok(WindowState::default());
    }

    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    match serde_json::from_slice::<WindowState>(&bytes) {
        Ok(state) => {
            let monitors = app
                .get_webview_window("main")
                .map(|window| monitors_from_window(&window))
                .unwrap_or_default();
            Ok(clamp_to_monitors(state, &monitors))
        }
        Err(_) => Ok(WindowState::default()),
    }
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn window_state_save(app: AppHandle, state: WindowState) -> Result<(), String> {
    let path = state_path(&app)?;
    let monitors = app
        .get_webview_window("main")
        .map(|window| monitors_from_window(&window))
        .unwrap_or_default();
    let serialized = serde_json::to_string_pretty(&clamp_to_monitors(state, &monitors))
        .map_err(|error| error.to_string())?;
    atomic_write(&path, &serialized)
}

pub fn restore_main_window(app: &AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };

    let path = state_path(app)?;
    let state = if path.exists() {
        let bytes = fs::read(&path).map_err(|error| error.to_string())?;
        serde_json::from_slice::<WindowState>(&bytes).unwrap_or_default()
    } else {
        WindowState::default()
    };
    let monitors = monitors_from_window(&window);
    apply_window_state(&window, &state, &monitors)
}

pub fn attach_window_listeners(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::CloseRequested { .. }
        ) {
            if let Some(window) = app_handle.get_webview_window("main") {
                if let Ok(state) = capture_window_state(&window) {
                    let _ = window_state_save(app_handle.clone(), state);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn primary() -> MonitorBounds {
        MonitorBounds {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            name: Some("Primary".into()),
        }
    }

    fn left_of_primary() -> MonitorBounds {
        MonitorBounds {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
            name: Some("Left".into()),
        }
    }

    #[test]
    fn empty_monitors_yield_safe_default() {
        let state = clamp_to_monitors(
            WindowState {
                width: 1200,
                height: 800,
                x: 5000,
                y: 5000,
                maximized: true,
                monitor_name: Some("Gone".into()),
            },
            &[],
        );
        assert_eq!(state.width, WindowState::default().width);
        assert_eq!(state.height, WindowState::default().height);
        assert!(!state.maximized);
    }

    #[test]
    fn monitor_removal_centers_default_on_primary() {
        // Saved on a removed display far to the right.
        let state = clamp_to_monitors(
            WindowState {
                width: 960,
                height: 640,
                x: 4000,
                y: 100,
                maximized: true,
                monitor_name: Some("Removed".into()),
            },
            &[primary()],
        );
        assert!(!state.maximized);
        assert_eq!(state.width, 960);
        assert_eq!(state.height, 640);
        // Centered on 1920×1080 → x=(1920-960)/2=480, y=(1080-640)/2=220
        assert_eq!(state.x, 480);
        assert_eq!(state.y, 220);
    }

    #[test]
    fn partial_off_screen_shifts_with_min_visibility() {
        let state = clamp_to_monitors(
            WindowState {
                width: 960,
                height: 640,
                x: 1800, // mostly off right edge of 1920
                y: 100,
                maximized: false,
                monitor_name: None,
            },
            &[primary()],
        );
        let intersection = max_intersection(&state, &[primary()]);
        assert!(meets_min_visibility(intersection));
        let right = state.x.saturating_add_unsigned(state.width);
        assert!(right <= 1920);
    }

    #[test]
    fn partial_off_screen_sliver_is_shifted_onto_primary() {
        // Starts with a tiny visible intersection; fit_to_monitor shifts fully on-screen.
        let state = clamp_to_monitors(
            WindowState {
                width: 800,
                height: 600,
                x: 1870, // 50px visible horizontally
                y: 1060, // 20px visible vertically
                maximized: false,
                monitor_name: None,
            },
            &[primary()],
        );
        let intersection = max_intersection(&state, &[primary()]);
        assert!(meets_min_visibility(intersection));
        assert!(state.width >= MIN_WIDTH || state.width == primary().width);
    }

    #[test]
    fn sliver_that_cannot_be_rescued_uses_primary_default() {
        // Window larger than a tiny monitor remnant simulation: use a 90×30 monitor
        // so even after fit, visibility fails the 100×40 gate → primary of the list.
        let tiny = MonitorBounds {
            x: 5000,
            y: 5000,
            width: 90,
            height: 30,
            name: Some("Tiny".into()),
        };
        let state = clamp_to_monitors(
            WindowState {
                width: 800,
                height: 600,
                x: 5000,
                y: 5000,
                maximized: false,
                monitor_name: None,
            },
            &[primary(), tiny],
        );
        // Nearest is tiny; fit shrinks but still <100×40 → primary default.
        assert_eq!(state.x, 480);
        assert_eq!(state.y, 220);
        assert!(!state.maximized);
    }

    #[test]
    fn negative_coords_on_left_monitor_remain_valid() {
        let monitors = [left_of_primary(), primary()];
        let state = clamp_to_monitors(
            WindowState {
                width: 960,
                height: 640,
                x: -1500,
                y: 100,
                maximized: false,
                monitor_name: Some("Left".into()),
            },
            &monitors,
        );
        assert!(
            state.x < 0,
            "left-monitor coords must stay negative when valid"
        );
        let intersection = max_intersection(&state, &monitors);
        assert!(meets_min_visibility(intersection));
    }

    #[test]
    fn enforce_min_size_without_blind_zero_clamp() {
        let state = enforce_min_size(WindowState {
            width: 100,
            height: 100,
            x: -20,
            y: -10,
            maximized: false,
            monitor_name: None,
        });
        assert_eq!(state.width, MIN_WIDTH);
        assert_eq!(state.height, MIN_HEIGHT);
        assert_eq!(state.x, -20);
        assert_eq!(state.y, -10);
    }
}
