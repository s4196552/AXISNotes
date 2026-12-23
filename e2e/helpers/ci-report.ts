import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
  const text = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ");
  fs.appendFileSync(file, `✖ ${title}: ${text.slice(0, 400)}\n`);
}

const escaped = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

export function reportFailures() {
  const file = process.env.AXIS_E2E_FAILURES;
  if (!file || !fs.existsSync(file)) return;
  const parts = [""];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (parts.at(-1)!.length + line.length > MAX_LENGTH) parts.push("");
    parts[parts.length - 1] += `${line}\n`;
  }
  for (const part of parts.slice(0, MAX_ANNOTATIONS))
    console.log(`::error title=Desktop tests::${escaped(part.trim())}`);
}
