import type { WidgetTaskHandlerProps } from "react-native-android-widget";
import { readTodaySummary } from "./summary";
import { WIDGET_NAME } from "./names";
import { todayWidget } from "./TodayWidget";

// Android asks for the widget when it's added, resized, every 30 minutes and after the app
// requests an update. Taps open links (handled by the app), so clicks need nothing here.
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  if (props.widgetInfo.widgetName !== WIDGET_NAME) return;
  switch (props.widgetAction) {
    case "WIDGET_ADDED":
    case "WIDGET_UPDATE":
    case "WIDGET_RESIZED":
      try {
        props.renderWidget(todayWidget(await readTodaySummary()));
      } catch (e) {
        props.renderWidget(
          todayWidget(null, e instanceof Error ? e.message : "Open AXISNotes to see today."),
        );
      }
      break;
    default:
      break;
  }
}
