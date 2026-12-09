import { createLucideIcon } from "lucide-react";

export const SkillsIcon = createLucideIcon("axis-skills", [
  ["path", { d: "M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8", key: "path-1" }],
  ["path", { d: "m18 2 3 3-3 3-3-3Z", key: "path-2" }],
  ["path", { d: "M7 10h3M7 14h7M7 18h4", key: "path-3" }],
]);

export const PomodoroIcon = createLucideIcon("axis-pomodoro", [
  [
    "path",
    {
      d: "M12 7c-4.5-2.8-9-.3-9 5.2C3 17.7 7.3 21 12 21s9-3.3 9-8.8C21 6.7 16.5 4.2 12 7Z",
      key: "path-1",
    },
  ],
  [
    "path",
    { d: "M8 3.6C10 3.6 11.5 5 12 7c.3-2.5 1.6-4.1 4-4.6M12 10.8V14l3.2 1.6", key: "path-2" },
  ],
]);

export const SoundsIcon = createLucideIcon("axis-sounds", [
  ["path", { d: "M3 15v-3a9 9 0 0 1 18 0v3", key: "path-1" }],
  ["rect", { x: "3", y: "13", width: "4", height: "8", rx: "2", key: "rect-2" }],
  ["rect", { x: "17", y: "13", width: "4", height: "8", rx: "2", key: "rect-3" }],
  ["path", { d: "M10 13v4M14 10v10", key: "path-4" }],
]);

export const CalendarIcon = createLucideIcon("axis-calendar", [
  ["rect", { x: "3", y: "5", width: "18", height: "16", rx: "2", key: "rect-1" }],
  ["path", { d: "M7 2v6M17 2v6M3 11h18", key: "path-2" }],
  ["rect", { x: "7", y: "15", width: "6", height: "3", rx: "0.5", key: "rect-3" }],
  ["path", { d: "M17 15v3", key: "path-4" }],
]);

export const VoiceIcon = createLucideIcon("axis-voice", [
  [
    "path",
    {
      d: "M9 20H7l-4 2v-5a8 8 0 0 1-1-4V9a6 6 0 0 1 6-6h8a6 6 0 0 1 6 6v4a7 7 0 0 1-7 7h-2",
      key: "path-1",
    },
  ],
  ["path", { d: "M7 10v3M11 7v9M15 9v5M19 10v3", key: "path-2" }],
]);

export const LibraryIcon = createLucideIcon("axis-library", [
  ["rect", { x: "3.5", y: "3", width: "6.5", height: "15", rx: "1.1", key: "rect-1" }],
  ["path", { d: "M3.5 7.5H10", key: "path-2" }],
  ["path", { d: "m12.5 5 5-1.2 3.3 13.1-5 1.2Z", key: "path-3" }],
  ["path", { d: "M2.5 22h19", key: "path-4" }],
]);

export const TutorIcon = createLucideIcon("axis-tutor", [
  ["circle", { cx: "12", cy: "6", r: "3", key: "circle-1" }],
  ["path", { d: "M12 15c-3-3-6-4-9-4v8c3 0 6 1 9 3 3-2 6-3 9-3v-8c-3 0-6 1-9 4v7", key: "path-2" }],
]);

export const PracticeTestIcon = createLucideIcon("axis-test", [
  ["path", { d: "m2.6 6.6 2.8 2.8 4.8-6M14 7h7M14 17.4h7", key: "path-1" }],
  ["circle", { cx: "6.3", cy: "17.4", r: "3", key: "circle-2" }],
]);

export const FlashCardsIcon = createLucideIcon("axis-flashcards", [
  ["path", { d: "M6 4h15v13M3 8h14v13H3Z", key: "path-1" }],
  ["path", { d: "m8 12 3 3-3 3", key: "path-2" }],
]);

export const MakeItStickIcon = createLucideIcon("axis-make-it-stick", [
  [
    "path",
    {
      fill: "currentColor",
      stroke: "none",
      transform: "rotate(33 12 12)",
      fillRule: "evenodd",
      d: "M6.3 2.2h11.4V5l-2 1.5v5.2l3.1 3.1v1.7h-5.3L12 23l-1.5-6.5H5.2v-1.7l3.1-3.1V6.5L6.3 5Zm3.8 2.3v1.8h3.8V4.5Z",
      key: "path-1",
    },
  ],
]);

export const ExampleIcon = createLucideIcon("axis-example", [
  [
    "path",
    {
      fill: "currentColor",
      stroke: "none",
      fillRule: "evenodd",
      d: "M12 1.6a8.1 8.1 0 0 1 8.1 8.1c0 2.6-1.3 4.6-3.1 6.5-.6.7-1.1 1.4-1.3 2.3h-3v-4.4l3-3.4-1.5-1.4-2.2 2.5-2.2-2.5-1.5 1.4 3 3.4v4.4h-3c-.2-.9-.7-1.6-1.3-2.3-1.8-1.9-3.1-3.9-3.1-6.5A8.1 8.1 0 0 1 12 1.6Z",
      key: "path-1",
    },
  ],
  ["path", { fill: "currentColor", stroke: "none", d: "M8.5 20h7l-1.4 2.4H9.9Z", key: "path-2" }],
]);

export const SlideDeckIcon = createLucideIcon("axis-slide-deck", [
  ["path", { d: "M2 3.5h20M4 4v10.5h16V4", key: "path-1" }],
  ["path", { d: "M12 14.5v6.2m0-5.2-5.8 6m5.8-6 5.8 6", key: "path-2" }],
]);

export const InfographicIcon = createLucideIcon("axis-infographic", [
  ["path", { d: "M10.5 3.8a8.7 8.7 0 1 0 9.7 9.7h-9.7Z", key: "path-1" }],
  [
    "path",
    { d: "M14 2.2a7.8 7.8 0 0 1 7.8 7.8H14Z", fill: "currentColor", stroke: "none", key: "path-2" },
  ],
]);

export const TeachTheAiIcon = createLucideIcon("axis-teach-the-ai", [
  [
    "path",
    { d: "m1.8 7 10.2-4.7L22.2 7 12 11.7Z", fill: "currentColor", stroke: "none", key: "path-1" },
  ],
  [
    "path",
    {
      d: "M5 11.7v6.2c0 1.6 1.2 2.8 2.8 2.8h8.4c1.6 0 2.8-1.2 2.8-2.8v-6.2M2.4 14.5v2.2m19.2-2.2v2.2",
      key: "path-2",
    },
  ],
  ["path", { d: "M8.2 15.3h1.1m5.4 0h1.1", key: "path-3" }],
]);

export const GrillMeIcon = createLucideIcon("axis-grill-me", [
  [
    "path",
    {
      d: "M13 2.5c.4 4.6-3.3 6.5-3.3 9.5-1.4-.9-2.4-2.5-2.8-4.4C4.9 10.1 3.8 12.5 4 15c.4 4.4 3.6 6.5 7.9 6.5 4.6 0 8.1-3.4 8.1-8 0-4.2-2.7-8-7-11Z",
      key: "path-1",
    },
  ],
]);

export const HandoffIcon = createLucideIcon("axis-handoff", [
  [
    "path",
    {
      fill: "currentColor",
      stroke: "none",
      d: "M4 6.2h9V2l8.5 6.3-8.5 6.3v-4.2H4Z",
      key: "path-1",
    },
  ],
  [
    "path",
    {
      fill: "currentColor",
      stroke: "none",
      d: "m1.6 16 3.5-1.6 4.1 1.7h4.4c1.7 0 2.3.9 1.8 2.3l3.8-2.6c1-.7 2.1-.6 3 .5l-5 4.4a5.8 5.8 0 0 1-3.9 1.4H9.5c-.9 0-1.8-.2-2.6-.5l-5.3-2.1Z",
      key: "path-2",
    },
  ],
]);

export const TeachIcon = createLucideIcon("axis-teach", [
  [
    "path",
    { fill: "currentColor", stroke: "none", d: "M7 2h15v13h-5.6l1.8-2.8h1V4.6H7Z", key: "path-1" },
  ],
  [
    "circle",
    { fill: "currentColor", stroke: "none", cx: "6.6", cy: "9.5", r: "3.5", key: "circle-2" },
  ],
  [
    "path",
    {
      fill: "currentColor",
      stroke: "none",
      d: "M1.5 20.8v-2.9a4.2 4.2 0 0 1 4.2-4.2h3.8l2.3 1.4L16.4 8l2.1 1.4-5.3 9a1.9 1.9 0 0 1-2.6.6l-.9-.5v3.7H1.5Z",
      key: "path-3",
    },
  ],
]);
