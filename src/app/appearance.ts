import { backend, type OsWindowEffect } from "../ipc";
import {
  type AxisConfig,
  type CursorStyle,
  type EditorWidth,
  type FoldArrow,
  type HeadingColors,
  isHexColor,
  REMOVED_THEMES,
  type TextColorKind,
  type TextColors,
  type WindowEffect,
} from "./config";

// Applies the theme and CSS snippets from the vault config to the document.
// Built-in modes set `data-theme`; user themes and snippets are injected <style> tags.

/**
 * Theme ids saved in the config. A user theme's id is its file name in .axisnotes/themes,
 * so the newer built-ins are `axis:`-prefixed (a colon can't be in a Windows file name):
 * a vault that already has its own `retro.css` keeps getting it.
 */
export const BUILTIN_THEMES = [
  "system",
  "light",
  "dark",
  "axis:darker",
  "axis:translucent",
  "axis:hc-dark",
  "axis:hc-light",
  "axis:eink",
] as const;
export type BuiltinTheme = (typeof BUILTIN_THEMES)[number];

/** Names, one-line descriptions and light/dark mode of the built-in themes (Settings). */
export const THEME_INFO: Record<
  BuiltinTheme,
  { label: string; note: string; mode: "light" | "dark" | "system" }
> = {
  system: { label: "Match system", note: "Light or Dark, following the OS", mode: "system" },
  light: { label: "Light", note: "The classic AXISNotes look", mode: "light" },
  dark: { label: "Dark", note: "Easy on the eyes at night", mode: "dark" },
  "axis:darker": { label: "Darker", note: "Near-black, for OLED screens", mode: "dark" },
  "axis:translucent": {
    label: "Translucent",
    note: "See your desktop through it; opacity is yours",
    mode: "system",
  },
  "axis:hc-dark": {
    label: "High contrast dark",
    note: "White on black with bright outlines",
    mode: "dark",
  },
  "axis:hc-light": {
    label: "High contrast light",
    note: "Dark on white with strong outlines",
    mode: "light",
  },
  "axis:eink": {
    label: "E-ink",
    note: "Greyscale paper and ink; nothing moves",
    mode: "light",
  },
};

/** Cursor thickness in pixels (Settings → Appearance → Cursor). */
export const CURSOR_WIDTH = { min: 1, max: 8 };
const CURSOR_SHAPES = ["bar", "block", "underline"] as const;

/** Apply the text cursor style to notes and every text box. */
export function applyCursor(c: CursorStyle) {
  const root = document.documentElement;
  const width = Number.isFinite(c.width)
    ? Math.min(CURSOR_WIDTH.max, Math.max(CURSOR_WIDTH.min, Math.round(c.width)))
    : 1;
  if (width > 1) root.style.setProperty("--caret-width", `${width}px`);
  else root.style.removeProperty("--caret-width");
  // Only a real colour reaches CSS (the value comes from a hand-editable config).
  if (/^#[0-9a-f]{3,8}$/i.test(c.color)) root.style.setProperty("--caret-color", c.color);
  else root.style.removeProperty("--caret-color");
  const shape = (CURSOR_SHAPES as readonly string[]).includes(c.shape) ? c.shape : "bar";
  if (shape === "bar") delete root.dataset.caretShape;
  else root.dataset.caretShape = shape;
  if (c.blink === false) root.dataset.caretBlink = "off";
  else delete root.dataset.caretBlink;
  if (c.highlightLine === false) root.dataset.currentLine = "off";
  else delete root.dataset.currentLine;
  if (c.lineHint === false) root.dataset.lineHint = "off";
  else delete root.dataset.lineHint;
}

/** Night light strength, in percent (Settings → Appearance → Easy on the eyes). */
export const NIGHT_LIGHT = { min: 10, max: 80, step: 5 };
const NIGHT_LIGHT_ID = "axis-night-light";

/** The warm filter over the window, or none. `strength` is a percentage. */
export function applyNightLight(on: boolean, strength: number) {
  let el = document.getElementById(NIGHT_LIGHT_ID);
  if (!on) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("div");
    el.id = NIGHT_LIGHT_ID;
    el.setAttribute("aria-hidden", "true");
    document.body.appendChild(el);
  }
  const pct = Number.isFinite(strength)
    ? Math.min(NIGHT_LIGHT.max, Math.max(NIGHT_LIGHT.min, strength))
    : 35;
  el.style.setProperty("--night-light", String(pct / 100));
}

export function isBuiltinTheme(theme: string): theme is BuiltinTheme {
  return (BUILTIN_THEMES as readonly string[]).includes(theme);
}

/** The theme to show for a saved id: a removed built-in becomes its kept counterpart. */
export function keptTheme(theme: string): string {
  return REMOVED_THEMES.get(theme) ?? theme;
}

/** The `data-theme` / `data-theme-preview` value the CSS uses for a built-in theme. */
export function themeCssName(theme: BuiltinTheme): string {
  return theme.replace(/^axis:/, "");
}
const THEME_STYLE_ID = "axis-user-theme";
const SNIPPET_ATTR = "data-axis-snippet";

function styleTag(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  return el;
}

/** Read `.axisnotes/<dir>/<name>.css`; empty string if missing. */
async function readCss(dir: "themes" | "snippets", name: string): Promise<string> {
  try {
    return (await backend.readFile(`.axisnotes/${dir}/${name}.css`)).content;
  } catch {
    return "";
  }
}

const THEME_CHANGED = "axisnotes:theme-changed";

/**
 * Call `listener` after the theme changes: a new theme or snippets applied, or the OS
 * switching light/dark. For views that read theme colors once (the graph). Returns an
 * unsubscribe function.
 */
export function onThemeChange(listener: () => void): () => void {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  window.addEventListener(THEME_CHANGED, listener);
  media?.addEventListener?.("change", listener);
  return () => {
    window.removeEventListener(THEME_CHANGED, listener);
    media?.removeEventListener?.("change", listener);
  };
}

export async function applyAppearance(config: Pick<AxisConfig, "theme" | "snippets">) {
  const root = document.documentElement;
  const theme = keptTheme(config.theme);
  const builtin = isBuiltinTheme(theme);
  if (builtin && theme !== "system") root.dataset.theme = themeCssName(theme);
  else delete root.dataset.theme;

  const themeCss = builtin ? "" : await readCss("themes", theme);
  styleTag(THEME_STYLE_ID).textContent = themeCss;

  const wanted = new Set(config.snippets);
  for (const el of document.querySelectorAll<HTMLStyleElement>(`style[${SNIPPET_ATTR}]`)) {
    if (!wanted.has(el.getAttribute(SNIPPET_ATTR)!)) el.remove();
  }
  for (const name of config.snippets) {
    const css = await readCss("snippets", name);
    let el = document.querySelector<HTMLStyleElement>(
      `style[${SNIPPET_ATTR}="${CSS.escape(name)}"]`,
    );
    if (!el) {
      el = document.createElement("style");
      el.setAttribute(SNIPPET_ATTR, name);
      document.head.appendChild(el);
    }
    el.textContent = css;
  }
  window.dispatchEvent(new Event(THEME_CHANGED));
}

export const NOTE_FONT_SIZES = { min: 11, max: 32 };
/** Letter spacing of note text, in em. */
export const LETTER_SPACING = { min: -0.05, max: 0.2, step: 0.01 };
/** Line height of note text, as a multiple of its size. */
export const LINE_HEIGHT = { min: 1.1, max: 2.6, step: 0.05 };
const clamp = (v: number, r: { min: number; max: number }, fallback: number) =>
  Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : fallback;
export const EDITOR_WIDTHS: Record<EditorWidth, { label: string; css: string }> = {
  narrow: { label: "Narrow", css: "640px" },
  medium: { label: "Medium", css: "760px" },
  wide: { label: "Wide", css: "960px" },
  full: { label: "Full width", css: "none" },
};
/** An SVG icon (24×24, black) as a CSS `url()`, for use as a mask. */
const svgUrl = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}")`;

/**
 * The fold arrow styles: the icon of a closed heading or toggle, the icon once it's open
 * (if it changes), and how far the icon turns when it opens.
 */
export const FOLD_ARROWS: Record<
  FoldArrow,
  { label: string; closed: string; open?: string; turn: string }
> = {
  triangle: {
    label: "Triangle",
    closed: svgUrl('<path d="M8 5l10 7-10 7z" fill="black" stroke-width="1.5"/>'),
    turn: "90deg",
  },
  chevron: { label: "Chevron", closed: svgUrl('<path d="m9 6 6 6-6 6"/>'), turn: "90deg" },
  arrow: { label: "Arrow", closed: svgUrl('<path d="M5 12h14M13 6l6 6-6 6"/>'), turn: "90deg" },
  circle: {
    label: "Circled chevron",
    closed: svgUrl('<circle cx="12" cy="12" r="9.5" stroke-width="2"/><path d="m10.5 8 4 4-4 4"/>'),
    turn: "90deg",
  },
  plus: {
    label: "Plus and minus",
    closed: svgUrl('<path d="M5 12h14M12 5v14"/>'),
    open: svgUrl('<path d="M5 12h14"/>'),
    turn: "0deg",
  },
  square: {
    label: "Boxed plus and minus",
    closed: svgUrl(
      '<rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-width="2"/><path d="M8 12h8M12 8v8"/>',
    ),
    open: svgUrl(
      '<rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-width="2"/><path d="M8 12h8"/>',
    ),
    turn: "0deg",
  },
};

/** The CSS variables that draw a fold arrow style (`.cm-toggle-arrow` in editor.css). */
export function foldArrowVars(style: FoldArrow): Record<string, string> {
  const a = FOLD_ARROWS[style] ?? FOLD_ARROWS.triangle;
  return { "--fold-closed": a.closed, "--fold-open": a.open ?? a.closed, "--fold-turn": a.turn };
}

/** Colours for headings 1–6 in light and dark themes, each `[light, dark]`. */
type HeadingShades = readonly [string, string][];
const shades = (light: string[], dark: string[]): HeadingShades =>
  light.map((l, i) => [l, dark[i]!] as [string, string]);

/**
 * Heading colour presets (Settings → Appearance). "theme" leaves the theme's own heading
 * colour; the others colour each level, with a lighter shade for dark themes.
 */
export const HEADING_COLORS: Record<
  HeadingColors,
  { label: string; shades: HeadingShades | null }
> = {
  theme: { label: "Theme default", shades: null },
  accent: { label: "Accent", shades: Array(6).fill(["var(--accent)", "var(--accent)"]) },
  rainbow: {
    label: "Rainbow",
    shades: shades(
      ["#d73a49", "#c2610c", "#a07800", "#22863a", "#0366d6", "#6f42c1"],
      ["#e06c75", "#e5a050", "#e5c07b", "#98c379", "#61afef", "#c678dd"],
    ),
  },
  amber: {
    label: "Amber",
    shades: shades(
      ["#b45309", "#c2610c", "#b7791f", "#a16207", "#92400e", "#78350f"],
      ["#f0a35e", "#e5a050", "#e8b56b", "#ebc287", "#d9a46c", "#c79a6b"],
    ),
  },
  ocean: {
    label: "Ocean",
    shades: shades(
      ["#0b5394", "#1565c0", "#0277bd", "#00838f", "#00796b", "#455a64"],
      ["#7cc4ff", "#61afef", "#56b6c2", "#4fd1c5", "#81e6d9", "#a0aec0"],
    ),
  },
  forest: {
    label: "Forest",
    shades: shades(
      ["#1b5e20", "#2e7d32", "#388e3c", "#558b2f", "#689f38", "#827717"],
      ["#98c379", "#8fd18f", "#a3d977", "#b5e08a", "#c5e1a5", "#d4e157"],
    ),
  },
  berry: {
    label: "Berry",
    shades: shades(
      ["#880e4f", "#ad1457", "#6a1b9a", "#7b1fa2", "#8e24aa", "#5e35b1"],
      ["#f48fb1", "#f06292", "#ce93d8", "#c678dd", "#b39ddb", "#9fa8da"],
    ),
  },
};

/**
 * The `--heading-1`…`--heading-6` variables of a preset (`.cm-lp-hN` in editor.css), or
 * null for the theme's own colour.
 */
export function headingColorVars(preset: HeadingColors): Record<string, string> | null {
  const s = (HEADING_COLORS[preset] ?? HEADING_COLORS.theme).shades;
  if (!s) return null;
  return Object.fromEntries(
    s.map(([light, dark], i) => [
      `--heading-${i + 1}`,
      light === dark ? light : `light-dark(${light}, ${dark})`,
    ]),
  );
}

/** The emphasised text that can have its own colour, with its CSS variable. */
export const TEXT_COLOR_KINDS: readonly { id: TextColorKind; label: string; css: string }[] = [
  { id: "main", label: "Main text", css: "--text-main" },
  { id: "bold", label: "Bold", css: "--text-bold" },
  { id: "italic", label: "Italic", css: "--text-italic" },
  { id: "strike", label: "Strikethrough", css: "--text-strike" },
  { id: "math", label: "Math", css: "--text-math" },
];

/**
 * The `--text-bold`/`--text-italic`/`--text-strike` values for the colours turned on: the
 * user's light and dark colours, or the theme's suggestion for either left unset. Kinds
 * turned off are left out, so their text keeps the theme's colour. Only plain hex colours
 * reach CSS (the config is hand-editable).
 */
export function textColorVars(colors: Partial<TextColors> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of TEXT_COLOR_KINDS) {
    const c = colors?.[k.id];
    if (!c?.on) continue;
    // Main text replaces the theme's `--fg`, so its unset side can't follow the theme
    // (it would refer to itself): it gets a plain neutral instead.
    const theme = k.id === "main" ? "" : `var(${k.css}-theme)`;
    const light = isHexColor(c.light) ? c.light : theme || MAIN_TEXT_SUGGESTED.light;
    const dark = isHexColor(c.dark) ? c.dark : theme || MAIN_TEXT_SUGGESTED.dark;
    out[k.css] = light === dark ? light : `light-dark(${light}, ${dark})`;
  }
  return out;
}

/** What an unset main text colour shows: dark text on light themes, light on dark. */
export const MAIN_TEXT_SUGGESTED = { light: "#1f2328", dark: "#e6e6e6" };

const MAIN_TEXT_ID = "axis-main-text";

/**
 * The stylesheet that makes `--text-main` the main text colour of notes and the interface.
 * One more `:root` than `appColorsCss`, so it also wins over the Colors text colours there.
 * Muted and secondary text keep the theme's colours.
 */
export const MAIN_TEXT_CSS =
  ":root:root:root:root, :root:root:root:root :is(.content, .modal.settings, .sidebar, .statusbar, .settings-nav)" +
  " { --fg: var(--text-main); color: var(--fg); }";

/** Set (or clear) the text colours on the page (editor.css, ai.css, and main text). */
export function applyTextColors(colors: Partial<TextColors> | undefined) {
  const style = document.documentElement.style;
  const vars = textColorVars(colors);
  for (const k of TEXT_COLOR_KINDS) {
    const value = vars[k.css];
    if (value) style.setProperty(k.css, value);
    else style.removeProperty(k.css);
  }
  let el = document.getElementById(MAIN_TEXT_ID);
  if (!vars["--text-main"]) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = MAIN_TEXT_ID;
  }
  // Last in <head>, after the theme, snippets and app colours.
  document.head.appendChild(el);
  el.textContent = MAIN_TEXT_CSS;
}

const UI_FONT_FALLBACK = '"Segoe UI", system-ui, -apple-system, sans-serif';

/** A CSS font stack with `family` first; its quotes and backslashes are dropped. */
export function fontStack(family: string, fallback: string): string {
  const clean = family.replace(/["\\]/g, "").trim();
  return clean ? `"${clean}", ${fallback}` : fallback;
}

/** Note text size, fonts, editor width, fold arrows and heading colours, as CSS variables. */
export function applyTypography(
  a: Pick<
    AxisConfig["appearance"],
    | "noteFontSize"
    | "noteFont"
    | "uiFont"
    | "editorWidth"
    | "foldArrow"
    | "headingColors"
    | "letterSpacing"
    | "lineHeight"
  > &
    Partial<Pick<AxisConfig["appearance"], "headingFont" | "headingScale" | "headingColor">>,
) {
  const style = document.documentElement.style;
  const size = Math.min(
    NOTE_FONT_SIZES.max,
    Math.max(NOTE_FONT_SIZES.min, Math.round(a.noteFontSize) || 15),
  );
  style.setProperty("--note-font-size", `${size}px`);
  const spacing = clamp(a.letterSpacing, LETTER_SPACING, 0);
  if (spacing) style.setProperty("--note-letter-spacing", `${Math.round(spacing * 100) / 100}em`);
  else style.removeProperty("--note-letter-spacing");
  const line = clamp(a.lineHeight, LINE_HEIGHT, 1.5);
  if (line !== 1.5) style.setProperty("--note-line-height", String(Math.round(line * 100) / 100));
  else style.removeProperty("--note-line-height");
  style.setProperty("--editor-width", (EDITOR_WIDTHS[a.editorWidth] ?? EDITOR_WIDTHS.medium).css);
  for (const [name, value] of Object.entries(foldArrowVars(a.foldArrow)))
    style.setProperty(name, value);
  const headings =
    singleHeadingColorVars(a.headingColor ?? "") ?? headingColorVars(a.headingColors);
  const sizes = headingSizeVars(a.headingScale ?? 1);
  for (let n = 1; n <= 6; n++) {
    const value = headings?.[`--heading-${n}`];
    if (value) style.setProperty(`--heading-${n}`, value);
    else style.removeProperty(`--heading-${n}`);
    const size = sizes?.[`--h${n}-size`];
    if (size) style.setProperty(`--h${n}-size`, size);
    else style.removeProperty(`--h${n}-size`);
  }
  if (a.uiFont) style.setProperty("--font-ui", fontStack(a.uiFont, UI_FONT_FALLBACK));
  else style.removeProperty("--font-ui");
  if (a.noteFont) style.setProperty("--font-note", fontStack(a.noteFont, "var(--font-ui)"));
  else style.removeProperty("--font-note");
  if (a.headingFont)
    style.setProperty("--font-heading", fontStack(a.headingFont, "var(--font-note)"));
  else style.removeProperty("--font-heading");
}

/** Heading sizes as a multiple of the usual ones (Settings → Typography, Styles; T-326). */
export const HEADING_SCALE = { min: 0.8, max: 1.6, step: 0.05 };
/** The usual sizes of headings 1–6, in em of the note text (theme.css `--hN-size`). */
export const HEADING_SIZES = [1.618, 1.462, 1.318, 1.188, 1.076, 1] as const;

/** `--h1-size`…`--h6-size` for a heading scale, or null for the usual sizes. */
export function headingSizeVars(scale: number): Record<string, string> | null {
  const s = clamp(scale, HEADING_SCALE, 1);
  if (Math.abs(s - 1) < 0.001) return null;
  return Object.fromEntries(
    HEADING_SIZES.map((em, i) => [`--h${i + 1}-size`, `${Math.round(em * s * 1000) / 1000}em`]),
  );
}

/** `--heading-1`…`--heading-6` all one colour, or null when `color` isn't a hex colour. */
export function singleHeadingColorVars(color: string): Record<string, string> | null {
  if (!isHexColor(color)) return null;
  return Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`--heading-${n}`, color]));
}

export const WINDOW_OPACITY = { min: 20, max: 100, step: 5 };
const NO_TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

/**
 * What Windows can draw behind the see-through window, from most to least see-through.
 * Everything but Clear is a Windows material (`os`), and needs Windows' "Transparency
 * effects": with them off, Windows paints each one as a solid fill.
 */
export const WINDOW_EFFECTS: readonly {
  id: WindowEffect;
  label: string;
  note: string;
  os: OsWindowEffect | null;
}[] = [
  { id: "clear", label: "Clear", note: "Your desktop shows through as it is.", os: null },
  {
    id: "blur",
    label: "Blur",
    note: "A soft blur of what's behind. On newer Windows 11 it can lag while the window moves.",
    os: "blur",
  },
  {
    id: "frosted",
    label: "Frosted",
    note: "Blurred and lightly grained, like frosted glass (Windows acrylic).",
    os: "acrylic",
  },
  {
    id: "liquid",
    label: "Liquid glass",
    note: "Like Apple's Liquid Glass: floating panes with bright edges, and menus that bend what's under them.",
    os: "acrylic",
  },
  {
    id: "mica",
    label: "Mica",
    note: "Only a soft tint of your wallpaper, like Windows 11's own apps. Windows 11 only.",
    os: "mica",
  },
  {
    id: "micaAlt",
    label: "Mica Alt",
    note: "A deeper wallpaper tint, as in Windows 11's tabbed apps. Windows 11 only.",
    os: "tabbed",
  },
];

/** The effect saved in the config; anything unknown gets the default, Frosted. */
export function windowEffectInfo(id: string) {
  return WINDOW_EFFECTS.find((e) => e.id === id) ?? WINDOW_EFFECTS.find((e) => e.id === "frosted")!;
}

const LENS_ID = "axis-liquid-lens";

/** A displacement map stretched over the glass: `channel` ramps across `axis` near the edges. */
function lensMap(channel: "#f00" | "#0f0", axis: "x2" | "y2"): string {
  const half = channel === "#f00" ? "#800000" : "#008000";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">` +
    `<linearGradient id="g" ${axis}="1"><stop offset="0" stop-color="${channel}"/>` +
    `<stop offset=".16" stop-color="${half}"/><stop offset=".84" stop-color="${half}"/>` +
    `<stop offset="1" stop-color="#000"/></linearGradient>` +
    `<rect width="100" height="100" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * The SVG filter Liquid glass menus and dialogs refract their backdrop through
 * (`backdrop-filter: url(#axis-liquid-lens)`): what's under the middle shows as it is, and
 * near the edges it bends inwards, like the rim of a lens. Sized to each surface.
 */
function ensureLiquidLens() {
  if (document.getElementById(LENS_ID)) return;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.position = "absolute";
  svg.innerHTML =
    `<filter id="${LENS_ID}" x="0" y="0" width="1" height="1" primitiveUnits="objectBoundingBox" color-interpolation-filters="sRGB">` +
    `<feImage href="${lensMap("#f00", "x2")}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="dx"/>` +
    `<feImage href="${lensMap("#0f0", "y2")}" x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="dy"/>` +
    `<feComposite in="dx" in2="dy" operator="arithmetic" k2="1" k3="1" result="map"/>` +
    `<feDisplacementMap in="SourceGraphic" in2="map" scale="0.06" xChannelSelector="R" yChannelSelector="G"/>` +
    `</filter>`;
  document.body.appendChild(svg);
}

/** True when Windows' "Transparency effects" are off: only Clear shows the desktop then. */
export function transparencyEffectsOff(): boolean {
  return window.matchMedia?.(NO_TRANSPARENCY).matches ?? false;
}

/** Call `listener` when Windows' transparency effects are turned on or off. */
export function onTransparencyEffectsChange(listener: () => void): () => void {
  const media = window.matchMedia?.(NO_TRANSPARENCY);
  media?.addEventListener?.("change", listener);
  return () => media?.removeEventListener?.("change", listener);
}

// What the window was last told, to skip repeat calls. Windows start with no effect, so
// nothing is sent until Translucent wants one. `undefined`: unknown (a call failed).
let sentEffect: OsWindowEffect | null | undefined = null;
let effectQueue: Promise<void> = Promise.resolve();

/**
 * The Translucent theme's see-through window: `--tl-alpha` is the opacity its backdrop
 * uses, and Windows draws the chosen effect behind it. Elsewhere, or where the window
 * can't be see-through, the opacity is 1 and there's no effect. An effect is also left
 * off while Windows' transparency effects are, since it'd be a solid fill: the window
 * looks Clear until they're turned on.
 */
export async function applyTranslucency(
  theme: string,
  a: Pick<AxisConfig["appearance"], "windowOpacity" | "windowEffect">,
) {
  const on = theme === "axis:translucent" && backend.canBeTranslucent();
  const pct = Math.min(
    WINDOW_OPACITY.max,
    Math.max(WINDOW_OPACITY.min, Math.round(a.windowOpacity) || WINDOW_OPACITY.max),
  );
  const alpha = on ? pct / 100 : 1;
  const root = document.documentElement;
  root.style.setProperty("--tl-alpha", String(alpha));
  // Liquid glass is also a look inside the window, so it shows even where it can't be
  // see-through (themes.css).
  if (theme === "axis:translucent" && windowEffectInfo(a.windowEffect).id === "liquid") {
    ensureLiquidLens();
    root.dataset.glass = "liquid";
  } else delete root.dataset.glass;
  const effect =
    on && alpha < 1 && !transparencyEffectsOff() ? windowEffectInfo(a.windowEffect).os : null;
  if (effect === sentEffect) return;
  sentEffect = effect;
  // One change at a time, in order: a slider dragged across the stops sends several, and
  // each clears the window before applying its own.
  effectQueue = effectQueue.then(async () => {
    try {
      await backend.setWindowEffect(effect);
    } catch (e) {
      sentEffect = undefined;
      console.warn("window effect failed", e);
    }
  });
  await effectQueue;
}

/** The effective light/dark mode, for "toggle theme". */
export function effectiveMode(saved: string): "light" | "dark" {
  const theme = keptTheme(saved);
  const mode = isBuiltinTheme(theme) ? THEME_INFO[theme].mode : "system";
  if (mode !== "system") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
