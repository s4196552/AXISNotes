import { syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  Bug,
  Check,
  CircleCheck,
  CircleHelp,
  ClipboardList,
  Flame,
  Info,
  List,
  type LucideIcon,
  Pencil,
  Quote,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react";
import { type CalloutBlock, calloutBlocks } from "./headingSections";
import { lucideSvg } from "./lucideSvg";
import { textSelections } from "./blockSelectionState";

// Obsidian Markdown extensions that plain CommonMark doesn't style, so imported vaults
// look right: ==highlights==, %%comments%% and > [!type] callouts. Like the rest of the
// live preview, the markers are hidden except on the lines being edited.

const hide = Decoration.replace({});
const highlight = Decoration.mark({ class: "cm-lp-highlight" });
const comment = Decoration.mark({ class: "cm-lp-comment" });
const calloutType = Decoration.mark({ class: "cm-callout-type" });
const footnoteDef = Decoration.line({ class: "cm-footnote-def" });

/** Obsidian's highlight colours: an emoji right after the opening `==` (`==🔴text==`). */
export const HIGHLIGHT_COLORS: Record<string, string> = {
  "🔴": "red",
  "🟠": "orange",
  "🟡": "yellow",
  "🟢": "green",
  "🔵": "blue",
  "🟣": "purple",
};
const coloured = new Map(
  Object.entries(HIGHLIGHT_COLORS).map(([emoji, name]) => [
    emoji,
    Decoration.mark({ class: `cm-lp-highlight hl-${name}` }),
  ]),
);

/** The colour emoji a highlight's text starts with, if any. */
export function highlightColor(inner: string): string | null {
  for (const emoji of Object.keys(HIGHLIGHT_COLORS)) if (inner.startsWith(emoji)) return emoji;
  return null;
}

// Footnotes: `[^label]` references, `^[inline text]` footnotes and `[^label]: text`
// definitions. Numbers follow the order references appear in the note, as Obsidian shows them.

const FOOTNOTE_REF = /\[\^([^\]\s]+)\](?!:)|\^\[([^\]\n]+)\]/g;
const FOOTNOTE_DEF = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;

export interface Footnotes {
  /** A label's number. */
  numbers: Map<string, number>;
  /** Inline footnotes' numbers, by their offset in the document. */
  inline: Map<number, number>;
  /** A definition's first line, by label. */
  text: Map<string, string>;
  /** The definition line's start, by label. */
  defAt: Map<string, number>;
}

const footnoteCache = new WeakMap<object, Footnotes>();

/** Footnote numbers and definitions in a document (fenced code skipped). Exported for tests. */
export function footnotes(doc: EditorState["doc"]): Footnotes {
  const cached = footnoteCache.get(doc);
  if (cached) return cached;
  const out: Footnotes = {
    numbers: new Map(),
    inline: new Map(),
    text: new Map(),
    defAt: new Map(),
  };
  const all = doc.toString();
  if (all.includes("[^") || all.includes("^[")) {
    let fence: string | null = null;
    let next = 1;
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      const f = /^\s*(`{3,}|~{3,})/.exec(line.text);
      if (f) {
        if (!fence) fence = f[1]!;
        else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
        continue;
      }
      if (fence) continue;
      const def = FOOTNOTE_DEF.exec(line.text);
      if (def) {
        if (!out.text.has(def[1]!)) {
          out.text.set(def[1]!, def[2]!.trim());
          out.defAt.set(def[1]!, line.from);
        }
        continue;
      }
      for (const m of line.text.matchAll(FOOTNOTE_REF)) {
        if (m[1] !== undefined) {
          if (!out.numbers.has(m[1])) out.numbers.set(m[1], next++);
        } else out.inline.set(line.from + m.index, next++);
      }
    }
  }
  footnoteCache.set(doc, out);
  return out;
}

class FootnoteRefWidget extends WidgetType {
  constructor(
    readonly n: number,
    readonly tip: string,
    /** Where a click goes: the definition line, if there is one. */
    readonly target: number | null,
  ) {
    super();
  }
  eq(other: FootnoteRefWidget) {
    return other.n === this.n && other.tip === this.tip && other.target === this.target;
  }
  toDOM(view: EditorView) {
    const sup = document.createElement("sup");
    sup.className = "cm-footnote-ref";
    sup.textContent = String(this.n);
    sup.title = this.tip || "Footnote";
    sup.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const at = this.target ?? view.posAtDOM(sup);
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    });
    return sup;
  }
  ignoreEvent() {
    return false;
  }
}

class FootnoteLabelWidget extends WidgetType {
  constructor(readonly label: string) {
    super();
  }
  eq(other: FootnoteLabelWidget) {
    return other.label === this.label;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-footnote-def-label";
    span.textContent = this.label;
    return span;
  }
}

const CODE = new Set(["FencedCode", "CodeBlock", "InlineCode", "CodeText"]);

function inCode(state: EditorState, pos: number): boolean {
  for (
    let n: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, 1);
    n;
    n = n.parent
  )
    if (CODE.has(n.name)) return true;
  return false;
}

/** Obsidian's callout types, their other names and icons. Colours are in editor.css. */
const KINDS: Record<string, { names: string[]; icon: LucideIcon }> = {
  note: { names: [], icon: Pencil },
  abstract: { names: ["summary", "tldr"], icon: ClipboardList },
  info: { names: [], icon: Info },
  todo: { names: [], icon: CircleCheck },
  tip: { names: ["hint", "important"], icon: Flame },
  success: { names: ["check", "done"], icon: Check },
  question: { names: ["help", "faq"], icon: CircleHelp },
  warning: { names: ["caution", "attention"], icon: TriangleAlert },
  failure: { names: ["fail", "missing"], icon: X },
  danger: { names: ["error"], icon: Zap },
  bug: { names: [], icon: Bug },
  example: { names: [], icon: List },
  quote: { names: ["cite"], icon: Quote },
};

/** Normalize a callout's type to Obsidian's kinds; unknown types look like a note. */
export function calloutKind(type: string): string {
  const t = type.toLowerCase();
  for (const [kind, { names }] of Object.entries(KINDS))
    if (kind === t || names.includes(t)) return kind;
  return "note";
}

/** A callout title's icon, and the type's name when the title is left empty. */
class CalloutIconWidget extends WidgetType {
  constructor(
    readonly kind: string,
    readonly label: string,
  ) {
    super();
  }
  eq(other: CalloutIconWidget) {
    return other.kind === this.kind && other.label === this.label;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-callout-head";
    const icon = document.createElement("span");
    icon.className = "cm-callout-icon";
    icon.append(lucideSvg(KINDS[this.kind]!.icon, 16));
    span.append(icon);
    if (this.label) span.append(this.label);
    return span;
  }
}

const calloutLine = (kind: string, ...extra: string[]) =>
  Decoration.line({ class: ["cm-callout", `cm-callout-${kind}`, ...extra].join(" ") });

export function buildObsidian(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  /** Raw Markdown is shown on the cursor's lines only while the editor has focus. */
  focused = true,
) {
  const out: Range<Decoration>[] = [];
  const active = new Set<number>();
  if (focused)
    for (const r of textSelections(state))
      for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++)
        active.add(n);
  const callouts = calloutBlocks(state);

  for (const { from, to } of ranges) {
    // The callouts on screen; toggles are drawn by toggles.ts.
    const top = state.doc.lineAt(from).number;
    const bottom = state.doc.lineAt(to).number;
    for (const c of callouts) {
      if (c.last < top || c.head[1]!.toLowerCase() === "toggle") continue;
      if (c.first > bottom) break;
      drawCallout(state, c, Math.max(top, c.first), Math.min(bottom, c.last), active, out);
    }

    const text = state.sliceDoc(from, to);
    for (const m of text.matchAll(/==(?=\S)([^=\n]*?\S)==/g)) {
      const start = from + m.index;
      const end = start + m[0].length;
      if (inCode(state, start)) continue;
      const editing = active.has(state.doc.lineAt(start).number);
      const emoji = highlightColor(m[1]!);
      // The colour emoji is hidden with the markers, unless it is all the text there is.
      const lead = emoji && m[1]!.length > emoji.length ? emoji.length : 0;
      if (!editing) out.push(hide.range(start, start + 2 + lead));
      out.push((emoji ? coloured.get(emoji)! : highlight).range(start + 2 + lead, end - 2));
      if (!editing) out.push(hide.range(end - 2, end));
    }

    // Footnotes, drawn as superscript numbers off the lines being edited.
    if (text.includes("[^") || text.includes("^[")) {
      const notes = footnotes(state.doc);
      for (let n = top; n <= bottom; n++) {
        const line = state.doc.line(n);
        if (active.has(n) || inCode(state, line.from)) continue;
        const def = FOOTNOTE_DEF.exec(line.text);
        if (def) {
          out.push(footnoteDef.range(line.from));
          const num = notes.numbers.get(def[1]!);
          const labelEnd = line.from + def[0].length - def[2]!.length;
          out.push(
            Decoration.replace({
              widget: new FootnoteLabelWidget(`${num ?? def[1]}.`),
            }).range(line.from, labelEnd),
          );
          continue;
        }
        for (const m of line.text.matchAll(FOOTNOTE_REF)) {
          const at = line.from + m.index;
          if (inCode(state, at)) continue;
          const label = m[1];
          const num = label !== undefined ? notes.numbers.get(label) : notes.inline.get(at);
          if (num === undefined) continue;
          const tip = label !== undefined ? (notes.text.get(label) ?? "") : m[2]!;
          const target = label !== undefined ? (notes.defAt.get(label) ?? null) : null;
          out.push(
            Decoration.replace({ widget: new FootnoteRefWidget(num, tip, target) }).range(
              at,
              at + m[0].length,
            ),
          );
        }
      }
    }
    for (const m of text.matchAll(/%%[\s\S]*?%%/g)) {
      const start = from + m.index;
      if (inCode(state, start)) continue;
      out.push(comment.range(start, start + m[0].length));
    }
  }
  return Decoration.set(out, true);
}

/**
 * A callout as Obsidian draws it: a tinted box with the type's icon and a coloured title,
 * then the inside. Off the title line, `[!type]±` gives way to the icon (and the type's
 * name, if there's no title). Folding is in toggles.ts.
 */
function drawCallout(
  state: EditorState,
  { first, last, head }: CalloutBlock,
  /** The visible lines of it. */
  top: number,
  bottom: number,
  active: Set<number>,
  out: Range<Decoration>[],
) {
  const kind = calloutKind(head[1]!);
  for (let n = top; n <= bottom; n++) {
    const cls = [n === first ? "cm-callout-title" : n === first + 1 ? "cm-callout-body-first" : ""];
    if (n === last) cls.push("cm-callout-last");
    out.push(calloutLine(kind, ...cls.filter(Boolean)).range(state.doc.line(n).from));
  }
  if (top > first) return;
  const title = state.doc.line(first);
  const start = title.from + title.text.indexOf("[");
  if (active.has(first)) {
    out.push(calloutType.range(start, title.from + title.text.indexOf("]") + 1));
    return;
  }
  const end = title.from + head[0].length;
  const name = head[1]!;
  const label = end < title.to ? "" : name[0]!.toUpperCase() + name.slice(1).toLowerCase();
  out.push(Decoration.replace({ widget: new CalloutIconWidget(kind, label) }).range(start, end));
}

export const obsidianSyntax = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildObsidian(view.state, view.visibleRanges, view.hasFocus);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged)
        this.decorations = buildObsidian(u.state, u.view.visibleRanges, u.view.hasFocus);
    }
  },
  { decorations: (p) => p.decorations },
);
