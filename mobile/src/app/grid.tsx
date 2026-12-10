import { useLocalSearchParams } from "expo-router";
import { GridScreen } from "../ui/GridScreen";

export default function GridRoute() {
  const { path } = useLocalSearchParams<{ path: string }>();
  return <GridScreen path={path} />;
}
