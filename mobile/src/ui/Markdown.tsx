import type { ReactNode } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from "react-native";
import type { Token, Tokens } from "marked";
import {
  lexBlocks,
  lexNote,
  type MarkToken,
  type TagToken,
  type WikilinkToken,
} from "../core/markdownBlocks";
import type { ParsedTask } from "@axis/lib/tasks";
import { mono, usePalette, type Palette } from "./theme";

// The read view of a note: marked tokens drawn with native views. Links, tags and task
// checkboxes are tappable; everything else is display only.

export interface MarkdownProps {
  text: string;
  /** Whether a `[[target]]` points at an existing note (unresolved links look faded). */
  isResolved: (target: string) => boolean;
  onOpenLink: (target: string) => void;
  onOpenTag: (tag: string) => void;
  onToggleTask: (line: number, done: boolean) => void;
}

interface Ctx extends MarkdownProps {
  c: Palette;
  tasks: ParsedTask[];
  /** Next unmatched task, advanced as task items render in document order. */
  taskCursor: { i: number };
}

export function Markdown(props: MarkdownProps) {
  const c = usePalette();
  const { props: fm, tokens, tasks } = lexNote(props.text);
  const ctx: Ctx = { ...props, c, tasks, taskCursor: { i: 0 } };
  const entries = Object.entries(fm);
  return (
    <View>
      {entries.length > 0 && (
        <View style={[s.props, { backgroundColor: c.surface, borderColor: c.border }]}>
          {entries.map(([k, v]) => (
            <View key={k} style={s.propRow}>
              <Text style={[s.propKey, { color: c.muted }]}>{k}</Text>
              <Text style={[s.propValue, { color: c.text }]} selectable>
                {Array.isArray(v) ? v.join(", ") : v === null ? "" : String(v)}
              </Text>
            </View>
          ))}
        </View>
      )}
      {blocks(tokens, ctx, false)}
    </View>
  );
}

function blocks(tokens: Token[], ctx: Ctx, quoted: boolean): ReactNode[] {
  return tokens.map((t, i) => block(t, ctx, quoted, i));
}

const HEADING: TextStyle[] = [
  { fontSize: 26, fontWeight: "700", marginTop: 18 },
  { fontSize: 22, fontWeight: "700", marginTop: 16 },
  { fontSize: 19, fontWeight: "600", marginTop: 14 },
  { fontSize: 17, fontWeight: "600", marginTop: 12 },
  { fontSize: 16, fontWeight: "600", marginTop: 10 },
  { fontSize: 15, fontWeight: "600", marginTop: 10 },
];

const CALLOUT = /^\[!(\w+)\][+-]?\s*(.*)$/;

function block(t: Token, ctx: Ctx, quoted: boolean, key: number): ReactNode {
  const { c } = ctx;
  switch (t.type) {
    case "space":
      return null;
    case "heading": {
      const h = t as Tokens.Heading;
      return (
        <Text
          key={key}
          style={[s.p, HEADING[h.depth - 1], { color: c.text }]}
          accessibilityRole="header"
        >
          {inline(h.tokens, ctx)}
        </Text>
      );
    }
    case "paragraph":
      return (
        <Text key={key} style={[s.p, { color: c.text }]} selectable>
          {inline((t as Tokens.Paragraph).tokens, ctx)}
        </Text>
      );
    case "text": {
      const x = t as Tokens.Text;
      return (
        <Text key={key} style={[s.p, { color: c.text }]} selectable>
          {x.tokens ? inline(x.tokens, ctx) : x.text}
        </Text>
      );
    }
    case "list":
      return list(t as Tokens.List, ctx, quoted, key);
    case "code":
      return (
        <ScrollView key={key} horizontal style={[s.code, { backgroundColor: c.code }]}>
          <Text style={[mono, { color: c.text, fontSize: 13 }]} selectable>
            {(t as Tokens.Code).text}
          </Text>
        </ScrollView>
      );
    case "blockquote": {
      const q = t as Tokens.Blockquote;
      const first = q.tokens[0];
      const m =
        first?.type === "paragraph"
          ? CALLOUT.exec((first as Tokens.Paragraph).text.split("\n")[0]!)
          : null;
      if (m) {
        // A callout: `> [!note] Title`. The title line is dropped from the first paragraph.
        const rest = (first as Tokens.Paragraph).text.split("\n").slice(1).join("\n");
        const title = m[2] || m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1);
        return (
          <View key={key} style={[s.callout, { backgroundColor: c.tagBg, borderColor: c.accent }]}>
            <Text style={[s.calloutTitle, { color: c.accent }]}>{title}</Text>
            {rest ? blocks(lexBlocks(rest), ctx, true) : null}
            {blocks(q.tokens.slice(1), ctx, true)}
          </View>
        );
      }
      return (
        <View key={key} style={[s.quote, { borderColor: c.border }]}>
          {blocks(q.tokens, ctx, true)}
        </View>
      );
    }
    case "hr":
      return <View key={key} style={[s.hr, { backgroundColor: c.border }]} />;
    case "table":
      return table(t as Tokens.Table, ctx, key);
    case "html":
      return (
        <Text key={key} style={[s.p, mono, { color: c.muted, fontSize: 13 }]}>
          {(t as Tokens.HTML).text}
        </Text>
      );
    default:
      return "raw" in t && typeof t.raw === "string" && t.raw.trim() ? (
        <Text key={key} style={[s.p, { color: c.text }]}>
          {t.raw}
        </Text>
      ) : null;
  }
}

function list(l: Tokens.List, ctx: Ctx, quoted: boolean, key: number): ReactNode {
  const { c } = ctx;
  const start = typeof l.start === "number" ? l.start : 1;
  return (
    <View key={key} style={s.list}>
      {l.items.map((item, i) => {
        let marker: ReactNode;
        // `- [ ]` with nothing after it is a task to the desktop, though not to GFM.
        const bare = !item.task && /^\[[ xX]\]$/.test(item.text.trim());
        const isTask = item.task || bare;
        if (isTask) {
          const task = quoted ? null : matchTask(item, ctx);
          const done = bare ? item.text.trim() !== "[ ]" : !!item.checked;
          marker = (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: done, disabled: !task }}
              disabled={!task}
              hitSlop={8}
              onPress={() => task && ctx.onToggleTask(task.line, !done)}
              style={[
                s.box,
                {
                  borderColor: done ? c.accent : c.faint,
                  backgroundColor: done ? c.accent : "transparent",
                },
              ]}
            >
              {done ? <Text style={[s.tick, { color: c.accentText }]}>✓</Text> : null}
            </Pressable>
          );
        } else {
          marker = (
            <Text style={[s.bullet, { color: c.muted }]}>{l.ordered ? `${start + i}.` : "•"}</Text>
          );
        }
        // A task's checkbox token is drawn by the marker above.
        const body = bare ? [] : item.tokens.filter((t) => t.type !== "checkbox");
        return (
          <View key={i} style={s.item}>
            {marker}
            <View
              style={[
                s.itemBody,
                isTask && (bare ? item.text.trim() !== "[ ]" : item.checked)
                  ? { opacity: 0.55 }
                  : null,
              ]}
            >
              {blocks(body, ctx, quoted)}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** The parsed task this list item is, by document order (checked against its text). */
function matchTask(item: Tokens.ListItem, ctx: Ctx): ParsedTask | null {
  const firstLine = item.text.split("\n")[0]!.trim();
  for (let i = ctx.taskCursor.i; i < ctx.tasks.length; i++) {
    if (ctx.tasks[i]!.raw.includes(firstLine)) {
      ctx.taskCursor.i = i + 1;
      return ctx.tasks[i]!;
    }
  }
  return null;
}

function table(t: Tokens.Table, ctx: Ctx, key: number): ReactNode {
  const { c } = ctx;
  const cell = (cell: Tokens.TableCell, header: boolean, i: number) => (
    <View key={i} style={[s.cell, { borderColor: c.border }]}>
      <Text style={[{ color: c.text }, header && { fontWeight: "600" }]}>
        {inline(cell.tokens, ctx)}
      </Text>
    </View>
  );
  return (
    <ScrollView key={key} horizontal style={s.table}>
      <View>
        <View style={[s.row, { backgroundColor: c.surface }]}>
          {t.header.map((h, i) => cell(h, true, i))}
        </View>
        {t.rows.map((row, r) => (
          <View key={r} style={s.row}>
            {row.map((x, i) => cell(x, false, i))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function inline(tokens: Token[] | undefined, ctx: Ctx): ReactNode[] {
  if (!tokens) return [];
  const { c } = ctx;
  return tokens.map((t, key) => {
    switch (t.type) {
      case "text":
      case "escape": {
        const x = t as Tokens.Text;
        return x.tokens?.length ? <Text key={key}>{inline(x.tokens, ctx)}</Text> : decode(x.text);
      }
      case "strong":
        return (
          <Text key={key} style={{ fontWeight: "700" }}>
            {inline((t as Tokens.Strong).tokens, ctx)}
          </Text>
        );
      case "em":
        return (
          <Text key={key} style={{ fontStyle: "italic" }}>
            {inline((t as Tokens.Em).tokens, ctx)}
          </Text>
        );
      case "del":
        return (
          <Text key={key} style={{ textDecorationLine: "line-through" }}>
            {inline((t as Tokens.Del).tokens, ctx)}
          </Text>
        );
      case "codespan":
        return (
          <Text key={key} style={[mono, { backgroundColor: c.code, fontSize: 14 }]}>
            {decode((t as Tokens.Codespan).text)}
          </Text>
        );
      case "br":
        return "\n";
      case "link": {
        const l = t as Tokens.Link;
        return (
          <Text
            key={key}
            style={{ color: c.link, textDecorationLine: "underline" }}
            onPress={() => void openUrl(l.href, ctx)}
            accessibilityRole="link"
          >
            {inline(l.tokens, ctx)}
          </Text>
        );
      }
      case "image": {
        const img = t as Tokens.Image;
        return (
          <Text key={key} style={{ color: c.muted }}>
            {`🖼 ${img.text || img.href}`}
          </Text>
        );
      }
      case "wikilink": {
        const w = t as unknown as WikilinkToken;
        const resolved = ctx.isResolved(w.target.split("#")[0]!);
        return (
          <Text
            key={key}
            style={{
              color: resolved ? c.link : c.unresolved,
              textDecorationLine: resolved ? "none" : "underline",
            }}
            onPress={() => ctx.onOpenLink(w.target)}
            accessibilityRole="link"
          >
            {w.embed ? `↪ ${w.label}` : w.label}
          </Text>
        );
      }
      case "tag": {
        const g = t as unknown as TagToken;
        return (
          <Text
            key={key}
            style={{ color: c.tag, backgroundColor: c.tagBg }}
            onPress={() => ctx.onOpenTag(g.tag)}
            accessibilityRole="button"
          >
            {` #${g.tag} `}
          </Text>
        );
      }
      case "mark":
        return (
          <Text key={key} style={{ backgroundColor: c.mark }}>
            {(t as unknown as MarkToken).text}
          </Text>
        );
      default:
        return "raw" in t ? String(t.raw) : null;
    }
  });
}

/** marked escapes `&<>"'` in text; show the characters. */
function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

async function openUrl(href: string, ctx: Ctx) {
  // A Markdown link to a note in the vault (`[x](Folder/Note.md)`) opens the note.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    ctx.onOpenLink(decodeURIComponent(href));
    return;
  }
  if (/^(https?|mailto|tel):/i.test(href)) await Linking.openURL(href);
}

const s = StyleSheet.create({
  p: { fontSize: 16, lineHeight: 24, marginVertical: 4 },
  list: { marginVertical: 4 },
  item: { flexDirection: "row", alignItems: "flex-start" },
  itemBody: { flex: 1 },
  bullet: { width: 24, fontSize: 16, lineHeight: 24, marginTop: 4, textAlign: "center" },
  box: {
    width: 20,
    height: 20,
    borderWidth: 2,
    borderRadius: 5,
    marginTop: 6,
    marginRight: 6,
    marginLeft: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  tick: { fontSize: 13, fontWeight: "700", lineHeight: 15 },
  code: { borderRadius: 8, padding: 12, marginVertical: 6 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, marginVertical: 6 },
  callout: { borderLeftWidth: 3, borderRadius: 6, padding: 10, marginVertical: 6 },
  calloutTitle: { fontWeight: "700", fontSize: 15, marginBottom: 2 },
  hr: { height: 1, marginVertical: 14 },
  table: { marginVertical: 6 },
  row: { flexDirection: "row" },
  cell: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 90,
  },
  props: { borderWidth: 1, borderRadius: 8, padding: 10, marginBottom: 12 },
  propRow: { flexDirection: "row", paddingVertical: 2 },
  propKey: { width: 110, fontSize: 14 },
  propValue: { flex: 1, fontSize: 14 },
});
