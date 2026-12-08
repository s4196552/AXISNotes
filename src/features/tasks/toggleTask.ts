import { isBackendError, type TaskRef } from "../../ipc";
import { useAppStore } from "../../app/store";
import { completeTaskLines, setTaskDate } from "../../lib/tasks";
import { editNote } from "../files/editNote";

/**
 * Replace a task's line in its note with `edit(raw)`'s lines. The line must still be the one
 * indexed; if it changed, nothing is written and the index is refreshed. Errors go to the
 * status bar.
 */
async function editTaskLine(task: TaskRef, edit: (raw: string) => string[]): Promise<void> {
  try {
    const changed = await editNote(task.path, (text) => {
      const lines = text.split("\n");
      const current = lines[task.line - 1];
      if (current === undefined || current.replace(/\r$/, "") !== task.raw) return null;
      const cr = current.endsWith("\r") ? "\r" : "";
      lines.splice(task.line - 1, 1, ...edit(task.raw).map((l) => l + cr));
      return lines.join("\n");
    });
    if (!changed) {
      useAppStore.getState().notify("That task changed in its note; the list was refreshed.");
      useAppStore.getState().bumpIndex();
    }
  } catch (e) {
    useAppStore.getState().setError(isBackendError(e) ? e.message : String(e));
  }
}

/**
 * Tick a task off (or reopen it) in its note. Completing a recurring (🔁) task adds its next
 * occurrence on the line above, as Obsidian Tasks does.
 */
export function toggleTask(task: TaskRef, today: string): Promise<void> {
  return editTaskLine(task, (raw) => completeTaskLines(raw, !task.done, today));
}

/** Set or clear one of a task's dates (📅 due, ⏳ scheduled, 🛫 start). */
export function setTaskDateIn(
  task: TaskRef,
  marker: "📅" | "⏳" | "🛫",
  date: string | null,
): Promise<void> {
  return editTaskLine(task, (raw) => [setTaskDate(raw, marker, date)]);
}
