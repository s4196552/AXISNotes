import { captureLines, insertCapture } from "@axis/lib/capture";
import { formatDate } from "@axis/lib/dates";
import { completeTaskLines } from "@axis/lib/tasks";
import { BUILTIN_TEMPLATES, renderTemplate } from "@axis/features/templates/templates";
import { trash, type VaultFs } from "./fs";
import { basename, dirname, freePath, isNote, join, normalize, safeName, stem } from "./paths";
import { loadConfig, type MobileVaultConfig } from "./vaultConfig";
import { VaultIndex } from "./vaultIndex";
import type { ParsedLink } from "@axis/lib/markdown";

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

  /**
   * Rename a note or folder in its folder and rewrite the `[[links]]` that pointed at it, by
   * the desktop's rules (src-tauri/src/index/rename.rs): links that still resolve are left
   * alone; otherwise the name, then the path, then `/path`. Canvas note cards are retargeted.
   */
  async rename(path: string, newName: string): Promise<string> {
    const st = await this.fs.stat(path);
    if (!st) throw new Error("It's no longer there.");
    const clean = safeName(newName.replace(/\.md$/i, ""));
    if (!clean) throw new Error("Give it a name.");
    const target = join(dirname(path), st.dir || !isNote(path) ? clean : `${clean}.md`);
    if (target === path) return path;
    if (await this.fs.stat(target)) throw new Error(`"${basename(target)}" already exists here.`);

    const idx = this.index;
    const moves = new Map<string, string>();
    if (st.dir) {
      for (const p of idx.notes.keys())
        if (p.startsWith(`${path}/`)) moves.set(p, target + p.slice(path.length));
    } else if (isNote(path)) moves.set(path, target);
    // Links into the moved notes, found before the move while they still resolve.
    const sites: { source: string; link: ParsedLink; to: string }[] = [];
    for (const n of idx.notes.values())
      for (const link of n.links) {
        const hit = idx.resolve(link.target, n.path);
        const to = hit === null ? undefined : moves.get(hit);
        if (to) sites.push({ source: moves.get(n.path) ?? n.path, link, to });
      }

    await this.fs.move(path, target);
    if (st.dir) this.index = await VaultIndex.build(this.fs);
    else {
      idx.removeNote(path);
      if (isNote(target)) await this.record(target);
    }

    const edits = new Map<string, { start: number; end: number; old: string; new: string }[]>();
    for (const { source, link, to } of sites) {
      if (this.index.resolve(link.target, source) === to) continue;
      const full = to.replace(/\.md$/i, "");
      const absolute = `/${full}`;
      let rep = link.target.trimStart().startsWith("/")
        ? absolute
        : link.target.includes("/")
          ? full
          : stem(to);
      for (const fallback of [full, absolute]) {
        if (this.index.resolve(rep, source) === to) break;
        rep = fallback;
      }
      if (rep === link.target) continue;
      const start = link.from + (link.embed ? 3 : 2);
      const list = edits.get(source) ?? [];
      list.push({
        start,
        end: start + rawTargetLength(this.index.notes.get(source)?.text ?? "", start),
        old: link.target,
        new: rep,
      });
      edits.set(source, list);
    }
    for (const [source, list] of edits) {
      let text: string;
      try {
        text = await this.fs.read(source);
      } catch {
        continue;
      }
      let changed = false;
      for (const e of list.sort((a, b) => b.start - a.start)) {
        // Only edit when the file still holds the link where the index saw it.
        if (text.slice(e.start, e.end).trim() !== e.old.trim()) continue;
        text = text.slice(0, e.start) + e.new + text.slice(e.end);
        changed = true;
      }
      if (changed) {
        await this.fs.write(source, text);
        await this.record(source);
      }
    }

    // Canvas note cards store `"link": "axis:<path>"`; replace the exact JSON strings.
    if (moves.size > 0)
      for (const canvas of [...this.index.others.keys()].filter((p) => /\.axcanvas$/i.test(p))) {
        let text: string;
        try {
          text = await this.fs.read(canvas);
        } catch {
          continue;
        }
        let out = text;
        for (const [from, to] of moves)
          for (const sep of [":", ": "]) {
            const k = `"link"${sep}`;
            out = out
              .split(k + JSON.stringify(`axis:${from}`))
              .join(k + JSON.stringify(`axis:${to}`));
          }
        if (out !== text) await this.fs.write(canvas, out);
      }
    this.changed();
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

/** Length of the raw link target starting at `start` (up to `#`, `|` or `]]`). */
function rawTargetLength(text: string, start: number): number {
  const m = /^[^#|\]\n]*/.exec(text.slice(start));
  return m ? m[0].length : 0;
}
