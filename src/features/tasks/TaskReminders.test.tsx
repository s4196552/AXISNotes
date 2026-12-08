import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { TaskReminders } from "./TaskReminders";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const at = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 11, 8, 9, 0, 30));
});
afterEach(() => vi.useRealTimers());

describe("TaskReminders", () => {
  it("shows a reminder when its time comes and opens the task", async () => {
    h.b = createMemoryBackend({
      "Plan.md": `- [ ] Call Ada ⏰ ${at(new Date(2026, 11, 8, 9, 2))}\n- [x] Done one ⏰ ${at(new Date(2026, 11, 8, 9, 0))}\n`,
    });
    const vault = await h.b.openVault("/v");
    useAppStore.setState({ vault });
    const openFile = vi.spyOn(useAppStore.getState(), "openFile").mockResolvedValue();
    render(<TaskReminders />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
    });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Call Ada" }));
    expect(openFile).toHaveBeenCalledWith("Plan.md", { line: 1 });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
