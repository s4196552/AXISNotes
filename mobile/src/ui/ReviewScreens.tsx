import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Grade } from "ts-fsrs";
import { interval } from "@axis/features/review/schedule";
import { stem } from "../core/paths";
import {
  decks,
  type Deck,
  type FlashCard,
  GRADES,
  gradeCard,
  previews,
  readReview,
  type ReviewFile,
  sessionCards,
} from "../core/review";
import { Markdown } from "./Markdown";
import { followLink, openNote, openReview, openTag } from "./navigation";
import { usePalette } from "./theme";
import { useVault } from "./vaultStore";

// Flashcards on the phone, sharing the desktop's cards and history: the Cards tab lists
// each #flashcards note with what's due, and a session shows one card at a time to grade.

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The Cards tab: every flashcard note, with its due and new cards. */
export function DecksScreen() {
  const vault = useVault();
  const c = usePalette();
  const [file, setFile] = useState<ReviewFile | null>(null);
  const [error, setError] = useState("");

  // Read the review file each time the tab shows: a session or the desktop may have changed it.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      readReview(vault.fs)
        .then((f) => alive && (setFile(f), setError("")))
        .catch((e: unknown) => alive && setError(errorText(e)));
      return () => {
        alive = false;
      };
    }, [vault]),
  );

  const list = file ? decks(vault.index, file, new Date()) : [];
  const all = list[0];

  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      {error ? <Text style={[s.message, { color: c.danger }]}>{error}</Text> : null}
      {file && all && all.cards === 0 ? (
        <Text style={[s.message, { color: c.muted }]}>
          No flashcards yet. Tag a note #flashcards and write cards in it as{"\n"}
          Question::Answer
        </Text>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(d) => d.path || "*"}
          ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: c.border }]} />}
          renderItem={({ item }) => <DeckRow deck={item} />}
        />
      )}
    </View>
  );
}

function DeckRow({ deck }: { deck: Deck }) {
  const c = usePalette();
  const ready = deck.due + Math.min(deck.new, 20);
  return (
    <Pressable
      onPress={() => openReview(deck.path || undefined)}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.surface }]}
      accessibilityRole="button"
      accessibilityLabel={`${deck.path ? stem(deck.path) : "All flashcards"}: ${deck.due} due, ${deck.new} new`}
    >
      <View style={s.fill}>
        <Text style={[s.title, { color: c.text }, !deck.path && { fontWeight: "700" }]}>
          {deck.path ? stem(deck.path) : "All flashcards"}
        </Text>
        <Text style={[s.detail, { color: c.muted }]}>
          {deck.cards} {deck.cards === 1 ? "card" : "cards"}
          {deck.path && deck.path.includes("/")
            ? ` · ${deck.path.slice(0, deck.path.lastIndexOf("/"))}`
            : ""}
        </Text>
      </View>
      <View style={s.counts}>
        {deck.due ? <Count n={deck.due} label="due" color={c.accent} /> : null}
        {deck.new ? <Count n={deck.new} label="new" color={c.link} /> : null}
        {!ready ? <Text style={{ color: c.faint }}>Done</Text> : null}
      </View>
    </Pressable>
  );
}

function Count({ n, label, color }: { n: number; label: string; color: string }) {
  return (
    <Text style={{ color, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
      {n} <Text style={{ fontWeight: "400" }}>{label}</Text>
    </Text>
  );
}

/** A card graded "Again" (or still learning) comes back this session if due this soon. */
const AGAIN_WITHIN_MS = 20 * 60_000;

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      file: ReviewFile;
      all: FlashCard[];
      cards: FlashCard[];
      at: number;
      shown: boolean;
      reviewed: number;
      next: number | null;
    };

/** One review session: the cards due now (all notes, or one note's). */
export function ReviewScreen({ path }: { path?: string }) {
  const vault = useVault();
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const file = await readReview(vault.fs);
      const now = new Date();
      const { cards, queue } = sessionCards(vault.index, file, now, path);
      if (alive)
        setPhase({
          kind: "ready",
          file,
          all: cards,
          cards: queue.cards,
          at: 0,
          shown: false,
          reviewed: 0,
          next: queue.next ? queue.next.getTime() : null,
        });
    })().catch((e: unknown) => alive && setPhase({ kind: "error", message: errorText(e) }));
    return () => {
      alive = false;
    };
    // The session's cards are picked once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const current = phase.kind === "ready" ? phase.cards[phase.at] : undefined;

  async function rate(rating: Grade) {
    if (phase.kind !== "ready" || !current || busy) return;
    setBusy(true);
    const now = new Date();
    try {
      const file = await gradeCard(vault.fs, current, rating, phase.all, now);
      const due = Date.parse(file.cards[current.id]!.fsrs.due);
      const again = due - now.getTime() < AGAIN_WITHIN_MS;
      const later = phase.all
        .map((x) => file.cards[x.id])
        .filter((x) => x !== undefined)
        .map((x) => Date.parse(x.fsrs.due))
        .filter((t) => t > now.getTime());
      setPhase({
        ...phase,
        file,
        cards: again ? [...phase.cards, current] : phase.cards,
        at: phase.at + 1,
        shown: false,
        reviewed: phase.reviewed + 1,
        next: later.length ? Math.min(...later) : null,
      });
    } catch (e) {
      setPhase({ kind: "error", message: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const title = path ? stem(path) : "Review";
  if (phase.kind !== "ready")
    return (
      <View style={[s.fill, { backgroundColor: c.bg }]}>
        <Stack.Screen options={{ title }} />
        <Text style={[s.message, { color: phase.kind === "error" ? c.danger : c.muted }]}>
          {phase.kind === "error"
            ? `Couldn't use the review file: ${phase.message}\nIt's left as it is.`
            : "Loading…"}
        </Text>
      </View>
    );

  const left = phase.cards.length - phase.at;
  const times = current ? previews(phase.file, current, new Date()) : null;
  const md = (text: string, from: string) => (
    <Markdown
      text={text}
      isResolved={(t) => vault.index.resolve(t, from) !== null}
      onOpenLink={(t) => void followLink(vault, t, from)}
      onOpenTag={openTag}
      onToggleTask={() => undefined}
    />
  );

  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <Stack.Screen options={{ title }} />
      {!current ? (
        <View style={s.done}>
          <Text style={[s.doneTitle, { color: c.text }]}>
            {phase.reviewed ? "All done for now" : "Nothing to review now"}
          </Text>
          <Text style={[s.detail, { color: c.muted, textAlign: "center" }]}>
            {phase.reviewed ? `${phase.reviewed} reviewed. ` : ""}
            {phase.next
              ? `The next card is due in ${interval(new Date(), new Date(phase.next))}.`
              : phase.all.length === 0
                ? "There are no cards here yet."
                : ""}
          </Text>
        </View>
      ) : (
        <>
          <Text style={[s.progress, { color: c.muted }]}>
            {left} left{phase.reviewed ? ` · ${phase.reviewed} reviewed` : ""}
          </Text>
          <ScrollView contentContainerStyle={s.card}>
            {md(current.front, current.path)}
            {phase.shown ? (
              <>
                <View style={[s.rule, { backgroundColor: c.border }]} />
                {md(current.back, current.path)}
              </>
            ) : null}
            <Pressable onPress={() => openNote(current.path)} hitSlop={8} style={s.source}>
              <Text style={{ color: c.faint }}>From {stem(current.path)}</Text>
            </Pressable>
          </ScrollView>
          <View
            style={[
              s.actions,
              {
                borderTopColor: c.border,
                backgroundColor: c.surface,
                paddingBottom: 12 + insets.bottom,
              },
            ]}
          >
            {!phase.shown ? (
              <Pressable
                onPress={() => setPhase({ ...phase, shown: true })}
                style={[s.big, { backgroundColor: c.accent }]}
                accessibilityRole="button"
              >
                <Text style={[s.bigText, { color: c.accentText }]}>Show answer</Text>
              </Pressable>
            ) : (
              GRADES.map((g) => (
                <Pressable
                  key={g.rating}
                  disabled={busy}
                  onPress={() => void rate(g.rating)}
                  style={({ pressed }) => [
                    s.grade,
                    { backgroundColor: c.bg, borderColor: c.border },
                    pressed && { opacity: 0.6 },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`${g.label}, back in ${times?.[g.rating] ?? ""}`}
                >
                  <Text style={[s.gradeLabel, { color: g.label === "Again" ? c.danger : c.text }]}>
                    {g.label}
                  </Text>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{times?.[g.rating]}</Text>
                </Pressable>
              ))
            )}
          </View>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  message: { textAlign: "center", marginTop: 48, fontSize: 15, paddingHorizontal: 24 },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12 },
  title: { fontSize: 16, fontWeight: "500" },
  detail: { fontSize: 13, marginTop: 2 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  counts: { alignItems: "flex-end", gap: 2, marginLeft: 12 },
  progress: { textAlign: "center", paddingTop: 10, fontSize: 13 },
  card: { padding: 20, paddingBottom: 40 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 18 },
  source: { marginTop: 24 },
  actions: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  big: { flex: 1, alignItems: "center", paddingVertical: 14, borderRadius: 10 },
  bigText: { fontSize: 17, fontWeight: "700" },
  grade: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  gradeLabel: { fontSize: 15, fontWeight: "700" },
  done: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  doneTitle: { fontSize: 20, fontWeight: "700" },
});
