import { useLocalSearchParams } from "expo-router";
import { NoteScreen } from "../ui/NoteScreen";

export default function NoteRoute() {
  const { path, edit } = useLocalSearchParams<{ path: string; edit?: string }>();
  // Keyed by the opening path so following a link opens a fresh screen state.
  return <NoteScreen path={path} startEditing={edit === "1"} />;
}
