import { act, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { completionStatus, currentCompletions } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { loadKatex } from "../editor/math";
import { useAppStore } from "../../app/store";
import type { Board as BoardData } from "../../lib/board";
import { PATH_MIME, PATHS_MIME } from "../../lib/fileKinds";
import { AUTOSAVE_DELAY_MS } from "../files/useFileDocument";
import { commandForEvent } from "../commands/registry";
import { insertTemplate } from "../commands/actions";
import { getActiveEditor, getInsertEditor } from "../editor/activeEditor";
import { Board } from "./Board";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const BOARD = JSON.stringify({
  type: "axboard",
  version: 1,
  cells: { "0,0": "**Bold** and *soft*", "2,-3": "up here" },
  items: [
    {
      id: "go",
      kind: "button",
      c: 0,
      r: 3,
      w: 4,
      h: 1,
      label: "Open plan",
      color: "green",
      action: { type: "open", target: "Plan" },
    },
  ],
});

beforeAll(() => {
  (globalThis as { jest?: unknown }).jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
});

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.b = createMemoryBackend({ "Study.axboard": BOARD, "Plan.md": "# Plan" });
  useAppStore.setState({ error: null, activePath: "Study.axboard", notes: [] });
});
afterEach(() => vi.useRealTimers());

const body = () => screen.getByRole("application");
const address = () => screen.getByLabelText("Selected cell").textContent;
const saved = () => JSON.parse(h.b.files()["Study.axboard"]!) as BoardData;

async function open() {
  const utils = render(<Board path="Study.axboard" />);
  await waitFor(() => expect(document.querySelector('[data-cell="0,0"]')).not.toBeNull());
  return utils;
}

async function flushSave() {
  await act(async () => {
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS + 10);
  });
  await waitFor(() => expect(document.querySelector(".editor-status")).toHaveTextContent("Saved"));
}

/** The editor of the cell being typed in. */
function editing(label: RegExp | string) {
  const input = screen.getByLabelText(label);
  return { input, view: EditorView.findFromDOM(input)! };
}

function write(view: EditorView, text: string) {
  act(() =>
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    }),
  );
}

function typeHere(text: string, label: RegExp | string) {
  fireEvent.keyDown(body(), { key: text[0] });
  const { input, view } = editing(label);
  expect(view.state.doc.toString()).toBe(text[0]);
  write(view, text);
  fireEvent.keyDown(input, { key: "Enter" });
}

function clipboardEvent(type: string, data: Record<string, string> = {}) {
  const store: Record<string, string> = { ...data };
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", {
    value: {
      files: [],
      getData: (t: string) => store[t] ?? "",
      setData: (t: string, v: string) => (store[t] = v),
    },
  });
  return { e, store };
}

describe("Freeform", () => {
  it("renders cell text as Markdown, with no lines between cells", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Study" })).toBeInTheDocument();
    const cell = document.querySelector('[data-cell="0,0"]')!;
    expect(cell.querySelector("strong")).toHaveTextContent("Bold");
    expect(cell.querySelector("em")).toHaveTextContent("soft");
    expect(screen.getByRole("button", { name: /Open plan/ })).toBeInTheDocument();
    expect(body()).not.toHaveClass("show-grid");
    fireEvent.click(screen.getByRole("button", { name: "Show cell lines" }));
    expect(body()).toHaveClass("show-grid");
  });

  it("types into cells like a spreadsheet and goes past A1 in every direction", async () => {
    await open();
    expect(address()).toBe("A1");
    fireEvent.keyDown(body(), { key: "ArrowLeft" });
    fireEvent.keyDown(body(), { key: "ArrowUp" });
    expect(address()).toBe("-A-1");
    typeHere("# Corner", "Edit -A-1");
    expect(address()).toBe("-A1"); // Enter moves down
    await flushSave();
    expect(saved().cells["-1,-1"]).toBe("# Corner");
    expect(saved().cells["0,0"]).toBe("**Bold** and *soft*");
  });

  it("edits through the text bar and clears with Delete", async () => {
    await open();
    const bar = screen.getByLabelText("Cell text");
    expect(bar).toHaveValue("**Bold** and *soft*");
    fireEvent.focus(bar);
    fireEvent.change(bar, { target: { value: "[[Plan]] link" } });
    fireEvent.keyDown(bar, { key: "Enter" });
    await flushSave();
    expect(saved().cells["0,0"]).toBe("[[Plan]] link");
    fireEvent.keyDown(body(), { key: "Delete" });
    await flushSave();
    expect(saved().cells["0,0"]).toBeUndefined();
    fireEvent.keyDown(body(), { key: "z", ctrlKey: true });
    await flushSave();
    expect(saved().cells["0,0"]).toBe("[[Plan]] link");
  });

  it("copies and pastes ranges as tab-separated text", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowRight", shiftKey: true });
    const copy = clipboardEvent("copy");
    fireEvent(body(), copy.e);
    expect(copy.store["text/plain"]).toBe("**Bold** and *soft*\t");
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    fireEvent(body(), clipboardEvent("paste", { "text/plain": "a\tb\nc\td" }).e);
    await flushSave();
    expect(saved().cells).toMatchObject({ "1,1": "a", "2,1": "b", "1,2": "c", "2,2": "d" });
  });

  it("adds a button, edits it in its panel, and runs it", async () => {
    const openLink = vi.fn();
    useAppStore.setState({ openLink } as never);
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add a button" }));
    const panel = screen.getByRole("dialog", { name: "Button settings" });
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Go to plan" } });
    fireEvent.change(screen.getByLabelText("When clicked"), { target: { value: "open" } });
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "Plan.md" } });
    fireEvent.click(screen.getByRole("radio", { name: "purple" }));
    expect(panel).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Run/ }));
    await waitFor(() =>
      expect(openLink).toHaveBeenCalledWith("Plan.md", "Study.axboard", undefined),
    );
    await flushSave();
    const button = saved().items.find((i) => i.kind === "button" && i.label === "Go to plan");
    expect(button).toMatchObject({
      c: 0,
      r: 1, // under the text in the selected cell
      color: "purple",
      action: { type: "open", target: "Plan.md" },
    });
  });

  it("adds a table whose cells take Markdown, and deletes items", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    expect(address()).toBe("Table 1:1");
    typeHere("**Stage**", "Edit table cell 1, 1");
    expect(address()).toBe("Table 2:1");
    fireEvent.keyDown(body(), { key: "ArrowRight" });
    typeHere("Where", "Edit table cell 2, 2");
    await flushSave();
    const table = saved().items.find((i) => i.kind === "table");
    expect(table).toMatchObject({ c: 0, r: 4, w: 12, h: 3 });
    expect(table?.kind === "table" && table.cells).toEqual([
      ["**Stage**", "", ""],
      ["", "Where", ""],
      ["", "", ""],
    ]);
    expect(document.querySelector('[data-table-cell="0,0"] strong')).toHaveTextContent("Stage");

    // Escape leaves the table; select the button below and delete it.
    fireEvent.contextMenu(screen.getByRole("button", { name: /Open plan/ }));
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    await flushSave();
    expect(saved().items.map((i) => i.kind)).toEqual(["table"]);
  });

  it("pastes a picture as an image item saved to the attachment folder", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    const file = new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" });
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", {
      value: { files: [file], getData: () => "", setData: () => {} },
    });
    fireEvent(body(), e);
    await waitFor(() => expect(document.querySelector(".board-image")).not.toBeNull());
    await flushSave();
    const image = saved().items.find((i) => i.kind === "image");
    expect(image).toMatchObject({ c: 0, r: 4 });
    expect(image?.kind === "image" && image.src).toMatch(/^Attachments\/Pasted image \d+\.png$/);
    expect(Object.keys(h.b.files())).toContain(image?.kind === "image" ? image.src : "");
  });

  it("undoes a typed button name in one step (T-349)", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Add a button" }));
    for (const value of ["P", "Pl", "Pla", "Plan B"])
      fireEvent.change(screen.getByLabelText("Label"), { target: { value } });
    expect(screen.getByLabelText("Label")).toHaveValue("Plan B");
    fireEvent.keyDown(body(), { key: "z", ctrlKey: true });
    expect(screen.getByLabelText("Label")).toHaveValue("Button");
  });

  it("takes several files dropped from the file tree (T-349)", async () => {
    await open();
    const paths = ["Plan.md", "Notes/Bio.md"];
    const data: Record<string, string> = {
      [PATH_MIME]: paths[0]!,
      [PATHS_MIME]: JSON.stringify(paths),
    };
    const drop = createEvent.drop(body(), {
      dataTransfer: { types: Object.keys(data), getData: (t: string) => data[t] ?? "" },
    });
    // jsdom's drag events have no pointer position of their own.
    Object.defineProperties(drop, { clientX: { value: 80 }, clientY: { value: 200 } });
    fireEvent(body(), drop);
    await flushSave();
    const added = saved().items.filter((i) => i.id !== "go");
    expect(added.map((i) => i.kind === "button" && i.label)).toEqual(["Plan", "Bio"]);
    expect(added[1]!.r).toBe(added[0]!.r + 1);
  });

  // jsdom puts everything at 0,0; the view starts a little left of and above A1.
  const place = (c: number, r: number) => {
    const m = /translate(?:3d)?\(([-\d.]+)px, ([-\d.]+)px/.exec(
      document.querySelector<HTMLElement>(".board-plane")!.style.transform,
    )!;
    return { clientX: Number(m[1]) + (c + 0.5) * 32, clientY: Number(m[2]) + (r + 0.5) * 32 };
  };
  const press = (target: Element, from: object, to: object = from, keys: object = {}) => {
    fireEvent.pointerDown(target, { button: 0, buttons: 1, pointerId: 1, ...from, ...keys });
    fireEvent.pointerMove(body(), { buttons: 1, pointerId: 1, ...to, ...keys });
    fireEvent.pointerUp(body(), { button: 0, pointerId: 1, ...to, ...keys });
  };
  const cell = (k: string) => document.querySelector(`[data-cell="${k}"]`)!;

  const add = (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^Add a section, slider/ }));
    fireEvent.click(screen.getByRole("menuitem", { name }));
  };

  it("picks the cell that is pressed, and the text that runs over it (T-354)", async () => {
    await open();
    press(body(), place(6, 5));
    expect(address()).toBe("G6");
    press(cell("0,0"), place(2, 0)); // text from A1 is drawn over C1
    expect(address()).toBe("A1");
    // A slightly shaky press is still a press, not a move.
    const at = place(0, 0);
    press(cell("0,0"), at, { clientX: at.clientX + 2, clientY: at.clientY + 2 });
    expect(cell("0,0")).not.toBeNull();
    expect(address()).toBe("A1");
  });

  it("picks the table cell pressed inside a selected area (T-354)", async () => {
    await open();
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    fireEvent.keyDown(body(), { key: "a", ctrlKey: true });
    expect(address()).toMatch(/^A.*:/);
    press(document.querySelector('[data-table-cell="1,2"]')!, place(17, 9));
    expect(address()).toBe("Table 2:3");
  });

  it("drags a table by any of its cells, and leaves text it was dropped on (T-360)", async () => {
    await open();
    press(body(), place(8, 14));
    typeHere("Under", "Edit I15");
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    const middle = () => document.querySelector('[data-table-cell="1,1"]')!;
    const at = () => saved().items.find((i) => i.kind === "table");
    // A press without a drag still picks the cell.
    press(middle(), place(13, 9));
    expect(address()).toBe("Table 2:2");
    press(middle(), place(13, 9), place(13, 14));
    expect(address()).toBe("Table");
    await flushSave();
    expect(at()).toMatchObject({ c: 8, r: 13 });
    press(middle(), place(13, 14), place(15, 9));
    await flushSave();
    expect(at()).toMatchObject({ c: 10, r: 8 });
    expect(saved().cells["8,14"]).toBe("Under");
    press(middle(), place(15, 9), place(15, 19), { ctrlKey: true });
    await flushSave();
    expect(saved().items.filter((i) => i.kind === "table")).toHaveLength(2);
  });

  it("deletes the element just added or pressed with Backspace (T-360)", async () => {
    await open();
    press(body(), place(8, 8));
    const kinds = () => saved().items.map((i) => (i.kind === "control" ? i.control : i.kind));
    for (const name of ["Slider", "Section", "Sticky note", "Date"]) {
      add(name);
      if (screen.queryByLabelText(/^Edit/))
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(body()).toHaveFocus();
      fireEvent.keyDown(body(), { key: "Backspace" });
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    add("Slider");
    const slider = document.querySelector<HTMLElement>(".board-slider")!;
    fireEvent.pointerDown(slider, { button: 0 });
    slider.focus();
    fireEvent.keyDown(slider, { key: "Backspace" });
    // Held down, it leaves the text behind the element alone.
    fireEvent.keyDown(body(), { key: "Backspace", repeat: true });
    fireEvent.click(screen.getByRole("button", { name: "Add a button" }));
    fireEvent.keyDown(body(), { key: "Backspace" });
    press(body(), place(1, 6));
    typeHere("done", "Edit B7");
    await flushSave();
    expect(kinds()).toEqual(["button"]); // the one that was there
    expect(saved().cells["0,0"]).toBe("**Bold** and *soft*");
  });

  it("keeps Backspace for text in the settings, and names an element by typing (T-360)", async () => {
    await open();
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a button" }));
    fireEvent.keyDown(body(), { key: "G" });
    const label = screen.getByLabelText("Label");
    expect(label).toHaveFocus();
    fireEvent.keyDown(label, { key: "Backspace" });
    await flushSave();
    expect(saved().items).toHaveLength(2);
    const color = screen
      .getByRole("dialog")
      .querySelector<HTMLElement>(".board-panel button[aria-pressed], .board-panel [role=radio]")!;
    fireEvent.keyDown(color, { key: "Backspace" });
    await flushSave();
    expect(saved().items).toHaveLength(1);
  });

  it("empties a table's cell with Backspace, then deletes the table (T-360)", async () => {
    await open();
    const tables = () => saved().items.filter((i) => i.kind === "table");
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    fireEvent.keyDown(body(), { key: "Backspace" });
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    typeHere("One", "Edit table cell 1, 1");
    typeHere("Two", "Edit table cell 2, 1");
    await flushSave();
    expect(tables()).toHaveLength(1); // the empty one went at once
    fireEvent.keyDown(body(), { key: "ArrowUp" });
    fireEvent.keyDown(body(), { key: "Backspace" });
    expect(address()).toBe("Table 2:1");
    fireEvent.keyDown(body(), { key: "Backspace", repeat: true });
    expect(address()).toBe("Table 2:1");
    fireEvent.keyDown(body(), { key: "Backspace" });
    expect(address()).toBe("Table");
    await flushSave();
    expect(tables()[0]).toMatchObject({
      cells: [
        ["One", "", ""],
        ["", "", ""],
        ["", "", ""],
      ],
    });
    fireEvent.keyDown(body(), { key: "Backspace" });
    await flushSave();
    expect(tables()).toHaveLength(0);
  });

  it("drags text to another cell, and copies it with Ctrl (T-354)", async () => {
    await open();
    press(cell("0,0"), place(0, 0), place(8, 6));
    expect(address()).toBe("I7");
    press(cell("8,6"), place(8, 6), place(8, 9), { ctrlKey: true });
    await flushSave();
    expect(saved().cells["0,0"]).toBeUndefined();
    expect(saved().cells).toMatchObject({
      "8,6": "**Bold** and *soft*",
      "8,9": "**Bold** and *soft*",
    });
  });

  it("copies a button and pastes it with its settings (T-354)", async () => {
    await open();
    fireEvent.contextMenu(screen.getByRole("button", { name: /Open plan/ }));
    fireEvent.keyDown(body(), { key: "Escape" });
    const copy = clipboardEvent("copy");
    fireEvent(body(), copy.e);
    press(body(), place(8, 8));
    fireEvent(body(), clipboardEvent("paste", copy.store).e);
    await flushSave();
    const [first, second] = saved().items;
    expect(second).toMatchObject({ label: "Open plan", color: "green", c: 8, r: 8 });
    expect(second!.id).not.toBe(first!.id);
  });

  it("styles the selected text with shortcuts (T-354)", async () => {
    await open();
    press(body(), place(6, 5));
    typeHere("Cells", "Edit G6");
    fireEvent.keyDown(body(), { key: "ArrowUp" });
    fireEvent.keyDown(body(), { key: "b", ctrlKey: true });
    fireEvent.click(screen.getByRole("button", { name: /heading/i }));
    await flushSave();
    expect(saved().cells["6,5"]).toBe("# **Cells**");
  });

  it("adds a table row with Tab from the last cell and moves what is below (T-354)", async () => {
    await open();
    press(body(), place(8, 11));
    typeHere("Below", "Edit I12");
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    for (let i = 0; i < 9; i++) fireEvent.keyDown(body(), { key: "Tab" });
    expect(address()).toBe("Table 4:1");
    await flushSave();
    expect(saved().items.find((i) => i.kind === "table")).toMatchObject({ c: 8, r: 8, h: 4 });
    expect(saved().cells["8,12"]).toBe("Below");
  });

  // ---- Its own background, and a note's commands in its cells (T-356) ----

  it("keeps a background color of its own, with text that can be read on it", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Background:/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Navy" }));
    expect(body().style.backgroundColor).toBe("rgb(15, 28, 51)");
    expect(body().style.getPropertyValue("--fg")).toBe("#f2f2f2");
    await flushSave();
    expect(saved()).toMatchObject({ background: "#0f1c33", cells: { "2,-3": "up here" } });

    // Any color, dragged through in the system's picker: one step to undo.
    for (const value of ["#ff0000", "#ffee00"])
      fireEvent.change(screen.getByLabelText("Any background color"), { target: { value } });
    expect(body().style.getPropertyValue("--fg")).toBe("#1a1a1a");
    fireEvent.click(screen.getByRole("radio", { name: "Theme color" }));
    expect(body().style.backgroundColor).toBe("");
    await flushSave();
    expect(saved()).not.toHaveProperty("background");
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(body().style.backgroundColor).not.toBe("");
  });

  // ---- Elements besides buttons, and ready-made backgrounds (T-359) ----

  it("applies a ready-made background as one step", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Background:/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Green chalkboard/ }));
    expect(body().style.backgroundColor).toBe("rgb(42, 90, 67)");
    expect(screen.getByRole("radio", { name: "Chalk" })).toBeChecked();
    await flushSave();
    expect(saved()).toMatchObject({ version: 2, background: "#2a5a43", pattern: "chalk" });
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    await flushSave();
    expect(saved()).toMatchObject({ version: 1 });
    expect(saved()).not.toHaveProperty("background");
    expect(saved()).not.toHaveProperty("pattern");
    // A pattern goes with the theme's own colour too.
    fireEvent.click(screen.getByRole("radio", { name: "Dots" }));
    await flushSave();
    expect(saved()).toMatchObject({ pattern: "dots" });
  });

  it("adds a switch, a slider and a progress bar that counts what is done", async () => {
    await open();
    press(body(), place(8, 8));
    add("Switch");
    press(body(), place(8, 10));
    add("Progress bar");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    const toggle = screen.getByRole("switch");
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    press(body(), place(8, 12));
    add("Slider");
    // Dragged through several values: one step to undo.
    for (const value of ["60", "70"])
      fireEvent.change(screen.getByRole("slider"), { target: { value } });
    await flushSave();
    const value = (control: string) =>
      saved().items.find((i) => i.kind === "control" && i.control === control);
    expect(value("slider")).toMatchObject({ value: 70 });
    expect(value("switch")).toMatchObject({ value: 1 });
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    expect(screen.getByRole("slider")).not.toHaveValue("60");
    expect(screen.getByRole("slider")).not.toHaveValue("70");
  });

  it("types in a sticky note, where Enter is a new line and Escape keeps the text", async () => {
    await open();
    press(body(), place(8, 8));
    fireEvent.click(screen.getByRole("button", { name: "Add a sticky note" }));
    const { input, view } = editing("Edit sticky note");
    write(view, "Remember");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(view.state.doc.lines).toBe(2);
    write(view, "Remember\n- [ ] milk");
    fireEvent.keyDown(input, { key: "Escape" });
    await flushSave();
    const note = () => saved().items.find((i) => i.kind === "sticky");
    expect(note()).toMatchObject({ c: 8, r: 8, text: "Remember\n- [ ] milk" });
    expect(address()).toBe("Sticky note");
  });

  it("starts, pauses and resets a timer, which stops when its length changes", async () => {
    await open();
    press(body(), place(8, 8));
    add("Timer");
    const time = () => document.querySelector(".board-timer output")!.textContent;
    const whole = time();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const minutes = screen.getByLabelText("Minutes");
    fireEvent.change(minutes, { target: { value: "3" } });
    fireEvent.keyDown(minutes, { key: "Enter" });
    expect(time()).toBe("03:00");
    expect(time()).not.toBe(whole);
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  });

  it("keeps a section's contents with it", async () => {
    await open();
    press(body(), place(8, 8));
    add("Section");
    press(body(), place(9, 10));
    typeHere("Inside", "Edit J11");
    fireEvent.pointerDown(screen.getByText("Section", { selector: ".board-section-title" }), {
      button: 0,
    });
    fireEvent.pointerUp(window);
    expect(address()).toBe("Section");
    fireEvent.keyDown(body(), { key: "ArrowRight" });
    await flushSave();
    expect(saved().items.find((i) => i.kind === "section")).toMatchObject({ c: 9, r: 8 });
    expect(saved().cells["10,10"]).toBe("Inside");
    // Cut takes both, as both are pasted again; Delete takes only the frame.
    fireEvent.keyDown(body(), { key: "Delete" });
    await flushSave();
    expect(saved().cells["10,10"]).toBe("Inside");
    fireEvent.click(screen.getByRole("button", { name: /Undo/ }));
    fireEvent.pointerDown(screen.getByText("Section", { selector: ".board-section-title" }), {
      button: 0,
    });
    fireEvent.pointerUp(window);
    const cut = createEvent.cut(body());
    const clip = { setData: vi.fn(), getData: () => "", files: [] };
    Object.defineProperty(cut, "clipboardData", { value: clip });
    fireEvent(body(), cut);
    await flushSave();
    expect(saved().cells).not.toHaveProperty("10,10");
  });

  /** Ctrl+/ as the app's shortcuts run it. */
  const commandMenu = (at: Element) =>
    act(() => {
      const e = new KeyboardEvent("keydown", { key: "/", ctrlKey: true });
      Object.defineProperty(e, "target", { value: at });
      const command = commandForEvent(e);
      expect(command?.id).toBe("command-menu");
      command!.run(at);
    });
  const menuOpen = async (view: EditorView) => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
  };
  const pick = (view: EditorView, label: string) =>
    act(() => {
      const c = currentCompletions(view.state).find((x) => x.label === label)!;
      expect(c, label).toBeDefined();
      const pos = view.state.selection.main.head;
      if (typeof c.apply === "function") c.apply(view, c, pos, pos);
    });

  it("opens the note's command menu in the selected cell with Ctrl+/", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    commandMenu(body());
    const { input, view } = editing("Edit A2");
    await menuOpen(view);
    const labels = currentCompletions(view.state).map((c) => c.label);
    expect(labels).toContain("Heading 1");
    expect(labels).not.toContain("Cornell notes");
    // The menu is on the page, where the board can't clip it, and goes with the editor.
    expect(document.querySelector(".board-edit-menus .cm-tooltip-autocomplete")).not.toBeNull();
    pick(view, "Heading 1");
    write(view, "# Cells");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(document.querySelector(".board-edit-menus")).toBeNull();
    await flushSave();
    expect(saved().cells["0,1"]).toBe("# Cells");
  });

  it("puts the freeform's own table beside the text for the table command", async () => {
    await open();
    press(body(), place(6, 5));
    commandMenu(body());
    const { view } = editing("Edit G6");
    await menuOpen(view);
    pick(view, "Table");
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(address()).toBe("Table 1:1");
    await flushSave();
    expect(saved().items.find((i) => i.kind === "table")).toMatchObject({ c: 6, r: 5 });
    expect(saved().cells["6,5"]).toBeUndefined();
  });

  it("offers a table's cell only what fits in one line", async () => {
    await open();
    press(body(), place(6, 5));
    fireEvent.click(screen.getByRole("button", { name: "Add a table" }));
    commandMenu(body());
    const { view } = editing("Edit table cell 1, 1");
    await menuOpen(view);
    const labels = currentCompletions(view.state).map((c) => c.label);
    expect(labels).toContain("Bold");
    expect(labels).not.toContain("Table");
    expect(labels).not.toContain("Flashcards");
  });

  it("starts a new line with Shift+Enter, going on with a list", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    fireEvent.keyDown(body(), { key: "F2" });
    const { input, view } = editing("Edit A2");
    write(view, "- one");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(view.state.doc.toString()).toBe("- one\n- ");
    fireEvent.keyDown(input, { key: "Escape" });
    await flushSave().catch(() => {});
    expect(document.querySelector(".board-edit")).toBeNull();
    expect(document.querySelector('[data-cell="0,1"]')).toBeNull();
  });

  it("lets Enter write lines of code inside a code block", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    fireEvent.keyDown(body(), { key: "F2" });
    const { input, view } = editing("Edit A2");
    write(view, "```js\nlet a;\n```");
    act(() => view.dispatch({ selection: { anchor: 12 } }));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(view.state.doc.toString()).toBe("```js\nlet a;\n\n```");
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));
    fireEvent.keyDown(input, { key: "Enter" });
    await flushSave();
    expect(saved().cells["0,1"]).toBe("```js\nlet a;\n\n```");
  });

  it("is where templates go while a cell is edited, but is never taken for a note", async () => {
    h.b = createMemoryBackend({
      "Study.axboard": BOARD,
      "Templates/Plan.md": "---\nstatus: new\n---\n**Goal:** ",
    });
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    expect(getInsertEditor()).toBeNull();
    fireEvent.keyDown(body(), { key: "F2" });
    const { input, view } = editing("Edit A2");
    expect(getInsertEditor()?.view).toBe(view);
    expect(getActiveEditor()).toBeNull();
    await act(() => insertTemplate({ name: "Plan", path: "Templates/Plan.md" } as never));
    expect(view.state.doc.toString()).toContain("**Goal:**");
    expect(view.state.doc.toString()).not.toContain("status");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(getInsertEditor()).toBeNull();
  });

  it("follows the text bar and the toolbar while a cell is edited", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "F2" });
    const { view } = editing("Edit A1");
    fireEvent.click(screen.getByRole("button", { name: /heading/i }));
    expect(view.state.doc.toString()).toBe("# **Bold** and *soft*");
    write(view, "# Typed");
    expect(screen.getByLabelText("Cell text")).toHaveValue("# Typed");
  });

  it("shows several lines in the text bar without letting it join them", async () => {
    await open();
    fireEvent.keyDown(body(), { key: "ArrowDown" });
    fireEvent.keyDown(body(), { key: "F2" });
    const { input, view } = editing("Edit A2");
    write(view, "> [!tip] One\n> two");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(address()).toBe("A2"); // the callout reaches over A3
    const bar = screen.getByLabelText("Cell text");
    expect(bar).toHaveValue("> [!tip] One ↵ > two");
    expect(bar).toHaveAttribute("readonly");
    fireEvent.focus(bar);
    expect(document.querySelector(".board-edit")).toBeNull();
  });

  it("draws diagrams, cards and callouts as a note does", async () => {
    await loadKatex(); // waiting for it below would use up the test's fake clock
    const cards = "```flashcards\nQ: Cell?\nA: Unit of life\n```";
    h.b = createMemoryBackend({
      "Study.axboard": JSON.stringify({
        version: 1,
        cells: {
          "0,0": "Plain",
          "0,2": "> [!tip] Remember\n> this",
          "0,8": cards,
          "0,20": "$x^2$",
        },
        items: [],
      }),
    });
    await open();
    expect(document.querySelector('[data-cell="0,0"] .board-rich')).toBeNull();
    expect(cell("0,20").querySelector(".board-rich")).toBeNull();
    await waitFor(() => expect(cell("0,20").querySelector(".katex")).not.toBeNull());
    await waitFor(() =>
      expect(document.querySelectorAll(".board-rich .cm-editor")).toHaveLength(2),
    );
    for (const k of ["0,2", "0,8"])
      expect(
        document.querySelector(`[data-cell="${k}"].block .board-rich .cm-editor`),
      ).not.toBeNull();
    expect(cell("0,8").textContent).not.toContain("```");
  });

  it("opens a newer board read-only without saving it", async () => {
    h.b = createMemoryBackend({ "Study.axboard": '{"version": 7}' });
    render(<Board path="Study.axboard" />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/newer version/));
    expect(screen.getByRole("button", { name: "Add a button" })).toBeDisabled();
  });
});
