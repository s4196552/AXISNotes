import { browser } from "@wdio/globals";

/**
 * Repeat a check until it passes, or fail with its own message. For values read from the
 * page after a click or a key: the page may show the change a moment later.
 */
export async function eventually(check: () => Promise<void>, timeout = 5000) {
  const end = Date.now() + timeout;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > end) throw error;
      await browser.pause(100);
    }
  }
}
