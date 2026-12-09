import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { GripHorizontal, X } from "lucide-react";
import { useConfig } from "../../app/config";
import { finishSession, pausePomodoro, usePomodoro } from "./pomodoro";
import { PomodoroFace } from "./PomodoroPanel";
import { PomodoroIcon } from "../icons/selectedIcons";
import "./pomodoro.css";

// Mounted only while the Pomodoro plugin is on (see plugins/PluginHosts). It ends each
// running session on time, with one timeout, and shows the floating window when asked.
// Turning the plugin off unmounts it: the session pauses and no timer is left running.

export function PomodoroHost() {
  const endsAt = usePomodoro((s) => (s.running ? s.endsAt : null));
  const showWindow = useConfig((s) => s.config.plugins.pomodoro.showWindow);

  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setTimeout(finishSession, Math.max(0, endsAt - Date.now()));
    // After sleep the timeout can fire late; when the window is shown again, check now.
    const wake = () => {
      if (Date.now() >= endsAt) finishSession();
    };
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [endsAt]);

  // The plugin was turned off: keep the time left, stopped.
  useEffect(() => () => pausePomodoro(), []);

  return showWindow ? <PomodoroWindow /> : null;
}

/** Where the floating window sits, per device (it depends on the screen). */
const POSITION_KEY = "axisnotes:pomodoro-window";

function readPosition(): { x: number; y: number } | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null");
    if (v && typeof v === "object" && "x" in v && "y" in v) {
      const { x, y } = v as { x: unknown; y: unknown };
      if (typeof x === "number" && typeof y === "number") return { x, y };
    }
  } catch {
    // Start in the default corner.
  }
  return null;
}

/** Keep the window on screen (the app window may have shrunk since). */
function clampToViewport(x: number, y: number, el: HTMLElement | null) {
  const w = el?.offsetWidth ?? 180;
  const h = el?.offsetHeight ?? 200;
  return {
    x: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - w)),
    y: Math.min(Math.max(0, y), Math.max(0, window.innerHeight - h)),
  };
}

/** The small floating timer: drag it by its top bar; × hides it (Settings brings it back). */
function PomodoroWindow() {
  const update = useConfig((s) => s.update);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(readPosition);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    const fit = () => setPos((p) => (p ? clampToViewport(p.x, p.y, ref.current) : p));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const rect = ref.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setPos(clampToViewport(e.clientX - drag.current.dx, e.clientY - drag.current.dy, ref.current));
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    try {
      if (pos) localStorage.setItem(POSITION_KEY, JSON.stringify(pos));
    } catch {
      // Not remembered, that's all.
    }
  };

  const close = () =>
    void update((c) => ({
      ...c,
      plugins: { ...c.plugins, pomodoro: { ...c.plugins.pomodoro, showWindow: false } },
    }));

  return (
    <div
      ref={ref}
      className="pomodoro-window"
      role="dialog"
      aria-label="Pomodoro timer"
      style={pos ? { left: pos.x, top: pos.y, right: "auto", bottom: "auto" } : undefined}
    >
      <div
        className="pomodoro-window-bar"
        title="Drag to move"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <GripHorizontal size={14} aria-hidden="true" />
        <PomodoroIcon size={14} aria-hidden="true" />
        <span>Pomodoro</span>
        <button type="button" aria-label="Hide Pomodoro window" title="Hide" onClick={close}>
          <X size={13} />
        </button>
      </div>
      <PomodoroFace compact />
    </div>
  );
}
