import { createEmptyCard, fsrs, type Card, type Grade, Rating, State } from "ts-fsrs";
import type { FlashCard } from "./cards";

// Spaced repetition (T-323) with FSRS (`ts-fsrs`, MIT). Review state and history are kept
// outside the notes, in `.axisnotes/review/cards.json`, never written into a note. A card
// is matched by its note and the hash of its front; when a note moves, its cards are
// found again by hash. Cards that can't be found any more keep their history.

export const REVIEW_PATH = ".axisnotes/review/cards.json";
/** Review log entries kept per card. */
export const MAX_LOG = 100;
/** New cards one session introduces, at most. */
export const NEW_PER_SESSION = 20;

export const GRADES = [
  { rating: Rating.Again, label: "Again", key: "1" },
  { rating: Rating.Hard, label: "Hard", key: "2" },
  { rating: Rating.Good, label: "Good", key: "3" },
  { rating: Rating.Easy, label: "Easy", key: "4" },
] as const;

/** The FSRS state, as JSON. */
export interface SavedState {
  due: string;
  stability: number;
  difficulty: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: State;
  last_review?: string;
}

export interface ReviewEntry {
  /** ISO time of the review. */
  at: string;
  rating: Grade;
  /** The state the card was in before it. */
  state: State;
  /** When it was due next after it. */
  due: string;
}

export interface SavedCard {
  path: string;
  hash: string;
  /** The front's start, to show a card that can't be found any more. */
  front: string;
  fsrs: SavedState;
  /** Oldest first, at most `MAX_LOG`. */
  log: ReviewEntry[];
}

export interface ReviewFile {
  version: 1;
  cards: Record<string, SavedCard>;
}

export const emptyReview = (): ReviewFile => ({ version: 1, cards: {} });

const scheduler = fsrs({ enable_fuzz: false });

const toSaved = (c: Card): SavedState => ({
  due: c.due.toISOString(),
  stability: c.stability,
  difficulty: c.difficulty,
  scheduled_days: c.scheduled_days,
  learning_steps: c.learning_steps,
  reps: c.reps,
  lapses: c.lapses,
  state: c.state,
  ...(c.last_review ? { last_review: c.last_review.toISOString() } : {}),
});

const fromSaved = (s: SavedState): Card => ({
  ...s,
  due: new Date(s.due),
  last_review: s.last_review ? new Date(s.last_review) : undefined,
});

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function validState(v: unknown): v is SavedState {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.due === "string" &&
    !Number.isNaN(Date.parse(s.due)) &&
    [
      "stability",
      "difficulty",
      "scheduled_days",
      "learning_steps",
      "reps",
      "lapses",
      "state",
    ].every((k) => num(s[k]))
  );
}

/** Read the review file; entries that don't make sense are left out. */
export function parseReview(text: string): ReviewFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`${REVIEW_PATH} isn't valid JSON; fix or remove it to review again.`);
  }
  const out = emptyReview();
  const cards = (v as { cards?: unknown })?.cards;
  if (!cards || typeof cards !== "object") return out;
  for (const [id, c] of Object.entries(cards as Record<string, unknown>)) {
    const r = c as Partial<SavedCard>;
    if (typeof r?.path !== "string" || typeof r.hash !== "string" || !validState(r.fsrs)) continue;
    out.cards[id] = {
      path: r.path,
      hash: r.hash,
      front: typeof r.front === "string" ? r.front : "",
      fsrs: r.fsrs,
      log: Array.isArray(r.log) ? r.log.slice(-MAX_LOG) : [],
    };
  }
  return out;
}

export const serializeReview = (f: ReviewFile) => JSON.stringify(f, null, 2) + "\n";

/**
 * Give cards whose note moved their history back: a saved card that no card in the vault
 * matches any more, with the same front as a card that has no history, moves to it.
 * Returns the file unchanged (the same object) when nothing moved.
 */
export function followMoves(file: ReviewFile, cards: FlashCard[]): ReviewFile {
  const current = new Set(cards.map((c) => c.id));
  const orphans = Object.entries(file.cards).filter(([id]) => !current.has(id));
  if (!orphans.length) return file;
  let next = file;
  for (const c of cards) {
    if (next.cards[c.id]) continue;
    const i = orphans.findIndex(([, s]) => s.hash === c.hash);
    if (i === -1) continue;
    const [oldId, saved] = orphans.splice(i, 1)[0]!;
    if (next === file) next = { ...file, cards: { ...file.cards } };
    delete next.cards[oldId];
    next.cards[c.id] = { ...saved, path: c.path };
  }
  return next;
}

/** Saved cards that no card in the vault matches (their history is kept). */
export function missingCards(file: ReviewFile, cards: FlashCard[]): number {
  const current = new Set(cards.map((c) => c.id));
  return Object.keys(file.cards).filter((id) => !current.has(id)).length;
}

export interface Queue {
  /** Due cards (most overdue first), then new ones. */
  cards: FlashCard[];
  due: number;
  new: number;
  /** When the next card not in the queue is due, if any. */
  next: Date | null;
}

/** The cards to review now. */
export function reviewQueue(cards: FlashCard[], file: ReviewFile, now: Date): Queue {
  const due: { c: FlashCard; at: number }[] = [];
  const fresh: FlashCard[] = [];
  let next: number | null = null;
  for (const c of cards) {
    const s = file.cards[c.id];
    if (!s) {
      fresh.push(c);
      continue;
    }
    const at = Date.parse(s.fsrs.due);
    if (at <= now.getTime()) due.push({ c, at });
    else next = next === null ? at : Math.min(next, at);
  }
  due.sort((a, b) => a.at - b.at);
  const newOnes = fresh.slice(0, NEW_PER_SESSION);
  return {
    cards: [...due.map((d) => d.c), ...newOnes],
    due: due.length,
    new: newOnes.length,
    next: next === null ? null : new Date(next),
  };
}

/** Record a review of `card`: its next due time and a log entry. */
export function grade(file: ReviewFile, card: FlashCard, rating: Grade, now: Date): ReviewFile {
  const saved = file.cards[card.id];
  const before = saved ? fromSaved(saved.fsrs) : createEmptyCard(now);
  const { card: after } = scheduler.next(before, now, rating);
  const log = [
    ...(saved?.log ?? []),
    { at: now.toISOString(), rating, state: before.state, due: after.due.toISOString() },
  ].slice(-MAX_LOG);
  return {
    ...file,
    cards: {
      ...file.cards,
      [card.id]: {
        path: card.path,
        hash: card.hash,
        front: card.front.slice(0, 120),
        fsrs: toSaved(after),
        log,
      },
    },
  };
}

/** "1m", "10m", "3h", "8d", "2mo", "1.5y": how long until a card is due. */
export function interval(from: Date, to: Date): string {
  const min = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60000));
  if (min < 60) return `${min}m`;
  const h = min / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d`;
  if (d < 365) return `${Math.round(d / 30)}mo`;
  return `${Math.round((d / 365) * 10) / 10}y`;
}

/** When each grade would bring the card back, as `interval` labels. */
export function previews(file: ReviewFile, card: FlashCard, now: Date): Record<Grade, string> {
  const saved = file.cards[card.id];
  const before = saved ? fromSaved(saved.fsrs) : createEmptyCard(now);
  const preview = scheduler.repeat(before, now);
  const out = {} as Record<Grade, string>;
  for (const g of GRADES) out[g.rating] = interval(now, preview[g.rating].card.due);
  return out;
}
