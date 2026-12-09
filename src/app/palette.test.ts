import { describe, expect, it } from "vitest";
import { decodePng } from "../test/png";
import { contrast, isLight, MIN_CONTRAST } from "./appColors";
import {
  chroma,
  ensureContrast,
  extractPalette,
  imageBackdrop,
  MIN_LARGE_CONTRAST,
  type Pixels,
  styleFromPalette,
  suggestFonts,
} from "./palette";

// T-326: a Style's colours and fonts from a picture, worked out locally.

const CHALKBOARD = "src/assets/styles/chalkboard-reference.png";

/** An image made of solid blocks: [hex, pixel count] each. */
function blocks(...parts: [string, number][]): Pixels {
  const data: number[] = [];
  for (const [hex, n] of parts) {
    const v = parseInt(hex.slice(1), 16);
    for (let i = 0; i < n; i++) data.push((v >> 16) & 255, (v >> 8) & 255, v & 255, 255);
  }
  return { data, width: data.length / 4, height: 1 };
}

describe("palette from an image (T-326)", () => {
  it("reads the chalkboard photo as green board, chalk-white text, handwriting", () => {
    const p = extractPalette(decodePng(CHALKBOARD));
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.background.slice(i, i + 2), 16));
    // A dark green board.
    expect(g).toBeGreaterThan(r!);
    expect(g).toBeGreaterThan(b!);
    expect(isLight(p.background)).toBe(false);
    // Pale chalk, readable on it.
    expect(isLight(p.text)).toBe(true);
    expect(chroma(p.text)).toBeLessThan(0.2);
    expect(contrast(p.text, p.background)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(contrast(p.accent, p.background)).toBeGreaterThanOrEqual(MIN_LARGE_CONTRAST);
    expect(p.swatches[0]).toEqual({ hex: p.background, share: expect.any(Number) });
    expect(p.swatches[0]!.share).toBeGreaterThan(0.5);
    expect(suggestFonts(p)[0]!.id).toBe("handwritten");
  });

  it("makes a dark Style with the image's colours and fonts", () => {
    const p = extractPalette(decodePng(CHALKBOARD));
    const s = styleFromPalette("Board", p, undefined, "Attachments/Styles/board.png");
    expect(s).toMatchObject({
      name: "Board",
      theme: "dark",
      look: {
        noteFont: "Virgil",
        headingFont: "Virgil",
        headingColor: p.accent,
        appColors: { mainBg: p.background, mainFg: p.text },
        pageBackground: { image: "Attachments/Styles/board.png" },
      },
    });
  });

  it("picks the most common colour as the page and the most distinct as text", () => {
    const p = extractPalette(blocks(["#f5efe0", 900], ["#2b2118", 80], ["#b5402a", 20]));
    expect(p.background).toBe("#f5efe0");
    expect(p.text).toBe("#2b2118");
    expect(p.accent).toBe("#b5402a");
    // Warm paper suits a book serif.
    expect(suggestFonts(p)[0]!.id).toBe("serif");
  });

  it("makes text readable when the image has none that is", () => {
    const p = extractPalette(blocks(["#777777", 900], ["#808080", 100]));
    expect(contrast(p.text, p.background)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(contrast(p.accent, p.background)).toBeGreaterThanOrEqual(MIN_LARGE_CONTRAST);
  });

  it("copes with an image that is all transparent", () => {
    const p = extractPalette({ data: [0, 0, 0, 0, 10, 10, 10, 0], width: 2, height: 1 });
    expect(p.swatches).toEqual([]);
    expect(contrast(p.text, p.background)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });

  it("nudges colours towards white or black until they're readable", () => {
    expect(ensureContrast("#ffffff", "#000000")).toBe("#ffffff");
    const fixed = ensureContrast("#556655", "#2e4f3e");
    expect(contrast(fixed, "#2e4f3e")).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(isLight(fixed)).toBe(true);
    expect(contrast(ensureContrast("#dddddd", "#ffffff"), "#ffffff")).toBeGreaterThanOrEqual(
      MIN_CONTRAST,
    );
  });

  it("works out the colour behind text over a dimmed image", () => {
    expect(imageBackdrop("#ffffff", "#000000", 0)).toBe("#ffffff");
    expect(imageBackdrop("#ffffff", "#000000", 1)).toBe("#000000");
    expect(imageBackdrop("#ffffff", "#000000", 0.5)).toBe("#808080");
  });
});
