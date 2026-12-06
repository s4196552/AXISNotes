// The Pomodoro timer's state, as pure functions of the time now (T-309). The store in
// pomodoro.ts holds one of these; nothing here reads the clock or starts a timer.

export type Phase = "focus" | "break";

export interface PomodoroState {
  phase: Phase;
  running: boolean;
  /** When the running session ends (ms since the epoch); null while stopped. */
  endsAt: number | null;
  /** What was left when paused (ms); null = the session's whole length. */
  left: number | null;
  /** Focus sessions finished since the app started. */
  rounds: number;
}

export interface Lengths {
  focusMinutes: number;
  breakMinutes: number;
}

export const IDLE: PomodoroState = {
  phase: "focus",
  running: false,
  endsAt: null,
  left: null,
  rounds: 0,
};

export const FOCUS_RANGE = { min: 1, max: 120 } as const;
export const BREAK_RANGE = { min: 1, max: 60 } as const;

/** A whole number of minutes inside `range` (a hand-edited config can hold anything). */
export function clampMinutes(value: number, range: { min: number; max: number }): number {
  if (!Number.isFinite(value)) return range.min;
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}

export function phaseMs(phase: Phase, lengths: Lengths): number {
  const minutes =
    phase === "focus"
      ? clampMinutes(lengths.focusMinutes, FOCUS_RANGE)
      : clampMinutes(lengths.breakMinutes, BREAK_RANGE);
  return minutes * 60_000;
}

export function remainingMs(s: PomodoroState, lengths: Lengths, now: number): number {
  if (s.running && s.endsAt !== null) return Math.max(0, s.endsAt - now);
  return s.left ?? phaseMs(s.phase, lengths);
}

/** How far through the session (0–1). */
export function progress(s: PomodoroState, lengths: Lengths, now: number): number {
  const total = phaseMs(s.phase, lengths);
  return Math.min(1, Math.max(0, 1 - remainingMs(s, lengths, now) / total));
}

export function start(s: PomodoroState, lengths: Lengths, now: number): PomodoroState {
  if (s.running) return s;
  return { ...s, running: true, endsAt: now + remainingMs(s, lengths, now), left: null };
}

export function pause(s: PomodoroState, lengths: Lengths, now: number): PomodoroState {
  if (!s.running) return s;
  return { ...s, running: false, endsAt: null, left: remainingMs(s, lengths, now) };
}

/** The session back to its full length, stopped. */
export function reset(s: PomodoroState): PomodoroState {
  return { ...s, running: false, endsAt: null, left: null };
}

/**
 * The session ended (or was skipped): on to the other phase, which starts at once when
 * `autoStart` is on. Finishing a focus session counts a round; skipping one doesn't.
 */
export function advance(
  s: PomodoroState,
  lengths: Lengths,
  now: number,
  opts: { autoStart: boolean; finished: boolean },
): PomodoroState {
  const phase: Phase = s.phase === "focus" ? "break" : "focus";
  const rounds = s.rounds + (s.phase === "focus" && opts.finished ? 1 : 0);
  return {
    phase,
    rounds,
    running: opts.autoStart,
    endsAt: opts.autoStart ? now + phaseMs(phase, lengths) : null,
    left: null,
  };
}

/** `mm:ss`, rounding up, so a session shows 25:00 until a whole second has passed. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** What the session-end message says. */
export function endMessage(ended: Phase, lengths: Lengths): string {
  if (ended === "focus") {
    const m = phaseMs("break", lengths) / 60_000;
    return `Focus session done. Time for a ${m}-minute break.`;
  }
  return "Break's over. Ready to focus?";
}
