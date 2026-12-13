// AI providers on the phone: their endpoints, how each takes its key, and the request and
// response formats. Ported from the desktop's codecs (`src-tauri/src/ai/codec`) and tested
// against the same recorded responses. Calls are made without streaming.
//
// Nothing here sees a key: a request says which key it needs and how it goes on the wire
// (`auth`), and the native module (`modules/axis-ai`) adds it.

export type ProviderKind =
  "openai" | "anthropic" | "gemini" | "openrouter" | "ollama" | "lmstudio" | "custom" | "ondevice";

export const KIND_LABELS: Record<ProviderKind, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic (Claude)",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  ollama: "Ollama",
  lmstudio: "LM Studio",
  custom: "Other (OpenAI-compatible)",
  ondevice: "On this phone",
};

export const KINDS = Object.keys(KIND_LABELS) as ProviderKind[];

/** How a provider's key goes on the wire. */
export type AuthStyle = "bearer" | "x-api-key" | "x-goog-api-key" | "none";

// `ondevice` has no wire format: the OS runs the model (`onDevice.ts`, modules/axis-ondevice).
type Format = "responses" | "chat" | "anthropic" | "gemini" | "ondevice";

interface KindInfo {
  base: string;
  format: Format;
  auth: AuthStyle;
  /** Needs a key to work at all (custom endpoints may or may not). */
  needsKey: boolean;
}

const INFO: Record<ProviderKind, KindInfo> = {
  openai: {
    base: "https://api.openai.com/v1",
    format: "responses",
    auth: "bearer",
    needsKey: true,
  },
  anthropic: {
    base: "https://api.anthropic.com/v1",
    format: "anthropic",
    auth: "x-api-key",
    needsKey: true,
  },
  gemini: {
    base: "https://generativelanguage.googleapis.com/v1beta",
    format: "gemini",
    auth: "x-goog-api-key",
    needsKey: true,
  },
  openrouter: {
    base: "https://openrouter.ai/api/v1",
    format: "chat",
    auth: "bearer",
    needsKey: true,
  },
  ollama: { base: "http://localhost:11434/v1", format: "chat", auth: "bearer", needsKey: false },
  lmstudio: { base: "http://localhost:1234/v1", format: "chat", auth: "bearer", needsKey: false },
  custom: { base: "", format: "chat", auth: "bearer", needsKey: false },
  ondevice: { base: "", format: "ondevice", auth: "none", needsKey: false },
};

export interface ProviderConfig {
  /** Stable id: the kind, then `kind-2`… (as on the desktop, so `ai.models` lists match). */
  id: string;
  kind: ProviderKind;
  name: string;
  /** Empty = the provider's default endpoint. */
  baseUrl: string;
  enabled: boolean;
}

export const kindInfo = (kind: ProviderKind) => INFO[kind];
export const defaultBase = (kind: ProviderKind) => INFO[kind].base;
export const endpointOf = (p: ProviderConfig) => p.baseUrl.trim() || INFO[p.kind].base;
export const needsKey = (p: ProviderConfig) => INFO[p.kind].needsKey;
/** The phone's own model: no address, no key, no network. */
export const isOnDevice = (p: { kind: ProviderKind }) => p.kind === "ondevice";

export function uniqueId(kind: ProviderKind, taken: { id: string }[]): string {
  if (kind === "ondevice") return kind; // there is only one
  if (!taken.some((p) => p.id === kind)) return kind;
  for (let i = 2; ; i++) if (!taken.some((p) => p.id === `${kind}-${i}`)) return `${kind}-${i}`;
}

// ---- Requests ----

export interface AiMessage {
  role: "system" | "user" | "assistant";
  text: string;
}

export interface AiRequest {
  model: string;
  messages: AiMessage[];
  maxOutputTokens?: number;
}

export interface HttpCall {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  /** Which saved key to add, and how. `keyId` is null when none is sent. */
  keyId: string | null;
  auth: AuthStyle;
}

export interface Completion {
  text: string;
  model: string;
  usage?: { input: number; output: number };
}

export interface ModelInfo {
  id: string;
  name: string;
}

const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_MAX_TOKENS = 4096;
const JSON_HEADERS = { "content-type": "application/json" };

export const joinUrl = (base: string, path: string) =>
  `${base.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;

const geminiModel = (model: string) => `models/${model.replace(/^models\//, "")}`;

/** The call for one completion. `hasKey` says whether a key is saved for the provider. */
export function completionCall(p: ProviderConfig, hasKey: boolean, req: AiRequest): HttpCall {
  const { format, auth } = INFO[p.kind];
  if (format === "ondevice")
    throw new ProviderError("The phone's own model isn't called over HTTP.");
  const base = endpointOf(p);
  const key = hasKey ? { keyId: p.id, auth } : { keyId: null, auth: "none" as const };
  const system = req.messages.filter((m) => m.role === "system").map((m) => m.text);
  const turns = req.messages.filter((m) => m.role !== "system");
  const post = (path: string, body: unknown, headers: Record<string, string> = {}): HttpCall => ({
    url: joinUrl(base, path),
    method: "POST",
    headers: { ...JSON_HEADERS, ...headers },
    body: JSON.stringify(body),
    ...key,
  });
  switch (format) {
    case "responses":
      return post("responses", {
        model: req.model,
        input: req.messages.map((m) => ({
          role: m.role,
          content: [{ type: m.role === "assistant" ? "output_text" : "input_text", text: m.text }],
        })),
        // Don't keep conversations on OpenAI's side.
        store: false,
        ...(req.maxOutputTokens ? { max_output_tokens: req.maxOutputTokens } : {}),
      });
    case "chat":
      return post("chat/completions", {
        model: req.model,
        messages: req.messages.map((m) => ({ role: m.role, content: m.text })),
        ...(req.maxOutputTokens ? { max_tokens: req.maxOutputTokens } : {}),
      });
    case "anthropic":
      return post(
        "messages",
        {
          model: req.model,
          messages: turns.map((m) => ({
            role: m.role,
            content: [{ type: "text", text: m.text }],
          })),
          max_tokens: req.maxOutputTokens ?? ANTHROPIC_MAX_TOKENS,
          ...(system.length ? { system: system.join("\n\n") } : {}),
        },
        { "anthropic-version": ANTHROPIC_VERSION },
      );
    case "gemini":
      return post(`${geminiModel(req.model)}:generateContent`, {
        contents: turns.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.text }],
        })),
        ...(system.length
          ? { systemInstruction: { parts: system.map((text) => ({ text })) } }
          : {}),
        ...(req.maxOutputTokens
          ? { generationConfig: { maxOutputTokens: req.maxOutputTokens } }
          : {}),
      });
  }
}

/** The call that lists a provider's models (also the connection test). */
export function modelsCall(p: ProviderConfig, hasKey: boolean): HttpCall {
  const { format, auth } = INFO[p.kind];
  if (format === "ondevice")
    throw new ProviderError("The phone's own model isn't called over HTTP.");
  const path =
    format === "anthropic"
      ? "models?limit=1000"
      : format === "gemini"
        ? "models?pageSize=1000"
        : "models";
  return {
    url: joinUrl(endpointOf(p), path),
    method: "GET",
    headers: format === "anthropic" ? { "anthropic-version": ANTHROPIC_VERSION } : {},
    keyId: hasKey ? p.id : null,
    auth: hasKey ? auth : "none",
  };
}

// ---- Responses ----

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : 0);

export class ProviderError extends Error {}

/** The provider's own error message in a response body, if it has one. */
export function errorMessage(body: unknown): string | null {
  const e = obj(body).error;
  if (typeof e === "string") return e;
  const m = obj(e).message;
  return typeof m === "string" ? m : null;
}

/** Reads one completion; throws ProviderError with the provider's reason. */
export function parseCompletion(kind: ProviderKind, body: unknown): Completion {
  const b = obj(body);
  const err = errorMessage(b);
  if (err) throw new ProviderError(err);
  switch (INFO[kind].format) {
    case "responses": {
      if (b.status === "failed")
        throw new ProviderError(str(obj(b.error).message) || "response failed");
      const text = arr(b.output)
        .map(obj)
        .filter((item) => item.type === "message") // not reasoning summaries
        .flatMap((item) => arr(item.content).map(obj))
        .filter((c) => c.type === "output_text")
        .map((c) => str(c.text))
        .join("");
      const u = obj(b.usage);
      return {
        text,
        model: str(b.model),
        usage: b.usage ? { input: num(u.input_tokens), output: num(u.output_tokens) } : undefined,
      };
    }
    case "chat": {
      const choice = obj(arr(b.choices)[0]).message;
      if (!choice) throw new ProviderError("no choices in response");
      const content = obj(choice).content;
      const text =
        typeof content === "string"
          ? content
          : arr(content)
              .map((p) => str(obj(p).text))
              .join("");
      const u = obj(b.usage);
      return {
        text,
        model: str(b.model),
        usage: b.usage
          ? { input: num(u.prompt_tokens), output: num(u.completion_tokens) }
          : undefined,
      };
    }
    case "anthropic": {
      const text = arr(b.content)
        .map(obj)
        .filter((c) => c.type === "text") // not thinking blocks
        .map((c) => str(c.text))
        .join("");
      const u = obj(b.usage);
      return {
        text,
        model: str(b.model),
        usage: b.usage ? { input: num(u.input_tokens), output: num(u.output_tokens) } : undefined,
      };
    }
    case "ondevice":
      throw new ProviderError("The phone's own model doesn't answer over HTTP.");
    case "gemini": {
      const reason = str(obj(b.promptFeedback).blockReason);
      if (reason) throw new ProviderError(`prompt blocked by Gemini (${reason})`);
      const parts = arr(obj(obj(arr(b.candidates)[0]).content).parts).map(obj);
      const text = parts
        .filter((p) => p.thought !== true)
        .map((p) => str(p.text))
        .join("");
      const u = obj(b.usageMetadata);
      return {
        text,
        model: str(b.modelVersion),
        usage: b.usageMetadata
          ? { input: num(u.promptTokenCount), output: num(u.candidatesTokenCount) }
          : undefined,
      };
    }
  }
}

export function parseModels(kind: ProviderKind, body: unknown): ModelInfo[] {
  const b = obj(body);
  const format = INFO[kind].format;
  if (format === "gemini") {
    return arr(b.models)
      .map(obj)
      .filter((m) => arr(m.supportedGenerationMethods).includes("generateContent"))
      .map((m) => {
        const id = str(m.name).replace(/^models\//, "");
        return { id, name: str(m.displayName) || id };
      })
      .filter((m) => m.id);
  }
  return arr(b.data)
    .map(obj)
    .map((m) => {
      const id = str(m.id);
      return { id, name: str(format === "anthropic" ? m.display_name : m.name) || id };
    })
    .filter((m) => m.id)
    .sort((a, z) => a.name.localeCompare(z.name));
}
