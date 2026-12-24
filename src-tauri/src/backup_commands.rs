//! Tauri commands for vault backups, and the thread that makes them when they are due
//! (see `backup.rs`).

use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chrono::Local;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::backup::{self, BackupFile, Job, Restored, Store, VaultBackup};
use crate::commands::AppState;
use crate::error::{AppError, AppResult};
use crate::vault::Vault;

/// Something about the open vault's backups changed: ask for `backup_status` again.
pub const BACKUP_CHANGED_EVENT: &str = "backup://changed";
/// Same override as the other device settings (E2E tests use a throwaway folder).
const CONFIG_DIR_ENV: &str = "AXIS_CONFIG_DIR";
/// Let a vault that was just opened finish loading before reading all of it.
const AFTER_OPENING: Duration = Duration::from_secs(30);
/// The longest wait between two looks at the clock. Waits don't count time asleep.
const LOOK_EVERY: Duration = Duration::from_secs(5 * 60);

#[derive(Default)]
pub struct BackupState {
    /// One change to `backups.json` at a time.
    store: Mutex<()>,
    /// The backup or restore under way; there is only ever one.
    running: Mutex<Option<Running>>,
    schedule: Mutex<Schedule>,
    wake: Condvar,
}

#[derive(Clone)]
struct Running {
    root: Option<PathBuf>,
    done: usize,
    total: usize,
}

#[derive(Default)]
struct Schedule {
    changed: bool,
    not_before: Option<Instant>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn settings_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = match std::env::var(CONFIG_DIR_ENV) {
        Ok(dir) => PathBuf::from(dir),
        Err(_) => app
            .path()
            .app_config_dir()
            .map_err(|e| AppError::Io(e.to_string()))?,
    };
    Ok(dir.join("backups.json"))
}

fn load(app: &AppHandle, root: &Path) -> AppResult<VaultBackup> {
    let state = app.state::<BackupState>();
    let _one = lock(&state.store);
    Ok(Store::load(&settings_path(app)?)?.get(root))
}

/// Change one vault's settings, leaving the others' alone.
fn change(app: &AppHandle, root: &Path, f: impl FnOnce(&mut VaultBackup)) -> AppResult<()> {
    let state = app.state::<BackupState>();
    let _one = lock(&state.store);
    let path = settings_path(app)?;
    let mut store = Store::load(&path)?;
    f(store.entry(root));
    store.save(&path)
}

fn changed(app: &AppHandle) {
    let _ = app.emit(BACKUP_CHANGED_EVENT, ());
}

/// Wake the schedule. Waits first when a vault was just opened.
fn wake(app: &AppHandle, not_before: Option<Instant>) {
    let state = app.state::<BackupState>();
    *lock(&state.schedule) = Schedule {
        changed: true,
        not_before,
    };
    state.wake.notify_all();
}

pub fn vault_opened(app: &AppHandle) {
    wake(app, Some(Instant::now() + AFTER_OPENING));
}

// ---- Running one at a time ----

/// Held while a backup or a restore runs; clears its progress when dropped.
struct Slot<'a> {
    app: &'a AppHandle,
    told: Instant,
}

impl<'a> Slot<'a> {
    fn take(app: &'a AppHandle, root: Option<&Path>) -> AppResult<Self> {
        let state = app.state::<BackupState>();
        let mut running = lock(&state.running);
        if running.is_some() {
            return Err(AppError::Io(
                "A backup is still running. Try again when it is done.".into(),
            ));
        }
        *running = Some(Running {
            root: root.map(Path::to_path_buf),
            done: 0,
            total: 0,
        });
        drop(running);
        changed(app);
        Ok(Self {
            app,
            told: Instant::now(),
        })
    }

    fn progress(&mut self, done: usize, total: usize) {
        if let Some(running) = lock(&self.app.state::<BackupState>().running).as_mut() {
            (running.done, running.total) = (done, total);
        }
        if self.told.elapsed() >= Duration::from_millis(250) {
            self.told = Instant::now();
            changed(self.app);
        }
    }
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        *lock(&self.app.state::<BackupState>().running) = None;
        changed(self.app);
    }
}

/// Back `vault` up and remember how it went.
fn back_up(app: &AppHandle, vault: &Vault, always: bool) -> AppResult<()> {
    let root = vault.root();
    let settings = load(app, root)?;
    let mut slot = Slot::take(app, Some(root))?;
    let started = now_ms();
    let result = backup::run(
        &Job {
            root,
            name: &vault.info().name,
            folder: Path::new(&settings.folder),
            keep_days: settings.keep_days,
            always,
            now: Local::now(),
        },
        &mut |done, total| slot.progress(done, total),
    );
    change(app, root, |s| {
        if s.folder != settings.folder {
            return; // Another folder was chosen meanwhile, and it has nothing yet.
        }
        s.last_try_ms = Some(started);
        match &result {
            Ok(done) => {
                s.last_ok_ms = Some(started);
                s.last_error = None;
                s.skipped = done.skipped.clone();
                s.skipped_count = done.skipped_count;
            }
            Err(e) => s.last_error = Some(e.to_string()),
        }
    })?;
    result.map(|_| ())
}

// ---- The schedule ----

/// Start the thread that makes backups when they are due. It sleeps until something
/// changes while the open vault has none set up.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        let wait = tick(&app);
        let state = app.state::<BackupState>();
        let mut schedule = lock(&state.schedule);
        if !schedule.changed {
            schedule = match wait {
                Some(wait) => {
                    state
                        .wake
                        .wait_timeout(schedule, wait)
                        .unwrap_or_else(|e| e.into_inner())
                        .0
                }
                None => state.wake.wait(schedule).unwrap_or_else(|e| e.into_inner()),
            };
        }
        schedule.changed = false;
    });
}

/// Make the open vault's backup if it is due. Returns how long to wait before looking
/// again; `None` when there is nothing to wait for.
fn tick(app: &AppHandle) -> Option<Duration> {
    let vault = app.state::<AppState>().current().ok()?;
    // Settings that can't be read are shown by `backup_status`.
    let settings = load(app, vault.root()).ok().filter(|s| s.enabled)?;
    let not_before = lock(&app.state::<BackupState>().schedule).not_before;
    let hold = not_before.map_or(Duration::ZERO, |t| {
        t.saturating_duration_since(Instant::now())
    });
    if !hold.is_zero() {
        return Some(hold);
    }
    let now = now_ms();
    let due = settings.due_ms(now);
    if due > now {
        return Some(Duration::from_millis(due - now).min(LOOK_EVERY));
    }
    if let Err(e) = back_up(app, &vault, false) {
        eprintln!("backup of {} failed: {e}", vault.root().display());
    }
    // Look at the clock again soon: done, waiting to retry, or a restore was in the way.
    Some(Duration::from_secs(60))
}

// ---- Commands ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    root: String,
    enabled: bool,
    folder: String,
    every_hours: u32,
    keep_days: u32,
    last_ok_ms: Option<u64>,
    last_error: Option<String>,
    /// Files the last backup had to leave out: the first few by name, and how many.
    skipped: Vec<String>,
    skipped_count: usize,
    /// The backup folder is on the vault's own drive.
    same_drive: bool,
    needs_attention: bool,
    running: bool,
    done: usize,
    total: usize,
}

fn status(app: &AppHandle, vault: &Vault) -> AppResult<BackupStatus> {
    let root = vault.root();
    let s = load(app, root)?;
    let running = lock(&app.state::<BackupState>().running)
        .clone()
        .filter(|r| r.root.as_deref() == Some(root));
    Ok(BackupStatus {
        root: root.display().to_string(),
        same_drive: !s.folder.is_empty() && backup::same_drive(Path::new(&s.folder), root),
        needs_attention: s.needs_attention(now_ms()),
        enabled: s.enabled,
        folder: s.folder,
        every_hours: s.every_hours,
        keep_days: s.keep_days,
        last_ok_ms: s.last_ok_ms,
        last_error: s.last_error,
        skipped: s.skipped,
        skipped_count: s.skipped_count,
        running: running.is_some(),
        done: running.as_ref().map_or(0, |r| r.done),
        total: running.as_ref().map_or(0, |r| r.total),
    })
}

/// Reading a large vault takes a while: keep it off the threads that serve commands.
async fn in_background<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::Io(e.to_string()))?
}

#[tauri::command(async)]
pub fn backup_status(app: AppHandle) -> AppResult<BackupStatus> {
    status(&app, &app.state::<AppState>().current()?)
}

/// Change the open vault's backup settings, provided it is still `vault_root`.
#[tauri::command(async)]
pub fn backup_save_settings(
    app: AppHandle,
    vault_root: String,
    enabled: bool,
    folder: String,
    every_hours: u32,
    keep_days: u32,
) -> AppResult<BackupStatus> {
    let vault = app.state::<AppState>().vault_at(Some(&vault_root))?;
    let folder = folder.trim().to_string();
    let before = load(&app, vault.root())?;
    let moved = folder != before.folder;
    // How often can be changed while the drive is away; a new folder has to be there.
    if (moved && !folder.is_empty()) || (enabled && !before.enabled) {
        backup::check_folder(&folder, vault.root())?;
    }
    change(&app, vault.root(), |s| {
        s.enabled = enabled && !folder.is_empty();
        s.folder = folder;
        s.every_hours = every_hours.clamp(1, 24 * 31);
        s.keep_days = keep_days.clamp(1, 3650);
        if moved {
            // Nothing is in the new folder yet, so a backup is due.
            (s.last_ok_ms, s.last_try_ms, s.last_error) = (None, None, None);
            (s.skipped, s.skipped_count) = (Vec::new(), 0);
        }
    })?;
    wake(&app, None);
    changed(&app);
    status(&app, &vault)
}

/// "Back up now", also when nothing has changed or automatic backups are off.
#[tauri::command]
pub async fn backup_now(app: AppHandle, vault_root: String) -> AppResult<BackupStatus> {
    in_background(move || {
        let vault = app.state::<AppState>().vault_at(Some(&vault_root))?;
        back_up(&app, &vault, true)?;
        status(&app, &vault)
    })
    .await
}

/// The open vault's backups, newest first.
#[tauri::command]
pub async fn backup_list(app: AppHandle) -> AppResult<Vec<BackupFile>> {
    in_background(move || {
        let vault = app.state::<AppState>().current()?;
        let settings = load(&app, vault.root())?;
        if settings.folder.is_empty() {
            return Ok(Vec::new());
        }
        backup::list(Path::new(&settings.folder), &backup::vault_id(vault.root()))
    })
    .await
}

/// Unpack a backup into a new folder in `parent`. Needs no open vault, so it also works on
/// a new computer.
#[tauri::command]
pub async fn backup_restore(app: AppHandle, file: String, parent: String) -> AppResult<Restored> {
    in_background(move || {
        let open = app.state::<AppState>().current().ok();
        if open.is_some_and(|v| backup::is_inside(Path::new(&parent), v.root())) {
            return Err(AppError::Io(
                "Choose a folder outside the open vault, or its notes would be in it twice.".into(),
            ));
        }
        let mut slot = Slot::take(&app, None)?;
        backup::restore(Path::new(&file), Path::new(&parent), &mut |done, total| {
            slot.progress(done, total)
        })
    })
    .await
}
