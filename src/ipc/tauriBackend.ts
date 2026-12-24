import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Menu, MenuItem } from "@tauri-apps/api/menu";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Effect, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { Image } from "@tauri-apps/api/image";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  NoteVersion,
  SemanticBuildReport,
  SemanticPassages,
  AgentMessage,
  AgentView,
  AiRunResult,
  Backend,
  Clipped,
  FilesDropped,
  ImportProgress,
  ImportReport,
  IndexProgress,
  VaultChange,
  VaultEntry,
  VaultInfo,
} from "./types";
import { IMAGE_EXTENSIONS } from "../lib/attachments";
import { FONT_EXTENSIONS } from "../lib/fonts";
import { onOtherWindows, tellOtherWindows } from "../app/windows";

/** Serves vault web pages to sandboxed frames: `SCHEME` in src-tauri/src/pages.rs. */
const PAGE_PROTOCOL = "axispage";

export const VAULT_CHANGED_EVENT = "vault://changed";
export const INDEX_PROGRESS_EVENT = "index://progress";
export const AI_DELTA_EVENT = "ai://delta";
export const CLIPPED_EVENT = "clipper://clipped";
/** src-tauri/src/capture.rs: the quick-capture shortcut was pressed. */
export const QUICK_CAPTURE_EVENT = "quick-capture";
export const FILES_DROPPED_EVENT = "attachments://dropped";
export const IMPORT_PROGRESS_EVENT = "import://progress";
export const BACKUP_CHANGED_EVENT = "backup://changed";
export const AGENT_WINDOW = "agent";
export const AGENT_VIEW_EVENT = "agent://view";
export const AGENT_MESSAGE_EVENT = "agent://message";

export function createTauriBackend(): Backend {
  // The open vault's root, for file URLs (kept in sync by open/create/current).
  let root: string | null = null;
  const track = async (p: Promise<VaultInfo | null>) => {
    const v = await p;
    root = v?.root ?? null;
    return v;
  };
  /** Another vault opened in this window: the backend now serves it to every window. */
  const opened = async (p: Promise<VaultInfo>) => {
    const v = await p;
    root = v.root;
    tellOtherWindows({ kind: "vault", root: v.root });
    return v;
  };
  /** The app's own changes, which the watcher doesn't report, for the other windows (T-287). */
  const announce = async <T>(p: Promise<T>, changes: (result: T) => VaultChange[]) => {
    const result = await p;
    tellOtherWindows({ kind: "changes", changes: changes(result) });
    return result;
  };
  return {
    async pickFolder() {
      const picked = await open({ directory: true, multiple: false });
      return typeof picked === "string" ? picked : null;
    },
    openVault: (path) => opened(invoke<VaultInfo>("open_vault", { path })),
    createVault: (parentDir, name) =>
      opened(invoke<VaultInfo>("create_vault", { parentDir, name })),
    currentVault: () => track(invoke<VaultInfo | null>("current_vault")),
    listTree: () => invoke("list_tree"),
    readFile: (path) => invoke("read_file", { path }),
    writeFile: (path, content, expectedModifiedMs, vaultRoot) =>
      announce(invoke("write_file", { path, content, expectedModifiedMs, vaultRoot }), () => [
        { kind: "modified", paths: [path] },
      ]),
    createFile: (path, content, vaultRoot) =>
      announce(invoke("create_file", { path, content, vaultRoot }), () => [
        { kind: "created", paths: [path] },
      ]),
    createDir: (path) =>
      announce(invoke("create_dir", { path }), () => [{ kind: "created", paths: [path] }]),
    async pickImage() {
      const picked = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: [...IMAGE_EXTENSIONS] }],
      });
      return typeof picked === "string" ? picked : null;
    },
    importImage: (source, folder) => invoke("import_image", { source, folder }),
    async pickFont() {
      const picked = await open({
        multiple: false,
        filters: [{ name: "Fonts", extensions: [...FONT_EXTENSIONS] }],
      });
      return typeof picked === "string" ? picked : null;
    },
    importFont: (source) => invoke("import_font", { source }),
    async pickSkill() {
      const picked = await open({
        multiple: false,
        title: "Pick a skill's SKILL.md",
        filters: [{ name: "Skill (SKILL.md)", extensions: ["md"] }],
      });
      return typeof picked === "string" ? picked : null;
    },
    importSkill: (source) => invoke("import_skill", { source }),
    async setWindowIcon(rgba, branded) {
      if (rgba.length !== 256 * 256 * 4) throw new Error("Invalid window icon size.");
      const image = await Image.new(rgba, 256, 256);
      try {
        await getCurrentWindow().setIcon(image);
        await invoke("set_taskbar_icon", { rgba, branded });
      } finally {
        await image.close();
      }
    },
    listPacks: () => invoke("list_packs"),
    async pickPackSource(from) {
      const picked = await open(
        from === "folder"
          ? { directory: true, multiple: false }
          : { multiple: false, filters: [{ name: "Zip archives", extensions: ["zip"] }] },
      );
      return typeof picked === "string" ? picked : null;
    },
    importPack: (kind, source) => invoke("import_pack", { kind, source }),
    removePack: (kind, name) => invoke("remove_pack", { kind, name }),
    renameEntry: (from, to) =>
      announce(invoke("rename_entry", { from, to }), () => [
        { kind: "renamed", paths: [from, to] },
      ]),
    copyEntry: (from, dir) =>
      announce(invoke<VaultEntry>("copy_entry", { from, dir }), (e) => [
        { kind: "created", paths: [e.path] },
      ]),
    trashEntry: (path) =>
      announce(invoke("trash_entry", { path }), () => [{ kind: "removed", paths: [path] }]),
    restoreEntries: (paths, sinceMs) =>
      announce(invoke("restore_entries", { paths, sinceMs }), () => [{ kind: "created", paths }]),
    revealEntry: (path) => invoke("reveal_entry", { path }),
    openInBrowser: (path) => invoke("open_in_browser", { path }),
    openWebLink: (url) => invoke("open_web_link", { url }),
    search: (query, limit) => invoke("search", { query, limit }),
    listTags: () => invoke("list_tags"),
    listPropertyKeys: () => invoke("list_property_keys"),
    listNotes: () => invoke("list_notes"),
    resolveLink: (target, from) => invoke("resolve_link", { target, from }),
    backlinks: (path) => invoke("backlinks", { path }),
    unlinkedMentions: (path) => invoke("unlinked_mentions", { path }),
    listAxisFiles: (subdir) => invoke("list_axis_files", { subdir }),
    graph: () => invoke("graph"),
    listTasks: () => invoke("list_tasks"),
    noteRecords: () => invoke("note_records"),
    timeEntries: () => invoke("time_entries"),
    aiSettings: () => invoke("ai_settings"),
    aiSubscriptionSignIn: (providerId) => invoke("ai_subscription_sign_in", { providerId }),
    aiSubscriptionCancel: (providerId) => invoke("ai_subscription_cancel", { providerId }),
    aiSubscriptionSignInLink: (providerId) =>
      invoke("ai_subscription_sign_in_link", { providerId }),
    aiSubscriptionDisconnect: (providerId) => invoke("ai_subscription_disconnect", { providerId }),
    aiSubscriptionUsage: () => invoke("ai_subscription_usage"),
    aiSaveSettings: (settings) => invoke("ai_save_settings", { settings }),
    aiSetKey: (providerId, key) => invoke("ai_set_key", { providerId, key }),
    aiDeleteKey: (providerId) => invoke("ai_delete_key", { providerId }),
    aiTestProvider: (providerId) => invoke("ai_test_provider", { providerId }),
    aiListModels: (providerId) => invoke("ai_list_models", { providerId }),
    aiPlan: (request) => invoke("ai_plan", { request }),
    async aiRun(runId, request, onDelta) {
      const unlisten = await listen<{ runId: string; delta: string }>(AI_DELTA_EVENT, (e) => {
        if (e.payload.runId === runId) onDelta(e.payload.delta);
      });
      try {
        return await invoke<AiRunResult>("ai_run", { runId, request });
      } finally {
        unlisten();
      }
    },
    aiCancel: (runId) => invoke("ai_cancel", { runId }),
    aiLog: (limit) => invoke("ai_log", { limit }),
    claudeConnectorInfo: () => invoke("claude_connector_info"),
    vaultPassages: (question, includeLocal) => invoke("vault_passages", { question, includeLocal }),
    clipperStatus: () => invoke("clipper_status"),
    clipperSetEnabled: (enabled) => invoke("clipper_set_enabled", { enabled }),
    clipperSetFolder: (folder) => invoke("clipper_set_folder", { folder }),
    clipperStartPairing: () => invoke("clipper_start_pairing"),
    clipperCancelPairing: () => invoke("clipper_cancel_pairing"),
    clipperRevoke: (id) => invoke("clipper_revoke", { id }),
    clipperOpenExtensionFolder: () => invoke("clipper_open_extension_folder"),
    updatesSettings: () => invoke("updates_settings"),
    updatesSaveSettings: (checkOnLaunch, autoInstall, folder) =>
      invoke("updates_save_settings", { checkOnLaunch, autoInstall, folder }),
    updatesCheck: () => invoke("updates_check"),
    updatesInstall: (version, allowUnverified = false) =>
      invoke("updates_install", { version, allowUnverified }),
    backupStatus: () => invoke("backup_status"),
    backupSaveSettings: (vaultRoot, { enabled, folder, everyHours, keepDays }) =>
      invoke("backup_save_settings", { vaultRoot, enabled, folder, everyHours, keepDays }),
    backupNow: (vaultRoot) => invoke("backup_now", { vaultRoot }),
    backupList: () => invoke("backup_list"),
    backupRestore: (file, parent) => invoke("backup_restore", { file, parent }),
    async onBackupChanged(cb) {
      return listen(BACKUP_CHANGED_EVENT, () => cb());
    },
    async onClipped(cb) {
      return listen<Clipped>(CLIPPED_EVENT, (e) => cb(e.payload));
    },
    fileUrl(path) {
      if (!root) return null;
      const sep = root.includes("\\") ? "\\" : "/";
      return convertFileSrc(root.replace(/[\\/]+$/, "") + sep + path.split("/").join(sep));
    },
    pageUrl(path) {
      if (!root || !/\.html?$/i.test(path)) return null;
      // "http://axispage.localhost/" on Windows, "axispage://localhost/" elsewhere. Each
      // folder stays its own URL segment, so a page's relative links find its neighbours.
      return convertFileSrc("", PAGE_PROTOCOL) + path.split("/").map(encodeURIComponent).join("/");
    },
    // The bytes go as the raw request body; names travel in (escaped) headers.
    saveAttachment: (dir, name, bytes, vaultRoot) =>
      invoke("save_attachment", bytes, {
        headers: {
          "x-dir": encodeURIComponent(dir),
          "x-name": encodeURIComponent(name),
          ...(vaultRoot ? { "x-vault": encodeURIComponent(vaultRoot) } : {}),
        },
      }),
    importDropped: (dir, vaultRoot) => invoke("import_dropped", { dir, vaultRoot }),
    pickAttachments: (dir, vaultRoot) => invoke("pick_attachments", { dir, vaultRoot }),
    importStudyNotes: (dir, from, vaultRoot) =>
      invoke("import_study_notes", { dir, from, vaultRoot }),
    async onFilesDropped(cb) {
      return listen<FilesDropped>(FILES_DROPPED_EVENT, (e) => cb(e.payload));
    },
    inspectImport: (kind, source) => invoke("inspect_import", { kind, source }),
    async importNotes(kind, source, target, options, onProgress) {
      const unlisten = onProgress
        ? await listen<ImportProgress>(IMPORT_PROGRESS_EVENT, (e) => onProgress(e.payload))
        : () => {};
      try {
        return await invoke<ImportReport>("import_notes", { kind, source, target, options });
      } finally {
        unlisten();
      }
    },
    async pickImportFile(label, extensions) {
      const picked = await open({ multiple: false, filters: [{ name: label, extensions }] });
      return typeof picked === "string" ? picked : null;
    },
    async onVaultChanged(cb) {
      const unlisten = await listen<{ changes: VaultChange[] }>(VAULT_CHANGED_EVENT, (e) =>
        cb(e.payload.changes),
      );
      // Also what the app saved in its other windows.
      const others = onOtherWindows((m) => m.kind === "changes" && cb(m.changes));
      return () => {
        unlisten();
        others();
      };
    },
    setZoom: (factor) => getCurrentWebview().setZoom(factor),
    // The window is created transparent (tauri.conf.json); WebView2 shows what's behind.
    // macOS would need the private API, and Linux depends on the compositor.
    canBeTranslucent: () => /Windows/.test(navigator.userAgent),
    // Tauri applies a material on top of whatever was there (blur and acrylic are one
    // Windows mechanism, Mica another), so the old one is always cleared first.
    async setWindowEffect(effect) {
      const window = getCurrentWindow();
      await window.clearEffects();
      if (effect) await window.setEffects({ effects: [effect as Effect] });
    },
    async onCloseRequested(cb) {
      // Registering any listener keeps the window open (Tauri prevents the close while
      // JS listens); preventing here also stops the API from closing it after `cb`.
      return getCurrentWindow().onCloseRequested((e) => {
        e.preventDefault();
        cb();
      });
    },
    closeWindow: () => getCurrentWindow().destroy(),
    // The window is created without the system frame (tauri.conf.json); the title bar's
    // own buttons drive it.
    windowFrame: {
      minimize: () => getCurrentWindow().minimize(),
      toggleMaximize: () => getCurrentWindow().toggleMaximize(),
      requestClose: () => getCurrentWindow().close(),
      isMaximized: () => getCurrentWindow().isMaximized(),
      setFullscreen: (on) => getCurrentWindow().setFullscreen(on),
      isFullscreen: () => getCurrentWindow().isFullscreen(),
      startDragging: () => getCurrentWindow().startDragging(),
      onResized: (cb) => getCurrentWindow().onResized(() => cb()),
    },
    versionHistory: {
      list: (path) => invoke<NoteVersion[]>("history_list", { path }),
      read: (path, id) => invoke<string>("history_read", { path, id }),
      snapshot: (path) => invoke<boolean>("history_snapshot", { path }),
    },
    readFileBytes: async (path) =>
      new Uint8Array(await invoke<ArrayBuffer>("read_file_bytes", { path })),
    semanticSearch: {
      index: (provider, model) =>
        invoke<SemanticBuildReport>("semantic_index", { provider, model }),
      passages: (question, provider, model, includeLocal) =>
        invoke<SemanticPassages>("semantic_passages", { question, provider, model, includeLocal }),
    },
    exportFile: (fileName, content) => invoke<string | null>("export_file", { fileName, content }),
    // Quick capture's system-wide shortcut (T-318).
    quickCapture: {
      setShortcut: (accelerator) => invoke<void>("set_capture_shortcut", { accelerator }),
      onRequested: (cb) => listen(QUICK_CAPTURE_EVENT, () => cb()),
    },
    // "Open in new window" (T-287): this same app with `?note=<path>`, framed like the main
    // window. Its capability is the main window's (capabilities/default.json, "note-*").
    appWindows: {
      async openNote(path) {
        const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
        const w = new WebviewWindow(`note-${Date.now().toString(36)}`, {
          url: `index.html?note=${encodeURIComponent(path)}`,
          title: `${name} - AXISNotes`,
          width: 1040,
          height: 760,
          minWidth: 720,
          minHeight: 480,
          decorations: false,
          transparent: true,
        });
        await new Promise<void>((resolve, reject) => {
          void w.once("tauri://created", () => resolve());
          void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
        });
      },
    },
    // The Agent's window loads this same app with `?agent` (see src/main.tsx). It is
    // see-through, borderless, always on top and kept off the taskbar; its capability
    // (capabilities/agent.json) only lets it listen, post messages, drag and show a menu.
    agentHost: {
      async open(at, width, height) {
        if (await WebviewWindow.getByLabel(AGENT_WINDOW)) return;
        const w = new WebviewWindow(AGENT_WINDOW, {
          url: "index.html?agent",
          title: "AXISNotes Agent",
          width,
          height,
          ...(at ? { x: at.x, y: at.y } : {}),
          resizable: false,
          decorations: false,
          transparent: true,
          shadow: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          focus: false,
          visibleOnAllWorkspaces: true,
        });
        await new Promise<void>((resolve, reject) => {
          void w.once("tauri://created", () => resolve());
          void w.once("tauri://error", (e) => reject(new Error(String(e.payload))));
        });
      },
      async close() {
        await (await WebviewWindow.getByLabel(AGENT_WINDOW))?.destroy();
      },
      send: (view) => emitTo(AGENT_WINDOW, AGENT_VIEW_EVENT, view),
      async resize(width, height) {
        await (
          await WebviewWindow.getByLabel(AGENT_WINDOW)
        )?.setSize(new LogicalSize(width, height));
      },
      onMessage: (cb) => listen<AgentMessage>(AGENT_MESSAGE_EVENT, (e) => cb(e.payload)),
      async focusMain() {
        const w = getCurrentWindow();
        await w.unminimize();
        await w.show();
        await w.setFocus();
      },
    },
    agentSide: {
      onView: (cb) => listen<AgentView>(AGENT_VIEW_EVENT, (e) => cb(e.payload)),
      post: (m) => emitTo("main", AGENT_MESSAGE_EVENT, m),
      startDragging: () => getCurrentWindow().startDragging(),
      async onMoved(cb) {
        const w = getCurrentWindow();
        return w.onMoved(async ({ payload }) => {
          const scale = await w.scaleFactor();
          cb({ x: Math.round(payload.x / scale), y: Math.round(payload.y / scale) });
        });
      },
      async showMenu(items) {
        let picked: string | null = null;
        const menu = await Menu.new({
          items: await Promise.all(
            items.map((i) =>
              MenuItem.new({ id: i.id, text: i.label, action: () => (picked = i.id) }),
            ),
          ),
        });
        await menu.popup();
        // The item's action arrives just after the menu closes.
        await new Promise((r) => setTimeout(r, 150));
        return picked;
      },
    },
    listFonts: () => invoke("list_fonts"),
    async onIndexProgress(cb) {
      return listen<IndexProgress>(INDEX_PROGRESS_EVENT, (e) => cb(e.payload));
    },
  };
}
