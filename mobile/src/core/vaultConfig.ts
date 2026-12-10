import { formatDate } from "@axis/lib/dates";
import type { VaultFs } from "./fs";
import { join, normalize } from "./paths";

// The parts of the desktop's `.axisnotes/config.json` the phone uses. The phone only reads
// this file; it never writes it, so desktop settings and unknown keys are left alone.

export const CONFIG_PATH = ".axisnotes/config.json";

export interface MobileVaultConfig {
  dailyNotes: { folder: string; format: string; template: string };
  capture: { destination: "daily" | "note"; note: string; heading: string; asTask: boolean };
  /** Folder holding the user's template notes. */
  templatesFolder: string;
}

export const DEFAULT_CONFIG: MobileVaultConfig = {
  dailyNotes: { folder: "Daily", format: "YYYY-MM-DD", template: "" },
  capture: { destination: "daily", note: "Inbox.md", heading: "", asTask: false },
  templatesFolder: "Templates",
};

const str = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);

export function parseConfig(json: string): MobileVaultConfig {
  let raw: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(json);
    if (v && typeof v === "object" && !Array.isArray(v)) raw = v as Record<string, unknown>;
  } catch {
    // A broken settings file means defaults, as on the desktop.
  }
  const d = (raw.dailyNotes ?? {}) as Record<string, unknown>;
  const c = (raw.capture ?? {}) as Record<string, unknown>;
  const def = DEFAULT_CONFIG;
  return {
    dailyNotes: {
      folder: str(d.folder, def.dailyNotes.folder),
      format: str(d.format, def.dailyNotes.format).trim() || def.dailyNotes.format,
      template: str(d.template, def.dailyNotes.template),
    },
    capture: {
      destination: c.destination === "note" ? "note" : "daily",
      note: str(c.note, def.capture.note),
      heading: str(c.heading, def.capture.heading),
      asTask: c.asTask === true,
    },
    templatesFolder: str(raw.templatesFolder, def.templatesFolder),
  };
}

export async function loadConfig(fs: VaultFs): Promise<MobileVaultConfig> {
  if (!(await fs.stat(CONFIG_PATH))) return DEFAULT_CONFIG;
  try {
    return parseConfig(await fs.read(CONFIG_PATH));
  } catch {
    return DEFAULT_CONFIG;
  }
}

/** Where `date`'s daily note goes. */
export function dailyNotePath(config: MobileVaultConfig, date: Date): string {
  const { folder, format } = config.dailyNotes;
  return join(normalize(folder), `${formatDate(date, format)}.md`);
}
