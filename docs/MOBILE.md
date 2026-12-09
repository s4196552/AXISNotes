# AXISNotes Mobile (React Native)

Status: first slice built in T-328 (2026-12-09). This document is the plan for the iOS/Android
client of AXISNotes and records what the first slice does and does not do yet.

## Goals

- A real phone client for the same vault format as the desktop app: plain Markdown files,
  `[[wikilinks]]`, `#tags`, YAML frontmatter, `.axisnotes/config.json`. Nothing is locked in a
  database; anything cached is rebuildable from the files.
- Useful offline, with no AXIS account and with AI turned off (suite rule).
- Share parsing rules with the desktop so a task, tag or link means the same on both.

## Non-goals for now

- AXIS sync, accounts, collaboration (deferred with suite phase S6). Until then a vault reaches
  the phone through a folder the user already syncs. In M1 the vault is the app's own folder
  (shown in the iOS Files app); picking an outside folder (Android's system picker for
  Syncthing, OneDrive or Google Drive folders; an iOS folder bookmark) is M3.
- Grid (`.axgrid`), canvas (`.axcanvas`), Bases, PDF and handwriting editing. The phone lists
  these files and says they open on the desktop.
- AI on the phone. When it comes it must follow the suite AI-access rules (exact provider and
  model per source, keys in the OS keychain through a native module, never in JS storage).

## Stack

| Concern         | Choice                                      | Why                                                                                                 |
| --------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| App framework   | Expo (managed) + React Native, TypeScript   | Standard RN toolchain, EAS builds for iOS/Android, web preview                                      |
| Navigation      | Expo Router (tabs + stack)                  | Native back gestures, Android back button and `axisnotes://` deep links for free                    |
| Files           | `expo-file-system` (`File`/`Directory` API) | App documents folder on both platforms; outside folders in M3                                       |
| Markdown view   | `marked` lexer → native components          | Same parser as desktop export; wikilinks/tags added as inline extensions                            |
| Frontmatter     | `yaml` via shared `src/lib/markdown.ts`     | Same frontmatter rules as desktop                                                                   |
| Tests           | Vitest on the pure core (`mobile/src/core`) | Node-only, fast; the UI is checked in the web preview                                               |
| Package manager | npm inside `mobile/`                        | Metro and Expo autolinking expect a flat `node_modules`; keeps the desktop pnpm workspace untouched |

Shared code: `mobile/metro.config.js` maps `@axis/*` to the desktop's `src/*`. The phone uses
only pure modules: `lib/tasks`, `lib/markdown`, `lib/dates`, `lib/capture` and
`features/templates/templates`. Those must stay free of DOM, Tauri and store imports; the
phone's tests and typecheck import them, so a change that breaks the phone fails there.

## Architecture

```
mobile/
├── app.json, metro.config.js, vitest.config.mts
└── src/
    ├── app/                  # Expo Router routes
    │   ├── _layout.tsx       # opens the vault, stack over the tabs
    │   ├── (tabs)/           # Files, Search, Tasks, Tags
    │   └── folder.tsx, note.tsx, tag.tsx
    ├── core/                 # pure TypeScript, unit tested (Vitest)
    │   ├── fs.ts             # VaultFs interface, walk, trash
    │   ├── memoryFs.ts       # in-memory VaultFs (tests, web preview)
    │   ├── vaultIndex.ts     # titles, link resolution, backlinks, tags, tasks
    │   ├── vault.ts          # create/rename (rewrites links)/trash, save with conflict copy, daily note, capture, tick task
    │   ├── editing.ts        # toolbar edits, [[ suggestions, templates (pure functions)
    │   ├── search.ts         # words, "phrases", tag:, path:, file:, -exclude
    │   ├── markdownBlocks.ts # marked + wikilink/tag/highlight extensions
    │   ├── vaultConfig.ts    # reads .axisnotes/config.json (never writes it)
    │   └── paths.ts, welcome.ts
    ├── platform/
    │   ├── vaultFs.ts        # phones: expo-file-system, "AXISNotes Vault" in documents
    │   └── vaultFs.web.ts    # web preview: localStorage (webFs.ts)
    └── ui/                   # FolderView, NoteScreen, ListScreens, Markdown, dialogs, theme
```

Deletes go to `<vault>/.trash/` like Obsidian's "move to Obsidian trash"; the phone never
hard-deletes notes.

Writes: autosave 600 ms after the last keystroke and when leaving the note. Before writing,
the note is re-read; if it changed on disk since it was opened (another device synced it), the
phone keeps both: it writes `Note (conflict YYYY-MM-DD).md` and shows a banner, matching the
desktop's conflict rule.

## Phases

| Phase | Scope                                                                                                                                                                                                                                                | Status       |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| M1    | Vault (app folder), file browser, Markdown read/edit with autosave and conflict copy, wikilinks + backlinks, tags, search, tasks, daily note, quick capture, light/dark                                                                              | T-328        |
| M2    | Editor toolbar (heading, bold, italic, lists, task, link, tag, indent, template), `[[` note suggestions with "New note", rename rewrites links (desktop rules) and canvas cards, templates (insert, new note from template, `{{prompt:}}` questions) | T-332        |
| M3    | Open an outside folder (Android system picker with kept permission; iOS security-scoped bookmark via a config plugin), share-sheet capture into the inbox, home-screen widget for today's note                                                       | todo         |
| M4    | Read-only grid and canvas viewers; flashcard review sharing `.axisnotes/review`                                                                                                                                                                      | todo         |
| M5    | AI through a native keychain module and the suite access rules; on-device models where the platform allows                                                                                                                                           | needs design |
| S6    | AXIS selective sync (with Deck/Calendar), conflict recovery — separate approved phase                                                                                                                                                                | deferred     |

## Running it

```
cd mobile
npm install
npm test          # core unit tests
npm run typecheck
npx expo start    # scan the QR code with Expo Go, or press w for the web preview
```

M1 was checked in the web preview (Expo web, phone-sized viewport). The phone file layer
(`platform/vaultFs.ts`) typechecks against Expo 58's API but has not yet run on a device or
emulator; the first Expo Go session should create, rename, move to trash and reopen notes.

Store builds use EAS (`eas build -p android|ios`) and need the human's Expo/Apple/Google
accounts; nothing in this repository signs or publishes a mobile build.
