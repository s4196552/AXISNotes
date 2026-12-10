import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, Stack } from "expo-router";
import Constants from "expo-constants";
import { canPickFolder, pickVaultFolder, VAULT_FOLDER_LABEL } from "../platform/vaultFs";
import { pinTodayWidget } from "../widget/pin";
import { usePalette } from "./theme";
import { useVaultHost } from "./vaultHost";

// Phone settings: which folder is the vault, and the home-screen widget.

export function SettingsScreen() {
  const c = usePalette();
  const host = useVaultHost();
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const loc = host.location;

  const pick = async () => {
    setError("");
    try {
      const next = await pickVaultFolder();
      if (next) host.openAt(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={s.body}>
      <Stack.Screen options={{ title: "Settings" }} />
      <Text style={[s.section, { color: c.muted }]}>Vault</Text>
      <View style={[s.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[s.label, { color: c.text }]}>
          {loc.kind === "app" ? VAULT_FOLDER_LABEL : loc.name}
        </Text>
        <Text style={[s.hint, { color: c.muted }]}>
          {loc.kind === "app"
            ? Platform.OS === "ios"
              ? "Notes are kept in the AXISNotes folder you can see in the Files app."
              : Platform.OS === "web"
                ? "Notes are kept in this browser's storage."
                : "Notes are kept in the app's own storage on this phone."
            : "A folder you picked. Notes are read and saved there directly, so a sync app that keeps it up to date (or your desktop vault) shows the same notes."}
        </Text>
      </View>
      {canPickFolder ? (
        <Row label="Open a folder as the vault…" onPress={() => void pick()} accent />
      ) : (
        <Text style={[s.hint, { color: c.muted }]}>
          {Platform.OS === "web"
            ? "The browser preview keeps one vault in this browser."
            : "Opening another folder needs the full app build (it isn't available in Expo Go)."}
        </Text>
      )}
      {loc.kind === "folder" ? (
        <Row
          label="Use the phone's own vault folder"
          onPress={() => host.openAt({ kind: "app" })}
        />
      ) : null}
      {error ? <Text style={[s.hint, { color: c.danger }]}>{error}</Text> : null}

      <Text style={[s.section, { color: c.muted }]}>AI</Text>
      <Row label="AI providers and rules" onPress={() => router.push("/ai-settings")} />

      {Platform.OS === "android" ? (
        <>
          <Text style={[s.section, { color: c.muted }]}>Home screen</Text>
          <Row
            label="Add the Today widget"
            onPress={() =>
              void pinTodayWidget().then((ok) =>
                setNote(
                  ok
                    ? "Confirm on the home screen to place it."
                    : "Your launcher can't add it from here: long-press the home screen, choose Widgets, then AXISNotes.",
                ),
              )
            }
          />
          {note ? <Text style={[s.hint, { color: c.muted }]}>{note}</Text> : null}
        </>
      ) : null}

      <Text style={[s.version, { color: c.faint }]}>
        AXISNotes {Constants.expoConfig?.version ?? ""}
      </Text>
    </ScrollView>
  );
}

function Row(props: { label: string; onPress: () => void; accent?: boolean }) {
  const c = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.card,
        { backgroundColor: pressed ? c.raised : c.surface, borderColor: c.border },
      ]}
    >
      <Text style={[s.label, { color: props.accent ? c.accent : c.text }]}>{props.label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  body: { padding: 18, gap: 10 },
  section: {
    fontSize: 13,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 12,
  },
  card: { borderWidth: 1, borderRadius: 10, padding: 14, gap: 4 },
  label: { fontSize: 16, fontWeight: "600" },
  hint: { fontSize: 14, lineHeight: 20 },
  version: { fontSize: 12, marginTop: 24, textAlign: "center" },
});
