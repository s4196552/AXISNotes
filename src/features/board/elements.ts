import {
  CalendarDays,
  ChevronsUpDown,
  Frame,
  type LucideIcon,
  Minus,
  Plus,
  SlidersHorizontal,
  Star,
  StickyNote,
  LoaderCircle,
  Timer,
  ToggleLeft,
} from "lucide-react";
import { type BoardItem, newId, type Pos } from "../../lib/board";
import { type ControlType, newControl } from "../../lib/boardControls";

// What can be put on a freeform besides text, buttons, images and tables (T-359).

export type ElementId = "sticky" | "section" | "line" | ControlType;

export interface ElementKind {
  id: ElementId;
  label: string;
  icon: LucideIcon;
  description: string;
}

export const LAYOUT_ELEMENTS: ElementKind[] = [
  { id: "sticky", label: "Sticky note", icon: StickyNote, description: "A coloured card of text" },
  {
    id: "section",
    label: "Section",
    icon: Frame,
    description: "A titled frame that moves with what is in it",
  },
  { id: "line", label: "Divider", icon: Minus, description: "A line across or down" },
];

export const CONTROL_ELEMENTS: ElementKind[] = [
  { id: "switch", label: "Switch", icon: ToggleLeft, description: "On or off" },
  {
    id: "slider",
    label: "Slider",
    icon: SlidersHorizontal,
    description: "Drag to a number between two limits",
  },
  {
    id: "progress",
    label: "Progress bar",
    icon: LoaderCircle,
    description: "Fills up as checkboxes are ticked",
  },
  {
    id: "choice",
    label: "Dropdown",
    icon: ChevronsUpDown,
    description: "Pick one of your options, such as a status",
  },
  { id: "rating", label: "Rating", icon: Star, description: "Up to ten stars" },
  { id: "counter", label: "Counter", icon: Plus, description: "Count up and down" },
  { id: "date", label: "Date", icon: CalendarDays, description: "Pick a day from a calendar" },
  { id: "timer", label: "Timer", icon: Timer, description: "Counts down, then rings" },
];

export const ELEMENTS: readonly ElementKind[] = [...LAYOUT_ELEMENTS, ...CONTROL_ELEMENTS];
export const elementLabel = (id: ElementId) => ELEMENTS.find((e) => e.id === id)!.label;

/** A new one's size in cells. */
export function elementSize(id: ElementId): { w: number; h: number } {
  if (id === "sticky") return { w: 6, h: 5 };
  if (id === "section") return { w: 14, h: 9 };
  return { w: id === "line" ? 10 : 8, h: 1 };
}

export function newElement(id: ElementId, at: Pos): BoardItem {
  const base = { id: newId(), ...at, ...elementSize(id) };
  switch (id) {
    case "sticky":
      return { ...base, kind: "sticky", text: "", color: "yellow" };
    case "section":
      return { ...base, kind: "section", label: "Section", color: "gray" };
    case "line":
      return { ...base, kind: "line", color: "gray", dashed: false };
    default:
      return newControl(id, base);
  }
}
