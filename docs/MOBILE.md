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
  the phone through a folder the user already syncs. The vault is the app's own folder (shown
  in the iOS Files app) or, since M3, a folder picked in Settings (Android's system picker for
  Syncthing, OneDrive or Google Drive folders; an iOS Files-app folder kept with a bookmark).
- Grid (`.axgrid`), canvas (`.axcanvas`), Bases, PDF and handwriting editing. The phone lists
  these files and says they open on the desktop.
- AI streaming and images. Since M5a the phone uses providers with the user's own keys under the
  vault's AI rules (keys stay in the OS key store and never reach JavaScript); since M5b it can
  also use the phone's own model (Gemini Nano on Android, Apple's on-device model on iOS 26+).

## Stack

| Concern         | Choice                                      | Why                                                                                                 |
| --------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| App framework   | Expo (managed) + React Native, TypeScript   | Standard RN toolchain, EAS builds for iOS/Android, web preview                                      |
| Navigation      | Expo Router (tabs + stack)                  | Native back gestures, Android back button and `axisnotes://` deep links for free                    |
| Files           | `expo-file-system` (`File`/`Directory` API) | App documents folder, or a picked folder (Android SAF, iOS bookmark)                                |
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
    │   ├── _layout.tsx       # opens the vault where it lives, share handling, widget refresh
    │   ├── (tabs)/           # Files, Search, Tasks, Tags, Cards
    │   ├── folder.tsx, note.tsx, tag.tsx, settings.tsx
    │   ├── grid.tsx, canvas.tsx, review.tsx  # viewers and a flashcard session
    │   ├── share.tsx, capture.tsx, today.tsx  # share sheet; widget links
    │   └── +native-intent.tsx  # iOS share-extension links
    ├── widget/               # Android home-screen widget (react-native-android-widget)
    ├── core/                 # pure TypeScript, unit tested (Vitest)
    │   ├── fs.ts             # VaultFs interface, walk, trash
    │   ├── memoryFs.ts       # in-memory VaultFs (tests, web preview)
    │   ├── vaultIndex.ts     # titles, link resolution, backlinks, tags, tasks
    │   ├── vault.ts          # create/rename (rewrites links)/trash, save with conflict copy, daily note, capture, tick task
    │   ├── editing.ts        # toolbar edits, [[ suggestions, templates (pure functions)
    │   ├── search.ts         # words, "phrases", tag:, path:, file:, -exclude
    │   ├── markdownBlocks.ts # marked + wikilink/tag/highlight extensions
    │   ├── vaultConfig.ts    # reads .axisnotes/config.json (never writes it)
    │   ├── phoneExtras.ts    # widget summary, shared-text note rules
    │   ├── gridView.ts       # grid layout, visible cells, cell looks (desktop formula engine)
    │   ├── canvasView.ts     # Excalidraw scene → SVG shapes, dark colours, card taps
    │   ├── review.ts         # flashcards: decks, sessions, grading into .axisnotes/review
    │   ├── ai/               # AI: vault rules, provider formats, the gate, sending, settings
    │   └── paths.ts, welcome.ts
    ├── platform/
    │   ├── vaultFs.ts        # phones: app folder or picked folder; choice in axisnotes-phone.json
    │   ├── safFs.ts          # Android picked folder (content:// lookups, rename = copy + delete)
    │   ├── vaultFs.web.ts    # web preview: localStorage (webFs.ts)
    │   ├── aiTransport.ts    # AI requests through modules/axis-ai (keyless fetch without it)
    │   └── aiStore.ts        # AI settings and request log, in the app's documents
    └── ui/                   # FolderView, NoteScreen, ListScreens, Markdown, dialogs, theme,
                              # SettingsScreen, CaptureScreen, GridScreen, CanvasScreen,
                              # ReviewScreens, AiSettingsScreens, AiRunScreen
modules/vault-bookmark/       # local Expo module (iOS): security-scoped folder bookmarks
modules/axis-ai/              # local Expo module: AI keys in the OS key store; keyed requests
modules/axis-ondevice/        # local Expo module: the phone's own model (Gemini Nano via AICore;
                              # Apple Foundation Models, untested), loaded per request
```

Deletes go to `<vault>/.trash/` like Obsidian's "move to Obsidian trash"; the phone never
hard-deletes notes.

Writes: autosave 600 ms after the last keystroke and when leaving the note. Before writing,
the note is re-read; if it changed on disk since it was opened (another device synced it), the
phone keeps both: it writes `Note (conflict YYYY-MM-DD).md` and shows a banner, matching the
desktop's conflict rule.

## Phases

| Phase | Scope                                                                                                                                                                                                                                                | Status   |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| M1    | Vault (app folder), file browser, Markdown read/edit with autosave and conflict copy, wikilinks + backlinks, tags, search, tasks, daily note, quick capture, light/dark                                                                              | T-328    |
| M2    | Editor toolbar (heading, bold, italic, lists, task, link, tag, indent, template), `[[` note suggestions with "New note", rename rewrites links (desktop rules) and canvas cards, templates (insert, new note from template, `{{prompt:}}` questions) | T-332    |
| M3    | Open an outside folder (Android system picker with kept permission; iOS security-scoped bookmark), share-sheet capture (text and links), Android home-screen widget for today's note. iOS widget deferred (WidgetKit extension)                      | T-344    |
| M4    | Read-only grid and canvas viewers; flashcard review sharing `.axisnotes/review`                                                                                                                                                                      | T-346    |
| M5a   | AI with your own keys (native key store module), the vault's AI rules (folders, allowed models, note marks), Ask about a note and Fix spelling                                                                                                       | T-347    |
| M5b   | On-device models where the platform allows: "On this phone" provider (Android AICore / Gemini Nano through ML Kit's Prompt API; Apple Foundation Models, untested), `ondevice/<model>` in allowlists                                                 | T-348    |
| S6    | AXIS selective sync (with Deck/Calendar), conflict recovery — separate approved phase                                                                                                                                                                | deferred |

## Running it

```
cd mobile
npm install
npm test          # core unit tests
npm run typecheck
npx expo start    # press w for the web preview
```

Since M3 the app needs a **development build** (Expo Go can't load its native parts: folder
picking, share sheet, widget). Android on Windows:

```
npx expo prebuild -p android      # generates android/ (not committed)
cd android && gradlew assembleDebug -PreactNativeArchitectures=x86_64
adb install -r app/build/outputs/apk/debug/app-debug.apk
npx expo start --dev-client       # then open the app; it loads JS from Metro
```

Windows' 260-character path limit breaks the native (CMake/ninja) step when the project sits in
a deep folder such as a worktree. Build from a short path (T-344 copied `mobile/` to `C:\axm`)
and set `cmake.dir` in `android/local.properties` to an SDK CMake ≥ 3.31 (ninja 1.12 handles
long paths when Windows long paths are enabled). Gradle needs `ANDROID_HOME` (or `sdk.dir` in
`local.properties`) and `JAVA_HOME` set, for example to Android Studio's `jbr`. Only native
changes (a new native package) need a rebuild; JavaScript comes from Metro in the checkout.
Don't start Metro with `CI=1`: that turns off its file watching, so edits never reach the app.
iOS builds need a Mac or EAS.

M1 and M2 were checked in the web preview (Expo web, phone-sized viewport). M3 was checked on
an Android 16 emulator (development build): app folder and picked folder (create, edit, shorter
saves, rename with link rewriting, folder rename, trash, restart, missing-folder recovery),
sharing text in, and placing and tapping the widget. M4 was checked in the web preview and on
the same emulator: grids (formats, merges, formulas, sheet tabs, tapping cells), canvases
(shapes, arrows, text, freehand, note cards opening their notes, panning, dark mode; pinch
zoom is unit-tested, since the emulator can't be sent a two-finger gesture from here),
links to both from a note, and a flashcard session saving to `.axisnotes/review/cards.json`.
M5b's Android emulator image (Android 16, Google Play) has no AICore, so only the "not
available" path was checked there: the "On this phone" provider explains why, and a "local
models only" note is refused with that reason. Gemini Nano itself needs a supported phone
(Pixel 9 or later, Galaxy S25 or later and others, locked bootloader) and has not been run.
The iPhone code (bookmark module, share extension, Apple Foundation Models) has not been built
or run yet.

Store builds use EAS (`eas build -p android|ios`) and need the human's Expo/Apple/Google
accounts; nothing in this repository signs or publishes a mobile build.
