import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CalendarIcon } from "../icons/selectedIcons";
import { backend, isBackendError, type TaskRef } from "../../ipc";
import { useAppStore } from "../../app/store";
import { useConfig } from "../../app/config";
import { formatDate } from "../../lib/dates";
import { dailyNotePath, ensureDailyNote, openDailyNote } from "../commands/actions";
import { useUi } from "../commands/ui";
import { editNote } from "../files/editNote";
import { InlineText } from "../tasks/InlineText";
import { toggleTask } from "../tasks/toggleTask";
import { appendToNote, type ScheduleItem, selectSchedule } from "../dashboard/dashboardModel";
import { NoteIcon } from "../icons/fileIcons";
import {
  type Block,
  type CalendarMode,
  dateOf,
  dayOf,
  daysFor,
  editLine,
  fromMinutes,
  hourRange,
  layoutBlocks,
  rangeTitle,
  retimeLine,
  snap,
  step,
  untimedDue,
} from "./calendarModel";
import "./calendar.css";

// AXISCalendar (T-309): month, week and day views over the vault's daily notes. The day and
// week views are a time-block schedule: drag on an empty slot to add a block (a timed line
// in that day's daily note), drag a block to move it, drag its lower edge to resize it,
// and click it to open its line.

const MODE_KEY = "axisnotes:calendar-mode";
const HOUR_PX = 48;

const errorText = (e: unknown) => (isBackendError(e) ? e.message : String(e));
const setError = (message: string) => useAppStore.getState().setError(message);

function readMode(): CalendarMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === "month" || v === "week" || v === "day") return v;
  } catch {
    // The default.
  }
  return "week";
}

/** Today, moving on at midnight. */
function useToday(): string {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    const check = () => setToday(dayOf(new Date()));
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

/** Minutes after midnight now, every half minute. */
function useNowMinutes(): number {
  const read = () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  };
  const [now, setNow] = useState(read);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(read()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

interface DayData {
  items: ScheduleItem[];
  untimed: TaskRef[];
  /** The day's daily note, if it exists. */
  note: string | null;
}

/** Each day's timed items and untimed tasks, read again when a daily note or task changes. */
function useCalendarData(days: readonly string[]): Map<string, DayData> | null {
  const dailyCfg = useConfig((s) => s.config.dailyNotes);
  const paths = useMemo(
    () => days.map((d) => dailyNotePath(dateOf(d), dailyCfg)),
    [days, dailyCfg],
  );
  const version = useAppStore(
    (s) => `${s.structureVersion}:${paths.map((p) => s.contentVersions[p] ?? 0).join(",")}`,
  );
  const [data, setData] = useState<Map<string, DayData> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      backend.listTasks(),
      ...paths.map((p) =>
        backend.readFile(p).then(
          (f) => ({ path: p, content: f.content }),
          () => null,
        ),
      ),
    ]).then(
      ([tasks, ...notes]) => {
        if (cancelled) return;
        const out = new Map<string, DayData>();
        days.forEach((day, i) => {
          const daily = notes[i] ?? null;
          out.set(day, {
            items: selectSchedule({ tasks, today: day, folder: "", daily }),
            untimed: untimedDue(tasks, day),
            note: daily ? daily.path : null,
          });
        });
        setData(out);
      },
      (e: unknown) => !cancelled && setError(errorText(e)),
    );
    return () => {
      cancelled = true;
    };
    // `version` follows every change to these notes and to the vault's tasks.
  }, [days, paths, version]);
  return data;
}

/** Add a block to `day`'s daily note (made from the template if needed). */
async function addBlock(day: string, start: number, end: number, title: string) {
  try {
    const { path } = await ensureDailyNote(dateOf(day));
    await editNote(path, (text) =>
      appendToNote(text, `- ${fromMinutes(start)}-${fromMinutes(end)} ${title}`),
    );
  } catch (e) {
    setError(errorText(e));
  }
}

/** Give a block a new time, in the line it came from. */
async function retime(item: ScheduleItem, start: number, end: number) {
  try {
    const changed = await editNote(item.path, (text) =>
      editLine(text, item.line, (line) =>
        retimeLine(line, item.start, fromMinutes(start), fromMinutes(end)),
      ),
    );
    if (!changed) setError("That line changed in the meantime, so its time was left as it is.");
  } catch (e) {
    setError(errorText(e));
  }
}

const openItem = (item: ScheduleItem, newTab = false) =>
  useAppStore.getState().openFile(item.path, { line: item.line }, { newTab });

export function CalendarView() {
  const enabled = useConfig((s) => s.config.plugins.calendar.enabled);
  if (!enabled) {
    return (
      <div className="axcal-off empty">
        <CalendarIcon size={28} aria-hidden="true" />
        <p>AXISCalendar is turned off.</p>
        <button
          type="button"
          className="pill"
          onClick={() => useUi.getState().open({ kind: "settings", section: "plugins" })}
        >
          Open Settings → Plugins
        </button>
      </div>
    );
  }
  return <CalendarBody />;
}

function CalendarBody() {
  const today = useToday();
  const [mode, setModeState] = useState<CalendarMode>(readMode);
  const [anchor, setAnchor] = useState(today);
  const days = useMemo(() => daysFor(mode, anchor), [mode, anchor]);
  const data = useCalendarData(days);

  const setMode = (m: CalendarMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // Not remembered, that's all.
    }
  };
  const showDay = (day: string) => {
    setAnchor(day);
    setMode("day");
  };

  return (
    <div className="axcal-view" aria-label="Calendar">
      <header className="axcal-head">
        <div className="axcal-nav">
          <button type="button" onClick={() => setAnchor(today)}>
            Today
          </button>
          <button
            type="button"
            aria-label={`Previous ${mode}`}
            title={`Previous ${mode}`}
            onClick={() => setAnchor(step(mode, anchor, -1))}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label={`Next ${mode}`}
            title={`Next ${mode}`}
            onClick={() => setAnchor(step(mode, anchor, 1))}
          >
            <ChevronRight size={16} />
          </button>
          <CalendarIcon size={18} aria-hidden="true" />
          <h1 className="axcal-title">{rangeTitle(mode, anchor)}</h1>
        </div>
        <div className="axcal-modes" role="tablist" aria-label="Calendar view">
          {(["month", "week", "day"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
            >
              {m[0]!.toUpperCase() + m.slice(1)}
            </button>
          ))}
        </div>
      </header>
      {!data ? (
        <p className="muted axcal-loading">Loading…</p>
      ) : mode === "month" ? (
        <MonthView days={days} anchor={anchor} today={today} data={data} onDay={showDay} />
      ) : (
        <TimeGrid days={days} today={today} data={data} onDay={showDay} />
      )}
    </div>
  );
}

// ---- Month ----

function MonthView(props: {
  days: string[];
  anchor: string;
  today: string;
  data: Map<string, DayData>;
  onDay(day: string): void;
}) {
  const { days, anchor, today, data, onDay } = props;
  const month = dateOf(anchor).getMonth();
  return (
    <div className="axcal-month" role="grid" aria-label={rangeTitle("month", anchor)}>
      <div className="axcal-weekdays" role="row">
        {days.slice(0, 7).map((d) => (
          <div key={d} role="columnheader">
            {formatDate(dateOf(d), "ddd")}
          </div>
        ))}
      </div>
      <div className="axcal-month-grid">
        {days.map((day) => {
          const info = data.get(day);
          const entries: ({ key: string } & (
            { it: ScheduleItem; task?: undefined } | { it?: undefined; task: TaskRef }
          ))[] = [
            ...(info?.items ?? []).map((it) => ({ key: `${it.path}:${it.line}`, it })),
            ...(info?.untimed ?? []).map((t) => ({ key: `${t.path}:${t.line}`, task: t })),
          ];
          const shown = entries.slice(0, 3);
          const outside = dateOf(day).getMonth() !== month;
          return (
            <div
              key={day}
              role="gridcell"
              className={["axcal-cell", outside && "outside", day === today && "today"]
                .filter(Boolean)
                .join(" ")}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest("button")) return;
                void openDailyNote(dateOf(day));
              }}
            >
              <button
                type="button"
                className="axcal-cell-day"
                aria-label={formatDate(dateOf(day), "dddd, MMMM D")}
                title="Show this day"
                onClick={() => onDay(day)}
              >
                {dateOf(day).getDate()}
                {info?.note && <NoteIcon size={12} aria-label="Has a daily note" />}
              </button>
              <ul>
                {shown.map((e) =>
                  e.it ? (
                    <li key={e.key}>
                      <button
                        type="button"
                        className={e.it.task?.done ? "axcal-chip done" : "axcal-chip"}
                        title={`${e.it.start}${e.it.end ? `–${e.it.end}` : ""} ${e.it.rest}`}
                        onClick={() => openItem(e.it)}
                      >
                        <time>{e.it.start}</time> {e.it.rest || "(no title)"}
                      </button>
                    </li>
                  ) : (
                    <li key={e.key}>
                      <button
                        type="button"
                        className={e.task.done ? "axcal-chip task done" : "axcal-chip task"}
                        title={e.task.text}
                        onClick={() =>
                          useAppStore.getState().openFile(e.task.path, { line: e.task.line })
                        }
                      >
                        {e.task.done ? "☑" : "☐"} {e.task.text}
                      </button>
                    </li>
                  ),
                )}
              </ul>
              {entries.length > shown.length && (
                <button type="button" className="axcal-more" onClick={() => onDay(day)}>
                  +{entries.length - shown.length} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- Week and day: the time-block schedule ----

type Drag =
  | { kind: "new"; day: string; from: number; to: number }
  | {
      kind: "move" | "resize";
      day: string;
      block: Block;
      start: number;
      end: number;
      y0: number;
      moved: boolean;
    };

function TimeGrid(props: {
  days: string[];
  today: string;
  data: Map<string, DayData>;
  onDay(day: string): void;
}) {
  const { days, today, data, onDay } = props;
  const cfg = useConfig((s) => s.config.plugins.calendar);
  const now = useNowMinutes();
  const scroller = useRef<HTMLDivElement>(null);
  const blocksByDay = useMemo(
    () => new Map(days.map((d) => [d, layoutBlocks(data.get(d)?.items ?? [])])),
    [days, data],
  );
  const [fromHour, toHour] = hourRange([...blocksByDay.values()].flat(), cfg.dayStart, cfg.dayEnd);
  const top = (minutes: number) => ((minutes - fromHour * 60) / 60) * HOUR_PX;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<{ day: string; from: number; to: number } | null>(null);
  const snapStep = Math.max(5, cfg.snapMinutes || 15);

  // Start scrolled to an hour before now (or the first block) on first show.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = Math.max(0, top(Math.min(now, 23 * 60) - 60));
    // Only when the days shown change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const minutesAt = (e: { clientY: number }, column: HTMLElement) => {
    const rect = column.getBoundingClientRect();
    return fromHour * 60 + ((e.clientY - rect.top) / HOUR_PX) * 60;
  };
  const clampDay = (m: number) => Math.min(toHour * 60, Math.max(fromHour * 60, m));

  const downOnColumn = (e: ReactPointerEvent<HTMLDivElement>, day: string) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    setDraft(null);
    const at = clampDay(Math.floor(minutesAt(e, e.currentTarget) / snapStep) * snapStep);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ kind: "new", day, from: at, to: at + snapStep });
  };
  const downOnBlock = (
    e: ReactPointerEvent<HTMLElement>,
    day: string,
    block: Block,
    kind: "move" | "resize",
  ) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input")) return;
    e.stopPropagation();
    const column = (e.currentTarget as HTMLElement).closest<HTMLElement>(".axcal-column");
    column?.setPointerCapture?.(e.pointerId);
    setDrag({ kind, day, block, start: block.start, end: block.end, y0: e.clientY, moved: false });
  };

  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    if (drag.kind === "new") {
      const at = clampDay(snap(minutesAt(e, e.currentTarget), snapStep));
      setDrag({ ...drag, to: at });
      return;
    }
    const delta = ((e.clientY - drag.y0) / HOUR_PX) * 60;
    const moved = drag.moved || Math.abs(e.clientY - drag.y0) > 4;
    if (drag.kind === "move") {
      const length = drag.block.end - drag.block.start;
      const start = Math.min(
        24 * 60 - length,
        Math.max(0, snap(drag.block.start + delta, snapStep)),
      );
      setDrag({ ...drag, start, end: start + length, moved });
    } else {
      const end = Math.min(
        24 * 60,
        Math.max(drag.block.start + snapStep, snap(drag.block.end + delta, snapStep)),
      );
      setDrag({ ...drag, end, moved });
    }
  };

  const upDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setDrag(null);
    if (drag.kind === "new") {
      const from = Math.min(drag.from, drag.to);
      let to = Math.max(drag.from, drag.to);
      if (to - from < snapStep) to = from + Math.max(snapStep, 60);
      setDraft({ day: drag.day, from, to: Math.min(24 * 60 - 1, to) });
      return;
    }
    if (!drag.moved) {
      openItem(drag.block.item, e.ctrlKey || e.metaKey);
      return;
    }
    if (drag.start !== drag.block.start || drag.end !== drag.block.end)
      void retime(drag.block.item, drag.start, drag.end);
  };

  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);
  const anyUntimed = days.some((d) => (data.get(d)?.untimed.length ?? 0) > 0);

  return (
    <div className={`axcal-grid days-${days.length}`}>
      <div className="axcal-grid-head">
        <div className="axcal-gutter" />
        {days.map((day) => (
          <div key={day} className={day === today ? "axcal-day-head today" : "axcal-day-head"}>
            <button
              type="button"
              onClick={() => onDay(day)}
              title="Show this day"
              disabled={days.length === 1}
            >
              <span className="axcal-weekday">{formatDate(dateOf(day), "ddd")}</span>
              <span className="axcal-date">{dateOf(day).getDate()}</span>
            </button>
            <button
              type="button"
              className="axcal-open-note"
              title="Open this day's daily note"
              aria-label={`Open daily note for ${formatDate(dateOf(day), "MMMM D")}`}
              onClick={() => void openDailyNote(dateOf(day))}
            >
              <NoteIcon size={14} />
            </button>
          </div>
        ))}
      </div>
      {anyUntimed && (
        <div className="axcal-allday">
          <div className="axcal-gutter muted">Due</div>
          {days.map((day) => (
            <ul key={day}>
              {(data.get(day)?.untimed ?? []).map((t) => (
                <li key={`${t.path}:${t.line}`} className={t.done ? "done" : undefined}>
                  <input
                    type="checkbox"
                    checked={t.done}
                    aria-label={`Done: ${t.text}`}
                    onChange={() =>
                      void toggleTask(t, today).catch((e: unknown) => setError(errorText(e)))
                    }
                  />
                  <button
                    type="button"
                    onClick={() => useAppStore.getState().openFile(t.path, { line: t.line })}
                  >
                    <InlineText text={t.text} from={t.path} />
                  </button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      )}
      <div className="axcal-scroll" ref={scroller}>
        <div className="axcal-body" style={{ height: hours.length * HOUR_PX }}>
          <div className="axcal-gutter">
            {hours.map((h) => (
              <span key={h} style={{ top: (h - fromHour) * HOUR_PX }}>
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          {days.map((day) => {
            const blocks = blocksByDay.get(day) ?? [];
            return (
              <div
                key={day}
                className={day === today ? "axcal-column today" : "axcal-column"}
                data-day={day}
                aria-label={`${formatDate(dateOf(day), "dddd, MMMM D")}: drag to add a block`}
                style={{ backgroundSize: `100% ${HOUR_PX}px` }}
                onPointerDown={(e) => downOnColumn(e, day)}
                onPointerMove={moveDrag}
                onPointerUp={upDrag}
                onPointerCancel={() => setDrag(null)}
              >
                {blocks.map((b) => {
                  const live = drag && drag.kind !== "new" && drag.block === b ? drag : null;
                  const start = live ? live.start : b.start;
                  const end = live ? live.end : b.end;
                  const it = b.item;
                  return (
                    <div
                      key={`${it.path}:${it.line}`}
                      className={[
                        "axcal-block",
                        it.task && "task",
                        it.task?.done && "done",
                        live?.moved && "dragging",
                        (day < today || (day === today && end <= now)) && "past",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={{
                        top: top(start),
                        height: Math.max(18, ((end - start) / 60) * HOUR_PX - 2),
                        left: `calc(${(b.col / b.cols) * 100}% + 2px)`,
                        width: `calc(${100 / b.cols}% - 4px)`,
                      }}
                      title={`${fromMinutes(start)}–${fromMinutes(end)} ${it.rest}\n${it.path}, line ${it.line}\nDrag to move · drag the lower edge to resize · click to open`}
                      onPointerDown={(e) => downOnBlock(e, day, b, "move")}
                    >
                      <div className="axcal-block-time">
                        {it.task && (
                          <input
                            type="checkbox"
                            checked={it.task.done}
                            aria-label={`Done: ${it.rest}`}
                            onPointerDown={(e) => e.stopPropagation()}
                            onChange={() =>
                              void toggleTask(it.task!, today).catch((e: unknown) =>
                                setError(errorText(e)),
                              )
                            }
                          />
                        )}
                        {fromMinutes(start)}–{fromMinutes(end)}
                      </div>
                      <div className="axcal-block-title">
                        {it.rest ? (
                          <InlineText text={it.rest} from={it.path} />
                        ) : (
                          <span className="muted">(no title)</span>
                        )}
                      </div>
                      <div
                        className="axcal-block-resize"
                        aria-hidden="true"
                        onPointerDown={(e) => downOnBlock(e, day, b, "resize")}
                      />
                    </div>
                  );
                })}
                {drag?.kind === "new" && drag.day === day && (
                  <div
                    className="axcal-block draft"
                    style={{
                      top: top(Math.min(drag.from, drag.to)),
                      height: Math.max(18, (Math.abs(drag.to - drag.from) / 60) * HOUR_PX),
                    }}
                  >
                    <div className="axcal-block-time">
                      {fromMinutes(Math.min(drag.from, drag.to))}–
                      {fromMinutes(
                        Math.max(drag.from, drag.to, Math.min(drag.from, drag.to) + snapStep),
                      )}
                    </div>
                  </div>
                )}
                {draft?.day === day && (
                  <DraftBlock
                    top={top(draft.from)}
                    height={Math.max(44, ((draft.to - draft.from) / 60) * HOUR_PX)}
                    label={`${fromMinutes(draft.from)}–${fromMinutes(draft.to)}`}
                    onCancel={() => setDraft(null)}
                    onSave={(title) => {
                      setDraft(null);
                      void addBlock(day, draft.from, draft.to, title);
                    }}
                  />
                )}
                {day === today && now >= fromHour * 60 && now <= toHour * 60 && (
                  <div
                    className="axcal-now"
                    style={{ top: top(now) }}
                    aria-label={`Now, ${fromMinutes(now)}`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
      {days.length === 1 && (data.get(days[0]!)?.items.length ?? 0) === 0 && (
        <p className="axcal-hint muted">
          Drag on the schedule to add a time block. Blocks are saved in the daily note as lines like{" "}
          <code>- 09:00-10:30 Deep work</code>.
        </p>
      )}
    </div>
  );
}

/** The title box for a block just drawn: Enter adds it, Escape (or leaving it empty) doesn't. */
function DraftBlock(props: {
  top: number;
  height: number;
  label: string;
  onSave(title: string): void;
  onCancel(): void;
}) {
  const [title, setTitle] = useState("");
  // Enter, Escape and leaving the box each end it once.
  const ended = useRef(false);
  const end = (value: string) => {
    if (ended.current) return;
    ended.current = true;
    if (value) props.onSave(value);
    else props.onCancel();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    end(title.trim());
  };
  return (
    <form
      className="axcal-block draft editing"
      style={{ top: props.top, height: props.height }}
      onSubmit={submit}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="axcal-block-time">{props.label}</div>
      <input
        autoFocus
        aria-label="New block title"
        placeholder="What's this block for?"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            end("");
          }
        }}
        onBlur={() => end(title.trim())}
      />
    </form>
  );
}
