import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { destination } from "../core/ai/gate";
import { askMessages, cleanReply, fixableBody, fixMessages } from "../core/ai/prompts";
import { answerNote, prepare, send, type Answer, type Prepared } from "../core/ai/run";
import { TASK_LABELS, type AiTask } from "../core/ai/settings";
import { dirname, stem } from "../core/paths";
import { addToAiLog, loadAiSettings } from "../platform/aiStore";
import { aiTransport } from "../platform/aiTransport";
import { Button } from "./AiSettingsScreens";
import { Markdown } from "./Markdown";
import { followLink, openNote, openTag } from "./navigation";
import { usePalette } from "./theme";
import { useDialogs } from "./useDialogs";
import { useVault } from "./vaultStore";

// Ask AI about a note, or have it fix spelling and grammar. Before anything is sent the
// screen says where it would go (or why it can't); the rules and the note are read again
// at the moment of sending. Nothing is sent without a tap.

type Phase =
  | { kind: "idle" }
  | { kind: "sending"; to: string }
  | { kind: "answer"; answer: Answer; text: string }
  | { kind: "error"; message: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AiRunScreen({ path, task }: { path: string; task: AiTask }) {
  const c = usePalette();
  const vault = useVault();
  const { ask, element } = useDialogs();
  const [ready, setReady] = useState<Prepared | null>(null);
  const [question, setQuestion] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [note, setNote] = useState("");
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false; // an answer arriving after the screen closed is dropped
    },
    [],
  );

  const messages = useCallback(
    (sources: Parameters<ReturnType<typeof askMessages>>[0]) =>
      task === "ask" ? askMessages(question || "…")(sources) : fixMessages(sources),
    [task, question],
  );

  // Where it would go, worked out again whenever the screen comes into view.
  const check = useCallback(() => {
    void prepare({
      fs: vault.fs,
      transport: aiTransport,
      settings: loadAiSettings(),
      task,
      paths: [path],
      // The question isn't known yet; it only adds a few tokens.
      messages: task === "ask" ? askMessages("") : fixMessages,
    }).then(
      (r) => alive.current && setReady(r),
      (e: unknown) =>
        alive.current &&
        setReady({
          plan: { ok: false, rule: "never", message: message(e) },
          sources: [],
          messages: [],
          tokens: 0,
        }),
    );
  }, [vault, task, path]);
  useFocusEffect(check);

  const go = async () => {
    if (!ready?.plan.ok) return;
    const first = ready.plan.candidates[0]!;
    setPhase({ kind: "sending", to: first.provider.name });
    setNote("");
    try {
      const answer = await send({
        fs: vault.fs,
        transport: aiTransport,
        settings: loadAiSettings(),
        task,
        paths: [path],
        messages,
        log: addToAiLog,
      });
      if (!alive.current) return;
      const text =
        task === "fix"
          ? cleanReply(answer.completion.text, fixableBody(answer.sources[0]!.text).body)
          : answer.completion.text.trim();
      setPhase({ kind: "answer", answer, text });
    } catch (e) {
      if (alive.current) setPhase({ kind: "error", message: message(e) });
    } finally {
      if (alive.current) check();
    }
  };

  const start = () => {
    const limit = loadAiSettings().confirmAboveTokens;
    if (ready && limit > 0 && ready.tokens > limit && ready.plan.ok)
      ask({
        title: "Send a long note?",
        message: `This is about ${ready.tokens.toLocaleString()} tokens, sent to ${ready.plan.candidates[0]!.provider.name}.`,
        confirm: "Send",
        noInput: true,
        onSubmit: () => void go(),
      });
    else void go();
  };

  const saveAnswer = (answer: Answer, text: string) =>
    ask({
      title: "Save the answer as a note",
      initial: `${stem(path)} – answer`,
      confirm: "Save",
      onSubmit: async (name) => {
        if (!name.trim()) return "Give it a name.";
        const created = await vault.createNote(
          dirname(path),
          name,
          answerNote(`${name}.md`, answer, text),
        );
        openNote(created);
      },
    });

  const replace = async (answer: Answer, text: string) => {
    const sent = answer.sources[0]!.text;
    const now = await vault.read(path).catch(() => null);
    if (now !== sent) {
      setNote("The note changed after it was sent, so it was left as it is. Check it again.");
      return;
    }
    const { head } = fixableBody(sent);
    await vault.save(path, head + text, sent);
    router.back();
  };

  const p = ready?.plan;
  const first = p?.ok ? p.candidates[0] : null;
  return (
    <KeyboardAvoidingView
      style={[s.fill, { backgroundColor: c.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
    >
      <Stack.Screen options={{ title: task === "ask" ? "Ask AI" : "Fix spelling" }} />
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        <Text style={[s.hint, { color: c.muted }]}>
          {TASK_LABELS[task]}: “{stem(path)}”
        </Text>
        {!ready ? (
          <ActivityIndicator color={c.accent} />
        ) : !p?.ok ? (
          <View style={[s.banner, { backgroundColor: c.warnBg }]}>
            <Text style={[s.hint, { color: c.warnText }]}>{p?.message}</Text>
            {/No AI provider|Settings → AI/.test(p?.message ?? "") ? (
              <Pressable onPress={() => router.push("/ai-settings")} accessibilityRole="button">
                <Text style={[s.link, { color: c.accent }]}>Open AI settings</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }]}>
            <Text style={[s.label, { color: c.text }]}>
              Goes to {first!.provider.name} · {first!.model}
            </Text>
            <Text style={[s.hint, { color: c.muted }]}>
              {destination(first!)} · about {ready.tokens.toLocaleString()} tokens
              {p.rule === "local" ? " · this note is for local models only" : ""}
            </Text>
            {p.candidates.length > 1 ? (
              <Text style={[s.hint, { color: c.muted }]}>
                If it fails:{" "}
                {p.candidates
                  .slice(1)
                  .map(
                    (x) => `${x.provider.name} (${x.endpoint.local ? "this phone" : "internet"})`,
                  )
                  .join(", then ")}
              </Text>
            ) : null}
          </View>
        )}

        {task === "ask" ? (
          <TextInput
            value={question}
            onChangeText={setQuestion}
            placeholder="What do you want to know about this note?"
            placeholderTextColor={c.faint}
            multiline
            style={[s.input, { color: c.text, borderColor: c.border, backgroundColor: c.surface }]}
            accessibilityLabel="Question"
          />
        ) : null}
        <Button
          label={task === "ask" ? "Ask" : "Check the note"}
          onPress={start}
          disabled={!p?.ok || phase.kind === "sending" || (task === "ask" && !question.trim())}
        />

        {phase.kind === "sending" ? (
          <View style={s.inline}>
            <ActivityIndicator color={c.accent} />
            <Text style={[s.hint, { color: c.muted }]}>Waiting for {phase.to}…</Text>
          </View>
        ) : phase.kind === "error" ? (
          <Text style={[s.hint, { color: c.danger }]}>{phase.message}</Text>
        ) : phase.kind === "answer" ? (
          <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }]}>
            {task === "fix" && phase.text === fixableBody(phase.answer.sources[0]!.text).body ? (
              <Text style={[s.label, { color: c.text }]}>No changes needed.</Text>
            ) : task === "fix" ? (
              <Text selectable style={[s.plain, { color: c.text }]}>
                {phase.text}
              </Text>
            ) : (
              <Markdown
                text={phase.text}
                isResolved={(t) => vault.index.resolve(t, path) !== null}
                onOpenLink={(t) => void followLink(vault, t, path)}
                onOpenTag={openTag}
                onToggleTask={() => undefined}
              />
            )}
            <Text style={[s.small, { color: c.faint }]}>
              From {phase.answer.via.provider.name} · {phase.answer.completion.model} (
              {destination(phase.answer.via)})
            </Text>
            <View style={s.inline}>
              {task === "ask" ? (
                <Button
                  label="Save as a note"
                  onPress={() => saveAnswer(phase.answer, phase.text)}
                />
              ) : phase.text !== fixableBody(phase.answer.sources[0]!.text).body ? (
                <Button
                  label="Replace the note's text"
                  onPress={() => void replace(phase.answer, phase.text)}
                />
              ) : null}
            </View>
            {note ? <Text style={[s.hint, { color: c.danger }]}>{note}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
      {element}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  body: { padding: 18, gap: 12, paddingBottom: 48 },
  card: { borderWidth: 1, borderRadius: 10, padding: 14, gap: 8 },
  banner: { padding: 12, borderRadius: 8, gap: 8 },
  label: { fontSize: 16, fontWeight: "600" },
  hint: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12 },
  link: { fontSize: 15, fontWeight: "600" },
  plain: { fontSize: 15, lineHeight: 22 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: "top",
  },
});
