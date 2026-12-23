import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { initialTabs } from "../../app/tabs";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { parseSheet } from "../../lib/formula/sheet";
import { registerDocument } from "../files/unsavedWork";
import { FileTree } from "../filetree";
import { clearTreeUndo } from "../filetree/undo";
import { convertFiles, convertKind, convertOpenFile } from "./convertFile";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

async function setup(files: Record<string, string>) {
  h.b = createMemoryBackend(files);
  await h.b.openVault("/vault");
  useAppStore.setState({
    vault: { root: "/vault", name: "Vault" },
    tree: null,
    activePath: null,
    tabs: initialTabs(),
    mainView: "note",
    pendingTarget: null,
    error: null,
    notice: null,
  });
  await act(() => useAppStore.getState().refreshTree());
}
const store = () => useAppStore.getState();
const made = (path: string) => h.b.files()[path];

beforeEach(() => {
  localStorage.clear();
  useConfig.setState({ config: structuredClone(DEFAULT_CONFIG) });
  clearTreeUndo();
});
afterEach(() => vi.restoreAllMocks());

describe("Convert to", () => {
  it("makes a new file beside the original, opens it and says so", async () => {
    await setup({ "School/Plan.md": "# Plan\n\nText" });
    await act(() => convertFiles(["School/Plan.md"], "grid"));
    expect(made("School/Plan.md")).toBe("# Plan\n\nText");
    expect(parseSheet(made("School/Plan.axgrid")!).cells).toEqual({ A1: "Plan", A2: "Text" });
    expect(store().activePath).toBe("School/Plan.axgrid");
    expect(store().notice).toBe("Converted to a grid. The original is unchanged.");
    // Again: a free name, never over the first one.
    await act(() => convertFiles(["School/Plan.md"], "grid"));
    expect(made("School/Plan 1.axgrid")).toBeDefined();
  });

  it("gives the new file the original's AI rule and models", async () => {
    await setup({ "Medical.md": "Private", "Mark.md": "---\nai-access: never\n---\nPrivate" });
    await act(() =>
      useConfig.getState().update((c) => ({
        ...c,
        ai: { ...c.ai, folders: { "Medical.md": "local" }, models: { "Medical.md": ["ollama/*"] } },
      })),
    );
    await act(() => convertFiles(["Medical.md"], "board"));
    await act(() => convertFiles(["Mark.md"], "canvas"));
    const { ai } = useConfig.getState().config;
    expect(ai.folders).toMatchObject({ "Medical.axboard": "local", "Mark.axcanvas": "never" });
    expect(ai.models["Medical.axboard"]).toEqual(["ollama/*"]);
    expect(made("Medical.axboard")).toContain("Private");
  });

  it("never ends up looser than the original's folder", async () => {
    const image = { id: "i", type: "image", fileId: "f", x: 0, y: 0, width: 64, height: 64 };
    const png = { id: "f", dataURL: "data:image/png;base64,iVBORw0KGgo=" };
    await setup({
      "Medical/Mark.md": "---\nai-access: local\n---\nPrivate",
      "Medical/Scan.axcanvas": JSON.stringify({ elements: [image], files: { f: png } }),
    });
    await act(() =>
      useConfig.getState().update((c) => ({
        ...c,
        ai: { ...c.ai, folders: { medical: "never" }, models: { Medical: ["ollama/*"] } },
      })),
    );
    await act(() => convertFiles(["Medical/Mark.md"], "grid"));
    // The folder's rule is stricter than the note's mark: no rule of its own to loosen it.
    expect(useConfig.getState().config.ai.folders).toEqual({ medical: "never" });
    await act(() => convertFiles(["Medical/Scan.axcanvas"], "markdown"));
    const picture = Object.keys(h.b.files()).find((p) => p.endsWith(".png"))!;
    expect(picture.startsWith("Medical/")).toBe(false);
    const { ai } = useConfig.getState().config;
    expect(ai.folders).toEqual({ medical: "never", [picture]: "never" });
    expect(ai.models).toEqual({ Medical: ["ollama/*"], [picture]: ["ollama/*"] });
  });

  it("includes what's typed but not saved yet, and stops when it can't be saved", async () => {
    await setup({ "A.md": "old" });
    const off = registerDocument(
      () => "A.md",
      async () => {
        await h.b.writeFile("A.md", "new");
        return null;
      },
    );
    await act(() => convertFiles(["A.md"], "board"));
    expect(made("A.axboard")).toContain("new");
    off();
    const bad = registerDocument(
      () => "A.md",
      () => Promise.resolve({ path: "A.md", reason: "conflict" as const }),
    );
    await act(() => convertFiles(["A.md"], "grid"));
    bad();
    expect(made("A.axgrid")).toBeUndefined();
    expect(store().error).toContain("changed on disk");
  });

  it("converts several from the file tree's menu, and undo takes them back", async () => {
    await setup({ "A.md": "a", "B.md": "b", "C.axgrid": "" });
    render(<FileTree />);
    const row = (name: string) => screen.getByRole("treeitem", { name });
    fireEvent.click(row("A"));
    fireEvent.click(row("B"), { shiftKey: true });
    fireEvent.contextMenu(row("B"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Convert to" }));
    const menu = within(screen.getByRole("menu", { name: "Convert to" }));
    expect(menu.getAllByRole("menuitem").map((b) => b.textContent)).toEqual([
      "Grid",
      "Canvas",
      "Freeform",
    ]);
    fireEvent.click(menu.getByRole("menuitem", { name: "Freeform" }));
    await waitFor(() =>
      expect([store().error, made("B.axboard")]).toEqual([null, expect.any(String)]),
    );
    await waitFor(() => expect(store().notice).toContain("Converted to 2 freeforms."));
    fireEvent.keyDown(screen.getByRole("tree"), { key: "z", ctrlKey: true });
    await waitFor(() => expect(made("A.axboard")).toBeUndefined());
    expect(made("A.md")).toBe("a");
  });

  it("reports a file it can't read, and leaves nothing behind", async () => {
    await setup({ "Bad.axcanvas": "{oops" });
    await act(() => convertFiles(["Bad.axcanvas"], "markdown"));
    expect(store().error).toContain("Couldn't convert “Bad.axcanvas”");
    expect(made("Bad.md")).toBeUndefined();
  });

  it("the palette command needs a file of another kind", async () => {
    await setup({ "A.md": "a" });
    convertOpenFile("grid");
    expect(store().notice).toBe("Open a note, grid, canvas or freeform to convert it.");
    act(() => store().openFile("A.md"));
    convertOpenFile("markdown");
    expect(store().notice).toBe("This is already a note.");
    expect(convertKind("photo.png")).toBeNull();
  });
});
