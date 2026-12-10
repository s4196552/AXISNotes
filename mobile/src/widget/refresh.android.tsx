import { requestWidgetUpdate } from "react-native-android-widget";
import { todaySummary } from "../core/phoneExtras";
import type { Vault } from "../core/vault";
import { WIDGET_NAME } from "./names";
import { todayWidget } from "./TodayWidget";

let timer: ReturnType<typeof setTimeout> | null = null;

/** Redraw the widget from the open vault, shortly after the last change. */
export function refreshWidget(vault: Vault) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const now = new Date();
    const note = vault.index.notes.get(vault.dailyPath(now));
    const summary = todaySummary(note ? note.text : null, now);
    void requestWidgetUpdate({
      widgetName: WIDGET_NAME,
      renderWidget: () => todayWidget(summary),
    }).catch((e: unknown) => console.warn("Widget update failed", e));
  }, 800);
}
