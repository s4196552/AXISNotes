import { create } from "zustand";
import { backend, type BackupStatus, isBackendError, type RestoredBackup } from "../../ipc";

// Vault backups (T-363). The app's backend makes them when they are due; this keeps the
// window's view of how that is going.

export const messageOf = (e: unknown) => (isBackendError(e) ? e.message : String(e));

interface BackupsState {
  status: BackupStatus | null;
  /** Why the status can't be read, such as a damaged settings file. */
  problem: string | null;
  /** "Later" hides the banner until the app starts again. */
  dismissed: boolean;
  refresh(): Promise<void>;
}

export const useBackups = create<BackupsState>((set) => ({
  status: null,
  problem: null,
  dismissed: false,
  async refresh() {
    try {
      set({ status: await backend.backupStatus(), problem: null });
    } catch (e) {
      const none = isBackendError(e) && e.code === "NoVault";
      set({ status: null, problem: none ? null : messageOf(e) });
    }
  },
}));

/** Follow the open vault's backups, for the banner and the settings page. */
export function watchBackups(): () => void {
  const refresh = () => void useBackups.getState().refresh();
  let stopped = false;
  let unlisten: (() => void) | undefined;
  useBackups.setState({ status: null, problem: null });
  refresh();
  void backend.onBackupChanged(refresh).then((u) => (stopped ? u() : (unlisten = u)));
  return () => {
    stopped = true;
    unlisten?.();
  };
}

/** Ask where to put the restored vault, and for the backup unless `file` is given. It is
 *  always a new folder in the one chosen. Null when the user cancels. */
export async function pickAndRestore(file?: string): Promise<RestoredBackup | null> {
  const from = file ?? (await backend.pickImportFile("AXISNotes backup", ["zip"]));
  if (!from) return null;
  const parent = await backend.pickFolder();
  return parent ? backend.backupRestore(from, parent) : null;
}
