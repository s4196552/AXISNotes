import { ON_DEVICE_ID } from "./onDevice";
import { KINDS, type ProviderConfig, type ProviderKind } from "./providers";

// The phone's AI settings: per device, like the desktop's (vaults may be shared), and never
// in the vault. They hold no keys: those are in the OS key store (modules/axis-ai).

export type AiTask = "ask" | "fix";

export const TASK_LABELS: Record<AiTask, string> = {
  ask: "Ask about a note",
  fix: "Fix spelling and grammar",
};

export interface PhoneProvider extends ProviderConfig {
  /** The model used when this provider is a fallback. */
  model: string;
}

export interface PhoneAiSettings {
  providers: PhoneProvider[];
  tasks: Partial<Record<AiTask, { provider: string; model: string }>>;
  /** Provider ids to try, in order, when the task's provider fails. */
  fallback: string[];
  /** Ask before sending more than about this many input tokens. */
  confirmAboveTokens: number;
  /** Keep the request log (metadata only). */
  logRequests: boolean;
}

export const DEFAULT_AI_SETTINGS: PhoneAiSettings = {
  providers: [],
  tasks: {},
  fallback: [],
  confirmAboveTokens: 4000,
  logRequests: true,
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Settings from their saved text; anything unreadable falls back to defaults. */
export function parseAiSettings(text: string): PhoneAiSettings {
  let raw: Record<string, unknown>;
  try {
    raw = obj(JSON.parse(text));
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
  const seen = new Set<string>();
  const providers: PhoneProvider[] = [];
  for (const p of Array.isArray(raw.providers) ? raw.providers : []) {
    const o = obj(p);
    const id = str(o.id);
    const kind = str(o.kind) as ProviderKind;
    if (!id || seen.has(id) || !KINDS.includes(kind)) continue;
    // `ondevice` names the phone's own model in vault allowlists, so only that provider
    // may carry it, and it carries no other id.
    if ((kind === "ondevice") !== (id === ON_DEVICE_ID)) continue;
    seen.add(id);
    providers.push({
      id,
      kind,
      name: str(o.name) || id,
      baseUrl: str(o.baseUrl),
      enabled: o.enabled !== false,
      model: str(o.model),
    });
  }
  const tasks: PhoneAiSettings["tasks"] = {};
  for (const [task, choice] of Object.entries(obj(raw.tasks))) {
    if (task !== "ask" && task !== "fix") continue;
    const c = obj(choice);
    if (str(c.provider)) tasks[task] = { provider: str(c.provider), model: str(c.model) };
  }
  const n = raw.confirmAboveTokens;
  return {
    providers,
    tasks,
    fallback: (Array.isArray(raw.fallback) ? raw.fallback : []).filter(
      (id): id is string => typeof id === "string" && seen.has(id),
    ),
    confirmAboveTokens:
      typeof n === "number" && Number.isFinite(n) && n >= 0
        ? n
        : DEFAULT_AI_SETTINGS.confirmAboveTokens,
    logRequests: raw.logRequests !== false,
  };
}

export const serializeAiSettings = (s: PhoneAiSettings) => JSON.stringify(s, null, 2);

/** Settings without a provider, and without any reference to it. */
export function removeProvider(s: PhoneAiSettings, id: string): PhoneAiSettings {
  const tasks: PhoneAiSettings["tasks"] = {};
  for (const [t, c] of Object.entries(s.tasks) as [AiTask, { provider: string; model: string }][])
    if (c.provider !== id) tasks[t] = c;
  return {
    ...s,
    providers: s.providers.filter((p) => p.id !== id),
    tasks,
    fallback: s.fallback.filter((f) => f !== id),
  };
}

// ---- The request log: metadata only, never note text or answers ----

export interface LogEntry {
  at: string;
  task: AiTask;
  provider: string;
  model: string;
  /** Where the request went: this phone, or another host. */
  host: string;
  notes: number;
  inputTokens: number;
  outcome: "sent" | "failed" | "blocked";
  detail?: string;
}

export const LOG_LIMIT = 200;

export function parseLog(text: string): LogEntry[] {
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) ? (v as LogEntry[]).filter((e) => e && typeof e.at === "string") : [];
  } catch {
    return [];
  }
}

/** The log with `entries` added, newest last, keeping the last LOG_LIMIT. */
export const appendLog = (log: LogEntry[], entries: LogEntry[]) =>
  [...log, ...entries].slice(-LOG_LIMIT);
