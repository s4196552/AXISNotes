import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { backend, type BackupFile, type BackupStatus, type RestoredBackup } from "../../ipc";
import { useUi } from "../commands/ui";
import { describeUnsaved, saveAll } from "../files/unsavedWork";
import { Field } from "../settings/parts";
import { switchVault } from "../vault/vaultSwitch";
import { messageOf, pickAndRestore, useBackups } from "./backups";
import "./backups.css";

// Settings → Backups (T-363): where backups go and how often, how the last one went, and
// restoring one.

const EVERY = [
  { hours: 4, label: "Every 4 hours" },
  { hours: 24, label: "Every day" },
  { hours: 168, label: "Every week" },
];
const KEEP = [7, 14, 30, 90];

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const count = (n: number) => `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return mb < 1024 ? `${mb.toFixed(mb < 10 ? 1 : 0)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

export function BackupSettings() {
  const { status, problem, refresh } = useBackups();
  const [error, setError] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupFile[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState<RestoredBackup | null>(null);

  useEffect(() => void refresh(), [refresh]);

  // The list again whenever a backup was made or the folder changed.
  const { root, folder, running, lastOkMs } = status ?? {};
  useEffect(() => {
    if (!root || running) return;
    let gone = false;
    backend.backupList().then(
      (list) => !gone && (setBackups(list), setListError(null)),
      (e: unknown) => !gone && (setBackups([]), setListError(messageOf(e))),
    );
    return () => {
      gone = true;
    };
  }, [root, folder, running, lastOkMs]);

  if (!status) return problem ? <p className="ai-error">{problem}</p> : null;

  const attempt = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(messageOf(e));
    }
    await refresh();
  };
  const save = (change: Partial<BackupStatus>) =>
    attempt(() => backend.backupSaveSettings(status.root, { ...status, ...change }));
  /** Choosing the first folder is how backups are set up, so it also turns them on. */
  const chooseFolder = async (turnOn = !status.folder) => {
    const picked = await backend.pickFolder();
    if (picked) await save({ folder: picked, enabled: turnOn || status.enabled });
  };
  const backUpNow = () =>
    attempt(async () => {
      const unsaved = await saveAll();
      await backend.backupNow(status.root);
      if (unsaved.length > 0)
        setError(`The backup was made without the unsaved changes in ${describeUnsaved(unsaved)}.`);
    });
  const restore = async (file?: string) => {
    setRestoring(true);
    setRestored(null);
    await attempt(async () => setRestored(await pickAndRestore(file)));
    setRestoring(false);
  };

  return (
    <div className="backup-settings">
      <p className="muted">
        A backup is a zip file with a copy of this whole vault: notes, attachments, settings and
        version history. Each one is read back to check it before it counts. These settings are for
        this vault on this computer.
      </p>
      <Field
        label="Backup folder"
        hint="Best on another drive, a USB stick or a network folder. A backup isn’t locked with a password, so choose a folder only you can open."
      >
        <div className="backup-row">
          {status.folder && <code className="backup-folder">{status.folder}</code>}
          <button onClick={() => void chooseFolder()}>
            <FolderOpen size={14} /> {status.folder ? "Change…" : "Choose folder…"}
          </button>
        </div>
        {status.sameDrive && (
          <span className="backup-warning">
            This folder is on the same drive as your vault. It helps against mistakes, but if that
            drive fails, both are lost.
          </span>
        )}
      </Field>
      <Field label="Automatic backups" hint="Made in the background while AXISNotes is open.">
        <label className="backup-row">
          <input
            type="checkbox"
            aria-label="Back up automatically"
            checked={status.enabled}
            onChange={(e) =>
              void (e.target.checked && !status.folder
                ? chooseFolder(true)
                : save({ enabled: e.target.checked }))
            }
          />
          Back up automatically
        </label>
        <select
          aria-label="How often"
          value={status.everyHours}
          disabled={!status.enabled}
          onChange={(e) => void save({ everyHours: Number(e.target.value) })}
        >
          {EVERY.map((o) => (
            <option key={o.hours} value={o.hours}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field
        label="Keep"
        hint="Every backup from today and yesterday is kept, then one a day, then one a month for 6 months. Older ones are deleted."
      >
        <select
          aria-label="Keep daily backups for"
          value={status.keepDays}
          onChange={(e) => void save({ keepDays: Number(e.target.value) })}
        >
          {KEEP.map((days) => (
            <option key={days} value={days}>
              Daily backups for {days} days
            </option>
          ))}
        </select>
      </Field>

      <div className="backup-now">
        <button
          className="primary"
          disabled={!status.folder || status.running || restoring}
          onClick={() => void backUpNow()}
        >
          {status.running ? "Backing up…" : "Back up now"}
        </button>
        <div role="status">
          <Progress status={status} />
        </div>
      </div>
      {(error ?? status.lastError) && (
        <p className="ai-error" role="alert">
          {error ?? `The last backup failed. ${status.lastError}`}
        </p>
      )}
      {status.skippedCount > 0 && (
        <p className="backup-warning">
          The last backup had to leave out {count(status.skippedCount)}: {status.skipped.join(", ")}
          {status.skippedCount > status.skipped.length && ", …"}
        </p>
      )}

      <h3>Restore</h3>
      <p className="muted">
        A backup is restored into a new folder where you choose, so nothing you have now is changed.
        Open that folder as a vault, or copy single notes out of it.
      </p>
      {listError && <p className="ai-error">{listError}</p>}
      {backups.length > 0 && (
        <ul className="backup-list" aria-label="Backups">
          {backups.map((b) => (
            <li key={b.path} title={b.name}>
              <span>{when(b.createdMs)}</span>
              <span className="muted">
                {count(b.files)}, {size(b.size)}
                {b.skipped > 0 && `, ${count(b.skipped)} left out`}
              </span>
              <button
                aria-label={`Restore the backup from ${when(b.createdMs)}`}
                disabled={restoring || status.running}
                onClick={() => void restore(b.path)}
              >
                Restore…
              </button>
            </li>
          ))}
        </ul>
      )}
      <button disabled={restoring || status.running} onClick={() => void restore()}>
        {restoring ? "Restoring…" : "Restore from a file…"}
      </button>
      {restored && (
        <div className="backup-restored" role="status">
          <p>
            Restored {count(restored.files)} to <code>{restored.root}</code>
          </p>
          {restored.failedCount > 0 && (
            <p className="ai-error">
              {count(restored.failedCount)} couldn’t be restored: {restored.failed.join(", ")}
              {restored.failedCount > restored.failed.length && ", …"}
            </p>
          )}
          <button
            onClick={() => {
              useUi.getState().close();
              void switchVault(restored.root);
            }}
          >
            Open the restored vault
          </button>
        </div>
      )}
    </div>
  );
}

function Progress({ status }: { status: BackupStatus }) {
  if (status.running)
    return (
      <progress
        aria-label="Backup progress"
        value={status.total ? status.done / status.total : undefined}
      />
    );
  if (status.lastOkMs)
    return (
      <>
        {status.skippedCount > 0 || status.lastError ? "Last backup" : "Everything backed up"}:{" "}
        {when(status.lastOkMs)}
      </>
    );
  return <span className="muted">This vault has no backup yet.</span>;
}
