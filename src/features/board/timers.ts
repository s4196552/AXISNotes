import { useSyncExternalStore } from "react";
import { currentVault } from "../files/unsavedWork";
import { notifySessionEnd } from "../pomodoro/pomodoro";

// Countdowns of the timers on freeforms (T-359). They belong to the app, not the page: one
// goes on when it is scrolled away or another file is open, and only its length is saved.

interface Countdown {
  minutes: number;
  /** Milliseconds left when it last started or paused. */
  left: number;
  /** When it ends; null while paused. */
  endsAt: number | null;
  timeout?: ReturnType<typeof setTimeout>;
}

/** The key of the timer `id` on the freeform at `path`. */
export const timerKey = (path: string, id: string) => `${currentVault() ?? ""}:${path}#${id}`;

const running = new Map<string, Countdown>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const stop = (key: string) => {
  clearTimeout(running.get(key)?.timeout);
  running.delete(key);
};

const get = (key: string, minutes: number) => {
  const t = running.get(key);
  return t?.minutes === minutes ? t : undefined;
};
const leftOf = (t: Countdown) => (t.endsAt === null ? t.left : Math.max(0, t.endsAt - Date.now()));

/** Start, pause or go on. `label` is what the message says when it is done. */
export function toggleTimer(key: string, minutes: number, label: string) {
  const t = get(key, minutes);
  if (t && t.endsAt !== null) {
    clearTimeout(t.timeout);
    running.set(key, { minutes, left: leftOf(t), endsAt: null });
  } else {
    const left = t ? t.left : minutes * 60_000;
    stop(key);
    const timeout = setTimeout(() => {
      running.delete(key);
      changed();
      notifySessionEnd(label ? `Time's up: ${label}` : "Time's up");
    }, left);
    running.set(key, { minutes, left, endsAt: Date.now() + left, timeout });
  }
  changed();
}

export function resetTimer(key: string) {
  stop(key);
  changed();
}

/** Stop the timers under `prefix`, except those still there with the same minutes. */
export function keepTimers(prefix: string, minutes: ReadonlyMap<string, number>) {
  for (const [key, t] of [...running])
    if (key.startsWith(prefix) && minutes.get(key.slice(prefix.length)) !== t.minutes)
      resetTimer(key);
}

/** Seconds left, and whether it is running, paused or not started. */
export function useCountdown(key: string, minutes: number) {
  // One string, so pausing shows at once: the seconds alone wouldn't have changed.
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      const tick = setInterval(listener, 250);
      return () => {
        listeners.delete(listener);
        clearInterval(tick);
      };
    },
    () => {
      const t = get(key, minutes);
      if (!t) return `ready ${minutes * 60}`;
      return `${t.endsAt === null ? "paused" : "running"} ${Math.ceil(leftOf(t) / 1000)}`;
    },
  );
  const [state, seconds] = now.split(" ") as ["ready" | "paused" | "running", string];
  return { seconds: Number(seconds), state };
}

export function clock(seconds: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const rest = `${two(Math.floor((seconds % 3600) / 60))}:${two(seconds % 60)}`;
  return h ? `${h}:${rest}` : rest;
}
