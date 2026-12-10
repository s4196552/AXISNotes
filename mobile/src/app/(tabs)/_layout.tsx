import { Tabs } from "expo-router";
import { Text, type ColorValue } from "react-native";
import { usePalette } from "../../ui/theme";

const icon = (glyph: string) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;
  };

export default function TabsLayout() {
  const c = usePalette();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: c.accent,
        tabBarInactiveTintColor: c.faint,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        headerStyle: { backgroundColor: c.surface },
        headerTintColor: c.text,
        headerShadowVisible: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: "Files", tabBarLabel: "Files", tabBarIcon: icon("▤") }}
      />
      <Tabs.Screen name="search" options={{ title: "Search", tabBarIcon: icon("⌕") }} />
      <Tabs.Screen name="tasks" options={{ title: "Tasks", tabBarIcon: icon("☑") }} />
      <Tabs.Screen name="tags" options={{ title: "Tags", tabBarIcon: icon("#") }} />
      <Tabs.Screen name="cards" options={{ title: "Cards", tabBarIcon: icon("◫") }} />
    </Tabs>
  );
}
