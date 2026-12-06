import { Pause, Play, RotateCcw, Settings2, SkipForward } from "lucide-react";
import { useConfig } from "../../app/config";
import { useUi } from "../commands/ui";
import { resetPomodoro, skipPomodoro, togglePomodoro, useNow, usePomodoro } from "./pomodoro";
import { formatClock, phaseMs, progress, remainingMs } from "./pomodoroModel";
import "./pomodoro.css";

// The Pomodoro timer's face: a ring that fills as the session passes, the time left and
// its buttons. The right sidebar panel and the floating window both show it.

const R = 44;
const CIRCUMFERENCE = 2 * Math.PI * R;

export function PomodoroFace({ compact = false }: { compact?: boolean }) {
  const state = usePomodoro();
  const cfg = useConfig((s) => s.config.plugins.pomodoro);
  const now = useNow(state.running);
  const lengths = { focusMinutes: cfg.focusMinutes, breakMinutes: cfg.breakMinutes };
  const left = remainingMs(state, lengths, now);
  const done = progress(state, lengths, now);
  const label = state.phase === "focus" ? "Focus" : "Break";
  const started = state.running || state.left !== null;
  const size = compact ? 92 : 132;
  return (
    <div
      className={`pomodoro-face pomodoro-${state.phase}${compact ? " compact" : ""}`}
      data-running={state.running || undefined}
    >
      <div className="pomodoro-ring" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="pomodoro-track" cx="50" cy="50" r={R} />
          <circle
            className="pomodoro-fill"
            cx="50"
            cy="50"
            r={R}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - done)}
          />
        </svg>
        <div className="pomodoro-readout">
          <span className="pomodoro-phase">{label}</span>
          <time
            className="pomodoro-clock"
            role="timer"
            aria-label={`${label}: ${formatClock(left)} left`}
          >
            {formatClock(left)}
          </time>
        </div>
      </div>
      <div className="pomodoro-buttons">
        <button
          type="button"
          className="pomodoro-main"
          onClick={togglePomodoro}
          aria-label={state.running ? "Pause" : started ? "Resume" : `Start ${label.toLowerCase()}`}
          title={state.running ? "Pause" : started ? "Resume" : "Start"}
        >
          {state.running ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          type="button"
          onClick={resetPomodoro}
          aria-label="Reset session"
          title={`Back to ${formatClock(phaseMs(state.phase, lengths))}`}
          disabled={!started}
        >
          <RotateCcw size={15} />
        </button>
        <button
          type="button"
          onClick={skipPomodoro}
          aria-label={state.phase === "focus" ? "Skip to break" : "Skip to focus"}
          title={state.phase === "focus" ? "Skip to break" : "Skip to focus"}
        >
          <SkipForward size={15} />
        </button>
      </div>
      {!compact && (
        <p className="pomodoro-rounds muted">
          {state.rounds === 0
            ? `${cfg.focusMinutes} min focus · ${cfg.breakMinutes} min break`
            : `${state.rounds} focus session${state.rounds === 1 ? "" : "s"} done`}
        </p>
      )}
    </div>
  );
}

/** The Pomodoro panel in the right sidebar. */
export function PomodoroPanel() {
  return (
    <div className="pomodoro-panel">
      <PomodoroFace />
      <button
        type="button"
        className="pomodoro-settings-link"
        onClick={() => useUi.getState().open({ kind: "settings", section: "plugins" })}
      >
        <Settings2 size={13} aria-hidden="true" /> Timer settings
      </button>
    </div>
  );
}
