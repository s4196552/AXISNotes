import type { AiRule } from "@axis/ipc/types";
import { markText } from "@axis/lib/aiAccess";
import type { VaultFs } from "../fs";
import {
  destination,
  estimateTokens,
  plan,
  type Candidate,
  type EndpointInfo,
  type Plan,
  type Source,
} from "./gate";
import {
  NO_ON_DEVICE,
  onDeviceRequest,
  readStatus,
  statusLine,
  type OnDeviceRunner,
  type OnDeviceStatus,
} from "./onDevice";
import {
  completionCall,
  endpointOf,
  isOnDevice,
  errorMessage,
  modelsCall,
  parseCompletion,
  parseModels,
  ProviderError,
  type AiMessage,
  type Completion,
  type HttpCall,
  type ModelInfo,
} from "./providers";
import { loadAiRules } from "./rules";
import type { AiTask, LogEntry, PhoneAiSettings, PhoneProvider } from "./settings";

// Running an AI request from the phone: read the notes and the vault's rules fresh, pick
// the provider the rules allow, send through the native module, and fall back in order.

/** The native module (or the web preview's stand-in). It holds the keys; this code never does. */
export interface AiTransport {
  endpoint(url: string): EndpointInfo;
  keyOrigin(providerId: string): Promise<string | null>;
  send(call: HttpCall): Promise<{ status: number; body: string }>;
  /** The phone's own model (modules/axis-ondevice); absent where there is none. */
  onDevice?: OnDeviceRunner | null;
}

/**
 * Whether the phone's own model can run now. Asked only when an on-device provider is
 * turned on, so a phone that doesn't use it never touches the OS's model service.
 */
export async function onDeviceStatus(
  transport: AiTransport,
  providers: PhoneProvider[],
): Promise<OnDeviceStatus | undefined> {
  if (!providers.some((p) => p.enabled && isOnDevice(p))) return undefined;
  if (!transport.onDevice) return NO_ON_DEVICE;
  try {
    return readStatus(await transport.onDevice.status());
  } catch (e) {
    return {
      ...NO_ON_DEVICE,
      detail: `The phone's own model couldn't be checked (${e instanceof Error ? e.message : String(e)}).`,
    };
  }
}

export interface Prepared {
  plan: Plan;
  sources: Source[];
  messages: AiMessage[];
  /** About how many input tokens the request is. */
  tokens: number;
}

export async function keyOrigins(
  transport: AiTransport,
  providers: PhoneProvider[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const p of providers) {
    const origin = await transport.keyOrigin(p.id).catch(() => null);
    if (origin) out.set(p.id, origin);
  }
  return out;
}

/**
 * Reads the notes and the vault's rules now and works out where a request would go.
 * Rules that can't be read become a refusal.
 */
export async function prepare(opts: {
  fs: VaultFs;
  transport: AiTransport;
  settings: PhoneAiSettings;
  task: AiTask;
  paths: string[];
  messages: (sources: Source[]) => AiMessage[];
}): Promise<Prepared> {
  const sources: Source[] = [];
  for (const path of opts.paths) sources.push({ path, text: await opts.fs.read(path) });
  let p: Plan;
  try {
    const rules = await loadAiRules(opts.fs);
    p = plan({
      task: opts.task,
      settings: opts.settings,
      rules,
      sources,
      endpoint: (url) => opts.transport.endpoint(url),
      keyOrigins: await keyOrigins(opts.transport, opts.settings.providers),
      onDevice: await onDeviceStatus(opts.transport, opts.settings.providers),
    });
  } catch (e) {
    p = { ok: false, rule: "never", message: e instanceof Error ? e.message : String(e) };
  }
  const messages = opts.messages(sources);
  const tokens = estimateTokens(messages.map((m) => m.text).join("\n"));
  return { plan: p, sources, messages, tokens };
}

export interface Answer {
  completion: Completion;
  via: Candidate;
  /** The strictest rule of the notes it came from: output saved as a note keeps it. */
  rule: AiRule;
  /** The notes as they were sent. */
  sources: Source[];
}

export class AiBlocked extends Error {}

/**
 * Sends a request. Everything is checked again first, so a rule or note that changed
 * since `prepare` is honoured; what's sent is built from the notes as read now.
 */
export async function send(opts: {
  fs: VaultFs;
  transport: AiTransport;
  settings: PhoneAiSettings;
  task: AiTask;
  paths: string[];
  messages: (sources: Source[]) => AiMessage[];
  maxOutputTokens?: number;
  log?: (entries: LogEntry[]) => void;
  now?: () => Date;
}): Promise<Answer> {
  const now = opts.now ?? (() => new Date());
  const ready = await prepare(opts);
  const entries: LogEntry[] = [];
  const entry = (c: Candidate | null, outcome: LogEntry["outcome"], detail?: string) =>
    entries.push({
      at: now().toISOString(),
      task: opts.task,
      provider: c?.provider.id ?? "",
      model: c?.model ?? "",
      host: c ? destination(c) : "",
      notes: opts.paths.length,
      inputTokens: ready.tokens,
      outcome,
      ...(detail ? { detail } : {}),
    });
  try {
    if (!ready.plan.ok) {
      entry(null, "blocked", ready.plan.message);
      throw new AiBlocked(ready.plan.message);
    }
    const failures: string[] = [];
    for (const c of ready.plan.candidates) {
      try {
        const completion = await complete(opts.transport, c, {
          model: c.model,
          messages: ready.messages,
          maxOutputTokens: opts.maxOutputTokens,
        });
        entry(c, "sent");
        return { completion, via: c, rule: ready.plan.rule, sources: ready.sources };
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        entry(c, "failed", why);
        failures.push(`${c.provider.name}: ${why}`);
      }
    }
    throw new ProviderError(failures.join("\n"));
  } finally {
    if (entries.length) opts.log?.(entries);
  }
}

async function complete(
  transport: AiTransport,
  c: Candidate,
  req: Parameters<typeof completionCall>[2],
): Promise<Completion> {
  if (isOnDevice(c.provider)) {
    if (!transport.onDevice) throw new ProviderError(NO_ON_DEVICE.detail);
    // The native side loads the model for this request and releases it afterwards.
    const res = await transport.onDevice.generate(
      onDeviceRequest(req.messages, req.maxOutputTokens),
    );
    const text = typeof res.text === "string" ? res.text : "";
    if (!text.trim()) throw new ProviderError("The answer was empty.");
    return {
      text,
      model: c.model,
      usage:
        typeof res.inputTokens === "number" && typeof res.outputTokens === "number"
          ? { input: res.inputTokens, output: res.outputTokens }
          : undefined,
    };
  }
  const res = await transport.send(completionCall(c.provider, c.withKey, req));
  const body = parseBody(res.body);
  if (res.status < 200 || res.status >= 300)
    throw new ProviderError(errorMessage(body) ?? `The provider answered ${res.status}.`);
  const completion = parseCompletion(c.provider.kind, body);
  if (!completion.text.trim()) throw new ProviderError("The answer was empty.");
  return { ...completion, model: completion.model || c.model };
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** Lists a provider's models; also tests that its address and key work. */
export async function listModels(
  transport: AiTransport,
  provider: PhoneProvider,
): Promise<ModelInfo[]> {
  if (isOnDevice(provider)) {
    const status = (await onDeviceStatus(transport, [{ ...provider, enabled: true }]))!;
    if (status.state !== "available") throw new ProviderError(statusLine(status));
    return [{ id: status.model, name: status.engine || status.model }];
  }
  const endpoint = transport.endpoint(endpointOf(provider));
  if (endpoint.problem) throw new ProviderError(endpoint.problem);
  const origin = await transport.keyOrigin(provider.id).catch(() => null);
  const res = await transport.send(modelsCall(provider, origin === endpoint.origin));
  const body = parseBody(res.body);
  if (res.status < 200 || res.status >= 300)
    throw new ProviderError(errorMessage(body) ?? `The provider answered ${res.status}.`);
  return parseModels(provider.kind, body);
}

/** An answer as a note's text: it keeps the privacy of the notes it came from. */
export function answerNote(path: string, answer: Answer, body: string): string {
  return markText(path, body.endsWith("\n") ? body : body + "\n", answer.rule);
}
