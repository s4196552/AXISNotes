import { splitFrontmatter } from "@axis/lib/markdown";
import { noteName } from "@axis/lib/markdown";
import type { Source } from "./gate";
import type { AiMessage } from "./providers";

// The phone's two AI actions. The fix prompt and reply clean-up are the desktop's
// (`src/features/ai/fixPrompt.ts`, grammar mode); keep them in step.

export function askMessages(question: string) {
  return (sources: Source[]): AiMessage[] => [
    {
      role: "system",
      text:
        "You answer questions about the user's Markdown notes. Use the notes given; say so when " +
        "they don't contain the answer. Reply in Markdown, briefly.",
    },
    ...sources.map((s) => ({
      role: "user" as const,
      text: `Note “${noteName(s.path)}”:\n\n${s.text}`,
    })),
    { role: "user", text: question.trim() },
  ];
}

/** The part of a note a fix works on: everything after its frontmatter. */
export function fixableBody(text: string): { head: string; body: string } {
  const fm = splitFrontmatter(text);
  if (!fm.length) return { head: "", body: text };
  return { head: text.slice(0, fm.length), body: text.slice(fm.length) };
}

export function fixMessages(sources: Source[]): AiMessage[] {
  const body = fixableBody(sources[0]?.text ?? "").body;
  return [
    {
      role: "system",
      text:
        "You are a careful copy editor for Markdown notes. Fix spelling, grammar and punctuation " +
        "only. Do not reword sentences that are correct. Keep every Markdown construct exactly as " +
        "it is: line breaks, headings, list markers, links, [[wikilinks]], #tags, ^block-ids, " +
        "code, math and HTML. Keep the original language. Reply with only the corrected text: no " +
        "preamble, no explanation, no quotes, no code fences.",
    },
    { role: "user", text: body },
  ];
}

/** The model's reply as a replacement for `original` (fences removed, edges kept). */
export function cleanReply(reply: string, original: string): string {
  let body = reply;
  const fence = /^\s*```[\w-]*\n([\s\S]*?)\n?```\s*$/.exec(body);
  if (fence && !original.trimStart().startsWith("```")) body = fence[1]!;
  const lead = /^\s*/.exec(original)![0];
  const trail = /\s*$/.exec(original)![0];
  return lead + body.trim() + trail;
}
