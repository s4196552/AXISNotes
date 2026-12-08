import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { formatDate } from "../../lib/dates";
import { ensureDailyNote } from "../commands/actions";
import { editNote } from "../files/editNote";

// Quick capture (T-318): one or more lines typed into the capture box become a list item
// in today's daily note or an inbox note, optionally under a heading. Plain Markdown.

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

function notePathOf(path: string): string {
  const p = path.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  return /\.md$/i.test(p) ? p : `${p || "Inbox"}.md`;
}

/** Save a capture where the vault's settings say. Resolves to the note's path, or null. */
export async function saveCapture(text: string, asTask: boolean): Promise<string | null> {
  const cfg = useConfig.getState().config.capture;
  const lines = captureLines(text, asTask, new Date());
  if (lines.length === 0) return null;
  let path: string;
  if (cfg.destination === "daily") {
    path = (await ensureDailyNote()).path;
  } else {
    path = notePathOf(cfg.note);
    if (!useAppStore.getState().notes.some((n) => n.path === path)) {
      try {
        await backend.createFile(path, "");
        await useAppStore.getState().refreshTree();
      } catch (e) {
        if (!(isBackendError(e) && e.code === "AlreadyExists")) throw e;
      }
    }
  }
  await editNote(path, (doc) => insertCapture(doc, lines, cfg.heading));
  return path;
}
