import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  ClipboardPaste,
  Columns3,
  Copy,
  Eraser,
  Paintbrush,
  RemoveFormatting,
  Rows3,
  Scissors,
  TableCellsMerge,
  TableCellsSplit,
} from "lucide-react";
import { useFitToViewport } from "../../app/menuPosition";
import { ContextMenu, MenuGroup, MenuItem } from "../filetree/ContextMenu";
import "../filetree/filetree.css";

// The grid's right-click menu (T-343).

export interface GridMenuActions {
  clipboard(kind: "cut" | "copy" | "paste"): void;
  insert(axis: "row" | "col", after: boolean): void;
  remove(axis: "row" | "col"): void;
  merge: "merge" | "unmerge" | null;
  toggleMerge(): void;
  clearContents(): void;
  clearFormat(): void;
  startPainter(): void;
}

export function GridMenu(props: {
  x: number;
  y: number;
  readOnly: boolean;
  actions: GridMenuActions;
  onClose(): void;
}) {
  const { actions: a, readOnly, onClose } = props;
  const menuRef = useRef<HTMLDivElement>(null);
  useFitToViewport(menuRef, props.x, props.y);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [onClose]);
  return createPortal(
    <div className="note-menu-layer">
      <ContextMenu x={props.x} y={props.y} label="Cell actions" menuRef={menuRef} close={onClose}>
        <MenuGroup>
          {!readOnly && <MenuItem label="Cut" icon={Scissors} onClick={() => a.clipboard("cut")} />}
          <MenuItem label="Copy" icon={Copy} onClick={() => a.clipboard("copy")} />
          {!readOnly && (
            <MenuItem label="Paste" icon={ClipboardPaste} onClick={() => a.clipboard("paste")} />
          )}
        </MenuGroup>
        {!readOnly && (
          <>
            <MenuGroup>
              <MenuItem
                label="Insert row above"
                icon={BetweenHorizontalStart}
                onClick={() => a.insert("row", false)}
              />
              <MenuItem
                label="Insert row below"
                icon={BetweenHorizontalEnd}
                onClick={() => a.insert("row", true)}
              />
              <MenuItem
                label="Insert column left"
                icon={BetweenVerticalStart}
                onClick={() => a.insert("col", false)}
              />
              <MenuItem
                label="Insert column right"
                icon={BetweenVerticalEnd}
                onClick={() => a.insert("col", true)}
              />
              <MenuItem label="Delete rows" icon={Rows3} danger onClick={() => a.remove("row")} />
              <MenuItem
                label="Delete columns"
                icon={Columns3}
                danger
                onClick={() => a.remove("col")}
              />
            </MenuGroup>
            <MenuGroup>
              {a.merge && (
                <MenuItem
                  label={a.merge === "unmerge" ? "Unmerge cells" : "Merge and center"}
                  icon={a.merge === "unmerge" ? TableCellsSplit : TableCellsMerge}
                  onClick={a.toggleMerge}
                />
              )}
              <MenuItem label="Format painter" icon={Paintbrush} onClick={a.startPainter} />
              <MenuItem label="Clear formatting" icon={RemoveFormatting} onClick={a.clearFormat} />
              <MenuItem label="Clear contents" icon={Eraser} onClick={a.clearContents} />
            </MenuGroup>
          </>
        )}
      </ContextMenu>
    </div>,
    document.body,
  );
}
