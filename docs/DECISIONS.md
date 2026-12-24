# Decision Log

Newest first. Each entry: date, decision, why, and (for dependencies) license.

## 2026-11-25 — What counts as a local AI endpoint (T-281)

- **Parsed, not matched.** `is_local_url` parses the endpoint with the `url` crate (WHATWG
  rules, the parser reqwest itself uses), so the host checked is the host the client
  connects to. Local means http/https, no user name or password, and a host that is a
  loopback IP (127.0.0.0/8, `::1`), exactly `localhost`, or a name ending in `.localhost`.
  `localhost.` (trailing dot), `0.0.0.0`, `::ffff:127.0.0.1` and anything unparsable are
  not local. Before, `http://127.0.0.1.evil.com`, `http://evil.com#.localhost`,
  `http://evil.com\.localhost` and `http://localhost@evil.com` counted as local.
- **Plain http only on this computer.** Saving an `http://` endpoint for another computer
  (including a LAN server such as `http://192.168.1.10:11434`) is refused, so API keys and
  notes never cross a network unencrypted. Such a server needs https, or a local
  forwarder (which then counts as local only in the "requests go to this computer" sense).
  An endpoint saved by an older version is kept, so the user sees it, and the transport
  refuses to send to it.
- **Two HTTP clients.** Requests to local endpoints use a client that follows no
  redirects, ignores system proxies and resolves names only to loopback. Remote requests
  follow up to 5 redirects, only to the same host and port over https: never to this
  computer, and never to another host, because some providers' keys travel in their own
  headers (`x-api-key`, `x-goog-api-key`), which reqwest only strips from standard auth
  headers.
- Localhost still doesn't prove on-device inference; the folder-privacy hint says a local
  server could pass requests on.
- **Dependency:** `url` 2.5.8 (MIT OR Apache-2.0) as a direct dependency. It was already in
  the lockfile through reqwest and Tauri; no new crate is downloaded.

## 2026-11-12 — AXIS Hub as a bundled Notes plugin (T-230)

- The Windows launcher is available as a dashboard widget and sidebar panel.
  Settings → Plugins controls availability for the vault. The views share one
  device-local library with the previous Hub prototype, and the plugin opens
  its launcher UI on demand.
- The plugin retains the validated JSON shortcut pack format. Native commands
  resolve saved IDs and handle Windows app discovery, icon extraction and
  launch. Revision-checked atomic writes let multiple mounted views safely
  share the same library.
- Promote `tempfile` 3.27.0 (MIT OR Apache-2.0) from dev-only for atomic writes.
  Use the already locked Windows dependencies `windows` 0.61.3 and `png` 0.18.1
  directly for the Windows Shell and PNG encoding. Both are MIT OR Apache-2.0.

## 2026-11-09: Middle-click opens in a new tab everywhere (T-203)

- **One rule for everything that opens a note on click:** a click opens it in the current tab; Ctrl/Cmd+click or a middle-click (pressing the scroll wheel) opens it in a new tab, as in Obsidian and browsers.
- **Shared helper:** `src/lib/openClick.ts` (`openOnClick`) gives an element all three handlers. It also cancels the wheel's mousedown, so the browser's auto-scroll doesn't start.
- **Where it applies:**
  - newly: search results, backlinks and unlinked mentions, the tasks view, canvas note cards, the running-timer chip, calendar days and dashboard source lines;
  - `[[links]]` in rendered text (task lists, dashboards, AI answers);
  - graph nodes: Sigma doesn't report middle-clicks, so an `auxclick` on the graph opens the hovered node;
  - folders with a dashboard (the dashboard opens in a new tab).
  - It already worked for file-tree notes, editor links and dashboard tiles.

## 2026-11-09: AI skill results are saved at once, with the AI icon (T-201)

- **Skill results skip the draft step and are saved straight into the vault**, at the human's request:
  - Web pages go next to their note (`<note> - <skill>.html`).
  - Teach file sets go into the folder.
  - Grill me conversations are saved after every reply and kept up to date.
  - Skills run on picked files make a real note in that folder instead of a draft.
- **The block shows what was saved,** with buttons to open it (in a tab or the browser). If saving fails, it says so and offers the save button again.
- **Every file a skill saves gets the 🇦🇮 icon** (the Anguilla flag, U+1F1E6 U+1F1EE, which Windows draws as the letters "AI"; the human already used it by hand). An icon the user already chose is kept. Skill folders AXISNotes creates under `Skills/` get it too.
- **Nothing is lost:**
  - A Teach file that replaces an existing one (Progress.md) moves the old one to the OS trash first.
  - New saved files are recorded for Ctrl+Z in the file tree (T-200), which takes them back while unchanged.
  - Discarding a Grill me conversation moves its saved file to the trash.
- **Privacy marks (T-195) still apply** to everything saved. Drafts remain for Ask AI, AI blocks and Quick Chat answers, which aren't skill results.

## 2026-11-09: Practice tests, flash cards and lessons test the subject, not the notes' layout (T-204)

- **The problem:** a practice test made from notes in folders like `Week 1` to `Week 5` asked which week covered which topic, instead of testing the material. The model sees each note's path, and the instructions only said "write a practice test on the notes".
- **The fix:** Practice test, Flash cards and Teach me (its exercises) share study rules (`STUDY_RULES` in `builtinSkills.ts`):
  - test what the notes teach, like a school exam;
  - never ask which week, lecture, note, file, folder, heading or date a topic was in, or the order topics came in, and never mention those labels;
  - cover all the material in proportion;
  - favour why, how and apply questions, including some that combine topics;
  - use plausible wrong options;
  - leave out course admin.
- Mind map branches by topic, not by note or week. Grill me and Handoff are about plans and work, so they're unchanged.
- **Who gets it:** the built-in skills, which include any vault without its own copies. A skill already copied into a vault's `Skills/` folder keeps its own text until it's copied again.

## 2026-11-09: Edit with AI, reviewed change by change (T-199)

- **Fix writing has a third mode, "Your instruction"** ("Edit with AI" in the command palette). The user writes any instruction ("make this a numbered list", "shorten by half"); the request uses the general chat model at balanced effort rather than the quick-fix one, because a rewrite can be substantial. The prompt asks for the full edited text with everything the instruction doesn't touch kept exactly, links, tags and block ids included.
- **Which diff is shown:**
  - Light edits are still reviewed word by word.
  - A rewrite with more than 40 word changes, or changed text over half the length, is reviewed line by line (`diffForReview` → `diffLines`), since word changes would be a confetti of fragments.
  - Either way each change can be kept or rejected, and the result goes through the editor (undo history) or `editNote` with an exact-match check.
- **"Review as edit" in an AI block** (shown when the block was opened on a selection) closes the block and opens the same review with the answer as the proposed replacement: fences removed, the selection's leading and trailing whitespace kept. No second request is made. "Replace selection" stays for a blind replace.

## 2026-11-09: Suggest tags, title and links (T-198)

- "Suggest tags, title and links" (command palette) asks the model set for text fixes (normally the cheap one) for JSON.
- **The request:**
  - the note, attached by path, so its rules apply;
  - the vault's existing tags, most used first, at most 200;
  - link candidates: notes the note mentions by name or alias (3+ characters) outside code and existing links, nearest first, at most 60.
- **The answer is validated** (`suggest.ts` `parseSuggestions`):
  - tags must be valid tag syntax;
  - link targets must be candidate paths;
  - each link's text must appear in the note outside code and links.
  - Anything else is a problem sent back for one retry (`askValidated`).
  - Tags the note already has, in frontmatter or inline, are dropped, and a title equal to the current one counts as none.
- **Nothing changes until the user ticks suggestions and applies them:**
  - tags are merged into the frontmatter `tags` list;
  - each link replaces the first plain mention with `[[path]]`, or `[[path|words]]` when the words differ from the note's name;
  - the title is a rename through the normal rename, so links to the note update.

## 2026-11-08: Ask your vault, with citations (T-197)

- **Retrieval is the full-text index, not embeddings.** `Index::passages` (`src-tauri/src/index/passages.rs`):
  - takes the question's words (3+ letters, minus a stopword list) and "quoted phrases";
  - runs an FTS5 OR query ranked by the existing `bm25(fts, 8.0, 1.0)`, over at most 40 notes;
  - splits each note at its headings (not inside code blocks) and keeps up to 3 sections per note that mention the most terms;
  - packs them best-first into 8,000 estimated tokens.
  - No new dependency, no model download, and it works offline. Semantic search can come later as an explicit mode.
- **The webview never supplies passage text.** It sends `RunRequest.passages` (path + heading). The Rust layer re-reads each section from the file (frontmatter stripped, cut to 6,000 characters) and holds the request to each note's rule, mark and allowlist, like `attach`.
  - A section whose heading has gone since it was found is left out.
  - Each passage carries a `cite` attribute (`[[School/Bio#Energy]]`), which the model is told to quote.
- **Rules.** `vault_passages` leaves out notes under "AI: never" (or marked never) and reports how many. Local-only notes are only used with "Include local-only notes", and then only a local model can answer, enforced when the request is read.
- **Rule floor.** `RunRequest.atLeast` raises a request's rule to the conversation's strictest so far. Ask AI and AI blocks send it with every follow-up, because earlier answers go back as plain text: a follow-up that only retrieves open notes, after an answer drawn from local-only ones, still needs a local model. It can only make a request stricter.
- **Prompt order.** Attached notes and passages now go right after the system prompt, not just before the newest question, so a conversation's turns share a growing cached opening.
- **UI.**
  - Started from "Ask your vault" in the palette (Ctrl+Shift+J), which opens Ask AI in vault mode.
  - It shows "Using N passages from M notes" (expandable), then the answer, then a Sources list.
  - Citations to passages that weren't sent are struck through and labelled "not in sources".

## 2026-11-08: Ctrl+Z / Ctrl+Y in the file tree (T-200)

- **Each sidebar action records how to reverse it.** Reversing returns the step that redoes it. Ctrl+Z undoes, and Ctrl+Y or Ctrl+Shift+Z redoes. History is per vault, kept in memory, up to 50 steps.
- **What can be undone:**
  - rename and move (inline rename, drag, Move to…, cut and paste);
  - delete;
  - new note or folder;
  - pasted copies;
  - order (drag, Alt+↑/↓, Sort A–Z);
  - icon, row colours, AI access and allowed models.
- **Grouping:** dragging several items, a drag that moves and reorders, and a paste are one step each. A colours dialog is one step for everything changed while it was open.
- **Delete stays a move to the OS trash.** Undo puts the items back from the trash with `trash::os_limited`, which the `trash` crate already in use provides on Windows and Linux; it isn't available on macOS, where the error says to restore from Finder.
  - New `restore_entries` command: it restores the newest trash item deleted from each path since the delete, and nothing at all unless every path is found and its place is free.
  - Icons, colours, order and dashboards that the delete removed come back too.
- **Never loses work:**
  - Undoing a new note or a pasted copy takes it back to the trash only while its text is unchanged; a new folder only while it's empty. Otherwise it's refused with a message.
  - A step that fails is dropped with an error, never half-retried.
- **Where the keys work:** in the tree, and anywhere focus isn't in a text box, the editor (which keeps its own undo), an embedded page or an open dialog.

## 2026-11-08: Follow-up questions in Ask AI and AI blocks (T-196)

- Ask AI and plain-prompt AI blocks keep a conversation. After an answer the box empties for a follow-up. Each follow-up re-sends the same attached notes (cheap with T-195's prompt caching) and the earlier exchanges (`conversation.ts` `withHistory`).
- Earlier exchanges are dropped, oldest whole exchange first, past about 8,000 estimated tokens, and a selection the user included rides on the first message kept.
- While a conversation is open, what it reads (note, folder, selection) is locked. Earlier answers are sent again as plain text, so changing the sources mid-conversation could send a local-only answer to a cloud model; "New question" forgets the conversation and unlocks them.
- Insert, Append and drafts still use the latest answer. "Save conversation" (after a follow-up) writes a Markdown draft, marked with the answer's rule (T-195). Retry in a block asks the latest question again with the conversation as it was before it.
- Answers render as light Markdown (`AnswerText`: headings, lists, code blocks, inline styles) built from `InlineText` tokens, never HTML, so an answer can't inject markup; `[[links]]` open their note.
- `Turn` and the transcript moved from skills to `src/features/ai/conversation.ts`; Grill me uses them unchanged.

## 2026-11-08: AI output keeps its sources' privacy; allowed models per folder; prompt caching (T-195)

- **Note-level mark.** A note can carry its own AI rule as `ai-access: any|local|never` in its frontmatter (HTML pages: `<meta name="ai-access" content="…">`). The Rust layer (`privacy::rule_for_note`) holds every note a request reads to the stricter of its folder rule and its own mark. An unknown value, a non-string value, or a mark inside YAML that doesn't parse counts as `never`, so it fails closed. A mark never loosens a folder rule.
- **Provenance.** `RunResult.rule` is the strictest rule of everything the request read. Every place that saves AI output marks it:
  - drafts (`createDraft({ rule })`), Ask AI's "Save as note", skill pages and files, and Quick Chat drafts are written with the mark;
  - inserting or appending an answer into an existing, looser note raises that note's mark (`raiseNoteRule`) and says so in a notice.
  - Without this, a summary of a `Lab` (local-only) note saved under `School` would be readable by cloud AI. The key is `ai-access`, not `ai`, so it can't collide with a user's own property.
- **Where marks are honoured.**
  - The index exposes marks (`Index::ai_marks`, `NoteRef.aiAccess`), so "Ask AI about this folder" leaves marked notes out.
  - The Claude connector (T-193) hides marked notes from lists, search, tasks and backlinks. For reads and writes it checks the file itself, so a mark added a moment ago counts.
- **Allowed models.** `ai.models` in the vault config maps a folder or note to the models its notes may go to (`"<provider id>/<model>"` or `"<provider id>/*"`), using the nearest-folder lookup the rules use. A request must suit the list of every folder it reads from, and fallbacks are filtered the same way.
  - When nothing is left, the request is refused as Blocked, naming each folder's list, and logged.
  - A value that isn't a list of strings allows nothing.
  - Set from the file tree: "Allowed models…".
- **Prompt caching.** Anthropic gets `cache_control: ephemeral` on the system prompt and on the end of everything before the newest message (attached notes and earlier turns); prefixes under the model's minimum just aren't cached. OpenAI and Gemini cache automatically.
  - Every codec reports `cachedInputTokens`, already included in `inputTokens`; Anthropic's separate cache counts are added in.
  - The request log stores the count and Settings → AI shows "(N cached)".
  - The cost estimate before sending still assumes no cache hit, because a hit can't be known in advance.

## 2026-11-08: Claude Desktop and Claude Code connect to a vault over MCP (T-193)

- Anthropic offers no sign-in that lets another app spend a user's Claude plan (unlike the ChatGPT sign-in in T-141), and its terms don't allow apps to offer claude.ai login without approval. So AXISNotes doesn't call Claude on the plan; Claude Desktop or Claude Code (which run on the plan) call AXISNotes instead, through the Model Context Protocol.
- The connector is the app's own program started as `AXISNotes --mcp --vault <folder>` (`src-tauri/src/mcp/`): JSON-RPC over stdin/stdout, one message per line, no window, no network listener, no new dependency. `main.rs` checks for `--mcp` before Tauri starts. It works with AXISNotes closed; when the app is open, its watcher picks up the connector's writes like any outside edit.
- Off until the user turns it on (Settings → Claude saves `claude.enabled` / `claude.allowChanges` in `.axisnotes/config.json`); the connector reads that file on every request, so turning it off applies at once. Changes are a second switch; no tool deletes, moves or renames.
- Claude is cloud AI, so only paths whose AI rule is "any" are shown; everything fails closed (unreadable config refuses all; an unknown rule value counts as "never"; rules match exact-case and any-case, the stricter wins). Paths Claude sends are respelled from the folder listing, and a segment the listing doesn't contain but the file system opens (8.3 short names like `MEDICA~1`) is refused. A hidden note and a missing note get the same answer.
- Writes are Markdown only, revision-checked (`edit_note` needs the `modifiedMs` from `read_note`; `replace_in_note` needs a unique match and writes against the mtime it read). The daily-note tool uses the vault's folder and format; the daily template isn't applied (templates are expanded in the UI).
- Each tool call is logged, metadata only (time, tool, path asked for, outcome), to `.axisnotes/claude-activity.jsonl` (trimmed past 256 KB); Settings → Claude shows the latest.
- Known cost: an AXISNotes update closes running connectors (the installer replaces the program), so Claude shows it disconnected until restarted.

## 2026-11-07: Skill web pages stay copyable (T-191)

- **Every HTML page a skill makes gets a small guard, first in its `<head>`** (`src/features/skills/copyable.ts`). This covers page skills (flash cards, practice tests, mind maps) and the `.html` files of a Teach session.
  - The guard makes all text selectable, overriding any `user-select: none`.
  - Listeners on `window` in the capture phase run before the page's own handlers for copy, cut, paste, select, the right-click menu and Ctrl/⌘+A/C/V/X, and skip them. The page therefore can't cancel these, but the browser's own action and the `input` events that follow a paste still happen.
  - A click that ends a text selection isn't passed to the page, so selecting a card's text doesn't flip it. Clicks on buttons, links and fields always pass.
  - Why: model-written pages often turn these off, for example to make cards flip on click. A rule in the prompt alone can't be relied on, so it's also stated (`COPYABLE_RULE`) and enforced.
- **Pages made before this keep their old behaviour.** Saved files are never rewritten. Running the skill again makes a copyable page.
- **"Copy text"** sits beside a page result and on any web page opened in the vault. It copies the page's saved text, one block per line, read from the file without running it. Text that a page's script writes isn't included, and the app says so. That text can still be selected and copied in the page itself: in its tab, where the in-app frame (T-190) runs the guard as well, or in the browser.

## 2026-11-08: Links in web pages shown in the app (T-192)

- **The problem:** a web link clicked in a page shown in the app (T-190) sent the frame to a site its `frame-src` doesn't allow, leaving a blocked-page icon until Reload. `target="_blank"` links did nothing, because the sandbox has no popups.
- **The page protocol appends a small link handler to every `.html` it serves** (`LINK_SCRIPT` in `src-tauri/src/pages.rs`). The file on disk is unchanged.
  - The handler runs on a left click on an `http(s)` or `axispage` link that the page's own script didn't `preventDefault`, without Ctrl, Shift, Alt or Meta.
  - It cancels the navigation and posts `{ axisnotesLink: href }` to the parent.
  - Links within the same page (`#section`) still scroll it.
- **`WebFileView` takes a link only when all of these hold:**
  - the message comes from its own frame's window;
  - the frame has focus, which it gets when the user clicks in it, so a page can't open links by itself while it loads;
  - it is at least one second after the last one taken.
- **Where a link goes:**
  - **Web links** open in the default browser through the new `open_web_link` command. That command takes only `http(s)` URLs (with no whitespace or control characters, up to 4096 bytes) and reuses T-182's `browser_command` (`rundll32 url.dll,FileProtocolHandler` on Windows).
  - **Vault links** (other pages, notes, images) open in a tab when the file is in the file tree; otherwise a notice says the file isn't in the vault.
- **Not a new capability:** a page could always ask the user to press Open in browser. The sandbox, the null origin and the CSP from T-190 are unchanged; the frame still has no `allow-popups`.

## 2026-11-07: Web pages shown inside the app (T-190)

The user asked to view vault HTML in the app instead of the default browser. This supersedes the T-174 rule that pages never run inside the app.

- **`axispage://localhost/<vault path>`** (`http://axispage.localhost/…` on Windows), registered in `src-tauri/src/pages.rs`, serves vault `.html`/`.htm` pages and the CSS, JS, images and fonts they link to. Notes, grids, config and every other type get a 403. Paths outside the vault are refused, and only GET is answered. Files larger than 25 MB aren't served.
- **The page shows in a sandboxed `<iframe>`** in its tab (`WebFileView`), with `sandbox="allow-scripts allow-forms allow-modals"`. It never gets `allow-same-origin`, popups or top navigation, so it runs with a null origin and can't touch the app's DOM.
  - This is the security boundary. Tauri treats every protocol the app registers as local (`is_local_url`), so a page running _as_ `axispage` could call every command.
  - With a null origin, Tauri's IPC protocol rejects the call ("Origin header is not a valid URL"). Its invoke key is given only to the top-level page.
- **The response's CSP repeats the sandbox and blocks the network:**
  - `sandbox allow-scripts allow-forms allow-modals; default-src 'none'`;
  - scripts, styles, images, fonts and media from the page's own origin, inline, `data:` and `blob:`;
  - `form-action 'none'`, `base-uri 'none'`.
  - There is no `connect-src`, so `fetch`, XHR and WebSocket are all refused. Pages remain self-contained files, as the AI skills already write them.
- **The app's CSP gains `frame-src http://axispage.localhost axispage://localhost`.**
- **Open in browser stays** in the page's toolbar, for links to the web and for pages that need the network. The browser preview (memory backend) has no page protocol and still shows the old "Open in browser" card.
- **AI skill pages open in a tab**: Open page, Save next to the note and Try the practice page. Open in browser is a secondary button.
- **Checked on the real app (2026-11-07)**: see `.agents/reviews/T-190.md` for the probe page's results.
- **Tauri still injects its IPC bridge into the frame on Windows** (`__TAURI_INTERNALS__`, `window.ipc`, `chrome.webview` exist there). In the real app no command ran from the page through `invoke`, either `postMessage` bridge or a direct request to the IPC endpoint. Re-run `.agents/qa/T-190/probe.html` after Tauri or wry upgrades, and never give the frame `allow-same-origin`.

## 2026-11-06: App colours: the user's own sidebar and note-area colours (T-178)

- **Settings → Appearance → App colours** sets four colours over any theme except Translucent:
  - sidebar background and text (both side panels and the status bar);
  - main background and text (the note area with its tabs).
  - Twelve two-surface presets have plain names of their own. Every preset's text meets 4.5:1 on its background; Cream's sidebar text was darkened from the suggested `#586e75` (4.39:1) to `#52676e` (4.86:1).
- **Stored as `appearance.appColors`** (`#rrggbb`, or "" for the theme's) in `.axisnotes/config.json`, like the other appearance settings. With nothing set, no stylesheet is added. Anything that isn't a hex colour is ignored, so a hand-edited value can't inject CSS.
- **Each surface's theme tokens are rebuilt from its two colours** and scoped to its own elements (`.content`; `.sidebar` and `.statusbar`). This keeps a light sidebar beside a dark note area readable.
  - The rebuilt tokens are text, muted text, borders, hovers, the active row, code and selection backgrounds, and `color-scheme` (so the `light-dark()` syntax, callout and heading colours pick the right half).
  - Muted text fades no further than 3.5:1.
  - Text left unset is dark on light backgrounds and light on dark ones.
  - A text colour below 4.5:1 shows a warning but is allowed.
- **Headings 1–6 and `color` are re-pointed per surface.** Both are inherited as values already resolved on `:root`, so without this a surface kept the theme's text and heading colours. A heading-colour preset still wins over the surface's own headings.
- **Off for Translucent.** That theme's panes are tints over the desktop, and solid colours would hide it. Settings says so.

## 2026-11-06: Theme revamp, step one: four built-in themes removed (T-176)

- **High contrast, Retro, Glass and Minimal are gone** (their tokens, structural CSS, picker tiles and miniatures). Light, Dark, Match system, Darker and Translucent stay, as do user themes and CSS snippets. This supersedes those four from the 2026-10-09 entry (T-067).
- **A vault that saved one gets the kept theme of the same mode**, mapped by `REMOVED_THEMES` in `src/app/config.ts`: Minimal and Retro become Light, High contrast becomes Dark, Glass becomes Match system (it followed the OS).
  - The config is migrated on load, and is saved with the new id on the user's next change.
  - `applyAppearance` and `effectiveMode` map the old ids too, so a stale id never leaves the app unstyled or looks for a user theme called `axis:retro`.
  - Only the `axis:`-prefixed ids are mapped, so a user's own `retro.css` (saved as `retro`) still loads.

## 2026-11-06: Drafts, Quick Chat and AI skills (T-173, T-174, T-175)

- **Drafts (T-174):**
  - AI-made files that the user hasn't kept yet live in `.axisnotes/drafts/`, which is hidden, so they stay out of the tree, search and links. Saving moves the file into a folder and discarding sends it to the OS trash, so nothing new is needed on disk and the user's notes stay plain files.
  - HTML pages (quizzes, flash cards, lessons) open in the default browser through `open_in_browser`. That command only accepts `.html`/`.htm` vault files. Pages never run inside the app's webview, where they could reach Tauri IPC. (Superseded 2026-11-07 by T-190: pages show in the app in a sandboxed, null-origin frame.)
- **Quick Chat (T-173):** the Agent's window shows the panel and posts the text. The request runs in the main window through the same `aiRun` path, so privacy rules, the request log and the Agent's states apply. The main window resizes the Agent's window (`core:window:allow-set-size` on `main` only).
- **Skills (T-175):**
  - A skill is a `SKILL.md`: YAML frontmatter with `name` and `description`, as in the Agent Skills folder layout, plus AXIS's `title`, `output` (markdown, html, chat or files) and `reads` (note or folder), followed by the instructions. Any provider and model can run one, since it is just a system prompt.
  - Six skills are built in: Mind map, Practice test, Flash cards, Grill me, Handoff and Teach me.
  - `Skills/<name>/SKILL.md` in the vault adds a skill, or replaces a built-in of the same name. "Copy the built-in AI skills into the vault" writes the built-ins there to edit, and "Make an AI skill from this note" turns a note into one. Other AI tools can read them as files.
  - Output checks: an HTML page is pulled from the reply. Teach's files must be plain `.md`/`.html` names in the starting folder, at most 12 files of 512 KB each. If a reply doesn't fit, the model is asked once more with the problems. Teach replaces existing files of the same name (its Progress.md) only after the user presses Save, which lists which files are new and which replace one.
  - A folder skill (Teach) reads the starting folder's notes through `folderScope`, so "AI: never" notes are left out. Rust still checks every attached note.
- No new dependencies.

## 2026-11-05: AI block, folder context and the Agent (T-163, T-170, T-171)

- **AI block (T-163):** a CodeMirror block widget, not text, so nothing reaches the file until the user inserts an answer. Block state lives in a zustand store, so a block keeps its prompt and its streaming answer if CodeMirror recreates the widget. The last model and effort chosen are remembered per vault in `localStorage`, on this device only.
- **Folder context (T-170):** the webview chooses which notes to attach and leaves out "AI: never" notes, listing them. Rust still reads every attached note and checks its rule, failing closed. A request takes at most 100 notes.
- **Agent (T-171):**
  - **Activity:** every AI run goes through `backend.aiRun`. A wrapper (`src/ipc/aiActivity.ts`) announces start, first text and end, with no content, so the Agent covers every AI feature without changes to each one.
  - **State:** the main window works out the state (`agentModel.ts`). Timers fire only when the state would change by itself; nothing polls.
  - **Its own window:** a second Tauri window loads the same bundle with `?agent`. It is transparent, borderless, always on top and kept off the taskbar, and sized to the figure so no invisible area takes clicks. Its capability (`capabilities/agent.json`) allows events, window getters, dragging and a context menu. It receives only what to draw and posts back clicks and menu choices. It never reads notes or calls providers.
  - **Lifetime:** closing the main window quits the app (Rust `on_window_event`). Turning the Agent off unmounts the bridge, which closes the window and stops every listener and timer.
  - **Entry point:** `main.tsx` now loads `App` (or `AgentApp`) with a dynamic import, so the Agent's window doesn't evaluate the whole app.
  - **In a browser:** with no second window available, the Agent floats inside the page.
- No new dependencies.

## 2026-11-05: Split panes with draggable tabs (T-164)

- The main area holds split panes like Obsidian's. Dragging a tab onto another pane's tab row moves it there; onto a pane's middle moves it in; onto an edge (the outer quarter) splits that pane on that side. A pane whose last tab closes or leaves goes away. The tab menu and command palette also offer "Split right", "Split down" and "Close pane".
- `src/app/panes.ts` keeps a tree of row/column splits with each pane's own `TabsState`. The store keeps the focused pane's tabs in `tabs`, as before, so every existing tab action, shortcut and caller works on the focused pane unchanged. Pressing or focusing inside a pane makes it the focused one.
- Panes are positioned absolutely from the tree, rather than nested in DOM splits, so splitting or closing one never remounts the others' editors.
- Each pane's tabs are saved per vault under `axisnotes.panes:<root>`. `axisnotes.tabs:<root>` still holds the focused pane's tabs, so an older build reopens with those.
- The same note can show in two panes. After one saves, the other reloads it, or shows the "changed on disk" banner if it has unsaved edits. Only the focused pane's editor takes commands and shows its word count. No new dependency.

## 2026-10-29: Optional ChatGPT subscription connection (T-141)

- Add a separate `chatgpt` provider for the official Sign in with ChatGPT public-client flow. Eligible users explicitly approve plan usage; ordinary API-key providers retain their own billing. There is no universal way to apply every provider's chat subscription to an API key.
- Native Rust owns browser sign-in, an ephemeral loopback callback, state/nonce/PKCE, RS256 JWKS identity validation, account/client binding, serialized token refresh and OS-keychain credentials. Settings and IPC return connection status and email only. OAuth records use small base64 keychain entries with a generation manifest published last, respecting Windows Credential Manager's 2,560-byte entry ceiling. Replacing/disconnecting removes the previous entries. Callback attempts expire after three minutes and cancellation/removal fences late credentials.
- Subscription requests use only `https://api.openai.com/v1`, streamed Responses with `store:false`, developer messages instead of system messages, and omit unsupported temperature/output-cap fields. Model choices come from the connected account, never bundled API defaults. Success requires `response.completed`; partial/failed streams are errors.
- If a subscription is selected, disconnected, disabled or over quota, never fall back to a paid API-key provider. Source privacy rules and local token caps remain enforced. Browser previews cannot pretend to sign in or perform subscription inference.
- Enable the existing reqwest dependency's standard `form` feature for OAuth. reqwest and its added transitive serde_urlencoded dependency are MIT OR Apache-2.0 licensed; ryu is Apache-2.0 OR BSL-1.0 licensed; the lockfile pins their versions. Add fs2 0.4.3 (MIT OR Apache-2.0) for OS-released file locks so separate AXISNotes instances cannot race rotating refresh tokens. No new frontend dependency.
- Availability is provider-controlled. Official support covers eligible open-source/local projects; paid or remotely hosted distribution requires OpenAI access approval. This implementation does not claim other subscriptions support reuse.
- References: https://developers.openai.com/siwc/token-sharing-open-source/sign-in ; https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference ; https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations

## 2026-10-29: Search settings (T-143)

- **Settings has a "Search settings" box** at the top of its section list, focused when Settings opens. While it holds text, the sections are shown one under another with only the matching settings left visible, and those work in place (change a font straight from the results). A setting matches when every typed word is in its own text, the heading of its group, the label of the setting holding it, or its section's name; a section's name shows the whole section. "No settings match" appears when nothing is left. Escape clears the search before it closes Settings; choosing a section leaves the search.
- **The filter works on what is rendered** (`src/features/settings/settingsSearch.ts`): rows, list items and checkboxes are hidden with a class, not removed, so no section needs a separate search index that could drift from its controls. A MutationObserver re-runs it as sections finish loading (fonts, templates); it watches content only, not the classes it sets.
- **Live sections are offered as links, not opened:** AI (which asks every provider for its models when it opens), Web clipper, Updates and Icon & image packs load data on mount, so a search lists them as "Open …" rows matched on a short keyword list (providers, API key, model names, pairing, updates folder, emoji …) and opens the page when clicked.

## 2026-10-29: Zen mode and file tree animations always play (T-147)

- **Zen mode's side panels, tab row and window buttons slide in and out**, and so does each folder's arrow and contents in the file tree, **even with Windows animations off.** Windows' setting turns on `prefers-reduced-motion`, and the compact overlay and the T-146 Zen rules dropped their transitions under it, so on the human's machine nothing slid. Like the docked panels (see `.shell`), these play anyway because the human asked for them. The rules sit after, and outrank, the overlay's reduced-motion rule.
- **Panels open with a keyframe slide** (`zen-slide-from-left/right`, 200 ms) as well as the transition, because the right panel is mounted only while it shows and so has no closed state to transition from. They close with a 180 ms transition, matching `SLIDE_MS`, after which the right panel unmounts.
- **File tree folders:** a single arrow turns 90° (160 ms) as a folder opens or closes, and the rows a folder reveals drop in (opacity and 6 px, 180 ms), each starting 14 ms after the one above (capped at 12 steps). Only rows revealed by opening one folder animate; first show, a vault's saved open folders and revealing the open note (several folders at once) don't.

## 2026-10-29: Zen mode (T-146)

- **Zen mode (F11, the palette, or the new button left of the right-panel button in the tab row)** makes the window full screen and shows only the note, like Zen Browser's compact mode. The side panels, tab row, window buttons and status bar are hidden; pointing within 6 px of the window's left or right edge slides that panel in over the note, and the top edge slides down the tab row with the window buttons and a Leave Zen mode button. Each part hides 350 ms after the pointer leaves it (with 32 px of slack), but stays while a menu or dialog is open or while text is typed in it. The panel shortcuts and buttons reveal panels too.
- **It reuses the compact layout's overlay panels** (`shell compact zen`), so panel state, widths and the docked layout are untouched and come back as they were. Zen mode itself isn't saved; the app starts out of it.
- **Full screen** goes through the window API (`WindowFrame.setFullscreen`, Tauri's `setFullscreen`, permission `core:window:allow-set-fullscreen`); in a browser it uses the Fullscreen API, and leaving browser full screen (Esc) leaves Zen mode. If full screen is refused, Zen mode still hides everything.

## 2026-10-29: Icons in right-click menus; rounded accent selection in the file tree (T-145)

- **Every item in the file tree, tab and tab-group menus has an icon** before its label, the same Lucide icon the command palette uses for that action where there is one (New note, grid and canvas; Rename; Move to; Delete; Pin; group and ungroup; Close). Icons are muted; a dangerous item's icon takes its red. Labels are unchanged, so tests and screen readers read the same text.
- **File tree rows are rounded (8 px) and inset 6 px from the panel's edges, like Obsidian's.** The selected row is an accent-coloured rounded box: a 1 px accent outline over a 14% accent tint. Rows with their own background colour keep it and still get the outline.

## 2026-10-29: Context menus stay inside the window (T-144)

- **The file tree's right-click menu, the tab menu and the tab-group editor open above or to the left of the pointer when they would run past the bottom or right edge of the window**, like the operating system's own menus. If neither side of the pointer has room, the menu sits against the edge; one taller than the window starts 8 px from the top and scrolls. Before, they always opened at the pointer, so right-clicking low in the sidebar hid most of the file menu.
- One helper, `src/app/menuPosition.ts`: a pure `fitMenu` for the geometry, and `useFitToViewport`, which measures the menu in a layout effect before it is painted, so it never flashes off screen. It converts between screen and style pixels, so a zoomed panel's menu is placed correctly too.

## 2026-10-29: Heading colour presets (T-142)

- **Settings → Appearance → Heading colours** offers presets: Theme default (as before), Accent, Rainbow, Amber, Ocean, Forest and Berry. Each colours headings 1–6 separately, with a lighter shade in dark themes (`light-dark()`), and the choice applies at once. It is saved as `appearance.headingColors` in the vault's config; an unknown value falls back to Theme default.
- **How it is drawn:** the presets live in `HEADING_COLORS` (`src/app/appearance.ts`) and set `--heading-1`…`--heading-6` on the document; each `.cm-lp-hN` line sets `--heading` from its level, so toggle headings follow too. With Theme default the level variables are removed and fall back to the theme's `--heading`, so custom themes and CSS snippets can still set their own. The note title keeps the theme's heading colour.

## 2026-10-29: Obsidian-style code blocks; one Code block command (T-140)

- **The command menu keeps only Inline code and Code block** for code (plus the Mermaid diagram). The 13 per-language commands (Python code block, Java code block, ...) are gone: Code block leaves the cursor after the opening fence, where the language is typed with suggestions, exactly like typing three backticks. Code block also has no Turn into row any more, so it appears once; it always starts a new block (below a line with text). The palette's Insert code block still wraps a selection.
- **Syntax colours now actually show.** The highlight rules gave each token a class, which makes CodeMirror ignore the rule's colour, and no CSS styled those classes, so code was uncoloured. Each class (`cm-code-keyword`, `-string`, `-comment`, `-number`, `-variable`, `-function`, `-definition`, `-builtin`, `-type`, `-operator`) is now coloured in `editor.css` from `--syntax-*` variables. The defaults follow One Light / One Dark, the palette in the human's Obsidian screenshot; High contrast keeps its own.
- **Code blocks draw like Obsidian's when the cursor is elsewhere:** a rounded box with padding, the language name in the top-right corner (`python`, `PY` → "Python", from CodeMirror's language list, else as typed), the fence lines hidden, and a thin indent guide at each indent level (`--syntax-guide`). With the cursor in the block its fences show as typed for editing. Mermaid blocks are left to the diagram renderer.

## 2026-10-29: Marks close as you type; Ctrl+B, Ctrl+I and formatting commands (T-139)

- **Typing a backtick or `*` inserts its closer, with the cursor between** (`src/features/editor/inlineMarks.ts`). A second mark in an empty pair grows it (`**|**`, or two backticks each side), and three backticks alone on a line become a code block with the cursor after the opening fence, where the language goes. Typing the mark at its closer steps over the whole closer, so `**bold**` typed in full comes out right. With text selected, a backtick or `*` wraps it and keeps it selected.
- **It gets out of the way of ordinary text:** no pairing touching a letter or digit (`2*3`, or an apostrophe-like backtick inside a word), after a backslash, or in code, frontmatter, raw HTML, comments or math. A space in an empty `*` pair drops the closer, so `* ` still starts a bullet and `2 * 3` stays as typed; Enter on a line holding only `***` keeps a rule. Backspace in an empty pair removes one mark from each side. Only for one plain cursor, never during IME composition.
- **Bold (Ctrl+B), Italic (Ctrl+I), Strikethrough (Ctrl+Shift+S) and Insert inline code (Ctrl+E)** are app commands, so they're remappable and in the palette; Bold, Italic and Strikethrough are also in the command menu under Text style. They wrap a selection or unwrap it when the marks are already there, and leave an empty cursor between an empty pair. Their shortcuts only act with focus in a note editor (`onlyIn: ".cm-editor"`), so the grid keeps its own Ctrl+B, and they edit the focused editor (an embed or canvas card too). `***x***` counts as both bold and italic, so each toggles separately.
- `_` and `~` are not paired as you type: `snake_case` and `~` for "about" are too common.

## 2026-10-29: Fold arrow styles (T-138)

- **Settings → Appearance → Fold arrows** picks how the arrows that fold headings and toggle lists look: Triangle (the default, as before), Chevron, Arrow, Circled chevron, Plus and minus, or Boxed plus and minus. It is saved as `appearance.foldArrow` in the vault's config; an unknown value falls back to Triangle.
- **The icons are inline SVGs used as CSS masks** (`FOLD_ARROWS` in `src/app/appearance.ts`), filled with the text colour, so they follow every theme and a change applies at once without redrawing the editor. Each style gives its closed icon, an optional open icon (plus → minus) and how far it turns when opened (90° for arrows, none for plus/minus). The widget no longer holds a `▸` character; its `aria-label` and `aria-expanded` are unchanged. No dependency added.

## 2026-10-29: A lone `1` stays text; digits pick headings in the command menu (T-137)

- **Typing `1` on an empty line no longer inserts `1. `.** It turned a plain `1` into a list the user didn't ask for, and broke the command menu opened with Ctrl+/ on an empty line, where `1` should find Heading 1. A numbered list still starts as soon as `.` follows a number (`1.` → `1. `), so this supersedes only the `1` rule of the T-071 entry below; its `1. ` follow-ups (`10`, `1:30`, `1/2`) are gone with it.
- **In the command menu, `1` to `6` on their own list Heading N, then Toggle heading N** (with their Turn into rows on a line with text), so Enter makes that heading. CodeMirror matches a one-character query only against a label's first letter, so a digit matched nothing before. Other numbers and longer queries filter as before; a disabled heading command stays hidden.

## 2026-10-22: Updates run the installer directly again (T-123)

- **The update window from T-119 is gone.** On the human's machine every update after 0.3.20 failed with the installer's "Error opening file for writing: …\AXISNotes\axisnotes.exe": the installed exe and the update window's temp copy both refused writes (Windows error 5, not 32 "in use"), with no process holding them, while `uninstall.exe` beside it and fresh copies of the same exe were writable. Bitdefender's behaviour monitor (ATC) is running there; an unsigned app copying itself to `%TEMP%`, running the copy and that starting an installer is a dropper pattern. Bitdefender's own logs weren't readable, so this is the likely cause rather than a proven one. 0.3.19 → 0.3.20 (installer started directly) had worked.
- **Human decision:** go back to the installer's own passive window (`/P /UPDATE /R`), which keeps the AXISNotes artwork (header, sidebar, icon) from T-119.
- `updates_install` also clears the staging folder first (old installers, the update window's leftovers); files it can't remove are left.
- A copy of 0.3.20–0.3.22 still runs its own update window when updating _from_ those versions; a machine where that was blocked needs the new installer run by hand once.

## 2026-10-21: AXISNotes's own update window and branded installer (T-119)

- **Updates install in our own window**, not the NSIS installer's passive progress window. The app can't show it itself (the installer replaces its files), so `updates_install` copies the running executable to `%TEMP%\AXISNotes-update\AXISNotes-updater.exe`, writes a job file (installer, app to reopen, versions, notes) and starts the copy with `--axis-updater <job>`, then quits. In that mode `run()` builds only the update window (the same embedded pages, `window.__AXIS_UPDATER__` set, its own WebView2 data folder), which runs the verified installer with `/S /UPDATE` and then reopens the app. The copy has a different name from `axisnotes.exe`, which the installer closes if still running. If the window can't start, the old passive installer (`/P /UPDATE /R`) runs instead. A failed install says so and offers Open AXISNotes or Close.
- **Always the dark palette** in the update window: it shows before any vault (so any theme) is open, and the pearl logo is drawn for dark backgrounds.
- **Installer artwork** (`src-tauri/installer/{sidebar,header}.bmp`, plus the app icon) for fresh installs, made by `scripts/installer-art.py` from the app icon and the dark theme tokens. That script uses **Pillow** (HPND/MIT-CMU licence), a development tool only; nothing from it ships in the app.
- The first update to show the new window is the one after the version that adds it: an update is installed by the version already running.

## 2026-10-20: Import from Notion, Obsidian, Evernote and Markdown (T-103)

- **One "Import notes" dialog, one entry per app**, each saying in a sentence how to get the export out: Notion ("Markdown & CSV" `.zip`, or the unzipped folder), Obsidian (vault folder), Evernote (`.enex`, or a folder of them, one folder per notebook) and Markdown or HTML (a folder or `.zip`, which covers Bear, Logseq, Roam, Typora, Joplin and Simplenote). It replaces the Obsidian-only dialog and the `import_obsidian` command with `inspect_import(kind, source)` and `import_notes(kind, source, target, options)`.
- **Always a new folder.** The default is `Imported/<App> <YYYY-MM-DD>`, and if that folder (or file) exists the import goes to `… 2`, `… 3`. Importing into the vault root is no longer offered. Inside the folder, names are made unique per folder, ignoring case. Nothing in the vault is overwritten: a file that somehow exists is skipped and listed. This supersedes T-032's "skip what exists, or import into the root".
- **The work is in Rust** (`src-tauri/src/import/`). A preview lists counts and warnings before anything is written. The import reports `import://progress` events (at most ten a second) for a progress bar, then rescans the index once.
- **Notion**:
  - The 32-hex-character IDs are dropped from file and folder names. A page, its folder of subpages and its database keep one name, and pages left with the same title become `Untitled`, `Untitled 2`.
  - Relative Markdown links, and `notion.so` addresses whose ID is in the export, become wikilinks with the full vault path (`[[Imported/Notion 2026-10-20/Home/Plan|Plan]]`). The full path can't resolve to a same-named note elsewhere, and renames still update it. Links to attachments keep Markdown syntax with a corrected relative path, which also works in other editors. Links to files missing from the export are left as written and counted in the summary.
  - Databases: the full table (`_all.csv`) wins over the view CSV, and links to the view are redirected to it. Tables become `.axgrid` grids with a bold header row, or optionally Markdown tables whose first column links to the row pages. A row page's leading `Property: value` lines become YAML frontmatter, but only for names that are columns of its database, so ordinary text with a colon stays. `Tags` becomes a list.
  - The opening `# Title` that only repeats the page name is dropped, because AXISNotes shows the file name as the title.
  - Multi-part exports (a zip of `Part-N.zip`) are read part by part through a temporary copy of each inner zip. Entries are read straight from the zip, never unpacked under their long names, which can exceed Windows' path limit.
- **Markdown/HTML**: `.md`, `.markdown` and `.txt` become notes, and HTML pages are converted to Markdown. Relative links to notes become wikilinks, and a zip's single wrapping folder is unwrapped. Logseq's `logseq/` folder (settings, backups) is left out, and so is `__MACOSX`. Names are cleaned only where Windows can't store them.
- **Evernote**: each note keeps its title, and created/updated dates, tags, source URL and author become frontmatter. ENML becomes Markdown: `div` lines, bold and italic (including Evernote's `style` spans), to-dos (`- [ ]`), lists, tables, code and quotes. Attachments go to `Attachments/` beside the notes and are embedded where the note shows them. They're matched by MD5, as `<en-media hash>` requires, and an attachment the text doesn't show gets a link at the end.
- **Obsidian** is unchanged in kind: notes are copied byte for byte, JSON Canvas files are converted, and template and daily-note settings are offered. It now also gets the new folder, progress and summary.
- **No new dependencies.** HTML/ENML and the ENEX wrapper are read by a small forgiving tokenizer (`import/html.rs`). quick-xml (MIT) was already in the lockfile, but its strict parsing rejects HTML and its API changes between releases. CSV parsing and MD5 (used only to match Evernote hashes) are a few dozen lines each, and both are tested against RFC vectors. Zip reading reuses the `zip` crate (MIT) already used for packs.
- **Deferred:** OneNote, Apple Notes, Google Keep (Takeout JSON), Roam/Logseq JSON and EDN exports, Joplin `.jex` and Bear `.textbundle` (TextBundle needs its `text.md` renamed after the bundle), and Evernote note-to-note links (`evernote:///` addresses carry no IDs that are in the export). Each needs its own parser and fixtures.

## 2026-10-20: Home and folder dashboards (T-100)

- **Layouts live in the vault config, not in a new file format:** `.axisnotes/config.json` → `dashboards`, keyed by folder path (`""` is the vault's Home). Each holds `enabled` and an ordered list of widgets (`calendar`, `tasks`, `schedule`, `links` with pinned paths, `recent`). A per-folder file would have been a new storage format, which needs the human's approval (AXIS_BUILD_PROMPT.md), and path keys already work for folder icons and colours. Saved layouts are checked on read; unknown widgets and malformed links are dropped, so a hand-edited config can't break the view.
- **Nothing is lost by turning a dashboard off.** Removing a folder's dashboard (or trashing the folder) sets `enabled: false` and keeps the widgets, so adding it back restores the layout. Renaming or moving a folder re-keys dashboards inside it and updates pinned links anywhere. A pinned link whose file is gone stays as a "Missing" card that can be relinked or removed, never silently rebound. Home always exists and can't be removed; until it is first edited it shows the default widgets, with fixed IDs so the first edit finds its widget.
- **Dashboards open in tabs** as a `dashboard` view whose path is the folder. No note is active while one shows (`activePath` is null), so note panels don't treat a folder as a note. Restored tabs are checked against folders as well as files.
- **The day schedule is derived; Notes has no calendar storage** (AXIS Calendar is a separate, unbuilt suite app). It shows lines in today's daily note that start with a time (`- 09:00 Standup`, `- [ ] 2-3pm Lecture`, `07:30 Run`), plus tasks anywhere in scope that are due today and start with a time. Accepted times: `9:00`, `09.30`, `9am`, `2:30 pm` and ranges (`14:00–15:30`, `2-3pm`, where the end's am/pm also applies to the start unless that would put the start after the end). Headings, frontmatter and code blocks are skipped. Timed tasks can be ticked off in place, through the same revision-checked edit as the Tasks view.
- **Today's tasks** are open tasks due today or earlier, every task in today's daily note, and tasks due today that are already done (so a tick doesn't make the row vanish). A folder dashboard scopes tasks, the schedule, recent files and the link picker to that folder; the calendar always shows the vault's daily notes.

## 2026-10-19: Icon and image packs (T-091)

- **Packs live in the vault, hidden:** `.axisnotes/packs/icons/<Pack>/` and `.axisnotes/packs/images/<Pack>/`, so they travel with the vault (sync, backup, another computer) without showing in the file tree. The user chose this over a visible `Packs/` folder and over app-wide packs (which would leave notes pointing outside their vault). Icons and covers refer to pack files by vault path (`image:.axisnotes/packs/…`, `[[.axisnotes/packs/…]]`) instead of copying them into `attachments/`. Covers that use a pack image don't show in Obsidian, which ignores dot-folders.
- **Upload from a folder or a `.zip`** (the user asked for both). Importing flattens the pack: images only, an icon pack with SVGs keeps only those (packs often repeat each icon as PNGs in several sizes), and the shallowest copy of a repeated name wins. Limits: 25 MB per image (larger ones are skipped), 10,000 images and 500 MB per pack, 100,000 zip entries. Only a zip entry's base name is used, so entries can't escape the pack folder; sizes are re-checked while reading. Files are copied into a hidden staging folder and renamed into place, so a failed import leaves nothing behind. Removing a pack moves it to the OS trash.
- **One-colour icon packs** (all SVGs, naming no colour but black or `currentColor`) are marked at import (`.pack.json`) and drawn with a CSS mask: in the text colour by default (saved as `color: currentColor`), or any colour picked. Other packs show their own colours.
- **Asset scope:** the open vault's `.axisnotes/packs` is added to the asset-protocol scope by name, because scope globs skip dot-folders on macOS and Linux.
- **Dependency:** `zip` 7.4 (MIT), with `typed-path` (MIT OR Apache-2.0) and `zopfli` (Apache-2.0); `flate2` and `crc32fast` were already in the tree. 7.x rather than the newest 9.x, which needs a newer Rust.

## 2026-10-19: Notion-style command menu: Turn into, toggles and descriptions (T-090)

- **Toggles are Obsidian foldable callouts:** `> [!toggle|h1]- Title` with the inside on the `> ` lines below. `|h1`–`|h6` (callout metadata) makes a toggle heading; without it the toggle is a toggle list. `+` is open and `-` closed, so the open/closed state is saved in the note and Obsidian folds the same block. The user chose this over plain headings with folding (no distinct block, state not saved) and HTML `<details>` (HTML in notes, awkward to edit).
- **Toggles are drawn in two parts:** a state field hides a closed toggle's inside (hiding across line breaks must come from a state field) and makes it atomic for the cursor; a view plugin draws the arrow, the heading size and the indent, showing the Markdown only on a focused title line like the rest of the live preview. Code fences are tracked while scanning rather than read from the syntax tree, which may not be parsed that far yet.
- **New blocks and Turn into, like Notion:** a block command (text, headings, lists, task, toggles, quote, callout, code) starts a new line under a line that has text, and replaces an empty line. While a query is typed on a line with text, each block command is followed by its "Turn into", which changes the current line and keeps its text.
- **Descriptions** sit under each command's label (an icon tile on the left, the Markdown hint on the right).

## 2026-10-18: Obsidian-style graph physics and a tree layout (T-086)

- **Live physics with d3-force instead of ForceAtlas2.** Obsidian's graph is a live simulation you can drag, with four sliders (centre, repel, link force, link distance); d3-force has exactly those forces, stops by itself when it cools (`alphaMin`), and pauses with `requestAnimationFrame` when the window is hidden. ForceAtlas2 has no link distance and no dragging story, so `graphology-layout-forceatlas2` is removed. Up to 120 ms of ticks run before the first frame so the graph doesn't open as a cloud; the rest animates. Graphs over 1,500 notes use a coarser Barnes–Hut (`theta` 1.2, `distanceMax` 600) and cool faster. The physics now runs on the main thread (ForceAtlas2 used a worker for big graphs); it only runs while the graph view is open and settling.
- **Dragging** pins the node to the pointer and keeps the simulation warm (`alphaTarget` 0.3) so neighbours follow. Sigma rescales the whole graph to fit while it settles; the first drag, pan or zoom (or the simulation ending) freezes that frame (`setCustomBBox`), otherwise the dragged node would drift away from the pointer. **Animate** scatters the nodes and re-fits.
- **Display and groups don't re-run the layout:** node size, link thickness, arrows, text fade and colour groups go through sigma's reducers and a refresh; force sliders reheat the existing simulation. Filter and theme changes rebuild the graph but reuse each note's last position, so nothing jumps.
- **Colour groups** use the filter syntax (`text`, `tag:x`, `path:x`); the first matching group wins, like Obsidian.
- **Tree layout** (Graph | Tree switch): a breadth-first spanning tree of a root note's links or backlinks, or the vault's folders, drawn as SVG (boxes and labels are easier to read and style than WebGL, and trees are capped at 1,500 notes). Each note appears once, at its shallowest level; further links to it are counted (`+n`), not drawn. Siblings are alphabetical because the Rust graph's edges are sorted, not in note order. Columns per level with headings, elbow connectors, the path to the hovered/focused (else open) note in the accent colour, collapsible subtrees, pan/zoom/fit, and ARIA tree keyboard navigation. Root: the chosen note, else the open note, else the most-linked note; right-click any node to re-root.
- **Settings are per device** (`localStorage` key `axisnotes.graph`, sanitized on load). The local graph in the sidebar keeps the default look and forces.
- Sigma now mounts with `allowInvalidContainer`, so a view opened while the window is minimized (zero size) draws once the resize observer sees room.

| Package                           | Version | License | Purpose                                                 |
| --------------------------------- | ------- | ------- | ------------------------------------------------------- |
| d3-force                          | 3.0     | ISC     | Graph physics (already in the lockfile through Mermaid) |
| @types/d3-force                   | 3.0     | MIT     | Types (dev)                                             |
| ~~graphology-layout-forceatlas2~~ | —       | MIT     | Removed: replaced by d3-force                           |

## 2026-10-13: Images, video and audio in notes, including from the web (T-075)

- **Embeds on a line of their own render inline**, in both Obsidian syntaxes:
  - `![[photo.png|300]]` (as before), `![[clip.mp4]]` and `![[talk.mp3]]` from the vault;
  - Markdown `![alt|300](path)`, with relative `../` paths and `%20`/`<…>` for spaces;
  - web images and video files, `![](https://…/pic.jpg)` and `![](https://…/clip.mp4)`;
  - YouTube and Vimeo links, `![](https://youtu.be/…)`, as their players. YouTube uses its privacy-enhanced `youtube-nocookie.com` player and keeps a `t=` start time.
  - Video and audio files opened from the file tree play in the app too.
- **Getting media in:**
  - Pasting a screenshot saves it as Obsidian does, `Pasted image 20261013211845.png`; a copied file keeps its own name. Text copied from Excel or Word, which also carries a picture of itself, still pastes as text.
  - Files dropped from Explorer/Finder onto a note are copied into the vault and embedded where they land. Files already in the vault are linked, not copied.
  - "Image, video or audio…" in the command menu opens the system file picker.
  - Dragging a file from the file tree into a note embeds it (a note becomes a `[[link]]`).
  - Names that clash with another file use the full path; names a wikilink can't hold (`#`, `|`, `[`, `]`, `^`) use `![](<path>)`.
- **Attachment folder** (Settings → Files & links), stored as `attachments.folder` in `.axisnotes/config.json`, uses Obsidian's forms: empty for the vault root, `./` next to the note, `./name` a folder next to the note, else a vault folder. The default is `Attachments`.
- **The page never names a file outside the vault for the backend to read.**
  - Rust catches the window's drop event and keeps the dropped paths; `import_dropped` imports only those.
  - `pick_attachments` runs the native picker itself.
  - Pasted bytes go to `save_attachment` as the raw IPC body (no base64), with names in percent-encoded headers.
  - Copies are atomic (a hidden temporary file, then a rename), and names count up (`clip 1.mp4`).
- **Network: an approved exception to "no network except AI".** The user asked for web media like Obsidian's (2026-10-13). A note that embeds web media loads it from those sites when shown; vault media never leaves the device. The CSP gains:
  - `img-src https:`;
  - `media-src 'self' asset: http://asset.localhost blob: https:`, which local video/audio also needs;
  - `frame-src https://www.youtube-nocookie.com https://player.vimeo.com`, and no other frames.
- **Players are sandboxed iframes** (`allow-scripts allow-same-origin allow-presentation`, no popups) with a `strict-origin-when-cross-origin` referrer, which YouTube needs to play. Tauri does inject its IPC bridge into them, but every call from their origin is refused. Checked on the real app (2026-10-13): app commands (`current_vault`, `list_tree`), core ones (`plugin:app|version`, `plugin:event|listen`, "allowed on: URL: local") and a raw request to the IPC endpoint (no invoke key) all fail from the YouTube frame, while the app's own calls work.

## 2026-10-12: Closing never loses an edit either (T-074)

- **Closing the window saves every open document first**, the same way installing an update does (`src/features/files/beforeExit.ts`: freeze the window, wait a moment for blur-committed edits, `saveAll()`).
  - The frontend listens for Tauri's close request, which keeps the window open (Tauri prevents the close while JS listens), and closes it with `destroy`. The capability adds `core:window:allow-destroy`.
- **If anything can't be saved, the window stays open** and the status bar names the notes: "Not closed, so no edits are lost. Unsaved changes in “Welcome” (changed on disk). Resolve it, or close again to quit without saving it."
  - Closing again within 15 s still saves everything it can, then quits without the rest. A failing disk or network folder must never trap the user in the app.
- **A note closed while its "changed on disk" or "moved or deleted" banner shows keeps the editor's version in a recovery file** (`Name (unsaved …).md`, T-073's mechanism). Before, switching notes dropped it silently. The file on disk is not touched, and a moved or deleted note is not brought back.
- **An embed whose source block changed keeps the edit and asks.** Its autosave no longer reloads the block over the edit. The embed header offers **Reload from source** or **Keep mine** (write this version over the changed block). If the block is gone, it offers **Discard my edit**. Until the user chooses, installing and closing name it as a conflict. This replaced T-073's `preserveEdits` switch.

## 2026-10-10: Installing an update saves everything first (T-073)

- **"Install and restart" (banner and Settings → Updates) saves every open document before it starts the installer**, because the installer closes the app at once (`app.exit(0)`) and an edit still inside the autosave delay would be lost.
  - Notes, grids, canvases and editable embeds register a `flush` with `src/features/files/unsavedWork.ts`. `saveAll()` calls them all, waits for the writes (including the final write of a document that just closed) and returns what is still not on disk. A flush that throws counts as unsaved.
  - **A closed document's failed final write goes into a recovery file.** A document that closes (e.g. switching notes) writes its last changes once, after any save already under way. If that write fails, the changes are written to a new file next to the original, `Name (unsaved 2026-10-10 14-03-22).md`, and the user is told.
    - Each document notes the vault it was loaded from. Its final write and any recovery file happen only while that vault is open: opening another vault switches the backend before the old editor unmounts. The recovery file is only ever created, never overwritten.
    - If it can't be created either, `saveAll` tries again and reports the file until it works, so installing is refused meanwhile.
    - This replaced retrying the original write, which could lose content (a later save "settled" it), raise false failures, or recreate a renamed or deleted file. A new, clearly named file has none of those problems. It follows the build prompt's `Note (conflict YYYY-MM-DD).md` convention.
  - While installing (`preserveEdits`), an embed whose source block changed keeps its edit and reports a conflict. It does not reload over the edit as its ordinary autosave does. This also applies to a save already under way when Install was clicked.
  - A document that keeps changing while it saves is saved again, up to three times.
  - Saves wait until no write is in flight, then re-check that the document still needs saving. Before, two saves queued behind one write both wrote, and the second's mtime check raised a false conflict.
- **If anything can't be saved, nothing is installed.** That covers an unresolved "changed on disk" conflict, a note moved or deleted elsewhere, or a failed write. The banner names each file and why ("Unsaved changes in “School/Biology” (changed on disk)"), so the user can resolve it and try again. Saving never forces past a conflict: the user decides which version wins.
- **The window is made `inert` while it saves and installs**, so no new edit can start after the save. It is restored if installing is refused or fails.
  - The global shortcut listener ignores every key while the window is inert, because shortcuts like Ctrl+Shift+B would otherwise still change a note.
  - The install buttons prevent `mousedown`, so pressing one doesn't blur an embed (which could reload over its edit) before `install()` has turned on `preserveEdits`.
- **`write_file` and `create_file` take an optional `vault_root`.** They refuse (`Io`) if it isn't the open vault. Closing writes and recovery files pass the vault their document was loaded from.
  - A frontend check alone can't order against a vault switch: `open_vault` is async, so the backend can switch while the store still names the old vault.
  - `updates_install` itself is unchanged; the guard runs before it is called.
- **A grid change is handed to the save directly** (`markDirty(serialize)`), and install waits one macrotask after freezing. A cell committed by install's blur is otherwise still unrendered React state when the save runs, and the old sheet would be written.

## 2026-10-10: Lists start as you type `-` or `1` (T-071)

- **Typing `-` at the start of a line inserts `- `**, so the line is a bullet straight away; no space is needed. Before existing text, it turns that line into a bullet. **Typing `1` on an empty line inserts `1. `**, and typing `.` after a number at a line's start inserts `. `.
- **The next keystroke can take it back, so ordinary text still comes out as typed:**
  - A space, or the `.` of `1.`, is absorbed, since the formatting already added it. That way `- `, `1. ` and `1.` habits don't leave double spaces.
  - `-` after an auto `- ` gives `--`, so `---` still makes a rule or frontmatter.
  - A digit, or `,` `:` `/` `)` `-`, after an auto `1. ` gives plain text (`10`, `2026`, `1:30`, `1/2`, `1,000`). A digit after an auto `1.` or `3. ` gives a decimal (`1.5`, `3.5`).
  - Backspace right after the formatting leaves only the character that was typed.
  - The state is forgotten as soon as the cursor moves or anything else changes.
- **Never in code, frontmatter or `$$` math**, never with several cursors, and never during IME composition, so Chinese, Japanese and Korean input methods are untouched. Only `1` starts a numbered list on its own; other numbers at a line's start are usually text.
- **Live preview shows the bullet on the line being edited too.** The raw `-` appears only while the cursor is on the dash itself. Before, the bullet only rendered once the cursor left the line. A bullet just started under a paragraph (`- ` with nothing after it) is paragraph text to the Markdown parser, so it gets a bullet while it's typed as well.
- Enter continuing a list, and Enter on an empty item ending it, come from CodeMirror's Markdown keymap, which was already active.

## 2026-10-10: Translucent theme effects: Clear, Blur, Frosted, Mica, Mica Alt (T-072)

- **An Effect slider replaces the "Blur behind the window" checkbox.** It has five stops, from most to least see-through: **Clear** (no effect), **Blur** (Tauri `blur`), **Frosted** (`acrylic`, the old blur and still the default), **Mica** (`mica`) and **Mica Alt** (`tabbed`). Clickable names sit under the slider, and the hint describes the chosen effect.
  - These are all the materials Windows offers a window, and they're all Tauri `setEffects` effects. macOS has many vibrancy materials, but see-through windows are Windows-only here for now (T-069).
  - Blur is documented to lag while dragging on newer Windows 11 builds, and the hint says so. Mica and Mica Alt are Windows 11 only.
- **Saved as `appearance.windowEffect`.** A 0.3.1 config with `windowBlur: false` migrates to Clear, and anything else gets Frosted, which is the same acrylic as before. The old key is left in place, as unknown keys always are.
- **Every effect except Clear needs Windows' "Transparency effects".** Measured on a machine with them off: Windows accepts all four materials but paints each as a solid fill. So while the setting is off:
  - the app sends no effect, and the window looks Clear;
  - the hint names the Windows setting;
  - the choice is still saved, and it applies the moment the setting is turned on (`prefers-reduced-transparency` is watched live).

## 2026-10-09: Translucent theme with an opacity setting (T-069)

- **Translucent (`axis:translucent`) makes the window itself see-through**, so the desktop shows behind the app. It follows the OS light/dark setting.
  - **Window opacity** (20–100%, default 80%) and **Blur behind the window** (default on) appear in Settings → Appearance while it's the theme. They're saved as `appearance.windowOpacity` and `appearance.windowBlur` in `.axisnotes/config.json`; older configs get the defaults.
  - The blur is Windows acrylic (`setEffects`), like Windows Terminal's acrylic. At 100% the window is solid and nothing is blurred.
- **The main window is created transparent** (`transparent: true` in `tauri.conf.json`). This is needed because WebView2 can't become see-through after the window exists.
  - Every other theme paints an opaque page, so they look the same as before.
  - `app.css` paints a solid light or dark page under the app until a theme takes over, so the page is never see-through by accident. It is not an inline `<style>` in `index.html`: Tauri hashes inline styles into the CSP, which disables `'unsafe-inline'` and blocks the styles CodeMirror injects (trailing spaces then vanish while typing).
  - The capability adds `core:window:allow-set-effects` (clearing effects uses it too).
- **Only the backdrop carries the opacity** (`--tl-alpha`, set on the document). Panes are faint tints over it, so nested surfaces (an editor inside a pane, buttons on a panel) don't stack up into opaque patches. Menus and dialogs stay nearly solid, for reading. Tokens stay plain `rgba()`, which the graph's colour parser can read.
- **Windows only for now.** macOS would need Tauri's private API, which isn't allowed in the App Store, and Linux depends on the compositor. Elsewhere the theme stays solid, and its settings are disabled with an explanation.

## 2026-10-09: Five more built-in themes, and theme tiles (T-067)

- **Darker, Minimal, Glass, High contrast and Retro** join Light, Dark and Match system:
  - **Darker:** near-black surfaces for OLED screens, with a soft violet accent.
  - **Minimal:** warm white and monochrome ink, with hairline dividers and quietly underlined links.
  - **Glass:** frosted, translucent floating panels over a soft wallpaper, like macOS. It follows the OS light/dark setting.
  - **High contrast:** black, white and yellow. Links are underlined and focus rings are strong. Body and muted text meet WCAG AAA.
  - **Retro:** cream paper, ink lines, hard offset shadows, monospace UI and serif note text, and a pinstriped title bar.
- **The new themes' saved ids are `axis:darker`, `axis:minimal`, `axis:glass`, `axis:contrast` and `axis:retro`.**
  - A user theme's id is its file name, and a colon can't be in a Windows file name. So a vault that already has its own `retro.css` keeps loading it.
  - CSS keeps short names (`data-theme="retro"`, via `themeCssName`).
  - Light, Dark and Match system keep their old ids.
- **Glass frosts a `::before` layer behind each pane and dialog**, never the pane itself:
  - `backdrop-filter` on the pane would make it the containing block of fixed-position menus (file tree, handwriting fixes), shifting and clipping them.
  - It uses no `isolation` either, because a stacking context per pane lets the next pane paint over a menu.
- **Themes stay CSS variables.**
  - New tokens cover what themes needed beyond colours: `--bg-elevated`, `--app-backdrop`, `--link`, `--heading`, `--scrim`, `--scrollbar`, `--radius-sm/-/md/lg` and `--shadow-pop/-modal`. Their defaults reproduce the old look, and feature CSS now uses them instead of fixed radii and shadows.
  - A few structural touches (floating glass panes, retro buttons) are scoped to their own `data-theme`.
  - User themes can override the new tokens too.
  - Fonts are system fonts only: no new dependencies or bundled font files.
- **Settings → Appearance → Theme is a grid of tiles.**
  - Each tile is a miniature of the app drawn with its own theme's tokens (`[data-theme-preview]`), so it looks right whatever theme is active.
  - The tiles are native radio buttons: arrow keys and screen readers work.
- **The graph follows theme changes.** `applyAppearance` fires `axisnotes:theme-changed`; `onThemeChange` also covers the OS switching light/dark. The graph rebuilds on either, because it reads colours once. Before, switching light/dark left the graph's old colours.
- **The OS dark-mode fallback only applies to Match system and user themes** (`:root:not([data-theme])`), so it can't leak into a named theme.

## 2026-10-07: Updates from a folder (T-066)

- **The user chose:** check on launch and ask before installing, with updates coming from a local folder for now (not GitHub Releases).
- **How it works:**
  - `scripts/publish-update.ps1 -Version X.Y.Z [-Notes …] [-Folder …]` sets the version, builds the NSIS installer and copies it into the updates folder next to a `latest.json` (`version`, `notes`, `pubDate`, and per platform a `file` and its `sha256`).
  - The default folder is `%USERPROFILE%\AXISNotes Updates`. Settings → Updates can point it anywhere, including a network share.
  - On launch, AXISNotes reads `latest.json`. If the version is newer (semver), a banner offers **Install and restart**. Nothing installs without that click. "Check for updates" is also in the command palette and in Settings.
  - Installing copies the installer to `%TEMP%\AXISNotes-update`, checks the copy's SHA-256 against the manifest and runs the copy with the NSIS flags `/P /UPDATE /R`: passive progress, update mode (shortcuts left as they are), relaunch when done. The app then quits so the installer can replace it.
- **Safety:**
  - The manifest's `file` must be a plain file name in the folder; paths are rejected.
  - The installer is started with an argument array, never a shell string.
  - The checksum is checked on the copy that runs, so a file changed after the check is never run.
  - The checksum proves the installer is the one the manifest names, not who made it. Anyone who can write to the updates folder can publish an update, so it should only be writable by you. Signed updates (Tauri's minisign updater) come with hosted releases.
  - Development builds refuse to install, so testing never overwrites the installed app.
  - Settings live in `updates.json` in the app's settings folder (device-local). With `AXIS_CONFIG_DIR` set (E2E tests), the default updates folder moves there too.
- **No network traffic:** AXISNotes only reads a folder. GitHub Releases with `tauri-plugin-updater` can be added later behind the same banner and settings.
- **Windows only for now:** macOS and Linux show the update but refuse to install.
- **The version now matters:** each published update needs a higher version. The script sets it in `package.json`, `tauri.conf.json` and `Cargo.toml`. This release is 0.2.0.
- **The first updater build has to be installed by hand.** 0.1.0 has no updater, so 0.2.0 is installed once with its installer. Later versions arrive through the banner.

| Package (Rust) | Version | License           | Purpose                                                 |
| -------------- | ------- | ----------------- | ------------------------------------------------------- |
| semver         | 1.0     | MIT OR Apache-2.0 | Comparing versions (already in the build through Tauri) |

## 2026-10-02: Hide/show side panels (T-064)

- **A button at the top right of the main area** hides both side panels, and brings them back. The same toggle is the command "Hide/show side panels" (`Ctrl+\`), and there are separate commands for the left and the right panel.
- **Per device:** which panels show is kept in local storage (`axisnotes.layout`), like zoom. It's about the screen you're on, not the vault.
- **Hidden left panel stays mounted** so the file tree and search keep their state. **The hidden right panel is unmounted** so its live graph does no work while it isn't visible.
- **Choosing a left-side view** (Files, Search, Tags, or Ctrl+Shift+F) shows the left panel again, so the result is never invisible.

## 2026-10-07: `[[/path]]` links are vault-absolute (T-065)

A wikilink target that starts with `/` names one exact note path from the vault root (`[[/Biology]]` is `Biology.md`, never `School/Biology.md`), with no name, suffix or alias matching. Without it, a root note can't be linked from a folder that has a note with the same name, because same-folder notes win.

- All three resolvers follow the rule: Rust `Index::resolve`, the graph `Resolver`, and the memory backend.
- `@@` and `((` write the shortest target that can't resolve elsewhere: the name; else the path; else `/path`.
- Obsidian also reads vault paths, so these links stay portable.
- Rename rewriting (Rust and memory) keeps a `/path` link absolute. When the new name and path would both resolve elsewhere, it falls back to `/path`.
- `@@` date links use `/Daily/…` only when another note could also match them, such as an archived copy.

## 2026-10-07: Command symbols: Ctrl+/, @@, ((, ::, :, $$, {{ (T-065)

The human chose the symbols after comparing what Notion, Obsidian, Roam, Logseq, Tana and Slack use.

- **Command menu: `Ctrl+/`** opens it at the cursor; typing after it filters it, as typing after `/` did.
  - It's an app command (`command-menu`), so it's remappable and listed in the palette. Outside a note it opens the palette.
  - CodeMirror's own `Mod-/` (toggle comment) is removed, so a remapped shortcut can't fall through to it.
  - A typed trigger is optional and **off by default**. Vaults that saved the old default `/` are moved to "" once on load (`migrateTriggers`, `quickCommands.triggerVersion: 2`). A trigger the user chose themselves (e.g. `;`) is kept.
- **`@@` dates and notes:**
  - Dates (today, tomorrow, yesterday, next weekday, in a week or two, or a typed `YYYY-MM-DD`) insert a link to that day's daily note, `[[2026-10-07]]`, using the daily-note format.
  - On a task line they insert the Tasks-format due date `📅 2026-10-07` instead.
  - Note names insert `[[Note]]`.
  - `@@` (not `@`) so email addresses and @-handles never open it.
- **`((` blocks across the vault:**
  - It searches the index for notes, then their paragraphs and list items (all words must match), and inserts the Obsidian-compatible `[[Note#^id]]`.
  - A block without an id gets one: in this note within the same edit; in another note with a fresh read and a conflict-checked write, as `[[Note#^` already did.
  - The block being typed in is never offered.
- **`::` inline properties:**
  - It works at the start of a line or list item and suggests keys already used in the vault (new Rust command `list_property_keys`, most used first). It inserts `key:: `.
  - The indexer now reads Dataview-style `key:: value` lines into a note's properties (frontmatter wins on a clash; code fences are skipped), so `prop:status=done` finds them too. `SCHEMA_VERSION` 3 makes existing indexes rebuild once. The index stays rebuildable from the files, and notes are not rewritten.
- **`:` emoji:** unchanged.
- **`$$` math:**
  - `$$…$$` renders with KaTeX when the cursor is elsewhere. It's display math on its own line(s) and inline math inside a sentence; code is skipped, and `\$$` is literal.
  - Typing the second `$` adds the closing `$$`.
  - KaTeX and its fonts are a lazy chunk (≈259 kB JS + 29 kB CSS), loaded on first use.
  - The dependency is pinned to the same version Mermaid already brings (0.16.x), so there's one copy.
- **`{{` template variables:** inside the templates folder it inserts the variable (`{{date}}`, `{{title}}`, `{{cursor}}`, `{{prompt:…}}`). In an ordinary note it inserts the value (today's date, the title) straight away.
- **All triggers are remappable** in Settings → Commands, and an empty field turns one off. Everything they write is plain Markdown that Obsidian and other editors read.
- **Menus are themed:** autocomplete popups now use the theme variables. They were CodeMirror's light default, which was unreadable in dark mode.

| Package | Version | License | Purpose                                               |
| ------- | ------- | ------- | ----------------------------------------------------- |
| katex   | 0.16.47 | MIT     | `$$` math rendering (lazy chunk, shared with Mermaid) |

## 2026-09-28: Zoom, text size, fonts and editor width (T-040)

- **Zoom for the whole app:**
  - Ctrl + = / Ctrl + − / Ctrl + 0 are "Zoom in", "Zoom out" and "Reset zoom" in the command list, so they can be remapped.
  - Ctrl + mouse wheel and the number-pad + also zoom, and so do the controls in Settings → Appearance.
  - Steps run from 50 % to 300 %.
  - The desktop app zooms the webview itself (`setZoom`, with the `core:webview:allow-set-webview-zoom` permission), so pointer positions on the canvas stay right. The browser preview uses CSS `zoom`.
  - Zoom is a per-device preference, kept in local storage (`axisnotes.zoom`).
  - Inside the canvas and the graph, which have their own zoom, the keys and wheel are left to them.
  - On the welcome screen, where command shortcuts aren't active, `installZoom` handles Ctrl + = / − / 0 itself (T-041).
- **Settings → Appearance** also has these, saved in the vault's config as `appearance: { noteFontSize, noteFont, uiFont, editorWidth }` and applied as CSS variables (`--note-font-size`, `--font-note`, `--font-ui`, `--editor-width`):
  - **Note text size:** 11–32 px, default 15. Headings grow with it.
  - **Note font** and **interface font:** any installed family, or the default. A font chosen on another computer stays selected, marked "(not installed)".
  - **Editor width:** narrow 640 px, medium 760 px (the default), wide 960 px, or full width.
- **Installed fonts** come from the `list_fonts` command, which uses `fontdb` to read the system font folders once and caches the result (0.14 s here). `fontdb` is pure Rust with no system libraries.
- The 5,000-note speed test now waits for background indexing (T-039) to finish before timing searches (6–51 ms). The 100 ms target applies to an indexed vault.

| Package (Rust) | Version | License                                                                              | Purpose                     |
| -------------- | ------- | ------------------------------------------------------------------------------------ | --------------------------- |
| fontdb         | 0.24    | MIT                                                                                  | Installed font families     |
| memmap2        | 0.9     | MIT OR Apache-2.0                                                                    | (fontdb) reading font files |
| slotmap        | 1.1     | **Zlib**, flagged: permissive, no copyleft; attribution in source distributions only | (fontdb) face storage       |
| tinyvec        | 1.13    | Zlib OR Apache-2.0 OR MIT                                                            | (fontdb) small vectors      |

## 2026-09-28: Big and messy folders open reliably (T-039)

- **The bug:** large real-world folders failed to open or froze the app. Reproduced with 20,000 notes, 40,000 files in `node_modules`, a 50 MB binary, a looping folder link, a broken folder link and a locked folder:
  - **One unreadable item failed the whole vault.** A broken link or a folder without permission made listing the tree fail with "cannot find the file specified".
  - **A folder link back up the tree looped** until the path grew too long, so opening hung for minutes.
  - **Opening waited for the index**, 24 s for 20,000 new notes, with nothing on screen.
- **Walking a vault (`vault::Walk`)**, shared by the file tree and the indexer:
  - It never fails: unreadable folders show as empty, and broken or unreadable items are skipped.
  - Folder links (Windows junctions, symlinks) are followed, so a vault can link to a shared folder elsewhere. A link is skipped when it points at a folder the walk is already inside (a loop) or at a target already followed through another link.
  - Only links are resolved to their real location, because resolving every folder cost seconds on Windows.
- **Opening no longer waits for the index:**
  - `Index::open_unsynced` opens the database at once, and a background thread with its own connection runs `sync_with_progress`, committing every 500 notes.
  - The database uses WAL with a 10 s busy timeout, so searches keep working meanwhile.
  - Progress goes out on `index://progress` and shows in the status bar ("Indexing notes… 4,000 of 20,000"). The note list refreshes when it finishes.
  - Opening another vault stops the old sync (a generation counter).
- **Measured on the test folder** (release build):
  - Tree: 0.31 s (6.4 MB).
  - First full index: 5.6 s, in the background.
  - Reopen with nothing changed: 0.3 s.
  - Previously: the tree failed, the index took 24 s in the foreground, and the loop hung.
- **Still open:**
  - Every external change reloads the whole tree (0.3 s at this size).
  - A single expanded folder with tens of thousands of files renders every row (the tree isn't virtualized).

## 2026-09-27: Renamed to AXISNotes (T-038)

- **Naming:** AXIS is the company, and this app is its product **AXISNotes**, written as one word with no space, like Microsoft and Microsoft Word.
  - User-facing text says AXISNotes: the window title, installer, Start menu, welcome screen, About ("AXISNotes by AXIS"), the extension (the "AXISNotes Web Clipper") and error messages.
  - The installer publisher is AXIS.
- **Internal names changed too, at the user's request, each with a migration so nothing is lost:**
  - **Bundle identifier:** `app.axis.desktop` → `app.axis.axisnotes`. The OS folders named after it hold AI settings, paired browsers, the request log and the webview's storage (recent vaults). `migrate::legacy_app_dirs` copies each old folder to its new name on startup, before any window opens, and only when the new folder doesn't exist yet. The old folders stay behind as a backup.
  - **Vault folder:** `.axis/` → `.axisnotes/`. `Vault::open` renames an existing `.axis/` when there's no `.axisnotes/` yet. Temporary files are now `.axisnotes-tmp`.
  - **Keychain service:** `AXIS` → `AXISNotes`. A key missing under the new name is looked up under the old one, moved across and deleted from the old entry. Deleting a key removes both.
  - **Program:** `axis.exe` → `axisnotes.exe` (the Cargo package `axisnotes`, library `axisnotes_lib`). The npm package is `axisnotes`.
- **Not renamed:**
  - The `.axgrid` and `.axcanvas` file extensions and the `axis:` link scheme inside canvas files. They're content formats in users' files, and "ax" works as the AXIS family prefix.
  - The test-only environment variables (`AXIS_OPEN_VAULT`, `AXIS_CLIPPER_PORT`, …) and the `axis.*` local-storage keys, which users never see.
- The build spec and older entries below still say "AXIS" and `.axis/`, which were correct when they were written.

## 2026-09-27: Phase 6 web clipper, import, polish and installers (T-030 – T-036)

- **Process change:** the user dropped Codex. Claude builds and verifies every task, and the cross-review rule in `AGENTS.md` no longer applies.

### Web clipper endpoint (T-030)

- **A tiny HTTP server on `127.0.0.1:38417`** (`tiny_http`, in its own thread), started with the app and switchable off in Settings → Web clipper. It is localhost only and never reachable from the network. `AXIS_CLIPPER_PORT` overrides the port (E2E).
- **Pairing, not open access:**
  - The app shows a 6-digit code. It is valid for 5 minutes and dies after 5 wrong tries.
  - The extension trades the code for a 256-bit random token.
  - Only the token's SHA-256 is stored, in `clipper.json` in the app config folder (not the vault).
  - Paired browsers are listed and can be revoked.
- **Web pages are refused:** any request with an `http(s)://` (or `null`) `Origin` gets a 403. Websites therefore can't pair or clip even though the endpoint is on localhost. The extension's requests carry an extension origin.
- **Clips become notes** in `Clippings/` (configurable):
  - Frontmatter: `source`, `clipped` (UTC), `clip` kind, `tags: [clipping, …]`.
  - Pages carry the extension's Markdown, selections become a blockquote with a link, links are a single Markdown link.
  - Screenshots go to `Clippings/attachments/*.png`, embedded with `![[…]]`.
  - Titles become safe file names, and a clash gets " 2", " 3" and so on.
  - A clip `id` is remembered (the last 500), so a retried delivery from the offline queue isn't saved twice.
  - With no vault open, the endpoint answers 503 and the extension keeps the clip.
- **Image embeds**: `![[photo.png]]` (with Obsidian's `|width`) renders in notes. Bare names resolve like Obsidian: the note's folder, then anywhere. Image files open in an image view instead of the text editor.
  - The images are served through Tauri's **asset protocol**. Its scope starts empty, and only the open vault's folder is allowed at runtime. The CSP allows `asset:` and `http://asset.localhost` for images only.

| Package (Rust)                                  | Version | License            | Purpose                    |
| ----------------------------------------------- | ------- | ------------------ | -------------------------- |
| tiny_http (+ ascii, chunked_transfer, httpdate) | 0.12    | MIT OR Apache-2.0  | Localhost clipper endpoint |
| base64                                          | 0.22    | MIT OR Apache-2.0  | Decode screenshots         |
| ring (direct; already used through rustls)      | 0.17    | Apache-2.0 AND ISC | Random tokens, SHA-256     |

### Browser extension (T-031)

- **One Manifest V3 extension for Chrome, Edge and Firefox** (`extension/`). It is plain JavaScript modules with no bundler. `pnpm build:extension` copies three vendored libraries and the icons in, and both are generated and gitignored. The background script is declared as both `service_worker` (Chromium) and `scripts` (Firefox 121+).
- **Clip kinds:**
  - **Page**: Mozilla Readability picks the article, and Turndown with the GFM plugin converts it to Markdown. Tables are kept, links and images are made absolute, and navigation and scripts are dropped.
  - **Selection** and **Link**: through the popup or the right-click menu.
  - **Screenshot**: `captureVisibleTab` of the visible tab.
  - Extraction runs in the page through `scripting.executeScript` with `activeTab`, so there are no always-on content scripts and no broad host access. The only host permission is `http://127.0.0.1/*`. Firefox asks for it when you pair.
- **Offline queue**: a clip that can't be delivered goes into `storage.local`. That happens when AXIS is closed, when no vault is open (503), or when the browser isn't paired yet. The queue holds up to 200 clips, with `unlimitedStorage` for screenshots. It is retried every minute, at browser start, after pairing, and from the popup's "Send now". Clips carry ids, so AXIS drops duplicates. Clips AXIS rejects as invalid are dropped, with the error shown.
- **The popup** shows the state (not running / not paired / no vault / connected), the pairing form, the queue count and a port setting.

| Package (dev; vendored into the extension) | Version | License    | Purpose               |
| ------------------------------------------ | ------- | ---------- | --------------------- |
| @mozilla/readability                       | 0.6.0   | Apache-2.0 | Find a page's article |
| turndown                                   | 7.2.4   | MIT        | HTML → Markdown       |
| turndown-plugin-gfm                        | 1.0.2   | MIT        | Tables, strikethrough |

### Obsidian import (T-032)

- **Copy, don't convert.** AXIS's Markdown is Obsidian's: wikilinks, embeds, block ids, nested tags, frontmatter and callouts. Notes and attachments are copied byte for byte into a folder of the vault (by default named after the Obsidian vault), or into the root. `[[Folder/Note]]` links keep working inside a subfolder because path links resolve by suffix.
- **Skipped**: `.obsidian/`, `.trash/`, dotfiles and `node_modules`. **Never overwritten**: a file that already exists is skipped and listed in the report. Importing a folder into itself (or the vault into itself) is refused. After a large import the index is rescanned, instead of relying on thousands of watcher events.
- **JSON Canvas → AXIS canvas**:
  - Note nodes become live note cards (`axis:` embeddables).
  - Text and link nodes become rounded cards with the text bound inside (as in Obsidian); links keep the URL as the card's link.
  - Groups become dashed frames with their label; other file nodes become a frame with `![[file]]`.
  - Edges become arrows from the named sides, with their labels, bound to both ends so they follow the cards (T-036).
- **Settings carried over (on request)**: the templates folder and daily-note folder, format and template from `.obsidian/templates.json` and `daily-notes.json`. The Moment.js date tokens Obsidian uses by default are the same in AXIS.
- **Obsidian syntax is now styled** in the editor: `==highlight==` (markers hidden off the active line), `%%comments%%` (dimmed) and `> [!type]` callouts (coloured by kind: note / tip / warning / question / quote).
- You can also open an Obsidian vault directly as an AXIS vault. Import is for merging one into an existing vault.

### Onboarding and settings polish (T-033)

- **The welcome screen** lists recent vaults (per device, in local storage) and reopens the last one on launch, which can be switched off. It says that Obsidian vaults open as they are. **Create new vault** can add example notes: a "Start here" guide that links to task and diagram examples, plus a meeting template. They are ordinary notes.
- **Getting started** is a checklist shown once for a newly created vault, and from the palette any time. It covers the guide, AI setup, web clipper pairing, Obsidian import and personalisation, each showing whether it's done where that's known (AI providers, paired browsers), plus the key shortcuts.
- **Keyboard shortcuts are remappable** (Settings → Keyboard shortcuts): click a command and press the new keys. They are stored in `.axis/config.json` as `hotkeys: { "<command id>": "Ctrl+Shift+K" | "" }`, and `""` removes a shortcut. A shortcut belongs to one command, so assigning or resetting takes it from whichever command had it. The palette shows the shortcuts in effect.
- **Settings → About** shows the version (from `package.json`, injected at build), where each kind of data lives, and the open-source credits.

### Performance pass (T-034)

- **Code splitting**: views and dialogs that aren't needed for the first paint load on demand with `React.lazy` (`app/lazy.ts` `lazyNamed` covers named exports). That includes grids, canvases (Excalidraw), graph views (sigma/graphology), tasks, the time report, settings, the AI dialogs, import and getting started. Before, the entry chunk was 1,118 KB; now it is 640 KB (215 KB gzipped). Lazy dialogs render inside `<Suspense fallback={null}>`, so tests wait for them with `findBy…`.
- **Formula functions** (formulajs) load on demand (`lib/formula/functions.ts`). Until they arrive, a formula that calls a function evaluates to `#BUSY!`. The properties panel re-renders when they load, and opening a grid starts the load alongside the grid chunk. Test setup preloads them.
- **Spellcheck**: the nspell engine lives in `spellcheck/hunspell.ts`, which only the worker imports, so the dictionary and nspell stay out of the main bundle.
- Search latency was already covered in Phase 1 (under 100 ms on 5,000 notes). The index and watcher paths were unchanged.

### Installers (T-035)

- **Targets**: Windows `.msi` (WiX) and `.exe` (NSIS), macOS `.dmg` (Apple Silicon and Intel builds), and a Linux AppImage. They are built by `.github/workflows/release.yml` using `tauri-apps/tauri-action` (MIT/Apache-2.0, CI only) when a `v*` tag is pushed or the workflow is started by hand, and attached to a draft release. The AppImage is built on Ubuntu 22.04 so it runs on older glibc versions.
- **Not code-signed yet.** Windows SmartScreen and macOS Gatekeeper will warn. Signing needs certificates, which means an Apple Developer account and a Windows code-signing certificate. That's the user's call; tauri-action picks up the signing secrets once they exist.
- **The browser extension ships inside the app.** `pnpm build:extension` also writes a clean `dist-extension/` (no tests), and `tauri build` runs it first (`beforeBuildCommand`). The bundle includes it as the `extension/` resource. Settings → Web clipper → **Open extension folder** opens it in the file manager for "Load unpacked". Development builds fall back to the source `extension/` folder. `build.rs` creates an empty `dist-extension/` so plain `cargo` builds still work. Publishing to the Chrome Web Store or Firefox Add-ons would need developer accounts, so it's left for later.
- **App icon**: a new AXIS mark (`src-tauri/icons/app-icon.svg`, generated with `tauri icon`) replaces the Tauri placeholder. It is also used for the extension. Version 0.1.0 is now the same in `package.json`, `Cargo.toml` and `tauri.conf.json`.
- **The AXIS logo (T-037)** is the user's own design: three rounded strokes in red, blue and green that form a triangle. The master is `src/assets/logo.svg`, cleaned of its embedded content-credential metadata and white background square. The app uses it on the welcome screen, in Settings → About and as the window favicon. The desktop icons are generated from it with `pnpm tauri icon src/assets/logo.svg`, and the extension's icons follow via `pnpm build:extension`.
- **New main logo (T-078)**: the user's pearl three-point mark (solid, white to cool grey gradient, transparent background) replaces the T-037 mark in `src/assets/logo.svg`, the desktop icons and the extension icons, with the same `tauri icon` pipeline. Being near-white, it gets a soft drop shadow in the app so it stays visible on light themes; on a light taskbar or Start menu the icon itself is faint.

### Phase 6 E2E and polish (T-036)

- **`e2e/specs/phase6.e2e.ts`** runs against the real app:
  - An image embed and an image opened on its own.
  - Obsidian import from a seeded sibling vault. The folder picker is native, so the spec calls the same `inspect_import` / `import_obsidian` commands, then checks the result in the UI: highlight and callout styling, and the converted canvas.
  - The web clipper, driven by the extension's own `extension/lib/queue.js` from Node: a clip queued while AXIS can't be reached, pairing with the code shown in Settings, then flushing, de-duplicating a resend, and a screenshot clip whose image renders.
  - Getting started, after the browser is paired.
  - A remapped shortcut, saved to `.axis/config.json` and then used.
  - E2E runs use their own clipper port (`AXIS_CLIPPER_PORT=38499`).
- **Fixes found along the way:**
  - Dialogs ignored Escape once their focused control disappeared, for example after pairing finishes. Escape pressed on the page is now passed to the open dialog, which applies its own rules (e.g. not while busy).
  - Spellcheck could flag words in code blocks that the background parser hadn't reached yet. It now parses the visible range first and checks again when parsing finishes.
  - Image files have their own icon in the file tree.
  - A Mermaid test now loads Mermaid in `beforeAll`, and an E2E selector is scoped to the main view after the lazy loading from T-034.

## 2026-09-27: Phase 5 AI features (T-025 – T-029)

### Spellcheck (T-025)

- **Hunspell in a Web Worker.** `nspell` (a pure-JS Hunspell) with the SCOWL `en_US` dictionary from `dictionary-en`. Both are bundled as assets, so spellcheck works offline. The worker loads the ~550 KB dictionary on first use and answers `check` and `suggest` calls, so typing never waits on it. Why not Rust (`spellbook`/`zspell`)? Those are MPL-2.0, and the check runs right next to the editor anyway.
- **Only prose is checked.** The check skips code, links and wikilinks, tags, URLs, emails, block ids, math, template variables, frontmatter, CamelCase and ACRONYMS, and words glued to digits. Syntax-tree nodes are skipped as well as regex spans. Only the visible range is checked, with results cached per word. The word being typed is not flagged.
- **Suggestions put adjacent-letter swaps first** ("teh" → "the"). nspell's own suggester often misses transpositions, which are the most common typing error. Found by the Phase 5 E2E (T-029).
- **Quick fixes**: right-click an underlined word (or press Ctrl+.) to see up to 6 suggestions, "Add to dictionary" and "Ignore" (for the session).
- **The personal dictionary is per vault**, in `.axis/config.json` under `spellcheck.words`, so it travels with the notes. Spellcheck can be turned off in Settings → Spelling.
- **Deviation:** only English (US) ships. Other `dictionary-*` packages can be added the same way.

| Package             | Version | License     | Purpose                    |
| ------------------- | ------- | ----------- | -------------------------- |
| nspell              | 2.1.5   | MIT         | Hunspell-compatible engine |
| dictionary-en       | 4.0.0   | MIT AND BSD | en_US Hunspell dictionary  |
| @types/nspell (dev) | 2.1.6   | MIT         | Types                      |

### Fix grammar and clarity (T-026)

- **Plain-text reply, reviewed as a word diff.** The text-fix model returns only the corrected text (it streams, and small models handle this better than JSON). AXIS diffs it against the original: lines first, then the words of changed lines, using LCS with prefix/suffix trimming and a size cap. Each change can be clicked to keep the original before applying. Nothing is written until the user applies.
- **Scope**: the selection, or the note's body without its frontmatter. The prompt says to keep Markdown constructs (links, wikilinks, tags, block ids, code, math) exactly as they are.
- **Applying is safe**: the change goes straight into the editor only if the original range is unchanged. Otherwise the original text is replaced only if it appears exactly once in the note. If neither holds, nothing is written and the user can copy the result.
- **Shortcut Ctrl+Shift+G**, not Ctrl+Shift+J: WebView2 and Chromium use Ctrl+Shift+J to open DevTools.
- **Shared AI helpers** (`src/features/ai/runAi.ts`, `src/lib/aiJson.ts`):
  - `runAi` makes a cancellable request.
  - `askValidated` parses and validates the answer. If it is invalid, it asks **once more**, quoting the problems, then gives up with a clear error.
  - The JSON extraction tolerates code fences and preamble.
  - A small hand-written schema checker produces model-readable messages (e.g. `$.nodes[0].id is missing`). No new dependency.
- The in-memory backend gained `setAiResponder` for scripted answers in tests.

### Handwriting to text (T-027)

- **One vision request, one JSON answer.** The strokes are rendered to a PNG, cropped to the ink with a margin and capped at 1600 px. They go to the model set for the **handwriting** task in JSON mode, and the answer is `{text, uncertain: [{word, occurrence, alternatives, reason: "unclear" | "misspelled"}]}`. Why JSON rather than inline markers: `[[…]]`-style markers collide with Markdown, and every provider supports a JSON mode or a JSON instruction. The answer is validated. If it is invalid, AXIS asks once more, quoting the problems (`askValidated`).
- **Two sources of flags.** The model flags words it couldn't read (dotted underline) or that the writer misspelled (wavy). The local Hunspell spellchecker then flags any other word it doesn't know (wavy). Each flag's quick-fix menu offers the alternatives, "Keep", or a typed correction. Nothing is inserted until the user clicks Insert.
- **Where it runs:**
  - **Canvas**: "Convert to text" reads the selected elements, or every pen stroke if nothing is selected. It uses Excalidraw's `exportToBlob` on a white background and adds an Excalidraw text element under the strokes, or in their place if "Remove the handwriting" is ticked.
  - **Notes**: the `/handwriting` command or the palette opens a pen/touch/mouse pad (Pointer Events with pressure and coalesced events). The text is inserted at the cursor.
- **Privacy**: the canvas or note path is sent as the request's `source`, so "AI: never" and "local only" folders apply to handwriting too. Non-vision models are skipped (T-021's capability check).
- **Acceptance evidence**: `handwriting_reads_an_image_on_two_vision_providers` (Rust) runs the same image request through recorded OpenAI Responses and Anthropic Messages answers. It checks the image and JSON mode in each request body and parses both answers.
- **Browser preview**: `pnpm dev` answers AI requests with canned demo text (`src/ipc/demoAi.ts`), so the flows can be clicked through without a provider. The desktop app never uses it.

### Smart diagram maker (T-028)

- **Mermaid 11.17.2, not 12.** Mermaid 12 added a direct dependency on `elkjs`, which is EPL-2.0 OR GPL-3.0. Version 11.17.2 has no elkjs, and its whole tree is permissive: MIT, ISC, Apache-2.0, BSD, and `dompurify` (MPL-2.0 OR Apache-2.0, taken as Apache). Pin it until elkjs becomes optional again, and check the licenses before upgrading.
- **Mermaid is lazy-loaded** and runs with `securityLevel: "strict"`, so labels are sanitized and click callbacks are disabled. Rendering a note can't run code.
- **In notes, ` ```mermaid ` blocks render as diagrams** (a block widget from a StateField). Placing the cursor in the block, or clicking the diagram, shows the code for editing. Invalid code shows Mermaid's error in place of the diagram.
- **Two output formats, both validated, with one retry:**
  - **Notes → Mermaid code.** Checked with Mermaid's own parser (`mermaid.parse`). A parser error goes back to the model once.
  - **Canvases → a JSON graph** (`{kind, direction, nodes, edges}`). Checked with `GRAPH_SCHEMA` plus `checkGraph`: unique ids, edges that point at real nodes, and mind maps that are trees rooted at the first node. AXIS then lays the graph out itself: flowcharts in layers (longest-path ranks, one barycenter pass, back edges ignored) and mind maps as left-to-right trees. It turns the layout into Excalidraw skeletons (labelled shapes and bound arrows) through `convertToExcalidrawElements`. Why not ask the model for raw Excalidraw JSON? It is large and brittle, and models get coordinates wrong. A small graph is easy to validate and is laid out consistently.
- **Without AI** ("From notes"): a mind map from a note's headings and nested lists, or a flowchart of a note's links in both directions (from the vault graph). The result goes to Mermaid or to canvas shapes.
- **Entry points**: `/diagram` and the palette command "Make a diagram" (the selection becomes the description), `/mermaid` for a blank block, and a "Diagram" button on canvases. The note or canvas path is the request's source, so folder AI rules apply.

| Package | Version | License | Purpose                                    |
| ------- | ------- | ------- | ------------------------------------------ |
| mermaid | 11.17.2 | MIT     | Render and validate diagrams (lazy-loaded) |

## 2026-09-27: Phase 4 multi-provider AI layer (T-021 – T-024)

- **One `AiProvider` trait** (`complete`, `stream`, `vision`, `list_models`) with one implementation, `Adapter`, which drives a per-format **codec** over a **transport**.
  - Codecs: OpenAI Responses (used for OpenAI itself, with `store: false`), OpenAI-compatible Chat Completions (OpenRouter, Ollama, LM Studio, custom endpoints), Anthropic Messages, and Gemini `generateContent`.
  - Codecs are pure: they build a request and parse responses or SSE events. They are tested against recorded provider responses in `src-tauri/src/ai/fixtures/`, and the same prompt is checked through every format.
  - A live test runs only when `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `AXIS_OLLAMA_MODEL` are set.
- **Streaming everywhere.** The app always streams, so requests can be cancelled. Text deltas reach the UI as `ai://delta` Tauri events, and a small incremental SSE parser handles chunks split mid-line or mid-character.
- **Unsupported parameters degrade gracefully.**
  - Known limits are applied before sending (for example, no `temperature` for `gpt-6-astra`, including dated snapshots, through prefix matching in the registry).
  - If a provider still rejects a parameter (found from `error.param` or a known name in the message), the adapter drops it and retries once, then reports a clear error. A retry never happens after text has streamed.
- **Reasoning effort:** Quick / Balanced / Deep maps to OpenAI `reasoning.effort` low/medium/high, Anthropic extended thinking (none / 4k / 16k budget, with `max_tokens` raised to match and `temperature` omitted), and Gemini `thinkingBudget` (0 / dynamic / 16k).
- **Model registry `ai-models.json`:**
  - It holds the spec's defaults per task (OpenAI `gpt-6-astra`/`sol`/`luna`, Anthropic Opus 5.5 / Sonnet 5 / Haiku 4.5), capability flags and prices.
  - It is bundled, and a copy is written to the app config folder on first run so the user can edit it. The user's copy overlays the bundled one.
  - Live model lists are fetched from each provider and enriched with these flags, falling back to name hints for vision (`vl:`, `llava`, ...). Gemini's defaults are always picked from the live list (newest non-preview pro / flash / flash-lite).
- **Keys:** OS keychain via `keyring` (service `AXIS`, entry `ai-provider:<id>`).
  - Commands can set, delete, or report whether a key exists; nothing returns a key to the webview.
  - Keys are not stored in settings files or logs, and removing a provider deletes its key.
- **Settings are per user, not per vault** (`ai-settings.json` in the app config folder), because vaults can be shared. They hold providers, the provider and model per task, the fallback order, the token cap (requests above it are refused), the confirmation threshold (default 4,000 estimated input tokens), the default effort, and a switch for the request log.
- **Fallback:** the task's provider is tried first, then the fallback order, using each provider's default model for the task. The chain moves on only for network errors, 5xx, 429 and auth failures, never for a rejected request. The result says which provider answered.
- **Privacy rules are per vault** in `.axis/config.json` (`ai.folders: { "Medical": "never", "Journal": "local" }`), and the most specific path wins.
  - A request is held to the strictest rule of every note it involves: notes the UI declares as sources, plus notes Rust reads itself (`attach`).
  - "never" is refused before any provider is contacted, even when a provider is named explicitly. "local" only reaches providers whose endpoint is on this machine (localhost, 127.x, ::1). A LAN IP doesn't count.
- **Request log:** JSON lines in the app data folder (`ai-requests.jsonl`, trimmed past ~1 MB). It records time, task, provider, model, local flag, status (ok / error / cancelled / blocked), token counts, duration and the number of source notes. It never records prompts, answers or paths.
- **Token estimate:** about 4 characters per token plus 1,000 per image. It is shown before sending, together with the input cost when the model's price is known.
- **E2E isolation:** `AXIS_CONFIG_DIR` points settings, registry and log at a throwaway folder, and `AXIS_AI_MEMORY_KEYS` keeps keys in memory, so tests never touch the user's settings or keychain.
- **E2E (`ai.e2e.ts`):** the spec starts a mock OpenAI-compatible server on 127.0.0.1 and configures it through Settings → AI in the real app. It checks:
  - A streamed answer about a note, with the note's text arriving at the server and the key only in the `Authorization` header.
  - The key is absent from `ai_settings` (called straight from the webview) and from the settings file.
  - An "AI: never" note is refused before any request, both from the UI and from a direct `ai_run` call in the webview.
  - The request log holds metadata only.

| Crate         | Version | License           | Purpose                                                |
| ------------- | ------- | ----------------- | ------------------------------------------------------ |
| reqwest       | 0.13    | MIT OR Apache-2.0 | HTTPS client (rustls + OS certificate store, no CMake) |
| rustls (ring) | 0.23    | MIT OR Apache-2.0 | TLS crypto provider                                    |
| keyring       | 3.6     | MIT OR Apache-2.0 | OS keychain for API keys                               |
| tokio (dev)   | 1       | MIT               | Async tests                                            |

## 2026-09-26: Phase 3 grids, canvases and structured data (T-016 – T-019)

- **Formula engine: our own parser and evaluator plus `@formulajs/formulajs` (MIT) for the function library.** HyperFormula is GPLv3 or commercial, so it is ruled out. The parser is a small Pratt parser with Excel precedence (comparison < `&` < `+ -` < `* /` < `^` < unary/percent, with `^` right-associative). It handles A1 refs with `$`, ranges, dotted function names and bare names (for computed properties). Evaluation uses Excel error values (`#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?`, `#N/A`, `#NUM!`, `#CIRC!`, `#ERROR!`). `IF` is lazy, and `IFERROR`/`IFNA`/`IS*` are native because formula.js only recognizes its own error objects. Everything else is looked up in formula.js.
- **`.axgrid` format**: `{ version: 1, rows, cols, cells: { "A1": raw }, widths: { "A": px }, formats: { "A1": { bold, align } } }`. `raw` is exactly what the user typed (a formula starts with `=`). Computed values are **never stored**, so the file is the single source of truth. Cells are serialized in row-major order so diffs stay stable. Parsing is lenient, and a file that fails to parse opens **read-only and is never autosaved**, so it can't be clobbered.
- **Recalculation** evaluates the whole sheet each time, with memoization and cycle detection (`#CIRC!`). That is instant at note-sized sheets. A dependency graph can come later if large grids need it.
- **Structural edits shift formulas like Excel**: inserting rows or columns moves the references behind them, and references into a deleted span become `#REF!`. Copy/paste within AXIS carries the raw cells (a custom clipboard type) and offsets relative references, while `$` parts stay put. Everything else is plain TSV (values), for Excel and Sheets interop.
- **Grid UI** is a hand-rolled, row-virtualized DOM grid with sticky headers: no grid dependency, and it follows the app's theme tokens.
  - Keyboard follows Google Sheets: typing replaces the cell, Enter/F2 edit, Enter/Tab commit and move, and arrows commit a quick edit.
  - Undo/redo keeps whole-sheet snapshots (200).
  - Load, autosave and conflict handling are shared with future file-backed views through `useFileDocument`, which uses the same rules as the Markdown editor.
- **Search covers grids**: the Rust index gives `.axgrid` files a row whose FTS body is their non-formula cell text and whose title is the file stem. Grids have no links or tags, can be linked as `[[Budget.axgrid]]`, keep incoming links on rename, and are excluded as unlinked-mention sources.
- **Canvas = Excalidraw (MIT), embedded and lazy-loaded.** `.axcanvas` is Excalidraw's own JSON scene (`type: "excalidraw"`, `version: 2`, `source: "axis"`), so files open in Excalidraw too.
  - Only scene settings are persisted (background color and grid settings). Zoom, scroll and selection stay per-session. Deleted elements and unused image files are dropped on save.
  - Images are embedded as data URLs (Excalidraw's standard). Moving them to vault attachments is a later optimization.
- **Note cards are Excalidraw "embeddable" elements with `link: "axis:<path>"`.** `renderEmbeddable` draws them as live previews that re-read the note when it changes, and `onLinkOpen` opens the note.
  - Add cards from a picker or by dragging a note from the file tree (the tree sets an `application/x-axis-path` drag type).
  - When a note or folder is renamed, the Rust rename rewrites exact `"link": "axis:<old>"` JSON strings in every canvas, leaving the rest of the file byte-for-byte unchanged. Canvas text elements are indexed for search.
- **Pen input and grid snapping come from Excalidraw**: the freedraw tool with pressure, automatic pen mode, and grid mode (Ctrl+'), whose on/off state and size are saved in the file.
- **Offline fonts:** Excalidraw normally fetches fonts from a CDN. A small Vite plugin serves `node_modules/@excalidraw/excalidraw/dist/prod/fonts` at `/excalidraw-assets/fonts/` in dev and copies it into the build. `window.EXCALIDRAW_ASSET_PATH` points there. The fonts add about 14 MB to the installer, most of it the CJK font Xiaolai.
- **Change detection:** Excalidraw's `onChange` also fires for view-only updates, so a change counts only when the scene version, files or saved settings change. The scene is saved only if the serialized result differs from what is on disk, so opening a canvas never rewrites it. An outside edit remounts the editor with the new scene.
- **Tasks use the Obsidian Tasks emoji format.** Due dates are written `📅 YYYY-MM-DD` (the easier-to-type `due:YYYY-MM-DD` also works), and priority is `⏫`/`🔼`/`🔽` (plus `🔺`/`⏬`). Existing Obsidian vaults therefore work as they are, and `/` commands insert the markers.
  - The Rust index keeps a `tasks` table (index schema v2, rebuilt automatically) with the file line, raw line, clean text, done state, due date and priority. Code blocks and frontmatter are skipped.
  - The TS parser in `src/lib/tasks.ts` mirrors it, sharing test cases, for the in-memory backend and for edits.
  - Completing a task stamps `✅ <today>` and reopening removes it, the same convention as the Tasks plugin.
- **Edits from outside the editor go through `editNote`.** If the note is open, the change is applied through CodeMirror, so it autosaves and can be undone. Otherwise the note is read, edited and written back with an mtime check (retried once). Task toggles only edit a line that still matches what was indexed; otherwise the list refreshes instead.
- **Time tracking lives in the note:** `time_log: [{ start, end?, task? }]` in the frontmatter. Stamps are local `YYYY-MM-DDTHH:mm:ss`.
  - Starting a timer writes an entry without `end`, and stopping fills it in. A timer therefore survives restarts: on vault load, the latest open entry is restored. Only one timer runs at a time; starting another stops the first.
  - Timers start from the note header or from a task (the entry gets the task text), and the status bar shows the running clock.
  - The Rust index serves every entry with its note's tags and `project` property (`time_entries`). The report groups by note, tag, project (the `project` property, else the top-level folder) or day, over preset or custom date ranges. Manual entries are added from the report.
- **Computed properties** are frontmatter strings starting with `=`, evaluated with the grid formula engine.
  - Other properties are referenced by name (case-insensitive), lists act as ranges (`=SUM(scores)`), and formulas can use other formulas (`#CIRC!` on cycles).
  - The properties panel has a Formula type that shows the live result. Structured values (maps, lists of maps such as `time_log`) are shown read-only instead of being flattened into text.
  - They are evaluated in the UI only; search operators (`prop:`) still see the raw expression.
- **E2E:** `structured.e2e.ts` runs against the real Tauri build. It covers the Phase 3 acceptance:
  - A grid with formulas saves, and reopening it shows the same values without rewriting the file.
  - A canvas holds a live note card (which follows edits made on disk) and a freehand stroke drawn with pointer actions. This confirms Excalidraw works under the app's CSP with self-hosted fonts.
  - It also covers the tasks view, computed properties and a timer round trip. Screenshots are saved to `.agents/qa/phase-3/`.
- **Fix:** link decorations now use the tree returned by `ensureSyntaxTree`. Before, `syntaxTree(state)` returned whatever was parsed when the state was created, so code and frontmatter detection flaked under load.

| Package                | Version | License | Purpose                          |
| ---------------------- | ------- | ------- | -------------------------------- |
| @formulajs/formulajs   | 4.6     | MIT     | Spreadsheet function library     |
| @excalidraw/excalidraw | 0.18    | MIT     | Canvas / whiteboard (lazy chunk) |

## 2026-09-26: Phase 2 outliner, block references, embeds and graph (T-012 – T-015)

- **Outliner on plain Markdown.** No separate data model: operations work on list items (with nested children) and heading sections found from the text. Tab / Shift-Tab indent under the previous sibling's content column or out to the parent's level (CommonMark-correct for `-` and `1.` lists); Alt+↑/↓ swap with siblings; list items and sections fold. "Outline view" (per-viewer preference) adds a fold gutter and drag handles; a drop re-indents to the target's level.
- **Blocks follow Obsidian:** `^id` at the end of a list item's own line (children included) or a paragraph's last line; an id on its own line refers to the block above. Headings are linked with `#Heading`, not ids. New ids are 6 random base-36 characters. `[[Note#^` completion lists paragraphs and list items and **adds the id to the target note** (fresh read + optimistic write) when missing. `^id` markers are hidden in live preview.
- **Embeds are editable in place.** `![[Note]]`, `![[Note#Heading]]` and `![[Note#^id]]` on their own line render as block widgets containing a mini CodeMirror editor. Saves are debounced (400 ms), and each save **re-reads the source and checks the block text still matches what was loaded**; if not, the embed reloads instead of overwriting. Embeds of the note you're editing are read-only (the outer autosave would otherwise race). Nested editors don't render embeds (no recursion).
- **Live preview shows raw Markdown only on the cursor's lines while the editor has focus**, so unfocused editors (including embeds) render fully.
- **Graph:** built in Rust with in-memory resolution identical to `Index::resolve` (5,000 notes in ~14 ms); unresolved targets become `?name` nodes. Rendered with sigma.js (WebGL) and ForceAtlas2 (synchronous up to 400 nodes, otherwise a web worker for 2.5 s), **lazy-loaded** through `graphLibs.ts` (also the seam tests mock, since jsdom has no WebGL). Hover fades non-neighbors; the open note is emphasized, not isolated. Hover labels use theme colors (sigma's default is a white box). Stale mounts are cancelled before creating a renderer.
- **Test robustness:** Testing Library's async timeout raised to 5 s and Vitest's test timeout to 20 s (busy machines); link decorations force a parse of the visible ranges so code/frontmatter detection doesn't depend on the parser's time budget.
- **E2E:** `blocks.e2e.ts` covers the Phase 2 acceptance (embed a single bullet and edit it in place; the source file changes), block completion, outliner keys, and the graph (clicking a node via the renderer's event, since WebGL nodes aren't DOM elements).

| Package                         | Version | License | Purpose                 |
| ------------------------------- | ------- | ------- | ----------------------- |
| sigma                           | 3.0     | MIT     | Graph rendering (WebGL) |
| graphology (+ graphology-types) | 0.26    | MIT     | Graph data structure    |
| graphology-layout-forceatlas2   | 0.10    | MIT     | Force layout (worker)   |

## 2026-09-26: Phase 1 editor, panels, commands and customization (T-007 – T-011)

- **Frontmatter is parsed as YAML inside the editor** (`@codemirror/lang-yaml`'s `yamlFrontmatter`), so Lezer no longer reads `---` blocks as setext headings. The block is folded behind a "Properties" chip unless the cursor is in it; the **properties panel** edits it with typed controls (text, number, checkbox, date, list). The editor document stays the single source of truth: panel edits become minimal document changes, and **only changed keys are rewritten**, so untouched values keep their YAML formatting (found by E2E: `aliases: [PA]` was being reflowed).
- **Wikilinks in live preview:** brackets and `target|` hidden off the cursor line; unresolved links styled as dashed; click follows (Ctrl/Cmd-click on the line being edited); missing notes are created at the vault root, like Obsidian. Jump targets (`#heading`, `#^block`, line) are **bound to the note they were requested for**, so a stale target can't be consumed by another editor.
- **Search / Tags / Files** share the left sidebar; **calendar + backlinks + unlinked mentions** the right. Panels re-query when the store's `indexVersion` is bumped (after the app's own saves, creates, renames, and watcher events). Linking an unlinked mention re-reads the file and verifies the text at the offsets before writing, with optimistic concurrency.
- **Commands:** one registry drives the palette (Ctrl+P) and global shortcuts (captured before the editor): Ctrl+O switcher, Ctrl+N new note, Ctrl+Shift+D daily note, Ctrl+Shift+F search, Ctrl+Alt+T insert template, Ctrl+, settings.
- **`/` and `:` quick commands** are CodeMirror completion sources configured through a facet; triggers, disabled built-ins and custom snippets live in `.axis/config.json` and update live. Emoji data (emojilib) is **lazy-loaded** (174 kB chunk, not in the startup bundle). The `:` trigger needs two letters, so `10:30` doesn't open it.
- **Templates:** built-ins plus notes in `Templates/`; variables `{{title}} {{date[:fmt]}} {{time[:fmt]}} {{prompt:Q}} {{cursor}}`; inserting merges the template's properties into the note. **Page styles** (`axis-style: lined | dotted | math-grid | cornell`) are CSS backgrounds on a 26 px line grid.
- **Daily notes:** folder, moment-style file-name format, template and open-on-startup are configurable; the calendar marks days with notes.
- **Customization:** theme = system / light / dark / a user theme (`.axis/themes/<name>.css`, overriding the CSS variables); CSS snippets from `.axis/snippets/`. Folder/note icons are a **curated Lucide set** (importing all icons would bloat the bundle) or any emoji, with colors; icon settings follow renames and are removed on trash.
- **Every Lucide icon (T-082).** The icon picker offers the whole Lucide set (~1,900 icons) in any colour (swatches plus a custom colour input). The set loads on demand as its own chunk (`src/features/icons/lucideAll.ts`, about 594 kB, 157 kB gzipped) the first time the picker or a non-curated icon needs it; the curated icons stay in the main bundle, which did not grow (700.30 → 699.63 kB). No new dependency: lucide-react 1.48 exports the `icons` namespace. Stored values remain `lucide:<Name>`; a name Lucide doesn't know falls back to the default file or folder icon.
- **Notion-style page icons and covers (T-083).** A note's page icon _is_ its custom icon in `.axisnotes/config.json` (`folderIcons`), so the file tree and the large icon above the title always match and follow renames. Icons can also be an image from the vault, stored as `image:<vault path>`. The cover lives in the note's frontmatter in the **Obsidian Banners plugin format** — `banner: "[[path/to/image.png]]"` (or a plain path) and `banner_y: 0–1` for the vertical focus — so covers survive moving between the two apps; AXISNotes adds `banner: gradient:<name>` (built-in gradients) and `banner: "#rrggbb"`. `banner` and `banner_y` are edited on the cover and hidden from the properties chip. Web (`http(s)`) covers are never fetched: the app stays offline and says so. Uploading copies one image into `attachments/` beside the note through a new Rust command (`import_image`: image extensions only, 25 MB cap, a free name, never overwrites, destination resolved inside the vault). Once the note is scrolled, the cover shrinks to a thin strip so it doesn't take editing space (the editor scrolls inside CodeMirror, so the header can't scroll away with the text). Known gaps: renaming an image doesn't update covers or image icons that point at it (they show "not found" / fall back), and the browser preview can only show SVG images.
- **Tabs (T-085), Obsidian style.** The main area has a row of tabs; each holds a note (or the graph, tasks or time report) and its own back/forward history. The model is pure functions in `src/app/tabs.ts`; the store keeps `tabs` and mirrors the active tab into `activePath`/`mainView`, so the ~30 existing callers didn't change. Opening replaces the active tab's note (pushing history) unless the tab is pinned or a new tab is asked for: Ctrl/Cmd+click or middle-click in the file tree, middle-click on a link (Ctrl+click on the line being edited already means "follow"), Ctrl+Enter in the quick switcher. Views (graph, tasks, time report) replace the note _in the same tab_, and "back to note" returns to it — unlike Obsidian, which opens them in their own tabs. **Only the active tab's view is mounted**: switching tabs flushes unsaved edits and remounts the editor, as switching notes did before; the cursor and scroll come back (remembered per note for the session), but undo history doesn't. That keeps memory flat with many tabs. Tabs are saved **per vault and device** in local storage (paths, views, pins and the active tab, not history), and on reopen tabs whose file is gone are dropped. Shortcuts follow Obsidian where free: Ctrl+T, Ctrl+W (not on pinned tabs), Ctrl+Tab / Ctrl+Shift+Tab, Ctrl+1–8, Ctrl+9, Ctrl+Alt+← / →. "Reopen closed tab" has no default because Ctrl+Shift+T already opens Tasks. The side-panel buttons moved into the ends of the tab row, so note, graph, grid and canvas headers no longer pad for them.
- **Tab groups (T-087), Chrome style.** Tabs can be selected (Ctrl/Cmd+click toggles, Shift+click takes the range from the active tab) and gathered into groups with a name and one of Chrome's nine colours. Selecting doesn't open a tab, so the active tab is always part of the selection, and a plain click clears it. A group's tabs always sit together: every change goes through one tidy step that drops empty groups and gathers each group's tabs at its first tab. A group shows as a chip before its tabs — a coloured circle until it's named, then the name on a coloured pill — and clicking it collapses or expands the group; right-click edits the name and colour. A collapsed group never holds the active tab: collapsing it moves to the nearest tab outside (or a new tab), and opening a hidden tab any other way expands it; Ctrl+Tab and Ctrl+1–8 count only visible tabs. New tabs opened from a grouped tab join its group. Dropping a tab next to a grouped tab puts it in that group; dropping a group lands it before or after another group, never inside. Groups are saved with the tabs (name, colour, collapsed).
- **`.axis/config.json`** is merged over defaults (wrong-typed values ignored, unknown keys preserved) and saved on every settings change.
- **E2E:** each spec gets a fresh vault seeded by its file name (`vault`, `knowledge`, `perf`). The perf spec generates 5,000 notes. Specs save QA screenshots to `.agents/qa/phase-N/` (gitignored).
- **Measured in the real app (debug build, 5,000 notes):** searches 7–12 ms including IPC; quick-switcher filter ~96 ms including WebDriver typing; vault visible ~2.2 s after launch.

| Package               | Version | License | Purpose                                        |
| --------------------- | ------- | ------- | ---------------------------------------------- |
| @codemirror/lang-yaml | 6.1     | MIT     | Frontmatter parsing in the editor              |
| emojilib              | 4.0     | MIT     | `:` emoji picker and emoji icons (lazy-loaded) |

## 2026-09-26: Phase 1 index and search (T-006)

- **SQLite index in `.axis/index.db`** (rusqlite, bundled SQLite): tables `notes`, `links`, `tags`, `aliases` and an FTS5 table (`title`, `body`; `unicode61 remove_diacritics 2`). It is a cache: a schema-version mismatch or a corrupt file is dropped and rebuilt from the Markdown files. On open it re-indexes only files whose mtime changed.
- **Kept in step** by the commands (the app's own writes, creates, renames, trashes) and by the file watcher (changes from other programs) before the `vault://changed` event is emitted, so the UI always queries fresh data.
- **Link resolution follows Obsidian:** `[[Name]]` matches a note basename anywhere (case-insensitive); path segments narrow it; ties go to the same folder, then the shortest path; aliases (`aliases:` frontmatter) are the fallback. Resolution happens at query time, so creating a note instantly "fixes" dangling links.
- **Renames rewrite incoming links**, preserving `#heading`, `#^block`, `|alias` and `!` embeds, and keeping the author's style (bare name vs. path). Links that still resolve after the move (aliases; bare names after a folder move) are left alone; a path is used when a bare name would become ambiguous. Rewritten notes are announced as `modified` so open editors reload them.
- **Search language:** words (prefix match), `"phrases"`, `-exclude`, `tag:` / `#tag` (nested tags match children), `path:`, `file:`, `prop:key` and `prop:key=value` (works for list values). Ranked by BM25 with titles weighted 8×.
- **Measured (release, 5,000 notes):** queries 0.4–5.7 ms; backlinks 0.25 ms; full initial index 1.1 s.
- Unlinked mentions return UTF-16 offsets so the UI can edit the file with JS string indices.
- `rust-version` raised to 1.85 (from the template's 1.77) so current crates resolve.

| Package                   | Version | License                     | Purpose                                              |
| ------------------------- | ------- | --------------------------- | ---------------------------------------------------- |
| rusqlite (bundled SQLite) | 0.40    | MIT (SQLite: public domain) | Index + FTS5                                         |
| yaml-rust2                | 0.13    | MIT OR Apache-2.0           | Frontmatter in the indexer                           |
| yaml (npm)                | 2.9     | ISC                         | Frontmatter editing in the UI (keeps comments/order) |

## 2026-09-26: Phase 0 integration and E2E (T-005)

- **E2E tests drive the real desktop build** through `tauri-driver` + WebdriverIO (`pnpm e2e:build && pnpm e2e`) against a throwaway vault on disk. Windows needs `msedgedriver` matching the installed WebView2 (put it in `~/.axis-e2e/msedgedriver-<version>/` or set `AXIS_MSEDGEDRIVER`); Linux CI uses `webkit2gtk-driver` under Xvfb. `tauri-driver` has no macOS support.
- **`AXIS_OPEN_VAULT=<folder>`** opens that folder as the vault at startup. Added because WebDriver can't operate the native folder picker; also handy for scripting.
- **Watcher: self-write suppression is mtime-based for file writes.** After our own write, events for that file are ignored only while its mtime is still the one we produced. Before, any event within 2 s of our save was dropped, so an edit by another program right after an autosave was silently missed (found by E2E).
- **Watcher: renames and removes are classified by outcome.** A rename _onto_ a path, and a "remove" of a path that exists again when the debounced batch is processed, are reported as `modified`. Windows reports an atomic replace (temp file renamed over the note � how VS Code, Vim and AXIS itself save) as remove + create. Before, this showed a false "moved or deleted" banner. Only a rename between two visible paths is `renamed` `[from, to]`, and the editor only treats it as a move when this note is `from`.
- WebdriverIO packages (`@wdio/cli`, `local-runner`, `mocha-framework`, `spec-reporter`, `globals`, `webdriverio` 9.32): **MIT**. Their optional install scripts (browser-driver downloads) are left disabled by pnpm; they aren't needed.
- Measured: typing in a 1 MB note costs ~14 ms per keystroke including WebDriver overhead.

## 2026-09-26: Phase 0 foundation (T-001)

### Architecture

- **The UI depends on a `Backend` interface (`src/ipc/types.ts`), not on `invoke`.** There are two implementations: `tauriBackend` (the Rust core) and `memoryBackend` (in memory, with the same behavior). Why: UI features can be unit-tested without Tauri, the app runs in a plain browser (`pnpm dev`) with a demo vault, and there is a single documented contract between the Codex- and Claude-owned code.
- **All IPC paths are vault-relative with forward slashes.** The Rust core resolves them, and rejects `..`, absolute paths and the vault root. Why: the frontend can never touch files outside the vault.
- **Writes are atomic** (temp file `.<name>.axis-tmp` + rename). They have **optimistic concurrency**: `writeFile(path, content, expectedModifiedMs)` returns `Conflict` if the file changed on disk since it was loaded. Why: a crash mid-save can't corrupt a note, and edits made outside the app are never silently overwritten.
- **Deletes go to the OS trash** (`trash` crate), never a hard delete.
- **Watcher**: `notify` + `notify-debouncer-full` (250 ms). It emits `vault://changed` with `{ changes: [{ kind, paths }] }`. The app's own writes are suppressed for 2 s via `SelfWrites`. Dot-paths (`.axis`, `.git`) and temp files are ignored.
- **Hidden entries**: names starting with `.` are left out of the tree.
- **Line endings**: `.gitattributes` forces LF (and CRLF for `.ps1`), so both agents' worktrees produce identical diffs.

### Tooling

- **TypeScript is pinned to 6.x**, not 7.0: typescript-eslint 8.70 refuses to run on TS 7.0. Revisit once typescript-eslint supports TS ≥ 7.
- pnpm 12, Vite 8, Vitest 5 (jsdom), ESLint 10 (flat config), Prettier 3.
- CI runs on Windows, Linux and macOS: typecheck, lint, format, unit tests, web build, `cargo fmt --check`, clippy `-D warnings` and `cargo test`.

### Dependencies (all permissive)

| Package                                        | Version    | License                  | Purpose                                 |
| ---------------------------------------------- | ---------- | ------------------------ | --------------------------------------- |
| react / react-dom                              | 19.3       | MIT                      | UI                                      |
| zustand                                        | 5.0        | MIT                      | UI state                                |
| lucide-react                                   | 1.48       | ISC                      | Icons                                   |
| @codemirror/* , @lezer/highlight               | 6.x / 1.2  | MIT                      | Markdown editor (used by T-004)         |
| @tauri-apps/api, plugin-dialog                 | 2.11 / 2.7 | MIT OR Apache-2.0        | IPC, native folder picker               |
| tauri, tauri-build, tauri-plugin-dialog (Rust) | 2.11       | MIT OR Apache-2.0        | Desktop shell                           |
| notify                                         | 8.2        | CC0-1.0                  | File watching                           |
| notify-debouncer-full                          | 0.6        | MIT OR Apache-2.0        | Event debouncing                        |
| trash                                          | 5.2        | MIT                      | Move to OS trash                        |
| zip (+ typed-path, zopfli)                     | 7.4        | MIT (Apache-2.0 deps)    | Packs and note imports from .zip files  |
| thiserror                                      | 2.0        | MIT OR Apache-2.0        | Error types                             |
| dunce                                          | 1.0        | CC0 / MIT-0 / Apache-2.0 | Windows paths without the `\\?\` prefix |
| serde / serde_json                             | 1.0        | MIT OR Apache-2.0        | Serialization                           |
| tempfile (dev)                                 | 3.27       | MIT OR Apache-2.0        | Rust tests                              |
| vite, vitest, jsdom, @testing-library/*        | latest     | MIT                      | Build and tests                         |
| eslint, typescript-eslint, prettier            | latest     | MIT                      | Lint and format                         |
| typescript                                     | 6.0        | Apache-2.0               | Types                                   |

## 2026-11-15 — T-257: users' own skills, imported skills and Matt Pocock's skills

- **Settings → AI → Skills** lists every skill and makes new ones as `Skills/<name>/SKILL.md`. **Import skill…** copies a skill folder written for another AI tool (picked by its `SKILL.md`, Agent Skills layout) into `Skills/`: only its Markdown/text files (that folder and one level down, at most 40 files of 512 KB each), never scripts. The native `import_skill` command does the copy.
- Vault skills carry their reference files and the skills they name ("call the Skill tool with …") into a run, up to 60,000 characters, because a run can't open files or call tools.
- **Bundled content, not a dependency:** Matt Pocock's skills (https://github.com/mattpocock/skills, **MIT**, commit `5863806dd4e15c63174bee4e7515a4256792ecfa`), the Markdown of the engineering and productivity skills except `setup-matt-pocock-skills`, in `src/features/skills/packs/mattPocock.ts`. It is loaded only when someone adds the collection, which writes them to `Skills/Matt Pocock/` with the licence (`LICENSE.md`). Each SKILL.md is adapted to run as an AI chat on the open note (`output: chat`, a short note that it can't run tools), and one whose name a built-in skill already has (`grill-me`, `handoff`, `teach`) gets a `-pocock` suffix so it adds to AXISNotes' own instead of replacing it.

## 2026-11-15 — T-261: comprehension heatmap and its levels file

- **What it is:** a topic is a set of vault notes and folders. Its heatmap has one square per
  unit: each note, or each section of a note (the note's top headings; a lone H1 that titles
  the note doesn't count, and a note without headings is one square). Squares are gray (no
  data) or one of five levels: 1 Bad (red), 2 Weak (pink), 3 Fair (yellow), 4 Good (light
  green), 5 Best (green). Colours are theme tokens `--heat-0`…`--heat-5` in `themes.css`.
- **Storage: `.axisnotes/comprehension.json`**, plain JSON written only by the app, read
  again before every change (so hand edits survive) and parsed leniently (malformed parts are
  dropped, never the file). Notes stay the source of truth: units are rebuilt from the notes
  each time the heatmap is drawn, and the file only holds topics and per-unit levels:
  ```json
  {
    "version": 1,
    "topics": [
      {
        "id": "topic-…",
        "title": "CyberSec OPs",
        "unit": "sections",
        "sources": ["AXIS/Education/RMIT UNI/SEM 3/CyberSec OPs"]
      }
    ],
    "units": {
      "AXIS/…/M10.md#Firewalls": {
        "manual": 4,
        "results": [
          { "at": "2026-11-15T09:00:00Z", "from": "test", "score": 0.6, "right": 3, "total": 5 }
        ]
      }
    }
  }
  ```
  Unit keys are `path` (a note) or `path#Heading` (a section). A unit's level is `manual` if
  set, else the average score of its latest three results (`<0.35` Bad, `<0.55` Weak, `<0.75`
  Fair, `<0.9` Good, else Best); a section without data shows its note's level, and a note
  without its own data the average of its sections'. At most 20 results are kept per unit.
  Levels are keyed by note, not topic, so deleting a topic keeps them. Renaming a note
  leaves its old keys behind (they stop showing); relinking renamed notes is a follow-up.
- **Why `.axisnotes/`:** it is per-vault app data like `config.json`, and the Claude
  connector and AI folder scopes never read `.axisnotes`, so headings of notes kept from AI
  don't leak through it.
- **In a note:** a fenced block, plain Markdown that other apps show as code:
  ` ```heatmap ` with `title:`, `unit: notes|sections` and `source:` lines. The card loads
  only when a note has one. The view is a tab (`view: "heatmap"`, path = topic id).
- **Where levels come from:** Practice test and Flash cards pages post
  `{axisnotesStudy: {kind, items: [{source: "path#Heading", correct}]}}` to the app when the
  learner finishes; the app takes it only from the page's own frame while it has focus, and
  only for notes the page was made from (a `<meta name="axisnotes-sources">` the app adds
  when saving the page) that AI may read. Teach me returns an optional `comprehension` list of
  `{source, level}` with its lesson JSON, checked the same way against the notes it read.
  The user can set or clear a level by hand (Set levels, or keys 1–5 / 0 on a square).
- **AI rules:** the heatmap itself sends nothing to AI. "Practise weak spots" runs the Practice
  test skill through `runSkillOnPicked`, which leaves out notes marked "AI: never" and lets
  the Rust layer enforce "local only". Results are never recorded for "AI: never" notes.
- **Notes from outside the vault** (Upload notes/folder, or dropping files and folders from
  Explorer on the view) go through a native command `import_study_notes` that copies only
  Markdown notes, keeps folder layout, skips hidden items and links, and never overwrites
  (free names). No new dependencies.

## T-267: study blocks in notes (flash cards, quiz, mind map)

- **Approach (human-approved 2026-11-22, `docs/proposals/html-in-notes.md`):** interactive
  study material lives in notes as typed fenced blocks rendered by built-in widgets, not as
  raw HTML. Raw HTML in a note still shows as source; a note never puts markup or script
  into the app window, which holds every app command. Arbitrary HTML stays in `.html`
  pages in the sandboxed `axispage:` frame (T-190), which notes can embed (T-269).
- **Storage format.** Plain text inside a fence, so the note stays Markdown and other apps
  show the block as code:
  - ` ```flashcards `: optional header lines (`title:`, `shuffle:`, `reverse:`) ended by a
    blank line, then cards: `Q:` line, `A:` line, indented or following lines continue the
    side, a blank line ends the card. `::` is not used, because `key:: value` is AXIS's
    inline property syntax.
  - ` ```quiz `: header, then `Q:` questions with `- [ ]` / `- [x]` options (more than one
    `[x]` = select all that apply) **or** `=` accepted short answers (case and spacing
    ignored), and `>` explanation lines.
  - ` ```mindmap `: header (`title:` is the root), then a nested Markdown list. Without a
    title, a single top-level item is the root.
  - `~~~` fences work the same. Unknown header keys are kept and ignored. A body that
    doesn't parse shows an error card naming the line; the text is never rewritten.
- **No scheduling.** Flash-card sorting (Again / Got it), quiz answers and mind-map folding
  last for the sitting only (in memory, kept while the note is open). Nothing is written to
  the note or `.axis/`. Spaced repetition and review history stay AXIS Deck's. A finished
  round goes to the comprehension heatmap through `recordStudy`, as the note itself and the
  top-level section the block is under (the heatmap's units), with the same "AI: never"
  filter as study pages.
- **Rendering.** Card text goes through the tasks' `InlineText` (bold, italic, code,
  strikethrough, links, `[[wikilinks]]`): React text only. An ESLint rule forbids
  `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `dangerouslySetInnerHTML`, `eval` and
  `new Function` under `src/features/studyBlocks/`. Finding a block is one string compare
  per fence; each card kind is a separate chunk loaded the first time a note shows one. The
  mind map reuses the graph view's `layoutTree`. No new dependencies.
- **Known limits.** `[[links]]` inside a block aren't indexed (the indexer skips fenced code).
  Math isn't rendered in cards. Blocks show as source inside `![[Note]]` embeds. There is no
  per-feature switch yet; that waits for the module system (T-062).

## 2026-11-25 — T-282: signed update manifests and publish guards

- **Why:** the 2026-11-25 audit rated the folder updater the top risk. The SHA-256 sat in the
  same folder as the installer, and automatic install was on by default, so anything that can
  write to the updates folder (or a NAS share) could run code on the next launch. This
  supersedes T-066's "signed updates come with hosted releases".
- **Signature:** `publish-update.ps1` writes `latest.json.sig` next to `latest.json`: the
  base64 Ed25519 signature of the manifest's exact bytes (so version, file name and SHA-256
  are covered together; no JSON canonicalisation). The app embeds the raw public key
  (`UPDATE_PUBLIC_KEY` in `src-tauri/src/updates.rs`) and checks the signature over the bytes
  it parses, both when checking and again when preparing the install.
- **Unverified manifests** (no signature, bad base64, wrong key, any edit after signing) are
  still offered, marked "Not verified" with the reason, and the button reads "Install anyway".
  They are never installed automatically: the launch check skips them, and Rust's `prepare`
  refuses unless the call says `allowUnverified`, which the UI sends only for an update it
  showed as unverified. A verified offer that turns unverified before the click is refused.
- **Defaults unchanged:** check on launch and automatic install stay on; automatic install
  now applies to verified updates only.
- **Key:** generated once by `publish-update.ps1 -NewKey` (Node's `crypto`, through
  `scripts/update-signing.mjs`), stored as PKCS#8 PEM at
  `%APPDATA%\AXISNotes\update-signing.key` with inheritance removed and only the user granted.
  Never in the repository. The script refuses to publish if that key's public half doesn't
  match the embedded one. Losing the key means installed apps can only take a manual,
  unverified install of a build that embeds a new key; it must be backed up offline.
- **Publish guards:** refuse on a dirty tree (untracked files ignored), a branch other than
  `main`, an existing tag, a version not newer than `package.json`, or failing `pnpm lint`,
  `typecheck` or `test` (`-SkipChecks` for emergencies, recorded in the tag and
  `publish-log.txt`). The script commits `Release X.Y.Z: version bump`, creates the annotated
  tag `vX.Y.Z` (never pushes), and keeps the `-Keep` newest installers (10). `-DryRun` runs
  the guards and prints the plan.
- **Authenticode:** optional `-CertThumbprint` signs the installer with signtool (timestamped)
  before hashing; without it the script warns. No certificate exists yet.
- **No new dependencies.** Verification uses `ring` 0.17 (`ring::signature::ED25519`), already
  a dependency for TLS and SHA-256 (license `Apache-2.0 AND ISC`); signing uses Node's built-in
  `crypto`. `ed25519-dalek` was not needed.

## 2026-12-02 — Page layouts removed (T-306)

The human asked to remove all page layouts. The paper page styles (Lined, Dotted, Graph paper,
Cornell) and their `/` commands, CSS, row-alignment plugin (`paperLayout.ts`) and built-in
templates are gone; this supersedes the "Page styles" item in `AXIS_BUILD_PROMPT.md` section A.
Notes are never rewritten: a note's existing `axis-style` frontmatter stays as an ordinary
property and the note shows as a plain page. Plain, Daily note and Meeting templates remain.

## 2026-12-06 — Layouts: Graphing paper, Cornell notes, Wiki (T-308)

The human asked for three layouts after T-306 removed the old page styles. Graphing paper
(`axis-style: math-grid`) and Cornell notes (`cornell`) are restored as they were, so notes
that kept those values show them again; Lined and Dotted stay removed. Wiki (`wiki`) is new:
an encyclopedia-style page with a serif title and top section headings over a rule, and a
numbered Contents box (`wikiLayout.ts`) above the first section, numbered by nesting, with a
leading `# Title` heading treated as the page title. The `/` menu groups them under "Layout".

## 2026-12-06 — Optional plugins: Pomodoro Timer, AXISSounds, AXISCalendar (T-309)

The human asked for three optional AXISNotes plugins. They follow AXIS Hub's pattern and the
modularity rules in `AGENTS.md`:

- **Settings → Plugins** lists AXIS Hub, Pomodoro Timer, AXISSounds and AXISCalendar, each with
  an enable switch and its options. The new three are **off by default** and keep their
  settings in the vault config under `plugins` when turned off. While off they show no panel,
  ribbon button or command, and run no timer or audio: their background parts
  (`PomodoroHost`, `SoundsHost`) are lazy and mount only while on; their panels and the
  Calendar view load on first use.
- **Pomodoro Timer:** focus 1–120 min and break 1–60 min (−, + and a slider), auto-start,
  session-end notification (a Web Audio chime, the status-bar message, and a taskbar flash
  through `requestUserAttention` when the window isn't focused; capability
  `core:window:allow-request-user-attention` added), a floating in-app timer window (position
  per device) and a right-sidebar panel. One timeout per running session; turning the plugin
  off pauses it. An OS toast would need `tauri-plugin-notification`, a new dependency, so it
  was not added.
- **AXISSounds:** White Noise, Brown Noise, Lo-fi, Classical, Ambient and Nature are all
  synthesised with Web Audio (noise buffers, filters, a generated reverb and rule-based
  music written as it plays), so nothing is bundled, downloaded or licensed. Sounds mix,
  each with a level, under one volume. One AudioContext, made on first play, suspended when
  silent and closed when the plugin turns off. Sounds never start by themselves.
- **AXISCalendar:** month, week and day views over daily notes, with a time-block schedule.
  It keeps no data of its own: a block is a timed line in that day's daily note
  (`- 09:00-10:30 Deep work`), read with the dashboard's `selectSchedule` (T-100), plus timed
  tasks due that day. Drawing adds a line; moving or resizing rewrites only the leading time,
  and only if the line still starts with the time it had. This is a Notes view, not the
  suite's standalone AXIS Calendar app (`docs/SUITE.md`), which will own time allocations.
- **No new dependencies.**

## 2026-12-07 — Socratic tutor built-in skill from Jane Street (T-311)

The human asked for Jane Street's `socratic-tutor` skill in AXISNotes.

- **Bundled content, not a dependency:** https://github.com/janestreet/agent_skills/tree/master/socratic-tutor
  (**MIT**, Copyright (c) 2026 Jane Street Group, LLC; repository commit
  `45a7e47ad18b692e0df94df5619bc38b482f3d51`). The full licence notice is kept in a comment
  above the skill in `src/features/skills/builtinSkills.ts`, and the skill's `license:`
  frontmatter field names it, so a copy saved into a vault keeps the attribution.
- It is a **built-in** chat skill (`socratic-tutor`, "Socratic tutor", in "Learn & understand"
  after Tutor), not a collection, because it is a single study skill that belongs beside the
  existing tutors. It does not replace the gentler `tutor` skill.
- Adapted to run on the open notes: the topic defaults to the notes' subject, the study rules
  (ask about the subject, never which note/week/file) apply, the skill map is drawn in a
  `text` code block, "wrap up" (the AI block's button) ends with the map and a save-state
  block, and replies stay Markdown whichever format keeps the conversation. The teaching
  method, levels, evaluation rules and commands are Jane Street's.

## 2026-12-08 — AXISVoice: talk to the Agent and read aloud, on this computer (T-312)

Optional plugin (Settings → Plugins → AXISVoice), off by default like T-309's: while off it
mounts nothing, registers no active shortcut or ribbon button and never opens the microphone.

- **Speech to text on the device, not through an AI provider.** Measured in the installed app
  (WebView2 on Windows 11): the page's `webkitSpeechRecognition` exists but fails with
  `not-allowed`, and `getUserMedia` reports `NotSupportedError`, so the browser route can't
  work in the app. Windows' newer `Windows.Media.SpeechRecognition` dictation needs the
  "Online speech recognition" setting and sends audio to Microsoft. So the app uses the
  **Windows SAPI 5 desktop dictation recognizer** in-process from Rust
  (`src-tauri/src/voice.rs`, `SpInprocRecognizer` + dictation grammar + the default
  microphone): fully offline, no AI provider, no keys, and per-folder AI rules are untouched
  because no note content is involved — the transcript then goes to the Agent's Quick Chat,
  which runs through the existing privacy-checked AI layer. Accuracy is that of Windows'
  recognizer (mediocre); an option to check the text before sending exists for that. Outside
  the app (browser), the browser's speech recognition is used and Settings says it may use
  an online service. AI transcription (e.g. Whisper through the provider layer) was **not**
  added: it would need audio capture and a model choice, for the human to approve later.
- **Text to speech with voices on this computer only**: the page's `speechSynthesis`,
  filtered to `localService` voices, so a note is never sent to an online voice. Text is
  spoken in sentence-sized pieces (long utterances get cut off); pause cancels the current
  piece and resume restarts it, which works with every voice.
- **Microphone permission**: Windows' privacy switches (`ConsentStore\microphone`, including
  `NonPackaged` for desktop apps) are checked before listening, with a message saying which
  switches to turn on; other failures name the error. No mic, no recognizer, no voices: each
  has its own message.
- **No new dependencies.** The `windows` crate (already used, MIT/Apache-2.0) gains the
  `Win32_Media_Speech` and `Win32_Media_Audio` features.

## 2026-12-08 — AXISLibrary: books, movies and shows as notes (T-313)

The human asked for an optional AXISLibrary plugin for movies, shows and books, with uploaded cover images and details such as the book number, shown as a gallery to pick from, where clicking an item opens its note. They gave a reference image: portrait cover cards with the title, a rating ("Masterpiece", "Great", "Not Rated Yet"), a tag and a reading status.

- **Each item is an ordinary note, and its frontmatter is the record.** `library: book | movie | show`, `cover: "[[Library/Covers/x.jpg]]"`, `creator`, `number`, `year`, `status`, `rating` and `tags`. Files stay the source of truth and nothing is kept in `.axis/`. The notes stay readable and editable in the property editor or any Markdown app. The gallery reads the notes in the library folder (default `Library`) whenever they change, and properties the form doesn't own are kept.
- **Covers are vault images** saved with the existing attachment path (`saveAttachment`) into a covers folder (default `Library/Covers`), and shown through `fileUrl`. A cover that can't be found shows a placeholder with the type's icon.
- **Type-specific labels:** books have "Author" and "Book number", shows "Creator" and "Season", movies "Director" and "Part". Status presets differ by type (Plan to read / Reading / Finished / Dropped, and so on). Any other value a note uses is kept and offered in the filters.
- **Renaming:** a new title in the Edit dialog renames the note through `renameEntry`, so links to it follow.
- **Off by default** like the other T-309 plugins. While off, the view shows a "turned off" message and reads nothing, and the ribbon button and commands are unavailable. Turning it off keeps the notes and settings.
- **No new dependencies.**

## 2026-12-08 — Search operators like Obsidian's, and saved searches (T-316)

The human asked to implement the top gaps from `docs/research/note-apps-syntax-features-2026-12-08.md`. This is gap 6, search upgrades.

- **The added operators use Obsidian's syntax:** `content:`, `task:`/`task-todo:`/`task-done:`, `line:(…)`, `section:(…)`, `[property]`/`[property:value]`, `OR`, `/regex/`, and `modified:` with Logseq/Joplin-style relative dates (`day-7`, `week-1`, `month-1`, `year-1`, `YYYY-MM-DD`, `YYYYMMDD`).
- **FTS5 narrows first.** Line, section and regex terms are checked on the candidate bodies afterwards. A regex term is limited in size, and an invalid pattern returns an error instead of an empty list.
- **Saved searches** are kept in `.axis/config.json` as `savedSearches`, up to 50 of them.
- **New dependencies:**
  - `regex` 1.x (MIT/Apache-2.0), with default features off except `std`, `perf` and `unicode`.
  - `chrono` 0.4 (MIT/Apache-2.0), with only the `clock` and `std` features, for local-midnight date bounds.

## 2026-12-09 — Task start and scheduled dates, recurrence and reminders (T-317)

This is gap 4 from `docs/research/note-apps-syntax-features-2026-12-08.md`, and it keeps the Obsidian Tasks emoji format so existing vaults work unchanged.

- **🛫 start and ⏳ scheduled dates.** The tasks view files an open task under its due date, or its scheduled date when it has no due date. A task whose start date is still ahead goes under "Not started yet". A date picker on each open task writes or clears `📅 YYYY-MM-DD` in the note.
- **🔁 recurrence.** It reads Obsidian Tasks rules: `every day`, `every 2 weeks`, `every other month`, `every weekday`, `every monday, friday`, `every week on tuesday and thursday`, `every year`, plus `when done`.
  - Completing a recurring task, from the tasks view, the editor checkbox, the calendar or the dashboard, writes the next occurrence on the line above, as Obsidian Tasks does by default.
  - The next occurrence is unticked, with no ✅ date and no block id.
  - Its dates move on from the due date (else scheduled, else start), or from today for `when done`. Each date moves by the same number of days, and dates are counted as UTC days, so daylight saving never shifts them.
  - Month and year steps clamp to the last day of the month.
  - This is the only time AXISNotes adds a line to a note on its own.
- **⏰ reminders.** The format is `⏰ YYYY-MM-DD HH:mm`, with the time optional (09:00).
  - While the app is open, the main window shows a reminder card at that time, which opens the task when clicked.
  - There is no polling: one timer waits for the next reminder and is reset when the vault's tasks change.
  - A reminder missed by up to an hour still shows once. Nothing runs while the app is closed. Obsidian Tasks has no reminder syntax, so this marker is AXIS's own; other apps keep it as plain text.
- **Index.** The Rust index leaves rule words and reminders out of task text. Schema version 4 rebuilds older indexes once. The start date, scheduled date, rule and reminder are read from the indexed raw line, so the IPC type is unchanged.
- **No new dependencies.**

## 2026-12-09 — Quick capture and natural-language dates (T-318)

This is gap 10 from `docs/research/note-apps-syntax-features-2026-12-08.md`.

- **Quick capture** opens with Ctrl+Shift+N in the app, or the "Quick capture" command.
  - Enter saves; Shift+Enter adds a line.
  - The capture goes to today's daily note (the default; it's created from the daily template when missing) or to an inbox note (created when missing). It goes under a chosen heading if one is set (the heading is made when missing), otherwise at the end of the note.
  - It's written as a `- 14:05 text` bullet or a `- [ ] text` task, with further lines indented. It's plain Markdown, and existing lines are never changed.
  - The settings live in Settings → Home & daily notes and are saved in `.axis/config.json` as `capture`.
- **System-wide shortcut.**
  - **Off by default.** The user can set one such as `Ctrl+Alt+N`.
  - The main window registers it through `set_capture_shortcut` and replaces it when it changes. Pressing it brings the window forward and opens the capture box.
  - Nothing is registered while it's empty. If another app has the shortcut, the error is shown.
  - **New dependency:** `tauri-plugin-global-shortcut` ~2.3.2 (MIT/Apache-2.0; 2.4 needs tauri 2.12, ahead of the app's `@tauri-apps/api` 2.11, which the build refuses), with `global-hotkey` (MIT/Apache-2.0) and, on Linux, `x11rb` (MIT/Apache-2.0). It's used from Rust only, so no webview permission is granted.
- **Dates in the `@@` menu** now also accept phrases: `friday`, `next friday`, `last monday`, `in 3 days`, `2 weeks ago`, `next month`, `end of month`, `dec 25` (rolling to next year when past) and `25th of december 2027`. They still write the same daily-note link, or `📅 date` on a task line.

## 2026-12-09 — Export notes to HTML, and print or save as PDF (T-319)

This is gap 2 from `docs/research/note-apps-syntax-features-2026-12-08.md`.

- **Commands:** "Export note as HTML…" and "Print note or save as PDF…".
  - Both render the note to one self-contained page: Markdown plus wikilinks (shown as link text) and `![[embeds]]`.
    - Images are inlined as data URLs.
    - Notes, headings and blocks are embedded up to two levels deep, with no loops.
  - They also render `==highlights==` (including the coloured ones), math (KaTeX as MathML, so no fonts or stylesheet are needed), `> [!callouts]`, footnotes (`[^a]` and `^[inline]`), tags, mermaid diagrams (as SVG, light theme), and drop `%%comments%%` and frontmatter.
  - A light, print-friendly stylesheet is built in.
- **Safety.** The page has no scripts. Scripts, frames, event handlers and `javascript:` URLs from raw HTML in a note are removed. Printing happens in a hidden frame that doesn't allow scripts.
- **HTML export** asks where to save with the system Save dialog, run from Rust (`export_file`). The page never names a path, so it can't write anywhere the user didn't choose.
- **PDF** goes through the system print dialog's Save as PDF. Writing a PDF directly would need a second hidden webview driven over WebView2's PrintToPdf, which is a possible follow-up.
- **New dependency:** `marked` 16 (MIT), the version mermaid already installs, so nothing new is downloaded. It loads only when exporting.

## 2026-12-09 — Version history with changes and restore (T-320)

This is gap 3 from `docs/research/note-apps-syntax-features-2026-12-08.md`.

- **Kept outside the notes**, in `<vault>/.axisnotes/history/<hash of path>/`, which holds `path.txt` plus one `<unix ms>.txt` per version. The folder is hidden, so it isn't indexed or watched. Notes stay plain files, and other apps never see the history.
- **When versions are kept.** Before the app saves over a note, grid or canvas, Rust keeps the text on disk.
  - This happens only if the newest kept version is at least 5 minutes old and differs, so an editing session keeps one version every few minutes rather than one per keystroke.
  - Each file keeps at most 100 versions, and files over 4 MB are skipped.
  - Keeping a version never stops a save.
  - Edits made by other apps aren't captured (only the app's own saves are).
- **History follows renames** of files and folders.
- **"Show version history"** lists the versions. It shows the line changes from a version to the note now, or the version itself.
  - "Restore this version" first keeps the current text as a version. It then replaces the note through the editor when it's open, so Ctrl+Z undoes it.
  - The history isn't deleted when a note is deleted (the system trash restores the note, and its history is still there).
- **No new dependencies.** It uses FNV-1a for folder names, because it's stable across Rust versions.

## 2026-12-09 — Database views in the Obsidian Bases format (T-321)

This is gap 1 from `docs/research/note-apps-syntax-features-2026-12-08.md`.

- **File format.** A `.base` file is YAML in Obsidian's Bases format: global `filters` (an expression, or nested `and`/`or`/`not` lists), `formulas`, `properties.<id>.displayName`, and `views` with `type`, `name`, `filters`, `order`, `sort`, `groupBy` and `limit`.
  - Obsidian opens the same files.
  - `kanban` and `calendar` are AXIS's own view types (with `groupBy` and an optional `date:`). Obsidian shows them as unsupported. AXIS shows unknown types (such as Obsidian's `map`) as a table.
  - Cards take an optional `image:` property.
- **Expressions.** A small parser and evaluator, with no dependency, covers the language:
  - `file.*` fields, plus `hasTag` (nested tags count), `inFolder`, `hasLink` and `hasProperty`.
  - `note.x`, `note["x"]` and bare names; `formula.x`, computed once per row and with cycles stopped.
  - Arithmetic, comparisons and logic.
  - Dates and durations (`date + "1 week"`, `today() - date`).
  - Text and list methods, and `if()`.
  - A bad expression is shown as a banner and skipped, never thrown.
- **Data.** A new Rust query, `note_records`, returns every indexed file's path, modified time, properties (frontmatter plus inline `key::`), tags and links in one call, from the index. Rows refresh when the index's structure changes, which includes property edits.
- **Editing.**
  - Sorting by a header, switching the view type, and adding or removing views all edit the `.base` file through `yaml`'s document API, so comments and key order stay. The edits autosave like grids, with the same conflict banner.
  - The raw YAML can be edited in place.
  - Editing a property cell writes that note's frontmatter. Numbers, true/false and lists (when the property was a list) keep their types, and an empty value removes the property. Checkboxes toggle boolean properties.
  - Dragging a card between kanban columns sets the group property.
- **Not yet.** ` ```base ` code blocks inside notes, `file.ctime` and `file.size`, and the `map` view.
- **No new dependencies.** It uses `yaml`, which is already here.

## 2026-12-09 — Search by meaning with a local embedding model (T-322)

- **What.** "Ask your vault" can also find passages by meaning, not only by words. Each section of a note (the same sections "Ask your vault" already sends) is turned into a vector by an embedding model, and a question is matched by cosine similarity. Meaning matches and word matches are merged in turn, without repeats, within the existing 8,000-token passage budget. The answer cites them as `[[note#Heading]]`, as before.
- **Only on this computer.** Embeddings go only to a local provider (Ollama, LM Studio or a localhost OpenAI-compatible endpoint), checked in Rust (`AiService::embed`). A cloud provider is refused before anything is sent, so note text never leaves the device to build the index.
- **Privacy rules.**
  - Notes under "AI: never", or marked never, are not embedded.
  - Notes whose model allowlist leaves out the embedding model are not embedded either.
  - A note that can't be read to check its mark is skipped, and rules that can't be read stop the build (fail closed).
  - Results are checked against the rules as they are at question time: local-only notes come back only with "Include local-only notes" ticked.
  - The answer request is still held to every passage's rule by the AI layer.
- **Storage.** The vectors live in `.axisnotes/embeddings/<hash of provider and model>.json`, one file per model, as base64 little-endian f32s. It's a cache: deleting it only means building it again. An update re-embeds only the sections whose text changed. A failed build saves what it finished.
- **Settings.** Settings → AI → Search by meaning: pick a local provider and an embedding model (for example `nomic-embed-text`), then "Build or update index". The index isn't updated automatically yet; Ask your vault uses it as last built, and words-only matching still finds new text.
- **Not logged.** Embedding calls aren't in the AI request log. They are local-only and carry no answer.
- **No new dependencies.** It uses `base64` and `serde_json`, which are already here.

## 2026-12-09 — Spaced repetition for flashcards with FSRS (T-323)

- **New dependency: `ts-fsrs` ^6.0.1 (MIT)**, the reference TypeScript FSRS scheduler from the open-spaced-repetition project. It's loaded only with the review dialog.
- **Cards in notes, in the Obsidian Spaced Repetition plugin's syntax**, so vaults work in both apps. Only notes tagged `#flashcards` (or a nested tag such as `#flashcards/bio`) are read, so ordinary `key:: value` properties elsewhere don't become cards.
  - `Question::Answer` makes one card.
  - `Question:::Answer` makes two cards, one each way.
  - A question, then a line with `?`, then the answer (up to the next blank line) makes a card over several lines; `??` also makes the reverse card.
  - Code blocks are skipped, and a list item's marker isn't part of the card.
  - Clozes (`==highlight==`) aren't cards yet.
- **Review state never goes into notes.** It lives in `.axisnotes/review/cards.json`: per card, the FSRS state and its last 100 reviews (time, grade, state before, next due). The Obsidian plugin's `<!--SR:…-->` comments are neither written nor read.
- **Identity.** A card is its note path plus a hash of its question, so editing the answer keeps the history. When a note moves, its cards are matched again by question. Cards that are gone keep their history, and the dialog says how many.
- **Review.** The "Review flashcards" command reviews the whole vault; "Review flashcards in this note" reviews one note. Due cards come first (most overdue first), then up to 20 new ones. Space shows the answer. Keys 1–4 grade it (Again, Hard, Good, Easy), and each button shows when the card would come back. A card due again within 20 minutes returns in the same session. Fuzz is off, so intervals are predictable.
- **Ownership.** In the suite plan, Deck owns scheduling and review history. This is the Notes-side version the human asked for. The file format is simple so Deck can take it over; nothing about it is final for Deck.

## 2026-12-09 — PDF reader with highlights kept in a Markdown note (T-324)

- **New dependency: `pdfjs-dist` ^6.5 (Apache-2.0)**, Mozilla's pdf.js. It's loaded only when a PDF opens. Parsing runs in pdf.js's worker, bundled by Vite as a same-origin file, so the CSP needs no change.
- **Reading.** `.pdf` files now open in the app instead of the "can't open" view. Pages are drawn on canvases, and only near the screen. pdf.js's transparent text layer sits over each page so text can be selected and copied. The toolbar has a page box and zoom.
- **Loading.** The webview gets a PDF's bytes through a new command, `read_file_bytes` (a raw IPC response; vault paths only; 512 MB cap). It doesn't fetch the asset URL, so `connect-src` stays closed to vault files.
- **Highlights are an ordinary note.** "Highlight" adds the selected text to `<name> (highlights).md` beside the PDF, creating the note on first use with `source: "[[file.pdf]]"`. Each highlight is a quote ending in a link back:
  `> — [[Papers/Bio.pdf#page=3&selection=4,0,6,12|Bio, p. 3]]`.
- **Link format.** The link uses the PDF++ plugin's `#page=N&selection=a,b,c,d` form (text item and character, from and to). Obsidian opens the page, and PDF++ shows the selection.
- **Drawing highlights.** AXISNotes reads the note back, also after it's edited by hand, and draws each highlight with a selection over its text. Following such a link in AXISNotes opens the PDF at that page.
- **Not yet.**
  - `![[file.pdf#page=N]]` embeds in notes still show as links rather than the page.
  - Highlight colours, PDF annotations stored inside the file, and search within the PDF.

## 2026-12-09 — Single-dollar inline math (T-325)

- **`$…$` is inline math, as in Obsidian.** It joins the existing `$$…$$` math (T-065). Both use the KaTeX chunk already loaded on first use, so there is no new dependency and nothing extra at startup.
- **Currency stays text.** The rules are Pandoc's, which Obsidian follows: no space after the opening `$`, none before the closing `$`, and the closing `$` isn't followed by a digit. The first unescaped `$` after the opening one decides, and the span stays on one line. So `$5 and $10` is plain text. `\$` is a literal dollar, both outside math and inside it.
- **Where it renders.** One scanner (`findMath` in `editor/math.ts`) finds both kinds of math, outside code spans and blocks. It drives the live preview, which shows the source while the cursor is in the span. Clicking rendered math puts the cursor just inside it. Embedded notes now render math too. HTML/PDF export already handled `$…$`, and now also allows `\$` inside it. A `$…$` on a line of its own stays inline; only `$$…$$` is display math.
- **Invalid TeX** shows its source in KaTeX's error colour, with the parse error as a tooltip. An unexpected KaTeX failure falls back to the source in the error style instead of breaking the editor.
- **Inside `$…$`, typing doesn't autoformat** (e.g. `->` stays as typed), as was already the case inside `$$…$$`. A single typed `$` isn't auto-closed, so typing prices is unaffected.
- **The search index is unchanged**: it reads the raw Markdown, so the TeX source is searchable.
- **Also:** `$$…$$` now closes after a TeX line break (`\$$`), which was previously read as an escaped `$`.

## 2026-12-09 — Styles for single notes and folders, and Styles from an image (T-326)

- **Built on the T-277 Styles.** A Style is still a theme plus appearance settings; it now also has a heading font, a heading size (a multiple of the usual sizes), one heading colour, and a page background (a vault image with dim and blur, and an optional chalk-dust texture drawn in CSS). These are also ordinary app-wide settings (Typography → Heading font/size; Theme & layout → One heading color), so clicking a Style still sets the whole app's look, which is the default for every page.
- **Per note and folder: in the vault's settings, not in frontmatter.** `pageStyles` in `.axisnotes/config.json` maps a vault path to a Style name. A note's own choice wins over its nearest folder's, which wins over folders further up, which win over the app's look. Choices follow renames and moves (with folder icons and colours) and go when the item is deleted. A choice whose Style was deleted is skipped.
  - Why not frontmatter (`style: Chalkboard`): the brief asked for the option that keeps Markdown portable. Writing a key into the note changes the file for every other tool, shows up as a property in Obsidian, and touches the file's modified time just to change how it looks. Folders need the settings file anyway, so one place holds both. The cost is that a copied note doesn't take its Style to another vault.
  - Not to be confused with the frontmatter `axis-style` key, which picks a page _layout_ (lined, graphing paper, Cornell, wiki; T-306/T-308) and is unchanged.
- **Drawing it.** The pane under the tabs gets the Style as inline CSS variables (`pageStyleVars`): the surface tokens of the T-277 colours code for its page and text, the fonts, sizes and spacing, heading colours (picked for the page's light or dark), and emphasis colours reset to the theme's where the Style sets none. Every value is set, so the app's own settings never mix into a styled page. Headings and the note title use `--font-heading`. Only Markdown notes are styled; grids, canvases and other views keep the app's look.
- **Readability.** Every built-in Style is tested at WCAG AA (body text 4.5:1, headings 3:1) in light and dark system modes. The editor shows both ratios live (over an image, against the image's average colour seen through the dim layer) and warns below AA, with a one-click Fix that moves the colour towards white or black.
- **Style from an image: local first.** The image is copied into `Attachments/Styles/` (so the vault carries it), drawn small on a canvas, and grouped into colours: the most common is the page, the one that stands out most is the text, and the most colourful of the rest is the heading accent, each nudged to be readable. Fonts are suggested from the colours (a dark, plain board with pale writing gets handwriting; warm paper a serif; otherwise a sans). No AI and no network.
- **Ask the Agent (optional).** It goes through the Rust AI layer like other AI features: the request names the image's vault path as its source, so folder rules (never, local only, allowed models) apply and the request is logged. The dialog first shows which provider and model would get the image, and sends only on Send. It uses the model chosen for handwriting, the vision task. The answer is checked against a schema (one retry), and its colours are made readable before use.
- **Chalkboard.** Colours come from the reference photo the human sent (kept as `src/assets/styles/chalkboard-reference.png`, a test fixture, not bundled): its board green darkened to `#2e4f3e` so chalk-white text (`#eef3ee`) reads at well over AA, with pale yellow chalk headings and a chalk-dust texture. A Blueprint Style was added alongside.
- **Fonts: nothing new is added.** Chalkboard uses **Virgil (SIL OFL-1.1)**, Excalidraw's hand-drawn font, which the app already bundles for canvases and serves locally at `/excalidraw-assets/fonts/` (see the Excalidraw entry). `registerBundledFonts` adds an `@font-face` for it, so notes can use it on any computer, offline; it is listed in font pickers under "Comes with AXISNotes". No CDN, and no new dependency.
- **Tests decode real PNGs without a dependency** (`src/test/png.ts`, Node's zlib), so the palette is tested on the actual chalkboard photo.

## 2026-12-09 — Ribbon dividers and folders (T-330)

- **Like Discord's server folders and iOS's app folders**, at the human's request: dropping a button on the middle of another makes a folder of both in the target's place; dropping on a folder adds to it; a folder left with one button dissolves into that button. Closed folders show up to four icons on a tinted tile; open folders expand in place (Discord), since a pop-out (iOS) would cover the left panel. No nesting, as on both.
- **Saved in the vault settings, not a new file.** `ribbon.order` keeps button ids and now also holds `divider:…` and `folder:…` ids; `ribbon.folders` maps a folder id to its name, button ids, colour (`#rrggbb` or "" for the accent) and open state. A folder's buttons are listed only there. Older settings files load unchanged (`folders` defaults to `{}`); malformed folders from a hand edit are dropped on load. An unavailable plugin's button keeps its place in its folder.
- **Dividers are what the user added**: only a divider directly after another (once the buttons between them are hidden) is drawn once; leading and trailing dividers stay visible so they can be right-clicked away.
- The right-click menu reuses the file tree's menu component and renders in a portal, so the ribbon's own zoom (Ctrl + wheel) doesn't scale or move it.

## 2026-12-09 — AXISNotes phone app in React Native with Expo (T-328)

The human asked for a React Native app for AXISNotes. The suite already requires iOS/Android clients; the plan and phases are in [MOBILE.md](MOBILE.md). This entry covers the first slice (M1).

- **Expo (managed) on React Native, in `mobile/` of this repository.** Expo SDK 58 (React Native 0.88, React 19.3) gives iOS, Android and a web preview from one TypeScript codebase, with EAS for store builds. It is the same product as the desktop, so it lives beside it rather than in a sibling repository, but with its own `package.json`.
- **npm, not pnpm, inside `mobile/`.** Metro and Expo's native autolinking expect a flat `node_modules`; keeping the phone's packages out of the desktop's pnpm workspace also means a phone dependency can never change the desktop's lockfile. `mobile/package-lock.json` is committed.
- **Shared rules, not copied ones.** The phone imports the desktop's pure modules through `@axis/*` → `src/*` (Metro `resolveRequest`, TypeScript `paths`, Vitest alias): `lib/tasks`, `lib/markdown`, `lib/dates`, `lib/capture` and the template renderer. Packages those files import (`yaml`) are resolved from `mobile/node_modules`, so the phone bundle carries only what its own `package.json` installs. Quick capture's text rules moved from `features/capture/capture.ts` to `lib/capture.ts` for this (re-exported; no behaviour change). Shared files must stay free of DOM, Tauri and store imports; the phone's tests and typecheck import them, so a break shows up there.
- **Root lint covers `mobile/src`.** `eslint.config.js` ignores only the phone's `node_modules`, `.expo`, `dist` and `metro.config.js`, so the same React hook rules apply to both apps.
- **The vault is plain files.** On phones it is `AXISNotes Vault` in the app's documents folder (`expo-file-system` `File`/`Directory`), shown in the iOS Files app (`UIFileSharingEnabled`, `LSSupportsOpeningDocumentsInPlace`). The web preview keeps it in `localStorage` (a preview, not a production web client). The index (titles, links, backlinks, tags, tasks) is built in memory at launch and never saved, so the files stay the only source of truth. Picking a folder elsewhere waits for M3: Expo 58 documents no persistent folder picker in the new file API.
- **No AXIS sync.** Files reach the phone through whatever already syncs the folder. Saving re-reads the file first; if it changed since it was opened, the file is left alone and the phone's text goes to `Name (conflict YYYY-MM-DD).md` with a banner, the desktop's conflict rule. Deleting moves to `.trash/`, like Obsidian's vault trash.
- **Markdown view: `marked` (already used by desktop export) with three inline extensions** for `[[wikilinks]]`/`![[embeds]]`, `#tags` and `==highlights==`, drawn with native views. Tasks in the read view are matched to `findTasks` lines so ticking one writes the same `✅ date` and recurrence line as the desktop. Editing is a plain text box for now (M2 adds a toolbar and `[[` completion).
- **Navigation: Expo Router** (file routes in `mobile/src/app`; tabs for Files, Search, Tasks, Tags). Menus and questions use one app-drawn modal whose content switches from menu to dialog: two modals in a row don't show the second on iOS and leave focus in the first on the web.
- **Identifiers:** bundle ID and Android package `app.axis.axisnotes`, matching the desktop (suite rule). Icons come from `branding/logo/export/axisnotes-logo-2048.png` on the app's dark background.
- **Dependencies and licences.** Direct: `expo` 58.1.2, `expo-router` 58.0.35, `expo-file-system` 58.0.17, `expo-linking`, `expo-constants`, `expo-status-bar`, `react-native` 0.88.2, `react-native-screens`, `react-native-safe-area-context`, `react-native-web` 0.21.4, `react-dom`, `marked` 18.4.1 (all MIT), `yaml` 2.9.1 (ISC); dev: `typescript` (Apache-2.0), `vitest` 5.1.2 (MIT). Across the installed tree (588 packages): MIT, ISC, Apache-2.0, BSD, BlueOak, 0BSD, CC0/Unlicense, Python-2.0 (`argparse`), CC-BY-4.0 (`caniuse-lite` data), plus two to note: **`lightningcss` (MPL-2.0)**, Expo's build-time CSS tool, file-level copyleft, not shipped in the app; and **`node-forge` (BSD-3-Clause OR GPL-2.0)**, used by Expo's dev server for HTTPS, taken under BSD-3-Clause. Nothing is GPL-only.

## 2026-12-09 — Grids keep what they don't understand (T-331)

First step of the grid Excel plan (`docs/research/grid-excel-2026-12-09.md`). Colours, borders, number formats, merges and sheets will add new keys to `.axgrid`; until now an older AXISNotes dropped any key it didn't know when it saved, so editing a newer grid on a second device would have erased them.

- **Unknown top-level keys are kept** (`SheetData.extra`) and written back after the known ones. A kept key can never replace a known key.
- **Unknown cell-format properties are kept.** A format is removed only when it is empty, not when it has neither bold nor alignment.
- **`version` is checked.** A file whose `version` is higher than this build's (`SHEET_VERSION`, 1) throws `NewerGridError`: the grid opens read-only with "saved by a newer version of AXISNotes" and is never autosaved. JSON that isn't an object opens read-only as unreadable. Version 1 files with extra keys still open and edit normally, so additive features can stay in version 1; only a layout change (such as moving cells into `sheets`) needs version 2.
- **This ships alone, first**, so every device updates before any build writes the new keys. Builds before 0.3.144 still drop unknown keys.

## 2026-12-09 — Grid formatting toolbar, merged cells and right-click menu (T-343)

Third step of the grid Excel plan: the formats T-342 can store are now drawn and editable.

- **Formats are drawn as inline styles, not CSS classes per style id** (the plan's first idea). A cell's look combines column, row, named and own formats, so a class per style id would not cover most cells; inline style from the resolved format is simpler and only visible rows are drawn.
- **Only plain values from files reach CSS.** Colours must be `#RGB` or `#RRGGBB` and font names plain words, so a grid file (which may come from an imported workbook) can't make the app load a URL or inject CSS. A fill without a text colour gets black or white text, whichever reads better, because imported fills assume black text and the dark theme's default text is white.
- **Merged cells work like Excel's.** The top-left cell holds the value and is drawn over the whole area. Merging keeps only the top-left value (undo brings the rest back, and a notice says so) and centres it. A selection grows to take in every merge it touches; arrow keys step over a merge and landing in one lands on its top-left cell. Rows above the view are drawn when a merge from them reaches into view.
- **Borders:** right and bottom borders replace the gridlines; top and left borders are drawn inside the cell (inset shadow) so rows keep their height. The borders menu has Excel's presets (all, outside, thick outside, one side, none).
- **Format painter** copies the look of the focused cell to the next cells selected. Where the target inherits a property the source lacks, it writes the override (`bold: false`) so the result looks the same; unknown format keys are kept.
- **The right-click menu reuses the file tree's context menu** (keyboard support, groups). Cut and Copy go through the grid's own copy handler, so formulas copy as they do with Ctrl+C.
- **Row heights, frozen panes and hidden rows and columns are a separate task.** The row virtualization assumes one row height, and all three need it changed together. Until then large fonts and wrapped text are clipped to the row height, as before.

## 2026-12-09 — Grid workbooks, styles and layout (T-342)

Second step of the grid Excel plan. The `.axgrid` model can now hold what Excel workbooks have; drawing most of it (colours, borders, merged cells, frozen panes) is T-343.

- **Two layouts, picked on save.** A grid with one sheet stays in the version 1 layout, and everything new is an extra top-level key that 0.3.144 and later keep. Only several sheets, defined names or unknown file-level keys write `version: 2` with a `sheets` array, which builds before this one open read-only. `SHEET_VERSION` is now 2. A version 2 file that is down to one sheet goes back to the version 1 layout.
- **Formats stay objects.** A cell's format may refer to a named style in the sheet's `styles` with `s`; its own properties win. A plain style id string would have been smaller, but 0.3.144 would drop it. Whole-column (`colFormats`) and whole-row (`rowFormats`) formats avoid one entry per cell. Precedence is column, then row, then named style, then the cell's own (Excel's order).
- **Turning a property off on a styled cell writes an override** (`bold: false`); matching what the cell inherits removes its own property, so cells keep following their style.
- **Row and column edits move everything**: merges (inserting inside one widens it, deleting shrinks it, a one-cell leftover is dropped), heights, widths (column widths didn't move before), row and column formats, hidden rows and columns, and frozen panes.
- **Malformed values of known keys are dropped** (a merge that isn't a range, a height of 0). Unknown keys are kept at file, sheet and format level.
- **The grid shows sheet tabs** when there is more than one sheet. Undo covers the whole workbook; which tab is open isn't saved, so viewing never changes the file.
- **Search indexes every sheet's cells** (`index/parse.rs`).

## 2026-12-09 — Phone: outside vault folders, share sheet and home-screen widget (T-344)

- **A development build, not Expo Go.** Opening an outside folder with kept access, receiving shares and drawing a widget all need native code, so the phone app now runs as an Expo development build (`expo-dev-client` 58.0.22, MIT). The `android/` and `ios/` folders are generated by `expo prebuild` and are not committed.
- **Outside folders.** Android uses the system folder picker (Storage Access Framework) through `expo-file-system`'s `Directory.pickDirectoryAsync`, which keeps the permission. SAF addresses can't be built from a path and SAF documents can't be renamed through expo-file-system, so `SafFs` looks children up by listing (and caches them) and renames by create + copy + delete; moves that keep the name use the provider's own move. iOS keeps access to a folder picked in the Files app with a security-scoped bookmark from a small local Expo module (`mobile/modules/vault-bookmark`, Swift, no new package). The choice lives in `axisnotes-phone.json` in the app's documents folder, outside every vault. A folder that can't be opened any more shows a screen to pick it again or go back to the phone's own folder; the app never silently switches vaults.
- **Share sheet: `expo-share-intent` 9.0.0 (MIT).** Text and links shared from other apps open a capture screen: add to today's note (as a line or task) or save as a new note named from the page title. Its iOS share extension is generated by its config plugin. Files and images are not accepted yet.
- **Home-screen widget: `react-native-android-widget` 0.26.1 (MIT), Android only.** The widget shows today's date and its open tasks (or first lines), opens `axisnotes://today` on tap and `axisnotes://capture` from its ＋. It refreshes when Android asks (every 30 minutes) and shortly after the vault changes. The iOS widget needs a WidgetKit extension (`expo-widgets` with `@expo/ui`); it is deferred because it can't be built or tested on this Windows machine and a broken extension would break the iOS build.
- Licence check: the three packages and the 9 packages they add are MIT/ISC/BSD/Apache-2.0.

## 2026-12-10 — Boards: buttons, images and tables on invisible square cells (T-345)

The human asked for a format like Grid and Canvas where users add editable buttons, images and tables, laid out on a spreadsheet-like grid whose lines are invisible and whose cells are square, going on in every direction like a canvas, with normal Markdown working in it.

- **A new file kind, `.axboard`**, not a grid or canvas mode: grids have fixed rows and columns that start at A1, and canvases are Excalidraw scenes. A board is JSON `{ type: "axboard", version: 1, cells, items }`: `cells` maps `"c,r"` (either may be negative) to Markdown text, and `items` are buttons, images and tables placed in whole cells (`c`, `r`, `w`, `h`). Keys are written in one fixed order and cells by row, so diffs stay small. A file with a higher `version` opens read-only and is never saved.
- **Cells are 32 px squares and never drawn.** A toolbar toggle shows them as a guide while arranging; it is a view setting, not saved. Cell text renders with the AI answer renderer (`AnswerText`: headings, bold/italic, highlights, code, lists, tasks, callouts, `[[links]]` that open their note); like a spreadsheet it runs into empty cells on its right and stops at the next filled cell or item.
- **Endless in every direction**: the wheel pans both ways (Shift for sideways), Ctrl+wheel and the toolbar zoom 25–300 %, the hand tool or the middle button drags. Moving the cell cursor scrolls to keep it in view. Where each board was scrolled to is remembered in local storage per vault and file, not in the file.
- **Buttons** run when clicked and move when dragged; right-click (or Enter with Alt) opens their settings: label, colour and action (open a note or file through the usual link resolution, open a web link with `openWebLink`, or run a command-palette command by id). Images are vault paths (picked, pasted or dropped from the file tree into the attachment folder, as notes do) or web URLs. Tables keep their cells, column widths in cells, lines and header flag; their size follows their shape.
- **Search indexes** a board's cell text, button labels, image descriptions and table cells; links in boards are not indexed, because rename rewriting works on byte offsets in Markdown and must not edit JSON strings. Boards get version history like notes, grids and canvases.
- **Not in this step:** formulas, connector (MCP) tools for boards, and rename rewriting of `[[links]]` inside board cells.

## 2026-12-10 — Phone: read-only grids and canvases, flashcard review (T-346)

- **Shared rules, not copies.** The phone imports the desktop's pure modules through `@axis/*`: `lib/formula/{sheet,evaluate,parser,functions}.ts` compute grids, `features/grid/{cellStyle,merges}.ts` decide colours, borders and merges, `lib/canvas.ts` parses canvases and `features/review/{cards,schedule}.ts` parse cards and schedule them. A grid therefore shows the same values on both, and a review made on the phone is the same FSRS step the desktop would take.
- **New phone dependencies:** `ts-fsrs` ^6.0.1 (MIT) and `@formulajs/formulajs` ^4.6.1 (MIT), the same versions the desktop already uses (they bring `jstat`, MIT); `react-native-svg` 15.16.0 (MIT, Expo SDK 58's version) to draw canvases. Licence check: the 18 added packages are MIT/ISC/BSD/Apache-2.0, plus `mdn-data` (CC0, data only).
- **Flashcard history is one file.** The phone reads and writes the desktop's `.axisnotes/review/cards.json` with the desktop's serializer. Every grade reads the file again first (one change at a time), so a review the desktop saved since the phone last read it is kept; an unreadable file is reported and never overwritten. Cards come from notes tagged `#flashcards` in the phone's index, with the desktop's syntax and card IDs, and a moved note keeps its cards' history (`followMoves`). A card graded so that it is due within 20 minutes comes back in the same session, as on the desktop.
- **Grids are read-only on the phone.** Values, named styles, column/row/cell formats, merges, widths, heights and hidden rows/columns are drawn; the function library is loaded with the file so formulas never show `#BUSY!`. Only the used area is laid out and only the cells on screen (plus a margin) are drawn. Tapping a cell shows what it holds (its formula). Freeze panes are not kept on the phone yet.
- **Canvases are drawn with SVG, read-only, clean lines.** Rectangles, ellipses, diamonds, lines and arrows (smooth when rounded), freehand strokes, text, frames, images stored in the file and note cards are drawn; Excalidraw's hand-drawn wobble and fonts are not. Only plain colours and `data:` images are used, so a canvas can't make the phone fetch anything. In dark mode colours go through Excalidraw's own dark filter (`invert(93%) hue-rotate(180deg)`), so the canvas looks like it does on the desktop. One finger pans, two pinch to zoom, **Fit** shows it all; tapping a note card opens the note and a web embed asks before opening the browser.
- **Links to grids and canvases** (`[[Budget.axgrid]]`) open the viewer instead of creating a note of that name.

## 2026-12-10 — Phone: AI with your own keys, under the vault's AI rules (T-347)

- **Keys never enter the phone's JavaScript.** A local Expo module, `mobile/modules/axis-ai` (Kotlin and Swift, no new dependency), keeps each provider's key and sends the requests that need one, adding the key header itself.
  - Android encrypts the key with an AES-GCM key held in the Android Keystore and keeps only the ciphertext in the app's private preferences. A key restored from a backup to another phone can't be decrypted, so it reads as missing.
  - iOS keeps a Keychain item that stays on this device only.
  - JavaScript can save, check and delete a key, but never read one.
  - We chose this over `expo-secure-store` because that returns the key to JavaScript. The suite rule keeps credentials in the owning native layer.
- **A key is bound to the address it was saved for.** The module refuses to attach it to any other origin (scheme, host and port), so a changed address or a bug can't send it elsewhere.
- **Allowed addresses and redirects.** Addresses must be `https://`, or `http://` only to the phone itself, checked with the platform's own URL parser. Redirects aren't followed. Responses are capped at 8 MB.
- **"Local" means on this phone.** `AI: local models only` notes go only to an endpoint on the phone (localhost, 127.0.0.0/8, [::1]). A server on the user's computer is reached over the network, so it doesn't count, even on the home Wi-Fi. A localhost server is still not proof of on-device inference.
- **Same rules as the desktop.** `ai.folders`, `ai.models` and each note's `ai-access` mark are read with `privacy.rs`'s rules: the most specific rule wins, case-insensitive matches keep the stricter, a request takes the strictest of its notes, and anything unreadable fails closed. The mark helpers are shared (`@axis/lib/aiAccess`).
- **Checked twice.** The rules and the note are read once to show where a request would go (provider, model, this phone or a named host, about how many tokens), and again at the moment of sending. Fallback providers are checked the same way. An answer saved as a note gets its sources' mark.
- **Ported request formats, non-streaming.** OpenAI uses the Responses API with `store: false`. OpenRouter, Ollama, LM Studio and custom endpoints use Chat Completions. Anthropic Messages and Gemini use their own APIs. Tests read the desktop's recorded responses from `src-tauri/src/ai/fixtures`.
- **Settings stay on the device.** The phone's AI settings (`axisnotes-ai.json`) and its request log (`axisnotes-ai-log.json`, metadata only, last 200) are kept in the app's documents. Like the desktop's, they are per device and never in the vault. The phone doesn't write vault AI rules; they are set on the desktop.
- **Not in this step (M5b):** on-device models (Gemini Nano through Android AICore; Apple Foundation Models on iOS), streaming, and images. Plain `http://` to localhost in a release Android build also needs a network security setting; debug builds allow it.

## 2026-12-10 — Phone: the phone's own AI model (T-348)

- **Human decision, 2026-12-13: the ML Kit GenAI terms below are accepted** for the Android app ("Accept, merge").
- **New dependency, not open source: `com.google.mlkit:genai-prompt:1.0.0`** (ML Kit GenAI Prompt API, GA on 2026-12-08), Android only, in the new local module `mobile/modules/axis-ondevice`. It runs Gemini Nano through the OS's AICore service. It is distributed as a binary under the **ML Kit Terms of Service** (which incorporate the Google APIs Terms) plus the **ML Kit GenAI API Additional Terms** and Google's Generative AI Prohibited Use Policy — not MIT/Apache/BSD/ISC. Points the human should know:
  - The GenAI Additional Terms say users must be 18 or older and the app must not be directed at under-18s.
  - They forbid using the services "in clinical practice" or to give medical advice. A user asking about their own notes is not clinical practice, but AXIS must not market the phone's model for medical use.
  - Preview/experimental features may not be used in production; AXIS uses only the GA text API (system instruction, text prompt, max output tokens).
  - ML Kit sends Google usage metrics (it pulls in Google's `datatransport` libraries); the docs say the app must tell users. The provider screen says so. Notes are processed on the phone.
  - It brings `play-services-basement`/`-tasks`, `mlkit:common`, `genai-common`, `genai-schema` and Firebase encoders (all Google, same terms). Its minimum is Android 8 (API 26) while the app supports API 24: the module's manifest overrides the library minimum and the code checks the version before touching any ML Kit class.
  - Device support: Gemini Nano 2/3/4 phones only (Pixel 9 and later, Galaxy S25 and later, recent OnePlus, OPPO, Xiaomi, vivo, Honor, Motorola and others), with AICore and a **locked bootloader**; foreground use only; per-app battery quota; about 4,000 tokens for input and output together. No emulator image here has AICore.
- **iOS: Apple's Foundation Models framework** (iOS 26+, Apple Intelligence on), part of the OS: no package. `FoundationModels` is weak-linked so older iOS still launches. Written without a Mac, **never compiled or run**.
- **One "On this phone" provider (`kind` and `id` both `ondevice`).** It has no address and no key. In vault allowlists its model has one stable name per platform, not the OS's changing build name (`nano-v4-fast`…): `ondevice/gemini-nano` (Android), `ondevice/apple-foundation` (iOS), or `ondevice/*` for either. The settings reader drops any other provider that claims the id `ondevice`, and any on-device provider with another id, so an allowlist entry for it can only mean the phone's own model.
- **Only this provider counts as on-device.** Its requests are marked `onDevice` and described as "this phone's own model, offline". "AI: local models only" notes may use it. A localhost server still counts as local (requests stay on the phone, as before) but is described as "a server on this phone" and never as on-device, since it could pass the request on. "AI: never" still refuses everything, and `ai.models` lists apply to `ondevice/<model>` like any other provider.
- **Fail closed.** No native module (web preview, Expo Go), an old Android, an unsupported phone, a model not yet downloaded or an unreadable status all make the provider unavailable, with the reason shown in Settings → AI and in the refusal. The status is checked again at send time, like the rules. Input over the model's token limit is refused with a plain message rather than truncated.
- **Lifetime.** Nothing touches the model service at startup or while no on-device provider is turned on. Each status check, download or request opens an ML Kit client and closes it before returning (iOS: a session per request), so the model is only loaded while a request runs; one call runs at a time. The download starts only when the user taps "Download the model".

## 2026-12-23 — Images side by side, and clicks that always give a cursor (T-349)

- **A row is one line of Markdown:** `![[a.png|300]] ![[b.png|200]]`, two or more media embeds with only spaces between. No new syntax, so Obsidian and other editors show them inline as they are. Images without a width take the height of the smallest sized one; a row never wraps, it shrinks together.
- **Dropping beside an image rewrites the row's widths** so the images are equally tall and fit the text column. Dropping near an image's top or bottom fifth still gives a line of its own.
- **Block widgets may not have vertical margins** in `.cm-content`. CodeMirror measures an element without its margins, so each one shifts every click below it. Use padding on the block's outer element.
- **A click below the text adds a temporary line.** It is not saved, not an undo step, and is removed if left empty (`noteText` is what gets written to disk).
- **The file tree keeps its pointer-based dragging** (the Windows webview swallows HTML drag and drop) and, outside the tree, sends the element under the pointer the drag events it already handles (`treeDrop.ts`).

## 2026-12-23 — Converting between notes, grids, canvases and boards (T-351)

- **A conversion always makes a new file.** The original is never changed, because no kind can hold everything the others do. What is left out is counted and shown.
- **Two in-between forms instead of twelve converters:** a flow of blocks (notes, grids) and a board (anything with positions). Each kind has one reader and one writer.
- **The new file keeps the original's AI access** (rule and allowed models), set before its content is written, as do pictures saved out of a canvas into another folder. A rule is only added where the new place is looser, since a file's own rule replaces its folder's.
- **Canvas `customData` marks** `axisTable` (the boxes of a converted table) and `axisImage` (the vault path a picture came from) let a canvas convert back. Other apps ignore them.

## 2026-12-23 — Icons for notes, grids, boards and drawings (T-352)

- **AXISNotes' own icons replace the Lucide ones** for the four files it makes: a page with a turned corner, a table with a solid header, a board with an image and a button on it, and a pen with the loop it drew. Drawn in-house, no new dependency.
- **One family:** a line shape with one or two solid parts, and a different outline each, so they can be told apart at 12 px without colour.
- **One source:** `src/features/icons/fileIcons.ts`. The file tree, tabs, menus, quick switcher, favorites, dashboard and graph all read it; tabs used to show different icons from the tree.
- **The graph paints icons as images**, where `currentColor` is black, so it sets the image's own colour.

## 2026-12-23 — Boards are called freeforms, and draw only what is seen (T-354)

- **Only the name people read changed.** The `.axboard` extension, `"type": "axboard"`, the `board` kind and the command ids (`new-board`, `convert-board`) stay, so existing files, hotkeys and quick commands keep working.
- **Layers instead of one big render.** Cells and items are separate memoized layers that change only when the view passes an 8-cell block; hovering, dragging and scrolling move a layer without rendering it. Long tables draw only their visible rows and columns.
- **Below 40% zoom, text is painted on one canvas.** It is too small to read, and thousands of elements were what made zooming out slow. A press there finds its text by an estimate of the text's width.
- **A press on text picks the cell the text is in**, also where it runs over the cells beside it.
- **Dropped text never covers other text or items:** it settles in the first free row below. A table that grows moves what is below (or right of) it.
- **Copied items** use the clipboard type `application/x-axis-freeform` next to plain text, so other apps still get text.
- **Ctrl + wheel zooms a view's content only.** Titles, properties, toolbars and filter rows undo the main view's zoom in CSS (`app.css`, one list); a new view's header row belongs in that list. Freeforms, like canvases and graphs, have their own zoom and ignore it.

## 2026-12-23 — Blocks can be selected and have a menu (T-355)

- **Notes stay lines of Markdown.** A block is worked out from the text (`noteBlocks.ts`): a line, a list item with its children, a heading, a callout, a code block, a table. Nothing is stored about blocks, and no ids are added except by "Copy link to block".
- **A block selection sits on top of the editor's own selection** of the same text (`blockSelectionState.ts`), so copy, Ask AI and formatting need no special cases. It ends when the text or selection changes.
- **Views that show Markdown while it is edited ask `textSelections()`,** not the selection: it is empty while blocks are selected, so selecting a block changes nothing in how it looks.
- **Typing never replaces a selected block** (Notion does the same); it goes on at the cursor.
- **Move to another note writes the other note first** and removes the block only if this note has not changed meanwhile, so a failure can leave a copy but never lose text.

## 2026-12-23 — Freeform background colours, and a note's commands in its cells (T-356)

- **A freeform's background is one optional `background: "#rrggbb"`** in its file, left out for the theme's. Everything drawn on it takes its text, line and link colours from that colour (`board/background.ts`), so it can be read in light and dark themes. Copied cells don't carry it. Older versions of the app read such a file but drop the colour when they save it.
- **A cell is typed in with a small CodeMirror editor** (`board/CellEditor.tsx`) that shares the note's completions, command menu and typing helpers, instead of a second set made for freeforms. It shows plain Markdown, and Enter still finishes the cell. Its menus are in an element on the page (`editor/menuHost.ts`), as the board scales and clips what is in it.
- **A cell is never "the active editor".** Commands that insert at the cursor ask `getInsertEditor()`; everything that treats the editor's text as a whole note still asks `getActiveEditor()`, so nothing writes Markdown over an `.axboard` file.
- **Table, image and image-row commands make the freeform's own items.** Page styles and skills (which act on or read a whole note) are left out, and a table's cell offers only what fits in one line.
- **Only blocks are drawn with a read-only note view** (`board/RichCell.tsx`): code, diagrams, study cards, callouts, embeds, display math. A screen of 297 formula cells took up to 4.7 s that way, so formulas and icons inside a line are drawn by `AnswerText`, which AI answers use too (40 ms at most). Blocks are set up in 8 ms turns.
- **An AI request from a cell always follows the freeform's AI rule** (`sources`), though its file isn't attached.

## 2026-12-24 — GitHub's checks pass on all three systems, desktop tests included (T-357)

- **Every check runs even when one before it fails.** One unformatted file had stopped the run at its first step and hidden 16 Rust lint errors on Mac and Linux behind it. The checks also run on `agent/**` branches, so a problem shows before the merge.
- **Failures are written as annotations** (`.github/rust-problems.json`, `e2e/helpers/ci-report.ts`), which can be read without signing in to GitHub: the failing test, its error and what the window showed.
- **The Linux desktop tests run in four parts at once** (about 10 minutes instead of 26) and don't wait for the other checks.
- **Differences of WebKitGTK's test driver are handled in one place,** `e2e/helpers/linux-driver.ts`: right and middle clicks and Ctrl + wheel are sent as page events there, since the driver leaves a button held or drops Ctrl. Windows still uses real input for all of them.
- **A desktop test file that fails on GitHub gets one more try** with a fresh vault (T-358). When that passes, the run does too, and the first failure shows as a warning: still something to look at. Locally there is no second try.
- **Values read from the page after a click or key go through `eventually()`** (`e2e/helpers/eventually.ts`), as the page may show the change a moment later (T-358).
- **The updates test needs a development build** (`pnpm e2e:build`), never a published one, which really tries to start the test's placeholder installer.
- **On Linux a note can't play audio or video from the vault:** WebKitGTK plays no media from `asset://`. The note says it couldn't load the file. Not fixed.

## 2026-12-24 — Freeform elements, page backgrounds and line spacing (T-359)

- **New elements:** sticky note, section, divider, and eight controls (switch, slider, progress bar, dropdown, rating, counter, date, timer). The controls are one item kind, `control`, with one parser, one view and one settings panel (`lib/boardControls.ts`, `board/ControlView.tsx`), not eight. The set comes from what Coda, Obsidian's Meta Bind, FigJam and Miro offer.
- **The file format is version 2 only when it has to be.** A freeform without the new elements or a pattern is still written as version 1, which older versions of the app open. They refuse a version 2 file instead of dropping what they don't know.
- **A section holds what is wholly inside its frame;** nothing is stored about membership. Moving, copying and cutting it take its contents, deleting it doesn't. Text can be typed anywhere in it.
- **A progress bar counts** the checkboxes and switches of the smallest section around it, or of the page, unless it is set by hand.
- **A timer's countdown isn't saved,** only its length: it belongs to the running app and goes on when another file is open.
- **A background is a colour and an optional pattern** (`lines`, `grid`, `dots`, `chalk`), drawn with CSS in the page's own text colour. Presets are ready-made pairs of both, so any colour can have any pattern.
- **A note converted to a freeform keeps its spacing:** a blank line in the note is a blank row, a paragraph's lines are in one cell as close as in a note, and code, callouts and diagrams get the rows they take when drawn (`drawnRows`; a diagram is drawn once to measure it). Several lines in one cell are therefore 21px apart everywhere on a freeform, no longer 32px.
- **Convert is a button in the header** of notes, grids, canvases and freeforms, and in a freeform's right-click menu, besides the file's own menu. A note's right-click menu keeps the layout the human gave it.

## 2026-12-24 — Dragging tables, and Backspace on a freeform (T-360)

- **A table is dragged by any of its cells,** not only by the bar above it. A press without a drag still picks the cell. Text under the table stays where it is.
- **An element's settings open without taking the keyboard,** so Backspace right after adding or pressing an element deletes it. Typing goes to its label, as before. Enter or F2 opens the settings with the label selected.
- **In a table, Backspace empties the cell.** With nothing in the cell it selects the whole table, and the next press deletes that; an empty table goes at once. Holding the key down never goes on to the next thing.
- **A date field keeps Backspace,** which clears the part of the date being typed. Everywhere else on an element it deletes the element.

## 2026-12-24 — Updates are noticed while the app is open (T-362)

- **The app looks for updates every 15 minutes and when its window gets the focus** (at most once a minute), not only when it starts. A window left open never saw a new version before.
- **It only shows the banner.** Installing closes the app, so mid-work that stays the user's click; automatic install still happens only at launch.
- **"Later" holds for that version** until the next start. A newer one is offered again.
- **One setting covers both checks,** "Check for updates when AXISNotes starts and while it is open". Problems such as a network folder that is away stay quiet.

## 2026-12-24 — Versions before Claude's changes, and safer saves (T-361)

- **The connector keeps a version before it changes a note or canvas,** in the same `.axisnotes/history` as the app. Text that Claude didn't write is always kept. Claude's own text is kept at most every 5 minutes, or a drawing made in many small steps would push out the user's versions (100 are kept).
- **A save is on the disk before it replaces the old file** (`sync_all`, 1 to 2 ms here), so a power cut leaves the old text or the new, never an empty file. A drive that can't flush is still saved to; any other error is a failed save.
- **Every write has a temporary file of its own.** The app and the connector are separate processes and used to share one name per note.

## 2026-12-24 — Vault backups (T-363)

- **A backup is an ordinary zip of the whole vault,** hidden files included, in a folder the user chooses. Settings, themes and version history come back with it. Only the search index, the search-by-meaning index and unfinished temporary files are left out: the app makes them again. Any zip program can open a backup without AXISNotes.
- **Off until a folder is chosen.** Choosing one turns automatic backups on: every 4 hours, day (default) or week, while the app is open. The settings are for one vault on one computer (`backups.json` in the app's settings folder), because the folder means nothing on another computer.
- **A backup counts only after it was read back.** It is written under a temporary name, flushed, every file is compared with its checksum, and then it gets its name.
- **Nothing fails quietly.** Unreadable files are left out and named. A failed attempt is shown in Settings and tried again every 15 minutes; a banner comes up once the last good backup is two days overdue, or when there is none. A USB drive that is away for a day is no reason for one.
- **No new file when nothing changed** since the last complete backup.
- **What is kept:** everything from today and yesterday, the newest of each of the last 14 days that have one (7, 30 and 90 can be chosen), one a month for 6 months, and always the last complete one. Days without a backup don't count, so a long break deletes nothing.
- **Only this vault's backups are ever deleted.** The zip's comment holds a mark made from the vault's folder and the computer; files without it are never touched, whatever they are called.
- **Restoring always makes a new folder,** so it can't overwrite notes. It works from the welcome screen too, for a new computer. Names that lead outside that folder, or that Windows would store somewhere else, are refused.
- **Not encrypted.** The settings page says so. A password that is lost would take the notes with it; this can be added later as a choice.
- **The schedule is a thread in the backend,** not a timer in the window, and it sleeps while no backup is set up. No new dependency: `zip`, `ring`, `fs2` and `chrono` were already there.
