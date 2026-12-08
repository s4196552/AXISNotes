// @vitest-environment node
import { describe, expect, it } from "vitest";
import { naturalDate } from "./naturalDates";

// Tuesday 8 December 2026.
const now = new Date(2026, 11, 8, 15, 30);
const day = (text: string) => {
  const d = naturalDate(text, now);
  if (!d) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

describe("naturalDate", () => {
  it("reads relative days", () => {
    expect(day("today")).toBe("2026-12-08");
    expect(day("Tomorrow")).toBe("2026-12-09");
    expect(day("yesterday")).toBe("2026-12-07");
    expect(day("in 3 days")).toBe("2026-12-11");
    expect(day("in a week")).toBe("2026-12-15");
    expect(day("in two months")).toBe("2027-02-08");
    expect(day("2 weeks ago")).toBe("2026-11-24");
    expect(day("next week")).toBe("2026-12-15");
    expect(day("next month")).toBe("2027-01-08");
    expect(day("end of month")).toBe("2026-12-31");
  });

  it("reads weekdays", () => {
    expect(day("friday")).toBe("2026-12-11");
    expect(day("fri")).toBe("2026-12-11");
    expect(day("next friday")).toBe("2026-12-11");
    expect(day("tuesday")).toBe("2026-12-15");
    expect(day("this tuesday")).toBe("2026-12-08");
    expect(day("last tuesday")).toBe("2026-12-01");
    expect(day("last monday")).toBe("2026-12-07");
  });

  it("reads month and day, rolling past dates to next year", () => {
    expect(day("dec 25")).toBe("2026-12-25");
    expect(day("25 december")).toBe("2026-12-25");
    expect(day("25th of December 2027")).toBe("2027-12-25");
    expect(day("jan 3")).toBe("2027-01-03");
    expect(day("feb 30")).toBeNull();
  });

  it("ignores everything else", () => {
    expect(day("meeting notes")).toBeNull();
    expect(day("fr")).toBeNull();
    expect(day("in 3 parsecs")).toBeNull();
    expect(day("")).toBeNull();
  });
});
