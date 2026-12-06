import { type ReactNode, Suspense, useState } from "react";
import {
  CalendarRange,
  Grid2X2,
  Headphones,
  Minus,
  Plus,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { type AxisConfig, type PluginSettings, useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { showPanel } from "../../app/sidebarLayout";
import { HubView } from "../hub";
import { useUi } from "../commands/ui";
import { BREAK_RANGE, clampMinutes, FOCUS_RANGE } from "../pomodoro/pomodoroModel";
import { openCalendar, showPomodoro } from "../plugins/register";
import "./plugins.css";

// Settings → Plugins: the optional parts of AXISNotes (AXIS Hub, Pomodoro Timer, AXISSounds,
// AXISCalendar). Each is off until turned on here (AXIS Hub starts on); turning one off
// hides it and stops what it runs, and keeps its settings for next time.

type Plugin = keyof PluginSettings;

function useSetPlugin() {
  const update = useConfig((s) => s.update);
  return <K extends Plugin>(name: K, patch: Partial<PluginSettings[K]>) =>
    void update((c: AxisConfig): AxisConfig => ({
      ...c,
      plugins: { ...c.plugins, [name]: { ...c.plugins[name], ...patch } },
    }));
}

function PluginCard(props: {
  name: string;
  Icon: LucideIcon;
  description: string;
  enabled: boolean;
  onEnabled(on: boolean): void;
  children?: ReactNode;
}) {
  const { name, Icon } = props;
  return (
    <section
      className="plugin-card"
      aria-label={`${name} plugin`}
      data-enabled={props.enabled || undefined}
    >
      <div className="plugin-card-head">
        <span className="plugin-icon" aria-hidden="true">
          <Icon size={18} />
        </span>
        <div className="plugin-card-text">
          <div className="plugin-name">{name}</div>
          <div className="muted plugin-description">{props.description}</div>
        </div>
        <label className="plugin-switch">
          <input
            type="checkbox"
            checked={props.enabled}
            onChange={(e) => props.onEnabled(e.target.checked)}
          />{" "}
          Enable {name}
        </label>
      </div>
      {props.enabled && props.children && <div className="plugin-options">{props.children}</div>}
    </section>
  );
}

export function PluginsSettings() {
  return (
    <div className="plugins-settings">
      <p className="muted">
        Optional parts of AXISNotes. Each one stays out of the way until you turn it on, and turning
        it off keeps its settings.
      </p>
      <HubPlugin />
      <PomodoroPlugin />
      <SoundsPlugin />
      <CalendarPlugin />
    </div>
  );
}

function HubPlugin() {
  const enabled = useConfig((state) => state.config.hubEnabled);
  const update = useConfig((state) => state.update);
  const [managing, setManaging] = useState(false);

  function setEnabled(enabled: boolean) {
    if (!enabled && useAppStore.getState().leftPanel === "hub") {
      // Only move the selection off Hub: setLeftPanel would bring back a Files panel the
      // user removed (T-276).
      useAppStore.setState({ leftPanel: "files" });
    }
    if (!enabled) setManaging(false);
    void update((config) => ({ ...config, hubEnabled: enabled }));
  }

  return (
    <PluginCard
      name="AXIS Hub"
      Icon={Grid2X2}
      description="Open AXIS Hub in either sidebar or add it from dashboard Customize."
      enabled={enabled}
      onEnabled={setEnabled}
    >
      <button type="button" aria-expanded={managing} onClick={() => setManaging(!managing)}>
        {managing ? "Close shortcut packs" : "Manage shortcut packs"}
      </button>
      {managing && (
        <Suspense fallback={<p className="muted">Opening AXIS Hub…</p>}>
          <HubView mode="settings" />
        </Suspense>
      )}
    </PluginCard>
  );
}

/** A number of minutes with −, + buttons and a slider. */
function MinutesControl(props: {
  label: string;
  value: number;
  range: { min: number; max: number };
  onChange(minutes: number): void;
}) {
  const { label, range } = props;
  const value = clampMinutes(props.value, range);
  const set = (v: number) => props.onChange(clampMinutes(v, range));
  return (
    <div className="plugin-field">
      <span className="plugin-field-label">{label}</span>
      <div className="plugin-control">
        <button
          type="button"
          className="plugin-step"
          aria-label={`Shorter ${label.toLowerCase()}`}
          disabled={value <= range.min}
          onClick={() => set(value - 1)}
        >
          <Minus size={13} />
        </button>
        <output className="plugin-value">{value} min</output>
        <button
          type="button"
          className="plugin-step"
          aria-label={`Longer ${label.toLowerCase()}`}
          disabled={value >= range.max}
          onClick={() => set(value + 1)}
        >
          <Plus size={13} />
        </button>
        <input
          type="range"
          min={range.min}
          max={range.max}
          value={value}
          aria-label={label}
          onChange={(e) => set(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

function Check(props: {
  label: string;
  checked: boolean;
  onChange(v: boolean): void;
  hint?: string;
}) {
  return (
    <label className="plugin-check">
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>
        {props.label}
        {props.hint && <span className="muted plugin-hint">{props.hint}</span>}
      </span>
    </label>
  );
}

function PomodoroPlugin() {
  const p = useConfig((s) => s.config.plugins.pomodoro);
  const set = useSetPlugin();
  return (
    <PluginCard
      name="Pomodoro Timer"
      Icon={Timer}
      description="Work in focused sessions with short breaks between them."
      enabled={p.enabled}
      onEnabled={(enabled) => set("pomodoro", { enabled })}
    >
      <MinutesControl
        label="Focus length"
        value={p.focusMinutes}
        range={FOCUS_RANGE}
        onChange={(focusMinutes) => set("pomodoro", { focusMinutes })}
      />
      <MinutesControl
        label="Break length"
        value={p.breakMinutes}
        range={BREAK_RANGE}
        onChange={(breakMinutes) => set("pomodoro", { breakMinutes })}
      />
      <Check
        label="Automatically start the next session"
        checked={p.autoStart}
        onChange={(autoStart) => set("pomodoro", { autoStart })}
      />
      <Check
        label="Session end notification"
        hint="A chime and a message; the taskbar button flashes while other windows are in front."
        checked={p.notify}
        onChange={(notify) => set("pomodoro", { notify })}
      />
      <Check
        label="Show Pomodoro window"
        hint="A small timer that floats over the app. Drag it anywhere."
        checked={p.showWindow}
        onChange={(showWindow) => set("pomodoro", { showWindow })}
      />
      <Check
        label="Show in sidebar (Right)"
        checked={p.showInSidebar}
        onChange={(showInSidebar) => set("pomodoro", { showInSidebar })}
      />
      {p.showInSidebar && (
        <button
          type="button"
          className="plugin-open"
          onClick={() => {
            useUi.getState().close();
            showPomodoro();
          }}
        >
          Show the timer
        </button>
      )}
    </PluginCard>
  );
}

function SoundsPlugin() {
  const s = useConfig((c) => c.config.plugins.sounds);
  const set = useSetPlugin();
  return (
    <PluginCard
      name="AXISSounds"
      Icon={Headphones}
      description="Focus sounds: White Noise, Brown Noise, Lo-fi, Classical, Ambient and Nature. Play one or mix several."
      enabled={s.enabled}
      onEnabled={(enabled) => set("sounds", { enabled })}
    >
      <div className="plugin-field">
        <span className="plugin-field-label">Volume</span>
        <div className="plugin-control">
          <input
            type="range"
            min={0}
            max={100}
            value={s.volume}
            aria-label="Focus sounds volume"
            onChange={(e) => set("sounds", { volume: Number(e.target.value) })}
          />
          <output className="plugin-value">{s.volume}%</output>
        </div>
      </div>
      <button
        type="button"
        className="plugin-open"
        onClick={() => {
          useUi.getState().close();
          showPanel("sounds");
        }}
      >
        Open focus sounds
      </button>
    </PluginCard>
  );
}

const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

function CalendarPlugin() {
  const c = useConfig((s) => s.config.plugins.calendar);
  const set = useSetPlugin();
  const starts = Array.from({ length: 24 }, (_, h) => h).filter((h) => h < c.dayEnd);
  const ends = Array.from({ length: 25 }, (_, h) => h).filter((h) => h > c.dayStart);
  return (
    <PluginCard
      name="AXISCalendar"
      Icon={CalendarRange}
      description="Month, week and day views of your daily notes, with a daily time-block schedule. Blocks are saved in the day's daily note as lines like “- 09:00-10:30 Deep work”."
      enabled={c.enabled}
      onEnabled={(enabled) => set("calendar", { enabled })}
    >
      <div className="plugin-field">
        <span className="plugin-field-label">Schedule hours</span>
        <div className="plugin-control">
          <select
            aria-label="Day starts at"
            value={c.dayStart}
            onChange={(e) => set("calendar", { dayStart: Number(e.target.value) })}
          >
            {starts.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
          <span className="muted">to</span>
          <select
            aria-label="Day ends at"
            value={c.dayEnd}
            onChange={(e) => set("calendar", { dayEnd: Number(e.target.value) })}
          >
            {ends.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="plugin-field">
        <span className="plugin-field-label">Snap blocks to</span>
        <div className="plugin-control">
          <select
            aria-label="Snap blocks to"
            value={c.snapMinutes}
            onChange={(e) => set("calendar", { snapMinutes: Number(e.target.value) })}
          >
            {[5, 10, 15, 30, 60].map((m) => (
              <option key={m} value={m}>
                {m} minutes
              </option>
            ))}
          </select>
        </div>
      </div>
      <button
        type="button"
        className="plugin-open"
        onClick={() => {
          useUi.getState().close();
          openCalendar();
        }}
      >
        Open calendar
      </button>
    </PluginCard>
  );
}
