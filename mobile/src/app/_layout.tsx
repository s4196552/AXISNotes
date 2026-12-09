import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Vault } from "../core/vault";
import { openVaultFs } from "../platform/vaultFs";
import { usePalette } from "../ui/theme";
import { VaultProvider } from "../ui/VaultContext";

// Opens the vault once, then shows the tabs and the screens pushed over them.

// A note opened from a link (axisnotes://note?path=…) still has the tabs to go back to.
// eslint-disable-next-line react-refresh/only-export-components -- expo-router reads this export
export const unstable_settings = { initialRouteName: "(tabs)" };

export default function RootLayout() {
  const c = usePalette();
  const [vault, setVault] = useState<Vault | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    openVaultFs()
      .then((fs) => Vault.open(fs))
      .then((v) => live && setVault(v))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  if (!vault)
    return (
      <View style={[s.center, { backgroundColor: c.bg }]}>
        {error ? (
          <Text style={{ color: c.danger, textAlign: "center" }}>
            Couldn't open the vault: {error}
          </Text>
        ) : (
          <ActivityIndicator color={c.accent} />
        )}
      </View>
    );

  return (
    <VaultProvider vault={vault}>
      <StatusBar style="auto" />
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
      </Stack>
    </VaultProvider>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
});
