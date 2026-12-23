import type { ChangeSpec, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { useAppStore } from "../../app/store";
import { isBackendError } from "../../ipc";
import { ensureBlockId } from "../../lib/blocks";
import { noteName } from "../../lib/markdown";
import { copyBlockLink } from "../commands/actions";
import { useUi } from "../commands/ui";
import { editNote } from "../files/editNote";
import { setActiveEditor } from "./activeEditor";
import { currentBlocks, deleteBlocks, selectBlockLines } from "./blockSelection";
import { codeFence } from "./code";
import { CODE_COLORS, type CodeColor } from "./codeColors";
import { CALLOUT_HEAD, headingTitleAt, structuralLine, TOGGLE_HEAD } from "./headingSections";
import type { NoteBlock } from "./noteBlocks";
import { QUOTE_HEADER, SLASH_COMMANDS } from "./quickCommands";
import { tableSpanAt } from "./tableSpans";
import { findTarget } from "./targets";

// What the block menu does to the selected blocks (T-355). Everything stays plain Markdown:
// Turn into rewrites a block's markers and keeps its text, Color uses the coloured-text tags
// the note's right-click menu does.

// ---- Turn into ----

export const TURN_KINDS = [
  "text",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "bullet",
  "numbered",
  "task",
  "toggle",
  "code",
  "quote",
  "callout",
] as const;
export type TurnKind = (typeof TURN_KINDS)[number];

const LIST_HEAD = /^([ \t]*)([-*+]|\d+[.)])(?:[ \t]+|$)(\[[^\]]\](?:[ \t]+|$))?/;
const DIVIDER = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const UNQUOTE = /^>[ \t]?/;

/** What a block is, as Turn into names it; null for one that can't be turned (a table…). */
export function turnKind(state: EditorState, b: NoteBlock): TurnKind | "other" | null {
  const text = state.doc.line(b.first).text;
  switch (b.kind) {
    case "table":
    case "math":
      return null;
    case "code":
      return "code";
    case "quote":
      return "quote";
    case "callout": {
      const toggle = TOGGLE_HEAD.exec(text);
      if (toggle) return toggle[1] ? "other" : "toggle";
      // The Quote command's block is a callout with this title line.
      return /^>[ \t]*\[!NOTE\]/.test(text) ? "quote" : "callout";
    }
    case "heading": {
      const heading = headingTitleAt(state, b.first);
      return heading ? (`h${heading.level}` as TurnKind) : "text";
    }
    case "list": {
      const m = LIST_HEAD.exec(text);
      return m?.[3] ? "task" : /\d/.test(m?.[2] ?? "") ? "numbered" : "bullet";
    }
    default:
      return DIVIDER.test(text) || text.startsWith(">") ? null : "text";
  }
}

interface Parts {
  title: string;
  body: string[];
  indent: string;
  /** The title is the box's own (a callout's), not its first line of text. */
  boxed: boolean;
}

function partsOf(state: EditorState, b: NoteBlock): Parts {
  const { doc } = state;
  const lines: string[] = [];
  for (let n = b.first; n <= b.last; n++) lines.push(doc.line(n).text);
  const own = lines.slice(0, b.ownLast - b.first + 1);
  switch (b.kind) {
    case "code": {
      const closed = own.length > 1 && /^ {0,3}(`{3,}|~{3,})[ \t]*$/.test(own.at(-1)!);
      const [title = "", ...body] = own.slice(1, closed ? -1 : undefined);
      return { title, body, indent: "", boxed: false };
    }
    case "callout": {
      const title = own[0]!.slice(CALLOUT_HEAD.exec(own[0]!)?.[0].length ?? 0).trim();
      return {
        // The placeholder of a quote nobody has titled yet.
        title: title === "TITLE" ? "" : title,
        body: own.slice(1).map((l) => l.replace(UNQUOTE, "")),
        indent: "",
        boxed: true,
      };
    }
    case "quote": {
      const [title = "", ...body] = own.map((l) => l.replace(UNQUOTE, ""));
      return { title, body, indent: "", boxed: false };
    }
    case "heading":
      return {
        title: headingTitleAt(state, b.first)?.title ?? "",
        body: [],
        indent: "",
        boxed: false,
      };
    case "list": {
      const m = LIST_HEAD.exec(lines[0]!)!;
      // Children keep their depth below the item.
      const strip = new RegExp(`^[ \\t]{0,${m[1]!.length}}`);
      return {
        title: lines[0]!.slice(m[0].length),
        body: lines.slice(1).map((l) => l.replace(strip, "")),
        indent: m[1]!,
        boxed: false,
      };
    }
    default:
      return { title: own.join("\n").trim(), body: [], indent: "", boxed: false };
  }
}

const isList = (kind: TurnKind) => kind === "bullet" || kind === "numbered" || kind === "task";
const isBox = (kind: TurnKind) =>
  kind === "toggle" || kind === "quote" || kind === "callout" || kind === "code";

/** A block's Markdown as `kind`; `n` is its number in a numbered list. */
function written(p: Parts, from: NoteBlock["kind"], kind: TurnKind, n: number): string {
  let { title, body } = p;
  if (isBox(kind)) {
    if (from === "list") {
      const depth = Math.min(
        ...body.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length),
      );
      if (Number.isFinite(depth)) body = body.map((l) => l.slice(depth));
    }
    const quoted = (lines: string[]) => lines.map((l) => (l ? `> ${l}` : ">"));
    if (kind === "code") {
      const lines = title || !body.length ? [title, ...body] : body;
      return codeFence(lines.join("\n").replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/, "")).join("");
    }
    if (kind === "toggle") {
      if (!title && body.length) [title = "", ...body] = body;
      return [`> [!toggle]+ ${title}`, ...quoted(body)].join("\n");
    }
    const head = kind === "quote" ? QUOTE_HEADER : "> [!note]";
    // A callout's own title stays the title; other text goes inside the box.
    if (p.boxed && title)
      return [
        `${kind === "quote" ? "> [!NOTE]" : head} ${title}`,
        ...quoted(body.length ? body : [""]),
      ].join("\n");
    return [head, ...quoted(p.boxed ? (body.length ? body : [""]) : [title, ...body])].join("\n");
  }
  if (!title && body.length) [title = "", ...body] = body;
  const block = SLASH_COMMANDS.find((c) => c.id === kind)!.block!;
  const prefix = kind === "numbered" ? `${n}. ` : block("")[0];
  if (from !== "list") return [prefix + title, ...body].join("\n");
  // List to list: the item stays where it is, with its children under it.
  const keep = isList(kind) ? p.indent : "";
  return [keep + prefix + title, ...body.map((l) => (l ? keep + l : l))].join("\n");
}

export const canTurn = (state: EditorState): boolean =>
  !state.readOnly && currentBlocks(state).some((b) => turnKind(state, b) !== null);

/** The kind all the selected blocks are, for the menu's check mark. */
export function selectedKind(state: EditorState): TurnKind | "other" | null {
  const kinds = new Set(currentBlocks(state).map((b) => turnKind(state, b)));
  return kinds.size === 1 ? [...kinds][0]! : null;
}

/** Change each selected block into `kind`, keeping its text and what is inside it. */
export function turnBlocksInto(view: EditorView, kind: TurnKind): boolean {
  const { state } = view;
  const { doc } = state;
  const blocks = currentBlocks(state);
  if (!blocks.length || state.readOnly) return false;
  const changes: ChangeSpec[] = [];
  /** Lines added before each block's first line, to find it again afterwards. */
  const starts: number[] = [];
  let added = 0;
  let number = 0;
  for (const b of blocks) {
    starts.push(b.first + added);
    const now = turnKind(state, b);
    if (now === kind) number++;
    if (now === null || now === kind) continue;
    // A folded heading or a closed toggle heading keeps its section as it is.
    const last = b.kind === "list" ? b.last : b.ownLast;
    let text = written(partsOf(state, b), b.kind, kind, ++number);
    // Text right under a box would be read as part of it.
    if (isBox(kind) && kind !== "code" && last < doc.lines && doc.line(last + 1).text.trim())
      text += "\n";
    changes.push({ from: doc.line(b.first).from, to: doc.line(last).to, insert: text });
    added += text.split("\n").length - (last - b.first + 1);
  }
  if (!changes.length) return false;
  view.dispatch({ changes, userEvent: "input.format" });
  return selectBlockLines(view, starts[0]!, starts[starts.length - 1]!);
}

// ---- Color ----

/** A line's Markdown before its text: quote marks, a callout's type, a heading, a list. */
const LINE_HEAD =
  /^[ \t]*(?:>[ \t]?)*(?:\[![\w-]+(?:\|[^\]]*)?\][+-]?[ \t]*)?[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[^\]]\][ \t]+)?)?/;
const LINE_TAIL = /[ \t]*(?:[ \t]\^[A-Za-z0-9-]+)?[ \t]*$/;
const COLORED = new RegExp(`^\`(${CODE_COLORS.join("|")})\`(.+)\`\`$`);

/** The text of each line of the selected blocks that can take a colour. */
function colorable(state: EditorState) {
  const { doc } = state;
  const out: { from: number; to: number; text: string; color: CodeColor | null }[] = [];
  for (const b of currentBlocks(state)) {
    if (b.kind === "code" || b.kind === "table" || b.kind === "math") continue;
    for (let n = b.first; n <= (b.kind === "heading" ? b.ownLast : b.last); n++) {
      const line = doc.line(n);
      if (!structuralLine(state, n) || tableSpanAt(state, n) || DIVIDER.test(line.text)) continue;
      // A Setext heading's underline.
      if (b.kind === "heading" && n > b.first && /^ {0,3}(=+|-+)[ \t]*$/.test(line.text)) continue;
      const head = LINE_HEAD.exec(line.text)![0].length;
      const rest = line.text.slice(head);
      const full = rest.replace(LINE_TAIL, "");
      // An embed or picture has no text to colour.
      if (!full || /^!\[/.test(full)) continue;
      const colored = COLORED.exec(full);
      const text = colored ? colored[2]! : full;
      if (text.includes("``") || /^[\s`,.;:!?)\]}'’]/.test(text)) continue;
      const from = line.from + head;
      out.push({
        from,
        to: from + full.length,
        text,
        color: colored ? (colored[1] as CodeColor) : null,
      });
    }
  }
  return out;
}

export const canColor = (state: EditorState): boolean =>
  !state.readOnly && colorable(state).length > 0;

/** The colour all of the selected blocks' text has; null when it has none or several. */
export function blocksColor(state: EditorState): CodeColor | null {
  const colors = new Set(colorable(state).map((l) => l.color));
  return colors.size === 1 ? [...colors][0]! : null;
}

/** Colour the selected blocks' text; null takes the colour off. */
export function colorBlocks(view: EditorView, color: CodeColor | null): boolean {
  const { state } = view;
  const blocks = currentBlocks(state);
  const changes = colorable(state)
    .filter((l) => l.color !== color)
    .map((l) => ({
      from: l.from,
      to: l.to,
      insert: color ? `\`${color}\`${l.text}\`\`` : l.text,
    }));
  if (!changes.length || state.readOnly) return false;
  view.dispatch({ changes, userEvent: "input.format" });
  return selectBlockLines(view, blocks[0]!.first, blocks[blocks.length - 1]!.first);
}

// ---- Link and move ----

/** A single paragraph, list item or heading can be linked to. */
export function canLink(state: EditorState): boolean {
  const blocks = currentBlocks(state);
  if (blocks.length !== 1) return false;
  const b = blocks[0]!;
  if (b.kind === "heading") {
    // Links find a heading by its text: the first one with it, and no link characters in it.
    const title = headingTitleAt(state, b.first)?.title ?? "";
    const { from } = state.doc.line(b.first);
    return !/[[\]|#^]/.test(title) && !!title && findTarget(state, { heading: title }) === from;
  }
  if (b.kind === "blank" || b.kind === "code" || b.kind === "table") return false;
  return ensureBlockId(state.doc.toString(), state.doc.line(b.first).from) !== null;
}

/** Copy a link to the selected block: `[[Note#Heading]]`, or `[[Note#^id]]` for others. */
export async function linkToBlock(view: EditorView, path: string): Promise<void> {
  const { state } = view;
  const b = currentBlocks(state)[0];
  if (!b) return;
  const { notify } = useAppStore.getState();
  if (b.kind === "heading") {
    const link = `[[${noteName(path)}#${headingTitleAt(state, b.first)!.title}]]`;
    try {
      await navigator.clipboard.writeText(link);
      notify(`Copied ${link}`);
    } catch {
      notify(`Link: ${link}`);
    }
    return;
  }
  // It acts on the cursor's block in the active note.
  setActiveEditor(view, path);
  await copyBlockLink();
  // Adding the id changed the note, which ends a block selection.
  selectBlockLines(view, b.first, b.first);
}

/** Choose a note, then move the selected blocks to its end. */
export function moveBlocksToNote(view: EditorView, path: string): void {
  const { state } = view;
  const blocks = currentBlocks(state);
  if (!blocks.length || state.readOnly) return;
  const indent = /^[ \t]*/.exec(state.doc.line(blocks[0]!.first).text)![0].length;
  const strip = new RegExp(`^[ \\t]{0,${indent}}`);
  const { from, to } = state.selection.main;
  // Ids go along (this is the block itself, not a copy); a nested item starts at the edge.
  const text = state
    .sliceDoc(from, to)
    .split("\n")
    .map((l) => l.replace(strip, ""))
    .join("\n");
  useUi.getState().open({
    kind: "pick-note",
    title: blocks.length === 1 ? "Move block to" : `Move ${blocks.length} blocks to`,
    except: path,
    onPick: (target) => void moveText(view, text, target),
  });
}

async function moveText(view: EditorView, text: string, target: string) {
  const store = useAppStore.getState();
  const { doc } = view.state;
  try {
    // Into the other note first, so nothing is lost if that fails.
    await editNote(target, (now) => {
      const body = now.replace(/\s+$/, "");
      return body ? `${body}\n\n${text}\n` : `${text}\n`;
    });
  } catch (e) {
    store.setError(isBackendError(e) ? e.message : String(e));
    return;
  }
  const name = noteName(target);
  // Edited meanwhile: which lines to take out is no longer sure.
  if (!view.dom.isConnected || view.state.doc !== doc || !deleteBlocks(view)) {
    store.notify(`Copied to ${name}. This note changed meanwhile, so the block is still here too.`);
    return;
  }
  view.focus();
  store.notify(`Moved to ${name}`);
}
