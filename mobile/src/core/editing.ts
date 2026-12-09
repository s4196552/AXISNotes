import { splitFrontmatter } from "@axis/lib/markdown";
import type { VaultIndex } from "./vaultIndex";
import { stem } from "./paths";

// Text edits behind the phone editor's toolbar and `[[` suggestions. Plain functions over the
// note text and the selection, so they are tested without a TextInput.

export interface Sel {
  start: number;
  end: number;
}

export interface Edit {
  text: string;
  sel: Sel;
}

/** The `[[query` being typed at `caret`, or null. `start` is just after the `[[`. */
export function linkQuery(text: string, caret: number): { start: number; query: string } | null {
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const before = text.slice(lineStart, caret);
  const open = before.lastIndexOf("[[");
  if (open < 0) return null;
  const query = before.slice(open + 2);
  // Closed already, or past the note name (heading, alias).
  if (/[\]|#[]/.test(query)) return null;
  return { start: lineStart + open + 2, query };
}

/** Put `name` in place of the query and close the link if it isn't closed yet. */
export function completeLink(text: string, start: number, caret: number, name: string): Edit {
  const after = text.slice(caret);
  // Swallow the rest of a half-typed name up to an existing `]]`, `|` or `#` on this line.
  const rest = /^[^\]\n|#[]*/.exec(after)![0];
  const tail = after.slice(rest.length);
  const closed = /^(\]\]|\||#)/.test(tail);
  const text2 = text.slice(0, start) + name + (closed ? "" : "]]") + tail;
  const pos = start + name.length + (closed ? (tail.startsWith("]]") ? 2 : 0) : 2);
  return { text: text2, sel: { start: pos, end: pos } };
}

export interface LinkSuggestion {
  path: string;
  /** What goes between the brackets: the name, or the path when the name is ambiguous. */
  link: string;
  /** The alias that matched, when it wasn't the name. */
  alias?: string;
}

/** Notes whose name or alias matches `query`: starts-with first, then contains; newest first. */
export function suggestLinks(
  index: VaultIndex,
  query: string,
  from: string,
  limit = 8,
): LinkSuggestion[] {
  const q = query.trim().toLowerCase();
  const scored: { s: LinkSuggestion; rank: number; mtime: number }[] = [];
  for (const n of index.notes.values()) {
    if (n.path === from) continue;
    const names = [n.title, ...n.aliases];
    let rank = -1;
    let alias: string | undefined;
    for (const [i, name] of names.entries()) {
      const k = name.toLowerCase();
      const r = q === "" ? 2 : k.startsWith(q) ? 0 : k.includes(q) ? 1 : -1;
      if (r >= 0 && (rank < 0 || r < rank)) {
        rank = r;
        alias = i === 0 ? undefined : name;
      }
    }
    if (rank < 0 && q.includes("/") && n.path.toLowerCase().includes(q)) rank = 1;
    if (rank < 0) continue;
    const link = index.resolve(n.title, from) === n.path ? n.title : n.path.replace(/\.md$/i, "");
    scored.push({ s: { path: n.path, link, alias }, rank, mtime: n.mtime });
  }
  return scored
    .sort((a, b) => a.rank - b.rank || b.mtime - a.mtime || a.s.path.localeCompare(b.s.path))
    .slice(0, limit)
    .map((x) => x.s);
}

/** Lines touched by the selection: [start of first line, end of last line). */
function lineSpan(text: string, sel: Sel): [number, number] {
  const from = text.lastIndexOf("\n", sel.start - 1) + 1;
  let to = text.indexOf("\n", Math.max(sel.end - (sel.end > sel.start ? 1 : 0), sel.start));
  if (to < 0) to = text.length;
  return [from, to];
}

/** Rewrite each selected line, keeping the selection on the same text. */
function mapLines(text: string, sel: Sel, fn: (line: string, i: number) => string): Edit {
  const [from, to] = lineSpan(text, sel);
  const lines = text.slice(from, to).split("\n");
  const out = lines.map(fn);
  let delta0 = 0;
  let delta = 0;
  out.forEach((l, i) => {
    const d = l.length - lines[i]!.length;
    if (i === 0) delta0 = d;
    delta += d;
  });
  const body = out.join("\n");
  const start = Math.max(from, sel.start + delta0);
  const end = Math.max(start, sel.end + delta);
  return { text: text.slice(0, from) + body + text.slice(to), sel: { start, end } };
}

const LIST_RE = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/;

export type LineKind = "bullet" | "number" | "task";

/** Make the selected lines bullets, numbered items or tasks; again to turn them back into text. */
export function toggleList(text: string, sel: Sel, kind: LineKind): Edit {
  const [from, to] = lineSpan(text, sel);
  const lines = text.slice(from, to).split("\n");
  const is = (l: string) =>
    kind === "task"
      ? /^\s*[-*+] \[[ xX]\] /.test(l)
      : kind === "number"
        ? /^\s*\d+[.)] /.test(l)
        : /^\s*[-*+] (?!\[[ xX]\] )/.test(l);
  const allOn = lines.every((l) => l.trim() === "" || is(l));
  let n = 0;
  return mapLines(text, sel, (line) => {
    if (line.trim() === "" && lines.length > 1) return line;
    const m = LIST_RE.exec(line)!;
    const indent = m[1]!;
    const rest = line.slice(m[0].length);
    if (allOn) return indent + rest;
    n++;
    const mark = kind === "task" ? "- [ ] " : kind === "number" ? `${n}. ` : "- ";
    return indent + mark + rest;
  });
}

/** Cycle the line's heading: text → # → ## → ### → text. */
export function cycleHeading(text: string, sel: Sel): Edit {
  return mapLines(text, sel, (line) => {
    const m = /^(#{1,6}) /.exec(line);
    const level = m ? m[1]!.length : 0;
    const rest = m ? line.slice(m[0].length) : line;
    return level >= 3 ? rest : `${"#".repeat(level + 1)} ${rest}`;
  });
}

/** Indent (or outdent) the selected lines by one level (two spaces or a tab). */
export function indent(text: string, sel: Sel, out: boolean): Edit {
  return mapLines(text, sel, (line) =>
    out ? line.replace(/^(\t| {1,4})/, "") : line.trim() === "" ? line : `    ${line}`,
  );
}

/** Wrap the selection in `mark` (bold `**`, italic `*`), or unwrap it if already wrapped. */
export function wrap(text: string, sel: Sel, mark: string): Edit {
  const { start, end } = sel;
  const m = mark.length;
  if (text.slice(start - m, start) === mark && text.slice(end, end + m) === mark)
    return {
      text: text.slice(0, start - m) + text.slice(start, end) + text.slice(end + m),
      sel: { start: start - m, end: end - m },
    };
  return {
    text: text.slice(0, start) + mark + text.slice(start, end) + mark + text.slice(end),
    sel: { start: start + m, end: end + m },
  };
}

/** Insert text at the selection (replacing it); the caret goes to `caret` within it, else its end. */
export function insertAt(text: string, sel: Sel, insert: string, caret = insert.length): Edit {
  const pos = sel.start + caret;
  return {
    text: text.slice(0, sel.start) + insert + text.slice(sel.end),
    sel: { start: pos, end: pos },
  };
}

/** Start a link: `[[selection]]` when text is selected, else `[[` to open the suggestions. */
export function startLink(text: string, sel: Sel): Edit {
  if (sel.end > sel.start) {
    const name = text.slice(sel.start, sel.end);
    return insertAt(text, sel, `[[${name}]]`);
  }
  return insertAt(text, sel, "[[");
}

/**
 * A rendered template added to a note. An empty note takes the whole template; otherwise the
 * template's properties are dropped (the note keeps its own) and its body goes in at the caret.
 */
export function addTemplate(text: string, sel: Sel, rendered: { text: string; cursor: number }) {
  if (text.trim() === "") return insertAt("", { start: 0, end: 0 }, rendered.text, rendered.cursor);
  const fm = splitFrontmatter(rendered.text);
  const body = rendered.text.slice(fm.length);
  const caret = Math.max(0, rendered.cursor - fm.length);
  return insertAt(text, sel, body, Math.min(caret, body.length));
}

/** Template notes in the templates folder, by name. */
export function templateNotes(index: VaultIndex, folder: string): { name: string; path: string }[] {
  const f = folder.replace(/^\/+|\/+$/g, "");
  if (!f) return [];
  return [...index.notes.keys()]
    .filter((p) => p.startsWith(`${f}/`))
    .sort((a, b) => a.localeCompare(b))
    .map((path) => ({ name: stem(path), path }));
}
