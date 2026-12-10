import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Stack, router } from "expo-router";
import { useShareIntentContext } from "expo-share-intent";
import { sharedNoteName, sharedText } from "../core/phoneExtras";
import { stem } from "../core/paths";
import { openNote } from "./navigation";
import { mono, usePalette } from "./theme";
import { useVault } from "./vaultStore";

// Quick capture as a screen: from the widget's ＋, or with text shared from another app.
// The text goes to today's note (or the inbox note the vault's settings name), as a line or a
// task, or becomes a note of its own.

export function CaptureScreen({ shared = false }: { shared?: boolean }) {
  const vault = useVault();
  const c = usePalette();
  const share = useShareIntentContext();
  const incoming = shared
    ? {
        text: share.shareIntent.text,
        webUrl: share.shareIntent.webUrl,
        title: share.shareIntent.meta?.title ?? null,
      }
    : null;
  const [text, setText] = useState(() => (incoming ? sharedText(incoming) : ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const cfg = vault.config.capture;
  const where = cfg.destination === "daily" ? "today's note" : stem(cfg.note || "Inbox");

  const finish = (path: string | null) => {
    if (shared) share.resetShareIntent();
    if (router.canGoBack()) router.back();
    else router.replace("/");
    if (path) setTimeout(() => openNote(path), 0);
  };

  const run = async (fn: () => Promise<string | null>) => {
    if (busy) return;
    if (!text.trim()) {
      setError("There's nothing to save.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      finish(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const addLine = (asTask: boolean) =>
    run(async () => {
      await vault.capture(text, asTask);
      return null;
    });
  const newNote = () =>
    run(() =>
      vault.createNote("", sharedNoteName(incoming ?? { text }, new Date()), `${text.trim()}\n`),
    );

  const cancel = () => {
    if (shared) share.resetShareIntent();
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: shared ? "Save to AXISNotes" : "Quick capture" }} />
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus={!shared}
        placeholder="Type a thought, a task, a link…"
        placeholderTextColor={c.faint}
        style={[
          s.input,
          mono,
          { color: c.text, borderColor: c.border, backgroundColor: c.surface },
        ]}
        accessibilityLabel="Text to save"
        textAlignVertical="top"
      />
      {error ? <Text style={[s.error, { color: c.danger }]}>{error}</Text> : null}
      <View style={s.buttons}>
        <Button label={`Add to ${where}`} onPress={() => void addLine(false)} primary />
        <Button label={`Add to ${where} as a task`} onPress={() => void addLine(true)} />
        <Button label="Save as a new note" onPress={() => void newNote()} />
        <Button label="Cancel" onPress={cancel} muted />
      </View>
    </ScrollView>
  );
}

function Button(props: { label: string; onPress: () => void; primary?: boolean; muted?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: props.primary ? c.accent : c.surface,
          borderColor: props.primary ? c.accent : c.border,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      <Text
        style={[
          s.buttonText,
          { color: props.primary ? c.accentText : props.muted ? c.muted : c.text },
        ]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  body: { padding: 18, gap: 14 },
  input: { minHeight: 160, borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 15 },
  error: { fontSize: 14 },
  buttons: { gap: 10 },
  button: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  buttonText: { fontSize: 16, fontWeight: "600" },
});
