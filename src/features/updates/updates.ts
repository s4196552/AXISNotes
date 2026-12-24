import { create } from "zustand";
import { type AvailableUpdate, backend, isBackendError, type UpdateSettings } from "../../ipc";
import { freezeEditing, saveBeforeExit, unsavedChanges } from "../files/beforeExit";

// Updates from a folder (T-066): what the last check found, and installing it.

const message = (e: unknown) => (isBackendError(e) ? e.message : String(e));

interface UpdatesState {
  available: AvailableUpdate | null;
  /** "Later" hides the banner until a later check runs. */
  dismissed: boolean;
  checking: boolean;
  /** The last check finished (with or without an update). */
  checked: boolean;
  installing: boolean;
  error: string | null;
  /** Look in the updates folder; returns what it found. */
  check(): Promise<AvailableUpdate | null>;
  /** `chosen`: the user asked for this install (a button), so an update shown as not
   *  verified may install. The launch check never passes it. */
  install(chosen?: boolean): Promise<void>;
  dismiss(): void;
}

export const useUpdates = create<UpdatesState>((set, get) => ({
  available: null,
  dismissed: false,
  checking: false,
  checked: false,
  installing: false,
  error: null,
  async check() {
    set({ checking: true, checked: false, error: null });
    try {
      const available = await backend.updatesCheck();
      set({ available, dismissed: false, checked: true });
      return available;
    } catch (e) {
      set({ error: message(e) });
      return null;
    } finally {
      set({ checking: false });
    }
  },
  async install(chosen = false) {
    const update = get().available;
    if (!update || get().installing) return;
    if (!update.verified && !chosen) return;
    set({ installing: true, error: null });
    try {
      // Installing closes the app (T-073): freeze the window and save every open document
      // first, and don't install while any change can't be saved (e.g. a note with an
      // unresolved conflict).
      const unsaved = await saveBeforeExit();
      if (unsaved.length > 0) {
        const { sentence, them } = unsavedChanges(unsaved);
        set({
          installing: false,
          error: `Not installed, so no edits are lost. ${sentence} Resolve ${them}, then try again.`,
        });
        return;
      }
      // On success the app closes while the installer runs, then reopens updated.
      // Only an update the user saw marked as not verified may install unverified; if a
      // verified one turned unverified since the check, the backend refuses it.
      await backend.updatesInstall(update.version, chosen && !update.verified);
    } catch (e) {
      freezeEditing(false);
      set({ installing: false, error: message(e) });
    }
  },
  dismiss: () => set({ dismissed: true }),
}));

/** Once per app start: check the updates folder unless that is turned off, and install
 *  what it finds when automatic install is on (the default), this build can install and
 *  the update is verified (signed by the release key, T-282). An unverified one is only
 *  offered in the banner.
 *  Problems (e.g. an unreachable network folder) stay quiet here; Settings → Updates shows
 *  them. Installing still saves every open document first and refuses over unsaved edits,
 *  showing why in the banner. */
export async function checkOnLaunch() {
  let settings: UpdateSettings;
  try {
    settings = await backend.updatesSettings();
    if (!settings.checkOnLaunch) return;
  } catch {
    return;
  }
  const found = await useUpdates.getState().check();
  if (!found) useUpdates.setState({ error: null });
  else if (found.verified && settings.autoInstall && settings.canInstall)
    await useUpdates.getState().install();
}

const LOOK_EVERY_MS = 15 * 60_000;
const LOOK_AGAIN_MS = 60_000;

/** While the app is open, look every so often and when the user comes back to the window, so
 *  a version published meanwhile is offered without a restart (T-362). It only shows the
 *  banner: installing closes the app, so mid-work that is always the user's click. "Later"
 *  holds for that version. Follows the same setting as the launch check. */
export function watchForUpdates(): () => void {
  let last = Date.now();
  const look = async () => {
    if (Date.now() - last < LOOK_AGAIN_MS) return;
    last = Date.now();
    try {
      if (!(await backend.updatesSettings()).checkOnLaunch) return;
      const found = await backend.updatesCheck();
      const { available, checking, installing } = useUpdates.getState();
      if (!found || checking || installing) return;
      // The same version may have changed: its signature is written just after it.
      if (found.version === available?.version) useUpdates.setState({ available: found });
      else useUpdates.setState({ available: found, dismissed: false, error: null });
    } catch {
      // Such as a network folder that is away: Settings → Updates shows it when asked.
    }
  };
  const onFocus = () => void look();
  const timer = setInterval(onFocus, LOOK_EVERY_MS);
  window.addEventListener("focus", onFocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
  };
}
