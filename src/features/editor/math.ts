import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { maskCode } from "../../lib/markdown";
import { textSelections } from "./blockSelectionState";

// `$…$` and `$$…$$` math, rendered with KaTeX when the cursor is elsewhere (like Obsidian's
// live preview). `$$…$$` on a line of its own is display math; inside a sentence it's
// inline, as is `$…$`. Typing `$$` adds the closing `$$`. KaTeX and its fonts load on
// first use.

type Katex = typeof import("katex").default;
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  if (katex) return Promise.resolve(katex);
  loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([m]) => (katex = m.default),
  );
  return loading;
}

class MathWidget extends WidgetType {
  constructor(
    readonly tex: string,
    readonly display: boolean,
    /** Length of the opening delimiter: 1 for `$`, 2 for `$$`. */
    readonly delim: 1 | 2 = 2,
  ) {
    super();
  }

  eq(other: MathWidget) {
    return other.tex === this.tex && other.display === this.display && other.delim === this.delim;
  }

  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = this.display ? "cm-math cm-math-display" : "cm-math";
    el.setAttribute("role", "math");
    el.setAttribute("aria-label", this.tex);
    el.title = "Click to edit the math";
    const render = (k: Katex) => {
      try {
        // Invalid TeX shows its source in KaTeX's error colour, with the message as a tooltip.
        k.render(this.tex, el, {
          displayMode: this.display,
          throwOnError: false,
          output: "htmlAndMathml",
        });
      } catch (e) {
        el.textContent = this.tex;
        el.classList.add("cm-math-error");
        el.title = e instanceof Error ? e.message : String(e);
      }
      view.requestMeasure();
    };
    if (katex) render(katex);
    else {
      el.textContent = this.tex;
      void loadKatex().then(render, () => el.classList.add("cm-math-error"));
    }
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(el);
      view.dispatch({
        selection: { anchor: Math.min(pos + this.delim, view.state.doc.length) },
      });
      view.focus();
    });
    return el;
  }

  ignoreEvent() {
    return false;
  }
}

const CODE_NODES = new Set(["InlineCode", "FencedCode", "CodeBlock", "CodeText", "Frontmatter"]);

type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

export function inCode(state: EditorState, pos: number): boolean {
  for (let n: Node | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (CODE_NODES.has(n.name)) return true;
  }
  return false;
}

export interface MathMatch {
  /** The source, delimiters included. */
  from: number;
  to: number;
  tex: string;
  /** `$$…$$` (2) or `$…$` (1). */
  delim: 1 | 2;
}

const SPACE = /\s/;
const DIGIT = /\d/;

/**
 * Where the `$…$` opened by the `$` before `start` closes, or -1. Pandoc's rules (which
 * Obsidian follows): no space after the opening `$`, none before the closing one, and the
 * closing `$` isn't followed by a digit, so `$5 and $10` stays text. The first unescaped
 * `$` decides; the span stays on one line.
 */
export function closeInline(masked: string, start: number): number {
  const first = masked[start];
  if (first === undefined || first === "$" || SPACE.test(first)) return -1;
  for (let j = start; j < masked.length; j++) {
    const c = masked[j]!;
    if (c === "\n") return -1;
    if (c === "\\") j++;
    else if (c === "$") {
      if (SPACE.test(masked[j - 1]!) || DIGIT.test(masked[j + 1] ?? "")) return -1;
      return j;
    }
  }
  return -1;
}

/**
 * `$$…$$` and `$…$` spans in `text` (non-empty, not escaped with `\`). Code is blanked
 * out first (`masked` is `text` with code replaced by spaces; fenced and inline code by
 * default), so a `$` inside code can't pair with a real one outside it.
 */
export function findMath(text: string, masked = maskCode(text)): MathMatch[] {
  const out: MathMatch[] = [];
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === "\\") {
      i++; // `\$` is a literal dollar
      continue;
    }
    if (c !== "$") continue;
    if (masked[i + 1] === "$") {
      // The next unescaped `$$`, on any line. An empty `$$$$` is a pair of its own (and
      // skipped), so its closing `$$` can't open a span that swallows the next equation.
      let close = -1;
      for (let j = i + 2; j < masked.length - 1; j++) {
        if (masked[j] === "\\") j++;
        else if (masked[j] === "$" && masked[j + 1] === "$") {
          close = j;
          break;
        }
      }
      if (close < 0) {
        i++; // an unclosed `$$` isn't math
        continue;
      }
      const tex = text.slice(i + 2, close).trim();
      if (tex) out.push({ from: i, to: close + 2, tex, delim: 2 });
      i = close + 1;
      continue;
    }
    const close = closeInline(masked, i + 1);
    if (close < 0) continue;
    out.push({ from: i, to: close + 1, tex: text.slice(i + 1, close), delim: 1 });
    i = close;
  }
  return out;
}

interface MathSpan {
  /** The `$$…$$` or `$…$` source. */
  from: number;
  to: number;
  tex: string;
  display: boolean;
  delim: 1 | 2;
  /** What the widget replaces: whole lines for display math, the span for inline. */
  rFrom: number;
  rTo: number;
}

/**
 * The document up to `end` with code blanked out: every code node the parser knows
 * (indented code too), on top of fenced and inline code anywhere (covering any part not
 * parsed yet). Offsets are unchanged.
 */
function withoutCode(state: EditorState, end = state.doc.length): string {
  const chars = maskCode(state.sliceDoc(0, end)).split("");
  syntaxTree(state).iterate({
    to: end,
    enter: (n) => {
      if (!CODE_NODES.has(n.name)) return;
      for (let i = n.from; i < Math.min(n.to, end); i++) if (chars[i] !== "\n") chars[i] = " ";
      return false;
    },
  });
  return chars.join("");
}

/** Renderable math spans (outside code). Scans the document, so only on edits. */
function mathSpans(state: EditorState): MathSpan[] {
  const text = state.doc.toString();
  if (!text.includes("$")) return [];
  const out: MathSpan[] = [];
  for (const { from, to, tex, delim } of findMath(text, withoutCode(state))) {
    if (inCode(state, from)) continue;
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to);
    const ownLines =
      delim === 2 &&
      state.sliceDoc(first.from, from).trim() === "" &&
      state.sliceDoc(to, last.to).trim() === "";
    if (ownLines)
      out.push({ from, to, tex, display: true, delim, rFrom: first.from, rTo: last.to });
    else if (first.number === last.number)
      out.push({ from, to, tex, display: false, delim, rFrom: from, rTo: to });
  }
  return out;
}

interface MathState {
  spans: MathSpan[];
  /** Which spans the selection touches (shown as source), e.g. "0,3". */
  editing: string;
  deco: DecorationSet;
}

function decorate(spans: MathSpan[], state: EditorState): MathState {
  const sel = textSelections(state)[0];
  const shown: Range<Decoration>[] = [];
  const editing: number[] = [];
  spans.forEach((s, i) => {
    if (sel && sel.from <= s.to && sel.to >= s.from) {
      editing.push(i); // being edited: show the source
      return;
    }
    const widget = new MathWidget(s.tex, s.display, s.delim);
    shown.push(
      Decoration.replace(s.display ? { widget, block: true } : { widget }).range(s.rFrom, s.rTo),
    );
  });
  return { spans, editing: editing.join(","), deco: Decoration.set(shown, true) };
}

const mathField = StateField.define<MathState>({
  create: (state) => decorate(mathSpans(state), state),
  update(value, tr) {
    // Rescan only when the text or its parse changed; a cursor move just re-checks which
    // spans it touches, and keeps the decorations if that didn't change.
    if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
      return decorate(mathSpans(tr.state), tr.state);
    }
    if (!tr.selection) return value;
    const next = decorate(value.spans, tr.state);
    return next.editing === value.editing ? value : next;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** The document's `$$…$$` and `$…$` spans, as last scanned (none without the math extension). */
export function mathRanges(state: EditorState): readonly { from: number; to: number }[] {
  return state.field(mathField, false)?.spans ?? [];
}

/**
 * Whether `pos` is inside math: an odd number of `$$` before it (so an equation still
 * being typed counts), or inside a `$…$` span on its line. Code is masked the same way as
 * for rendering.
 */
export function insideMath(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  const masked = withoutCode(state, line.to);
  if ((masked.slice(0, pos).match(/(?<!\\)\$\$/g)?.length ?? 0) % 2 === 1) return true;
  const lineMasked = masked.slice(line.from);
  if (!lineMasked.includes("$")) return false;
  return findMath(line.text, lineMasked).some(
    (m) => m.delim === 1 && pos > line.from + m.from && pos < line.from + m.to,
  );
}

/**
 * Typing the second `$` of `$$` adds the closing `$$` with the cursor between. Inside
 * math, typing a `$` just before its closing `$` steps over it instead, so typing the
 * closing `$$` by hand doesn't leave an extra one. (Before an equation, `$` is typed.)
 */
const closeMath = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== "$" || from !== to) return false;
  const { state } = view;
  if (inCode(state, from)) return false;
  const next2 = state.sliceDoc(to, to + 2);
  const closing =
    next2 === "$$" || (next2.startsWith("$") && state.sliceDoc(from - 1, from) === "$");
  const stepOver = closing && insideMath(state, from);
  if (stepOver) {
    view.dispatch({ selection: { anchor: to + 1 } });
    return true;
  }
  // Only after a single, unescaped `$` (`\$$` is a literal dollar and a `$`).
  const before = state.sliceDoc(from - 2, from - 1);
  if (state.sliceDoc(from - 1, from) !== "$" || before === "$" || before === "\\") return false;
  if (next2 === "$$") return false;
  view.dispatch({ changes: { from, insert: "$$$" }, selection: { anchor: from + 1 } });
  return true;
});

export const math = [mathField, closeMath];
