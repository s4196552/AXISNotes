import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { BaseView } from "./BaseView";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const BASE = `# Books I'm reading
filters: 'file.inFolder("Books")'
formulas:
  cost: price * 2
views:
  - type: table
    name: All books
    order: [file.name, status, formula.cost]
  - type: kanban
    name: Board
    groupBy:
      property: status
`;

beforeEach(async () => {
  h.b = createMemoryBackend({
    "Reading.base": BASE,
    "Books/Dune.md": "---\nstatus: reading\nprice: 10\n---\nSand.",
    "Books/Emma.md": "---\nstatus: done\nprice: 4\n---\nBalls.",
    "Other.md": "---\nstatus: reading\n---\n",
  });
  const vault = await h.b.openVault("/v");
  useAppStore.setState({ vault, error: null });
});

const table = () => screen.getByRole("table");
const rowNames = () =>
  within(table())
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[0]!.textContent);

describe("BaseView", () => {
  it("lists the notes the base filters, with formulas, and sorts by a column", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BaseView path="Reading.base" />);
    await screen.findByText("Dune");
    expect(screen.getByText("2 results")).toBeInTheDocument();
    expect(rowNames()).toEqual(["Dune", "Emma"]);
    expect(within(table()).getByText("20")).toBeInTheDocument();
    expect(screen.queryByText("Other")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "cost" }));
    expect(rowNames()).toEqual(["Emma", "Dune"]);
    fireEvent.click(screen.getByRole("button", { name: /cost/ }));
    expect(rowNames()).toEqual(["Dune", "Emma"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const saved = h.b.files()["Reading.base"]!;
    expect(saved).toContain("# Books I'm reading");
    expect(saved).toMatch(/sort:\s*\n\s*- property: formula.cost\s*\n\s*direction: DESC/);
    vi.useRealTimers();
  });

  it("writes a note's property when a cell is edited", async () => {
    render(<BaseView path="Reading.base" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit status of Emma" }));
    const input = screen.getByLabelText("status of Emma");
    fireEvent.change(input, { target: { value: "reading again" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(h.b.files()["Books/Emma.md"]).toBe(
        "---\nstatus: reading again\nprice: 4\n---\nBalls.",
      ),
    );
  });

  it("shows a board grouped by a property and moves a card between columns", async () => {
    render(<BaseView path="Reading.base" />);
    await screen.findByText("Dune");
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    const reading = screen.getByRole("region", { name: "reading" });
    const done = screen.getByRole("region", { name: "done" });
    expect(within(reading).getByText("Dune")).toBeInTheDocument();
    const card = within(reading).getByText("Dune").closest("article")!;
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
      effectAllowed: "",
    };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(done, { dataTransfer });
    fireEvent.drop(done, { dataTransfer });
    await waitFor(() => expect(h.b.files()["Books/Dune.md"]).toContain("status: done"));
  });

  it("switches the view type and adds views", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BaseView path="Reading.base" />);
    await screen.findByText("Dune");
    fireEvent.change(screen.getByLabelText("View type"), { target: { value: "cards" } });
    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelectorAll(".base-card")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Add a view" }));
    expect(screen.getByRole("tab", { name: "View 3" })).toHaveAttribute("aria-selected", "true");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(h.b.files()["Reading.base"]).toMatch(/type: cards[\s\S]*name: View 3/);
    vi.useRealTimers();
  });
});
