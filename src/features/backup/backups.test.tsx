import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import type { BackupStatus } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useUi } from "../commands/ui";
import { useUpdates } from "../updates/updates";
import { WelcomeScreen } from "../vault/WelcomeScreen";
import { BackupBanner } from "./BackupBanner";
import { BackupSettings } from "./BackupSettings";
import { useBackups, watchBackups } from "./backups";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

const USB = "E:/Backups";

beforeEach(async () => {
  h.b = createMemoryBackend({ "A.md": "a", "B.md": "b" });
  h.b.pickFolder = vi.fn(async () => USB);
  const vault = await h.b.openVault("/vaults/Notes");
  useAppStore.setState({ vault, error: null });
  useBackups.setState({ status: null, problem: null, dismissed: false });
  useUpdates.setState({ available: null, dismissed: false });
});

/** Have the backend report this status from now on. */
async function report(change: Partial<BackupStatus>) {
  const status = { ...(await h.b.backupStatus()), ...change };
  h.b.backupStatus = async () => status;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });

describe("Settings → Backups (T-363)", () => {
  it("is off until a folder is chosen, which turns it on", async () => {
    render(<BackupSettings />);
    expect(await screen.findByText("This vault has no backup yet.")).toBeInTheDocument();
    expect(button("Back up now")).toBeDisabled();
    expect(screen.getByLabelText("Back up automatically")).not.toBeChecked();
    fireEvent.click(button("Choose folder…"));
    await waitFor(() => expect(screen.getByLabelText("Back up automatically")).toBeChecked());
    expect(screen.getByText(USB)).toBeInTheDocument();
    expect(await h.b.backupStatus()).toMatchObject({ enabled: true, folder: USB });
  });

  it("asks for a folder when it is switched on without one", async () => {
    render(<BackupSettings />);
    const box = await screen.findByLabelText("Back up automatically");
    h.b.pickFolder = async () => null; // cancelled
    fireEvent.click(box);
    await act(async () => {});
    expect((await h.b.backupStatus()).enabled).toBe(false);
    h.b.pickFolder = async () => USB;
    fireEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
  });

  it("keeps automatic backups off when only the folder changes", async () => {
    await h.b.backupSaveSettings("/vaults/Notes", {
      enabled: false,
      folder: "D:/Old",
      everyHours: 24,
      keepDays: 14,
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Change…" }));
    await screen.findByText(USB);
    expect((await h.b.backupStatus()).enabled).toBe(false);
  });

  it("backs up now, lists it and restores it into a new folder to open", async () => {
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(button("Back up now")).toBeEnabled());
    fireEvent.click(button("Back up now"));
    const list = await screen.findByRole("list", { name: "Backups" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(list).toHaveTextContent("2 files");
    expect(screen.getByText(/Everything backed up/)).toBeInTheDocument();

    const restore = vi.spyOn(h.b, "backupRestore");
    h.b.pickFolder = async () => "/home/me";
    fireEvent.click(button(/^Restore the backup from/));
    const open = await screen.findByRole("button", { name: "Open the restored vault" });
    expect(restore).toHaveBeenCalledWith(
      expect.stringMatching(/^E:\/Backups\/.*\.zip$/),
      "/home/me",
    );
    fireEvent.click(open);
    await waitFor(() =>
      expect(useAppStore.getState().vault?.root).toBe("/home/me/Vault (restored)"),
    );
  });

  it("says what went wrong and what is missing", async () => {
    await report({
      folder: USB,
      enabled: true,
      sameDrive: true,
      lastError: "The backup folder can't be reached",
      skipped: ["Big.mp4 (locked)"],
      skippedCount: 3,
    });
    h.b.backupList = async () => Promise.reject({ code: "Io", message: "Drive is away" });
    render(<BackupSettings />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The last backup failed. The backup folder can't be reached",
    );
    expect(screen.getByText(/on the same drive as your vault/)).toBeInTheDocument();
    expect(screen.getByText(/leave out 3 files: Big.mp4 \(locked\), …/)).toBeInTheDocument();
    expect(await screen.findByText("Drive is away")).toBeInTheDocument();
  });

  it("shows files that couldn't be restored", async () => {
    h.b.backupRestore = async () => ({
      root: "/home/me/Notes (restored)",
      files: 4,
      failed: ["Bad.md (Invalid checksum)"],
      failedCount: 1,
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Restore from a file…" }));
    expect(await screen.findByText(/1 file couldn’t be restored: Bad.md/)).toBeInTheDocument();
  });
});

describe("the banner for failing backups", () => {
  it("follows the backend and stays away until it matters", async () => {
    let changed = () => {};
    h.b.onBackupChanged = async (cb) => {
      changed = cb;
      return () => {};
    };
    await report({ enabled: true, lastError: "Drive is away", needsAttention: false });
    render(<BackupBanner />);
    const stop = watchBackups();
    await act(async () => {});
    expect(screen.queryByRole("region")).toBeNull();

    await report({ lastError: "Drive is away", needsAttention: true });
    await act(async () => changed());
    expect(screen.getByRole("region")).toHaveTextContent("Your vault isn’t being backed up.");
    fireEvent.click(button("Backup settings"));
    expect(useUi.getState().modal).toMatchObject({ kind: "settings", section: "backups" });
    fireEvent.click(button("Later"));
    expect(screen.queryByRole("region")).toBeNull();
    stop();
  });

  it("shows settings that can't be read, instead of looking switched off", async () => {
    h.b.backupStatus = async () => Promise.reject({ code: "Io", message: "damaged" });
    render(<BackupBanner />);
    await act(() => useBackups.getState().refresh());
    expect(screen.getByRole("region")).toHaveTextContent("damaged");
  });
});

describe("the welcome screen", () => {
  it("restores a backup and opens it", async () => {
    useAppStore.setState({ vault: null });
    render(<WelcomeScreen />);
    fireEvent.click(button("Restore a backup"));
    await waitFor(() => expect(useAppStore.getState().vault?.root).toBe(`${USB}/Vault (restored)`));
  });

  it("says why a file can't be restored", async () => {
    useAppStore.setState({ vault: null });
    h.b.backupRestore = async () =>
      Promise.reject({ code: "Io", message: "That file isn't an AXISNotes backup." });
    render(<WelcomeScreen />);
    fireEvent.click(button("Restore a backup"));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn't an AXISNotes backup");
    expect(button("Restore a backup")).toBeEnabled();
  });
});
