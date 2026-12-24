use std::io::Cursor;

use tempfile::TempDir;

use super::*;

/// A vault and a backup folder, each on its own.
struct Setup {
    _dir: TempDir,
    vault: PathBuf,
    backups: PathBuf,
}

const DAY_MS: u64 = 24 * HOUR_MS;

fn write(root: &Path, rel: &str, bytes: impl AsRef<[u8]>) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(dir.path()).unwrap();
    let (vault, backups) = (base.join("My Notes"), base.join("Backups"));
    fs::create_dir(&backups).unwrap();
    write(
        &vault,
        "School/Biology.md",
        "# Biology\n\ncells ".repeat(500),
    );
    write(&vault, "Ünïcode ☕ note.md", "naïve");
    write(&vault, "Media/photo.png", [0x89, b'P', b'N', b'G', 0, 1, 2]);
    write(&vault, "Empty.md", "");
    write(&vault, ".axisnotes/config.json", r#"{"theme":"dark"}"#);
    write(&vault, ".axisnotes/history/Biology/1.md", "old text");
    write(&vault, ".obsidian/app.json", "{}");
    fs::create_dir_all(vault.join("Empty folder/Inner")).unwrap();
    // Rebuilt by the app, or still being written: not in a backup.
    write(&vault, ".axisnotes/index.db", "index");
    write(&vault, ".axisnotes/index.db-wal", "index");
    write(&vault, ".axisnotes/embeddings/model.json", "[]");
    write(&vault, ".Biology.md.1-0.axisnotes-tmp", "half");
    Setup {
        _dir: dir,
        vault,
        backups,
    }
}

fn at(text: &str) -> DateTime<Local> {
    let naive = chrono::NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").unwrap();
    Local.from_local_datetime(&naive).earliest().unwrap()
}

impl Setup {
    fn job<'a>(&'a self, now: &str, always: bool) -> Job<'a> {
        Job {
            root: &self.vault,
            name: "My Notes",
            folder: &self.backups,
            keep_days: 14,
            always,
            now: at(now),
        }
    }

    fn back_up(&self, now: &str) -> Done {
        run(&self.job(now, true), &mut |_, _| {}).unwrap()
    }

    fn list(&self) -> Vec<BackupFile> {
        list(&self.backups, &vault_id(&self.vault)).unwrap()
    }

    fn in_backups(&self) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(&self.backups)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn restore_into(&self, file: &Path, parent: &str) -> AppResult<Restored> {
        let parent = self.vault.parent().unwrap().join(parent);
        fs::create_dir_all(&parent).unwrap();
        restore(file, &parent, &mut |_, _| {})
    }
}

/// Every file under `root` with its content, and every folder.
fn contents(root: &Path) -> BTreeMap<String, Option<Vec<u8>>> {
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<String, Option<Vec<u8>>>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path.strip_prefix(root).unwrap().to_string_lossy();
            let rel = rel.replace('\\', "/");
            if path.is_dir() {
                out.insert(rel, None);
                walk(root, &path, out);
            } else {
                out.insert(rel, Some(fs::read(&path).unwrap()));
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

fn zip_with(comment: &str, entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        zip.start_file(
            *name,
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )
        .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.set_comment(comment);
    zip.finish().unwrap().into_inner()
}

const OURS: &str = r#"{"app":"AXISNotes","format":1,"vault":"My Notes","id":"x","createdMs":1766500000000,"files":1,"skipped":0,"fingerprint":""}"#;

#[test]
fn a_restored_backup_is_the_vault_again() {
    let s = setup();
    let written = at("2026-03-04 05:06");
    fs::File::options()
        .write(true)
        .open(s.vault.join("School/Biology.md"))
        .unwrap()
        .set_modified(written.into())
        .unwrap();

    let done = s.back_up("2026-12-24 15:30");
    let file = done.file.unwrap();
    assert_eq!(file.file_name().unwrap(), "My Notes 2026-12-24 1530.zip");
    assert_eq!((done.skipped_count, s.in_backups().len()), (0, 1));

    let restored = s.restore_into(&file, "elsewhere").unwrap();
    let root = PathBuf::from(&restored.root);
    assert_eq!(
        root.file_name().unwrap(),
        "My Notes (restored 2026-12-24 1530)"
    );
    let mut expected = contents(&s.vault);
    expected.retain(|rel, _| !left_out(rel) && !rel.contains("embeddings"));
    assert!(expected.contains_key(".axisnotes/history/Biology/1.md"));
    assert!(expected.contains_key("Empty folder/Inner"));
    assert_eq!(contents(&root), expected);
    assert_eq!((restored.files, restored.failed_count), (7, 0));
    // Notes keep the day they were written.
    let modified = fs::metadata(root.join("School/Biology.md")).unwrap();
    assert_eq!(modified.modified().unwrap(), SystemTime::from(written));

    // Again: never into the folder that is there.
    let again = s.restore_into(&file, "elsewhere").unwrap();
    assert!(again.root.ends_with("(restored 2026-12-24 1530) (2)"));
}

#[test]
fn nothing_changed_makes_no_new_backup_unless_asked() {
    let s = setup();
    let quiet = |now| run(&s.job(now, false), &mut |_, _| {}).unwrap();
    assert!(quiet("2026-12-24 10:00").file.is_some());
    assert!(quiet("2026-12-25 10:00").file.is_none());
    assert_eq!(s.list().len(), 1);
    assert!(s.back_up("2026-12-25 11:00").file.is_some());
    write(&s.vault, "New.md", "new");
    assert!(quiet("2026-12-26 10:00").file.is_some());
    // The last one was deleted by hand: make it again.
    for b in s.list() {
        fs::remove_file(b.path).unwrap();
    }
    assert!(quiet("2026-12-27 10:00").file.is_some());
}

#[test]
fn two_in_one_minute_both_stay() {
    let s = setup();
    s.back_up("2026-12-24 15:30");
    s.back_up("2026-12-24 15:30");
    assert_eq!(
        s.in_backups(),
        [
            "My Notes 2026-12-24 1530 (2).zip",
            "My Notes 2026-12-24 1530.zip"
        ]
    );
}

#[test]
fn only_this_vaults_backups_are_listed_and_deleted() {
    let s = setup();
    let base = s.vault.parent().unwrap();
    // The user's own zip with a fitting name, a note, and another vault with this one's name.
    fs::write(
        s.backups.join("My Notes 2020-01-01 1000.zip"),
        zip_with("", &[("a.txt", b"mine")]),
    )
    .unwrap();
    fs::write(s.backups.join("My Notes 2020-01-02 1000.zip"), "no zip").unwrap();
    let other = base.join("Other/My Notes");
    write(&other, "Other.md", "other");
    for day in ["2020-01-03", "2020-01-04"] {
        let mut job = s.job("2020-01-01 00:00", true);
        job.root = &other;
        job.now = at(&format!("{day} 10:00"));
        run(&job, &mut |_, _| {}).unwrap();
    }
    let before = s.in_backups();
    assert_eq!(before.len(), 4);

    let mut job = s.job("2026-12-01 10:00", true);
    job.keep_days = 1;
    for day in 1..=4 {
        job.now = at(&format!("2026-12-0{day} 10:00"));
        run(&job, &mut |_, _| {}).unwrap();
    }
    let days: Vec<_> = s.list().iter().map(|b| b.name.clone()).collect();
    assert_eq!(
        days,
        [
            "My Notes 2026-12-04 1000.zip",
            "My Notes 2026-12-03 1000.zip"
        ]
    );
    for name in before {
        assert!(s.backups.join(&name).exists(), "{name} was deleted");
    }
}

fn made(when: &str, skipped: usize) -> BackupFile {
    BackupFile {
        path: when.into(),
        name: when.into(),
        created_ms: at(when).timestamp_millis() as u64,
        size: 1,
        files: 1,
        skipped,
        fingerprint: String::new(),
    }
}

#[test]
fn old_backups_are_thinned_out() {
    let pruned = |list: &[(&str, usize)], days, now| -> Vec<String> {
        let list = list.iter().map(|(when, n)| made(when, *n)).collect();
        to_prune(list, days, at(now))
            .into_iter()
            .map(|b| b.name)
            .collect()
    };
    let list = [
        ("2026-12-24 15:00", 0),
        ("2026-12-24 11:00", 0),
        ("2026-12-23 09:00", 0),
        ("2026-12-23 08:00", 0),
        ("2026-12-20 18:00", 0), // the newest of its day
        ("2026-12-20 09:00", 0),
        ("2026-12-19 09:00", 0),
        ("2026-11-30 09:00", 0), // the newest of its month
        ("2026-11-29 09:00", 0),
        ("2026-10-02 09:00", 0),
        ("2026-09-02 09:00", 0),
        ("2026-08-02 09:00", 0),
        ("2026-07-02 09:00", 0),
        ("2026-06-02 09:00", 0), // the seventh month
    ];
    assert_eq!(
        pruned(&list, 3, "2026-12-24 16:00"),
        [
            "2026-12-20 09:00",
            "2026-12-19 09:00",
            "2026-11-29 09:00",
            "2026-06-02 09:00"
        ]
    );
    // Back after a year: days without a backup don't count.
    assert_eq!(
        pruned(&list, 3, "2027-12-24 16:00"),
        [
            "2026-12-24 11:00",
            "2026-12-23 08:00",
            "2026-12-20 09:00",
            "2026-12-19 09:00",
            "2026-11-29 09:00",
            "2026-06-02 09:00"
        ]
    );
    // The last one with every file stays, however old.
    let partial = [
        ("2026-12-24 15:00", 2),
        ("2026-12-10 09:00", 1),
        ("2026-12-09 09:00", 0),
        ("2026-12-08 09:00", 0),
    ];
    assert_eq!(
        pruned(&partial, 1, "2026-12-24 16:00"),
        ["2026-12-10 09:00", "2026-12-08 09:00"]
    );
}

#[test]
fn the_folder_has_to_be_there_and_outside_the_vault() {
    let s = setup();
    let check = |p: &Path| check_folder(&p.to_string_lossy(), &s.vault);
    assert!(check(&s.backups).is_ok());
    assert!(check(s.vault.parent().unwrap()).is_ok());
    assert!(check(&s.vault).is_err());
    assert!(check(&s.vault.join("School")).is_err());
    assert!(check(&s.backups.join("missing")).is_err());
    assert!(check_folder("", &s.vault).is_err());
    assert!(check_folder("relative", &s.vault).is_err());
    assert!(same_drive(&s.backups, &s.vault));

    // The drive went away: an error, and no folder made in its place.
    let mut job = s.job("2026-12-24 15:30", true);
    let gone = s.backups.join("gone");
    job.folder = &gone;
    let error = run(&job, &mut |_, _| {}).unwrap_err().to_string();
    assert!(error.contains("can't be reached"), "{error}");
    assert!(!gone.exists());
}

#[test]
fn a_missing_vault_is_an_error_not_an_empty_backup() {
    let s = setup();
    fs::rename(&s.vault, s.vault.with_file_name("Moved")).unwrap();
    assert!(run(&s.job("2026-12-24 15:30", true), &mut |_, _| {}).is_err());
    assert!(s.in_backups().is_empty());
}

#[test]
fn links_are_followed_once_and_never_into_the_backups() {
    let s = setup();
    let link = |target: &Path, name: &str| {
        let link = s.vault.join(name);
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        // A junction needs no admin rights, unlike a symbolic link.
        assert!(std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap()
            .status
            .success());
    };
    let shared = s.vault.with_file_name("Shared");
    write(&shared, "Linked.md", "linked");
    link(&shared, "Shared");
    link(&s.vault, "School/loop");
    link(&s.backups, "Backups link");
    s.back_up("2026-12-24 15:30");
    let file = s.back_up("2026-12-24 15:31").file.unwrap();
    let restored = s.restore_into(&file, "elsewhere").unwrap();
    let names = contents(Path::new(&restored.root));
    assert!(names.contains_key("Shared/Linked.md"));
    assert!(!names
        .keys()
        .any(|n| n.contains("loop") || n.ends_with(".zip")));
}

#[cfg(windows)]
#[test]
fn a_locked_file_is_left_out_and_named() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = setup();
    let lock = |rel: &str| {
        fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(s.vault.join(rel))
            .unwrap()
    };
    let locked = lock("School/Biology.md");
    let done = s.back_up("2026-12-24 15:30");
    assert_eq!(done.skipped_count, 1);
    assert!(done.skipped[0].starts_with("School/Biology.md ("));
    assert_eq!((s.list()[0].files, s.list()[0].skipped), (6, 1));
    drop(locked);
    // Nothing changed, but the last backup isn't whole: make another.
    let next = run(&s.job("2026-12-25 15:30", false), &mut |_, _| {}).unwrap();
    assert!(next.file.is_some());
    assert_eq!(s.list()[0].skipped, 0);
}

/// Gives some bytes, then fails, like a disk with a bad sector.
struct Failing(usize);

impl Read for Failing {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.0 == 0 {
            return Err(io::Error::other("bad sector"));
        }
        let n = self.0.min(buffer.len());
        // Not one repeated byte, so it takes up room when packed too.
        for (i, b) in buffer[..n].iter_mut().enumerate() {
            *b = (i * i / 7) as u8;
        }
        self.0 -= n;
        Ok(n)
    }
}

#[test]
fn a_file_that_fails_halfway_leaves_the_others_whole() {
    let item = |rel: &str| Item {
        rel: rel.into(),
        path: PathBuf::new(),
        is_dir: false,
        len: 0,
        modified: None,
    };
    for name in ["bad.md", "bad.png"] {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        let mut skipped = Skipped::default();
        assert!(add_file(&mut zip, &item("a.md"), &b"first"[..], &mut skipped).unwrap());
        assert!(!add_file(&mut zip, &item(name), Failing(900_000), &mut skipped).unwrap());
        assert!(add_file(&mut zip, &item("c.md"), &b"last"[..], &mut skipped).unwrap());
        assert_eq!(skipped.named, [format!("{name} (bad sector)")]);
        let mut zip = ZipArchive::new(zip.finish().unwrap()).unwrap();
        assert_eq!(zip.len(), 2);
        let mut text = String::new();
        zip.by_index(1).unwrap().read_to_string(&mut text).unwrap();
        assert_eq!(text, "last");
    }
}

#[test]
fn a_damaged_backup_restores_what_it_can_and_says_what_not() {
    let s = setup();
    let mut bytes = zip_with(OURS, &[("Good.md", b"good text"), ("Bad.md", b"bad text")]);
    let hit = bytes.windows(8).position(|w| w == b"bad text").unwrap();
    bytes[hit] = b'B';
    let file = s.backups.join("damaged.zip");
    fs::write(&file, &bytes).unwrap();
    let restored = s.restore_into(&file, "elsewhere").unwrap();
    assert_eq!((restored.files, restored.failed_count), (1, 1));
    assert!(restored.failed[0].starts_with("Bad.md"));
    let files = contents(Path::new(&restored.root));
    assert_eq!(files.keys().collect::<Vec<_>>(), ["Good.md"]);

    // Checking a new backup finds the same damage.
    assert!(verify(&file, 2, &mut |_| {}).is_err());
    // Cut short, as by a drive pulled out: refused, and no folder left behind.
    fs::write(&file, &bytes[..bytes.len() / 2]).unwrap();
    assert!(s.restore_into(&file, "cut short").is_err());
    let left = s.vault.with_file_name("cut short");
    assert!(contents(&left).is_empty());
}

#[test]
fn a_backup_never_writes_outside_its_new_folder() {
    let s = setup();
    let file = s.backups.join("crafted.zip");
    let names = [
        "../escaped.md",
        "a/../../escaped.md",
        "/escaped.md",
        "Fine.md",
        #[cfg(windows)]
        "C:/escaped.md",
        #[cfg(windows)]
        "..\\escaped.md",
        #[cfg(windows)]
        "Fine.md:hidden",
        #[cfg(windows)]
        "NUL.md",
        #[cfg(windows)]
        "com1",
    ];
    let entries: Vec<(&str, &[u8])> = names.iter().map(|n| (*n, &b"x"[..])).collect();
    let crafted = OURS.replace("My Notes", "../../Notes");
    fs::write(&file, zip_with(&crafted, &entries)).unwrap();
    let restored = s.restore_into(&file, "deep/er").unwrap();
    assert_eq!(
        (restored.files, restored.failed_count),
        (1, names.len() - 1)
    );
    let parent = s.vault.with_file_name("deep");
    assert!(Path::new(&restored.root).starts_with(parent.join("er")));
    let base = contents(s.vault.parent().unwrap());
    let stray: Vec<_> = base.keys().filter(|n| n.contains("escaped")).collect();
    assert!(stray.is_empty(), "{stray:?}");
}

#[test]
fn other_files_are_not_restored() {
    let s = setup();
    let file = s.backups.join("x.zip");
    for bytes in [
        b"not a zip".to_vec(),
        zip_with("", &[("a.md", b"a")]),
        zip_with(&OURS.replace("AXISNotes", "Other"), &[("a.md", b"a")]),
        zip_with(
            &OURS.replace(r#""format":1"#, r#""format":2"#),
            &[("a.md", b"a")],
        ),
    ] {
        fs::write(&file, bytes).unwrap();
        assert!(s.restore_into(&file, "elsewhere").is_err());
        assert!(contents(&s.vault.with_file_name("elsewhere")).is_empty());
    }
}

#[test]
fn abandoned_files_are_cleared_after_a_day() {
    let s = setup();
    for name in [
        "My Notes 2026-12-01 1000.zip.77.axisnotes-tmp",
        "Other 2026-12-01 1000.zip.77.axisnotes-tmp",
        "My Notes list.txt",
    ] {
        fs::write(s.backups.join(name), "half").unwrap();
    }
    clear_abandoned(&s.backups, "My Notes", SystemTime::now());
    assert_eq!(s.in_backups().len(), 3);
    let later = SystemTime::now() + Duration::from_secs(25 * 3600);
    clear_abandoned(&s.backups, "My Notes", later);
    assert_eq!(
        s.in_backups(),
        [
            "My Notes list.txt",
            "Other 2026-12-01 1000.zip.77.axisnotes-tmp"
        ]
    );
}

#[test]
fn due_when_the_time_has_passed_and_retried_after_a_failure() {
    let now = 100 * DAY_MS;
    let mut s = VaultBackup {
        enabled: true,
        ..VaultBackup::default()
    };
    assert_eq!(s.due_ms(now), 0);
    s.last_ok_ms = Some(now - HOUR_MS);
    assert_eq!(s.due_ms(now), now + 23 * HOUR_MS);
    // The clock was set back.
    s.last_ok_ms = Some(now + DAY_MS);
    assert_eq!(s.due_ms(now), 0);

    // Failing, first for a short while, then for days.
    s.last_ok_ms = Some(now - DAY_MS);
    s.last_try_ms = Some(now);
    assert!(!s.needs_attention(now));
    s.last_error = Some("away".into());
    assert_eq!(s.due_ms(now), now + RETRY_MS);
    assert!(!s.needs_attention(now));
    assert!(s.needs_attention(now + 3 * DAY_MS));
    s.last_ok_ms = None;
    assert!(s.needs_attention(now));
    s.enabled = false;
    assert!(!s.needs_attention(now));
}

#[test]
fn settings_are_kept_for_each_vault_and_damage_is_not_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("config/backups.json");
    let (a, b) = (Path::new("/a"), Path::new("/b"));
    let mut store = Store::load(&path).unwrap();
    store.entry(a).folder = "/backups".into();
    store.entry(b).enabled = true;
    store.save(&path).unwrap();
    let store = Store::load(&path).unwrap();
    assert_eq!(store.get(a).folder, "/backups");
    assert!(!store.get(a).enabled && store.get(b).enabled);
    assert_eq!(store.get(Path::new("/c")), VaultBackup::default());
    fs::write(&path, "{ half").unwrap();
    assert!(Store::load(&path).is_err());
}

/// `cargo test --release backup_speed -- --ignored --nocapture`
#[test]
#[ignore = "measures time"]
fn backup_speed() {
    let s = setup();
    let line = "Some words of a note about cells and energy, number ";
    for n in 0..5_000 {
        let text = format!("# Note {n}\n\n{}", format!("{line}{n}.\n").repeat(40));
        write(&s.vault, &format!("Folder {}/Note {n}.md", n % 50), text);
    }
    let photo: Vec<u8> = (0..4_000_000u32)
        .map(|i| (i.wrapping_mul(i) / 7) as u8)
        .collect();
    for n in 0..50 {
        write(&s.vault, &format!("Media/{n}.png"), &photo);
    }
    for (what, always) in [("backup", true), ("nothing changed", false)] {
        let start = std::time::Instant::now();
        run(&s.job("2026-12-24 15:30", always), &mut |_, _| {}).unwrap();
        println!("{what}: {:?}", start.elapsed());
    }
    let start = std::time::Instant::now();
    s.restore_into(Path::new(&s.list()[0].path), "elsewhere")
        .unwrap();
    println!("restore: {:?}, {} bytes", start.elapsed(), s.list()[0].size);
}
