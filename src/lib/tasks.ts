// Markdown tasks in the Obsidian Tasks emoji format. Mirrors src-tauri/src/index/tasks.rs
// (the in-memory backend uses this for tests and browser dev).

export interface ParsedTask {
  /** 1-based line in the file. */
  line: number;
  raw: string;
  text: string;
  done: boolean;
  /** `YYYY-MM-DD`. */
  due: string | null;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority: number;
}

const TASK_RE = /^\s*(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\](?:[ \t]|$)(.*)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MARKERS = new Set(["✅", "➕", "🛫", "⏳"]);
const DUE_MARKERS = new Set(["📅", "🗓️", "🗓"]);
const TIME_RE = /^\d{1,2}:\d{2}$/;
/** Words of a recurrence rule after 🔁 (`every 2 weeks on monday, friday when done`). */
const RULE_WORD =
  /^(every|other|on|the|and|when|done|days?|weeks?|months?|years?|weekdays?|weekends?|(mon|tues|wednes|thurs|fri|satur|sun)days?|\d+),?$/i;

export function parseTaskLine(line: string, lineNo: number): ParsedTask | null {
  const m = TASK_RE.exec(line);
  if (!m) return null;
  const tokens = m[2]!.split(/\s+/).filter(Boolean);
  let due: string | null = null;
  let priority = 0;
  const words: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const next = tokens[i + 1];
    if (DUE_MARKERS.has(tok) && next && DATE_RE.test(next)) {
      due = next;
      i++;
    } else if (DATE_MARKERS.has(tok) && next && DATE_RE.test(next)) {
      i++;
    } else if (tok === "🔁" && next && RULE_WORD.test(next)) {
      while (tokens[i + 1] && RULE_WORD.test(tokens[i + 1]!)) i++;
    } else if (tok === "⏰" && next && DATE_RE.test(next)) {
      i++;
      if (TIME_RE.test(tokens[i + 1] ?? "")) i++;
    } else if (tok === "🔺" || tok === "⏫") {
      priority = 3;
    } else if (tok === "🔼") {
      priority = 2;
    } else if (tok === "🔽" || tok === "⏬") {
      priority = Math.max(priority, 1);
    } else if (tok.startsWith("due:") && DATE_RE.test(tok.slice(4))) {
      due = tok.slice(4);
    } else {
      words.push(tok);
    }
  }
  const last = words.at(-1);
  if (last && last.length > 1 && last.startsWith("^")) words.pop();
  return { line: lineNo, raw: line, text: words.join(" "), done: m[1] !== " ", due, priority };
}

/** Tasks in a Markdown document, skipping frontmatter and fenced code. */
export function findTasks(text: string): ParsedTask[] {
  const out: ParsedTask[] = [];
  let fence: string | null = null;
  const lines = text.split("\n").map((l) => l.replace(/\r$/, ""));
  let start = 0;
  if (lines[0]?.trimEnd() === "---") {
    const close = lines.findIndex(
      (l, i) => i > 0 && (l.trimEnd() === "---" || l.trimEnd() === "..."),
    );
    if (close > 0) start = close + 1;
  }
  lines.forEach((line, i) => {
    if (i < start) return;
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1]!;
      else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
      return;
    }
    if (fence) return;
    const t = parseTaskLine(line, i + 1);
    if (t) out.push(t);
  });
  return out;
}

/**
 * The line with its checkbox set to `done`. Completing a task stamps `✅ <today>` (the
 * Obsidian Tasks convention); reopening removes the stamp.
 */
export function setTaskDone(line: string, done: boolean, today: string): string {
  const m = /^(\s*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\].*)$/.exec(line);
  if (!m) return line;
  let rest = m[3]!.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/, "");
  if (done) {
    // Keep a trailing ^block-id last.
    const id = /(\s\^[\w-]+)\s*$/.exec(rest);
    rest = id
      ? `${rest.slice(0, id.index)} ✅ ${today}${id[1]}`
      : `${rest.replace(/\s+$/, "")} ✅ ${today}`;
  }
  return m[1] + (done ? "x" : " ") + rest;
}

/** Sort like the Rust index: open first, then due (undated last), priority, path, line. */
export function compareTasks(
  a: ParsedTask & { path: string },
  b: ParsedTask & { path: string },
): number {
  return (
    Number(a.done) - Number(b.done) ||
    Number(a.due === null) - Number(b.due === null) ||
    (a.due ?? "").localeCompare(b.due ?? "") ||
    b.priority - a.priority ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
    a.line - b.line
  );
}

// ---- Start / scheduled dates, recurrence and reminders (T-317) ----

export interface TaskMeta {
  /** 🛫 `YYYY-MM-DD`: the task can't be started before this. */
  start: string | null;
  /** ⏳ `YYYY-MM-DD`: the day you plan to work on it. */
  scheduled: string | null;
  /** The 🔁 rule as written, e.g. `every week on monday`. */
  recurrence: string | null;
  /** ⏰ `YYYY-MM-DD HH:mm` (time optional, 09:00 when left out). */
  reminder: string | null;
}

/** The checkbox line's metadata that `parseTaskLine` doesn't keep. */
export function taskMeta(raw: string): TaskMeta {
  const meta: TaskMeta = { start: null, scheduled: null, recurrence: null, reminder: null };
  const tokens = raw.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const next = tokens[i + 1] ?? "";
    if (tok === "🛫" && DATE_RE.test(next)) meta.start = next;
    else if (tok === "⏳" && DATE_RE.test(next)) meta.scheduled = next;
    else if (tok === "⏰" && DATE_RE.test(next)) {
      const time = tokens[i + 2] ?? "";
      meta.reminder = `${next} ${TIME_RE.test(time) ? time.padStart(5, "0") : "09:00"}`;
    } else if (tok === "🔁" && RULE_WORD.test(next)) {
      const words: string[] = [];
      while (tokens[i + 1] && RULE_WORD.test(tokens[i + 1]!)) words.push(tokens[++i]!);
      meta.recurrence = words.join(" ");
    }
  }
  return meta;
}

export interface Recurrence {
  interval: number;
  unit: "day" | "week" | "month" | "year";
  /** For weekly rules on named days: 0 = Sunday … 6 = Saturday. */
  weekdays: number[];
  /** `when done`: count from the day it was completed, not from its date. */
  whenDone: boolean;
}

const DAY_NAMES = ["sun", "mon", "tues", "wednes", "thurs", "fri", "satur"];
const dayIndex = (w: string) => DAY_NAMES.findIndex((d) => w === `${d}day` || w === `${d}days`);
const UNITS: Record<string, Recurrence["unit"]> = {
  day: "day",
  days: "day",
  week: "week",
  weeks: "week",
  month: "month",
  months: "month",
  year: "year",
  years: "year",
};

/** Read an Obsidian Tasks rule (`every 2 weeks`, `every weekday`, `every monday, friday`). */
export function parseRecurrence(rule: string): Recurrence | null {
  const words = rule.toLowerCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  if (words.shift() !== "every") return null;
  let whenDone = false;
  if (words.at(-2) === "when" && words.at(-1) === "done") {
    whenDone = true;
    words.splice(-2);
  }
  let interval = 1;
  if (words[0] === "other") {
    interval = 2;
    words.shift();
  } else if (/^\d+$/.test(words[0] ?? "")) {
    interval = Number(words.shift());
  }
  if (interval < 1 || interval > 999) return null;
  const first = words[0];
  if (first === undefined) return null;
  const named = (list: string[]) => {
    const days = list.filter((w) => w !== "and" && w !== "on").map(dayIndex);
    return days.length > 0 && days.every((d) => d >= 0) ? [...new Set(days)].sort() : null;
  };
  if ((first === "weekday" || first === "weekdays") && words.length === 1)
    return { interval, unit: "week", weekdays: [1, 2, 3, 4, 5], whenDone };
  if ((first === "weekend" || first === "weekends") && words.length === 1)
    return { interval, unit: "week", weekdays: [0, 6], whenDone };
  const unit = UNITS[first];
  if (unit) {
    if (words.length === 1) return { interval, unit, weekdays: [], whenDone };
    const days = unit === "week" && words[1] === "on" ? named(words.slice(2)) : null;
    return days ? { interval, unit, weekdays: days, whenDone } : null;
  }
  const days = named(words);
  return days ? { interval, unit: "week", weekdays: days, whenDone } : null;
}

// Dates as UTC days, so daylight-saving changes never shift them.
const toDay = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
export const addDaysTo = (date: string, days: number) => fromDay(toDay(date) + days * DAY_MS);

function addMonths(date: string, months: number): string {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7) - 1 + months;
  const d = +date.slice(8, 10);
  // Clamp to the month's last day (Jan 31 + 1 month = Feb 28/29).
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fromDay(Date.UTC(y, m, Math.min(d, last)));
}

/** The first date after `from` that the rule gives. */
export function nextDate(from: string, rule: Recurrence): string {
  const { interval, unit, weekdays } = rule;
  if (unit === "day") return addDaysTo(from, interval);
  if (unit === "month") return addMonths(from, interval);
  if (unit === "year") return addMonths(from, 12 * interval);
  if (weekdays.length === 0) return addDaysTo(from, 7 * interval);
  const start = toDay(from);
  const weekOf = (ms: number) => (ms - new Date(ms).getUTCDay() * DAY_MS) / (7 * DAY_MS);
  for (let n = 1; n <= 7 * interval + 7; n++) {
    const ms = start + n * DAY_MS;
    const weeks = Math.round(weekOf(ms) - weekOf(start));
    if (weekdays.includes(new Date(ms).getUTCDay()) && weeks % interval === 0) return fromDay(ms);
  }
  return addDaysTo(from, 7 * interval);
}

/**
 * The next copy of a recurring task, as Obsidian Tasks writes it: unticked, its dates moved
 * on by the rule (counted from the due, else scheduled, else start date; or from `today` for
 * `when done`), no ✅ date and no block id. Null when the line has no rule we understand.
 */
export function nextOccurrence(line: string, today: string): string | null {
  const meta = taskMeta(line);
  const rule = meta.recurrence ? parseRecurrence(meta.recurrence) : null;
  if (!rule) return null;
  const due = parseTaskLine(line, 1)?.due ?? null;
  const ref = due ?? meta.scheduled ?? meta.start;
  const base = rule.whenDone || !ref ? today : ref;
  const delta = ref ? (toDay(nextDate(base, rule)) - toDay(ref)) / DAY_MS : 0;
  const m = /^(\s*(?:[-*+]|\d+[.)])[ \t]+\[)[ xX](\].*)$/.exec(line);
  if (!m) return null;
  const rest = m[2]!
    .replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/, "")
    .replace(/\s\^[\w-]+\s*$/, "")
    .replace(
      /(📅|🗓️|🗓|⏳|🛫|⏰)(\s+)(\d{4}-\d{2}-\d{2})/gu,
      (_, mark: string, sp: string, d: string) => `${mark}${sp}${addDaysTo(d, delta)}`,
    )
    .replace(/(➕\s+)\d{4}-\d{2}-\d{2}/u, `$1${today}`)
    .replace(/\s+$/, "");
  return `${m[1]} ${rest}`;
}

/**
 * The lines that replace a task when it is ticked or unticked. Completing a recurring task
 * puts its next occurrence on a new line above it (the Obsidian Tasks default).
 */
export function completeTaskLines(line: string, done: boolean, today: string): string[] {
  const updated = setTaskDone(line, done, today);
  const next = done ? nextOccurrence(line, today) : null;
  return next ? [next, updated] : [updated];
}

/** Set (or with `null`, remove) a task's date for one marker, e.g. `📅` or `⏳`. */
export function setTaskDate(line: string, marker: "📅" | "⏳" | "🛫", date: string | null): string {
  const markers = marker === "📅" ? "📅|🗓️|🗓" : marker;
  let out = line.replace(new RegExp(`\\s*(?:${markers})\\s*\\d{4}-\\d{2}-\\d{2}`, "u"), "");
  if (marker === "📅") out = out.replace(/\s*due:\d{4}-\d{2}-\d{2}/, "");
  if (!date) return out;
  const id = /(\s\^[\w-]+)\s*$/.exec(out);
  return id
    ? `${out.slice(0, id.index)} ${marker} ${date}${id[1]}`
    : `${out.replace(/\s+$/, "")} ${marker} ${date}`;
}
