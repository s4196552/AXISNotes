import type { TaskRef } from "../../ipc";
import { formatDate } from "../../lib/dates";
import { addDays, parseLeadingTime, type ScheduleItem } from "../dashboard/dashboardModel";
import { monthGrid } from "../daily/monthGrid";

// AXISCalendar's model (T-309). The calendar keeps no data of its own: a time block is a
// line in that day's daily note that starts with a time (`- 09:00-10:30 Deep work`), as
// the dashboard's Day schedule reads them, plus tasks due that day that start with a time.
// Moving or resizing a block rewrites the time at the start of its line.

export type CalendarMode = "month" | "week" | "day";

export const dayOf = (date: Date) => formatDate(date, "YYYY-MM-DD");
export const dateOf = (day: string) => new Date(`${day}T00:00:00`);

/** `HH:MM` as minutes after midnight. */
export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/** Minutes after midnight as `HH:MM` (23:59 at most: a note's time can't say 24:00). */
export function fromMinutes(minutes: number): string {
  const m = Math.min(23 * 60 + 59, Math.max(0, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Round to the nearest `step` minutes. */
export const snap = (minutes: number, step: number) =>
  Math.round(minutes / Math.max(1, step)) * Math.max(1, step);

/** A block with no end time shows as this long. */
export const DEFAULT_LENGTH = 30;

/** The Monday-to-Sunday week holding `day`. */
export function weekOf(day: string): string[] {
  const offset = (dateOf(day).getDay() + 6) % 7;
  const monday = addDays(day, -offset);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** The days a month view shows for the month holding `day` (whole weeks, Monday first). */
export function monthOf(day: string): string[] {
  const d = dateOf(day);
  return monthGrid(d.getFullYear(), d.getMonth()).map(dayOf);
}

export function daysFor(mode: CalendarMode, day: string): string[] {
  if (mode === "month") return monthOf(day);
  if (mode === "week") return weekOf(day);
  return [day];
}

/** Where "previous" and "next" go from `day`. */
export function step(mode: CalendarMode, day: string, by: 1 | -1): string {
  if (mode === "day") return addDays(day, by);
  if (mode === "week") return addDays(day, 7 * by);
  const d = dateOf(day);
  // The 1st, so 31 January + 1 month isn't 3 March.
  return dayOf(new Date(d.getFullYear(), d.getMonth() + by, 1));
}

/** The heading for what's shown. */
export function rangeTitle(mode: CalendarMode, day: string): string {
  if (mode === "month") return formatDate(dateOf(day), "MMMM YYYY");
  if (mode === "day") return formatDate(dateOf(day), "dddd, MMMM D, YYYY");
  const week = weekOf(day);
  const first = dateOf(week[0]!);
  const last = dateOf(week[6]!);
  if (first.getMonth() === last.getMonth())
    return `${formatDate(first, "MMMM D")} – ${formatDate(last, "D, YYYY")}`;
  if (first.getFullYear() === last.getFullYear())
    return `${formatDate(first, "MMM D")} – ${formatDate(last, "MMM D, YYYY")}`;
  return `${formatDate(first, "MMM D, YYYY")} – ${formatDate(last, "MMM D, YYYY")}`;
}

/** A block on the time grid. */
export interface Block {
  item: ScheduleItem;
  start: number;
  end: number;
  /** Its column among the blocks it overlaps, and how many columns they need. */
  col: number;
  cols: number;
}

/**
 * Place a day's timed items on the grid: each runs from its start to its end (or for
 * `DEFAULT_LENGTH`); blocks that overlap share the width, side by side.
 */
export function layoutBlocks(items: readonly ScheduleItem[]): Block[] {
  const blocks: Block[] = items
    .map((item) => {
      const start = toMinutes(item.start);
      const end = item.end ? toMinutes(item.end) : start + DEFAULT_LENGTH;
      return { item, start, end: Math.max(end, start + 10), col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let group: Block[] = [];
  let groupEnd = -1;
  const close = () => {
    const cols = Math.max(1, ...group.map((b) => b.col + 1));
    for (const b of group) b.cols = cols;
    group = [];
  };
  for (const b of blocks) {
    if (b.start >= groupEnd && group.length) close();
    // The first column whose last block has ended.
    const taken = new Set(group.filter((g) => g.end > b.start).map((g) => g.col));
    let col = 0;
    while (taken.has(col)) col++;
    b.col = col;
    group.push(b);
    groupEnd = Math.max(groupEnd, b.end);
  }
  if (group.length) close();
  return blocks;
}

/** The hours the grid shows: the settings', widened to fit every block. */
export function hourRange(
  blocks: readonly Pick<Block, "start" | "end">[],
  dayStart: number,
  dayEnd: number,
): [number, number] {
  let from = Math.min(23, Math.max(0, Math.floor(dayStart)));
  let to = Math.max(from + 1, Math.min(24, Math.ceil(dayEnd)));
  for (const b of blocks) {
    from = Math.min(from, Math.floor(b.start / 60));
    to = Math.max(to, Math.min(24, Math.ceil(b.end / 60)));
  }
  return [from, to];
}

/** A list item's mark (and a task's checkbox), or just the indent of a plain line. */
const PREFIX = /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;

/**
 * `line` with its leading time changed to `start`–`end`, or null when the line no longer
 * starts with the time it had (`was`), so a stale edit never changes the wrong line.
 * Everything after the time (title, task dates, tags) is kept.
 */
export function retimeLine(line: string, was: string, start: string, end: string): string | null {
  const prefix = PREFIX.exec(line)?.[0] ?? "";
  const time = parseLeadingTime(line.slice(prefix.length));
  if (!time || time.start !== was) return null;
  return `${prefix}${start}-${end}${time.rest ? ` ${time.rest}` : ""}`;
}

/** `text` with line `no` (1-based) passed through `change`; null when it can't be. */
export function editLine(
  text: string,
  no: number,
  change: (line: string) => string | null,
): string | null {
  const lines = text.split("\n");
  const raw = lines[no - 1];
  if (raw === undefined) return null;
  const cr = raw.endsWith("\r");
  const next = change(cr ? raw.slice(0, -1) : raw);
  if (next === null) return null;
  lines[no - 1] = cr ? `${next}\r` : next;
  return lines.join("\n");
}

/** Tasks due on `day` that have no time (shown above the grid, or in the month cell). */
export function untimedDue(tasks: readonly TaskRef[], day: string): TaskRef[] {
  return tasks.filter((t) => t.due === day && !parseLeadingTime(t.text));
}
