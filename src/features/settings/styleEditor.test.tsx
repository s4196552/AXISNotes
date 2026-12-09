import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { BUILTIN_STYLES, type Style } from "../../app/styles";
import { decodePng } from "../../test/png";
import { InvalidAnswer } from "../../lib/aiJson";
import { StyleEditor } from "./StyleEditor";
import { parseProposal, proposalStyle, styleAgentRequest } from "./styleAgent";
import { Settings } from "./Settings";

// T-326: the Style editor, Styles from an image, and the Agent's suggestion.

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});
// jsdom can't draw images: the chalkboard photo is decoded from disk instead.
vi.mock("../../app/palette", async (orig) => {
  const mod = await orig<typeof import("../../app/palette")>();
  return {
    ...mod,
    loadImagePixels: vi.fn(async () => decodePng("src/assets/styles/chalkboard-reference.png")),
    imageJpegBase64: vi.fn(async () => "BASE64"),
  };
});

const IMAGE = "Attachments/Styles/board.png";

beforeEach(async () => {
  h.b = createMemoryBackend({});
  await h.b.openVault("/v");
  h.b.fileUrl = (p: string) => `http://asset.localhost/${p}`;
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG) });
});
afterEach(() => vi.restoreAllMocks());

const config = () => useConfig.getState().config;
const chalk = BUILTIN_STYLES.find((s) => s.id === "chalkboard")!;

function edit(initial: Style, onSave = vi.fn()) {
  render(<StyleEditor initial={initial} own={[]} onSave={onSave} onCancel={vi.fn()} />);
  return onSave;
}

describe("Style editor (T-326)", () => {
  it("previews the Style live and saves it", () => {
    const onSave = edit({ name: "Board", theme: "dark", look: chalk.look });
    const preview = screen.getByRole("img", { name: "Preview" });
    expect(preview.style.getPropertyValue("--bg")).toBe("#2e4f3e");
    expect(preview).toHaveClass("page-chalk");
    fireEvent.input(screen.getByLabelText("Page color"), { target: { value: "#112233" } });
    expect(preview.style.getPropertyValue("--bg")).toBe("#112233");
    fireEvent.change(screen.getByLabelText("Heading size"), { target: { value: "1.2" } });
    expect(preview.style.getPropertyValue("--h1-size")).toBe("1.942em");
    fireEvent.click(screen.getByLabelText("Chalk texture"));
    expect(preview).not.toHaveClass("page-chalk");
    expect(screen.getByRole("status")).toHaveTextContent("Easy to read (WCAG AA)");
    fireEvent.click(screen.getByRole("button", { name: "Save style" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Board",
        look: expect.objectContaining({
          headingScale: 1.2,
          appColors: expect.objectContaining({ mainBg: "#112233" }),
          pageBackground: expect.objectContaining({ texture: "" }),
        }),
      }),
    );
  });

  it("warns when text is hard to read, and fixes it", () => {
    edit({
      name: "Murky",
      theme: "dark",
      look: { appColors: { mainBg: "#333333", mainFg: "#444444", sidebarBg: "", sidebarFg: "" } },
    });
    expect(screen.getByRole("status")).toHaveTextContent(/Below WCAG AA \(text needs 4\.5:1/);
    fireEvent.click(screen.getByRole("button", { name: "Fix" }));
    expect(screen.getByRole("status")).toHaveTextContent("Easy to read (WCAG AA)");
    expect(screen.queryByRole("button", { name: "Fix" })).toBeNull();
  });

  it("makes a Style from an image: its colors, fonts and the image behind the page", async () => {
    h.b.pickImage = async () => "C:/Pictures/board.png";
    h.b.importImage = vi.fn(async (_source: string, folder: string) => ({
      name: "board.png",
      path: `${folder}/board.png`,
      kind: "file" as const,
      modifiedMs: 0,
    }));
    render(<Settings section="styles" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "New style from an image…" }));
    expect(await screen.findByLabelText("Style name")).toHaveValue("board");
    expect(h.b.importImage).toHaveBeenCalledWith("C:/Pictures/board.png", "Attachments/Styles");
    // The chalkboard: handwriting first, the board's green behind light text.
    expect(screen.getByLabelText("Body font")).toHaveValue("Virgil");
    expect(screen.getByLabelText("Image colors")).toHaveTextContent("Background");
    const preview = screen.getByRole("img", { name: "Preview" });
    expect(preview).toHaveClass("page-image");
    expect(preview.style.getPropertyValue("--page-image")).toBe(
      `url("http://asset.localhost/${IMAGE}")`,
    );
    fireEvent.change(screen.getByLabelText("Dim image"), { target: { value: "0.8" } });
    expect(preview.style.getPropertyValue("--page-dim")).toBe("80%");
    fireEvent.click(screen.getByRole("button", { name: "Use colors + Book serif" }));
    expect(screen.getByLabelText("Body font")).toHaveValue("Georgia");
    fireEvent.click(screen.getByRole("button", { name: "Save style" }));
    await waitFor(() => expect(config().styles.map((s) => s.name)).toEqual(["board"]));
    expect(config().styles[0]!.look).toMatchObject({
      noteFont: "Georgia",
      pageBackground: { image: IMAGE, dim: 0.8 },
    });
  });

  it("asks the Agent through the AI layer, saying where the image goes first", async () => {
    const plan = vi.spyOn(h.b, "aiPlan").mockResolvedValue({
      providerId: "openai",
      providerName: "OpenAI",
      model: "gpt-6-sol",
      local: false,
      estimatedInputTokens: 900,
      needsConfirm: false,
      estimatedCost: null,
      rule: "any",
    });
    const run = vi.spyOn(h.b, "aiRun").mockResolvedValue({
      text: JSON.stringify({
        name: "Gas laws",
        description: "A green chalkboard with chalk equations.",
        background: "#355e46",
        text: "#f1f1ea",
        heading: "#ffe58a",
        font: "handwritten",
      }),
      providerId: "openai",
      providerName: "OpenAI",
      model: "gpt-6-sol",
      local: false,
      usage: null,
      fallbackFrom: null,
      rule: "any",
    } as never);
    edit({
      name: "",
      theme: "dark",
      look: { pageBackground: { image: IMAGE, dim: 0.5, blur: 0, texture: "" } },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ask the Agent to suggest a style…" }),
    );
    expect(await screen.findByText(/Sends the image to OpenAI · gpt-6-sol/)).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
    expect(plan.mock.calls[0]![0]).toMatchObject({ task: "handwriting", sources: [IMAGE] });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByLabelText("Style name")).toHaveValue("Gas laws"));
    expect(run.mock.calls[0]![1]).toMatchObject({ task: "handwriting", sources: [IMAGE] });
    expect(screen.getByLabelText("Body font")).toHaveValue("Virgil");
    expect(screen.getByLabelText("Page color")).toHaveValue("#355e46");
    expect(screen.getByText(/A green chalkboard with chalk equations/)).toBeInTheDocument();
  });

  it("doesn't send an image from a folder the AI may never read", async () => {
    await h.b.writeFile(
      ".axisnotes/config.json",
      JSON.stringify({ ai: { folders: { Attachments: "never" } } }),
    );
    const run = vi.spyOn(h.b, "aiRun");
    edit({
      name: "x",
      theme: "dark",
      look: { pageBackground: { image: IMAGE, dim: 0.5, blur: 0, texture: "" } },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Ask the Agent to suggest a style…" }),
    );
    expect(await screen.findByText(/AI: never/)).toBeInTheDocument();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("the Agent's proposal (T-326)", () => {
  it("is a vision request with the image as its source", () => {
    const r = styleAgentRequest("BASE64", IMAGE);
    expect(r).toMatchObject({ task: "handwriting", json: true, sources: [IMAGE] });
    expect(r.messages[1]!.content[0]).toEqual({
      type: "image",
      mime: "image/jpeg",
      data: "BASE64",
    });
  });

  it("must have real colours and a known font, and is made readable", () => {
    expect(() =>
      parseProposal(
        '{"name":"x","description":"d","background":"green","text":"#fff","heading":"#ff0","font":"sans"}',
      ),
    ).toThrow(InvalidAnswer);
    expect(() =>
      parseProposal(
        '{"name":"x","description":"d","background":"#000","text":"#fff","heading":"#ff0","font":"comic"}',
      ),
    ).toThrow(InvalidAnswer);
    const p = parseProposal(
      '```json\n{"name":"Dim","description":"d","background":"#222222","text":"#333333","heading":"#2a2a2a","font":"mono"}\n```',
    );
    const s = proposalStyle(p, IMAGE);
    expect(s.look.noteFont).toBe("Consolas");
    expect(s.look.appColors!.mainFg).not.toBe("#333333");
    expect(s.look.pageBackground!.image).toBe(IMAGE);
  });
});
