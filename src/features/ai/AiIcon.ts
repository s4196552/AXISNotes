import { createLucideIcon } from "lucide-react";

// The AI symbol used everywhere in AXISNotes (T-292): a line-drawn letter A in the shape
// of the AXISNotes logo (curved legs meeting at a sharp peak, a crossbar that bows up
// like the logo's base) with a small four-point star. A Lucide icon, so it takes the same
// props (size, strokeWidth, className, aria-*) as the icons it sits next to.

/** The A's legs: the logo's two sides, flaring at the feet. */
export const AI_ICON_LEGS = "M2 21C6 16 8.5 10.5 10 4C11.5 10.5 14 16 18 21";
/** The crossbar: bows upward like the logo's base. */
export const AI_ICON_BAR = "M6 15.5Q10 13.3 14 15.5";
/** The star, filled so its points stay crisp at 12–16 px. */
export const AI_ICON_STAR =
  "M19.5 1.5C19.5 4.1 20.4 5 23 5C20.4 5 19.5 5.9 19.5 8.5C19.5 5.9 18.6 5 16 5C18.6 5 19.5 4.1 19.5 1.5Z";

export const AiIcon = createLucideIcon("axis-ai", [
  ["path", { d: AI_ICON_LEGS, key: "legs" }],
  ["path", { d: AI_ICON_BAR, key: "bar" }],
  [
    "path",
    {
      d: AI_ICON_STAR,
      key: "star",
      fill: "currentColor",
      strokeWidth: 1,
      strokeLinejoin: "round",
    },
  ],
]);
