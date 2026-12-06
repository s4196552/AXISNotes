import { CalendarRange, Headphones, Timer } from "lucide-react";
import { type AxisConfig, useConfig } from "../../app/config";
import { useAppStore } from "../../app/store";
import { showPanel } from "../../app/sidebarLayout";
import { registerCommands } from "../commands/registry";
import { registerRibbonItem } from "../ribbon/registry";
import { resetPomodoro, skipPomodoro, togglePomodoro } from "../pomodoro/pomodoro";
import { stopAllSounds } from "../sounds/sounds";

// The optional plugins' ribbon buttons and commands (T-309): an icon and a callback each,
// so nothing heavy loads until a plugin is used. Each shows only while its plugin is on.

const plugins = () => useConfig.getState().config.plugins;
const pomodoroOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.pomodoro.enabled;
const soundsOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.sounds.enabled;
const calendarOn = (c: AxisConfig = useConfig.getState().config) => c.plugins.calendar.enabled;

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
  Icon: Timer,
  source: "Pomodoro Timer",
  available: pomodoroOn,
  run: showPomodoro,
});

registerRibbonItem({
  id: "sounds:open",
  label: "Focus sounds",
  Icon: Headphones,
  source: "AXISSounds",
  available: soundsOn,
  run: () => showPanel("sounds"),
});

registerRibbonItem({
  id: "calendar:open",
  label: "Calendar",
  Icon: CalendarRange,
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
