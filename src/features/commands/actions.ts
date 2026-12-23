import { backend, isBackendError } from "../../ipc";
import { type OpenOptions, type OpenTarget, useAppStore } from "../../app/store";
import { type AxisConfig, useConfig } from "../../app/config";
import { formatDate, parseDate } from "../../lib/dates";
import {
  isNotePath,
  noteName,
  parseWikilinkInner,
  splitFrontmatter,
  withFrontmatter,
} from "../../lib/markdown";
import { ensureBlockId } from "../../lib/blocks";
import { BASE_EXT, BOARD_EXT, CANVAS_EXT, GRID_EXT } from "../../lib/fileKinds";
import { emptyBoard, serializeBoard } from "../../lib/board";
import { NEW_BASE } from "../bases/base";
import { emptyCanvas, serializeCanvas } from "../../lib/canvas";
import { emptySheet, serializeSheet } from "../../lib/formula/sheet";
import { getActiveEditor, getCellEditor, getInsertEditor } from "../editor/activeEditor";
import { requestEditorFocus } from "../editor/focusRequest";
import { minimalChange } from "../editor/targets";
import {
  BUILTIN_TEMPLATES,
  promptsIn,
  renderTemplate,
  type Template,
} from "../templates/templates";
import { useUi } from "./ui";
import type { FixMode } from "../ai/fixPrompt";

// Actions shared by the command palette, keyboard shortcuts, `/` commands and the calendar.

const report = (e: unknown) =>
  useAppStore.getState().setError(isBackendError(e) ? e.message : String(e));

/** Folder of the open note, or the vault root. */
export function currentFolder(): string {
  const p = useAppStore.getState().activePath;
  return p && p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** Create `base.md` (or `base N.md`) in `folder` with `content`; returns the path. */
export async function createUniqueNote(
  folder: string,
  base: string,
  content: string,
  ext = ".md",
): Promise<string> {
  for (let i = 0; i < 1000; i++) {
    const path = join(folder, `${i === 0 ? base : `${base} ${i}`}${ext}`);
    try {
      await backend.createFile(path, content);
      return path;
    } catch (e) {
      if (!(isBackendError(e) && e.code === "AlreadyExists")) throw e;
    }
  }
  throw new Error("could not find a free note name");
}

const lineOfOffset = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

export async function newNote(title = "Untitled", folder = currentFolder()) {
  try {
    const path = await createUniqueNote(folder, title, "");
    await useAppStore.getState().refreshTree();
    // An unnamed note opens with its title selected, so typing names it; a named one
    // (e.g. from the quick switcher) opens ready for its text.
    requestEditorFocus(path, title === "Untitled" ? "title" : "body");
    useAppStore.getState().openFile(path);
  } catch (e) {
    report(e);
  }
}

export async function newGrid(title = "Untitled", folder = currentFolder()) {
  await newFile(title, folder, serializeSheet(emptySheet()), GRID_EXT);
}

export async function newBase(title = "Untitled", folder = currentFolder()) {
  await newFile(title, folder, NEW_BASE, BASE_EXT);
}

export async function newCanvas(title = "Untitled", folder = currentFolder()) {
  await newFile(title, folder, serializeCanvas(emptyCanvas()), CANVAS_EXT);
}

export async function newBoard(title = "Untitled", folder = currentFolder()) {
  await newFile(title, folder, serializeBoard(emptyBoard()), BOARD_EXT);
}

async function newFile(title: string, folder: string, content: string, ext: string) {
  try {
    const path = await createUniqueNote(folder, title, content, ext);
    await useAppStore.getState().refreshTree();
    useAppStore.getState().openFile(path);
  } catch (e) {
    report(e);
  }
}

/** Open "Ask AI" with the open note (and the editor's selection, if any) as context. */
export function openAskAi() {
  const active = getActiveEditor();
  const path = active?.path ?? useAppStore.getState().activePath ?? undefined;
  let selection: string | undefined;
  if (active) {
    const { from, to } = active.view.state.selection.main;
    if (to > from) selection = active.view.state.sliceDoc(from, to);
  }
  useUi.getState().open({
    kind: "ask",
    path: path && isNotePath(path) ? path : undefined,
    selection,
  });
}

/** Open "Fix writing" for the editor's selection, or the note's body if nothing is selected. */
export function openFixText(mode?: FixMode) {
  const active = getActiveEditor();
  if (!active) {
    useAppStore.getState().notify("Open a note to fix its writing.");
    return;
  }
  const { state } = active.view;
  const sel = state.selection.main;
  const [from, to] = sel.empty
    ? [splitFrontmatter(state.doc.toString()).length, state.doc.length]
    : [sel.from, sel.to];
  useUi.getState().open({
    kind: "fix",
    path: active.path,
    from,
    to,
    original: state.sliceDoc(from, to),
    scope: sel.empty ? "note" : "selection",
    ...(mode ? { mode } : {}),
  });
}

/** Open the handwriting pad for the open note. */
export function openHandwriting() {
  const cell = getCellEditor();
  const path = cell?.path ?? getActiveEditor()?.path ?? useAppStore.getState().activePath;
  if (!path || (!cell && !isNotePath(path))) {
    useAppStore
      .getState()
      .notify("Open a note to write into it. On a canvas, use its “Convert to text” button.");
    return;
  }
  useUi.getState().open({ kind: "handwriting", path });
}

/** Open the diagram maker for the open note (the selection becomes the description). */
export function openDiagram() {
  const cell = getCellEditor();
  const active = cell ?? getActiveEditor();
  const path = active?.path ?? useAppStore.getState().activePath;
  if (!path || (!cell && !isNotePath(path))) {
    useAppStore
      .getState()
      .notify("Open a note to add a diagram. On a canvas, use its “Diagram” button.");
    return;
  }
  let selection: string | undefined;
  if (active?.path === path) {
    const { from, to } = active.view.state.selection.main;
    if (to > from) selection = active.view.state.sliceDoc(from, to);
  }
  useUi.getState().open({ kind: "diagram", path, selection });
}

// ---- Block links ----

/**
 * Copy a link (or embed) to the block at the cursor, adding a `^id` to it if needed.
 * Returns the copied text, or null if the cursor isn't in a paragraph or list item.
 */
export async function copyBlockLink(embed = false): Promise<string | null> {
  const active = getActiveEditor();
  const store = useAppStore.getState();
  if (!active) return null;
  const { view, path } = active;
  const doc = view.state.doc.toString();
  const r = ensureBlockId(doc, view.state.selection.main.head);
  if (!r) {
    store.setError("Put the cursor in a paragraph or list item to link to it.");
    return null;
  }
  if (r.text !== doc) view.dispatch({ changes: minimalChange(doc, r.text) });
  const link = `${embed ? "!" : ""}[[${noteName(path)}#^${r.id}]]`;
  try {
    await navigator.clipboard.writeText(link);
    store.notify(`Copied ${link}`);
  } catch {
    store.notify(`Block link: ${link}`);
  }
  return link;
}

// ---- Templates ----

export function listTemplates(): Template[] {
  const folder = useConfig.getState().config.templatesFolder.replace(/\/+$/, "");
  const user = useAppStore
    .getState()
    .notes.filter((n) => folder && n.path.startsWith(folder + "/"))
    .map((n) => ({ id: `note:${n.path}`, name: n.name, body: "", path: n.path }));
  return [...user, ...BUILTIN_TEMPLATES];
}

async function templateBody(t: Template): Promise<string> {
  return t.path ? (await backend.readFile(t.path)).content : t.body;
}

/** Ask for `{{prompt:...}}` answers; null if cancelled. */
async function answersFor(body: string): Promise<Record<string, string> | null> {
  const questions = promptsIn(body);
  if (questions.length === 0) return {};
  return useUi.getState().ask("Template", questions);
}

/** Insert a template at the cursor of the open note, merging its properties. */
export async function insertTemplate(t: Template) {
  const active = getInsertEditor();
  if (!active) return;
  try {
    const body = await templateBody(t);
    const answers = await answersFor(body);
    if (!answers) return;
    const { text, cursor } = renderTemplate(body, {
      title: noteName(active.path),
      now: new Date(),
      answers,
    });
    const fm = splitFrontmatter(text);
    const insertText = text.slice(fm.length);
    const { view } = active;
    const at = view.state.selection.main.head;
    view.dispatch({
      changes: { from: at, to: view.state.selection.main.to, insert: insertText },
      selection: { anchor: at + Math.max(0, cursor - fm.length) },
    });
    // A freeform's cell has no properties.
    if (Object.keys(fm.props).length && isNotePath(active.path)) {
      const doc = view.state.doc.toString();
      const merged = { ...splitFrontmatter(doc).props, ...fm.props };
      view.dispatch({ changes: minimalChange(doc, withFrontmatter(doc, merged)) });
    }
    view.focus();
  } catch (e) {
    report(e);
  }
}

/** Ask for a title and create a note from a template in the current folder. */
export async function newNoteFromTemplate(t: Template) {
  try {
    const body = await templateBody(t);
    const questions = ["Note title", ...promptsIn(body)];
    const answers = await useUi.getState().ask(`New note from “${t.name}”`, questions, {
      "Note title": "Untitled",
    });
    if (!answers) return;
    const title = (answers["Note title"] ?? "").trim() || "Untitled";
    const { text, cursor } = renderTemplate(body, { title, now: new Date(), answers });
    const path = await createUniqueNote(currentFolder(), title, text);
    await useAppStore.getState().refreshTree();
    useAppStore.getState().openFile(path, { line: lineOfOffset(text, cursor) });
  } catch (e) {
    report(e);
  }
}

// ---- Daily notes ----

export function dailyNotePath(
  date: Date,
  cfg: AxisConfig["dailyNotes"] = useConfig.getState().config.dailyNotes,
): string {
  const { folder, format } = cfg;
  return join(folder.replace(/^\/+|\/+$/g, ""), `${formatDate(date, format)}.md`);
}

/**
 * The date a link target names if it's a daily note: its last segments parse with the
 * daily-note format (which may itself hold folders, e.g. `YYYY/MM/DD`), and any folder
 * before them is the daily-note folder.
 */
export function dailyDateOf(
  target: string,
  cfg: AxisConfig["dailyNotes"] = useConfig.getState().config.dailyNotes,
): Date | null {
  // A vault-absolute `/…` target names its folder exactly (none = the vault root).
  const absolute = target.trimStart().startsWith("/");
  const parts = target.trim().replace(/^\/+/, "").replace(/\.md$/i, "").split("/");
  const own = cfg.format.split("/").length;
  if (parts.length < own) return null;
  const folder = parts.slice(0, parts.length - own).join("/");
  const daily = cfg.folder.replace(/^\/+|\/+$/g, "");
  if ((folder || absolute) && folder !== daily) return null;
  return parseDate(parts.slice(parts.length - own).join("/"), cfg.format);
}

/**
 * Follow a wikilink from note `from`. A daily note that doesn't exist yet is created in
 * the daily folder from the daily template (like the calendar does), not as an empty note.
 */
export async function followLink(inner: string, from: string, opts?: OpenOptions) {
  const { target, heading, block } = parseWikilinkInner(inner);
  const date = target ? dailyDateOf(target) : null;
  if (date) {
    try {
      if (!(await backend.resolveLink(target, from))) {
        const jump: OpenTarget = {};
        if (heading) jump.heading = heading;
        if (block) jump.block = block;
        return await openDailyNote(date, jump, opts);
      }
    } catch {
      // Fall through to a normal link.
    }
  }
  return useAppStore.getState().openLink(inner, from, opts);
}

/**
 * Make sure the daily note for `date` exists, creating it from the daily template if not.
 * `cursorLine` (the template's cursor) is set only when it was just created.
 */
export async function ensureDailyNote(
  date = new Date(),
): Promise<{ path: string; cursorLine?: number }> {
  const store = useAppStore.getState();
  const path = dailyNotePath(date);
  if (store.notes.some((n) => n.path === path)) return { path };
  const cfg = useConfig.getState().config.dailyNotes;
  let body = BUILTIN_TEMPLATES.find((t) => t.id === "builtin:daily")!.body;
  if (cfg.template) {
    try {
      body = (await backend.readFile(cfg.template)).content;
    } catch {
      store.setError(`Daily note template not found: ${cfg.template}`);
    }
  }
  const { text, cursor } = renderTemplate(body, { title: noteName(path), now: date });
  try {
    await backend.createFile(path, text);
  } catch (e) {
    if (!(isBackendError(e) && e.code === "AlreadyExists")) throw e;
  }
  await store.refreshTree();
  return { path, cursorLine: lineOfOffset(text, cursor) };
}

/** Open the daily note for `date`, creating it from the daily template if needed. */
export async function openDailyNote(date = new Date(), target?: OpenTarget, opts?: OpenOptions) {
  try {
    const { path, cursorLine } = await ensureDailyNote(date);
    // A heading or block the link asked for wins over a new note's template cursor.
    const jump =
      cursorLine === undefined || target?.heading || target?.block ? target : { line: cursorLine };
    useAppStore.getState().openFile(path, jump, opts);
  } catch (e) {
    report(e);
  }
}
