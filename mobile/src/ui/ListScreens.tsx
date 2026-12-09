import { useMemo, useState, type ReactNode } from "react";
import { FlatList, Pressable, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { Stack } from "expo-router";
import { formatDate } from "@axis/lib/dates";
import { plainText } from "../core/markdownBlocks";
import { search } from "../core/search";
import { stem } from "../core/paths";
import type { VaultTask } from "../core/vaultIndex";
import { openNote, openTag } from "./navigation";
import { usePalette, type Palette } from "./theme";
import { useVault } from "./vaultStore";

// Search, Tasks, Tags and one tag's notes: lists over the vault index.

function NoteRow({ path, detail, c }: { path: string; detail?: ReactNode; c: Palette }) {
  return (
    <Pressable
      onPress={() => openNote(path)}
      style={({ pressed }) => [s.row, pressed && { backgroundColor: c.surface }]}
      accessibilityRole="button"
    >
      <Text style={[s.title, { color: c.text }]} numberOfLines={1}>
        {stem(path)}
      </Text>
      <Text style={[s.path, { color: c.faint }]} numberOfLines={1}>
        {path}
      </Text>
      {detail}
    </Pressable>
  );
}

const Sep = () => {
  const c = usePalette();
  return <View style={[s.sep, { backgroundColor: c.border }]} />;
};

export function SearchScreen() {
  const vault = useVault();
  const c = usePalette();
  const [query, setQuery] = useState("");
  const hits = useMemo(() => search(vault.index, query), [vault.index, vault.version, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const recent = query.trim() ? null : vault.index.recent();
  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder='Search: words, "phrase", tag:x, path:x, -word'
        placeholderTextColor={c.faint}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
        style={[s.search, { color: c.text, backgroundColor: c.surface, borderColor: c.border }]}
        accessibilityLabel="Search notes"
      />
      {recent ? (
        <FlatList
          data={recent}
          keyExtractor={(n) => n.path}
          ItemSeparatorComponent={Sep}
          ListHeaderComponent={
            <Text style={[s.section, { color: c.muted }]}>Recently changed</Text>
          }
          renderItem={({ item }) => <NoteRow path={item.path} c={c} />}
        />
      ) : (
        <FlatList
          data={hits}
          keyExtractor={(h) => h.path}
          keyboardShouldPersistTaps="handled"
          ItemSeparatorComponent={Sep}
          ListEmptyComponent={<Text style={[s.empty, { color: c.muted }]}>No notes match.</Text>}
          renderItem={({ item }) => (
            <NoteRow
              path={item.path}
              c={c}
              detail={
                item.snippet ? (
                  <Text style={[s.snippet, { color: c.muted }]} numberOfLines={2}>
                    {highlight(item.snippet, item.marks, c)}
                  </Text>
                ) : null
              }
            />
          )}
        />
      )}
    </View>
  );
}

function highlight(text: string, marks: [number, number][], c: Palette) {
  const out: ReactNode[] = [];
  let at = 0;
  marks.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a));
    out.push(
      <Text key={i} style={{ backgroundColor: c.mark, color: c.text }}>
        {text.slice(a, b)}
      </Text>,
    );
    at = b;
  });
  out.push(text.slice(at));
  return out;
}

type TaskFilter = "open" | "done" | "all";

function taskSections(tasks: VaultTask[], filter: TaskFilter, today: string) {
  const shown = tasks.filter((t) =>
    filter === "all" ? true : filter === "done" ? t.done : !t.done,
  );
  if (filter === "done") return shown.length ? [{ title: "Done", data: shown }] : [];
  const groups: [string, (t: VaultTask) => boolean][] = [
    ["Overdue", (t) => !t.done && !!t.due && t.due < today],
    ["Today", (t) => !t.done && t.due === today],
    ["Upcoming", (t) => !t.done && !!t.due && t.due > today],
    ["No date", (t) => !t.done && !t.due],
    ["Done", (t) => t.done],
  ];
  return groups
    .map(([title, test]) => ({ title, data: shown.filter(test) }))
    .filter((g) => g.data.length > 0);
}

export function TasksScreen() {
  const vault = useVault();
  const c = usePalette();
  const [filter, setFilter] = useState<TaskFilter>("open");
  const [error, setError] = useState("");
  const today = formatDate(new Date(), "YYYY-MM-DD");
  const sections = taskSections(vault.index.tasks(), filter, today);
  const toggle = async (t: VaultTask) => {
    try {
      await vault.setTaskDone(t.path, t.line, !t.done);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <View style={[s.segments, { backgroundColor: c.surface }]} accessibilityRole="tablist">
        {(["open", "done", "all"] as const).map((f) => (
          <Pressable
            key={f}
            onPress={() => setFilter(f)}
            style={[s.segment, filter === f && { backgroundColor: c.bg }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === f }}
          >
            <Text style={{ color: filter === f ? c.text : c.muted, fontWeight: "600" }}>
              {f === "open" ? "To do" : f === "done" ? "Done" : "All"}
            </Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text style={[s.error, { color: c.danger }]}>{error}</Text> : null}
      <SectionList
        sections={sections}
        keyExtractor={(t) => `${t.path}:${t.line}`}
        stickySectionHeadersEnabled={false}
        ListEmptyComponent={
          <Text style={[s.empty, { color: c.muted }]}>
            {filter === "done"
              ? "Nothing ticked off yet."
              : "No tasks. Any “- [ ]” line in a note shows here."}
          </Text>
        }
        renderSectionHeader={({ section }) => (
          <Text style={[s.section, { color: section.title === "Overdue" ? c.danger : c.muted }]}>
            {section.title}
          </Text>
        )}
        renderItem={({ item }) => (
          <View style={s.taskRow}>
            <Pressable
              onPress={() => void toggle(item)}
              hitSlop={10}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: item.done }}
              accessibilityLabel={plainText(item.text)}
              style={[
                s.box,
                {
                  borderColor: item.done ? c.accent : c.faint,
                  backgroundColor: item.done ? c.accent : "transparent",
                },
              ]}
            >
              {item.done ? (
                <Text style={{ color: c.accentText, fontWeight: "700", fontSize: 13 }}>✓</Text>
              ) : null}
            </Pressable>
            <Pressable
              style={s.fill}
              onPress={() => openNote(item.path)}
              accessibilityRole="button"
            >
              <Text
                style={[s.taskText, { color: item.done ? c.faint : c.text }, item.done && s.struck]}
              >
                {plainText(item.text) || "(empty task)"}
                {item.priority === 3 ? "  ⏫" : item.priority === 2 ? "  🔼" : ""}
              </Text>
              <Text style={[s.path, { color: c.faint }]} numberOfLines={1}>
                {item.due ? `📅 ${item.due} · ` : ""}
                {stem(item.path)}
              </Text>
            </Pressable>
          </View>
        )}
      />
    </View>
  );
}

export function TagsScreen() {
  const vault = useVault();
  const c = usePalette();
  const tags = vault.index.tags();
  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <FlatList
        data={tags}
        keyExtractor={(t) => t.tag}
        ItemSeparatorComponent={Sep}
        ListEmptyComponent={
          <Text style={[s.empty, { color: c.muted }]}>No tags yet. Write #tag in a note.</Text>
        }
        renderItem={({ item }) => {
          const depth = item.tag.split("/").length - 1;
          return (
            <Pressable
              onPress={() => openTag(item.tag)}
              style={({ pressed }) => [
                s.tagRow,
                { paddingLeft: 16 + depth * 18 },
                pressed && { backgroundColor: c.surface },
              ]}
              accessibilityRole="button"
            >
              <Text style={[s.title, { color: c.tag }]}>
                #{depth ? item.tag.split("/").at(-1) : item.tag}
              </Text>
              <Text style={[s.count, { color: c.faint }]}>{item.count}</Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

export function TagNotesScreen({ tag }: { tag: string }) {
  const vault = useVault();
  const c = usePalette();
  const notes = vault.index.notesWithTag(tag);
  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <Stack.Screen options={{ title: `#${tag}` }} />
      <FlatList
        data={notes}
        keyExtractor={(n) => n.path}
        ItemSeparatorComponent={Sep}
        ListEmptyComponent={
          <Text style={[s.empty, { color: c.muted }]}>No notes have this tag now.</Text>
        }
        renderItem={({ item }) => <NoteRow path={item.path} c={c} />}
      />
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  row: { paddingHorizontal: 16, paddingVertical: 11 },
  title: { fontSize: 16, fontWeight: "500" },
  path: { fontSize: 12, marginTop: 2 },
  snippet: { fontSize: 14, marginTop: 4 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  search: {
    margin: 12,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  section: {
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  empty: { textAlign: "center", marginTop: 48, fontSize: 15, paddingHorizontal: 24 },
  error: { paddingHorizontal: 16 },
  segments: { flexDirection: "row", margin: 12, borderRadius: 10, padding: 3 },
  segment: { flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 8 },
  taskRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 16,
    paddingVertical: 9,
    gap: 12,
  },
  box: {
    width: 22,
    height: 22,
    borderWidth: 2,
    borderRadius: 6,
    marginTop: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  taskText: { fontSize: 16 },
  struck: { textDecorationLine: "line-through" },
  tagRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingRight: 16,
    paddingVertical: 12,
  },
  count: { fontSize: 14 },
});
