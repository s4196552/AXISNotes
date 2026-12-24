import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { type AiRule, backend } from "../../ipc";
import { noteMark, stricter } from "../../lib/aiAccess";
import {
  attachmentDir,
  embedFor,
  isWebUrl,
  mediaKind,
  pastedFileName,
  resolveMedia,
} from "../../lib/attachments";
import { BOARD_EXT, CANVAS_EXT, docKind, GRID_EXT, hiddenExt } from "../../lib/fileKinds";
import { createUniqueNote } from "../commands/actions";
import { isDraft } from "../drafts/drafts";
import { copiesMade, record } from "../filetree/undo";
import { currentVault, describeUnsaved, saveAll } from "../files/unsavedWork";
import type { ConvertHost, ConvertKind } from "./convert";

// "Convert to…" in the file tree and the command palette (T-351): makes a new file of
// another kind beside the original, which stays as it is. The converter itself loads on
// first use.

export const CONVERT_KINDS: { kind: ConvertKind; label: string; plural: string; ext: string }[] = [
  { kind: "markdown", label: "Note", plural: "notes", ext: ".md" },
  { kind: "grid", label: "Grid", plural: "grids", ext: GRID_EXT },
  { kind: "canvas", label: "Canvas", plural: "canvases", ext: CANVAS_EXT },
  { kind: "board", label: "Freeform", plural: "freeforms", ext: BOARD_EXT },
];

/** The kind a file can be converted from, or null. */
export function convertKind(path: string): ConvertKind | null {
  const kind = docKind(path);
  return CONVERT_KINDS.find((k) => k.kind === kind)?.kind ?? null;
}

const describe = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? String(e.message) : String(e);

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("couldn't read the picture"));
    reader.readAsDataURL(blob);
  });
}

function pictureSize(url: string | null): Promise<{ w: number; h: number } | null> {
  if (!url || typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 3000);
    const done = (size: { w: number; h: number } | null) => {
      clearTimeout(timer);
      resolve(size);
    };
    img.onload = () =>
      done(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}

const MIMES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
};

/** A vault picture as a data URL. The desktop page may not fetch vault files, so it reads
 *  their bytes; a browser has no such call and fetches. */
async function vaultPicture(path: string): Promise<string | null> {
  const mime = MIMES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()];
  if (!mime) return null;
  if (backend.readFileBytes) {
    const bytes = await backend.readFileBytes(path);
    return blobToDataUrl(new Blob([bytes as BlobPart], { type: mime }));
  }
  const url = backend.fileUrl(path);
  const res = url ? await fetch(url) : null;
  return res?.ok ? blobToDataUrl(await res.blob()) : null;
}

/** The vault as the converter sees it from the file `from`; `saved` collects the pictures
 *  written out of a canvas. */
function vaultHost(from: string, vault: string | null, saved: string[]): ConvertHost {
  const tree = () => useAppStore.getState().tree;
  const urlOf = (src: string) => (isWebUrl(src) ? src : backend.fileUrl(src));
  return {
    media: (target) => resolveMedia(target, from, tree()),
    link: (target) => backend.resolveLink(target, from).catch(() => null),
    size: (src) => pictureSize(urlOf(src)),
    async image(src) {
      // A web picture isn't downloaded: that would be a request the user didn't ask for.
      if (isWebUrl(src) || mediaKind(src) !== "image") return null;
      const dataUrl = await vaultPicture(src).catch(() => null);
      if (!dataUrl) return null;
      return { dataUrl, ...((await pictureSize(dataUrl)) ?? { w: 320, h: 240 }) };
    },
    async saveImage(dataUrl) {
      const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
      const type = m?.[1] ?? "";
      const name = m && pastedFileName({ name: "", type });
      if (!m || !name) return null;
      const raw = m[2] ? atob(m[3]!) : decodeURIComponent(m[3]!);
      const bytes = m[2]
        ? Uint8Array.from(raw, (c) => c.charCodeAt(0))
        : new TextEncoder().encode(raw);
      const dir = attachmentDir(useConfig.getState().config.attachments.folder, from);
      const path = await backend.saveAttachment(dir, name, bytes, vault ?? undefined);
      saved.push(path);
      return path;
    },
    embed: (path) => embedFor(path, tree()),
    async diagram(code) {
      const { renderMermaid } = await import("../diagrams/mermaid");
      const svg = await renderMermaid(code).catch(() => "");
      const m = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg);
      return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
    },
  };
}

/** The setting for a path: its own, else its nearest folder's (as the Rust side reads it). */
function nearest<T>(map: Record<string, T>, path: string): T | undefined {
  for (let p = path; ; p = p.slice(0, Math.max(0, p.lastIndexOf("/")))) {
    if (p in map) return map[p];
    if (!p) return undefined;
  }
}

/** The AI rule for a path: the stricter of its rules as written and ignoring case. */
function ruleFor(folders: Record<string, AiRule>, path: string): AiRule {
  const anyCase: Record<string, AiRule> = {};
  for (const [k, v] of Object.entries(folders))
    anyCase[k.toLowerCase()] = stricter(anyCase[k.toLowerCase()] ?? "any", v);
  return stricter(nearest(folders, path) ?? "any", nearest(anyCase, path.toLowerCase()) ?? "any");
}

/**
 * Give files made from `path` the AI access it has: its rule (its own, its folder's or the
 * mark in its text) where they would get a looser one, and its allowed models where theirs
 * would differ. Pictures from a canvas usually land in another folder.
 */
async function keepAccess(path: string, text: string, files: string[]) {
  const { ai } = useConfig.getState().config;
  const mark = docKind(path) === "markdown" ? noteMark(path, text) : null;
  const rule = stricter(ruleFor(ai.folders, path), mark ?? "any");
  const allowed = nearest(ai.models, path);
  const folders = files.filter((f) => {
    const now = ruleFor(ai.folders, f);
    return now !== rule && stricter(now, rule) === rule;
  });
  const models = allowed
    ? files.filter((f) => JSON.stringify(nearest(ai.models, f)) !== JSON.stringify(allowed))
    : [];
  if (!folders.length && !models.length) return;
  await useConfig.getState().update((c) => ({
    ...c,
    ai: {
      ...c.ai,
      folders: { ...c.ai.folders, ...Object.fromEntries(folders.map((f) => [f, rule])) },
      models: { ...c.ai.models, ...Object.fromEntries(models.map((f) => [f, allowed!])) },
    },
  }));
}

/**
 * Convert one file into a new one beside it; returns the new path and what was left out.
 * The new file keeps the original's AI access, so converting never opens content to an AI
 * that may not read it.
 */
async function convertOne(path: string, to: ConvertKind) {
  const from = convertKind(path);
  if (!from) throw new Error("this kind of file can't be converted");
  const vault = currentVault();
  const { content } = await backend.readFile(path);
  const { convertText } = await import("./convert");
  const saved: string[] = [];
  const { text, skipped } = await convertText(from, to, content, vaultHost(path, vault, saved));
  if (currentVault() !== vault) throw new Error("another vault was opened");

  const slash = path.lastIndexOf("/");
  const file = path.slice(slash + 1);
  const name = file.slice(
    0,
    file.length - (hiddenExt(file) || /\.txt$/i.exec(file)?.[0] || "").length,
  );
  const ext = CONVERT_KINDS.find((k) => k.kind === to)!.ext;
  // A draft's folder is hidden, so what's made from one goes to the top of the vault.
  const dir = slash < 0 || isDraft(path) ? "" : path.slice(0, slash);
  // Its AI access is set before the content goes in, so no AI can read it in between.
  const made = await createUniqueNote(dir, name, "", ext);
  await keepAccess(path, content, [made, ...saved]);
  await backend.writeFile(made, text);
  return { path: made, skipped };
}

/** Convert files into new ones of kind `to`, and open the result when there is only one. */
export async function convertFiles(paths: string[], to: ConvertKind): Promise<void> {
  const store = useAppStore.getState();
  const list = paths.filter((p) => convertKind(p) && convertKind(p) !== to);
  if (!list.length) return;
  const problems: string[] = [];
  const made: string[] = [];
  const skipped: string[] = [];
  try {
    // What's typed but not saved yet belongs in the new file too.
    const unsaved = (await saveAll()).filter((u) => list.includes(u.path));
    if (unsaved.length) throw new Error(describeUnsaved(unsaved));
    for (const p of list) {
      try {
        const r = await convertOne(p, to);
        made.push(r.path);
        skipped.push(...r.skipped);
      } catch (e) {
        problems.push(`“${p.slice(p.lastIndexOf("/") + 1)}” (${describe(e)})`);
      }
    }
    if (made.length) {
      await store.refreshTree();
      const step = await copiesMade(made);
      const kind = CONVERT_KINDS.find((k) => k.kind === to)!;
      const what =
        made.length === 1 ? `a ${kind.label.toLowerCase()}` : `${made.length} ${kind.plural}`;
      if (step) record({ ...step, label: `Convert to ${what}` });
      if (made.length === 1) store.openFile(made[0]!);
      const originals =
        made.length === 1 ? "The original is unchanged." : "The originals are unchanged.";
      const missing = !skipped.length
        ? ""
        : made.length === 1
          ? ` Left out: ${skipped.join(", ")}.`
          : " Some parts couldn't be carried over.";
      store.notify(`Converted to ${what}. ${originals}${missing}`);
    }
  } catch (e) {
    problems.push(describe(e));
  }
  if (problems.length) store.setError(`Couldn't convert ${problems.join(", ")}`);
}

/** Convert the open file (from the command palette). */
export function convertOpenFile(to: ConvertKind) {
  const { activePath, mainView, notify } = useAppStore.getState();
  const from = mainView === "note" && activePath ? convertKind(activePath) : null;
  if (!from) notify("Open a note, grid, canvas or freeform to convert it.");
  else if (from === to)
    notify(`This is already a ${CONVERT_KINDS.find((k) => k.kind === to)!.label.toLowerCase()}.`);
  else void convertFiles([activePath!], to);
}
