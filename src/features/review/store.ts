import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { type FlashCard, isFlashcardNote, parseCards } from "./cards";
import {
  emptyReview,
  parseReview,
  REVIEW_PATH,
  type ReviewFile,
  serializeReview,
} from "./schedule";

// Reading and saving `.axisnotes/review/cards.json`. Every change reads the file again
// first, so a review made in another window isn't lost.

export async function readReview(): Promise<ReviewFile> {
  try {
    return parseReview((await backend.readFile(REVIEW_PATH)).content);
  } catch (e) {
    if (isBackendError(e) && e.code === "NotFound") return emptyReview();
    throw e;
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Apply `fn` to the file as it is on disk now and save it (one change at a time). */
export function changeReview(fn: (f: ReviewFile) => ReviewFile): Promise<ReviewFile> {
  const run = queue.then(async () => {
    const root = useAppStore.getState().vault?.root;
    if (!root) throw new Error("Open a vault first.");
    const before = await readReview();
    const next = fn(before);
    if (next !== before) await backend.writeFile(REVIEW_PATH, serializeReview(next));
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

/** The cards of every note tagged #flashcards, or of one note. */
export async function collectCards(path?: string): Promise<FlashCard[]> {
  const records = await backend.noteRecords();
  const paths = records
    .filter((r) => isFlashcardNote(r.tags) && (!path || r.path === path))
    .map((r) => r.path);
  const out: FlashCard[] = [];
  for (const p of paths) {
    try {
      out.push(...parseCards(p, (await backend.readFile(p)).content));
    } catch {
      // A note that went away since the index listed it has no cards.
    }
  }
  return out;
}
