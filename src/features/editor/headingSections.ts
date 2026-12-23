import type { EditorState, Text } from "@codemirror/state";

/** A built-in toggle's optional heading level and persisted open/closed marker. */
export const TOGGLE_HEAD = /^>\s*\[!toggle(?:\|h([1-6]))?\]([+-]?)[ \t]?/i;

export interface HeadingSection {
  kind: "markdown" | "toggle";
  first: number;
  last: number;
  level: number;
  from: number;
  /** End of the heading itself, including a Setext underline if present. */
  to: number;
  bodyTo: number;
  title: string;
}

/** `> [!type|meta]± Title`: the type, its fold state and where the title starts. */
export const CALLOUT_HEAD = /^>\s*\[!([\w-]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*/;

/** A callout or toggle: its title line and the quoted lines after it. */
export interface CalloutBlock {
  first: number;
  /** The last quoted line, before the next callout's title or an unquoted line. */
  last: number;
  head: RegExpExecArray;
}

interface Structure {
  headings: HeadingSection[];
  byLine: Map<number, HeadingSection>;
  byTitleLine: Map<number, HeadingSection>;
  structural: Set<number>;
  callouts: CalloutBlock[];
  fences: { first: number; last: number }[];
}

const cache = new WeakMap<Text, Structure>();
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const paragraph = (text: string) =>
  !!text.trim() &&
  !/^(?: {4}|\t| {0,3}(?:[#>`~|]|[-+*][ \t]|\d+[.)][ \t]))/.test(text) &&
  !/^ {0,3}(?:=+|-+|\*{3,}|_{3,})[ \t]*$/.test(text);

/** A shared, full-document heading outline, independent of incremental parse progress. */
function structure(state: EditorState): Structure {
  const doc = state.doc;
  const found = cache.get(doc);
  if (found) return found;
  const headings: HeadingSection[] = [];
  const byLine = new Map<number, HeadingSection>();
  const byTitleLine = new Map<number, HeadingSection>();
  const structural = new Set<number>();
  const stack: HeadingSection[] = [];
  const fences: { first: number; last: number }[] = [];
  let fence: { marker: string; depth: number } | null = null;
  let comment = false;
  let start = 1;
  // Read in one go: this runs on every edit, and looking up each line of a long note is slow.
  const lines = [...doc.iterLines()];
  const textOf = (n: number) => lines[n - 1]!;
  if (
    textOf(1)
      .replace(/^\uFEFF/, "")
      .trimEnd() === "---"
  ) {
    start = doc.lines + 1;
    for (let n = 2; n <= doc.lines; n++) {
      if (/^(---|\.\.\.)[ \t]*$/.test(textOf(n))) {
        start = n + 1;
        break;
      }
    }
  }
  const finish = (heading: HeadingSection, last: number) => {
    while (last > heading.first && !textOf(last).trim()) last--;
    heading.last = Math.max(last, doc.lineAt(heading.to).number);
    heading.bodyTo = doc.line(heading.last).to;
  };
  for (let n = start; n <= doc.lines; n++) {
    const text = textOf(n);
    let unquoted = text;
    let depth = 0;
    while (/^ {0,3}>[ \t]?/.test(unquoted)) {
      unquoted = unquoted.replace(/^ {0,3}>[ \t]?/, "");
      depth++;
    }
    if (fence && depth < fence.depth) fence = null;
    const f = FENCE.exec(unquoted);
    if (fence) {
      // Code in a quote or callout is part of that; its own block otherwise.
      if (fence.depth === 0) fences[fences.length - 1]!.last = n;
      if (
        f &&
        depth === fence.depth &&
        f[1]![0] === fence.marker[0] &&
        f[1]!.length >= fence.marker.length &&
        !f[2]!.trim()
      )
        fence = null;
      continue;
    }
    if (comment) {
      if (text.includes("-->")) comment = false;
      continue;
    }
    if (/^ {0,3}<!--/.test(text)) {
      comment = !text.includes("-->");
      continue;
    }
    if (f && !(f[1]![0] === "`" && f[2]!.includes("`"))) {
      fence = { marker: f[1]!, depth };
      if (depth === 0) fences.push({ first: n, last: n });
      continue;
    }
    structural.add(n);
    const toggle = TOGGLE_HEAD.exec(text);
    const atx = ATX.exec(text);
    let first = n;
    let level = toggle?.[1] ? Number(toggle[1]) : atx?.[1]!.length;
    let title = toggle?.[1] ? text.slice(toggle[0].length) : (atx?.[2] ?? "");
    if (
      !level &&
      /^ {0,3}(=+|-+)[ \t]*$/.test(text) &&
      n > start &&
      structural.has(n - 1) &&
      paragraph(textOf(n - 1))
    ) {
      first = n - 1;
      while (
        first > start &&
        structural.has(first - 1) &&
        paragraph(textOf(first - 1)) &&
        !byLine.has(first - 1)
      )
        first--;
      level = text.trimStart()[0] === "=" ? 1 : 2;
      title = state.sliceDoc(doc.line(first).from, doc.line(n - 1).to).replace(/\n/g, " ");
    }
    if (!level) continue;
    while (stack.length && stack[stack.length - 1]!.level >= level) finish(stack.pop()!, first - 1);
    const { to } = doc.line(n);
    const heading: HeadingSection = {
      kind: toggle?.[1] ? "toggle" : "markdown",
      first,
      last: n,
      level,
      from: doc.line(first).from,
      to,
      bodyTo: to,
      title: title.replace(/[ \t]+#+[ \t]*$/, "").trim(),
    };
    headings.push(heading);
    byLine.set(first, heading);
    for (let titleLine = first; titleLine <= n; titleLine++) byTitleLine.set(titleLine, heading);
    stack.push(heading);
  }
  while (stack.length) finish(stack.pop()!, doc.lines);
  // Callouts and toggles alike end at the next callout's title, so every reader agrees.
  const callouts: CalloutBlock[] = [];
  const calloutHead = (n: number) => (structural.has(n) ? CALLOUT_HEAD.exec(textOf(n)) : null);
  for (let n = start; n <= doc.lines; n++) {
    const head = calloutHead(n);
    if (!head) continue;
    let last = n;
    while (last < doc.lines && textOf(last + 1).startsWith(">") && !calloutHead(last + 1)) last++;
    callouts.push({ first: n, last, head });
    n = last;
  }
  const result = { headings, byLine, byTitleLine, structural, callouts, fences };
  cache.set(doc, result);
  return result;
}

export const headingSections = (state: EditorState): readonly HeadingSection[] =>
  structure(state).headings;
export const headingSectionAt = (state: EditorState, line: number) =>
  structure(state).byLine.get(line);
export const headingTitleAt = (state: EditorState, line: number) =>
  structure(state).byTitleLine.get(line);
export const structuralLine = (state: EditorState, line: number) =>
  structure(state).structural.has(line);
/** Every callout and toggle in the note, in order, outside code. */
export const calloutBlocks = (state: EditorState): readonly CalloutBlock[] =>
  structure(state).callouts;
/** Every fenced code block outside quotes and callouts, fences included, in order. */
export const codeFences = (state: EditorState): readonly { first: number; last: number }[] =>
  structure(state).fences;
