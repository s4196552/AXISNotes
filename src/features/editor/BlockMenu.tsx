import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import {
  CopyPlus,
  FileOutput,
  Link2,
  type LucideIcon,
  Palette,
  Repeat2,
  Slash,
  Trash2,
} from "lucide-react";
import { useFitToViewport } from "../../app/menuPosition";
import { useAppStore } from "../../app/store";
import { AiIcon } from "../ai/AiIcon";
import { openAskAi } from "../commands/actions";
import { ContextMenu, MenuGroup, MenuItem, SubMenu } from "../filetree/ContextMenu";
import "../filetree/filetree.css";
import { setActiveEditor } from "./activeEditor";
import {
  blocksColor,
  canColor,
  canLink,
  canTurn,
  colorBlocks,
  linkToBlock,
  moveBlocksToNote,
  selectedKind,
  TURN_KINDS,
  turnBlocksInto,
  type TurnKind,
} from "./blockActions";
import { currentBlocks, deleteBlocks, duplicateBlocks } from "./blockSelection";
import { CODE_COLORS } from "./codeColors";
import { COLOR_NAMES, swatch } from "./colorSwatch";
import { SLASH_COMMANDS } from "./quickCommands";

// The menu of a block's handle (T-355), like Notion's: it acts on the selected blocks.

const turnItem = (kind: TurnKind): { label: string; icon: LucideIcon } => {
  const command = SLASH_COMMANDS.find((c) => c.id === kind)!;
  return { label: command.label, icon: command.icon as LucideIcon };
};

const TURN_GROUPS: TurnKind[][] = [
  TURN_KINDS.filter((k) => k === "text" || /^h\d$/.test(k)),
  ["bullet", "numbered", "task", "toggle"],
  ["code", "quote", "callout"],
];

export interface BlockMenuAt {
  view: EditorView;
  path: string;
  x: number;
  y: number;
  /** Its lower edge when there is no room below the handle. */
  above: number;
}

export function BlockMenu({ view, path, x, y, above, onClose }: BlockMenuAt & { onClose(): void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  useFitToViewport(menuRef, x, y, undefined, above);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [onClose]);

  const { state } = view;
  const count = currentBlocks(state).length;
  const kind = selectedKind(state);
  const color = blocksColor(state);
  const run = (action: () => unknown) => () => {
    if (!view.dom.isConnected || !currentBlocks(view.state).length)
      return useAppStore.getState().notify("The note changed. Pick the block again.");
    action();
  };
  /** Then go on in the note, with the blocks still selected. */
  const edit = (action: () => unknown) =>
    run(() => {
      action();
      view.focus();
    });
  const close = () => {
    onClose();
    if (view.dom.isConnected) view.focus();
  };

  return createPortal(
    <div className="note-menu-layer">
      <ContextMenu
        x={x}
        y={y}
        label={count > 1 ? `Actions for ${count} blocks` : "Block actions"}
        menuRef={menuRef}
        close={close}
      >
        <MenuGroup>
          {canTurn(state) && (
            <SubMenu label="Turn into" icon={Repeat2}>
              {TURN_GROUPS.map((group) => (
                <MenuGroup key={group[0]}>
                  {group.map((k) => (
                    <MenuItem
                      key={k}
                      {...turnItem(k)}
                      checked={kind === k}
                      onClick={edit(() => turnBlocksInto(view, k))}
                    />
                  ))}
                </MenuGroup>
              ))}
            </SubMenu>
          )}
          {canColor(state) && (
            <SubMenu label="Color" icon={Palette}>
              <MenuItem
                label="Default"
                icon={Slash}
                checked={color === null}
                onClick={edit(() => colorBlocks(view, null))}
              />
              {CODE_COLORS.map((c) => (
                <MenuItem
                  key={c}
                  label={COLOR_NAMES[c]}
                  icon={swatch(c)}
                  checked={color === c}
                  onClick={edit(() => colorBlocks(view, c))}
                />
              ))}
            </SubMenu>
          )}
        </MenuGroup>
        <MenuGroup>
          {canLink(state) && (
            <MenuItem
              label="Copy link to block"
              icon={Link2}
              onClick={run(() => void linkToBlock(view, path).then(() => view.focus()))}
            />
          )}
          <MenuItem
            label="Duplicate"
            icon={CopyPlus}
            shortcut="Ctrl+D"
            onClick={edit(() => duplicateBlocks(view))}
          />
          <MenuItem
            label="Move to…"
            icon={FileOutput}
            onClick={run(() => moveBlocksToNote(view, path))}
          />
        </MenuGroup>
        <MenuGroup>
          <MenuItem
            label="Ask AI"
            icon={AiIcon}
            onClick={run(() => {
              setActiveEditor(view, path);
              openAskAi();
            })}
          />
        </MenuGroup>
        <MenuGroup>
          <MenuItem
            label="Delete"
            icon={Trash2}
            shortcut="Del"
            danger
            onClick={edit(() => deleteBlocks(view))}
          />
        </MenuGroup>
      </ContextMenu>
    </div>,
    document.body,
  );
}
