import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import type { Entry } from "../core/fs";
import { basename, isHidden, isNote, safeName, stem } from "../core/paths";
import { useDialogs } from "./useDialogs";
import { HeaderButton } from "./HeaderButton";
import { openFolder, openNote } from "./navigation";
import { chooseTemplate } from "./templates";
import { usePalette } from "./theme";
import { useVault } from "./vaultStore";

// A folder's contents: folders first, then files, by name. Tap opens, long press for
// rename and delete. The vault root also offers today's note and quick capture.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function icon(e: Entry): string {
  if (e.dir) return "📁";
  if (isNote(e.path)) return "📝";
  if (/\.axgrid$/i.test(e.path)) return "▦";
  if (/\.axcanvas$/i.test(e.path)) return "🎨";
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(e.path)) return "🖼";
  if (/\.pdf$/i.test(e.path)) return "📕";
  return "📄";
}

function when(mtime: number): string {
  if (!mtime) return "";
  const d = new Date(mtime);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function FolderView({ dir }: { dir: string }) {
  const vault = useVault();
  const c = usePalette();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const { showMenu: setMenu, ask: setPrompt, element: dialogs } = useDialogs();
  const [note, setNote] = useState("");

  useEffect(() => {
    let live = true;
    vault.fs
      .list(dir)
      .then((list) => {
        if (!live) return;
        setError("");
        setEntries(
          list
            .filter((e) => !isHidden(e.path))
            .sort((a, b) => Number(b.dir) - Number(a.dir) || collator.compare(a.name, b.name)),
        );
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [vault, dir, vault.version]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await vault.reload();
    } finally {
      setRefreshing(false);
    }
  }, [vault]);

  const newNote = () =>
    setPrompt({
      title: "New note",
      confirm: "Create",
      initial: "Untitled",
      onSubmit: async (name) => openNote(await vault.createNote(dir, name), true),
    });
  const fromTemplate = () =>
    setPrompt({
      title: "New note from template",
      confirm: "Next",
      initial: "Untitled",
      onSubmit: (name) => {
        chooseTemplate(
          vault,
          { showMenu: setMenu, ask: setPrompt },
          safeName(name) || "Untitled",
          async (r) => openNote(await vault.createNote(dir, name, r.text), true),
          setError,
        );
      },
    });
  const newFolder = () =>
    setPrompt({
      title: "New folder",
      confirm: "Create",
      onSubmit: async (name) => {
        await vault.createFolder(dir, name);
      },
    });
  const capture = () =>
    setPrompt({
      title: "Quick capture",
      message:
        vault.config.capture.destination === "daily"
          ? "Adds to today's daily note."
          : `Adds to ${vault.config.capture.note}.`,
      confirm: "Add",
      onSubmit: async (text) => {
        const path = await vault.capture(text);
        if (!path) return "Type something to capture.";
        setNote(`Added to ${stem(path)}`);
      },
    });

  const today = async () => {
    try {
      openNote(await vault.ensureDaily());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const entryMenu = (e: Entry) =>
    setMenu({
      title: e.name,
      actions: [
        {
          label: "Rename",
          onPress: () =>
            setPrompt({
              title: `Rename ${e.dir ? "folder" : "note"}`,
              initial: e.dir || !isNote(e.path) ? e.name : stem(e.path),
              confirm: "Rename",
              message: "Links to it in other notes are updated.",
              onSubmit: async (name) => {
                await vault.rename(e.path, name);
              },
            }),
        },
        {
          label: "Move to trash",
          destructive: true,
          onPress: () =>
            setPrompt({
              title: `Move "${e.dir ? e.name : stem(e.path)}" to the trash?`,
              message: "It goes to the vault's .trash folder and can be restored from there.",
              confirm: "Move to trash",
              destructive: true,
              noInput: true,
              onSubmit: async () => {
                await vault.trash(e.path);
              },
            }),
        },
      ],
    });

  const open = (e: Entry) => {
    if (e.dir) openFolder(e.path);
    else if (isNote(e.path)) openNote(e.path);
    else
      setPrompt({
        title: basename(e.path),
        message:
          "This kind of file opens in AXISNotes on your computer. The phone can't show it yet.",
        confirm: "OK",
        noInput: true,
        onSubmit: () => undefined,
      });
  };

  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <Stack.Screen
        options={{
          title: dir ? basename(dir) : "AXISNotes",
          headerRight: () => (
            <View style={s.headerButtons}>
              {!dir && <HeaderButton label="Today" onPress={today} />}
              {!dir && (
                <HeaderButton
                  label="⚙"
                  accessibilityLabel="Settings"
                  onPress={() => router.push("/settings")}
                />
              )}
              <HeaderButton
                label="＋"
                accessibilityLabel="New"
                onPress={() =>
                  setMenu({
                    actions: [
                      { label: "New note", onPress: newNote },
                      { label: "New note from template", onPress: fromTemplate },
                      { label: "New folder", onPress: newFolder },
                      { label: "Quick capture", onPress: capture },
                    ],
                  })
                }
              />
            </View>
          ),
        }}
      />
      {note ? (
        <Pressable onPress={() => setNote("")} style={[s.banner, { backgroundColor: c.tagBg }]}>
          <Text style={{ color: c.text }}>{note}</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={[s.error, { color: c.danger }]}>{error}</Text> : null}
      <FlatList
        data={entries ?? []}
        keyExtractor={(e) => e.path}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        ItemSeparatorComponent={() => <View style={[s.sep, { backgroundColor: c.border }]} />}
        ListEmptyComponent={
          entries ? (
            <Text style={[s.empty, { color: c.muted }]}>
              {dir ? "This folder is empty." : "No notes yet. Tap ＋ to write one."}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => open(item)}
            onLongPress={() => entryMenu(item)}
            style={({ pressed }) => [s.row, pressed && { backgroundColor: c.surface }]}
            accessibilityRole="button"
            accessibilityHint="Long press for rename and delete"
          >
            <Text style={s.icon}>{icon(item)}</Text>
            <View style={s.fill}>
              <Text style={[s.name, { color: c.text }]} numberOfLines={1}>
                {item.dir || !isNote(item.path) ? item.name : stem(item.path)}
              </Text>
              {!item.dir && item.mtime ? (
                <Text style={[s.meta, { color: c.faint }]}>{when(item.mtime)}</Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => entryMenu(item)}
              hitSlop={10}
              accessibilityLabel={`More for ${item.name}`}
            >
              <Text style={[s.more, { color: c.faint }]}>⋯</Text>
            </Pressable>
          </Pressable>
        )}
      />
      {dialogs}
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  headerButtons: { flexDirection: "row", alignItems: "center", gap: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  icon: { fontSize: 20, width: 26, textAlign: "center" },
  name: { fontSize: 16 },
  meta: { fontSize: 12, marginTop: 2 },
  more: { fontSize: 20, paddingHorizontal: 4 },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: 54 },
  empty: { textAlign: "center", marginTop: 48, fontSize: 15 },
  error: { padding: 12 },
  banner: { padding: 12 },
});
