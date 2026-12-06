import { describe, expect, it } from "vitest";
import {
  advance,
  clampMinutes,
  endMessage,
  FOCUS_RANGE,
  formatClock,
  IDLE,
  pause,
  phaseMs,
  progress,
  remainingMs,
  reset,
  start,
} from "./pomodoroModel";

const L = { focusMinutes: 25, breakMinutes: 5 };
const MIN = 60_000;

describe("Pomodoro model", () => {
  it("starts a full focus session and counts down", () => {
    const s = start(IDLE, L, 1000);
    expect(s).toMatchObject({ phase: "focus", running: true, endsAt: 1000 + 25 * MIN });
    expect(remainingMs(s, L, 1000 + MIN)).toBe(24 * MIN);
    expect(progress(s, L, 1000 + 12.5 * MIN)).toBeCloseTo(0.5);
  });

  it("pauses with the time left and resumes from it", () => {
    const paused = pause(start(IDLE, L, 0), L, 10 * MIN);
    expect(paused).toMatchObject({ running: false, endsAt: null, left: 15 * MIN });
    // Changing the length while paused doesn't change what was left.
    expect(remainingMs(paused, { ...L, focusMinutes: 50 }, 99 * MIN)).toBe(15 * MIN);
    expect(start(paused, L, 100 * MIN).endsAt).toBe(115 * MIN);
  });

  it("follows the settings until a session starts", () => {
    expect(remainingMs(IDLE, { ...L, focusMinutes: 40 }, 0)).toBe(40 * MIN);
  });

  it("resets the session to its full length, stopped", () => {
    const s = reset(pause(start(IDLE, L, 0), L, MIN));
    expect(s).toMatchObject({ running: false, left: null, phase: "focus" });
  });

  it("moves to a break when focus ends, counting the round", () => {
    const s = advance(start(IDLE, L, 0), L, 25 * MIN, { autoStart: false, finished: true });
    expect(s).toMatchObject({ phase: "break", running: false, rounds: 1, endsAt: null });
    expect(remainingMs(s, L, 0)).toBe(5 * MIN);
  });

  it("starts the next session at once with auto-start", () => {
    const s = advance(start(IDLE, L, 0), L, 25 * MIN, { autoStart: true, finished: true });
    expect(s).toMatchObject({ phase: "break", running: true, endsAt: 30 * MIN });
    const back = advance(s, L, 30 * MIN, { autoStart: true, finished: true });
    expect(back).toMatchObject({ phase: "focus", rounds: 1, endsAt: 55 * MIN });
  });

  it("doesn't count a skipped focus session", () => {
    expect(advance(IDLE, L, 0, { autoStart: false, finished: false }).rounds).toBe(0);
  });

  it("keeps lengths in range", () => {
    expect(clampMinutes(0, FOCUS_RANGE)).toBe(1);
    expect(clampMinutes(500, FOCUS_RANGE)).toBe(120);
    expect(clampMinutes(Number.NaN, FOCUS_RANGE)).toBe(1);
    expect(clampMinutes(24.6, FOCUS_RANGE)).toBe(25);
    expect(phaseMs("focus", { focusMinutes: -3, breakMinutes: 5 })).toBe(MIN);
  });

  it("formats the time left, rounding up", () => {
    expect(formatClock(25 * MIN)).toBe("25:00");
    expect(formatClock(25 * MIN - 1)).toBe("25:00");
    expect(formatClock(61_000)).toBe("01:01");
    expect(formatClock(-5)).toBe("00:00");
  });

  it("says what comes next", () => {
    expect(endMessage("focus", L)).toBe("Focus session done. Time for a 5-minute break.");
    expect(endMessage("break", L)).toBe("Break's over. Ready to focus?");
  });
});
