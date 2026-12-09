import { useColorScheme } from "react-native";

// Light and dark colours following the system setting, close to the desktop's default look.

export interface Palette {
  bg: string;
  surface: string;
  raised: string;
  text: string;
  muted: string;
  faint: string;
  border: string;
  accent: string;
  accentText: string;
  link: string;
  unresolved: string;
  tag: string;
  tagBg: string;
  mark: string;
  code: string;
  danger: string;
  warnBg: string;
  warnText: string;
}

const light: Palette = {
  bg: "#ffffff",
  surface: "#f6f6f7",
  raised: "#ececef",
  text: "#1f1f23",
  muted: "#5c5c66",
  faint: "#9a9aa3",
  border: "#e1e1e6",
  accent: "#6d5dfc",
  accentText: "#ffffff",
  link: "#5a48f5",
  unresolved: "#9a8cf9",
  tag: "#5a48f5",
  tagBg: "#ecebff",
  mark: "#fff3a3",
  code: "#f0f0f3",
  danger: "#d93a3a",
  warnBg: "#fff4d6",
  warnText: "#6b4e00",
};

const dark: Palette = {
  bg: "#1c1c1f",
  surface: "#232327",
  raised: "#2e2e33",
  text: "#e6e6ea",
  muted: "#a6a6b0",
  faint: "#6f6f78",
  border: "#34343a",
  accent: "#8b7dff",
  accentText: "#ffffff",
  link: "#a69bff",
  unresolved: "#7a70c4",
  tag: "#b3aaff",
  tagBg: "#2f2b52",
  mark: "#6b5d10",
  code: "#2a2a2f",
  danger: "#ff6b6b",
  warnBg: "#3d3216",
  warnText: "#f3d27a",
};

export function usePalette(): Palette {
  return useColorScheme() === "dark" ? dark : light;
}

export const mono = { fontFamily: "monospace" } as const;
