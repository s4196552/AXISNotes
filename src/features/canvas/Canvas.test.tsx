import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { AUTOSAVE_DELAY_MS } from "../files/useFileDocument";
import { serializeCanvas } from "../../lib/canvas";
import { setAiResponder } from "../../ipc/memoryAi";
import { Canvas } from "./Canvas";
import { getCanvas } from "./activeCanvas";
import { useConfig } from "../../app/config";

type El = {
  id: string;
  type: string;
  version?: number;
  link?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  isDeleted?: boolean;
};
interface FakeProps {
  initialData: {
    elements: El[];
    appState: Record<string, unknown>;
    files: Record<string, unknown>;
  };
  onChange(els: El[], st: Record<string, unknown>, files: Record<string, unknown>): void;
  excalidrawAPI(api: unknown): void;
  renderEmbeddable(el: El): React.ReactNode;
  validateEmbeddable(link: string): boolean | undefined;
  onLinkOpen(el: El, ev: { preventDefault(): void }): void;
  viewModeEnabled?: boolean;
}

const h = vi.hoisted(() => ({
  b: null as unknown as MemoryBackend,
  props: null as FakeProps | null,
  api: null as null | {
    getSceneElements(): El[];
    updateScene(u: { elements: El[]; captureUpdate?: string }): void;
    undo(): boolean;
  },
  mounts: 0,
  selected: {} as Record<string, boolean>,
  exported: [] as El[][],
  captures: [] as (string | undefined)[],
}));

vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

// Excalidraw needs a real <canvas>; this stand-in keeps a scene and reports changes.
vi.mock("./excalidraw", async () => {
  const React = await import("react");
  const Noop = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  const any = new Proxy({}, { get: () => Noop });
  let n = 0;
  function Excalidraw(props: FakeProps) {
    const [scene, setScene] = React.useState<El[]>(props.initialData.elements);
    h.props = props;
    React.useEffect(() => {
      h.mounts++;
      const st = { ...props.initialData.appState };
      const api = {
        getAppState: () => ({
          offsetLeft: 0,
          offsetTop: 0,
          width: 800,
          height: 600,
          selectedElementIds: h.selected,
        }),
        getFiles: () => ({}),
        getSceneElements: () => current.filter((e) => !e.isDeleted),
        getSceneElementsIncludingDeleted: () => current,
        addFiles: () => {},
        scrollToContent: () => {},
        updateScene: ({ elements, captureUpdate }: { elements: El[]; captureUpdate?: string }) => {
          h.captures.push(captureUpdate);
          if (captureUpdate === "IMMEDIATELY" || captureUpdate === "NEVER") {
            // As Excalidraw's store: elements in the scene that aren't committed yet (local
            // edits in progress) are left out of what this update commits.
            const next = new Map(elements.map((e) => [e.id, e]));
            for (const prev of current) {
              if (!next.has(prev.id)) continue;
              const was = snapshot.get(prev.id);
              if (!was) next.delete(prev.id);
              else if ((was.version ?? 1) < (prev.version ?? 1)) next.set(prev.id, was);
            }
            if (captureUpdate === "IMMEDIATELY") {
              // The undo step: how each element it changes was before.
              const step = new Map<string, El | undefined>();
              for (const id of new Set([...snapshot.keys(), ...next.keys()]))
                if (snapshot.get(id)?.version !== next.get(id)?.version)
                  step.set(id, snapshot.get(id));
              if (step.size) undoStack.push(step);
            }
            snapshot = next;
          }
          current = elements;
          setScene(elements);
          props.onChange(elements, st, props.initialData.files);
        },
        /** Ctrl+Z: put back what the last undo step changed. */
        undo: () => {
          const step = undoStack.pop();
          if (!step) return false;
          let els = current.filter((e) => !step.has(e.id) || step.get(e.id));
          els = els.map((e) => (step.has(e.id) ? step.get(e.id)! : e));
          for (const [id, was] of step) if (was && !els.some((e) => e.id === id)) els.push(was);
          snapshot = new Map(els.map((e) => [e.id, e]));
          current = els;
          setScene(els);
          props.onChange(els, st, props.initialData.files);
          return true;
        },
      };
      let current = props.initialData.elements;
      let snapshot = new Map(current.map((e) => [e.id, e]));
      const undoStack: Map<string, El | undefined>[] = [];
      h.api = api;
      props.excalidrawAPI(api);
      props.onChange(current, st, props.initialData.files);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement(
      "div",
      { "data-testid": "excalidraw" },
      React.createElement(
        "div",
        { key: "toolbar", className: "App-toolbar" },
        React.createElement(
          "div",
          { className: "Stack Stack_horizontal" },
          // As Excalidraw 0.18's shape row: tools, the eraser (0), a divider, More tools.
          React.createElement(
            "label",
            { key: "rect", className: "ToolIcon Shape" },
            React.createElement("input", { "data-testid": "toolbar-rectangle" }),
          ),
          React.createElement(
            "label",
            { key: "eraser", className: "ToolIcon Shape" },
            React.createElement("input", { "data-testid": "toolbar-eraser" }),
          ),
          React.createElement("div", { key: "div", className: "App-toolbar__divider" }),
          React.createElement("button", { key: "more", type: "button", title: "More tools" }),
        ),
      ),
      ...scene
        .filter((e) => e.type === "embeddable" && e.link && props.validateEmbeddable(e.link))
        .map((e) => React.createElement("div", { key: e.id }, props.renderEmbeddable(e))),
    );
  }
  return {
    Excalidraw,
    MainMenu: Object.assign(Noop, { DefaultItems: any }),
    WelcomeScreen: Object.assign(Noop, { Hints: any, Center: Object.assign(Noop, any) }),
    CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER", EVENTUALLY: "EVENTUALLY" },
    // Each element: the side with the higher version wins.
    reconcileElements: (local: El[], remote: El[]) => {
      const out = new Map(local.map((e) => [e.id, e]));
      for (const r of remote) {
        const l = out.get(r.id);
        if (!l || (r.version ?? 1) > (l.version ?? 1)) out.set(r.id, r);
      }
      return [...out.values()];
    },
    exportToBlob: ({ elements }: { elements: El[] }) => {
      h.exported.push(elements);
      return Promise.resolve(new Blob(["png"], { type: "image/png" }));
    },
    convertToExcalidrawElements: (els: Omit<El, "id">[]) =>
      els.map((e) => ({ ...e, id: `new${n++}`, version: 1 })),
    getSceneVersion: (els: El[]) => els.reduce((s, e) => s + (e.version ?? 1), 0),
    restoreElements: (els: (Omit<El, "id"> & { id?: string })[]) =>
      els.map((e) => ({ ...e, id: e.id ?? `new${n++}`, version: e.version ?? 1 })),
    viewportCoordsToSceneCoords: (p: { clientX: number; clientY: number }) => ({
      x: p.clientX,
      y: p.clientY,
    }),
  };
});

// As AXIS writes it (pretty-printed), so opening it is not a change.
const BOARD = serializeCanvas({
  elements: [
    { id: "t", type: "text", text: "Plan", version: 1 },
    { id: "c", type: "embeddable", link: "axis:Bio.md", version: 1 },
  ],
  appState: { gridModeEnabled: false },
  files: {},
});

beforeAll(() => {
  (globalThis as { jest?: unknown }).jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.b = createMemoryBackend({
    "Board.axcanvas": BOARD,
    "Bio.md": "---\ntags: [x]\n---\n# Cells\n- mitochondria",
    "Ideas.md": "Build AXIS",
  });
  h.api = null; // not the one of the test before
  h.mounts = 0;
  h.selected = {};
  h.exported = [];
  h.captures = [];
  useAppStore.setState({
    error: null,
    activePath: "Board.axcanvas",
    notes: [
      { path: "Bio.md", name: "Bio", title: null, aliases: [] },
      { path: "Ideas.md", name: "Ideas", title: null, aliases: [] },
      { path: "Board.axcanvas", name: "Board.axcanvas", title: "Board", aliases: [] },
    ],
  });
});
afterEach(() => vi.useRealTimers());

const saved = () =>
  JSON.parse(h.b.files()["Board.axcanvas"]!) as { elements: El[]; source: string };

async function open() {
  const utils = render(<Canvas path="Board.axcanvas" />);
  await screen.findByTestId("excalidraw");
  // It shows a moment before it can be used.
  await waitFor(() => expect(h.api).not.toBeNull());
  return utils;
}

async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS + 10);
  });
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
}

describe("Canvas", () => {
  it("shows note cards as live previews and doesn't rewrite the file on open", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Board" })).toBeInTheDocument();
    expect(await screen.findByText("Cells")).toBeInTheDocument();
    expect(screen.getByText("• mitochondria")).toBeInTheDocument();
    expect(screen.queryByText(/tags/)).toBeNull(); // frontmatter hidden
    await settle();
    expect(h.b.files()["Board.axcanvas"]).toBe(BOARD);
  });

  it("autosaves drawing changes in the Excalidraw format", async () => {
    await open();
    act(() =>
      h.api!.updateScene({
        elements: [...h.api!.getSceneElements(), { id: "ink", type: "freedraw", version: 1 }],
      }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    await settle();
    expect(saved().elements.map((e) => e.id)).toEqual(["t", "c", "ink"]);
    expect(saved().source).toBe("axis");
  });

  it("adds a note card from the picker and opens notes from card links", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /Add note card/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).not.toHaveTextContent("Board"); // only notes can be cards
    fireEvent.click(screen.getByText("Ideas"));
    expect(await screen.findByText("Build AXIS")).toBeInTheDocument();
    await settle();
    const card = saved().elements.find((e) => e.link === "axis:Ideas.md");
    expect(card).toMatchObject({ type: "embeddable", x: 400 - 160, y: 300 - 110 });

    const preventDefault = vi.fn();
    act(() => h.props!.onLinkOpen(card!, { preventDefault }));
    expect(preventDefault).toHaveBeenCalled();
    expect(useAppStore.getState().activePath).toBe("Ideas.md");
  });

  it("takes outside changes in place, without reloading the canvas", async () => {
    await open();
    const next = JSON.parse(BOARD) as { elements: El[] };
    next.elements = [...next.elements, { id: "claude", type: "rectangle", version: 1 }];
    act(() => h.b.externalWrite("Board.axcanvas", JSON.stringify(next)));
    await waitFor(() =>
      expect(h.api!.getSceneElements().map((e) => e.id)).toEqual(["t", "c", "claude"]),
    );
    expect(h.mounts).toBe(1); // same Excalidraw: view and undo history kept
    expect(screen.queryByText(/changed on disk/)).toBeNull();
  });

  it("merges an outside change with unsaved edits and saves both", async () => {
    await open();
    act(() =>
      h.api!.updateScene({
        elements: [...h.api!.getSceneElements(), { id: "ink", type: "freedraw", version: 1 }],
      }),
    );
    const next = JSON.parse(BOARD) as { elements: El[] };
    // Outside: "t" deleted and a shape added.
    next.elements = [next.elements[1]!, { id: "claude", type: "rectangle", version: 1 }];
    act(() => h.b.externalWrite("Board.axcanvas", JSON.stringify(next)));
    await waitFor(() =>
      expect(h.api!.getSceneElements().map((e) => e.id)).toEqual(["c", "ink", "claude"]),
    );
    expect(screen.queryByText(/changed on disk/)).toBeNull();
    await settle();
    expect(saved().elements.map((e) => e.id)).toEqual(["c", "ink", "claude"]);
    expect(h.mounts).toBe(1);
  });

  it("lets the AI chat draw: previews aren't undo steps, the finished drawing is one", async () => {
    const { unmount } = await open();
    const handle = getCanvas("Board.axcanvas")!;
    expect(handle.elements()!.map((e) => e.id)).toEqual(["t", "c"]);
    const ops = [
      { op: "add", id: "a", text: "Prophase", x: 0, y: 0 },
      { op: "add", id: "b", text: "Metaphase", x: 0, y: 150 },
      { op: "arrow", id: "ab", from: "a", to: "b" },
    ];
    const ids = () => h.api!.getSceneElements().map((e) => e.id);
    const draw = handle.begin({ noteOk: (p) => ({ path: p }) })!;
    h.captures = [];
    act(() => draw.preview(ops.slice(0, 1)));
    expect(ids()).toContain("a");
    const label = ids().find((id) => !["t", "c", "a"].includes(id))!;
    act(() => draw.preview(ops));
    expect(ids()).toContain(label); // a redrawn draft keeps its labels' ids
    // The user draws meanwhile; the drawing goes over the scene as it is now.
    act(() =>
      h.api!.updateScene({
        elements: [...h.api!.getSceneElements(), { id: "ink", type: "freedraw", version: 1 }],
      }),
    );
    expect(h.captures.every((c) => c === "EVENTUALLY" || c === undefined)).toBe(true);
    expect(draw.check([{ op: "change", id: "zz" }])[0]).toMatch(/nothing on the canvas/);
    act(() => void draw.commit(ops));
    expect(h.captures.at(-1)).toBe("IMMEDIATELY");
    const drawn = ids();
    expect(drawn).toEqual(expect.arrayContaining(["t", "c", "ink", "a", "b", "ab", label]));
    draw.discard(); // nothing after commit
    expect(ids()).toEqual(drawn);
    await settle();
    expect(saved().elements.find((e) => e.id === "ab")).toMatchObject({ type: "arrow" });

    // Ctrl+Z takes back the whole drawing in one step, and nothing else.
    act(() => void h.api!.undo());
    expect(ids()).toEqual(["t", "c", "ink"]);

    // A change to what's there is one step too.
    act(() => {
      const move = handle.begin({ noteOk: (p) => ({ path: p }) })!;
      move.preview([{ op: "change", id: "t", x: 40, y: 50 }]);
      move.commit([{ op: "change", id: "t", x: 40, y: 50 }]);
    });
    expect(h.api!.getSceneElements().find((e) => e.id === "t")).toMatchObject({ x: 40, y: 50 });
    act(() => void h.api!.undo());
    expect(h.api!.getSceneElements().find((e) => e.id === "t")?.x).toBeUndefined();

    // A stopped drawing is taken back, without an undo step.
    const before = ids();
    const stopped = handle.begin({ noteOk: (p) => ({ path: p }) })!;
    h.captures = [];
    act(() =>
      stopped.preview([
        { op: "delete", id: "c" },
        { op: "add", id: "x", text: "X" },
      ]),
    );
    expect(ids()).not.toContain("c");
    act(() => stopped.discard());
    expect(h.captures).toEqual(["EVENTUALLY", "EVENTUALLY"]);
    expect(ids()).toEqual(before);
    unmount();
    expect(getCanvas("Board.axcanvas")).toBeUndefined();
  });

  it("still reloads when the outside version can't be read", async () => {
    await open();
    act(() => h.b.externalWrite("Board.axcanvas", "{broken"));
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument();
  });

  it("opens unreadable files read-only and never saves them", async () => {
    h.b = createMemoryBackend({ "Board.axcanvas": "{broken" });
    render(<Canvas path="Board.axcanvas" />);
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add note card/ })).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    });
    expect(h.b.files()["Board.axcanvas"]).toBe("{broken");
  });

  it("turns pen strokes into a text element with the handwriting model", async () => {
    vi.useRealTimers();
    const { settings } = await h.b.aiSettings();
    await h.b.aiSaveSettings({
      ...settings,
      providers: [{ id: "ollama", kind: "ollama", name: "Ollama", baseUrl: "", enabled: true }],
    });
    setAiResponder(() => JSON.stringify({ text: "Buy milk", uncertain: [] }));
    try {
      await open();
      const ink = { id: "ink", type: "freedraw", version: 1, x: 10, y: 20, width: 100, height: 40 };
      act(() => h.api!.updateScene({ elements: [...h.api!.getSceneElements(), ink] }));
      fireEvent.click(screen.getByRole("button", { name: /Convert to text/ }));
      expect(await screen.findByLabelText("Transcription")).toHaveTextContent("Buy milk");
      expect(h.exported[0]!.map((e) => e.id)).toEqual(["ink"]); // only the pen strokes
      fireEvent.click(screen.getByLabelText(/Remove the handwriting/));
      fireEvent.click(screen.getByRole("button", { name: "Add to canvas" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(
        () =>
          expect(
            saved().elements.find((e) => e.type === "text" && e.text === "Buy milk"),
          ).toBeTruthy(),
        { timeout: 5000 },
      );
      const els = saved().elements;
      expect(els.find((e) => e.text === "Buy milk")).toMatchObject({ x: 10, y: 20 });
      expect(els.find((e) => e.id === "ink")?.isDeleted ?? true).toBe(true);
    } finally {
      setAiResponder(null);
    }
  });
});

describe("AI in the canvas tool bar", () => {
  it("adds an AI button at the end of the tool bar that opens the prompt", async () => {
    await open();
    const ai = await screen.findByRole("button", { name: "AI" });
    // Right after the eraser (key 0), before the divider and More tools.
    const slot = ai.parentElement!;
    expect(
      slot.previousElementSibling?.querySelector('[data-testid="toolbar-eraser"]'),
    ).not.toBeNull();
    expect(slot.nextElementSibling).toHaveClass("App-toolbar__divider");
    expect(ai).toHaveTextContent("-"); // the key hint
    fireEvent.click(ai);
    expect(screen.getByRole("dialog", { name: "AI on this canvas" })).toBeInTheDocument();
    expect(ai).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(ai);
    expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
  });

  it("opens with the - key (and _), before Excalidraw sees it; Ctrl+- still zooms", async () => {
    await open();
    const excalidraw = vi.fn();
    document.addEventListener("keydown", excalidraw); // where Excalidraw listens
    try {
      fireEvent.keyDown(document.body, { key: "-", code: "Minus", ctrlKey: true });
      expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
      expect(excalidraw).toHaveBeenCalledTimes(1); // zoom out is still Excalidraw's

      fireEvent.keyDown(document.body, { key: "_", code: "Minus", shiftKey: true });
      expect(screen.getByRole("dialog", { name: "AI on this canvas" })).toBeInTheDocument();
      expect(excalidraw).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Describe what to draw or change")).toHaveFocus();

      // Typing a "-" in the prompt is just typing.
      fireEvent.keyDown(screen.getByLabelText("Describe what to draw or change"), {
        key: "Escape",
      });
      expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
      const field = document.createElement("input");
      document.body.appendChild(field);
      field.focus();
      fireEvent.keyDown(field, { key: "-", code: "Minus" });
      expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
      field.remove();

      // Not when another pane is focused.
      useAppStore.setState({ activePath: "Ideas.md" });
      fireEvent.keyDown(document.body, { key: "-", code: "Minus" });
      expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
    } finally {
      document.removeEventListener("keydown", excalidraw);
    }
  });

  it("draws what is asked as one undo step, with the Diagrams model", async () => {
    vi.useRealTimers();
    const { settings } = await h.b.aiSettings();
    await h.b.aiSaveSettings({
      ...settings,
      providers: [{ id: "ollama", kind: "ollama", name: "Ollama", baseUrl: "", enabled: true }],
    });
    const asked: { task?: string; json?: boolean; sources?: string[]; text: string }[] = [];
    setAiResponder((req) => {
      asked.push({
        task: req.task,
        json: req.json,
        sources: req.sources,
        text: JSON.stringify(req.messages),
      });
      return JSON.stringify(
        {
          ops: [
            { op: "add", id: "pro", text: "Prophase", x: 0, y: 0 },
            { op: "add", id: "meta", text: "Metaphase", x: 260, y: 0 },
            { op: "arrow", from: "pro", to: "meta" },
          ],
          reply: "Drew the first two phases.",
        },
        null,
        1,
      );
    });
    try {
      await open();
      fireEvent.click(await screen.findByRole("button", { name: "AI" }));
      const box = screen.getByLabelText("Describe what to draw or change");
      fireEvent.change(box, { target: { value: "flowchart of mitosis" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(await screen.findByText(/Drew the first two phases\./)).toBeInTheDocument();
      const ids = h.api!.getSceneElements().map((e) => e.id);
      expect(ids).toEqual(expect.arrayContaining(["t", "c", "pro", "meta"]));
      expect(asked[0]).toMatchObject({
        task: "diagrams",
        json: true,
        sources: ["Board.axcanvas"],
      });
      expect(asked[0]!.text).toContain("flowchart of mitosis");
      expect(asked[0]!.text).toContain('\\"Plan\\"'); // the canvas summary, not the raw file
      expect(asked[0]!.text).not.toContain("versionNonce");
      // One undo step takes the whole drawing back.
      act(() => void (h.api as unknown as { undo(): boolean }).undo());
      expect(h.api!.getSceneElements().map((e) => e.id)).toEqual(["t", "c"]);
      expect(box).toHaveValue(""); // ready for the next request
      await waitFor(() => expect(box).toHaveFocus());
      expect(document.querySelector(".canvas-ai-status")).toHaveTextContent(
        /^Drew the first two phases\. Added \d+\. Ctrl\+Z takes it back\.$/,
      );
      fireEvent.keyDown(box, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "AI on this canvas" })).toBeNull();
    } finally {
      setAiResponder(null);
    }
  });

  it("refuses canvases in an 'AI: never' folder before sending", async () => {
    h.b = createMemoryBackend({ "Private/Board.axcanvas": BOARD });
    const before = useConfig.getState().config;
    useConfig.setState((st) => ({
      config: { ...st.config, ai: { ...st.config.ai, folders: { Private: "never" } } },
    }));
    onTestFinished(() => useConfig.setState({ config: before }));
    useAppStore.setState({ activePath: "Private/Board.axcanvas" });
    render(<Canvas path="Private/Board.axcanvas" />);
    fireEvent.click(await screen.findByRole("button", { name: "AI" }));
    expect(await screen.findByText(/AI: never/)).toBeInTheDocument();
    expect(screen.getByLabelText("Describe what to draw or change")).toBeDisabled();
  });
});
