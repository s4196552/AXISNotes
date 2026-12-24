//! Tauri commands. The TypeScript mirror of this contract is `src/ipc/`.
//!
//! Heavier commands are `async` so they run off the main (UI) thread.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::ai::privacy::AiRule;
use crate::attachments;
use crate::error::{AppError, AppResult};
use crate::index::graph::GraphData;
use crate::index::search::SearchHit;
use crate::index::tasks::TaskRef;
use crate::index::time::TimeEntry;
use crate::index::{rename, Backlink, Index, Mention, NoteRef, TagCount};
use crate::vault::watcher::{self, ChangeKind, SelfWrites, VaultChange, VaultWatcher};
use crate::vault::{FileContent, Vault, VaultEntry, VaultInfo, WriteResult};

pub const VAULT_CHANGED_EVENT: &str = "vault://changed";
/// Progress of bringing a newly opened vault's index up to date: `{ done, total, finished }`.
pub const INDEX_PROGRESS_EVENT: &str = "index://progress";
/// Files from outside were dropped on the window: `{ x, y, count }` (physical pixels).
pub const FILES_DROPPED_EVENT: &str = "attachments://dropped";

/// The files most recently dropped onto the window from outside (set in `lib.rs`). The
/// page can import only these, or what the user picks in `pick_attachments`: never a
/// path it names itself.
#[derive(Default)]
pub struct DroppedFiles(pub Mutex<Vec<PathBuf>>);

/// What an import of dropped or picked files did: the vault paths of those that made it in,
/// and the ones that didn't, with why.
#[derive(Default, Serialize)]
pub struct Imported {
    paths: Vec<String>,
    failed: Vec<ImportFailure>,
}

#[derive(Serialize)]
pub struct ImportFailure {
    name: String,
    error: String,
}

#[derive(Clone, Serialize)]
pub struct FilesDropped {
    pub x: f64,
    pub y: f64,
    pub count: usize,
}

type SharedIndex = Arc<Mutex<Option<Index>>>;

/// The index is derived data: an interrupted update must not abort later saves or IPC.
fn lock_index(index: &SharedIndex) -> AppResult<MutexGuard<'_, Option<Index>>> {
    index.lock().map_err(|_| {
        AppError::Io(
            "Search is unavailable because its index was interrupted. Reopen this vault to rebuild it."
                .into(),
        )
    })
}

/// Never reuse a connection left behind by a panic. Clear poison only after replacing it.
fn replace_index(index: &SharedIndex, fresh: Index) {
    let mut guard = index.lock().unwrap_or_else(|error| error.into_inner());
    *guard = Some(fresh);
    index.clear_poison();
}

#[derive(Default)]
pub struct AppState {
    vault: Mutex<Option<Vault>>,
    watcher: Mutex<Option<VaultWatcher>>,
    index: SharedIndex,
    self_writes: SelfWrites,
    /// Bumped each time a vault is opened, so a background index sync for the previous
    /// vault stops.
    generation: Arc<AtomicU64>,
}

#[derive(Clone, Serialize)]
struct IndexProgress {
    done: usize,
    total: usize,
    finished: bool,
}

#[derive(Clone, Serialize)]
struct VaultChangedPayload {
    changes: Vec<VaultChange>,
}

/// Apply watcher changes to the index. Index errors are logged, never fatal: it's a cache.
fn apply_to_index(index: &SharedIndex, vault: &Vault, changes: &[VaultChange]) {
    let mut guard = match lock_index(index) {
        Ok(guard) => guard,
        Err(error) => {
            eprintln!("index update skipped: {error}");
            return;
        }
    };
    let Some(idx) = guard.as_mut() else { return };
    for c in changes {
        let result = match c.kind {
            ChangeKind::Removed => c.paths.iter().try_for_each(|p| idx.remove_path(p)),
            ChangeKind::Renamed => {
                let (from, to) = (&c.paths[0], c.paths.last().unwrap());
                idx.remove_path(from)
                    .and_then(|_| idx.update_path(vault, to))
                    .map(|_| ())
            }
            ChangeKind::Created | ChangeKind::Modified => c
                .paths
                .iter()
                .try_for_each(|p| idx.update_path(vault, p).map(|_| ())),
        };
        if let Err(e) = result {
            eprintln!("index update failed: {e}");
        }
    }
}

impl AppState {
    fn vault(&self) -> AppResult<Vault> {
        self.vault.lock().unwrap().clone().ok_or(AppError::NoVault)
    }

    /// The open vault (for other command modules).
    pub(crate) fn current(&self) -> AppResult<Vault> {
        self.vault()
    }

    /// The open vault, provided it is the one at `expected_root` (when given). A write
    /// sent for one vault must never land in another that was opened meanwhile (T-073).
    pub(crate) fn vault_at(&self, expected_root: Option<&str>) -> AppResult<Vault> {
        let v = self.vault()?;
        ensure_vault(&v, expected_root)?;
        Ok(v)
    }

    /// Mark a path as touched by the app so the watcher ignores its echo.
    fn touch(&self, vault: &Vault, rel: &str) -> AppResult<()> {
        self.self_writes.mark(&vault.resolve(rel)?);
        Ok(())
    }

    pub(crate) fn with_index<T>(&self, f: impl FnOnce(&mut Index) -> AppResult<T>) -> AppResult<T> {
        let mut guard = lock_index(&self.index)?;
        f(guard.as_mut().ok_or(AppError::NoVault)?)
    }

    /// Keep the index in step with a change the app itself made (the watcher ignores those).
    fn reindex(&self, vault: &Vault, change: VaultChange) {
        apply_to_index(&self.index, vault, &[change]);
    }

    /// Re-index a file the app just wrote. Returns whether its structure changed (links,
    /// tags, headings, ...; see `Index::update_path`); `true` when that isn't known.
    fn reindex_written(&self, vault: &Vault, rel: &str) -> bool {
        let mut guard = match lock_index(&self.index) {
            Ok(guard) => guard,
            Err(error) => {
                eprintln!("index update skipped: {error}");
                return true;
            }
        };
        let Some(idx) = guard.as_mut() else {
            return true;
        };
        idx.update_path(vault, rel).unwrap_or_else(|e| {
            eprintln!("index update failed: {e}");
            true
        })
    }

    /// Bring files the user dropped or picked into the vault's `dir` (vault files are
    /// linked where they are; folders are skipped). Each file succeeds or fails on its
    /// own: the ones that made it in are always reported, so they get embedded.
    fn import_files(
        &self,
        files: &[PathBuf],
        dir: &str,
        vault_root: Option<&str>,
    ) -> AppResult<Imported> {
        let v = self.vault_at(vault_root)?;
        let mut out = Imported::default();
        for src in files.iter().filter(|f| f.is_file()) {
            let name = src.file_name().unwrap_or_default().to_string_lossy();
            match self.import_file(&v, src, dir, &name) {
                Ok(rel) => out.paths.push(rel),
                Err(e) => out.failed.push(ImportFailure {
                    name: name.into_owned(),
                    error: e.to_string(),
                }),
            }
        }
        Ok(out)
    }

    fn import_file(&self, v: &Vault, src: &Path, dir: &str, name: &str) -> AppResult<String> {
        if let Some(rel) = attachments::in_vault(v, src) {
            return Ok(rel);
        }
        let rel = attachments::reserve(v, dir, name)?;
        self.touch(v, &rel)?;
        attachments::fill(v, &rel, |tmp| fs::copy(src, tmp).map(|_| ()))?;
        self.reindex(v, change(ChangeKind::Created, &[&rel]));
        Ok(rel)
    }

    /// Copy notes and folders from outside the vault into `dir` for a comprehension
    /// heatmap topic (T-261). Folders keep their layout; only Markdown notes are copied
    /// (anything else is listed as failed), hidden items and links are skipped. Items
    /// already in the vault stay where they are. `paths` are the top-level items.
    fn import_notes_tree(
        &self,
        sources: &[PathBuf],
        dir: &str,
        vault_root: Option<&str>,
    ) -> AppResult<Imported> {
        let v = self.vault_at(vault_root)?;
        let mut out = Imported::default();
        let mut budget = MAX_TREE_FILES;
        for src in sources {
            let name = src
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            if let Some(rel) = attachments::in_vault(&v, src) {
                out.paths.push(rel);
                continue;
            }
            let result = if src.is_dir() {
                self.import_notes_dir(&v, src, dir, &name, 0, &mut budget, &mut out)
            } else if is_markdown(src) {
                self.import_file(&v, src, dir, &name)
            } else {
                Err(AppError::InvalidName(format!(
                    "{name} isn't a Markdown note (.md)"
                )))
            };
            match result {
                Ok(rel) => out.paths.push(rel),
                Err(e) => out.failed.push(ImportFailure {
                    name,
                    error: e.to_string(),
                }),
            }
        }
        Ok(out)
    }

    #[allow(clippy::too_many_arguments)]
    fn import_notes_dir(
        &self,
        v: &Vault,
        src: &Path,
        dir: &str,
        name: &str,
        depth: usize,
        budget: &mut usize,
        out: &mut Imported,
    ) -> AppResult<String> {
        if depth > MAX_TREE_DEPTH {
            return Err(AppError::InvalidName(format!(
                "{name} is nested too deeply"
            )));
        }
        let rel = v.free_path(dir, name)?;
        self.touch(v, &rel)?;
        v.create_dir(&rel)?;
        let mut children: Vec<_> = fs::read_dir(src)?.filter_map(Result::ok).collect();
        children.sort_by_key(|e| e.file_name());
        for child in children {
            let child_name = child.file_name().to_string_lossy().into_owned();
            let Ok(meta) = fs::symlink_metadata(child.path()) else {
                continue;
            };
            if crate::vault::is_hidden_name(&child_name) || meta.file_type().is_symlink() {
                continue;
            }
            let result = if meta.is_dir() {
                self.import_notes_dir(v, &child.path(), &rel, &child_name, depth + 1, budget, out)
                    .map(|_| ())
            } else if is_markdown(&child.path()) {
                if *budget == 0 {
                    Err(AppError::InvalidName(format!(
                        "{child_name}: more than {MAX_TREE_FILES} notes at once"
                    )))
                } else {
                    *budget -= 1;
                    self.import_file(v, &child.path(), &rel, &child_name)
                        .map(|_| ())
                }
            } else {
                continue;
            };
            if let Err(e) = result {
                out.failed.push(ImportFailure {
                    name: child_name,
                    error: e.to_string(),
                });
            }
        }
        Ok(rel)
    }

    /// Open `path` as the vault at startup (used by `AXIS_OPEN_VAULT`, e.g. in E2E tests).
    pub fn open_at_startup(&self, app: &AppHandle, path: &str) -> AppResult<VaultInfo> {
        self.activate(app, Vault::open(&PathBuf::from(path))?)
    }

    fn activate(&self, app: &AppHandle, vault: Vault) -> AppResult<VaultInfo> {
        // Drop the old watcher/index before opening the new ones.
        *self.watcher.lock().unwrap() = None;
        // Images in the vault (embeds, clipped screenshots) load through the asset
        // protocol; only the open vault is readable that way.
        let _ = app
            .asset_protocol_scope()
            .allow_directory(vault.root(), true);
        // Icon and image packs sit in the hidden `.axisnotes/packs/`. Scope globs skip
        // dot-folders on macOS and Linux unless the dot is written out, so name it.
        let _ = app.asset_protocol_scope().allow_directory(
            vault.root().join(crate::vault::META_DIR).join("packs"),
            true,
        );
        // Open straight away; catching the index up happens in the background, so a big
        // vault opens at once and fills in as it's read.
        replace_index(&self.index, Index::open_unsynced(&vault)?);
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        spawn_index_sync(
            app.clone(),
            vault.clone(),
            self.generation.clone(),
            generation,
        );

        let emitter = app.clone();
        let index = self.index.clone();
        let for_index = vault.clone();
        let w = watcher::start(vault.clone(), self.self_writes.clone(), move |changes| {
            apply_to_index(&index, &for_index, &changes);
            let _ = emitter.emit(VAULT_CHANGED_EVENT, VaultChangedPayload { changes });
        })?;
        let info = vault.info();
        *self.watcher.lock().unwrap() = Some(w);
        *self.vault.lock().unwrap() = Some(vault);
        crate::backup_commands::vault_opened(app);
        Ok(info)
    }
}

/// Bring `vault`'s index up to date on its own thread and connection, reporting progress
/// with `INDEX_PROGRESS_EVENT`. Stops early if another vault is opened meanwhile.
fn spawn_index_sync(app: AppHandle, vault: Vault, current: Arc<AtomicU64>, generation: u64) {
    std::thread::spawn(move || {
        let stale = || current.load(Ordering::SeqCst) != generation;
        let mut last = Instant::now();
        let mut report = |done: usize, total: usize| {
            // At most a few updates a second, and none for a quick catch-up.
            if total > 0 && last.elapsed() >= Duration::from_millis(250) {
                last = Instant::now();
                let _ = app.emit(
                    INDEX_PROGRESS_EVENT,
                    IndexProgress {
                        done,
                        total,
                        finished: false,
                    },
                );
            }
        };
        let result = Index::open_unsynced(&vault)
            .and_then(|mut idx| idx.sync_with_progress(&vault, &stale, &mut report));
        if let Err(e) = result {
            eprintln!("indexing {} failed: {e}", vault.root().display());
        }
        if !stale() {
            let _ = app.emit(
                INDEX_PROGRESS_EVENT,
                IndexProgress {
                    done: 0,
                    total: 0,
                    finished: true,
                },
            );
        }
    });
}

fn change(kind: ChangeKind, paths: &[&str]) -> VaultChange {
    VaultChange {
        kind,
        paths: paths.iter().map(|p| p.to_string()).collect(),
    }
}

#[tauri::command]
pub async fn open_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<VaultInfo> {
    let vault = Vault::open(&PathBuf::from(path))?;
    state.activate(&app, vault)
}

#[tauri::command]
pub async fn create_vault(
    app: AppHandle,
    state: State<'_, AppState>,
    parent_dir: String,
    name: String,
) -> AppResult<VaultInfo> {
    let vault = Vault::create(&PathBuf::from(parent_dir), &name)?;
    state.activate(&app, vault)
}

#[tauri::command]
pub fn current_vault(state: State<AppState>) -> Option<VaultInfo> {
    state.vault.lock().unwrap().as_ref().map(Vault::info)
}

#[tauri::command(async)]
pub fn list_tree(state: State<AppState>) -> AppResult<VaultEntry> {
    state.vault()?.list_tree()
}

#[tauri::command(async)]
pub fn read_file(state: State<AppState>, path: String) -> AppResult<FileContent> {
    state.vault()?.read_file(&path)
}

/// What `write_file` reports: the new mtime, and whether the note's structure (title,
/// headings, links, tags, aliases, tasks, properties) changed, so the UI reloads panels
/// only then (T-279).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteOutcome {
    pub modified_ms: u64,
    pub structure_changed: bool,
}

#[tauri::command(async)]
pub fn write_file(
    state: State<AppState>,
    path: String,
    content: String,
    expected_modified_ms: Option<u64>,
    vault_root: Option<String>,
) -> AppResult<WriteOutcome> {
    let v = state.vault_at(vault_root.as_deref())?;
    state.touch(&v, &path)?;
    // Keep the version on disk first (T-320); never let that stop the save.
    let _ = crate::history::before_write(&v, &path, false);
    let WriteResult { modified_ms } = v.write_file(&path, &content, expected_modified_ms)?;
    state
        .self_writes
        .record_write(&v.resolve(&path)?, modified_ms);
    let structure_changed = state.reindex_written(&v, &path);
    Ok(WriteOutcome {
        modified_ms,
        structure_changed,
    })
}

#[tauri::command(async)]
pub fn create_file(
    state: State<AppState>,
    path: String,
    content: Option<String>,
    vault_root: Option<String>,
) -> AppResult<VaultEntry> {
    let v = state.vault_at(vault_root.as_deref())?;
    state.touch(&v, &path)?;
    let entry = v.create_file(&path, content.as_deref().unwrap_or(""))?;
    state.reindex(&v, change(ChangeKind::Created, &[&path]));
    Ok(entry)
}

/// Save pasted media, sent as the request's raw bytes, as `dir/name` (or `name 1`, … if
/// taken). Headers, percent-encoded: `x-dir`, `x-name` and optionally `x-vault` (the vault
/// it's for, as in `write_file`). Returns the vault path.
#[tauri::command(async)]
pub fn save_attachment(
    state: State<AppState>,
    request: tauri::ipc::Request<'_>,
) -> AppResult<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::Io("expected the file's bytes".into()));
    };
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .map(attachments::percent_decode)
    };
    let v = state.vault_at(header("x-vault").as_deref())?;
    let rel = attachments::reserve(
        &v,
        &header("x-dir").unwrap_or_default(),
        &header("x-name").unwrap_or_default(),
    )?;
    state.touch(&v, &rel)?;
    attachments::fill(&v, &rel, |tmp| fs::write(tmp, bytes))?;
    state.reindex(&v, change(ChangeKind::Created, &[&rel]));
    Ok(rel)
}

/// Import the files just dropped onto the window (see `DroppedFiles`) into `dir`.
#[tauri::command]
pub async fn import_dropped(
    state: State<'_, AppState>,
    dropped: State<'_, DroppedFiles>,
    dir: String,
    vault_root: Option<String>,
) -> AppResult<Imported> {
    let files = std::mem::take(&mut *dropped.0.lock().unwrap());
    state.import_files(&files, &dir, vault_root.as_deref())
}

/// At most this many notes are copied by one heatmap import, at most this deep.
const MAX_TREE_FILES: usize = 2000;
const MAX_TREE_DEPTH: usize = 16;

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// Add notes from outside the vault to a comprehension heatmap topic (T-261): `from` is
/// "files" (a picker for Markdown notes), "folder" (a folder picker) or "dropped" (what
/// was just dropped on the window). They're copied into `dir`; nothing if cancelled.
#[tauri::command]
pub async fn import_study_notes(
    app: AppHandle,
    state: State<'_, AppState>,
    dropped: State<'_, DroppedFiles>,
    dir: String,
    from: String,
    vault_root: Option<String>,
) -> AppResult<Imported> {
    use tauri_plugin_dialog::DialogExt;
    let sources: Vec<PathBuf> = match from.as_str() {
        "dropped" => std::mem::take(&mut *dropped.0.lock().unwrap()),
        "files" => app
            .dialog()
            .file()
            .set_title("Add notes to the heatmap")
            .add_filter("Markdown notes", &["md", "markdown"])
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|f| f.into_path().ok())
            .collect(),
        "folder" => app
            .dialog()
            .file()
            .set_title("Add a folder of notes to the heatmap")
            .blocking_pick_folder()
            .and_then(|f| f.into_path().ok())
            .into_iter()
            .collect(),
        other => return Err(AppError::InvalidName(format!("unknown source: {other}"))),
    };
    state.import_notes_tree(&sources, &dir, vault_root.as_deref())
}

/// Let the user pick images, videos or audio files, and import them into `dir`. Empty
/// if they cancel.
#[tauri::command]
pub async fn pick_attachments(
    app: AppHandle,
    state: State<'_, AppState>,
    dir: String,
    vault_root: Option<String>,
) -> AppResult<Imported> {
    use tauri_plugin_dialog::DialogExt;
    let picked = app
        .dialog()
        .file()
        .set_title("Embed images, video or audio")
        .add_filter("Images, video and audio", attachments::MEDIA_EXTS)
        .blocking_pick_files()
        .unwrap_or_default();
    let files: Vec<PathBuf> = picked
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .collect();
    state.import_files(&files, &dir, vault_root.as_deref())
}

/// Copy an image file chosen by the user into `folder` (created if needed) under a free
/// name, for page covers and icons.
#[tauri::command(async)]
pub fn import_image(
    state: State<AppState>,
    source: String,
    folder: String,
) -> AppResult<VaultEntry> {
    let v = state.vault()?;
    let source = PathBuf::from(source);
    let name = crate::vault::image_file_name(&source)?;
    let rel = v.free_path(&folder, &name)?;
    state.touch(&v, &rel)?;
    let entry = v.copy_image_in(&source, &rel)?;
    state.reindex(&v, change(ChangeKind::Created, &[&rel]));
    Ok(entry)
}

/// The vault folder imported fonts are copied into (Settings → Appearance → Typography).
pub const FONTS_FOLDER: &str = "Attachments/Fonts";

/// Copy a font file (TTF, OTF, WOFF, WOFF2) into the vault's fonts folder under a free name.
#[tauri::command(async)]
pub fn import_font(state: State<AppState>, source: String) -> AppResult<VaultEntry> {
    let v = state.vault()?;
    let source = PathBuf::from(source);
    let name = crate::vault::font_file_name(&source)?;
    let rel = v.free_path(FONTS_FOLDER, &name)?;
    state.touch(&v, &rel)?;
    let entry = v.copy_font_in(&source, &rel)?;
    state.reindex(&v, change(ChangeKind::Created, &[&rel]));
    Ok(entry)
}

/// Where imported and added AI skills live (`Skills/<name>/SKILL.md`).
pub const SKILLS_FOLDER: &str = "Skills";

/// Copy a skill folder (picked by its `SKILL.md`) into `Skills/` under a free name, with
/// its Markdown reference files; returns the new `SKILL.md`'s vault path.
#[tauri::command(async)]
pub fn import_skill(state: State<AppState>, source: String) -> AppResult<String> {
    let v = state.vault()?;
    let skill = crate::vault::read_skill_folder(Path::new(&source))?;
    let dir = v.free_path(SKILLS_FOLDER, &skill.name)?;
    let mut written = Vec::new();
    let mut main = format!("{dir}/SKILL.md");
    for (rel, text) in &skill.files {
        let path = format!("{dir}/{rel}");
        state.touch(&v, &path)?;
        v.create_file(&path, text)?;
        if rel.eq_ignore_ascii_case("SKILL.md") {
            main = path.clone();
        }
        written.push(path);
    }
    let refs: Vec<&str> = written.iter().map(String::as_str).collect();
    state.reindex(&v, change(ChangeKind::Created, &refs));
    Ok(main)
}

#[tauri::command(async)]
pub fn create_dir(state: State<AppState>, path: String) -> AppResult<VaultEntry> {
    let v = state.vault()?;
    state.touch(&v, &path)?;
    v.create_dir(&path)
}

/// Rename or move, rewriting wikilinks that pointed at the moved notes. Rewritten notes
/// are announced as `modified` so open editors reload them.
#[tauri::command]
pub async fn rename_entry(
    app: AppHandle,
    state: State<'_, AppState>,
    from: String,
    to: String,
) -> AppResult<VaultEntry> {
    let v = state.vault()?;
    state.touch(&v, &from)?;
    state.touch(&v, &to)?;
    let outcome = {
        let mut guard = lock_index(&state.index)?;
        match guard.as_mut() {
            Some(idx) => rename::rename_with_links(&v, idx, &from, &to, |p| {
                if let Ok(abs) = v.resolve(p) {
                    state.self_writes.mark(&abs);
                }
            })?,
            None => rename::RenameOutcome {
                entry: v.rename_entry(&from, &to)?,
                updated: Vec::new(),
            },
        }
    };
    if !outcome.updated.is_empty() {
        let changes = vec![VaultChange {
            kind: ChangeKind::Modified,
            paths: outcome.updated,
        }];
        let _ = app.emit(VAULT_CHANGED_EVENT, VaultChangedPayload { changes });
    }
    crate::history::renamed(v.root(), &from, &to);
    Ok(outcome.entry)
}

/// The kept versions of a note, grid or canvas, newest first (T-320).
#[tauri::command(async)]
pub fn history_list(
    state: State<AppState>,
    path: String,
) -> AppResult<Vec<crate::history::Version>> {
    let v = state.vault()?;
    v.resolve(&path)?; // inside the vault
    crate::history::list(v.root(), &path)
}

/// The text of one kept version.
#[tauri::command(async)]
pub fn history_read(state: State<AppState>, path: String, id: String) -> AppResult<String> {
    let v = state.vault()?;
    v.resolve(&path)?; // inside the vault
    crate::history::read(v.root(), &path, &id)
}

/// Keep the version on disk now (before restoring an older one, so it can be undone).
#[tauri::command(async)]
pub fn history_snapshot(state: State<AppState>, path: String) -> AppResult<bool> {
    let v = state.vault()?;
    v.resolve(&path)?; // inside the vault
    crate::history::before_write(&v, &path, true)
}

/// Largest file `read_file_bytes` returns.
const MAX_READ_BYTES: u64 = 512 * 1024 * 1024;

/// A vault file's bytes, as a raw IPC response (an ArrayBuffer in the webview): the PDF
/// reader loads documents this way, so the page needs no network access to vault files.
#[tauri::command(async)]
pub fn read_file_bytes(state: State<AppState>, path: String) -> AppResult<tauri::ipc::Response> {
    let abs = state.vault()?.resolve(&path)?;
    let meta = std::fs::metadata(&abs).map_err(|_| AppError::NotFound(path.clone()))?;
    if !meta.is_file() {
        return Err(AppError::NotFound(path));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(AppError::Io(format!("{path} is too large to open here")));
    }
    Ok(tauri::ipc::Response::new(std::fs::read(&abs)?))
}

/// Undo of a delete: put `paths` back from the system trash (each the newest item deleted
/// from there at or after `since_ms`). See `Vault::restore_from_trash`.
#[tauri::command]
pub async fn restore_entries(
    state: State<'_, AppState>,
    paths: Vec<String>,
    since_ms: u64,
) -> AppResult<()> {
    let v = state.vault()?;
    for p in &paths {
        state.touch(&v, p)?;
    }
    v.restore_from_trash(&paths, (since_ms / 1000) as i64)?;
    let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
    state.reindex(&v, change(ChangeKind::Created, &refs));
    Ok(())
}

/// Copy a file or folder into the folder `dir` ("" is the vault root) under a free name
/// (see `Vault::copy_entry`). Links inside the copy are left as they are.
#[tauri::command]
pub async fn copy_entry(
    state: State<'_, AppState>,
    from: String,
    dir: String,
) -> AppResult<VaultEntry> {
    let v = state.vault()?;
    let entry = v.copy_entry(&from, &dir)?;
    state.touch(&v, &entry.path)?;
    state.reindex(&v, change(ChangeKind::Created, &[&entry.path]));
    Ok(entry)
}

#[tauri::command(async)]
pub fn trash_entry(state: State<AppState>, path: String) -> AppResult<()> {
    let v = state.vault()?;
    state.touch(&v, &path)?;
    v.trash_entry(&path)?;
    state.reindex(&v, change(ChangeKind::Removed, &[&path]));
    Ok(())
}

/// Show a vault entry in the system file manager, selected (`""` opens the vault folder).
#[tauri::command]
pub fn reveal_entry(state: State<AppState>, path: String) -> AppResult<()> {
    let v = state.vault()?;
    let abs = v.resolve(&path)?;
    if !abs.exists() {
        return Err(AppError::NotFound(path));
    }
    let select = abs != v.root();
    let mut cmd;
    if cfg!(windows) {
        cmd = std::process::Command::new("explorer");
        if select {
            // explorer wants `/select,"C:\path"` as one argument, quotes included; Windows
            // file names can't contain `"`, so the path can't break out of them.
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.raw_arg(format!("/select,\"{}\"", abs.display()));
            }
        } else {
            cmd.arg(&abs);
        }
    } else if cfg!(target_os = "macos") {
        cmd = std::process::Command::new("open");
        if select {
            cmd.arg("-R");
        }
        cmd.arg(&abs);
    } else {
        // No portable "select this file": open its folder.
        cmd = std::process::Command::new("xdg-open");
        cmd.arg(if select {
            abs.parent().unwrap_or(&abs)
        } else {
            &abs
        });
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Io(format!("couldn't open the file manager: {e}")))?;
    // explorer exits 1 even when it worked; only reap it.
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// Whether a vault path is a web page AXISNotes may hand to the default browser.
pub fn is_html_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".html") || lower.ends_with(".htm")
}

/// Open a vault `.html` file (an AI-made quiz or flash-card page) in the default browser.
/// Only web pages: anything else is refused, so this can't launch programs.
#[tauri::command]
pub fn open_in_browser(state: State<AppState>, path: String) -> AppResult<()> {
    if !is_html_path(&path) {
        return Err(AppError::InvalidName(format!("{path} is not a web page")));
    }
    let v = state.vault()?;
    let abs = v.resolve(&path)?;
    if !abs.is_file() {
        return Err(AppError::NotFound(path));
    }
    let opener = if cfg!(windows) {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut child = std::process::Command::new(opener)
        .arg(&abs)
        .spawn()
        .map_err(|e| AppError::Io(format!("couldn't open the browser: {e}")))?;
    // explorer exits 1 even when it worked; only reap it.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod open_in_browser_tests {
    use super::is_html_path;

    #[test]
    fn only_web_pages_open_in_the_browser() {
        assert!(is_html_path("Biology/Flashcards.html"));
        assert!(is_html_path(".axisnotes/drafts/Quiz.HTM"));
        assert!(!is_html_path("tool.exe"));
        assert!(!is_html_path("notes.md"));
        assert!(!is_html_path("page.html.exe"));
    }
}

#[tauri::command]
pub async fn search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<SearchHit>> {
    state.with_index(|idx| idx.search(&query, limit.unwrap_or(50)))
}

/// What "Ask your vault" would send for a question: the passages, and how many matching
/// notes the AI rules left out.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultPassages {
    passages: Vec<crate::index::passages::Passage>,
    left_out: usize,
}

/// Tokens of passages one "Ask your vault" question sends, at most.
const VAULT_PASSAGE_TOKENS: u32 = 8000;

/// The passages that best answer `question`. Notes under "AI: never" (or marked never) are
/// always left out; local-only ones only come with `include_local` (and then the request
/// needs a local model, which the AI layer enforces when it reads them).
#[tauri::command]
pub async fn vault_passages(
    state: State<'_, AppState>,
    question: String,
    include_local: bool,
) -> AppResult<VaultPassages> {
    let vault = state.vault()?;
    // An unreadable rule set finds nothing (fail closed).
    let rules = crate::ai::privacy::FolderRules::load(&vault).map_err(AppError::Blocked)?;
    state.with_index(|idx| {
        let marks = idx.ai_marks()?;
        let left_out = std::cell::Cell::new(0usize);
        let keep = |path: &str| {
            let rule = rules
                .rule(path)
                .max(marks.get(path).copied().unwrap_or(AiRule::Any));
            let ok = rule == AiRule::Any || (include_local && rule == AiRule::Local);
            if !ok {
                left_out.set(left_out.get() + 1);
            }
            ok
        };
        let passages = idx.passages(&question, VAULT_PASSAGE_TOKENS, &keep)?;
        Ok(VaultPassages {
            passages,
            left_out: left_out.get(),
        })
    })
}

#[tauri::command(async)]
pub fn list_tags(state: State<AppState>) -> AppResult<Vec<TagCount>> {
    state.with_index(|idx| idx.tags())
}

#[tauri::command(async)]
pub fn list_property_keys(state: State<AppState>) -> AppResult<Vec<crate::index::PropertyKey>> {
    state.with_index(|idx| idx.property_keys())
}

#[tauri::command(async)]
pub fn list_tasks(state: State<AppState>) -> AppResult<Vec<TaskRef>> {
    state.with_index(|idx| idx.tasks())
}

/// Every indexed file with its properties, tags and links (database views, T-321).
#[tauri::command(async)]
pub fn note_records(state: State<AppState>) -> AppResult<Vec<crate::index::records::NoteRecord>> {
    state.with_index(|idx| idx.records())
}

#[tauri::command(async)]
pub fn time_entries(state: State<AppState>) -> AppResult<Vec<TimeEntry>> {
    state.with_index(|idx| idx.time_entries())
}

#[tauri::command(async)]
pub fn list_notes(state: State<AppState>) -> AppResult<Vec<NoteRef>> {
    state.with_index(|idx| idx.list_notes())
}

#[tauri::command(async)]
pub fn resolve_link(
    state: State<AppState>,
    target: String,
    from: String,
) -> AppResult<Option<String>> {
    state.with_index(|idx| idx.resolve(&target, &from))
}

#[tauri::command]
pub async fn backlinks(state: State<'_, AppState>, path: String) -> AppResult<Vec<Backlink>> {
    state.with_index(|idx| idx.backlinks(&path))
}

#[tauri::command]
pub async fn unlinked_mentions(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<Vec<Mention>> {
    let v = state.vault()?;
    state.with_index(|idx| idx.unlinked_mentions(&v, &path))
}

#[tauri::command]
pub async fn graph(state: State<'_, AppState>) -> AppResult<GraphData> {
    state.with_index(|idx| idx.graph())
}

/// CSS files in `.axisnotes/themes` or `.axisnotes/snippets` (names without `.css`).
#[tauri::command(async)]
pub fn list_axis_files(state: State<AppState>, subdir: String) -> AppResult<Vec<String>> {
    if subdir != "themes" && subdir != "snippets" {
        return Err(AppError::InvalidName(subdir));
    }
    let v = state.vault()?;
    let dir = v.resolve(&format!(".axisnotes/{subdir}"))?;
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Ok(Vec::new());
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.strip_suffix(".css").map(String::from)
        })
        .collect();
    names.sort();
    Ok(names)
}

/// What importing `source` as `kind` would bring in (shown before importing). Async: a big
/// export takes a moment to list.
#[tauri::command]
pub async fn inspect_import(
    kind: crate::import::ImportKind,
    source: String,
) -> AppResult<crate::import::ImportPreview> {
    crate::import::inspect(kind, &PathBuf::from(source))
}

pub const IMPORT_PROGRESS_EVENT: &str = "import://progress";

#[derive(Clone, Serialize)]
struct ImportProgress {
    done: usize,
    total: usize,
}

/// Icon and image packs in the open vault (`.axisnotes/packs/`).
#[tauri::command(async)]
pub fn list_packs(state: State<AppState>) -> AppResult<Vec<crate::packs::Pack>> {
    crate::packs::list_packs(&state.vault()?)
}

/// Add the folder or `.zip` at `source` as a new pack. Async: a big pack takes a while.
#[tauri::command]
pub async fn import_pack(
    state: State<'_, AppState>,
    kind: crate::packs::PackKind,
    source: String,
) -> AppResult<crate::packs::Pack> {
    crate::packs::import_pack(&state.vault()?, kind, &PathBuf::from(source))
}

/// Move a pack to the OS trash. Async: the Recycle Bin can take a few seconds, and a
/// sync command would hold up the window meanwhile.
#[tauri::command]
pub async fn remove_pack(
    state: State<'_, AppState>,
    kind: crate::packs::PackKind,
    name: String,
) -> AppResult<()> {
    crate::packs::remove_pack(&state.vault()?, kind, &name)
}

/// Import notes from another app (Obsidian, Notion, Markdown, Evernote) into a new folder
/// of the open vault, reporting progress as `import://progress` events.
#[tauri::command]
pub async fn import_notes(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: crate::import::ImportKind,
    source: String,
    target: String,
    options: Option<crate::import::ImportOptions>,
) -> AppResult<crate::import::ImportReport> {
    let vault = state.vault()?;
    let mut last = Instant::now();
    let mut progress = |done: usize, total: usize| {
        // A few updates a second is plenty for a progress bar.
        if done == 0 || done == total || last.elapsed() >= Duration::from_millis(100) {
            last = Instant::now();
            let _ = app.emit(IMPORT_PROGRESS_EVENT, ImportProgress { done, total });
        }
    };
    let report = crate::import::run(
        &vault,
        kind,
        &PathBuf::from(source),
        &target,
        options.unwrap_or_default(),
        &mut progress,
    )?;
    // Thousands of new files at once: rescan instead of relying on watcher events.
    state.with_index(|i| i.sync(&vault))?;
    Ok(report)
}

/// Font families installed on this computer (for Settings → Appearance), read once.
#[tauri::command]
pub async fn list_fonts() -> Vec<String> {
    static FONTS: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    FONTS.get_or_init(installed_fonts).clone()
}

fn installed_fonts() -> Vec<String> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut names: Vec<String> = db
        .faces()
        .filter_map(|f| f.families.first().map(|(name, _)| name.trim().to_string()))
        // "@" families are vertical variants of CJK fonts.
        .filter(|n| !n.is_empty() && !n.starts_with('@'))
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    names.dedup();
    names
}

/// Refuses unless `v` is the vault at `expected_root` (as `VaultInfo::root` reports it).
fn ensure_vault(v: &Vault, expected_root: Option<&str>) -> AppResult<()> {
    match expected_root {
        Some(root) if v.info().root != root => Err(AppError::Io(format!(
            "{root} is no longer the open vault, so nothing was written"
        ))),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod vault_binding_tests {
    use super::*;

    #[test]
    fn a_write_for_another_vault_is_refused() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let va = Vault::open(a.path()).unwrap();
        let vb = Vault::open(b.path()).unwrap();
        assert!(ensure_vault(&va, None).is_ok());
        assert!(ensure_vault(&va, Some(&va.info().root)).is_ok());
        let err = ensure_vault(&va, Some(&vb.info().root)).unwrap_err();
        assert!(matches!(err, AppError::Io(m) if m.contains("no longer the open vault")));
    }
}

#[cfg(test)]
mod index_failure_tests {
    use super::*;
    use std::panic::{catch_unwind, AssertUnwindSafe};

    fn poison(index: &SharedIndex) {
        let failed = catch_unwind(AssertUnwindSafe(|| {
            let _guard = index.lock().unwrap();
            panic!("simulated interrupted cache update");
        }));
        assert!(failed.is_err());
        assert!(index.is_poisoned());
    }

    #[test]
    fn poisoned_index_does_not_abort_after_a_successful_file_save() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let state = AppState::default();
        *state.index.lock().unwrap() = Some(Index::open(&vault).unwrap());
        poison(&state.index);
        vault.write_file("Saved.md", "Keep my edit", None).unwrap();
        state.reindex(&vault, change(ChangeKind::Modified, &["Saved.md"]));
        assert_eq!(vault.read_file("Saved.md").unwrap().content, "Keep my edit");
    }

    #[test]
    fn poisoned_index_queries_return_an_error_instead_of_panicking() {
        let state = AppState::default();
        poison(&state.index);
        let result = state.with_index(|_| Ok(()));
        assert!(matches!(result, Err(AppError::Io(message)) if message.contains("Reopen")));
    }

    #[test]
    fn reopening_replaces_a_poisoned_index_and_resumes_indexing() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        vault.write_file("Saved.md", "Keep my edit", None).unwrap();
        let state = AppState::default();
        *state.index.lock().unwrap() = Some(Index::open(&vault).unwrap());
        poison(&state.index);
        replace_index(&state.index, Index::open(&vault).unwrap());
        assert!(!state.index.is_poisoned());
        vault
            .write_file("Saved.md", "Updated after recovery", None)
            .unwrap();
        state.reindex(&vault, change(ChangeKind::Modified, &["Saved.md"]));
        assert_eq!(
            state
                .with_index(|idx| idx.search("recovery", 10))
                .unwrap()
                .len(),
            1
        );
    }
}

#[cfg(test)]
mod font_tests {
    #[test]
    fn lists_installed_fonts_sorted_without_duplicates() {
        let fonts = super::installed_fonts();
        // Every desktop OS we ship on has some fonts installed.
        assert!(!fonts.is_empty());
        let mut sorted = fonts.clone();
        sorted.sort_by_key(|n| n.to_lowercase());
        sorted.dedup();
        assert_eq!(fonts, sorted);
        assert!(fonts.iter().all(|f| !f.starts_with('@')));
    }
}

#[cfg(test)]
mod study_import_tests {
    use super::*;

    #[test]
    fn imports_folders_of_notes_keeping_their_layout_and_skipping_the_rest() {
        let vault_dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let course = outside.path().join("CyberSec OPs");
        fs::create_dir_all(course.join("Week 1")).unwrap();
        fs::create_dir_all(course.join(".hidden")).unwrap();
        fs::write(course.join("M10 Firewalls.md"), "# Firewalls").unwrap();
        fs::write(course.join("Week 1").join("M11.md"), "## IDS").unwrap();
        fs::write(course.join("slides.pdf"), "pdf").unwrap();
        fs::write(course.join(".hidden").join("secret.md"), "no").unwrap();
        let loose = outside.path().join("Extra.md");
        fs::write(&loose, "extra").unwrap();
        let photo = outside.path().join("photo.png");
        fs::write(&photo, "png").unwrap();

        let vault = Vault::open(vault_dir.path()).unwrap();
        let state = AppState::default();
        *state.vault.lock().unwrap() = Some(vault.clone());
        let out = state
            .import_notes_tree(&[course.clone(), loose, photo], "Study/Cyber", None)
            .unwrap();
        assert_eq!(
            out.paths,
            ["Study/Cyber/CyberSec OPs", "Study/Cyber/Extra.md"]
        );
        assert_eq!(out.failed.len(), 1);
        assert_eq!(out.failed[0].name, "photo.png");
        assert_eq!(
            vault
                .read_file("Study/Cyber/CyberSec OPs/Week 1/M11.md")
                .unwrap()
                .content,
            "## IDS"
        );
        assert!(vault
            .read_file("Study/Cyber/CyberSec OPs/M10 Firewalls.md")
            .is_ok());
        assert!(vault
            .read_file("Study/Cyber/CyberSec OPs/slides.pdf")
            .is_err());
        assert!(vault
            .read_file("Study/Cyber/CyberSec OPs/.hidden/secret.md")
            .is_err());
        // The same folder again gets a free name instead of mixing into the first copy.
        let again = state
            .import_notes_tree(&[course], "Study/Cyber", None)
            .unwrap();
        assert_eq!(again.paths, ["Study/Cyber/CyberSec OPs 1"]);
    }
}
