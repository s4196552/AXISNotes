import { MenuGroup, MenuItem } from "../filetree/ContextMenu";
import { CONTROL_ELEMENTS, type ElementId, LAYOUT_ELEMENTS } from "./elements";

/** The elements to add, as menu items. */
export function ElementItems({ onPick }: { onPick(id: ElementId): void }) {
  return (
    <>
      {[LAYOUT_ELEMENTS, CONTROL_ELEMENTS].map((group) => (
        <MenuGroup key={group[0]!.id}>
          {group.map((e) => (
            <MenuItem
              key={e.id}
              label={e.label}
              icon={e.icon}
              title={e.description}
              onClick={() => onPick(e.id)}
            />
          ))}
        </MenuGroup>
      ))}
    </>
  );
}
