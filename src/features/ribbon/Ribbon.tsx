import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Folder } from "lucide-react";
import { useFitToViewport } from "../../app/menuPosition";
import { useAreaZoomProps } from "../../app/zoom";
import { ContextMenu } from "../filetree/ContextMenu";
import { visibleEntries, type RibbonEntry } from "./layout";
import { type RibbonItem } from "./registry";
import { RibbonMenuItems } from "./RibbonMenu";
import { useRibbon, useRibbonDrag } from "./useRibbon";
import "./builtin";
import "./ribbon.css";

type Entry<K extends RibbonEntry["kind"]> = Extract<RibbonEntry, { kind: K }>;

/**
 * The ribbon: a column of buttons beside the left panel. Drag a button to reorder it, or
 * onto another button or a folder to put them in a folder (T-330, like Discord's server
 * folders and iOS's app folders); right-click to add dividers and change folders. Focus a
 * button and press Alt+↑ / Alt+↓ to move it; ↑ / ↓ move between buttons. Ctrl + mouse
 * wheel over it zooms the ribbon on its own (not the left panel it sits in).
 */
export function Ribbon() {
  const zoomProps = useAreaZoomProps("ribbon");
  const r = useRibbon();
  const shown = visibleEntries(r.entries, r.hidden);
  const toolbar = useRef<HTMLDivElement>(null);
  const drag = useRibbonDrag(toolbar, r);
  const [focusId, setFocusId] = useState<string | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const [menu, setMenu] = useState<{ x: number; y: number; id: string | null } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useFitToViewport(menuRef, menu?.x ?? 0, menu?.y ?? 0, menu);
  const [renaming, setRenaming] = useState<string | null>(null);

  /** The buttons that take focus, in order: a folder's head, then its buttons if open. */
  const focusable = shown.flatMap((e) =>
    e.kind === "item"
      ? [e.id]
      : e.kind === "folder"
        ? [e.id, ...(e.folder.open ? e.items.map((i) => i.id) : [])]
        : [],
  );
  const current = focusId && focusable.includes(focusId) ? focusId : focusable[0];

  const closeMenu = useCallback(() => {
    if (menuRef.current?.contains(document.activeElement) && menu?.id)
      refs.current.get(menu.id)?.focus();
    setMenu(null);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeMenu();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu, closeMenu]);

  const openMenu = (e: React.MouseEvent, id: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    let { clientX: x, clientY: y } = e;
    // From the keyboard (the menu key, Shift+F10): beside the focused button.
    if (x === 0 && y === 0 && e.currentTarget instanceof Element) {
      const box = e.currentTarget.getBoundingClientRect();
      x = box.right;
      y = box.top;
    }
    setMenu({ x, y, id });
  };

  /** Alt+↑ / Alt+↓: move within the ribbon or the folder, and out at a folder's ends. */
  const moveByKey = (id: string, step: number) => {
    const parent = shown.find(
      (e): e is Entry<"folder"> => e.kind === "folder" && e.items.some((i) => i.id === id),
    );
    const level = parent ? parent.items.map((i) => i.id) : shown.map((e) => e.id);
    const to = level.indexOf(id) + step;
    if (to >= 0 && to < level.length) r.moveBeside(id, level[to]!, step > 0);
    else if (parent) r.moveBeside(id, parent.id, step > 0);
  };

  const onKeyDown = (e: React.KeyboardEvent, id: string) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey) return moveByKey(id, step);
    const at = focusable.indexOf(id);
    const next = focusable[(at + step + focusable.length) % focusable.length]!;
    setFocusId(next);
    refs.current.get(next)?.focus();
  };

  /** Props for a button that takes focus (a ribbon button, or a folder's head). */
  const focusProps = (id: string) => ({
    ref: (el: HTMLButtonElement | null) => {
      if (el) refs.current.set(id, el);
      else refs.current.delete(id);
    },
    tabIndex: id === current ? 0 : -1,
    onFocus: () => setFocusId(id),
    onKeyDown: (e: React.KeyboardEvent) => onKeyDown(e, id),
  });

  const button = (item: RibbonItem, folder?: string) => (
    <button
      key={item.id}
      className="ribbon-button"
      aria-label={item.label}
      title={`${item.label}${item.source === "AXISNotes" ? "" : ` (${item.source})`} — drag to reorder`}
      data-ribbon-kind="item"
      data-ribbon-folder={folder}
      onClick={() => item.run()}
      onContextMenu={(e) => openMenu(e, item.id)}
      {...focusProps(item.id)}
      {...drag(item.id)}
    >
      <item.Icon size={17} aria-hidden="true" />
    </button>
  );

  const folder = (e: Entry<"folder">) => {
    const { folder: f } = e;
    const name = f.name.trim() || "Folder";
    const style = f.color ? ({ "--folder-color": f.color } as React.CSSProperties) : undefined;
    return (
      <div
        key={e.id}
        role="group"
        aria-label={`${name} folder`}
        className="ribbon-folder"
        data-ribbon-kind="folder"
        data-open={f.open ? "" : undefined}
        style={style}
        {...drag(e.id)}
      >
        <button
          className="ribbon-button ribbon-folder-head"
          data-ribbon-head=""
          aria-label={name}
          aria-expanded={f.open}
          title={`${name} — click to ${f.open ? "close" : "open"}, drag to move`}
          onClick={() => r.updateFolder(e.id, { open: !f.open })}
          onContextMenu={(ev) => openMenu(ev, e.id)}
          {...focusProps(e.id)}
        >
          {f.open ? (
            <Folder size={17} aria-hidden="true" className="ribbon-folder-icon" />
          ) : (
            <span className="ribbon-folder-grid" aria-hidden="true">
              {e.items.slice(0, 4).map((i) => (
                <i.Icon key={i.id} size={10} />
              ))}
            </span>
          )}
        </button>
        {f.open && <div className="ribbon-folder-items">{e.items.map((i) => button(i, e.id))}</div>}
      </div>
    );
  };

  return (
    <nav
      className="ribbon"
      aria-label="Ribbon"
      {...zoomProps}
      onContextMenu={(e) => {
        // Not from the menu, which React events reach through the portal.
        if (e.currentTarget.contains(e.target as Node)) openMenu(e, null);
      }}
    >
      <div ref={toolbar} role="toolbar" aria-orientation="vertical" aria-label="Ribbon buttons">
        {shown.map((e) =>
          e.kind === "item" ? (
            button(e.item)
          ) : e.kind === "folder" ? (
            folder(e)
          ) : (
            <div
              key={e.id}
              role="separator"
              className="ribbon-divider"
              data-ribbon-kind="divider"
              onContextMenu={(ev) => openMenu(ev, e.id)}
              {...drag(e.id)}
            />
          ),
        )}
      </div>
      {/* In the page itself, not the ribbon: the ribbon's own zoom would scale and move them. */}
      {createPortal(
        <>
          {menu && (
            <ContextMenu x={menu.x} y={menu.y} label="Ribbon" menuRef={menuRef} close={closeMenu}>
              <RibbonMenuItems id={menu.id} shown={shown} actions={r} rename={setRenaming} />
            </ContextMenu>
          )}
          {renaming && (
            <RenameFolder
              anchor={refs.current.get(renaming) ?? null}
              name={folderName(r.entries, renaming)}
              onDone={(name) => {
                if (name !== null && name.trim() !== "")
                  r.updateFolder(renaming, { name: name.trim() });
                setRenaming(null);
                refs.current.get(renaming)?.focus();
              }}
            />
          )}
        </>,
        document.body,
      )}
    </nav>
  );
}

function folderName(entries: readonly RibbonEntry[], id: string): string {
  const e = entries.find((x) => x.id === id);
  return e?.kind === "folder" ? e.folder.name : "";
}

/** A box beside the folder for its new name: Enter saves, Escape cancels. */
function RenameFolder({
  anchor,
  name,
  onDone,
}: {
  anchor: HTMLElement | null;
  name: string;
  onDone(name: string | null): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  useLayoutEffect(() => {
    const el = input.current;
    const box = anchor?.getBoundingClientRect();
    if (el && box) {
      el.style.left = `${box.right + 6}px`;
      el.style.top = `${box.top}px`;
    }
    el?.select();
  }, [anchor]);
  return (
    <input
      ref={input}
      className="ribbon-rename"
      aria-label="Folder name"
      defaultValue={name}
      maxLength={100}
      autoFocus
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
