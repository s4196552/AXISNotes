//! Vault backups (T-363): a zip of the whole vault in a folder the user chooses, and
//! restoring one into a new folder.
//!
//! - **What is copied:** every file and folder of the vault, hidden ones included, so its
//!   settings, themes and version history come back too. Only what AXISNotes can rebuild is
//!   left out (the search index), and its own temporary files.
//! - **A backup is checked before it counts:** it is written under a temporary name, flushed
//!   to the disk, read back in full (each file's checksum) and only then given its name.
//! - **Nothing is hidden:** a file that can't be read is left out and named in the result.
//! - **Old backups** are thinned out by [`to_prune`]. Only files whose zip comment says they
//!   are backups of this vault are ever deleted.
//! - **Restoring never overwrites:** it always makes a new folder.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Datelike, Days, Local, NaiveDate, TimeZone, Timelike};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{AppError, AppResult};
use crate::vault::{flush_unsupported, replace_file, META_DIR};

const TEMP_SUFFIX: &str = ".axisnotes-tmp";
const APP: &str = "AXISNotes";
/// Raised only if an older version could no longer restore what this one writes.
const FORMAT: u32 = 1;
/// One backup a month is kept for this many months, besides the daily ones.
const KEEP_MONTHS: usize = 6;
/// How many unreadable files are named; the rest are only counted.
const NAMED_SKIPPED: usize = 5;
/// After a failure, wait this long before trying again.
const RETRY_MS: u64 = 15 * 60_000;
const HOUR_MS: u64 = 3_600_000;
/// A failing backup is brought up once the last good one is this much later than due.
const GRACE_MS: u64 = 48 * HOUR_MS;
/// Already compressed: packing these again takes time and saves nothing.
const PACKED: &[&str] = &[
    "7z", "aac", "avi", "avif", "docx", "epub", "flac", "gif", "gz", "heic", "jpeg", "jpg", "m4a",
    "m4v", "mkv", "mov", "mp3", "mp4", "mpg", "odt", "ogg", "opus", "pdf", "png", "pptx", "rar",
    "webm", "webp", "woff", "woff2", "xlsx", "zip",
];

// ---- Settings, kept on this computer for each vault ----

/// How one vault is backed up, and how the last attempt went.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VaultBackup {
    pub enabled: bool,
    pub folder: String,
    pub every_hours: u32,
    /// Keep the newest backup of this many days (see `to_prune`).
    pub keep_days: u32,
    /// When the vault was last known to be backed up: a backup was made, or nothing had
    /// changed since the last one.
    pub last_ok_ms: Option<u64>,
    pub last_try_ms: Option<u64>,
    /// Why the last attempt failed; `None` when it worked.
    pub last_error: Option<String>,
    /// Files the last backup had to leave out: the first few by name, and how many.
    pub skipped: Vec<String>,
    pub skipped_count: usize,
}

impl Default for VaultBackup {
    fn default() -> Self {
        Self {
            enabled: false,
            folder: String::new(),
            every_hours: 24,
            keep_days: 14,
            last_ok_ms: None,
            last_try_ms: None,
            last_error: None,
            skipped: Vec::new(),
            skipped_count: 0,
        }
    }
}

impl VaultBackup {
    /// When the next backup is due (0: now). A clock that was set back doesn't stop them.
    pub fn due_ms(&self, now: u64) -> u64 {
        let due = match self.last_ok_ms {
            Some(ok) if ok <= now => ok + u64::from(self.every_hours) * HOUR_MS,
            _ => 0,
        };
        match self.last_try_ms {
            Some(tried) if self.last_error.is_some() && tried <= now => due.max(tried + RETRY_MS),
            _ => due,
        }
    }

    /// Backups are failing and the last good one is old (or there is none): tell the user.
    /// A drive that is only away for a day or two is no reason to.
    pub fn needs_attention(&self, now: u64) -> bool {
        self.enabled
            && self.last_error.is_some()
            && self
                .last_ok_ms
                .is_none_or(|ok| now > ok + u64::from(self.every_hours) * HOUR_MS + GRACE_MS)
    }
}

/// `backups.json` in the app's settings folder, by vault folder.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Store {
    vaults: BTreeMap<String, VaultBackup>,
}

impl Store {
    pub fn load(path: &Path) -> AppResult<Self> {
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => {
                return Err(AppError::Io(format!(
                    "The backup settings can't be read: {e}"
                )))
            }
        };
        // Never taken for "no backups set up": that would switch them off without a word.
        serde_json::from_str(&text).map_err(|e| {
            AppError::Io(format!(
                "The backup settings file is damaged ({e}). Fix or delete it, then set up backups again: {}",
                path.display()
            ))
        })
    }

    pub fn save(&self, path: &Path) -> AppResult<()> {
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let json = serde_json::to_string_pretty(self).map_err(|e| AppError::Io(e.to_string()))?;
        Ok(replace_file(path, json.as_bytes())?)
    }

    pub fn get(&self, root: &Path) -> VaultBackup {
        self.vaults.get(&key(root)).cloned().unwrap_or_default()
    }

    pub fn entry(&mut self, root: &Path) -> &mut VaultBackup {
        self.vaults.entry(key(root)).or_default()
    }
}

fn key(root: &Path) -> String {
    root.display().to_string()
}

/// Whether `folder` can hold the backups of the vault at `root`.
pub fn check_folder(folder: &str, root: &Path) -> AppResult<()> {
    let path = Path::new(folder);
    if folder.is_empty() {
        return Err(AppError::Io("Choose a backup folder first.".into()));
    }
    if !path.is_absolute() || !path.is_dir() {
        return Err(unreachable_folder(path));
    }
    if is_inside(path, root) {
        return Err(AppError::Io(
            "Choose a folder outside your vault. A backup kept in the vault is lost with it."
                .into(),
        ));
    }
    Ok(())
}

fn unreachable_folder(folder: &Path) -> AppError {
    AppError::Io(format!(
        "The backup folder can't be reached: {}. If it is on another drive or computer, check that it is connected.",
        folder.display()
    ))
}

fn canonical(path: &Path) -> PathBuf {
    dunce::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// `path` is `folder` or somewhere in it, links resolved.
pub fn is_inside(path: &Path, folder: &Path) -> bool {
    canonical(path).starts_with(canonical(folder))
}

/// Both are on one drive, so a drive that fails takes both. (Two partitions of one disk
/// can't be told apart from two disks.)
#[cfg(windows)]
pub fn same_drive(a: &Path, b: &Path) -> bool {
    let drive = |p: &Path| match canonical(p).components().next() {
        Some(Component::Prefix(p)) => Some(p.as_os_str().to_ascii_lowercase()),
        _ => None,
    };
    drive(a).is_some() && drive(a) == drive(b)
}

#[cfg(unix)]
pub fn same_drive(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev(),
        _ => false,
    }
}

// ---- What a backup says about itself ----

/// The zip's comment: which vault it is a backup of, and what is in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    app: String,
    format: u32,
    /// The vault's name, for the folder it is restored into.
    vault: String,
    /// Tells this vault's backups from another's in the same folder; see `vault_id`.
    id: String,
    created_ms: u64,
    files: usize,
    /// How many files couldn't be read.
    skipped: usize,
    /// Changes when any file is added, removed or changed.
    fingerprint: String,
}

/// Names a vault without giving away where it is: its folder and this computer, hashed.
pub fn vault_id(root: &Path) -> String {
    let computer = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_default();
    let text = format!("{computer}\n{}", root.display());
    hex(ring::digest::digest(&ring::digest::SHA256, text.as_bytes()).as_ref())[..16].to_string()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The comment of a backup, read from the end of the file, so a folder full of large
/// backups is listed at once. `None` for any other file.
fn read_manifest(path: &Path) -> Option<Manifest> {
    const TAIL: u64 = 8 * 1024;
    /// The end record: a signature, 16 bytes, then the comment's length and the comment.
    const END: usize = 22;
    let mut file = fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut tail = Vec::new();
    file.take(TAIL).read_to_end(&mut tail).ok()?;
    let at = (0..=tail.len().checked_sub(END)?).rev().find(|&i| {
        tail[i..].starts_with(b"PK\x05\x06")
            && usize::from(u16::from_le_bytes([tail[i + 20], tail[i + 21]])) == tail.len() - i - END
    })?;
    parse_manifest(&tail[at + END..])
}

fn parse_manifest(comment: &[u8]) -> Option<Manifest> {
    serde_json::from_slice::<Manifest>(comment)
        .ok()
        .filter(|m| m.app == APP)
}

/// A backup in the backup folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFile {
    pub path: String,
    pub name: String,
    pub created_ms: u64,
    pub size: u64,
    pub files: usize,
    /// How many files it had to leave out.
    pub skipped: usize,
    #[serde(skip)]
    fingerprint: String,
}

/// This vault's backups in `folder`, newest first.
pub fn list(folder: &Path, id: &str) -> AppResult<Vec<BackupFile>> {
    let entries = fs::read_dir(folder).map_err(|_| unreachable_folder(folder))?;
    let mut out: Vec<BackupFile> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_string();
            if !name.to_lowercase().ends_with(".zip") {
                return None;
            }
            let manifest = read_manifest(&entry.path()).filter(|m| m.id == id)?;
            Some(BackupFile {
                path: entry.path().display().to_string(),
                name,
                created_ms: manifest.created_ms,
                size: entry.metadata().ok()?.len(),
                files: manifest.files,
                skipped: manifest.skipped,
                fingerprint: manifest.fingerprint,
            })
        })
        .collect();
    out.sort_by(|a, b| (b.created_ms, &b.name).cmp(&(a.created_ms, &a.name)));
    Ok(out)
}

// ---- Making a backup ----

struct Item {
    /// Path in the vault, with forward slashes.
    rel: String,
    path: PathBuf,
    is_dir: bool,
    len: u64,
    modified: Option<SystemTime>,
}

#[derive(Default)]
struct Skipped {
    named: Vec<String>,
    count: usize,
}

impl Skipped {
    fn add(&mut self, rel: &str, why: impl std::fmt::Display) {
        self.count += 1;
        if self.named.len() < NAMED_SKIPPED {
            self.named.push(format!("{rel} ({why})"));
        }
    }
}

/// What AXISNotes makes again by itself, and files it is still writing.
fn left_out(rel: &str) -> bool {
    let meta = rel
        .strip_prefix(META_DIR)
        .and_then(|rest| rest.strip_prefix('/'));
    rel.ends_with(TEMP_SUFFIX)
        || meta.is_some_and(|name| name.starts_with("index.db") || name == "embeddings")
}

/// Everything in the vault, in a fixed order. Like the app's own walk (`vault::Walk`),
/// folder links are followed once; unlike it, hidden files are included and whatever can't
/// be read is reported. `backups` is never entered, in case a link leads there.
fn collect(root: &Path, backups: &Path) -> AppResult<(Vec<Item>, Skipped)> {
    let mut items = Vec::new();
    let mut skipped = Skipped::default();
    let mut linked = HashSet::new();
    let backups = canonical(backups);
    // (folder, its path in the vault, where it really is)
    let mut folders = vec![(root.to_path_buf(), String::new(), canonical(root))];
    while let Some((dir, dir_rel, real)) = folders.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(e) if dir_rel.is_empty() => {
                return Err(AppError::Io(format!("The vault can't be read: {e}")))
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => {
                skipped.add(&dir_rel, e);
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(e) => {
                    skipped.add(&dir_rel, e);
                    continue;
                }
            };
            let file_name = entry.file_name();
            let rel = |name: &str| match dir_rel.is_empty() {
                true => name.to_string(),
                false => format!("{dir_rel}/{name}"),
            };
            let Some(name) = file_name.to_str() else {
                skipped.add(
                    &rel(&file_name.to_string_lossy()),
                    "its name can't be stored",
                );
                continue;
            };
            let rel = rel(name);
            if left_out(&rel) {
                continue;
            }
            let path = entry.path();
            let link = entry.file_type().is_ok_and(|t| t.is_symlink());
            let meta = match fs::metadata(&path) {
                Ok(meta) => meta,
                // Deleted a moment ago, or a link to nothing: there is nothing to keep.
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => {
                    skipped.add(&rel, e);
                    continue;
                }
            };
            if meta.is_dir() {
                let target = if link {
                    canonical(&path)
                } else {
                    real.join(name)
                };
                if target == backups
                    || (link && (real.starts_with(&target) || !linked.insert(target.clone())))
                {
                    continue;
                }
                folders.push((path.clone(), rel.clone(), target));
            } else if !meta.is_file() {
                continue; // a socket or a pipe
            }
            items.push(Item {
                rel,
                path,
                is_dir: meta.is_dir(),
                len: if meta.is_dir() { 0 } else { meta.len() },
                modified: meta.modified().ok().filter(|_| meta.is_file()),
            });
        }
    }
    items.sort_by(|a, b| a.rel.cmp(&b.rel));
    Ok((items, skipped))
}

fn fingerprint(items: &[Item]) -> String {
    let mut hash = ring::digest::Context::new(&ring::digest::SHA256);
    for item in items {
        let modified = item
            .modified
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        hash.update(format!("{}\0{}\0{modified}\n", item.rel, item.len).as_bytes());
    }
    hex(hash.finish().as_ref())
}

pub struct Job<'a> {
    pub root: &'a Path,
    pub name: &'a str,
    pub folder: &'a Path,
    pub keep_days: u32,
    /// Make one even if nothing changed since the last ("Back up now").
    pub always: bool,
    pub now: DateTime<Local>,
}

#[derive(Debug)]
pub struct Done {
    /// The new backup; `None` when nothing had changed since the last one.
    #[cfg_attr(not(test), allow(dead_code))]
    pub file: Option<PathBuf>,
    pub skipped: Vec<String>,
    pub skipped_count: usize,
}

/// Back the vault up. `progress` gets steps done and steps in all.
pub fn run(job: &Job, progress: &mut dyn FnMut(usize, usize)) -> AppResult<Done> {
    check_folder(&job.folder.to_string_lossy(), job.root)?;
    let id = vault_id(job.root);
    let (items, mut skipped) = collect(job.root, job.folder)?;
    let fingerprint = fingerprint(&items);
    if !job.always && skipped.count == 0 {
        let last = list(job.folder, &id)?.into_iter().next();
        if last.is_some_and(|b| b.fingerprint == fingerprint && b.skipped == 0) {
            return Ok(Done {
                file: None,
                skipped: Vec::new(),
                skipped_count: 0,
            });
        }
    }

    let vault = safe_name(job.name);
    clear_abandoned(job.folder, &vault, job.now.into());
    let stem = format!("{vault} {}", job.now.format("%Y-%m-%d %H%M"));
    let target = free_name(job.folder, &stem, ".zip");
    let temp = job.folder.join(format!(
        "{}.{}{TEMP_SUFFIX}",
        target.file_name().unwrap_or_default().to_string_lossy(),
        std::process::id()
    ));
    let manifest = Manifest {
        app: APP.into(),
        format: FORMAT,
        vault,
        id: id.clone(),
        created_ms: job.now.timestamp_millis().max(0) as u64,
        files: 0,
        skipped: 0,
        fingerprint,
    };
    let steps = items.len() * 2;
    let made = write_archive(&temp, &items, manifest, &mut skipped, &mut |n| {
        progress(n, steps)
    })
    .and_then(|entries| {
        // A vault whose drive went away reads like one with many unreadable files.
        if !job.root.is_dir() {
            return Err(AppError::Io(
                "The vault can't be read any more. Is its drive still connected?".into(),
            ));
        }
        verify(&temp, entries, &mut |n| progress(items.len() + n, steps))
    })
    .and_then(|()| Ok(fs::rename(&temp, &target)?));
    if let Err(e) = made {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }

    // The new backup is safe, so a failure here is no failed backup.
    for old in to_prune(
        list(job.folder, &id).unwrap_or_default(),
        job.keep_days,
        job.now,
    ) {
        let _ = fs::remove_file(old.path);
    }
    Ok(Done {
        file: Some(target),
        skipped_count: skipped.count,
        skipped: skipped.named,
    })
}

/// Write the zip and flush it to the disk. Returns how many entries it has.
fn write_archive(
    path: &Path,
    items: &[Item],
    mut manifest: Manifest,
    skipped: &mut Skipped,
    progress: &mut dyn FnMut(usize),
) -> AppResult<usize> {
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(write_error)?;
    let mut zip = ZipWriter::new(BufWriter::new(file));
    let mut entries = 0;
    for (n, item) in items.iter().enumerate() {
        progress(n);
        if item.is_dir {
            zip.add_directory(&*item.rel, SimpleFileOptions::default())
                .map_err(zip_write_error)?;
            entries += 1;
            continue;
        }
        let source = match fs::File::open(&item.path) {
            Ok(source) => source,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => {
                skipped.add(&item.rel, e);
                continue;
            }
        };
        if add_file(&mut zip, item, source, skipped)? {
            entries += 1;
            manifest.files += 1;
        }
    }
    if manifest.files == 0 && skipped.count > 0 {
        return Err(AppError::Io(format!(
            "None of the vault's files could be read: {}",
            skipped.named.join(", ")
        )));
    }
    manifest.skipped = skipped.count;
    zip.set_comment(serde_json::to_string(&manifest).map_err(|e| AppError::Io(e.to_string()))?);
    let mut out = zip.finish().map_err(zip_write_error)?;
    // Taking back a file that failed halfway can leave bytes behind the end.
    let end = out.stream_position().map_err(write_error)?;
    let file = out.into_inner().map_err(|e| write_error(e.into_error()))?;
    file.set_len(end).map_err(write_error)?;
    match file.sync_all() {
        Err(e) if !flush_unsupported(&e) => Err(write_error(e)),
        _ => Ok(entries),
    }
}

/// Add one file. `false` when it couldn't be read to the end; it is left out then.
fn add_file<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    item: &Item,
    source: impl Read,
    skipped: &mut Skipped,
) -> AppResult<bool> {
    let packed = Path::new(&item.rel)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| PACKED.contains(&e.to_lowercase().as_str()));
    let mut options = SimpleFileOptions::default()
        .compression_method(if packed {
            CompressionMethod::Stored
        } else {
            CompressionMethod::Deflated
        })
        // Sizes over 4 GB need a longer header; leave room for a file that is growing.
        .large_file(item.len > 0xF000_0000);
    if let Some(time) = item.modified.and_then(zip_time) {
        options = options.last_modified_time(time);
    }
    zip.start_file(&*item.rel, options)
        .map_err(zip_write_error)?;
    match copy(source, zip, u64::MAX) {
        Ok(_) => Ok(true),
        Err(CopyError::Write(e)) => Err(write_error(e)),
        Err(CopyError::Read(e)) => {
            zip.abort_file().map_err(zip_write_error)?;
            skipped.add(&item.rel, e);
            Ok(false)
        }
    }
}

/// Read the whole backup back: the zip reader compares every file with its checksum.
fn verify(path: &Path, entries: usize, progress: &mut dyn FnMut(usize)) -> AppResult<()> {
    let damaged = |why: String| {
        AppError::Io(format!(
            "The new backup didn't read back correctly, so it was not kept ({why}). The backup drive may be failing."
        ))
    };
    let file = fs::File::open(path)?;
    let mut zip = ZipArchive::new(BufReader::new(file)).map_err(|e| damaged(e.to_string()))?;
    if zip.len() != entries || parse_manifest(zip.comment()).is_none() {
        return Err(damaged("files are missing".into()));
    }
    for i in 0..zip.len() {
        progress(i);
        let mut entry = zip.by_index(i).map_err(|e| damaged(e.to_string()))?;
        io::copy(&mut entry, &mut io::sink()).map_err(|e| damaged(e.to_string()))?;
    }
    Ok(())
}

enum CopyError {
    Read(io::Error),
    Write(io::Error),
}

/// Copy at most `limit` bytes; more is a read error. Says which side failed.
fn copy(mut from: impl Read, to: &mut impl Write, limit: u64) -> Result<u64, CopyError> {
    let mut buffer = vec![0; 256 * 1024];
    let mut total = 0;
    loop {
        let n = match from.read(&mut buffer) {
            Ok(0) => return Ok(total),
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(CopyError::Read(e)),
        };
        total += n as u64;
        if total > limit {
            return Err(CopyError::Read(io::Error::other(
                "it is larger than it says",
            )));
        }
        to.write_all(&buffer[..n]).map_err(CopyError::Write)?;
    }
}

fn write_error(e: io::Error) -> AppError {
    AppError::Io(match e.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => {
            "There isn't enough space for it on that drive.".into()
        }
        io::ErrorKind::PermissionDenied => {
            format!("AXISNotes isn't allowed to write to that folder: {e}")
        }
        _ => format!("Writing it failed: {e}"),
    })
}

fn zip_write_error(e: zip::result::ZipError) -> AppError {
    match e {
        zip::result::ZipError::Io(e) => write_error(e),
        e => AppError::Io(format!("Writing it failed: {e}")),
    }
}

/// The part of a file name that comes from the vault's name.
fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .take(100)
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    if clean.is_empty() {
        "Vault".into()
    } else {
        clean.into()
    }
}

/// `folder/stem.ext`, or with ` (2)` and so on when that is taken.
fn free_name(folder: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = folder.join(format!("{stem}{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| folder.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

/// Remove unfinished backups of this vault that a crash or a power cut left behind. One
/// from the last day may still be being written, by another computer.
fn clear_abandoned(folder: &Path, vault: &str, now: SystemTime) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = name.starts_with(&format!("{vault} "))
            && name.contains(".zip.")
            && name.ends_with(TEMP_SUFFIX);
        let old = entry
            .metadata()
            .ok()
            .filter(fs::Metadata::is_file)
            .and_then(|m| m.modified().ok())
            .and_then(|t| now.duration_since(t).ok())
            .is_some_and(|age| age > Duration::from_secs(24 * 3600));
        if ours && old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Which of a vault's backups (newest first) to delete. Kept are:
/// - all of today's and yesterday's;
/// - the newest of each day, for `keep_days` days that have one (days without a backup
///   don't count, so a long break deletes nothing);
/// - the newest of each month, for [`KEEP_MONTHS`] months, for damage noticed late;
/// - the newest that has every file.
fn to_prune(backups: Vec<BackupFile>, keep_days: u32, now: DateTime<Local>) -> Vec<BackupFile> {
    let recent = now
        .date_naive()
        .checked_sub_days(Days::new(1))
        .unwrap_or(NaiveDate::MIN);
    let mut days = HashSet::new();
    let mut months = HashSet::new();
    let mut complete = false;
    backups
        .into_iter()
        .filter(|b| {
            let Some(day) = local_time(b.created_ms).map(|t| t.date_naive()) else {
                return false;
            };
            let first_complete = b.skipped == 0 && !std::mem::replace(&mut complete, true);
            let first_of_day = days.len() < keep_days.max(1) as usize && days.insert(day);
            let first_of_month =
                months.len() < KEEP_MONTHS && months.insert((day.year(), day.month()));
            !(day >= recent || first_complete || first_of_day || first_of_month)
        })
        .collect()
}

fn local_time(ms: u64) -> Option<DateTime<Local>> {
    Local.timestamp_millis_opt(i64::try_from(ms).ok()?).single()
}

/// Zip files hold local time, in steps of two seconds.
fn zip_time(time: SystemTime) -> Option<zip::DateTime> {
    let t: DateTime<Local> = time.into();
    zip::DateTime::from_date_and_time(
        u16::try_from(t.year()).ok()?,
        t.month() as u8,
        t.day() as u8,
        t.hour() as u8,
        t.minute() as u8,
        t.second() as u8,
    )
    .ok()
}

fn from_zip_time(t: zip::DateTime) -> Option<SystemTime> {
    Local
        .with_ymd_and_hms(
            i32::from(t.year()),
            u32::from(t.month()),
            u32::from(t.day()),
            u32::from(t.hour()),
            u32::from(t.minute()),
            u32::from(t.second()),
        )
        .earliest()
        .map(SystemTime::from)
}

// ---- Restoring ----

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    /// The new folder, ready to open as a vault.
    pub root: String,
    pub files: usize,
    /// Files that couldn't be restored: the first few by name, and how many.
    pub failed: Vec<String>,
    pub failed_count: usize,
}

/// Unpack the backup `file` into a new folder in `parent`. When it can't be completed the
/// new folder is removed again; a single damaged file doesn't stop the others.
pub fn restore(
    file: &Path,
    parent: &Path,
    progress: &mut dyn FnMut(usize, usize),
) -> AppResult<Restored> {
    let not_ours = || AppError::Io("That file isn't an AXISNotes backup.".into());
    let reader = BufReader::new(
        fs::File::open(file)
            .map_err(|e| AppError::Io(format!("The backup can't be opened: {e}")))?,
    );
    let mut zip = ZipArchive::new(reader)
        .map_err(|e| AppError::Io(format!("That file isn't a readable zip file: {e}")))?;
    let manifest = parse_manifest(zip.comment()).ok_or_else(not_ours)?;
    if manifest.format > FORMAT {
        return Err(AppError::Io(
            "This backup was made by a newer version of AXISNotes. Update AXISNotes first.".into(),
        ));
    }
    if !parent.is_dir() {
        return Err(AppError::NotFound(parent.display().to_string()));
    }
    let mut size: u64 = 0;
    for i in 0..zip.len() {
        size = size.saturating_add(zip.by_index_raw(i).map_err(|_| not_ours())?.size());
    }
    if fs2::available_space(parent).is_ok_and(|free| free < size) {
        return Err(write_error(io::ErrorKind::StorageFull.into()));
    }

    let when = local_time(manifest.created_ms)
        .map(|t| t.format("%Y-%m-%d %H%M").to_string())
        .unwrap_or_default();
    let stem = format!("{} (restored {when})", safe_name(&manifest.vault));
    let root = free_name(parent, &stem, "");
    // `create_dir` fails if it exists after all, so the folder removed below is always ours.
    fs::create_dir(&root).map_err(write_error)?;
    let result = unpack(&mut zip, &root, progress).and_then(|(files, failed)| {
        if files == 0 && failed.count > 0 {
            return Err(AppError::Io(format!(
                "Nothing in this backup could be restored: {}",
                failed.named.join(", ")
            )));
        }
        Ok(Restored {
            root: root.display().to_string(),
            files,
            failed_count: failed.count,
            failed: failed.named,
        })
    });
    if result.is_err() {
        let _ = fs::remove_dir_all(&root);
    }
    result
}

fn unpack<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    root: &Path,
    progress: &mut dyn FnMut(usize, usize),
) -> AppResult<(usize, Skipped)> {
    let total = zip.len();
    let mut files = 0;
    let mut failed = Skipped::default();
    for i in 0..total {
        progress(i, total);
        let mut entry = match zip.by_index(i) {
            Ok(entry) => entry,
            Err(e) => {
                failed.add(&format!("file {}", i + 1), e);
                continue;
            }
        };
        let name = entry.name().to_string();
        let Some(rel) = safe_path(&name).filter(|_| !entry.is_symlink()) else {
            failed.add(&name, "it can't be stored on this computer");
            continue;
        };
        let target = root.join(rel);
        let folder = if entry.is_dir() {
            Some(&*target)
        } else {
            target.parent()
        };
        if let Some(Err(e)) = folder.map(fs::create_dir_all) {
            failed.add(&name, e);
            continue;
        }
        if entry.is_dir() {
            continue;
        }
        let mut out = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(out) => out,
            Err(e) => {
                failed.add(&name, e);
                continue;
            }
        };
        let size = entry.size();
        match copy(&mut entry, &mut out, size) {
            Ok(_) => {
                if let Some(time) = entry.last_modified().and_then(from_zip_time) {
                    let _ = out.set_modified(time);
                }
                files += 1;
            }
            Err(CopyError::Write(e)) => return Err(write_error(e)),
            Err(CopyError::Read(e)) => {
                drop(out);
                let _ = fs::remove_file(&target);
                failed.add(&name, e);
            }
        }
    }
    Ok((files, failed))
}

/// An entry's name as a path that stays inside the folder it is restored into, and that
/// this computer can store as it is.
fn safe_path(name: &str) -> Option<PathBuf> {
    let name = name.trim_end_matches('/');
    let path = PathBuf::from(name);
    let ok = !name.is_empty()
        && path.components().all(|c| matches!(c, Component::Normal(_)))
        && name.split('/').all(storable);
    ok.then_some(path)
}

/// On Windows `:` names a hidden stream of another file, a trailing dot or space is
/// dropped, and names like `NUL` are devices: such a file would land somewhere else.
fn storable(part: &str) -> bool {
    if part.is_empty() || part == "." || part == ".." || part.contains('\0') {
        return false;
    }
    if !cfg!(windows) {
        return true;
    }
    let stem = part.split('.').next().unwrap_or_default().trim_end();
    let upper = stem.to_uppercase();
    let device = matches!(
        &*upper,
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (upper.starts_with("COM") || upper.starts_with("LPT"))
        && upper.chars().count() == 4
        && !upper.ends_with(|c: char| c.is_ascii_alphabetic());
    !device
        && !part.ends_with(['.', ' '])
        && !part.contains(|c: char| {
            c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '\\' | '|' | '?' | '*')
        })
}

#[cfg(test)]
#[path = "backup_tests.rs"]
mod tests;
