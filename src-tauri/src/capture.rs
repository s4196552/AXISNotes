//! Quick capture's system-wide shortcut (T-318). The page chooses the shortcut (it lives in
//! the vault's settings) and calls `set_capture_shortcut`; pressing it anywhere brings the
//! main window forward and tells the page to open the capture box. Nothing is registered
//! until the page asks, and an empty shortcut unregisters it.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::error::{AppError, AppResult};

/// Emitted to the main window when the shortcut is pressed.
pub const CAPTURE_EVENT: &str = "quick-capture";

/// The shortcut registered now, if any.
#[derive(Default)]
pub struct CaptureShortcut(Mutex<Option<Shortcut>>);

/// Read an accelerator such as `Ctrl+Alt+N` or `CommandOrControl+Shift+Space`.
pub fn parse_shortcut(accelerator: &str) -> AppResult<Shortcut> {
    accelerator
        .parse::<Shortcut>()
        .map_err(|e| AppError::Io(format!("couldn't read the shortcut \"{accelerator}\": {e}")))
}

/// Use `accelerator` as the quick-capture shortcut, replacing the previous one ("" = none).
#[tauri::command]
pub fn set_capture_shortcut(
    app: AppHandle,
    state: State<'_, CaptureShortcut>,
    accelerator: String,
) -> AppResult<()> {
    let mut current = state.0.lock().unwrap_or_else(|e| e.into_inner());
    let shortcuts = app.global_shortcut();
    if let Some(old) = current.take() {
        let _ = shortcuts.unregister(old);
    }
    let accelerator = accelerator.trim();
    if accelerator.is_empty() {
        return Ok(());
    }
    let shortcut = parse_shortcut(accelerator)?;
    shortcuts
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                    let _ = window.emit(CAPTURE_EVENT, ());
                }
            }
        })
        .map_err(|e| {
            AppError::Io(format!(
                "couldn't use {accelerator} for quick capture (another app may have it): {e}"
            ))
        })?;
    *current = Some(shortcut);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_accelerators() {
        assert!(parse_shortcut("Ctrl+Alt+N").is_ok());
        assert!(parse_shortcut("CommandOrControl+Shift+Space").is_ok());
        assert!(parse_shortcut("Ctrl+").is_err());
        assert!(parse_shortcut("Banana+Q").is_err());
    }
}
