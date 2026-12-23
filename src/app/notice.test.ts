import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "./store";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("keeps a long message up long enough to read", () => {
  const { notify } = useAppStore.getState();
  const shown = () => useAppStore.getState().notice !== null;
  notify("Saved.");
  vi.advanceTimersByTime(3000);
  expect(shown()).toBe(false);
  notify("Converted to a note. The original is unchanged. Left out: 3 pen strokes, 2 lines.");
  vi.advanceTimersByTime(5000);
  expect(shown()).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(shown()).toBe(false);
  notify("word ".repeat(200));
  vi.advanceTimersByTime(12_000);
  expect(shown()).toBe(false);
});
