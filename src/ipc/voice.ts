import { Channel, invoke } from "@tauri-apps/api/core";

// AXISVoice's on-device speech recognition (T-312). In the app the Rust core listens with
// Windows' own dictation recognizer (src-tauri/src/voice.rs): nothing leaves the computer
// and no AI provider is involved. Outside the app (a browser) there is none, and AXISVoice
// uses the browser's speech recognition instead.

/** What a listening session reports, in order: started, heard…, then done or error. */
export type VoiceEvent =
  | { kind: "started" }
  | { kind: "heard"; text: string; settled: boolean }
  | { kind: "done"; text: string }
  | {
      kind: "error";
      code: "unavailable" | "denied" | "mic" | "failed" | (string & {});
      message: string;
    };

export interface VoiceSupport {
  available: boolean;
  /** The recognizer's name, for Settings. */
  engine: string;
  reason: string | null;
}

const inTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** On-device recognition in the app, or null outside it (use the browser's). */
export async function nativeVoiceSupport(): Promise<VoiceSupport | null> {
  if (!inTauri()) return null;
  try {
    return await invoke<VoiceSupport>("voice_support");
  } catch {
    return null;
  }
}

/** Start listening; events go to `onEvent` until `done` or `error`. */
export async function nativeListen(session: string, onEvent: (e: VoiceEvent) => void) {
  const channel = new Channel<VoiceEvent>();
  channel.onmessage = onEvent;
  await invoke("voice_listen_start", { session, onEvent: channel });
}

/** Stop listening: the last words settle, then `done` arrives. */
export async function nativeStopListening(session: string) {
  await invoke("voice_listen_stop", { session });
}
