import { useAppStore } from "../../app/store";
import { activeTab } from "../../app/tabs";
import { useConfig } from "../../app/config";
import { effectiveMode } from "../../app/appearance";
import { useTimer } from "../time/timer";
import {
  copyBlockLink,
  newBase,
  newBoard,
  newCanvas,
  newGrid,
  newNote,
  openAskAi,
  openDailyNote,
  openFixText,
  openHandwriting,
  openDiagram,
} from "./actions";
import { CONVERT_KINDS, convertOpenFile } from "../convert/convertFile";
import { useUi } from "./ui";
import { contextFold, pageFold } from "./contextFold";
import { effectiveShortcut, formatHotkey, matches, type Shortcut } from "./hotkeys";
import { useEditorPrefs } from "../editor/prefs";
import { COMMAND_MENU_EVENT, getCellEditor, getInsertEditor } from "../editor/activeEditor";
import { insertCode } from "../editor/code";
import { toggleMark } from "../editor/inlineMarks";
import { EditorView } from "@codemirror/view";
import { openCommandMenu } from "../editor/quickCommands";
import { tableCellCommand } from "../editor/tables";
import { openAiBlock } from "../ai/aiBlock";
import { useAgentSettings } from "../agent/agentSettings";
import { copyBuiltinsToVault, skillFromNote } from "../skills/skills";
import { isNotePath } from "../../lib/markdown";
import { OWN_ZOOM, zoomIn, zoomOut, zoomReset } from "../../app/zoom";
import { useUpdates } from "../updates/updates";
import { toggleLeftPanel, toggleRightPanel, toggleSidePanels } from "../../app/layout";
import { toggleZen } from "../../app/zen";

export interface Command {
  id: string;
  label: string;
  /** Display form of the shortcut, e.g. "Ctrl+P". */
  hint?: string;
  /** Matcher for the global shortcut (mod = Ctrl, or Cmd on macOS). */
  /** The default shortcut; users can remap it (see `shortcutOf`). */
  shortcut?: Shortcut;
  /** Don't take the shortcut when focus is inside elements matching this selector. */
  ignoreIn?: string;
  /** Take the shortcut only when focus is inside elements matching this selector. */
  onlyIn?: string;
  /** Hidden from the palette (and its shortcut does nothing) when this says no. */
  available?(target?: Element | null): boolean;
  repeat?: boolean;
  run(target?: Element | null): void;
}

const commands: Command[] = [];

/** Add commands (features register theirs at import time). Later ids replace earlier ones. */
export function registerCommands(list: Command[]) {
  for (const c of list) {
    const i = commands.findIndex((x) => x.id === c.id);
    if (i === -1) commands.push(c);
    else commands[i] = c;
  }
}

export function allCommands(): readonly Command[] {
  return commands;
}

export function hintFor(s: Shortcut): string {
  return formatHotkey(s);
}

/** The shortcut a command has now (the user's remapping, or its default). */
export function shortcutOf(c: Command): Shortcut | undefined {
  return effectiveShortcut(c.id, c.shortcut, useConfig.getState().config.hotkeys);
}

/** A command's shortcut as text ("Ctrl+/"), if it has one. */
export function shortcutLabel(id: string): string | undefined {
  const c = commands.find((x) => x.id === id);
  const s = c && shortcutOf(c);
  return s && hintFor(s);
}

/** The editor with focus (an embed or card too), else the note's editor. */
function targetEditor(): EditorView | undefined {
  const focused = document.activeElement?.closest(".cm-editor");
  return (
    (focused instanceof HTMLElement ? EditorView.findFromDOM(focused) : null) ??
    getInsertEditor()?.view
  );
}

const editorAvailable = () => targetEditor() !== undefined;

registerCommands([
  {
    id: "toggle-current-fold",
    label: "Expand or collapse current block or sidebar item",
    shortcut: { key: "q", mod: true },
    available: (target) => Boolean(contextFold(target)),
    repeat: false,
    run: (target) => contextFold(target)?.(),
  },
  {
    id: "toggle-page-folds",
    label: "Expand or collapse all blocks in current note",
    shortcut: { key: "q", mod: true, shift: true },
    available: (target) => Boolean(pageFold(target)),
    repeat: false,
    run: (target) => pageFold(target)?.(),
  },
  ...([false, true] as const).map((block): Command => ({
    id: block ? "insert-code-block" : "insert-inline-code",
    label: block ? "Insert code block" : "Insert inline code",
    // Ctrl+E for inline code, as in Notion.
    shortcut: block ? undefined : { key: "e", mod: true },
    onlyIn: ".cm-editor",
    available: editorAvailable,
    run: (target) => {
      // In a table cell: inline code wraps its selection; a code block can't go there.
      if (target?.closest(".cm-table-cell-input")) {
        if (!block) tableCellCommand(target, "`");
        return;
      }
      const view = targetEditor();
      if (view) insertCode(view, block);
    },
  })),
  ...(
    [
      ["format-bold", "Bold", "**", { key: "b", mod: true }],
      ["format-italic", "Italic", "*", { key: "i", mod: true }],
      ["format-strikethrough", "Strikethrough", "~~", { key: "s", mod: true, shift: true }],
    ] as const
  ).map(([id, label, mark, shortcut]): Command => ({
    id,
    label,
    shortcut,
    // Only in a note, so a grid keeps its own Ctrl+B.
    onlyIn: ".cm-editor",
    available: editorAvailable,
    run: (target) => {
      // Typing in a table cell: the style goes on the cell's text (T-263).
      if (tableCellCommand(target, mark)) return;
      const view = targetEditor();
      if (view) toggleMark(view, mark);
    },
  })),
  {
    id: "palette",
    label: "Open command palette",
    shortcut: { key: "p", mod: true },
    run: () => useUi.getState().open({ kind: "palette" }),
  },
  {
    id: "command-menu",
    label: "Command menu (at the cursor)",
    shortcut: { key: "/", mod: true },
    // Not while typing in a text field (search, settings, dialogs), except a table cell.
    ignoreIn: ":is(input, textarea, select):not(.cm-table-cell-input)",
    // In a note: the menu of things to insert. Elsewhere: the command palette.
    run: (target) => {
      if (tableCellCommand(target, "menu")) return;
      // On a freeform: the menu in the selected cell, which starts being edited.
      const board = target?.closest(".board-body");
      if (board && !getCellEditor()) {
        board.dispatchEvent(new Event(COMMAND_MENU_EVENT));
        return;
      }
      const active = getInsertEditor();
      if (active) openCommandMenu(active.view);
      else useUi.getState().open({ kind: "palette" });
    },
  },
  {
    id: "switcher",
    label: "Quick switcher: open a note",
    shortcut: { key: "o", mod: true },
    run: () => useUi.getState().open({ kind: "switcher" }),
  },
  {
    id: "new-note",
    label: "New note",
    shortcut: { key: "n", mod: true },
    run: () => void newNote(),
  },
  {
    id: "home",
    label: "Go to Home",
    shortcut: { key: "h", mod: true, shift: true },
    run: () => useAppStore.getState().openDashboard(""),
  },
  {
    id: "tasks",
    label: "Open tasks",
    shortcut: { key: "t", mod: true, shift: true },
    run: () => useAppStore.getState().setMainView("tasks"),
  },
  {
    id: "ask-ai",
    label: "Ask AI about this note",
    shortcut: { key: "j", mod: true },
    run: openAskAi,
  },
  {
    id: "suggest-note",
    label: "Suggest tags, title and links",
    run: () => {
      const path = useAppStore.getState().activePath;
      if (!path || !isNotePath(path)) {
        useAppStore.getState().notify("Open a note to get suggestions for it.");
        return;
      }
      useUi.getState().open({ kind: "suggest", path });
    },
  },
  {
    id: "ask-vault",
    label: "Ask your vault",
    shortcut: { key: "j", mod: true, shift: true },
    run: () => useUi.getState().open({ kind: "ask", vault: true }),
  },
  {
    id: "ai-block",
    label: "AI block at the cursor",
    run: () => {
      const active = getInsertEditor();
      if (!active) {
        useAppStore.getState().notify("Open a note to add an AI block.");
        return;
      }
      active.view.focus();
      openAiBlock(active.view);
    },
  },
  {
    id: "skills-copy",
    label: "Copy the built-in AI skills into the vault (Skills folder)",
    run: () =>
      void copyBuiltinsToVault().then(
        (n) =>
          useAppStore
            .getState()
            .notify(
              n
                ? `Added ${n} skill${n === 1 ? "" : "s"} to the Skills folder. Edit them like any note.`
                : "The Skills folder already has every built-in skill.",
            ),
        (e: unknown) => useAppStore.getState().notify(String((e as Error)?.message ?? e)),
      ),
  },
  {
    id: "skill-from-note",
    label: "Make an AI skill from this note",
    run: () => {
      const path = useAppStore.getState().activePath;
      if (!path || !isNotePath(path)) {
        useAppStore.getState().notify("Open a note to make a skill from it.");
        return;
      }
      void skillFromNote(path).then(
        (p) => {
          useAppStore.getState().openFile(p);
          useAppStore.getState().notify("Skill made. Run it from the command menu (Ctrl+/).");
        },
        (e: unknown) => useAppStore.getState().notify(String((e as Error)?.message ?? e)),
      );
    },
  },
  {
    id: "toggle-agent",
    label: "Show or hide the Agent",
    run: () => {
      const s = useAgentSettings.getState();
      s.update({ mode: s.mode === "off" ? "always" : "off" });
    },
  },
  {
    id: "fix-writing",
    label: "Fix grammar and clarity (AI)",
    shortcut: { key: "g", mod: true, shift: true },
    run: () => openFixText(),
  },
  {
    id: "edit-with-ai",
    label: "Edit with AI (your instruction)",
    run: () => openFixText("custom"),
  },
  { id: "handwriting", label: "Handwriting to text (pen)", run: openHandwriting },
  { id: "diagram", label: "Make a diagram (AI, or from notes)", run: openDiagram },
  {
    id: "getting-started",
    label: "Getting started with AXISNotes",
    run: () => useUi.getState().open({ kind: "getting-started" }),
  },
  {
    id: "import-obsidian",
    label: "Import notes (Notion, Obsidian, Evernote, Markdown)…",
    run: () => useUi.getState().open({ kind: "import" }),
  },
  { id: "time", label: "Time report", run: () => useAppStore.getState().setMainView("time") },
  {
    id: "comprehension-heatmap",
    label: "Open comprehension heatmap",
    run: () => useAppStore.getState().openHeatmap(null),
  },
  {
    id: "insert-comprehension-heatmap",
    label: "Insert comprehension heatmap in this note",
    run: () =>
      useAppStore.getState().activePath && useUi.getState().open({ kind: "heatmap-insert" }),
  },
  { id: "stop-timer", label: "Stop timer", run: () => void useTimer.getState().stop() },
  { id: "new-grid", label: "New grid (spreadsheet)", run: () => void newGrid() },
  { id: "new-canvas", label: "New canvas (whiteboard)", run: () => void newCanvas() },
  {
    id: "new-board",
    label: "New freeform (a board of text, buttons, images and tables)",
    run: () => void newBoard(),
  },
  ...CONVERT_KINDS.map(({ kind, label }) => ({
    id: `convert-${kind}`,
    label: `Convert this file to a ${label.toLowerCase()}`,
    run: () => convertOpenFile(kind),
  })),
  { id: "new-base", label: "New base (database view)", run: () => void newBase() },
  {
    id: "version-history",
    label: "Show version history",
    run: () => {
      const path = useAppStore.getState().activePath;
      if (path && /\.(md|axgrid|axcanvas|axboard)$/i.test(path))
        useUi.getState().open({ kind: "history", path });
      else
        useAppStore.getState().notify("Open a note, grid, canvas or freeform to see its history.");
    },
  },
  {
    id: "review-flashcards",
    label: "Review flashcards",
    run: () => useUi.getState().open({ kind: "review" }),
  },
  {
    id: "review-flashcards-note",
    label: "Review flashcards in this note",
    run: () => {
      const path = useAppStore.getState().activePath;
      if (path?.toLowerCase().endsWith(".md")) useUi.getState().open({ kind: "review", path });
      else useAppStore.getState().notify("Open a note tagged #flashcards to review its cards.");
    },
  },
  {
    id: "export-html",
    label: "Export note as HTML…",
    run: () => void import("../export/exportNote").then((m) => m.exportNoteHtml()),
  },
  {
    id: "print-note",
    label: "Print note or save as PDF…",
    run: () => void import("../export/exportNote").then((m) => m.printNote()),
  },
  {
    id: "quick-capture",
    label: "Quick capture",
    shortcut: { key: "n", mod: true, shift: true },
    run: () => useAppStore.getState().vault && useUi.getState().open({ kind: "capture" }),
  },
  {
    id: "daily",
    label: "Open today's daily note",
    shortcut: { key: "d", mod: true, shift: true },
    run: () => void openDailyNote(),
  },
  {
    id: "search",
    label: "Search in vault",
    shortcut: { key: "f", mod: true, shift: true },
    run: () => useAppStore.getState().setLeftPanel("search"),
  },
  {
    id: "graph",
    label: "Open graph view",
    shortcut: { key: "g", mod: true },
    run: () => useAppStore.getState().setMainView("graph"),
  },
  {
    id: "show-files",
    label: "Show files",
    run: () => useAppStore.getState().setLeftPanel("files"),
  },
  { id: "show-tags", label: "Show tags", run: () => useAppStore.getState().setLeftPanel("tags") },
  {
    id: "insert-template",
    label: "Insert template",
    shortcut: { key: "t", mod: true, alt: true },
    run: () => useUi.getState().open({ kind: "templates", mode: "insert" }),
  },
  {
    id: "new-from-template",
    label: "New note from template",
    run: () => useUi.getState().open({ kind: "templates", mode: "new" }),
  },
  { id: "close-note", label: "Close note", run: () => useAppStore.getState().openFile(null) },
  // ---- Tabs ----
  {
    id: "new-tab",
    label: "New tab",
    shortcut: { key: "t", mod: true },
    run: () => useAppStore.getState().newTab(),
  },
  {
    id: "close-tab",
    label: "Close tab",
    shortcut: { key: "w", mod: true },
    run: () => {
      const store = useAppStore.getState();
      if (activeTab(store.tabs).pinned) store.notify("This tab is pinned. Unpin it to close it.");
      else store.closeTab();
    },
  },
  {
    id: "next-tab",
    label: "Next tab",
    shortcut: { key: "Tab", mod: true },
    run: () => useAppStore.getState().cycleTab(1),
  },
  {
    id: "previous-tab",
    label: "Previous tab",
    shortcut: { key: "Tab", mod: true, shift: true },
    run: () => useAppStore.getState().cycleTab(-1),
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
    id: `go-to-tab-${n}`,
    label: `Go to tab ${n}`,
    shortcut: { key: String(n), mod: true },
    run: () => useAppStore.getState().goToTab(n - 1),
  })),
  {
    id: "last-tab",
    label: "Go to last tab",
    shortcut: { key: "9", mod: true },
    run: () => useAppStore.getState().goToTab(-1),
  },
  {
    id: "go-back",
    label: "Go back",
    shortcut: { key: "ArrowLeft", mod: true, alt: true },
    run: () => useAppStore.getState().goBack(),
  },
  {
    id: "go-forward",
    label: "Go forward",
    shortcut: { key: "ArrowRight", mod: true, alt: true },
    run: () => useAppStore.getState().goForward(),
  },
  // Obsidian's Ctrl+Shift+T is "Open tasks" here, so this one has no default.
  {
    id: "reopen-closed-tab",
    label: "Reopen closed tab",
    run: () => useAppStore.getState().reopenClosedTab(),
  },
  { id: "pin-tab", label: "Pin/unpin tab", run: () => useAppStore.getState().togglePinTab() },
  // Split panes, like Obsidian's (tabs can also be dragged onto a pane's edge).
  { id: "split-right", label: "Split right", run: () => useAppStore.getState().splitPane("right") },
  { id: "split-down", label: "Split down", run: () => useAppStore.getState().splitPane("bottom") },
  { id: "close-pane", label: "Close pane", run: () => useAppStore.getState().closePane() },
  {
    id: "close-other-tabs",
    label: "Close other tabs",
    run: () => useAppStore.getState().closeOtherTabs(),
  },
  {
    id: "group-tabs",
    label: "Add selected tabs to a new group",
    run: () => void useAppStore.getState().groupTabs(),
  },
  {
    id: "ungroup-tabs",
    label: "Remove selected tabs from their group",
    run: () => useAppStore.getState().removeTabsFromGroup(),
  },
  {
    id: "copy-block-link",
    label: "Copy link to block",
    shortcut: { key: "b", mod: true, shift: true },
    run: () => void copyBlockLink(false),
  },
  {
    id: "copy-block-embed",
    label: "Copy embed of block",
    run: () => void copyBlockLink(true),
  },
  {
    id: "outline-view",
    label: "Toggle outline view",
    run: () => useEditorPrefs.getState().toggleOutlineView(),
  },
  {
    id: "settings",
    label: "Open settings",
    shortcut: { key: ",", mod: true },
    run: () => useUi.getState().open({ kind: "settings" }),
  },
  {
    id: "check-updates",
    label: "Check for updates",
    run: () => {
      useUi.getState().open({ kind: "settings", section: "updates" });
      void useUpdates.getState().check();
    },
  },
  {
    id: "backups",
    label: "Back up or restore this vault",
    run: () => useUi.getState().open({ kind: "settings", section: "backups" }),
  },
  {
    id: "zoom-in",
    label: "Zoom in",
    shortcut: { key: "=", mod: true },
    ignoreIn: OWN_ZOOM,
    run: zoomIn,
  },
  {
    id: "zoom-out",
    label: "Zoom out",
    shortcut: { key: "-", mod: true },
    ignoreIn: OWN_ZOOM,
    run: zoomOut,
  },
  {
    id: "zoom-reset",
    label: "Reset zoom",
    shortcut: { key: "0", mod: true },
    ignoreIn: OWN_ZOOM,
    run: zoomReset,
  },
  {
    id: "toggle-side-panels",
    label: "Hide/show side panels",
    shortcut: { key: "\\", mod: true },
    run: toggleSidePanels,
  },
  {
    id: "zen-mode",
    label: "Zen mode (full screen, panels on the window's edges)",
    shortcut: { key: "F11" },
    run: toggleZen,
  },
  { id: "toggle-left-panel", label: "Hide/show left panel", run: toggleLeftPanel },
  { id: "toggle-right-panel", label: "Hide/show right panel", run: toggleRightPanel },
  {
    id: "toggle-theme",
    label: "Toggle light/dark theme",
    run: () =>
      void useConfig.getState().update((c) => ({
        ...c,
        theme: effectiveMode(c.theme) === "dark" ? "light" : "dark",
      })),
  },
]);

/** Find the command bound to a keyboard event, if any. */
export function commandForEvent(e: KeyboardEvent): Command | undefined {
  return commands.find((c) => {
    const s = shortcutOf(c);
    if (s === undefined || !matches(s, e)) return false;
    if (c.available && !c.available(e.target instanceof Element ? e.target : undefined))
      return false;
    if (c.onlyIn && !(e.target instanceof Element && e.target.closest(c.onlyIn))) return false;
    return !(c.ignoreIn && e.target instanceof Element && e.target.closest(c.ignoreIn));
  });
}
