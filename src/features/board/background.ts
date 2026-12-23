import { createContext, type CSSProperties, useEffect, useMemo, useState } from "react";
import { autoText, isLight, mix, surface } from "../../app/appColors";
import { onThemeChange } from "../../app/appearance";
import { ensureContrast, MIN_LARGE_CONTRAST } from "../../app/palette";
import { colorToHex, cssColor } from "../../lib/cssColor";

// A freeform's own background colour (T-356). Text, links, lines and tables on it take
// their colours from it instead of the theme, so they can be read on any colour in light
// and dark alike.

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
