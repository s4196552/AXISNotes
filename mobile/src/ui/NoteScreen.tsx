import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Stack, router, useFocusEffect } from "expo-router";
import { stem } from "../core/paths";
import { useDialogs } from "./useDialogs";
import { HeaderButton } from "./HeaderButton";
import { Markdown } from "./Markdown";
import { NoteEditor } from "./NoteEditor";
import { chooseTemplate } from "./templates";
import { ELSEWHERE, followLink, openNote, openTag } from "./navigation";
import { usePalette } from "./theme";
import { useVault } from "./vaultStore";

// One note: rendered to read (tap links, tags and tasks) or as text to edit. Edits save on
// their own shortly after typing stops and when leaving; a change made elsewhere meanwhile
// keeps both versions (Vault.save).

const SAVE_DELAY = 600;

export function NoteScreen({
  path: initialPath,
  startEditing,
}: {
  path: string;
  startEditing: boolean;
}) {
  const vault = useVault();
  const c = usePalette();
  const [path, setPath] = useState(initialPath);
  const [text, setText] = useState<string | null>(null);
  const [editing, setEditing] = useState(startEditing);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<string | null>(null);
  const { showMenu, ask: setPrompt, element: dialogs } = useDialogs();
  // What the file held when last read or saved, and the latest typed text.
  const base = useRef<string | null>(null);
  const latest = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The note's current path for async work (it changes on rename).
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  const load = useCallback(async () => {
    try {
      const t = await vault.read(pathRef.current);
      base.current = t;
      latest.current = t;
      setText(t);
      setError("");
    } catch {
      setError("This note is no longer there. It may have been moved or deleted.");
    }
  }, [vault]);

  useEffect(() => {
    void load();
  }, [load, initialPath]);

  // Coming back to this screen: the note may have changed meanwhile (a task ticked in the
  // Tasks tab, an edit in a linked note). Re-read it unless there are unsaved edits.
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      if (latest.current === base.current) void load();
    }, [load]),
  );

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const t = latest.current;
    if (t === null || base.current === null || t === base.current) return;
    try {
      const r = await vault.save(pathRef.current, t, base.current);
      if (r.ok) base.current = t;
      else {
        // The file changed elsewhere; ours is safe in the conflict copy. Show the file's version.
        setConflict(r.conflictPath);
        await load();
      }
    } catch (e) {
      setError(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [vault, load]);

  // Save when leaving the screen.
  useEffect(() => () => void flush(), [flush]);

  const onChange = (t: string) => {
    setText(t);
    latest.current = t;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY);
  };

  const toggleTask = async (line: number, done: boolean) => {
    await flush();
    try {
      await vault.setTaskDone(pathRef.current, line, done);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const rename = () =>
    setPrompt({
      title: "Rename note",
      initial: stem(path),
      message: "Links to it in other notes are updated.",
      confirm: "Rename",
      onSubmit: async (name) => {
        await flush();
        const next = await vault.rename(pathRef.current, name);
        pathRef.current = next;
        setPath(next);
        router.setParams({ path: next });
        // Links in this note to itself may have been rewritten.
        await load();
      },
    });

  const remove = () =>
    setPrompt({
      title: `Move "${stem(path)}" to the trash?`,
      message: "It goes to the vault's .trash folder and can be restored from there.",
      confirm: "Move to trash",
      destructive: true,
      noInput: true,
      onSubmit: async () => {
        await flush();
        latest.current = null;
        await vault.trash(pathRef.current);
        router.back();
      },
    });

  const backlinks = text === null ? [] : vault.index.backlinks(path);

  return (
    <KeyboardAvoidingView
      style={[s.fill, { backgroundColor: c.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
    >
      <Stack.Screen
        options={{
          title: stem(path),
          headerRight: () => (
            <View style={s.headerButtons}>
              <HeaderButton
                label={editing ? "Done" : "Edit"}
                onPress={() => {
                  if (editing) void flush();
                  setEditing(!editing);
                }}
              />
              <HeaderButton
                label="⋯"
                accessibilityLabel="Note menu"
                onPress={() =>
                  showMenu({
                    actions: [
                      {
                        label: "Ask AI about this note",
                        // Saved first, so the note is sent as it reads now.
                        onPress: () =>
                          void flush().then(() =>
                            router.push({ pathname: "/ai", params: { path, task: "ask" } }),
                          ),
                      },
                      {
                        label: "Fix spelling and grammar",
                        // Saved first, so the note is sent as it reads now.
                        onPress: () =>
                          void flush().then(() =>
                            router.push({ pathname: "/ai", params: { path, task: "fix" } }),
                          ),
                      },
                      { label: "Rename", onPress: rename },
                      { label: "Move to trash", onPress: remove, destructive: true },
                    ],
                  })
                }
              />
            </View>
          ),
        }}
      />
      {conflict ? (
        <View style={[s.banner, { backgroundColor: c.warnBg }]}>
          <Text style={[s.bannerText, { color: c.warnText }]}>
            This note changed on another device. Your version was kept in “{stem(conflict)}”.
          </Text>
          <View style={s.bannerButtons}>
            <HeaderButton label="Open it" onPress={() => openNote(conflict)} />
            <HeaderButton label="Dismiss" onPress={() => setConflict(null)} />
          </View>
        </View>
      ) : null}
      {error ? <Text style={[s.error, { color: c.danger }]}>{error}</Text> : null}
      {text === null ? null : editing ? (
        <NoteEditor
          path={path}
          text={text}
          onChange={onChange}
          onBlur={() => void flush()}
          autoFocus={startEditing}
          onTemplate={(insert) =>
            chooseTemplate(vault, { showMenu, ask: setPrompt }, stem(path), insert, setError)
          }
        />
      ) : (
        <ScrollView contentContainerStyle={s.read}>
          {text.trim() === "" ? (
            <Pressable onPress={() => setEditing(true)}>
              <Text style={[s.empty, { color: c.faint }]}>Empty note. Tap to write.</Text>
            </Pressable>
          ) : (
            <Markdown
              text={text}
              isResolved={(t) =>
                vault.index.resolve(t, path) !== null || vault.index.resolveFile(t, path) !== null
              }
              onOpenLink={(t) =>
                void followLink(vault, t, path, (file) =>
                  setPrompt({
                    title: stem(file),
                    message: ELSEWHERE,
                    confirm: "OK",
                    noInput: true,
                    onSubmit: () => undefined,
                  }),
                )
              }
              onOpenTag={openTag}
              onToggleTask={(line, done) => void toggleTask(line, done)}
            />
          )}
          {backlinks.length > 0 && (
            <View style={[s.backlinks, { borderColor: c.border }]}>
              <Text style={[s.backTitle, { color: c.muted }]}>Linked from {backlinks.length}</Text>
              {backlinks.map((b) => (
                <Pressable
                  key={b.path}
                  onPress={() => openNote(b.path)}
                  style={({ pressed }) => [
                    s.backRow,
                    { backgroundColor: pressed ? c.raised : c.surface },
                  ]}
                  accessibilityRole="link"
                >
                  <Text style={[s.backName, { color: c.link }]}>{stem(b.path)}</Text>
                  <Text style={[s.backContext, { color: c.muted }]} numberOfLines={2}>
                    {b.context}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      )}
      {dialogs}
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  headerButtons: { flexDirection: "row", alignItems: "center" },
  read: { padding: 18, paddingBottom: 60 },
  empty: { fontSize: 16, marginTop: 24 },
  error: { padding: 12 },
  banner: { padding: 12 },
  bannerText: { fontSize: 14 },
  bannerButtons: { flexDirection: "row", justifyContent: "flex-end" },
  backlinks: { marginTop: 32, borderTopWidth: 1, paddingTop: 12, gap: 8 },
  backTitle: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5 },
  backRow: { borderRadius: 8, padding: 10 },
  backName: { fontSize: 15, fontWeight: "600" },
  backContext: { fontSize: 13, marginTop: 2 },
});
