import type { EditorView } from "@codemirror/view";

// The editor currently showing a note, so commands (templates, palette) can edit it. With
// split panes, it's the focused pane's.

const listeners = new Set<() => void>();
export const onActiveEditorChange = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function activeEditorChanged(view?: EditorView) {
  if (!view || current?.view === view) for (const listener of listeners) listener();
}

let current: { view: EditorView; path: string } | null = null;

export function setActiveEditor(view: EditorView | null, path?: string) {
  current = view && path ? { view, path } : null;
  activeEditorChanged();
}

/** Forget `view` if it's the active editor (another pane's may be active by now). */
export function clearActiveEditor(view: EditorView | null) {
  if (current && (!view || current.view === view)) {
    current = null;
    activeEditorChanged();
  }
}

export function getActiveEditor() {
  return current;
}

// ---- A freeform's cell being edited (T-356) ----

// Not the active editor: that one is a whole note, and commands read and write it as its
// file. Only what inserts at the cursor (templates, diagrams, AI blocks) goes here too.
let cell: { view: EditorView; path: string } | null = null;

/** The cell being typed in; `path` is its freeform's. Returns a function that ends it. */
export function setCellEditor(view: EditorView, path: string): () => void {
  cell = { view, path };
  return () => {
    if (cell?.view === view) cell = null;
  };
}

export const getCellEditor = () => cell;

/** Asks a freeform to open the command menu in its selected cell. */
export const COMMAND_MENU_EVENT = "axisnotes:command-menu";

/** Where commands that insert at the cursor put things: the cell being edited, or the note. */
export const getInsertEditor = () => cell ?? current;

// ---- The same note open in two panes ----

type SavedListener = (path: string, from: EditorView) => void;
const savedListeners = new Set<SavedListener>();

/** An editor wrote `path`: the others showing it reload (or warn, if they have edits). */
export function noteSaved(path: string, from: EditorView) {
  for (const l of savedListeners) l(path, from);
}

export function onNoteSaved(listener: SavedListener) {
  savedListeners.add(listener);
  return () => void savedListeners.delete(listener);
}
