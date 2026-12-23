import { create } from "zustand";
import { type AiRule, backend, isBackendError } from "../ipc";
import type { Dashboards } from "../features/dashboard/dashboardModel";
import { sanitizePageLook, sanitizeStyles } from "./styles";

// Per-vault settings in `.axisnotes/config.json`. Unknown keys are preserved on save.

export const CONFIG_PATH = ".axisnotes/config.json";

export interface CustomQuickCommand {
  /** Shown in the `/` menu. */
  label: string;
  /** Text inserted; `{{cursor}}` marks where the cursor goes. */
  insert: string;
}

export interface FolderIcon {
  /** An emoji, or `lucide:<Name>` for a built-in icon. */
  icon: string;
  color?: string;
}

/** A file-tree row's own colours (hex, e.g. `#e5484d40`); unset parts use the theme. */
export interface EntryColors {
  background?: string;
  text?: string;
}

/** Only plain hex colours are applied, so a hand-edited config can't inject other CSS. */
export const isHexColor = (v: unknown): v is string =>
  typeof v === "string" && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v);

export type EditorWidth = "narrow" | "medium" | "wide" | "full";

/** How the arrows that fold headings and toggle lists look (see `FOLD_ARROWS`). */
export type FoldArrow = "triangle" | "chevron" | "arrow" | "circle" | "plus" | "square";

/**
 * An optional colour for one kind of emphasised text (Settings → Appearance → Theme &
 * layout). Off: the text keeps the theme's colour. On: `light` and `dark` (`#rrggbb`) are
 * used in light and dark themes; "" uses the theme's suggestion (`--text-*-theme` tokens in
 * themes.css). Only how text looks: the Markdown is unchanged.
 */
export interface TextColor {
  on: boolean;
  light: string;
  dark: string;
}
/** `main` is the main text of notes and the interface (T-277); the rest are emphasis. */
export type TextColorKind = "main" | "bold" | "italic" | "strike" | "math";
export type TextColors = Record<TextColorKind, TextColor>;
const NO_TEXT_COLOR: TextColor = { on: false, light: "", dark: "" };

/** A colour preset for headings 1–6 (see `HEADING_COLORS`); "theme" keeps the theme's. */
export type HeadingColors = "theme" | "accent" | "rainbow" | "amber" | "ocean" | "forest" | "berry";

/**
 * The user's own colours for the sidebars and the main note area (see app/appColors.ts),
 * each `#rrggbb` or "" for the theme's. Text left "" follows its background.
 */
export interface AppColors {
  sidebarBg: string;
  sidebarFg: string;
  mainBg: string;
  mainFg: string;
}
export const NO_APP_COLORS: AppColors = { sidebarBg: "", sidebarFg: "", mainBg: "", mainFg: "" };

/**
 * What is drawn behind a note's text (T-326): a vault image, dimmed towards the page colour
 * (`dim`, 0–0.9) and blurred (`blur`, px) so the text stays readable, and an optional
 * texture drawn in CSS ("chalk": the dusty smudges of a chalkboard).
 */
export interface PageBackground {
  /** Vault path of the image; "" = none. */
  image: string;
  dim: number;
  blur: number;
  texture: "" | "chalk";
}
export const NO_PAGE_BACKGROUND: PageBackground = { image: "", dim: 0.45, blur: 0, texture: "" };

/**
 * A saved look (Settings → Appearance → Styles, T-277): a theme and the appearance
 * settings it sets (see app/styles.ts). Settings it leaves out are the defaults.
 */
export interface Style {
  name: string;
  theme: string;
  look: Partial<
    Pick<
      AxisConfig["appearance"],
      | "noteFont"
      | "uiFont"
      | "noteFontSize"
      | "letterSpacing"
      | "lineHeight"
      | "headingColors"
      | "textColors"
      | "appColors"
      | "headingFont"
      | "headingScale"
      | "headingColor"
      | "pageBackground"
    >
  >;
}

/** The AXISSounds focus sounds (see features/sounds). */
export const SOUND_IDS = ["white", "brown", "lofi", "classical", "ambient", "nature"] as const;
export type SoundId = (typeof SOUND_IDS)[number];

/**
 * Optional plugins (Settings → Plugins, T-309). Each is off until the user turns it on;
 * while off it shows nothing and runs no timers or audio. Its settings are kept.
 */
export interface PluginSettings {
  pomodoro: {
    enabled: boolean;
    /** Minutes. */
    focusMinutes: number;
    breakMinutes: number;
    /** Start the next session when one ends. */
    autoStart: boolean;
    /** A chime, a message and a taskbar flash when a session ends. */
    notify: boolean;
    /** The small floating timer over the app. */
    showWindow: boolean;
    /** The Pomodoro panel in the right sidebar. */
    showInSidebar: boolean;
  };
  sounds: {
    enabled: boolean;
    /** Master volume, 0–100. */
    volume: number;
    /** Each sound's own level, 0–100. */
    levels: Record<SoundId, number>;
  };
  calendar: {
    enabled: boolean;
    /** The hours the time grid shows (0–24). */
    dayStart: number;
    dayEnd: number;
    /** Blocks snap to this many minutes when drawn, moved or resized. */
    snapMinutes: number;
  };
  /** AXISVoice (T-312): talk to the Agent and have text read aloud. */
  voice: {
    enabled: boolean;
    /** "hold": listen while the mic button or shortcut is held; "toggle": press to start and stop. */
    mode: "hold" | "toggle";
    /** Send what was heard to the Agent at once; off puts it in the box to check first. */
    autoSend: boolean;
    /** Read the Agent's replies aloud as they arrive. */
    readReplies: boolean;
    /** The reading voice's name; "" = the system's default voice. */
    voice: string;
    /** Reading speed, 0.5–2 (1 = normal). */
    rate: number;
  };
  /** AXISLibrary (T-313): books, movies and shows as notes, shown as a cover gallery. */
  library: {
    enabled: boolean;
    /** Vault folder the items are kept in ("" = the whole vault). */
    folder: string;
    /** Vault folder uploaded covers are saved to. */
    coversFolder: string;
    /** Card width in the gallery, px. */
    cardWidth: number;
    /** What each card shows under the cover and title. */
    showRating: boolean;
    showTags: boolean;
    showStatus: boolean;
    /** Author/creator, number and year. */
    showDetails: boolean;
  };
}

/** What Windows draws behind the see-through window (Translucent theme). */
export type WindowEffect = "clear" | "blur" | "frosted" | "liquid" | "mica" | "micaAlt";

/** A folder of ribbon buttons (T-330), like Discord's server folders and iOS's app folders. */
export interface RibbonFolder {
  name: string;
  /** Its buttons' ids, in order. */
  items: string[];
  /** `#rrggbb`, or "" for the app's accent. */
  color: string;
  /** Shown open in the ribbon (its buttons listed under it). */
  open: boolean;
}

export interface AxisConfig {
  /** Per-folder AI access, enforced by the Rust AI layer (`src-tauri/src/ai/privacy.rs`). */
  ai: {
    folders: Record<string, AiRule>;
    /** Allowed models per folder/note, "<provider id>/<model>" or "<provider id>/*". */
    models: Record<string, string[]>;
    /** The AI access button beside each note's title (Settings → AI). */
    titleButton?: boolean;
    /** Bundled skill collections left out of the command menu, by id (Settings → AI → Skills). */
    hiddenCollections?: string[];
    /** Search by meaning (T-322): a local provider's id and its embedding model. */
    semantic?: { provider: string; model: string };
  };
  /**
   * Claude Desktop / Claude Code access through the MCP connector (Settings → Claude),
   * checked by the connector on every request (`src-tauri/src/mcp/access.rs`).
   */
  claude: { enabled: boolean; allowChanges: boolean };
  /** "system", "light", "dark", or the name of a theme in `.axisnotes/themes/<name>.css`. */
  theme: string;
  /** Enabled CSS snippets from `.axisnotes/snippets/<name>.css`. */
  snippets: string[];
  /** Searches the user saved in the Search panel, newest first (T-316). */
  savedSearches: string[];
  /** Text and layout. Fonts are family names ("" = the built-in default). */
  appearance: {
    /** Bundled logo reference or a vault image path; empty restores AXIS Original. */
    logo: string;
    noteFontSize: number;
    noteFont: string;
    uiFont: string;
    /** Extra space between letters in notes, in em (0 = the font's own). */
    letterSpacing: number;
    /** Line height of note text, as a multiple of the text size. */
    lineHeight: number;
    /** Bold the start of each word where notes are shown rendered (the file is unchanged). */
    bionicReading: boolean;
    /** A warm filter over the window, and its strength in percent. */
    nightLight: boolean;
    nightLightStrength: number;
    /** The text cursor (caret) in notes and text boxes (Settings → Appearance → Cursor). */
    cursor: CursorStyle;
    editorWidth: EditorWidth;
    foldArrow: FoldArrow;
    headingColors: HeadingColors;
    /** Font of headings and the note title ("" = the note font) (T-326). */
    headingFont: string;
    /** Heading sizes as a multiple of the usual ones (1 = Obsidian's) (T-326). */
    headingScale: number;
    /** One colour for every heading level (`#rrggbb`); "" = the heading color preset (T-326). */
    headingColor: string;
    /** An image or texture behind notes (T-326). */
    pageBackground: PageBackground;
    /** Own colours for main text and for bold, italic, strikethrough and math, each off by default. */
    textColors: TextColors;
    /** Lines at the note's edge for its headings; pointing at them lists them. */
    headingIndicator: boolean;
    /** Which edge of the note the heading indicator sits at. */
    headingIndicatorSide: "right" | "left";
    /** Translucent theme: how opaque the window is (percent), and what shows behind it. */
    windowOpacity: number;
    windowEffect: WindowEffect;
    /** Sidebar and main area colours over the theme (Settings → Colours). */
    appColors: AppColors;
    /** Boxy layout: panels edge to edge with square corners, instead of floating cards. */
    boxy: boolean;
  };
  folderIcons: Record<string, FolderIcon>;
  /** Background and text colours of file-tree rows, by vault path. */
  entryColors: Record<string, EntryColors>;
  /** File-tree order set by dragging, by folder path ("" = the vault's top level): the
   *  names of its items in order. Items not listed follow, A–Z. */
  fileOrder: Record<string, string[]>;
  /** Dashboard layouts by folder path; "" is the vault's Home (see features/dashboard). */
  dashboards: Dashboards;
  /** AXIS Hub plugin availability for this vault. */
  hubEnabled: boolean;
  /** The optional plugins and their settings (T-309). */
  plugins: PluginSettings;
  /**
   * Where the sidebar panels sit (T-275): panel ids in order in each sidebar, and the ones
   * the user removed (see app/sidebarLayout). Unknown ids are ignored.
   */
  sidebars: { left: string[]; right: string[]; hidden: string[] };
  /** The user's own Styles, in the order they were saved (T-277). */
  styles: Style[];
  /**
   * Styles chosen for single notes and folders (T-326): a Style's name by vault path. A
   * note's own wins over its folders', the nearest folder's over those further up, and
   * any of them over the look of the whole app. Kept here, not in the note's frontmatter,
   * so the Markdown files stay unchanged (docs/DECISIONS.md).
   */
  pageStyles: Record<string, string>;
  /** Favorite notes, files and folders by vault path, in the user's order (T-275). */
  favorites: string[];
  /**
   * The ribbon beside the left panel (Settings → Appearance → Ribbon): on/off, the user's
   * button order and hidden buttons, by button id (see features/ribbon). `order` also holds
   * dividers (`divider:…`) and folders (`folder:…`, T-330); a folder's buttons are listed
   * in `folders`, not in `order`.
   */
  ribbon: {
    enabled: boolean;
    order: string[];
    hidden: string[];
    folders: Record<string, RibbonFolder>;
  };
  dailyNotes: {
    folder: string;
    /** Date format for the file name, e.g. `YYYY-MM-DD`. */
    format: string;
    /** Template note path; empty = built-in daily template. */
    template: string;
    openOnStartup: boolean;
  };
  /** Quick capture (T-318): jot a line into the daily note or an inbox note. */
  capture: {
    /** Where captures go: today's daily note, or the note at `note`. */
    destination: "daily" | "note";
    /** Inbox note path, created when missing (destination "note"). */
    note: string;
    /** Add under this heading (e.g. `## Inbox`), made when missing; "" = the note's end. */
    heading: string;
    /** Capture as a `- [ ]` task rather than a timestamped `- 14:05` bullet. */
    asTask: boolean;
    /** System-wide shortcut, e.g. `Ctrl+Alt+N`; "" = off (the in-app shortcut still works). */
    globalShortcut: string;
  };
  /** The vault's Home dashboard as a start page. */
  home: {
    /** Show Home when the vault opens (restored tabs stay). */
    openOnStartup: boolean;
    /** Show Home instead of an empty tab when the last tab closes. */
    onLastTabClose: boolean;
  };
  templatesFolder: string;
  /**
   * Where pasted, dropped and picked images/videos go (Obsidian's forms): "" the vault
   * root, "./" next to the note, "./name" a folder next to the note, else a vault folder.
   */
  attachments: { folder: string };
  /** The file tree opens the open file's folders and selects it (T-111). */
  fileTree: { revealActiveFile: boolean };
  /** Offline spellcheck; `words` is the vault's personal dictionary (lower-case). */
  spellcheck: { enabled: boolean; words: string[] };
  /** Remapped keyboard shortcuts by command id ("" = no shortcut). */
  hotkeys: Record<string, string>;
  quickCommands: {
    /** Typed trigger for the command menu ("" = none; Ctrl+/ always opens it). */
    slashTrigger: string;
    emojiTrigger: string;
    /** Dates and notes, e.g. `@@today`. */
    mentionTrigger: string;
    /** Search blocks across the vault and link one. */
    blockTrigger: string;
    /** Inline `key:: value` properties. */
    propertyTrigger: string;
    /** Template variables, e.g. `{{date}}`. */
    templateTrigger: string;
    /** 2 = the triggers chosen in T-065 (older vaults are migrated once on load). */
    triggerVersion: number;
    /** IDs of built-in commands to hide from the command menu. */
    disabled: string[];
    custom: CustomQuickCommand[];
  };
}

/** How the text cursor looks: a bar, a block or an underline, its thickness in pixels
 *  (1 = the default thin bar), its colour ("" = the theme's accent) and whether it blinks. */
export interface CursorStyle {
  shape: "bar" | "block" | "underline";
  width: number;
  color: string;
  blink: boolean;
  /** Highlight the line the cursor is on, and show its place in code blocks (T-299).
   *  Off by default since T-327. */
  highlightLine: boolean;
  /** Say faintly what an empty line is ("Heading 2", "To-do") or offers (T-349). */
  lineHint: boolean;
  /** 2 = the T-327 default (highlight off); older vaults are migrated once on load. */
  highlightVersion: number;
}

export const DEFAULT_CONFIG: AxisConfig = {
  ai: { folders: {}, models: {}, titleButton: true },
  claude: { enabled: false, allowChanges: false },
  theme: "system",
  snippets: [],
  savedSearches: [],
  appearance: {
    logo: "",
    noteFontSize: 15,
    noteFont: "",
    uiFont: "",
    letterSpacing: 0,
    lineHeight: 1.5,
    bionicReading: false,
    nightLight: false,
    nightLightStrength: 35,
    cursor: {
      shape: "bar",
      width: 1,
      color: "",
      blink: true,
      highlightLine: false,
      lineHint: true,
      highlightVersion: 2,
    },
    editorWidth: "medium",
    foldArrow: "triangle",
    headingColors: "theme",
    headingFont: "",
    headingScale: 1,
    headingColor: "",
    pageBackground: NO_PAGE_BACKGROUND,
    textColors: {
      main: NO_TEXT_COLOR,
      bold: NO_TEXT_COLOR,
      italic: NO_TEXT_COLOR,
      strike: NO_TEXT_COLOR,
      math: NO_TEXT_COLOR,
    },
    headingIndicator: true,
    headingIndicatorSide: "right",
    windowOpacity: 80,
    windowEffect: "frosted",
    appColors: NO_APP_COLORS,
    boxy: false,
  },
  folderIcons: {},
  entryColors: {},
  fileOrder: {},
  dashboards: {},
  hubEnabled: true,
  plugins: {
    pomodoro: {
      enabled: false,
      focusMinutes: 25,
      breakMinutes: 5,
      autoStart: false,
      notify: true,
      showWindow: false,
      showInSidebar: true,
    },
    sounds: {
      enabled: false,
      volume: 70,
      levels: { white: 50, brown: 50, lofi: 60, classical: 60, ambient: 60, nature: 60 },
    },
    calendar: { enabled: false, dayStart: 7, dayEnd: 22, snapMinutes: 15 },
    voice: {
      enabled: false,
      mode: "toggle",
      autoSend: true,
      readReplies: false,
      voice: "",
      rate: 1,
    },
    library: {
      enabled: false,
      folder: "Library",
      coversFolder: "Library/Covers",
      cardWidth: 200,
      showRating: true,
      showTags: true,
      showStatus: true,
      showDetails: true,
    },
  },
  sidebars: {
    left: ["favorites", "files", "search", "tags", "hub"],
    right: ["pomodoro", "sounds", "calendar", "outline", "graph", "backlinks"],
    hidden: [],
  },
  favorites: [],
  styles: [],
  pageStyles: {},
  ribbon: { enabled: true, order: [], hidden: [], folders: {} },
  dailyNotes: { folder: "Daily", format: "YYYY-MM-DD", template: "", openOnStartup: false },
  capture: {
    destination: "daily",
    note: "Inbox.md",
    heading: "",
    asTask: false,
    globalShortcut: "",
  },
  home: { openOnStartup: false, onLastTabClose: false },
  templatesFolder: "Templates",
  attachments: { folder: "Attachments" },
  fileTree: { revealActiveFile: true },
  spellcheck: { enabled: true, words: [] },
  hotkeys: {},
  quickCommands: {
    slashTrigger: "",
    emojiTrigger: ":",
    mentionTrigger: "@@",
    blockTrigger: "((",
    propertyTrigger: "::",
    templateTrigger: "{{",
    triggerVersion: 2,
    disabled: [],
    custom: [],
  },
};

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * One-time move to the T-065 triggers: the command menu opens with Ctrl+/ instead of a
 * typed `/`. A vault that still has the old default `/` saved gets "" (a trigger the user
 * chose themselves, like `;`, is kept). Runs on the raw saved JSON, before merging.
 */
export function migrateTriggers(raw: unknown): unknown {
  if (!isObject(raw) || !isObject(raw.quickCommands)) return raw;
  const q = raw.quickCommands;
  if (typeof q.triggerVersion === "number" && q.triggerVersion >= 2) return raw;
  const slashTrigger = q.slashTrigger === "/" ? "" : q.slashTrigger;
  return { ...raw, quickCommands: { ...q, slashTrigger, triggerVersion: 2 } };
}

/**
 * 0.3.1 saved the Translucent blur as `windowBlur`; it became `windowEffect`. Blur off
 * means Clear; on (or unset) gets the default, Frosted, which is the same acrylic.
 */
export function migrateWindowEffect(raw: unknown): unknown {
  if (!isObject(raw) || !isObject(raw.appearance)) return raw;
  const a = raw.appearance;
  if (a.windowEffect !== undefined || a.windowBlur !== false) return raw;
  return { ...raw, appearance: { ...a, windowEffect: "clear" } };
}

/**
 * One-time move to the T-327 default: the current-line highlight is off. The app saves the
 * whole cursor style, so a vault saved before then holds the old default `true` whether or
 * not the user chose it; it is turned off once. Ticking it again afterwards is kept.
 * Runs on the raw saved JSON, before merging.
 */
export function migrateLineHighlight(raw: unknown): unknown {
  if (!isObject(raw) || !isObject(raw.appearance) || !isObject(raw.appearance.cursor)) return raw;
  const a = raw.appearance;
  const c = a.cursor as Record<string, unknown>;
  if (typeof c.highlightVersion === "number" && c.highlightVersion >= 2) return raw;
  return {
    ...raw,
    appearance: { ...a, cursor: { ...c, highlightLine: false, highlightVersion: 2 } },
  };
}

/**
 * Built-in themes removed in 0.3.58 (T-176), each with the kept theme of the same light/dark
 * mode. A user's own `retro.css` is saved as `retro`, not `axis:retro`, so it is untouched.
 */
export const REMOVED_THEMES: ReadonlyMap<string, string> = new Map([
  ["axis:minimal", "light"],
  ["axis:retro", "light"],
  // The old Contrast theme became High contrast dark (T-249).
  ["axis:contrast", "axis:hc-dark"],
  ["axis:glass", "system"],
]);

/** A saved theme that was removed becomes its light/dark counterpart. Runs before merging. */
export function migrateRemovedThemes(raw: unknown): unknown {
  if (!isObject(raw) || typeof raw.theme !== "string") return raw;
  const kept = REMOVED_THEMES.get(raw.theme);
  return kept ? { ...raw, theme: kept } : raw;
}

/** Ribbon folders as saved, keeping only well-formed ones (the file is hand-editable). */
function sanitizeRibbonFolders(raw: unknown): Record<string, RibbonFolder> {
  if (!isObject(raw)) return {};
  const out: Record<string, RibbonFolder> = {};
  for (const [id, f] of Object.entries(raw)) {
    if (!id.startsWith("folder:") || !isObject(f) || !Array.isArray(f.items)) continue;
    out[id] = {
      name: typeof f.name === "string" ? f.name.slice(0, 100) : "Folder",
      items: f.items.filter((i): i is string => typeof i === "string" && i !== ""),
      color: typeof f.color === "string" && /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "",
      open: f.open === true,
    };
  }
  return out;
}

/** Deep-merge `raw` over the defaults, ignoring values of the wrong type. */
export function mergeConfig(raw: unknown): AxisConfig & Record<string, unknown> {
  const merge = (def: unknown, val: unknown): unknown => {
    if (val === undefined) return def;
    if (isObject(def)) {
      if (!isObject(val)) return def;
      const out: Record<string, unknown> = { ...val };
      for (const k of Object.keys(def)) out[k] = merge(def[k], val[k]);
      return out;
    }
    if (Array.isArray(def)) return Array.isArray(val) ? val : def;
    return typeof val === typeof def ? val : def;
  };
  const out = merge(DEFAULT_CONFIG, raw) as AxisConfig & Record<string, unknown>;
  // Favorites are vault paths; anything else (a hand edit) is dropped (T-276).
  out.favorites = out.favorites.filter((p): p is string => typeof p === "string" && p !== "");
  out.savedSearches = out.savedSearches
    .filter((q): q is string => typeof q === "string" && q.trim() !== "")
    .slice(0, 50);
  if (out.capture.destination !== "note") out.capture.destination = "daily";
  // Saved Styles are hand-editable too: only safe values reach the page (T-277).
  out.styles = sanitizeStyles(out.styles);
  out.ribbon.folders = sanitizeRibbonFolders(out.ribbon.folders);
  out.appearance = { ...out.appearance, ...sanitizePageLook(out.appearance) };
  out.pageStyles = Object.fromEntries(
    Object.entries(out.pageStyles).filter(
      ([path, name]) => typeof name === "string" && name.trim() !== "" && path !== "",
    ),
  );
  return out;
}

/**
 * Why the vault's settings file can't be saved right now (T-278): it couldn't be read or
 * isn't valid JSON (`broken`; nothing is written so the user's file, with its AI privacy
 * rules, is never replaced by defaults), or the last save failed (`write`).
 */
export interface ConfigProblem {
  kind: "broken" | "write";
  message: string;
}

interface ConfigState {
  config: AxisConfig;
  loaded: boolean;
  problem: ConfigProblem | null;
  load(): Promise<void>;
  /**
   * Apply `fn` to the config at once and save it shortly after (changes in quick
   * succession, like a slider drag, are saved once). Resolves when it's on disk. Nothing
   * is saved while the file is broken. A failed save sets `problem` instead of rejecting.
   */
  update(fn: (c: AxisConfig) => AxisConfig): Promise<void>;
  /** Save a change still waiting (before switching vaults or closing). */
  flush(): Promise<void>;
  /**
   * Read the file again after another app window saved it (T-287). Skipped while a change
   * made here waits to be saved, which then wins.
   */
  reload(): Promise<void>;
  /** Replace a broken settings file with the settings shown now (a copy was kept). */
  resetBroken(): Promise<void>;
}

/** Backup of a settings file that couldn't be read, kept beside it. */
export const CONFIG_BACKUP_PATH = `${CONFIG_PATH}.bak`;

// Tests save right after each change, so they can read the file back at once.
let writeDelayMs = import.meta.env.MODE === "test" ? 0 : 300;
/** For tests: how long a change waits before it's saved (0 = right after the change). */
export function setConfigWriteDelay(ms: number) {
  writeDelayMs = ms;
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Callers waiting for the next save. */
let waiting: (() => void)[] = [];
/** The save in progress: saves never overlap, so an older one can't land last. */
let saving: Promise<void> = Promise.resolve();

const describeError = (e: unknown) =>
  isBackendError(e) || e instanceof Error ? e.message : String(e);

export const useConfig = create<ConfigState>((set, get) => {
  /** Save the config as it is now, after any save in progress. */
  const save = () => {
    timer = null;
    const done = waiting;
    waiting = [];
    const run = saving.then(async () => {
      if (get().problem?.kind === "broken") return;
      const text = JSON.stringify(get().config, null, 2) + "\n";
      try {
        await backend.writeFile(CONFIG_PATH, text);
        if (get().problem) set({ problem: null });
      } catch (e) {
        set({
          problem: { kind: "write", message: `Settings couldn't be saved: ${describeError(e)}` },
        });
        throw e;
      }
    });
    saving = run.catch(() => {});
    // A failed save is shown through `problem`, so callers aren't left with a rejection.
    void saving.then(() => done.forEach((resolve) => resolve()));
    return run;
  };

  return {
    config: DEFAULT_CONFIG,
    loaded: false,
    problem: null,

    async load() {
      // Switching vaults saves a waiting change first (store.openVault). One still waiting
      // here would be written over the file about to be read, so it's dropped instead.
      if (timer) {
        clearTimeout(timer);
        timer = null;
        const dropped = waiting;
        waiting = [];
        dropped.forEach((resolve) => resolve());
      }
      await saving;
      let file: { content: string } | null = null;
      try {
        file = await backend.readFile(CONFIG_PATH);
        const raw = migrateRemovedThemes(
          migrateLineHighlight(
            migrateWindowEffect(migrateTriggers(JSON.parse(file.content || "{}"))),
          ),
        );
        set({ config: mergeConfig(raw), loaded: true, problem: null });
      } catch (e) {
        if (isBackendError(e) && e.code === "NotFound") {
          // No settings yet: the defaults, written on the first change.
          set({ config: DEFAULT_CONFIG, loaded: true, problem: null });
          return;
        }
        // Unreadable or not valid JSON: keep a copy, show the defaults, and save nothing,
        // so the file (and the AI privacy rules in it) is never replaced (T-278).
        console.warn("config load failed", e);
        let kept = false;
        if (file)
          kept = await backend.writeFile(CONFIG_BACKUP_PATH, file.content).then(
            () => true,
            () => false,
          );
        set({
          config: DEFAULT_CONFIG,
          loaded: true,
          problem: {
            kind: "broken",
            message:
              `This vault's settings file (${CONFIG_PATH}) couldn't be read: ${describeError(e)}. ` +
              "AXISNotes is using its default settings and won't save changes until it's fixed." +
              (kept ? ` A copy was kept as ${CONFIG_BACKUP_PATH}.` : ""),
          },
        });
      }
    },

    update(fn) {
      set({ config: fn(get().config) });
      if (get().problem?.kind === "broken") return Promise.resolve();
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void save().catch(() => {}), writeDelayMs);
      return new Promise<void>((resolve) => waiting.push(resolve));
    },

    async flush() {
      if (timer) {
        clearTimeout(timer);
        await save().catch(() => {});
      }
      await saving;
    },

    async reload() {
      await saving;
      if (timer || !get().loaded) return;
      await get().load();
    },

    async resetBroken() {
      if (get().problem?.kind !== "broken") return;
      set({ problem: null });
      await save();
    },
  };
});
