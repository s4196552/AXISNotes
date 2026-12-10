import {
  appendLog,
  parseAiSettings,
  parseLog,
  serializeAiSettings,
  type LogEntry,
  type PhoneAiSettings,
} from "../core/ai/settings";

// The web preview keeps AI settings and the request log in this browser.

const SETTINGS = "axisnotes-ai";
const LOG = "axisnotes-ai-log";

export const loadAiSettings = (): PhoneAiSettings =>
  parseAiSettings(localStorage.getItem(SETTINGS) ?? "{}");

export const saveAiSettings = (s: PhoneAiSettings) =>
  localStorage.setItem(SETTINGS, serializeAiSettings(s));

export const loadAiLog = (): LogEntry[] => parseLog(localStorage.getItem(LOG) ?? "[]");

export function addToAiLog(entries: LogEntry[]) {
  if (!loadAiSettings().logRequests) return;
  localStorage.setItem(LOG, JSON.stringify(appendLog(loadAiLog(), entries)));
}

export const clearAiLog = () => localStorage.setItem(LOG, "[]");
