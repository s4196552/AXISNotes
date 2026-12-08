import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { useAppStore } from "../../app/store";
import { VersionHistory, versionTime } from "./VersionHistory";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

beforeEach(async () => {
  h.b = createMemoryBackend({ "Plan.md": "one\ntwo\n" });
  const vault = await h.b.openVault("/v");
  useAppStore.setState({ vault, notice: null, error: null });
});

describe("VersionHistory", () => {
  it("says when there is nothing yet", async () => {
    render(<VersionHistory path="Plan.md" onClose={() => {}} />);
    expect(await screen.findByText(/No earlier versions yet/)).toBeInTheDocument();
  });

  it("shows the changes since a version and restores it", async () => {
    const { modifiedMs } = await h.b.writeFile("Plan.md", "one\nTWO\nthree\n");
    await h.b.writeFile("Plan.md", "one\nTWO\nthree\nfour\n", modifiedMs);
    const onClose = vi.fn();
    render(<VersionHistory path="Plan.md" onClose={onClose} />);
    const list = await screen.findByRole("list", { name: "Versions" });
    const items = within(list).getAllByRole("button");
    expect(items).toHaveLength(2);
    // Newest first, selected.
    expect(items[0]).toHaveAttribute("aria-pressed", "true");
    const diff = await screen.findByLabelText("Changes since this version");
    expect(diff.querySelector("ins")?.textContent).toBe("four\n");

    fireEvent.click(items[1]!);
    await waitFor(() =>
      expect(
        screen.getByLabelText("Changes since this version").querySelector("del")?.textContent,
      ).toBe("two\n"),
    );
    fireEvent.click(screen.getByRole("button", { name: "This version" }));
    expect(
      screen.getByText("one two", { normalizer: (s) => s.replace(/\s+/g, " ").trim() }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Restore this version/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.b.files()["Plan.md"]).toBe("one\ntwo\n");
    expect(useAppStore.getState().notice).toMatch(/^Restored the version from Today, \d\d:\d\d$/);
    // The text before the restore was kept, so the restore can be undone from history too.
    const kept = await h.b.versionHistory!.list("Plan.md");
    expect(await h.b.versionHistory!.read("Plan.md", kept[0]!.id)).toBe("one\nTWO\nthree\nfour\n");
  });

  it("writes times for today and other days", () => {
    const now = new Date(2026, 11, 9, 18, 0);
    expect(versionTime(new Date(2026, 11, 9, 14, 5).getTime(), now)).toBe("Today, 14:05");
    expect(versionTime(new Date(2026, 11, 7, 9, 30).getTime(), now)).toBe("Mon 7 Dec 2026, 09:30");
  });
});
