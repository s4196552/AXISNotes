import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import type { VoiceEvent } from "../../ipc/voice";
import { useAppStore } from "../../app/store";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { allCommands } from "../commands/registry";
import { ribbonItems } from "../ribbon/registry";
import { PluginsSettings } from "../settings/PluginsSettings";
import { PluginHosts } from "../plugins/PluginHosts";
import { useAgentSettings } from "../agent/agentSettings";
import { closeChat, useAgentChat } from "../agent/agentChat";
import { resetEngineCache } from "./stt";
import {
  PAUSE_ENDS_MS,
  readAloud,
  readCurrent,
  stopVoice,
  talkKeyUp,
  talkShortcut,
  toggleReadingPause,
  useVoice,
} from "./voice";
import { NO_VOICES } from "./voiceModel";

const h = vi.hoisted(() => ({
  b: null as unknown as MemoryBackend,
  support: {
    available: true,
    engine: "Windows speech recognition (on this computer)",
    reason: null,
  } as {
    available: boolean;
    engine: string;
    reason: string | null;
  } | null,
  listen: null as ((e: VoiceEvent) => void) | null,
  started: 0,
  stopped: 0,
}));

vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

// The app's on-device recognizer, driven by the test.
vi.mock("../../ipc/voice", () => ({
  nativeVoiceSupport: () => Promise.resolve(h.support),
  nativeListen: (_session: string, cb: (e: VoiceEvent) => void) => {
    h.started++;
    h.listen = cb;
    return Promise.resolve();
  },
  nativeStopListening: () => {
    h.stopped++;
    return Promise.resolve();
  },
}));

// The page's speech voices: two on this computer, one online.
class FakeUtterance {
  voice: { name: string } | null = null;
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}
const synth = {
  voices: [] as { name: string; lang: string; localService: boolean; default: boolean }[],
  spoken: [] as FakeUtterance[],
  cancelled: 0,
  getVoices() {
    return this.voices;
  },
  speak(u: FakeUtterance) {
    this.spoken.push(u);
  },
  cancel() {
    this.cancelled++;
  },
  addEventListener() {},
  removeEventListener() {},
};
const VOICES = [
  { name: "Online Aria", lang: "en-US", localService: false, default: true },
  { name: "Microsoft David", lang: "en-US", localService: true, default: false },
  { name: "Microsoft Zira", lang: "en-US", localService: true, default: true },
];

beforeAll(async () => {
  Object.assign(window, { speechSynthesis: synth, SpeechSynthesisUtterance: FakeUtterance });
  await import("./VoiceHost");
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

const setVoice = (patch: Partial<typeof DEFAULT_CONFIG.plugins.voice>) =>
  act(() =>
    useConfig.getState().update((c) => ({
      ...c,
      plugins: { ...c.plugins, voice: { ...c.plugins.voice, ...patch } },
    })),
  );

beforeEach(async () => {
  localStorage.clear();
  h.b = createMemoryBackend({ "School/Bio.md": "Mitochondria make ATP." });
  const vault = await h.b.openVault("/v");
  const { settings } = await h.b.aiSettings();
  await h.b.aiSaveSettings({
    ...settings,
    providers: [{ id: "ollama", kind: "ollama", name: "Ollama", baseUrl: "", enabled: true }],
  });
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG), loaded: true });
  useAppStore.setState({ vault, activePath: "School/Bio.md", notice: null });
  useAgentSettings.setState({ mode: "always", sleepMinutes: 10, size: 112 });
  h.support = {
    available: true,
    engine: "Windows speech recognition (on this computer)",
    reason: null,
  };
  h.listen = null;
  h.started = 0;
  h.stopped = 0;
  synth.voices = VOICES;
  synth.spoken = [];
  synth.cancelled = 0;
  resetEngineCache();
  stopVoice();
  closeChat();
});

afterEach(() => {
  vi.useRealTimers();
  stopVoice();
});

const available = (id: string) =>
  allCommands()
    .find((c) => c.id === id)
    ?.available?.() ?? false;

async function renderAgent() {
  const { AgentBridge } = await import("../agent/AgentBridge");
  render(
    <>
      <AgentBridge />
      <PluginHosts />
    </>,
  );
  await flush();
}

describe("AXISVoice off (the default)", () => {
  it("shows nothing, offers no commands and never opens the microphone", async () => {
    expect(DEFAULT_CONFIG.plugins.voice.enabled).toBe(false);
    for (const id of ["voice-talk", "voice-read", "voice-read-pause", "voice-read-stop"])
      expect(available(id)).toBe(false);
    for (const id of ["voice:talk", "voice:read"])
      expect(
        ribbonItems()
          .find((r) => r.id === id)
          ?.available?.(useConfig.getState().config),
      ).toBe(false);
    await renderAgent();
    fireEvent.click(screen.getByRole("button", { name: "Ask the Agent" }));
    const panel = screen.getByRole("dialog", { name: "Quick Chat" });
    expect(within(panel).queryByRole("button", { name: /Talk to the Agent/ })).toBeNull();
    // The shortcut and the command do nothing.
    talkShortcut(" ");
    readAloud("Hello.", "Test");
    await flush();
    expect(h.started).toBe(0);
    expect(synth.spoken).toHaveLength(0);
  });
});

describe("Settings → Plugins → AXISVoice", () => {
  it("turns on and shows the recognizer, the voices on this computer and the options", async () => {
    render(<PluginsSettings />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable AXISVoice" }));
    await waitFor(() => expect(useConfig.getState().config.plugins.voice.enabled).toBe(true));
    const card = screen.getByRole("region", { name: "AXISVoice plugin" });
    await waitFor(() =>
      expect(card).toHaveTextContent(
        "Listening uses Windows speech recognition (on this computer).",
      ),
    );
    const select = within(card).getByRole("combobox", { name: "Reading voice" });
    await waitFor(() =>
      expect(
        within(select)
          .getAllByRole("option")
          .map((o) => o.textContent),
      ).toEqual(["System default", "Microsoft David", "Microsoft Zira"]),
    );
    fireEvent.change(select, { target: { value: "Microsoft David" } });
    fireEvent.click(within(card).getByRole("radio", { name: "Hold while talking" }));
    fireEvent.change(within(card).getByRole("slider", { name: "Reading speed" }), {
      target: { value: "1.5" },
    });
    await waitFor(() =>
      expect(useConfig.getState().config.plugins.voice).toMatchObject({
        voice: "Microsoft David",
        mode: "hold",
        rate: 1.5,
      }),
    );
    expect(card).toHaveTextContent("Ctrl+Shift+Space");
  });

  it("says why listening or reading can't work", async () => {
    h.support = { available: false, engine: "", reason: "No recognizer is installed." };
    synth.voices = [VOICES[0]!];
    await setVoice({ enabled: true });
    render(<PluginsSettings />);
    const card = screen.getByRole("region", { name: "AXISVoice plugin" });
    await waitFor(() => expect(card).toHaveTextContent("No recognizer is installed."));
    await waitFor(() => expect(card).toHaveTextContent(NO_VOICES));
    expect(within(card).getByRole("button", { name: "Test the voice" })).toBeDisabled();
  });
});

describe("talking to the Agent", () => {
  beforeEach(() => setVoice({ enabled: true }));

  it("sends what was heard to Quick Chat, showing it while listening", async () => {
    await renderAgent();
    fireEvent.click(screen.getByRole("button", { name: "Ask the Agent" }));
    const panel = screen.getByRole("dialog", { name: "Quick Chat" });
    fireEvent.click(within(panel).getByRole("button", { name: "Talk to the Agent" }));
    await flush();
    expect(h.started).toBe(1);
    act(() => h.listen!({ kind: "started" }));
    act(() => h.listen!({ kind: "heard", text: "what makes", settled: false }));
    expect(within(panel).getByRole("status")).toHaveTextContent("Listening… What makes");
    expect(within(panel).getByRole("button", { name: "Stop listening" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(within(panel).getByRole("button", { name: "Stop listening" }));
    expect(h.stopped).toBe(1);
    expect(within(panel).getByRole("status")).toHaveTextContent("Finishing…");
    act(() => h.listen!({ kind: "done", text: "what makes ATP" }));
    await waitFor(() =>
      expect(within(panel).getByLabelText("Answer")).toHaveTextContent(
        "Echo from Ollama: What makes ATP",
      ),
    );
    expect(useAgentChat.getState().question).toBe("What makes ATP");
  });

  it("puts what was heard in the box to check first when sending at once is off", async () => {
    await setVoice({ autoSend: false });
    await renderAgent();
    fireEvent.click(screen.getByRole("button", { name: "Ask the Agent" }));
    const panel = screen.getByRole("dialog", { name: "Quick Chat" });
    fireEvent.change(within(panel).getByLabelText("Ask the Agent"), {
      target: { value: "Explain" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Talk to the Agent" }));
    await flush();
    act(() => h.listen!({ kind: "done", text: "the krebs cycle" }));
    await waitFor(() =>
      expect(within(panel).getByLabelText("Ask the Agent")).toHaveValue("Explain The krebs cycle"),
    );
    expect(useAgentChat.getState().question).toBe("");
  });

  it("stops by itself after a pause in press-to-start mode", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    talkShortcut(null);
    await flush();
    act(() => h.listen!({ kind: "started" }));
    act(() => h.listen!({ kind: "heard", text: "summarize this", settled: true }));
    act(() => vi.advanceTimersByTime(PAUSE_ENDS_MS - 100));
    expect(h.stopped).toBe(0);
    act(() => h.listen!({ kind: "heard", text: "summarize this note", settled: false }));
    act(() => vi.advanceTimersByTime(PAUSE_ENDS_MS));
    expect(h.stopped).toBe(0);
    act(() => h.listen!({ kind: "heard", text: "summarize this note", settled: true }));
    act(() => vi.advanceTimersByTime(PAUSE_ENDS_MS));
    expect(h.stopped).toBe(1);
  });

  it("listens while the shortcut is held, in hold mode", async () => {
    await setVoice({ mode: "hold" });
    await renderAgent();
    talkShortcut(" ");
    await flush();
    act(() => h.listen!({ kind: "started" }));
    expect(useVoice.getState().listening).toBe("on");
    // Other keys let go don't end it; the shortcut's own key does.
    talkKeyUp("a");
    expect(h.stopped).toBe(0);
    fireEvent.keyUp(window, { key: " " });
    expect(h.stopped).toBe(1);
    expect(useVoice.getState().listening).toBe("finishing");
  });

  it("shows a clear message when the microphone is blocked", async () => {
    await renderAgent();
    fireEvent.click(screen.getByRole("button", { name: "Ask the Agent" }));
    const panel = screen.getByRole("dialog", { name: "Quick Chat" });
    fireEvent.click(within(panel).getByRole("button", { name: "Talk to the Agent" }));
    await flush();
    act(() =>
      h.listen!({
        kind: "error",
        code: "denied",
        message: "AXISNotes isn't allowed to use the microphone.",
      }),
    );
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      "AXISNotes isn't allowed to use the microphone.",
    );
    expect(within(panel).getByRole("button", { name: "Talk to the Agent" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("says so when nothing was heard", async () => {
    talkShortcut(null);
    await flush();
    act(() => h.listen!({ kind: "done", text: "  " }));
    expect(useVoice.getState().error).toMatch(/Nothing was heard/);
    expect(useAgentChat.getState().question).toBe("");
  });

  it("asks for the Agent to be turned on first", async () => {
    useAgentSettings.setState({ mode: "off" });
    talkShortcut(null);
    await flush();
    expect(h.started).toBe(0);
    expect(useAppStore.getState().notice).toMatch(/Turn the Agent on/);
  });

  it("closes the microphone and stops reading when the plugin is turned off", async () => {
    await renderAgent();
    talkShortcut(null);
    await flush();
    act(() => h.listen!({ kind: "started" }));
    readAloud("A sentence to read.", "Test");
    await flush();
    await setVoice({ enabled: false });
    await flush();
    expect(useVoice.getState()).toMatchObject({ listening: "off", reading: null });
    // A late event from the closed session is ignored.
    act(() => h.listen!({ kind: "done", text: "too late" }));
    expect(useAgentChat.getState().question).toBe("");
  });
});

describe("reading aloud", () => {
  beforeEach(() => setVoice({ enabled: true, voice: "Microsoft David", rate: 1.3 }));

  it("reads piece by piece with the chosen voice on this computer, with pause, resume and stop", async () => {
    await renderAgent();
    readAloud("# Notes\n\nFirst paragraph.\n\nSecond paragraph.", "Bio");
    await flush();
    const bar = screen.getByRole("region", { name: "Reading aloud" });
    expect(bar).toHaveTextContent("Reading · Bio");
    expect(synth.spoken.map((u) => u.text)).toEqual(["Notes."]);
    expect(synth.spoken[0]).toMatchObject({ voice: { name: "Microsoft David" }, rate: 1.3 });
    act(() => synth.spoken[0]!.onend!());
    expect(synth.spoken.map((u) => u.text)).toEqual(["Notes.", "First paragraph."]);
    expect(bar).toHaveTextContent("2/3");

    fireEvent.click(within(bar).getByRole("button", { name: "Pause reading" }));
    expect(bar).toHaveTextContent("Paused · Bio");
    // The cancelled piece's end doesn't move reading on.
    act(() => synth.spoken[1]!.onend!());
    expect(synth.spoken).toHaveLength(2);
    fireEvent.click(within(bar).getByRole("button", { name: "Resume reading" }));
    expect(synth.spoken.map((u) => u.text).slice(-1)).toEqual(["First paragraph."]);
    act(() => synth.spoken[2]!.onend!());
    act(() => synth.spoken[3]!.onend!());
    expect(synth.spoken.map((u) => u.text).slice(-1)).toEqual(["Second paragraph."]);
    expect(screen.queryByRole("region", { name: "Reading aloud" })).toBeNull();
  });

  it("never uses an online voice", async () => {
    await setVoice({ voice: "Online Aria" });
    readAloud("Private medical note.", "Note");
    await flush();
    expect(synth.spoken[0]!.voice).toMatchObject({ name: "Microsoft Zira" });
  });

  it("says when no voice is installed", async () => {
    synth.voices = [VOICES[0]!];
    readAloud("Hello.", "Note");
    await flush();
    expect(synth.spoken).toHaveLength(0);
    expect(useVoice.getState().reading).toBeNull();
    expect(useAppStore.getState().notice).toBe(NO_VOICES);
  });

  it("reads the Agent's reply aloud when asked to", async () => {
    await setVoice({ readReplies: true });
    await renderAgent();
    fireEvent.click(screen.getByRole("button", { name: "Ask the Agent" }));
    const panel = screen.getByRole("dialog", { name: "Quick Chat" });
    fireEvent.change(within(panel).getByLabelText("Ask the Agent"), {
      target: { value: "Hi" },
    });
    fireEvent.keyDown(within(panel).getByLabelText("Ask the Agent"), { key: "Enter" });
    await waitFor(() => expect(synth.spoken.map((u) => u.text)).toEqual(["Echo from Ollama: Hi"]));
    expect(within(panel).getByRole("button", { name: /Stop reading/ })).toBeTruthy();
    toggleReadingPause();
    expect(useVoice.getState().reading?.paused).toBe(true);
  });

  it("asks for an open note to read", () => {
    readCurrent();
    expect(useAppStore.getState().notice).toMatch(/Open a note/);
  });
});
