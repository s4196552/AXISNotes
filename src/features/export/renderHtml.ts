import { Marked, type Token, type Tokens } from "marked";
import { parseWikilinkInner, splitFrontmatter } from "../../lib/markdown";
import { isImagePath, parseImageEmbed } from "../../lib/attachments";
import { embedRange } from "../../lib/blocks";

// A note as a stand-alone HTML page (T-319): Markdown plus what AXISNotes and Obsidian add,
// i.e. [[links]], ![[embeds]] (images inline as data URLs, notes one level deep), ==highlights==
// (with 🔴🟢… colours), $math$, > [!callouts], footnotes, #tags, %%comments%% and mermaid
// diagrams. The result has no scripts and needs nothing else to display or print.

export interface ExportHost {
  /** The text and path of the note `target` names from `from`, or null. */
  readNote(target: string, from: string): Promise<{ path: string; text: string } | null>;
  /** A data: (or web) URL for the image `target` linked from `from`, or null. */
  image(target: string, from: string): Promise<string | null>;
  /** A mermaid diagram as SVG, or null when it can't be drawn. */
  mermaid(code: string): Promise<string | null>;
  /** TeX as HTML (MathML), or null to show the source. */
  math(tex: string, display: boolean): string | null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const HIGHLIGHT: Record<string, string> = {
  "🔴": "red",
  "🟠": "orange",
  "🟡": "yellow",
  "🟢": "green",
  "🔵": "blue",
  "🟣": "purple",
};

const MAX_DEPTH = 2;

type Embed = Tokens.Generic & {
  inner: string;
  src?: string | null;
  html?: string | null;
  title?: string;
};

/**
 * `> [!type] Title` callouts become a `<div class="callout">` around their Markdown, which
 * marked then renders as usual. Fenced code is left alone.
 */
export function calloutsToHtml(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1]!;
      else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
    }
    const m = fence ? null : /^>\s*\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    const type = m[1]!.toLowerCase();
    const title = m[3]!.trim() || type.charAt(0).toUpperCase() + type.slice(1);
    const body: string[] = [];
    while (i + 1 < lines.length && /^>/.test(lines[i + 1]!))
      body.push(lines[++i]!.replace(/^> ?/, ""));
    out.push(
      `<div class="callout" data-callout="${esc(type)}">`,
      `<div class="callout-title">${esc(title)}</div>`,
      "",
      ...calloutsToHtml(body.join("\n")).split("\n"),
      "",
      "</div>",
      "",
    );
  }
  return out.join("\n");
}

/** Whether a paragraph is only images, two or more, on one line. */
function isImageRow(tokens: readonly Token[]): boolean {
  let images = 0;
  for (const t of tokens) {
    if (t.type === "image" || (t.type === "wikiEmbed" && (t as Embed).src !== undefined)) images++;
    else if (!/^(?:[ \t]+|\s*<!-- axis-image .*-->\s*)$/.test(t.raw)) return false;
  }
  return images > 1;
}

/** Render one note's Markdown (frontmatter included or not) to HTML. */
export async function renderMarkdown(
  md: string,
  from: string,
  host: ExportHost,
  depth = 0,
  seen: ReadonlySet<string> = new Set([from]),
): Promise<string> {
  const body = md.slice(splitFrontmatter(md).length);
  const footnotes: { label: string; text: string }[] = [];
  const defs = new Map<string, string>();
  const numberOf = (label: string, text?: string) => {
    let i = footnotes.findIndex((f) => f.label === label);
    if (i < 0) i = footnotes.push({ label, text: text ?? "" }) - 1;
    return i + 1;
  };
  let inlineNotes = 0;

  const marked = new Marked({ gfm: true, async: true });
  marked.use({
    extensions: [
      {
        name: "comment",
        level: "block",
        start: (src) => src.match(/^%%/m)?.index,
        tokenizer: (src) => {
          const m = /^%%[\s\S]*?%%[ \t]*(?:\n|$)/.exec(src);
          return m ? { type: "comment", raw: m[0] } : undefined;
        },
        renderer: () => "",
      },
      {
        name: "inlineComment",
        level: "inline",
        start: (src) => src.indexOf("%%"),
        tokenizer: (src) => {
          const m = /^%%[\s\S]*?%%/.exec(src);
          return m ? { type: "inlineComment", raw: m[0] } : undefined;
        },
        renderer: () => "",
      },
      {
        name: "mathBlock",
        level: "block",
        start: (src) => src.match(/^\$\$/m)?.index,
        tokenizer: (src) => {
          const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
          return m ? { type: "mathBlock", raw: m[0], tex: m[1]!.trim() } : undefined;
        },
        renderer: (t) => {
          const html = host.math(t.tex as string, true);
          return html
            ? `<div class="math math-display">${html}</div>\n`
            : `<pre class="math">${esc(t.tex as string)}</pre>\n`;
        },
      },
      {
        name: "math",
        level: "inline",
        start: (src) => src.indexOf("$"),
        tokenizer: (src) => {
          const m =
            /^\$\$([^\n]+?)\$\$/.exec(src) ??
            // Pandoc/Obsidian rules (as in editor/math.ts): no space inside the dollars,
            // the closing one not followed by a digit, `\$` allowed inside.
            /^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(src);
          return m ? { type: "math", raw: m[0], tex: m[1]!.trim() } : undefined;
        },
        renderer: (t) => {
          const html = host.math(t.tex as string, false);
          return html
            ? `<span class="math">${html}</span>`
            : `<code>${esc(t.tex as string)}</code>`;
        },
      },
      {
        name: "footnoteDef",
        level: "block",
        start: (src) => src.match(/^\[\^/m)?.index,
        tokenizer: (src) => {
          const m = /^\[\^([^\]\s]+)\]:[ \t]?([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n|$)/.exec(src);
          if (!m) return undefined;
          defs.set(m[1]!, m[2]!.replace(/\n(?: {2,}|\t)/g, " ").trim());
          return { type: "footnoteDef", raw: m[0] };
        },
        renderer: () => "",
      },
      {
        name: "footnoteRef",
        level: "inline",
        start: (src) => src.match(/\[\^|\^\[/)?.index,
        tokenizer: (src) => {
          const ref = /^\[\^([^\]\s]+)\](?!:)/.exec(src);
          if (ref) return { type: "footnoteRef", raw: ref[0], label: ref[1] };
          const inline = /^\^\[([^\]\n]+)\]/.exec(src);
          if (inline)
            return {
              type: "footnoteRef",
              raw: inline[0],
              label: `\u0000inline-${++inlineNotes}`,
              text: inline[1],
            };
          return undefined;
        },
        renderer: (t) => {
          const n = numberOf(t.label as string, t.text as string | undefined);
          return `<sup class="footnote-ref"><a href="#fn-${n}" id="fnref-${n}">${n}</a></sup>`;
        },
      },
      {
        name: "wikiEmbed",
        level: "inline",
        start: (src) => src.indexOf("![["),
        tokenizer: (src) => {
          const m = /^!\[\[([^\]\n]+)\]\]/.exec(src);
          return m ? { type: "wikiEmbed", raw: m[0], inner: m[1]! } : undefined;
        },
        renderer: (t) => {
          const e = t as Embed;
          if (e.src !== undefined) {
            const { target, width } = parseImageEmbed(e.inner);
            if (!e.src) return `<span class="missing">${esc(target)}</span>`;
            return `<img src="${esc(e.src)}" alt="${esc(target)}"${width ? ` width="${width}"` : ""}>`;
          }
          if (e.html)
            return `<div class="embed"><div class="embed-title">${esc(e.title ?? "")}</div>${e.html}</div>`;
          return `<span class="missing">${esc(e.inner)}</span>`;
        },
      },
      {
        name: "wikilink",
        level: "inline",
        start: (src) => src.indexOf("[["),
        tokenizer: (src) => {
          const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
          return m ? { type: "wikilink", raw: m[0], inner: m[1]! } : undefined;
        },
        renderer: (t) => {
          const { target, heading, block, alias } = parseWikilinkInner(t.inner as string);
          const shown =
            alias ||
            [target.replace(/^\//, "").replace(/\.md$/i, ""), heading, block && `^${block}`]
              .filter(Boolean)
              .join(" › ");
          return `<span class="internal-link">${esc(shown)}</span>`;
        },
      },
      {
        name: "highlight",
        level: "inline",
        start: (src) => src.indexOf("=="),
        tokenizer(src) {
          const m = /^==(?=\S)([^=\n]*?\S)==/.exec(src);
          if (!m) return undefined;
          let text = m[1]!;
          const colour = Object.keys(HIGHLIGHT).find((e) => text.startsWith(e));
          if (colour) text = text.slice(colour.length).trimStart();
          return {
            type: "highlight",
            raw: m[0],
            colour: colour ? HIGHLIGHT[colour] : "",
            tokens: this.lexer.inlineTokens(text),
          };
        },
        renderer(t) {
          const cls = t.colour ? ` class="hl-${t.colour as string}"` : "";
          return `<mark${cls}>${this.parser.parseInline(t.tokens ?? [])}</mark>`;
        },
      },
      {
        name: "blockId",
        level: "inline",
        start: (src) => src.match(/ \^[\w-]+(?=\n|$)/)?.index,
        tokenizer: (src) => {
          const m = /^ \^([\w-]+)(?=\n|$)/.exec(src);
          return m ? { type: "blockId", raw: m[0], id: m[1] } : undefined;
        },
        renderer: (t) => `<a id="^${esc(t.id as string)}"></a>`,
      },
      {
        name: "tag",
        level: "inline",
        start: (src) => src.match(/(?:^|\s)#[\p{L}_]/u)?.index,
        tokenizer: (src) => {
          const m = /^(\s?)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u.exec(src);
          return m ? { type: "tag", raw: m[0], space: m[1], tag: m[2] } : undefined;
        },
        renderer: (t) => `${t.space as string}<span class="tag">#${esc(t.tag as string)}</span>`,
      },
    ],
    renderer: {
      code(t) {
        const svg = (t as Tokens.Code & { svg?: string | null }).svg;
        if (t.lang === "mermaid" && svg) return `<div class="mermaid">${svg}</div>\n`;
        return false;
      },
      // Images side by side in the note stay so (T-349).
      paragraph(t) {
        if (!isImageRow(t.tokens)) return false;
        return `<p class="image-row">${this.parser.parseInline(t.tokens)}</p>\n`;
      },
    },
    async walkTokens(token: Token) {
      if (token.type === "code" && token.lang === "mermaid") {
        (token as Tokens.Code & { svg?: string | null }).svg = await host.mermaid(token.text);
      } else if (token.type === "image") {
        const href = token.href;
        if (!/^(https?:|data:)/i.test(href))
          token.href = (await host.image(decodeURI(href), from)) ?? href;
      } else if (token.type === "wikiEmbed") {
        const e = token as Embed;
        const { target } = parseImageEmbed(e.inner);
        if (isImagePath(target)) {
          e.src = await host.image(target, from);
          return;
        }
        const { target: note, heading, block } = parseWikilinkInner(e.inner);
        const found = depth < MAX_DEPTH ? await host.readNote(note, from) : null;
        if (!found || seen.has(found.path)) return;
        const range = embedRange(found.text, { heading, block });
        if (!range) return;
        e.title = [note.replace(/^\//, ""), heading].filter(Boolean).join(" › ");
        e.html = await renderMarkdown(
          found.text.slice(range.from, range.to),
          found.path,
          host,
          depth + 1,
          new Set([...seen, found.path]),
        );
      }
    },
  });

  let html = await marked.parse(calloutsToHtml(body));
  if (footnotes.length > 0) {
    const items: string[] = [];
    for (const [i, f] of footnotes.entries()) {
      const text = f.text || defs.get(f.label) || "";
      const inner = await marked.parseInline(text);
      items.push(
        `<li id="fn-${i + 1}">${inner} <a href="#fnref-${i + 1}" class="footnote-back">↩</a></li>`,
      );
    }
    html += `<section class="footnotes"><hr><ol>${items.join("")}</ol></section>\n`;
  }
  return html;
}

const UNSAFE_TAGS = "script,iframe,frame,frameset,object,embed,base,meta,link,form,style";

/** Drop anything that could run or load something: scripts, frames, handlers, js: URLs. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  doc.querySelectorAll(UNSAFE_TAGS).forEach((el) => {
    // Mermaid draws its diagrams with an inline <style>; keep those (they can't run code).
    if (el.tagName.toLowerCase() === "style" && el.closest("svg")) return;
    el.remove();
  });
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim().toLowerCase();
      if (name.startsWith("on")) el.removeAttribute(attr.name);
      else if (
        ["href", "src", "xlink:href", "action", "formaction"].includes(name) &&
        (value.startsWith("javascript:") || value.startsWith("vbscript:"))
      )
        el.removeAttribute(attr.name);
    }
  });
  return doc.body.innerHTML;
}

/** A complete page: the title, the note's HTML and a print-friendly stylesheet. */
export function htmlDocument(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
<article class="note">
${body}
</article>
</body>
</html>
`;
}

export const EXPORT_CSS = `
:root { color-scheme: light; }
body { margin: 0; background: #fff; color: #1f2328;
  font: 16px/1.65 -apple-system, "Segoe UI", system-ui, Roboto, sans-serif; }
.note { max-width: 760px; margin: 0 auto; padding: 40px 28px 64px; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.6em 0 0.5em; }
h1 { font-size: 2em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; }
.note > h1:first-child { margin-top: 0; }
p, ul, ol, blockquote, table, pre { margin: 0 0 1em; }
a, .internal-link { color: #5b4cdb; }
.internal-link { text-decoration: underline; text-decoration-style: dotted; }
.tag { color: #5b4cdb; background: #efedfd; border-radius: 999px; padding: 0 0.45em; font-size: 0.9em; }
code, pre { font-family: "Cascadia Code", Consolas, ui-monospace, monospace; font-size: 0.9em; }
code { background: #f3f4f6; border-radius: 4px; padding: 0.1em 0.35em; }
pre { background: #f6f8fa; border-radius: 6px; padding: 12px 14px; overflow-x: auto; }
pre code { background: none; padding: 0; }
blockquote { border-left: 3px solid #d0d7de; padding: 0 0 0 1em; color: #57606a; }
table { border-collapse: collapse; }
th, td { border: 1px solid #d0d7de; padding: 6px 10px; }
th { background: #f6f8fa; }
img, svg { max-width: 100%; height: auto; }
.image-row { display: flex; align-items: flex-start; gap: 12px; }
.image-row img { flex: 0 1 auto; min-width: 0; }
hr { border: none; border-top: 1px solid #d0d7de; margin: 2em 0; }
mark { background: #fff3a3; padding: 0 0.1em; }
mark.hl-red { background: #ffd2d2; } mark.hl-orange { background: #ffe0c2; }
mark.hl-yellow { background: #fff3a3; } mark.hl-green { background: #d4f5d4; }
mark.hl-blue { background: #d3e7ff; } mark.hl-purple { background: #eadcff; }
li > input[type="checkbox"] { margin: 0 0.45em 0 -1.3em; }
li:has(> input[type="checkbox"]) { list-style: none; }
.callout { border-left: 4px solid #5b8def; background: #f1f6ff; border-radius: 6px;
  padding: 10px 14px; margin: 0 0 1em; }
.callout-title { font-weight: 600; margin-bottom: 0.3em; }
.callout[data-callout="warning"], .callout[data-callout="caution"] { border-color: #e8a33d; background: #fff7eb; }
.callout[data-callout="danger"], .callout[data-callout="error"], .callout[data-callout="bug"] { border-color: #e5534b; background: #fff0ef; }
.callout[data-callout="tip"], .callout[data-callout="success"], .callout[data-callout="check"] { border-color: #2da44e; background: #effaf2; }
.callout > :last-child { margin-bottom: 0; }
.embed { border-left: 3px solid #d0d7de; padding: 4px 0 4px 14px; margin: 0 0 1em; }
.embed-title { font-size: 0.85em; color: #57606a; margin-bottom: 0.4em; }
.missing { color: #cf222e; text-decoration: line-through; }
.math-display { text-align: center; margin: 0 0 1em; overflow-x: auto; }
.mermaid { text-align: center; margin: 0 0 1em; }
.footnotes { font-size: 0.9em; color: #57606a; }
.footnote-back { text-decoration: none; }
@media print {
  .note { max-width: none; padding: 0; }
  a { color: inherit; }
  pre, blockquote, table, img, svg, .callout, .mermaid { break-inside: avoid; }
  h1, h2, h3, h4 { break-after: avoid; }
}
`;
