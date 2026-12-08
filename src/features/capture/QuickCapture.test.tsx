import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { DEFAULT_CONFIG, useConfig } from "../../app/config";
import { formatDate } from "../../lib/dates";
import { QuickCapture } from "./QuickCapture";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

beforeEach(async () => {
  h.b = createMemoryBackend({ "Inbox.md": "# Inbox\n" });
  const vault = await h.b.openVault("/v");
  useAppStore.setState({ vault, notice: null, error: null });
  await useAppStore.getState().refreshTree();
});

const setCapture = (capture: Partial<typeof DEFAULT_CONFIG.capture>) =>
  useConfig.setState({
    loaded: true,
    config: { ...DEFAULT_CONFIG, capture: { ...DEFAULT_CONFIG.capture, ...capture } },
    update: async () => {},
  });

describe("QuickCapture", () => {
  it("appends a task to the inbox note under a heading", async () => {
    setCapture({ destination: "note", note: "Inbox.md", heading: "## Today" });
    const onClose = vi.fn();
    render(<QuickCapture onClose={onClose} />);
    expect(screen.getByText(/Goes to Inbox\.md, under ## Today/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("As a task"));
    fireEvent.change(screen.getByLabelText("Capture text"), { target: { value: "Ring Bo" } });
    fireEvent.keyDown(screen.getByLabelText("Capture text"), { key: "Enter" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.b.files()["Inbox.md"]).toBe("# Inbox\n\n## Today\n- [ ] Ring Bo\n");
    expect(useAppStore.getState().notice).toBe("Captured to Inbox");
  });

  it("creates today's daily note and adds a timestamped line", async () => {
    setCapture({ destination: "daily" });
    const onClose = vi.fn();
    render(<QuickCapture onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Capture text"), { target: { value: "Idea" } });
    fireEvent.click(screen.getByRole("button", { name: "Capture" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const path = `Daily/${formatDate(new Date(), "YYYY-MM-DD")}.md`;
    expect(h.b.files()[path]).toMatch(/- \d\d:\d\d Idea\n$/);
  });
});
