import type { Entry, VaultFs } from "./fs";
import { basename, dirname, normalize } from "./paths";

/**
 * A vault held in memory. Used by the tests and as the base of the web preview's store.
 * `onChange` runs after every change with the whole file map, for persistence.
 */
export class MemoryFs implements VaultFs {
  readonly files = new Map<string, { text: string; mtime: number }>();
  readonly dirs = new Set<string>([""]);
  private clock: () => number;

  constructor(
    seed: Record<string, string> = {},
    opts: { now?: () => number; onChange?: (fs: MemoryFs) => void } = {},
  ) {
    this.clock = opts.now ?? Date.now;
    this.onChange = opts.onChange;
    for (const [path, text] of Object.entries(seed)) this.put(normalize(path), text);
  }

  private onChange?: (fs: MemoryFs) => void;

  private put(path: string, text: string) {
    for (let d = dirname(path); d && !this.dirs.has(d); d = dirname(d)) this.dirs.add(d);
    this.files.set(path, { text, mtime: this.clock() });
  }

  private changed() {
    this.onChange?.(this);
  }

  async list(dir: string): Promise<Entry[]> {
    const d = normalize(dir);
    if (!this.dirs.has(d)) throw new Error(`No folder: ${d}`);
    const out: Entry[] = [];
    for (const sub of this.dirs)
      if (sub && dirname(sub) === d)
        out.push({ path: sub, name: basename(sub), dir: true, mtime: 0 });
    for (const [path, f] of this.files)
      if (dirname(path) === d) out.push({ path, name: basename(path), dir: false, mtime: f.mtime });
    return out;
  }

  async read(path: string): Promise<string> {
    const f = this.files.get(normalize(path));
    if (!f) throw new Error(`No file: ${path}`);
    return f.text;
  }

  async write(path: string, text: string): Promise<void> {
    const p = normalize(path);
    if (this.dirs.has(p)) throw new Error(`A folder is there: ${p}`);
    this.put(p, text);
    this.changed();
  }

  async mkdir(path: string): Promise<void> {
    const p = normalize(path);
    if (this.files.has(p)) throw new Error(`A file is there: ${p}`);
    for (let d = p; d && !this.dirs.has(d); d = dirname(d)) this.dirs.add(d);
    this.changed();
  }

  async move(from: string, to: string): Promise<void> {
    const a = normalize(from);
    const b = normalize(to);
    if (await this.stat(b)) throw new Error(`Already exists: ${b}`);
    const file = this.files.get(a);
    if (file) {
      this.files.delete(a);
      this.put(b, file.text);
      this.changed();
      return;
    }
    if (!this.dirs.has(a) || !a) throw new Error(`Nothing at ${a}`);
    if (b.startsWith(`${a}/`)) throw new Error("Can't move a folder into itself");
    const prefix = `${a}/`;
    for (const d of [...this.dirs])
      if (d === a || d.startsWith(prefix)) {
        this.dirs.delete(d);
        this.dirs.add(b + d.slice(a.length));
      }
    for (const [p, f] of [...this.files])
      if (p.startsWith(prefix)) {
        this.files.delete(p);
        this.files.set(b + p.slice(a.length), f);
      }
    for (let d = dirname(b); d && !this.dirs.has(d); d = dirname(d)) this.dirs.add(d);
    this.changed();
  }

  async stat(path: string): Promise<Entry | null> {
    const p = normalize(path);
    const f = this.files.get(p);
    if (f) return { path: p, name: basename(p), dir: false, mtime: f.mtime };
    if (this.dirs.has(p)) return { path: p, name: basename(p), dir: true, mtime: 0 };
    return null;
  }
}
