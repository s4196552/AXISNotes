import { type ReactNode, Suspense, useEffect, useState } from "react";
import { Grid2X2, Minus, Plus, type LucideIcon } from "lucide-react";
import {
  CalendarIcon,
  PomodoroIcon,
  SoundsIcon,
  VoiceIcon,
  LibraryIcon,
} from "../icons/selectedIcons";
import { type AxisConfig, type PluginSettings, useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { showPanel } from "../../app/sidebarLayout";
import { HubView } from "../hub";
import { useUi } from "../commands/ui";
import { BREAK_RANGE, clampMinutes, FOCUS_RANGE } from "../pomodoro/pomodoroModel";
import { openCalendar, showPomodoro } from "../plugins/register";
import { openLibrary } from "../library/libraryActions";
import { allCommands, hintFor, shortcutOf } from "../commands/registry";
import { readAloud } from "../voice/voice";
import { listeningEngine } from "../voice/stt";
import { speechVoices } from "../voice/tts";
import {
  clampRate,
  deviceVoices,
  NO_SPEECH_OUTPUT,
  NO_VOICES,
  RATE_RANGE,
} from "../voice/voiceModel";
import "./plugins.css";

// Settings → Plugins: the optional parts of AXISNotes (AXIS Hub, Pomodoro Timer, AXISSounds,
// AXISCalendar, AXISVoice). Each is off until turned on here (AXIS Hub starts on); turning one off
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
      <VoicePlugin />
      <LibraryPlugin />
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
      Icon={PomodoroIcon}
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
      Icon={SoundsIcon}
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
      Icon={CalendarIcon}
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

/** What listens, for the AXISVoice card: the engine's name, or why there's none. */
function useListeningEngine(on: boolean) {
  const [engine, setEngine] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void listeningEngine().then((e) => {
      if (!live) return;
      if ("unavailable" in e) setProblem(e.unavailable);
      else setEngine(e.kind === "device" ? e.name : `${e.name} (may use an online speech service)`);
    });
    return () => {
      live = false;
    };
  }, [on]);
  return { engine, problem };
}

/** The speech voices on this computer, for the AXISVoice card. */
function useDeviceVoices(on: boolean) {
  const [voices, setVoices] = useState<{ name: string; lang: string }[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void speechVoices().then((all) => {
      if (live) setVoices(deviceVoices(all).map((v) => ({ name: v.name, lang: v.lang })));
    });
    return () => {
      live = false;
    };
  }, [on]);
  return voices;
}

function VoicePlugin() {
  const v = useConfig((s) => s.config.plugins.voice);
  const set = useSetPlugin();
  const { engine, problem } = useListeningEngine(v.enabled);
  const voices = useDeviceVoices(v.enabled);
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const talk = allCommands().find((c) => c.id === "voice-talk");
  const shortcut = talk && shortcutOf(talk);
  const rate = clampRate(v.rate);
  return (
    <PluginCard
      name="AXISVoice"
      Icon={VoiceIcon}
      description="Talk to the Agent instead of typing, and have the Agent's replies, a note or a selection read aloud. Speech is recognised and spoken on this computer."
      enabled={v.enabled}
      onEnabled={(enabled) => set("voice", { enabled })}
    >
      <div className="plugin-subhead">Talking to the Agent</div>
      <p className="muted plugin-note" role={problem ? "alert" : undefined}>
        {problem ?? (engine ? `Listening uses ${engine}.` : "Checking speech recognition…")}
      </p>
      <div className="plugin-field" role="radiogroup" aria-label="Microphone button">
        <span className="plugin-field-label">Microphone button</span>
        <div className="plugin-control plugin-choices">
          <label className="plugin-check">
            <input
              type="radio"
              name="voice-mode"
              checked={v.mode !== "hold"}
              onChange={() => set("voice", { mode: "toggle" })}
            />
            <span>Press to start and stop</span>
          </label>
          <label className="plugin-check">
            <input
              type="radio"
              name="voice-mode"
              checked={v.mode === "hold"}
              onChange={() => set("voice", { mode: "hold" })}
            />
            <span>Hold while talking</span>
          </label>
        </div>
      </div>
      <Check
        label="Send what you say to the Agent right away"
        hint="Off: it goes in the Agent's box so you can check it first."
        checked={v.autoSend}
        onChange={(autoSend) => set("voice", { autoSend })}
      />
      <p className="muted plugin-note">
        Press the microphone in the Agent's Quick Chat
        {shortcut ? `, or ${hintFor(shortcut)} anywhere in AXISNotes` : ""}. Change the shortcut in
        Keyboard shortcuts.
      </p>
      <div className="plugin-subhead">Reading aloud</div>
      {!canSpeak ? (
        <p className="muted plugin-note" role="alert">
          {NO_SPEECH_OUTPUT}
        </p>
      ) : voices !== null && voices.length === 0 ? (
        <p className="muted plugin-note" role="alert">
          {NO_VOICES}
        </p>
      ) : (
        <div className="plugin-field">
          <span className="plugin-field-label">Voice</span>
          <div className="plugin-control">
            <select
              aria-label="Reading voice"
              value={voices?.some((x) => x.name === v.voice) ? v.voice : ""}
              onChange={(e) => set("voice", { voice: e.target.value })}
            >
              <option value="">System default</option>
              {(voices ?? []).map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
      <div className="plugin-field">
        <span className="plugin-field-label">Speed</span>
        <div className="plugin-control">
          <input
            type="range"
            min={RATE_RANGE.min}
            max={RATE_RANGE.max}
            step={RATE_RANGE.step}
            value={rate}
            aria-label="Reading speed"
            onChange={(e) => set("voice", { rate: clampRate(Number(e.target.value)) })}
          />
          <output className="plugin-value">{rate.toFixed(1)}×</output>
        </div>
      </div>
      <Check
        label="Read the Agent's replies aloud"
        checked={v.readReplies}
        onChange={(readReplies) => set("voice", { readReplies })}
      />
      <p className="muted plugin-note">
        Only voices installed on this computer are used, so what's read aloud stays on it. Read a
        note or selection with the speaker button on the ribbon or "Read aloud" in the command
        palette.
      </p>
      <button
        type="button"
        className="plugin-open"
        disabled={!canSpeak || voices?.length === 0}
        onClick={() =>
          readAloud("This is how notes will sound when AXISVoice reads them.", "Voice test")
        }
      >
        Test the voice
      </button>
    </PluginCard>
  );
}

/**
 * A vault folder setting, saved when the field loses focus or on Enter. Keyed by its value,
 * so a change made elsewhere starts a fresh draft.
 */
function FolderField(props: {
  label: string;
  value: string;
  fallback: string;
  onSave(v: string): void;
}) {
  const [draft, setDraft] = useState(props.value);
  const save = () => {
    const clean =
      draft
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+|\/+$/g, "") || props.fallback;
    setDraft(clean);
    if (clean !== props.value) props.onSave(clean);
  };
  return (
    <div className="plugin-field">
      <span className="plugin-field-label">{props.label}</span>
      <div className="plugin-control">
        <input
          type="text"
          aria-label={props.label}
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
          }}
        />
      </div>
    </div>
  );
}

function LibraryPlugin() {
  const l = useConfig((s) => s.config.plugins.library);
  const set = useSetPlugin();
  return (
    <PluginCard
      name="AXISLibrary"
      Icon={LibraryIcon}
      description="A gallery of your books, movies and shows with covers, ratings, status and details such as the book number. Each item is a note you can open and write in."
      enabled={l.enabled}
      onEnabled={(enabled) => set("library", { enabled })}
    >
      <FolderField
        key={`folder:${l.folder}`}
        label="Library folder"
        value={l.folder}
        fallback="Library"
        onSave={(folder) => set("library", { folder })}
      />
      <FolderField
        key={`covers:${l.coversFolder}`}
        label="Covers folder"
        value={l.coversFolder}
        fallback="Library/Covers"
        onSave={(coversFolder) => set("library", { coversFolder })}
      />
      <div className="plugin-field">
        <span className="plugin-field-label">Card size</span>
        <div className="plugin-control">
          <input
            type="range"
            min={140}
            max={300}
            step={10}
            value={l.cardWidth}
            aria-label="Card size"
            onChange={(e) => set("library", { cardWidth: Number(e.target.value) })}
          />
          <output className="plugin-value">{l.cardWidth}px</output>
        </div>
      </div>
      <div className="plugin-subhead">Show on each card</div>
      <Check
        label="Author, number and year"
        checked={l.showDetails}
        onChange={(showDetails) => set("library", { showDetails })}
      />
      <Check
        label="Rating"
        checked={l.showRating}
        onChange={(showRating) => set("library", { showRating })}
      />
      <Check
        label="Tags"
        checked={l.showTags}
        onChange={(showTags) => set("library", { showTags })}
      />
      <Check
        label="Status"
        checked={l.showStatus}
        onChange={(showStatus) => set("library", { showStatus })}
      />
      <p className="muted plugin-note">
        Each item is a note with properties such as library, cover, creator, number, status and
        rating, so it stays readable in any Markdown app. Changing the folder doesn't move items
        that are already there.
      </p>
      <button
        type="button"
        className="plugin-open"
        onClick={() => {
          useUi.getState().close();
          openLibrary();
        }}
      >
        Open library
      </button>
    </PluginCard>
  );
}
