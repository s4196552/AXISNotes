//! Version history (T-320): earlier versions of notes, grids and canvases, kept outside the
//! notes in `<vault>/.axisnotes/history/`. Each file has a folder named after a hash of its
//! path, holding `path.txt` (the file's vault path, so renames can follow it) and one
//! `<unix ms>.txt` per version.
//!
//! Before the app saves over a file, the version on disk is kept if the newest kept version
//! is at least `INTERVAL_MS` old (so a long editing session keeps one version every few
//! minutes, not one per keystroke) and differs from it. Restoring keeps the current text
//! first. At most `MAX_VERSIONS` per file; the oldest go first. History is a convenience
//! copy: failing to keep a version never stops a save.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::vault::{Vault, META_DIR};

pub const INTERVAL_MS: u64 = 5 * 60 * 1000;
pub const MAX_VERSIONS: usize = 100;
/// Bigger files aren't copied (a huge grid would fill the disk quickly).
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const PATH_FILE: &str = "path.txt";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    /// The version's id: when it was kept, in Unix milliseconds, as text.
    pub id: String,
    pub saved_ms: u64,
    pub size: u64,
}

/// Files with history: notes, grids, canvases and boards.
pub fn has_history(path: &str) -> bool {
    let p = path.to_ascii_lowercase();
    p.ends_with(".md")
        || p.ends_with(".axgrid")
        || p.ends_with(".axcanvas")
        || p.ends_with(".axboard")
}

fn history_root(root: &Path) -> PathBuf {
    root.join(META_DIR).join("history")
}

/// FNV-1a: stable across Rust versions (unlike `DefaultHasher`).
fn fnv(text: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn key(path: &str) -> String {
    format!("{:016x}", fnv(&path.to_lowercase()))
}

fn dir_for(root: &Path, path: &str) -> PathBuf {
    history_root(root).join(key(path))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The kept versions of `path`, newest first.
pub fn list(root: &Path, path: &str) -> AppResult<Vec<Version>> {
    let dir = dir_for(root, path);
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(&dir) else {
        return Ok(out);
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(id) = name.strip_suffix(".txt") else {
            continue;
        };
        let Ok(saved_ms) = id.parse::<u64>() else {
            continue;
        };
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(Version {
            id: id.to_string(),
            saved_ms,
            size,
        });
    }
    out.sort_by_key(|v| std::cmp::Reverse(v.saved_ms));
    Ok(out)
}

/// The text of one kept version.
pub fn read(root: &Path, path: &str, id: &str) -> AppResult<String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(AppError::InvalidName(id.to_string()));
    }
    let file = dir_for(root, path).join(format!("{id}.txt"));
    fs::read_to_string(&file).map_err(|_| AppError::NotFound(format!("{path} version {id}")))
}

/// Keep `content` as a version of `path` (unless it equals the newest one), then prune.
fn keep(root: &Path, path: &str, content: &str, at_ms: u64) -> AppResult<bool> {
    let dir = dir_for(root, path);
    let versions = list(root, path)?;
    if let Some(newest) = versions.first() {
        if read(root, path, &newest.id).ok().as_deref() == Some(content) {
            return Ok(false);
        }
    }
    fs::create_dir_all(&dir)?;
    fs::write(dir.join(PATH_FILE), path)?;
    // Never overwrite a version kept in the same millisecond.
    let mut ms = at_ms.max(versions.first().map_or(0, |v| v.saved_ms + 1));
    while dir.join(format!("{ms}.txt")).exists() {
        ms += 1;
    }
    fs::write(dir.join(format!("{ms}.txt")), content)?;
    for old in list(root, path)?.iter().skip(MAX_VERSIONS) {
        let _ = fs::remove_file(dir.join(format!("{}.txt", old.id)));
    }
    Ok(true)
}

/// Before saving over `path`: keep the version on disk if the newest kept one is older than
/// `INTERVAL_MS` (or `force`). Returns whether a version was kept.
pub fn before_write(vault: &Vault, path: &str, force: bool) -> AppResult<bool> {
    before_write_at(vault.root(), &vault.resolve(path)?, path, force, now_ms())
}

fn before_write_at(root: &Path, abs: &Path, path: &str, force: bool, now: u64) -> AppResult<bool> {
    if !has_history(path) {
        return Ok(false);
    }
    let Ok(meta) = fs::metadata(abs) else {
        return Ok(false); // a new file has no earlier version
    };
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return Ok(false);
    }
    if !force {
        if let Some(newest) = list(root, path)?.first() {
            if now.saturating_sub(newest.saved_ms) < INTERVAL_MS {
                return Ok(false);
            }
        }
    }
    let content = fs::read_to_string(abs)?;
    keep(root, path, &content, now)
}

/// After a rename or move: history follows the file (or every file under a folder).
pub fn renamed(root: &Path, from: &str, to: &str) {
    let Ok(entries) = fs::read_dir(history_root(root)) else {
        return;
    };
    let from_lower = from.to_lowercase();
    let folder = format!("{from_lower}/");
    for e in entries.flatten() {
        let Ok(old) = fs::read_to_string(e.path().join(PATH_FILE)) else {
            continue;
        };
        let lower = old.to_lowercase();
        let new_path = if lower == from_lower {
            to.to_string()
        } else if lower.starts_with(&folder) {
            format!("{to}/{}", &old[folder.len()..])
        } else {
            continue;
        };
        let target = dir_for(root, &new_path);
        if target == e.path() {
            let _ = fs::write(target.join(PATH_FILE), &new_path);
            continue;
        }
        if target.exists() {
            // A file of that name had history already: bring the versions over.
            if let Ok(files) = fs::read_dir(e.path()) {
                for f in files.flatten() {
                    let name = f.file_name();
                    if name != PATH_FILE && !target.join(&name).exists() {
                        let _ = fs::rename(f.path(), target.join(&name));
                    }
                }
            }
            let _ = fs::remove_dir_all(e.path());
        } else if fs::rename(e.path(), &target).is_err() {
            continue;
        }
        let _ = fs::write(target.join(PATH_FILE), &new_path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("Note.md");
        (dir, note)
    }

    #[test]
    fn keeps_a_version_every_few_minutes_when_it_changed() {
        let (dir, note) = setup();
        let root = dir.path();
        fs::write(&note, "one").unwrap();
        assert!(before_write_at(root, &note, "Note.md", false, 1_000).unwrap());
        fs::write(&note, "two").unwrap();
        // Too soon after the last one.
        assert!(!before_write_at(root, &note, "Note.md", false, 60_000).unwrap());
        // Forced (before a restore).
        assert!(before_write_at(root, &note, "Note.md", true, 60_000).unwrap());
        // Same text as the newest: nothing new.
        assert!(!before_write_at(root, &note, "Note.md", true, 70_000).unwrap());
        fs::write(&note, "three").unwrap();
        assert!(before_write_at(root, &note, "Note.md", false, 60_000 + INTERVAL_MS).unwrap());
        let v = list(root, "note.md").unwrap();
        assert_eq!(v.len(), 3);
        assert_eq!(read(root, "Note.md", &v[0].id).unwrap(), "three");
        assert_eq!(read(root, "Note.md", &v[2].id).unwrap(), "one");
        assert!(read(root, "Note.md", "../x").is_err());
        // New files and other kinds have no history.
        assert!(!before_write_at(root, &root.join("New.md"), "New.md", true, 1).unwrap());
        fs::write(root.join("a.png"), "x").unwrap();
        assert!(!before_write_at(root, &root.join("a.png"), "a.png", true, 1).unwrap());
    }

    #[test]
    fn keeps_at_most_the_newest_versions() {
        let (dir, note) = setup();
        for i in 0..(MAX_VERSIONS + 5) {
            fs::write(&note, format!("v{i}")).unwrap();
            before_write_at(dir.path(), &note, "Note.md", true, 1_000 + i as u64).unwrap();
        }
        let v = list(dir.path(), "Note.md").unwrap();
        assert_eq!(v.len(), MAX_VERSIONS);
        assert_eq!(
            read(dir.path(), "Note.md", &v[0].id).unwrap(),
            format!("v{}", MAX_VERSIONS + 4)
        );
    }

    #[test]
    fn history_follows_renames_of_files_and_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("School")).unwrap();
        for p in ["School/Bio.md", "School/Chem.md", "Other.md"] {
            fs::write(root.join(p), p).unwrap();
            before_write_at(root, &root.join(p), p, true, 5).unwrap();
        }
        renamed(root, "School", "Uni");
        renamed(root, "Other.md", "Misc/Renamed.md");
        assert!(list(root, "School/Bio.md").unwrap().is_empty());
        let v = list(root, "Uni/Bio.md").unwrap();
        assert_eq!(read(root, "Uni/Bio.md", &v[0].id).unwrap(), "School/Bio.md");
        assert_eq!(list(root, "Uni/Chem.md").unwrap().len(), 1);
        assert_eq!(list(root, "Misc/Renamed.md").unwrap().len(), 1);
        assert_eq!(
            fs::read_to_string(dir_for(root, "Uni/Bio.md").join(PATH_FILE)).unwrap(),
            "Uni/Bio.md"
        );
    }
}
