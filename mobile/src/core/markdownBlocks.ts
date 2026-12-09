import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from "marked";
import { splitFrontmatter } from "@axis/lib/markdown";
import { findTasks, type ParsedTask } from "@axis/lib/tasks";

// Markdown → tokens for the read view. `marked` does CommonMark/GFM; these extensions add
// the vault syntax: [[wikilinks]], ![[embeds]], #tags and ==highlights==.

export interface WikilinkToken {
  type: "wikilink";
  raw: string;
  target: string;
  label: string;
  embed: boolean;
}
export interface TagToken {
  type: "tag";
  raw: string;
  tag: string;
}
export interface MarkToken {
  type: "mark";
  raw: string;
  text: string;
}

const wikilink: TokenizerAndRendererExtension = {
  name: "wikilink",
  level: "inline",
  start: (src) => src.match(/!?\[\[/)?.index,
  tokenizer(src) {
    const m = /^(!?)\[\[([^[\]\n]+?)\]\]/.exec(src);
    if (!m) return undefined;
    const [targetPart = "", ...alias] = m[2]!.split("|");
    const label = alias.length ? alias.join("|").trim() : targetPart.replace(/#\^?/, " › ").trim();
    return { type: "wikilink", raw: m[0], target: targetPart.trim(), label, embed: m[1] === "!" };
  },
};

const tag: TokenizerAndRendererExtension = {
  name: "tag",
  level: "inline",
  // Only where a tag can begin: start of text or after a space or bracket.
  start: (src) => {
    const m = /(^|[\s(])#[\p{L}\p{N}_/-]/u.exec(src);
    return m ? m.index + m[1]!.length : undefined;
  },
  tokenizer(src, tokens) {
    const m = /^#([\p{L}\p{N}_/-]+)/u.exec(src);
    if (!m || /^\d+$/.test(m[1]!)) return undefined;
    // Not in the middle of a word (marked hands us the text after the previous token).
    const prev = tokens.at(-1);
    if (prev && "raw" in prev && /[^\s(]$/.test(prev.raw)) return undefined;
    return { type: "tag", raw: m[0], tag: m[1]!.replace(/\/+$/, "") };
  },
};

const mark: TokenizerAndRendererExtension = {
  name: "mark",
  level: "inline",
  start: (src) => src.indexOf("=="),
  tokenizer(src) {
    const m = /^==(?!\s)([^=\n]+?)==/.exec(src);
    return m ? { type: "mark", raw: m[0], text: m[1]! } : undefined;
  },
};

const md = new Marked({ gfm: true, extensions: [wikilink, tag, mark] });

export interface Rendered {
  props: Record<string, unknown>;
  tokens: Token[];
  /** Tasks in document order with their 1-based line, to tick them from the read view. */
  tasks: ParsedTask[];
}

export function lexNote(text: string): Rendered {
  const fm = splitFrontmatter(text);
  const body = text.slice(fm.length).replace(/\r\n?/g, "\n");
  return { props: fm.props, tokens: md.lexer(body), tasks: findTasks(text) };
}

/** Block tokens for a piece of Markdown with no frontmatter (e.g. a callout's body). */
export function lexBlocks(markdown: string): Token[] {
  return md.lexer(markdown);
}

export type ListItem = Tokens.ListItem;

/** One line of Markdown as plain text for lists: link labels, no emphasis or code marks. */
export function plainText(line: string): string {
  return line
    .replace(/!?\[\[([^[\]|]+?)(?:\|([^[\]]+?))?\]\]/g, (_, target: string, alias?: string) =>
      (alias ?? target.replace(/#\^?/, " › ")).trim(),
    )
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|==)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[^*\w])[*_](?=\S)(.+?)(?<=\S)[*_](?![*\w])/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}
