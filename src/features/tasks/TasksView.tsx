import { useEffect, useMemo, useState } from "react";
import { AlarmClock, CalendarClock, CalendarDays, ListChecks, Repeat, Rocket } from "lucide-react";
import { ViewHeader } from "../tabs/ViewHeader";
import { backend, isBackendError, type TaskRef } from "../../ipc";
import { useAppStore } from "../../app/store";
import { formatDate } from "../../lib/dates";
import { plainInline } from "../../lib/inlineMarkdown";
import { InlineText } from "./InlineText";
import { type Bucket, BUCKETS, bucketOf, matchesFilter, PRIORITY } from "./taskModel";
import { setTaskDateIn, toggleTask } from "./toggleTask";
import { taskMeta } from "../../lib/tasks";
import { TaskTimerButton } from "../time/TimerControls";
import "./tasks.css";
import { openOnClick } from "../../lib/openClick";

// Every task in the vault, grouped by due date. Checking a task edits its note.

const noteName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

export function TasksView() {
  const structureVersion = useAppStore((s) => s.structureVersion);
  const [tasks, setTasks] = useState<TaskRef[] | null>(null);
  const [query, setQuery] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const today = formatDate(new Date(), "YYYY-MM-DD");

  useEffect(() => {
    let cancelled = false;
    backend.listTasks().then(
      (t) => !cancelled && setTasks(t),
      (e: unknown) =>
        !cancelled && useAppStore.getState().setError(isBackendError(e) ? e.message : String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [structureVersion]);

  const groups = useMemo(() => {
    const out = new Map<Bucket, TaskRef[]>(BUCKETS.map((b) => [b.id, []]));
    for (const t of tasks ?? []) {
      if (query && !matchesFilter(t, query)) continue;
      const meta = taskMeta(t.raw);
      out.get(bucketOf({ ...t, scheduled: meta.scheduled, start: meta.start }, today))!.push(t);
    }
    return out;
  }, [tasks, query, today]);

  const open = [...groups.entries()]
    .filter(([b]) => b !== "done")
    .reduce((n, [, list]) => n + list.length, 0);

  async function run(task: TaskRef, work: () => Promise<void>) {
    setBusy(`${task.path}:${task.line}`);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  }
  const toggle = (task: TaskRef) => run(task, () => toggleTask(task, today));
  const setDue = (task: TaskRef, date: string) =>
    run(task, () => setTaskDateIn(task, "📅", date || null));

  return (
    <div className="tasks-view">
      <ViewHeader icon={ListChecks} title="Tasks">
        <input
          type="search"
          aria-label="Filter tasks"
          placeholder="Filter: text, tag:x, path:x"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            checked={showDone}
            onChange={(e) => setShowDone(e.target.checked)}
          />
          Show done
        </label>
        <span className="graph-count muted" aria-live="polite">
          {tasks ? `${open} open` : "Loading…"}
        </span>
      </ViewHeader>

      <div className="tasks-body">
        {tasks && tasks.length === 0 && (
          <p className="muted tasks-empty">
            No tasks yet. Write <code>- [ ] something</code> in any note; add{" "}
            <code>📅 2026-10-01</code> for a due date and <code>⏫</code> / <code>🔼</code> /{" "}
            <code>🔽</code> for priority, <code>⏳</code> / <code>🛫</code> for scheduled and start
            dates, <code>🔁 every week</code> to repeat it and <code>⏰ 2026-10-01 09:00</code> for
            a reminder.
          </p>
        )}
        {BUCKETS.filter((b) => b.id !== "done" || showDone).map(({ id, label }) => {
          const list = groups.get(id)!;
          if (list.length === 0) return null;
          return (
            <section key={id} className={`tasks-group tasks-${id}`} aria-label={label}>
              <h2>
                {label} <span className="muted">{list.length}</span>
              </h2>
              <ul>
                {list.map((t) => {
                  const key = `${t.path}:${t.line}`;
                  const meta = taskMeta(t.raw);
                  const name = plainInline(t.text);
                  return (
                    <li key={key} className={t.done ? "done" : undefined}>
                      <input
                        type="checkbox"
                        checked={t.done}
                        disabled={busy === key}
                        aria-label={`${t.done ? "Reopen" : "Complete"}: ${name}`}
                        onChange={() => void toggle(t)}
                      />
                      <span className="tasks-text">
                        {t.text ? (
                          <InlineText text={t.text} from={t.path} />
                        ) : (
                          <span className="muted">(empty)</span>
                        )}
                      </span>
                      {PRIORITY[t.priority] && (
                        <span
                          className={`tasks-priority p${t.priority}`}
                          title={PRIORITY[t.priority]!.label}
                          aria-label={PRIORITY[t.priority]!.label}
                        >
                          {PRIORITY[t.priority]!.mark}
                        </span>
                      )}
                      {meta.recurrence && (
                        <span className="tasks-chip" title={`Repeats ${meta.recurrence}`}>
                          <Repeat size={12} /> {meta.recurrence}
                        </span>
                      )}
                      {meta.reminder && !t.done && (
                        <span className="tasks-chip" title="Reminder">
                          <AlarmClock size={12} /> {meta.reminder}
                        </span>
                      )}
                      {meta.start && (
                        <span className="tasks-chip" title="Start date">
                          <Rocket size={12} /> {meta.start}
                        </span>
                      )}
                      {meta.scheduled && (
                        <span className="tasks-chip" title="Scheduled date">
                          <CalendarClock size={12} /> {meta.scheduled}
                        </span>
                      )}
                      {t.done ? (
                        t.due && (
                          <span className="tasks-due" title="Due date">
                            <CalendarDays size={12} /> {t.due}
                          </span>
                        )
                      ) : (
                        <label
                          className={`tasks-due${t.due ? "" : " tasks-due-empty"}`}
                          title={t.due ? "Due date" : "Set a due date"}
                        >
                          <CalendarDays size={12} />
                          <input
                            type="date"
                            aria-label={`Due date: ${name}`}
                            value={t.due ?? ""}
                            disabled={busy === key}
                            onChange={(e) => void setDue(t, e.target.value)}
                          />
                        </label>
                      )}
                      {!t.done && <TaskTimerButton path={t.path} task={t.text} />}
                      <button
                        className="tasks-source"
                        title={`${t.path}, line ${t.line}`}
                        {...openOnClick((newTab) =>
                          useAppStore.getState().openFile(t.path, { line: t.line }, { newTab }),
                        )}
                      >
                        {noteName(t.path)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
