import type { Board, BoardItem, ButtonColor, ItemBase, Rect } from "./board";

// The controls a freeform can hold (T-359): small things to press, drag or pick, whose value
// is saved with the page. All are one kind of item, so moving, copying and settings are the
// same for each; `USES` says which fields a control has.

export const CONTROL_TYPES = [
  "switch",
  "slider",
  "progress",
  "choice",
  "rating",
  "counter",
  "date",
  "timer",
] as const;
export type ControlType = (typeof CONTROL_TYPES)[number];

export interface ControlItem extends ItemBase {
  kind: "control";
  control: ControlType;
  label: string;
  color: ButtonColor;
  /** On (1) or off (0), a number, stars, percent, or a timer's minutes. */
  value: number;
  /** The option picked, or the date as YYYY-MM-DD. */
  text: string;
  min: number;
  /** The most a slider goes to, or how many stars. */
  max: number;
  step: number;
  options: string[];
  /** A progress bar that counts ticked checkboxes instead of having a value. */
  auto: boolean;
}

type Field = "value" | "text" | "min" | "max" | "step" | "options" | "auto";

/** The fields each control has; the others aren't saved. */
const USES: Record<ControlType, readonly Field[]> = {
  switch: ["value"],
  slider: ["value", "min", "max", "step"],
  progress: ["value", "auto"],
  choice: ["text", "options"],
  rating: ["value", "max"],
  counter: ["value", "step"],
  date: ["text"],
  timer: ["value"],
};

const DEFAULTS = {
  value: 0,
  text: "",
  min: 0,
  max: 100,
  step: 1,
  options: [] as string[],
  auto: false,
};

/** What a new one starts with. */
const START: Record<ControlType, Partial<ControlItem>> = {
  switch: { label: "Switch" },
  slider: { label: "Slider", value: 50 },
  progress: { label: "Progress", auto: true },
  choice: { label: "Status", text: "To do", options: ["To do", "Doing", "Done"] },
  rating: { label: "Rating", max: 5, color: "yellow" },
  counter: { label: "Count" },
  date: { label: "Date" },
  timer: { label: "Timer", value: 25 },
};

export const MAX_STARS = 10;
export const MAX_MINUTES = 24 * 60;

export function newControl(
  control: ControlType,
  base: ItemBase,
  over: Partial<ControlItem> = {},
): ControlItem {
  return {
    ...base,
    ...DEFAULTS,
    label: "",
    color: "accent",
    ...START[control],
    ...over,
    kind: "control",
    control,
  };
}

const finite = (v: unknown, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Without the tail that adding decimal steps leaves (0.1 + 0.2). */
const tidy = (n: number) => Number(n.toFixed(6));

/** `value` as the control can show it: within its limits, on one of its steps. */
export function controlValue(i: ControlItem, value: number): number {
  switch (i.control) {
    case "switch":
      return value ? 1 : 0;
    case "slider": {
      const on = i.min + Math.round((value - i.min) / i.step) * i.step;
      return tidy(clamp(on, i.min, i.max));
    }
    case "progress":
      return clamp(Math.round(value), 0, 100);
    case "rating":
      return clamp(Math.round(value), 0, i.max);
    case "timer":
      return clamp(Math.round(value), 1, MAX_MINUTES);
    default:
      return tidy(value);
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A control from its saved form, with bad values defaulted; null when its type is unknown. */
export function parseControl(
  o: Record<string, unknown>,
  base: ItemBase,
  color: ButtonColor,
): ControlItem | null {
  const control = CONTROL_TYPES.find((t) => t === o.control);
  if (!control) return null;
  const min = finite(o.min, DEFAULTS.min);
  const max = finite(o.max, control === "rating" ? 5 : DEFAULTS.max);
  const step = Math.abs(finite(o.step, 1)) || 1;
  const text = typeof o.text === "string" ? o.text : "";
  const item: ControlItem = {
    ...base,
    kind: "control",
    control,
    label: typeof o.label === "string" ? o.label : "",
    color,
    value: finite(o.value, 0),
    text: control === "date" && !DATE.test(text) ? "" : text,
    min,
    max: control === "rating" ? clamp(Math.round(max), 1, MAX_STARS) : Math.max(min + step, max),
    step,
    options: Array.isArray(o.options)
      ? [...new Set(o.options.filter((x): x is string => typeof x === "string" && x !== ""))]
      : [],
    auto: o.auto === true,
  };
  for (const f of ["value", "text", "min", "max", "step", "options", "auto"] as const)
    if (!USES[control].includes(f)) Object.assign(item, { [f]: DEFAULTS[f] });
  return { ...item, value: USES[control].includes("value") ? controlValue(item, item.value) : 0 };
}

/** The fields of a control to save, in a fixed order. */
export function controlFields(i: ControlItem): Record<string, unknown> {
  return {
    control: i.control,
    label: i.label,
    color: i.color,
    ...Object.fromEntries(USES[i.control].map((f) => [f, i[f]])),
  };
}

// ---- Progress ----

const BOX = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/gm;

/** How many checkboxes and switches are ticked, of those that count for progress bar `bar`:
 *  the ones in the smallest section around it, or on the whole page. */
export function taskProgress(board: Board, bar: BoardItem): { done: number; total: number } {
  const inside = (c: number, r: number, x: Rect) =>
    c >= x.c0 && c <= x.c1 && r >= x.r0 && r <= x.r1;
  const around = board.items
    .filter((i) => i.kind === "section" && inside(bar.c, bar.r, rectOfItem(i)))
    .sort((a, b) => a.w * a.h - b.w * b.h)[0];
  const area = around && rectOfItem(around);
  let done = 0;
  let total = 0;
  const count = (text: string) => {
    for (const m of text.matchAll(BOX)) {
      total++;
      if (m[1] !== " ") done++;
    }
  };
  for (const [k, text] of Object.entries(board.cells)) {
    const [c, r] = k.split(",").map(Number) as [number, number];
    if (!area || inside(c, r, area)) count(text);
  }
  for (const i of board.items) {
    if (area && !inside(i.c, i.r, area)) continue;
    if (i.kind === "sticky") count(i.text);
    else if (i.kind === "table") i.cells.forEach((row) => row.forEach(count));
    else if (i.kind === "control" && i.control === "switch") {
      total++;
      done += i.value;
    }
  }
  return { done, total };
}

export const rectOfItem = (i: ItemBase): Rect => ({
  c0: i.c,
  r0: i.r,
  c1: i.c + i.w - 1,
  r1: i.r + i.h - 1,
});

const percent = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

/** How full a progress bar is, 0–100. */
export const progressOf = (board: Board, i: ControlItem) => {
  if (!i.auto) return i.value;
  const { done, total } = taskProgress(board, i);
  return percent(done, total);
};

/** What a control shows, in words: for copying as text and for other kinds of file. */
export function controlText(i: ControlItem, board: Board): string {
  const named = (value: string) => (i.label ? `${i.label}: ${value}` : value);
  switch (i.control) {
    case "switch":
      return `- [${i.value ? "x" : " "}] ${i.label}`.trimEnd();
    case "progress":
      return named(`${progressOf(board, i)}%`);
    case "choice":
    case "date":
      return named(i.text || "—");
    case "rating":
      return named("★".repeat(i.value) + "☆".repeat(i.max - i.value));
    case "timer":
      return named(`${i.value} min`);
    default:
      return named(String(i.value));
  }
}
