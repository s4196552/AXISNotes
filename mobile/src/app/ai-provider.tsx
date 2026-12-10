import { useLocalSearchParams } from "expo-router";
import { AiProviderScreen } from "../ui/AiSettingsScreens";

export default function AiProviderRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AiProviderScreen key={id} id={id} />;
}
