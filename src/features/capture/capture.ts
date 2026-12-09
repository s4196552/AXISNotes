import { backend, isBackendError } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { captureLines, insertCapture } from "../../lib/capture";
import { ensureDailyNote } from "../commands/actions";
import { editNote } from "../files/editNote";

// Quick capture (T-318): one or more lines typed into the capture box become a list item
// in today's daily note or an inbox note, optionally under a heading. Plain Markdown.
// The text rules live in lib/capture.ts, shared with the mobile app (T-328).

export { captureLines, insertCapture };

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
