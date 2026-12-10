import { describe, expect, it } from "vitest";
import { Rating } from "ts-fsrs";
import { MemoryFs } from "./memoryFs";
import { collectCards, decks, gradeCard, readReview, REVIEW_PATH, sessionCards } from "./review";
import { Vault } from "./vault";

const NOW = new Date(2026, 11, 10, 9, 0);

function seed(extra: Record<string, string> = {}) {
  return new MemoryFs({
    "Bio/Cells.md":
      "---\ntags: [flashcards/biology]\n---\n# Cells\n\nMitochondria::Makes ATP\n- Nucleus:::Holds DNA\n",
    "Spanish.md": "#flashcards\n\nPerro::Dog\n\nWhat is a cat?\n?\nGato\n",
    "Plain.md": "Not cards::ignored, no tag\n",
    ...extra,
  });
}

describe("phone flashcards", () => {
  it("reads cards only from notes tagged #flashcards, with the desktop's syntax", async () => {
    const vault = await Vault.open(seed(), () => NOW);
    const cards = collectCards(vault.index);
    expect(cards.map((c) => `${c.front} → ${c.back}`)).toEqual([
      "Mitochondria → Makes ATP",
      "Nucleus → Holds DNA",
      "Holds DNA → Nucleus",
      "Perro → Dog",
      "What is a cat? → Gato",
    ]);
    const d = decks(vault.index, await readReview(vault.fs), NOW);
    expect(d.map((x) => [x.path, x.cards, x.due, x.new])).toEqual([
      ["", 5, 0, 5],
      ["Bio/Cells.md", 3, 0, 3],
      ["Spanish.md", 2, 0, 2],
    ]);
  });

  it("saves a review with its history in .axisnotes/review/cards.json", async () => {
    const vault = await Vault.open(seed(), () => NOW);
    const { cards, queue } = sessionCards(vault.index, await readReview(vault.fs), NOW);
    const card = queue.cards[0]!;
    await gradeCard(vault.fs, card, Rating.Good, cards, NOW);
    const later = new Date(NOW.getTime() + 60_000);
    const file = await gradeCard(vault.fs, card, Rating.Good, cards, later);
    const saved = file.cards[card.id]!;
    expect(saved.log.map((l) => l.rating)).toEqual([Rating.Good, Rating.Good]);
    expect(Date.parse(saved.fsrs.due)).toBeGreaterThan(later.getTime());
    // What's on disk is what was returned.
    expect((await readReview(vault.fs)).cards[card.id]!.log).toHaveLength(2);
    const after = sessionCards(vault.index, file, later).queue;
    expect(after.cards.map((c) => c.id)).not.toContain(card.id);
  });

  it("keeps a review the desktop saved since the phone last read the file", async () => {
    const fs = seed();
    const vault = await Vault.open(fs, () => NOW);
    const { cards } = sessionCards(vault.index, await readReview(fs), NOW);
    const [a, b] = cards;
    // The desktop (synced in) reviews card b while the phone shows card a.
    const desktop = await gradeCard(fs, b!, Rating.Easy, cards, NOW);
    await fs.write(REVIEW_PATH, JSON.stringify(desktop));
    const file = await gradeCard(fs, a!, Rating.Again, cards, NOW);
    expect(Object.keys(file.cards).sort()).toEqual([a!.id, b!.id].sort());
  });

  it("gives a card's history back when its note moved", async () => {
    const fs = seed();
    let vault = await Vault.open(fs, () => NOW);
    const { cards } = sessionCards(vault.index, await readReview(fs), NOW);
    const perro = cards.find((c) => c.front === "Perro")!;
    await gradeCard(fs, perro, Rating.Good, cards, NOW);
    // Moved on the desktop and synced to the phone.
    await fs.move("Spanish.md", "Languages/Spanish.md");
    vault = await Vault.open(fs, () => NOW);
    const moved = sessionCards(vault.index, await readReview(fs), NOW);
    const again = moved.cards.find((c) => c.front === "Perro")!;
    expect(again.path).toBe("Languages/Spanish.md");
    const file = await gradeCard(fs, again, Rating.Good, moved.cards, NOW);
    expect(file.cards[again.id]!.log).toHaveLength(2);
    expect(file.cards[perro.id]).toBeUndefined();
  });

  it("refuses to overwrite a review file it can't read", async () => {
    const fs = seed({ [REVIEW_PATH]: "{ not json" });
    const vault = await Vault.open(fs, () => NOW);
    await expect(readReview(vault.fs)).rejects.toThrow(/isn't valid JSON/);
    const cards = collectCards(vault.index);
    await expect(gradeCard(fs, cards[0]!, Rating.Good, cards, NOW)).rejects.toThrow();
    expect(await fs.read(REVIEW_PATH)).toBe("{ not json");
  });
});
