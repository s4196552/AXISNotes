import { splitFrontmatter } from "../../lib/markdown";

// AXISVoice's pure parts (T-312): Markdown turned into text worth hearing, split into short
// pieces for the speech engine; the voices it may use; and what to say when the microphone
// or a voice isn't available.

/** Reading speed limits (the settings slider and the engine's safe range). */
export const RATE_RANGE = { min: 0.5, max: 2, step: 0.1 } as const;

export function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.round(Math.min(RATE_RANGE.max, Math.max(RATE_RANGE.min, rate)) * 10) / 10;
}

/**
 * A note's Markdown as plain text to read aloud: no frontmatter, syntax, link targets,
 * block ids, HTML or code (a code block is announced, not spelled out).
 */
export function speechText(markdown: string): string {
  let t = markdown.slice(splitFrontmatter(markdown).length).replace(/\r\n?/g, "\n");
  t = t
    // Fenced code and display math: announced, not read symbol by symbol.
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, "\n(Code block.)\n")
    .replace(/^\$\$[\s\S]*?\$\$/gm, "\n(Math.)\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/%%[\s\S]*?%%/g, "")
    // Embeds and images: their name or alt text.
    .replace(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (_, n: string) => baseName(n))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    // Links: the text the reader sees.
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (_, n: string) => baseName(n.replace(/#\^?/g, " ")))
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(/<https?:\/\/[^>]+>/g, "link")
    .replace(/<\/?[a-zA-Z][^>]*>/g, "")
    // Block ids, footnote markers, task boxes, callout headers.
    .replace(/[ \t]\^[\w-]+$/gm, "")
    .replace(/\[\^[^\]]+\]:?/g, "")
    .replace(/^([ \t]*)([-*+]|\d+[.)])[ \t]+\[[ xX/-]\][ \t]+/gm, "$1")
    .replace(/^>[ \t]*\[![\w-]+\][+-]?[ \t]*/gm, "")
    // Structure: headings, quotes, list markers, rules, table pipes. Line by line only
    // ([ \t], never \s, which would swallow the blank lines between paragraphs).
    .replace(/^#{1,6}[ \t]+(.*?)[ \t]*#*$/gm, "$1.")
    .replace(/^[ \t]*>[ \t]?/gm, "")
    .replace(/^[ \t]*([-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, "")
    .replace(/^[ \t]*\|?([ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(:?-{3,}:?)?[ \t]*(\n|$)/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, ", ")
    // Inline marks (underscores only around words, so snake_case stays whole).
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|\W)__?([^_\n]+?)__?(?!\w)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/==(.+?)==/g, "$1")
    .replace(
      /(^|\s)#([\p{L}\p{N}_/-]+)/gu,
      (_, s: string, tag: string) => s + tag.replace(/\//g, " "),
    )
    .replace(/\$([^$\n]+)\$/g, "$1");
  return t
    .split("\n")
    .map((l) => l.replace(/^,\s*|,\s*$/g, "").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function baseName(path: string): string {
  const name = path.trim().split("/").pop() ?? "";
  return name.replace(/\.md$/i, "");
}

/**
 * Text split into pieces of at most `max` characters, at sentence ends where possible,
 * else at commas or spaces. Short pieces are not merged across paragraphs, so the voice
 * pauses between them. Speaking in pieces keeps long notes from being cut off and lets
 * reading pause and resume at a piece.
 */
export function speechChunks(text: string, max = 220): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const flat = para.replace(/\s+/g, " ").trim();
    if (!flat) continue;
    const sentences = flat.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)\s*/g) ?? [flat];
    let cur = "";
    for (const raw of sentences) {
      const s = raw.trim();
      if (!s) continue;
      if (s.length > max) {
        if (cur) out.push(cur);
        cur = "";
        out.push(...splitLong(s, max));
      } else if (cur && cur.length + 1 + s.length > max) {
        out.push(cur);
        cur = s;
      } else {
        cur = cur ? `${cur} ${s}` : s;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function splitLong(s: string, max: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    const at =
      cut > max / 3 ? cut + 1 : window.lastIndexOf(" ") > 0 ? window.lastIndexOf(" ") : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** What was heard, tidied: spaces collapsed, first letter capitalised. */
export function tidyTranscript(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

/** The parts of a speech synthesis voice AXISVoice uses. */
export interface VoiceInfo {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
}

/**
 * Voices that speak on this computer. Online voices (which send the text to a speech
 * service) are left out, so reading a note never sends it anywhere.
 */
export function deviceVoices<V extends VoiceInfo>(voices: readonly V[]): V[] {
  return voices.filter((v) => v.localService);
}

/** The voice to read with: the chosen one, else the default, else the first. */
export function pickVoice<V extends VoiceInfo>(voices: readonly V[], name: string): V | null {
  const local = deviceVoices(voices);
  return (
    (name ? local.find((v) => v.name === name) : undefined) ??
    local.find((v) => v.default) ??
    local[0] ??
    null
  );
}

export const NO_VOICES =
  "No speech voices are installed on this computer. Add one in Windows Settings → Time & language → Speech (Manage voices).";
export const NO_SPEECH_OUTPUT = "Reading aloud isn't supported here.";

/** A message for a browser speech-recognition error code. */
export function browserListenError(code: string): { code: string; message: string } {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return {
        code: "denied",
        message:
          "Microphone access was refused. Allow it for AXISNotes in the browser's site settings (and in your system's privacy settings), then try again.",
      };
    case "audio-capture":
      return {
        code: "mic",
        message:
          "No microphone was found. Connect one and choose it as the default recording device.",
      };
    case "network":
      return {
        code: "failed",
        message: "The browser's speech service couldn't be reached.",
      };
    default:
      return { code: "failed", message: `Speech recognition stopped (${code}).` };
  }
}

export const NO_LISTENING =
  "Speech recognition isn't available here. In the AXISNotes app on Windows it runs on this computer.";
