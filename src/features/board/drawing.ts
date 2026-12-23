import type { CSSProperties } from "react";
import { CELL } from "../../lib/board";

/** Where `w`×`h` cells at `c`, `r` are on the board, in pixels at 100% zoom. */
export const box = (c: number, r: number, w = 1, h = 1): CSSProperties => ({
  left: c * CELL,
  top: r * CELL,
  width: w * CELL,
  height: h * CELL,
});

/** Text with nothing for Markdown to do: letters, digits and plain punctuation. */
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} .,'’“”?!%–—…+-]*$/u;
/** …except numbered-list markers, and dots inside words (they may be web addresses). */
const NOT_PLAIN = /^\d+\.(?: |$)|\.[^\s.]/;
export const isPlain = (text: string) => PLAIN.test(text) && !NOT_PLAIN.test(text);
