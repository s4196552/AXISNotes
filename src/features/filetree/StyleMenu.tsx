import { Ban, Brush, Paintbrush } from "lucide-react";
import { useConfig } from "../../app/config";
import { BUILTIN_STYLES, resolvePageStyle, setPageStyle } from "../../app/styles";
import { useAppStore } from "../../app/store";
import { isNotePath } from "../../lib/markdown";
import { MenuItem, SubMenu } from "./ContextMenu";

/**
 * "Style ▸" in a note's or folder's menu (T-326): a Style for just that note or the notes in
 * that folder, or none (the folder's, or the app's look). Kept in the vault's settings.
 */
export function StyleMenu({ path, dir }: { path: string; dir: boolean }) {
  const pageStyles = useConfig((s) => s.config.pageStyles);
  const own = useConfig((s) => s.config.styles);
  if (!dir && !isNotePath(path)) return null;
  const chosen = pageStyles[path]?.toLowerCase() ?? "";
  // What it gets with no Style of its own: its nearest folder's, or the app's look.
  const rest = { ...pageStyles };
  delete rest[path];
  const fallback = resolvePageStyle(path, rest, own)?.style.name;
  const choose = (name: string | null) => {
    void useConfig
      .getState()
      .update((c) => ({ ...c, pageStyles: setPageStyle(c.pageStyles, path, name) }))
      .then(() =>
        useAppStore
          .getState()
          .notify(
            name
              ? `${dir ? "Notes in this folder use" : "This note uses"} the ${name} style.`
              : `${dir ? "This folder" : "This note"} has no style of its own now.`,
          ),
      );
  };
  const names = [...BUILTIN_STYLES.map((s) => s.name), ...own.map((s) => s.name)];
  return (
    <SubMenu label="Style" icon={Paintbrush}>
      <MenuItem
        label={fallback ? `Same as its folder (${fallback})` : "The app's look"}
        icon={Ban}
        checked={chosen === ""}
        onClick={() => choose(null)}
      />
      {names.map((n) => (
        <MenuItem
          key={n}
          label={n}
          icon={Brush}
          checked={chosen === n.toLowerCase()}
          onClick={() => choose(n)}
        />
      ))}
    </SubMenu>
  );
}
