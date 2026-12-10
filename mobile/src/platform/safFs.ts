import { Directory, File } from "expo-file-system";
import type { Entry, VaultFs } from "../core/fs";
import { basename, dirname, join, normalize } from "../core/paths";

// A vault in a folder picked through Android's system picker (Storage Access Framework).
// Entries there have content:// addresses that can't be built from a path, so children are
// looked up by name (and remembered), and renames are done as create + copy + delete because
// SAF documents can't be renamed through expo-file-system.

type Node = Directory | File;

// Any type keeps the file name exactly; a text type can make some providers add ".txt".
const MIME = "application/octet-stream";

export class SafFs implements VaultFs {
  private cache = new Map<string, Node>();

  constructor(private root: Directory) {}

  private forget(path: string) {
    const p = normalize(path);
    for (const k of [...this.cache.keys()])
      if (k === p || k.startsWith(`${p}/`)) this.cache.delete(k);
  }

  private node(path: string): Node | null {
    const p = normalize(path);
    if (!p) return this.root;
    const hit = this.cache.get(p);
    if (hit?.exists) return hit;
    // Unknown, or changed outside the app since it was remembered: look it up again.
    if (hit) this.forget(p);
    const parent = this.node(dirname(p));
    if (!(parent instanceof Directory)) return null;
    const name = basename(p);
    let found: Node | null = null;
    for (const child of parent.list()) {
      this.cache.set(join(dirname(p), child.name), child);
      if (child.name === name) found = child;
    }
    return found;
  }

  private ensureDir(path: string): Directory {
    const p = normalize(path);
    const existing = this.node(p);
    if (existing instanceof Directory) return existing;
    if (existing) throw new Error(`A file is in the way: ${p}`);
    const parent = this.ensureDir(dirname(p));
    const made = parent.createDirectory(basename(p));
    this.cache.set(p, made);
    return made;
  }

  async list(path: string): Promise<Entry[]> {
    const dir = this.node(path);
    if (!(dir instanceof Directory)) throw new Error(`Not a folder: ${path}`);
    return dir.list().map((item) => {
      const p = join(normalize(path), item.name);
      this.cache.set(p, item);
      return item instanceof Directory
        ? { path: p, name: item.name, dir: true, mtime: 0 }
        : { path: p, name: item.name, dir: false, mtime: item.modificationTime ?? 0 };
    });
  }

  async read(path: string): Promise<string> {
    const f = this.node(path);
    if (!(f instanceof File)) throw new Error(`Not a file: ${path}`);
    return f.text();
  }

  async write(path: string, text: string): Promise<void> {
    const p = normalize(path);
    const parent = this.ensureDir(dirname(p));
    let f = this.node(p);
    if (f instanceof Directory) throw new Error(`A folder is in the way: ${p}`);
    if (!f) {
      f = parent.createFile(basename(p), MIME);
      this.cache.set(p, f);
    }
    await f.write(text);
    if ((await f.text()) === text) return;
    // Some providers open "w" without truncating, leaving the old file's tail after a shorter
    // text. Rewrite through a fresh file; the temporary copy holds the text until it's done.
    const tmp = parent.createFile(`.${basename(p)}.axis-tmp`, MIME);
    await tmp.write(text);
    if ((await tmp.text()) !== text) throw new Error(`Couldn't save ${p}`);
    f.delete();
    const fresh = parent.createFile(basename(p), MIME);
    await fresh.write(text);
    if ((await fresh.text()) !== text)
      throw new Error(`Couldn't save ${p}; the text is in ${tmp.name}`);
    tmp.delete();
    this.cache.set(p, fresh);
  }

  async mkdir(path: string): Promise<void> {
    if (normalize(path)) this.ensureDir(path);
  }

  async move(from: string, to: string): Promise<void> {
    const src = this.node(from);
    if (!src) throw new Error(`Nothing at ${from}`);
    if (this.node(to)) throw new Error(`Already exists: ${to}`);
    const toParent = this.ensureDir(dirname(normalize(to)));
    const sameName = basename(normalize(from)) === basename(normalize(to));
    if (sameName) {
      // A move to another folder keeping the name: the provider can move documents itself.
      await src.move(toParent);
    } else if (src instanceof File) {
      // SAF can't copy onto a document, so the bytes are written into the new one.
      const bytes = await src.bytes();
      const copy = toParent.createFile(basename(normalize(to)), MIME);
      await copy.write(bytes);
      if ((await copy.bytes()).length !== bytes.length) {
        copy.delete();
        throw new Error(`Couldn't copy ${from} to ${to}`);
      }
      src.delete();
    } else {
      // A folder under a new name: make it, move the children in, remove the empty one.
      const made = toParent.createDirectory(basename(normalize(to)));
      for (const child of src.list()) await child.move(made);
      src.delete();
    }
    this.forget(from);
    this.forget(to);
  }

  async stat(path: string): Promise<Entry | null> {
    const p = normalize(path);
    if (!p) return { path: "", name: "", dir: true, mtime: 0 };
    const n = this.node(p);
    if (!n) return null;
    return n instanceof Directory
      ? { path: p, name: basename(p), dir: true, mtime: 0 }
      : { path: p, name: basename(p), dir: false, mtime: n.modificationTime ?? 0 };
  }
}
