// IPC contract between the React UI and the Rust core (`src-tauri/src/commands.rs`).
// All paths are vault-relative with forward slashes, e.g. "School/Biology.md".
// The vault root itself is "".

export type EntryKind = "file" | "dir";

export interface VaultEntry {
  path: string;
  name: string;
  kind: EntryKind;
  modifiedMs: number;
  /** Present for directories only. */
  children?: VaultEntry[];
}

export type PackKind = "icons" | "images";

/** A set of images the user added: icons for the icon picker, images for covers. */
export interface Pack {
  kind: PackKind;
  name: string;
  /** Vault path of its folder, e.g. `.axisnotes/packs/icons/Feather`. */
  dir: string;
  /** Vault paths of its images, sorted by name. */
  files: string[];
  /** An icon pack of one-colour SVGs: drawn in the text colour, or any colour chosen. */
  monochrome: boolean;
}

export interface VaultInfo {
  /** Absolute path of the vault folder on disk. */
  root: string;
  name: string;
}

export interface FileContent {
  content: string;
  modifiedMs: number;
}

export interface WriteResult {
  modifiedMs: number;
  /**
   * Whether the file's structure changed: its title, headings, links, tags, aliases,
   * block IDs, tasks or properties, or it is new to the index. Typing plain text gives
   * `false`, so panels built from the index needn't reload (T-279).
   */
  structureChanged: boolean;
}

export type ChangeKind = "created" | "modified" | "removed" | "renamed";

export interface IndexProgress {
  /** Notes read so far, of `total` that needed reading. */
  done: number;
  total: number;
  finished: boolean;
}

export interface VaultChange {
  kind: ChangeKind;
  /** For "renamed": [from, to] when both are known. */
  paths: string[];
}

export type ErrorCode =
  | "NoVault"
  | "NotFound"
  | "AlreadyExists"
  | "Conflict"
  | "OutsideVault"
  | "InvalidName"
  | "Io"
  /** An AI request refused by privacy rules or cost limits. */
  | "Blocked"
  /** An AI provider failed (after retries and fallbacks). */
  | "Ai"
  | "Cancelled";

/** Shape of every rejected command. */
export interface BackendError {
  code: ErrorCode;
  message: string;
}

export function isBackendError(e: unknown): e is BackendError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

// ---- Index (Phase 1) ----

export interface NoteRef {
  path: string;
  /** Basename without `.md`. */
  name: string;
  title: string | null;
  aliases: string[];
  /** The note's own AI mark (`ai-access` frontmatter), if it has one. */
  aiAccess?: AiRule;
}

export interface SearchHit {
  path: string;
  title: string;
  /** Excerpt with matches wrapped in U+0001 � U+0002 (see `HL_START`/`HL_END`). */
  snippet: string;
  /** The heading the first match sits under, if any (absent from older backends). */
  heading?: string | null;
}

export const HL_START = "\u0001";
export const HL_END = "\u0002";

export interface TagCount {
  /** Lowercase, without `#`; nested tags use `/`. */
  tag: string;
  count: number;
}

/** A property name used in the vault (frontmatter or inline `key:: value`). */
export interface PropertyKey {
  key: string;
  /** Notes that use it. */
  count: number;
}

export interface LinkRef {
  /** 1-based line in the source note. */
  line: number;
  context: string;
  embed: boolean;
}

export interface Backlink {
  source: string;
  links: LinkRef[];
}

export interface Mention {
  source: string;
  line: number;
  context: string;
  /** The matched text as written. */
  text: string;
  /** UTF-16 offsets into the whole file (usable as JS string indices). */
  start: number;
  end: number;
}

export interface GraphNode {
  /** Note path, or `?<target>` for an unresolved link target. */
  id: string;
  name: string;
  tags: string[];
  unresolved: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface TaskRef {
  path: string;
  /** 1-based line in the note. */
  line: number;
  /** The line as indexed (checked before editing it). */
  raw: string;
  /** Text without the checkbox and metadata. */
  text: string;
  done: boolean;
  /** `YYYY-MM-DD`. */
  due: string | null;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority: number;
}

export interface TimeEntry {
  path: string;
  /** Local `YYYY-MM-DDTHH:mm:ss`. */
  start: string;
  /** Null while the timer is running. */
  end: string | null;
  task: string | null;
  tags: string[];
  project: string | null;
}

// ---- AI (Phase 4); see src-tauri/src/ai ----

export type AiProviderKind =
  "chatgpt" | "openai" | "anthropic" | "gemini" | "openrouter" | "ollama" | "lmstudio" | "custom";
export type AiTask = "handwriting" | "diagrams" | "textFixes" | "chat";
export type AiEffort = "quick" | "balanced" | "deep";
/** Per-folder AI access: `local` = only models on this machine. */
export type AiRule = "any" | "local" | "never";

export interface AiProviderConfig {
  id: string;
  kind: AiProviderKind;
  name: string;
  /** Empty = the provider's default endpoint. */
  baseUrl: string;
  enabled: boolean;
}

/** A provider as the UI sees it. Whether a key exists — never the key itself. */
export interface AiProviderStatus extends AiProviderConfig {
  hasKey: boolean;
  account?: string | null;
  requiresKey: boolean;
  local: boolean;
  defaultBaseUrl: string;
}

export interface AiTaskChoice {
  provider: string;
  model: string;
}

export interface AiSettings {
  providers: AiProviderConfig[];
  tasks: Partial<Record<AiTask, AiTaskChoice>>;
  /** Provider ids tried in order when the task's provider fails. */
  fallback: string[];
  maxInputTokens: number | null;
  confirmAboveTokens: number;
  effort: AiEffort;
  logRequests: boolean;
}

export interface AiSettingsView {
  settings: AiSettings;
  providers: AiProviderStatus[];
}

export interface AiModel {
  id: string;
  name: string;
  vision: boolean;
  json: boolean;
  context: number | null;
}

export interface AiModelList {
  models: AiModel[];
  /** Set when the live list failed and the built-in list was returned instead. */
  error: string | null;
}

export type AiPart = { type: "text"; text: string } | { type: "image"; mime: string; data: string };

export interface AiMessage {
  role: "system" | "user" | "assistant";
  content: AiPart[];
}

export interface AiRunRequest {
  task?: AiTask;
  messages: AiMessage[];
  /** Notes whose text is in `messages` (privacy rules apply to them). */
  sources?: string[];
  /** Notes the backend reads and attaches itself. */
  attach?: string[];
  provider?: string;
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
  effort?: AiEffort;
  json?: boolean;
  /** Parts of notes ("Ask your vault"); the backend reads each section itself. */
  passages?: PassageRef[];
  /** A floor for the request's rule (a conversation's earlier answers' strictest rule). */
  atLeast?: AiRule;
}

/** One section of a note: its path and the heading it's under (null = before the first). */
export interface PassageRef {
  path: string;
  heading: string | null;
}

/** A passage "Ask your vault" would send, with its estimated size. */
export interface VaultPassage extends PassageRef {
  tokens: number;
}

export interface VaultPassages {
  passages: VaultPassage[];
  /** Matching notes the AI rules left out. */
  leftOut: number;
}

export interface AiPlan {
  providerId: string;
  providerName: string;
  model: string;
  local: boolean;
  estimatedInputTokens: number;
  needsConfirm: boolean;
  estimatedCost: number | null;
  rule: AiRule;
}

export interface AiUsage {
  /** All input tokens, including any served from the provider's prompt cache. */
  inputTokens: number;
  outputTokens: number;
  /** Input tokens read from the prompt cache (absent when none). */
  cachedInputTokens?: number;
}

export interface AiRunResult {
  text: string;
  providerId: string;
  providerName: string;
  model: string;
  local: boolean;
  usage: AiUsage | null;
  /** Set when a fallback provider answered. */
  fallbackFrom: string | null;
  /**
   * The strictest AI rule of what the request read. Output saved from the answer is
   * marked with it (`ai-access`) so it keeps its sources' privacy.
   */
  rule: AiRule;
}

export interface AiLogEntry {
  time: number;
  task: AiTask;
  provider: string;
  model: string;
  local: boolean;
  status: "ok" | "error" | "cancelled" | "blocked";
  error?: string;
  estimatedInputTokens: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  durationMs: number;
  sources: number;
}

/** Everything the UI may ask of the backend. UI code depends on this, never on `invoke`. */
// ---- Web clipper (Phase 6); see src-tauri/src/clipper ----

export interface ClipperDevice {
  id: string;
  name: string;
  createdMs: number;
  lastUsedMs: number | null;
}

/** Settings → Claude: the program Claude starts as AXISNotes' MCP connector. */
export interface ClaudeConnectorInfo {
  exe: string;
}

export interface ClipperStatus {
  enabled: boolean;
  /** Listening on 127.0.0.1:port. */
  running: boolean;
  port: number;
  /** Vault folder clips are saved in. */
  folder: string;
  /** e.g. the port is taken. */
  error: string | null;
  devices: ClipperDevice[];
}

export interface PairingCode {
  code: string;
  expiresInSecs: number;
}

export interface Clipped {
  path: string;
  title: string;
}

// ---- Updates from a folder (T-066); see src-tauri/src/updates.rs ----

export interface UpdateSettings {
  checkOnLaunch: boolean;
  /** Install what the launch check finds without asking (on by default). */
  autoInstall: boolean;
  /** This build can install updates (a release build on Windows). */
  canInstall: boolean;
  /** The updates folder in use: the chosen one, or the default. */
  folder: string;
  defaultFolder: string;
  currentVersion: string;
}

/** A newer version found in the updates folder. */
export interface AvailableUpdate {
  version: string;
  notes: string;
  pubDate: string | null;
  /** The installer's file name in the updates folder. */
  file: string;
  /** Its manifest is signed by the AXISNotes release key (T-282). Only a verified update
   *  installs automatically; others need the user to choose them. */
  verified: boolean;
  /** Why it isn't verified; null when verified. */
  unverifiedReason: string | null;
}

// ---- Vault backups (T-363); see src-tauri/src/backup.rs ----

/** How the open vault is backed up on this device, and how that is going. */
export interface BackupStatus {
  /** The vault this is about. */
  root: string;
  enabled: boolean;
  /** Where backups go; "" until one is chosen. */
  folder: string;
  everyHours: number;
  keepDays: number;
  /** When everything in the vault was last known to be backed up. */
  lastOkMs: number | null;
  /** Why the last attempt failed; null when it worked. */
  lastError: string | null;
  /** Files the last backup had to leave out: the first few by name, and how many. */
  skipped: string[];
  skippedCount: number;
  /** The backup folder is on the vault's own drive. */
  sameDrive: boolean;
  /** Backups keep failing and the last good one is old: worth interrupting for. */
  needsAttention: boolean;
  running: boolean;
  /** Steps done of all steps, while running. */
  done: number;
  total: number;
}

export interface BackupFile {
  path: string;
  name: string;
  createdMs: number;
  /** In bytes. */
  size: number;
  files: number;
  /** How many files it had to leave out. */
  skipped: number;
}

export interface RestoredBackup {
  /** The new folder, ready to open as a vault. */
  root: string;
  files: number;
  failed: string[];
  failedCount: number;
}

// ---- Import from other apps (Phase 6, T-103); see src-tauri/src/import ----

/** The app an import comes from. */
export type ImportKind = "obsidian" | "notion" | "markdown" | "evernote";

/** What an import would bring in, shown before it runs. */
export interface ImportPreview {
  /** The export's name (folder, or file name without its extension). */
  name: string;
  notes: number;
  attachments: number;
  /** Database tables (Notion CSV). */
  tables: number;
  canvases: number;
  /** What the source looks like when it isn't the kind chosen. */
  looksLike: ImportKind | null;
  warnings: string[];
}

export interface ImportOptions {
  /** Notion databases as Markdown tables instead of grids. */
  tablesAsMarkdown?: boolean;
}

export interface ImportReport {
  /** The new vault folder the files went into. */
  target: string;
  notes: number;
  attachments: number;
  canvases: number;
  tables: number;
  /** Links rewritten to point at the imported notes and files. */
  links: number;
  skipped: { path: string; reason: string }[];
  warnings: string[];
  /** Obsidian settings found (paths inside the vault after import). */
  settings: {
    templatesFolder: string | null;
    dailyFolder: string | null;
    dailyFormat: string | null;
    dailyTemplate: string | null;
  };
}

/** Files written so far during an import. */
export interface ImportProgress {
  done: number;
  total: number;
}

/** Where files from outside were dropped on the window (physical pixels). */
/** What importing dropped or picked files did: each file succeeds or fails on its own. */
export interface Imported {
  /** Vault paths of the files that made it in. */
  paths: string[];
  failed: { name: string; error: string }[];
}

export interface FilesDropped {
  x: number;
  y: number;
  count: number;
}

export interface Backend {
  /** Show a native folder picker; resolves null if cancelled. */
  pickFolder(): Promise<string | null>;
  openVault(path: string): Promise<VaultInfo>;
  createVault(parentDir: string, name: string): Promise<VaultInfo>;
  currentVault(): Promise<VaultInfo | null>;
  listTree(): Promise<VaultEntry>;
  readFile(path: string): Promise<FileContent>;
  /**
   * Rejects with code "Conflict" if the file changed on disk since `expectedModifiedMs`.
   * With `vaultRoot`, writes only if that vault is still the open one (else "Io").
   */
  writeFile(
    path: string,
    content: string,
    expectedModifiedMs?: number,
    vaultRoot?: string,
  ): Promise<WriteResult>;
  /** Rejects with "AlreadyExists" rather than overwrite. `vaultRoot` as for `writeFile`. */
  createFile(path: string, content?: string, vaultRoot?: string): Promise<VaultEntry>;
  createDir(path: string): Promise<VaultEntry>;
  /** Show a native picker for one image file; resolves null if cancelled. */
  pickImage(): Promise<string | null>;
  /**
   * Set the main window/taskbar icon from exactly 256×256 RGBA pixels. `branded` is false
   * for the original AXIS logo; a custom logo also gives the window its own taskbar identity
   * on Windows, so the taskbar shows it instead of the installed shortcut's icon.
   */
  setWindowIcon(rgba: number[], branded: boolean): Promise<void>;
  /**
   * Copy the image at `source` (a path on disk) into the vault folder `folder` under a
   * free name (`photo 1.png` if `photo.png` exists). Images only, up to 25 MB.
   */
  importImage(source: string, folder: string): Promise<VaultEntry>;
  /** Show a native picker for one font file (TTF, OTF, WOFF, WOFF2); null if cancelled. */
  pickFont(): Promise<string | null>;
  /**
   * Copy the font file at `source` into the vault's `Attachments/Fonts` folder under a free
   * name, so its notes can use it on any computer. Fonts only, up to 25 MB.
   */
  importFont(source: string): Promise<VaultEntry>;
  /** Show a native picker for a skill's SKILL.md; null if cancelled. */
  pickSkill(): Promise<string | null>;
  /**
   * Copy the skill whose SKILL.md is at `source` (its folder's Markdown reference files
   * too, not scripts) into the vault's `Skills/` folder under a free name. Returns the new
   * SKILL.md's vault path.
   */
  importSkill(source: string): Promise<string>;
  /** Icon and image packs in the vault's hidden `.axisnotes/packs/`, icon packs first. */
  listPacks(): Promise<Pack[]>;
  /** Native picker for a pack: a folder or a `.zip` file. Resolves null if cancelled. */
  pickPackSource(from: "folder" | "zip"): Promise<string | null>;
  /**
   * Copy the images in the folder or `.zip` at `source` into a new pack of `kind`, named
   * after it (`Name 2` if taken). Flattened; an icon pack with SVGs keeps only those.
   * Rejects with "NotFound" when there are no images, "InvalidName" for other files.
   */
  importPack(kind: PackKind, source: string): Promise<Pack>;
  /** Move a pack to the OS trash. */
  removePack(kind: PackKind, name: string): Promise<void>;
  /**
   * Rename or move. Rejects with "AlreadyExists" if `to` exists. Wikilinks to moved notes
   * are rewritten; rewritten notes are announced through `onVaultChanged` as "modified".
   */
  renameEntry(from: string, to: string): Promise<VaultEntry>;
  /**
   * Copy a file or folder into the folder `dir` ("" is the vault root). The copy keeps its
   * name when that is free there, else becomes `Name copy`, `Name copy 2`, … (T-194).
   * Rejects with "InvalidName" for a folder copied into itself, "NotFound" for a missing
   * item or folder.
   */
  copyEntry(from: string, dir: string): Promise<VaultEntry>;
  /** Moves to the OS trash (never a hard delete). */
  trashEntry(path: string): Promise<void>;
  /**
   * Undo of a delete: puts each path back from the OS trash (the newest item deleted from
   * there at or after `sinceMs`). Restores nothing unless every path is found and free:
   * "NotFound" when one is no longer in the trash, "AlreadyExists" when its place is taken.
   */
  restoreEntries(paths: string[], sinceMs: number): Promise<void>;
  /** Show an entry, selected, in the system file manager ("" opens the vault folder). */
  revealEntry(path: string): Promise<void>;
  /** Open a vault `.html` file in the default browser (other files are refused). */
  openInBrowser(path: string): Promise<void>;
  /** Open an http(s) link from a vault web page in the default browser (T-192). */
  openWebLink(url: string): Promise<void>;
  /** Subscribe to changes made outside the app. Returns an unsubscribe function. */
  onVaultChanged(cb: (changes: VaultChange[]) => void): Promise<() => void>;
  /** Progress of catching the index up after a vault opens (big vaults open first and are
   * indexed in the background). `finished` comes last. Returns an unsubscribe function. */
  onIndexProgress(cb: (p: IndexProgress) => void): Promise<() => void>;
  /** Zoom the whole app (1 = 100%). */
  setZoom(factor: number): Promise<void>;
  /** Whether the window can be see-through (Translucent theme). Windows only, for now. */
  canBeTranslucent(): boolean;
  /**
   * What Windows draws behind the see-through window; `null` for nothing (clear). Replaces
   * any effect from before.
   */
  setWindowEffect(effect: OsWindowEffect | null): Promise<void>;
  /**
   * The user asked to close the window (close button, Alt+F4, …). While a listener is
   * registered the window stays open; it closes only through `closeWindow`. Returns an
   * unsubscribe function.
   */
  onCloseRequested(cb: () => void): Promise<() => void>;
  /** Close the window (and so the app). */
  closeWindow(): Promise<void>;
  /**
   * Minimize, maximize and close for the app's own title bar: the desktop window has no
   * system frame. Absent in a browser, which has its own.
   */
  windowFrame?: WindowFrame;
  /**
   * The Agent's own always-on-top window, driven from the main window. Absent in a
   * browser, where the Agent floats inside the page instead.
   */
  agentHost?: AgentWindowHost;
  /** Quick capture's system-wide shortcut (T-318). Absent in a browser. */
  quickCapture?: QuickCaptureHost;
  /** Another app window on one note ("Open in new window", T-287). Absent in a browser. */
  appWindows?: AppWindows;
  /** For the code running inside the Agent's window. */
  agentSide?: AgentWindowSide;
  /**
   * Save an export (T-319): the system's Save dialog asks where, suggesting `fileName`.
   * Resolves to the path written, or null if cancelled. Absent in a browser.
   */
  exportFile?(fileName: string, content: string): Promise<string | null>;
  /** Earlier versions of notes, grids and canvases (T-320). */
  versionHistory?: VersionHistory;
  /** A vault file's bytes (the PDF reader, T-324). Absent in a browser. */
  readFileBytes?(path: string): Promise<Uint8Array>;
  /** Search by meaning with a local embedding model (T-322). */
  semanticSearch?: SemanticSearch;
  /** Font families installed on this computer, sorted. */
  listFonts(): Promise<string[]>;

  /** Full-text search; see the query language in `src-tauri/src/index/search.rs`. */
  search(query: string, limit?: number): Promise<SearchHit[]>;
  listTags(): Promise<TagCount[]>;
  /** Property names across the vault (frontmatter and inline `key::`), most used first. */
  listPropertyKeys(): Promise<PropertyKey[]>;
  listNotes(): Promise<NoteRef[]>;
  /** Resolve a wikilink target written in note `from` to a note path, or null. */
  resolveLink(target: string, from: string): Promise<string | null>;
  backlinks(path: string): Promise<Backlink[]>;
  unlinkedMentions(path: string): Promise<Mention[]>;
  /** CSS files (names without `.css`) in `.axisnotes/themes` or `.axisnotes/snippets`. */
  listAxisFiles(subdir: "themes" | "snippets"): Promise<string[]>;
  /** All notes and resolved links (plus unresolved targets as `?name` nodes). */
  graph(): Promise<GraphData>;
  /** Every task in the vault, sorted: open first, then due date, priority, path, line. */
  listTasks(): Promise<TaskRef[]>;
  /** Every indexed file with its properties, tags and links (database views, T-321). */
  noteRecords(): Promise<NoteRecord[]>;
  /** Every `time_log` entry in the vault, oldest first. */
  timeEntries(): Promise<TimeEntry[]>;

  aiSettings(): Promise<AiSettingsView>;
  aiSubscriptionSignIn(providerId: string): Promise<void>;
  aiSubscriptionCancel(providerId: string): Promise<void>;
  /** The sign-in link while a ChatGPT sign-in waits for the browser, so it can be copied. */
  aiSubscriptionSignInLink(providerId: string): Promise<string | null>;
  aiSubscriptionDisconnect(providerId: string): Promise<void>;
  aiSubscriptionUsage(): Promise<void>;
  aiSaveSettings(settings: AiSettings): Promise<AiSettingsView>;
  /** Store a key in the OS keychain (empty = delete). Keys are never read back. */
  aiSetKey(providerId: string, key: string): Promise<void>;
  aiDeleteKey(providerId: string): Promise<void>;
  /** Check endpoint and key; resolves to the number of models offered. */
  aiTestProvider(providerId: string): Promise<number>;
  aiListModels(providerId: string): Promise<AiModelList>;
  /** Where a request would go and its estimated size, before sending. */
  aiPlan(request: AiRunRequest): Promise<AiPlan>;
  /** Run a request, streaming text to `onDelta`. Rejects with "Cancelled" on `aiCancel`. */
  aiRun(
    runId: string,
    request: AiRunRequest,
    onDelta: (text: string) => void,
  ): Promise<AiRunResult>;
  aiCancel(runId: string): Promise<void>;
  /** Recent AI requests (metadata only), newest first. */
  aiLog(limit?: number): Promise<AiLogEntry[]>;

  /**
   * The note sections that best answer `question` ("Ask your vault"). Notes under
   * "AI: never" are left out; local-only ones only with `includeLocal`.
   */
  vaultPassages(question: string, includeLocal: boolean): Promise<VaultPassages>;

  /** The connector's program path; null where there is none (browser preview). */
  claudeConnectorInfo(): Promise<ClaudeConnectorInfo | null>;

  clipperStatus(): Promise<ClipperStatus>;
  clipperSetEnabled(enabled: boolean): Promise<ClipperStatus>;
  clipperSetFolder(folder: string): Promise<ClipperStatus>;
  /** Show a one-time code the browser extension uses to pair. */
  clipperStartPairing(): Promise<PairingCode>;
  clipperCancelPairing(): Promise<void>;
  clipperRevoke(deviceId: string): Promise<ClipperStatus>;
  /** Opens the bundled browser extension's folder in the file manager; returns its path. */
  clipperOpenExtensionFolder(): Promise<string>;
  /** A clip was saved as a note. Returns an unsubscribe function. */
  onClipped(cb: (clip: Clipped) => void): Promise<() => void>;
  /** A URL the webview can load a vault file from (images, video), or null if not possible. */
  fileUrl(path: string): string | null;
  /**
   * A URL that serves a vault `.html` page (and the files it links to) for a sandboxed
   * frame, or null where pages can't be shown in the app (T-190).
   */
  pageUrl(path: string): string | null;
  /**
   * Save pasted media as `dir/name` (or `name 1`, … if taken); returns its vault path.
   * `vaultRoot` as for `writeFile`.
   */
  saveAttachment(dir: string, name: string, bytes: Uint8Array, vaultRoot?: string): Promise<string>;
  /** Import the files just dropped onto the window from outside into `dir` (files already
   *  in the vault are linked where they are). */
  importDropped(dir: string, vaultRoot?: string): Promise<Imported>;
  /** Let the user pick images, video or audio and import them into `dir` (nothing if
   *  they cancel). */
  pickAttachments(dir: string, vaultRoot?: string): Promise<Imported>;
  /**
   * Copy notes from outside the vault into `dir` for a comprehension heatmap topic: picked
   * Markdown files, a picked folder (kept as a folder) or what was just dropped on the
   * window. `paths` are the top-level items, already in the vault ones where they are.
   */
  importStudyNotes(
    dir: string,
    from: "files" | "folder" | "dropped",
    vaultRoot?: string,
  ): Promise<Imported>;
  /** Files from outside were dropped on the window, at `x`, `y` in physical pixels. */
  onFilesDropped(cb: (drop: FilesDropped) => void): Promise<() => void>;

  updatesSettings(): Promise<UpdateSettings>;
  /** An empty `folder` goes back to the default folder. */
  updatesSaveSettings(
    checkOnLaunch: boolean,
    autoInstall: boolean,
    folder: string,
  ): Promise<UpdateSettings>;
  /** A newer version in the updates folder, or null. */
  updatesCheck(): Promise<AvailableUpdate | null>;
  /** Verifies and starts the installer, which closes the app, updates it and reopens it.
   *  An update that isn't verified installs only with `allowUnverified`. */
  updatesInstall(version: string, allowUnverified?: boolean): Promise<void>;

  backupStatus(): Promise<BackupStatus>;
  /** `vaultRoot` as for `writeFile`. */
  backupSaveSettings(
    vaultRoot: string,
    settings: Pick<BackupStatus, "enabled" | "folder" | "everyHours" | "keepDays">,
  ): Promise<BackupStatus>;
  /** Make a backup now; resolves when it has been made and checked. */
  backupNow(vaultRoot: string): Promise<BackupStatus>;
  /** The open vault's backups, newest first. */
  backupList(): Promise<BackupFile[]>;
  /** Unpack a backup into a new folder in `parent`. Works without an open vault. */
  backupRestore(file: string, parent: string): Promise<RestoredBackup>;
  /** Something in `backupStatus` changed. */
  onBackupChanged(cb: () => void): Promise<() => void>;

  inspectImport(kind: ImportKind, source: string): Promise<ImportPreview>;
  /**
   * Import notes from another app into a new folder named after `target` (made unique if
   * it exists). Nothing in the vault is overwritten.
   */
  importNotes(
    kind: ImportKind,
    source: string,
    target: string,
    options?: ImportOptions,
    onProgress?: (p: ImportProgress) => void,
  ): Promise<ImportReport>;
  /** Show a native file picker for an export file; resolves null if cancelled. */
  pickImportFile(label: string, extensions: string[]): Promise<string | null>;
}

/** Window materials Windows can draw behind a see-through window (Tauri's names). */
export type OsWindowEffect = "blur" | "acrylic" | "mica" | "tabbed";

/** What building the search-by-meaning index did. */
export interface SemanticBuildReport {
  /** Sections sent to the model this time. */
  embedded: number;
  /** Sections whose vectors were kept (their text hadn't changed). */
  reused: number;
  notes: number;
}

export interface SemanticPassages extends VaultPassages {
  /** Whether an index exists for this model (false: build it first). */
  indexed: boolean;
}

/**
 * Search by meaning (`src-tauri/src/semantic.rs`). Sections of notes are embedded only by a
 * model on this computer and kept in `.axisnotes/embeddings/` (rebuildable). Notes under
 * "AI: never" are never embedded; results follow the same rules as `vaultPassages`.
 */
export interface SemanticSearch {
  /** Build or update the index (only changed sections are embedded again). */
  index(provider: string, model: string): Promise<SemanticBuildReport>;
  passages(
    question: string,
    provider: string,
    model: string,
    includeLocal: boolean,
  ): Promise<SemanticPassages>;
}

/** One kept version of a file (see `Backend.versionHistory`). */
export interface NoteVersion {
  id: string;
  /** When it was kept (Unix ms). */
  savedMs: number;
  /** Bytes. */
  size: number;
}

/**
 * Versions kept outside the notes (`.axisnotes/history/`): before a save, the version on
 * disk is kept if the newest kept one is a few minutes old. History follows renames.
 */
export interface VersionHistory {
  /** Newest first. */
  list(path: string): Promise<NoteVersion[]>;
  read(path: string, id: string): Promise<string>;
  /** Keep the version on disk now (before a restore). Resolves to whether one was kept. */
  snapshot(path: string): Promise<boolean>;
}

/** One file for database views (see `Backend.noteRecords`). */
export interface NoteRecord {
  path: string;
  mtimeMs: number;
  /** Frontmatter and inline `key:: value` properties. */
  props: Record<string, unknown>;
  /** Lower-case, without `#`. */
  tags: string[];
  /** Link targets as written, embeds included. */
  links: string[];
}

/** See `Backend.quickCapture`. */
export interface QuickCaptureHost {
  /** Register `accelerator` (e.g. `Ctrl+Alt+N`) system-wide, replacing the last; "" = none. */
  setShortcut(accelerator: string): Promise<void>;
  /** The shortcut was pressed (the main window has been brought forward). */
  onRequested(cb: () => void): Promise<() => void>;
}

/** The window's own controls (see `Backend.windowFrame`). */
export interface WindowFrame {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  /** Ask to close, as the system close button would (so `onCloseRequested` runs first). */
  requestClose(): Promise<void>;
  isMaximized(): Promise<boolean>;
  /** Cover the whole screen (Zen mode), or return to the window as it was. */
  setFullscreen(on: boolean): Promise<void>;
  isFullscreen(): Promise<boolean>;
  /**
   * Hand the press under way to the system to move the window, as its title bar would,
   * so Windows Snap works (Zen mode's top strip, see `src/app/zen.ts`).
   */
  startDragging(): Promise<void>;
  /** Called after each resize, maximize and restore. Returns an unsubscribe function. */
  onResized(cb: () => void): Promise<() => void>;
}

// ---- The Agent (T-171): an animated figure that shows what the AI is doing ----

export type AgentState = "idle" | "sleeping" | "thinking" | "working" | "done" | "needsYou";

/** What the Agent's window draws; sent by the main window. */
export interface AgentView {
  state: AgentState;
  /** Short words for the speech bubble and tooltip, e.g. "Done · Biology". */
  detail: string;
  /** Width and height of the figure, in CSS pixels. */
  size: number;
  /**
   * Which version of the user's images to draw. The images themselves stay in the
   * webview's storage on this device, which both windows read.
   */
  imagesVersion: number;
  /** Quick Chat under the Agent, while it's open. */
  chat: AgentChatView | null;
}

/** Quick Chat: one question to the AI from the Agent, and its answer. */
export interface AgentChatView {
  question: string;
  answer: string;
  running: boolean;
  error: string | null;
  /** The note open in AXISNotes, which the question can include. */
  noteName: string | null;
  useNote: boolean;
  /** AXISVoice's microphone and reading state; absent while the plugin is off (T-312). */
  voice?: AgentVoiceView | null;
}

/** AXISVoice in Quick Chat (T-312): talk to the Agent, hear its reply. */
export interface AgentVoiceView {
  /** Listen while the mic button is held (else press to start and stop). */
  hold: boolean;
  listening: boolean;
  /** Stopped; the last words are settling. */
  finishing: boolean;
  /** What has been heard so far. */
  heard: string;
  error: string | null;
  /** Heard text to put in the box (when not sent at once); `n` changes each time. */
  insert: { text: string; n: number } | null;
  /** Something is being read aloud. */
  reading: boolean;
}

/** What the Agent's window asks the main window to do. */
export type AgentMessage =
  | { kind: "ready" }
  | { kind: "open" }
  | { kind: "sleep" }
  | { kind: "hide" }
  | { kind: "chat-open" }
  | { kind: "chat-close" }
  | { kind: "chat-send"; text: string }
  | { kind: "chat-stop" }
  | { kind: "chat-use-note"; on: boolean }
  | { kind: "chat-draft" }
  | { kind: "voice-start" }
  | { kind: "voice-stop" }
  | { kind: "voice-read-answer" }
  | { kind: "voice-stop-reading" };

export interface AppWindows {
  /** Open a new app window showing the file at vault-relative `path`. */
  openNote(path: string): Promise<void>;
}

export interface AgentWindowHost {
  /** Open the Agent's window (if it isn't open) at a screen position, or the default. */
  open(at: { x: number; y: number } | null, width: number, height: number): Promise<void>;
  close(): Promise<void>;
  send(view: AgentView): Promise<void>;
  /** Resize the Agent's window (it grows right and down for Quick Chat). */
  resize(width: number, height: number): Promise<void>;
  onMessage(cb: (m: AgentMessage) => void): Promise<() => void>;
  /** Bring the main window to the front. */
  focusMain(): Promise<void>;
}

export interface AgentWindowSide {
  onView(cb: (v: AgentView) => void): Promise<() => void>;
  post(m: AgentMessage): Promise<void>;
  /** Move the window with the press under way, as a title bar would. */
  startDragging(): Promise<void>;
  /** Called with the window's top-left corner (logical pixels) after it moves. */
  onMoved(cb: (at: { x: number; y: number }) => void): Promise<() => void>;
  /** A native context menu; resolves with the chosen item's id, or null. */
  showMenu(items: { id: string; label: string }[]): Promise<string | null>;
}
