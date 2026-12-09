import type { CSSProperties } from "react";
import type { CellStyle } from "../../lib/formula/sheet";

// How a cell's format is drawn (T-343). Values come from grid files, which may come from
// anywhere (an imported workbook, another app), so only plain colours and font names are
// used: a fill like `url(https://…)` would otherwise make the app fetch it.

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT = /^[\w\s,'"-]{1,80}$/;

/** A colour from a grid file, if it is a plain `#RGB` / `#RRGGBB` colour. */
export const safeColor = (v: unknown): string | undefined =>
  typeof v === "string" && HEX.test(v) ? v : undefined;

/** Black or white, whichever reads better on `fill`. */
export function readableOn(fill: string): string {
  const hex = fill.length === 4 ? fill.replace(/[0-9a-f]/gi, (d) => d + d) : fill;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (x: number) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  return lum > 0.4 ? "#000000" : "#FFFFFF";
}

export type BorderSide = "t" | "r" | "b" | "l";

/** A border such as "thin #999999" (style, then an optional colour). */
export function parseBorder(
  spec: unknown,
): { width: number; style: string; color?: string } | null {
  if (typeof spec !== "string" || !spec.trim()) return null;
  const [kind = "thin", color] = spec.trim().split(/\s+/);
  const styles: Record<string, [number, string]> = {
    hair: [1, "dotted"],
    thin: [1, "solid"],
    medium: [2, "solid"],
    thick: [3, "solid"],
    dashed: [1, "dashed"],
    dotted: [1, "dotted"],
    double: [3, "double"],
  };
  const [width, style] = styles[kind] ?? styles.thin!;
  return { width, style, color: safeColor(color) };
}

/** Inline style for a cell's format. Tall cells (merged or wrapped) align vertically. */
export function cellCss(fmt: CellStyle): CSSProperties {
  const css: CSSProperties = {};
  if (fmt.italic) css.fontStyle = "italic";
  const lines = [fmt.underline && "underline", fmt.strike && "line-through"].filter(Boolean);
  if (lines.length) css.textDecorationLine = lines.join(" ");
  const fill = safeColor(fmt.fill);
  const color = safeColor(fmt.color);
  if (fill) css.background = fill;
  // Imported workbooks often set a light fill and leave the text "automatic" (black),
  // which a dark theme would draw white on yellow.
  if (color) css.color = color;
  else if (fill) css.color = readableOn(fill);
  if (typeof fmt.fontSize === "number" && fmt.fontSize >= 4 && fmt.fontSize <= 96)
    css.fontSize = `${fmt.fontSize}pt`;
  if (typeof fmt.font === "string" && FONT.test(fmt.font)) css.fontFamily = fmt.font;
  if (fmt.wrap) {
    css.whiteSpace = "normal";
    css.overflowWrap = "anywhere";
    css.lineHeight = 1.3;
  }
  const border = fmt.border;
  if (border && typeof border === "object") {
    // Right and bottom replace the gridlines; top and left are drawn inside the cell so
    // the row keeps its height.
    const css2 = (side: BorderSide) => {
      const b = parseBorder(border[side]);
      return b && `${b.width}px ${b.style} ${b.color ?? "var(--fg)"}`;
    };
    const right = css2("r");
    const bottom = css2("b");
    if (right) css.borderRight = right;
    if (bottom) css.borderBottom = bottom;
    const shadows: string[] = [];
    const top = parseBorder(border.t);
    const left = parseBorder(border.l);
    if (top) shadows.push(`inset 0 ${top.width}px 0 ${top.color ?? "var(--fg)"}`);
    if (left) shadows.push(`inset ${left.width}px 0 0 ${left.color ?? "var(--fg)"}`);
    if (shadows.length) css.boxShadow = shadows.join(", ");
  }
  return css;
}

/** Colours offered by the text and fill pickers: Office-like theme, tints and standard. */
export const PALETTE = [
  [
    "#000000",
    "#FFFFFF",
    "#E7E6E6",
    "#44546A",
    "#4472C4",
    "#ED7D31",
    "#A5A5A5",
    "#FFC000",
    "#5B9BD5",
    "#70AD47",
  ],
  [
    "#7F7F7F",
    "#F2F2F2",
    "#D0CECE",
    "#D6DCE5",
    "#D9E2F3",
    "#FBE5D6",
    "#EDEDED",
    "#FFF2CC",
    "#DEEBF7",
    "#E2F0D9",
  ],
  [
    "#C00000",
    "#FF0000",
    "#FFC000",
    "#FFFF00",
    "#92D050",
    "#00B050",
    "#00B0F0",
    "#0070C0",
    "#002060",
    "#7030A0",
  ],
];

/** Font sizes in points offered by the toolbar. */
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36];
