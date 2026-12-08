import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { type Decoration, EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { buildDecorations, CheckboxWidget, codeLanguageLabel, toggleTask } from "./livePreview";

interface Found {
  text: string;
  kind: "hide" | "widget" | "mark" | "line";
  cls?: string;
  /** Inline style a line or mark sets (list layout). */
  style?: string;
}

/** Build a state with the cursor on `cursorLine` (1-based) and list its decorations. */
function decorate(doc: string, cursorLine = 1): Found[] {
  let state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage })] });
  state = state.update({
    selection: EditorSelection.cursor(state.doc.line(cursorLine).from),
  }).state;
  const found: Found[] = [];
  buildDecorations(state).between(0, state.doc.length, (from, to, deco: Decoration) => {
    const spec = deco.spec as {
      class?: string;
      widget?: unknown;
      attributes?: { style?: string };
    };
    const text = state.sliceDoc(from, to);
    const style = spec.attributes?.style ? { style: spec.attributes.style } : {};
    if (from === to && spec.class)
      found.push({ text: "", kind: "line", cls: spec.class, ...style });
    else if (spec.widget) found.push({ text, kind: "widget", cls: spec.widget.constructor.name });
    else if (spec.class) found.push({ text, kind: "mark", cls: spec.class, ...style });
    else found.push({ text, kind: "hide" });
  });
  return found;
}

const hidden = (f: Found[]) => f.filter((d) => d.kind === "hide").map((d) => d.text);

describe("live preview decorations", () => {
  it("hides heading marks on inactive lines only, but always styles headings", () => {
    const doc = "intro\n## Title";
    expect(hidden(decorate(doc, 1))).toEqual(["## "]);
    expect(hidden(decorate(doc, 2))).toEqual([]);
    for (const line of [1, 2]) {
      expect(decorate(doc, line)).toContainEqual({
        text: "",
        kind: "line",
        cls: "cm-lp-h cm-lp-h2",
      });
    }
  });

  it("hides emphasis, strikethrough and inline-code marks and styles the content", () => {
    const f = decorate("x\n**bold** *it* ~~no~~ `code`", 1);
    expect(hidden(f)).toEqual(["**", "**", "*", "*", "~~", "~~", "`", "`"]);
    expect(f).toContainEqual({ text: "**bold**", kind: "mark", cls: "cm-lp-strong" });
    expect(f).toContainEqual({ text: "`code`", kind: "mark", cls: "cm-lp-code" });
    expect(hidden(decorate("x\n**bold**", 2))).toEqual([]);
  });

  it("shows only the text of links", () => {
    const f = decorate("x\nsee [AXIS](https://axis.app) now", 1);
    expect(hidden(f)).toEqual(["[", "](https://axis.app)"]);
    expect(f).toContainEqual({ text: "[AXIS](https://axis.app)", kind: "mark", cls: "cm-lp-link" });
  });

  it("leaves bracketed text that is not an inline link untouched", () => {
    const f = decorate("x\nsee [[Links]] and [ref]", 1);
    expect(hidden(f)).toEqual([]);
    expect(f.filter((d) => d.cls === "cm-lp-link")).toEqual([]);
  });

  it("renders bullets, rules and tasks as widgets away from the cursor", () => {
    const doc = "x\n- item\n- [ ] todo\n- [x] done\n\n---";
    const f = decorate(doc, 1);
    const widgets = f.filter((d) => d.kind === "widget");
    expect(widgets).toEqual([
      { text: "- ", kind: "widget", cls: "BulletWidget" },
      { text: "- [ ] ", kind: "widget", cls: "CheckboxWidget" },
      { text: "- [x] ", kind: "widget", cls: "CheckboxWidget" },
      { text: "---", kind: "widget", cls: "RuleWidget" },
    ]);
    expect(f).toContainEqual({ text: "done", kind: "mark", cls: "cm-lp-done" });
    // On the task's own line the raw Markdown stays visible.
    expect(decorate(doc, 3).filter((d) => d.cls === "CheckboxWidget")).toHaveLength(1);
  });

  it("lays list lines out like Obsidian: indent steps, a fixed-width marker, a hanging indent", () => {
    const doc = "x\n- one\n\t- two\n\t\t- three\n\n1. first\n   10. tenth\n\n- [ ] task";
    const f = decorate(doc, 1);
    const lines = f.filter((d) => d.cls === "cm-lp-li").map((d) => d.style);
    expect(lines).toEqual([
      "--li-depth: 0; --li-marker: var(--list-bullet-width)",
      "--li-depth: 1; --li-marker: var(--list-bullet-width)",
      "--li-depth: 2; --li-marker: var(--list-bullet-width)",
      "--li-depth: 0; --li-marker: calc(var(--list-marker-pad) + 1ch + var(--list-ol-suffix))",
      "--li-depth: 1; --li-marker: calc(var(--list-marker-pad) + 2ch + var(--list-ol-suffix))",
      "--li-depth: 0; --li-marker: var(--list-task-width)",
    ]);
    // One indent step per level, each running from the parent's marker to the child's.
    expect(f.filter((d) => d.cls === "cm-lp-indent").map((d) => d.text)).toEqual([
      "\t",
      "\t",
      "\t",
      "   ",
    ]);
    // Numbers stay as typed, in a box as wide as the number.
    expect(f.filter((d) => d.cls === "cm-lp-ol").map((d) => d.text)).toEqual(["1. ", "10. "]);
  });

  it("keeps a bullet being edited in the bullet's box, and leaves quoted lists alone", () => {
    const editing = decorate("x\n- one", 2);
    expect(editing).toContainEqual({ text: "- ", kind: "mark", cls: "cm-lp-listmark" });
    expect(editing.filter((d) => d.cls === "BulletWidget")).toEqual([]);
    const quoted = decorate("x\n> - one\n>   - two", 1);
    expect(quoted.filter((d) => d.cls === "cm-lp-li" || d.cls === "cm-lp-indent")).toEqual([]);
    expect(quoted.filter((d) => d.cls === "BulletWidget")).toHaveLength(2);
  });

  it("tracks checkbox state and position", () => {
    const a = new CheckboxWidget(true, 4);
    expect(a.eq(new CheckboxWidget(true, 4))).toBe(true);
    expect(a.eq(new CheckboxWidget(false, 4))).toBe(false);
  });

  it("draws fenced code as a box with its language, and shows the fences while editing", () => {
    const doc = "x\n```js\nlet a = 1;\n```";
    const away = decorate(doc, 1);
    expect(away.filter((d) => d.kind === "line").map((d) => d.cls)).toEqual([
      "cm-lp-codeblock cm-lp-code-first cm-lp-fence cm-lp-fence-hidden",
      "cm-lp-codeblock",
      "cm-lp-codeblock cm-lp-code-last cm-lp-fence cm-lp-fence-hidden",
    ]);
    // The opening fence becomes the language and copy header; the closing one is hidden.
    expect(away).toContainEqual({ text: "```js", kind: "widget", cls: "CodeBlockHeader" });
    expect(hidden(away)).toEqual(["```"]);
    // With the cursor in the block, its fences are back as typed.
    const editing = decorate(doc, 3);
    expect(editing.filter((d) => d.kind === "line").map((d) => d.cls)).toEqual([
      "cm-lp-codeblock cm-lp-code-first cm-lp-fence",
      "cm-lp-codeblock",
      "cm-lp-codeblock cm-lp-code-last cm-lp-fence",
    ]);
    expect(editing.filter((d) => d.kind === "widget" || d.kind === "hide")).toEqual([
      { text: "", kind: "widget", cls: "CodeBlockHeader" },
    ]);
  });

  it("colors a ```green block's code lines, with no language label", () => {
    const doc = "x\n```green\nDog dog2 = new Dog();\ndog2.sit();\n```";
    const away = decorate(doc, 1);
    expect(away.filter((d) => d.kind === "line").map((d) => d.cls)).toEqual([
      "cm-lp-codeblock cm-lp-code-first cm-lp-fence cm-lp-fence-hidden",
      "cm-lp-codeblock cm-tint-green",
      "cm-lp-codeblock cm-tint-green",
      "cm-lp-codeblock cm-lp-code-last cm-lp-fence cm-lp-fence-hidden",
    ]);
    expect(away).toContainEqual({ text: "```green", kind: "widget", cls: "CodeBlockHeader" });
    // While editing, the fences show as typed and the code stays coloured.
    const editing = decorate(doc, 3);
    expect(editing.filter((d) => d.kind === "line").map((d) => d.cls)[1]).toBe(
      "cm-lp-codeblock cm-tint-green",
    );
  });

  it("names code languages like Obsidian, and leaves mermaid blocks to the diagrams", () => {
    expect(codeLanguageLabel("python")).toBe("Python");
    expect(codeLanguageLabel("PY")).toBe("Python");
    expect(codeLanguageLabel("js title")).toBe("JavaScript");
    expect(codeLanguageLabel("mylang")).toBe("mylang");
    expect(codeLanguageLabel("")).toBe("");
    const plain = decorate("x\n```\ncode\n```", 1);
    expect(plain).toContainEqual({ text: "```", kind: "widget", cls: "CodeBlockHeader" });
    expect(hidden(plain)).toEqual(["```"]);
    const mermaid = decorate("x\n```mermaid\ngraph TD\n```", 1);
    expect(mermaid.filter((d) => d.kind === "widget" || d.kind === "hide")).toEqual([]);
  });

  it("draws an indent guide at each indent level of code", () => {
    const f = decorate("x\n```py\ndef f():\n    if a:\n        b()\n\n    c\n```", 1);
    const guides = f.filter((d) => d.cls === "cm-code-indent").map((d) => d.text);
    expect(guides).toEqual(["    ", "    ", "    ", "    "]);
    const tabs = decorate("x\n```go\nfunc f() {\n\t\tx()\n}\n```", 1);
    expect(tabs.filter((d) => d.cls === "cm-code-indent")).toHaveLength(2);
  });

  it("hides quote marks and styles every quoted line", () => {
    const f = decorate("x\n> one\n> two", 1);
    expect(hidden(f)).toEqual(["> ", "> "]);
    expect(f.filter((d) => d.cls === "cm-lp-quote")).toHaveLength(2);
  });
});

describe("ticking a task in the editor (T-317)", () => {
  const view = (doc: string) =>
    new EditorView({ state: EditorState.create({ doc }), parent: document.body });

  it("flips a plain task's box and nothing else", () => {
    const v = view("- [ ] Plain 📅 2026-12-08");
    toggleTask(v, 2, "2026-12-08");
    expect(v.state.doc.toString()).toBe("- [x] Plain 📅 2026-12-08");
    toggleTask(v, 2, "2026-12-08");
    expect(v.state.doc.toString()).toBe("- [ ] Plain 📅 2026-12-08");
    v.destroy();
  });

  it("adds the next occurrence above a recurring task", () => {
    const v = view("intro\n  - [ ] Bins 🔁 every week 📅 2026-12-08");
    toggleTask(v, v.state.doc.line(2).from + 4, "2026-12-08");
    expect(v.state.doc.toString()).toBe(
      "intro\n  - [ ] Bins 🔁 every week 📅 2026-12-15\n  - [x] Bins 🔁 every week 📅 2026-12-08 ✅ 2026-12-08",
    );
    v.destroy();
  });
});
