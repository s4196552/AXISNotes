import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { copyBlockLink } from "../commands/actions";
import { setActiveEditor } from "./activeEditor";
import { Editor } from "./Editor";
import { anchorCompletions, EMBED_SAVE_DELAY_MS, embedControllerFor, notePath } from "./embeds";
import { resetUnsavedWork, saveAll } from "../files/unsavedWork";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

beforeAll(() => {
  (globalThis as { jest?: unknown }).jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
  const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect });
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

const TASKS = "# Tasks\n\n- a\n- buy milk ^b1\n  - 2%\n- c\n";

beforeEach(async () => {
  resetUnsavedWork();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.b = createMemoryBackend({
    "Note.md": "Intro\n\n![[Tasks#^b1]]\n\n![[Tasks#^zz]]\n",
    "Tasks.md": TASKS,
  });
  useAppStore.setState({ activePath: "Note.md", pendingTarget: null, error: null, notice: null });
  await act(() => useAppStore.getState().refreshTree());
});
afterEach(() => vi.useRealTimers());

async function openNote(path = "Note.md") {
  const utils = render(<Editor path={path} />);
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
  return utils;
}

function embeddedView(label: string) {
  const content = screen.getByLabelText(`Embedded ${label}`);
  return EditorView.findFromDOM(content.closest(".cm-editor") as HTMLElement)!;
}

describe("embeds", () => {
  it("shows the referenced block and writes edits back into the source note", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    expect(nested.state.doc.toString()).toBe("- buy milk ^b1\n  - 2%");

    act(() => nested.dispatch({ changes: { from: "- buy milk".length, insert: " organic" } }));
    await act(() => vi.advanceTimersByTimeAsync(EMBED_SAVE_DELAY_MS + 50));
    await waitFor(() =>
      expect(h.b.files()["Tasks.md"]).toBe("# Tasks\n\n- a\n- buy milk organic ^b1\n  - 2%\n- c\n"),
    );
    // The note containing the embed is untouched.
    expect(h.b.files()["Note.md"]).toBe("Intro\n\n![[Tasks#^b1]]\n\n![[Tasks#^zz]]\n");
  });

  it("saves an edit still waiting to save when everything is saved at once (T-073)", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    act(() => nested.dispatch({ changes: { from: "- buy milk".length, insert: " oat" } }));
    expect(await act(() => saveAll())).toEqual([]);
    expect(h.b.files()["Tasks.md"]).toContain("- buy milk oat ^b1");
  });

  it("keeps an edit and reports it when the source block changed before everything is saved", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy bread"));
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    expect(await act(() => saveAll())).toEqual([{ path: "Tasks.md", reason: "conflict" }]);
    // Neither version is lost.
    expect(nested.state.doc.toString()).toBe("X- buy milk ^b1\n  - 2%");
    expect(h.b.files()["Tasks.md"]).toContain("buy bread ^b1");
    expect(screen.getByText("changed in the source — not saved")).toBeInTheDocument();
  });

  it("an ordinary save keeps the edit when the source block changed (T-074)", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy bread"));
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    // e.g. the blur save that clicking elsewhere (or Install) starts
    const root = screen.getByLabelText("Embedded Tasks#^b1").closest(".cm-embed") as HTMLElement;
    await act(() => embedControllerFor(root)!.save());
    expect(nested.state.doc.toString()).toBe("X- buy milk ^b1\n  - 2%");
    expect(h.b.files()["Tasks.md"]).toContain("buy bread ^b1");
    expect(await act(() => saveAll())).toEqual([{ path: "Tasks.md", reason: "conflict" }]);
  });

  it("keeps a closed embed's edit in a new file when it can't be written back", async () => {
    const { unmount } = await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy bread"));
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    unmount();
    expect(await act(() => saveAll())).toEqual([]);
    expect(h.b.files()["Tasks.md"]).toContain("buy bread ^b1");
    const kept = Object.entries(h.b.files()).filter(([p]) => p.startsWith("Tasks (unsaved "));
    expect(kept.map(([, c]) => c)).toEqual(["X- buy milk ^b1\n  - 2%"]);
  });

  it("asks before overwriting or dropping an edit when the source block changed", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    let nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy bread"));
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    await act(() => vi.advanceTimersByTimeAsync(EMBED_SAVE_DELAY_MS + 50));
    expect(await screen.findByText("changed in the source — not saved")).toBeInTheDocument();
    // Autosave kept the edit and wrote nothing.
    expect(nested.state.doc.toString()).toBe("X- buy milk ^b1\n  - 2%");
    expect(h.b.files()["Tasks.md"]).toContain("buy bread ^b1");

    // Another save (e.g. the blur from pressing a button) keeps the same buttons, and
    // pressing one doesn't take focus from the embed.
    const keep = screen.getByRole("button", { name: "Keep mine" });
    const root = screen.getByLabelText("Embedded Tasks#^b1").closest(".cm-embed") as HTMLElement;
    act(() => nested.dispatch({ changes: { from: 1, insert: "!" } }));
    await act(() => embedControllerFor(root)!.save());
    expect(screen.getByRole("button", { name: "Keep mine" })).toBe(keep);
    expect(fireEvent.mouseDown(keep)).toBe(false);
    act(() => nested.dispatch({ changes: { from: 1, to: 2 } }));

    // "Keep mine" writes this version over the changed block.
    fireEvent.click(keep);
    await waitFor(() =>
      expect(h.b.files()["Tasks.md"]).toBe("# Tasks\n\n- a\nX- buy milk ^b1\n  - 2%\n- c\n"),
    );
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    expect(await act(() => saveAll())).toEqual([]);

    // "Reload from source" drops the edit for the source's version.
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy oats"));
    nested = embeddedView("Tasks#^b1");
    act(() => nested.dispatch({ changes: { from: 0, insert: "Y" } }));
    await act(() => vi.advanceTimersByTimeAsync(EMBED_SAVE_DELAY_MS + 50));
    fireEvent.click(await screen.findByRole("button", { name: "Reload from source" }));
    await waitFor(() =>
      expect(embeddedView("Tasks#^b1").state.doc.toString()).toBe("- buy oats ^b1\n  - 2%"),
    );
    expect(h.b.files()["Tasks.md"]).toContain("buy oats ^b1");
    expect(await act(() => saveAll())).toEqual([]);
  });

  it('never writes "Keep mine" into a vault opened meanwhile', async () => {
    useAppStore.setState({ vault: { root: "/memory/Demo Vault", name: "Demo Vault" } });
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", TASKS.replace("buy milk", "buy bread"));
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    await act(() => vi.advanceTimersByTimeAsync(EMBED_SAVE_DELAY_MS + 50));
    const keep = await screen.findByRole("button", { name: "Keep mine" });
    await h.b.openVault("/elsewhere/B"); // same paths, another vault
    fireEvent.click(keep);
    await waitFor(() =>
      expect(screen.getByText(/save failed: .*no longer the open vault/)).toBeTruthy(),
    );
    expect(h.b.files()["Tasks.md"]).toContain("buy bread ^b1");
  });

  it("offers only to discard an edit whose block is gone from the source", async () => {
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Tasks#^b1")).toBeInTheDocument());
    const nested = embeddedView("Tasks#^b1");
    await h.b.writeFile("Tasks.md", "# Tasks\n\n- a\n");
    act(() => nested.dispatch({ changes: { from: 0, insert: "X" } }));
    await act(() => vi.advanceTimersByTimeAsync(EMBED_SAVE_DELAY_MS + 50));
    expect(await screen.findByText("no longer in the source — not saved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    expect(await act(() => saveAll())).toEqual([{ path: "Tasks.md", reason: "conflict" }]);
    fireEvent.click(screen.getByRole("button", { name: "Discard my edit" }));
    expect(await screen.findByText("Block ^b1 not found.")).toBeInTheDocument();
    expect(await act(() => saveAll())).toEqual([]);
    expect(h.b.files()["Tasks.md"]).toBe("# Tasks\n\n- a\n");
  });

  it("explains missing blocks and makes self-embeds read-only", async () => {
    h.b = createMemoryBackend({ "Note.md": "para ^own\n\n![[Note#^own]]\n\n![[Nope]]\n" });
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Note#^own")).toBeInTheDocument());
    expect(screen.getByLabelText("Embedded Note#^own")).toHaveAttribute("contenteditable", "false");
    expect(screen.getByText("read-only here")).toBeInTheDocument();
    expect(await screen.findByText("“Nope” doesn't exist yet.")).toBeInTheDocument();
  });

  it("reports a missing block id", async () => {
    await openNote();
    expect(await screen.findByText("Block ^zz not found.")).toBeInTheDocument();
  });
});

describe("anchor completion", () => {
  function contextFor(doc: string) {
    const state = EditorState.create({ doc, extensions: [notePath.of("Note.md")] });
    return { state, ctx: new CompletionContext(state, doc.length, false) };
  }

  it("completes headings and blocks, adding a block id to the target note", async () => {
    const headings = await anchorCompletions(contextFor("see [[Tasks#").ctx);
    expect(headings?.options.map((o) => o.label)).toEqual(["Tasks"]);

    const { state, ctx } = contextFor("see [[Tasks#^");
    const r = (await anchorCompletions(ctx))!;
    expect(r.options.map((o) => [o.label, o.detail])).toEqual([
      ["a", "new id"],
      ["buy milk", "^b1"],
      ["2%", "new id"],
      ["c", "new id"],
    ]);
    const view = new EditorView({ state });
    const option = r.options.find((o) => o.label === "c")!;
    await (option.apply as (v: EditorView, c: unknown, f: number, t: number) => Promise<void>)(
      view,
      option,
      r.from,
      state.doc.length,
    );
    const id = /- c \^([a-z0-9]+)/.exec(h.b.files()["Tasks.md"]!)![1]!;
    expect(view.state.doc.toString()).toBe(`see [[Tasks#^${id}]]`);
  });
});

describe("copy block link", () => {
  it("adds an id to the block at the cursor and copies the link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const view = new EditorView({
      state: EditorState.create({ doc: "# H\n\n- one\n- two", selection: { anchor: 12 } }),
    });
    setActiveEditor(view, "Folder/My Note.md");
    const link = await copyBlockLink();
    const id = /\^([a-z0-9]+)$/.exec(view.state.doc.toString())![1];
    expect(view.state.doc.toString()).toBe(`# H\n\n- one\n- two ^${id}`);
    expect(link).toBe(`[[My Note#^${id}]]`);
    expect(writeText).toHaveBeenCalledWith(link);
    expect(useAppStore.getState().notice).toContain("Copied");

    view.dispatch({ selection: { anchor: 1 } });
    expect(await copyBlockLink()).toBeNull(); // headings can't carry ids
    setActiveEditor(null);
  });
});

describe("image embeds", () => {
  it("shows ![[image.png|width]] as an image found anywhere in the vault", async () => {
    h.b = createMemoryBackend({
      "Pic.md": "Look:\n\n![[cat.png|120]]\n\n![[nope.png]]\n",
      "pics/cat.png": "",
    });
    h.b.fileUrl = (p: string) => `asset://vault/${p}`;
    await act(() => useAppStore.getState().refreshTree());
    render(<Editor path="Pic.md" />);
    const img = (await screen.findByAltText("cat.png")) as HTMLImageElement;
    expect(img.src).toBe("asset://vault/pics/cat.png");
    expect(img.width).toBe(120);
    expect(screen.getByText("🖼 nope.png (not found)")).toBeInTheDocument();
  });
});

describe("math in embeds (T-325)", () => {
  it("renders $…$ and $$…$$ math inside an embedded block", async () => {
    const { loadKatex } = await import("./math");
    await loadKatex();
    h.b = createMemoryBackend({
      "Note.md": "Intro\n\n![[Physics]]\n",
      "Physics.md": "Energy $E=mc^2$ and\n\n$$\nF = ma\n$$\n",
    });
    await act(() => useAppStore.getState().refreshTree());
    await openNote();
    await waitFor(() => expect(screen.getByLabelText("Embedded Physics")).toBeInTheDocument());
    const nested = embeddedView("Physics");
    await waitFor(() => expect(nested.dom.querySelectorAll(".cm-math .katex")).toHaveLength(2));
    expect(nested.dom.querySelectorAll(".cm-math-display")).toHaveLength(1);
  });
});
