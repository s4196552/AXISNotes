import { type CSSProperties, useEffect, useState } from "react";
import { useConfig } from "../../app/config";
import { onThemeChange } from "../../app/appearance";
import { fullLook, pageStyleVars, resolvePageStyle } from "../../app/styles";
import { backend } from "../../ipc";
import { isNotePath } from "../../lib/markdown";

// How a note's page looks (T-326): the Style chosen for the note or its folder, drawn on
// the pane under the tabs, and the page background (an image, dimmed and blurred, or the
// chalk texture) of that Style, or of the app's own look when the note has none.

const darkQuery = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

/** Whether the system is in dark mode, following changes. */
function useSystemDark(): boolean {
  const [dark, setDark] = useState(darkQuery);
  useEffect(() => onThemeChange(() => setDark(darkQuery())), []);
  return dark;
}

export interface PageStyleProps {
  className: string;
  style?: CSSProperties;
  "data-page-style"?: string;
}

/** The class, inline style and Style name for the pane showing `path`. */
export function usePageStyle(path: string | null): PageStyleProps {
  const pageStyles = useConfig((s) => s.config.pageStyles);
  const own = useConfig((s) => s.config.styles);
  const appBackground = useConfig((s) => s.config.appearance.pageBackground);
  const systemDark = useSystemDark();
  if (!path || !isNotePath(path)) return { className: "" };
  const resolved = resolvePageStyle(path, pageStyles, own);
  const vars: Record<string, string> = resolved ? pageStyleVars(resolved.style, systemDark) : {};
  const background = resolved ? fullLook(resolved.style).pageBackground : appBackground;
  const url = background.image ? backend.fileUrl(background.image) : null;
  if (url) {
    vars["--page-image"] = `url("${url.replace(/["\\\n\r]/g, "")}")`;
    vars["--page-dim"] = `${Math.round(background.dim * 100)}%`;
    vars["--page-blur"] = `${background.blur}px`;
  }
  const className = [
    resolved && "page-styled",
    url && "page-image",
    background.texture === "chalk" && "page-chalk",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    className,
    style: Object.keys(vars).length ? (vars as CSSProperties) : undefined,
    "data-page-style": resolved?.style.name,
  };
}
