import { useMemo, useRef, useState, type ComponentRef } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import {
  addTemplate,
  completeLink,
  cycleHeading,
  indent,
  linkQuery,
  startLink,
  suggestLinks,
  toggleList,
  wrap,
  type Edit,
  type Sel,
} from "../core/editing";
import { dirname } from "../core/paths";
import { mono, usePalette } from "./theme";
import { useVault } from "./vaultStore";

// The note's text to edit, with a toolbar above the keyboard and note suggestions while a
// `[[link` is being typed. Each toolbar button is one plain-text edit (core/editing.ts).

export function NoteEditor({
  path,
  text,
  onChange,
  onBlur,
  autoFocus,
  onTemplate,
}: {
  path: string;
  text: string;
  onChange: (text: string) => void;
  onBlur: () => void;
  autoFocus: boolean;
  /** Asks for a template and gives its rendered text to `insert`. */
  onTemplate: (insert: (rendered: { text: string; cursor: number }) => void) => void;
}) {
  const vault = useVault();
  const c = usePalette();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [sel, setSel] = useState<Sel>({ start: text.length, end: text.length });
  // Set after an edit so the caret lands where it should; dropped on the next user move.
  const [forced, setForced] = useState<Sel | undefined>(undefined);

  // On the web, read the caret from the text box: browsers only report range selections, not
  // the caret moving as you type. Phones report every move through onSelectionChange.
  const domSel = (): Sel | null => {
    if (Platform.OS !== "web") return null;
    const el = input.current as unknown as { selectionStart?: unknown; selectionEnd?: unknown };
    return typeof el?.selectionStart === "number" && typeof el.selectionEnd === "number"
      ? { start: el.selectionStart, end: el.selectionEnd }
      : null;
  };
  const current = () => domSel() ?? sel;

  const changeText = (t: string) => {
    onChange(t);
    const d = domSel();
    if (d) setSel(d);
  };

  const apply = (e: Edit) => {
    onChange(e.text);
    setSel(e.sel);
    setForced(e.sel);
    input.current?.focus();
  };

  const query = sel.start === sel.end ? linkQuery(text, sel.start) : null;
  const suggestions = useMemo(
    () => (query ? suggestLinks(vault.index, query.query, path) : []),
    // vault.version: new notes show up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query?.query, path, vault, vault.version],
  );

  const pickSuggestion = (link: string) => {
    if (!query) return;
    apply(completeLink(text, query.start, sel.start, link));
  };

  const newNoteFromQuery = async () => {
    if (!query || !query.query.trim()) return;
    const { start, query: q } = query;
    const caret = sel.start;
    const name = q.trim();
    const created = await vault.createNote(dirname(path), name);
    const link = vault.index.resolve(name, path) === created ? name : created.replace(/\.md$/, "");
    apply(completeLink(text, start, caret, link));
  };

  const tools: { label: string; a11y: string; edit: (t: string, s: Sel) => Edit }[] = [
    { label: "H", a11y: "Heading", edit: cycleHeading },
    { label: "B", a11y: "Bold", edit: (t, s) => wrap(t, s, "**") },
    { label: "I", a11y: "Italic", edit: (t, s) => wrap(t, s, "*") },
    { label: "•", a11y: "Bulleted list", edit: (t, s) => toggleList(t, s, "bullet") },
    { label: "1.", a11y: "Numbered list", edit: (t, s) => toggleList(t, s, "number") },
    { label: "☐", a11y: "Task", edit: (t, s) => toggleList(t, s, "task") },
    { label: "[[ ]]", a11y: "Link to a note", edit: startLink },
    { label: "#", a11y: "Tag", edit: (t, s) => insertTag(t, s) },
    { label: "→", a11y: "Indent", edit: (t, s) => indent(t, s, false) },
    { label: "←", a11y: "Outdent", edit: (t, s) => indent(t, s, true) },
  ];

  return (
    <View style={s.fill}>
      <TextInput
        ref={input}
        value={text}
        onChangeText={changeText}
        selection={forced}
        onSelectionChange={(e) => {
          setSel(e.nativeEvent.selection);
          setForced(undefined);
        }}
        onBlur={onBlur}
        multiline
        autoFocus={autoFocus}
        textAlignVertical="top"
        autoCapitalize="sentences"
        style={[s.editor, mono, { color: c.text }]}
        placeholder="Start writing…"
        placeholderTextColor={c.faint}
        accessibilityLabel="Note text"
        scrollEnabled
      />
      {query ? (
        <View style={[s.suggest, { borderColor: c.border, backgroundColor: c.surface }]}>
          <ScrollView keyboardShouldPersistTaps="always" style={s.suggestList}>
            {suggestions.map((sg) => (
              <Pressable
                key={sg.path}
                onPress={() => pickSuggestion(sg.link)}
                style={({ pressed }) => [s.suggestRow, pressed && { backgroundColor: c.raised }]}
                accessibilityRole="button"
                accessibilityLabel={`Link to ${sg.link}`}
              >
                <Text style={[s.suggestName, { color: c.text }]} numberOfLines={1}>
                  {sg.link}
                  {sg.alias ? <Text style={{ color: c.muted }}> · {sg.alias}</Text> : null}
                </Text>
                {sg.link !== sg.path.replace(/\.md$/, "") ? (
                  <Text style={[s.suggestPath, { color: c.faint }]} numberOfLines={1}>
                    {sg.path}
                  </Text>
                ) : null}
              </Pressable>
            ))}
            {query.query.trim() &&
            !suggestions.some(
              (sg) => sg.link.toLowerCase() === query.query.trim().toLowerCase(),
            ) ? (
              <Pressable
                onPress={() => void newNoteFromQuery()}
                style={({ pressed }) => [s.suggestRow, pressed && { backgroundColor: c.raised }]}
                accessibilityRole="button"
              >
                <Text style={[s.suggestName, { color: c.accent }]} numberOfLines={1}>
                  New note “{query.query.trim()}”
                </Text>
              </Pressable>
            ) : null}
            {suggestions.length === 0 && !query.query.trim() ? (
              <Text style={[s.suggestHint, { color: c.faint }]}>Type a note name</Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
      <View style={[s.toolbar, { borderColor: c.border, backgroundColor: c.surface }]}>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
        >
          {tools.map((t) => (
            <Pressable
              key={t.a11y}
              onPress={() => apply(t.edit(text, current()))}
              style={({ pressed }) => [s.tool, pressed && { backgroundColor: c.raised }]}
              accessibilityRole="button"
              accessibilityLabel={t.a11y}
            >
              <Text
                style={[
                  s.toolText,
                  { color: c.text },
                  t.label === "B" && s.bold,
                  t.label === "I" && s.italic,
                ]}
              >
                {t.label}
              </Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => {
              const at = current();
              onTemplate((r) => apply(addTemplate(text, at, r)));
            }}
            style={({ pressed }) => [s.tool, pressed && { backgroundColor: c.raised }]}
            accessibilityRole="button"
            accessibilityLabel="Insert a template"
          >
            <Text style={[s.toolText, { color: c.text }]}>Template</Text>
          </Pressable>
        </ScrollView>
      </View>
    </View>
  );
}

function insertTag(text: string, sel: Sel): Edit {
  const before = text.slice(0, sel.start);
  const space = before === "" || /\s$/.test(before) ? "" : " ";
  const ins = `${space}#`;
  const pos = sel.start + ins.length;
  return { text: before + ins + text.slice(sel.end), sel: { start: pos, end: pos } };
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  editor: { flex: 1, padding: 18, fontSize: 15, lineHeight: 22 },
  suggest: { borderTopWidth: 1 },
  suggestList: { maxHeight: 200 },
  suggestRow: { paddingHorizontal: 16, paddingVertical: 9 },
  suggestName: { fontSize: 15 },
  suggestPath: { fontSize: 12, marginTop: 1 },
  suggestHint: { paddingHorizontal: 16, paddingVertical: 10, fontSize: 14 },
  toolbar: { borderTopWidth: 1 },
  tool: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  toolText: { fontSize: 16 },
  bold: { fontWeight: "800" },
  italic: { fontStyle: "italic" },
});
