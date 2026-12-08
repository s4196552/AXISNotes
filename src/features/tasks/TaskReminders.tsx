import { useEffect, useState } from "react";
import { AlarmClock, X } from "lucide-react";
import { backend, type TaskRef } from "../../ipc";
import { useAppStore } from "../../app/store";
import { taskMeta } from "../../lib/tasks";
import { plainInline } from "../../lib/inlineMarkdown";
import "./tasks.css";

// Task reminders (T-317): an open task with `⏰ 2026-12-08 09:00` shows a card at that time
// while the app is open. No polling: one timer waits for the next reminder and is reset
// whenever the vault's tasks change. A reminder missed by up to an hour (the app was
// starting) still shows once.

const MISSED_MS = 60 * 60 * 1000;
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
/** Reminders already shown this session. */
const shown = new Set<string>();

interface Due {
  key: string;
  task: TaskRef;
  at: number;
}

function reminderTime(reminder: string): number {
  const [date, time] = reminder.split(" ");
  return new Date(`${date}T${time}:00`).getTime();
}

function reminders(tasks: TaskRef[]): Due[] {
  const out: Due[] = [];
  for (const task of tasks) {
    if (task.done) continue;
    const reminder = taskMeta(task.raw).reminder;
    if (!reminder) continue;
    const at = reminderTime(reminder);
    if (!Number.isNaN(at)) out.push({ key: `${task.path}|${task.raw}`, task, at });
  }
  return out;
}

export function TaskReminders() {
  const structureVersion = useAppStore((s) => s.structureVersion);
  const vault = useAppStore((s) => s.vault);
  const [cards, setCards] = useState<Due[]>([]);

  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Show what is due now, then wait for the next reminder.
    const check = (tasks: TaskRef[]) => {
      if (cancelled) return;
      const now = Date.now();
      const all = reminders(tasks).filter((r) => !shown.has(r.key));
      const due = all.filter((r) => r.at <= now && r.at > now - MISSED_MS);
      if (due.length > 0) {
        for (const r of due) shown.add(r.key);
        setCards((c) => [...c, ...due]);
      }
      const next = Math.min(...all.filter((r) => r.at > now).map((r) => r.at));
      if (Number.isFinite(next))
        timer = setTimeout(() => check(tasks), Math.min(next - now + 50, MAX_WAIT_MS));
    };
    backend.listTasks().then(
      check,
      () => {}, // the tasks view reports index errors; reminders wait for the next change
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [vault, structureVersion]);

  if (cards.length === 0) return null;
  const dismiss = (key: string) => setCards((c) => c.filter((r) => r.key !== key));
  return (
    <div className="task-reminders" role="region" aria-label="Reminders">
      {cards.map(({ key, task }) => (
        <div key={key} className="task-reminder" role="alert">
          <AlarmClock size={16} aria-hidden />
          <button
            className="task-reminder-text"
            title={`${task.path}, line ${task.line}`}
            onClick={() => {
              dismiss(key);
              void useAppStore.getState().openFile(task.path, { line: task.line });
            }}
          >
            {plainInline(task.text) || task.path}
          </button>
          <button
            className="icon-button"
            aria-label={`Dismiss reminder: ${plainInline(task.text)}`}
            onClick={() => dismiss(key)}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
