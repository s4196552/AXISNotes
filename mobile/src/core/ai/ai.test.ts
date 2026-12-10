import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isLocalUrl } from "@axis/lib/aiEndpoint";
import { MemoryFs } from "../memoryFs";
import { endpointInfo } from "./endpoint";
import { plan, type EndpointInfo } from "./gate";
import { cleanReply, fixableBody, fixMessages } from "./prompts";
import {
  completionCall,
  modelsCall,
  parseCompletion,
  parseModels,
  ProviderError,
  type HttpCall,
  type ProviderKind,
} from "./providers";
import { allowlistsFor, parseAiRules, ruleForNote, RulesUnreadable } from "./rules";
import { answerNote, send, type AiTransport } from "./run";
import {
  DEFAULT_AI_SETTINGS,
  parseAiSettings,
  removeProvider,
  type LogEntry,
  type PhoneAiSettings,
  type PhoneProvider,
} from "./settings";

// The desktop's recorded provider responses: the phone must read them the same way.
const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../../src-tauri/src/ai/fixtures/${name}`, import.meta.url)),
      "utf8",
    ),
  );

const provider = (kind: ProviderKind, extra: Partial<PhoneProvider> = {}): PhoneProvider => ({
  id: kind,
  kind,
  name: kind,
  baseUrl: "",
  enabled: true,
  model: "",
  ...extra,
});

// Stands in for the native module's URL check (the desktop's rules, which it mirrors).
const endpoint = (url: string): EndpointInfo => {
  try {
    const u = new URL(url);
    const port = u.port || (u.protocol === "https:" ? "443" : "80");
    const local = isLocalUrl(url);
    return {
      origin: `${u.protocol}//${u.hostname}:${port}`,
      local,
      problem: u.protocol === "https:" || local ? "" : "plain http",
    };
  } catch {
    return { origin: "", local: false, problem: "not a web address" };
  }
};

describe("provider calls", () => {
  const ask = {
    model: "m-1",
    messages: [
      { role: "system" as const, text: "Be brief." },
      { role: "user" as const, text: "What do mitochondria do?" },
    ],
  };

  it("builds each provider's request, with the key named but never present", () => {
    const openai = completionCall(provider("openai"), true, ask);
    expect(openai.url).toBe("https://api.openai.com/v1/responses");
    expect(openai).toMatchObject({ keyId: "openai", auth: "bearer", method: "POST" });
    expect(JSON.parse(openai.body!)).toMatchObject({ model: "m-1", store: false });

    const claude = completionCall(provider("anthropic"), true, ask);
    expect(claude.url).toBe("https://api.anthropic.com/v1/messages");
    expect(claude.auth).toBe("x-api-key");
    expect(claude.headers["anthropic-version"]).toBe("2023-06-01");
    const cb = JSON.parse(claude.body!);
    expect(cb.system).toBe("Be brief.");
    expect(cb.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "What do mitochondria do?" }] },
    ]);

    const gemini = completionCall(provider("gemini"), true, ask);
    expect(gemini.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/m-1:generateContent",
    );
    expect(gemini.auth).toBe("x-goog-api-key");
    expect(JSON.parse(gemini.body!).systemInstruction).toEqual({ parts: [{ text: "Be brief." }] });

    const ollama = completionCall(provider("ollama"), false, ask);
    expect(ollama).toMatchObject({
      url: "http://localhost:11434/v1/chat/completions",
      keyId: null,
      auth: "none",
    });
    for (const call of [openai, claude, gemini, ollama]) {
      expect(JSON.stringify(call)).not.toMatch(/sk-|secret/);
      expect(Object.keys(call.headers).map((h) => h.toLowerCase())).not.toContain("authorization");
    }
    expect(modelsCall(provider("anthropic"), true).url).toBe(
      "https://api.anthropic.com/v1/models?limit=1000",
    );
  });

  it("reads the desktop's recorded responses", () => {
    const cases: [ProviderKind, string][] = [
      ["openai", "openai_responses.json"],
      ["anthropic", "anthropic.json"],
      ["gemini", "gemini.json"],
      ["ollama", "chat.json"],
    ];
    for (const [kind, file] of cases) {
      const c = parseCompletion(kind, fixture(file));
      expect(c.text, file).toBe("Mitochondria make ATP."); // thinking and reasoning left out
      expect(c.usage?.input, file).toBeGreaterThan(0);
    }
    expect(() => parseCompletion("openai", fixture("openai_unsupported.json"))).toThrow(
      ProviderError,
    );
    expect(parseModels("ollama", fixture("chat_models.json")).map((m) => m.id)).toEqual([
      "llama3.3",
      "qwen2.5vl:7b",
    ]);
    expect(parseModels("anthropic", fixture("anthropic_models.json")).length).toBeGreaterThan(0);
    const gemini = parseModels("gemini", fixture("gemini_models.json"));
    expect(gemini.length).toBeGreaterThan(0);
    expect(gemini.every((m) => !m.id.startsWith("models/"))).toBe(true);
  });
});

describe("vault AI rules on the phone", () => {
  const config = JSON.stringify({
    ai: {
      folders: { Medical: "never", Journal: "local", "Journal/Public": "any", "/Odd/": "nonsense" },
      models: { Lab: ["ollama/llama3.3", "lmstudio/*"], lab: ["ollama/llama3.3"] },
    },
  });

  it("applies the most specific rule, the stricter spelling, and a note's own mark", () => {
    const r = parseAiRules(config);
    expect(ruleForNote(r.folders, "Medical/x.md", "")).toBe("never");
    expect(ruleForNote(r.folders, "Journal/day.md", "")).toBe("local");
    expect(ruleForNote(r.folders, "Journal/Public/post.md", "")).toBe("any");
    expect(ruleForNote(r.folders, "journal/day.md", "")).toBe("local"); // case ignored
    expect(ruleForNote(r.folders, "Odd/x.md", "")).toBe("never"); // unknown value
    expect(ruleForNote(r.folders, "School/a.md", "---\nai-access: local\n---\nx")).toBe("local");
    expect(ruleForNote(r.folders, "School/a.md", "---\nai-access: [\n---\nx")).toBe("never");
    // A note's mark never loosens its folder's rule.
    expect(ruleForNote(r.folders, "Journal/a.md", "---\nai-access: any\n---\n")).toBe("local");
    expect(
      allowlistsFor(r.models, "Lab/run.md")
        .map((l) => l.at)
        .sort(),
    ).toEqual(["Lab", "lab"]);
  });

  it("fails closed when the rules can't be read", () => {
    expect(() => parseAiRules("{ not json")).toThrow(RulesUnreadable);
    expect(() => parseAiRules(JSON.stringify({ ai: { folders: ["Medical"] } }))).toThrow(
      RulesUnreadable,
    );
    expect(() => parseAiRules(JSON.stringify({ ai: { models: "ollama/*" } }))).toThrow(
      RulesUnreadable,
    );
    expect(parseAiRules("{}").folders.rule("x.md")).toBe("any");
  });
});

describe("choosing a provider under the rules", () => {
  const settings: PhoneAiSettings = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      provider("anthropic", { model: "claude-sonnet-5" }),
      provider("ollama", { model: "llama3.3" }),
      provider("custom", { baseUrl: "https://ai.example.org/v1", model: "big" }),
    ],
    tasks: { ask: { provider: "anthropic", model: "claude-haiku-4-5" } },
    fallback: ["custom", "ollama"],
  };
  const keys = new Map([["anthropic", "https://api.anthropic.com:443"]]);
  const rules = parseAiRules(
    JSON.stringify({
      ai: { folders: { Medical: "never", Journal: "local" }, models: { Lab: ["ollama/*"] } },
    }),
  );
  const run = (paths: string[], s = settings, k = keys) =>
    plan({
      task: "ask",
      settings: s,
      rules,
      sources: paths.map((path) => ({ path, text: "" })),
      endpoint,
      keyOrigins: k,
    });

  it("uses the task's choice, then the fallbacks in order", () => {
    const p = run(["School/Bio.md"]);
    expect(p.ok && p.candidates.map((c) => `${c.provider.id}/${c.model}`)).toEqual([
      "anthropic/claude-haiku-4-5",
      "custom/big",
      "ollama/llama3.3",
    ]);
  });

  it("refuses never, keeps local notes on the phone and honours model lists", () => {
    const never = run(["School/Bio.md", "Medical/Scan.md"]);
    expect(never).toMatchObject({ ok: false, rule: "never" });
    expect(!never.ok && never.message).toContain("Medical/Scan.md");

    const local = run(["Journal/day.md"]);
    expect(local.ok && local.candidates.map((c) => c.provider.id)).toEqual(["ollama"]);
    expect(local.ok && local.skipped.join()).toContain("isn't on this phone");

    const lab = run(["Lab/run.md"]);
    expect(lab.ok && lab.candidates.map((c) => c.provider.id)).toEqual(["ollama"]);

    const onlyCloud = { ...settings, fallback: [] };
    const blocked = run(["Journal/day.md"], onlyCloud);
    expect(blocked).toMatchObject({ ok: false, rule: "local" });
  });

  it("needs a key saved for the provider's current address", () => {
    const moved = { ...settings, fallback: [] };
    expect(run(["a.md"], moved, new Map())).toMatchObject({ ok: false });
    const other = new Map([["anthropic", "https://proxy.example.com:443"]]);
    const p = run(["a.md"], moved, other);
    expect(!p.ok && p.message).toContain("saved for another address");
  });
});

describe("sending", () => {
  const settings: PhoneAiSettings = {
    ...DEFAULT_AI_SETTINGS,
    providers: [
      provider("anthropic", { model: "claude-sonnet-5" }),
      provider("ollama", { model: "llama3.3" }),
    ],
    tasks: { ask: { provider: "anthropic", model: "claude-sonnet-5" } },
    fallback: ["ollama"],
  };

  function transport(answer: (call: HttpCall) => { status: number; body: string }) {
    const calls: HttpCall[] = [];
    const t: AiTransport = {
      endpoint,
      keyOrigin: async (id) => (id === "anthropic" ? "https://api.anthropic.com:443" : null),
      send: async (call) => {
        calls.push(call);
        return answer(call);
      },
    };
    return { t, calls };
  }
  const reply = (text: string) => ({
    status: 200,
    body: JSON.stringify({ choices: [{ message: { content: text } }], model: "llama3.3" }),
  });
  const messages = () => [{ role: "user" as const, text: "hi" }];

  it("re-reads the rules when sending, and falls back when a provider fails", async () => {
    const fs = new MemoryFs({ "Journal/day.md": "Dear diary", "School/Bio.md": "Cells" });
    const log: LogEntry[] = [];
    const { t, calls } = transport((c) =>
      c.url.includes("anthropic")
        ? { status: 529, body: JSON.stringify({ error: { message: "Overloaded" } }) }
        : reply("From the phone"),
    );
    const a = await send({
      fs,
      transport: t,
      settings,
      task: "ask",
      paths: ["School/Bio.md"],
      messages,
      log: (e) => log.push(...e),
    });
    expect(a.completion.text).toBe("From the phone");
    expect(calls.map((c) => c.keyId)).toEqual(["anthropic", null]);
    expect(log.map((e) => e.outcome)).toEqual(["failed", "sent"]);
    expect(log[0]!.detail).toBe("Overloaded");
    expect(JSON.stringify(log)).not.toContain("Cells"); // metadata only

    // A rule added on the desktop in the meantime is honoured at once.
    await fs.write(
      ".axisnotes/config.json",
      JSON.stringify({ ai: { folders: { School: "never" } } }),
    );
    await expect(
      send({ fs, transport: t, settings, task: "ask", paths: ["School/Bio.md"], messages }),
    ).rejects.toThrow("AI: never");
    await fs.write(".axisnotes/config.json", "{ broken");
    await expect(
      send({ fs, transport: t, settings, task: "ask", paths: ["School/Bio.md"], messages }),
    ).rejects.toThrow("isn't valid JSON");
    expect(calls).toHaveLength(2);
  });

  it("marks an answer saved as a note with its sources' rule", async () => {
    const fs = new MemoryFs({
      ".axisnotes/config.json": JSON.stringify({ ai: { folders: { Journal: "local" } } }),
      "Journal/day.md": "Dear diary",
    });
    const { t } = transport(() => reply("Summary"));
    const a = await send({
      fs,
      transport: t,
      settings,
      task: "ask",
      paths: ["Journal/day.md"],
      messages,
    });
    expect(a.rule).toBe("local");
    expect(answerNote("Answer.md", a, "Summary")).toBe("---\nai-access: local\n---\nSummary\n");
  });
});

describe("fix text and settings", () => {
  it("fixes the body only and cleans the reply as the desktop does", () => {
    const text = "---\ntags: [a]\n---\nTeh cat\n";
    expect(fixableBody(text)).toEqual({ head: "---\ntags: [a]\n---\n", body: "Teh cat\n" });
    expect(fixMessages([{ path: "a.md", text }])[1]!.text).toBe("Teh cat\n");
    expect(cleanReply("```\nThe cat\n```", "Teh cat\n")).toBe("The cat\n");
  });

  it("reads saved settings tolerantly and forgets a removed provider everywhere", () => {
    const s = parseAiSettings(
      JSON.stringify({
        providers: [
          { id: "ollama", kind: "ollama", model: "llama3.3" },
          { id: "ollama", kind: "ollama" },
          { id: "x", kind: "nonsense" },
        ],
        tasks: { ask: { provider: "ollama", model: "" }, other: {} },
        fallback: ["ollama", "gone", 3],
        confirmAboveTokens: -1,
      }),
    );
    expect(s.providers.map((p) => p.id)).toEqual(["ollama"]);
    expect(s.fallback).toEqual(["ollama"]);
    expect(s.confirmAboveTokens).toBe(4000);
    const r = removeProvider(s, "ollama");
    expect(r).toMatchObject({ providers: [], tasks: {}, fallback: [] });
    expect(parseAiSettings("nope")).toEqual(DEFAULT_AI_SETTINGS);
  });
});

describe("addresses without the native module", () => {
  it("agrees with the desktop on what stays local, and refuses what it can't read", () => {
    const local = [
      "http://localhost:11434/v1",
      "http://127.0.0.1:1234/v1",
      "http://[::1]:8080",
      "https://LOCALHOST/v1",
      "http://ai.localhost/v1",
    ];
    const remote = [
      "http://evil.com#.localhost",
      "http://evil.com?.localhost",
      "https://api.openai.com/v1",
      "http://localhost.evil.com",
      "http://localhost./v1",
    ];
    for (const url of local) {
      expect(endpointInfo(url), url).toMatchObject({ local: true, problem: "" });
      expect(isLocalUrl(url), url).toBe(true);
    }
    for (const url of remote) {
      expect(endpointInfo(url).local, url).toBe(false);
      expect(isLocalUrl(url), url).toBe(false);
    }
    // Forms the desktop reads one way and a phone parser might read another: refused.
    expect(endpointInfo("http://localhost@evil.com").problem).toMatch(/user name/);
    expect(endpointInfo("http://evil.com\\.localhost").problem).not.toBe("");
    expect(endpointInfo("http://192.168.1.20:11434/v1").problem).toMatch(/Plain http/);
    expect(endpointInfo("https://api.anthropic.com/v1").origin).toBe(
      "https://api.anthropic.com:443",
    );
    expect(endpointInfo("ftp://x").problem).toMatch(/https/);
  });
});
