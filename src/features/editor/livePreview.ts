import { nextOccurrence, setTaskDone } from "../../lib/tasks";
import { ensureSyntaxTree, LanguageDescription, syntaxTree } from "@codemirror/language";
import { codeColor, codeColorClass } from "./codeColors";
import { languages } from "@codemirror/language-data";
import { Copy } from "lucide-react";
import type { EditorState, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { mathRanges } from "./math";
import { VERBATIM } from "./listAutoformat";
import { taggedCode } from "./inlineCodeLanguage";
import { isMermaidInfo } from "../diagrams/mermaidInfo";
import { isHeatmapInfo } from "../comprehension/heatmapBlock";
import { useAppStore } from "../../app/store";
import { lucideSvg } from "./lucideSvg";
import { codePlace } from "./currentLine";
import { textSelections } from "./blockSelectionState";

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

// Obsidian-style live preview: Markdown syntax marks are hidden on lines that don't
// hold the cursor/selection, and the text is styled as rendered Markdown. Everything is
// derived from the Lezer Markdown syntax tree, only for the requested (visible) ranges.

const copyFeedbackTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** The language and copy action in the block's top-right corner. */
class CodeBlockHeader extends WidgetType {
  constructor(
    readonly label: string,
    readonly code: string,
    /** Where the caret is in the code ("Ln 3, Col 5"), while it is in the block (T-299). */
    readonly place = "",
  ) {
    super();
  }
  eq(other: CodeBlockHeader) {
    return other.label === this.label && other.code === this.code && other.place === this.place;
  }
  toDOM() {
    const header = document.createElement("span");
    header.className = "cm-lp-code-header";
    if (this.place) {
      const place = document.createElement("span");
      place.className = "cm-lp-code-place";
      place.title = "Cursor position in this code (line, column)";
      place.textContent = this.place;
      header.append(place);
    }
    if (this.label) {
      const label = document.createElement("span");
      label.textContent = this.label;
      header.append(label);
    }
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "cm-lp-code-copy";
    copy.title = "Copy code";
    copy.setAttribute("aria-label", "Copy code");
    copy.append(lucideSvg(Copy, 14));
    const feedback = document.createElement("span");
    feedback.className = "cm-lp-code-copied";
    feedback.setAttribute("role", "status");
    copy.addEventListener("mousedown", (event) => event.preventDefault());
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(this.code);
        if (!header.isConnected) return;
        feedback.textContent = "Copied";
        clearTimeout(copyFeedbackTimers.get(header));
        copyFeedbackTimers.set(
          header,
          setTimeout(() => {
            feedback.textContent = "";
            copyFeedbackTimers.delete(header);
          }, 1500),
        );
      } catch {
        useAppStore.getState().setError("Couldn't copy the code to the clipboard.");
      }
    });
    header.append(copy, feedback);
    return header;
  }
  destroy(dom: HTMLElement) {
    clearTimeout(copyFeedbackTimers.get(dom));
    copyFeedbackTimers.delete(dom);
  }
}

/** `python`, `PY` or `js` → the language's name ("Python", "JavaScript"); else as typed. */
export function codeLanguageLabel(info: string): string {
  const name = info.trim().split(/\s/)[0] ?? "";
  if (!name) return "";
  const lower = name.toLowerCase();
  const found =
    LanguageDescription.matchLanguageName(languages, lower, true) ??
    LanguageDescription.matchFilename(languages, `code.${lower}`);
  return found?.name ?? name;
}

/** The width of one indent level in a code block's lines: a tab, or its smallest indent. */
function indentUnit(lines: string[]): string {
  let unit = 0;
  for (const text of lines) {
    const m = /^( +)\S/.exec(text);
    if (m && (unit === 0 || m[1]!.length < unit)) unit = m[1]!.length;
  }
  return " ".repeat(Math.max(2, Math.min(unit || 4, 8)));
}

const indentGuide = Decoration.mark({ class: "cm-code-indent" });

/** A bullet's `- `: a fixed-width box with the dot drawn by CSS, so text lines up. */
class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = "cm-lp-bullet";
    // A press on the dot puts the cursor at the start of the item's text (T-349).
    span.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(span));
      const marker = /^[\s>]*[-*+][ \t]*/.exec(line.text)?.[0].length ?? 0;
      view.dispatch({ selection: { anchor: line.from + marker }, userEvent: "select.pointer" });
      view.focus();
    });
    return span;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const hr = document.createElement("span");
    hr.className = "cm-lp-hr";
    return hr;
  }
  // A click puts the cursor on the rule's line, like any other (T-349).
  ignoreEvent() {
    return false;
  }
}

export class CheckboxWidget extends WidgetType {
  /** `markerFrom` is the position of the `[` in `[ ]` / `[x]`. */
  constructor(
    readonly checked: boolean,
    readonly markerFrom: number,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.markerFrom === this.markerFrom;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-lp-task";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Completed task" : "Task");
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      toggleTask(view, this.markerFrom);
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/**
 * Flip `[ ]` <-> `[x]` for the task marker starting at `markerFrom`. Ticking a recurring (🔁)
 * task also stamps ✅ today and puts its next occurrence on the line above (Obsidian Tasks).
 */
export function toggleTask(view: EditorView, markerFrom: number, today = todayIso()) {
  const inner = view.state.sliceDoc(markerFrom + 1, markerFrom + 2);
  const next = inner === " " ? "x" : " ";
  const line = view.state.doc.lineAt(markerFrom);
  const following = next === "x" ? nextOccurrence(line.text, today) : null;
  if (following) {
    const done = setTaskDone(line.text, true, today);
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: `${following}\n${done}` },
    });
    return;
  }
  view.dispatch({ changes: { from: markerFrom + 1, to: markerFrom + 2, insert: next } });
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const hide = Decoration.replace({});
const bullet = Decoration.replace({ widget: new BulletWidget() });
const rule = Decoration.replace({ widget: new RuleWidget() });
const mark = (cls: string) => Decoration.mark({ class: cls });
const line = (cls: string) => Decoration.line({ class: cls });

const MARKS = {
  StrongEmphasis: mark("cm-lp-strong"),
  Emphasis: mark("cm-lp-em"),
  Strikethrough: mark("cm-lp-strike"),
  InlineCode: mark("cm-lp-code"),
} as const;
const linkMark = mark("cm-lp-link");

/** Line numbers (1-based) touched by any selection range. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>();
  for (const r of textSelections(state)) {
    const first = state.doc.lineAt(r.from).number;
    const last = state.doc.lineAt(r.to).number;
    for (let n = first; n <= last; n++) lines.add(n);
  }
  return lines;
}

/** Extend a hidden mark over one following space, e.g. `# ` or `> `. */
function withSpace(state: EditorState, to: number): number {
  return state.sliceDoc(to, to + 1) === " " ? to + 1 : to;
}

/**
 * Build live-preview decorations for `ranges` (default: the whole document).
 * Pure over the EditorState, so it can be unit-tested without a view.
 */
export function buildDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[] = [{ from: 0, to: state.doc.length }],
  /** Raw Markdown is shown on the cursor's lines only while the editor has focus. */
  focused = true,
): DecorationSet {
  const tree =
    ensureSyntaxTree(state, Math.max(...ranges.map((r) => r.to), 0), 200) ?? syntaxTree(state);
  const active = focused ? activeLines(state) : new Set<number>();
  const isActive = (pos: number) => active.has(state.doc.lineAt(pos).number);
  const out: Range<Decoration>[] = [];
  const lineClass = (pos: number, cls: string) =>
    out.push(line(cls).range(state.doc.lineAt(pos).from));
  const hideRange = (from: number, to: number) => {
    if (to > from && !isActive(from)) out.push(hide.range(from, to));
  };
  /** A selection on `from..to` (inclusive): a list marker shows raw only then. */
  const touched = (from: number, to: number) =>
    focused && textSelections(state).some((r) => r.from <= to && r.to >= from);
  // A `-` in an equation is a minus sign, shown as typed while the equation is edited.
  const maths = mathRanges(state);
  const inMath = (pos: number) => maths.some((m) => pos > m.from && pos < m.to);
  // `Java`code`` spans draw themselves (inlineCodeLanguage.ts), backticks included.
  const tagged = taggedCode(state, ranges);
  // Skipped: what lies inside one, and a code span its closing backtick would open.
  const inTagged = (node: SyntaxNode) =>
    tagged.some(
      (t) =>
        node.from >= t.from &&
        (node.to <= t.to || (node.from === t.to - 1 && node.name === "InlineCode")),
    );

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter(ref) {
        const node = ref.node;
        const name = node.name;
        if (tagged.length && inTagged(node)) return false;

        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) {
          lineClass(node.from, `cm-lp-h cm-lp-h${heading[1]}`);
          return;
        }
        if (name in MARKS && node.to > node.from) {
          out.push(MARKS[name as keyof typeof MARKS].range(node.from, node.to));
        }

        switch (name) {
          case "HeaderMark":
            // Only the leading #'s (a closing "###" sequence is left visible).
            if (node.parent?.name.startsWith("ATXHeading") && node.from === node.parent.from) {
              hideRange(node.from, withSpace(state, node.to));
            }
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
            hideRange(node.from, node.to);
            break;
          case "CodeMark":
            // Inline code backticks only; fenced-code fences are styled as lines instead.
            if (node.parent?.name === "InlineCode") hideRange(node.from, node.to);
            break;
          case "Link":
            // Only inline links `[text](url)`. Bare `[text]` (e.g. inside `[[wikilinks]]`)
            // is left alone; wikilinks get their own handling in Phase 1.
            if (node.getChild("URL")) {
              out.push(linkMark.range(node.from, node.to));
              hideLinkSyntax(node, hideRange);
            }
            return false;
          case "Blockquote":
            for (let pos = node.from; pos <= node.to;) {
              const l = state.doc.lineAt(pos);
              lineClass(l.from, "cm-lp-quote");
              pos = l.to + 1;
            }
            break;
          case "QuoteMark":
            hideRange(node.from, withSpace(state, node.to));
            break;
          case "ListMark": {
            if (inMath(node.from) || node.parent?.name !== "ListItem") break;
            const ordered = node.parent.parent?.name === "OrderedList";
            const task = hasTask(node.parent);
            const markTo = withSpace(state, node.to);
            listLayout(state, node, task ? "task" : ordered ? node.to - node.from : "bullet", out);
            // A task's marker is its checkbox (taskDecoration), numbered or not.
            if (task) break;
            if (ordered) out.push(orderedMark(node.to - node.from).range(node.from, markTo));
            else if (touched(node.from, node.to)) out.push(listMark.range(node.from, markTo));
            else out.push(bullet.range(node.from, markTo));
            break;
          }
          case "Task":
            taskDecoration(state, node, isActive, out);
            break;
          case "HorizontalRule":
            if (!isActive(node.from)) out.push(rule.range(node.from, node.to));
            break;
          case "FencedCode": {
            const first = state.doc.lineAt(node.from).number;
            const last = state.doc.lineAt(node.to).number;
            const info = node.getChild("CodeInfo");
            const language = info ? state.sliceDoc(info.from, info.to) : "";
            const closed = node.getChildren("CodeMark").length > 1;
            // The fences show as typed while a selection is in the block; else the block is
            // a box with a header in the corner. Mermaid blocks draw as diagrams, and
            // ```heatmap blocks as comprehension heatmaps (comprehension/heatmapBlock.ts).
            const diagram = isMermaidInfo(language) || isHeatmapInfo(language);
            const inBlock = touched(node.from, node.to);
            const editing = inBlock || diagram;
            // ```green: the code in that colour, with no language label (codeColors.ts).
            const tint = codeColor(language);
            const body: { from: number; text: string }[] = [];
            for (let n = first; n <= last; n++) {
              const l = state.doc.line(n);
              const fence = n === first || (n === last && closed);
              const cls = ["cm-lp-codeblock"];
              if (n === first) cls.push("cm-lp-code-first");
              if (n === last) cls.push("cm-lp-code-last");
              if (fence) cls.push(editing ? "cm-lp-fence" : "cm-lp-fence cm-lp-fence-hidden");
              if (tint && !fence) cls.push(codeColorClass(tint));
              out.push(line(cls.join(" ")).range(l.from));
              if (!fence) body.push({ from: l.from, text: l.text });
            }
            if (!diagram || inBlock) {
              const open = state.doc.line(first);
              const label = editing || tint ? "" : codeLanguageLabel(language);
              // The parser separates code text from fences and surrounding Markdown.
              const code = node
                .getChildren("CodeText")
                .map((part) => state.sliceDoc(part.from, part.to))
                .join("");
              const caret = state.selection.main;
              const where = focused && inBlock && caret.empty ? codePlace(state, caret.head) : null;
              const widget = new CodeBlockHeader(
                label,
                code,
                where ? `Ln ${where.line}, Col ${where.col}` : "",
              );
              out.push(
                editing
                  ? // After the cursor's place at the line's end (T-302): the header is drawn
                    // in the corner, so a widget before that place drew the cursor there too.
                    Decoration.widget({ widget, side: 1 }).range(open.to)
                  : Decoration.replace({ widget }).range(open.from, open.to),
              );
            }
            if (!editing && closed) {
              const end = state.doc.line(last);
              if (end.to > end.from) out.push(hide.range(end.from, end.to));
            }
            // Indent guides: a thin line at each indent level of the code.
            const unit = indentUnit(body.map((b) => b.text));
            for (const { from: lineFrom, text } of body) {
              for (let i = 0; i < text.length;) {
                const step = text[i] === "\t" ? 1 : text.startsWith(unit, i) ? unit.length : 0;
                if (!step || !/\S/.test(text.slice(i + step))) break;
                out.push(indentGuide.range(lineFrom + i, lineFrom + i + step));
                i += step;
              }
            }
            return false;
          }
        }
        return undefined;
      },
    });
  }
  // A bullet just started (`- ` with nothing after it yet) is still paragraph text to the
  // parser when it follows a paragraph; show it as a bullet anyway while it's typed.
  for (const n of active) {
    const l = state.doc.line(n);
    const m = /^(\s*)[-*+] $/.exec(l.text);
    if (!m) continue;
    const at = l.from + m[1]!.length;
    if (!ranges.some((r) => at >= r.from && at <= r.to) || touched(at, at + 1) || inMath(at))
      continue;
    let plain = true;
    for (let node: SyntaxNode | null = tree.resolveInner(at, 1); node; node = node.parent) {
      if (node.name === "ListMark" || VERBATIM.test(node.name)) plain = false;
    }
    if (plain) out.push(bullet.range(at, at + 2));
  }
  return Decoration.set(out, true);
}

function hasTask(listItem: SyntaxNode): boolean {
  return listItem.getChild("Task") !== null;
}

/** Raw `- ` (while edited) in the same fixed-width box as the bullet, so text stays put. */
const listMark = mark("cm-lp-listmark");
const indentMark = mark("cm-lp-indent");
/** `1. `: its digits in a box as wide as the number, the text after it lined up. */
const orderedMark = (length: number) =>
  Decoration.mark({
    class: "cm-lp-ol",
    attributes: { style: `--li-marker: ${orderedWidth(length)}` },
  });
const orderedWidth = (length: number) =>
  `calc(var(--list-marker-pad) + ${length - 1}ch + var(--list-ol-suffix))`;

/**
 * Lay a list item's line out like Obsidian: each indent level a fixed-width step with an
 * indent guide, the marker a fixed width, and wrapped lines hanging under the text.
 * `marker` is the kind of marker, or an ordered marker's length (`12.` is 3).
 */
function listLayout(
  state: EditorState,
  itemMark: SyntaxNode,
  marker: "bullet" | "task" | number,
  out: Range<Decoration>[],
) {
  const line = state.doc.lineAt(itemMark.from);
  // Inside a quote or callout the line keeps its own layout.
  if (!/^[ \t]*$/.test(state.sliceDoc(line.from, itemMark.from))) return;
  // The indent levels run between the markers of the items this one is nested in.
  const stops = [itemMark.from - line.from];
  for (let item = itemMark.parent?.parent?.parent; item?.name === "ListItem";) {
    const m = item.getChild("ListMark");
    if (!m) break;
    const col = m.from - state.doc.lineAt(m.from).from;
    if (col >= stops[0]!) break;
    stops.unshift(col);
    item = item.parent?.parent;
  }
  for (let i = 0; i + 1 < stops.length; i++)
    out.push(indentMark.range(line.from + stops[i]!, line.from + stops[i + 1]!));
  const width =
    marker === "bullet"
      ? "var(--list-bullet-width)"
      : marker === "task"
        ? "var(--list-task-width)"
        : orderedWidth(marker);
  out.push(
    Decoration.line({
      class: "cm-lp-li",
      attributes: { style: `--li-depth: ${stops.length - 1}; --li-marker: ${width}` },
    }).range(line.from),
  );
}

/** `[text](url)` shows only `text`: hide `[`, and everything from `]` to the end. */
function hideLinkSyntax(link: SyntaxNode, hideRange: (from: number, to: number) => void) {
  const marks = link.getChildren("LinkMark");
  if (marks.length < 2) return;
  const open = marks[0]!;
  const close = marks[1]!;
  hideRange(open.from, open.to);
  hideRange(close.from, link.to);
}

function taskDecoration(
  state: EditorState,
  task: SyntaxNode,
  isActive: (pos: number) => boolean,
  out: Range<Decoration>[],
) {
  const marker = task.getChild("TaskMarker");
  if (!marker) return;
  const checked = /x/i.test(state.sliceDoc(marker.from, marker.to));
  const textFrom = withSpace(state, marker.to);
  if (checked && task.to > textFrom) out.push(mark("cm-lp-done").range(textFrom, task.to));
  if (isActive(marker.from)) return;
  // Replace "- [ ]" (list mark through task marker) with a checkbox.
  const listMark = task.parent?.getChild("ListMark");
  const from = listMark ? listMark.from : marker.from;
  out.push(
    Decoration.replace({ widget: new CheckboxWidget(checked, marker.from) }).range(
      from,
      withSpace(state, marker.to),
    ),
  );
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildDecorations(view.state, view.visibleRanges, view.hasFocus);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.focusChanged ||
        u.selectionSet ||
        u.viewportChanged ||
        syntaxTree(u.state) !== syntaxTree(u.startState)
      ) {
        this.decorations = buildDecorations(u.state, u.view.visibleRanges, u.view.hasFocus);
      }
    }
  },
  { decorations: (v) => v.decorations },
);
