import { describe, expect, it } from "vitest";
import { MIN_CONTRAST } from "./appColors";
import { DEFAULT_CONFIG, mergeConfig, type Style } from "./config";
import { headingSizeVars, singleHeadingColorVars } from "./appearance";
import { MIN_LARGE_CONTRAST } from "./palette";
import {
  applyStyle,
  BUILTIN_STYLES,
  captureStyle,
  copyName,
  findStyle,
  freeStyleName,
  isActiveStyle,
  pageStyleVars,
  renameInPageStyles,
  resolvePageStyle,
  safeImagePath,
  sanitizePageBackground,
  sanitizeStyle,
  setPageStyle,
  styleColors,
  styleContrast,
} from "./styles";

// T-326: Styles for single notes and folders, and the new heading and page settings.

const mine: Style = { name: "Mine", theme: "light", look: { noteFont: "Arial" } };
const chalk = BUILTIN_STYLES.find((s) => s.id === "chalkboard")!;

describe("page Styles (T-326)", () => {
  it("a note's own Style wins over its folder's, the nearest folder's over those above", () => {
    const styles = {
      School: "Paper & Ink",
      "School/Physics": "Chalkboard",
      "School/Physics/Gases.md": "Mine",
    };
    const at = (p: string) => resolvePageStyle(p, styles, [mine]);
    expect(at("School/Physics/Gases.md")).toEqual({ style: mine, from: "School/Physics/Gases.md" });
    expect(at("School/Physics/Waves.md")).toEqual({ style: chalk, from: "School/Physics" });
    expect(at("School/Physics/Lab/Notes.md")?.from).toBe("School/Physics");
    expect(at("School/Biology.md")?.style.name).toBe("Paper & Ink");
    // No Style: the app's look.
    expect(at("Home.md")).toBeNull();
    // A folder with a similar name isn't a parent.
    expect(at("Schoolwork/Notes.md")).toBeNull();
  });

  it("skips a choice whose Style is gone, and finds names case-insensitively", () => {
    const styles = { Physics: "chalkboard", "Physics/Gases.md": "Deleted one" };
    expect(resolvePageStyle("Physics/Gases.md", styles, [])).toEqual({
      style: chalk,
      from: "Physics",
    });
    // Your own Style comes before a built-in one of the same name.
    const own: Style = { name: "Chalkboard", theme: "light", look: {} };
    expect(findStyle("CHALKBOARD", [own])).toBe(own);
  });

  it("sets, clears and renames choices", () => {
    const s = setPageStyle({}, "A.md", "Mine");
    expect(s).toEqual({ "A.md": "Mine" });
    expect(setPageStyle(s, "A.md", null)).toEqual({});
    const both = { "A.md": "Mine", B: "mine", "C.md": "Midnight" };
    expect(renameInPageStyles(both, "Mine", "Ours")).toEqual({
      "A.md": "Ours",
      B: "Ours",
      "C.md": "Midnight",
    });
    expect(renameInPageStyles(both, "Mine", null)).toEqual({ "C.md": "Midnight" });
  });

  it("names copies and new Styles so they don't clash", () => {
    expect(copyName("Chalkboard", [])).toBe("Chalkboard copy");
    expect(copyName("Chalkboard", [{ ...mine, name: "Chalkboard copy" }])).toBe(
      "Chalkboard copy 2",
    );
    expect(freeStyleName("Board", [])).toBe("Board");
    expect(freeStyleName("Midnight", [])).toBe("Midnight 2");
  });

  it("draws Chalkboard: deep green, chalk text, Virgil, yellow headings, chalk dust", () => {
    const v = pageStyleVars(chalk);
    expect(v).toMatchObject({
      "--bg": "#2e4f3e",
      "--fg": "#eef3ee",
      "--text-main": "#eef3ee",
      "color-scheme": "dark",
      "--font-note": '"Virgil", var(--font-ui)',
      "--font-heading": '"Virgil", var(--font-note)',
      "--note-font-size": "17px",
      "--heading-1": "#f2e6a6",
      "--heading-6": "#f2e6a6",
      "--h1-size": "1.618em",
    });
    // Emphasis colours the Style doesn't set are reset, not taken from the app.
    expect(v["--text-bold"]).toBe("initial");
  });

  it("gives a page the whole look, so the app's own settings don't show through", () => {
    const v = pageStyleVars(BUILTIN_STYLES[0]!, true);
    expect(v["--bg"]).toBe("#1e1e1e");
    expect(v["--font-note"]).toBe("var(--font-ui)");
    expect(v["--font-heading"]).toBe("var(--font-note)");
    expect(v["--note-letter-spacing"]).toBe("0em");
    expect(pageStyleVars(BUILTIN_STYLES[0]!, false)["--bg"]).toBe("#ffffff");
    // Preset heading colours take the side that suits the page.
    const paper = BUILTIN_STYLES.find((s) => s.id === "paper")!;
    expect(styleColors(paper).headings[0]).toBe("#b45309");
    const scaled = pageStyleVars({ name: "Big", theme: "light", look: { headingScale: 1.5 } });
    expect(scaled["--h1-size"]).toBe("2.427em");
  });

  it("every built-in Style is easy to read (WCAG AA)", () => {
    for (const s of BUILTIN_STYLES)
      for (const dark of [false, true]) {
        const r = styleContrast(styleColors(s, dark));
        expect(r.body, `${s.name} text`).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(r.headings, `${s.name} headings`).toBeGreaterThanOrEqual(MIN_LARGE_CONTRAST);
      }
  });

  it("applies, captures and recognises the heading and page background settings", () => {
    const c = applyStyle(structuredClone(DEFAULT_CONFIG), chalk);
    expect(c.appearance).toMatchObject({
      headingFont: "Virgil",
      headingColor: "#f2e6a6",
      pageBackground: { texture: "chalk", image: "" },
    });
    expect(isActiveStyle(c, chalk)).toBe(true);
    expect(captureStyle(c, "Copy").look).toMatchObject({
      headingFont: "Virgil",
      headingScale: 1,
      pageBackground: { texture: "chalk" },
    });
    const other = { ...c, appearance: { ...c.appearance, headingScale: 1.2 } };
    expect(isActiveStyle(other, chalk)).toBe(false);
  });

  it("keeps page images inside the vault and settings in range", () => {
    expect(safeImagePath("Attachments/Styles/board.png")).toBe("Attachments/Styles/board.png");
    for (const bad of [
      "../outside.png",
      "a/../../x.jpg",
      "/etc/x.png",
      "C:/x.png",
      "\\\\server\\x.png",
      "https://example.com/x.png",
      "notes.md",
      "x.svg",
      42,
    ])
      expect(safeImagePath(bad), String(bad)).toBe("");
    expect(sanitizePageBackground({ image: "a.jpg", dim: 5, blur: -3, texture: "neon" })).toEqual({
      image: "a.jpg",
      dim: 0.9,
      blur: 0,
      texture: "",
    });
    expect(sanitizePageBackground(null)).toEqual(DEFAULT_CONFIG.appearance.pageBackground);
    expect(
      sanitizeStyle({
        name: "Odd",
        theme: "dark",
        look: { headingScale: 9, headingColor: "red", headingFont: "Virgil", pageBackground: 3 },
      })!.look,
    ).toEqual({
      headingScale: 1.6,
      headingColor: "",
      headingFont: "Virgil",
      pageBackground: DEFAULT_CONFIG.appearance.pageBackground,
    });
  });

  it("cleans the vault's choices and settings when the config is read", () => {
    const c = mergeConfig({
      pageStyles: { "A.md": "Chalkboard", "B.md": 3, "": "Midnight", C: " " },
      appearance: {
        headingScale: 0.1,
        headingColor: "url(x)",
        pageBackground: { image: "../x.png", dim: 0.3, blur: 4, texture: "chalk" },
      },
    });
    expect(c.pageStyles).toEqual({ "A.md": "Chalkboard" });
    expect(c.appearance).toMatchObject({
      headingScale: 0.8,
      headingColor: "",
      headingFont: "",
      pageBackground: { image: "", dim: 0.3, blur: 4, texture: "chalk" },
    });
  });

  it("heading sizes and one heading colour as CSS variables", () => {
    expect(headingSizeVars(1)).toBeNull();
    expect(headingSizeVars(2)).toMatchObject({ "--h1-size": "2.589em", "--h6-size": "1.6em" });
    expect(singleHeadingColorVars("")).toBeNull();
    expect(singleHeadingColorVars("red")).toBeNull();
    expect(singleHeadingColorVars("#123456")).toMatchObject({
      "--heading-1": "#123456",
      "--heading-6": "#123456",
    });
  });
});
