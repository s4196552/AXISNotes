import { type Props, splitFrontmatter, withFrontmatter } from "../../lib/markdown";
import { parseCover } from "../../lib/cover";

// AXISLibrary (T-313): books, movies and shows kept as ordinary notes. An item is a note in
// the library folder whose frontmatter says what it is; everything AXISLibrary shows is
// read from that frontmatter, so the notes stay readable (and editable) anywhere:
//
//   ---
//   library: book                       book | movie | show
//   cover: "[[Library/Covers/Dune.jpg]]" a vault image
//   creator: Frank Herbert
//   number: 1                           book number, season or part
//   year: 1965
//   status: Finished
//   rating: Masterpiece
//   tags: [book, scifi]
//   ---

export const LIBRARY_KEY = "library";

export const KINDS = ["book", "movie", "show"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_INFO: Record<
  Kind,
  { label: string; plural: string; number: string; creator: string; statuses: string[] }
> = {
  book: {
    label: "Book",
    plural: "Books",
    number: "Book number",
    creator: "Author",
    statuses: ["Plan to read", "Reading", "Finished", "Dropped"],
  },
  movie: {
    label: "Movie",
    plural: "Movies",
    number: "Part",
    creator: "Director",
    statuses: ["Plan to watch", "Watched", "Dropped"],
  },
  show: {
    label: "Show",
    plural: "Shows",
    number: "Season",
    creator: "Creator",
    statuses: ["Plan to watch", "Watching", "Finished", "Dropped"],
  },
};

export const NOT_RATED = "Not Rated Yet";
/** Ratings, best first. Any other text a note has is kept and shown as written. */
export const RATINGS = ["Masterpiece", "Great", "Good", "Okay", "Bad"] as const;

/** A colour role for a rating or status, so the cards read at a glance. */
export type Tone = "gold" | "green" | "blue" | "muted" | "red" | "plain";

export function ratingTone(rating: string): Tone {
  switch (rating.trim().toLowerCase()) {
    case "masterpiece":
      return "gold";
    case "great":
      return "green";
    case "good":
      return "blue";
    case "okay":
      return "muted";
    case "bad":
      return "red";
    default:
      return "plain";
  }
}

export function statusTone(status: string): Tone {
  const s = status.trim().toLowerCase();
  if (s === "finished" || s === "watched") return "gold";
  if (s === "reading" || s === "watching") return "green";
  if (s === "dropped") return "red";
  if (s.startsWith("plan to") || s === "to read" || s === "to watch") return "blue";
  return "plain";
}

export interface LibraryItem {
  path: string;
  /** The note's name (its file name without `.md`). */
  title: string;
  kind: Kind;
  /** The cover image as written in the note (a vault path), or null. */
  cover: string | null;
  creator: string;
  /** Book number, season or part; null when unset. */
  number: number | null;
  year: number | null;
  status: string;
  /** "" when not rated. */
  rating: string;
  tags: string[];
  /** When the note was last changed (ms), for "Recently changed". */
  modifiedMs: number;
}

const text = (v: unknown): string =>
  typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : Number.NaN;
  return Number.isFinite(n) && String(v).trim() !== "" ? n : null;
}

function kindOf(v: unknown): Kind | null {
  const k = text(v).toLowerCase();
  if (k === "series" || k === "tv" || k === "tv show") return "show";
  if (k === "film") return "movie";
  return (KINDS as readonly string[]).includes(k) ? (k as Kind) : null;
}

function tagsOf(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\s]+/) : [];
  return list
    .map((t) => text(t).replace(/^#/, ""))
    .filter((t, i, all) => t !== "" && all.indexOf(t) === i);
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");

/** The item a note describes, or null when it isn't a library item. */
export function itemFromNote(path: string, content: string, modifiedMs = 0): LibraryItem | null {
  const { props } = splitFrontmatter(content);
  const kind = kindOf(props[LIBRARY_KEY]);
  if (!kind) return null;
  const cover = parseCover(props.cover);
  return {
    path,
    title: nameOf(path),
    kind,
    cover: cover?.kind === "image" ? cover.target : null,
    creator: text(props.creator),
    number: num(props.number),
    year: num(props.year),
    status: text(props.status),
    rating: text(props.rating),
    tags: tagsOf(props.tags),
    modifiedMs,
  };
}

/** Whether `path` is a note inside the library folder ("" = the whole vault). */
export function inLibrary(path: string, folder: string): boolean {
  if (!/\.md$/i.test(path)) return false;
  const f = folder.replace(/^\/+|\/+$/g, "");
  return f === "" || path.startsWith(`${f}/`);
}

/** The fields the add/edit form sets. */
export interface ItemFields {
  kind: Kind;
  title: string;
  creator: string;
  number: string;
  year: string;
  status: string;
  rating: string;
  tags: string;
  /** Vault path of the cover image, or "" for none. */
  cover: string;
}

export function fieldsOf(item: LibraryItem): ItemFields {
  return {
    kind: item.kind,
    title: item.title,
    creator: item.creator,
    number: item.number === null ? "" : String(item.number),
    year: item.year === null ? "" : String(item.year),
    status: item.status,
    rating: item.rating,
    tags: item.tags.join(", "),
    cover: item.cover ?? "",
  };
}

export const emptyFields = (kind: Kind = "book"): ItemFields => ({
  kind,
  title: "",
  creator: "",
  number: "",
  year: "",
  status: KIND_INFO[kind].statuses[0]!,
  rating: "",
  tags: "",
  cover: "",
});

/**
 * The note's frontmatter with the form's fields applied. Properties the form doesn't own
 * are kept; a blank field removes its property.
 */
export function applyFields(props: Props, f: ItemFields): Props {
  const out: Props = { ...props, [LIBRARY_KEY]: f.kind };
  const set = (key: string, value: unknown) => {
    if (value === "" || value === null || (Array.isArray(value) && value.length === 0))
      delete out[key];
    else out[key] = value;
  };
  set("cover", f.cover ? `[[${f.cover}]]` : "");
  set("creator", f.creator.trim());
  const n = num(f.number);
  set("number", n ?? f.number.trim());
  const y = num(f.year);
  set("year", y ?? f.year.trim());
  set("status", f.status.trim());
  set("rating", f.rating.trim());
  set("tags", tagsOf(f.tags));
  return out;
}

/** A new item's note: its frontmatter and a place to write about it. */
export function newItemNote(f: ItemFields): string {
  return withFrontmatter(`\n## Notes\n\n`, applyFields({}, f));
}

/** A file name for the title (characters Windows forbids replaced). */
export function fileNameFor(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  return name || "Untitled";
}

export type SortKey = "title" | "recent" | "rating" | "number" | "year" | "creator";

export const SORTS: { id: SortKey; label: string }[] = [
  { id: "title", label: "Title" },
  { id: "recent", label: "Recently changed" },
  { id: "rating", label: "Rating" },
  { id: "creator", label: "Author / creator" },
  { id: "number", label: "Number" },
  { id: "year", label: "Year" },
];

export interface Filter {
  kind: Kind | "all";
  status: string;
  rating: string;
  tag: string;
  query: string;
}

export const NO_FILTER: Filter = { kind: "all", status: "", rating: "", tag: "", query: "" };

const rank = (rating: string) => {
  const i = RATINGS.findIndex((r) => r.toLowerCase() === rating.trim().toLowerCase());
  return i === -1 ? RATINGS.length : i;
};

const compareText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/** Items matching `f`, in `sort` order (ties by title). */
export function selectItems(
  items: readonly LibraryItem[],
  f: Filter,
  sort: SortKey,
): LibraryItem[] {
  const q = f.query.trim().toLowerCase();
  const out = items.filter(
    (it) =>
      (f.kind === "all" || it.kind === f.kind) &&
      (!f.status || it.status.toLowerCase() === f.status.toLowerCase()) &&
      (!f.rating ||
        (f.rating === NOT_RATED
          ? !it.rating || it.rating === NOT_RATED
          : it.rating === f.rating)) &&
      (!f.tag || it.tags.includes(f.tag)) &&
      (!q ||
        it.title.toLowerCase().includes(q) ||
        it.creator.toLowerCase().includes(q) ||
        it.tags.some((t) => t.toLowerCase().includes(q))),
  );
  const nullsLast = (a: number | null, b: number | null) =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;
  const by: Record<SortKey, (a: LibraryItem, b: LibraryItem) => number> = {
    title: () => 0,
    recent: (a, b) => b.modifiedMs - a.modifiedMs,
    rating: (a, b) => rank(a.rating) - rank(b.rating),
    creator: (a, b) =>
      a.creator && b.creator
        ? compareText(a.creator, b.creator)
        : a.creator
          ? -1
          : b.creator
            ? 1
            : 0,
    number: (a, b) => nullsLast(a.number, b.number),
    year: (a, b) => nullsLast(a.year, b.year),
  };
  return out.sort((a, b) => by[sort](a, b) || compareText(a.title, b.title));
}

/** The values in use, for the filter menus (presets first, then any others the notes use). */
export function choices(items: readonly LibraryItem[], kind: Kind | "all") {
  const statuses = new Set<string>(
    kind === "all" ? KINDS.flatMap((k) => KIND_INFO[k].statuses) : KIND_INFO[kind].statuses,
  );
  const tags = new Set<string>();
  for (const it of items) {
    if (kind !== "all" && it.kind !== kind) continue;
    if (it.status) statuses.add(it.status);
    for (const t of it.tags) tags.add(t);
  }
  return { statuses: [...statuses], tags: [...tags].sort(compareText) };
}

/** "Book 3", "Season 2", "Part 1"; "" when there's no number. */
export function numberLabel(item: Pick<LibraryItem, "kind" | "number">): string {
  if (item.number === null) return "";
  const word = item.kind === "book" ? "Book" : item.kind === "show" ? "Season" : "Part";
  return `${word} ${item.number}`;
}
