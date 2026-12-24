import { createContext, type CSSProperties, useEffect, useMemo, useState } from "react";
import { autoText, isLight, mix, surface } from "../../app/appColors";
import { onThemeChange } from "../../app/appearance";
import { ensureContrast, MIN_LARGE_CONTRAST } from "../../app/palette";
import { CELL, type Pattern } from "../../lib/board";
import { colorToHex, cssColor } from "../../lib/cssColor";

// A freeform's own background colour (T-356) and pattern (T-359). Text, links, lines and
// tables on it take their colours from it instead of the theme, so they can be read on any
// colour in light and dark alike.

/** Ready-made backgrounds: a colour, or the theme's, with or without a pattern. */
export const PAGES: readonly { label: string; color?: string; pattern?: Pattern }[] = [
  { label: "Theme" },
  { label: "White", color: "#ffffff" },
  { label: "Black", color: "#000000" },
  { label: "Green chalkboard", color: "#2a5a43", pattern: "chalk" },
  { label: "Blackboard", color: "#25292c", pattern: "chalk" },
  { label: "Lined paper", color: "#fdfaf0", pattern: "lines" },
  { label: "Graph paper", color: "#ffffff", pattern: "grid" },
  { label: "Dotted", color: "#ffffff", pattern: "dots" },
  { label: "Blueprint", color: "#1d4f8c", pattern: "grid" },
];

export const PATTERN_NAMES: Record<Pattern, string> = {
  lines: "Lines",
  grid: "Squares",
  dots: "Dots",
  chalk: "Chalk",
};

const ink = (percent: number) => `color-mix(in srgb, var(--fg) ${percent}%, transparent)`;
const across = (color: string) => `linear-gradient(to bottom, ${color} 1px, transparent 1px)`;
const down = (color: string) => `linear-gradient(to right, ${color} 1px, transparent 1px)`;
const smudge = (w: number, h: number, x: number, y: number, percent: number) =>
  `radial-gradient(${w}% ${h}% at ${x}% ${y}%, ${ink(percent)}, transparent)`;
/** Rubbed-out chalk: soft pale patches that fade before the tile's edge, so it repeats. */
const CHALK = [
  smudge(30, 9, 32, 20, 9),
  smudge(22, 14, 72, 38, 7),
  smudge(34, 8, 50, 66, 8),
  smudge(18, 12, 20, 84, 6),
  smudge(24, 7, 74, 88, 7),
];
const CHALK_TILE = [900, 640] as const;

/** The pattern and the cells' lines, moving and scaling with what is written on them. */
export function backdrop(
  pattern: Pattern | undefined,
  cellLines: boolean,
  view: { x: number; y: number; zoom: number },
): CSSProperties | undefined {
  const layers: { image: string; w: number; h: number }[] = [];
  const add = (w: number, h: number, ...images: string[]) =>
    layers.push(...images.map((image) => ({ image, w, h })));
  if (cellLines) add(CELL, CELL, across(ink(9)), down(ink(9)));
  // Zoomed out, every fourth line: all of them would run together.
  const step = view.zoom < 0.4 ? CELL * 4 : CELL;
  if (pattern === "lines") add(step, step, across(ink(16)));
  else if (pattern === "grid") add(step, step, across(ink(13)), down(ink(13)));
  else if (pattern === "dots")
    add(step, step, `radial-gradient(circle at 1.5px 1.5px, ${ink(32)} 1.2px, transparent 1.8px)`);
  else if (pattern === "chalk") add(...CHALK_TILE, ...CHALK);
  if (!layers.length) return undefined;
  const px = (n: number) => `${n * view.zoom}px`;
  return {
    backgroundImage: layers.map((l) => l.image).join(", "),
    backgroundSize: layers.map((l) => `${px(l.w)} ${px(l.h)}`).join(", "),
    backgroundPosition: `${px(-view.x)} ${px(-view.y)}`,
  };
}

/** The colours offered, light ones first; any other can be picked too. */
export const BACKGROUNDS: readonly { color: string; label: string }[] = [
  { color: "#ffffff", label: "White" },
  { color: "#fdf6e3", label: "Cream" },
  { color: "#fff3bf", label: "Yellow" },
  { color: "#ffe3d3", label: "Peach" },
  { color: "#ffe0ea", label: "Pink" },
  { color: "#e9e2ff", label: "Lavender" },
  { color: "#dbeafe", label: "Sky" },
  { color: "#d9f2e3", label: "Mint" },
  { color: "#e6e7ed", label: "Mist" },
  { color: "#3a3f4b", label: "Slate" },
  { color: "#1e1e1e", label: "Charcoal" },
  { color: "#0f1c33", label: "Navy" },
  { color: "#0b3b3c", label: "Teal" },
  { color: "#14361f", label: "Forest" },
  { color: "#2d1f3d", label: "Plum" },
  { color: "#3b1219", label: "Wine" },
];

/** "light" or "dark" on a freeform with its own background, for what is drawn to suit it. */
export const Scheme = createContext<"light" | "dark" | undefined>(undefined);
export const schemeOf = (background: string | undefined) =>
  background ? (isLight(background) ? "light" : "dark") : undefined;

const FALLBACK_ACCENT = "#4f5bd5";

/** The theme's colour tokens, rebuilt for `background`. */
export function backgroundVars(background: string, accent: string): Record<string, string> {
  const fg = ensureContrast(autoText(background), background);
  // React wants this one under its own name.
  const { "color-scheme": scheme, ...tokens } = surface(background, fg);
  const headings = [1, 2, 3, 4, 5, 6].map((n) => [`--heading-${n}`, fg]);
  return {
    ...tokens,
    colorScheme: scheme!,
    ...Object.fromEntries(headings),
    "--bg": background,
    "--bg-sidebar": mix(background, fg, 0.05),
    "--accent": ensureContrast(accent, background, MIN_LARGE_CONTRAST),
    "--link": ensureContrast(accent, background),
    backgroundColor: background,
    color: fg,
  };
}

/** The style for a freeform with this background; nothing without one. */
export function useBackgroundStyle(background: string | undefined): CSSProperties | undefined {
  const [theme, setTheme] = useState(0);
  useEffect(() => onThemeChange(() => setTheme((n) => n + 1)), []);
  return useMemo(() => {
    void theme; // the accent comes from it
    if (!background) return undefined;
    const accent = colorToHex(cssColor("--accent", FALLBACK_ACCENT)) || FALLBACK_ACCENT;
    return backgroundVars(background, accent) as CSSProperties;
  }, [background, theme]);
}
