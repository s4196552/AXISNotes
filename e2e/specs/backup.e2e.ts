import fs from "node:fs";
import path from "node:path";
import { $, $$, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";

// Vault backups on the real app (T-363): made on their own once set up, shown in Settings,
// and restored into a new folder that opens as a vault. The native folder picker is the one
// step not driven: the commands are called with the folder it would return.

const vault = process.env.AXIS_E2E_VAULT!;
const QA_DIR = path.resolve(process.cwd(), ".agents", "qa", "T-363");
// Beside the throwaway settings, outside the vault.
const base = path.join(process.env.AXIS_CONFIG_DIR!, "backup-test");
const backups = path.join(base, "Backups");

function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return browser.executeAsync(
    (c: string, a: Record<string, unknown>, done: (v: unknown) => void) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__: { invoke(c: string, a: unknown): Promise<unknown> };
      };
      w.__TAURI_INTERNALS__.invoke(c, a).then(done, (e: unknown) => done({ rejected: e }));
    },
    cmd,
    args,
  ) as Promise<T>;
}

/** Every file in a vault that a backup should hold, with its bytes. The test vault's links
 *  lead back up or nowhere, so they add nothing. */
function contents(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (rel.startsWith(".axisnotes/index.db") || rel === ".axisnotes/embeddings") continue;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) walk(full);
      else out[rel] = fs.readFileSync(full).toString("base64");
    }
  };
  walk(root);
  return out;
}

async function snapshot(name: string) {
  fs.mkdirSync(QA_DIR, { recursive: true });
  await browser.saveScreenshot(path.join(QA_DIR, `${name}.png`));
}

interface Refused {
  rejected?: { message: string };
}

describe("Vault backups", () => {
  before(() => void fs.mkdirSync(backups, { recursive: true }));

  it("makes the first backup on its own once a folder is set", async () => {
    await $(".shell").waitForDisplayed();
    await browser.keys([Key.Ctrl, "p"]);
    await $('[role="combobox"][aria-label="Command palette"]').waitForDisplayed();
    await browser.keys("Back up or restore");
    await browser.keys(Key.Enter);
    await expect($('[role="dialog"][aria-label="Settings"] h2')).toHaveText("Backups");
    await expect($(".backup-now")).toHaveText(expect.stringContaining("no backup yet"));
    await expect($("button=Back up now")).toBeDisabled();

    const { root } = await invoke<{ root: string }>("backup_status");
    const settings = { vaultRoot: root, enabled: true, everyHours: 24, keepDays: 14 };
    // Inside the vault is refused.
    const refused = await invoke<Refused>("backup_save_settings", { ...settings, folder: root });
    expect(refused.rejected?.message).toContain("outside your vault");
    await invoke("backup_save_settings", { ...settings, folder: backups });

    // The open settings page follows without being touched.
    await expect($(".backup-now")).toHaveText(expect.stringContaining("Everything backed up"), {
      wait: 20_000,
    });
    await expect($("input[aria-label='Back up automatically']")).toBeChecked();
    await expect($$(".backup-list li")).toBeElementsArrayOfSize(1);
    // One finished zip, and no unfinished one.
    expect(fs.readdirSync(backups)).toEqual([
      expect.stringMatching(/ \d{4}-\d\d-\d\d \d{4}\.zip$/),
    ]);
    await snapshot("01-settings");
  });

  it("backs up now, and says so when the folder is away", async () => {
    await $("button=Back up now").click();
    await expect($$(".backup-list li")).toBeElementsArrayOfSize(2);

    fs.renameSync(backups, `${backups}-away`);
    await $("button=Back up now").click();
    await expect($(".backup-settings [role='alert']")).toHaveText(
      expect.stringContaining("can't be reached"),
    );
    expect(fs.existsSync(backups)).toBe(false);
    await snapshot("02-folder-away");

    fs.renameSync(`${backups}-away`, backups);
    await $("button=Back up now").click();
    await expect($$(".backup-list li")).toBeElementsArrayOfSize(3);
    await expect($(".backup-settings [role='alert']")).not.toExist();
    await $("button=Restore from a file…").scrollIntoView({ block: "end" });
    await snapshot("03-restore");
  });

  it("restores into a new folder that opens as the same vault", async () => {
    const [newest] = await invoke<{ path: string }[]>("backup_list");
    const file = newest!.path;
    const inside = await invoke<Refused>("backup_restore", { file, parent: vault });
    expect(inside.rejected?.message).toContain("outside the open vault");

    const before = contents(vault);
    const restored = await invoke<{ root: string; failedCount: number }>("backup_restore", {
      file,
      parent: base,
    });
    expect(restored.failedCount).toBe(0);
    expect(contents(restored.root)).toEqual(before);
    expect(contents(vault)).toEqual(before);

    await browser.keys(Key.Escape);
    await invoke("open_vault", { path: restored.root });
    await browser.refresh();
    await $('[data-path="Welcome.md"]').click();
    await expect($(".cm-content")).toHaveText(expect.stringContaining("Hello from disk"));
    // The restored vault is another one: it isn't backed up until that is set up.
    expect(await invoke("backup_status")).toMatchObject({ enabled: false, folder: "" });
    await snapshot("04-restored-vault");
  });
});
