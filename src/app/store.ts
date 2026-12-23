import { create } from "zustand";
import { backend, isBackendError, type NoteRef, type VaultEntry, type VaultInfo } from "../ipc";
import { parseWikilinkInner } from "../lib/markdown";
import { docKind } from "../lib/fileKinds";
import { resolveMedia } from "../lib/attachments";
import { useConfig } from "./config";
import { noteWindowPath } from "./windows";
import { markNewVault, rememberVault } from "./recentVaults";
import { showPanel } from "./sidebarLayout";
import * as T from "./tabs";
import type { GroupColor, TabsState, View } from "./tabs";
import * as P from "./panes";
import type { DropZone, Workspace } from "./panes";

/** Where to put the cursor after opening a note. */
export interface OpenTarget {
  heading?: string;
  block?: string;
  /** 1-based line. */
  line?: number;
}

/** A jump target bound to the note it was requested for. */
export type PendingTarget = OpenTarget & { path: string };

export type LeftPanel = "files" | "search" | "tags" | "hub";
export type MainView = View;

/** How to open a note. */
export interface OpenOptions {
  /** In a new tab instead of the active one. */
  newTab?: boolean;
}

export interface AppState {
  vault: VaultInfo | null;
  tree: VaultEntry | null;
  /** All notes (for link autocomplete, quick switcher, resolution hints). */
  notes: NoteRef[];
  /**
   * Bumped when the vault's structure may have changed: a note's links, tags, headings,
   * title, aliases, tasks or properties, or notes appearing, going or changing outside
   * the app. Panels built from the index (graph, backlinks, tags, search, tasks, ...)
   * re-query on it. Typing plain text doesn't bump it (T-279).
   */
  structureVersion: number;
  /**
   * Per path, bumped each time the app saves that file. Views showing one note's text
   * (an outline, a canvas card) re-read on their note's entry and on `structureVersion`;
   * see `useContentVersion`.
   */
  contentVersions: Record<string, number>;
  /**
   * The focused pane's tabs (see tabs.ts). `activePath` and `mainView` mirror its active
   * tab. Every tab action works on these.
   */
  tabs: TabsState;
  /**
   * Split panes (see panes.ts). The focused pane's entry in `panes.tabs` can be stale:
   * `tabs` is the one to use (see `tabsOf`).
   */
  panes: Workspace;
  /** Vault-relative path of the note open in the editor. */
  activePath: string | null;
  /** Consumed by the editor for `path` after it loads. */
  pendingTarget: PendingTarget | null;
  leftPanel: LeftPanel;
  mainView: MainView;
  searchQuery: string;
  /** Last user-facing error, shown in the status bar. */
  error: string | null;
  /** Short-lived confirmation shown in the status bar. */
  notice: string | null;
  /** Set while a newly opened vault's index is being caught up. */
  indexing: { done: number; total: number } | null;

  openVault(path: string): Promise<void>;
  /** `files`: notes to start the vault with (path → content). */
  createVault(parentDir: string, name: string, files?: Record<string, string>): Promise<void>;
  /** Re-list files and notes, and bump `structureVersion`. */
  refreshTree(): Promise<void>;
  /** Bump `structureVersion` and re-list notes (after the app's own changes). */
  bumpIndex(): void;
  /**
   * The app saved `path` (with `writeFile`'s `structureChanged`): bumps its content
   * version, and the structure only when that changed.
   */
  noteWritten(path: string, structureChanged: boolean): void;
  openFile(path: string | null, target?: OpenTarget, opts?: OpenOptions): void;
  /** Show a folder's dashboard ("" = the vault's Home). */
  openDashboard(folder: string, opts?: OpenOptions): void;
  /** Show the comprehension heatmap view, at a topic (its id) or the first one. */
  openHeatmap(topic: string | null, opts?: OpenOptions): void;
  /**
   * Home as the start page: its tab if one is open, else the active tab if it's empty, else
   * a new tab before the others. Never replaces a tab that shows something.
   */
  openHomeOnStartup(): void;
  newTab(): void;
  /** Close a tab (default: the active one). */
  closeTab(id?: string): void;
  closeOtherTabs(id?: string): void;
  closeTabsToRight(id?: string): void;
  activateTab(id: string): void;
  /** Next (+1) or previous (-1) tab, wrapping around. */
  cycleTab(delta: number): void;
  /** The tab at a 0-based position; -1 is the last tab. */
  goToTab(index: number): void;
  goBack(): void;
  goForward(): void;
  /** Several places back (negative) or forward (positive) in the active tab's history. */
  goHistory(steps: number): void;
  /** Move a tab; `group` puts it in that group (null: none), else it keeps its own. */
  moveTab(id: string, to: number, group?: string | null): void;
  togglePinTab(id?: string): void;
  reopenClosedTab(): void;
  /** Ctrl+click ("toggle") or Shift+click ("range") a tab. */
  selectTab(id: string, mode: "toggle" | "range"): void;
  clearTabSelection(): void;
  /** Put tabs (default: the selected ones) in a new group; returns its id. */
  groupTabs(ids?: string[]): string | null;
  addTabsToGroup(ids: string[], groupId: string): void;
  /** Take tabs (default: the selected ones) out of their groups. */
  removeTabsFromGroup(ids?: string[]): void;
  ungroupTabs(groupId: string): void;
  closeTabGroup(groupId: string): void;
  updateTabGroup(groupId: string, patch: { name?: string; color?: GroupColor }): void;
  /** Collapse or expand a group. */
  toggleTabGroup(groupId: string): void;
  newTabInGroup(groupId: string): void;
  moveTabGroup(groupId: string, to: number): void;
  /** Make a pane the one tab actions, links and the file tree open into. */
  focusPane(id: string): void;
  /** Move a tab from one pane's tab row into another's, at `index`. */
  moveTabToPane(
    tabId: string,
    from: string,
    to: string,
    index: number,
    group?: string | null,
  ): void;
  /** Drop a tab on a pane: its middle moves the tab in; an edge splits the pane there. */
  dropTabOnPane(tabId: string, from: string, target: string, zone: DropZone): void;
  /** "Split right" / "Split down": the pane's active tab again in a new pane beside it. */
  splitPane(zone: Exclude<DropZone, "center">, pane?: string): void;
  closePane(id?: string): void;
  resizeSplit(splitId: string, sizes: number[]): void;
  clearPendingTarget(): void;
  /**
   * Follow a wikilink written in note `from` (inner text like `Note#Heading|alias`).
   * Missing notes are created (at the vault root, or at the given path).
   */
  openLink(inner: string, from: string, opts?: OpenOptions): Promise<void>;
  /** Show the search panel with `query`. */
  search(query: string): void;
  setLeftPanel(panel: LeftPanel): void;
  setMainView(view: MainView): void;
  setSearchQuery(query: string): void;
  /** Call after a rename/move so the open note follows its file. */
  onEntryRenamed(from: string, to: string): void;
  /** Call after a trash so an open note inside it is closed. */
  onEntryRemoved(path: string): void;
  setError(message: string | null): void;
  /** Show a confirmation in the status bar for a few seconds. */
  notify(message: string): void;
}

let noticeTimer: ReturnType<typeof setTimeout> | null = null;

function describe(e: unknown): string {
  return isBackendError(e) ? e.message : String(e);
}

const isSameOrInside = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");

/**
 * State for a new set of tabs: the tabs plus the active tab mirrored for older callers. A
 * dashboard's path is a folder, not a note, so no note is active while one shows.
 */
function withTabs(tabs: TabsState) {
  const tab = T.activeTab(tabs);
  // A dashboard's or heatmap's path is its folder or topic, not an open note.
  const noNote = tab.view === "dashboard" || tab.view === "heatmap";
  return { tabs, activePath: noNote ? null : tab.path, mainView: tab.view };
}

/** The workspace with the focused pane's live tabs in it. */
export function workspaceOf(s: Pick<AppState, "tabs" | "panes">): Workspace {
  return { ...s.panes, tabs: { ...s.panes.tabs, [s.panes.focused]: s.tabs } };
}

/** Pane `id`'s tabs (the live ones for the focused pane). */
export function tabsOf(s: Pick<AppState, "tabs" | "panes">, id: string): TabsState | undefined {
  return id === s.panes.focused ? s.tabs : s.panes.tabs[id];
}

/** State for a new workspace: it, plus its focused pane's tabs. */
function withPanes(w: Workspace) {
  return { panes: w, ...withTabs(w.tabs[w.focused]!) };
}

/** Every file and folder path in the tree ("" being the vault itself). */
function pathsIn(tree: VaultEntry): Set<string> {
  const out = new Set<string>([""]);
  const walk = (e: VaultEntry) => {
    out.add(e.path);
    e.children?.forEach(walk);
  };
  walk(tree);
  return out;
}

const HOME = { path: "", view: "dashboard" } as const satisfies T.Loc;

/**
 * Call after closing tabs. When the close left only a fresh empty tab to show (the last tab
 * went), Home takes its place if the vault is set to (Settings → Home & daily notes).
 */
function homeIfLastClosed(before: TabsState) {
  const { tabs, panes, openDashboard, closePane } = useAppStore.getState();
  if (!P.emptied(before, tabs)) return;
  // In a split, a pane whose last tab closed goes, like Obsidian's.
  if (P.paneCount(panes) > 1) closePane(panes.focused);
  else if (useConfig.getState().config.home.onLastTabClose) openDashboard(HOME.path);
}

/**
 * Apply `f` to every pane's tabs, closing the panes it leaves without tabs, other than the
 * focused one (homeIfLastClosed sees to that).
 */
function everyPane(s: AppState, f: (tabs: TabsState) => TabsState): Workspace | null {
  const before = workspaceOf(s);
  let w = P.mapTabs(before, f);
  for (const id of P.paneIds(w.root)) {
    if (id !== w.focused && P.emptied(before.tabs[id]!, w.tabs[id]!)) w = P.closePane(w, id);
  }
  return w === before ? null : w;
}

/** Set after restoring a vault's tabs: drop tabs for missing files once the tree is in. */
let pruneRestoredTabs = false;

const initialPanes = P.singlePane();

/** Whether two note lists say the same thing (so the old array can be kept). */
export function sameNotes(a: readonly NoteRef[], b: readonly NoteRef[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i]!;
    return (
      x.path === y.path &&
      x.name === y.name &&
      x.title === y.title &&
      x.aiAccess === y.aiAccess &&
      x.aliases.length === y.aliases.length &&
      x.aliases.every((alias, j) => alias === y.aliases[j])
    );
  });
}

export const useAppStore = create<AppState>((set, get) => ({
  vault: null,
  tree: null,
  notes: [],
  structureVersion: 0,
  contentVersions: {},
  tabs: initialPanes.tabs[initialPanes.focused]!,
  panes: initialPanes,
  activePath: null,
  pendingTarget: null,
  leftPanel: "files",
  mainView: "note",
  searchQuery: "",
  error: null,
  notice: null,
  indexing: null,

  async openVault(path) {
    try {
      // A settings change still waiting is saved to the vault it belongs to (T-278).
      await useConfig.getState().flush();
      const vault = await backend.openVault(path);
      rememberVault(vault);
      set({ vault, activePath: null, error: null });
      await get().refreshTree();
    } catch (e) {
      set({ error: describe(e) });
    }
  },

  async createVault(parentDir, name, files = {}) {
    try {
      await useConfig.getState().flush();
      const vault = await backend.createVault(parentDir, name);
      for (const [path, content] of Object.entries(files)) {
        const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
        if (dir) await backend.createDir(dir).catch(() => {});
        await backend.createFile(path, content);
      }
      rememberVault(vault);
      markNewVault(vault.root);
      set({ vault, activePath: null, error: null });
      await get().refreshTree();
    } catch (e) {
      set({ error: describe(e) });
    }
  },

  async refreshTree() {
    try {
      const [tree, notes] = await Promise.all([backend.listTree(), backend.listNotes()]);
      set((s) => ({
        tree,
        notes: sameNotes(s.notes, notes) ? s.notes : notes,
        structureVersion: s.structureVersion + 1,
      }));
      if (pruneRestoredTabs) {
        pruneRestoredTabs = false;
        const paths = pathsIn(tree);
        const before = get().tabs;
        const w = everyPane(get(), (t) => T.dropPaths(t, (p) => paths.has(p)));
        if (w) {
          set(withPanes(w));
          homeIfLastClosed(before);
        }
      }
    } catch (e) {
      set({ error: describe(e) });
    }
  },

  bumpIndex() {
    set((s) => ({ structureVersion: s.structureVersion + 1 }));
    backend.listNotes().then(
      // Only a list that differs replaces `notes`: every editor restyles its links on it.
      (notes) => set((s) => (sameNotes(s.notes, notes) ? {} : { notes })),
      () => {},
    );
  },

  noteWritten(path, structureChanged) {
    set((s) => ({
      contentVersions: { ...s.contentVersions, [path]: (s.contentVersions[path] ?? 0) + 1 },
    }));
    if (structureChanged) get().bumpIndex();
  },

  openFile(path, target, opts) {
    set({
      ...withTabs(T.navigate(get().tabs, { path, view: "note" }, opts)),
      pendingTarget: path && target && Object.keys(target).length ? { ...target, path } : null,
    });
  },

  openHeatmap(topic, opts) {
    set({
      ...withTabs(T.navigate(get().tabs, { path: topic, view: "heatmap" }, opts)),
      pendingTarget: null,
    });
  },

  openDashboard(folder, opts) {
    set({
      ...withTabs(T.navigate(get().tabs, { path: folder, view: "dashboard" }, opts)),
      pendingTarget: null,
    });
  },

  openHomeOnStartup() {
    const tabs = get().tabs;
    const home = tabs.list.find((t) => t.view === HOME.view && t.path === HOME.path);
    if (home) set({ ...withTabs(T.activate(tabs, home.id)), pendingTarget: null });
    else if (T.isEmpty(T.activeTab(tabs))) get().openDashboard(HOME.path);
    else {
      const tab = T.makeTab(HOME);
      const list = [tab, ...tabs.list];
      set({ ...withTabs({ ...tabs, list, active: tab.id, selected: [] }), pendingTarget: null });
    }
  },

  newTab: () => set({ ...withTabs(T.newTab(get().tabs)), pendingTarget: null }),
  closeTab(id) {
    const tabs = get().tabs;
    set({ ...withTabs(T.closeTab(tabs, id ?? tabs.active)), pendingTarget: null });
    homeIfLastClosed(tabs);
  },
  closeOtherTabs(id) {
    const tabs = get().tabs;
    set({ ...withTabs(T.closeOthers(tabs, id ?? tabs.active)), pendingTarget: null });
  },
  closeTabsToRight(id) {
    const tabs = get().tabs;
    set({ ...withTabs(T.closeToRight(tabs, id ?? tabs.active)), pendingTarget: null });
  },
  activateTab: (id) => set({ ...withTabs(T.activate(get().tabs, id)), pendingTarget: null }),
  cycleTab: (delta) => set({ ...withTabs(T.cycle(get().tabs, delta)), pendingTarget: null }),
  goToTab: (index) => set({ ...withTabs(T.goTo(get().tabs, index)), pendingTarget: null }),
  goBack: () => set({ ...withTabs(T.back(get().tabs)), pendingTarget: null }),
  goForward: () => set({ ...withTabs(T.forward(get().tabs)), pendingTarget: null }),
  goHistory: (steps) => set({ ...withTabs(T.go(get().tabs, steps)), pendingTarget: null }),
  moveTab: (id, to, group) => set(withTabs(T.moveTab(get().tabs, id, to, group))),
  togglePinTab(id) {
    const tabs = get().tabs;
    set(withTabs(T.togglePin(tabs, id ?? tabs.active)));
  },
  reopenClosedTab: () => set({ ...withTabs(T.reopenClosed(get().tabs)), pendingTarget: null }),
  selectTab: (id, mode) => set({ tabs: T.selectTab(get().tabs, id, mode) }),
  clearTabSelection: () => set({ tabs: T.clearSelection(get().tabs) }),
  groupTabs(ids) {
    const tabs = T.groupTabs(get().tabs, ids ?? T.selection(get().tabs));
    if (tabs === get().tabs) return null;
    set(withTabs(tabs));
    return tabs.groups.at(-1)!.id;
  },
  addTabsToGroup: (ids, groupId) => set(withTabs(T.addToGroup(get().tabs, ids, groupId))),
  removeTabsFromGroup(ids) {
    const tabs = get().tabs;
    set(withTabs(T.removeFromGroup(tabs, ids ?? T.selection(tabs))));
  },
  ungroupTabs: (groupId) => set(withTabs(T.ungroup(get().tabs, groupId))),
  closeTabGroup(groupId) {
    const tabs = get().tabs;
    set({ ...withTabs(T.closeGroup(tabs, groupId)), pendingTarget: null });
    homeIfLastClosed(tabs);
  },
  updateTabGroup: (groupId, patch) => set({ tabs: T.updateGroup(get().tabs, groupId, patch) }),
  toggleTabGroup: (groupId) =>
    set({ ...withTabs(T.toggleGroup(get().tabs, groupId)), pendingTarget: null }),
  newTabInGroup: (groupId) =>
    set({ ...withTabs(T.newTabInGroup(get().tabs, groupId)), pendingTarget: null }),
  moveTabGroup: (groupId, to) => set(withTabs(T.moveGroup(get().tabs, groupId, to))),

  focusPane(id) {
    const w = workspaceOf(get());
    if (w.focused === id || !w.tabs[id]) return;
    set({ ...withPanes(P.focusPane(w, id)), pendingTarget: null });
  },
  moveTabToPane: (tabId, from, to, index, group = null) =>
    set({
      ...withPanes(P.moveToPane(workspaceOf(get()), tabId, from, to, index, group)),
      pendingTarget: null,
    }),
  dropTabOnPane: (tabId, from, target, zone) =>
    set({
      ...withPanes(P.dropOnPane(workspaceOf(get()), tabId, from, target, zone)),
      pendingTarget: null,
    }),
  splitPane(zone, pane) {
    const w = workspaceOf(get());
    set({ ...withPanes(P.splitPane(w, pane ?? w.focused, zone)), pendingTarget: null });
  },
  closePane(id) {
    const w = workspaceOf(get());
    set({ ...withPanes(P.closePane(w, id ?? w.focused)), pendingTarget: null });
  },
  resizeSplit: (splitId, sizes) =>
    set({ panes: P.resizeSplit(workspaceOf(get()), splitId, sizes) }),

  clearPendingTarget() {
    set({ pendingTarget: null });
  },

  async openLink(inner, from, opts) {
    const link = parseWikilinkInner(inner);
    const target: OpenTarget = {};
    if (link.heading) target.heading = link.heading;
    if (link.block) target.block = link.block;
    try {
      let path = await backend.resolveLink(link.target, from);
      // The index knows notes; a PDF, image or other file is found in the tree, like an
      // embed's target. A missing one is reported, never created as `name.pdf.md`.
      const kind = docKind(link.target);
      if (!path && kind && kind !== "markdown") {
        path = resolveMedia(link.target, from, get().tree);
        if (!path && kind !== "grid" && kind !== "canvas" && kind !== "base") {
          set({ error: `Couldn't find ${link.target}` });
          return;
        }
      }
      if (!path) {
        const clean = link.target.replace(/^\/+/, "").replace(/\.md$/i, "");
        path = `${clean}.md`;
        await backend.createFile(path, "");
        await get().refreshTree();
      }
      get().openFile(path, target, opts);
    } catch (e) {
      set({ error: describe(e) });
    }
  },

  // Both bring the panel's sidebar back if it was hidden, so the result is visible. The
  // panel may have been moved to the right sidebar, or removed (it comes back; T-275).
  search(query) {
    set({ leftPanel: "search", searchQuery: query });
    showPanel("search");
  },

  setLeftPanel(panel) {
    set({ leftPanel: panel });
    showPanel(panel);
  },

  // Views live in tabs too: the graph replaces the note in the active tab, and showing
  // "note" again brings that tab's note back (a dashboard's folder is no note to go back to).
  setMainView(view) {
    const tab = T.activeTab(get().tabs);
    const path = tab.view === "dashboard" || tab.view === "heatmap" ? null : tab.path;
    set({ ...withTabs(T.navigate(get().tabs, { path, view })), pendingTarget: null });
  },

  setSearchQuery(query) {
    set({ searchQuery: query });
  },

  onEntryRenamed(from, to) {
    const { activePath: active, tabs } = get();
    // activePath can be set directly (older callers, tests), not through a tab: keep such
    // a path following too. Otherwise the active tab decides.
    const loose = active !== T.activeTab(tabs).path;
    set({
      ...withPanes(P.mapTabs(workspaceOf(get()), (t) => T.renamePath(t, from, to))),
      ...(loose && active && isSameOrInside(active, from)
        ? { activePath: to + active.slice(from.length) }
        : {}),
    });
  },

  onEntryRemoved(path) {
    const { activePath: active, tabs } = get();
    const loose = active !== T.activeTab(tabs).path;
    set({
      ...withPanes(everyPane(get(), (t) => T.removePath(t, path)) ?? workspaceOf(get())),
      ...(loose && active && isSameOrInside(active, path) ? { activePath: null } : {}),
    });
    homeIfLastClosed(tabs);
  },

  setError(message) {
    set({ error: message });
  },

  notify(message) {
    if (noticeTimer) clearTimeout(noticeTimer);
    set({ notice: message });
    // Long messages stay long enough to read.
    const ms = Math.min(12_000, 3000 + Math.max(0, message.length - 40) * 70);
    noticeTimer = setTimeout(() => set({ notice: null }), ms);
  },
}));

// ---- Tabs are kept per vault on this device ----

const TABS_KEY = "axisnotes.tabs:";
/** The split panes and each pane's tabs; TABS_KEY keeps the focused pane's, as before. */
const PANES_KEY = "axisnotes.panes:";

function loadPanes(root: string): Workspace {
  try {
    return (
      P.deserialize(localStorage.getItem(PANES_KEY + root)) ??
      P.singlePane(T.deserialize(localStorage.getItem(TABS_KEY + root)))
    );
  } catch {
    return P.singlePane();
  }
}

// A window opened on one note (T-287) starts with just that note and keeps its tabs to itself,
// so the main window's tabs come back as they were.
const ownTabs = noteWindowPath() !== null;

useAppStore.subscribe((s, prev) => {
  const root = s.vault?.root;
  if (root !== prev.vault?.root) {
    // Another vault (or none): its own tabs, checked against its files once they're listed.
    pruneRestoredTabs = root !== undefined && !ownTabs;
    useAppStore.setState({
      ...withPanes(root && !ownTabs ? loadPanes(root) : P.singlePane()),
      pendingTarget: null,
    });
  } else if (root && !ownTabs && (s.tabs !== prev.tabs || s.panes !== prev.panes)) {
    try {
      localStorage.setItem(TABS_KEY + root, T.serialize(s.tabs));
      localStorage.setItem(PANES_KEY + root, P.serialize(workspaceOf(s)));
    } catch {
      // Storage full or blocked: tabs just won't come back next time.
    }
  }
});

/**
 * Changes whenever `path`'s text may have changed: the app saved it, or the vault's
 * structure changed (which includes edits made outside the app). For views of one note.
 */
export function useContentVersion(path: string): string {
  return useAppStore((s) => `${s.structureVersion}:${s.contentVersions[path] ?? 0}`);
}
