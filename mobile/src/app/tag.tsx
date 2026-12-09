import { useLocalSearchParams } from "expo-router";
import { TagNotesScreen } from "../ui/ListScreens";

export default function TagRoute() {
  const { tag } = useLocalSearchParams<{ tag: string }>();
  return <TagNotesScreen tag={tag} />;
}
