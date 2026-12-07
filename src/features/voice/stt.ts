import {
  nativeListen,
  nativeStopListening,
  nativeVoiceSupport,
  type VoiceEvent,
  type VoiceSupport,
} from "../../ipc/voice";
import { browserListenError, NO_LISTENING } from "./voiceModel";

// AXISVoice's speech to text (T-312): one listening session at a time, from the app's
// on-device Windows recognizer, or (outside the app) the browser's speech recognition.
// Both report the same events (see `VoiceEvent`).

export interface Listening {
  /** Stop: the last words settle, then `done`. */
  stop(): void;
  /** Stop at once; no more events. */
  abort(): void;
}

export interface Engine {
  /** "device" = on this computer; "browser" = the browser's (may use an online service). */
  kind: "device" | "browser";
  name: string;
}

interface BrowserRecognitionResult {
  readonly isFinal: boolean;
  readonly 0: { transcript: string };
}
interface BrowserRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<BrowserRecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => BrowserRecognition;

function browserRecognition(): RecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

let support: Promise<VoiceSupport | null> | null = null;
/** For tests: check again next time. */
export function resetEngineCache() {
  support = null;
}

/** The engine that will listen, or why there's none. */
export async function listeningEngine(): Promise<Engine | { unavailable: string }> {
  support ??= nativeVoiceSupport();
  const native = await support;
  if (native) {
    if (native.available) return { kind: "device", name: native.engine };
    return { unavailable: native.reason ?? NO_LISTENING };
  }
  if (browserRecognition()) return { kind: "browser", name: "The browser's speech recognition" };
  return { unavailable: NO_LISTENING };
}

/** Start listening. Events go to `onEvent`; `done` or `error` is always last. */
export async function startListening(onEvent: (e: VoiceEvent) => void): Promise<Listening> {
  const engine = await listeningEngine();
  if ("unavailable" in engine) {
    onEvent({ kind: "error", code: "unavailable", message: engine.unavailable });
    return { stop() {}, abort() {} };
  }
  return engine.kind === "device" ? listenOnDevice(onEvent) : listenInBrowser(onEvent);
}

async function listenOnDevice(onEvent: (e: VoiceEvent) => void): Promise<Listening> {
  const session = crypto.randomUUID();
  let over = false;
  const emit = (e: VoiceEvent) => {
    if (over) return;
    if (e.kind === "done" || e.kind === "error") over = true;
    onEvent(e);
  };
  try {
    await nativeListen(session, emit);
  } catch (e) {
    emit({
      kind: "error",
      code: "failed",
      message: (e as { message?: string })?.message ?? String(e),
    });
  }
  return {
    stop: () => void nativeStopListening(session).catch(() => {}),
    abort: () => {
      over = true;
      void nativeStopListening(session).catch(() => {});
    },
  };
}

function listenInBrowser(onEvent: (e: VoiceEvent) => void): Listening {
  const Ctor = browserRecognition()!;
  const rec = new Ctor();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = navigator.language || "en-US";
  let over = false;
  let text = "";
  let failed: VoiceEvent | null = null;
  const emit = (e: VoiceEvent) => {
    if (over) return;
    if (e.kind === "done" || e.kind === "error") over = true;
    onEvent(e);
  };
  rec.onstart = () => emit({ kind: "started" });
  rec.onresult = (e) => {
    let settled = true;
    const parts: string[] = [];
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i]!;
      parts.push(r[0].transcript.trim());
      if (!r.isFinal) settled = false;
    }
    text = parts.filter(Boolean).join(" ");
    emit({ kind: "heard", text, settled });
  };
  rec.onerror = (e) => {
    // "no-speech" and "aborted" just end the session.
    if (e.error === "no-speech" || e.error === "aborted") return;
    failed = { kind: "error", ...browserListenError(e.error) };
  };
  rec.onend = () => emit(failed ?? { kind: "done", text });
  try {
    rec.start();
  } catch (e) {
    emit({ kind: "error", code: "failed", message: String(e) });
  }
  return {
    stop: () => rec.stop(),
    abort: () => {
      over = true;
      rec.abort();
    },
  };
}
