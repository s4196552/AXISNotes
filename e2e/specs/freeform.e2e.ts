import fs from "node:fs";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { ctrlWheelAt } from "../helpers/linux-driver";

// Freeforms in the real app (T-354): a press picks what is under it, also zoomed; Ctrl + wheel
// zooms the content and not the rows above it; and items go through the real clipboard.

const vault = process.env.AXIS_E2E_VAULT!;
interface Saved {
  background?: string;
  pattern?: string;
  cells: Record<string, string>;
  items: { id: string; kind: string; c: number; r: number; text?: string; value?: number }[];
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
  const at = await browser.execute((sel) => {
    const box = document.querySelector(sel)!.getBoundingClientRect();
    return {
      x: Math.round(box.left + box.width / 2),
      y: Math.round((box.top + Math.min(box.bottom, innerHeight)) / 2),
    };
  }, selector);
  await ctrlWheelAt(at, deltaY);
  await browser.pause(300);
}
/** Height on screen (the driver's own size leaves CSS zoom out). */
const height = (selector: string) =>
  browser.execute(
    (sel) => Math.round(document.querySelector(sel)!.getBoundingClientRect().height),
    selector,
  );

describe("Freeforms", () => {
  it("picks what is pressed and types there", async () => {
    await row("Plan.axboard").click();
    await $('[data-cell="1,4"]').waitForDisplayed();
    // On a first start the page may still be settling: press once it stands still.
    let last = "";
    await browser.waitUntil(
      async () => {
        const before = last;
        return (last = JSON.stringify(await cellPoint(6, 4))) === before;
      },
      { timeout: 10_000, interval: 300, timeoutMsg: "the page kept moving" },
    );
    await press(6, 4); // the long line, five cells past where it starts
    expect(await address()).toBe("B5");
    await press(3, 7);
    expect(await address()).toBe("D8");
    await browser.keys("Typed here");
    await browser.keys(Key.Enter);
    await onDisk((b) => b.cells["3,7"] === "Typed here", "typed text was not saved");
  });

  it("ticks a checkbox and moves text by dragging", async () => {
    // The box lets the press through to the board, so press where it is.
    const box = await browser.execute(() => {
      const b = document.querySelector('[data-cell="1,2"] input')!.getBoundingClientRect();
      return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
    });
    await browser.action("pointer").move(box).down().up().perform();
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

  it("runs a note's commands in a cell, and draws what they make (T-356)", async () => {
    await press(1, 14);
    await browser.keys([Key.Ctrl, "/"]);
    await $(".board-edit-menus .cm-tooltip-autocomplete").waitForDisplayed();
    await browser.keys("callout");
    await expect($(".board-edit-menus li[aria-selected]")).toHaveText(
      expect.stringContaining("Callout"),
    );
    await browser.pause(150); // the menu ignores an Enter right after it changes
    await browser.keys(Key.Enter);
    await browser.keys("Mitosis");
    await browser.keys(Key.Enter);
    await onDisk((b) => /^> \[!\w+\].*\n> Mitosis$/.test(b.cells["1,14"] ?? ""), "no callout");
    await $('[data-cell="1,14"] .cm-callout').waitForDisplayed();
    // Escape leaves a cell as it was.
    await press(10, 1);
    expect(await address()).toBe("K2");
    await browser.keys("Not kept");
    await expect($(".board-edit")).toHaveText("Not kept");
    await browser.keys(Key.Escape);
    await press(10, 6);
    expect(await address()).toBe("K7");
    await browser.keys("Kept");
    await browser.keys(Key.Enter);
    await onDisk((b) => b.cells["10,6"] === "Kept", "typed text was not saved");
    expect(saved().cells["10,1"]).toBeUndefined();
  });

  it("gives the freeform a background color of its own (T-356)", async () => {
    await $('button[aria-label^="Background:"]').click();
    await $('[role="radio"][aria-label="Navy"]').click();
    await onDisk((b) => b.background === "#0f1c33", "the background was not saved");
    const look = await browser.execute(() => {
      const s = getComputedStyle(document.querySelector(".board-body")!);
      return [s.backgroundColor, s.color];
    });
    expect(look).toEqual(["rgb(15, 28, 51)", "rgb(242, 242, 242)"]);
    await $('[role="radio"][aria-label="Theme color"]').click();
    await onDisk((b) => b.background === undefined, "the background was not taken away");
    await browser.keys(Key.Escape);
  });

  it("types in a sticky note, uses a switch, and has a chalkboard (T-359)", async () => {
    await press(7, 7);
    await $('button[aria-label="Add a sticky note"]').click();
    await browser.keys(["m", "i", "l", "k", Key.Enter, "e", "g", "g", "s"]);
    await browser.keys(Key.Escape);
    const has = (kind: string, ok: (i: Saved["items"][number]) => boolean) => (b: Saved) =>
      b.items.some((i) => i.kind === kind && ok(i));
    await onDisk(
      has("sticky", (i) => i.text === "milk\neggs"),
      "the sticky note was not saved",
    );
    await browser.keys(Key.Delete);
    await onDisk((b) => !has("sticky", () => true)(b), "the sticky note was not deleted");

    await $('button[aria-label^="Add a section, slider"]').click();
    await $('//button[@role="menuitem"][normalize-space()="Switch"]').click();
    await browser.keys(Key.Escape); // its settings, which open with it
    await $('[role="switch"].board-switch').click();
    await onDisk(
      has("control", (i) => i.value === 1),
      "the switch was not turned on",
    );
    await browser.keys(Key.Delete);
    await onDisk((b) => !has("control", () => true)(b), "the switch was not deleted");

    await $('button[aria-label^="Background:"]').click();
    await $('//button[@role="radio"][contains(., "Green chalkboard")]').click();
    await onDisk((b) => b.pattern === "chalk", "the chalkboard was not saved");
    await $('//button[@role="radio"][contains(., "Theme")]').click();
    await onDisk((b) => !b.pattern && !b.background, "the chalkboard was not taken away");
    await browser.keys(Key.Escape);
  });

  it("drags a table by a cell, and deletes with Backspace (T-360)", async () => {
    await press(2, 6);
    await $('button[aria-label="Add a table"]').click();
    const table = () => saved().items.find((i) => i.kind === "table");
    await onDisk(() => !!table(), "the table was not saved");
    const { c, r } = table()!;
    await drag([c + 5, r + 1], [c + 7, r + 2]);
    await onDisk(() => table()?.c === c + 2 && table()?.r === r + 1, "the table did not move");
    await browser.keys(Key.Backspace);
    await onDisk(() => !table(), "the table was not deleted");

    const count = saved().items.length;
    await $('button[aria-label="Add a button"]').click();
    await onDisk((b) => b.items.length === count + 1, "the button was not saved");
    await browser.keys(Key.Backspace);
    await onDisk((b) => b.items.length === count, "the button was not deleted");
  });

  it("zooms the content with Ctrl + wheel, and presses still land", async () => {
    const rows = [await height(".board-header"), await height(".board-toolbar")];
    await ctrlWheel(".board-body", -300);
    expect(await zoom()).not.toBe("100%");
    expect([await height(".board-header"), await height(".board-toolbar")]).toEqual(rows);
    // Empty cells at a few places on screen, in the middle and near the edges.
    for (const [fx, fy] of [
      [0.5, 0.75],
      [0.05, 0.6],
      [0.95, 0.9],
      [0.7, 0.05],
    ] as const) {
      const at = await browser.execute(
        (x, y) => {
          const body = document.querySelector(".board-body")!.getBoundingClientRect();
          const plane = document.querySelector<HTMLElement>(".board-plane")!;
          const cell = 32 * new DOMMatrix(getComputedStyle(plane).transform).a;
          const from = plane.getBoundingClientRect();
          return {
            c: Math.floor((body.left + body.width * x - from.left) / cell),
            r: Math.floor((body.top + body.height * y - from.top) / cell),
          };
        },
        fx,
        fy,
      );
      await press(at.c, at.r);
      const name = `${at.c < 0 ? "-" : ""}${String.fromCharCode(64 + (at.c < 0 ? -at.c : at.c + 1))}`;
      expect(await address()).toBe(`${name}${at.r < 0 ? at.r : at.r + 1}`);
    }
  });

  it("keeps a note's title its size while its text zooms", async () => {
    await row("Note.md").click();
    await $(".cm-line").waitForDisplayed();
    const title = await height(".editor-header");
    const line = await height(".cm-line");
    await ctrlWheel(".cm-content", -300);
    await expect($("footer, .status-bar")).toHaveText(expect.stringContaining("Main view"));
    expect(await height(".cm-line")).toBeGreaterThan(line);
    expect(await height(".editor-header")).toBe(title);
  });
});
