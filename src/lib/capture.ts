import { formatDate } from "./dates";

// Quick capture text rules (T-318), shared by the desktop and the mobile app (T-328).

/**
 * The list item for `text`: a `- [ ]` task, or a bullet stamped with the time. Further lines
 * are indented under it; blank lines are dropped so the item stays one list entry.
 */
export function captureLines(text: string, asTask: boolean, now: Date): string[] {
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "");
  if (lines.length === 0) return [];
  const [first, ...rest] = lines;
  const head = asTask ? `- [ ] ${first!.trim()}` : `- ${formatDate(now, "HH:mm")} ${first!.trim()}`;
  return [head, ...rest.map((l) => `  ${l}`)];
}

/** `Inbox` and `## Inbox` both mean a level-2 heading; `# Inbox` keeps its level. */
function headingLine(heading: string): string {
  const h = heading.trim();
  return /^#{1,6}\s/.test(h) ? h : `## ${h}`;
}

/**
 * `doc` with `lines` added at the end of the section under `heading` (made at the end of
 * the note when missing), or at the end of the note when no heading is set.
 */
export function insertCapture(doc: string, lines: string[], heading = ""): string {
  const block = lines.join("\n");
  const end = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);
  if (!heading.trim()) return `${end(doc)}${block}\n`;
  const want = headingLine(heading);
  const level = /^#+/.exec(want)![0].length;
  const all = doc.split("\n");
  const at = all.findIndex((l) => l.trim().toLowerCase() === want.toLowerCase());
  if (at < 0) {
    const gap = doc.trim() === "" ? "" : end(doc).endsWith("\n\n") ? "" : "\n";
    return `${end(doc)}${gap}${want}\n${block}\n`;
  }
  // The section ends at the next heading of the same or a higher level.
  let stop = all.length;
  for (let i = at + 1; i < all.length; i++) {
    const m = /^(#{1,6})\s/.exec(all[i]!);
    if (m && m[1]!.length <= level) {
      stop = i;
      break;
    }
  }
  // Before the section's trailing blank lines.
  let pos = stop;
  while (pos > at + 1 && all[pos - 1]!.trim() === "") pos--;
  all.splice(pos, 0, ...lines);
  return all.join("\n");
}
