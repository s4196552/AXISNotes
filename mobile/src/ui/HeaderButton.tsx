import { Pressable, StyleSheet, Text } from "react-native";
import { usePalette } from "./theme";

export function HeaderButton(props: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const c = usePalette();
  return (
    <Pressable
      onPress={props.onPress}
      hitSlop={8}
      style={({ pressed }) => [s.button, pressed && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
    >
      <Text style={[s.label, { color: c.accent }]}>{props.label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  button: { paddingHorizontal: 10, paddingVertical: 6 },
  label: { fontSize: 17, fontWeight: "600" },
});
