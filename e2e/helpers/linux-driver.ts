import { browser } from "@wdio/globals";
import { Key } from "webdriverio";

// WebKitWebDriver (Linux) differs from msedgedriver in two ways the specs can't see (found
// in T-061 with WebKit 2.52): it returns no text for some elements whose text is painted,
// and it drops repeated letters when a word's keys all go down before any comes up.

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

export function fitLinuxDriver() {
  if (process.platform !== "linux") return;
  browser.overwriteCommand(
    "getText",
    async function (this: WebdriverIO.Element, original) {
      return (await original()) || visibleText(this);
    },
    true,
  );
  browser.overwriteCommand("keys", async function (original, value) {
    const chunks: string[] = typeof value === "string" ? [value] : value;
    if (chunks.some((c) => MODIFIERS.has(c))) return original(value);
    const typing = browser.action("key");
    for (const character of chunks.flatMap((c) => [...c])) typing.down(character).up(character);
    await typing.perform(true);
  });
}
