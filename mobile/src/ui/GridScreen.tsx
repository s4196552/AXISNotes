import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colName, refName } from "@axis/lib/formula/parser";
import type { SheetData, Workbook } from "@axis/lib/formula/sheet";
import { basename } from "../core/paths";
import {
  cellLook,
  gridLayout,
  HEAD_H,
  loadFunctions,
  NewerGridError,
  parseWorkbook,
  ROW_HEAD_W,
  sheetLabel,
  visibleCells,
  type Edge,
} from "../core/gridView";
import { usePalette, type Palette } from "./theme";
import { useVault } from "./vaultStore";

// A grid (.axgrid), read-only: the desktop's values, formats and merges, scrolled in both
// directions with column letters and row numbers alongside. Tap a cell to see what it holds.
// Editing stays on the computer.

/** Cells drawn beyond the screen's edge, so a quick scroll doesn't show blanks. */
const OVERSCAN = 240;

export function GridScreen({ path }: { path: string }) {
  const vault = useVault();
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const [book, setBook] = useState<Workbook | null>(null);
  const [error, setError] = useState("");
  const [sheetIx, setSheetIx] = useState(0);

  const load = useCallback(async () => {
    try {
      // Formulas need the function library; load it with the file so nothing shows #BUSY!.
      const [text] = await Promise.all([vault.read(path), loadFunctions()]);
      setBook(parseWorkbook(text));
      setError("");
    } catch (e) {
      setError(
        e instanceof NewerGridError
          ? "This grid was saved by a newer AXISNotes. Update the app to open it."
          : e instanceof SyntaxError
            ? "This grid file is damaged or isn't a grid. It's left as it is."
            : e instanceof Error
              ? e.message
              : String(e),
      );
    }
  }, [vault, path]);

  // Read again on return, so a grid that changed on the computer and synced shows anew.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const sheets = book?.sheets ?? [];
  const sheet = sheets[Math.min(sheetIx, sheets.length - 1)];

  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <Stack.Screen options={{ title: basename(path).replace(/\.axgrid$/i, "") }} />
      {error ? (
        <Text style={[s.message, { color: c.danger }]}>{error}</Text>
      ) : !sheet ? (
        <Text style={[s.message, { color: c.muted }]}>Loading…</Text>
      ) : (
        <SheetView key={sheetIx} sheet={sheet} c={c} />
      )}
      {sheets.length > 1 ? (
        <View style={{ backgroundColor: c.surface, paddingBottom: insets.bottom }}>
          <ScrollView
            horizontal
            style={[s.tabs, { backgroundColor: c.surface, borderTopColor: c.border }]}
            contentContainerStyle={s.tabsInner}
            showsHorizontalScrollIndicator={false}
          >
            {sheets.map((sh, i) => (
              <Pressable
                key={i}
                onPress={() => setSheetIx(i)}
                style={[s.tab, i === sheetIx && { backgroundColor: c.bg }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: i === sheetIx }}
              >
                <Text style={{ color: i === sheetIx ? c.text : c.muted, fontWeight: "600" }}>
                  {sheetLabel(sh, i)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

function SheetView({ sheet, c }: { sheet: SheetData; c: Palette }) {
  const layout = useMemo(() => gridLayout(sheet), [sheet]);
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState({ w: 400, h: 700 });
  const [picked, setPicked] = useState<{ c: number; r: number } | null>(null);

  const cells = visibleCells(layout, {
    x: Math.max(0, scroll.x - OVERSCAN),
    y: Math.max(0, scroll.y - OVERSCAN),
    w: size.w + 2 * OVERSCAN,
    h: size.h + 2 * OVERSCAN,
  });
  const colsShown = [...new Set(cells.filter((p) => !p.merged).map((p) => p.c))];
  const rowsShown = [...new Set(cells.filter((p) => !p.merged).map((p) => p.r))];
  const raw = picked ? (sheet.cells[refName(picked.c, picked.r)] ?? "") : "";
  // The picked cell's outline, drawn over every cell so neighbours can't cover it.
  const pickedBox = picked && cells.find((p) => p.c === picked.c && p.r === picked.r);

  return (
    <View style={s.fill}>
      <View style={[s.bar, { backgroundColor: c.surface, borderBottomColor: c.border }]}>
        {picked ? (
          <>
            <Text style={[s.barRef, { color: c.muted }]}>{refName(picked.c, picked.r)}</Text>
            <Text style={[s.barText, { color: c.text }]} numberOfLines={3} selectable>
              {raw || " "}
            </Text>
          </>
        ) : (
          <Text style={{ color: c.faint }}>Tap a cell to see what it holds.</Text>
        )}
      </View>
      <View
        style={[
          s.headRow,
          { height: HEAD_H, backgroundColor: c.surface, borderBottomColor: c.border },
        ]}
      >
        <View style={{ width: ROW_HEAD_W }} />
        <View style={s.clip}>
          {colsShown.map((col) => (
            <View
              key={col}
              style={[
                s.colHead,
                {
                  left: layout.x[col]! - scroll.x,
                  width: layout.x[col + 1]! - layout.x[col]!,
                  height: HEAD_H,
                  borderRightColor: c.border,
                },
              ]}
            >
              <Text style={[s.headText, { color: c.muted }]}>{colName(col)}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={[s.fill, s.row]}>
        <View style={[s.rowHeads, { width: ROW_HEAD_W, backgroundColor: c.surface }]}>
          {rowsShown.map((r) => (
            <View
              key={r}
              style={[
                s.rowHead,
                {
                  top: layout.y[r]! - scroll.y,
                  height: layout.y[r + 1]! - layout.y[r]!,
                  width: ROW_HEAD_W,
                  borderBottomColor: c.border,
                  borderRightColor: c.border,
                },
              ]}
            >
              <Text style={[s.headText, { color: c.muted }]}>{r + 1}</Text>
            </View>
          ))}
        </View>
        <ScrollView
          horizontal
          scrollEventThrottle={16}
          onScroll={(e) => setScroll((p) => ({ ...p, x: e.nativeEvent.contentOffset.x }))}
          onLayout={(e) =>
            setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
          }
          bounces={false}
        >
          <ScrollView
            nestedScrollEnabled
            scrollEventThrottle={16}
            onScroll={(e) => setScroll((p) => ({ ...p, y: e.nativeEvent.contentOffset.y }))}
            style={{ width: layout.width }}
            contentContainerStyle={{ width: layout.width, height: layout.height + 40 }}
            bounces={false}
          >
            {cells.map((p) => (
              <Cell
                key={p.addr}
                sheet={sheet}
                layout={layout}
                p={p}
                c={c}
                onPress={() => setPicked({ c: p.c, r: p.r })}
              />
            ))}
            {pickedBox ? (
              <View
                pointerEvents="none"
                style={[
                  s.picked,
                  {
                    left: pickedBox.x,
                    top: pickedBox.y,
                    width: pickedBox.w,
                    height: pickedBox.h,
                    borderColor: c.accent,
                  },
                ]}
              />
            ) : null}
          </ScrollView>
        </ScrollView>
      </View>
    </View>
  );
}

const edge = (e: Edge | undefined, c: Palette) =>
  e ? { width: e.width, color: e.color ?? c.text, style: e.style } : null;

function Cell({
  sheet,
  layout,
  p,
  c,
  onPress,
}: {
  sheet: SheetData;
  layout: ReturnType<typeof gridLayout>;
  p: ReturnType<typeof visibleCells>[number];
  c: Palette;
  onPress: () => void;
}) {
  const look = cellLook(sheet, layout, p.c, p.r);
  const right = edge(look.border.r, c);
  const bottom = edge(look.border.b, c);
  const top = edge(look.border.t, c);
  const left = edge(look.border.l, c);
  const lines = [look.underline && "underline", look.strike && "line-through"].filter(Boolean);
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={`${p.addr}${look.text ? `: ${look.text}` : ""}`}
      style={[
        s.cell,
        {
          left: p.x,
          top: p.y,
          width: p.w,
          height: p.h,
          // No background unless filled: where Android rounds two cells onto the same pixel
          // row, an opaque cell would hide its neighbour's gridline.
          backgroundColor: look.fill,
          borderRightColor: right?.color ?? c.border,
          borderRightWidth: right?.width ?? StyleSheet.hairlineWidth,
          borderBottomColor: bottom?.color ?? c.border,
          borderBottomWidth: bottom?.width ?? StyleSheet.hairlineWidth,
          borderTopWidth: top?.width ?? 0,
          borderTopColor: top?.color,
          borderLeftWidth: left?.width ?? 0,
          borderLeftColor: left?.color,
          justifyContent:
            look.valign === "top" ? "flex-start" : look.valign === "middle" ? "center" : "flex-end",
        },
      ]}
    >
      {look.text ? (
        <Text
          numberOfLines={look.wrap ? undefined : 1}
          style={{
            color: look.error ? c.danger : (look.color ?? c.text),
            fontWeight: look.bold ? "700" : "400",
            fontStyle: look.italic ? "italic" : "normal",
            textDecorationLine: lines.length
              ? (lines.join(" ") as "underline" | "line-through" | "underline line-through")
              : "none",
            fontSize: look.fontSize ? look.fontSize * (4 / 3) : 14,
            textAlign: look.align,
          }}
        >
          {look.text}
        </Text>
      ) : null}
    </Pressable>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  row: { flexDirection: "row" },
  message: { textAlign: "center", marginTop: 48, fontSize: 15, paddingHorizontal: 24 },
  bar: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 38,
  },
  barRef: { fontWeight: "700", minWidth: 40, fontVariant: ["tabular-nums"] },
  barText: { flex: 1, fontFamily: "monospace" },
  headRow: { flexDirection: "row", borderBottomWidth: StyleSheet.hairlineWidth },
  clip: { flex: 1, overflow: "hidden" },
  rowHeads: { flexShrink: 0, overflow: "hidden" },
  colHead: {
    position: "absolute",
    top: 0,
    alignItems: "center",
    justifyContent: "center",
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  rowHead: {
    position: "absolute",
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  headText: { fontSize: 12, fontWeight: "600" },
  picked: { position: "absolute", borderWidth: 2 },
  cell: { position: "absolute", paddingHorizontal: 4, paddingVertical: 2, overflow: "hidden" },
  tabs: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth },
  tabsInner: { padding: 6, gap: 4 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
});
