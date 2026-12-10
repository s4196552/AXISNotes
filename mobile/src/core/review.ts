import { type FlashCard, isFlashcardNote, parseCards } from "@axis/features/review/cards";
import {
  emptyReview,
  followMoves,
  grade,
  parseReview,
  REVIEW_PATH,
  type ReviewFile,
  reviewQueue,
  serializeReview,
} from "@axis/features/review/schedule";
import type { Grade } from "ts-fsrs";
import type { VaultFs } from "./fs";
import type { VaultIndex } from "./vaultIndex";

// Flashcard review on the phone, with the desktop's rules and file: cards come from notes
// tagged #flashcards (Obsidian Spaced Repetition syntax), and their FSRS state and history
// live in `.axisnotes/review/cards.json`. Every change reads that file again first, so a
// review made on the desktop (and synced here) since the phone last read it isn't lost.

export { GRADES, previews, REVIEW_PATH } from "@axis/features/review/schedule";
export type { FlashCard } from "@axis/features/review/cards";
export type { ReviewFile } from "@axis/features/review/schedule";

/** Notes tagged #flashcards (or a nested tag), by path. */
export function flashcardNotes(index: VaultIndex): string[] {
  return [...index.notes.values()]
    .filter((n) => isFlashcardNote(n.tags))
    .map((n) => n.path)
    .sort((a, b) => a.localeCompare(b));
}

/** The cards of every flashcard note, or of one. */
export function collectCards(index: VaultIndex, path?: string): FlashCard[] {
  const out: FlashCard[] = [];
  for (const p of flashcardNotes(index)) {
    if (path && p !== path) continue;
    const note = index.notes.get(p);
    if (note) out.push(...parseCards(p, note.text));
  }
  return out;
}

export async function readReview(fs: VaultFs): Promise<ReviewFile> {
  if (!(await fs.stat(REVIEW_PATH))) return emptyReview();
  return parseReview(await fs.read(REVIEW_PATH));
}

const queues = new WeakMap<VaultFs, Promise<unknown>>();

/** Apply `fn` to the review file as it is now and save it; one change at a time per vault. */
export function changeReview(fs: VaultFs, fn: (f: ReviewFile) => ReviewFile): Promise<ReviewFile> {
  const run = (queues.get(fs) ?? Promise.resolve()).then(async () => {
    const before = await readReview(fs);
    const next = fn(before);
    if (next !== before) await fs.write(REVIEW_PATH, serializeReview(next));
    return next;
  });
  queues.set(
    fs,
    run.catch(() => undefined),
  );
  return run;
}

/** Record a review of `card` (and keep moved notes' history: see `followMoves`). */
export function gradeCard(
  fs: VaultFs,
  card: FlashCard,
  rating: Grade,
  cards: FlashCard[],
  now: Date,
): Promise<ReviewFile> {
  return changeReview(fs, (f) => grade(followMoves(f, cards), card, rating, now));
}

export interface Deck {
  /** A note's path, or "" for every flashcard note. */
  path: string;
  cards: number;
  due: number;
  new: number;
}

/** Card counts per flashcard note, plus the whole vault first. */
export function decks(index: VaultIndex, file: ReviewFile, now: Date): Deck[] {
  const all = collectCards(index);
  const synced = followMoves(file, all);
  const count = (path: string, cards: FlashCard[]): Deck => {
    const q = reviewQueue(cards, synced, now);
    return { path, cards: cards.length, due: q.due, new: q.new };
  };
  const byNote = new Map<string, FlashCard[]>();
  for (const c of all) byNote.set(c.path, [...(byNote.get(c.path) ?? []), c]);
  return [count("", all), ...[...byNote].map(([p, cs]) => count(p, cs))];
}

/** The cards to review now (due first, then up to the session's new cards). */
export function sessionCards(index: VaultIndex, file: ReviewFile, now: Date, path?: string) {
  const cards = collectCards(index, path);
  return { cards, queue: reviewQueue(cards, followMoves(file, cards), now) };
}
