import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Bold,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Heading,
  ImagePlus,
  Italic,
  ListChecks,
  PaintBucket,
  PencilLine,
  RectangleHorizontal,
  Scissors,
  Frame,
  Shapes,
  SquareSlash,
  Table2,
  Trash2,
} from "lucide-react";
import { useFitToViewport } from "../../app/menuPosition";
import { ConvertMenu } from "../convert/ConvertMenu";
import { ContextMenu, MenuGroup, MenuItem, SubMenu } from "../filetree/ContextMenu";
import { ElementItems } from "./ElementItems";
import type { ElementId } from "./elements";
import { shortcutLabel } from "../commands/registry";
import "../filetree/filetree.css";

// A freeform's right-click menu, on empty space, text or a selected area (T-354). Items
// open their settings instead (ItemPanel).

export interface BoardMenuActions {
  clipboard(kind: "cut" | "copy" | "paste"): void;
  /** Null when more than one cell is selected. */
  edit: (() => void) | null;
  duplicate(): void;
  remove(): void;
  heading(): void;
  bold(): void;
  italic(): void;
  checkbox(): void;
  button(): void;
  image(): void;
  table(): void;
  element(id: ElementId): void;
  /** Put a section around the selected area; null when only one cell is selected. */
  section: (() => void) | null;
  background(): void;
  /** Open the command menu in the cell; null when more than one is selected. */
  commands: (() => void) | null;
}

export function BoardMenu(props: {
  x: number;
  y: number;
  path: string;
  readOnly: boolean;
  /** Something is selected, not only an empty cell. */
  filled: boolean;
  hasText: boolean;
  actions: BoardMenuActions;
  onClose(): void;
}) {
  const { actions: a, readOnly, filled, hasText, onClose } = props;
  const menuRef = useRef<HTMLDivElement>(null);
  useFitToViewport(menuRef, props.x, props.y);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [onClose]);
  if (readOnly && !filled) return null;
  return createPortal(
    <div className="note-menu-layer">
      <ContextMenu x={props.x} y={props.y} label="Freeform" menuRef={menuRef} close={onClose}>
        {!readOnly && (
          <MenuGroup>
            {a.edit && (
              <MenuItem
                label={hasText ? "Edit text" : "Write here"}
                icon={PencilLine}
                onClick={a.edit}
              />
            )}
            {a.commands && (
              <MenuItem
                label="Insert…"
                icon={SquareSlash}
                shortcut={shortcutLabel("command-menu")}
                onClick={a.commands}
              />
            )}
            {!filled && (
              <>
                <MenuItem label="Button here" icon={RectangleHorizontal} onClick={a.button} />
                <MenuItem label="Image here" icon={ImagePlus} onClick={a.image} />
                <MenuItem label="Table here" icon={Table2} onClick={a.table} />
                <SubMenu label="More elements" icon={Shapes}>
                  <ElementItems onPick={a.element} />
                </SubMenu>
              </>
            )}
            {a.section && <MenuItem label="Section around this" icon={Frame} onClick={a.section} />}
          </MenuGroup>
        )}
        <MenuGroup>
          {filled && !readOnly && (
            <MenuItem label="Cut" icon={Scissors} onClick={() => a.clipboard("cut")} />
          )}
          {filled && <MenuItem label="Copy" icon={Copy} onClick={() => a.clipboard("copy")} />}
          {!readOnly && (
            <MenuItem label="Paste" icon={ClipboardPaste} onClick={() => a.clipboard("paste")} />
          )}
          {filled && !readOnly && (
            <MenuItem label="Duplicate" icon={CopyPlus} onClick={a.duplicate} />
          )}
        </MenuGroup>
        {hasText && !readOnly && (
          <MenuGroup>
            <MenuItem label="Heading size" icon={Heading} onClick={a.heading} />
            <MenuItem label="Bold" icon={Bold} onClick={a.bold} />
            <MenuItem label="Italic" icon={Italic} onClick={a.italic} />
            <MenuItem label="Checkbox" icon={ListChecks} onClick={a.checkbox} />
          </MenuGroup>
        )}
        {!filled && !readOnly && (
          <MenuGroup>
            <MenuItem label="Background…" icon={PaintBucket} onClick={a.background} />
            <ConvertMenu paths={[props.path]} />
          </MenuGroup>
        )}
        {filled && !readOnly && (
          <MenuGroup>
            <MenuItem label="Delete" icon={Trash2} danger onClick={a.remove} />
          </MenuGroup>
        )}
      </ContextMenu>
    </div>,
    document.body,
  );
}
