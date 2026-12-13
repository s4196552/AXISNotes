import type { AiRule } from "@axis/ipc/types";
import { NO_ON_DEVICE, unavailableReason, type OnDeviceStatus } from "./onDevice";
import { endpointOf, isOnDevice, needsKey, type ProviderConfig } from "./providers";
import { allows, allowlistsFor, ruleForNote, stricter, type VaultAiRules } from "./rules";
import { KIND_LABELS } from "./providers";
import type { AiTask, PhoneAiSettings, PhoneProvider } from "./settings";

// Which provider and model may take a request, given the notes in it. The phone's copy of
// the desktop's candidate check (`candidates` in src-tauri/src/ai/service.rs).

export interface Source {
  path: string;
  text: string;
}

/** What the platform says about an endpoint (the native module's own URL parser). */
export interface EndpointInfo {
  origin: string;
  /** Requests stay on this phone (localhost). Not proof of on-device inference. */
  local: boolean;
  /**
   * The model runs on this phone, in the OS (Gemini Nano, Apple's on-device model). Only
   * the on-device provider is this: a localhost server could pass the request on.
   */
  onDevice?: boolean;
  /** Why the endpoint can't be used; empty when it can. */
  problem: string;
}

export interface Candidate {
  provider: PhoneProvider;
  model: string;
  endpoint: EndpointInfo;
  /** A key saved for this endpoint is sent with the request. */
  withKey: boolean;
}

export type Plan =
  | { ok: true; rule: AiRule; candidates: Candidate[]; skipped: string[] }
  | { ok: false; rule: AiRule; message: string };

export interface GateInput {
  task: AiTask;
  settings: PhoneAiSettings;
  rules: VaultAiRules;
  sources: Source[];
  endpoint: (url: string) => EndpointInfo;
  /** The origin each provider's saved key is bound to (absent: no key). */
  keyOrigins: Map<string, string>;
  /** Whether the phone's own model can run now (absent: it can't). */
  onDevice?: OnDeviceStatus;
}

/** Where the on-device provider's requests go: nowhere off the phone. */
export const ON_DEVICE_ENDPOINT: EndpointInfo = {
  origin: "ondevice:",
  local: true,
  onDevice: true,
  problem: "",
};

const label = (p: ProviderConfig) => p.name || KIND_LABELS[p.kind];
const notesLabel = (paths: string[]) =>
  paths.length === 1 ? `“${paths[0]}”` : `${paths.length} of these notes`;

export function plan(input: GateInput): Plan {
  const { settings, rules, sources } = input;
  let rule: AiRule = "any";
  const never: string[] = [];
  for (const s of sources) {
    const r = ruleForNote(rules.folders, s.path, s.text);
    if (r === "never") never.push(s.path);
    rule = stricter(rule, r);
  }
  if (rule === "never")
    return {
      ok: false,
      rule,
      message: `${notesLabel(never)} ${never.length === 1 ? "is" : "are"} marked “AI: never”, so this isn't sent to any AI.`,
    };

  // Every allowlist that applies to any note; a model must be on all of them.
  const lists: { at: string; list: string[] }[] = [];
  for (const s of sources)
    for (const l of allowlistsFor(rules.models, s.path))
      if (!lists.some((x) => x.at === l.at)) lists.push(l);

  const chosen = settings.tasks[input.task];
  const chain: { provider: PhoneProvider; model: string }[] = [];
  const add = (id: string, model: string | undefined) => {
    const p = settings.providers.find((x) => x.id === id);
    if (p && p.enabled && !chain.some((c) => c.provider.id === id))
      chain.push({ provider: p, model: (model || p.model).trim() });
  };
  if (chosen) add(chosen.provider, chosen.model);
  for (const id of settings.fallback) add(id, undefined);
  if (!chain.length)
    return {
      ok: false,
      rule,
      message: settings.providers.length
        ? "Choose a provider for this in Settings → AI."
        : "No AI provider is set up. Add one in Settings → AI.",
    };

  const candidates: Candidate[] = [];
  const skipped: string[] = [];
  for (const { provider, model: chosenModel } of chain) {
    const name = label(provider);
    if (isOnDevice(provider)) {
      // No address, key or network. Its model is whatever the phone has, under one stable
      // name per platform (onDevice.ts), so allowlists can name it.
      const status = input.onDevice ?? NO_ON_DEVICE;
      const why = unavailableReason(status);
      if (why) {
        skipped.push(`${name}: ${why}`);
        continue;
      }
      const blocked = lists.find((l) => !allows(l.list, provider.id, status.model));
      if (blocked) {
        skipped.push(`${status.model} (${name}) isn't allowed for notes in “${blocked.at || "/"}”`);
        continue;
      }
      candidates.push({
        provider,
        model: status.model,
        endpoint: ON_DEVICE_ENDPOINT,
        withKey: false,
      });
      continue;
    }
    const model = chosenModel;
    const endpoint = input.endpoint(endpointOf(provider));
    if (endpoint.problem) {
      skipped.push(`${name}: ${endpoint.problem}`);
      continue;
    }
    if (rule === "local" && !endpoint.local) {
      skipped.push(`${name} isn't on this phone`);
      continue;
    }
    const keyOrigin = input.keyOrigins.get(provider.id);
    const withKey = keyOrigin !== undefined && keyOrigin === endpoint.origin;
    if (needsKey(provider) && !withKey) {
      skipped.push(
        keyOrigin === undefined
          ? `${name} has no API key`
          : `${name}'s key was saved for another address`,
      );
      continue;
    }
    if (!model) {
      skipped.push(`${name} has no model chosen`);
      continue;
    }
    const blocked = lists.find((l) => !allows(l.list, provider.id, model));
    if (blocked) {
      skipped.push(`${model} (${name}) isn't allowed for notes in “${blocked.at || "/"}”`);
      continue;
    }
    candidates.push({ provider, model, endpoint, withKey });
  }
  if (candidates.length) return { ok: true, rule, candidates, skipped };

  const why = skipped.join("; ");
  if (lists.length) {
    const allowed = lists
      .map((l) => `“${l.at || "/"}” allows ${l.list.length ? l.list.join(", ") : "no models"}`)
      .join("; ");
    return {
      ok: false,
      rule,
      message: `Not sent: ${allowed}, and none of those can take this (${why}).`,
    };
  }
  if (rule === "local")
    return {
      ok: false,
      rule,
      message: `${sources.length === 1 ? "This note is" : "These notes are"} for local models only, and no provider on this phone can take it (${why}).`,
    };
  return { ok: false, rule, message: `No provider can take this: ${why}.` };
}

/** About how many tokens the text is (4 characters each, rounded up). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** Where a candidate's request goes, in words. */
export function destination(c: Candidate): string {
  if (c.endpoint.onDevice) return "this phone's own model, offline";
  if (c.endpoint.local) return "a server on this phone";
  const host = c.endpoint.origin.replace(/^\w+:\/\//, "").replace(/:(443|80)$/, "");
  return `${host}, over the internet`;
}
