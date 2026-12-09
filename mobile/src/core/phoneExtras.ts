import { findTasks } from "@axis/lib/tasks";
import { formatDate } from "@axis/lib/dates";
import { splitFrontmatter } from "@axis/lib/markdown";
import { safeName } from "./paths";

// Pure helpers behind the phone-only extras: the home-screen widget's view of today's note,
// and text shared from another app.

export interface TodaySummary {
  /** e.g. "Tuesday, December 9". */
  heading: string;
  /** Open tasks in the note, in order. */
  open: string[];
  done: number;
  /** First lines of non-task text, when there are no open tasks to show. */
  preview: string[];
  exists: boolean;
}

/** What the widget shows for today's note (`text` null when the note doesn't exist yet). */
export function todaySummary(text: string | null, now: Date, max = 4): TodaySummary {
  const heading = formatDate(now, "dddd, MMMM D");
  if (text === null) return { heading, open: [], done: 0, preview: [], exists: false };
  // A template's empty "- [ ]" waits to be filled in; it isn't a task yet.
  const tasks = findTasks(text)
    .map((t) => ({ done: t.done, text: clean(t.text) }))
    .filter((t) => t.text);
  const open = tasks.filter((t) => !t.done).map((t) => t.text);
  const body = text.slice(splitFrontmatter(text).length);
  const preview = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[-*+] \[[ xX]\]/.test(l) && l !== "-")
    .map(clean)
    .slice(0, max);
  return {
    heading,
    open: open.slice(0, max),
    done: tasks.length - open.length,
    preview,
    exists: true,
  };
}

/** Task text without the Markdown and date/priority emoji metadata. */
function clean(s: string): string {
  return s
    .replace(/\s*[📅⏳🛫✅➕🔁⏫🔼🔽🔺⏬]️?\s*\S*/gu, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[*_`~]+/g, "")
    .trim();
}

export interface Shared {
  text?: string | null;
  webUrl?: string | null;
  title?: string | null;
}

/** The text a share puts in the vault: the shared text, with the page title and link. */
export function sharedText(s: Shared): string {
  const text = (s.text ?? "").trim();
  const url = (s.webUrl ?? "").trim();
  const title = (s.title ?? "").trim();
  if (url && (!text || text === url)) return title ? `[${title}](${url})` : url;
  if (url && title && !text.includes(title)) return `${text}\n\n[${title}](${url})`;
  return text;
}

/** A note name for shared text: the page title, else the first words. */
export function sharedNoteName(s: Shared, now: Date): string {
  const title = (s.title ?? "").trim();
  const first = sharedText(s)
    .split("\n")[0]!
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .trim();
  const name = safeName(title || first)
    .slice(0, 60)
    .trim();
  return name || `Shared ${formatDate(now, "YYYY-MM-DD HHmm")}`;
}
