import {
  acceptCompletion,
  autocompletion,
  type Completion,
  CompletionContext,
  type CompletionResult,
  currentCompletions,
  selectedCompletionIndex,
  startCompletion,
} from "@codemirror/autocomplete";
import { commandMenuTabs, jumpSection, menuSections } from "./commandMenuTabs";
import { markdown } from "@codemirror/lang-markdown";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryBackend, type MemoryBackend } from "../../ipc/memoryBackend";
import { migrateTriggers } from "../../app/config";
import { formatDate } from "../../lib/dates";
import { inlineProperties } from "../../lib/markdown";
import {
  commandMenuAnchor,
  COMMAND_GROUPS,
  commandMenuRender,
  DEFAULT_QUICK_CONFIG,
  openCommandMenu,
  type QuickCommandConfig,
  quickCommandConfig,
  SLASH_COMMANDS,
  slashCompletions,
  TURN_INTO,
} from "./quickCommands";
import {
  blockCompletions,
  blockPreview,
  clearPropertyKeyCache,
  dailyLink,
  linkTargetFor,
  mentionCompletions,
  typedDate,
  propertyCompletions,
  relocateBlock,
  templateCompletions,
} from "./triggers";
import { listBlocks } from "../../lib/blocks";
import { linkHost } from "./links";
import { notePath } from "./embeds";
import { findMath, loadKatex, math } from "./math";
import { useAppStore } from "../../app/store";
import { dailyDateOf, followLink } from "../commands/actions";
import type { NoteRef } from "../../ipc";
import { BUILTIN_SKILLS, useSkills } from "../skills/skills";

const h = vi.hoisted(() => ({ b: null as unknown as MemoryBackend }));
vi.mock("../../ipc", async (orig) => {
  const mod = await orig<typeof import("../../ipc")>();
  const backend = new Proxy({}, { get: (_t, key) => h.b[key as keyof MemoryBackend] });
  return { ...mod, backend };
});

beforeEach(async () => {
  h.b = createMemoryBackend({
    "School/Biology.md":
      "# Bio\n\nMitochondria make energy for the cell.\n\n- Cells divide ^cell1\n",
    "Projects/Alpha.md": "---\npriority: 1\n---\nstatus:: done\nowner:: Ada\n",
    "Projects/Beta.md": "status:: draft\n",
    "Templates/Meeting.md": "# {{title}}\n",
  });
  await h.b.openVault("/v");
  clearPropertyKeyCache();
});

function viewWith(
  doc: string,
  opts: {
    path?: string;
    cfg?: Partial<QuickCommandConfig>;
    cursor?: number;
    extra?: Extension[];
    notes?: NoteRef[];
    /** Completion sources the view runs itself (for ranking tests). */
    sources?: Parameters<typeof autocompletion>[0] extends infer C
      ? C extends { override?: infer O }
        ? O
        : never
      : never;
  } = {},
) {
  return new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: opts.cursor ?? doc.length },
      extensions: [
        markdown(),
        autocompletion({ override: opts.sources ?? [slashCompletions], interactionDelay: 0 }),
        commandMenuAnchor,
        quickCommandConfig.of({ ...DEFAULT_QUICK_CONFIG, ...opts.cfg }),
        notePath.of(opts.path ?? "Plan.md"),
        linkHost.of({
          openLink: () => {},
          openTag: () => {},
          isKnown: () => true,
          notes: () =>
            opts.notes ?? [
              { path: "School/Biology.md", name: "Biology", title: "Bio", aliases: [] },
            ],
        }),
        ...(opts.extra ?? []),
      ],
    }),
  });
}

const ctx = (view: EditorView) =>
  new CompletionContext(view.state, view.state.selection.main.head, false);

/** Pick the option with `label` from a completion result and apply it. */
async function pick(view: EditorView, r: CompletionResult | null, label: string) {
  const opt = r?.options.find((o) => o.label === label);
  if (!opt) throw new Error(`no option ${label}: ${r?.options.map((o) => o.label).join(", ")}`);
  const apply = opt.apply as (v: EditorView, c: Completion, f: number, t: number) => unknown;
  await apply(view, opt, r!.from, view.state.selection.main.head);
  return view.state.doc.toString();
}

const type = (view: EditorView, text: string) => {
  const at = view.state.selection.main.head;
  view.dispatch({
    changes: { from: at, insert: text },
    selection: { anchor: at + text.length },
    userEvent: "input.type",
  });
};

describe("command menu (Ctrl+/)", () => {
  it("opens at the cursor, filters on what's typed, and is done after a command", async () => {
    const view = viewWith("Title");
    expect(slashCompletions(ctx(view))).toBeNull(); // no typed trigger by default
    openCommandMenu(view);
    type(view, " he");
    const r = slashCompletions(ctx(view));
    expect(r?.from).toBe(5);
    expect(await pick(view, r, "Heading 1")).toBe("Title\n# ");
    type(view, " more");
    expect(slashCompletions(ctx(view))).toBeNull();
  });

  it("closes when the cursor leaves the line", () => {
    const view = viewWith("one\ntwo", { cursor: 3 });
    openCommandMenu(view);
    expect(view.state.field(commandMenuAnchor)).toBe(3);
    view.dispatch({ selection: { anchor: 6 } });
    expect(view.state.field(commandMenuAnchor)).toBeNull();
  });

  it("moves vaults off the old typed / once, keeping a trigger the user chose", () => {
    const q = (raw: unknown) =>
      (migrateTriggers(raw) as { quickCommands: Record<string, unknown> }).quickCommands;
    expect(q({ quickCommands: { slashTrigger: "/" } })).toMatchObject({
      slashTrigger: "",
      triggerVersion: 2,
    });
    expect(q({ quickCommands: { slashTrigger: ";" } }).slashTrigger).toBe(";");
    // Chosen again after the move: kept.
    expect(q({ quickCommands: { slashTrigger: "/", triggerVersion: 2 } }).slashTrigger).toBe("/");
    expect(migrateTriggers({})).toEqual({});
  });
});

describe("@@ dates and notes", () => {
  const tomorrow = () => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  };

  it("links the daily note for a date (in the daily folder), or a note by name", async () => {
    const t = formatDate(tomorrow(), "YYYY-MM-DD");
    let view = viewWith("Meet @@tom");
    expect(await pick(view, mentionCompletions(ctx(view)), "Tomorrow")).toBe(
      `Meet [[Daily/${t}|${t}]]`,
    );
    view = viewWith("Meet @@tom", { cfg: { dailyFolder: "" } });
    expect(await pick(view, mentionCompletions(ctx(view)), "Tomorrow")).toBe(`Meet [[${t}]]`);
    view = viewWith("See @@bio");
    expect(await pick(view, mentionCompletions(ctx(view)), "Biology")).toBe("See [[Biology]]");
    const in3 = new Date();
    const three = formatDate(
      new Date(in3.getFullYear(), in3.getMonth(), in3.getDate() + 3),
      "YYYY-MM-DD",
    );
    view = viewWith("Due @@in 3 days");
    expect(await pick(view, mentionCompletions(ctx(view)), "in 3 days")).toBe(
      `Due [[Daily/${three}|${three}]]`,
    );
    view = viewWith("On @@2026-12-25");
    expect(await pick(view, mentionCompletions(ctx(view)), "2026-12-25")).toBe(
      "On [[Daily/2026-12-25|2026-12-25]]",
    );
  });

  it("writes the path when two notes share a name", async () => {
    const notes = [
      { path: "School/Biology.md", name: "Biology", title: null, aliases: [] },
      { path: "Archive/Biology.md", name: "Biology", title: null, aliases: [] },
      { path: "Plan.md", name: "Plan", title: null, aliases: [] },
    ];
    expect(linkTargetFor("Archive/Biology.md", notes)).toBe("Archive/Biology");
    expect(linkTargetFor("Plan.md", notes)).toBe("Plan");
    const view = viewWith("See @@bio", { notes });
    const r = mentionCompletions(ctx(view));
    const opt = r!.options.find((o) => o.detail === "Archive")!;
    (opt.apply as (v: EditorView, c: Completion, f: number, t: number) => void)(
      view,
      opt,
      r!.from,
      9,
    );
    expect(view.state.doc.toString()).toBe("See [[Archive/Biology]]");
  });

  it("opens a missing daily note from a link in the daily folder, from the daily template", async () => {
    expect(dailyDateOf("Daily/2026-12-25")?.getDate()).toBe(25);
    expect(dailyDateOf("2026-12-25")?.getMonth()).toBe(11);
    expect(dailyDateOf("Notes/2026-12-25")).toBeNull();
    expect(dailyDateOf("Biology")).toBeNull();
    useAppStore.setState({ vault: { root: "/v", name: "v" }, notes: [] });
    await followLink("Daily/2026-12-25|2026-12-25", "Plan.md");
    expect((await h.b.readFile("Daily/2026-12-25.md")).content).toContain(
      "# Friday, December 25, 2026",
    );
    expect(useAppStore.getState().activePath).toBe("Daily/2026-12-25.md");
    // A heading in the link is where the new note opens, not the template's cursor.
    useAppStore.setState({ notes: [] });
    await followLink("Daily/2026-12-24#Notes|Notes", "Plan.md");
    expect(useAppStore.getState().activePath).toBe("Daily/2026-12-24.md");
    expect(useAppStore.getState().pendingTarget).toEqual({
      path: "Daily/2026-12-24.md",
      heading: "Notes",
    });
  });

  it("writes a due date on a task line, and ignores @@ inside words", async () => {
    const view = viewWith("- [ ] Call Ada @@tom");
    expect(await pick(view, mentionCompletions(ctx(view)), "Tomorrow")).toBe(
      `- [ ] Call Ada 📅 ${formatDate(tomorrow(), "YYYY-MM-DD")}`,
    );
    expect(mentionCompletions(ctx(viewWith("ada@@x")))).toBeNull();
  });
});

describe("review fixes", () => {
  it("makes a date link vault-absolute only when another note could match it", async () => {
    const day = new Date(2026, 11, 25);
    const ref = (path: string) => ({ path, name: "2026-12-25", title: null, aliases: [] });
    expect(dailyLink(day, "YYYY-MM-DD", "Daily", [ref("Daily/2026-12-25.md")])).toBe(
      "[[Daily/2026-12-25|2026-12-25]]",
    );
    expect(dailyLink(day, "YYYY-MM-DD", "Daily", [ref("Notes/2026-12-25.md")])).toBe(
      "[[Daily/2026-12-25|2026-12-25]]",
    );
    const dup = [ref("Daily/2026-12-25.md"), ref("Archive/Daily/2026-12-25.md")];
    expect(dailyLink(day, "YYYY-MM-DD", "Daily", dup)).toBe("[[/Daily/2026-12-25|2026-12-25]]");
    expect(dailyLink(day, "YYYY-MM-DD", "", [ref("Old/2026-12-25.md")])).toBe(
      "[[/2026-12-25|2026-12-25]]",
    );
    expect(dailyLink(day, "YYYY-MM-DD", "")).toBe("[[2026-12-25]]");
    // A note with that date as an alias would capture the bare link.
    const meeting = { path: "Meeting.md", name: "Meeting", title: null, aliases: ["2026-12-25"] };
    expect(dailyLink(day, "YYYY-MM-DD", "", [meeting])).toBe("[[/2026-12-25|2026-12-25]]");
    await h.b.writeFile("Meeting.md", "---\naliases: [2026-12-25]\n---\n");
    expect(await h.b.resolveLink("/2026-12-25", "Plan.md")).toBeNull();
    // Following it from inside the archive opens the real daily note.
    await h.b.writeFile("Daily/2026-12-25.md", "real");
    await h.b.writeFile("Archive/Daily/2026-12-25.md", "old");
    expect(await h.b.resolveLink("/Daily/2026-12-25", "Archive/Daily/Plan.md")).toBe(
      "Daily/2026-12-25.md",
    );
  });

  it("keeps links absolute and reachable when a note is renamed", async () => {
    await h.b.writeFile("Biology.md", "");
    await h.b.writeFile("School/Biology.md", "");
    await h.b.writeFile("School/Chemistry.md", "");
    await h.b.writeFile("School/Plan.md", "[[/Biology]] and [[Idea]]");
    await h.b.writeFile("Idea.md", "");
    await h.b.renameEntry("Biology.md", "Chemistry.md");
    await h.b.renameEntry("Idea.md", "Physics.md");
    expect((await h.b.readFile("School/Plan.md")).content).toBe("[[/Chemistry]] and [[Physics]]");
    await h.b.writeFile("School/Maths.md", "");
    await h.b.writeFile("Ref.md", "");
    await h.b.writeFile("School/Ref2.md", "[[Ref]]");
    await h.b.renameEntry("Ref.md", "Maths.md");
    expect((await h.b.readFile("School/Ref2.md")).content).toBe("[[/Maths]]");
  });

  it("treats a /path daily target as exact: root is not the daily folder", () => {
    const cfg = { folder: "Daily", format: "YYYY-MM-DD", template: "", openOnStartup: false };
    expect(dailyDateOf("/2026-12-25", cfg)).toBeNull();
    expect(dailyDateOf("/Daily/2026-12-25", cfg)?.getDate()).toBe(25);
    expect(dailyDateOf("/2026-12-25", { ...cfg, folder: "" })?.getDate()).toBe(25);
  });

  it("offers a block that sits above a heading the cursor is in", async () => {
    const view = viewWith("Alpha idea.\n\n# See ((alpha");
    const r = await blockCompletions(ctx(view));
    expect(r?.options.map((o) => o.label)).toEqual(["Alpha idea."]);
  });

  it("doesn't close an escaped \\$$", () => {
    const view = viewWith("cost \\$", { extra: [math] });
    const at = view.state.doc.length;
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((f) => f(view, at, at, "$", () => view.state.update({})));
    expect(handled).toBe(false);
  });

  it("links a duplicate-named root note with a vault-absolute path", async () => {
    const notes = [
      "Biology.md",
      "School/Biology.md",
      "X/School/Biology.md",
      "Other/Biology.md",
    ].map((path) => ({ path, name: "Biology", title: null, aliases: [] }));
    expect(linkTargetFor("Biology.md", notes)).toBe("/Biology");
    expect(linkTargetFor("School/Biology.md", notes)).toBe("/School/Biology");
    expect(linkTargetFor("Other/Biology.md", notes)).toBe("Other/Biology");
    await h.b.writeFile("Biology.md", "root");
    await h.b.writeFile("School/Plan.md", "x");
    await h.b.writeFile("School/Biology.md", "school");
    expect(await h.b.resolveLink("/Biology", "School/Plan.md")).toBe("Biology.md");
    expect(await h.b.resolveLink("Biology", "School/Plan.md")).toBe("School/Biology.md");
    expect(await h.b.resolveLink("/Missing", "School/Plan.md")).toBeNull();
  });

  it("recognises daily links with month names", () => {
    const cfg = { folder: "Daily", format: "MMMM D, YYYY", template: "", openOnStartup: false };
    expect(dailyDateOf("Daily/October 8, 2026", cfg)?.getMonth()).toBe(9);
    expect(dailyDateOf("Daily/Smarch 8, 2026", cfg)).toBeNull();
    const short = { ...cfg, format: "ddd D MMM YYYY" };
    expect(dailyDateOf("Daily/Thu 8 Oct 2026", short)?.getDate()).toBe(8);
  });

  it("writes a due date on numbered task lines too", async () => {
    for (const line of ["1. [ ] Work @@tom", "2) [x] Work @@tom"]) {
      const view = viewWith(line);
      expect(await pick(view, mentionCompletions(ctx(view)), "Tomorrow")).toContain("📅 ");
    }
  });

  it("relocates a block by its full text and refuses an ambiguous one", () => {
    const doc = "Overview\nof Alpha.\n\nOverview\nof Beta.\n";
    const beta = listBlocks(doc)[1]!;
    // Beta moved; Alpha (same first line) must not be picked instead.
    expect(relocateBlock("Intro.\n\n" + doc, beta)?.text).toBe("Overview of Beta.");
    expect(relocateBlock("Overview\nof Alpha.\n", beta)).toBeNull();
    const twin = "Same.\n\nSame.\n";
    const second = listBlocks(twin)[1]!;
    expect(relocateBlock(twin, second)?.pos).toBe(second.pos);
    expect(relocateBlock("X.\n\n" + twin, second)).toBeNull();
  });

  it("searches blocks in .MD notes too", async () => {
    await h.b.writeFile("Other.MD", "Mitochondria in caps land.\n");
    const r = await blockCompletions(ctx(viewWith("((caps land")));
    expect(r?.options.map((o) => o.label)).toEqual(["Mitochondria in caps land."]);
  });

  it("only suggests property keys that can be written inline", async () => {
    await h.b.writeFile("Rated.md", "---\nrating.score: 5\nrating: 4\n---\n");
    const view = viewWith("::rat");
    const r = await propertyCompletions(ctx(view));
    // `rating.score` is left out; the typed text is still offered as a new key.
    expect(r?.options.map((o) => o.label)).toEqual(["rating", "rat"]);
    expect(inlineProperties("rating.score:: 5")).toEqual({});
  });

  it("reads inline properties on CRLF lines", () => {
    expect(inlineProperties("status:: done\r\nowner:: Ada\r\n")).toEqual({
      status: "done",
      owner: "Ada",
    });
  });

  it("doesn't let a $$ in indented code pair with real math", async () => {
    await loadKatex();
    const view = viewWith("Text\n\n    $$ literal\n\n$$x^2$$\n\nend", { extra: [math] });
    expect(view.dom.querySelectorAll(".cm-math-display .katex")).toHaveLength(1);
  });

  it("offers a date typed after @@ opened, and only real dates", () => {
    const r = mentionCompletions(ctx(viewWith("@@")))!;
    const valid = r.validFor as (t: string) => boolean;
    expect(valid("tom")).toBe(true);
    expect(valid("2026-12")).toBe(false); // re-run, so the typed date gets offered
    const later = mentionCompletions(ctx(viewWith("@@2026-12-25")))!;
    expect(later.options[0]!.label).toBe("2026-12-25");
    expect(typedDate("2026-02-30")).toBeNull();
    expect(typedDate("2026-13-01")).toBeNull();
    expect(typedDate("2028-02-29")?.getDate()).toBe(29);
  });

  it("follows daily links whose format has folders", () => {
    const cfg = { folder: "Daily", format: "YYYY/MM/DD", template: "", openOnStartup: false };
    expect(dailyDateOf("Daily/2026/10/08", cfg)?.getDate()).toBe(8);
    expect(dailyDateOf("2026/10/08", cfg)?.getMonth()).toBe(9);
    expect(dailyDateOf("Notes/2026/10/08", cfg)).toBeNull();
    expect(dailyDateOf("10/08", cfg)).toBeNull();
  });

  it("keeps a ( typed before the (( trigger", async () => {
    const view = viewWith("(((cells div");
    const r = await blockCompletions(ctx(view));
    expect(await pick(view, r, "Cells divide")).toBe("([[Biology#^cell1]]");
  });

  it("finds inline properties with prop: search in the memory backend", async () => {
    const hits = await h.b.search("prop:status=done");
    expect(hits.map((x) => x.path)).toEqual(["Projects/Alpha.md"]);
  });
});

describe("(( blocks", () => {
  it("links a block in another note, adding its id there", async () => {
    const view = viewWith("Remember ((mitochondria");
    const r = await blockCompletions(ctx(view));
    expect(r?.options.map((o) => o.detail)).toEqual(["School/Biology · new id"]);
    const text = await pick(view, r, "Mitochondria make energy for the cell.");
    const id = /\[\[Biology#\^([a-z0-9]+)\]\]$/.exec(text)?.[1];
    expect(text).toMatch(/^Remember \[\[Biology#\^[a-z0-9]+\]\]$/);
    expect((await h.b.readFile("School/Biology.md")).content).toContain(`for the cell. ^${id}`);
  });

  it("keeps what's typed while the id is being added in the other note", async () => {
    const view = viewWith("Remember ((mitochondria");
    const r = await blockCompletions(ctx(view));
    const opt = r!.options[0]!;
    const apply = opt.apply as (
      v: EditorView,
      c: Completion,
      f: number,
      t: number,
    ) => Promise<void>;
    const pending = apply(view, opt, r!.from, view.state.doc.length);
    type(view, " and more"); // typed before the file write finishes
    await pending;
    expect(view.state.doc.toString()).toMatch(/^Remember \[\[Biology#\^[a-z0-9]+\]\] and more$/);
  });

  it("finds the block again if the note changed after it was listed", async () => {
    const view = viewWith("((mitochondria");
    const r = await blockCompletions(ctx(view));
    // Another editor adds a paragraph above it before the menu item is chosen.
    const file = await h.b.readFile("School/Biology.md");
    await h.b.writeFile(
      "School/Biology.md",
      file.content.replace("# Bio\n", "# Bio\n\nNew intro.\n"),
    );
    const text = await pick(view, r, "Mitochondria make energy for the cell.");
    const id = /\^([a-z0-9]+)\]\]$/.exec(text)![1];
    const after = (await h.b.readFile("School/Biology.md")).content;
    expect(after).toContain("New intro.\n");
    expect(after).toContain(`for the cell. ^${id}`);
  });

  it("matches words anywhere in a paragraph, not just its first line", async () => {
    await h.b.writeFile("Notes/Intro.md", "A general introduction\nRibosomes build proteins.\n");
    const view = viewWith("((ribosomes");
    const r = await blockCompletions(ctx(view));
    expect(r?.options.map((o) => o.label)).toEqual(["A general introduction"]);
  });

  it("shows block text without Markdown marks", () => {
    expect(blockPreview("This is **demo** and `code` see [[Note|the note]] or [x](http://y)")).toBe(
      "This is demo and code see the note or x",
    );
    expect(blockPreview("a".repeat(100))).toHaveLength(72);
  });

  it("reuses an existing id without touching the file", async () => {
    const before = (await h.b.readFile("School/Biology.md")).content;
    const view = viewWith("((cells div");
    expect(await pick(view, await blockCompletions(ctx(view)), "Cells divide")).toBe(
      "[[Biology#^cell1]]",
    );
    expect((await h.b.readFile("School/Biology.md")).content).toBe(before);
  });

  it("links a block in this note in one edit, but never the block being typed in", async () => {
    const doc = "Alpha idea here.\n\nSee ((alpha";
    const view = viewWith(doc);
    const r = await blockCompletions(ctx(view));
    expect(r?.options.map((o) => o.label)).toEqual(["Alpha idea here."]);
    const text = await pick(view, r, "Alpha idea here.");
    const id = /\^([a-z0-9]+)\n/.exec(text)?.[1];
    expect(text).toBe(`Alpha idea here. ^${id}\n\nSee [[Plan#^${id}]]`);
    expect(view.state.selection.main.head).toBe(text.length);
  });
});

describe(":: inline properties", () => {
  it("suggests keys used in the vault, most used first, at a line start", async () => {
    const view = viewWith("- ::");
    const r = await propertyCompletions(ctx(view));
    expect(r?.options.map((o) => [o.label, o.detail])).toEqual([
      ["status", "2 notes"],
      ["owner", "1 note"],
      ["priority", "1 note"],
    ]);
    expect(await pick(view, r, "status")).toBe("- status:: ");
    expect(await propertyCompletions(ctx(viewWith("some text ::st")))).toBeNull();
  });

  it("ranks an existing key above a new one with the typed text", async () => {
    const view = viewWith("::sta", { sources: [propertyCompletions] });
    startCompletion(view);
    await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
    expect(currentCompletions(view.state).map((c) => c.label)).toEqual(["status", "sta"]);
    acceptCompletion(view);
    expect(view.state.doc.toString()).toBe("status:: ");
  });

  it("offers a new key for what's typed", async () => {
    const view = viewWith("::mood");
    const r = await propertyCompletions(ctx(view));
    expect(r?.options[0]).toMatchObject({ label: "mood", detail: "new property" });
    expect(await pick(view, r, "mood")).toBe("mood:: ");
  });

  it("parses inline properties like the indexer (frontmatter and code excluded)", () => {
    expect(
      inlineProperties(
        "---\na: 1\n---\nstatus:: done\n- [ ] owner:: Ada\n```\nx:: 1\n```\nhttps://x.y\n9lives:: no\n",
      ),
    ).toEqual({ status: "done", owner: "Ada" });
  });

  it("reads and completes properties in every list and task form, like the indexer", async () => {
    expect(
      inlineProperties("* [ ] a:: 1\n+ [x] b:: 2\n1. c:: 3\n2) [X] d:: 4\n*e:: no\n- [ ]f:: no\n"),
    ).toEqual({ a: "1", b: "2", c: "3", d: "4" });
    for (const line of ["* [ ] ::st", "+ ::st", "1. ::st", "2) [x] ::st"]) {
      const view = viewWith(line);
      expect(await pick(view, await propertyCompletions(ctx(view)), "status"), line).toBe(
        line.replace("::st", "status:: "),
      );
    }
  });
});

describe("{{ template variables", () => {
  it("inserts the variable in a template, and the value in a note", async () => {
    let view = viewWith("Due {{da", { path: "Templates/Meeting.md" });
    let r = templateCompletions(ctx(view));
    expect(r?.options.map((o) => o.label)).toContain("cursor");
    expect(await pick(view, r, "date")).toBe("Due {{date}}");

    view = viewWith("Due {{da}}", { cursor: 8 });
    r = templateCompletions(ctx(view));
    expect(r?.options.map((o) => o.label)).not.toContain("cursor");
    expect(await pick(view, r, "date")).toBe(`Due ${formatDate(new Date(), "YYYY-MM-DD")}`);
    view = viewWith("# {{ti");
    expect(await pick(view, templateCompletions(ctx(view)), "title")).toBe("# Plan");
  });

  it("puts the cursor inside a prompt", async () => {
    const view = viewWith("{{pr", { path: "Templates/Meeting.md" });
    expect(await pick(view, templateCompletions(ctx(view)), "prompt")).toBe("{{prompt:}}");
    expect(view.state.selection.main.head).toBe(9);
  });
});

describe("$$ math", () => {
  it("finds $$…$$ spans, skipping escaped and empty ones", () => {
    expect(findMath(String.raw`a $$x^2$$ b \$$not math and $$ $$`)).toEqual([
      { from: 2, to: 9, tex: "x^2", delim: 2 },
    ]);
    // An empty, just auto-closed `$$$$` doesn't swallow the next equation's `$$`.
    expect(findMath("$$$$\n\n$$x^2$$")).toEqual([{ from: 6, to: 13, tex: "x^2", delim: 2 }]);
  });

  it("doesn't let a $$ inside code pair with real math", () => {
    expect(findMath("Use `$$` like this:\n\n$$x^2$$\n")).toEqual([
      { from: 21, to: 28, tex: "x^2", delim: 2 },
    ]);
    expect(findMath("```\n$$a\n```\n$$b$$")).toEqual([{ from: 12, to: 17, tex: "b", delim: 2 }]);
  });

  it("renders display and inline math with KaTeX unless the cursor is in it", async () => {
    await loadKatex();
    const doc = "$$E = mc^2$$\n\nInline $$a+b$$ here, `$$code$$`.\n\nend";
    const view = viewWith(doc, { extra: [math] });
    expect(view.dom.querySelectorAll(".cm-math-display .katex")).toHaveLength(1);
    expect(view.dom.querySelectorAll(".cm-math:not(.cm-math-display) .katex")).toHaveLength(1);
    view.dispatch({ selection: { anchor: 3 } });
    expect(view.dom.querySelectorAll(".cm-math-display")).toHaveLength(0);
  });

  it("closes $$ as it's typed", () => {
    const view = viewWith("x $", { extra: [math] });
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((f) => f(view, 3, 3, "$", () => view.state.update({})));
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe("x $$$$");
    expect(view.state.selection.main.head).toBe(4);
  });

  it("steps over the closing $$ when it's typed by hand", () => {
    const view = viewWith("$$x$$", { cursor: 3, extra: [math] });
    const typeDollar = () =>
      view.state.facet(EditorView.inputHandler).some((f) => {
        const at = view.state.selection.main.head;
        return f(view, at, at, "$", () => view.state.update({}));
      });
    expect(typeDollar()).toBe(true);
    expect(typeDollar()).toBe(true);
    expect(view.state.doc.toString()).toBe("$$x$$");
    expect(view.state.selection.main.head).toBe(5);
  });

  it("steps over the closing $$ after a $$ in indented code", () => {
    const doc = "    $$\n\n$$x$$";
    const view = viewWith(doc, { cursor: doc.length - 2, extra: [math] });
    const at = view.state.selection.main.head;
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((f) => f(view, at, at, "$", () => view.state.update({})));
    expect(handled).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
    expect(view.state.selection.main.head).toBe(at + 1);
  });

  it("types a $ before an existing equation instead of stepping into it", () => {
    const view = viewWith("$$x$$", { cursor: 0, extra: [math] });
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((f) => f(view, 0, 0, "$", () => view.state.update({})));
    expect(handled).toBe(false); // left to the default input: a plain `$`
    expect(view.state.selection.main.head).toBe(0);
  });

  it("ends a code fence only on a matching fence line", () => {
    const doc = "````md\n```\nstatus:: done\n```\n````\nowner:: Ada\n";
    expect(inlineProperties(doc)).toEqual({ owner: "Ada" });
    expect(inlineProperties("~~~\na:: 1\n```\nb:: 2\n~~~\nc:: 3")).toEqual({ c: "3" });
  });

  it("keeps decorations on cursor moves that don't enter math", async () => {
    await loadKatex();
    const view = viewWith("$$a$$\n\nplain text here", { extra: [math] });
    const before = view.dom.querySelector(".cm-math");
    view.dispatch({ selection: { anchor: 10 } });
    view.dispatch({ selection: { anchor: 12 } });
    expect(view.dom.querySelector(".cm-math")).toBe(before);
  });
});

describe("command menu icons and Markdown hints", () => {
  const render = (c: Completion) =>
    commandMenuRender.map((r) => r.render(c)).filter((n): n is HTMLElement => n !== null);

  it("gives every command an icon instead of the key glyph, and its Markdown on the right", () => {
    const view = viewWith("");
    openCommandMenu(view);
    const r = slashCompletions(ctx(view))!;
    for (const o of r.options) {
      expect(o.type).toBe("command");
      expect(render(o)[0]?.querySelector("svg")).not.toBeNull();
    }
    const hint = (label: string) =>
      render(r.options.find((o) => o.label === label)!).find((n) => n.tagName === "KBD")
        ?.textContent;
    expect(hint("Heading 1")).toBe("#");
    expect(hint("Heading 3")).toBe("###");
    expect(hint("Heading 6")).toBe("######");
    expect(hint("Bulleted list")).toBe("-");
    expect(hint("Embed note")).toBe("![[");
    expect(hint("Insert template…")).toBeUndefined();
  });

  it("gives custom commands an icon too, and leaves other menus alone", () => {
    const view = viewWith("", {
      cfg: { custom: [{ label: "Signature", insert: "— Me" }] },
    });
    openCommandMenu(view);
    const custom = slashCompletions(ctx(view))!.options.find((o) => o.label === "Signature")!;
    expect(render(custom).map((n) => n.className)).toEqual([
      "cm-commandIcon",
      "cm-commandDescription",
    ]);
    expect(render(custom)[1]!.textContent).toBe("— Me");
    expect(render({ label: "Biology", type: "text" })).toEqual([]);
  });
});

describe("command menu sections", () => {
  const sectionOf = (c: Completion) =>
    typeof c.section === "string" ? c.section : c.section?.name;

  it("orders every skill under the human's categories, retaining overrides and custom skills", async () => {
    const original = useSkills.getState().skills;
    const override = {
      ...BUILTIN_SKILLS.find((s) => s.id === "teach-the-ai")!,
      title: "My student",
    };
    const custom = { ...override, id: "my-skill", title: "My custom skill" };
    useSkills.setState({
      skills: [...BUILTIN_SKILLS.filter((s) => s.id !== override.id), override, custom],
    });
    const view = viewWith("", { extra: [commandMenuTabs] });
    try {
      openCommandMenu(view);
      await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
      const shown = currentCompletions(view.state).filter((c) => c.detail?.startsWith("/"));
      const groups = new Map<string, string[]>();
      for (const c of shown) {
        const section = sectionOf(c)!;
        groups.set(section, [...(groups.get(section) ?? []), c.label]);
      }
      expect([...groups]).toEqual([
        ["Skills · Notes & summaries", ["AI notes", "Summary"]],
        [
          "Skills · Learn & understand",
          ["Tutor", "Socratic tutor", "Teach me", "My student", "Example"],
        ],
        [
          "Skills · Practice & remember",
          ["Practice test", "Flash cards", "Mnemonic", "Make it stick"],
        ],
        ["Skills · Visualize & present", ["Mind map", "Infographic", "Slide Deck"]],
        ["Skills · Plan & collaborate", ["Grill me", "Handoff"]],
        ["Skills · Other skills", ["My custom skill"]],
      ]);
      expect(menuSections(view.state)?.filter((s) => s.name === "Skills")).toHaveLength(1);
      const skillsTab = view.dom.querySelector<HTMLElement>('[data-section="Skills"]')!;
      skillsTab.click();
      expect(currentCompletions(view.state)[selectedCompletionIndex(view.state)!]?.label).toBe(
        "AI notes",
      );
      expect(
        [...view.dom.querySelectorAll<HTMLElement>("[data-skill-category]")].map(
          (el) => el.textContent,
        ),
      ).toEqual([
        "Notes & summaries",
        "Learn & understand",
        "Practice & remember",
        "Visualize & present",
        "Plan & collaborate",
        "Other skills",
      ]);
      type(view, "My student");
      await vi.waitFor(() =>
        expect(currentCompletions(view.state).map((c) => c.label)).toEqual(["My student"]),
      );
      expect(sectionOf(currentCompletions(view.state)[0]!)).toBe("Filtered results");
      expect(menuSections(view.state)).toBeNull();
    } finally {
      view.destroy();
      useSkills.setState({ skills: original });
    }
  });

  it("puts every built-in command in exactly one section", () => {
    const ids = COMMAND_GROUPS.flatMap((g) => g.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(SLASH_COMMANDS.map((c) => c.id).sort());
  });

  it("shows Notion-style sections in their set order until something is typed", async () => {
    const view = viewWith("", {
      cfg: { custom: [{ label: "Signature", insert: "— Me" }] },
    });
    openCommandMenu(view);
    await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
    const shown = currentCompletions(view.state);
    expect(shown.slice(0, 4).map((c) => c.label)).toEqual(["Text", "AI", "Heading 1", "Heading 2"]);
    expect([...new Set(shown.map(sectionOf))]).toEqual([
      "Basic blocks",
      "Text style",
      "Links",
      "Media",
      "Insert",
      "Diagrams and pen",
      "Study",
      "Layout",
      "Custom",
      "Skills · Notes & summaries",
      "Skills · Learn & understand",
      "Skills · Practice & remember",
      "Skills · Visualize & present",
      "Skills · Plan & collaborate",
      // Matt Pocock's skills, bundled and listed before they're added to the vault (T-262).
      "Skills · Matt Pocock",
    ]);
    expect(
      shown.filter((c) => sectionOf(c) === "Skills · Matt Pocock").map((c) => c.detail),
    ).toEqual(expect.arrayContaining(["/tdd", "/grill-me-pocock", "/diagnosing-bugs"]));

    type(view, "list");
    await vi.waitFor(() => {
      const now = currentCompletions(view.state);
      expect(now.map((c) => c.label)).toContain("Bulleted list");
      expect(now.every((c) => sectionOf(c) === "Filtered results")).toBe(true);
    });

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length },
      userEvent: "delete.backward",
    });
    await vi.waitFor(() =>
      expect(sectionOf(currentCompletions(view.state)[0]!)).toBe("Basic blocks"),
    );
  });

  it("has a jump bar of its sections with icons; ← → jump between them, ↑ ↓ stay in the list", async () => {
    const view = viewWith("", { extra: [commandMenuTabs] });
    openCommandMenu(view);
    await vi.waitFor(() => expect(menuSections(view.state)?.length).toBeGreaterThan(5));
    const sections = menuSections(view.state)!;
    expect(sections.map((s) => s.name).slice(0, 3)).toEqual([
      "Basic blocks",
      "Text style",
      "Links",
    ]);
    // The bar is drawn in the menu, one tab per section, each with its icon.
    await vi.waitFor(() =>
      expect(view.dom.querySelectorAll(".cm-commandTabs .cm-commandTab").length).toBe(
        sections.length,
      ),
    );
    const tabs = [...view.dom.querySelectorAll<HTMLElement>(".cm-commandTab")];
    expect(tabs.every((t) => t.querySelector("svg"))).toBe(true);
    expect(tabs[0]).toHaveAttribute("aria-current", "true");
    // The section headings in the list have their icons too.
    expect(view.dom.querySelector("completion-section.cm-commandSection svg")).not.toBeNull();

    const key = (k: string) =>
      view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    key("ArrowRight");
    expect(selectedCompletionIndex(view.state)).toBe(sections[1]!.index);
    expect(sectionOf(currentCompletions(view.state)[sections[1]!.index]!)).toBe("Text style");
    key("ArrowDown");
    expect(selectedCompletionIndex(view.state)).toBe(sections[1]!.index + 1);
    key("ArrowLeft");
    expect(selectedCompletionIndex(view.state)).toBe(sections[0]!.index);
    key("ArrowLeft"); // wraps to the last section
    expect(selectedCompletionIndex(view.state)).toBe(sections[sections.length - 1]!.index);
    await vi.waitFor(() =>
      expect(view.dom.querySelectorAll(".cm-commandTab")[sections.length - 1]).toHaveAttribute(
        "aria-current",
        "true",
      ),
    );
    // A click on a tab jumps there too.
    view.dom.querySelectorAll<HTMLElement>(".cm-commandTab")[2]!.click();
    expect(selectedCompletionIndex(view.state)).toBe(sections[2]!.index);

    // While filtering there's one section: no bar, and ← → move the cursor as usual.
    type(view, "list");
    await vi.waitFor(() => expect(menuSections(view.state)).toBeNull());
    await vi.waitFor(() => expect(view.dom.querySelector(".cm-commandTabs")).toBeNull());
    const before = view.state.selection.main.head;
    expect(jumpSection(view, 1)).toBe(false);
    expect(view.state.selection.main.head).toBe(before);
    view.destroy();
  });

  it("keeps the menu open when several letters arrive before it re-ranks", async () => {
    const view = viewWith("");
    openCommandMenu(view);
    await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
    for (const ch of "head") type(view, ch);
    await vi.waitFor(() =>
      expect(currentCompletions(view.state).map((c) => c.label)).toEqual([
        "Heading 1",
        "Heading 2",
        "Heading 3",
        "Heading 4",
        "Heading 5",
        "Heading 6",
        "Toggle heading 1",
        "Toggle heading 2",
        "Toggle heading 3",
        "Toggle heading 4",
        "Toggle heading 5",
        "Toggle heading 6",
      ]),
    );
  });
});

describe("command menu: digits pick a heading level", () => {
  it("lists Heading N then Toggle heading N for 1 to 6, and Enter makes the heading", async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const view = viewWith("");
      openCommandMenu(view);
      await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
      type(view, String(n));
      await vi.waitFor(() =>
        expect(currentCompletions(view.state).map((c) => c.label)).toEqual([
          `Heading ${n}`,
          `Toggle heading ${n}`,
        ]),
      );
      acceptCompletion(view);
      expect(view.state.doc.toString()).toBe(`${"#".repeat(n)} `);
    }
  });

  it("works after a typed trigger and offers Turn into on a line with text", () => {
    const view = viewWith("Plan /2", { cfg: { slashTrigger: "/" } });
    const r = slashCompletions(ctx(view))!;
    expect(r.options.map((o) => [o.label, o.detail])).toEqual([
      ["Heading 2", undefined],
      ["Heading 2", TURN_INTO],
      ["Toggle heading 2", undefined],
      ["Toggle heading 2", TURN_INTO],
    ]);
    expect(r.validFor).toBeInstanceOf(Function);
    const valid = r.validFor as (t: string) => boolean;
    expect([valid("2"), valid("2 "), valid("3"), valid("2h"), valid("")]).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("leaves other numbers and disabled headings alone", () => {
    const shown = (doc: string, disabled: string[] = []) =>
      slashCompletions(ctx(viewWith(doc, { cfg: { slashTrigger: "/", disabled } })))!.options.map(
        (o) => o.label,
      );
    expect(shown("/7")).not.toContain("Heading 7");
    expect(shown("/7").length).toBeGreaterThan(2); // an ordinary fuzzy query
    expect(shown("/3", ["h3"])).toEqual(["Toggle heading 3"]);
  });
});

describe("command menu: new blocks, Turn into and descriptions", () => {
  const render = (c: Completion) =>
    commandMenuRender.map((r) => r.render(c)).filter((n): n is HTMLElement => n !== null);

  /** Open the menu at the end of `doc`, type `query`, and pick `label` (with `detail`). */
  async function run(doc: string, query: string, label: string, detail?: string) {
    const view = viewWith(doc);
    openCommandMenu(view);
    type(view, query);
    const r = slashCompletions(ctx(view))!;
    const opt = r.options.find((o) => o.label === label && o.detail === detail);
    if (!opt) throw new Error(`no ${label} ${detail ?? ""}`);
    const apply = opt.apply as (v: EditorView, c: Completion, f: number, t: number) => unknown;
    await apply(view, opt, r.from, view.state.selection.main.head);
    const { from, to, head } = view.state.selection.main;
    return {
      doc: view.state.doc.toString(),
      cursor: head,
      selected: view.state.sliceDoc(from, to),
    };
  }

  it("turns the current line into another block, keeping its text", async () => {
    expect((await run("Title ", "head", "Heading 1", TURN_INTO)).doc).toBe("# Title");
    expect((await run("- milk ", "task", "Task", TURN_INTO)).doc).toBe("- [ ] milk");
    expect((await run("## Old ", "text", "Text", TURN_INTO)).doc).toBe("Old");
    expect((await run("Plan ", "toggle h", "Toggle heading 2", TURN_INTO)).doc).toBe(
      "> [!toggle|h2]+ Plan",
    );
    expect((await run("> [!toggle|h1]- Plan ", "bul", "Bulleted list", TURN_INTO)).doc).toBe(
      "- Plan",
    );
  });

  it("offers one Code block, which starts below with the cursor where the language goes", async () => {
    const view = viewWith("x = 1 ");
    openCommandMenu(view);
    type(view, "code");
    const labels = slashCompletions(ctx(view))!.options.map((o) => [o.label, o.detail]);
    expect(labels.filter(([l]) => l === "Code block")).toEqual([["Code block", undefined]]);
    expect(labels.some(([l]) => /\w code block$/.test(l!))).toBe(false); // no per-language rows
    const below = await run("x = 1 ", "code", "Code block");
    expect(below.doc).toBe("x = 1\n```\n```");
    expect(below.cursor).toBe("x = 1\n```".length);
    const empty = await run("", "code", "Code block");
    expect(empty).toMatchObject({ doc: "```\n```", cursor: 3 });
  });

  it("inserts the Quote callout with the caret after TITLE", async () => {
    const title = "> [!NOTE] TITLE";
    const quote = "> [!NOTE] TITLE\n> Contents";
    expect(await run("", "quote", "Quote")).toMatchObject({
      doc: quote,
      cursor: title.length,
      selected: "",
    });
    expect(await run("Notes ", "quote", "Quote")).toMatchObject({
      doc: `Notes\n${quote}`,
      cursor: `Notes\n${title}`.length,
    });
    expect(await run("Existing text ", "quote", "Quote", TURN_INTO)).toMatchObject({
      doc: `${title}\n> Existing text`,
      cursor: title.length,
    });
  });

  it("starts a new block under a line with text, or replaces an empty one", async () => {
    expect((await run("Title ", "bul", "Bulleted list")).doc).toBe("Title\n- ");
    expect((await run("", "head", "Heading 2")).doc).toBe("## ");
    expect((await run("- ", "head", "Heading 1")).doc).toBe("# ");
    expect((await run("Notes ", "toggle", "Toggle list")).doc).toBe("Notes\n> [!toggle]+ ");
  });

  it("offers Turn into only while filtering and only when the line has text", () => {
    const turns = (doc: string, query: string) => {
      const view = viewWith(doc);
      openCommandMenu(view);
      if (query) type(view, query);
      return slashCompletions(ctx(view))!.options.filter((o) => o.detail === TURN_INTO);
    };
    expect(turns("Title ", "")).toEqual([]);
    expect(turns("", "head")).toEqual([]);
    expect(turns("- ", "head")).toEqual([]);
    expect(turns("Title ", "head").map((o) => o.label)).toContain("Heading 1");
    // Only blocks can be turned into; a divider or a date can't.
    const labels = turns("Title ", "div").map((o) => o.label);
    expect(labels).not.toContain("Divider");
    expect(labels).not.toContain("Today's date");
  });

  it("lists each Turn into right after its command, like Notion", async () => {
    const view = viewWith("Title ");
    openCommandMenu(view);
    type(view, "head");
    await vi.waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(5));
    expect(
      currentCompletions(view.state)
        .slice(0, 4)
        .map((c) => [c.label, c.detail ?? ""]),
    ).toEqual([
      ["Heading 1", ""],
      ["Heading 1", TURN_INTO],
      ["Heading 2", ""],
      ["Heading 2", TURN_INTO],
    ]);
  });

  it("describes every built-in command under its label", () => {
    const view = viewWith("");
    openCommandMenu(view);
    for (const o of slashCompletions(ctx(view))!.options) {
      const desc = render(o).find((n) => n.className === "cm-commandDescription");
      expect(desc?.textContent, o.label).toBeTruthy();
    }
    expect(SLASH_COMMANDS.every((c) => c.description.length <= 45)).toBe(true);
  });

  it("draws a toggle heading's icon as an arrow with the heading", () => {
    const view = viewWith("");
    openCommandMenu(view);
    const opt = slashCompletions(ctx(view))!.options.find((o) => o.label === "Toggle heading 1")!;
    expect(render(opt)[0]!.querySelectorAll("svg")).toHaveLength(2);
  });
});
