import {
  EyeOff,
  FolderClosed,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  Minus,
  Palette,
  Pencil,
  SeparatorHorizontal,
  Settings,
  Ungroup,
} from "lucide-react";
import { ICON_COLORS } from "../icons/iconSet";
import { useUi } from "../commands/ui";
import { MenuGroup, MenuItem, SubMenu } from "../filetree/ContextMenu";
import { isDivider, isFolder, type RibbonEntry } from "./layout";
import type { RibbonActions } from "./useRibbon";

/** Names for the folder colours (ICON_COLORS, the file tree's colours). */
const COLOR_NAMES = [
  "Accent",
  "Red",
  "Orange",
  "Yellow",
  "Green",
  "Teal",
  "Blue",
  "Purple",
  "Pink",
  "Grey",
];

const openRibbonSettings = () => useUi.getState().open({ kind: "settings", section: "ribbon" });

/**
 * The ribbon's right-click menu (T-330): for a button, a folder, a divider, or the empty
 * space below them (`id` null). `shown` is the ribbon as drawn.
 */
export function RibbonMenuItems({
  id,
  shown,
  actions: r,
  rename,
}: {
  id: string | null;
  shown: readonly RibbonEntry[];
  actions: RibbonActions;
  rename(folder: string): void;
}) {
  const settings = (
    <MenuGroup>
      <MenuItem label="Ribbon settings…" icon={Settings} onClick={openRibbonSettings} />
    </MenuGroup>
  );
  if (id === null)
    return (
      <>
        <MenuGroup>
          <MenuItem
            label="Add divider"
            icon={SeparatorHorizontal}
            onClick={() => r.addDivider(null)}
          />
        </MenuGroup>
        {settings}
      </>
    );
  if (isDivider(id))
    return (
      <>
        <MenuGroup>
          <MenuItem
            label="Remove divider"
            icon={Minus}
            danger
            onClick={() => r.removeDivider(id)}
          />
        </MenuGroup>
        {settings}
      </>
    );
  const dividers = (
    <MenuGroup>
      <MenuItem
        label="Add divider above"
        icon={SeparatorHorizontal}
        onClick={() => r.addDivider(id)}
      />
      <MenuItem
        label="Add divider below"
        icon={SeparatorHorizontal}
        onClick={() => r.addDividerAfter(id)}
      />
    </MenuGroup>
  );
  if (isFolder(id)) {
    const entry = shown.find((e) => e.id === id);
    if (entry?.kind !== "folder") return settings;
    const { folder } = entry;
    return (
      <>
        <MenuGroup>
          <MenuItem
            label={folder.open ? "Close folder" : "Open folder"}
            icon={folder.open ? FolderClosed : FolderOpen}
            onClick={() => r.updateFolder(id, { open: !folder.open })}
          />
          <MenuItem label="Rename folder…" icon={Pencil} onClick={() => rename(id)} />
          <SubMenu label="Folder colour" icon={Palette}>
            {ICON_COLORS.map((c, i) => (
              <MenuItem
                key={c || "accent"}
                label={COLOR_NAMES[i] ?? c}
                icon={Palette}
                checked={folder.color === c}
                onClick={() => r.updateFolder(id, { color: c })}
              />
            ))}
          </SubMenu>
        </MenuGroup>
        {dividers}
        <MenuGroup>
          <MenuItem label="Ungroup folder" icon={Ungroup} onClick={() => r.ungroup(id)} />
        </MenuGroup>
        {settings}
      </>
    );
  }
  // A button: in the ribbon itself, or in a folder.
  const parent = shown.find((e) => e.kind === "folder" && e.items.some((i) => i.id === id));
  const folders = shown.filter((e) => e.kind === "folder");
  const at = shown.findIndex((e) => e.id === id);
  // A new folder needs two buttons, as on Discord and iOS: this one and its neighbour.
  const neighbour =
    shown.slice(at + 1).find((e) => e.kind === "item") ??
    shown
      .slice(0, Math.max(at, 0))
      .reverse()
      .find((e) => e.kind === "item");
  const label = (e: RibbonEntry) => (e.kind === "folder" ? e.folder.name : "");
  return (
    <>
      {parent ? (
        <MenuGroup>
          <MenuItem
            label="Remove from folder"
            icon={FolderMinus}
            onClick={() => r.moveBeside(id, parent.id, true)}
          />
        </MenuGroup>
      ) : (
        <>
          {dividers}
          {(folders.length > 0 || neighbour) && (
            <MenuGroup>
              <SubMenu label="Add to folder" icon={FolderPlus}>
                {folders.map((f) => (
                  <MenuItem
                    key={f.id}
                    label={label(f)}
                    icon={FolderClosed}
                    onClick={() => r.group(id, f.id)}
                  />
                ))}
                {neighbour?.kind === "item" && (
                  <MenuItem
                    label={`New folder with ${neighbour.item.label}`}
                    icon={FolderPlus}
                    onClick={() => r.group(neighbour.id, id)}
                  />
                )}
              </SubMenu>
            </MenuGroup>
          )}
        </>
      )}
      <MenuGroup>
        <MenuItem label="Hide button" icon={EyeOff} onClick={() => r.hide(id)} />
      </MenuGroup>
      {settings}
    </>
  );
}
