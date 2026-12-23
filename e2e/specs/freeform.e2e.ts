import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";

// Freeforms in the real app (T-354): a press picks what is under it, also zoomed; Ctrl + wheel
// zooms the content and not the rows above it; and items go through the real clipboard.

const vault = process.env.AXIS_E2E_VAULT!;
interface Saved {
  cells: Record<string, string>;
  items: { id: string; kind: string; c: number; r: number }[];
}
const saved = () => JSON.parse(fs.readFileSync(path.join(vault, "Plan.axboard"), "utf8")) as Saved;
const row = (rel: string) => $(`[data-path="${rel}"]`);
const address = () => $(".board-addr").getText();
const zoom = () => $(".board-zoom").getText();

const onDisk = (ok: (b: Saved) => boolean, what: string) =>
  browser.waitUntil(() => ok(saved()), { timeout: 10_000, timeoutMsg: what });

/** Where cell c,r is on screen, from where the board draws its first cell's text. */
const cellPoint = (c: number, r: number) =>
  browser.execute(
    (col, rw) => {
      const plane = document.querySelector<HTMLElement>(".board-plane")!;
      const cell = 32 * new DOMMatrix(getComputedStyle(plane).transform).a;
      const at = plane.getBoundingClientRect();
      return {
        x: Math.round(at.left + (col + 0.5) * cell),
        y: Math.round(at.top + (rw + 0.5) * cell),
      };
    },
    c,
    r,
  );
async function press(c: number, r: number) {
  const { x, y } = await cellPoint(c, r);
  await browser.action("pointer").move({ x, y }).down().up().perform();
}
async function drag(from: [number, number], to: [number, number]) {
  const a = await cellPoint(...from);
  const b = await cellPoint(...to);
  await browser
    .action("pointer")
    .move(a)
    .down()
    .move({ x: a.x + 8, y: a.y + 8, duration: 60 })
    .move({ ...b, duration: 150 })
    .up()
    .perform();
}
async function ctrlWheel(selector: string, deltaY: number) {
  await browser.action("key").down(Key.Ctrl).perform(true);
  await browser
    .action("wheel")
    .scroll({ origin: $(selector), deltaY, duration: 0 })
    .perform(true);
  await browser.action("key").up(Key.Ctrl).perform();
  await browser.pause(300);
}
const height = async (selector: string) => Math.round((await $(selector).getSize()).height);

describe("Freeforms", () => {
  it("picks what is pressed and types there", async () => {
    await row("Plan.axboard").click();
    await $('[data-cell="1,4"]').waitForDisplayed();
    await press(6, 4); // the long line, five cells past where it starts
    expect(await address()).toBe("B5");
    await press(3, 7);
    expect(await address()).toBe("D8");
    await browser.keys("Typed here");
    await browser.keys(Key.Enter);
    await onDisk((b) => b.cells["3,7"] === "Typed here", "typed text was not saved");
  });

  it("ticks a checkbox and moves text by dragging", async () => {
    const box = await $('[data-cell="1,2"] input');
    await box.click();
    await onDisk((b) => b.cells["1,2"] === "- [x] Read", "the checkbox was not ticked");
    await drag([3, 7], [5, 9]);
    await onDisk(
      (b) => b.cells["5,9"] === "Typed here" && !b.cells["3,7"],
      "the text did not move",
    );
  });

  it("copies and pastes a button through the real clipboard", async () => {
    await press(1, 11);
    await $('button[aria-label="Add a button"]').click();
    await browser.keys(Key.Escape);
    await browser.keys([Key.Ctrl, "c"]);
    await press(8, 13);
    await browser.keys([Key.Ctrl, "v"]);
    await onDisk((b) => b.items.length === 2, "the button was not pasted");
    expect(saved().items[1]).toMatchObject({ kind: "button", c: 8, r: 13 });
  });

  it("zooms the content with Ctrl + wheel, and presses still land", async () => {
    const rows = [await height(".board-header"), await height(".board-toolbar")];
    await ctrlWheel(".board-body", -300);
    expect(await zoom()).not.toBe("100%");
    expect([await height(".board-header"), await height(".board-toolbar")]).toEqual(rows);
    await press(2, 1);
    expect(await address()).toBe("C2");
  });

  it("keeps a note's title its size while its text zooms", async () => {
    await row("Note.md").click();
    await $(".cm-line").waitForDisplayed();
    const title = await height(".editor-header");
    const line = await height(".cm-line");
    await ctrlWheel(".cm-content", -300);
    expect(await height(".cm-line")).toBeGreaterThan(line);
    expect(await height(".editor-header")).toBe(title);
  });
});
