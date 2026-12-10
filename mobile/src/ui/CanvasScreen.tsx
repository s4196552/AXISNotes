import { useCallback, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Linking,
  StyleSheet,
  Text,
  useColorScheme,
  View,
  type GestureResponderEvent,
} from "react-native";
import Svg, {
  G,
  Ellipse,
  Image as SvgImage,
  Path,
  Rect,
  Text as SvgText,
  TSpan,
} from "react-native-svg";
import { Stack, useFocusEffect } from "expo-router";
import type { CanvasFile } from "@axis/lib/canvas";
import { basename, stem } from "../core/paths";
import {
  canvasShapes,
  cardPreview,
  darkColor,
  hitAt,
  parseCanvas,
  shapeBounds,
  type Shape,
} from "../core/canvasView";
import type { Vault } from "../core/vault";
import { HeaderButton } from "./HeaderButton";
import { openNote } from "./navigation";
import { usePalette, type Palette } from "./theme";
import { useDialogs } from "./useDialogs";
import { useVault } from "./vaultStore";

// A canvas (.axcanvas), read-only: shapes, arrows, text, drawings, pictures and live note
// cards. Drag to move around, pinch to zoom, tap a note card to open its note. Drawing and
// arranging stay on the computer.

interface View2D {
  k: number;
  x: number;
  y: number;
}

const MIN_K = 0.05;
const MAX_K = 8;
const TAP_SLOP = 8;

export function CanvasScreen({ path }: { path: string }) {
  const vault = useVault();
  const c = usePalette();
  const dark = useColorScheme() === "dark";
  const [file, setFile] = useState<CanvasFile | null>(null);
  const [error, setError] = useState("");
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState<View2D | null>(null);
  const { ask, element: dialogs } = useDialogs();
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });

  const load = useCallback(async () => {
    try {
      setFile(parseCanvas(await vault.read(path)));
      setError("");
    } catch (e) {
      setError(
        e instanceof SyntaxError || (e instanceof Error && e.message === "not a canvas")
          ? "This canvas file is damaged or isn't a canvas. It's left as it is."
          : e instanceof Error
            ? e.message
            : String(e),
      );
    }
  }, [vault, path]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const shapes = useMemo(() => (file ? canvasShapes(file) : []), [file]);
  const bounds = useMemo(() => shapeBounds(shapes), [shapes]);
  const fit = useCallback((): View2D | null => {
    if (!size) return null;
    const k = Math.min(MAX_K, Math.max(MIN_K, Math.min(size.w / bounds.w, size.h / bounds.h, 1.5)));
    return {
      k,
      x: (size.w - bounds.w * k) / 2 - bounds.x * k,
      y: (size.h - bounds.h * k) / 2 - bounds.y * k,
    };
  }, [size, bounds]);
  const shown = view ?? fit();

  // The gesture: one finger pans, two pinch about their midpoint; a short touch is a tap.
  const g = useRef<{
    start: View2D;
    fingers: number;
    dist: number;
    mid: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const local = (t: { pageX: number; pageY: number }) => ({
    x: t.pageX - origin.current.x,
    y: t.pageY - origin.current.y,
  });
  const begin = (e: GestureResponderEvent) => {
    const touches = e.nativeEvent.touches;
    const now = shown;
    if (!now) return;
    const pts = touches.length ? [...touches].map(local) : [local(e.nativeEvent)];
    const mid = {
      x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
      y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
    };
    const dist = pts.length > 1 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) || 1 : 1;
    g.current = { start: now, fingers: pts.length, dist, mid, moved: g.current?.moved ?? false };
  };
  const tap = (p: { x: number; y: number }) => {
    const now = shown;
    if (!now) return;
    const hit = hitAt(shapes, (p.x - now.x) / now.k, (p.y - now.y) / now.k);
    if (hit?.kind === "card") {
      const target = cardNote(vault, hit.note);
      if (target) openNote(target);
      else
        ask({
          title: "Note not found",
          message: `“${hit.note}” isn't in this vault on the phone.`,
          confirm: "OK",
          noInput: true,
          onSubmit: () => undefined,
        });
    } else if (hit?.kind === "link" && /^https?:\/\//i.test(hit.url))
      ask({
        title: "Open this link?",
        message: hit.url,
        confirm: "Open in browser",
        noInput: true,
        onSubmit: () => void Linking.openURL(hit.url),
      });
  };
  // The view's own touch handlers (not PanResponder): plain event handlers, fresh each render.
  const touch = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (e: GestureResponderEvent) => {
      g.current = null;
      begin(e);
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const cur = g.current;
      const touches = [...e.nativeEvent.touches].map(local);
      if (!cur || touches.length === 0) return;
      if (touches.length !== cur.fingers) {
        begin(e); // a finger landed or lifted: carry on from here
        return;
      }
      const mid = {
        x: touches.reduce((a, p) => a + p.x, 0) / touches.length,
        y: touches.reduce((a, p) => a + p.y, 0) / touches.length,
      };
      let k = cur.start.k;
      if (touches.length > 1) {
        const d = Math.hypot(touches[0]!.x - touches[1]!.x, touches[0]!.y - touches[1]!.y);
        k = Math.min(MAX_K, Math.max(MIN_K, (cur.start.k * d) / cur.dist));
      }
      if (Math.hypot(mid.x - cur.mid.x, mid.y - cur.mid.y) > TAP_SLOP || touches.length > 1)
        cur.moved = true;
      // Keep the scene point under the fingers' first midpoint under their midpoint now.
      const sx = (cur.mid.x - cur.start.x) / cur.start.k;
      const sy = (cur.mid.y - cur.start.y) / cur.start.k;
      setView({ k, x: mid.x - sx * k, y: mid.y - sy * k });
    },
    onResponderRelease: (e: GestureResponderEvent) => {
      if (g.current && !g.current.moved) tap(local(e.nativeEvent));
      g.current = null;
    },
    onResponderTerminate: () => {
      g.current = null;
    },
  };

  const bg = file?.appState.viewBackgroundColor;
  const paper = tone(typeof bg === "string" && /^#[0-9a-f]{3,8}$/i.test(bg) ? bg : "#ffffff", dark);

  return (
    <View style={[s.fill, { backgroundColor: c.bg }]}>
      <Stack.Screen
        options={{
          title: basename(path).replace(/\.axcanvas$/i, ""),
          headerRight: () => <HeaderButton label="Fit" onPress={() => setView(null)} />,
        }}
      />
      {error ? (
        <Text style={[s.message, { color: c.danger }]}>{error}</Text>
      ) : (
        <View
          ref={box}
          style={[s.fill, { backgroundColor: paper }]}
          onLayout={(e) => {
            setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });
            box.current?.measureInWindow((x, y) => (origin.current = { x, y }));
          }}
          {...touch}
          accessibilityLabel={`Canvas with ${shapes.length} items. Drag to move, pinch to zoom.`}
        >
          {file && size && shown ? (
            <Svg width={size.w} height={size.h} pointerEvents="none">
              <G transform={`translate(${shown.x} ${shown.y}) scale(${shown.k})`}>
                {shapes.map((sh) => (
                  <ShapeView key={sh.id} sh={sh} dark={dark} c={c} vault={vault} />
                ))}
              </G>
            </Svg>
          ) : null}
          {file && shapes.length === 0 ? (
            <Text style={[s.message, { color: c.muted }]}>This canvas is empty.</Text>
          ) : null}
        </View>
      )}
      {dialogs}
    </View>
  );
}

/** The vault path a note card shows (`axis:School/Biology.md`), if the note is here. */
function cardNote(vault: Vault, note: string): string | null {
  const p = note.replace(/^\/+/, "");
  if (vault.index.notes.has(p)) return p;
  return vault.index.resolve(p);
}

const tone = (col: string | undefined, dark: boolean) =>
  col === undefined ? undefined : dark ? darkColor(col) : col;

function rotated(sh: { rotate: number; cx: number; cy: number }) {
  return sh.rotate ? `rotate(${sh.rotate} ${sh.cx} ${sh.cy})` : undefined;
}

// Excalidraw's hand-drawn fonts aren't on the phone; its text shows in the system sans-serif.
const FONTS = { hand: "sans-serif", sans: "sans-serif", mono: "monospace" } as const;

function ShapeView({ sh, dark, c, vault }: { sh: Shape; dark: boolean; c: Palette; vault: Vault }) {
  switch (sh.kind) {
    case "rect":
    case "ellipse":
    case "path": {
      const common = {
        stroke: tone(sh.stroke, dark) ?? "none",
        strokeWidth: sh.strokeWidth,
        strokeDasharray: sh.dash,
        strokeLinecap: "round" as const,
        strokeLinejoin: "round" as const,
        fill: tone(sh.fill, dark) ?? "none",
        fillOpacity: sh.fillOpacity,
        opacity: sh.opacity,
        transform: rotated(sh),
      };
      if (sh.kind === "rect")
        return <Rect x={sh.x} y={sh.y} width={sh.w} height={sh.h} rx={sh.r} {...common} />;
      if (sh.kind === "ellipse")
        return <Ellipse cx={sh.cx} cy={sh.cy} rx={sh.rx} ry={sh.ry} {...common} />;
      return <Path d={sh.d} {...common} />;
    }
    case "text":
      return (
        <SvgText
          fontSize={sh.size}
          fontFamily={FONTS[sh.family]}
          fill={tone(sh.color, dark)}
          textAnchor={sh.anchor}
          opacity={sh.opacity}
          transform={rotated(sh)}
        >
          {sh.lines.map((line, i) => (
            <TSpan key={i} x={sh.x} y={sh.y + i * sh.size * sh.lineHeight + sh.size * 0.95}>
              {line || " "}
            </TSpan>
          ))}
        </SvgText>
      );
    case "image":
      return (
        <SvgImage
          x={sh.x}
          y={sh.y}
          width={sh.w}
          height={sh.h}
          href={sh.href}
          opacity={sh.opacity}
          transform={rotated(sh)}
          preserveAspectRatio="none"
        />
      );
    case "card": {
      const target = cardNote(vault, sh.note);
      const text = target ? (vault.index.notes.get(target)?.text ?? "") : "";
      const lines = Math.max(0, Math.floor((sh.h - 50) / 20));
      const chars = Math.max(4, Math.floor((sh.w - 28) / 7.6));
      const cut = (t: string) => (t.length > chars ? `${t.slice(0, chars - 1)}…` : t);
      return (
        <G>
          <Rect
            x={sh.x}
            y={sh.y}
            width={sh.w}
            height={sh.h}
            rx={10}
            fill={c.surface}
            stroke={c.border}
            strokeWidth={1.5}
          />
          <SvgText
            x={sh.x + 14}
            y={sh.y + 30}
            fontSize={17}
            fontWeight="700"
            fill={target ? c.text : c.faint}
          >
            {cut(target ? stem(target) : `${stem(sh.note)} (missing)`)}
          </SvgText>
          {cardPreview(text, lines).map((l, i) => (
            <SvgText key={i} x={sh.x + 14} y={sh.y + 56 + i * 20} fontSize={13} fill={c.muted}>
              {cut(l)}
            </SvgText>
          ))}
        </G>
      );
    }
    case "link":
      return (
        <G>
          <Rect
            x={sh.x}
            y={sh.y}
            width={sh.w}
            height={sh.h}
            rx={8}
            fill={c.surface}
            stroke={c.border}
          />
          <SvgText x={sh.x + 10} y={sh.y + 24} fontSize={13} fill={c.link}>
            {sh.url.length > 40 ? `${sh.url.slice(0, 39)}…` : sh.url}
          </SvgText>
        </G>
      );
    case "frame":
      return (
        <G>
          <Rect
            x={sh.x}
            y={sh.y}
            width={sh.w}
            height={sh.h}
            rx={4}
            fill="none"
            stroke={c.faint}
            strokeWidth={1}
          />
          <SvgText x={sh.x} y={sh.y - 6} fontSize={14} fill={c.muted}>
            {sh.name}
          </SvgText>
        </G>
      );
  }
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  message: { textAlign: "center", marginTop: 48, fontSize: 15, paddingHorizontal: 24 },
});
