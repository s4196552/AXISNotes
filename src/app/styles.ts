import {
  type AppColors,
  type AxisConfig,
  DEFAULT_CONFIG,
  type HeadingColors,
  isHexColor,
  NO_APP_COLORS,
  NO_PAGE_BACKGROUND,
  type PageBackground,
  REMOVED_THEMES,
  type Style,
  type TextColor,
  type TextColorKind,
  type TextColors,
} from "./config";
import {
  fontStack,
  HEADING_COLORS,
  HEADING_SCALE,
  HEADING_SIZES,
  isBuiltinTheme,
  LETTER_SPACING,
  LINE_HEIGHT,
  NOTE_FONT_SIZES,
  TEXT_COLOR_KINDS,
  THEME_INFO,
} from "./appearance";
import { APP_COLOR_PRESETS, autoText, contrast, isLight, normalHex, surface } from "./appColors";

// Styles (Settings → Appearance → Styles, T-277): a whole look in one click. A Style is a
// theme plus the fonts, typography, heading colors, text colors and app colors that go
// with it. Applying one sets all of them (what it leaves out goes back to the default), so
// the same Style always gives the same look; nothing else in the config changes.

/** The appearance settings a Style sets. */
export const STYLE_KEYS = [
  "noteFont",
  "uiFont",
  "noteFontSize",
  "letterSpacing",
  "lineHeight",
  "headingColors",
  "textColors",
  "appColors",
  "headingFont",
  "headingScale",
  "headingColor",
  "pageBackground",
] as const;

type StyleKey = (typeof STYLE_KEYS)[number];
export type StyleLook = Pick<AxisConfig["appearance"], StyleKey>;

export type { Style } from "./config";

// Read when used, not at load: config.ts imports this module to clean saved Styles.
const defaultLook = (): StyleLook =>
  Object.fromEntries(STYLE_KEYS.map((k) => [k, DEFAULT_CONFIG.appearance[k]])) as StyleLook;

/** The Style's look in full: what it leaves out is the default. */
export function fullLook(style: Style): StyleLook {
  const l = style.look;
  const d = defaultLook();
  return {
    ...d,
    ...l,
    textColors: { ...d.textColors, ...l.textColors },
    appColors: { ...NO_APP_COLORS, ...l.appColors },
    pageBackground: { ...NO_PAGE_BACKGROUND, ...l.pageBackground },
  };
}

/** The config with `style` applied: its theme and look, and nothing else changed. */
export function applyStyle(config: AxisConfig, style: Style): AxisConfig {
  return {
    ...config,
    theme: style.theme,
    appearance: { ...config.appearance, ...fullLook(style) },
  };
}

/** The current look as a Style called `name`. */
export function captureStyle(config: AxisConfig, name: string): Style {
  const a = config.appearance;
  return {
    name: name.trim(),
    theme: config.theme,
    look: Object.fromEntries(STYLE_KEYS.map((k) => [k, structuredClone(a[k])])) as StyleLook,
  };
}

const sameColor = (a: string, b: string) =>
  a === b || (normalHex(a) !== "" && normalHex(a) === normalHex(b));

function sameTextColor(a: TextColor, b: TextColor): boolean {
  if (a.on !== b.on) return false;
  return !a.on || (sameColor(a.light, b.light) && sameColor(a.dark, b.dark));
}

/** Whether the current settings are exactly `style`'s look. */
export function isActiveStyle(config: AxisConfig, style: Style): boolean {
  if (config.theme !== style.theme) return false;
  const a = config.appearance;
  const l = fullLook(style);
  return (
    a.noteFont === l.noteFont &&
    a.uiFont === l.uiFont &&
    a.noteFontSize === l.noteFontSize &&
    a.letterSpacing === l.letterSpacing &&
    a.lineHeight === l.lineHeight &&
    a.headingColors === l.headingColors &&
    a.headingFont === l.headingFont &&
    a.headingScale === l.headingScale &&
    sameColor(a.headingColor, l.headingColor) &&
    samePageBackground(a.pageBackground, l.pageBackground) &&
    TEXT_COLOR_KINDS.every((k) =>
      sameTextColor(a.textColors[k.id] ?? NO_TEXT, l.textColors[k.id] ?? NO_TEXT),
    ) &&
    (Object.keys(NO_APP_COLORS) as (keyof AppColors)[]).every((k) =>
      sameColor(a.appColors[k], l.appColors[k]),
    )
  );
}

function samePageBackground(a: PageBackground, b: PageBackground): boolean {
  return (
    a.texture === b.texture &&
    a.image === b.image &&
    (!a.image || (a.dim === b.dim && a.blur === b.blur))
  );
}

/** The first of `styles` that the current settings match exactly, if any. */
export const activeStyle = (config: AxisConfig, styles: readonly Style[]) =>
  styles.find((s) => isActiveStyle(config, s));

const NO_TEXT: TextColor = { on: false, light: "", dark: "" };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const inRange = (v: unknown, r: { min: number; max: number }) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(r.max, Math.max(r.min, v)) : undefined;

const hexOrEmpty = (v: unknown) => (isHexColor(v) ? v : "");

/**
 * A saved Style made safe (the config is hand-editable), or null if it has no name or
 * theme. Numbers are clamped, only plain hex colours are kept, unknown heading presets
 * become the theme's, and a removed built-in theme becomes its kept counterpart.
 */
export function sanitizeStyle(raw: unknown): Style | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const theme = typeof raw.theme === "string" ? raw.theme.trim() : "";
  if (!name || !theme) return null;
  const l = isRecord(raw.look) ? raw.look : {};
  const look: Partial<StyleLook> = {};
  if (typeof l.noteFont === "string") look.noteFont = l.noteFont;
  if (typeof l.uiFont === "string") look.uiFont = l.uiFont;
  const size = inRange(l.noteFontSize, NOTE_FONT_SIZES);
  if (size !== undefined) look.noteFontSize = Math.round(size);
  const spacing = inRange(l.letterSpacing, LETTER_SPACING);
  if (spacing !== undefined) look.letterSpacing = spacing;
  const line = inRange(l.lineHeight, LINE_HEIGHT);
  if (line !== undefined) look.lineHeight = line;
  if (typeof l.headingColors === "string")
    look.headingColors = (
      l.headingColors in HEADING_COLORS ? l.headingColors : "theme"
    ) as HeadingColors;
  if (isRecord(l.textColors)) {
    const t = l.textColors;
    look.textColors = Object.fromEntries(
      TEXT_COLOR_KINDS.map((k) => {
        const c = isRecord(t[k.id]) ? (t[k.id] as Record<string, unknown>) : {};
        return [
          k.id,
          { on: c.on === true, light: hexOrEmpty(c.light), dark: hexOrEmpty(c.dark) },
        ] as [TextColorKind, TextColor];
      }),
    ) as TextColors;
  }
  if (isRecord(l.appColors)) {
    const c = l.appColors;
    look.appColors = {
      sidebarBg: hexOrEmpty(c.sidebarBg),
      sidebarFg: hexOrEmpty(c.sidebarFg),
      mainBg: hexOrEmpty(c.mainBg),
      mainFg: hexOrEmpty(c.mainFg),
    };
  }
  return { name, theme: REMOVED_THEMES.get(theme) ?? theme, look: { ...look, ...pageLook(l) } };
}

/** Image files a page background can be (by extension). */
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

/**
 * A vault-relative image path, or "" for anything else: no drive, no leading slash, no
 * `..`, and an image extension. The value comes from a hand-editable file and becomes a
 * CSS `url()`, so it must not be able to point outside the vault.
 */
export function safeImagePath(v: unknown): string {
  if (typeof v !== "string") return "";
  const p = v.trim();
  if (!p || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith("/") || p.startsWith("\\")) return "";
  if (p.split(/[\\/]/).some((part) => part === "..")) return "";
  return IMAGE_EXT.test(p) ? p : "";
}

/** A page background made safe: a vault image, dim 0–0.9, blur 0–24 px, a known texture. */
export function sanitizePageBackground(raw: unknown): PageBackground {
  const r = isRecord(raw) ? raw : {};
  return {
    image: safeImagePath(r.image),
    dim: inRange(r.dim, PAGE_DIM) ?? NO_PAGE_BACKGROUND.dim,
    blur: Math.round(inRange(r.blur, PAGE_BLUR) ?? 0),
    texture: r.texture === "chalk" ? "chalk" : "",
  };
}

/** How far an image is dimmed towards the page colour, and how much it's blurred (px). */
export const PAGE_DIM = { min: 0, max: 0.9, step: 0.05 };
export const PAGE_BLUR = { min: 0, max: 24, step: 1 };

type PageLookKeys = "headingFont" | "headingScale" | "headingColor" | "pageBackground";

/** The heading and page background settings of `l` that are usable (T-326). */
function pageLook(l: Record<string, unknown>): Partial<Pick<StyleLook, PageLookKeys>> {
  const out: Partial<Pick<StyleLook, PageLookKeys>> = {};
  if (typeof l.headingFont === "string") out.headingFont = l.headingFont;
  const scale = inRange(l.headingScale, HEADING_SCALE);
  if (scale !== undefined) out.headingScale = Math.round(scale * 100) / 100;
  if (typeof l.headingColor === "string") out.headingColor = hexOrEmpty(l.headingColor);
  if (l.pageBackground !== undefined) out.pageBackground = sanitizePageBackground(l.pageBackground);
  return out;
}

/** The vault's own heading and page background settings, made safe (config.ts). */
export function sanitizePageLook(
  a: AxisConfig["appearance"],
): Pick<AxisConfig["appearance"], PageLookKeys> {
  const d = DEFAULT_CONFIG.appearance;
  const l = pageLook(a as unknown as Record<string, unknown>);
  return {
    headingFont: l.headingFont ?? d.headingFont,
    headingScale: l.headingScale ?? d.headingScale,
    headingColor: l.headingColor ?? d.headingColor,
    pageBackground: l.pageBackground ?? d.pageBackground,
  };
}

/** The saved Styles that are usable, one per name (the first wins). */
export function sanitizeStyles(raw: unknown): Style[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Style[] = [];
  for (const r of raw) {
    const s = sanitizeStyle(r);
    if (!s || seen.has(s.name.toLowerCase())) continue;
    seen.add(s.name.toLowerCase());
    out.push(s);
  }
  return out;
}

const colors = (id: string): AppColors => {
  const p = APP_COLOR_PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`No app color preset ${id}`);
  return { ...p.colors };
};

/** A Style that comes with AXISNotes. `note` says what it's like, for its card. */
export interface BuiltinStyle extends Style {
  id: string;
  note: string;
}

/**
 * The Styles that come with AXISNotes. Fonts are ones Windows includes; where one is
 * missing, the text falls back to the default font.
 */
export const BUILTIN_STYLES: readonly BuiltinStyle[] = [
  {
    id: "default",
    name: "AXIS Default",
    note: "The standard look, following your system's light or dark mode",
    theme: "system",
    look: {},
  },
  {
    id: "paper",
    name: "Paper & Ink",
    note: "Cream pages and a book serif",
    theme: "light",
    look: {
      noteFont: "Georgia",
      noteFontSize: 16,
      lineHeight: 1.7,
      headingColors: "amber",
      appColors: colors("cream"),
    },
  },
  {
    id: "midnight",
    name: "Midnight",
    note: "Indigo night with ocean-blue headings",
    theme: "dark",
    look: { headingColors: "ocean", appColors: colors("indigo") },
  },
  {
    id: "teal",
    name: "Deep Teal",
    note: "Low-glare teal with calm green headings",
    theme: "dark",
    look: {
      noteFont: "Cambria",
      lineHeight: 1.6,
      headingColors: "forest",
      appColors: colors("teal"),
    },
  },
  {
    id: "coffee",
    name: "Coffeehouse",
    note: "Warm browns and a soft serif",
    theme: "dark",
    look: {
      noteFont: "Cambria",
      noteFontSize: 16,
      lineHeight: 1.65,
      headingColors: "amber",
      appColors: colors("coffee"),
    },
  },
  {
    id: "plum",
    name: "Plum",
    note: "Deep purple with berry headings",
    theme: "dark",
    look: { headingColors: "berry", appColors: colors("plum") },
  },
  {
    id: "contrast",
    name: "High Contrast",
    note: "White on black, larger text and wider lines",
    theme: "axis:hc-dark",
    look: { noteFontSize: 18, lineHeight: 1.7, letterSpacing: 0.02 },
  },
  {
    id: "focus",
    name: "Focus",
    note: "Greyscale paper, roomy lines, no distractions",
    theme: "axis:eink",
    look: { noteFont: "Georgia", noteFontSize: 17, lineHeight: 1.8 },
  },
  {
    id: "studio",
    name: "Studio",
    note: "Clean paper with rainbow headings and a modern sans",
    theme: "light",
    look: {
      noteFont: "Calibri",
      uiFont: "Segoe UI",
      noteFontSize: 16,
      headingColors: "rainbow",
      appColors: colors("paper"),
    },
  },
  {
    // Colours taken from a photo of a chalkboard (src/assets/styles/chalkboard-reference.png,
    // see palette.ts), darkened so the chalk is easy to read; Virgil is a hand-drawn font.
    id: "chalkboard",
    name: "Chalkboard",
    note: "Deep green slate, chalk-white handwriting and yellow chalk headings",
    theme: "dark",
    look: {
      noteFont: "Virgil",
      headingFont: "Virgil",
      noteFontSize: 17,
      lineHeight: 1.6,
      headingColor: "#f2e6a6",
      appColors: {
        mainBg: "#2e4f3e",
        mainFg: "#eef3ee",
        sidebarBg: "#23402f",
        sidebarFg: "#dfe8e0",
      },
      // Written out: config.ts imports this module, so its constants aren't ready here.
      pageBackground: { image: "", dim: 0.45, blur: 0, texture: "chalk" },
    },
  },
  {
    id: "blueprint",
    name: "Blueprint",
    note: "Blueprint blue with white lettering and a technical mono",
    theme: "dark",
    look: {
      noteFont: "Consolas",
      headingFont: "Segoe UI",
      headingScale: 0.9,
      headingColor: "#bfe3ff",
      letterSpacing: 0.01,
      appColors: {
        mainBg: "#1d4e89",
        mainFg: "#f2f7ff",
        sidebarBg: "#173f70",
        sidebarFg: "#e2ecfa",
      },
    },
  },
];

// ---- Styles for single notes and folders (T-326) ----

/** Roughly how a theme looks with no colours of its own: its page and text. */
const THEME_SWATCH: Record<"light" | "dark", { bg: string; fg: string }> = {
  light: { bg: "#ffffff", fg: "#1f1f1f" },
  dark: { bg: "#1e1e1e", fg: "#d4d4d4" },
};
const THEME_OVERRIDES: Record<string, { bg: string; fg: string }> = {
  "axis:darker": { bg: "#0b0b0c", fg: "#d4d4d4" },
  "axis:hc-dark": { bg: "#000000", fg: "#ffffff" },
  "axis:hc-light": { bg: "#ffffff", fg: "#000000" },
  "axis:eink": { bg: "#f4f3ee", fg: "#111111" },
};

/** Light or dark for a Style's theme; "system" and user themes follow `systemDark`. */
export function styleMode(theme: string, systemDark: boolean): "light" | "dark" {
  const mode = isBuiltinTheme(theme) ? THEME_INFO[theme].mode : "system";
  return mode === "system" ? (systemDark ? "dark" : "light") : mode;
}

/** The colours a Style gives a page: background, text and headings 1–6. */
export interface StyleColors {
  bg: string;
  fg: string;
  headings: string[];
}

export function styleColors(style: Style, systemDark = false): StyleColors {
  const look = fullLook(style);
  const mode = styleMode(style.theme, systemDark);
  const base = THEME_OVERRIDES[style.theme] ?? THEME_SWATCH[mode];
  const bg = normalHex(look.appColors.mainBg) || base.bg;
  const main = look.textColors.main;
  const ownText = main?.on ? normalHex(mode === "dark" ? main.dark : main.light) : "";
  const fg =
    ownText || normalHex(look.appColors.mainFg) || (look.appColors.mainBg ? autoText(bg) : base.fg);
  const one = normalHex(look.headingColor);
  const shades = (HEADING_COLORS[look.headingColors] ?? HEADING_COLORS.theme).shades;
  const pageMode = isLight(bg) ? "light" : "dark";
  const headings = [0, 1, 2, 3, 4, 5].map((i) => {
    if (one) return one;
    const pair = shades?.[i];
    if (!pair) return fg;
    const c = pageMode === "dark" ? pair[1] : pair[0];
    // "Accent" headings follow the app's accent, which a page can't know: use its text.
    return normalHex(c) || fg;
  });
  return { bg, fg, headings };
}

/** How readable a Style's text is: contrast of body text and of headings with the page. */
export interface StyleContrast {
  body: number;
  /** The lowest of the heading levels. */
  headings: number;
}

export function styleContrast(c: StyleColors, backdrop = c.bg): StyleContrast {
  return {
    body: contrast(c.fg, backdrop),
    headings: Math.min(...c.headings.map((h) => contrast(h, backdrop))),
  };
}

/**
 * The CSS for a page shown in `style` (on the pane under the tabs): its colours as theme
 * tokens, its fonts, sizes and spacing, and its heading and text colours. Everything is
 * set, so nothing of the app's own look shows through.
 */
export function pageStyleVars(style: Style, systemDark = false): Record<string, string> {
  const look = fullLook(style);
  const c = styleColors(style, systemDark);
  const dark = !isLight(c.bg);
  const size = Math.round(
    Math.min(NOTE_FONT_SIZES.max, Math.max(NOTE_FONT_SIZES.min, look.noteFontSize || 15)),
  );
  const spacing = inRange(look.letterSpacing, LETTER_SPACING) ?? 0;
  const line = inRange(look.lineHeight, LINE_HEIGHT) ?? 1.5;
  const scale = inRange(look.headingScale, HEADING_SCALE) ?? 1;
  const vars: Record<string, string> = {
    ...surface(c.bg, c.fg),
    "--bg": c.bg,
    "--text-main": c.fg,
    background: "var(--bg)",
    color: "var(--fg)",
    "--font-note": look.noteFont ? fontStack(look.noteFont, "var(--font-ui)") : "var(--font-ui)",
    "--font-heading": look.headingFont
      ? fontStack(look.headingFont, "var(--font-note)")
      : "var(--font-note)",
    "--note-font-size": `${size}px`,
    "--note-letter-spacing": `${Math.round(spacing * 100) / 100}em`,
    "--note-line-height": String(Math.round(line * 100) / 100),
  };
  c.headings.forEach((h, i) => (vars[`--heading-${i + 1}`] = h));
  HEADING_SIZES.forEach(
    (em, i) => (vars[`--h${i + 1}-size`] = `${Math.round(em * scale * 1000) / 1000}em`),
  );
  for (const k of TEXT_COLOR_KINDS) {
    if (k.id === "main") continue;
    const t = look.textColors[k.id];
    const own = t?.on ? normalHex(dark ? t.dark : t.light) : "";
    vars[k.css] = own || (t?.on ? `var(${k.css}-theme)` : "initial");
  }
  return vars;
}

/** The Style called `name`: the user's own first, then those that come with AXISNotes. */
export function findStyle(name: string, own: readonly Style[]): Style | undefined {
  const n = name.trim().toLowerCase();
  return (
    own.find((s) => s.name.toLowerCase() === n) ??
    BUILTIN_STYLES.find((s) => s.name.toLowerCase() === n)
  );
}

/** The parent folders of a vault path, nearest first ("a/b/c.md" → "a/b", "a"). */
function parents(path: string): string[] {
  const out: string[] = [];
  let p = path;
  for (let i = p.lastIndexOf("/"); i > 0; i = p.lastIndexOf("/")) {
    p = p.slice(0, i);
    out.push(p);
  }
  return out;
}

/**
 * The Style chosen for a note (`path`) and where it was chosen: the note's own, else its
 * nearest folder's. Null when neither has one (the page has the app's look). A choice
 * naming a Style that no longer exists is skipped.
 */
export function resolvePageStyle(
  path: string,
  pageStyles: Readonly<Record<string, string>>,
  own: readonly Style[],
): { style: Style; from: string } | null {
  for (const p of [path, ...parents(path)]) {
    const name = pageStyles[p];
    const style = name ? findStyle(name, own) : undefined;
    if (style) return { style, from: p };
  }
  return null;
}

/** `pageStyles` with the Style for `path` set to `name`, or cleared when `name` is null. */
export function setPageStyle(
  pageStyles: Readonly<Record<string, string>>,
  path: string,
  name: string | null,
): Record<string, string> {
  const out = { ...pageStyles };
  if (name) out[path] = name;
  else delete out[path];
  return out;
}

/** Notes and folders that use the Style `from` use `to` instead (null: they use none). */
export function renameInPageStyles(
  pageStyles: Readonly<Record<string, string>>,
  from: string,
  to: string | null,
): Record<string, string> {
  const n = from.toLowerCase();
  const out: Record<string, string> = {};
  for (const [path, name] of Object.entries(pageStyles)) {
    if (name.toLowerCase() !== n) out[path] = name;
    else if (to) out[path] = to;
  }
  return out;
}

/** A free name like "Chalkboard copy", "Chalkboard copy 2" for a duplicate. */
export function copyName(name: string, own: readonly Style[]): string {
  const taken = new Set([...own, ...BUILTIN_STYLES].map((s) => s.name.toLowerCase()));
  for (let i = 1; ; i++) {
    const n = i === 1 ? `${name} copy` : `${name} copy ${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

/** `name` if no Style has it yet, else a numbered one ("My style 2"). */
export function freeStyleName(name: string, own: readonly Style[]): string {
  const taken = new Set([...own, ...BUILTIN_STYLES].map((s) => s.name.toLowerCase()));
  const base = name.trim() || "My style";
  for (let i = 1; ; i++) {
    const n = i === 1 ? base : `${base} ${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
}

const BUNDLED_FONTS_ID = "axis-bundled-fonts";

/**
 * Fonts that come with AXISNotes, by family name. Virgil (OFL-1.1) is the hand-drawn font
 * of the canvas, already bundled and served at /excalidraw-assets (vite.config.ts), so
 * using it in notes adds nothing to the installer and never reaches the internet.
 */
export function registerBundledFonts() {
  if (document.getElementById(BUNDLED_FONTS_ID)) return;
  const el = document.createElement("style");
  el.id = BUNDLED_FONTS_ID;
  el.textContent = `@font-face { font-family: "Virgil"; src: url("${window.location.origin}/excalidraw-assets/fonts/Virgil/Virgil-Regular.woff2") format("woff2"); font-display: swap; }`;
  document.head.prepend(el);
}

/** Font families bundled with AXISNotes, offered in font pickers. */
export const BUNDLED_FONTS = ["Virgil"] as const;
