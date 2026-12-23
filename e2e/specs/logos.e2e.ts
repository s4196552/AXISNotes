import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { execFileSync } from "node:child_process";

function windowIcon(kind: "Big" | "Small" = "Big") {
  return execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-File",
      path.resolve("e2e/window-icon.ps1"),
      "-Application",
      process.env.AXIS_E2E_APP!,
      "-Kind",
      kind,
    ],
    { windowsHide: true, encoding: "utf8" },
  ).trim();
}

/** The main window's explicit AppUserModelID and relaunch icon, "|" separated. */
function windowIdentity() {
  return execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-File",
      path.resolve("e2e/window-identity.ps1"),
      "-Application",
      process.env.AXIS_E2E_APP!,
    ],
    { windowsHide: true, encoding: "utf8" },
  ).trim();
}
const BRANDED = "app.axis.axisnotes.logo";

const qa = path.resolve(".agents/qa/T-224");
const vault = process.env.AXIS_E2E_VAULT!;
const nativeIcons: Record<string, string> = {};
async function settings() {
  await $(".shell").waitForDisplayed();
  await browser.keys([Key.Ctrl, ","]);
  await browser.keys(Key.Ctrl);
  await $('[aria-label="App logo"]').waitForDisplayed();
}
async function loaded() {
  await browser.waitUntil(() =>
    browser.execute(() => {
      const image = document.querySelector<HTMLImageElement>(
        '[aria-label="App logo"] img.app-logo',
      );
      return Boolean(image?.complete && image.naturalWidth);
    }),
  );
}
describe("Custom app logo and default pack", () => {
  before(() => {
    fs.mkdirSync(qa, { recursive: true });
  });
  it("renders both supplied designs, persists the choice and restores the original", async () => {
    await settings();
    await loaded();
    let originalIcon = "";
    if (process.platform === "win32") originalIcon = windowIcon();
    const selectedIcons: string[] = [];
    for (const title of ["AXIS Risograph", "AXIS Neon"]) {
      await $(`button=${title}`).click();
      await loaded();
      await expect($(`button=${title}`)).toHaveAttribute("aria-pressed", "true");
      if (process.platform === "win32") {
        await browser.waitUntil(() => windowIcon() !== (selectedIcons.at(-1) ?? originalIcon));
        selectedIcons.push(windowIcon());
        nativeIcons[title] = selectedIcons.at(-1)!;
        expect(windowIcon("Small")).toBe(selectedIcons.at(-1));
        // The installed shortcut's identity would make the taskbar draw its icon instead.
        const [id, icon] = windowIdentity().split("|");
        expect(id).toBe(BRANDED);
        expect(icon).toMatch(/[\\/]taskbar[\\/]logo-[0-9a-f]{16}\.ico,0$/);
      }
      await browser.saveScreenshot(path.join(qa, `${title}.png`));
    }
    await browser.waitUntil(() =>
      fs
        .readFileSync(path.join(vault, ".axisnotes/config.json"), "utf8")
        .includes("builtin:axis-neon.png"),
    );
    await browser.refresh();
    await settings();
    await expect($("button=AXIS Neon")).toHaveAttribute("aria-pressed", "true");
    await loaded();
    if (process.platform === "win32")
      await browser.waitUntil(() => windowIcon() === selectedIcons[1]);
    await $("button=Restore original logo").click();
    await expect($("button=AXIS Original")).toHaveAttribute("aria-pressed", "true");
    await loaded();
    if (process.platform === "win32") {
      await browser.waitUntil(() => windowIcon() === originalIcon);
      await browser.waitUntil(() => windowIdentity() === "|");
    }
  });
  it("renders a custom image imported through the native backend", async () => {
    const source = path.resolve("src/assets/logos/risograph.png");
    const result = (await browser.executeAsync(
      (sourcePath: string, done: (result: unknown) => void) => {
        const host = window as unknown as {
          __TAURI_INTERNALS__: { invoke(c: string, a: object): Promise<unknown> };
        };
        host.__TAURI_INTERNALS__
          .invoke("import_image", { source: sourcePath, folder: "Attachments/Branding" })
          .then(done, (error: unknown) => done({ error }));
      },
      source,
    )) as { path: string; error?: unknown };
    expect(result.error).toBeUndefined();
    expect(fs.readFileSync(path.join(vault, result.path))).toEqual(fs.readFileSync(source));
    const configPath = path.join(vault, ".axisnotes/config.json");
    // The app saves the logo restored above a moment later, which would undo this change.
    await browser.waitUntil(() => !fs.readFileSync(configPath, "utf8").includes("axis-neon"));
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    config.appearance ??= {};
    config.appearance.logo = result.path;
    fs.writeFileSync(configPath, JSON.stringify(config));
    await browser.refresh();
    await settings();
    // The standard logo shows until the vault's settings are read.
    await expect($('[aria-label="App logo"] img.app-logo')).toHaveAttribute(
      "src",
      expect.stringContaining("Branding"),
    );
    await loaded();
    if (process.platform === "win32")
      await browser.waitUntil(() => windowIcon() === nativeIcons["AXIS Risograph"]);
    await browser.saveScreenshot(path.join(qa, "custom-logo.png"));
  });
  it("refuses malformed taskbar pixel data without changing the icon", async () => {
    const before = process.platform === "win32" ? windowIcon() : "";
    const result = (await browser.executeAsync((done: (result: unknown) => void) => {
      const host = window as unknown as {
        __TAURI_INTERNALS__: { invoke(c: string, a: object): Promise<unknown> };
      };
      host.__TAURI_INTERNALS__.invoke("set_taskbar_icon", { rgba: [1, 2, 3], branded: true }).then(
        () => done(null),
        (error: unknown) => done(error),
      );
    })) as { code: string };
    expect(result.code).toBe("InvalidName");
    if (process.platform === "win32") expect(windowIcon()).toBe(before);
  });
});
