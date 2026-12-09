import { Volume2 } from "lucide-react";
import {
  CalendarIcon,
  PomodoroIcon,
  SoundsIcon,
  VoiceIcon,
  LibraryIcon,
} from "../icons/selectedIcons";
import { type AxisConfig, useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { showPanel } from "../../app/sidebarLayout";
import { registerCommands } from "../commands/registry";
import { registerRibbonItem } from "../ribbon/registry";
import { addToLibrary, openLibrary } from "../library/libraryActions";
import { resetPomodoro, skipPomodoro, togglePomodoro } from "../pomodoro/pomodoro";
import { stopAllSounds } from "../sounds/sounds";
import {
  readCurrent,
  stopReading,
  talkShortcut,
  toggleReadingPause,
  useVoice,
} from "../voice/voice";

// The optional plugins' ribbon buttons and commands (T-309): an icon and a callback each,
// so nothing heavy loads until a plugin is used. Each shows only while its plugin is on.

const plugins = () => useConfig.getState().config.plugins;
const pomodoroOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.pomodoro.enabled;
const soundsOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.sounds.enabled;
const calendarOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.calendar.enabled;
const libraryOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.library.enabled;
const voiceOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.voice.enabled;
const reading = () => voiceOn() && useVoice.getState().reading !== null;

/**
 * The talk command: from its shortcut (a key press) hold-to-talk can follow the key; from
 * the palette or the ribbon it starts or stops listening.
 */
function talk() {
  const e = typeof window !== "undefined" ? window.event : undefined;
  talkShortcut(e instanceof KeyboardEvent && e.type === "keydown" ? e.key : null);
}

/** Show the timer: its sidebar panel if it has one, else the floating window. */
export function showPomodoro() {
  const p = plugins().pomodoro;
  if (p.showInSidebar) {
    showPanel("pomodoro");
    return;
  }
  void useConfig.getState().update((c) => ({
    ...c,
    plugins: { ...c.plugins, pomodoro: { ...c.plugins.pomodoro, showWindow: true } },
  }));
}

export const openCalendar = () => useAppStore.getState().setMainView("calendar");

registerRibbonItem({
  id: "pomodoro:open",
  label: "Pomodoro timer",
  Icon: PomodoroIcon,
  source: "Pomodoro Timer",
  available: pomodoroOn,
  run: showPomodoro,
});

registerRibbonItem({
  id: "sounds:open",
  label: "Focus sounds",
  Icon: SoundsIcon,
  source: "AXISSounds",
  available: soundsOn,
  run: () => showPanel("sounds"),
});

registerRibbonItem({
  id: "calendar:open",
  label: "Calendar",
  Icon: CalendarIcon,
  source: "AXISCalendar",
  available: calendarOn,
  run: openCalendar,
});

registerCommands([
  {
    id: "pomodoro-toggle",
    label: "Pomodoro: Start or pause the timer",
    available: () => pomodoroOn(),
    run: togglePomodoro,
  },
  {
    id: "pomodoro-reset",
    label: "Pomodoro: Reset this session",
    available: () => pomodoroOn(),
    run: resetPomodoro,
  },
  {
    id: "pomodoro-skip",
    label: "Pomodoro: Skip to the next session",
    available: () => pomodoroOn(),
    run: skipPomodoro,
  },
  {
    id: "pomodoro-show",
    label: "Pomodoro: Show the timer",
    available: () => pomodoroOn(),
    run: showPomodoro,
  },
  {
    id: "sounds-show",
    label: "Focus sounds: Show",
    available: () => soundsOn(),
    run: () => showPanel("sounds"),
  },
  {
    id: "sounds-stop",
    label: "Focus sounds: Stop all",
    available: () => soundsOn(),
    run: stopAllSounds,
  },
  {
    id: "calendar-open",
    label: "Open calendar",
    available: () => calendarOn(),
    run: openCalendar,
  },
]);

registerRibbonItem({
  id: "voice:talk",
  label: "Talk to the Agent",
  Icon: VoiceIcon,
  source: "AXISVoice",
  available: voiceOn,
  run: () => talkShortcut(null),
});

registerRibbonItem({
  id: "voice:read",
  label: "Read aloud",
  Icon: Volume2,
  source: "AXISVoice",
  available: voiceOn,
  run: readCurrent,
});

registerCommands([
  {
    id: "voice-talk",
    label: "Voice: Talk to the Agent",
    shortcut: { key: "Space", mod: true, shift: true },
    repeat: false,
    available: () => voiceOn(),
    run: talk,
  },
  {
    id: "voice-read",
    label: "Read aloud: Selection or note",
    available: () => voiceOn(),
    run: readCurrent,
  },
  {
    id: "voice-read-pause",
    label: "Read aloud: Pause or resume",
    available: reading,
    run: toggleReadingPause,
  },
  {
    id: "voice-read-stop",
    label: "Read aloud: Stop",
    available: reading,
    run: stopReading,
  },
]);

registerRibbonItem({
  id: "library:open",
  label: "Library",
  Icon: LibraryIcon,
  source: "AXISLibrary",
  available: libraryOn,
  run: openLibrary,
});

registerCommands([
  {
    id: "library-open",
    label: "Open library",
    available: () => libraryOn(),
    run: openLibrary,
  },
  {
    id: "library-add",
    label: "Library: Add a book, movie or show",
    available: () => libraryOn(),
    run: addToLibrary,
  },
]);
