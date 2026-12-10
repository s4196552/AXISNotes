import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ShareIntentModule, ShareIntentProvider, useShareIntentContext } from "expo-share-intent";
import { Vault } from "../core/vault";
import {
  FolderUnavailable,
  loadLocation,
  openVaultFs,
  pickVaultFolder,
  saveLocation,
  type VaultLocation,
} from "../platform/vaultFs";
import { usePalette } from "../ui/theme";
import { VaultProvider } from "../ui/VaultContext";
import { VaultHostContext } from "../ui/vaultHost";
import { refreshWidget } from "../widget/refresh";

// Opens the vault where it lives (the phone's own folder or a picked one), then shows the tabs
// and the screens pushed over them. Settings can reopen it somewhere else.

// A note opened from a link (axisnotes://note?path=…) still has the tabs to go back to.
// eslint-disable-next-line react-refresh/only-export-components -- expo-router reads this export
export const unstable_settings = { anchor: "(tabs)" };

interface OpenError {
  message: string;
  /** The picked folder couldn't be opened: offer to pick it again or use the phone's folder. */
  folder: boolean;
}

export default function RootLayout() {
  return (
    <ShareIntentProvider
      options={{ disabled: Platform.OS === "web" || !ShareIntentModule, resetOnBackground: true }}
    >
      <Root />
    </ShareIntentProvider>
  );
}

function Root() {
  const c = usePalette();
  const [location, setLocation] = useState<VaultLocation>(loadLocation);
  const [vault, setVault] = useState<Vault | null>(null);
  const [error, setError] = useState<OpenError | null>(null);
  const attempt = useRef(0);

  const open = useCallback((loc: VaultLocation) => {
    const mine = ++attempt.current;
    openVaultFs(loc)
      .then((fs) => Vault.open(fs))
      .then((v) => {
        if (mine !== attempt.current) return;
        saveLocation(loc);
        setVault(v);
      })
      .catch((e: unknown) => {
        if (mine !== attempt.current) return;
        setError({
          message: e instanceof Error ? e.message : String(e),
          folder: e instanceof FolderUnavailable,
        });
      });
  }, []);

  useEffect(() => {
    open(loadLocation());
  }, [open]);

  const openAt = useCallback(
    (loc: VaultLocation) => {
      setVault(null);
      setError(null);
      setLocation(loc);
      open(loc);
    },
    [open],
  );

  // Keep the Android widget in step with today's note.
  useEffect(() => {
    if (!vault) return;
    refreshWidget(vault);
    const off = vault.subscribe(() => refreshWidget(vault));
    return () => void off();
  }, [vault]);

  if (!vault)
    return (
      <View style={[s.center, { backgroundColor: c.bg }]}>
        {error ? (
          <>
            <Text style={[s.message, { color: c.danger }]}>
              Couldn't open the vault. {error.message}
            </Text>
            {error.folder ? (
              <>
                <Choice
                  label="Pick the folder again"
                  onPress={() =>
                    void pickVaultFolder()
                      .then((loc) => loc && openAt(loc))
                      .catch((e: unknown) =>
                        setError({
                          message: e instanceof Error ? e.message : String(e),
                          folder: true,
                        }),
                      )
                  }
                />
                <Choice
                  label="Use the phone's own vault folder"
                  onPress={() => openAt({ kind: "app" })}
                />
              </>
            ) : (
              <Choice label="Try again" onPress={() => openAt(location)} />
            )}
          </>
        ) : (
          <ActivityIndicator color={c.accent} />
        )}
      </View>
    );

  return (
    <VaultHostContext.Provider value={{ location, openAt }}>
      <VaultProvider vault={vault}>
        <StatusBar style="auto" />
        <ShareWatcher />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: c.surface },
            headerTintColor: c.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.bg },
            headerBackButtonDisplayMode: "minimal",
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: "AXISNotes" }} />
          <Stack.Screen name="folder" options={{ title: "" }} />
          <Stack.Screen name="note" options={{ title: "" }} />
          <Stack.Screen name="tag" options={{ title: "" }} />
          <Stack.Screen name="settings" options={{ title: "Settings" }} />
          <Stack.Screen
            name="share"
            options={{ title: "Save to AXISNotes", presentation: "modal" }}
          />
          <Stack.Screen
            name="capture"
            options={{ title: "Quick capture", presentation: "modal" }}
          />
          <Stack.Screen name="today" options={{ title: "" }} />
          <Stack.Screen name="grid" options={{ title: "" }} />
          <Stack.Screen name="canvas" options={{ title: "" }} />
          <Stack.Screen name="review" options={{ title: "Review" }} />
          <Stack.Screen name="ai" options={{ title: "" }} />
          <Stack.Screen name="ai-settings" options={{ title: "AI" }} />
          <Stack.Screen name="ai-provider" options={{ title: "" }} />
        </Stack>
      </VaultProvider>
    </VaultHostContext.Provider>
  );
}

/** Text shared from another app opens the save screen. */
function ShareWatcher() {
  const { hasShareIntent } = useShareIntentContext();
  useEffect(() => {
    if (hasShareIntent) router.push("/share");
  }, [hasShareIntent]);
  return null;
}

function Choice({ label, onPress }: { label: string; onPress: () => void }) {
  const c = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.choice,
        { borderColor: c.border, backgroundColor: pressed ? c.raised : c.surface },
      ]}
    >
      <Text style={{ color: c.accent, fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  message: { textAlign: "center", fontSize: 15, lineHeight: 21 },
  choice: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 18 },
});
