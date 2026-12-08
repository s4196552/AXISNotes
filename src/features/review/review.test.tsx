import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Rating, State } from "ts-fsrs";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { isFlashcardNote, parseCards } from "./cards";
import {
  emptyReview,
  followMoves,
  grade,
  interval,
  missingCards,
  parseReview,
  previews,
  REVIEW_PATH,
  reviewQueue,
} from "./schedule";
import { ReviewCards } from "./ReviewCards";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const NOTE = [
  "---",
  "tags: [flashcards]",
  "---",
  "What makes ATP?::Mitochondria",
  "- Capital of France:::Paris",
  "",
  "```",
  "not::a card",
  "```",
  "#flashcards/bio",
  "What are the stages",
  "of mitosis?",
  "?",
  "Prophase, metaphase,",
  "anaphase, telophase",
  "",
  "Ribosome",
  "??",
  "Makes proteins",
].join("\n");

describe("flashcards in notes", () => {
  it("reads the Obsidian Spaced Repetition syntax, outside code", () => {
    const cards = parseCards("Bio.md", NOTE);
    expect(cards.map((c) => [c.front, c.back, c.line])).toEqual([
      ["What makes ATP?", "Mitochondria", 3],
      ["Capital of France", "Paris", 4],
      ["Paris", "Capital of France", 4],
      ["What are the stages\nof mitosis?", "Prophase, metaphase,\nanaphase, telophase", 10],
      ["Ribosome", "Makes proteins", 16],
      ["Makes proteins", "Ribosome", 18],
    ]);
    // The id follows the question, not its line.
    expect(parseCards("Bio.md", "\n\n" + NOTE)[0]!.id).toBe(cards[0]!.id);
  });

  it("only notes tagged #flashcards hold cards", () => {
    expect(isFlashcardNote(["flashcards"])).toBe(true);
    expect(isFlashcardNote(["flashcards/bio"])).toBe(true);
    expect(isFlashcardNote(["flashcardsx", "bio"])).toBe(false);
  });
});

describe("FSRS scheduling", () => {
  const now = new Date("2026-12-09T09:00:00Z");
  const [atp, paris] = parseCards("Bio.md", NOTE);

  it("schedules a review, keeps its history and previews each grade", () => {
    expect(previews(emptyReview(), atp!, now)).toEqual({ 1: "1m", 2: "6m", 3: "10m", 4: "8d" });
    let file = grade(emptyReview(), atp!, Rating.Easy, now);
    const saved = file.cards[atp!.id]!;
    expect(saved.fsrs.state).toBe(State.Review);
    expect(saved.fsrs.due).toBe("2026-12-17T09:00:00.000Z");
    expect(saved.log).toEqual([
      { at: now.toISOString(), rating: Rating.Easy, state: State.New, due: saved.fsrs.due },
    ]);
    const later = new Date("2026-12-18T09:00:00Z");
    file = grade(file, atp!, Rating.Good, later);
    expect(file.cards[atp!.id]!.log).toHaveLength(2);
    expect(Date.parse(file.cards[atp!.id]!.fsrs.due)).toBeGreaterThan(Date.parse(saved.fsrs.due));
    // It survives a save and reload.
    expect(parseReview(JSON.stringify(file))).toEqual(file);
  });

  it("queues due cards first, then new ones, and says when the next is due", () => {
    const file = grade(emptyReview(), atp!, Rating.Easy, now);
    const q = reviewQueue([atp!, paris!], file, now);
    expect(q.cards).toEqual([paris]);
    expect([q.due, q.new]).toEqual([0, 1]);
    expect(q.next?.toISOString()).toBe("2026-12-17T09:00:00.000Z");
    expect(reviewQueue([atp!, paris!], file, new Date("2026-12-20T00:00:00Z")).cards).toEqual([
      atp,
      paris,
    ]);
  });

  it("history follows a note that moved, and is kept for cards that are gone", () => {
    const file = grade(emptyReview(), atp!, Rating.Good, now);
    const [moved] = parseCards("School/Bio.md", NOTE);
    const next = followMoves(file, [moved!]);
    expect(Object.keys(next.cards)).toEqual([moved!.id]);
    expect(next.cards[moved!.id]!.path).toBe("School/Bio.md");
    expect(followMoves(next, [moved!])).toBe(next);
    expect(missingCards(next, [])).toBe(1);
  });

  it("a review file that isn't JSON is an error; bad entries are left out", () => {
    expect(() => parseReview("{")).toThrow(/isn't valid JSON/);
    expect(parseReview('{"cards":{"a":{"path":"x","hash":"y","fsrs":{"due":"no"}}}}')).toEqual(
      emptyReview(),
    );
  });

  it("labels intervals", () => {
    const at = (ms: number) => new Date(now.getTime() + ms);
    expect(interval(now, at(30_000))).toBe("1m");
    expect(interval(now, at(3 * 3600_000))).toBe("3h");
    expect(interval(now, at(45 * 86400_000))).toBe("2mo");
    expect(interval(now, at(500 * 86400_000))).toBe("1.4y");
  });
});

describe("Review flashcards", () => {
  beforeEach(async () => {
    h.b = createMemoryBackend({ "Bio.md": NOTE, "Other.md": "Not::a flashcard note" });
    await h.b.openVault("/v");
    useAppStore.setState({ vault: { root: "/v", name: "v" } });
  });

  it("shows each card, grades it and saves the review outside the note", async () => {
    render(<ReviewCards onClose={() => {}} />);
    expect(await screen.findByLabelText("Question")).toHaveTextContent("What makes ATP?");
    expect(screen.getByLabelText("Cards left")).toHaveTextContent("6 left");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: " " });
    expect(screen.getByLabelText("Answer")).toHaveTextContent("Mitochondria");
    fireEvent.click(screen.getByRole("button", { name: /Easy/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Question")).toHaveTextContent("Capital of France"),
    );
    const saved = parseReview((await h.b.readFile(REVIEW_PATH)).content);
    expect(Object.values(saved.cards).map((c) => c.front)).toEqual(["What makes ATP?"]);
    expect((await h.b.readFile("Bio.md")).content).toBe(NOTE);

    // "Again" brings the card back later in the session.
    fireEvent.click(screen.getByRole("button", { name: /Show answer/ }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "1" });
    await waitFor(() => expect(screen.getByLabelText("Cards left")).toHaveTextContent("5 left"));
  });

  it("explains how to write cards when there are none", async () => {
    h.b = createMemoryBackend({ "Other.md": "Not::a card" });
    await h.b.openVault("/v");
    render(<ReviewCards onClose={() => {}} />);
    expect(await screen.findByRole("status")).toHaveTextContent("No flashcards yet");
  });
});
