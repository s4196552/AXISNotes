import { useLocalSearchParams } from "expo-router";
import { FolderView } from "../ui/FolderView";

export default function FolderRoute() {
  const { dir } = useLocalSearchParams<{ dir?: string }>();
  return <FolderView dir={dir ?? ""} />;
}
