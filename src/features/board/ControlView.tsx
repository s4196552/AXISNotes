import { memo, type ReactNode } from "react";
import { Minus, Pause, Play, Plus, RotateCcw, Star } from "lucide-react";
import { type ControlItem, controlValue } from "../../lib/boardControls";
import { clock, resetTimer, timerKey, toggleTimer, useCountdown } from "./timers";

// A control on a freeform (T-359): its label, which it is dragged by, and the part that is
// used (`.board-live`), which takes presses itself.

interface Props {
  item: ControlItem;
  path: string;
  readOnly: boolean;
  /** How full a progress bar is, and what it says. */
  progress?: number;
  progressLabel?: string;
  onChange(patch: Partial<ControlItem>): void;
}

export const ControlView = memo(function ControlView(props: Props) {
  const { item } = props;
  return (
    <div className={`board-control-face color-${item.color}`}>
      {item.label && <span className="board-control-label">{item.label}</span>}
      <Live {...props} />
    </div>
  );
});

/** A small button that leaves the keyboard on the freeform. */
function Press(props: {
  label: string;
  disabled?: boolean;
  className?: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`board-press ${props.className ?? ""}`}
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

function Live(props: Props) {
  const { item, readOnly, onChange } = props;
  const name = item.label || "Value";
  const set = (value: number) => onChange({ value: controlValue(item, value) });
  switch (item.control) {
    case "switch":
      return (
        <button
          type="button"
          role="switch"
          tabIndex={-1}
          aria-checked={item.value === 1}
          aria-label={name}
          className="board-live board-switch"
          disabled={readOnly}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => set(1 - item.value)}
        />
      );
    case "slider":
      return (
        <>
          <input
            type="range"
            className="board-live board-slider"
            aria-label={name}
            min={item.min}
            max={item.max}
            step={item.step}
            value={item.value}
            disabled={readOnly}
            onChange={(e) => set(Number(e.target.value))}
          />
          <span className="board-control-value">{item.value}</span>
        </>
      );
    case "progress":
      return (
        <>
          <div
            className="board-progress"
            role="progressbar"
            aria-label={name}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={props.progress}
          >
            <div style={{ width: `${props.progress}%` }} />
          </div>
          <span className="board-control-value">{props.progressLabel}</span>
        </>
      );
    case "choice":
      return (
        <select
          className="board-live board-choice"
          aria-label={name}
          value={item.text}
          disabled={readOnly}
          onChange={(e) => onChange({ text: e.target.value })}
        >
          {!item.options.includes(item.text) && (
            <option value={item.text}>{item.text || "—"}</option>
          )}
          {item.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      );
    case "rating":
      return (
        <span className="board-live board-stars" role="group" aria-label={name}>
          {Array.from({ length: item.max }, (_, i) => i + 1).map((n) => (
            <Press
              key={n}
              label={`${n} of ${item.max}`}
              className={n <= item.value ? "on" : ""}
              disabled={readOnly}
              // Pressing the last star again takes it away.
              onClick={() => set(n === item.value ? n - 1 : n)}
            >
              <Star size={17} />
            </Press>
          ))}
        </span>
      );
    case "counter":
      return (
        <span className="board-live board-counter" role="group" aria-label={name}>
          <Press label="Less" disabled={readOnly} onClick={() => set(item.value - item.step)}>
            <Minus size={14} />
          </Press>
          <output>{item.value}</output>
          <Press label="More" disabled={readOnly} onClick={() => set(item.value + item.step)}>
            <Plus size={14} />
          </Press>
        </span>
      );
    case "date":
      return (
        <input
          type="date"
          className="board-live board-date"
          aria-label={name}
          value={item.text}
          disabled={readOnly}
          onChange={(e) => onChange({ text: e.target.value })}
        />
      );
    case "timer":
      return <TimerFace item={item} path={props.path} />;
  }
}

function TimerFace({ item, path }: { item: ControlItem; path: string }) {
  const key = timerKey(path, item.id);
  const { seconds, state } = useCountdown(key, item.value);
  return (
    <span className={`board-live board-timer ${state}`} role="group" aria-label="Timer">
      <output>{clock(seconds)}</output>
      <Press
        label={state === "running" ? "Pause" : "Start"}
        onClick={() => toggleTimer(key, item.value, item.label)}
      >
        {state === "running" ? <Pause size={14} /> : <Play size={14} />}
      </Press>
      {state !== "ready" && (
        <Press label="Start over" onClick={() => resetTimer(key)}>
          <RotateCcw size={13} />
        </Press>
      )}
    </span>
  );
}
