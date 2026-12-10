import { requestPinWidget } from "react-native-android-widget";
import { WIDGET_NAME } from "./names";

/** Ask the launcher to place the widget; false when it can't. */
export async function pinTodayWidget(): Promise<boolean> {
  try {
    return await requestPinWidget({ widgetName: WIDGET_NAME });
  } catch {
    return false;
  }
}
