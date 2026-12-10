import type { AiRule } from "@axis/ipc/types";
import { noteMark, stricter } from "@axis/lib/aiAccess";
import type { VaultFs } from "../fs";

// The vault's AI rules, as the desktop reads them (`src-tauri/src/ai/privacy.rs` is the
// reference; keep the two in step):
//
//   { "ai": { "folders": { "Medical": "never", "Journal": "local" },
//             "models":  { "Lab": ["ollama/llama3.3", "lmstudio/*"] } } }
//
// The most specific folder or file rule wins; a note's own `ai-access` mark can only make
// it stricter; a request takes the strictest rule of every note in it. Anything that can't
// be read fails closed.

export type { AiRule };
export { stricter };

export const AI_CONFIG_PATH = ".axisnotes/config.json";

/** The rules can't be read, so nothing may be sent. */
export class RulesUnreadable extends Error {}

export interface VaultAiRules {
  folders: FolderRules;
  /** `ai.models`: folder or file → the only `provider/model` entries allowed there. */
  models: Map<string, string[]>;
}

const RULES: AiRule[] = ["any", "local", "never"];
const parseRule = (v: unknown): AiRule => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return RULES.includes(s as AiRule) ? (s as AiRule) : "never";
};
const trimSlashes = (p: string) => p.replace(/^\/+|\/+$/g, "");
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** The rules in a config file's text. Throws RulesUnreadable when they can't be read. */
export function parseAiRules(text: string): VaultAiRules {
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    throw new RulesUnreadable(
      "This vault's settings file (.axisnotes/config.json) isn't valid JSON, so its AI rules can't be checked and nothing was sent. Fix it on the desktop.",
    );
  }
  const ai = isObject(config) ? config.ai : undefined;
  const folders = isObject(ai) ? ai.folders : undefined;
  const models = isObject(ai) ? ai.models : undefined;

  const rules = new Map<string, AiRule>();
  if (isObject(folders)) {
    for (const [k, v] of Object.entries(folders)) {
      const key = trimSlashes(k);
      rules.set(key, stricter(rules.get(key) ?? "any", parseRule(v)));
    }
  } else if (folders !== undefined && folders !== null) {
    throw new RulesUnreadable(
      "This vault's AI folder rules (ai.folders in .axisnotes/config.json) can't be read, so nothing was sent.",
    );
  }

  const lists = new Map<string, string[]>();
  if (isObject(models)) {
    for (const [k, v] of Object.entries(models)) {
      const list = Array.isArray(v) && v.every((e) => typeof e === "string") ? (v as string[]) : [];
      const key = trimSlashes(k);
      const prev = lists.get(key);
      // Two spellings of one key ("Lab", "/Lab/"): a model must be on both.
      lists.set(key, prev ? prev.filter((e) => list.includes(e)) : list);
    }
  } else if (models !== undefined && models !== null) {
    throw new RulesUnreadable(
      "This vault's AI model rules (ai.models in .axisnotes/config.json) can't be read, so nothing was sent.",
    );
  }
  return { folders: new FolderRules(rules), models: lists };
}

/** The vault's rules, read fresh. No config file means no rules. */
export async function loadAiRules(fs: VaultFs): Promise<VaultAiRules> {
  let text: string;
  try {
    if (!(await fs.stat(AI_CONFIG_PATH))) return parseAiRules("{}");
    text = await fs.read(AI_CONFIG_PATH);
  } catch (e) {
    throw new RulesUnreadable(
      `AXISNotes couldn't read this vault's settings (${e instanceof Error ? e.message : String(e)}), so its AI rules can't be checked and nothing was sent.`,
    );
  }
  return parseAiRules(text);
}

/** The rule for a path: its own, else its nearest folder's, else "any". */
export function ruleFor(rules: Map<string, AiRule>, path: string): AiRule {
  let p = trimSlashes(path);
  for (;;) {
    const r = rules.get(p);
    if (r) return r;
    if (!p) return "any";
    const at = p.lastIndexOf("/");
    p = at < 0 ? "" : p.slice(0, at);
  }
}

/**
 * Folder and file rules matched both as written and ignoring case, the stricter winning:
 * a synced folder may be spelled differently on another device.
 */
export class FolderRules {
  private readonly folded = new Map<string, AiRule>();

  constructor(private readonly exact: Map<string, AiRule>) {
    for (const [k, r] of exact) {
      const key = k.toLowerCase();
      this.folded.set(key, stricter(this.folded.get(key) ?? "any", r));
    }
  }

  rule(path: string): AiRule {
    return stricter(ruleFor(this.exact, path), ruleFor(this.folded, path.toLowerCase()));
  }

  /** How many rules keep something from cloud AI. */
  get restricted(): number {
    return [...this.exact.values()].filter((r) => r !== "any").length;
  }
}

/** A note's rule: its folder or file rule, or its own mark, whichever is stricter. */
export function ruleForNote(rules: FolderRules, path: string, text: string | null): AiRule {
  const mark = text === null ? null : noteMark(path, text);
  return stricter(rules.rule(path), mark ?? "any");
}

/**
 * Every model allowlist that applies to a path: the nearest one as written, and the
 * nearest ones ignoring case. A model must be on each.
 */
export function allowlistsFor(
  lists: Map<string, string[]>,
  path: string,
): { at: string; list: string[] }[] {
  const out: { at: string; list: string[] }[] = [];
  let p = trimSlashes(path);
  for (;;) {
    const list = lists.get(p);
    if (list) {
      out.push({ at: p, list });
      break;
    }
    if (!p) break;
    const at = p.lastIndexOf("/");
    p = at < 0 ? "" : p.slice(0, at);
  }
  let q = trimSlashes(path).toLowerCase();
  for (;;) {
    let found = false;
    for (const [k, list] of lists) {
      if (k.toLowerCase() !== q) continue;
      found = true;
      if (!out.some((o) => o.at === k)) out.push({ at: k, list });
    }
    if (found || !q) return out;
    const at = q.lastIndexOf("/");
    q = at < 0 ? "" : q.slice(0, at);
  }
}

/** Whether a `provider/model` list allows this provider's model. */
export function allows(list: string[], provider: string, model: string): boolean {
  return list.some((entry) => {
    const at = entry.indexOf("/");
    if (at < 0) return false;
    const p = entry.slice(0, at);
    const m = entry.slice(at + 1);
    return p === provider && (m === "*" || m === model);
  });
}
