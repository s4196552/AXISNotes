import { backend, isBackendError, type AiRule, type VaultEntry } from "../../ipc";
import { uniqueName } from "../filetree/treeModel";
import { markText } from "../../lib/aiAccess";
import { useAppStore } from "../../app/store";
import { extractHtml } from "../skills/skills";
import { getCanvas } from "../canvas/activeCanvas";
import { closingWritesSettled } from "../files/unsavedWork";

export type SidebarFormat = "markdown" | "html";
const key = (root: string) => `axisnotes:sidebar-answer-format:${root}`;

export function loadSidebarFormat(root?: string): SidebarFormat {
  try {
    return root && localStorage.getItem(key(root)) === "html" ? "html" : "markdown";
  } catch {
    return "markdown";
  }
}

export function saveSidebarFormat(root: string | undefined, format: SidebarFormat) {
  try {
    if (root) localStorage.setItem(key(root), format);
  } catch {
    // The choice still works for this session.
  }
}

export const HTML_ANSWER_INSTRUCTIONS =
  "Answer as one complete self-contained HTML document starting with <!doctype html>. " +
  "Use inline CSS and, when useful, inline JavaScript. No external files, fonts, images, frames or network requests. " +
  "Make the page readable in a narrow sidebar, with accessible controls and light/dark mode support. " +
  "Keep all text selectable and copyable; do not disable the copy or context menus. Return only the HTML document.";

// A real wheel gesture inside the opaque-origin frame cannot bubble to installZoom.
// This hook is dormant when the saved draft is opened outside the sidebar preview.
const WHEEL_BRIDGE = `<script>window.addEventListener('wheel',function(e){
if(!e.isTrusted||window.name!=='axis-sidebar-html'||!(e.ctrlKey||e.metaKey)||!e.deltaY)return;
e.preventDefault();e.stopImmediatePropagation();window.focus();
parent.postMessage({axisSidebarZoom:e.deltaY<0?1:-1},'*');
},{capture:true,passive:false});</script>`;

/** Render through the existing offline page protocol; never inject HTML into the app DOM. */
export async function saveSidebarPage(answer: string, rule: AiRule, root: string) {
  const html = extractHtml(answer).replace(/<head(\s[^>]*)?>/i, (head) => head + WHEEL_BRIDGE);
  if (useAppStore.getState().vault?.root !== root) throw new Error("The vault changed.");
  const path = `.axisnotes/drafts/AI chat ${crypto.randomUUID()}.html`;
  await backend.createFile(path, markText(path, html, rule), root);
  return path;
}

// ---- Where an answer goes (T-298) ----
// The chat answers as Markdown, an HTML page or a drawing (Canvas), and puts the answer in
// the chat only (a temporary answer), in a new file, or in the note or canvas it is about.

export type ChatFormat = SidebarFormat | "canvas";
export type ChatDestination = "chat" | "new" | "same";
/** What the chat is about: one note, several notes, a canvas, or nothing. */
export type OutputTarget = "note" | "notes" | "canvas" | "none";

export interface ChatOutput {
  format: ChatFormat;
  destination: ChatDestination;
}

export const FORMAT_LABELS: Record<ChatFormat, string> = {
  markdown: "Markdown",
  html: "HTML",
  canvas: "Canvas",
};

/** The destination's label for what the chat is about ("This note", "This canvas"). */
export function destinationLabel(destination: ChatDestination, target: OutputTarget): string {
  if (destination === "chat") return "Temporary chat";
  if (destination === "new") return "New file";
  return target === "canvas" ? "This canvas" : target === "note" ? "This note" : "Same file";
}

/** Why an answer in `format` can't go to `destination` (null when it can). */
export function outputProblem(
  format: ChatFormat,
  destination: ChatDestination,
  target: OutputTarget,
): string | null {
  if (destination === "chat")
    return format === "canvas" ? "A drawing needs a canvas: choose New file or This canvas." : null;
  if (destination === "new") return null;
  if (target === "none") return "Open a note or canvas to put the answer in it.";
  if (target === "notes") return "Attach one note to put the answer in it.";
  if (format === "canvas")
    return target === "canvas" ? null : "Only a canvas can be drawn on: choose New file.";
  if (target === "canvas")
    return `A ${FORMAT_LABELS[format]} answer can't go on a canvas: choose Canvas, or a new file.`;
  return format === "html"
    ? "An HTML page can't go inside a Markdown note: choose New file."
    : null;
}

/** The output as it will run: an unavailable destination falls back to one that works. */
export function effectiveOutput(output: ChatOutput, target: OutputTarget): ChatOutput {
  if (!outputProblem(output.format, output.destination, target)) return output;
  const fallback: ChatDestination =
    output.format === "canvas" ? (target === "canvas" ? "same" : "new") : "chat";
  return { format: output.format, destination: fallback };
}

const outputKey = (root: string, kind: "note" | "canvas") =>
  `axisnotes:sidebar-output:${kind}:${root}`;

const FORMATS: readonly ChatFormat[] = ["markdown", "html", "canvas"];
const DESTINATIONS: readonly ChatDestination[] = ["chat", "new", "same"];

/**
 * The saved output for chats about notes or about canvases. A canvas draws on itself by
 * default (as Draw did, T-295); a note answers in the chat in the saved answer format.
 */
export function loadOutput(root: string | undefined, kind: "note" | "canvas"): ChatOutput {
  const fallback: ChatOutput =
    kind === "canvas"
      ? { format: "canvas", destination: "same" }
      : { format: loadSidebarFormat(root), destination: "chat" };
  try {
    const raw = root ? localStorage.getItem(outputKey(root, kind)) : null;
    if (!raw) return fallback;
    const value = JSON.parse(raw) as Partial<ChatOutput>;
    return FORMATS.includes(value.format as ChatFormat) &&
      DESTINATIONS.includes(value.destination as ChatDestination)
      ? { format: value.format!, destination: value.destination! }
      : fallback;
  } catch {
    return fallback;
  }
}

export function saveOutput(root: string | undefined, kind: "note" | "canvas", output: ChatOutput) {
  try {
    if (!root) return;
    localStorage.setItem(outputKey(root, kind), JSON.stringify(output));
    if (output.format !== "canvas") saveSidebarFormat(root, output.format);
  } catch {
    // The choice still works for this session.
  }
}

/** A file name from the question: its first words, without characters files can't use. */
export function outputTitle(question: string): string {
  const clean = question
    .replace(/[\\/:*?"<>|#^[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (!clean) return "AI answer";
  if (clean.length <= 60) return clean;
  const cut = clean.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return (space > 30 ? cut.slice(0, space) : cut).trim();
}

/** The names already used in a folder of the vault ("" for the top). */
export function namesIn(tree: VaultEntry | null, folder: string): string[] {
  if (!tree) return [];
  let node: VaultEntry | undefined = tree;
  for (const part of folder ? folder.split("/") : []) {
    node = node.children?.find((c) => c.name === part && c.kind === "dir");
    if (!node) return [];
  }
  return (node.children ?? []).map((c) => c.name);
}

/** A path for a new file in `folder` that isn't taken yet. */
export function freePath(folder: string, base: string, ext: string, taken: Iterable<string>) {
  const name = uniqueName(taken, base, ext);
  return folder ? `${folder}/${name}` : name;
}

/**
 * Create a new file for an answer, next to what the chat is about. Tries the next free
 * name when another file took the name meanwhile.
 */
export async function createAnswerFile(
  folder: string,
  base: string,
  ext: string,
  content: (path: string) => string,
  root: string,
): Promise<string> {
  const taken = new Set(namesIn(useAppStore.getState().tree, folder));
  for (let attempt = 0; attempt < 20; attempt++) {
    if (useAppStore.getState().vault?.root !== root) throw new Error("The vault changed.");
    const path = freePath(folder, base, ext, taken);
    try {
      await backend.createFile(path, content(path), root);
      return path;
    } catch (e) {
      if (!(isBackendError(e) && e.code === "AlreadyExists")) throw e;
      taken.add(path.slice(path.lastIndexOf("/") + 1));
    }
  }
  throw new Error(`Couldn't find a free name for "${base}${ext}".`);
}

/** The note with the answer added after the selection, or at the end of the note. */
export function withAnswer(doc: string, at: number, answer: string): string {
  const before = doc.slice(0, at).replace(/\s+$/, "");
  const after = doc.slice(at).replace(/^\s+/, "");
  const body = answer.trim();
  return (before ? `${before}\n\n` : "") + body + (after ? `\n\n${after}` : "\n");
}

/**
 * Take back a canvas made for a drawing that didn't happen (stopped, failed, or answered
 * without drawing; T-305): its tabs close, its last save finishes, and it goes to the OS
 * trash. Kept when something is on it (the user drew there meanwhile). True when trashed.
 */
export async function discardNewCanvas(path: string, root: string, waitMs = 5000) {
  const els = getCanvas(path)?.elements();
  if (els?.some((e) => !(e as { isDeleted?: boolean }).isDeleted)) return false;
  if (useAppStore.getState().vault?.root !== root) return false;
  useAppStore.getState().onEntryRemoved(path);
  // The canvas closes on the next render; its final write (if any) must land first, or it
  // would bring the file back or end up as a recovery copy.
  const until = performance.now() + waitMs;
  while (getCanvas(path) && performance.now() < until) await new Promise((r) => setTimeout(r, 50));
  await closingWritesSettled();
  if (useAppStore.getState().vault?.root !== root) return false;
  try {
    await backend.trashEntry(path);
  } catch (e) {
    if (isBackendError(e) && e.code === "NotFound") return false;
    throw e;
  }
  await useAppStore.getState().refreshTree();
  return true;
}
