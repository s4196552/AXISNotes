import { Directory, File, Paths } from "expo-file-system";
import type { Entry, VaultFs } from "../core/fs";
import { WELCOME_NOTES } from "../core/welcome";
import { basename, dirname, join, normalize } from "../core/paths";

// The phone's vault: real Markdown files in the app's documents folder ("AXISNotes Vault").
// On iOS that folder shows in the Files app (app.json: UIFileSharingEnabled,
// LSSupportsOpeningDocumentsInPlace), so a synced folder or a computer can reach it.
// Picking a folder elsewhere (Android SAF, iOS bookmarks) is mobile phase M3.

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

/** The vault folder, made with the welcome notes on first launch. */
export async function openVaultFs(): Promise<VaultFs> {
  const root = new Directory(Paths.document, VAULT_FOLDER);
  const fresh = !root.exists;
  root.create({ intermediates: true, idempotent: true });
  const fs = new ExpoFs(root);
  if (fresh) for (const [path, text] of Object.entries(WELCOME_NOTES)) await fs.write(path, text);
  return fs;
}
