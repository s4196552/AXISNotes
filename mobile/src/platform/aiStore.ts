import { File, Paths } from "expo-file-system";
import {
  appendLog,
  parseAiSettings,
  parseLog,
  serializeAiSettings,
  type LogEntry,
  type PhoneAiSettings,
} from "../core/ai/settings";

// The phone's AI settings and request log, in the app's own documents (never in a vault,
// and never holding a key).

const settingsFile = () => new File(Paths.document, "axisnotes-ai.json");
const logFile = () => new File(Paths.document, "axisnotes-ai-log.json");

function readText(f: File): string | null {
  try {
    return f.exists ? f.textSync() : null;
  } catch {
    return null;
  }
}

function writeText(f: File, text: string) {
  if (!f.exists) f.create();
  f.writeSync(text);
}

export const loadAiSettings = (): PhoneAiSettings =>
  parseAiSettings(readText(settingsFile()) ?? "{}");

export const saveAiSettings = (s: PhoneAiSettings) =>
  writeText(settingsFile(), serializeAiSettings(s));

export const loadAiLog = (): LogEntry[] => parseLog(readText(logFile()) ?? "[]");

export function addToAiLog(entries: LogEntry[]) {
  if (!loadAiSettings().logRequests) return;
  writeText(logFile(), JSON.stringify(appendLog(loadAiLog(), entries)));
}

export const clearAiLog = () => writeText(logFile(), "[]");
