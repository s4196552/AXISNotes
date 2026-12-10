import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import { usePalette } from "../ui/theme";
import { useVault } from "../ui/vaultStore";

// axisnotes://today (the widget): today's daily note, made from its template when missing.
export default function TodayRoute() {
  const vault = useVault();
  const c = usePalette();
  const [error, setError] = useState("");
  useEffect(() => {
    vault
      .ensureDaily()
      .then((path) => router.replace({ pathname: "/note", params: { path } }))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [vault]);
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 24 }}>
      {error ? <Text style={{ color: c.danger }}>{error}</Text> : null}
    </View>
  );
}
