import { useLocalSearchParams } from "expo-router";
import { CanvasScreen } from "../ui/CanvasScreen";

export default function CanvasRoute() {
  const { path } = useLocalSearchParams<{ path: string }>();
  return <CanvasScreen path={path} />;
}
