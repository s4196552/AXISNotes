import { captureLines, insertCapture } from "@axis/lib/capture";
import { formatDate } from "@axis/lib/dates";
import { completeTaskLines } from "@axis/lib/tasks";
import { BUILTIN_TEMPLATES, renderTemplate } from "@axis/features/templates/templates";
import { trash, type VaultFs } from "./fs";
import { basename, dirname, freePath, isNote, join, normalize, safeName, stem } from "./paths";
import { loadConfig, type MobileVaultConfig } from "./vaultConfig";
import { VaultIndex } from "./vaultIndex";

// One open vault: its files, the index built from them, and the changes the app makes.
// Screens call these methods and re-render on `subscribe`.

export type SaveResult = { ok: true } | { ok: false; conflictPath: string };

export class Vault {
  private listeners = new Set<() => void>();
  /** Bumped on every change, for React's useSyncExternalStore. */
  version = 0;

  private constructor(
    readonly fs: VaultFs,
    public index: VaultIndex,
    public config: MobileVaultConfig,
    private now: () => Date,
  ) {}

  static async open(fs: VaultFs, now: () => Date = () => new Date()): Promise<Vault> {
    const [index, config] = await Promise.all([VaultIndex.build(fs), loadConfig(fs)]);
    return new Vault(fs, index, config, now);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /** Rebuild from the files (pull to refresh: picks up changes synced from elsewhere). */
  async reload() {
    const [index, config] = await Promise.all([VaultIndex.build(this.fs), loadConfig(this.fs)]);
    this.index = index;
    this.config = config;
    this.changed();
  }

  private exists = (p: string) => this.index.notes.has(p) || this.index.others.has(p);

  async read(path: string): Promise<string> {
    return this.fs.read(path);
  }

  private async record(path: string) {
    const st = await this.fs.stat(path);
    const text = await this.fs.read(path);
    if (isNote(path)) this.index.setNote(path, text, st?.mtime ?? Date.now());
  }

  /** A new note in `dir`; the name gets a number if taken. Returns its path. */
  async createNote(dir: string, name: string, text = ""): Promise<string> {
    const clean = safeName(name) || "Untitled";
    const path = freePath(join(dir, `${clean}.md`), (p) => this.exists(p));
    await this.fs.write(path, text);
    await this.record(path);
    this.changed();
    return path;
  }

  async createFolder(dir: string, name: string): Promise<string> {
    const clean = safeName(name);
    if (!clean) throw new Error("Give the folder a name.");
    const path = join(dir, clean);
    if (await this.fs.stat(path)) throw new Error(`"${clean}" already exists here.`);
    await this.fs.mkdir(path);
    this.changed();
    return path;
  }

  /**
   * Save `text` over a note that held `base` when it was opened. If the file changed on disk
   * meanwhile (another device synced it), the file is left as it is and `text` goes to
   * `Name (conflict YYYY-MM-DD).md` beside it, the desktop's conflict rule.
   */
  async save(path: string, text: string, base: string): Promise<SaveResult> {
    let onDisk: string | null;
    try {
      onDisk = await this.fs.read(path);
    } catch {
      onDisk = null; // deleted elsewhere: writing it back keeps the user's work
    }
    if (onDisk !== null && onDisk !== base && onDisk !== text) {
      const name = `${stem(path)} (conflict ${formatDate(this.now(), "YYYY-MM-DD")}).md`;
      const conflictPath = freePath(join(dirname(path), name), (p) => this.exists(p));
      await this.fs.write(conflictPath, text);
      await this.record(conflictPath);
      await this.record(path);
      this.changed();
      return { ok: false, conflictPath };
    }
    if (onDisk !== text) {
      await this.fs.write(path, text);
      await this.record(path);
      this.changed();
    }
    return { ok: true };
  }

  /** Rename a note or folder in its folder. Links to it are not rewritten yet (mobile M2). */
  async rename(path: string, newName: string): Promise<string> {
    const st = await this.fs.stat(path);
    if (!st) throw new Error("It's no longer there.");
    const clean = safeName(newName.replace(/\.md$/i, ""));
    if (!clean) throw new Error("Give it a name.");
    const target = join(dirname(path), st.dir || !isNote(path) ? clean : `${clean}.md`);
    if (target === path) return path;
    if (await this.fs.stat(target)) throw new Error(`"${basename(target)}" already exists here.`);
    await this.fs.move(path, target);
    if (st.dir) await this.reload();
    else {
      this.index.removeNote(path);
      if (isNote(target)) await this.record(target);
      this.changed();
    }
    return target;
  }

  /** Move to the vault's `.trash` folder. */
  async trash(path: string): Promise<void> {
    const st = await this.fs.stat(path);
    if (!st) return;
    await trash(this.fs, path);
    if (st.dir) this.index.removeFolder(path);
    else this.index.removeNote(path);
    this.changed();
  }

  dailyPath(date = this.now()): string {
    const { folder, format } = this.config.dailyNotes;
    return join(normalize(folder), `${formatDate(date, format)}.md`);
  }

  /** Today's (or `date`'s) daily note, made from the daily template when missing. */
  async ensureDaily(date = this.now()): Promise<string> {
    const path = this.dailyPath(date);
    if (await this.fs.stat(path)) return path;
    let body = BUILTIN_TEMPLATES.find((t) => t.id === "builtin:daily")!.body;
    const template = this.config.dailyNotes.template;
    if (template) {
      try {
        body = await this.fs.read(template);
      } catch {
        // Missing template: the built-in one, as on the desktop.
      }
    }
    await this.fs.write(path, renderTemplate(body, { title: stem(path), now: date }).text);
    await this.record(path);
    this.changed();
    return path;
  }

  /** Quick capture: a line or task into the daily note or the inbox note. Returns the note. */
  async capture(text: string, asTask = this.config.capture.asTask): Promise<string | null> {
    const lines = captureLines(text, asTask, this.now());
    if (lines.length === 0) return null;
    const cfg = this.config.capture;
    let path: string;
    if (cfg.destination === "daily") path = await this.ensureDaily();
    else {
      const p = normalize(cfg.note) || "Inbox";
      path = isNote(p) ? p : `${p}.md`;
    }
    const doc = (await this.fs.stat(path)) ? await this.fs.read(path) : "";
    await this.fs.write(path, insertCapture(doc, lines, cfg.heading));
    await this.record(path);
    this.changed();
    return path;
  }

  /** Tick or untick the task on `line` (1-based); a recurring task adds its next one. */
  async setTaskDone(path: string, line: number, done: boolean): Promise<void> {
    const text = await this.fs.read(path);
    const lines = text.split("\n");
    const at = line - 1;
    if (at < 0 || at >= lines.length) return;
    const cr = lines[at]!.endsWith("\r");
    const current = cr ? lines[at]!.slice(0, -1) : lines[at]!;
    const next = completeTaskLines(current, done, formatDate(this.now(), "YYYY-MM-DD"));
    lines.splice(at, 1, ...next.map((l) => (cr ? `${l}\r` : l)));
    await this.fs.write(path, lines.join("\n"));
    await this.record(path);
    this.changed();
  }
}
