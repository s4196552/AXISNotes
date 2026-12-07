import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "../../lib/markdown";
import {
  applyFields,
  choices,
  emptyFields,
  fieldsOf,
  fileNameFor,
  inLibrary,
  itemFromNote,
  type LibraryItem,
  newItemNote,
  NO_FILTER,
  NOT_RATED,
  numberLabel,
  ratingTone,
  selectItems,
  statusTone,
} from "./libraryModel";

const note = (props: string, body = "\n# Body\n") => `---\n${props}\n---\n${body}`;

function item(over: Partial<LibraryItem>): LibraryItem {
  return {
    path: `Library/${over.title ?? "X"}.md`,
    title: "X",
    kind: "book",
    cover: null,
    creator: "",
    number: null,
    year: null,
    status: "",
    rating: "",
    tags: [],
    modifiedMs: 0,
    ...over,
  };
}

describe("reading an item from its note", () => {
  it("reads every field from the frontmatter", () => {
    const it = itemFromNote(
      "Library/Dune.md",
      note(
        [
          "library: book",
          'cover: "[[Library/Covers/Dune.jpg]]"',
          "creator: Frank Herbert",
          "number: 1",
          "year: 1965",
          "status: Finished",
          "rating: Masterpiece",
          "tags: [scifi, '#classic']",
        ].join("\n"),
      ),
      42,
    );
    expect(it).toEqual({
      path: "Library/Dune.md",
      title: "Dune",
      kind: "book",
      cover: "Library/Covers/Dune.jpg",
      creator: "Frank Herbert",
      number: 1,
      year: 1965,
      status: "Finished",
      rating: "Masterpiece",
      tags: ["scifi", "classic"],
      modifiedMs: 42,
    });
  });

  it("ignores notes that aren't library items, and accepts film/series spellings", () => {
    expect(itemFromNote("Library/Plan.md", "# Plan\n")).toBeNull();
    expect(itemFromNote("Library/Plan.md", note("library: recipe"))).toBeNull();
    expect(itemFromNote("Library/A.md", note("library: Film"))?.kind).toBe("movie");
    expect(itemFromNote("Library/B.md", note("library: series"))?.kind).toBe("show");
  });

  it("leaves blank or non-numeric numbers unset", () => {
    const it = itemFromNote("Library/A.md", note('library: book\nnumber: ""\nyear: soon'))!;
    expect(it.number).toBeNull();
    expect(it.year).toBeNull();
    expect(numberLabel(it)).toBe("");
    expect(numberLabel({ kind: "show", number: 2 })).toBe("Season 2");
    expect(numberLabel({ kind: "book", number: 3 })).toBe("Book 3");
  });

  it("finds notes only inside the library folder", () => {
    expect(inLibrary("Library/Dune.md", "Library")).toBe(true);
    expect(inLibrary("Library/Covers/Dune.jpg", "Library")).toBe(false);
    expect(inLibrary("Libraryish/Dune.md", "Library")).toBe(false);
    expect(inLibrary("Anywhere/Dune.md", "")).toBe(true);
    expect(inLibrary("Media/Books/Dune.md", "/Media/Books/")).toBe(true);
  });
});

describe("writing an item's fields", () => {
  it("makes a new note whose frontmatter reads back as the same item", () => {
    const text = newItemNote({
      ...emptyFields("show"),
      title: "Severance",
      creator: "Dan Erickson",
      number: "2",
      year: "2025",
      rating: "Great",
      tags: "#thriller, drama",
      cover: "Library/Covers/Severance.png",
    });
    expect(text.endsWith("\n---\n\n## Notes\n\n")).toBe(true);
    const it = itemFromNote("Library/Severance.md", text)!;
    expect(it).toMatchObject({
      kind: "show",
      creator: "Dan Erickson",
      number: 2,
      year: 2025,
      status: "Plan to watch",
      rating: "Great",
      tags: ["thriller", "drama"],
      cover: "Library/Covers/Severance.png",
    });
  });

  it("keeps other properties, and removes the ones cleared in the form", () => {
    const props = splitFrontmatter(
      note("library: book\ncreator: A\nrating: Good\npublisher: Ace\nnumber: 4"),
    ).props;
    const f = { ...fieldsOf(itemFromNote("Library/A.md", note("library: book\ncreator: A"))!) };
    const out = applyFields(props, { ...f, rating: "", number: "", status: "Reading" });
    expect(out).toEqual({ library: "book", creator: "A", publisher: "Ace", status: "Reading" });
  });

  it("makes file names Windows accepts", () => {
    expect(fileNameFor('Who? What: "Why" / How*')).toBe("Who What Why How");
    expect(fileNameFor("Vol. 1...")).toBe("Vol. 1");
    expect(fileNameFor("  ??  ")).toBe("Untitled");
  });
});

describe("filtering and sorting", () => {
  const items = [
    item({
      title: "Dune",
      creator: "Herbert",
      rating: "Masterpiece",
      status: "Finished",
      year: 1965,
      tags: ["scifi"],
    }),
    item({
      title: "Berserk",
      creator: "Miura",
      number: 2,
      rating: "Great",
      status: "Reading",
      tags: ["manga"],
    }),
    item({ title: "Akira", kind: "movie", status: "Watched", year: 1988, modifiedMs: 9 }),
    item({ title: "Berserk 1", creator: "Miura", number: 1, rating: NOT_RATED, tags: ["manga"] }),
  ];
  const titles = (xs: LibraryItem[]) => xs.map((x) => x.title);

  it("filters by type, status, rating, tag and search text", () => {
    expect(titles(selectItems(items, { ...NO_FILTER, kind: "movie" }, "title"))).toEqual(["Akira"]);
    expect(titles(selectItems(items, { ...NO_FILTER, status: "reading" }, "title"))).toEqual([
      "Berserk",
    ]);
    expect(titles(selectItems(items, { ...NO_FILTER, rating: NOT_RATED }, "title"))).toEqual([
      "Akira",
      "Berserk 1",
    ]);
    expect(titles(selectItems(items, { ...NO_FILTER, tag: "manga" }, "number"))).toEqual([
      "Berserk 1",
      "Berserk",
    ]);
    expect(titles(selectItems(items, { ...NO_FILTER, query: "herb" }, "title"))).toEqual(["Dune"]);
  });

  it("sorts best rating first, recent first, and puts missing values last", () => {
    expect(titles(selectItems(items, NO_FILTER, "rating"))).toEqual([
      "Dune",
      "Berserk",
      "Akira",
      "Berserk 1",
    ]);
    expect(titles(selectItems(items, NO_FILTER, "recent"))[0]).toBe("Akira");
    expect(titles(selectItems(items, NO_FILTER, "year"))).toEqual([
      "Dune",
      "Akira",
      "Berserk",
      "Berserk 1",
    ]);
    expect(titles(selectItems(items, NO_FILTER, "creator")).slice(-1)).toEqual(["Akira"]);
  });

  it("offers the preset statuses plus any the notes use, and the tags in use", () => {
    const withOdd = [...items, item({ title: "Odd", status: "On hold" })];
    const c = choices(withOdd, "book");
    expect(c.statuses).toEqual(["Plan to read", "Reading", "Finished", "Dropped", "On hold"]);
    expect(c.tags).toEqual(["manga", "scifi"]);
    expect(choices(withOdd, "movie").tags).toEqual([]);
  });

  it("colours ratings and statuses", () => {
    expect(ratingTone("masterpiece")).toBe("gold");
    expect(ratingTone("Great")).toBe("green");
    expect(ratingTone(NOT_RATED)).toBe("plain");
    expect(statusTone("Finished")).toBe("gold");
    expect(statusTone("Plan to read")).toBe("blue");
    expect(statusTone("To Read")).toBe("blue");
    expect(statusTone("Dropped")).toBe("red");
  });
});
