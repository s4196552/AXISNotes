import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// CodeMirror measures a block widget without its margins, so a vertical margin on one puts
// every click and cursor below it on the wrong row (T-349). Space around blocks is padding.

/** The outermost elements of the note's block widgets. */
const BLOCKS = [
  "cm-image-embed",
  "cm-image-row",
  "cm-embed-block",
  "cm-page-embed",
  "cm-lp-props",
  "cm-markdown-table",
  "cm-query-block",
  "cm-math-display",
  "cm-mermaid",
];

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : name.endsWith(".css") ? [path] : [];
  });
}

/** `margin` values that take room above or below: "0 0 0 -14px" doesn't. */
function vertical(prop: string, value: string): boolean {
  const zero = (v: string | undefined) => v === undefined || /^(0(px)?|auto)$/.test(v);
  if (/^margin-(top|bottom|block.*)$/.test(prop)) return !value.split(/\s+/).every(zero);
  if (prop !== "margin") return false;
  const [top, , bottom] = value.split(/\s+/);
  return !zero(top) || !zero(bottom);
}

describe("space around blocks in a note", () => {
  it("is never a vertical margin on the block itself", () => {
    const bad: string[] = [];
    for (const file of cssFiles("src")) {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const hit = selectors!
          .split(",")
          .map((s) => s.trim())
          .filter((s) => BLOCKS.some((b) => new RegExp(`\\.${b}(?![\\w-])[^\\s>+~]*$`).test(s)));
        if (!hit.length) continue;
        for (const [, prop, value] of body!.matchAll(/([\w-]+)\s*:\s*([^;]+)/g))
          if (vertical(prop!, value!.trim())) bad.push(`${file}: ${hit[0]} { ${prop}: ${value} }`);
      }
    }
    expect(bad).toEqual([]);
  });
});
