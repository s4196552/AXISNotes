import {
  aliasesOf,
  findTags,
  findWikilinks,
  isNotePath,
  maskCode,
  noteName,
  splitFrontmatter,
  inlineProperties,
} from "../lib/markdown";
import { noteMark, stricter } from "../lib/aiAccess";
import { headingAt } from "../lib/searchText";
import { listHeadings } from "../lib/headings";
import { compareTasks, findTasks } from "../lib/tasks";
import { isImagePath } from "../lib/attachments";
import { isFontPath, VAULT_FONTS_FOLDER } from "../lib/fonts";
import { svgIsMonochrome } from "../lib/svgMonochrome";
import { createMemoryAi } from "./memoryAi";
import type {
  AiRule,
  Backend,
  BackendError,
  Backlink,
  BackupFile,
  BackupStatus,
  ClipperStatus,
  ErrorCode,
  GraphData,
  Mention,
  Pack,
  PackKind,
  SearchHit,
  TimeEntry,
  UpdateSettings,
  VaultChange,
  VaultEntry,
  VaultInfo,
  VaultPassage,
  VaultPassages,
} from "./types";
import { HL_END, HL_START } from "./types";

// In-memory implementation of the Backend contract. Used by unit tests and when the
// UI runs in a plain browser (`pnpm dev` without Tauri). Mirrors the Rust semantics.

interface Node {
  kind: "file" | "dir";
  content: string;
  modifiedMs: number;
}

// Same wording as `AppError`'s Display impl in src-tauri/src/error.rs.
const PREFIX: Record<ErrorCode, string> = {
  NoVault: "",
  NotFound: "not found: ",
  AlreadyExists: "already exists: ",
  Conflict: "file changed on disk since it was loaded: ",
  OutsideVault: "path is outside the vault: ",
  InvalidName: "invalid name: ",
  Io: "",
  Blocked: "",
  Ai: "",
  Cancelled: "",
};

function fail(code: ErrorCode, detail: string): never {
  throw { code, message: PREFIX[code] + detail } satisfies BackendError;
}

function normalize(path: string): string {
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) fail("OutsideVault", path);
  return parts.join("/");
}

function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const BAD_NAME = /[<>:"\\|?*]/;

function validateName(name: string) {
  if (!name || name !== name.trim() || name.endsWith(".") || BAD_NAME.test(name)) {
    fail("InvalidName", name);
  }
}

export interface MemoryBackend extends Backend {
  /** Simulate an edit made by another program (fires onVaultChanged). */
  externalWrite(path: string, content: string): void;
  /** Simulate another program deleting a file or folder (fires onVaultChanged). */
  externalRemove(path: string): void;
  /** Emit raw watcher changes without touching files (for edge cases in tests). */
  emitChanges(changes: VaultChange[]): void;
  /** Direct access for assertions in tests. */
  files(): Record<string, string>;
  /** Simulate clicking the window's close button (fires onCloseRequested). */
  requestClose(): void;
  /** Whether closeWindow was called. */
  windowClosed(): boolean;
}

/** What the browser preview's pack picker returns: one of the sample packs below. */
export const SAMPLE_SOURCE = "memory:sample-pack";

const icon = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const scene = (top: string, bottom: string, sun: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 400"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="1200" height="400" fill="url(#g)"/><circle cx="900" cy="250" r="70" fill="${sun}"/><path d="M0 330 Q300 260 600 320 T1200 300 V400 H0Z" fill="#00000055"/></svg>`;

/** Small packs for the browser preview, where no files on disk can be picked. */
const SAMPLE_PACKS: Record<PackKind, { name: string; files: Record<string, string> }> = {
  icons: {
    name: "Sample icons",
    files: {
      "anchor.svg": icon(
        '<circle cx="12" cy="5" r="3"/><path d="M12 22V8M5 12H2a10 10 0 0 0 20 0h-3"/>',
      ),
      "atom.svg": icon(
        '<circle cx="12" cy="12" r="1"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="4" ry="10"/>',
      ),
      "cloud.svg": icon('<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z"/>'),
      "leaf.svg": icon(
        '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.9-5.4 5.1-6"/>',
      ),
      "planet.svg": icon(
        '<circle cx="12" cy="12" r="6"/><path d="M4 16c-3 3 2 4 8 1.5S23 9 20 7"/>',
      ),
      "spark.svg": icon(
        '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
      ),
    },
  },
  images: {
    name: "Sample covers",
    files: {
      "dawn.svg": scene("#f9c58d", "#f492f0", "#fff3b0"),
      "dusk.svg": scene("#2b1055", "#d53369", "#ffd166"),
      "lagoon.svg": scene("#43cea2", "#185a9d", "#e0f7fa"),
      "meadow.svg": scene("#a8e063", "#56ab2f", "#fffde7"),
    },
  },
};

/**
 * What `writeFile` compares to report `structureChanged`, like `structure_sig` in
 * src-tauri/src/index/mod.rs: everything the index keeps about a note except its text.
 * Grids and canvases have only their name.
 */
function structureOf(path: string, content: string): string {
  if (!isNotePath(path)) return "";
  const fm = splitFrontmatter(content);
  const body = maskCode(content.slice(fm.length));
  return JSON.stringify([
    fm.yaml,
    listHeadings(content).map((h) => [h.level, h.text]),
    findWikilinks(content).map((l) => [l.target, l.heading, l.block, l.alias, l.embed]),
    findTags(content),
    inlineProperties(content),
    body.match(/\s\^[\w-]+[ \t]*$/gm) ?? [],
    findTasks(content).map((t) => [t.line, t.raw, t.done, t.due, t.priority]),
  ]);
}

export function createMemoryBackend(
  initial: Record<string, string> = {},
  vaultName = "Demo Vault",
): MemoryBackend {
  const nodes = new Map<string, Node>();
  /** Deleted items, for restoreEntries (the OS trash in the real app). */
  const trashed: { path: string; time: number; nodes: [string, Node][] }[] = [];
  const blobUrls = new Map<string, string>();
  const listeners = new Set<(c: VaultChange[]) => void>();
  const closeListeners = new Set<() => void>();
  let closed = false;
  let clock = 1_700_000_000_000;
  const tick = () => ++clock;
  let vault: VaultInfo | null = { root: `/memory/${vaultName}`, name: vaultName };

  const ensureDirs = (path: string) => {
    let p = parentOf(path);
    while (p !== "") {
      if (!nodes.has(p)) nodes.set(p, { kind: "dir", content: "", modifiedMs: tick() });
      p = parentOf(p);
    }
  };
  const put = (path: string, node: Node) => {
    ensureDirs(path);
    nodes.set(path, node);
  };
  for (const [path, content] of Object.entries(initial)) {
    put(normalize(path), { kind: "file", content, modifiedMs: tick() });
  }

  const requireVault = (expectedRoot?: string) => {
    if (!vault) fail("NoVault", "no vault is open");
    if (expectedRoot !== undefined && vault.root !== expectedRoot) {
      fail("Io", `${expectedRoot} is no longer the open vault, so nothing was written`);
    }
  };
  const entry = (path: string, recurse = true): VaultEntry => {
    const node = nodes.get(path);
    const kind = path === "" ? "dir" : node!.kind;
    const e: VaultEntry = {
      path,
      name: path === "" ? (vault?.name ?? "") : baseName(path),
      kind,
      modifiedMs: node?.modifiedMs ?? 0,
    };
    if (kind === "dir") {
      e.children = recurse
        ? [...nodes.keys()]
            .filter((k) => k !== path && parentOf(k) === path && !baseName(k).startsWith("."))
            .map((k) => entry(k))
            .sort(
              (a, b) =>
                Number(a.kind !== "dir") - Number(b.kind !== "dir") ||
                a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
            )
        : [];
    }
    return e;
  };

  const readPack = (kind: PackKind, name: string): Pack => {
    const dir = `.axisnotes/packs/${kind}/${name}`;
    const files = [...nodes.keys()]
      .filter((k) => parentOf(k) === dir && nodes.get(k)!.kind === "file" && isImagePath(k))
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    const monochrome =
      kind === "icons" &&
      files.length > 0 &&
      files.every((f) => /\.svg$/i.test(f) && svgIsMonochrome(nodes.get(f)!.content));
    return { kind, name, dir, files, monochrome };
  };

  // ---- Simplified index (mirrors src-tauri/src/index for tests and browser dev) ----
  const notes = () =>
    [...nodes.entries()]
      .filter(([k, n]) => n.kind === "file" && isNotePath(k))
      .map(([path, n]) => ({ path, text: n.content }));

  const resolve = (target: string, from: string): string | null => {
    const raw = target.trim().replace(/\\/g, "/");
    // A leading `/` is a vault-absolute path: only that exact note.
    const absolute = raw.startsWith("/");
    let t = raw.replace(/^\/+/, "");
    if (t.toLowerCase().endsWith(".md")) t = t.slice(0, -3);
    if (!t) return from;
    const name = noteName(t).toLowerCase();
    let candidates = notes()
      .map((n) => n.path)
      .filter((p) => noteName(p).toLowerCase() === name);
    if (absolute || t.includes("/")) {
      const want = t.toLowerCase();
      candidates = candidates.filter((p) => {
        const q = p.slice(0, -3).toLowerCase();
        return q === want || (!absolute && q.endsWith("/" + want));
      });
    }
    if (candidates.length === 0 && !absolute && !t.includes("/")) {
      candidates = notes()
        .filter((n) =>
          aliasesOf(splitFrontmatter(n.text).props).some(
            (a) => a.toLowerCase() === t.toLowerCase(),
          ),
        )
        .map((n) => n.path);
    }
    const dir = parentOf(from);
    candidates.sort(
      (a, b) =>
        Number(parentOf(a) !== dir) - Number(parentOf(b) !== dir) ||
        a.length - b.length ||
        a.localeCompare(b),
    );
    return candidates[0] ?? null;
  };

  const lineOf = (text: string, pos: number) => {
    const start = text.lastIndexOf("\n", pos - 1) + 1;
    const endIdx = text.indexOf("\n", pos);
    return {
      line: text.slice(0, start).split("\n").length,
      context: text.slice(start, endIdx === -1 ? text.length : endIdx).replace(/\r$/, ""),
    };
  };

  const snippet = (text: string, needle: string) => {
    const i = text.toLowerCase().indexOf(needle.toLowerCase());
    if (i === -1) return "";
    const from = Math.max(0, i - 40);
    return (
      (from > 0 ? "…" : "") +
      text.slice(from, i) +
      HL_START +
      text.slice(i, i + needle.length) +
      HL_END +
      text.slice(i + needle.length, i + needle.length + 60)
    );
  };

  const search = (query: string, limit = 50): SearchHit[] => {
    const tokens = [...query.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)];
    if (tokens.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const n of notes()) {
      const fm = splitFrontmatter(n.text);
      const body = n.text.slice(fm.length);
      const hay = body.toLowerCase();
      const tags = findTags(n.text);
      let firstWord = "";
      const ok = tokens.every(([, neg, op, quoted, bare]) => {
        const v = (quoted ?? bare ?? "").toLowerCase();
        const tagMatch = (t: string) => tags.some((x) => x === t || x.startsWith(t + "/"));
        let match: boolean;
        switch (op?.toLowerCase()) {
          case "tag":
            match = tagMatch(v.replace(/^#/, ""));
            break;
          case "path":
            match = n.path.toLowerCase().includes(v);
            break;
          case "file":
            match = noteName(n.path).toLowerCase().includes(v);
            break;
          case "prop": {
            const [k = "", want] = v.split("=");
            // Inline `key:: value` properties too, like the indexer (frontmatter wins).
            const props = { ...inlineProperties(n.text), ...fm.props };
            const key = Object.keys(props).find((x) => x.toLowerCase() === k);
            const val = key === undefined ? undefined : props[key];
            match =
              key !== undefined &&
              (want === undefined || [val].flat().some((x) => String(x).toLowerCase() === want));
            break;
          }
          default:
            match = v.startsWith("#") ? tagMatch(v.slice(1)) : hay.includes(v);
            if (match && !neg && !firstWord && !v.startsWith("#")) firstWord = v;
        }
        return neg ? !match : match;
      });
      if (ok) {
        hits.push({
          path: n.path,
          title: noteName(n.path),
          snippet: firstWord ? snippet(body, firstWord) : "",
          heading: firstWord ? headingAt(body, hay.indexOf(firstWord)) : null,
        });
      }
    }
    return hits.slice(0, limit);
  };

  const incoming = (path: string) =>
    notes().flatMap((n) =>
      findWikilinks(n.text)
        .filter((l) => resolve(l.target, n.path) === path)
        .map((l) => ({ source: n.path, text: n.text, link: l })),
    );

  const ai = createMemoryAi((path) => {
    const n = nodes.get(normalize(path));
    return n && n.kind === "file" ? n.content : null;
  });

  // The web clipper needs the desktop app's localhost endpoint; the browser preview
  // shows its settings with a stand-in status.
  const clipper: ClipperStatus = {
    enabled: false,
    running: false,
    port: 38417,
    folder: "Clippings",
    error: "The web clipper runs in the desktop app.",
    devices: [],
  };

  // Updates come from a folder on this computer; the browser preview never has one.
  let updates: UpdateSettings = {
    checkOnLaunch: true,
    autoInstall: true,
    canInstall: false,
    folder: "/home/AXISNotes Updates",
    defaultFolder: "/home/AXISNotes Updates",
    currentVersion: "0.0.0",
  };

  // Backups are only pretended: nothing is on a disk here.
  const backups: BackupFile[] = [];
  let backup: Omit<BackupStatus, "root"> = {
    enabled: false,
    folder: "",
    everyHours: 24,
    keepDays: 14,
    lastOkMs: null,
    lastError: null,
    skipped: [],
    skippedCount: 0,
    sameDrive: false,
    needsAttention: false,
    running: false,
    done: 0,
    total: 0,
  };
  const backupStatus = (): BackupStatus => {
    requireVault();
    return { ...backup, root: vault!.root };
  };

  /** A copied-in file (image or font) at a free name in `folder`, creating the folder. */
  const copyIn = (name: string, folder: string): VaultEntry => {
    const dir = normalize(folder);
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let p = dir ? `${dir}/${name}` : name;
    for (let n = 1; nodes.has(p); n++) p = `${dir ? dir + "/" : ""}${stem} ${n}${ext}`;
    for (let d = dir; d && !nodes.has(d); d = d.includes("/") ? d.slice(0, d.lastIndexOf("/")) : "")
      put(d, { kind: "dir", content: "", modifiedMs: tick() });
    put(p, { kind: "file", content: "", modifiedMs: tick() });
    return entry(p);
  };

  // Version history (T-320): every earlier text that differs, newest first.
  const versions = new Map<string, { id: string; savedMs: number; text: string }[]>();
  let versionSeq = 0;
  const keepVersion = (p: string, text: string) => {
    if (!/\.(md|axgrid|axcanvas|axboard)$/i.test(p)) return false;
    const list = versions.get(p.toLowerCase()) ?? [];
    if (list[0]?.text === text) return false;
    const savedMs = Date.now() + versionSeq++;
    list.unshift({ id: String(savedMs), savedMs, text });
    versions.set(p.toLowerCase(), list.slice(0, 100));
    return true;
  };

  const findPassages = async (question: string, includeLocal: boolean): Promise<VaultPassages> => {
    requireVault();
    const terms = [
      ...new Set(
        question
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter((w) => w.length >= 3),
      ),
    ];
    let folders: Record<string, string> = {};
    try {
      const cfg = JSON.parse(nodes.get(".axisnotes/config.json")?.content ?? "{}") as {
        ai?: { folders?: Record<string, string> };
      };
      folders = cfg.ai?.folders ?? {};
    } catch {
      folders = {};
    }
    const folderRule = (path: string): AiRule => {
      let p = path;
      for (;;) {
        const r = folders[p];
        if (r === "any" || r === "local" || r === "never") return r;
        if (r !== undefined) return "never";
        if (!p) return "any";
        p = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
      }
    };
    let leftOut = 0;
    const passages: VaultPassage[] = [];
    for (const n of notes()) {
      const lower = n.text.toLowerCase();
      if (!terms.length || !terms.some((t) => lower.includes(t))) continue;
      const rule = stricter(folderRule(n.path), noteMark(n.path, n.text) ?? "any");
      if (rule === "any" || (includeLocal && rule === "local"))
        passages.push({ path: n.path, heading: null, tokens: Math.ceil(n.text.length / 4) });
      else leftOut++;
    }
    return { passages, leftOut };
  };
  const indexedModels = new Set<string>();

  return {
    ...ai,
    versionHistory: {
      async list(path) {
        return (versions.get(normalize(path).toLowerCase()) ?? []).map(({ id, savedMs, text }) => ({
          id,
          savedMs,
          size: text.length,
        }));
      },
      async read(path, id) {
        const v = versions.get(normalize(path).toLowerCase())?.find((x) => x.id === id);
        if (!v) fail("NotFound", `${path} version ${id}`);
        return v!.text;
      },
      async snapshot(path) {
        const n = nodes.get(normalize(path));
        return n?.kind === "file" ? keepVersion(normalize(path), n.content) : false;
      },
    },
    claudeConnectorInfo: async () => null,
    // A simple stand-in for the Rust passage search: whole notes that mention a word of
    // the question (3+ letters), held to the same rules.
    vaultPassages: findPassages,
    async readFileBytes(path) {
      const n = nodes.get(normalize(path));
      if (n?.kind !== "file") fail("NotFound", path);
      return new TextEncoder().encode(n!.content);
    },
    // Search by meaning (T-322): word matching stands in for the local embedding model.
    semanticSearch: {
      async index(provider, model) {
        requireVault();
        indexedModels.add(`${provider}/${model}`);
        const count = notes().length;
        return { embedded: count, reused: 0, notes: count };
      },
      async passages(question, provider, model, includeLocal) {
        requireVault();
        if (!indexedModels.has(`${provider}/${model}`))
          return { passages: [], leftOut: 0, indexed: false };
        return { ...(await findPassages(question, includeLocal)), indexed: true };
      },
    },
    clipperStatus: async () => ({ ...clipper }),
    clipperSetEnabled: async (enabled) => ({ ...clipper, enabled }),
    clipperSetFolder: async (folder) => {
      clipper.folder = folder;
      return { ...clipper };
    },
    clipperStartPairing: async () => ({ code: "000000", expiresInSecs: 300 }),
    clipperCancelPairing: async () => {},
    clipperRevoke: async () => ({ ...clipper }),
    clipperOpenExtensionFolder: async () => "/app/extension",
    updatesSettings: async () => ({ ...updates }),
    updatesSaveSettings: async (checkOnLaunch, autoInstall, folder) => {
      updates = {
        ...updates,
        checkOnLaunch,
        autoInstall,
        folder: folder.trim() || updates.defaultFolder,
      };
      return { ...updates };
    },
    updatesCheck: async () => null,
    updatesInstall: async () => fail("Io", "Updates install in the desktop app."),
    backupStatus: async () => backupStatus(),
    backupSaveSettings: async (_root, settings) => {
      backup = { ...backup, ...settings };
      return backupStatus();
    },
    backupNow: async () => {
      const { folder } = backupStatus();
      if (!folder) fail("Io", "Choose a backup folder first.");
      const createdMs = Date.now();
      const name = `${vault!.name} ${new Date(createdMs).toISOString().slice(0, 10)}.zip`;
      const files = [...nodes.values()].filter((n) => n.kind === "file");
      const size = files.reduce((sum, n) => sum + n.content.length, 0);
      const path = `${folder}/${name}`;
      backups.unshift({ path, name, createdMs, size, files: files.length, skipped: 0 });
      backup = { ...backup, lastOkMs: createdMs, lastError: null };
      return backupStatus();
    },
    backupList: async () => [...backups],
    backupRestore: async (_file, parent) => ({
      root: `${parent}/Vault (restored)`,
      files: backups[0]?.files ?? 0,
      failed: [],
      failedCount: 0,
    }),
    onBackupChanged: async () => () => {},
    onClipped: async () => () => {},
    // Pasted media lives in memory as blobs, shown through object URLs. SVG files are
    // text, so the browser preview can show them too; other images need the app.
    // The browser preview has no page protocol; pages open in a new tab instead.
    pageUrl: () => null,
    fileUrl(path) {
      const blob = blobUrls.get(normalize(path));
      if (blob) return blob;
      const n = nodes.get(normalize(path));
      if (!n || n.kind !== "file" || !/\.svg$/i.test(path)) return null;
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(n.content)}`;
    },
    async saveAttachment(dir, name, bytes, vaultRoot) {
      requireVault(vaultRoot);
      const folder = normalize(dir);
      validateName(name);
      const dot = name.lastIndexOf(".");
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      let path = "";
      for (let n = 0; !path || nodes.has(path); n++) {
        const file = n ? `${stem} ${n}${ext}` : name;
        path = folder ? `${folder}/${file}` : file;
      }
      put(path, { kind: "file", content: "", modifiedMs: tick() });
      try {
        blobUrls.set(path, URL.createObjectURL(new Blob([bytes.slice()])));
      } catch {
        // No object URLs here (tests): saved, just not shown.
      }
      return path;
    },
    // The browser preview has no files dropped from outside, and no file picker.
    importDropped: async () => ({ paths: [], failed: [] }),
    pickAttachments: async () => ({ paths: [], failed: [] }),
    importStudyNotes: async () => ({ paths: [], failed: [] }),
    onFilesDropped: async () => () => {},
    // The browser preview can't read files on disk: importing adds sample notes.
    inspectImport: async (kind, source) => ({
      name: baseName(source.replace(/\\/g, "/")).replace(/\.(zip|enex)$/i, "") || "Export",
      notes: 2,
      attachments: kind === "evernote" ? 1 : 0,
      tables: kind === "notion" ? 1 : 0,
      canvases: kind === "obsidian" ? 1 : 0,
      looksLike: null,
      warnings: [],
    }),
    async importNotes(kind, _source, target, options, onProgress) {
      requireVault();
      const base = normalize(target);
      if (!base) fail("InvalidName", "choose a folder to import into");
      let dir = base;
      for (let n = 2; nodes.has(dir); n++) dir = `${base} ${n}`;
      const label = {
        obsidian: "Obsidian",
        notion: "Notion",
        markdown: "Markdown",
        evernote: "Evernote",
      }[kind];
      const files: [string, string][] = [
        [
          `${dir}/From ${label}.md`,
          `# From ${label}\n\nSee [[${dir}/Second note|the second note]].\n`,
        ],
        [`${dir}/Second note.md`, "# Second note\n\n[[Welcome]]\n"],
      ];
      if (kind === "notion")
        files.push(
          options?.tablesAsMarkdown
            ? [`${dir}/Tasks.md`, "# Tasks\n\n| Name | Status |\n| --- | --- |\n| Write | Done |\n"]
            : [
                `${dir}/Tasks.axgrid`,
                JSON.stringify({
                  version: 1,
                  rows: 100,
                  cols: 26,
                  cells: { A1: "Name", A2: "Write" },
                }),
              ],
        );
      put(dir, { kind: "dir", content: "", modifiedMs: tick() });
      files.forEach(([path, content], i) => {
        put(path, { kind: "file", content, modifiedMs: tick() });
        onProgress?.({ done: i + 1, total: files.length });
      });
      return {
        target: dir,
        notes: 2,
        attachments: 0,
        canvases: 0,
        tables: kind === "notion" ? 1 : 0,
        links: 1,
        skipped: [],
        warnings: [],
        settings: {
          templatesFolder: kind === "obsidian" ? `${dir}/Templates` : null,
          dailyFolder: null,
          dailyFormat: null,
          dailyTemplate: null,
        },
      };
    },
    pickImportFile: async (_label, extensions) => `/memory/export.${extensions[0] ?? "zip"}`,
    async pickFolder() {
      return "/memory";
    },
    // The browser preview has no files on disk to pick from.
    pickImage: async () => null,
    setWindowIcon: async () => {},
    async importImage(source, folder) {
      requireVault();
      const name = baseName(source.replace(/\\/g, "/"));
      if (!isImagePath(name)) fail("InvalidName", `${name} is not an image`);
      return copyIn(name, folder);
    },
    pickFont: async () => null,
    pickSkill: async () => null,
    // The browser preview can't read files from disk: only the native app imports skills.
    async importSkill() {
      requireVault();
      return fail("Io", "importing a skill from disk needs the desktop app.");
    },
    async importFont(source) {
      requireVault();
      const name = baseName(source.replace(/\\/g, "/"));
      if (!isFontPath(name)) fail("InvalidName", `${name} is not a font file`);
      return copyIn(name, VAULT_FONTS_FOLDER);
    },
    async listPacks() {
      requireVault();
      const out: Pack[] = [];
      for (const kind of ["icons", "images"] as const) {
        const root = `.axisnotes/packs/${kind}`;
        const names = [...nodes.keys()]
          .filter((k) => parentOf(k) === root && nodes.get(k)!.kind === "dir")
          .map(baseName)
          .filter((n) => !n.startsWith("."))
          .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        for (const name of names) out.push(readPack(kind, name));
      }
      return out;
    },
    // The browser preview can't open folders on disk: it offers a small sample pack.
    pickPackSource: async () => SAMPLE_SOURCE,
    async importPack(kind, source) {
      requireVault();
      // A sample pack, or (in tests) a folder inside the memory vault.
      const sample = source === SAMPLE_SOURCE ? SAMPLE_PACKS[kind] : null;
      const dir = normalize(source.replace(/\\/g, "/"));
      const found: [string, string][] = sample
        ? Object.entries(sample.files)
        : [...nodes.entries()]
            .filter(([k, n]) => n.kind === "file" && k.startsWith(`${dir}/`) && isImagePath(k))
            .filter(
              ([k]) =>
                !k
                  .slice(dir.length + 1)
                  .split("/")
                  .some((p) => p.startsWith(".")),
            )
            .sort(([a], [b]) => a.split("/").length - b.split("/").length || a.localeCompare(b))
            .map(([k, n]) => [baseName(k), n.content]);
      let chosen = found;
      if (kind === "icons" && found.some(([n]) => /\.svg$/i.test(n))) {
        chosen = found.filter(([n]) => /\.svg$/i.test(n));
      }
      const seen = new Set<string>();
      chosen = chosen.filter(([n]) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
      if (!chosen.length) fail("NotFound", `no images in ${source}`);
      const base = sample ? sample.name : baseName(dir) || "Pack";
      const taken = (n: string) =>
        [...nodes.keys()].some(
          (k) => k.toLowerCase() === `.axisnotes/packs/${kind}/${n}`.toLowerCase(),
        );
      let name = base;
      for (let n = 2; taken(name); n++) name = `${base} ${n}`;
      for (const [file, content] of chosen) {
        put(`.axisnotes/packs/${kind}/${name}/${file}`, {
          kind: "file",
          content,
          modifiedMs: tick(),
        });
      }
      return readPack(kind, name);
    },
    async removePack(kind, name) {
      requireVault();
      const dir = `.axisnotes/packs/${kind}/${name}`;
      if (name.includes("/") || nodes.get(dir)?.kind !== "dir") fail("NotFound", dir);
      for (const k of [...nodes.keys()]) if (k === dir || k.startsWith(`${dir}/`)) nodes.delete(k);
    },
    async openVault(path) {
      vault = { root: path, name: baseName(path) || path };
      return vault;
    },
    async createVault(parentDir, name) {
      validateName(name);
      nodes.clear();
      vault = { root: `${parentDir}/${name}`, name };
      return vault;
    },
    async currentVault() {
      return vault;
    },
    async listTree() {
      requireVault();
      return entry("");
    },
    async readFile(path) {
      requireVault();
      const p = normalize(path);
      const n = nodes.get(p);
      if (!n || n.kind !== "file") fail("NotFound", path);
      return { content: n.content, modifiedMs: n.modifiedMs };
    },
    async writeFile(path, content, expectedModifiedMs, vaultRoot) {
      requireVault(vaultRoot);
      const p = normalize(path);
      if (p === "") fail("OutsideVault", path);
      const n = nodes.get(p);
      if (n && expectedModifiedMs !== undefined && n.modifiedMs !== expectedModifiedMs) {
        fail("Conflict", path);
      }
      const structureChanged = !n || structureOf(p, n.content) !== structureOf(p, content);
      if (n?.kind === "file" && n.content !== content) keepVersion(p, n.content);
      const modifiedMs = tick();
      put(p, { kind: "file", content, modifiedMs });
      return { modifiedMs, structureChanged };
    },
    async createFile(path, content = "", vaultRoot) {
      requireVault(vaultRoot);
      const p = normalize(path);
      if (p === "") fail("OutsideVault", path);
      validateName(baseName(p));
      if (nodes.has(p)) fail("AlreadyExists", path);
      put(p, { kind: "file", content, modifiedMs: tick() });
      return entry(p);
    },
    async createDir(path) {
      requireVault();
      const p = normalize(path);
      if (p === "") fail("OutsideVault", path);
      validateName(baseName(p));
      if (nodes.has(p)) fail("AlreadyExists", path);
      put(p, { kind: "dir", content: "", modifiedMs: tick() });
      return entry(p);
    },
    async renameEntry(from, to) {
      requireVault();
      const src = normalize(from);
      const dst = normalize(to);
      if (src === "" || dst === "") fail("OutsideVault", from);
      validateName(baseName(dst));
      if (!nodes.has(src)) fail("NotFound", from);
      if (dst.startsWith(src + "/")) fail("InvalidName", `cannot move ${from} into itself`);
      const caseOnly = src.toLowerCase() === dst.toLowerCase();
      if (nodes.has(dst) && !caseOnly) fail("AlreadyExists", to);
      const moved = [...nodes.entries()].filter(([k]) => k === src || k.startsWith(src + "/"));
      const sites = moved
        .filter(([k]) => isNotePath(k))
        .flatMap(([k]) =>
          incoming(k).map((site) => ({ ...site, newPath: dst + k.slice(src.length) })),
        );
      for (const [k] of moved) nodes.delete(k);
      ensureDirs(dst);
      for (const [k, n] of moved) nodes.set(dst + k.slice(src.length), n);

      // Rewrite links that no longer resolve (same rules as the Rust core).
      const bySource = new Map<string, { from: number; to: number; text: string }[]>();
      for (const site of sites) {
        const inMoved = site.source === src || site.source.startsWith(src + "/");
        const source = inMoved ? dst + site.source.slice(src.length) : site.source;
        if (resolve(site.link.target, source) === site.newPath) continue;
        const full = site.newPath.slice(0, -3);
        // A vault-absolute `/path` stays absolute; otherwise the name, then the path, then
        // `/path` as the one form that can't resolve to another note.
        let target = site.link.target.trim().startsWith("/")
          ? `/${full}`
          : site.link.target.includes("/")
            ? full
            : noteName(site.newPath);
        if (resolve(target, source) !== site.newPath) target = full;
        if (resolve(target, source) !== site.newPath) target = `/${full}`;
        const raw = site.text.slice(site.link.from, site.link.to);
        const list = bySource.get(source) ?? [];
        list.push({
          from: site.link.from,
          to: site.link.to,
          text: raw.replace(site.link.target, target),
        });
        bySource.set(source, list);
      }
      const updated: string[] = [];
      for (const [source, edits] of bySource) {
        const node = nodes.get(source);
        if (!node) continue;
        let text = node.content;
        for (const e of edits.sort((a, b) => b.from - a.from)) {
          text = text.slice(0, e.from) + e.text + text.slice(e.to);
        }
        nodes.set(source, { ...node, content: text, modifiedMs: tick() });
        updated.push(source);
      }
      if (updated.length) listeners.forEach((l) => l([{ kind: "modified", paths: updated }]));
      return entry(dst);
    },
    async copyEntry(from, dir) {
      requireVault();
      const src = normalize(from);
      const to = normalize(dir);
      if (src === "") fail("OutsideVault", from);
      const node = nodes.get(src);
      if (!node) fail("NotFound", from);
      if (to !== "" && nodes.get(to)?.kind !== "dir") fail("NotFound", dir);
      if (node.kind === "dir" && (to === src || to.startsWith(src + "/")))
        fail("InvalidName", `cannot copy ${from} into itself`);
      const name = baseName(src);
      const dot = node.kind === "file" ? name.lastIndexOf(".") : -1;
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
      const at = (n: string) => (to ? `${to}/${n}` : n);
      let dst = at(name);
      for (let n = 1; nodes.has(dst); n++) dst = at(`${stem} copy${n > 1 ? ` ${n}` : ""}${ext}`);
      const copied = [...nodes.entries()].filter(([k]) => k === src || k.startsWith(src + "/"));
      for (const [k, n] of copied) put(dst + k.slice(src.length), { ...n, modifiedMs: tick() });
      return entry(dst);
    },
    async trashEntry(path) {
      requireVault();
      const p = normalize(path);
      if (p === "") fail("OutsideVault", path);
      if (!nodes.has(p)) fail("NotFound", path);
      const gone = [...nodes.entries()].filter(([k]) => k === p || k.startsWith(p + "/"));
      for (const [k] of gone) nodes.delete(k);
      trashed.push({ path: p, time: Date.now(), nodes: gone });
    },
    async restoreEntries(paths, sinceMs) {
      requireVault();
      const found = paths.map((path) => {
        const p = normalize(path);
        if (nodes.has(p)) fail("AlreadyExists", path);
        const item = trashed.findLast((t) => t.path === p && t.time >= sinceMs);
        return item ?? fail("NotFound", `${path} (it isn't in the trash any more)`);
      });
      for (const item of found) {
        for (const [k, n] of item.nodes) nodes.set(k, n);
        trashed.splice(trashed.indexOf(item), 1);
      }
    },
    // A browser page has no file manager to show.
    async revealEntry(path) {
      requireVault();
      if (normalize(path) !== "" && !nodes.has(normalize(path))) fail("NotFound", path);
      fail("Io", "Showing files in the file manager needs the desktop app.");
    },
    // A browser page opens the web page in a new tab instead.
    async openInBrowser(path) {
      requireVault();
      const p = normalize(path);
      if (!/\.html?$/i.test(p)) fail("InvalidName", `${path} is not a web page`);
      const n = nodes.get(p);
      if (!n || n.kind !== "file") fail("NotFound", path);
      const url = URL.createObjectURL(new Blob([n.content], { type: "text/html" }));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    async openWebLink(url) {
      if (!/^https?:\/\//i.test(url)) fail("InvalidName", "Only web links (http or https) open.");
      window.open(url, "_blank", "noopener");
    },
    // The in-memory index is always up to date.
    onIndexProgress: async () => () => {},
    // The browser preview zooms with CSS; the desktop app zooms the webview itself.
    async setZoom(factor) {
      document.documentElement.style.setProperty("zoom", String(factor));
    },
    // A browser page can't show the desktop behind it.
    canBeTranslucent: () => false,
    async setWindowEffect() {},
    // A browser tab closes without asking the page; the desktop app asks first.
    async onCloseRequested(cb) {
      closeListeners.add(cb);
      return () => closeListeners.delete(cb);
    },
    async closeWindow() {
      closed = true;
    },
    requestClose() {
      for (const cb of [...closeListeners]) cb();
    },
    windowClosed: () => closed,
    listFonts: async () => [
      "Arial",
      "Cascadia Code",
      "Georgia",
      "Segoe UI",
      "Times New Roman",
      "Verdana",
    ],
    async onVaultChanged(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async search(query, limit) {
      requireVault();
      return search(query, limit);
    },
    async listTags() {
      requireVault();
      const counts = new Map<string, number>();
      for (const n of notes()) {
        for (const t of findTags(n.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      return [...counts.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([tag, count]) => ({ tag, count }));
    },
    async listPropertyKeys() {
      requireVault();
      const counts = new Map<string, number>();
      for (const n of notes()) {
        const keys = new Set([
          ...Object.keys(splitFrontmatter(n.text).props),
          ...Object.keys(inlineProperties(n.text)),
        ]);
        for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      return [...counts.entries()]
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
        .map(([key, count]) => ({ key, count }));
    },
    async listNotes() {
      requireVault();
      return notes()
        .map((n) => {
          const fm = splitFrontmatter(n.text);
          const h1 = /^#[ \t]+(.+)$/m.exec(n.text.slice(fm.length));
          const mark = noteMark(n.path, n.text);
          return {
            path: n.path,
            name: noteName(n.path),
            title: h1?.[1]?.trim() ?? null,
            aliases: aliasesOf(fm.props),
            ...(mark ? { aiAccess: mark } : {}),
          };
        })
        .sort((a, b) => (a.path < b.path ? -1 : 1));
    },
    async resolveLink(target, from) {
      requireVault();
      return resolve(target, from);
    },
    async backlinks(path) {
      requireVault();
      const out: Backlink[] = [];
      for (const { source, text, link } of incoming(path)) {
        if (source === path) continue;
        const { line, context } = lineOf(text, link.from);
        let b = out.find((x) => x.source === source);
        if (!b) out.push((b = { source, links: [] }));
        b.links.push({ line, context, embed: link.embed });
      }
      return out.sort((a, b) => (a.source < b.source ? -1 : 1));
    },
    async noteRecords() {
      requireVault();
      const uniq = (xs: string[]) => [...new Set(xs)].sort();
      return notes()
        .map((n) => ({
          path: n.path,
          mtimeMs: nodes.get(n.path)?.modifiedMs ?? 0,
          props: { ...splitFrontmatter(n.text).props, ...inlineProperties(n.text) },
          tags: uniq(findTags(n.text).map((t) => t.replace(/^#/, "").toLowerCase())),
          links: uniq(findWikilinks(n.text).map((l) => l.target)),
        }))
        .sort((a, b) => (a.path < b.path ? -1 : 1));
    },
    async listTasks() {
      requireVault();
      return notes()
        .flatMap((n) => findTasks(n.text).map((t) => ({ ...t, path: n.path })))
        .sort(compareTasks);
    },
    async timeEntries() {
      requireVault();
      const str = (v: unknown): string | null =>
        typeof v === "string" && v.trim() ? v.trim() : Array.isArray(v) ? str(v[0]) : null;
      const out: TimeEntry[] = [];
      for (const n of notes()) {
        const props = splitFrontmatter(n.text).props;
        const log = props.time_log;
        if (!Array.isArray(log)) continue;
        const tags = [...new Set(findTags(n.text))].sort();
        for (const e of log as Record<string, unknown>[]) {
          const start = str(e?.start);
          if (!start) continue;
          out.push({
            path: n.path,
            start,
            end: str(e.end),
            task: str(e.task),
            tags,
            project: str(props.project),
          });
        }
      }
      return out.sort((a, b) =>
        a.start < b.start ? -1 : a.start > b.start ? 1 : a.path < b.path ? -1 : 1,
      );
    },
    async graph() {
      requireVault();
      const data: GraphData = { nodes: [], edges: [] };
      const ghosts = new Set<string>();
      const seen = new Set<string>();
      for (const n of notes()) {
        data.nodes.push({
          id: n.path,
          name: noteName(n.path),
          tags: findTags(n.text),
          unresolved: false,
        });
        for (const l of findWikilinks(n.text)) {
          if (!l.target.trim()) continue;
          const target = resolve(l.target, n.path) ?? `?${l.target.trim().replace(/\.md$/i, "")}`;
          if (target.startsWith("?")) ghosts.add(target);
          const key = `${n.path}\u0000${target}`;
          if (target !== n.path && !seen.has(key)) {
            seen.add(key);
            data.edges.push({ source: n.path, target });
          }
        }
      }
      for (const g of ghosts)
        data.nodes.push({ id: g, name: noteName(g.slice(1)), tags: [], unresolved: true });
      data.nodes.sort(
        (a, b) => Number(a.unresolved) - Number(b.unresolved) || (a.id < b.id ? -1 : 1),
      );
      return data;
    },
    async listAxisFiles(subdir) {
      const prefix = `.axisnotes/${subdir}/`;
      return [...nodes.keys()]
        .filter(
          (k) =>
            k.startsWith(prefix) && k.endsWith(".css") && !k.slice(prefix.length).includes("/"),
        )
        .map((k) => k.slice(prefix.length, -4))
        .sort();
    },
    async unlinkedMentions(path) {
      requireVault();
      const target = notes().find((n) => n.path === path);
      const terms = [
        noteName(path),
        ...(target ? aliasesOf(splitFrontmatter(target.text).props) : []),
      ].filter((t) => t.length >= 2);
      const out: Mention[] = [];
      const wordChar = /[\p{L}\p{N}]/u;
      for (const n of notes()) {
        if (n.path === path) continue;
        const fmLen = splitFrontmatter(n.text).length;
        let masked = maskCode(n.text);
        for (const l of findWikilinks(n.text)) {
          masked = masked.slice(0, l.from) + " ".repeat(l.to - l.from) + masked.slice(l.to);
        }
        const lower = masked.toLowerCase();
        for (const term of terms) {
          const needle = term.toLowerCase();
          for (
            let i = lower.indexOf(needle, fmLen);
            i !== -1;
            i = lower.indexOf(needle, i + needle.length)
          ) {
            const before = n.text[i - 1];
            const after = n.text[i + needle.length];
            if ((before && wordChar.test(before)) || (after && wordChar.test(after))) continue;
            out.push({
              source: n.path,
              ...lineOf(n.text, i),
              text: n.text.slice(i, i + needle.length),
              start: i,
              end: i + needle.length,
            });
          }
        }
      }
      return out.sort((a, b) =>
        a.source < b.source ? -1 : a.source > b.source ? 1 : a.start - b.start,
      );
    },
    externalWrite(path, content) {
      const p = normalize(path);
      const existed = nodes.has(p);
      put(p, { kind: "file", content, modifiedMs: tick() });
      const change: VaultChange = { kind: existed ? "modified" : "created", paths: [p] };
      listeners.forEach((l) => l([change]));
    },
    externalRemove(path) {
      const p = normalize(path);
      for (const k of [...nodes.keys()]) if (k === p || k.startsWith(p + "/")) nodes.delete(k);
      listeners.forEach((l) => l([{ kind: "removed", paths: [p] }]));
    },
    emitChanges(changes) {
      listeners.forEach((l) => l(changes));
    },
    files() {
      return Object.fromEntries(
        [...nodes.entries()].filter(([, n]) => n.kind === "file").map(([k, n]) => [k, n.content]),
      );
    },
  };
}

/** Sample content shown when the UI runs in a browser without Tauri. */
export const DEMO_VAULT: Record<string, string> = {
  "Welcome.md":
    "# Welcome to AXISNotes\n\nThis is **demo** content from the in-memory backend.\n\n- Notes are plain Markdown\n- [[Links]] come in Phase 1\n",
  "School/Biology.md":
    "# Biology\n\n## Cells\n\nThe *mitochondria* is the powerhouse of the cell.\n",
  "School/Math/Calculus.md": "# Calculus\n\n```\nd/dx x^2 = 2x\n```\n",
  "Personal/Ideas.md": "# Ideas\n\n1. Build AXISNotes\n2. Ship it\n",
  "Personal/Trip.md":
    "---\nproject: Travel\nflights: 420\nnights: 3\nhotel_rate: 95\ntotal: =flights + nights * hotel_rate\n---\n# Trip\n\nComputed properties recalculate as you edit the numbers above.\n",
  "Personal/Todo.md":
    "# Todo\n\n- [ ] Renew passport 📅 2026-09-20 ⏫\n- [ ] Call the dentist 📅 2026-09-26\n- [ ] Plan the trip 📅 2026-10-01 🔼 #travel\n- [ ] Read *Mitochondria* chapter #school\n- [x] Buy notebook ✅ 2026-09-25\n",
  "Personal/Budget.axgrid": JSON.stringify({
    version: 1,
    rows: 100,
    cols: 26,
    cells: {
      A1: "Item",
      B1: "Price",
      C1: "Qty",
      D1: "Total",
      A2: "Notebook",
      B2: "4.5",
      C2: "3",
      D2: "=B2*C2",
      A3: "Pens",
      B3: "1.2",
      C3: "10",
      D3: "=B3*C3",
      A4: "Total",
      D4: "=SUM(D2:D3)",
    },
    widths: { A: 140 },
    formats: { A1: { bold: true }, B1: { bold: true }, C1: { bold: true }, D1: { bold: true } },
  }),
  "School/Study board.axcanvas": JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "axis",
    elements: [
      {
        id: "title",
        type: "text",
        x: 0,
        y: -80,
        width: 300,
        height: 35,
        text: "Biology revision",
        originalText: "Biology revision",
        fontSize: 28,
        fontFamily: 5,
        textAlign: "left",
        verticalAlign: "top",
        version: 1,
      },
      {
        id: "card-bio",
        type: "embeddable",
        x: 0,
        y: 0,
        width: 320,
        height: 220,
        link: "axis:School/Biology.md",
        roundness: { type: 3 },
        version: 1,
      },
    ],
    appState: { gridModeEnabled: false },
    files: {},
  }),
};
