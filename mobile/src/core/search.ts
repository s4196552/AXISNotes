import { splitFrontmatter } from "@axis/lib/markdown";
import type { NoteInfo, VaultIndex } from "./vaultIndex";

// Vault search on the phone. A subset of the desktop's operators:
//   words           every word must appear in the title or text (any order)
//   "a phrase"      the exact phrase
//   tag:biology     the tag or one of its children (#biology/cells)
//   path:School     the note's path contains this
//   file:mitosis    the note's name contains this
//   -word, -tag:x   leave out notes that match
// Matching ignores case. Notes whose name matches come first, then the most recently changed.

export type Term =
  | { kind: "text"; value: string; not: boolean }
  | { kind: "tag"; value: string; not: boolean }
  | { kind: "path"; value: string; not: boolean }
  | { kind: "file"; value: string; not: boolean };

export interface SearchHit {
  path: string;
  title: string;
  /** A line of the note around the first match, or its first line. */
  snippet: string;
  /** Ranges of `snippet` to highlight. */
  marks: [number, number][];
}

export function parseQuery(query: string): Term[] {
  const terms: Term[] = [];
  for (const m of query.matchAll(/(-?)(?:(tag|path|file):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const not = m[1] === "-";
    const op = (m[2] ?? "").toLowerCase();
    const value = (m[3] ?? m[4] ?? "").trim().toLowerCase();
    if (!value) continue;
    if (op === "tag") terms.push({ kind: "tag", value: value.replace(/^#/, ""), not });
    else if (op === "path" || op === "file") terms.push({ kind: op, value, not });
    else if (!op && value.startsWith("#") && value.length > 1)
      terms.push({ kind: "tag", value: value.slice(1), not });
    else terms.push({ kind: "text", value, not });
  }
  return terms;
}

function matches(note: NoteInfo, lower: { title: string; text: string }, t: Term): boolean {
  switch (t.kind) {
    case "tag":
      return note.tags.some((x) => x === t.value || x.startsWith(`${t.value}/`));
    case "path":
      return note.path.toLowerCase().includes(t.value);
    case "file":
      return lower.title.includes(t.value);
    case "text":
      return lower.title.includes(t.value) || lower.text.includes(t.value);
  }
}

export function search(index: VaultIndex, query: string, limit = 100): SearchHit[] {
  const terms = parseQuery(query);
  if (terms.length === 0) return [];
  const words = terms.filter((t) => t.kind === "text" && !t.not).map((t) => t.value);
  const hits: { note: NoteInfo; titleHit: boolean }[] = [];
  for (const note of index.notes.values()) {
    const lower = { title: note.title.toLowerCase(), text: note.text.toLowerCase() };
    if (!terms.every((t) => matches(note, lower, t) !== t.not)) continue;
    hits.push({ note, titleHit: words.some((w) => lower.title.includes(w)) });
  }
  hits.sort((a, b) => Number(b.titleHit) - Number(a.titleHit) || b.note.mtime - a.note.mtime);
  return hits
    .slice(0, limit)
    .map(({ note }) => ({ path: note.path, title: note.title, ...snippet(note.text, words) }));
}

/**
 * The body line holding the most of the words (the first such line; else the first non-empty
 * line), with its matches marked.
 */
export function snippet(
  text: string,
  words: string[],
): { snippet: string; marks: [number, number][] } {
  const body = text.slice(splitFrontmatter(text).length);
  const lines = body
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let line = lines[0] ?? "";
  let best = 0;
  for (const l of lines) {
    const lower = l.toLowerCase();
    const n = words.filter((w) => lower.includes(w)).length;
    if (n > best) {
      best = n;
      line = l;
    }
  }
  // Keep the snippet short, centred near the first match.
  let s = line;
  const first = Math.min(...words.map((w) => s.toLowerCase().indexOf(w)).filter((i) => i >= 0));
  if (s.length > 140) {
    const start = Number.isFinite(first) ? Math.max(0, first - 50) : 0;
    s =
      (start > 0 ? "…" : "") + s.slice(start, start + 140) + (start + 140 < line.length ? "…" : "");
  }
  const marks: [number, number][] = [];
  const lower = s.toLowerCase();
  for (const w of words) {
    for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + w.length))
      marks.push([i, i + w.length]);
  }
  marks.sort((a, b) => a[0] - b[0]);
  // Merge overlaps so the UI can slice in order.
  const merged: [number, number][] = [];
  for (const m of marks) {
    const last = merged.at(-1);
    if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
    else merged.push([...m]);
  }
  return { snippet: s, marks: merged };
}
