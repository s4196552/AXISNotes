import { create } from "zustand";
import { useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { getActiveEditor } from "../editor/activeEditor";
import { openChat, sendChat, useAgentChat } from "../agent/agentChat";
import { useAgentSettings } from "../agent/agentSettings";
import type { AgentVoiceView } from "../../ipc";
import type { VoiceEvent } from "../../ipc/voice";
import { type Listening, startListening } from "./stt";
import { Reader } from "./tts";
import { clampRate, speechChunks, speechText, tidyTranscript } from "./voiceModel";

// AXISVoice (T-312): talk to the Agent (what's heard goes to its Quick Chat) and have text
// read aloud (the Agent's replies, a note or the selection). Everything here runs in the
// main window; the Agent's window only shows the state and sends button presses.

export interface VoiceState {
  /** starting: opening the microphone; finishing: stopped, the last words settling. */
  listening: "off" | "starting" | "on" | "finishing";
  /** What has been heard so far in this session. */
  heard: string;
  /** Why listening failed or heard nothing. */
  error: string | null;
  /** Heard text put in the Agent's box instead of sent; `n` changes each time. */
  insert: { text: string; n: number } | null;
  /** The reading in progress. */
  reading: { label: string; paused: boolean; index: number; total: number } | null;
}

const IDLE: VoiceState = {
  listening: "off",
  heard: "",
  error: null,
  insert: null,
  reading: null,
};

export const useVoice = create<VoiceState>(() => IDLE);

const settings = () => useConfig.getState().config.plugins.voice;
const notify = (m: string) => useAppStore.getState().notify(m);

/** In "click to start" mode, listening ends this long after the speaker pauses. */
export const PAUSE_ENDS_MS = 2500;
/** …or this long after it starts if nothing is said at all. */
export const SILENCE_ENDS_MS = 10_000;

let session: Listening | null = null;
let token = 0;
let stopRequested = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function arm(ms: number) {
  clearTimeout(timer);
  timer = settings().mode === "hold" ? undefined : setTimeout(stopTalking, ms);
}

/** What the Agent's window shows for AXISVoice; null while the plugin is off. */
export function voiceView(): AgentVoiceView | null {
  const s = settings();
  if (!s.enabled) return null;
  const v = useVoice.getState();
  return {
    hold: s.mode === "hold",
    listening: v.listening !== "off",
    finishing: v.listening === "finishing",
    heard: v.heard,
    error: v.error,
    insert: v.insert,
    reading: v.reading !== null,
  };
}

/** Start listening; what's heard goes to the Agent's Quick Chat. */
export async function startTalking() {
  if (!settings().enabled || useVoice.getState().listening !== "off") return;
  if (useAgentSettings.getState().mode === "off") {
    notify("Turn the Agent on (Settings → Agent) to talk to it.");
    return;
  }
  stopReading();
  openChat();
  const mine = ++token;
  stopRequested = false;
  useVoice.setState({ listening: "starting", heard: "", error: null });
  const s = await startListening((e) => mine === token && onEvent(e));
  if (mine !== token) {
    s.abort();
    return;
  }
  session = s;
  if (stopRequested && useVoice.getState().listening !== "off") s.stop();
}

function onEvent(e: VoiceEvent) {
  if (e.kind === "started") {
    useVoice.setState({ listening: stopRequested ? "finishing" : "on" });
    arm(SILENCE_ENDS_MS);
  } else if (e.kind === "heard") {
    useVoice.setState({ heard: tidyTranscript(e.text) });
    if (e.settled && e.text.trim()) arm(PAUSE_ENDS_MS);
    else arm(SILENCE_ENDS_MS);
  } else if (e.kind === "done") {
    end();
    deliver(tidyTranscript(e.text));
  } else {
    end();
    useVoice.setState({ error: e.message });
  }
}

function end() {
  clearTimeout(timer);
  session = null;
  token++;
  useVoice.setState({ listening: "off", heard: "" });
}

function deliver(text: string) {
  if (!text) {
    useVoice.setState({
      error: "Nothing was heard. Try again, a little closer to the microphone.",
    });
    return;
  }
  openChat();
  if (settings().autoSend && !useAgentChat.getState().running) void sendChat(text);
  else useVoice.setState((s) => ({ insert: { text, n: (s.insert?.n ?? 0) + 1 } }));
}

/** Stop listening; what was heard is then sent (or put in the box). */
export function stopTalking() {
  clearTimeout(timer);
  const { listening } = useVoice.getState();
  if (listening === "off" || listening === "finishing") return;
  stopRequested = true;
  if (listening === "on") useVoice.setState({ listening: "finishing" });
  session?.stop();
}

export function toggleTalking() {
  if (useVoice.getState().listening === "off") void startTalking();
  else stopTalking();
}

/** Stop listening and drop what was heard (the plugin turned off, the app closing). */
export function cancelTalking() {
  clearTimeout(timer);
  heldKey = null;
  session?.abort();
  session = null;
  token++;
  useVoice.setState({ listening: "off", heard: "" });
}

let reader: Reader | null = null;

/** Read Markdown aloud with the chosen voice; replaces any reading in progress. */
export function readAloud(markdown: string, label: string) {
  if (!settings().enabled) return;
  stopReading();
  const pieces = speechChunks(speechText(markdown));
  if (!pieces.length) {
    notify("There's nothing to read aloud.");
    return;
  }
  const s = settings();
  const r: Reader = new Reader(pieces, {
    voice: s.voice,
    rate: clampRate(s.rate),
    onPiece: (index) => {
      if (reader === r)
        useVoice.setState((v) => (v.reading ? { reading: { ...v.reading, index } } : v));
    },
    onEnd: (error) => {
      if (reader !== r) return;
      reader = null;
      useVoice.setState({ reading: null });
      if (error) notify(error);
    },
  });
  reader = r;
  useVoice.setState({ reading: { label, paused: false, index: 0, total: pieces.length } });
  void r.start();
}

export function pauseReading() {
  const v = useVoice.getState().reading;
  if (!reader || !v || v.paused) return;
  reader.pause();
  useVoice.setState({ reading: { ...v, paused: true } });
}

export function resumeReading() {
  const v = useVoice.getState().reading;
  if (!reader || !v?.paused) return;
  useVoice.setState({ reading: { ...v, paused: false } });
  reader.resume();
}

export function toggleReadingPause() {
  if (useVoice.getState().reading?.paused) resumeReading();
  else pauseReading();
}

export function stopReading() {
  reader?.stop();
  reader = null;
  if (useVoice.getState().reading) useVoice.setState({ reading: null });
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** Read the editor's selection aloud, or the whole open note if nothing is selected. */
export function readCurrent() {
  const active = getActiveEditor();
  if (!active) {
    notify("Open a note to read it aloud.");
    return;
  }
  const { state } = active.view;
  const sel = state.selection.main;
  if (!sel.empty) readAloud(state.sliceDoc(sel.from, sel.to), "Selection");
  else readAloud(state.doc.toString(), nameOf(active.path));
}

/** Read the Agent's last answer aloud. */
export function readAgentAnswer() {
  const { answer } = useAgentChat.getState();
  if (answer.trim()) readAloud(answer, "The Agent's reply");
}

/** Everything AXISVoice runs, stopped (the plugin turned off). */
export function stopVoice() {
  cancelTalking();
  stopReading();
  useVoice.setState(IDLE);
}

/** In hold-to-talk mode, the key of the shortcut being held. */
let heldKey: string | null = null;

/**
 * The talk command. `key`: the key that ran it (its shortcut), for hold-to-talk; null from
 * the palette or the ribbon, which start or stop listening.
 */
export function talkShortcut(key: string | null) {
  if (!settings().enabled) return;
  if (settings().mode !== "hold" || key === null) {
    toggleTalking();
    return;
  }
  if (useVoice.getState().listening !== "off") return;
  heldKey = (key === " " ? "space" : key).toLowerCase();
  void startTalking();
}

/** A key let go (null: the window lost focus): ends hold-to-talk if it was the shortcut's. */
export function talkKeyUp(key: string | null) {
  if (!heldKey) return;
  if (key !== null) {
    const k = key === " " ? "space" : key.toLowerCase();
    if (k !== heldKey && !["control", "shift", "alt", "meta"].includes(k)) return;
  }
  heldKey = null;
  stopTalking();
}
