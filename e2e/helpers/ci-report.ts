import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { browser } from "@wdio/globals";

// Failed desktop tests as annotations on the GitHub run's page, which anyone can read; the
// full log needs a sign-in. Workers note failures in a file, as their own output is prefixed
// and GitHub reads its commands only at the start of a line.

const MAX_ANNOTATIONS = 10; // GitHub shows no more for one step
const MAX_LENGTH = 3_500;

export function startFailureLog() {
  if (!process.env.GITHUB_ACTIONS) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "axis-e2e-failures-"));
  process.env.AXIS_E2E_FAILURES = path.join(dir, "failures.txt");
}

export function noteFailure(title: string, error: unknown) {
  const file = process.env.AXIS_E2E_FAILURES;
  if (!file) return;
  const text = (error instanceof Error ? error.message : String(error))
    // eslint-disable-next-line no-control-regex -- terminal colors
    .replace(/\u001b\[\d+m/g, "")
    .replace(/\u00a0/g, "[nbsp]")
    .replace(/\s+/g, " ");
  fs.appendFileSync(file, `✖ ${title}: ${text.slice(0, 500)}\n`);
}

/** The failure, and what the window showed. */
export async function noteTestFailure(title: string, error: unknown) {
  if (!process.env.AXIS_E2E_FAILURES) return;
  noteFailure(title, error);
  try {
    const shown = await browser.execute(() => {
      const names = (selector: string) =>
        [...document.querySelectorAll<HTMLElement>(selector)]
          .filter((e) => e.checkVisibility())
          .map((e) => (e.getAttribute("aria-label") || e.innerText || e.className).slice(0, 80));
      const active = document.activeElement;
      return {
        size: `${innerWidth}x${innerHeight}`,
        tab: names('.tabbar [role="tab"][aria-selected="true"]'),
        open: names('[role="dialog"], [role="menu"], .modal, .cm-tooltip-autocomplete'),
        alerts: names('[role="alert"]'),
        focus: active && `${active.tagName}.${active.className}`.slice(0, 80),
      };
    });
    noteFailure("  shown", JSON.stringify(shown));
  } catch {
    noteFailure("  shown", "nothing: the window is gone");
  }
}

const escaped = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

/** As errors, or as warnings when a second try passed: still to be looked at. */
export function reportFailures(passed: boolean) {
  const file = process.env.AXIS_E2E_FAILURES;
  if (!file || !fs.existsSync(file)) return;
  const parts = [""];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (parts.at(-1)!.length + line.length > MAX_LENGTH) parts.push("");
    parts[parts.length - 1] += `${line}\n`;
  }
  for (const part of parts.slice(0, MAX_ANNOTATIONS))
    console.log(
      passed
        ? `::warning title=Desktop tests that passed on the second try::${escaped(part.trim())}`
        : `::error title=Desktop tests::${escaped(part.trim())}`,
    );
}
