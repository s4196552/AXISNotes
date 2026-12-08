//! Exporting a note (T-319): the page renders the HTML, and this asks where to save it with
//! the system's Save dialog and writes it there. The page never names the folder, so it
//! can't write anywhere the user didn't pick.

use std::path::Path;

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};

/// A file name safe on every system: no folders, no reserved characters, not empty.
pub fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').trim();
    if cleaned.is_empty() {
        "Export".to_string()
    } else {
        cleaned.to_string()
    }
}

/// Ask where to save `content` (suggesting `file_name`), then write it. Resolves to the path
/// written, or None when the dialog was cancelled.
#[tauri::command]
pub async fn export_file(
    app: AppHandle,
    file_name: String,
    content: String,
) -> AppResult<Option<String>> {
    let name = safe_file_name(&file_name);
    let ext = Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("html")
        .to_ascii_lowercase();
    let label = match ext.as_str() {
        "html" | "htm" => "Web page",
        "md" => "Markdown",
        _ => "File",
    };
    let picked = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter(label, &[ext.as_str()])
        .blocking_save_file();
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| AppError::Io(format!("couldn't use that location: {e}")))?;
    std::fs::write(&path, content)
        .map_err(|e| AppError::Io(format!("couldn't save {}: {e}", path.display())))?;
    Ok(Some(path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_names_lose_folders_and_reserved_characters() {
        assert_eq!(safe_file_name("Biology: cells.html"), "Biology- cells.html");
        assert_eq!(safe_file_name("../../etc/passwd"), "-..-etc-passwd");
        assert_eq!(safe_file_name("  ..  "), "Export");
        assert_eq!(safe_file_name("a\u{0}b.html"), "a-b.html");
    }
}
