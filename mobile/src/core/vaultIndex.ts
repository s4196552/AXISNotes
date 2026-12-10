import {
  aliasesOf,
  findTags,
  findWikilinks,
  splitFrontmatter,
  type ParsedLink,
} from "@axis/lib/markdown";
import { compareTasks, findTasks, type ParsedTask } from "@axis/lib/tasks";
import { walk, type Entry, type VaultFs } from "./fs";
import { dirname, isNote, stem } from "./paths";

// What the phone knows about the vault, built from the files and kept in memory. Nothing here
// is saved: it is rebuilt on launch, so the files stay the only source of truth.

export interface NoteInfo {
  path: string;
  title: string;
  mtime: number;
  text: string;
  links: ParsedLink[];
  tags: string[];
  aliases: string[];
  tasks: ParsedTask[];
}

export type VaultTask = ParsedTask & { path: string };

export interface Backlink {
  path: string;
  /** The line holding the first link, trimmed, for context. */
  context: string;
}

const key = (s: string) => s.trim().toLowerCase();
const noExt = (s: string) => s.replace(/\.md$/i, "");

export class VaultIndex {
  readonly notes = new Map<string, NoteInfo>();
  /** Files that are not notes (grids, canvases, images, PDFs…), by path. */
  readonly others = new Map<string, Entry>();
  /** Lowercased note name or alias → paths. */
  private byName = new Map<string, string[]>();

  static async build(fs: VaultFs): Promise<VaultIndex> {
    const index = new VaultIndex();
    const files = await walk(fs);
    const notes = files.filter((f) => isNote(f.path));
    // Read in small batches: fast on device storage without opening hundreds of files at once.
    for (let i = 0; i < notes.length; i += 16) {
      const batch = notes.slice(i, i + 16);
      const texts = await Promise.all(batch.map((n) => fs.read(n.path).catch(() => "")));
      batch.forEach((n, j) => index.setNote(n.path, texts[j]!, n.mtime, false));
    }
    for (const f of files) if (!isNote(f.path)) index.others.set(f.path, f);
    index.rebuildNames();
    return index;
  }

  setNote(path: string, text: string, mtime: number, names = true): NoteInfo {
    const fm = splitFrontmatter(text);
    const info: NoteInfo = {
      path,
      title: stem(path),
      mtime,
      text,
      links: findWikilinks(text),
      tags: findTags(text),
      aliases: aliasesOf(fm.props),
      tasks: findTasks(text),
    };
    this.notes.set(path, info);
    if (names) this.rebuildNames();
    return info;
  }

  removeNote(path: string) {
    this.notes.delete(path);
    this.others.delete(path);
    this.rebuildNames();
  }

  /** Forget everything under a folder (after it was moved or trashed). */
  removeFolder(dir: string) {
    const prefix = `${dir}/`;
    for (const p of [...this.notes.keys()]) if (p.startsWith(prefix)) this.notes.delete(p);
    for (const p of [...this.others.keys()]) if (p.startsWith(prefix)) this.others.delete(p);
    this.rebuildNames();
  }

  private rebuildNames() {
    this.byName.clear();
    const add = (name: string, path: string) => {
      const k = key(name);
      const list = this.byName.get(k);
      if (list) list.push(path);
      else this.byName.set(k, [path]);
    };
    for (const n of this.notes.values()) {
      add(n.title, n.path);
      for (const a of n.aliases) add(a, n.path);
    }
  }

  /** A file that isn't a note (`[[Budget.axgrid]]`, `[[Plans/Board.axcanvas]]`), by name or path. */
  resolveFile(target: string, from?: string): string | null {
    const t = key(target.trim().replace(/\\/g, "/").replace(/^\/+/, ""));
    if (!t || !/\.[a-z0-9]+$/i.test(t) || t.endsWith(".md")) return null;
    const hits = [...this.others.keys()].filter((p) => {
      const k = key(p);
      return k === t || k.endsWith(`/${t}`);
    });
    return pick(hits, from);
  }

  /**
   * The note a `[[target]]` written in `from` points at, like Obsidian: a path (`Folder/Note`)
   * matches by its ending, a bare name by file name or alias; ties go to the same folder as
   * `from`, then the shortest path. Null when no note matches.
   */
  resolve(target: string, from?: string): string | null {
    const t = noExt(target.trim().replace(/\\/g, "/").replace(/^\/+/, ""));
    if (!t) return from ?? null;
    if (t.includes("/")) {
      const want = key(t);
      const hits = [...this.notes.keys()].filter((p) => {
        const k = key(noExt(p));
        return k === want || k.endsWith(`/${want}`);
      });
      return pick(hits, from);
    }
    return pick(this.byName.get(key(t)) ?? [], from);
  }

  backlinks(path: string): Backlink[] {
    const out: Backlink[] = [];
    for (const n of this.notes.values()) {
      if (n.path === path) continue;
      const link = n.links.find((l) => this.resolve(l.target, n.path) === path);
      if (!link) continue;
      const lineStart = n.text.lastIndexOf("\n", link.from - 1) + 1;
      const lineEnd = n.text.indexOf("\n", link.to);
      out.push({
        path: n.path,
        context: n.text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim(),
      });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Every tag with how many notes carry it or a child of it (`a/b` counts for `a`). */
  tags(): { tag: string; count: number }[] {
    const counts = new Map<string, Set<string>>();
    for (const n of this.notes.values())
      for (const t of n.tags) {
        const parts = t.split("/");
        for (let i = 1; i <= parts.length; i++) {
          const tag = parts.slice(0, i).join("/");
          let set = counts.get(tag);
          if (!set) counts.set(tag, (set = new Set()));
          set.add(n.path);
        }
      }
    return [...counts]
      .map(([tag, set]) => ({ tag, count: set.size }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }

  /** Notes tagged `tag` or one of its children. */
  notesWithTag(tag: string): NoteInfo[] {
    const t = key(tag.replace(/^#/, ""));
    return [...this.notes.values()]
      .filter((n) => n.tags.some((x) => x === t || x.startsWith(`${t}/`)))
      .sort((a, b) => b.mtime - a.mtime);
  }

  tasks(): VaultTask[] {
    const out: VaultTask[] = [];
    for (const n of this.notes.values()) for (const t of n.tasks) out.push({ ...t, path: n.path });
    return out.sort(compareTasks);
  }

  /** Notes and other files, most recently changed first. */
  recent(limit = 30): NoteInfo[] {
    return [...this.notes.values()].sort((a, b) => b.mtime - a.mtime).slice(0, limit);
  }
}

function pick(paths: string[], from?: string): string | null {
  if (paths.length === 0) return null;
  const here = from === undefined ? null : dirname(from);
  return [...paths].sort(
    (a, b) =>
      Number(dirname(b) === here) - Number(dirname(a) === here) ||
      a.split("/").length - b.split("/").length ||
      a.localeCompare(b),
  )[0]!;
}
