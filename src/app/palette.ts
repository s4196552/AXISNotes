import { NO_PAGE_BACKGROUND, type Style } from "./config";
import { autoText, contrast, isLight, MIN_CONTRAST, mix, normalHex } from "./appColors";

// Style from an image (T-326): the colours of a picture, worked out on this computer with
// no AI. The image is read small (a few thousand pixels), similar colours are grouped,
// and the groups give a page background (the most common colour), a text colour (the one
// that stands out most from it) and an accent (the most colourful of the rest). Text and
// accent are then nudged until they're readable on the background.

/** RGBA pixels, row by row (an `ImageData`, or a decoded PNG in tests). */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface Swatch {
  hex: string;
  /** Its share of the image's pixels, 0–1. */
  share: number;
}

export interface Palette {
  background: string;
  text: string;
  accent: string;
  /** The image's average colour (for contrast over an image background). */
  average: string;
  /** The main colour groups, most common first. */
  swatches: Swatch[];
}

/** WCAG's minimum contrast for large text, used for headings and the accent. */
export const MIN_LARGE_CONTRAST = 3;

const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** How colourful a colour is, 0 (grey) to 1, unlike saturation also low for near-whites. */
export function chroma(hex: string): number {
  const c = rgb(hex);
  return (Math.max(...c) - Math.min(...c)) / 255;
}

/**
 * `fg`, moved towards white or black (whichever contrasts more with `bg`) until it has
 * at least `min` contrast with `bg`.
 */
export function ensureContrast(fg: string, bg: string, min = MIN_CONTRAST): string {
  // Towards whichever of white and black can stand out more (mid greys favour black).
  const target = contrast("#ffffff", bg) >= contrast("#000000", bg) ? "#ffffff" : "#000000";
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const c = mix(fg, target, t);
    if (contrast(c, bg) >= min) return c;
  }
  return target;
}

interface Group {
  r: number;
  g: number;
  b: number;
  n: number;
}
const groupHex = (g: Group) => toHex(g.r / g.n, g.g / g.n, g.b / g.n);
const distance = (a: Group, b: Group) =>
  Math.hypot(a.r / a.n - b.r / b.n, a.g / a.n - b.g / b.n, a.b / a.n - b.b / b.n);

/** The palette of an image. Transparent pixels are skipped; an empty image gives grey. */
export function extractPalette(px: Pixels, maxSamples = 20000): Palette {
  const total = px.width * px.height;
  const stride = Math.max(1, Math.floor(total / maxSamples));
  // Buckets of 4 bits per channel, then buckets merged into groups of similar colour.
  const buckets = new Map<number, Group>();
  const sum: Group = { r: 0, g: 0, b: 0, n: 0 };
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    if ((px.data[o + 3] ?? 255) < 128) continue;
    const r = px.data[o]!;
    const g = px.data[o + 1]!;
    const b = px.data[o + 2]!;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    k.r += r;
    k.g += g;
    k.b += b;
    k.n += 1;
    buckets.set(key, k);
    sum.r += r;
    sum.g += g;
    sum.b += b;
    sum.n += 1;
  }
  if (sum.n === 0) {
    const grey = "#808080";
    const text = ensureContrast(autoText(grey), grey);
    return { background: grey, text, accent: text, average: grey, swatches: [] };
  }
  const groups: Group[] = [];
  for (const b of [...buckets.values()].sort((x, y) => y.n - x.n)) {
    const near = groups.find((g) => distance(g, b) < 48);
    if (near) {
      near.r += b.r;
      near.g += b.g;
      near.b += b.b;
      near.n += b.n;
    } else if (groups.length < 16) groups.push({ ...b });
  }
  groups.sort((x, y) => y.n - x.n);
  const swatches = groups.map((g) => ({ hex: groupHex(g), share: g.n / sum.n }));
  const background = swatches[0]!.hex;
  const others = swatches.slice(1).filter((s) => s.share >= 0.005);
  // Text: of the colours that make up at least 1% of the image, the one that stands out
  // most from the background.
  const textSource = others
    .filter((s) => s.share >= 0.01)
    .reduce<Swatch | null>(
      (best, s) =>
        !best || contrast(s.hex, background) > contrast(best.hex, background) ? s : best,
      null,
    );
  const text = ensureContrast(textSource?.hex ?? autoText(background), background);
  // Accent: the most colourful of the rest, favouring ones that show on the background.
  const accentSource = others
    .filter((s) => s.hex !== textSource?.hex)
    .map((s) => ({
      s,
      score:
        (chroma(s.hex) + 0.1) * Math.sqrt(s.share) * (contrast(s.hex, background) >= 2 ? 1 : 0.4),
    }))
    .sort((a, b) => b.score - a.score)[0]?.s;
  const accent = ensureContrast(accentSource?.hex ?? text, background, MIN_LARGE_CONTRAST);
  return {
    background,
    text,
    accent,
    average: toHex(sum.r / sum.n, sum.g / sum.n, sum.b / sum.n),
    swatches: swatches.slice(0, 8),
  };
}

/** A pair of fonts that suits a palette, with why. */
export interface FontSuggestion {
  id: "handwritten" | "serif" | "sans" | "mono";
  label: string;
  body: string;
  heading: string;
}

/**
 * Fonts that come with AXISNotes or Windows. Virgil is bundled with the canvas (OFL-1.1,
 * see `registerBundledFonts`); where a Windows font is missing, notes use the default.
 */
export const FONT_SUGGESTIONS: Record<FontSuggestion["id"], FontSuggestion> = {
  handwritten: { id: "handwritten", label: "Handwritten", body: "Virgil", heading: "Virgil" },
  serif: { id: "serif", label: "Book serif", body: "Georgia", heading: "Cambria" },
  sans: { id: "sans", label: "Clean sans", body: "Segoe UI", heading: "Segoe UI" },
  mono: { id: "mono", label: "Typewriter", body: "Consolas", heading: "Cascadia Code" },
};

/**
 * Fonts for a palette, best first. A dark, plain background with pale, colourless writing
 * looks like a chalkboard or slate, so handwriting comes first; warm light paper suits a
 * book serif; other light pages a clean sans; other dark ones a sans, then a typewriter.
 */
export function suggestFonts(p: Pick<Palette, "background" | "text">): FontSuggestion[] {
  const order = (...ids: FontSuggestion["id"][]) => ids.map((id) => FONT_SUGGESTIONS[id]);
  const [r, , b] = rgb(p.background);
  if (!isLight(p.background)) {
    const chalky = chroma(p.text) < 0.2 && chroma(p.background) < 0.45;
    return chalky ? order("handwritten", "sans", "serif") : order("sans", "mono", "handwritten");
  }
  return r >= b ? order("serif", "sans", "handwritten") : order("sans", "serif", "mono");
}

/** Text over an image: the image's average colour seen through the dimming layer. */
export function imageBackdrop(average: string, pageBg: string, dim: number): string {
  return mix(average, pageBg, Math.min(1, Math.max(0, dim)));
}

/**
 * A new Style from a palette: the page in its background, text and accent (for headings),
 * the first suggested fonts, and the image behind the text if `image` is given.
 */
export function styleFromPalette(
  name: string,
  p: Palette,
  fonts: FontSuggestion = suggestFonts(p)[0]!,
  image = "",
): Style {
  const dark = !isLight(p.background);
  const side = mix(p.background, dark ? "#000000" : "#ffffff", 0.18);
  return {
    name,
    theme: dark ? "dark" : "light",
    look: {
      noteFont: fonts.body,
      headingFont: fonts.heading,
      headingColor: normalHex(p.accent),
      appColors: { mainBg: p.background, mainFg: p.text, sidebarBg: side, sidebarFg: p.text },
      pageBackground: image
        ? { ...NO_PAGE_BACKGROUND, image, dim: 0.6, blur: 2 }
        : { ...NO_PAGE_BACKGROUND },
    },
  };
}

/** Load an image (a URL the webview can read) and return its pixels, at most `maxSide` px. */
export function loadImagePixels(url: string, maxSide = 96): Promise<Pixels> {
  return drawImage(url, maxSide).then(({ context, width, height }) => {
    const d = context.getImageData(0, 0, width, height);
    return { data: d.data, width, height };
  });
}

/** An image as base64 JPEG, at most `maxSide` px, for a vision model. */
export function imageJpegBase64(url: string, maxSide = 768): Promise<string> {
  return drawImage(url, maxSide).then(({ canvas }) =>
    canvas.toDataURL("image/jpeg", 0.85).replace(/^data:image\/jpeg;base64,/, ""),
  );
}

function drawImage(url: string, maxSide: number) {
  return new Promise<{
    canvas: HTMLCanvasElement;
    context: CanvasRenderingContext2D;
    width: number;
    height: number;
  }>((resolve, reject) => {
    const img = new window.Image();
    // The vault's asset URLs allow it; without it the canvas couldn't be read.
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return reject(new Error("Couldn't read the image."));
      context.drawImage(img, 0, 0, width, height);
      resolve({ canvas, context, width, height });
    };
    img.onerror = () => reject(new Error("Couldn't open the image."));
    img.src = url;
  });
}
