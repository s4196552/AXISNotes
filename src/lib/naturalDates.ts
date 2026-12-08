// Dates written the way people say them, for the `@@` menu (T-318): "today", "tomorrow",
// "friday", "next friday", "in 3 days", "2 weeks ago", "next month", "dec 25", "25 december
// 2027", "end of month". Everything is local calendar days; times are ignored.

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** A weekday or month name, or its first three letters or more ("thu", "thurs", "sept"). */
function nameIndex(names: string[], word: string): number {
  if (word.length < 3) return -1;
  return names.findIndex((n) => n.startsWith(word));
}

const UNIT: Record<string, "d" | "w" | "m" | "y"> = {
  day: "d",
  days: "d",
  week: "w",
  weeks: "w",
  month: "m",
  months: "m",
  year: "y",
  years: "y",
};

function shift(from: Date, n: number, unit: "d" | "w" | "m" | "y"): Date {
  const y = from.getFullYear();
  const m = from.getMonth();
  const d = from.getDate();
  if (unit === "d") return new Date(y, m, d + n);
  if (unit === "w") return new Date(y, m, d + 7 * n);
  const months = unit === "m" ? n : 12 * n;
  // Clamp to the month's last day (Jan 31 + 1 month = Feb 28/29).
  const last = new Date(y, m + months + 1, 0).getDate();
  return new Date(y, m + months, Math.min(d, last));
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const count = (w: string) => (/^\d{1,3}$/.test(w) ? Number(w) : (NUMBER_WORDS[w] ?? NaN));

/** The date `text` names relative to `now`, or null when it isn't one we understand. */
export function naturalDate(text: string, now: Date): Date | null {
  const words = text.toLowerCase().replace(/[,.]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const phrase = words.join(" ");

  const fixed: Record<string, number> = { today: 0, tod: 0, tomorrow: 1, tmr: 1, yesterday: -1 };
  if (phrase in fixed) return shift(today, fixed[phrase]!, "d");
  if (phrase === "next week") return shift(today, 1, "w");
  if (phrase === "next month") return shift(today, 1, "m");
  if (phrase === "next year") return shift(today, 1, "y");
  if (phrase === "end of month" || phrase === "end of the month")
    return new Date(today.getFullYear(), today.getMonth() + 1, 0);
  if (phrase === "end of year" || phrase === "end of the year")
    return new Date(today.getFullYear(), 11, 31);

  // in 3 days, in a week, 2 weeks ago
  if (words[0] === "in" && words.length === 3) {
    const n = count(words[1]!);
    const unit = UNIT[words[2]!];
    if (unit && n > 0) return shift(today, n, unit);
  }
  if (words.length === 3 && words[2] === "ago") {
    const n = count(words[0]!);
    const unit = UNIT[words[1]!];
    if (unit && n > 0) return shift(today, -n, unit);
  }

  // friday / this friday (the coming one, today included for "this"), next friday,
  // last friday
  if (words.length <= 2) {
    const [lead, name] = words.length === 2 ? words : ["", words[0]!];
    const day = nameIndex(WEEKDAYS, name!);
    if (day >= 0 && ["", "this", "next", "last", "on"].includes(lead!)) {
      const ahead = (day - today.getDay() + 7) % 7;
      if (lead === "last") return shift(today, -((today.getDay() - day + 7) % 7 || 7), "d");
      if (lead === "this") return shift(today, ahead, "d");
      return shift(today, ahead || 7, "d");
    }
  }

  // dec 25, december 25 2027, 25 dec, 25th of december
  const rest = words.filter((w) => w !== "of" && w !== "the");
  if (rest.length === 2 || rest.length === 3) {
    const [a, b, year] = rest;
    let month = nameIndex(MONTHS, a!);
    let dayWord = b!;
    if (month < 0) {
      month = nameIndex(MONTHS, b!);
      dayWord = a!;
    }
    const day = Number(/^(\d{1,2})(st|nd|rd|th)?$/.exec(dayWord)?.[1] ?? NaN);
    if (month >= 0 && day >= 1 && day <= 31) {
      const y = year === undefined ? today.getFullYear() : Number(year);
      if (!/^\d{4}$/.test(String(y))) return null;
      let date = new Date(y, month, day);
      if (date.getMonth() !== month) return null; // e.g. feb 30
      // Without a year, a day already past this year means next year's.
      if (year === undefined && date < today) date = new Date(y + 1, month, day);
      return date;
    }
  }
  return null;
}
