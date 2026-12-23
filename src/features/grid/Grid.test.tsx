import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { AUTOSAVE_DELAY_MS } from "../files/useFileDocument";
import { Grid } from "./Grid";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const GRID = JSON.stringify({
  version: 1,
  rows: 20,
  cols: 5,
  cells: { A1: "2", A2: "3", A3: "=A1*A2", B1: "Label" },
});

beforeAll(() => {
  (globalThis as { jest?: unknown }).jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  h.b = createMemoryBackend({ "Budget.axgrid": GRID });
  useAppStore.setState({ error: null, activePath: "Budget.axgrid", notes: [] });
});
afterEach(() => vi.useRealTimers());

const cell = (addr: string) => document.querySelector(`[data-addr="${addr}"]`) as HTMLElement;
const grid = () => screen.getByRole("grid");
const saved = () => JSON.parse(h.b.files()["Budget.axgrid"]!) as { cells: Record<string, string> };

async function open() {
  const utils = render(<Grid path="Budget.axgrid" />);
  await waitFor(() => expect(cell("A3")).toHaveTextContent("6"));
  return utils;
}

async function flushSave() {
  await act(async () => {
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS + 10);
  });
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
}

function typeInto(addr: string, text: string) {
  fireEvent.mouseDown(cell(addr));
  fireEvent.keyDown(grid(), { key: text[0] });
  const input = screen.getByLabelText(`Edit ${addr}`);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

function clipboardEvent(type: string, data: Record<string, string> = {}) {
  const store: Record<string, string> = { ...data };
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", {
    value: {
      getData: (t: string) => store[t] ?? "",
      setData: (t: string, v: string) => (store[t] = v),
    },
  });
  return { e, store };
}

describe("Grid", () => {
  it("shows the title, computed values and row/column headers", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Budget" })).toBeInTheDocument();
    expect(cell("B1")).toHaveTextContent("Label");
    expect(screen.getAllByRole("columnheader").map((e) => e.textContent)).toEqual([
      "",
      "A",
      "B",
      "C",
      "D",
      "E",
    ]);
  });

  it("edits a cell by typing, recalculates, and autosaves", async () => {
    await open();
    typeInto("A1", "10");
    expect(cell("A3")).toHaveTextContent("30");
    expect(screen.getByLabelText("Selected range")).toHaveTextContent("A2"); // Enter moved down
    await flushSave();
    expect(saved().cells).toEqual({ A1: "10", B1: "Label", A2: "3", A3: "=A1*A2" });
  });

  it("edits through the formula bar and shows errors", async () => {
    await open();
    fireEvent.mouseDown(cell("C1"));
    const bar = screen.getByLabelText("Formula bar");
    fireEvent.focus(bar);
    fireEvent.change(bar, { target: { value: "=A1/0" } });
    fireEvent.keyDown(bar, { key: "Enter" });
    expect(cell("C1")).toHaveTextContent("#DIV/0!");
    fireEvent.mouseDown(cell("C1"));
    expect(screen.getByLabelText("Formula bar")).toHaveValue("=A1/0");
  });

  it("clears a range with Delete and undoes it", async () => {
    await open();
    fireEvent.mouseDown(cell("A1"));
    fireEvent.keyDown(grid(), { key: "ArrowDown", shiftKey: true });
    expect(screen.getByLabelText("Selected range")).toHaveTextContent("A1:A2");
    expect(screen.getByText(/Sum 5/)).toBeInTheDocument();
    fireEvent.keyDown(grid(), { key: "Delete" });
    expect(cell("A3")).toHaveTextContent("0");
    fireEvent.keyDown(grid(), { key: "z", ctrlKey: true });
    expect(cell("A3")).toHaveTextContent("6");
    fireEvent.keyDown(grid(), { key: "y", ctrlKey: true });
    expect(cell("A1")).toHaveTextContent("");
  });

  it("inserts a row above and shifts formulas", async () => {
    await open();
    fireEvent.mouseDown(cell("A2"));
    fireEvent.click(screen.getByRole("button", { name: "Insert row above" }));
    expect(cell("A4")).toHaveTextContent("6");
    await flushSave();
    expect(saved().cells.A4).toBe("=A1*A3");
  });

  it("copies values as TSV and pastes with shifted formulas", async () => {
    await open();
    fireEvent.mouseDown(cell("A2"));
    fireEvent.keyDown(grid(), { key: "ArrowDown", shiftKey: true });
    grid().focus();
    const copy = clipboardEvent("copy");
    act(() => void document.dispatchEvent(copy.e));
    expect(copy.store["text/plain"]).toBe("3\n6");

    fireEvent.mouseDown(cell("C2"));
    const paste = clipboardEvent("paste", copy.store);
    act(() => void document.dispatchEvent(paste.e));
    expect(cell("C3")).toHaveTextContent("0"); // =C1*C2 with C1 empty
    await flushSave();
    expect(saved().cells).toMatchObject({ C2: "3", C3: "=C1*C2" });

    fireEvent.mouseDown(cell("D1"));
    const external = clipboardEvent("paste", { "text/plain": "x\ty\n1\t2" });
    act(() => void document.dispatchEvent(external.e));
    expect(cell("E2")).toHaveTextContent("2");
  });

  it("reloads outside edits when clean and warns when there are local edits", async () => {
    await open();
    act(() =>
      h.b.externalWrite("Budget.axgrid", JSON.stringify({ cells: { A1: "7", A2: "=A1+1" } })),
    );
    await waitFor(() => expect(cell("A2")).toHaveTextContent("8"));

    typeInto("B2", "local");
    act(() => h.b.externalWrite("Budget.axgrid", JSON.stringify({ cells: { A1: "1" } })));
    expect(await screen.findByText("This grid changed on disk.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep my version" }));
    await waitFor(() => expect(saved().cells).toMatchObject({ B2: "local" }));
  });

  it("keeps formatting and settings it doesn't know when editing (T-331)", async () => {
    const file = {
      version: 1,
      rows: 20,
      cols: 5,
      cells: { A1: "2", A2: "3", A3: "=A1*A2" },
      formats: { A1: { bold: true, fill: "#FFF2CC" }, A2: { bold: true } },
      merges: ["A1:B1"],
    };
    h.b = createMemoryBackend({ "Budget.axgrid": JSON.stringify(file) });
    await open();
    fireEvent.mouseDown(cell("A1"));
    fireEvent.mouseEnter(cell("A2"));
    fireEvent.mouseUp(document);
    fireEvent.click(screen.getByRole("button", { name: "Bold (Ctrl+B)" }));
    await flushSave();
    const out = JSON.parse(h.b.files()["Budget.axgrid"]!) as typeof file;
    expect(out.formats).toEqual({ A1: { fill: "#FFF2CC" } });
    expect(out.merges).toEqual(["A1:B1"]);
  });

  it("shows sheet tabs for a grid with several sheets and edits the one shown (T-342)", async () => {
    const file = {
      version: 2,
      sheets: [
        { name: "Income", cells: { A1: "2", A2: "3", A3: "=A1*A2" } },
        { name: "Costs", cells: { A1: "10", A2: "=A1*2" }, charts: ["kept"] },
      ],
      names: { Rate: "Income!$A$1" },
    };
    h.b = createMemoryBackend({ "Budget.axgrid": JSON.stringify(file) });
    await open();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Income", "Costs"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "Costs" }));
    await waitFor(() => expect(cell("A2")).toHaveTextContent("20"));
    typeInto("A1", "5");
    expect(cell("A2")).toHaveTextContent("10");
    await flushSave();
    const out = JSON.parse(h.b.files()["Budget.axgrid"]!) as typeof file;
    expect(out.version).toBe(2);
    expect(out.sheets[0]).toMatchObject(file.sheets[0]!);
    expect(out.sheets[1]).toMatchObject({ name: "Costs", cells: { A1: "5" }, charts: ["kept"] });
    expect(out.names).toEqual(file.names);

    // Switching back shows the first sheet as it was.
    fireEvent.click(screen.getByRole("tab", { name: "Income" }));
    expect(cell("A3")).toHaveTextContent("6");

    // Undo and redo show the sheet they change (T-349).
    fireEvent.keyDown(grid(), { key: "z", ctrlKey: true });
    expect(screen.getByRole("tab", { name: "Costs" })).toHaveAttribute("aria-selected", "true");
    expect(cell("A2")).toHaveTextContent("20");
    fireEvent.click(screen.getByRole("tab", { name: "Income" }));
    fireEvent.keyDown(grid(), { key: "y", ctrlKey: true });
    expect(cell("A2")).toHaveTextContent("10");
  });

  it("draws named, row and column formats, and turning bold off overrides a style", async () => {
    const file = {
      version: 1,
      rows: 20,
      cols: 5,
      cells: { A1: "2", A2: "3", A3: "=A1*A2", B1: "x" },
      styles: { head: { bold: true } },
      formats: { A1: { s: "head" } },
      colFormats: { B: { align: "center" } },
    };
    h.b = createMemoryBackend({ "Budget.axgrid": JSON.stringify(file) });
    await open();
    expect(cell("A1")).toHaveClass("bold");
    expect(cell("B1")).toHaveClass("align-center");
    expect(cell("A2")).not.toHaveClass("bold");
    fireEvent.mouseDown(cell("A1"));
    fireEvent.mouseUp(document);
    expect(screen.getByRole("button", { name: "Bold (Ctrl+B)" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Bold (Ctrl+B)" }));
    expect(cell("A1")).not.toHaveClass("bold");
    await flushSave();
    const out = JSON.parse(h.b.files()["Budget.axgrid"]!) as typeof file;
    expect(out.formats).toEqual({ A1: { s: "head", bold: false } });
    expect(out.styles).toEqual(file.styles);
  });

  it("opens grids from a newer AXISNotes read-only and never saves over them", async () => {
    const text = JSON.stringify({ version: 3, books: [{ name: "Budget", cells: { A1: "1" } }] });
    h.b = createMemoryBackend({ "Budget.axgrid": text });
    render(<Grid path="Budget.axgrid" />);
    expect(await screen.findByText(/saved by a newer version of AXISNotes/)).toBeInTheDocument();
    fireEvent.mouseDown(cell("A1"));
    fireEvent.keyDown(grid(), { key: "x" });
    expect(screen.queryByLabelText("Edit A1")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    });
    expect(h.b.files()["Budget.axgrid"]).toBe(text);
  });

  it("shows unreadable files read-only and never overwrites them", async () => {
    h.b = createMemoryBackend({ "Budget.axgrid": "{broken" });
    render(<Grid path="Budget.axgrid" />);
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument();
    fireEvent.mouseDown(cell("A1"));
    fireEvent.keyDown(grid(), { key: "x" });
    expect(screen.queryByLabelText("Edit A1")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    });
    expect(h.b.files()["Budget.axgrid"]).toBe("{broken");
  });
});

describe("Grid formatting (T-343)", () => {
  const select = (from: string, to = from) => {
    fireEvent.mouseDown(cell(from));
    fireEvent.mouseEnter(cell(to));
    fireEvent.mouseUp(document);
  };
  const formats = () =>
    (JSON.parse(h.b.files()["Budget.axgrid"]!) as { formats?: Record<string, unknown> }).formats;

  it("formats with shortcuts and the colour pickers, and draws the result", async () => {
    await open();
    select("A1", "A2");
    fireEvent.keyDown(grid(), { key: "i", ctrlKey: true });
    fireEvent.keyDown(grid(), { key: "u", ctrlKey: true });
    expect(cell("A1").style.fontStyle).toBe("italic");
    expect(cell("A2").style.textDecorationLine).toBe("underline");
    fireEvent.click(screen.getByRole("button", { name: "Fill colour" }));
    fireEvent.click(screen.getByRole("button", { name: "#FFFF00" }));
    expect(screen.queryByRole("dialog", { name: "Fill colour" })).not.toBeInTheDocument();
    expect(cell("A1").style.background).toMatch(/255, 255, 0|#FFFF00/i);
    fireEvent.click(screen.getByRole("button", { name: "Borders" }));
    fireEvent.click(screen.getByRole("button", { name: "All borders" }));
    await flushSave();
    expect(formats()).toEqual({
      A1: {
        italic: true,
        underline: true,
        fill: "#FFFF00",
        border: { t: "thin", r: "thin", b: "thin", l: "thin" },
      },
      A2: {
        italic: true,
        underline: true,
        fill: "#FFFF00",
        border: { t: "thin", r: "thin", b: "thin", l: "thin" },
      },
    });
  });

  it("merges and centers, moves over the merged cell, and unmerges", async () => {
    await open();
    select("A1", "B2");
    fireEvent.click(screen.getByRole("button", { name: "Merge and center" }));
    // Only the top-left value is kept; undo brings the rest back.
    expect(useAppStore.getState().error).toBeNull();
    expect(cell("A1")).toHaveClass("merged");
    expect(cell("A1").style.width).toBe("200px");
    expect(cell("A1").style.height).toBe("52px");
    expect(cell("B1")).toBeNull();
    expect(cell("A2")).toBeNull();
    expect(screen.getByLabelText("Selected range")).toHaveTextContent(/^A1$/);
    fireEvent.keyDown(grid(), { key: "ArrowRight" });
    expect(screen.getByLabelText("Selected range")).toHaveTextContent(/^C1$/);
    fireEvent.keyDown(grid(), { key: "ArrowLeft" });
    expect(screen.getByLabelText("Selected range")).toHaveTextContent(/^A1$/);
    await flushSave();
    const out = JSON.parse(h.b.files()["Budget.axgrid"]!) as {
      cells: Record<string, string>;
      merges: string[];
    };
    expect(out.merges).toEqual(["A1:B2"]);
    expect(out.cells.B1).toBeUndefined();
    expect(out.cells.A2).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Unmerge cells" }));
    expect(cell("B1")).not.toBeNull();
    fireEvent.keyDown(grid(), { key: "z", ctrlKey: true });
    fireEvent.keyDown(grid(), { key: "z", ctrlKey: true });
    expect(cell("B1")).toHaveTextContent("Label");
  });

  it("clears formatting from the right-click menu and copies a look with the painter", async () => {
    const file = {
      version: 1,
      rows: 20,
      cols: 5,
      cells: { A1: "2", A2: "3", A3: "=A1*A2" },
      formats: { A1: { bold: true, color: "#C00000" }, A2: { italic: true } },
    };
    h.b = createMemoryBackend({ "Budget.axgrid": JSON.stringify(file) });
    await open();
    select("A1");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Format painter: copy this cell's look to the next cells you select",
      }),
    );
    select("C1", "C2");
    expect(cell("C2")).toHaveClass("bold");
    fireEvent.contextMenu(cell("A2"));
    const menu = screen.getByRole("menu", { name: "Cell actions" });
    expect(menu).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear formatting" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    await flushSave();
    expect(formats()).toEqual({
      A1: { bold: true, color: "#C00000" },
      C1: { bold: true, color: "#C00000" },
      C2: { bold: true, color: "#C00000" },
    });
  });
});
