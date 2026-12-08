import { splitFrontmatter } from "../../lib/markdown";

// Flashcards written in notes, in the Obsidian Spaced Repetition plugin's syntax, so
// vaults move between the two apps. Only notes tagged #flashcards (or a nested tag such
// as #flashcards/biology) are read. The notes are never rewritten: review state lives
// in `.axisnotes/review/cards.json` (see schedule.ts).
//
//   Question::Answer          one card
//   Question:::Answer         two cards, one each way
//   Question                  a card over several lines: the lines above `?` are the
//   ?                         front, the lines below (to the next blank line) the back;
//   Answer                    `??` makes a second card the other way round

export const FLASHCARD_TAG = "flashcards";

export interface FlashCard {
  /** Note path and a hash of the front: stays the same while the question does. */
  id: string;
  path: string;
  /** FNV-1a of the front, so a card can be found again after its note moves. */
  hash: string;
  front: string;
  back: string;
  /** The card's first line in the note, 0-based (frontmatter included). */
  line: number;
}

/** Whether a note's tags (lowercase, without `#`) make it a flashcard note. */
export function isFlashcardNote(tags: string[]): boolean {
  return tags.some((t) => t === FLASHCARD_TAG || t.startsWith(`${FLASHCARD_TAG}/`));
}

/** FNV-1a, as hex: stable, and the same in every app version. */
export function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const cardId = (path: string, hash: string) => `${path}#${hash}`;

const LIST_MARK = /^([-*+]|\d+[.)])\s+(\[.\]\s+)?/;
const TAG_ONLY = /^(\s*#[\p{L}\p{N}_/-]+)+\s*$/u;

function card(path: string, front: string, back: string, line: number): FlashCard | null {
  const f = front.trim().replace(LIST_MARK, "");
  const b = back.trim();
  if (!f || !b) return null;
  const hash = fnv(f);
  return { id: cardId(path, hash), path, hash, front: f, back: b, line };
}

/** The cards in a note's text. A repeated front is kept once. */
export function parseCards(path: string, text: string): FlashCard[] {
  const { length } = splitFrontmatter(text);
  const body = text.slice(length);
  const offset = text.slice(0, length).split("\n").length - 1;
  const lines = body.split(/\r?\n/);
  const out: FlashCard[] = [];
  const push = (c: FlashCard | null) => {
    if (c && !out.some((o) => o.id === c.id)) out.push(c);
  };
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (t === "?" || t === "??") {
      // The paragraph above is the front, the lines below up to a blank line the back.
      let start = i;
      while (start > 0 && lines[start - 1]!.trim() && !/^(```|~~~)/.test(lines[start - 1]!.trim()))
        start--;
      const frontLines = lines.slice(start, i).filter((l) => !TAG_ONLY.test(l));
      let end = i + 1;
      while (end < lines.length && lines[end]!.trim()) end++;
      const front = frontLines.join("\n");
      const back = lines.slice(i + 1, end).join("\n");
      const at = offset + start + (lines.slice(start, i).length - frontLines.length);
      push(card(path, front, back, at));
      if (t === "??") push(card(path, back, front, offset + i + 1));
      i = end - 1;
      continue;
    }
    // A list item's marker isn't part of either side.
    const item = t.replace(LIST_MARK, "");
    const reversed = item.indexOf(":::");
    if (reversed > 0) {
      const front = item.slice(0, reversed);
      const back = item.slice(reversed + 3);
      push(card(path, front, back, offset + i));
      push(card(path, back, front, offset + i));
      continue;
    }
    const single = item.indexOf("::");
    if (single > 0) push(card(path, item.slice(0, single), item.slice(single + 2), offset + i));
  }
  return out;
}
