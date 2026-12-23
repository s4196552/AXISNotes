import { act, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import type { Board as BoardData } from "../../lib/board";
import { PATH_MIME, PATHS_MIME } from "../../lib/fileKinds";
import { AUTOSAVE_DELAY_MS } from "../files/useFileDocument";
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
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
}

function typeHere(text: string, label: RegExp | string) {
  fireEvent.keyDown(body(), { key: text[0] });
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value: text } });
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

  it("opens a newer board read-only without saving it", async () => {
    h.b = createMemoryBackend({ "Study.axboard": '{"version": 7}' });
    render(<Board path="Study.axboard" />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/newer version/));
    expect(screen.getByRole("button", { name: "Add a button" })).toBeDisabled();
  });
});
