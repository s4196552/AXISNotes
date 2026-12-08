// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  completeTaskLines,
  nextDate,
  nextOccurrence,
  parseRecurrence,
  parseTaskLine,
  setTaskDate,
  taskMeta,
} from "./tasks";

describe("task start/scheduled dates, recurrence and reminders", () => {
  it("reads the metadata and keeps it out of the task text", () => {
    const line =
      "- [ ] Water plants 🔁 every 2 weeks on monday, friday ⏰ 2026-12-08 9:30 ⏳ 2026-12-07 🛫 2026-12-01 #home";
    expect(taskMeta(line)).toEqual({
      start: "2026-12-01",
      scheduled: "2026-12-07",
      recurrence: "every 2 weeks on monday, friday",
      reminder: "2026-12-08 09:30",
    });
    expect(parseTaskLine(line, 1)!.text).toBe("Water plants #home");
    expect(taskMeta("- [ ] x ⏰ 2026-12-08").reminder).toBe("2026-12-08 09:00");
    expect(parseTaskLine("- [ ] Gym 🔁 every weekday Bring towel", 1)!.text).toBe(
      "Gym Bring towel",
    );
  });

  it("parses Obsidian Tasks rules", () => {
    expect(parseRecurrence("every day")).toMatchObject({ interval: 1, unit: "day" });
    expect(parseRecurrence("every 3 months when done")).toMatchObject({
      interval: 3,
      unit: "month",
      whenDone: true,
    });
    expect(parseRecurrence("every other week")).toMatchObject({ interval: 2, unit: "week" });
    expect(parseRecurrence("every weekday")!.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(parseRecurrence("every monday, friday")!.weekdays).toEqual([1, 5]);
    expect(parseRecurrence("every week on tuesday and thursday")!.weekdays).toEqual([2, 4]);
    expect(parseRecurrence("every fortnight")).toBeNull();
    expect(parseRecurrence("each day")).toBeNull();
  });

  it("finds the next date", () => {
    expect(nextDate("2026-12-08", parseRecurrence("every day")!)).toBe("2026-12-09");
    expect(nextDate("2026-01-31", parseRecurrence("every month")!)).toBe("2026-02-28");
    expect(nextDate("2028-02-29", parseRecurrence("every year")!)).toBe("2029-02-28");
    // 2026-12-11 is a Friday: the next weekday is Monday.
    expect(nextDate("2026-12-11", parseRecurrence("every weekday")!)).toBe("2026-12-14");
    expect(nextDate("2026-12-08", parseRecurrence("every monday, friday")!)).toBe("2026-12-11");
    // Across daylight saving (Australia, early October) days stay whole.
    expect(nextDate("2026-10-03", parseRecurrence("every 2 days")!)).toBe("2026-10-05");
  });

  it("writes the next occurrence with every date moved on", () => {
    expect(
      nextOccurrence(
        "- [x] Pay rent 🔁 every month ⏳ 2026-12-01 📅 2026-12-05 ✅ 2026-12-04 ^rent",
        "2026-12-04",
      ),
    ).toBe("- [ ] Pay rent 🔁 every month ⏳ 2027-01-01 📅 2027-01-05");
    // `when done` counts from today.
    expect(
      nextOccurrence("- [ ] Haircut 🔁 every 4 weeks when done 📅 2026-11-01", "2026-12-08"),
    ).toBe("- [ ] Haircut 🔁 every 4 weeks when done 📅 2027-01-05");
    expect(nextOccurrence("- [ ] Stretch 🔁 every day", "2026-12-08")).toBe(
      "- [ ] Stretch 🔁 every day",
    );
    expect(nextOccurrence("- [ ] Plain task 📅 2026-12-08", "2026-12-08")).toBeNull();
  });

  it("puts the next occurrence above the completed task", () => {
    expect(
      completeTaskLines("- [ ] Standup 🔁 every weekday 📅 2026-12-11", true, "2026-12-11"),
    ).toEqual([
      "- [ ] Standup 🔁 every weekday 📅 2026-12-14",
      "- [x] Standup 🔁 every weekday 📅 2026-12-11 ✅ 2026-12-11",
    ]);
    expect(
      completeTaskLines("- [x] Standup 🔁 every day ✅ 2026-12-11", false, "2026-12-11"),
    ).toEqual(["- [ ] Standup 🔁 every day"]);
  });

  it("sets, replaces and clears dates", () => {
    expect(setTaskDate("- [ ] a ^id", "📅", "2026-12-08")).toBe("- [ ] a 📅 2026-12-08 ^id");
    expect(setTaskDate("- [ ] a 📅 2026-12-08 #x", "📅", "2026-12-09")).toBe(
      "- [ ] a #x 📅 2026-12-09",
    );
    expect(setTaskDate("- [ ] a due:2026-12-08", "📅", null)).toBe("- [ ] a");
    expect(setTaskDate("- [ ] a ⏳ 2026-12-08", "⏳", null)).toBe("- [ ] a");
  });
});
