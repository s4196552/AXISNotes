import { useLocalSearchParams } from "expo-router";
import { ReviewScreen } from "../ui/ReviewScreens";

export default function ReviewRoute() {
  const { path } = useLocalSearchParams<{ path?: string }>();
  return <ReviewScreen key={path ?? ""} path={path || undefined} />;
}
