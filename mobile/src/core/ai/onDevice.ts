import type { AiMessage } from "./providers";

// The phone's own model: Gemini Nano through Android AICore (ML Kit GenAI Prompt API), or
// Apple's on-device Foundation Models on iOS. Inference runs in the OS, on the phone, with
// no network and no key. The native side is `modules/axis-ondevice`; this file holds what
// the rest of the AI code needs to know about it, and stays platform-free for tests.
//
// Naming, for the vault's `ai.models` allowlists: the provider id is always `ondevice`
// (there is at most one), and the model is a stable name per platform, not the OS's
// changing build name (`nano-v4-fast` and the like):
//
//   ondevice/gemini-nano       Android, Gemini Nano through AICore
//   ondevice/apple-foundation  iOS 26+, Apple Intelligence's on-device model
//   ondevice/*                 either
//
// A provider of any other kind can never take the id `ondevice` (see `parseAiSettings`), so
// an allowlist entry for it can only ever mean the phone's own model.

export const ON_DEVICE_ID = "ondevice";

export const ON_DEVICE_MODELS = {
  android: "gemini-nano",
  ios: "apple-foundation",
} as const;

export type OnDeviceState =
  /** Ready to run now. */
  | "available"
  /** Supported, but the OS hasn't got the model yet; the user can start the download. */
  | "downloadable"
  /** The OS is fetching or preparing the model. */
  | "downloading"
  /** This phone, its OS or its settings can't run it. `detail` says why. */
  | "unavailable";

export interface OnDeviceStatus {
  state: OnDeviceState;
  /** The stable model name (`gemini-nano`, `apple-foundation`); empty if there is none. */
  model: string;
  /** What the OS calls the model it runs (for display only), when known. */
  engine: string;
  /** Why it can't run, or what to do next. Empty when it's ready. */
  detail: string;
}

export interface OnDeviceRequest {
  /** Instructions for the model (the system message). */
  system: string;
  /** Everything else, as one prompt. */
  prompt: string;
  maxOutputTokens?: number;
}

export interface OnDeviceResult {
  text: string;
  /** What the OS called the model that answered (display only). */
  engine: string;
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * The native side. Every call loads what it needs and releases it before returning: the
 * model isn't kept in memory between requests, and nothing runs at startup.
 */
export interface OnDeviceRunner {
  status(): Promise<OnDeviceStatus>;
  /** Asks the OS to fetch the model; resolves with the status once that ends. */
  download(): Promise<OnDeviceStatus>;
  generate(request: OnDeviceRequest): Promise<OnDeviceResult>;
}

/** The status when there's no native side at all (the web preview, Expo Go). */
export const NO_ON_DEVICE: OnDeviceStatus = {
  state: "unavailable",
  model: "",
  engine: "",
  detail: "The phone's own model needs the AXISNotes app (not the preview or Expo Go).",
};

/** A status from the native side, checked: anything unexpected reads as unavailable. */
export function readStatus(raw: unknown): OnDeviceStatus {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const states: OnDeviceState[] = ["available", "downloadable", "downloading", "unavailable"];
  const state = states.includes(o.state as OnDeviceState)
    ? (o.state as OnDeviceState)
    : "unavailable";
  const model = str(o.model);
  return {
    // A model with no stable name can't be matched against allowlists, so it isn't used.
    state: state === "available" && !model ? "unavailable" : state,
    model,
    engine: str(o.engine),
    detail: str(o.detail) || (state === "available" ? "" : "The phone's own model isn't ready."),
  };
}

/** Why a status keeps the phone's model from taking a request (empty when it can). */
export function unavailableReason(status: OnDeviceStatus): string {
  switch (status.state) {
    case "available":
      return "";
    case "downloadable":
      return "its model isn't downloaded yet (Settings → AI → On this phone)";
    case "downloading":
      return "its model is still downloading";
    case "unavailable":
      return status.detail || "it isn't available on this phone";
  }
}

/**
 * Messages as one on-device request. The phone's tasks send instructions and one note,
 * so the system messages become the instructions and the rest the prompt; a longer
 * conversation is written out turn by turn.
 */
export function onDeviceRequest(messages: AiMessage[], maxOutputTokens?: number): OnDeviceRequest {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.text)
    .join("\n\n");
  const turns = messages.filter((m) => m.role !== "system");
  const prompt =
    turns.length === 1
      ? turns[0]!.text
      : turns.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`).join("\n\n");
  return { system, prompt, ...(maxOutputTokens ? { maxOutputTokens } : {}) };
}

/** How the settings screen describes the phone's model. */
export function statusLine(status: OnDeviceStatus): string {
  switch (status.state) {
    case "available":
      return `Ready${status.engine ? ` (${status.engine})` : ""} · runs on this phone, offline`;
    case "downloadable":
      return "Supported · the model needs downloading first";
    case "downloading":
      return "The model is downloading";
    case "unavailable":
      return status.detail || "Not available on this phone";
  }
}
