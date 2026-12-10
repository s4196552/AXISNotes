import { useLocalSearchParams } from "expo-router";
import { AiRunScreen } from "../ui/AiRunScreen";

export default function AiRoute() {
  const { path, task } = useLocalSearchParams<{ path: string; task?: string }>();
  const t = task === "fix" ? "fix" : "ask";
  return <AiRunScreen key={`${t}\n${path}`} path={path} task={t} />;
}
