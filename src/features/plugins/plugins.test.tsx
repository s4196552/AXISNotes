import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { CONFIG_PATH, DEFAULT_CONFIG, useConfig } from "../../app/config";
import { FOLDS_KEY } from "../../app/sidebarLayout";
import { formatDate } from "../../lib/dates";
import { allCommands } from "../commands/registry";
import { ribbonItems } from "../ribbon/registry";
import { RightSidebar } from "../panels/Sidebars";
import { PluginsSettings } from "../settings/PluginsSettings";
import { PluginHosts } from "./PluginHosts";
import { usePomodoro } from "../pomodoro/pomodoro";
import { IDLE } from "../pomodoro/pomodoroModel";
import { useSounds } from "../sounds/sounds";
import { CalendarView } from "../calendar/CalendarView";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

// The hosts load on demand: load them once up front, so each mounts on its next render.
beforeAll(async () => {
  await import("../pomodoro/PomodoroHost");
  await import("../sounds/SoundsHost");
});

/** Render the plugin hosts and let the lazy ones mount. */
async function renderHosts() {
  render(<PluginHosts />);
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

const today = formatDate(new Date(), "YYYY-MM-DD");
const dailyPath = `Daily/${today}.md`;

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem(FOLDS_KEY, JSON.stringify({ graph: false }));
  h.b = createMemoryBackend({
    "Plan.md": "# Plan\n",
    [dailyPath]: "# Today\n\n- 09:00-10:00 Deep work\n- [ ] 13:00 Call Sam\n",
  });
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG), loaded: true });
  useAppStore.setState({
    vault: { root: "/v", name: "V" },
    activePath: null,
    leftPanel: "files",
    error: null,
    notice: null,
  });
  usePomodoro.setState(IDLE, true);
  useSounds.setState({ playing: [] });
  await act(() => useAppStore.getState().refreshTree());
});

afterEach(() => {
  vi.useRealTimers();
});

async function saved() {
  return JSON.parse((await h.b.readFile(CONFIG_PATH)).content) as typeof DEFAULT_CONFIG;
}

const setPlugins = (fn: (p: typeof DEFAULT_CONFIG.plugins) => typeof DEFAULT_CONFIG.plugins) =>
  act(() => useConfig.getState().update((c) => ({ ...c, plugins: fn(c.plugins) })));

describe("Settings → Plugins", () => {
  it("lists every plugin, all but AXIS Hub off, and turns one on", async () => {
    render(<PluginsSettings />);
    for (const name of ["AXIS Hub", "Pomodoro Timer", "AXISSounds", "AXISCalendar"])
      expect(screen.getByRole("region", { name: `${name} plugin` })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Enable AXIS Hub" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Enable Pomodoro Timer" })).not.toBeChecked();
    expect(screen.queryByRole("slider", { name: "Focus length" })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: "Enable Pomodoro Timer" }));
    await waitFor(() => expect(useConfig.getState().config.plugins.pomodoro.enabled).toBe(true));
    expect((await saved()).plugins.pomodoro.enabled).toBe(true);
  });

  it("sets the focus and break lengths with −, + and the slider", async () => {
    await setPlugins((p) => ({ ...p, pomodoro: { ...p.pomodoro, enabled: true } }));
    render(<PluginsSettings />);
    const pomodoro = () => useConfig.getState().config.plugins.pomodoro;
    fireEvent.click(screen.getByRole("button", { name: "Longer focus length" }));
    expect(pomodoro().focusMinutes).toBe(26);
    fireEvent.click(screen.getByRole("button", { name: "Shorter break length" }));
    expect(pomodoro().breakMinutes).toBe(4);
    fireEvent.change(screen.getByRole("slider", { name: "Focus length" }), {
      target: { value: "50" },
    });
    expect(pomodoro().focusMinutes).toBe(50);
    fireEvent.change(screen.getByRole("slider", { name: "Break length" }), {
      target: { value: "1" },
    });
    expect(screen.getByRole("button", { name: "Shorter break length" })).toBeDisabled();
    for (const label of [
      "Automatically start the next session",
      "Session end notification",
      "Show Pomodoro window",
      "Show in sidebar (Right)",
    ])
      fireEvent.click(
        screen.getByRole("checkbox", { name: new RegExp(label.replace(/[()]/g, "\\$&")) }),
      );
    expect(pomodoro()).toMatchObject({
      autoStart: true,
      notify: false,
      showWindow: true,
      showInSidebar: false,
    });
  });
});

describe("plugin panels, buttons and commands", () => {
  it("shows nothing while the plugins are off", () => {
    render(<RightSidebar />);
    expect(screen.queryByRole("region", { name: "Pomodoro section" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Focus sounds section" })).toBeNull();
    const config = useConfig.getState().config;
    const ids = ribbonItems()
      .filter((i) => i.available?.(config) ?? true)
      .map((i) => i.id);
    expect(ids).not.toContain("pomodoro:open");
    expect(ids).not.toContain("calendar:open");
    const commands = allCommands()
      .filter((c) => c.available?.() ?? true)
      .map((c) => c.id);
    expect(commands).not.toContain("pomodoro-toggle");
    expect(commands).not.toContain("calendar-open");
  });

  it("adds the Pomodoro and Focus sounds panels to the right sidebar when on", async () => {
    await setPlugins((p) => ({
      ...p,
      pomodoro: { ...p.pomodoro, enabled: true },
      sounds: { ...p.sounds, enabled: true },
    }));
    render(<RightSidebar />);
    const timer = await screen.findByRole("region", { name: "Pomodoro section" });
    expect(await within(timer).findByRole("timer", { name: "Focus: 25:00 left" })).toBeTruthy();
    const sounds = await screen.findByRole("region", { name: "Focus sounds section" });
    await within(sounds).findByRole("button", { name: "Play White Noise" });
    for (const name of ["White Noise", "Brown Noise", "Lo-fi", "Classical", "Ambient", "Nature"])
      expect(within(sounds).getByRole("button", { name: `Play ${name}` })).toBeTruthy();

    fireEvent.click(within(sounds).getByRole("button", { name: "Play Lo-fi" }));
    expect(useSounds.getState().playing).toEqual(["lofi"]);
    expect(within(sounds).getByRole("slider", { name: "Lo-fi level" })).toBeTruthy();

    // "Show in sidebar" off takes the timer out of the sidebar.
    await setPlugins((p) => ({ ...p, pomodoro: { ...p.pomodoro, showInSidebar: false } }));
    expect(screen.queryByRole("region", { name: "Pomodoro section" })).toBeNull();
  });
});

describe("Pomodoro timer", () => {
  it("ends a session on time, says so, and moves to the break", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await setPlugins((p) => ({
      ...p,
      pomodoro: { ...p.pomodoro, enabled: true, focusMinutes: 1 },
    }));
    await renderHosts();
    render(<RightSidebar />);
    const start = await screen.findByRole("button", { name: "Start focus" });
    fireEvent.click(start);
    expect(usePomodoro.getState().running).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(usePomodoro.getState()).toMatchObject({ phase: "break", running: false, rounds: 1 });
    expect(useAppStore.getState().notice).toBe("Focus session done. Time for a 5-minute break.");
  });

  it("pauses when the plugin is turned off and runs no timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await setPlugins((p) => ({ ...p, pomodoro: { ...p.pomodoro, enabled: true } }));
    await renderHosts();
    act(() => usePomodoro.setState({ ...IDLE, running: true, endsAt: Date.now() + 60_000 }));
    await setPlugins((p) => ({ ...p, pomodoro: { ...p.pomodoro, enabled: false } }));
    expect(usePomodoro.getState().running).toBe(false);
    expect(usePomodoro.getState().left).toBeGreaterThan(0);
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(usePomodoro.getState().phase).toBe("focus");
  });

  it("shows the floating window and hides it with ×", async () => {
    await setPlugins((p) => ({
      ...p,
      pomodoro: { ...p.pomodoro, enabled: true, showWindow: true },
    }));
    await renderHosts();
    const win = await screen.findByRole("dialog", { name: "Pomodoro timer" });
    expect(within(win).getByRole("timer")).toBeTruthy();
    fireEvent.click(within(win).getByRole("button", { name: "Hide Pomodoro window" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Pomodoro timer" })).toBeNull(),
    );
    expect(useConfig.getState().config.plugins.pomodoro.showWindow).toBe(false);
  });
});

describe("AXISSounds", () => {
  it("stops every sound when the plugin is turned off", async () => {
    await setPlugins((p) => ({ ...p, sounds: { ...p.sounds, enabled: true } }));
    await renderHosts();
    act(() => useSounds.setState({ playing: ["brown", "nature"] }));
    await setPlugins((p) => ({ ...p, sounds: { ...p.sounds, enabled: false } }));
    expect(useSounds.getState().playing).toEqual([]);
  });
});

describe("AXISCalendar", () => {
  beforeEach(async () => {
    localStorage.setItem("axisnotes:calendar-mode", "day");
    await setPlugins((p) => ({ ...p, calendar: { ...p.calendar, enabled: true } }));
  });

  it("asks to be turned on while it's off", async () => {
    await setPlugins((p) => ({ ...p, calendar: { ...p.calendar, enabled: false } }));
    render(<CalendarView />);
    expect(screen.getByText("AXISCalendar is turned off.")).toBeTruthy();
  });

  it("shows the day's time blocks from the daily note", async () => {
    render(<CalendarView />);
    const blocks = await screen.findAllByTitle(/Drag to move/);
    expect(blocks.map((b) => b.textContent)).toEqual([
      "09:00–10:00Deep work",
      "13:00–13:30Call Sam",
    ]);
    expect(screen.getByRole("checkbox", { name: "Done: Call Sam" })).not.toBeChecked();
  });

  it("moves a block by dragging and rewrites its time in the note", async () => {
    render(<CalendarView />);
    const [block] = await screen.findAllByTitle(/Drag to move/);
    const column = block!.closest(".axcal-column")!;
    fireEvent.pointerDown(block!, { button: 0, clientY: 100, pointerId: 1 });
    // 48 px is an hour: down 72 px moves it an hour and a half.
    fireEvent.pointerMove(column, { clientY: 172, pointerId: 1 });
    fireEvent.pointerUp(column, { clientY: 172, pointerId: 1 });
    await waitFor(async () =>
      expect((await h.b.readFile(dailyPath)).content).toContain("- 10:30-11:30 Deep work"),
    );
  });

  it("resizes a block from its lower edge", async () => {
    render(<CalendarView />);
    const [block] = await screen.findAllByTitle(/Drag to move/);
    const column = block!.closest(".axcal-column")!;
    const edge = block!.querySelector(".axcal-block-resize")!;
    fireEvent.pointerDown(edge, { button: 0, clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(column, { clientY: 224, pointerId: 1 });
    fireEvent.pointerUp(column, { clientY: 224, pointerId: 1 });
    await waitFor(async () =>
      expect((await h.b.readFile(dailyPath)).content).toContain("- 09:00-10:30 Deep work"),
    );
  });

  it("adds a block drawn on an empty slot to the daily note", async () => {
    render(<CalendarView />);
    await screen.findAllByTitle(/Drag to move/);
    const column = document.querySelector<HTMLElement>(".axcal-column")!;
    // The grid starts at 07:00 (the default); jsdom puts the column at y = 0.
    fireEvent.pointerDown(column, { button: 0, clientY: 48 * 8, pointerId: 1 }); // 15:00
    fireEvent.pointerMove(column, { clientY: 48 * 9, pointerId: 1 }); // 16:00
    fireEvent.pointerUp(column, { clientY: 48 * 9, pointerId: 1 });
    const title = await screen.findByRole("textbox", { name: "New block title" });
    fireEvent.change(title, { target: { value: "Write report" } });
    fireEvent.submit(title.closest("form")!);
    await waitFor(async () =>
      expect((await h.b.readFile(dailyPath)).content).toContain("- 15:00-16:00 Write report"),
    );
  });

  it("switches to the month view and shows the day's items", async () => {
    render(<CalendarView />);
    fireEvent.click(await screen.findByRole("tab", { name: "Month" }));
    expect(await screen.findByRole("button", { name: /09:00 Deep work/ })).toBeTruthy();
    expect(localStorage.getItem("axisnotes:calendar-mode")).toBe("month");
  });
});
