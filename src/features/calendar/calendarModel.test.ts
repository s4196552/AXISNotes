import { describe, expect, it } from "vitest";
import type { ScheduleItem } from "../dashboard/dashboardModel";
import {
  editLine,
  fromMinutes,
  hourRange,
  layoutBlocks,
  monthOf,
  rangeTitle,
  retimeLine,
  snap,
  step,
  toMinutes,
  weekOf,
} from "./calendarModel";

const item = (start: string, end?: string, line = 1): ScheduleItem => ({
  start,
  ...(end ? { end } : {}),
  rest: "x",
  path: "Daily/2026-12-07.md",
  line,
});

describe("AXISCalendar model", () => {
  it("converts times", () => {
    expect(toMinutes("09:30")).toBe(570);
    expect(fromMinutes(570)).toBe("09:30");
    expect(fromMinutes(24 * 60)).toBe("23:59");
    expect(fromMinutes(-5)).toBe("00:00");
    expect(snap(37, 15)).toBe(30);
    expect(snap(38, 15)).toBe(45);
  });

  it("finds the Monday-first week and the month's whole weeks", () => {
    // Sunday 6 December 2026 belongs to the week starting Monday 30 November.
    expect(weekOf("2026-12-06")).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    const month = monthOf("2026-12-15");
    expect(month[0]).toBe("2026-11-30");
    expect(month).toContain("2026-12-31");
    expect(month.length % 7).toBe(0);
  });

  it("steps by day, week and month", () => {
    expect(step("day", "2026-12-31", 1)).toBe("2027-01-01");
    expect(step("week", "2026-12-06", -1)).toBe("2026-11-29");
    expect(step("month", "2027-01-31", 1)).toBe("2027-02-01");
    expect(step("month", "2026-01-15", -1)).toBe("2025-12-01");
  });

  it("titles each range", () => {
    expect(rangeTitle("month", "2026-12-06")).toBe("December 2026");
    expect(rangeTitle("day", "2026-12-06")).toBe("Sunday, December 6, 2026");
    expect(rangeTitle("week", "2026-12-09")).toBe("December 7 – 13, 2026");
    expect(rangeTitle("week", "2026-12-02")).toBe("Nov 30 – Dec 6, 2026");
    expect(rangeTitle("week", "2026-12-30")).toBe("Dec 28, 2026 – Jan 3, 2027");
  });

  it("puts overlapping blocks side by side", () => {
    const blocks = layoutBlocks([
      item("09:00", "10:00", 1),
      item("09:30", "11:00", 2),
      item("10:00", "10:30", 3),
      item("12:00", undefined, 4),
    ]);
    const by = (line: number) => blocks.find((b) => b.item.line === line)!;
    expect([by(1).col, by(2).col, by(3).col]).toEqual([0, 1, 0]);
    expect(by(1).cols).toBe(2);
    expect(by(3).cols).toBe(2);
    // Alone, and 30 minutes long without an end time.
    expect(by(4)).toMatchObject({ col: 0, cols: 1, start: 720, end: 750 });
  });

  it("widens the hours to fit every block", () => {
    expect(hourRange([], 7, 22)).toEqual([7, 22]);
    expect(
      hourRange(
        [
          { start: 330, end: 400 },
          { start: 1380, end: 1440 },
        ],
        7,
        22,
      ),
    ).toEqual([5, 24]);
  });

  it("changes a line's time and keeps the rest", () => {
    expect(retimeLine("- 09:00 Standup", "09:00", "09:30", "10:00")).toBe("- 09:30-10:00 Standup");
    expect(retimeLine("  - [ ] 2pm-3pm Call #work 📅 2026-12-07", "14:00", "15:00", "16:30")).toBe(
      "  - [ ] 15:00-16:30 Call #work 📅 2026-12-07",
    );
    expect(retimeLine("10:00 Plain line", "10:00", "11:00", "11:15")).toBe(
      "11:00-11:15 Plain line",
    );
    expect(retimeLine("1. 08:00, Run", "08:00", "07:00", "07:45")).toBe("1. 07:00-07:45 Run");
  });

  it("refuses a line that changed", () => {
    expect(retimeLine("- 09:15 Standup", "09:00", "10:00", "10:30")).toBeNull();
    expect(retimeLine("- Standup", "09:00", "10:00", "10:30")).toBeNull();
  });

  it("edits one line and keeps line endings", () => {
    expect(editLine("a\r\nb\r\nc", 2, (l) => l.toUpperCase())).toBe("a\r\nB\r\nc");
    expect(editLine("a\nb", 5, (l) => l)).toBeNull();
    expect(editLine("a\nb", 1, () => null)).toBeNull();
  });
});
