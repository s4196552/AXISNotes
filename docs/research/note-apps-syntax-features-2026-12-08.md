# Note apps: syntax and features compared with AXISNotes (2026-12-08)

The human asked what syntax and features other note apps have, to decide what AXISNotes builds next. This is research only. Nothing was built and no task was started. The human approves which gaps become tasks.

**Apps:** Nuza, Obsidian, Notion, Octarine, Logseq, Joplin, Capacities, Anytype, Inkwell, Tolaria, Verenu, Evernote and NotebookLM.

**Baseline:** AXISNotes on `main` at 0.3.138. Its features come from the code under `src/features/`, `src/lib/` and `src-tauri/src/`, plus [improvements-2026-11-25.md](improvements-2026-11-25.md), the suite landscape report (`docs/research/suite-landscape-2026-09-30.md` on `agent/codex/T-042`), `.agents/TASKS.md` and the archive.

## Method and limits

- **Sources:** only primary sources: official docs, help centres, changelogs, pricing pages and official GitHub repositories. Every claim in the per-app sections links to its source. Third-party reviews were used only to find an app's official site, never as evidence.
- **Date:** pages were read on 2026-12-08. Prices and plans change often.
- **No apps installed:** none were installed or driven. The user's installed apps were never touched.
- **"Not found":** means the official pages read did not cover it. It does not mean the feature is missing. A few sites blocked or failed to render pages:
  - Evernote's help centre returned 403.
  - anytype.io, tolaria.md and logseq.com render with JavaScript only.
  - Notion's and Obsidian's changelogs were read only for May–December 2026.
- **Table cells:** the comparison tables summarise the per-app sections. Look there for the links.

## Which apps the obscure names are

| Name           | Identified as                                                                                                                         | Confidence                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Nuza**       | nuza: a free, MIT-licensed Markdown notes app (Tauri), positioned as a light Obsidian alternative ([nuza.org](https://www.nuza.org/)) | High. Its own site and repo match the description. Unrelated: "NuNotes" and nu notebooks.                                                                                                                                                                                                                                                       |
| **Octarine**   | Octarine: a local-first Markdown notes app with a paid Pro tier ([octarine.app](https://octarine.app/))                               | High.                                                                                                                                                                                                                                                                                                                                           |
| **Inkwell**    | **Ambiguous.** Most likely inkwell.md, a free macOS Markdown notes app ([inkwell.md](https://inkwell.md/)).                           | About 70%. At least five unrelated open-source projects share the name. The most visible is [coros-hq/inkwell](https://github.com/coros-hq/inkwell), a Tauri + CodeMirror Markdown app (MIT), and no link to inkwell.md was found. This report covers inkwell.md and notes coros-hq briefly. The human should say if a different one was meant. |
| **Tolaria**    | Tolaria: an AGPL Markdown "second brain" app built for AI agents ([GitHub](https://github.com/refactoringhq/tolaria))                 | High.                                                                                                                                                                                                                                                                                                                                           |
| **Verenu**     | **Not a notes app.** Verenu is open-source AI dictation for Windows, macOS and Linux ([verenu.com](https://verenu.com/))              | High. It is included because it is the closest match to AXISVoice. No notes app named Verenu was found.                                                                                                                                                                                                                                         |
| **NotebookLM** | Google's NotebookLM, which its help centre now calls **"Gemini Notebook"** ([help](https://support.google.com/notebooklm/))           | High.                                                                                                                                                                                                                                                                                                                                           |

## Comparison: syntax

Legend: ✓ supported · ~ partial or different · ✗ not supported · ? not found in the official pages read.

| App               | Storage                                          | Links                                    | Block refs / embeds                         | Tags                 | Properties                                                 | Callouts               | Math               | Diagrams                  | Queries                               | Templates                                   | Slash `/`        |
| ----------------- | ------------------------------------------------ | ---------------------------------------- | ------------------------------------------- | -------------------- | ---------------------------------------------------------- | ---------------------- | ------------------ | ------------------------- | ------------------------------------- | ------------------------------------------- | ---------------- |
| **AXISNotes**     | `.md` files + `.axgrid`, `.axcanvas`             | `[[ ]]`, `[[ \| ]]`, `#heading`, aliases | ✓ `^id`, `![[ ]]`, embeds editable in place | ✓ nested             | ✓ YAML, typed, formulas, inline `key:: value`              | ✓ Obsidian `> [!type]` | ✓ KaTeX            | ✓ Mermaid                 | ✗ (search operators only)             | ✓ `{{title}}`, `{{date:fmt}}`, `{{cursor}}` | ✓ plus `:` icons |
| **Obsidian**      | `.md`, `.canvas`, `.base`                        | `[[ ]]` or Markdown links                | ✓ `^id`, `![[ ]]`, PDF `#page=`             | ✓ nested             | ✓ YAML, 7 types                                            | ✓ foldable             | ✓ MathJax 4        | ✓ Mermaid                 | ✓ Bases (`.base` YAML) + ` ```query ` | ✓ `{{date}}`, `{{time}}`, `{{title}}`       | ✓ core plugin    |
| **Notion**        | Cloud blocks                                     | `@` mentions, `[[`                       | ~ block links, synced blocks                | ~ database property  | ✓ database properties                                      | ✓ emoji box            | ✓ KaTeX            | ?                         | ✓ database views, Formulas            | ✓ database templates, buttons               | ✓                |
| **Logseq**        | File graphs `.md`/Org (OG); DB graphs (2.0 beta) | `[[ ]]`, `#tag`                          | ✓ `((uuid))`, `{{embed}}`                   | ✓                    | ✓ `key:: value`; typed in DB                               | ?                      | ✓ KaTeX            | ? (`/draw` removed in DB) | ✓ `{{query}}` + Datalog               | ✓ `#Template` in DB                         | ✓ `/` and `<`    |
| **Joplin**        | SQLite + sync targets; Markdown body             | `[text](:/noteId)`                       | ?                                           | ✓ flat               | ~ front-matter rendering (3.6)                             | ?                      | ✓ KaTeX            | ✓ Mermaid, ABC            | ✗ (search filters)                    | ?                                           | ?                |
| **Capacities**    | Cloud objects                                    | `@` / `[[`                               | ✓ `((` block refs, embeds                   | ✓ (block or object)  | ✓ typed per object type                                    | ✗                      | ✓ KaTeX            | ✓ Mermaid                 | ✓ UI queries                          | ✓ per type                                  | ✓ `/` and `+`    |
| **Anytype**       | Local-first encrypted objects                    | `@` mentions, link cards                 | ✗ (object links only)                       | ✓ (a property)       | ✓ typed relations                                          | ✓                      | ✓ `$…$`, `/latex`  | ✓ Mermaid                 | ✓ UI queries, sets                    | ✓ per type                                  | ✓                |
| **Octarine**      | `.md` folder + `.octarine` config                | `[[ ]]` "doclinks", heading links        | ? block refs; `![[img]]`                    | ✓ nested             | ✓ Pro, `properties.json`                                   | ✓                      | ✓ (off by default) | ✓ Mermaid                 | ✓ Views (Pro), no query language      | ✓ `{{date}}`, `{{time}}`                    | ✓ editable       |
| **Tolaria**       | `.md` + YAML, vault is a git repo                | `[[ ]]`, aliases                         | ?                                           | ?                    | ✓ YAML; `type:`, `belongs_to:`, `related_to:` have meaning | ✓ Obsidian `> [!type]` | ✓                  | ✓ Mermaid, tldraw         | ✓ saved Views                         | ?                                           | ~ mobile only    |
| **Nuza**          | `.md` folder                                     | `[[ ]]` + backlinks                      | ?                                           | ~ (implied)          | ✓ frontmatter as properties                                | ?                      | ~ (implied)        | ✓ Mermaid                 | ✗                                     | ?                                           | ~ AI panel only  |
| **Inkwell** (.md) | `.md` folder                                     | ?                                        | ?                                           | ?                    | ?                                                          | ?                      | ?                  | ?                         | ✗                                     | ?                                           | ?                |
| **Evernote**      | Cloud notes                                      | ~ section links                          | ?                                           | ✓ nested, 48 colours | ?                                                          | ?                      | ?                  | ~ AI Diagrams tool        | ~ saved searches                      | ✓ gallery                                   | ✓ (e.g. `/toc`)  |
| **NotebookLM**    | Cloud notebooks of sources                       | ✗                                        | ~ citations jump to source passages         | ~ auto source labels | ✗                                                          | ✗                      | ?                  | ✗ (mind maps)             | ✗                                     | ✗                                           | ✗                |
| **Verenu**        | Not a notes app                                  | —                                        | —                                           | —                    | —                                                          | —                      | —                  | —                         | —                                     | —                                           | —                |

## Comparison: features

| App            | Organisation                                | Database views                                                 | Daily notes                       | Tasks                                                                          | Canvas                              | Graph                | AI                                                                                         | Sync / collaboration                     | Mobile           | Plugins / API                       | Price                                |
| -------------- | ------------------------------------------- | -------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------- | -------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- | ---------------- | ----------------------------------- | ------------------------------------ |
| **AXISNotes**  | Vault folders, tabs, favourites, dashboard  | ✗ (grids are spreadsheets)                                     | ✓ + calendar navigator            | ✓ vault-wide view, due date and priority (Obsidian Tasks emoji); no recurrence | ✓ Excalidraw, live note cards, pen  | ✓ global/local, tree | ✓ BYOK + local, per-folder privacy, Agent, diagrams, handwriting, study blocks, MCP server | ✗ (deferred)                             | ✗                | Bundled plugins; MCP                | (own product)                        |
| **Obsidian**   | Vault folders                               | ✓ Bases: table, list, cards, kanban, map                       | ✓ core plugin                     | ~ checkboxes and search operators                                              | ✓ JSON Canvas                       | ✓ + time-lapse       | ? none official                                                                            | Sync $4–$10/mo, E2EE, shared vaults      | ✓                | 29 core + community; CLI            | Free; Sync/Publish paid              |
| **Notion**     | Nested pages, teamspaces                    | ✓ table, board, timeline, calendar, list, gallery, chart, form | ? (database templates can repeat) | ✓ sub-items, dependencies                                                      | ?                                   | ?                    | ✓ Agents, Notetaker, credits, bring-your-own-AI                                            | ✓ teams, comments, permissions; offline  | ✓                | API, MCP, Workers, CLI (no plugins) | Free / $10 / $20 per seat            |
| **Logseq**     | Journals, pages, blocks, namespaces         | ✓ (DB beta: table, list, gallery)                              | ✓ journals                        | ✓ statuses, scheduled/deadline, repeating (DB)                                 | ~ whiteboards in OG; removed in DB  | ✓                    | ~ MCP + CLI (DB)                                                                           | Paid E2EE Sync; RTC alpha                | ~ (DB iOS alpha) | ✓ marketplace                       | Free (AGPL); Sync for sponsors       |
| **Joplin**     | Notebooks, sub-notebooks, tags              | ✗                                                              | ?                                 | ✓ to-do notes with alarms                                                      | ✓ whiteboard (desktop, JSON Canvas) | ?                    | ✓ Beta: chat, semantic search, MCP; OpenAI-compatible, Anthropic, Ollama                   | Many targets + E2EE; shared notebooks    | ✓                | ✓ plugins                           | Free; Cloud €2.99–€9.99/mo           |
| **Capacities** | Objects, types, collections                 | ✓ table, gallery, wall, list, kanban                           | ✓ + calendar                      | ✓ Pro: recurring, reminders                                                    | ✓ Pro whiteboards                   | ✓                    | ✓ Pro (no BYOK or local)                                                                   | Sync, view-only sharing; no teams        | ✓                | API, MCP (Pro); no plugins          | Free / $9.99 / $12.49                |
| **Anytype**    | Objects, types, sets, collections, channels | ✓ grid, list, gallery, kanban, calendar, graph                 | ~ date objects                    | ✓ task type                                                                    | ?                                   | ✓                    | ✗ built-in; Local API + agent skill                                                        | E2EE P2P/self-host, channels with roles  | ✓                | Local API, MCP                      | Free + memberships                   |
| **Octarine**   | Workspaces, folders                         | ✓ Views (Pro): table, kanban, graph                            | ✓ "Daily Desk"                    | ✓ Pro: projects, cycles, boards                                                | ?                                   | ✓                    | ✓ Pro, BYOK + Ollama/LM Studio, MCP                                                        | Git sync; public share pages; team seats | ~ iOS beta       | CLI, URI scheme, MCP; no plugins    | Free / $79 one-time                  |
| **Tolaria**    | Folder vault, types as "lenses"             | ✓ list, kanban, calendar                                       | ?                                 | ?                                                                              | ~ tldraw                            | ~ feature-flagged    | ✓ CLI agents + BYOK/local chat, MCP                                                        | Git; sharing in alpha                    | ~ iOS beta       | ?                                   | Free (AGPL)                          |
| **Nuza**       | Folders, pins, recents                      | ✗                                                              | ?                                 | ~ checkboxes                                                                   | ?                                   | ✗                    | ✓ uses Claude Code/Codex/OpenCode, diff review                                             | ✗ (cloud folders)                        | ✗                | ✗                                   | Free (MIT)                           |
| **Inkwell**    | Vaults, folders, tabs                       | ✗                                                              | ?                                 | ?                                                                              | ?                                   | ?                    | ?                                                                                          | ✗ (cloud folders)                        | ✗                | CLI                                 | Free                                 |
| **Evernote**   | Notebooks, tags, Spaces                     | ✗                                                              | ?                                 | ✓ due dates, recurrence, reminders, assignees                                  | ?                                   | ?                    | ✓ Assistant, semantic search, meeting notes, MCP                                           | ✓ sync, sharing; team spaces             | ✓                | Integrations, MCP                   | Free (50 notes) / Starter / Advanced |
| **NotebookLM** | Notebooks of sources                        | ✗                                                              | ✗                                 | ✗                                                                              | ✗                                   | ✗ (mind maps)        | ✓ cited chat, Audio/Video Overviews, flashcards, quizzes, reports                          | ✓ sharing, public notebooks              | ✓                | ✗                                   | Free + Google AI plans               |
| **Verenu**     | Dictation history                           | —                                                              | —                                 | —                                                                              | —                                   | —                    | ✓ BYOK + local transcription and cleanup                                                   | Device sync over LAN/Tailscale           | ✗                | —                                   | Free (MIT)                           |

## Per-app findings

### Obsidian

The closest app to AXISNotes and the compatibility target.

**Syntax**

- **Flavour:** CommonMark, GitHub Flavored Markdown and LaTeX. Obsidian adds `[[links]]`, `![[embeds]]`, `^block-id`, `%%comments%%`, `==highlights==` and `> [!note]` callouts. It does not render Markdown inside HTML elements. ([OFM](https://obsidian.md/help/obsidian-flavored-markdown))
- **Links:** `[[Note]]`, `[[Note#Heading]]`, `[[Note#^37066d]]` and `[[Note|Display]]`. Block IDs use letters, digits and dashes. Wikilinks can be switched off in favour of Markdown links. ([links](https://obsidian.md/help/links))
- **Embeds:**
  - Notes, headings and blocks: `![[Note]]`, `![[Note#Heading]]`, `![[Note#^id]]`.
  - Image size: `![[img.jpg|100x145]]` or `|100`.
  - PDF page: `![[Doc.pdf#page=3&height=400]]`.
  - Canvas embeds show shapes only.
  - Source: [embeds](https://obsidian.md/help/embeds). 1.16.0 added `#invert` for images ([changelog](https://obsidian.md/changelog)).
- **Tags:** `#tag` or a YAML `tags:` list. Nested tags use `/`, and `tag:inbox` matches child tags. Tags are case-insensitive and need at least one non-digit. ([tags](https://obsidian.md/help/tags))
- **Properties:** YAML frontmatter with types Text, List, Number, Checkbox, Date, Date & time and Tags. Defaults are `tags`, `aliases` and `cssclasses`. Nested properties and Markdown inside properties are not supported. ([properties](https://obsidian.md/help/properties))
- **Callouts:** 13 types with aliases, folded with `+` or `-`, nestable, custom types through CSS. ([callouts](https://obsidian.md/help/callouts))
- **Math and diagrams:** MathJax: `$…$` inline and `$$…$$` block, MathJax 4 since 1.14.4. Mermaid in fenced blocks, where nodes can link to notes with the `internal-link` class. ([advanced syntax](https://obsidian.md/help/advanced-syntax), [changelog](https://obsidian.md/changelog))
- **Other syntax:** ([syntax](https://obsidian.md/help/syntax))
  - Footnotes `[^1]` and inline `^[text]`.
  - `%%…%%` comments.
  - Six highlight colours set by an emoji after `==` (`==🔴text==`).
- **Search syntax:** ([search](https://obsidian.md/help/plugins/search))
  - Operators: `file:`, `path:`, `content:`, `tag:`, `line:`, `block:`, `section:`, `task:`, `task-todo:`, `task-done:`, `match-case:`, `ignore-case:`.
  - `[prop:value]`, `/regex/`, `OR`, `-` and parentheses.
  - A ` ```query ` code block embeds live results.
- **Bases:** a `.base` file is YAML with `filters`, `formulas`, `properties`, `summaries` and `views`. Filters use functions such as `file.hasTag()`, `file.inFolder()` and `file.hasLink()`. A Base can also be embedded in a note as a code block. ([Bases syntax](https://obsidian.md/help/bases/syntax), [Bases](https://obsidian.md/help/bases))
- **Templates:** `{{title}}`, `{{date}}` and `{{time}}`, with Moment.js formats. ([templates](https://obsidian.md/help/plugins/templates))
- **Slash commands:** a core plugin. Type `/` at line start or after a space. ([slash commands](https://obsidian.md/help/plugins/slash-commands))

**Features**

- **Bases views:** table, list, cards, kanban (1.14.4) and map. ([Bases](https://obsidian.md/help/bases), [changelog](https://obsidian.md/changelog))
- **Daily notes:** a core plugin with a Moment.js file name, folder and template. ([daily notes](https://obsidian.md/help/plugins/daily-notes))
- **Canvas:** `.canvas` files in the open JSON Canvas format. Cards can be text, notes, media, web pages, bases or folders, with labelled edges and groups. PNG export on desktop. ([canvas](https://obsidian.md/help/plugins/canvas))
- **Graph:** global and local, with filters, colour groups and a time-lapse. ([graph](https://obsidian.md/help/plugins/graph))
- **Paid services:** ([sync](https://obsidian.md/sync), [pricing](https://obsidian.md/pricing))
  - Sync: Standard $4/mo yearly (1 GB, 1-month history) and Plus $8/mo yearly (10 GB, 12-month history). AES-256 E2EE, selective sync and shared vaults.
  - Publish: $8 per site per month, billed yearly.
  - The app is free. A commercial licence is optional.
- **Import:** Notion, Evernote, OneNote, Apple Notes, Bear, Roam, Logseq, Google Keep, CSV, HTML and more, through the Importer. ([import](https://obsidian.md/help/import))
- **Web clipper:** free, works in many browsers, uses templates. ([clipper](https://obsidian.md/clipper))
- **Core plugins:** 29, including File recovery, Slides, Web viewer, Audio recorder and Bases. ([plugins](https://obsidian.md/help/plugins))
- **AI:** no official AI feature appears in the pages read.
- **Recent releases:** ([changelog](https://obsidian.md/changelog))
  - 1.16.0 (2 Dec 2026): date/time picker, default template for new notes, tag rename and drag-to-nest, "Merge N notes", mobile scanning, drawing and quick capture.
  - 1.15.x: a new Mermaid renderer, relevance-sorted and accent-insensitive search, and mobile PDF export.

### Notion

**Syntax**

- **Markdown shortcuts:** `**bold**`, `*italic*`, `` ` ``, `~strike~`, `-`/`[]`/`1.`/`#`, `>` toggle, `"` quote and `---`. `/` opens the block menu (not on mobile). `@` mentions people, pages and dates. `[[` links or creates pages. ([shortcuts](https://www.notion.com/help/keyboard-shortcuts), [editing](https://www.notion.com/help/writing-and-editing-basics))
- **Backlinks and synced blocks:** @-mentions create backlinks automatically. "Copy link to block" gives an anchor URL. Synced blocks update everywhere and can be unsynced. ([backlinks](https://www.notion.com/help/create-links-and-backlinks), [synced blocks](https://www.notion.com/help/synced-blocks))
- **Math:** KaTeX, through `/math` or `$$…$$` inline. mhchem is supported and `align` is not. ([math](https://www.notion.com/help/math-equations))
- **Mermaid:** not found in the code-block docs. ([code blocks](https://www.notion.com/help/code-blocks))
- **Formulas:** `prop("Name")`, method chaining, `let`/`lets`, `ifs`, `map`/`filter`/`find`. They also work in buttons and automations. ([formula syntax](https://www.notion.com/help/formula-syntax))
- **Templates and buttons:** database templates can repeat daily, weekly or monthly. Buttons insert blocks, edit databases or call webhooks. ([templates](https://www.notion.com/help/database-templates), [buttons](https://www.notion.com/help/buttons))
- **Markdown in and out:** import drops anchor links and non-standard extensions. Export writes `.md` plus CSV for databases, and callouts export as HTML. ([import](https://www.notion.com/help/import-data-into-notion), [export](https://www.notion.com/help/export-your-content))

**Features**

- **Databases:** table, board, timeline, calendar, list, gallery and chart views, plus forms. Filters nest AND/OR groups three levels deep. Relations and rollups are supported. ([views](https://www.notion.com/help/views-filters-and-sorts))
- **Notion AI:** Agents, Custom Agents, Notetaker meeting notes and a skills library, on per-seat credits. ([pricing](https://www.notion.com/pricing))
- **Releases in 2026:** ([releases](https://www.notion.com/releases))
  - October: bring-your-own-AI and column permissions.
  - May: Markdown API, CLI and Workers.
  - December: Notetaker with speaker labels.
- **Offline:** offline on desktop and mobile. Free users pick the pages to download. ([pricing](https://www.notion.com/pricing))
- **Export:** PDF, HTML, and Markdown with CSV. ([export](https://www.notion.com/help/export-your-content))
- **Prices:** Free, Plus $10, Business $20 per seat per month, and Enterprise. ([pricing](https://www.notion.com/pricing))
- **Not found in the pages read:** daily journal, canvas, graph and map view.

### Logseq

Logseq is now two products. **Logseq OG** keeps file-based Markdown/Org graphs in maintenance only. **Logseq 2.0**, the database ("DB") version, is in beta, with real-time collaboration and mobile in alpha. ([split announcement](https://logseq.io/p/e3YDyX5AYr), [releases](https://github.com/logseq/logseq/releases), [README](https://github.com/logseq/logseq))

**Syntax** (file version)

- **Links and tags:** `[[page]]`, `#tag` and `#[[multi word]]`. ([references](https://raw.githubusercontent.com/logseq/docs/master/pages/Page%20and%20block%20references.md), [properties](https://raw.githubusercontent.com/logseq/docs/master/pages/Properties.md))
- **Block references:** `((uuid))`. Referenced blocks carry an `id::` property in the file. ([block reference](https://raw.githubusercontent.com/logseq/docs/master/pages/Block%20Reference.md), [queries](https://raw.githubusercontent.com/logseq/docs/master/pages/Queries.md))
- **Embeds:** `{{embed [[page]]}}` and `{{embed ((uuid))}}`. ([references](https://raw.githubusercontent.com/logseq/docs/master/pages/Page%20and%20block%20references.md))
- **Properties:** `key:: value`. Page properties go in the first block. Names are lower-cased. ([properties](https://raw.githubusercontent.com/logseq/docs/master/pages/Properties.md))
- **Queries:**
  - `{{query (and [[tag]] (not [[x]]))}}`, with `task`, `priority`, `property`, `between` and `sort-by`. ([queries](https://raw.githubusercontent.com/logseq/docs/master/pages/Queries.md))
  - Datalog advanced queries inside `#+BEGIN_QUERY`. ([advanced queries](https://raw.githubusercontent.com/logseq/docs/master/pages/Advanced%20Queries.md))
- **Math:** KaTeX, `$…$` and `$$…$$`, with mhchem. ([math](https://raw.githubusercontent.com/logseq/docs/master/pages/Math%20Block.md))
- **Flashcards:** `#card` marks a card. `{{cloze answer \\ cue}}` makes a cloze. Review state is written into the note as `card-*::` properties. ([flashcards](https://raw.githubusercontent.com/logseq/docs/master/pages/Flashcards.md), [cloze](https://raw.githubusercontent.com/logseq/docs/master/pages/Cloze.md))

**DB version changes**

- **Format:** Markdown only, with no Org. Properties are typed.
- **Tasks:** blocks with a `#Task` tag and Status, Priority, Deadline and Scheduled properties, plus repeating tasks. Typing `TODO` no longer creates a task.
- **Queries:** created with `/Query`; the `{{query}}` macro is replaced.
- **Templates:** `#Template`.
- **Flashcards:** `#Card`, scheduled with **FSRS**.
- **Removed:** whiteboards and built-in Excalidraw.
- **Sources:** [db-version](https://github.com/logseq/docs/blob/master/db-version.md), [db-version-changes](https://github.com/logseq/docs/blob/master/db-version-changes.md)

**Features**

- **DB views:** table, list and gallery, with tags as "supertags". ([db-version](https://github.com/logseq/docs/blob/master/db-version.md))
- **PDF annotation:** supported. ([OG README](https://github.com/logseq/og))
- **MCP server and CLI:** in the DB version. ([db-version](https://github.com/logseq/docs/blob/master/db-version.md))
- **Sync:** paid and end-to-end encrypted. ([Logseq Sync](https://raw.githubusercontent.com/logseq/docs/master/pages/Logseq%20Sync.md))
- **Exports:** SQLite, EDN and Markdown. ([releases](https://github.com/logseq/logseq/releases))
- **Licence:** AGPL-3.0. ([repo](https://github.com/logseq/logseq))

### Joplin

**Syntax**

- **Markdown:** CommonMark plus plugins that can be switched on or off. ([markdown](https://joplinapp.org/help/apps/markdown))
  - On by default: KaTeX (with mhchem), Mermaid, `==mark==`, footnotes and TOC (`[[toc]]`).
  - Off by default: sub, sup, emoji, insert and multitable.
  - ABC music notation also renders.
- **Internal links:** `[text](:/noteId)`. ([markdown](https://joplinapp.org/help/apps/markdown))
- **Search:** SQLite FTS4 with `tag:`, `notebook:`, `created:`, `updated:`, `due:`, `type:todo`, `iscompleted:`, relative dates such as `day-2`, and `-` to negate. ([search](https://joplinapp.org/help/apps/search))
- **Not found:** backlinks, block references, callouts and templates in the pages read.

**Features**

- **Organisation:** notebooks, sub-notebooks, tags, and to-do notes with alarms. ([to-dos](https://joplinapp.org/help/apps/to-dos))
- **Whiteboard:** desktop only. It is stored as a ` ```jsoncanvas ` fence inside a normal note (JSON Canvas 1.0). ([whiteboard](https://joplinapp.org/help/apps/whiteboard))
- **AI (beta, off by default):** ([AI chat](https://joplinapp.org/help/apps/ai_chat), [changelog](https://joplinapp.org/help/about/changelog/desktop))
  - Providers: Joplin Cloud AI, OpenAI-compatible endpoints (including Ollama and LM Studio) and Anthropic.
  - An "Allow remote AI providers" switch is off by default.
  - Semantic search, MCP tools and an OpenAI provider on the Responses API (3.7.24).
- **Sync:** Joplin Cloud, Nextcloud, S3, WebDAV, Dropbox, OneDrive or the file system, with end-to-end encryption. ([sync](https://joplinapp.org/help/apps/sync/), [E2EE](https://joplinapp.org/help/apps/sync/e2ee))
- **Note history:** a revision every 10 minutes, kept 90 days. ([note history](https://joplinapp.org/help/apps/note_history))
- **Import and export:** imports ENEX, Markdown and OneNote. Exports JEX, HTML and PDF. ([import/export](https://joplinapp.org/help/apps/import_export))
- **Web clipper and plugins:** ([clipper](https://joplinapp.org/help/apps/clipper), [plugins](https://joplinapp.org/help/apps/plugins))
- **Prices:** Cloud €2.99–€9.99 per month, Teams €7.99 per user. ([plans](https://joplinapp.org/plans/))
- **Recent pre-releases:** 3.7.13 and 3.8.4 add Obsidian import, note locking and auto-merge of non-overlapping sync conflicts. ([changelog](https://joplinapp.org/help/about/changelog/desktop))

### Capacities

**Syntax**

- **Links:** `@` or `[[` opens linking search. `/type/Name` creates an object of that type. ([search](https://docs.capacities.io/reference/search))
- **Block links:** `((` searches blocks. Pasting into an empty block makes a transclusion embed. ([block linking](https://docs.capacities.io/reference/block-based-linking))
- **Tags:** `#` tags a block, and tags under the title tag the whole object. ([tags](https://docs.capacities.io/reference/tags))
- **Math and diagrams:** KaTeX math blocks and Mermaid in code blocks. No callout block is documented. ([blocks](https://docs.capacities.io/reference/blocks))
- **Templates:** per type, with `{date:…}` variables. ([templates](https://docs.capacities.io/reference/templates))
- **Queries:** built in the UI, with "this object" variables; saving and embedding them is Pro. ([queries](https://docs.capacities.io/reference/queries))
- **Export:** frontmatter Markdown and CSV. Whiteboards export as JSON Canvas. ([export](https://docs.capacities.io/reference/export), [whiteboards](https://docs.capacities.io/reference/whiteboards))

**Features**

- **Organisation:** typed objects, collections and spaces. ([content types](https://docs.capacities.io/reference/content-types))
- **Views:** table, gallery, wall, list and kanban, with calculations. ([views](https://docs.capacities.io/reference/views))
- **Daily notes:** a calendar with a "Reviewed" checkbox. A global hotkey (Alt+Shift+J on Windows) opens today's note. ([dates](https://docs.capacities.io/reference/dates-and-daily-notes))
- **Tasks (Pro):** priority `!`/`!!`/`!!!`, recurring tasks and reminders. ([tasks](https://docs.capacities.io/reference/task-management))
- **AI (Pro):** many cloud models, but no BYOK and no local models. ([AI](https://docs.capacities.io/reference/ai-assistant))
- **Search:** semantic search is Pro. ([search](https://docs.capacities.io/reference/search))
- **Prices:** free, Pro $9.99 and Believer $12.49 per month. There are no team plans. ([pricing](https://capacities.io/pricing))
- **Release 74 (23 Nov 2026):** desktop quick capture. ([release 74](https://capacities.io/whats-new/release-74))

### Anytype

**Syntax**

- **Markdown shortcuts:** `#`, `>` toggle, `[]`, ` ``` `, `---`, and toggled headings `#>`. ([editor](https://doc.anytype.io/anytype/create/editor.md))
- **Links:** `@` mentions and `/link` cards; no wikilinks. ([links](https://doc.anytype.io/anytype/create/links.md))
- **Dates:** `@today` and `@tomorrow` link to date objects. ([dates](https://doc.anytype.io/anytype/features/dates.md))
- **Math:** `$…$` inline and `/latex` blocks. ([LaTeX](https://doc.anytype.io/anytype/create/editor/inline-latex.md))
- **Diagrams:** `/mermaid`. ([embeds](https://doc.anytype.io/anytype/features/embeds.md))
- **Callouts:** supported. ([block types](https://doc.anytype.io/anytype/create/editor/block-types.md))
- **Queries:** built in the UI, with AND/OR advanced filters. `/inline` embeds a query in a page. ([queries](https://doc.anytype.io/anytype/organize/queries.md), [inline queries](https://doc.anytype.io/anytype/features/inline-queries.md))
- **Not found:** properties are not stored as YAML, and block transclusion is not documented. ([properties](https://doc.anytype.io/anytype/organize/properties.md))

**Features**

- **Views:** list, grid, calendar, kanban, gallery and graph. ([views](https://doc.anytype.io/anytype/organize/views.md))
- **Sync:** end-to-end encrypted and local-first, with LAN peer-to-peer and self-hosting. ([sync](https://doc.anytype.io/anytype/data/sync-and-backup.md))
- **Channels:** chats and roles. ([collaboration](https://doc.anytype.io/anytype/collaborate/collaboration.md))
- **Local API and agent skill:** a local API with a challenge code and an MCP route. ([Local API](https://doc.anytype.io/anytype/features/integrations/local-api.md), [agent skill](https://doc.anytype.io/anytype/features/integrations/anytype-agents-skill.md))
- **AI:** no built-in AI is documented.
- **Export:** Markdown, PDF and HTML. ([import/export](https://doc.anytype.io/anytype/data/import-and-export.md))
- **Licence:** source-available (ASAL-1.0). ([repo](https://github.com/anyproto/anytype-ts))

### Octarine

**Syntax**

- **Doclinks:** `[[Note]]`, `[[Note#Heading|alias]]`, `[[Folder]]` and `![[img]]`. Links update on rename. ([doclinks](https://octarine.app/docs/editor/doclinks))
- **Tags:** nested `#tags` with global rename. ([tagging](https://octarine.app/docs/organization/tagging))
- **Callouts:** ([callouts](https://octarine.app/docs/editor/callout))
- **LaTeX:** off by default. ([LaTeX](https://octarine.app/docs/editor/latex))
- **Mermaid:** ([Mermaid](https://octarine.app/docs/editor/mermaid))
- **Templates:** `{{date}}` and `{{time}}`. ([templates](https://octarine.app/docs/organization/templates))
- **Slash commands:** editable. ([changelog](https://octarine.app/changelog))

**Features**

- **Views (Pro):** table, kanban and graph with AND/OR filters, linkable with `[[views:<id>]]`. Views do not support full-text queries. ([views](https://octarine.app/docs/organization/views))
- **Tasks and projects (Pro, 0.56.0, Nov 2026):** ([tasks](https://octarine.app/docs/tasks/overview))
- **Daily notes:** "Daily Desk". ([Daily Desk](https://octarine.app/docs/daily-desk/index))
- **Capture:** an inbox and quick capture. ([inbox](https://octarine.app/docs/workflows/inbox))
- **AI (Pro):** ([AI setup](https://octarine.app/docs/working-with-ai/setting-things-up))
  - Many providers with BYOK, plus Ollama and LM Studio.
  - Codex, Claude Code and OpenCode accounts.
  - MCP integrations.
- **Sync:** Git sync. ([git sync](https://octarine.app/docs/backup/git-sync))
- **Sharing:** public share pages. ([share](https://octarine.app/docs/sharing/share-notes))
- **Export:** PDF, HTML and DOCX (0.35.4). ([changelog](https://octarine.app/changelog))
- **Prices:** free, or Pro for $79 once on 3 devices. ([pricing](https://octarine.app/pricing.md))
- **Latest version:** 0.60.1 (4 Dec 2026). ([changelog](https://octarine.app/changelog))

### Tolaria

- **Storage:** plain Markdown with YAML in a folder that is also a git repository. The cache index can be thrown away. Licence AGPL-3.0, free. ([README](https://github.com/refactoringhq/tolaria))
- **Stack:** Tauri v2, React and Rust. The editor is BlockNote plus CodeMirror 6. Mermaid and tldraw draw diagrams and boards. ([architecture](https://github.com/refactoringhq/tolaria/blob/main/docs/ARCHITECTURE.md))
- **Syntax:** ([architecture](https://github.com/refactoringhq/tolaria/blob/main/docs/ARCHITECTURE.md))
  - `[[` autocomplete with frontmatter aliases.
  - Obsidian-style `> [!type]` callouts and `==highlights==`.
  - Math and Mermaid.
  - Frontmatter fields `type:`, `status:`, `belongs_to:` and `related_to:` have built-in meaning.
- **Types and Views:** types are "lenses, not schemas", with no required fields. Saved Views come as list, kanban and calendar. ([README](https://github.com/refactoringhq/tolaria), [abstractions](https://github.com/refactoringhq/tolaria/blob/main/docs/ABSTRACTIONS.md))
- **AI:** ([architecture](https://github.com/refactoringhq/tolaria/blob/main/docs/ARCHITECTURE.md))
  - Runs CLI agents: Claude Code, Codex, Copilot, OpenCode and others.
  - Chats directly with Ollama, LM Studio, OpenRouter, OpenAI, Anthropic and Gemini.
  - Ships its own MCP server.
- **Mobile:** iOS in TestFlight. ([README](https://github.com/refactoringhq/tolaria))
- **Releases:** only alpha builds are visible. The newest is 2026.12.7.3. ([releases](https://github.com/refactoringhq/tolaria/releases))
- **Not covered:** daily notes, tasks and templates. The docs site needs JavaScript.

### Nuza

- **What it is:** a free, MIT-licensed, Tauri-based Markdown app. Notes are plain files in a folder, and frontmatter shows as properties. ([site](https://www.nuza.org/), [why](https://www.nuza.org/blog/why-we-built-nuza/))
- **Syntax:** `[[wikilinks]]` with backlinks and `[[` autocomplete (v1.2.0). Mermaid (v2.0.0). Vim mode, off by default. ([releases](https://github.com/puang59/nuza/releases), [Obsidian alternative](https://www.nuza.org/obsidian-alternative/))
- **Left out on purpose:** graph view, plugins and mobile. ([why](https://www.nuza.org/blog/why-we-built-nuza/), [Obsidian alternative](https://www.nuza.org/obsidian-alternative/))
- **AI:** uses an agent you already have (Claude Code, Codex, OpenCode or any Agent Client Protocol agent). Edits come back as **diffs you accept or reject one by one**. The agent is sandboxed read-only on macOS and Linux. ([releases](https://github.com/puang59/nuza/releases))
- **Latest version:** v2.2.0 (6 Nov 2026).

### Inkwell (inkwell.md)

- **What it is:** a free macOS Markdown notes app for Apple Silicon. Windows and Linux are planned. No account is needed. ([site](https://inkwell.md/))
- **Storage:** plain `.md` files in vault folders. External changes are picked up. Version history with a side-by-side diff and restore is kept outside the notes folder. ([site](https://inkwell.md/), [docs](https://inkwell.md/docs))
- **Features:** fuzzy and full-text search, find and replace, a CLI and PDF export. ([site](https://inkwell.md/))
- **Not stated:** link, tag and other syntax on the pages read. Current version v0.10.0.
- **coros-hq/inkwell (a different app):** ([repo](https://github.com/coros-hq/inkwell))
  - Tauri and CodeMirror 6, with YAML frontmatter, KaTeX, `> [!NOTE]` alerts, `![[file]]` embeds and `/` commands.
  - Kanban, calendar and canvas.
  - An MCP server.
  - Export to Markdown, HTML and PDF.

### Evernote

Evernote's help centre blocked automated reading (403), so syntax details are thin.

- **Tags:** nested sub-tags and 48 colours. ([what's new](https://evernote.com/whats-new))
- **Tables:** sort, filter and frozen columns. ([what's new](https://evernote.com/whats-new))
- **Slash commands:** `/toc` inserts a table of contents. ([what's new](https://evernote.com/whats-new))
- **Tasks:** due dates, recurrence, reminders and assignees. ([tasks](https://evernote.com/features/tasks))
- **Search:** OCR in images, PDFs and handwriting, saved searches, and AI natural-language search. ([search](https://evernote.com/features/search))
- **AI:** ([AI features](https://evernote.com/features/ai-features), [what's new](https://evernote.com/whats-new))
  - AI Assistant, Semantic Search and AI Meeting Notes, with speaker naming and meeting detection.
  - Content is not used for training.
  - An Evernote MCP (4 Aug 2026).
- **Free plan:** 50 notes, 1 notebook and 1 device. ([plans](https://evernote.com/compare-plans))
- **Web clipper:** ([clipper](https://evernote.com/features/webclipper))

### NotebookLM ("Gemini Notebook")

- **Model:** a notebook is a set of sources. It cannot read across notebooks. ([overview](https://support.google.com/gemininotebook/answer/16206563))
- **Sources:** PDF, Docs, MD, audio, YouTube, URLs and more. Up to 500,000 words per source and 50 sources per notebook on the free plan. Drive sources re-sync. ([sources](https://support.google.com/gemininotebook/answer/16215270))
- **Cited chat:** inline citations jump to the source passage. ([chat](https://support.google.com/gemininotebook/answer/16179559))
- **Notes:** "Save to note" keeps the citations. Notes can be turned into sources. ([notes](https://support.google.com/gemininotebook/answer/16262519))
- **Study outputs:** ([audio](https://support.google.com/gemininotebook/answer/16212820), [video](https://support.google.com/gemininotebook/answer/16454555), [mind maps](https://support.google.com/gemininotebook/answer/16212283), [flashcards](https://support.google.com/gemininotebook/answer/16958963), [reports](https://support.google.com/gemininotebook/answer/18323649))
  - Audio Overviews in four formats and 80+ languages, with an interactive mode.
  - Video Overviews.
  - Mind maps.
  - Reports and study guides.
  - Flashcards and quizzes with a "Got it / Missed it" tracker. Flashcards export to CSV.
- **Sharing:** public notebooks. ([sharing](https://support.google.com/gemininotebook/answer/16322204))
- **Syntax:** none. No links, tags or properties appear in the docs.

### Verenu (not a notes app)

- **What it is:** hold a hotkey, speak, and cleaned-up text is pasted into the focused app. Free, MIT, built on Tauri, Svelte and Rust. ([README](https://github.com/Verenu/Verenu), [site](https://verenu.com/))
- **Providers:** Groq, OpenAI, Google, AssemblyAI, OpenRouter and xAI with your own keys. Local Parakeet V3 transcription and local cleanup. Custom endpoints, including Ollama and LM Studio. ([README](https://github.com/Verenu/Verenu), [v0.20.0](https://github.com/Verenu/Verenu/releases/tag/v0.20.0))
- **Contexts:** per-app or per-site tone, cleanup rules, vocabulary and snippets, switched automatically. ([README](https://github.com/Verenu/Verenu))
- **Cleanup levels:** Off, Light, Medium and Strong. ([site](https://verenu.com/))
- **Relevance for AXISVoice:** per-context vocabulary and the cleanup levels.

## What AXISNotes already has (baseline)

Checked in code on 0.3.138:

- **Obsidian syntax:**
  - `[[wikilinks]]` with aliases and heading links, `^block-id`, and `![[embeds]]` editable in place. Image sizing (`src/lib/imageLayout.ts`).
  - Callouts with all Obsidian types and folding, `==highlights==` and `%%comments%%` (`src/features/editor/obsidianSyntax.ts`).
  - Nested tags and YAML properties typed as text, number, checkbox, date, list, formula and object (`src/features/editor/propTypes.ts`).
  - Dataview-style inline `key:: value` properties (`src/lib/markdown.ts:160`) and `aliases`.
- **Rendering:** KaTeX math (`editor/math.ts`), Mermaid with an AI diagram maker (`features/diagrams`), live preview, outliner, toggles, tables with merged cells and footnote insertion. Footnotes are inserted, but no footnote rendering was found.
- **Commands and templates:** `/` and `:` quick commands, a command palette and quick switcher. Templates with `{{title}}`, `{{date:fmt}}` and `{{cursor}}`.
- **Search:** `tag:`, `path:`, `file:`, `prop:k=v`, quoted phrases and `-` (`src-tauri/src/index/search.rs:3`).
- **Tasks:** Obsidian Tasks emoji format, with due 📅 and priority ⏫🔼🔽. Start 🛫, scheduled ⏳, done ✅ and created ➕ dates are read past but ignored. No recurrence (`src/lib/tasks.ts`).
- **Daily notes and tasks views:** daily notes with a calendar, a vault-wide tasks view and time tracking.
- **Other formats:** grids (`.axgrid`) with formulas and computed properties. Excalidraw canvases (`.axcanvas`) with live note cards and pen input. One-way **JSON Canvas import** (`src-tauri/src/import/canvas.rs`).
- **Navigation:** graph (global, local and tree), backlinks and unlinked mentions, tabs, panes and favourites.
- **AI:**
  - BYOK and local providers with per-folder privacy rules.
  - Ask AI, AI blocks and a sidebar chat.
  - The Agent and skills.
  - Handwriting to text, the diagram maker, and study blocks (flashcards, quizzes and mind maps without scheduling).
  - A comprehension heatmap.
  - An MCP server (`src-tauri/src/mcp`).
- **Import, capture and plugins:**
  - Import from Notion, Obsidian, Evernote (ENEX) and Markdown/HTML.
  - Web clipper and spellcheck (Hunspell, en-US).
  - Bundled plugins: AXISVoice, AXISLibrary, Pomodoro, AXISSounds and AXISCalendar.
  - The Hub launcher.
- **Missing, as in the 2026-11-25 audit:**
  - query/database views
  - export (PDF/HTML/print)
  - version history
  - task recurrence
  - spaced repetition
  - PDF reader
  - semantic search
  - sync, mobile and collaboration (deferred by the build spec)

## Ranked gaps

Ranked by user value against effort.

- **Effort:** S is under half a day, M is 1–3 days, L is more.
- **On-disk:** says whether the idea changes the vault format. "None" means notes stay exactly as they are today.

| Rank | Gap                                                                                                                                                                                                                                                                                                                   | Who has it                                                                                                                                        | Value        | Effort | Syntax compatibility                                                                                                                                                                                                                                                                                                                      | On-disk                                                                                                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | **Database views over frontmatter.** Table, cards, list, kanban and calendar views over notes, filtered by folder, tag, link and property, with formulas and summaries. Editing a cell edits that note's frontmatter. Builds on the computed properties already in the index.                                         | Obsidian Bases, Notion, Capacities, Anytype, Logseq DB, Octarine, Tolaria (all 7)                                                                 | High         | L      | **Use Obsidian's Bases format** (`.base` YAML with `filters`, `formulas`, `views`, and the embedded code block) so imported vaults keep working and AXIS views open in Obsidian. Don't invent a new query language. Supporting Dataview or Logseq `{{query}}` would be a separate, larger job: those are community or other-app syntaxes. | **Adds a new file kind (`.base`).** Existing notes are unchanged. Views write only frontmatter the user edits.                                                                                                         |
| 2    | **Export and print:** PDF, HTML and print for a note or folder, with embeds, callouts, math and Mermaid rendered; also Markdown with wikilinks resolved.                                                                                                                                                              | Notion, Joplin, Octarine, Anytype, Capacities, Inkwell, Obsidian (mobile PDF in 1.15)                                                             | High         | M      | None. The output is separate files.                                                                                                                                                                                                                                                                                                       | None.                                                                                                                                                                                                                  |
| 3    | **Version history:** automatic snapshots, a side-by-side diff and restore per note (and canvas/grid).                                                                                                                                                                                                                 | Joplin (10-min revisions, 90 days), Inkwell (diff and restore), Notion, Obsidian Sync and File recovery, Capacities Pro, Tolaria/Octarine via git | High         | M      | None.                                                                                                                                                                                                                                                                                                                                     | **Adds stored history** in a hidden app folder (e.g. `.axisnotes/history`), outside the notes. It is not rebuildable from the notes, so it needs size limits and a clear "delete history" option. Notes are unchanged. |
| 4    | **Task dates and recurrence:** honour 🛫 start and ⏳ scheduled (already parsed, now ignored), add 🔁 recurrence that creates the next task on completion, filters and a date picker in the tasks view, and optional reminders.                                                                                       | Evernote, Capacities Pro, Logseq DB, Notion (repeating templates), Octarine Pro, Anytype                                                          | High         | M      | Stay with the **Obsidian Tasks emoji format** already used in `src/lib/tasks.ts`. Recurrence text must match that plugin's syntax. Check its docs before building, because they were not part of this research. Don't adopt Logseq `SCHEDULED:`/`DEADLINE:` lines.                                                                        | None for dates. Completing a recurring task **writes a new task line** into the note (as the Tasks plugin does).                                                                                                       |
| 5    | **Obsidian syntax parity pack** (small fixes for imported vaults): render footnotes `[^1]` and inline `^[…]`; coloured highlights `==🔴text==`; image `#invert`; `![[file.pdf#page=3]]` (open at the page until a reader exists); Mermaid `internal-link` nodes; ` ```query ` search embeds rendered as live results. | Obsidian                                                                                                                                          | Medium       | S–M    | This **is** the compatibility work. Each item is Obsidian's documented syntax.                                                                                                                                                                                                                                                            | None.                                                                                                                                                                                                                  |
| 6    | **Search upgrades:** `task:`, `task-todo:`, `task-done:`, `line:`, `section:`, `/regex/`, `OR` and parentheses; date operators (`created:`, `modified:`, relative `day-2`); relevance sort; accent-insensitive matching; saved searches.                                                                              | Obsidian, Joplin, Evernote (saved searches)                                                                                                       | Medium       | S–M    | Accept Obsidian's operator names and `[prop:value]` alongside the existing `prop:k=v`. Date operators follow Joplin's form, since Obsidian has none.                                                                                                                                                                                      | None.                                                                                                                                                                                                                  |
| 7    | **Spaced repetition for study blocks** (FSRS): a due-card queue and review history for flashcards. Already ranked #1 in the 2026-11-25 audit and owned by Deck in the suite plan.                                                                                                                                     | Logseq DB (FSRS), NotebookLM (progress tracker), Anki-style apps in the suite report                                                              | High (study) | L      | Logseq's `#card` / `{{cloze}}` could be read on import, but don't make them AXIS's syntax.                                                                                                                                                                                                                                                | **Adds review history.** Do **not** write review state into notes as Logseq OG does (`card-*::`). Keep it in a sidecar or the future Deck store, and back it up. Needs the human's call on Notes vs Deck ownership.    |
| 8    | **PDF reader with highlights linked to notes:** open PDFs inside the app, highlight, and copy a highlight as a link or quote into a note.                                                                                                                                                                             | Logseq (PDF annotation), Obsidian (PDF embeds), NotebookLM (PDF sources with cited passages)                                                      | High (study) | L      | Use Obsidian's `#page=N` link form. Highlight links need a new anchor, so design it to degrade to a plain `#page=` link elsewhere.                                                                                                                                                                                                        | **Adds highlight data.** Store highlights as an ordinary Markdown note per PDF (readable anywhere), never inside the PDF.                                                                                              |
| 9    | **Local semantic search and cited answers:** an embeddings index that obeys the per-folder AI privacy rules; Ask-vault answers with clickable citations that jump to the passage.                                                                                                                                     | Evernote, Capacities Pro, Joplin (beta), NotebookLM (citations)                                                                                   | Medium–High  | M–L    | None.                                                                                                                                                                                                                                                                                                                                     | Adds a **rebuildable** index under `.axis/`. No change to notes.                                                                                                                                                       |
| 10   | **Quick capture and date shortcuts:** a global hotkey that opens a capture box or today's note even when AXISNotes is in the background; an inbox note; `@today`, `@tomorrow` and `@next monday` in the editor turn into `[[YYYY-MM-DD]]` daily-note links.                                                           | Capacities (global hotkey, release 74 quick capture), Octarine (inbox, quick capture), Obsidian 1.16 (mobile quick capture), Anytype (`@today`)   | Medium       | S–M    | `@` shortcuts must write a normal wikilink, not a new mention syntax. Check for conflicts with any existing `@` trigger.                                                                                                                                                                                                                  | None.                                                                                                                                                                                                                  |
| 11   | **Note types:** a `type:` frontmatter key that picks the template, icon and suggested properties when creating a note, and feeds the database views. Types are "lenses", not enforced schemas.                                                                                                                        | Tolaria, Capacities, Anytype, Logseq DB (supertags)                                                                                               | Medium       | M      | Plain frontmatter, so it is compatible. Avoid object IDs in links.                                                                                                                                                                                                                                                                        | None. It is a convention on existing frontmatter.                                                                                                                                                                      |
| 12   | **JSON Canvas round trip:** open and save `.canvas` directly (today it is converted to `.axcanvas` on import only), or export `.axcanvas` to `.canvas`.                                                                                                                                                               | Obsidian, Joplin (whiteboard), Capacities (export)                                                                                                | Medium       | M      | JSON Canvas is an open spec, and Excalidraw drawings won't map fully (pen strokes, shapes).                                                                                                                                                                                                                                               | Export only: none. Editing `.canvas` in place would add a second canvas file kind, which needs a decision.                                                                                                             |
| 13   | **Meeting notes:** record (with consent), transcribe locally or with BYOK, label speakers, and summarise into a note. Builds on AXISVoice.                                                                                                                                                                            | Evernote AI Meeting Notes, Notion Notetaker                                                                                                       | Medium       | L      | None.                                                                                                                                                                                                                                                                                                                                     | Audio files become attachments, an addition.                                                                                                                                                                           |
| 14   | **AXISVoice contexts:** per-app or per-folder vocabulary, tone and cleanup level (Off, Light, Medium, Strong).                                                                                                                                                                                                        | Verenu                                                                                                                                            | Low–Medium   | S–M    | None.                                                                                                                                                                                                                                                                                                                                     | Settings only.                                                                                                                                                                                                         |
| 15   | **AI edits as per-change diffs:** accept or reject each hunk of an AI edit, as nuza and Notion's "suggest edits" do. Check first how the Agent and Fix Text already present edits.                                                                                                                                    | Nuza, Notion (agents suggest edits)                                                                                                               | Medium       | M      | None.                                                                                                                                                                                                                                                                                                                                     | None.                                                                                                                                                                                                                  |
| 16   | **Vim mode:** a setting, off by default.                                                                                                                                                                                                                                                                              | Nuza                                                                                                                                              | Low (niche)  | S      | None.                                                                                                                                                                                                                                                                                                                                     | None. Needs a dependency line in `docs/DECISIONS.md` with its licence.                                                                                                                                                 |
| 17   | **Table of contents block.**                                                                                                                                                                                                                                                                                          | Notion (`/toc`), Evernote (`/toc`), Joplin (`[[toc]]`)                                                                                            | Low          | S      | **Don't copy Joplin's `[[toc]]`**: it clashes with a wikilink to a note called "toc". Use a fenced block (e.g. ` ```toc `) or a command that inserts a plain list of heading links.                                                                                                                                                       | None.                                                                                                                                                                                                                  |
| 18   | **Locked or encrypted notes.**                                                                                                                                                                                                                                                                                        | Joplin (3.8 note locking), Evernote (in-note encryption), Octarine (locked notes)                                                                 | Low–Medium   | M      | An encrypted note is no longer readable Markdown elsewhere.                                                                                                                                                                                                                                                                               | **Changes the on-disk format** for the notes it applies to. Only with an explicit decision.                                                                                                                            |
| 19   | **Git-based sync and history** (no AXIS backend): auto-commit and pull/push to a remote the user chooses.                                                                                                                                                                                                             | Tolaria, Octarine                                                                                                                                 | Medium       | M      | None.                                                                                                                                                                                                                                                                                                                                     | Adds `.git/` to the vault. The build spec **defers sync**, so this needs the human's approval before anything else.                                                                                                    |
| —    | **Deferred by the build spec, not ranked:** hosted sync, publishing to the web, real-time collaboration, mobile and web clients.                                                                                                                                                                                      | Most apps                                                                                                                                         | —            | —      | —                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                      |

**Seen but not recommended:**

- **Notion-style cloud blocks, and Anytype/Capacities object stores without plain files.** They break "files are the source of truth".
- **Logseq's `id::` written into notes for block refs.** AXIS already uses Obsidian's `^id`, which keeps files cleaner.
- **NotebookLM's video overviews.** The value is low for a local app and they would need heavy cloud generation.

## Top ten for approval

1. **Database views over frontmatter, in Obsidian's Bases format** (L). It adds the `.base` file kind.
2. **Export to PDF, HTML and print** (M).
3. **Version history with diff and restore** (M). It adds stored history outside the notes.
4. **Task start and scheduled dates, recurrence and reminders**, in the Obsidian Tasks format already used (M).
5. **Obsidian syntax parity pack** (S–M): footnote rendering, coloured highlights, `#invert`, PDF page links, Mermaid note links, and ` ```query ` embeds.
6. **Search upgrades** (S–M): task, line, section and date operators, regex, OR, relevance sort, accent-insensitive matching, saved searches.
7. **Spaced repetition (FSRS) for study blocks** (L). It adds review history; the human decides whether Notes or Deck owns it.
8. **PDF reader with highlights linked to notes** (L). Highlights are kept as ordinary notes.
9. **Local semantic search with cited answers** that obey the AI privacy rules (M–L). The index is rebuildable.
10. **Quick capture and `@today`-style date links** (S–M).

Items 1, 3, 7 and 8 add new data to the vault or app folder. None rewrites existing notes, except recurring tasks (item 4), which add the next task line when one is completed, as the Obsidian Tasks plugin does.
