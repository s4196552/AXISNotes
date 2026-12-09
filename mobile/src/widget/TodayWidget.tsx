import { FlexWidget, TextWidget } from "react-native-android-widget";
import type { TodaySummary } from "../core/phoneExtras";
import { OPEN_CAPTURE, OPEN_TODAY } from "./names";

// The "AXISNotes today" home-screen widget (Android): today's date, its open tasks or first
// lines, and taps that open the note or quick capture. Drawn by react-native-android-widget.

type Hex = `#${string}`;
interface Colors {
  bg: Hex;
  text: Hex;
  muted: Hex;
  accent: Hex;
}
const LIGHT: Colors = { bg: "#ffffff", text: "#1f1f23", muted: "#5c5c66", accent: "#6d5dfc" };
const DARK: Colors = { bg: "#1c1c1f", text: "#ececf1", muted: "#a0a0ab", accent: "#8b7dff" };

// Widgets are drawn to native views by the launcher, never fast-refreshed.
// eslint-disable-next-line react-refresh/only-export-components
function Card({
  summary,
  message,
  c,
}: {
  summary: TodaySummary | null;
  message?: string;
  c: Colors;
}) {
  const lines = summary
    ? summary.open.length
      ? summary.open.map((t) => `☐  ${t}`)
      : summary.preview.length
        ? summary.preview
        : [summary.exists ? "Nothing to do yet." : "Tap to start today's note."]
    : [message ?? "Open AXISNotes to set up your vault."];
  const footer =
    summary && summary.done > 0 ? `${summary.done} done` : summary?.open.length ? "" : " ";
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: OPEN_TODAY }}
      accessibilityLabel="Open today's note"
      style={{
        height: "match_parent",
        width: "match_parent",
        backgroundColor: c.bg,
        borderRadius: 20,
        padding: 14,
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <FlexWidget style={{ width: "match_parent", flexDirection: "column", flexGap: 4 }}>
        <FlexWidget
          style={{
            width: "match_parent",
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <TextWidget
            text={summary?.heading ?? "AXISNotes"}
            style={{ fontSize: 15, fontWeight: "bold", color: c.text }}
            maxLines={1}
            truncate="END"
          />
          <TextWidget
            text="＋"
            clickAction="OPEN_URI"
            clickActionData={{ uri: OPEN_CAPTURE }}
            accessibilityLabel="Quick capture"
            style={{ fontSize: 20, fontWeight: "bold", color: c.accent, paddingHorizontal: 6 }}
          />
        </FlexWidget>
        {lines.map((line, i) => (
          <TextWidget
            key={i}
            text={line}
            style={{ fontSize: 13, color: summary?.open.length ? c.text : c.muted }}
            maxLines={1}
            truncate="END"
          />
        ))}
      </FlexWidget>
      <TextWidget text={footer || " "} style={{ fontSize: 11, color: c.muted }} />
    </FlexWidget>
  );
}

/** Light and dark versions; the launcher picks one for the system theme. */
export function todayWidget(summary: TodaySummary | null, message?: string) {
  return {
    light: <Card summary={summary} message={message} c={LIGHT} />,
    dark: <Card summary={summary} message={message} c={DARK} />,
  };
}
