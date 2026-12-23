import { browser } from "@wdio/globals";
import { Key } from "webdriverio";

// WebKitWebDriver (Linux) differs from msedgedriver in ways the specs shouldn't have to know
// (found with WebKit 2.52, T-061 and T-357):
// - it returns no text for some elements whose text is painted;
// - it drops repeated letters when a word's keys all go down before any comes up;
// - after a right or middle press it lets go of the left button, so that click never ends
//   and the button stays held for everything after it;
// - its wheel doesn't know that Ctrl is held.

const MODIFIERS = new Set<string>([Key.Ctrl, Key.Shift, Key.Alt, Key.Command, Key.Control]);

/** Text that can be seen: hidden elements give "", as with the other driver. */
async function visibleText(element: WebdriverIO.Element) {
  if (!(await element.isDisplayed())) return "";
  return browser.execute((node: HTMLElement) => {
    if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return "";
    const { width, height } = node.getBoundingClientRect();
    return width > 0 && height > 0 ? node.innerText : "";
  }, element);
}

/** A right or middle click as the page would get it, on what is on top at the middle. */
async function clickOther(element: WebdriverIO.Element, button: 1 | 2) {
  await element.waitForDisplayed();
  await element.scrollIntoView({ block: "nearest", inline: "nearest" });
  const covered = await browser.execute(
    (node: HTMLElement, which: number) => {
      const box = node.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const top = document.elementFromPoint(x, y);
      if (!top || !(node.contains(top) || top.contains(node)))
        return top ? `${top.tagName}.${top.className}` : "nothing";
      const at = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
      const held = { ...at, button: which, buttons: which === 1 ? 4 : 2 };
      const free = { ...at, button: which, buttons: 0 };
      top.dispatchEvent(new PointerEvent("pointerdown", { ...held, pointerType: "mouse" }));
      top.dispatchEvent(new MouseEvent("mousedown", held));
      if (which === 2) top.dispatchEvent(new MouseEvent("contextmenu", held));
      top.dispatchEvent(new PointerEvent("pointerup", { ...free, pointerType: "mouse" }));
      top.dispatchEvent(new MouseEvent("mouseup", free));
      top.dispatchEvent(new MouseEvent("auxclick", free));
      return "";
    },
    element,
    button,
  );
  if (covered) throw new Error(`click intercepted by ${covered}`);
}

/**
 * An element of the editor's menu: wait until the list stops changing. It narrows with each
 * letter, and this driver is quick enough to press where a row was a moment ago.
 */
async function settledMenu(element: WebdriverIO.Element) {
  if (!(await element.isExisting())) return;
  const list = () =>
    browser.execute(
      (node: HTMLElement) => node.closest(".cm-tooltip-autocomplete")?.textContent ?? null,
      element,
    );
  let before = await list().catch(() => null);
  for (let n = 0; before !== null && n < 20; n++) {
    await browser.pause(150);
    const now = await list().catch(() => null); // null: the row itself was replaced
    if (now === before) return;
    before = now;
  }
}

/** Ctrl + wheel on what is at a point of the window. */
export async function ctrlWheelAt(at: { x: number; y: number }, deltaY: number) {
  if (process.platform === "linux") {
    await browser.execute(
      (x, y, dy) => {
        const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
        document
          .elementFromPoint(x, y)!
          .dispatchEvent(new WheelEvent("wheel", { ...init, deltaY: dy, ctrlKey: true }));
      },
      at.x,
      at.y,
      deltaY,
    );
    return;
  }
  await browser.performActions([
    { type: "key", id: "zoom-key", actions: [{ type: "keyDown", value: "\uE009" /* Ctrl */ }] },
  ]);
  try {
    await browser.performActions([
      {
        type: "wheel",
        id: "zoom-wheel",
        actions: [{ type: "scroll", x: at.x, y: at.y, deltaX: 0, deltaY, duration: 100 }],
      },
    ]);
  } finally {
    await browser.releaseActions();
  }
}

export function fitLinuxDriver() {
  if (process.platform !== "linux") return;
  browser.overwriteCommand(
    "click",
    async function (this: WebdriverIO.Element, original, options) {
      const button = options?.button;
      if (button === "right" || button === 2) return clickOther(this, 2);
      if (button === "middle" || button === 1) return clickOther(this, 1);
      await settledMenu(this);
      return original(options);
    },
    true,
  );
  browser.overwriteCommand(
    "getText",
    async function (this: WebdriverIO.Element, original) {
      // Whichever says more: the driver leaves out some of what is painted.
      const [text, seen] = [await original(), (await visibleText(this)).trim()];
      const letters = (s: string) => s.replace(/\s/g, "").length;
      return letters(seen) > letters(text) ? seen : text;
    },
    true,
  );
  browser.overwriteCommand("keys", async function (original, value) {
    const chunks: string[] = typeof value === "string" ? [value] : value;
    // Keys held together, or a key by its name ("Tab"): not text.
    if (chunks.some((c) => MODIFIERS.has(c) || c in Key)) return original(value);
    const typing = browser.action("key");
    for (const character of chunks.flatMap((c) => [...c])) typing.down(character).up(character);
    await typing.perform(true);
  });
}
