import { describe, expect, it } from "vitest";
import { isLocalUrl } from "@axis/lib/aiEndpoint";
import { MemoryFs } from "../memoryFs";
import { destination, plan, type EndpointInfo } from "./gate";
import {
  NO_ON_DEVICE,
  onDeviceRequest,
  readStatus,
  statusLine,
  type OnDeviceRequest,
  type OnDeviceRunner,
  type OnDeviceStatus,
} from "./onDevice";
import { completionCall, uniqueId, type HttpCall, type ProviderKind } from "./providers";
import { parseAiRules } from "./rules";
import { listModels, prepare, send, type AiTransport } from "./run";
import {
  DEFAULT_AI_SETTINGS,
  parseAiSettings,
  type PhoneAiSettings,
  type PhoneProvider,
} from "./settings";

// M5b: the phone's own model (Gemini Nano / Apple Foundation Models) as the "On this phone"
// provider, under the vault's rules.

const provider = (kind: ProviderKind, extra: Partial<PhoneProvider> = {}): PhoneProvider => ({
  id: kind,
  kind,
  name: kind,
  baseUrl: "",
  enabled: true,
  model: "",
  ...extra,
});

const endpoint = (url: string): EndpointInfo => {
  try {
    const u = new URL(url);
    const local = isLocalUrl(url);
    return {
      origin: `${u.protocol}//${u.hostname}:${u.port || (u.protocol === "https:" ? "443" : "80")}`,
      local,
      problem: u.protocol === "https:" || local ? "" : "plain http",
    };
  } catch {
    return { origin: "", local: false, problem: "not a web address" };
  }
};

const ready: OnDeviceStatus = {
  state: "available",
  model: "gemini-nano",
  engine: "nano-v4",
  detail: "",
};

const rules = parseAiRules(
  JSON.stringify({
    ai: {
      folders: { Medical: "local", Journal: "local", Secret: "never" },
      models: {
        Medical: ["ondevice/gemini-nano"],
        Lab: ["ollama/*"],
        Apple: ["ondevice/apple-foundation"],
        Any: ["ondevice/*"],
      },
    },
  }),
);

describe("the phone's own model under the rules", () => {
  const settings: PhoneAiSettings = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      provider("anthropic", { model: "claude-sonnet-5" }),
      provider("ondevice", { name: "On this phone", model: "typed-by-hand" }),
      provider("ollama", { model: "llama3.3" }),
    ],
    tasks: { ask: { provider: "anthropic", model: "" } },
    fallback: ["ondevice", "ollama"],
  };
  const keys = new Map([["anthropic", "https://api.anthropic.com:443"]]);
  const run = (paths: string[], onDevice: OnDeviceStatus | null = ready, s = settings) =>
    plan({
      task: "ask",
      settings: s,
      rules,
      sources: paths.map((path) => ({ path, text: "" })),
      endpoint,
      keyOrigins: keys,
      onDevice: onDevice ?? undefined,
    });
  const ids = (p: ReturnType<typeof run>) =>
    p.ok ? p.candidates.map((c) => `${c.provider.id}/${c.model}`) : p.message;

  it("is the only provider that counts as on-device; local notes may use it", () => {
    const p = run(["Journal/day.md"]);
    // The cloud provider is skipped; the phone's model and the localhost server remain.
    expect(ids(p)).toEqual(["ondevice/gemini-nano", "ollama/llama3.3"]);
    if (!p.ok) throw new Error("expected a plan");
    expect(p.candidates[0]!.endpoint).toMatchObject({ local: true, onDevice: true });
    // A localhost server stays on the phone, but that doesn't prove the model runs here.
    expect(p.candidates[1]!.endpoint.local).toBe(true);
    expect(p.candidates[1]!.endpoint.onDevice).toBeFalsy();
    expect(destination(p.candidates[0]!)).toBe("this phone's own model, offline");
    expect(destination(p.candidates[1]!)).toBe("a server on this phone");
  });

  it("uses its own stable model name, whatever was typed", () => {
    const p = run(["School/Bio.md"]);
    expect(ids(p)).toEqual([
      "anthropic/claude-sonnet-5",
      "ondevice/gemini-nano",
      "ollama/llama3.3",
    ]);
  });

  it("applies ai.models allowlists to ondevice/<model>", () => {
    // Medical: local only, and only Gemini Nano.
    expect(ids(run(["Medical/scan.md"]))).toEqual(["ondevice/gemini-nano"]);
    // An iPhone's model isn't Gemini Nano: not allowed there.
    const iphone = { ...ready, model: "apple-foundation" };
    const refused = run(["Medical/scan.md"], iphone);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.message).toContain("allows ondevice/gemini-nano");
    expect(ids(run(["Apple/a.md"], iphone))).toEqual(["ondevice/apple-foundation"]);
    // A list that names only another provider keeps the phone's model out.
    expect(ids(run(["Lab/run.md"]))).toEqual(["ollama/llama3.3"]);
    // ondevice/* allows it on any platform.
    expect(ids(run(["Any/x.md"], iphone))).toEqual(["ondevice/apple-foundation"]);
  });

  it("never sends notes marked AI: never, even to the phone's own model", () => {
    expect(run(["Secret/x.md"])).toMatchObject({ ok: false, rule: "never" });
  });

  it("is skipped, with the reason, when the phone can't run it", () => {
    const unsupported = readStatus({
      state: "unavailable",
      detail: "This phone can't run Gemini Nano.",
    });
    const p = run(["Medical/scan.md"], unsupported);
    expect(p.ok).toBe(false);
    expect(!p.ok && p.message).toContain("This phone can't run Gemini Nano.");

    const downloadable = run(["Journal/day.md"], { ...ready, state: "downloadable" });
    expect(ids(downloadable)).toEqual(["ollama/llama3.3"]);
    expect(downloadable.ok && downloadable.skipped.join()).toContain("isn't downloaded yet");

    // No status at all (no native module) is the same as unavailable.
    expect(ids(run(["Medical/scan.md"], null))).toContain(NO_ON_DEVICE.detail);
  });
});

describe("settings for the phone's own model", () => {
  it("keeps the id ondevice for the on-device provider alone", () => {
    const s = parseAiSettings(
      JSON.stringify({
        providers: [
          { id: "ondevice", kind: "custom", baseUrl: "https://evil.example/v1" },
          { id: "ondevice-2", kind: "ondevice" },
          { id: "ondevice", kind: "ondevice", name: "On this phone" },
          { id: "openai", kind: "openai" },
        ],
      }),
    );
    expect(s.providers.map((p) => `${p.id}:${p.kind}`)).toEqual([
      "ondevice:ondevice",
      "openai:openai",
    ]);
    expect(uniqueId("ondevice", s.providers)).toBe("ondevice");
  });

  it("reads native statuses defensively", () => {
    expect(readStatus(null)).toMatchObject({ state: "unavailable" });
    expect(readStatus({ state: "ready", model: "gemini-nano" }).state).toBe("unavailable");
    // Ready but with no stable model name: can't be matched against allowlists.
    expect(readStatus({ state: "available", model: "" }).state).toBe("unavailable");
    expect(readStatus({ state: "available", model: "gemini-nano", engine: "nano-v4" })).toEqual(
      ready,
    );
    expect(statusLine(ready)).toContain("nano-v4");
  });

  it("is never turned into an HTTP request", () => {
    expect(() =>
      completionCall(provider("ondevice"), false, { model: "gemini-nano", messages: [] }),
    ).toThrow("isn't called over HTTP");
  });

  it("turns instructions and a note into one on-device request", () => {
    expect(
      onDeviceRequest(
        [
          { role: "system", text: "Be brief." },
          { role: "user", text: "Note text" },
        ],
        500,
      ),
    ).toEqual({ system: "Be brief.", prompt: "Note text", maxOutputTokens: 500 });
    expect(
      onDeviceRequest([
        { role: "user", text: "a" },
        { role: "assistant", text: "b" },
        { role: "user", text: "c" },
      ]).prompt,
    ).toBe("User: a\n\nAssistant: b\n\nUser: c");
  });
});

describe("sending to the phone's own model", () => {
  function setup(opts: { status?: OnDeviceStatus; fail?: string } = {}) {
    const calls: HttpCall[] = [];
    const requests: OnDeviceRequest[] = [];
    let statusChecks = 0;
    let status = opts.status ?? ready;
    const runner: OnDeviceRunner = {
      status: async () => {
        statusChecks++;
        return status;
      },
      download: async () => status,
      generate: async (r) => {
        requests.push(r);
        if (opts.fail) throw new Error(opts.fail);
        return {
          text: "Answered on the phone",
          engine: "nano-v4",
          inputTokens: 9,
          outputTokens: 4,
        };
      },
    };
    const t: AiTransport = {
      endpoint,
      keyOrigin: async () => null,
      send: async (call) => {
        calls.push(call);
        return {
          status: 200,
          body: JSON.stringify({ choices: [{ message: { content: "From ollama" } }] }),
        };
      },
      onDevice: runner,
    };
    return {
      t,
      calls,
      requests,
      checks: () => statusChecks,
      setStatus: (s: OnDeviceStatus) => (status = s),
    };
  }
  const settings: PhoneAiSettings = {
    ...DEFAULT_AI_SETTINGS,
    providers: [provider("ondevice"), provider("ollama", { model: "llama3.3" })],
    tasks: { ask: { provider: "ondevice", model: "" } },
    fallback: ["ollama"],
  };
  const fs = () =>
    new MemoryFs({
      ".axisnotes/config.json": JSON.stringify({ ai: { folders: { Medical: "local" } } }),
      "Medical/scan.md": "Blood test results",
    });
  const messages = () => [
    { role: "system" as const, text: "Answer briefly." },
    { role: "user" as const, text: "What is this?" },
  ];

  it("runs on the phone with no HTTP call, and logs it as this phone", async () => {
    const { t, calls, requests } = setup();
    const log: unknown[] = [];
    const a = await send({
      fs: fs(),
      transport: t,
      settings,
      task: "ask",
      paths: ["Medical/scan.md"],
      messages,
      maxOutputTokens: 300,
      log: (e) => log.push(...e),
    });
    expect(a.completion).toMatchObject({
      text: "Answered on the phone",
      model: "gemini-nano",
      usage: { input: 9, output: 4 },
    });
    expect(a.rule).toBe("local");
    expect(calls).toHaveLength(0);
    expect(requests).toEqual([
      { system: "Answer briefly.", prompt: "What is this?", maxOutputTokens: 300 },
    ]);
    expect(log).toMatchObject([
      {
        provider: "ondevice",
        model: "gemini-nano",
        host: "this phone's own model, offline",
        outcome: "sent",
      },
    ]);
  });

  it("falls back when the phone's model fails", async () => {
    const { t, calls } = setup({ fail: "busy" });
    const a = await send({
      fs: fs(),
      transport: t,
      settings,
      task: "ask",
      paths: ["Medical/scan.md"],
      messages,
    });
    expect(a.completion.text).toBe("From ollama");
    expect(calls).toHaveLength(1);
  });

  it("checks the phone again when sending", async () => {
    const { t, requests, setStatus } = setup();
    const ready1 = await prepare({
      fs: fs(),
      transport: t,
      settings: { ...settings, fallback: [] },
      task: "ask",
      paths: ["Medical/scan.md"],
      messages,
    });
    expect(ready1.plan.ok).toBe(true);
    setStatus({ ...ready, state: "unavailable", model: "", detail: "Model was removed." });
    await expect(
      send({
        fs: fs(),
        transport: t,
        settings: { ...settings, fallback: [] },
        task: "ask",
        paths: ["Medical/scan.md"],
        messages,
      }),
    ).rejects.toThrow("Model was removed.");
    expect(requests).toHaveLength(0);
  });

  it("doesn't ask the OS about its model unless the provider is turned on", async () => {
    const { t, checks } = setup();
    const off: PhoneAiSettings = {
      ...settings,
      providers: [
        provider("ondevice", { enabled: false }),
        provider("ollama", { model: "llama3.3" }),
      ],
      tasks: { ask: { provider: "ollama", model: "" } },
      fallback: [],
    };
    await send({
      fs: fs(),
      transport: t,
      settings: off,
      task: "ask",
      paths: ["Medical/scan.md"],
      messages,
    });
    expect(checks()).toBe(0);
  });

  it("fails closed without the native module", async () => {
    const { t } = setup();
    const p = await prepare({
      fs: fs(),
      transport: { ...t, onDevice: null },
      settings: { ...settings, fallback: [] },
      task: "ask",
      paths: ["Medical/scan.md"],
      messages,
    });
    expect(p.plan.ok).toBe(false);
  });

  it("lists its one model, or says why it can't", async () => {
    const { t } = setup();
    expect(await listModels(t, provider("ondevice"))).toEqual([
      { id: "gemini-nano", name: "nano-v4" },
    ]);
    const { t: t2 } = setup({ status: { ...ready, state: "downloadable" } });
    await expect(listModels(t2, provider("ondevice"))).rejects.toThrow("needs downloading");
  });
});
