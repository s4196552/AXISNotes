import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useFitToViewport } from "../../app/menuPosition";
import { ContextMenu } from "./ContextMenu";
import "./filetree.css";

/** A menu opened by a button; pressing anywhere else closes it. */
export function PopupMenu(props: {
  x: number;
  y: number;
  label: string;
  opener: RefObject<HTMLElement | null>;
  close(): void;
  children: ReactNode;
}) {
  const { opener, close } = props;
  const menu = useRef<HTMLDivElement>(null);
  useFitToViewport(menu, props.x, props.y);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !opener.current?.contains(t)) close();
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [opener, close]);
  return createPortal(
    <div className="note-menu-layer">
      <ContextMenu x={props.x} y={props.y} label={props.label} menuRef={menu} close={close}>
        {props.children}
      </ContextMenu>
    </div>,
    document.body,
  );
}
