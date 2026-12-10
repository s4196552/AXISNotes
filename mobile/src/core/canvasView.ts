import { CARD_PREFIX, type CanvasElement, type CanvasFile } from "@axis/lib/canvas";
import { splitFrontmatter } from "@axis/lib/markdown";

// The phone's read-only canvas: an `.axcanvas` scene (Excalidraw JSON) turned into plain
// shapes that SVG can draw: boxes, ellipses, paths, text, images and AXISNotes note cards.
// Excalidraw's hand-drawn wobble is not copied; shapes are drawn clean.

export { parseCanvas } from "@axis/lib/canvas";

interface Paint {
  stroke?: string;
  strokeWidth: number;
  dash?: string;
  fill?: string;
  /** Hatched fills are drawn as a lighter solid fill. */
  fillOpacity: number;
  opacity: number;
  /** Degrees, about the element's centre. */
  rotate: number;
  cx: number;
  cy: number;
}

export type Shape =
  | ({ kind: "rect"; id: string; x: number; y: number; w: number; h: number; r: number } & Paint)
  | ({ kind: "ellipse"; id: string; cx: number; cy: number; rx: number; ry: number } & Paint)
  | ({ kind: "path"; id: string; d: string; closed: boolean } & Paint)
  | ({
      kind: "text";
      id: string;
      lines: string[];
      x: number;
      y: number;
      size: number;
      lineHeight: number;
      anchor: "start" | "middle" | "end";
      family: "hand" | "sans" | "mono";
      color: string;
    } & Pick<Paint, "opacity" | "rotate" | "cx" | "cy">)
  | ({
      kind: "image";
      id: string;
      x: number;
      y: number;
      w: number;
      h: number;
      href: string;
    } & Pick<Paint, "opacity" | "rotate" | "cx" | "cy">)
  | { kind: "card"; id: string; x: number; y: number; w: number; h: number; note: string }
  | { kind: "frame"; id: string; x: number; y: number; w: number; h: number; name: string }
  | { kind: "link"; id: string; x: number; y: number; w: number; h: number; url: string };

const num = (e: CanvasElement, k: string, d = 0) => {
  const v = e[k];
  return typeof v === "number" && Number.isFinite(v) ? v : d;
};
const str = (e: CanvasElement, k: string) => (typeof e[k] === "string" ? (e[k] as string) : "");

// Only plain colours: a file could come from anywhere, and a `url(…)` would make the phone
// fetch it.
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;
function color(v: unknown): string | undefined {
  if (typeof v !== "string" || !COLOR.test(v) || v.toLowerCase() === "transparent") return;
  return v;
}

/** Excalidraw's dark theme filter, `invert(93%) hue-rotate(180deg)`, applied to a colour. */
export function darkColor(c: string): string {
  const hex = toHex(c);
  if (!hex) return c;
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const inv = rgb.map((v) => v * (1 - 2 * 0.93) + 0.93);
  // The CSS hue-rotate matrix for 180°.
  const cos = -1;
  const sin = 0;
  const m = [
    0.213 + cos * 0.787 - sin * 0.213,
    0.715 - cos * 0.715 - sin * 0.715,
    0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143,
    0.715 + cos * 0.285 + sin * 0.14,
    0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787,
    0.715 - cos * 0.715 + sin * 0.715,
    0.072 + cos * 0.928 + sin * 0.072,
  ];
  const out = [0, 1, 2].map((row) =>
    Math.round(
      Math.min(
        1,
        Math.max(0, m[row * 3]! * inv[0]! + m[row * 3 + 1]! * inv[1]! + m[row * 3 + 2]! * inv[2]!),
      ) * 255,
    ),
  );
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

const NAMED: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  gray: "#808080",
  grey: "#808080",
  yellow: "#ffff00",
  orange: "#ffa500",
};
function toHex(c: string): string | null {
  const v = NAMED[c.toLowerCase()] ?? c;
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) return v.slice(0, 7);
  if (/^#[0-9a-f]{3,4}$/i.test(v)) return `#${[1, 2, 3].map((i) => v[i]! + v[i]!).join("")}`;
  return null;
}

function paint(e: CanvasElement, closed: boolean): Paint {
  const x = num(e, "x");
  const y = num(e, "y");
  const sw = Math.max(0.5, num(e, "strokeWidth", 2));
  const style = str(e, "strokeStyle");
  const fill = closed ? color(e.backgroundColor) : undefined;
  return {
    stroke: color(e.strokeColor),
    strokeWidth: sw,
    dash:
      style === "dashed"
        ? `${8 * sw} ${6 * sw}`
        : style === "dotted"
          ? `${1.5 * sw} ${4 * sw}`
          : undefined,
    fill,
    fillOpacity: fill && str(e, "fillStyle") && str(e, "fillStyle") !== "solid" ? 0.45 : 1,
    opacity: Math.min(1, Math.max(0, num(e, "opacity", 100) / 100)),
    rotate: (num(e, "angle") * 180) / Math.PI,
    cx: x + num(e, "width") / 2,
    cy: y + num(e, "height") / 2,
  };
}

function points(e: CanvasElement): [number, number][] {
  const raw = Array.isArray(e.points) ? (e.points as unknown[]) : [];
  const x = num(e, "x");
  const y = num(e, "y");
  return raw
    .filter(
      (p): p is [number, number] =>
        Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number",
    )
    .map(([px, py]) => [x + px, y + py]);
}

const f = (n: number) => Math.round(n * 100) / 100;

/** A path through points: straight, or smooth (Catmull-Rom as cubic Béziers). */
export function pathThrough(pts: [number, number][], smooth: boolean): string {
  if (pts.length === 0) return "";
  const [first, ...rest] = pts;
  if (!smooth || pts.length < 3)
    return `M${f(first![0])} ${f(first![1])}` + rest.map(([x, y]) => ` L${f(x)} ${f(y)}`).join("");
  let d = `M${f(first![0])} ${f(first![1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f(c1[0]!)} ${f(c1[1]!)} ${f(c2[0]!)} ${f(c2[1]!)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** An open arrowhead at `tip`, pointing away from `from`. */
function arrowhead(from: [number, number], tip: [number, number], size: number): string {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const wing = (s: number) => [tip[0] - size * Math.cos(a + s), tip[1] - size * Math.sin(a + s)];
  const [l, r] = [wing(0.45), wing(-0.45)];
  return ` M${f(l[0]!)} ${f(l[1]!)} L${f(tip[0])} ${f(tip[1])} L${f(r[0]!)} ${f(r[1]!)}`;
}

/** Shapes to draw, in the scene's order. Deleted and unknown elements are left out. */
export function canvasShapes(file: CanvasFile): Shape[] {
  const out: Shape[] = [];
  for (const e of file.elements) {
    if (e.isDeleted) continue;
    const id = String(e.id ?? out.length);
    const x = num(e, "x");
    const y = num(e, "y");
    const w = num(e, "width");
    const h = num(e, "height");
    switch (e.type) {
      case "rectangle": {
        const rt = (e.roundness as { type?: number } | null)?.type;
        const r = rt === 3 ? Math.min(32, Math.min(w, h) * 0.25) : rt ? Math.min(w, h) * 0.25 : 0;
        out.push({ kind: "rect", id, x, y, w, h, r, ...paint(e, true) });
        break;
      }
      case "ellipse":
        out.push({
          kind: "ellipse",
          id,
          ...paint(e, true),
          cx: x + w / 2,
          cy: y + h / 2,
          rx: w / 2,
          ry: h / 2,
        });
        break;
      case "diamond": {
        const d = `M${f(x + w / 2)} ${f(y)} L${f(x + w)} ${f(y + h / 2)} L${f(x + w / 2)} ${f(y + h)} L${f(x)} ${f(y + h / 2)} Z`;
        out.push({ kind: "path", id, d, closed: true, ...paint(e, true) });
        break;
      }
      case "line":
      case "arrow": {
        const pts = points(e);
        if (pts.length < 2) break;
        const smooth = e.roundness != null && e.elbowed !== true;
        const closed = e.type === "line" && pts.length > 2 && same(pts[0]!, pts[pts.length - 1]!);
        let d = pathThrough(pts, smooth);
        if (e.type === "arrow") {
          const size = Math.max(10, num(e, "strokeWidth", 2) * 6);
          if (str(e, "endArrowhead") || e.endArrowhead === undefined)
            d += arrowhead(pts[pts.length - 2]!, pts[pts.length - 1]!, size);
          if (str(e, "startArrowhead")) d += arrowhead(pts[1]!, pts[0]!, size);
        }
        out.push({ kind: "path", id, d, closed, ...paint(e, closed) });
        break;
      }
      case "freedraw": {
        const pts = points(e);
        if (pts.length === 0) break;
        if (pts.length === 1) pts.push([pts[0]![0] + 0.1, pts[0]![1]]);
        out.push({
          kind: "path",
          id,
          d: pathThrough(pts, false),
          closed: false,
          ...paint(e, false),
        });
        break;
      }
      case "text": {
        const text = str(e, "text") || str(e, "originalText");
        if (!text) break;
        const size = num(e, "fontSize", 20);
        const align = str(e, "textAlign");
        const fam = num(e, "fontFamily", 5);
        const p = paint(e, false);
        out.push({
          kind: "text",
          id,
          lines: text.split("\n"),
          x: align === "center" ? x + w / 2 : align === "right" ? x + w : x,
          y,
          size,
          lineHeight: num(e, "lineHeight", 1.25),
          anchor: align === "center" ? "middle" : align === "right" ? "end" : "start",
          family: fam === 3 || fam === 8 ? "mono" : fam === 2 || fam === 6 ? "sans" : "hand",
          color: color(e.strokeColor) ?? "#1e1e1e",
          opacity: p.opacity,
          rotate: p.rotate,
          cx: p.cx,
          cy: p.cy,
        });
        break;
      }
      case "image": {
        const fileId = str(e, "fileId");
        const data = (file.files[fileId] as { dataURL?: unknown } | undefined)?.dataURL;
        // Only images stored in the file: never fetch one from the network.
        if (
          typeof data !== "string" ||
          !/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(data)
        )
          break;
        const p = paint(e, false);
        out.push({
          kind: "image",
          id,
          x,
          y,
          w,
          h,
          href: data,
          opacity: p.opacity,
          rotate: p.rotate,
          cx: p.cx,
          cy: p.cy,
        });
        break;
      }
      case "embeddable":
      case "iframe": {
        const link = str(e, "link");
        if (link.startsWith(CARD_PREFIX))
          out.push({ kind: "card", id, x, y, w, h, note: link.slice(CARD_PREFIX.length) });
        else if (link) out.push({ kind: "link", id, x, y, w, h, url: link });
        break;
      }
      case "frame":
      case "magicframe":
        out.push({ kind: "frame", id, x, y, w, h, name: str(e, "name") || "Frame" });
        break;
    }
  }
  return out;
}

const same = (a: [number, number], b: [number, number]) =>
  Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1;

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The area the shapes cover, with a margin; a small default area for an empty canvas. */
export function shapeBounds(shapes: Shape[], margin = 40): Bounds {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  const take = (ax: number, ay: number, bx: number, by: number) => {
    x1 = Math.min(x1, ax, bx);
    y1 = Math.min(y1, ay, by);
    x2 = Math.max(x2, ax, bx);
    y2 = Math.max(y2, ay, by);
  };
  for (const s of shapes) {
    if (s.kind === "ellipse") take(s.cx - s.rx, s.cy - s.ry, s.cx + s.rx, s.cy + s.ry);
    else if (s.kind === "path") {
      const nums = s.d.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      for (let i = 0; i + 1 < nums.length; i += 2)
        take(nums[i]!, nums[i + 1]!, nums[i]!, nums[i + 1]!);
    } else if (s.kind === "text") {
      const longest = Math.max(...s.lines.map((l) => l.length));
      const w = longest * s.size * 0.55;
      const left = s.anchor === "start" ? s.x : s.anchor === "middle" ? s.x - w / 2 : s.x - w;
      take(left, s.y, left + w, s.y + s.lines.length * s.size * s.lineHeight);
    } else take(s.x, s.y, s.x + s.w, s.y + s.h);
  }
  if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 400, h: 400 };
  return { x: x1 - margin, y: y1 - margin, w: x2 - x1 + 2 * margin, h: y2 - y1 + 2 * margin };
}

/** The note card or web link at a scene point, topmost first. */
export function hitAt(
  shapes: Shape[],
  x: number,
  y: number,
): Extract<Shape, { kind: "card" | "link" }> | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]!;
    if (
      (s.kind === "card" || s.kind === "link") &&
      x >= s.x &&
      x <= s.x + s.w &&
      y >= s.y &&
      y <= s.y + s.h
    )
      return s;
  }
  return null;
}

/** A note card's preview: the note's first lines without frontmatter or Markdown marks. */
export function cardPreview(text: string, maxLines = 8): string[] {
  const body = text.slice(splitFrontmatter(text).length);
  return body
    .split("\n")
    .map((l) =>
      l
        .replace(/^#{1,6}\s+/, "")
        .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "☐ ")
        .replace(/^\s*[-*+]\s+/, "• ")
        .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
        .replace(/!?\[\[([^\]]+)\]\]/g, "$1")
        .replace(/\*\*|__|`/g, "")
        .trimEnd(),
    )
    .filter((l) => l.trim())
    .slice(0, maxLines);
}

/** How the scene sits on screen: screen = scene × k + (x, y). */
export interface View2D {
  k: number;
  x: number;
  y: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** The view showing all of `bounds` in a `w`×`h` screen, centred, no larger than 1.5×. */
export function fitView(bounds: Bounds, w: number, h: number): View2D {
  const k = clampZoom(Math.min(w / bounds.w, h / bounds.h, 1.5));
  return { k, x: (w - bounds.w * k) / 2 - bounds.x * k, y: (h - bounds.h * k) / 2 - bounds.y * k };
}

/**
 * The view after the fingers' midpoint moved from `from` to `to` and their spread changed
 * by `scale` (1 for one finger): the scene point that was under `from` is now under `to`.
 */
export function moveView(
  start: View2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  scale = 1,
): View2D {
  const k = clampZoom(start.k * scale);
  const sx = (from.x - start.x) / start.k;
  const sy = (from.y - start.y) / start.k;
  return { k, x: to.x - sx * k, y: to.y - sy * k };
}
