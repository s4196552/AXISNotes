import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { noteFailure, noteTestFailure, reportFailures, startFailureLog } from "./helpers/ci-report";
import { fitLinuxDriver } from "./helpers/linux-driver";

// End-to-end tests drive the real AXISNotes desktop build through tauri-driver (WebDriver),
// against a throwaway vault on disk. Runs on Windows and Linux (tauri-driver has no macOS support).
//
// Prereqs: `cargo install tauri-driver`, a native driver matching the system WebView
// (Windows: msedgedriver for WebView2 — set AXIS_MSEDGEDRIVER or place it in
// ~/.axis-e2e/msedgedriver-<version>/), and `pnpm tauri build --debug --no-bundle`.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.platform === "win32" ? "axisnotes.exe" : "axisnotes";
// A release candidate can run the same regressions before it is published.
const application =
  process.env.AXIS_E2E_APP || path.join(root, "src-tauri", "target", "debug", exe);
// Specs that look the app's window up by its executable (logos) read the path from here.
process.env.AXIS_E2E_APP = application;
/** The web clipper's port in E2E runs (specs read it from AXIS_CLIPPER_PORT). */
const CLIPPER_PORT = 38499;

function findNativeDriver(): string | undefined {
  if (process.env.AXIS_MSEDGEDRIVER) return process.env.AXIS_MSEDGEDRIVER;
  if (process.platform !== "win32") return undefined; // Linux: WebKitWebDriver on PATH
  const base = path.join(os.homedir(), ".axis-e2e");
  const dirs = fs.existsSync(base)
    ? fs
        .readdirSync(base)
        .filter((d) => d.startsWith("msedgedriver-"))
        .sort()
    : [];
  const latest = dirs.at(-1);
  return latest ? path.join(base, latest, "msedgedriver.exe") : undefined;
}

function write(dir: string, rel: string, text: string) {
  const file = path.join(dir, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** A folder link: a junction on Windows (no admin rights needed), a symlink elsewhere. */
function linkDir(target: string, link: string) {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

/** A 1×1 PNG. */
const DOT_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** One second of silence as an 8 kHz, 8-bit mono WAV file. */
function silentWav(): Buffer {
  const rate = 8000;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + rate, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); // fmt chunk size
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28); // bytes per second
  head.writeUInt16LE(1, 32); // block align
  head.writeUInt16LE(8, 34); // bits per sample
  head.write("data", 36);
  head.writeUInt32LE(rate, 40);
  return Buffer.concat([head, Buffer.alloc(rate, 128)]);
}

/** Seeds per spec file (chosen by name); every spec gets a fresh vault. */
const SEEDS: Record<string, (dir: string) => void> = {
  media(dir) {
    write(
      dir,
      "Media.md",
      "# Media\n\nIntro\n\n![[tone.wav]]\n\n![[dot.png|40]]\n\n![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\n\nEnd\n",
    );
    fs.mkdirSync(path.join(dir, "Sounds"));
    fs.writeFileSync(path.join(dir, "Sounds", "tone.wav"), silentWav());
    fs.writeFileSync(path.join(dir, "dot.png"), DOT_PNG);
    write(dir, "Paste here.md", "# Paste here\n\nScreenshot:");
  },
  freeform(dir) {
    write(dir, "Note.md", "# Note\n\nSome text to zoom.\n");
    write(
      dir,
      "Plan.axboard",
      JSON.stringify({
        type: "axboard",
        version: 1,
        cells: {
          "1,0": "# Plan",
          "1,2": "- [ ] Read",
          "1,4": "a long line of text over many cells",
        },
        items: [],
      }),
    );
  },
  convert(dir) {
    write(
      dir,
      "School/Cells.md",
      "# Cells\n\nEvery living thing is made of **cells**.\n\n- Plant\n  - Has a wall\n- [x] Animal\n\n| Part | Job |\n| --- | --- |\n| Wall | Protects |\n\n![[dot.png|40]]\n",
    );
    fs.writeFileSync(path.join(dir, "dot.png"), DOT_PNG);
    write(
      dir,
      "Private/Sketch.axcanvas",
      JSON.stringify({
        type: "excalidraw",
        version: 2,
        source: "axis",
        elements: [
          { id: "i1", type: "image", x: 0, y: 0, width: 64, height: 64, fileId: "f1" },
          { id: "t1", type: "text", x: 0, y: 128, width: 90, height: 25, text: "• Buy milk" },
        ],
        appState: {},
        files: {
          f1: {
            id: "f1",
            mimeType: "image/png",
            dataURL: `data:image/png;base64,${DOT_PNG.toString("base64")}`,
            created: 1,
          },
        },
      }),
    );
    write(
      dir,
      ".axisnotes/config.json",
      JSON.stringify({ ai: { folders: { Private: "never" }, models: {} } }),
    );
  },
  dashboard(dir) {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((n) => String(n).padStart(2, "0"))
      .join("-");
    write(dir, "Welcome.md", "# Welcome\n\nHello from disk\n");
    write(dir, "School/Biology.md", `# Biology\n\n- [ ] Read [[Welcome]] **now** 📅 ${today}\n`);
    process.env.AXIS_E2E_TODAY = today;
  },
  vault(dir) {
    write(dir, "Welcome.md", "# Welcome\n\nHello from disk\n");
    write(dir, "School/Biology.md", "# Biology\n\n- [ ] read ch. 1\n");
    // Real folders are messy: a link back up the tree and one to a deleted folder must
    // not stop the vault from opening.
    linkDir(dir, path.join(dir, "School", "Back to top"));
    fs.mkdirSync(path.join(dir, "gone"));
    linkDir(path.join(dir, "gone"), path.join(dir, "Broken link"));
    fs.rmdirSync(path.join(dir, "gone"));
  },
  knowledge(dir) {
    write(
      dir,
      "Project Alpha.md",
      "---\nstatus: draft\naliases: [PA]\n---\n# Project Alpha\n\nGoals below.\n\n## Goals\n\nShip it. #work/alpha\n",
    );
    write(
      dir,
      "Meeting.md",
      "# Meeting\n\nDiscussed [[Project Alpha#Goals]] and [[Budget]].\nproject alpha is late.\n#work/beta\n",
    );
    write(
      dir,
      "Research/Cells.md",
      "# Cells\n\nThe mitochondria is the powerhouse of the cell. #biology\n",
    );
  },
  blocks(dir) {
    write(dir, "Groceries.md", "# Groceries\n\n- eggs\n- milk ^m1\n  - oat\n- bread\n");
    write(dir, "Plan.md", "# Plan\n\nThis week:\n\n![[Groceries#^m1]]\n\nMore text.\n");
    write(dir, "Outline.md", "- a\n- b\n  - b1\n- c\n");
  },
  structured(dir) {
    write(
      dir,
      "Budget.axgrid",
      JSON.stringify(
        {
          version: 1,
          rows: 20,
          cols: 6,
          cells: {
            A1: "Item",
            B1: "Cost",
            A2: "Pens",
            B2: "3",
            A3: "Paper",
            B3: "4.5",
            B4: "=SUM(B2:B3)",
          },
          widths: { A: 120 },
          formats: { A1: { bold: true }, B1: { bold: true } },
        },
        null,
        2,
      ) + "\n",
    );
    write(
      dir,
      "Board.axcanvas",
      JSON.stringify(
        {
          type: "excalidraw",
          version: 2,
          source: "axis",
          elements: [],
          appState: { gridModeEnabled: false },
          files: {},
        },
        null,
        2,
      ) + "\n",
    );
    write(dir, "Bio.md", "# Cells\n\nThe mitochondria is the powerhouse.\n");
    write(dir, "Todo.md", "# Todo\n\n- [ ] Water plants 📅 2026-01-02 ⏫\n- [ ] Someday\n");
    write(
      dir,
      "Trip.md",
      "---\nflights: 420\nnights: 3\nrate: 95\ntotal: =flights + nights * rate\n---\n# Trip\n",
    );
  },
  ai(dir) {
    write(dir, "School/Bio.md", "# Bio\n\nMitochondria make ATP.\n");
    write(dir, "Medical/scan.md", "# Scan\n\nPrivate results.\n");
    write(dir, ".axisnotes/config.json", JSON.stringify({ ai: { folders: { Medical: "never" } } }));
  },
  phase5(dir) {
    write(dir, "School/Bio.md", "# Bio\n\nThe mitochondria is teh powerhouse of the cell.\n");
    write(dir, "Essay.md", "# Essay\n\nI has went to the libary yesterday.\n");
    write(dir, "Pad.md", "# Pad\n\nWritten by hand:\n");
    write(dir, "Plan.md", "# Trip\n\n## Before\n- Book flights\n- Pack\n\n## During\n- Museum\n");
    write(dir, "Private/Diary.md", "# Diary\n\nSecret.\n");
    write(dir, ".axisnotes/config.json", JSON.stringify({ ai: { folders: { Private: "never" } } }));
    write(
      dir,
      "Board.axcanvas",
      JSON.stringify({
        type: "excalidraw",
        version: 2,
        source: "axis",
        elements: [],
        appState: { gridModeEnabled: false },
        files: {},
      }) + "\n",
    );
  },
  "canvas-chat"(dir) {
    const empty =
      JSON.stringify({
        type: "excalidraw",
        version: 2,
        source: "axis",
        elements: [],
        appState: { gridModeEnabled: false },
        files: {},
      }) + "\n";
    write(dir, "Boards/Mitosis.axcanvas", empty);
    write(dir, "Private/Secret.axcanvas", empty);
    write(dir, ".axisnotes/config.json", JSON.stringify({ ai: { folders: { Private: "never" } } }));
  },
  phase6(dir) {
    const png = fs.readFileSync(path.join(root, "src-tauri", "icons", "32x32.png"));
    write(dir, "Notes/Photo.md", "# Photo\n\nOur logo:\n\n![[logo.png]]\n");
    fs.writeFileSync(path.join(dir, "Notes", "logo.png"), png);
    // An Obsidian vault next to the AXISNotes vault, to import from.
    const obsidian = `${dir}-obsidian`;
    write(obsidian, ".obsidian/app.json", JSON.stringify({ attachmentFolderPath: "img" }));
    write(
      obsidian,
      "Ideas.md",
      "# Ideas\n\nThis is ==important==. %%hidden note%%\n\n> [!warning] Careful\n> Mind the gap.\n\nSee [[Plans]].\n",
    );
    write(obsidian, "Plans.md", "# Plans\n\n- [ ] Import my vault\n");
    fs.mkdirSync(path.join(obsidian, "img"), { recursive: true });
    fs.writeFileSync(path.join(obsidian, "img", "pic.png"), png);
    write(
      obsidian,
      "Board.canvas",
      JSON.stringify({
        nodes: [
          { id: "a", type: "text", text: "Big idea", x: 0, y: 0, width: 200, height: 80 },
          { id: "b", type: "file", file: "Plans.md", x: 300, y: 0, width: 240, height: 120 },
        ],
        edges: [{ id: "e", fromNode: "a", toNode: "b" }],
      }),
    );
    process.env.AXIS_E2E_OBSIDIAN = obsidian;
  },
  covers(dir) {
    const fixtures = path.join(root, "e2e", "fixtures");
    write(
      dir,
      "Trips/Coast.md",
      '---\nbanner: "[[Trips/attachments/coast.jpg]]"\nbanner_y: 0.2\n---\n# Coast\n\nWaves.\n',
    );
    fs.mkdirSync(path.join(dir, "Trips", "attachments"), { recursive: true });
    fs.copyFileSync(
      path.join(fixtures, "coast.jpg"),
      path.join(dir, "Trips", "attachments", "coast.jpg"),
    );
    write(dir, "Plans.md", "# Plans\n\nNothing yet.\n");
    fs.copyFileSync(path.join(fixtures, "sunset.png"), path.join(dir, "sunset.png"));
    // Pictures outside the vault, to upload from.
    const pictures = `${dir}-pictures`;
    fs.mkdirSync(pictures);
    fs.copyFileSync(path.join(fixtures, "sunset.png"), path.join(pictures, "Holiday photo.png"));
    fs.copyFileSync(path.join(fixtures, "coast.jpg"), path.join(pictures, "coast.jpg"));
    fs.writeFileSync(path.join(pictures, "notes.txt"), "not an image");
    process.env.AXIS_E2E_PICTURES = pictures;
  },
  packs(dir) {
    const fixtures = path.join(root, "e2e", "fixtures");
    write(dir, "Plans.md", "# Plans\n\nNothing yet.\n");
    // Downloads outside the vault: a folder of line icons (with PNG copies that the SVGs
    // win over) and a zip of photos.
    const downloads = `${dir}-downloads`;
    const line = (body: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${body}</svg>`;
    write(
      downloads,
      "Line Icons/svg/star.svg",
      line('<path d="M12 2l3 7h7l-6 5 2 8-6-5-6 5 2-8-6-5h7z"/>'),
    );
    write(
      downloads,
      "Line Icons/svg/moon.svg",
      line('<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>'),
    );
    fs.mkdirSync(path.join(downloads, "Line Icons", "png", "16"), { recursive: true });
    fs.copyFileSync(
      path.join(fixtures, "sunset.png"),
      path.join(downloads, "Line Icons", "png", "16", "star.png"),
    );
    fs.copyFileSync(
      path.join(fixtures, "Trip photos.zip"),
      path.join(downloads, "Trip photos.zip"),
    );
    write(downloads, "notes.txt", "not a pack");
    process.env.AXIS_E2E_DOWNLOADS = downloads;
  },
  perf(dir) {
    const words = [
      "cell",
      "energy",
      "project",
      "alpha",
      "history",
      "matrix",
      "river",
      "poem",
      "budget",
      "plan",
    ];
    for (let i = 0; i < 5000; i++) {
      const w1 = words[i % words.length];
      const w2 = words[(i * 7) % words.length];
      write(
        dir,
        `Folder ${i % 50}/Note ${i}.md`,
        `---\nstatus: ${i % 3 ? "draft" : "done"}\n---\n# Note ${i}\n\nAbout ${w1} and ${w2}. See [[Note ${(i + 1) % 5000}]] #area/${w1}\n\n` +
          "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(20),
      );
    }
  },
};

function createVault(specFile: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "axis-e2e-"));
  const kind = Object.keys(SEEDS).find((k) => path.basename(specFile).startsWith(k)) ?? "vault";
  SEEDS[kind]!(dir);
  return dir;
}

let driver: ChildProcess | undefined;

export const config: WebdriverIO.Config = {
  runner: "local",
  specs: ["./specs/**/*.e2e.ts"],
  maxInstances: 1,
  // On GitHub a spec that fails gets a second try with a fresh vault, so one slip in timing
  // doesn't fail the run. The first failure still shows, as a warning (ci-report.ts).
  specFileRetries: process.env.GITHUB_ACTIONS ? 1 : 0,
  hostname: "127.0.0.1",
  port: 4444,
  capabilities: [
    {
      // tauri-driver launches the app; no browser is involved.
      "tauri:options": { application },
    } as WebdriverIO.Capabilities,
  ],
  logLevel: "warn",
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { ui: "bdd", timeout: 60_000 },
  waitforTimeout: 8_000,

  onPrepare() {
    if (!fs.existsSync(application)) {
      throw new Error(`Build the app first: pnpm tauri build --debug --no-bundle (${application})`);
    }
    startFailureLog();
  },

  onWorkerEnd(_cid, exitCode, specs) {
    if (exitCode) noteFailure(`${specs.map((s) => path.basename(s)).join()} failed`, "");
  },

  onComplete(exitCode) {
    reportFailures(exitCode === 0);
  },

  beforeSession(_config, _caps, specs) {
    const vault = createVault(specs[0] ?? "");
    // Read by the spec (same worker) and by the app launched through tauri-driver.
    process.env.AXIS_E2E_VAULT = vault;
    process.env.AXIS_OPEN_VAULT = vault;
    // AI settings, model registry and request log go to a throwaway folder, and keys stay
    // in memory, so tests never touch the user's settings or keychain.
    process.env.AXIS_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "axis-e2e-config-"));
    process.env.AXIS_AI_MEMORY_KEYS = "1";
    // Its own port, so a running copy of AXISNotes on the default port doesn't get in the way.
    process.env.AXIS_CLIPPER_PORT = String(CLIPPER_PORT);
    const native = findNativeDriver();
    const args = native ? ["--native-driver", native] : [];
    const bin = path.join(os.homedir(), ".cargo", "bin", "tauri-driver");
    driver = spawn(fs.existsSync(bin + ".exe") || fs.existsSync(bin) ? bin : "tauri-driver", args, {
      stdio: [null, process.stdout, process.stderr],
      env: process.env,
    });
  },

  before() {
    fitLinuxDriver();
  },

  async afterTest(test, _context, { error, passed }) {
    if (!passed) await noteTestFailure(`${test.parent} › ${test.title}`, error);
  },

  async afterHook(test, _context, { error, passed }) {
    if (!passed) await noteTestFailure(`${test.parent} › ${test.title}`, error);
  },

  afterSession() {
    driver?.kill();
    const config = process.env.AXIS_CONFIG_DIR;
    if (config?.includes("axis-e2e-config-")) {
      setTimeout(() => fs.rmSync(config, { recursive: true, force: true, maxRetries: 5 }), 500);
    }
    for (const dir of [
      process.env.AXIS_E2E_VAULT,
      process.env.AXIS_E2E_OBSIDIAN,
      process.env.AXIS_E2E_PICTURES,
    ]) {
      if (dir?.includes("axis-e2e-")) {
        // The app may still hold files open for a moment after the session ends.
        setTimeout(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }), 500);
      }
    }
    delete process.env.AXIS_E2E_OBSIDIAN;
    delete process.env.AXIS_E2E_PICTURES;
  },
};
