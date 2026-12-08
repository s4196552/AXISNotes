import { useEffect, useState } from "react";
import { GraduationCap, X } from "lucide-react";
import type { Grade } from "ts-fsrs";
import { isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { noteName } from "../../lib/markdown";
import type { FlashCard } from "./cards";
import {
  followMoves,
  grade,
  GRADES,
  interval,
  missingCards,
  previews,
  type Queue,
  reviewQueue,
  type ReviewFile,
} from "./schedule";
import { changeReview, collectCards } from "./store";
import "./review.css";

// Review flashcards (T-323): the cards due now from notes tagged #flashcards, one at a
// time. Show the answer (Space), then grade it 1–4; FSRS picks when it comes back.

/** A card graded "Again" (or still learning) comes back this session if due this soon. */
const AGAIN_WITHIN_MS = 20 * 60_000;

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      file: ReviewFile;
      queue: Queue;
      cards: FlashCard[];
      at: number;
      shown: boolean;
      reviewed: number;
      missing: number;
    };

const errorText = (e: unknown) =>
  isBackendError(e) ? e.message : e instanceof Error ? e.message : String(e);

export function ReviewCards({ path, onClose }: { path?: string; onClose(): void }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const cards = await collectCards(path);
      const file = await changeReview((f) => followMoves(f, cards));
      const queue = reviewQueue(cards, file, new Date());
      if (!alive) return;
      setPhase({
        kind: "ready",
        file,
        queue,
        cards: queue.cards,
        at: 0,
        shown: false,
        reviewed: 0,
        missing: path ? 0 : missingCards(file, cards),
      });
    })().catch((e: unknown) => alive && setPhase({ kind: "error", message: errorText(e) }));
    return () => {
      alive = false;
    };
  }, [path]);

  const current = phase.kind === "ready" ? phase.cards[phase.at] : undefined;

  async function rate(rating: Grade) {
    if (phase.kind !== "ready" || !current || busy) return;
    setBusy(true);
    const now = new Date();
    try {
      const file = await changeReview((f) => grade(f, current, rating, now));
      const due = Date.parse(file.cards[current.id]!.fsrs.due);
      const again = due - now.getTime() < AGAIN_WITHIN_MS;
      setPhase({
        ...phase,
        file,
        cards: again ? [...phase.cards, current] : phase.cards,
        at: phase.at + 1,
        shown: false,
        reviewed: phase.reviewed + 1,
      });
    } catch (e) {
      setPhase({ kind: "error", message: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const show = () => phase.kind === "ready" && setPhase({ ...phase, shown: true });

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return onClose();
    if (phase.kind !== "ready" || !current || e.target instanceof HTMLButtonElement) return;
    if (!phase.shown && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      show();
    } else if (phase.shown) {
      const g = GRADES.find((x) => x.key === e.key);
      if (g) {
        e.preventDefault();
        void rate(g.rating);
      }
    }
  };

  const open = (card: FlashCard) => {
    onClose();
    useAppStore.getState().openFile(card.path);
  };

  const times =
    phase.kind === "ready" && current ? previews(phase.file, current, new Date()) : null;
  const left = phase.kind === "ready" ? phase.cards.length - phase.at : 0;

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal review-cards"
        role="dialog"
        aria-label="Review flashcards"
        tabIndex={-1}
        ref={(el) => el?.focus()}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        <header className="rc-header">
          <GraduationCap size={16} aria-hidden />
          <h2>Review flashcards</h2>
          <span className="muted rc-scope">
            {path ? noteName(path) : "All notes tagged #flashcards"}
          </span>
          {phase.kind === "ready" && current && (
            <span className="muted" aria-label="Cards left">
              {left} left
            </span>
          )}
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {phase.kind === "loading" ? (
          <p className="muted rc-empty">Finding your cards…</p>
        ) : phase.kind === "error" ? (
          <p className="error rc-empty" role="alert">
            {phase.message}
          </p>
        ) : !current ? (
          <div className="rc-empty" role="status">
            {phase.reviewed > 0 ? (
              <p>
                Done: {phase.reviewed} {phase.reviewed === 1 ? "review" : "reviews"}.
              </p>
            ) : phase.queue.cards.length === 0 && !phase.queue.next ? (
              <p>
                No flashcards yet. Tag a note <code>#flashcards</code> and write cards as{" "}
                <code>Question::Answer</code>, <code>Question:::Answer</code> (both ways), or a
                question, a line with <code>?</code>, then the answer.
              </p>
            ) : (
              <p>Nothing is due now.</p>
            )}
            {phase.queue.next && (
              <p className="muted">Next card is due in {interval(new Date(), phase.queue.next)}.</p>
            )}
            {phase.missing > 0 && (
              <p className="muted">
                {phase.missing} reviewed {phase.missing === 1 ? "card is" : "cards are"} no longer
                in your notes; {phase.missing === 1 ? "its" : "their"} history is kept in{" "}
                <code>.axisnotes/review</code>.
              </p>
            )}
          </div>
        ) : (
          <div className="rc-body">
            <div className="rc-card" aria-label="Question">
              {current.front}
            </div>
            {phase.shown ? (
              <>
                <div className="rc-card rc-answer" aria-label="Answer">
                  {current.back}
                </div>
                <div className="rc-grades" role="group" aria-label="How well did you know it?">
                  {GRADES.map((g) => (
                    <button
                      key={g.rating}
                      disabled={busy}
                      title={`Key ${g.key}`}
                      onClick={() => void rate(g.rating)}
                    >
                      {g.label}
                      <span className="muted">{times?.[g.rating]}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <button className="rc-show" onClick={show}>
                Show answer <span className="muted">Space</span>
              </button>
            )}
            <button className="rc-source" onClick={() => open(current)}>
              {noteName(current.path)}
              {phase.file.cards[current.id] ? "" : " · new card"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
