import { createLucideIcon, type LucideIcon } from "lucide-react";
import { docKind } from "../../lib/fileKinds";

// AXISNotes' own icons for the files it makes (T-352): notes, grids, boards and drawings
// (canvases). One family: a line shape with one solid part, each with its own outline
// (a tall page, a wide table, a square board, a loose pen) so they can be told apart at
// 12 px. They are Lucide icons, so size, colour and line weight work as everywhere else.

const SOLID = { fill: "currentColor" } as const;
/** Solid without the outline's stroke, so it keeps its size at every line weight. */
const TILE = { fill: "currentColor", stroke: "none" } as const;

/** A note: a page of writing with its corner turned up. */
export const NoteIcon = createLucideIcon("axis-file-note", [
  ["path", { d: "M14 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10Z", key: "page" }],
  ["path", { d: "M14 21v-6h6Z", ...SOLID, key: "corner" }],
  ["path", { d: "M8 8h8M8 12h4", key: "lines" }],
]);

/** The note's page with a plus where its corner was. */
export const NewNoteIcon = createLucideIcon("axis-file-note-new", [
  ["path", { d: "M11 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6", key: "page" }],
  ["path", { d: "M8 8h8M8 12h4", key: "lines" }],
  ["path", { d: "M18 15v6M15 18h6", key: "plus" }],
]);

/** A grid: a table with a solid header row. */
export const GridIcon = createLucideIcon("axis-file-grid", [
  ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "2", key: "frame" }],
  ["path", { d: "M3 14.5h18M10 9v11", key: "lines" }],
  ["path", { d: "M5 4h14a2 2 0 0 1 2 2v3H3V6a2 2 0 0 1 2-2Z", ...SOLID, key: "header" }],
]);

/** A board: an image and a button placed freely on it. */
export const BoardIcon = createLucideIcon("axis-file-board", [
  ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2", key: "frame" }],
  ["rect", { x: "6.5", y: "6.5", width: "6", height: "6", rx: "1", ...TILE, key: "image" }],
  ["rect", { x: "10.5", y: "14.5", width: "7", height: "3", rx: "1.5", ...TILE, key: "button" }],
]);

/** A drawing (canvas): a pen and the loop it has just drawn. */
export const DrawingIcon = createLucideIcon("axis-file-drawing", [
  ["path", { d: "m9 15 1-4 8-8a2 2 0 0 1 3 3l-8 8Z", ...SOLID, key: "pen" }],
  ["path", { d: "M9 15c-4 0-6 1-6 3s3 3 6 3h7c3 0 5-1 5-2.5S19.5 16 17.5 16", key: "stroke" }],
]);

/** The icon for each kind of file AXISNotes makes. */
export const FILE_ICONS = {
  markdown: NoteIcon,
  grid: GridIcon,
  board: BoardIcon,
  canvas: DrawingIcon,
} as const;

/** The icon of a note, grid, board or drawing, or null for any other file. */
export function fileIcon(path: string): LucideIcon | null {
  const kind = docKind(path);
  return kind && kind in FILE_ICONS ? FILE_ICONS[kind as keyof typeof FILE_ICONS] : null;
}
