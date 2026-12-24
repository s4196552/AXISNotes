import { create } from "zustand";
import { useEffect, useState } from "react";
import { useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import {
  advance,
  endMessage,
  IDLE,
  type Lengths,
  pause,
  type PomodoroState,
  reset,
  start,
} from "./pomodoroModel";

// The Pomodoro plugin's timer (T-309). The state lives here; PomodoroHost (mounted only
// while the plugin is on) ends each session on time, so a turned-off plugin runs nothing.

export const usePomodoro = create<PomodoroState>(() => IDLE);

const settings = () => useConfig.getState().config.plugins.pomodoro;
const lengths = (): Lengths => {
  const s = settings();
  return { focusMinutes: s.focusMinutes, breakMinutes: s.breakMinutes };
};

export function startPomodoro() {
  usePomodoro.setState((s) => start(s, lengths(), Date.now()), true);
}

export function pausePomodoro() {
  usePomodoro.setState((s) => pause(s, lengths(), Date.now()), true);
}

export function togglePomodoro() {
  if (usePomodoro.getState().running) pausePomodoro();
  else startPomodoro();
}

export function resetPomodoro() {
  usePomodoro.setState((s) => reset(s), true);
}

/** Skip to the other phase, stopped (a skipped focus session doesn't count). */
export function skipPomodoro() {
  usePomodoro.setState(
    (s) => advance(s, lengths(), Date.now(), { autoStart: false, finished: false }),
    true,
  );
}

/** The running session reached its end: move on, and tell the user if they asked. */
export function finishSession() {
  const before = usePomodoro.getState();
  if (!before.running) return;
  const cfg = settings();
  usePomodoro.setState(
    advance(before, lengths(), Date.now(), { autoStart: cfg.autoStart, finished: true }),
    true,
  );
  if (cfg.notify) notifySessionEnd(endMessage(before.phase, lengths()));
}

export function notifySessionEnd(message: string) {
  useAppStore.getState().notify(message);
  void playChime();
  void flashTaskbar();
}

/** Two soft bell tones, made with Web Audio (nothing to load). */
async function playChime() {
  const Ctx =
    typeof window === "undefined"
      ? undefined
      : (window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctx) return;
  try {
    const ctx = new Ctx();
    const t0 = ctx.currentTime + 0.02;
    [
      [880, 0],
      [1318.5, 0.28],
    ].forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq!;
      gain.gain.setValueAtTime(0, t0 + at!);
      gain.gain.linearRampToValueAtTime(0.25, t0 + at! + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at! + 1.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at!);
      osc.stop(t0 + at! + 1.5);
    });
    setTimeout(() => void ctx.close().catch(() => {}), 2200);
  } catch {
    // No audio device: the message still shows.
  }
}

/** Flash the app's taskbar button when another app is in front. */
async function flashTaskbar() {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  if (document.hasFocus()) return;
  try {
    const { getCurrentWindow, UserAttentionType } = await import("@tauri-apps/api/window");
    await getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  } catch {
    // Not allowed or not supported: the message and chime are enough.
  }
}

/** The time now, updated a few times a second while `running` (for the countdown). */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 250);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [running]);
  return now;
}
