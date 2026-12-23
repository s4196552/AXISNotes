import { useRef } from "react";
import { ArrowDown, ArrowUp, Folder, GripVertical, Minus, Ungroup } from "lucide-react";
import type { RibbonItem } from "../ribbon/registry";
import { useRibbon, useRibbonDrag } from "../ribbon/useRibbon";
import { Field, type SectionProps } from "./parts";

/**
 * Settings → Appearance → Ribbon: turn it on or off; show, hide and reorder its buttons,
 * folders and dividers (T-330).
 */
export function RibbonSettings({ config, set }: SectionProps) {
  const r = useRibbon();
  const list = useRef<HTMLUListElement>(null);
  const drag = useRibbonDrag(list, r);
  const setRibbon = (patch: Partial<typeof config.ribbon>) =>
    set((c) => ({ ...c, ribbon: { ...c.ribbon, ...patch } }));
  const top = r.entries.map((e) => e.id);

  /** Up and down arrows; in a folder, past its ends they take the button out. */
  const arrows = (id: string, label: string, level: string[], folder?: string) => {
    const i = level.indexOf(id);
    const step = (by: number) => {
      const to = level[i + by];
      if (to !== undefined) r.moveBeside(id, to, by > 0);
      else if (folder) r.moveBeside(id, folder, by > 0);
    };
    return (
      <>
        <button
          aria-label={`Move ${label} up`}
          disabled={i === 0 && !folder}
          onClick={() => step(-1)}
        >
          <ArrowUp size={14} aria-hidden="true" />
        </button>
        <button
          aria-label={`Move ${label} down`}
          disabled={i === level.length - 1 && !folder}
          onClick={() => step(1)}
        >
          <ArrowDown size={14} aria-hidden="true" />
        </button>
      </>
    );
  };

  const itemRow = (item: RibbonItem, level: string[], folder?: string) => (
    <li
      key={item.id}
      className="ribbon-settings-row"
      data-ribbon-kind="item"
      data-ribbon-folder={folder}
      {...drag(item.id)}
    >
      <GripVertical size={14} className="grip" aria-hidden="true" />
      <item.Icon size={16} aria-hidden="true" />
      <span className="ribbon-settings-label">
        {item.label}
        {item.source !== "AXISNotes" && (
          <span className="ribbon-settings-source"> · added by {item.source}</span>
        )}
      </span>
      <input
        type="checkbox"
        aria-label={`Show ${item.label}`}
        checked={!r.hidden.includes(item.id)}
        onChange={(e) => (e.target.checked ? r.show(item.id) : r.hide(item.id))}
      />
      {arrows(item.id, item.label, level, folder)}
    </li>
  );

  return (
    <>
      <Field
        label="Show the ribbon"
        hint="A column of buttons beside the left panel. While it's off, Home, Graph view, Tasks and Time report are back above the panel."
      >
        <input
          type="checkbox"
          aria-label="Show the ribbon"
          checked={config.ribbon.enabled}
          onChange={(e) => setRibbon({ enabled: e.target.checked })}
        />
      </Field>
      <div className="settings-field settings-field-wide">
        <div>
          <div className="settings-label" id="ribbon-buttons-label">
            Buttons
          </div>
          <div className="settings-hint muted">
            Drag to reorder (or use the arrows); untick to hide. Drop a button onto another to put
            both in a folder, or onto a folder to add it. Right-click the ribbon to add dividers,
            and to rename or colour folders. Plugins add their own buttons, shown while the plugin
            is on.
          </div>
        </div>
        <ul ref={list} className="ribbon-settings-list" aria-labelledby="ribbon-buttons-label">
          {r.entries.map((e) => {
            if (e.kind === "item") return itemRow(e.item, top);
            if (e.kind === "divider")
              return (
                <li
                  key={e.id}
                  className="ribbon-settings-row ribbon-settings-divider"
                  data-ribbon-kind="divider"
                  {...drag(e.id)}
                >
                  <GripVertical size={14} className="grip" aria-hidden="true" />
                  <Minus size={16} aria-hidden="true" />
                  <span className="ribbon-settings-label">Divider</span>
                  <button aria-label="Remove divider" onClick={() => r.removeDivider(e.id)}>
                    Remove
                  </button>
                  {arrows(e.id, "divider", top)}
                </li>
              );
            const ids = e.items.map((i) => i.id);
            return (
              <li
                key={e.id}
                className="ribbon-settings-folder"
                data-ribbon-kind="folder"
                data-open=""
                {...drag(e.id)}
              >
                <div className="ribbon-settings-row" data-ribbon-head="">
                  <GripVertical size={14} className="grip" aria-hidden="true" />
                  <Folder
                    size={16}
                    aria-hidden="true"
                    style={e.folder.color ? { color: e.folder.color } : undefined}
                  />
                  <input
                    className="ribbon-settings-label"
                    aria-label="Folder name"
                    value={e.folder.name}
                    maxLength={100}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onChange={(ev) => r.updateFolder(e.id, { name: ev.target.value })}
                  />
                  <button aria-label={`Ungroup ${e.folder.name}`} onClick={() => r.ungroup(e.id)}>
                    <Ungroup size={14} aria-hidden="true" />
                  </button>
                  {arrows(e.id, e.folder.name, top)}
                </div>
                <ul
                  className="ribbon-settings-list ribbon-settings-nested"
                  aria-label={e.folder.name}
                >
                  {e.items.map((i) => itemRow(i, ids, e.id))}
                </ul>
              </li>
            );
          })}
        </ul>
        <div className="ribbon-settings-actions">
          <button onClick={() => r.addDivider(null)}>Add divider</button>
          {(config.ribbon.order.length > 0 ||
            config.ribbon.hidden.length > 0 ||
            Object.keys(config.ribbon.folders).length > 0) && (
            <button onClick={() => setRibbon({ order: [], hidden: [], folders: {} })}>
              Reset buttons
            </button>
          )}
        </div>
      </div>
    </>
  );
}
