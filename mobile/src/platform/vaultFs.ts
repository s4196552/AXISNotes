import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { VaultBookmark } from "../../modules/vault-bookmark";
import { SafFs } from "./safFs";
import type { Entry, VaultFs } from "../core/fs";
import { WELCOME_NOTES } from "../core/welcome";
import { basename, dirname, join, normalize } from "../core/paths";

// The phone's vault: real Markdown files in the app's documents folder ("AXISNotes Vault").
// On iOS that folder shows in the Files app (app.json: UIFileSharingEnabled,
// LSSupportsOpeningDocumentsInPlace), so a synced folder or a computer can reach it.
// A folder picked elsewhere (a synced folder, the desktop vault) opens through SafFs on
// Android and through a saved bookmark on iOS; the choice is kept in axisnotes-phone.json.

export const VAULT_FOLDER = "AXISNotes Vault";

const segments = (path: string) => normalize(path).split("/").filter(Boolean);

export class ExpoFs implements VaultFs {
  constructor(private root: Directory) {}

  private dir(path: string): Directory {
    const parts = segments(path);
    return parts.length ? new Directory(this.root, ...parts) : this.root;
  }

  private file(path: string): File {
    return new File(this.root, ...segments(path));
  }

  async list(path: string): Promise<Entry[]> {
    return this.dir(path)
      .list()
      .map((item) =>
        item instanceof Directory
          ? { path: join(path, item.name), name: item.name, dir: true, mtime: 0 }
          : {
              path: join(path, item.name),
              name: item.name,
              dir: false,
              mtime: item.modificationTime ?? 0,
            },
      );
  }

  async read(path: string): Promise<string> {
    return this.file(path).text();
  }

  async write(path: string, text: string): Promise<void> {
    const parent = dirname(normalize(path));
    if (parent) this.dir(parent).create({ intermediates: true, idempotent: true });
    const f = this.file(path);
    if (!f.exists) f.create();
    await f.write(text);
  }

  async mkdir(path: string): Promise<void> {
    if (segments(path).length) this.dir(path).create({ intermediates: true, idempotent: true });
  }

  async move(from: string, to: string): Promise<void> {
    const src = await this.stat(from);
    if (!src) throw new Error(`Nothing at ${from}`);
    if (await this.stat(to)) throw new Error(`Already exists: ${to}`);
    const toParent = dirname(normalize(to));
    const toName = basename(normalize(to));
    if (toParent) this.dir(toParent).create({ intermediates: true, idempotent: true });
    if (!src.dir) {
      this.file(from).move(this.file(to));
      return;
    }
    const fromParent = dirname(normalize(from));
    if (fromParent === toParent) {
      this.dir(from).rename(toName);
      return;
    }
    // A folder moves *into* a directory keeping its name: rename first to a name that is
    // free on both sides, move, then give it the final name.
    let name = basename(normalize(from));
    if (name !== toName) {
      name = (await this.stat(join(fromParent, toName))) ? `.axis-move-${Date.now()}` : toName;
      this.dir(from).rename(name);
    }
    this.dir(join(fromParent, name)).move(this.dir(toParent));
    if (name !== toName) this.dir(join(toParent, name)).rename(toName);
  }

  async stat(path: string): Promise<Entry | null> {
    const p = normalize(path);
    if (!p) return { path: "", name: "", dir: true, mtime: 0 };
    // The constructors throw when the other kind of entry is at the path.
    try {
      const f = this.file(p);
      if (f.exists)
        return { path: p, name: basename(p), dir: false, mtime: f.modificationTime ?? 0 };
    } catch {
      // a folder is there
    }
    try {
      if (this.dir(p).exists) return { path: p, name: basename(p), dir: true, mtime: 0 };
    } catch {
      // a file is there (handled above)
    }
    return null;
  }
}

/** The phone's own vault folder, made with the welcome notes on first launch. */
async function openAppFolder(): Promise<VaultFs> {
  const root = new Directory(Paths.document, VAULT_FOLDER);
  const fresh = !root.exists;
  root.create({ intermediates: true, idempotent: true });
  const fs = new ExpoFs(root);
  if (fresh) for (const [path, text] of Object.entries(WELCOME_NOTES)) await fs.write(path, text);
  return fs;
}

// ---- Where the vault is ----

export type VaultLocation =
  | { kind: "app" }
  /** A folder picked in the system picker: content:// on Android, file:// + bookmark on iOS. */
  | { kind: "folder"; uri: string; name: string; bookmark?: string };

/** Phone-only settings, outside every vault (a vault's own settings live in .axisnotes). */
const settingsFile = () => new File(Paths.document, "axisnotes-phone.json");

export const canPickFolder = Platform.OS === "android" || VaultBookmark !== null;

export function loadLocation(): VaultLocation {
  try {
    const f = settingsFile();
    if (!f.exists) return { kind: "app" };
    const raw = JSON.parse(f.textSync()) as { vault?: VaultLocation };
    const v = raw.vault;
    if (v?.kind === "folder" && typeof v.uri === "string" && typeof v.name === "string") return v;
  } catch {
    // Unreadable settings: the phone's own folder, which always works.
  }
  return { kind: "app" };
}

export function saveLocation(location: VaultLocation) {
  const f = settingsFile();
  if (!f.exists) f.create();
  f.writeSync(JSON.stringify({ vault: location }, null, 2));
}

/** Thrown when a picked folder can't be opened any more (moved, deleted, access withdrawn). */
export class FolderUnavailable extends Error {}

/** The vault's files at `location`. */
export async function openVaultFs(location = loadLocation()): Promise<VaultFs> {
  if (location.kind === "app") return openAppFolder();
  try {
    if (location.uri.startsWith("content:")) {
      const root = new Directory(location.uri);
      if (!root.exists) throw new Error("gone");
      root.list();
      return new SafFs(root);
    }
    let uri = location.uri;
    if (location.bookmark && VaultBookmark) {
      const r = VaultBookmark.resolve(location.bookmark);
      uri = r.uri;
      if (r.bookmark !== location.bookmark || r.uri !== location.uri)
        saveLocation({ ...location, uri: r.uri, bookmark: r.bookmark });
    }
    const root = new Directory(uri);
    if (!root.exists) throw new Error("gone");
    root.list();
    return new ExpoFs(root);
  } catch (e) {
    throw new FolderUnavailable(
      `"${location.name}" can't be opened any more. It may have been moved or deleted, or the ` +
        `phone withdrew access to it.${e instanceof Error && e.message !== "gone" ? ` (${e.message})` : ""}`,
    );
  }
}

/** Ask for a folder in the system picker and remember it. Null when cancelled. */
export async function pickVaultFolder(): Promise<VaultLocation | null> {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (e) {
    if (e instanceof Error && /cancel/i.test(e.message)) return null;
    throw e;
  }
  const location: VaultLocation = {
    kind: "folder",
    uri: dir.uri,
    name: dir.name || "Picked folder",
    bookmark: Platform.OS === "ios" && VaultBookmark ? VaultBookmark.create(dir.uri) : undefined,
  };
  saveLocation(location);
  return location;
}

/** How Settings names the phone's own vault folder. */
export const VAULT_FOLDER_LABEL = "AXISNotes Vault (on this phone)";
