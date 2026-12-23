import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { expectNoteTitle } from "../noteTitle";
import { Key } from "webdriverio";

// "Convert to" on the real app and disk (T-351): new files appear beside the original, which
// keeps its bytes; pictures go in and out of canvases; pen strokes are reported; and a
// private folder's AI rule follows a picture that is saved outside it.

const vault = process.env.AXIS_E2E_VAULT!;
const onDisk = (rel: string) => path.join(vault, ...rel.split("/"));
const read = (rel: string) => fs.readFileSync(onDisk(rel), "utf8");
const row = (rel: string) => $(`[data-path="${rel}"]`);

async function convert(rel: string, to: string) {
  await row(rel).click({ button: "right" });
  const item = $('//button[@role="menuitem"][normalize-space()="Convert to"]');
  await item.waitForDisplayed();
  await item.click();
  const target = $(`//div[@aria-label="Convert to"]//button[normalize-space()="${to}"]`);
  await target.waitForDisplayed();
  await target.click();
}

/** The new file, once its content is written. */
async function made(rel: string) {
  await browser.waitUntil(() => fs.existsSync(onDisk(rel)) && read(rel).length > 0, {
    timeout: 15_000,
    timeoutMsg: `${rel} was not made`,
  });
  return read(rel);
}

describe("Converting files on a real vault", () => {
  it("makes a canvas from a note, with its picture inside", async () => {
    const before = read("School/Cells.md");
    await row("School").click();
    await convert("School/Cells.md", "Canvas");
    const canvas = JSON.parse(await made("School/Cells.axcanvas")) as {
      elements: { type: string; originalText?: string; fileId?: string }[];
      files: Record<string, { dataURL: string }>;
    };
    expect(canvas.elements.map((e) => e.originalText)).toContain("Cells");
    const image = canvas.elements.find((e) => e.type === "image")!;
    expect(canvas.files[image.fileId!]!.dataURL).toMatch(/^data:image\/png;base64,iVBOR/);
    await $("canvas.interactive").waitForDisplayed({ timeout: 20_000 });
    expect(read("School/Cells.md")).toBe(before);
  });

  it("makes a grid and a freeform from it, and the same note back from the freeform", async () => {
    await convert("School/Cells.md", "Grid");
    const grid = JSON.parse(await made("School/Cells.axgrid")) as { cells: Record<string, string> };
    expect(grid.cells.A1).toBe("Cells");
    await expect($('[data-addr="A1"]')).toHaveText("Cells");

    await convert("School/Cells.md", "Freeform");
    await made("School/Cells.axboard");
    await convert("School/Cells.axboard", "Note");
    const back = await made("School/Cells 1.md");
    expect(back).toContain("- Plant\n  - Has a wall\n- [x] Animal");
    expect(back).toContain("![[dot.png]]");
    await expectNoteTitle("Cells 1");
  });

  it("counts a pen stroke drawn a moment ago, and keeps the picture private", async () => {
    await row("Private").click();
    await row("Private/Sketch.axcanvas").click();
    const canvas = $("canvas.interactive");
    await canvas.waitForDisplayed({ timeout: 20_000 });
    await browser.pause(1000);
    const size = await canvas.getSize();
    const at = (x: number, y: number) => ({
      origin: canvas,
      x: -Math.floor(size.width / 2) + x,
      y: Math.floor(size.height / 2) - y,
    });
    await canvas.click({ x: at(60, 0).x, y: at(0, 130).y });
    await browser.keys("7");
    await browser
      .action("pointer", { parameters: { pointerType: "mouse" } })
      .move(at(80, 160))
      .down()
      .move(at(140, 200))
      .move(at(200, 160))
      .up()
      .perform();
    // Straight away, before autosave: the stroke has to be in what is converted.
    await convert("Private/Sketch.axcanvas", "Note");
    const note = await made("Private/Sketch.md");
    expect(note).toContain("- Buy milk");
    const picture = /!\[\[([^\]|]+)/.exec(note)![1]!;
    await expect($(".notice")).toHaveText(expect.stringContaining("Left out: 1 pen stroke."));
    const saved = (fs.readdirSync(vault, { recursive: true }) as string[])
      .map((f) => f.replace(/\\/g, "/"))
      .find((f) => f.endsWith(picture.split("/").pop()!))!;
    expect(saved.startsWith("Private/")).toBe(false);
    const { ai } = JSON.parse(read(".axisnotes/config.json")) as {
      ai: { folders: Record<string, string> };
    };
    expect(ai.folders).toEqual({ Private: "never", [saved]: "never" });
  });

  it("undo in the file tree takes the new file away again", async () => {
    await row("Private/Sketch.md").click();
    await browser.execute(() => document.querySelector<HTMLElement>('[role="tree"]')?.focus());
    await browser.keys([Key.Ctrl, "z"]);
    await browser.waitUntil(() => !fs.existsSync(onDisk("Private/Sketch.md")));
    expect(fs.existsSync(onDisk("Private/Sketch.axcanvas"))).toBe(true);
  });
});
