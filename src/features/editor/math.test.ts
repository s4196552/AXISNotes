import { markdown } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { findMath, insideMath, loadKatex, math, mathRanges } from "./math";

// Single-dollar `$…$` inline math (T-325), alongside the `$$…$$` tests in triggers.test.ts.

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function viewOf(doc: string, cursor = doc.length) {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [markdown(), math],
    }),
  });
  views.push(view);
  return view;
}

const texs = (text: string) => findMath(text).map((m) => m.tex);

describe("$…$ inline math: parsing", () => {
  it("finds $…$ next to $$…$$", () => {
    expect(findMath("Energy $E=mc^2$ and $$a+b$$.")).toEqual([
      { from: 7, to: 15, tex: "E=mc^2", delim: 1 },
      { from: 20, to: 27, tex: "a+b", delim: 2 },
    ]);
  });

  it("follows Pandoc's rules, so currency stays text", () => {
    expect(texs("It costs $5 and $10.")).toEqual([]);
    expect(texs("Between $5 and $10 dollars, $x$ apples")).toEqual(["x"]);
    expect(texs("$ x$ and $x $ and $ x $")).toEqual([]); // spaces inside the dollars
    expect(texs("$x$5 is not math")).toEqual([]); // closing $ followed by a digit
    expect(texs("US$5 or US$10")).toEqual([]);
    expect(texs("a$b$c")).toEqual(["b"]);
  });

  it("honours \\$ escapes, outside and inside math", () => {
    expect(texs(String.raw`\$x$ is a literal dollar`)).toEqual([]);
    expect(texs(String.raw`$a \$ b$`)).toEqual([String.raw`a \$ b`]);
    expect(texs(String.raw`$a\$`)).toEqual([]);
  });

  it("keeps $…$ on one line and skips code", () => {
    expect(texs("$a\nb$")).toEqual([]);
    expect(texs("Use `$x$` like this, then $y$.")).toEqual(["y"]);
    expect(texs("```\n$x$\n```\n$y$")).toEqual(["y"]);
    expect(texs("`$`x$")).toEqual([]); // the code span's $ can't open math
  });

  it("doesn't let a lone $ swallow a following $$ equation", () => {
    expect(findMath("Pay $5 now.\n\n$$x^2$$")).toEqual([
      { from: 13, to: 20, tex: "x^2", delim: 2 },
    ]);
  });

  it("closes $$ after a TeX line break \\\\", () => {
    expect(texs("$$\na \\\\\nb \\\\$$")).toEqual(["a \\\\\nb \\\\"]);
  });
});

describe("$…$ inline math: live preview", () => {
  it("renders inline, and shows the source while the cursor is in it", async () => {
    await loadKatex();
    const doc = "Energy $E=mc^2$ here.\n\nend";
    const view = viewOf(doc);
    const rendered = view.dom.querySelectorAll(".cm-math:not(.cm-math-display) .katex");
    expect(rendered).toHaveLength(1);
    expect(view.dom.textContent).not.toContain("$E=mc^2$");
    expect(mathRanges(view.state)).toEqual([
      expect.objectContaining({ from: 7, to: 15, tex: "E=mc^2", display: false, delim: 1 }),
    ]);

    view.dispatch({ selection: { anchor: 10 } });
    expect(view.dom.querySelectorAll(".cm-math")).toHaveLength(0);
    expect(view.dom.textContent).toContain("$E=mc^2$");
  });

  it("renders $…$ on a line of its own inline, not as display math", async () => {
    await loadKatex();
    const view = viewOf("$x^2$\n\nend");
    expect(view.dom.querySelectorAll(".cm-math-display")).toHaveLength(0);
    expect(view.dom.querySelectorAll(".cm-math .katex")).toHaveLength(1);
  });

  it("leaves currency and code alone", async () => {
    await loadKatex();
    const view = viewOf("It costs $5 and $10. `$x$`\n\nend");
    expect(view.dom.querySelectorAll(".cm-math")).toHaveLength(0);
  });

  it("shows invalid TeX as its source in an error style instead of failing", async () => {
    await loadKatex();
    const view = viewOf("Bad $\\frac{1$ here\n\nend");
    const err = view.dom.querySelector(".cm-math .katex-error");
    expect(err).not.toBeNull();
    expect(err!.textContent).toContain("\\frac{1");
  });

  it("puts the cursor just inside the opening $ when the math is clicked", async () => {
    await loadKatex();
    const view = viewOf("Energy $E=mc^2$ here.\n\nend");
    const el = view.dom.querySelector(".cm-math")!;
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(view.state.selection.main.head).toBe(8);
  });

  it("counts positions inside $…$ as math (no autoformatting there)", () => {
    const view = viewOf("Then $a -> b$ and c -> d");
    expect(insideMath(view.state, 9)).toBe(true);
    expect(insideMath(view.state, 20)).toBe(false);
    expect(insideMath(viewOf("$5 and $10").state, 4)).toBe(false);
  });

  it("leaves a typed $ alone (only $$ auto-closes)", () => {
    const view = viewOf("Cost ");
    view.dispatch({ changes: { from: 5, insert: "$" }, selection: { anchor: 6 } });
    expect(view.state.doc.toString()).toBe("Cost $");
  });
});
