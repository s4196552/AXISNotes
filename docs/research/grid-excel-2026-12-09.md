# Grid: Excel features and Excel import — research and plan (2026-12-09)

Human request: give the AXISNotes grid more Excel features (formulas, cell colours, formatting)
and let users bring Excel workbooks into an AXISNotes grid seamlessly.

Status: **plan for approval. Nothing is built.** Task numbers below are proposed (T-331 onward;
renumber if another session has taken them).

## 1. Where the grid is today

| Area                       | Today                                                                                                                                                 | Code                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| File format                | `.axgrid` v1 JSON: `rows`, `cols`, `cells` (raw input), `widths`, `formats` (`bold`, `align` only). Computed values never stored.                     | `src/lib/formula/sheet.ts`               |
| Formulas                   | Own Pratt parser + evaluator, Excel errors, `$` refs, `A1:B2` ranges, formula.js for 399 functions (lazy-loaded). Whole-sheet recalc on every change. | `src/lib/formula/*`                      |
| Structural edits           | Insert/delete rows and columns shift formulas like Excel; deleted refs → `#REF!`.                                                                     | `shiftSheet`                             |
| Clipboard                  | Internal clip keeps formulas and offsets them; outside AXIS it's plain TSV (values only).                                                             | `src/features/grid/model.ts`             |
| UI                         | Hand-rolled grid, **row**-virtualized only. Toolbar: undo/redo, bold, align L/C/R, insert/delete rows/cols. Formula bar, column resize.               | `src/features/grid/Grid.tsx` (788 lines) |
| Import                     | Notion CSV → `.axgrid` (Rust, `src-tauri/src/import/tables.rs`). No Excel import. `.xlsx` files show as "other" files.                                | `src/lib/fileKinds.ts:23`                |
| Other readers of `.axgrid` | Rust search index (`index/parse.rs`), version history (`history.rs`), Notion import writer.                                                           |                                          |

### Gaps that matter for Excel users

**Formulas** (checked against the installed formula.js 4.6):

- Missing functions: `XLOOKUP`, `XMATCH`, `FILTER`, `SEQUENCE`, `LET`, `LAMBDA`, `INDIRECT`, `OFFSET`. Present: `VLOOKUP`, `INDEX/MATCH`, `SUMIFS`, `IFS`, `SWITCH`, `TEXTJOIN`, `SORT`, `UNIQUE`, `TODAY`, `TEXT`, date maths.
- Parser lacks: cross-sheet refs (`Sheet2!A1`, `'My sheet'!A1:B4`), whole-column/row ranges (`A:A`, `3:3`), defined names, table refs (`Table1[Amount]`).
- No dynamic arrays: an array result shows only its top-left value (`scalar()`), so `SORT`/`UNIQUE` don't spill.
- Dates come out as ISO text, not Excel serial numbers, so date maths and date formats can't round-trip.
- Whole-sheet recalc and row-only virtualization will be slow on real workbooks (10k–100k cells, wide sheets).
- Editing UX: no function autocomplete or argument hints, no click/drag-to-insert references while typing, no coloured reference highlighting, no fill handle, no AutoSum.

**Formatting**: only bold and alignment. Missing: italic, underline, strikethrough, font colour, fill colour, font size, borders, wrap, vertical alignment, **number formats** (currency, %, dates, decimals, custom codes), merged cells, row heights, freeze panes, hidden rows/columns, conditional formatting, data validation (dropdowns), cell notes, hyperlinks.

**Data-loss risk to fix first**: `formatSelection` deletes a cell's format when it has neither `bold` nor `align`, and `parseSheet` drops unknown top-level keys. Any new key would be silently erased by the current code, and by an older AXISNotes on a second device that opens and autosaves a newer file.

## 2. Library research

| Option                                                | License                    | Reads styles?                                                                                                 | Fit                                                                                                                                | Verdict                                |
| ----------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **umya-spreadsheet** (Rust, 3.x)                      | MIT                        | Yes: fonts, fills, borders, number formats, merges, rows/cols; also writes xlsx; optional wasm (`js` feature) | Fits the existing Rust import pipeline and file IO; no webview bundle cost; wasm path for the future web client                    | **Recommended for xlsx import/export** |
| ExcelJS (JS)                                          | MIT                        | Yes                                                                                                           | Upstream 4.4.0 rated inactive (641 open issues, no commits in 6 months, per Snyk); ~1 MB to lazy-load                              | Fallback only                          |
| SheetJS CE (`xlsx`)                                   | Apache-2.0                 | Styles are mostly a Pro feature                                                                               | The npm package is unmaintained and stuck on versions with a High ReDoS CVE (CVE-2024-22363); fixed builds only from SheetJS's CDN | Rejected                               |
| calamine (Rust)                                       | MIT                        | Values and formulas; styles only through the `calamine-styles` fork                                           | Good for `.xls` / `.xlsb` / `.ods` **values**                                                                                      | Optional, later                        |
| rust_xlsxwriter                                       | MIT / Apache-2.0           | Write only                                                                                                    | Good xlsx export if umya's writer disappoints                                                                                      | Alternative for export                 |
| IronCalc (Rust + wasm engine with xlsx reader/writer) | MIT or Apache-2.0          | Yes                                                                                                           | Would replace our engine wholesale; still self-described work in progress                                                          | Watch; not now                         |
| HyperFormula                                          | GPLv3 / commercial         | —                                                                                                             | Already ruled out (2026-09-26 decision)                                                                                            | Rejected                               |
| **numfmt** (JS, Excel number-format renderer)         | MIT (verify at task start) | n/a                                                                                                           | Renders Excel format codes (`#,##0.00`, `dd/mm/yyyy`, `[Red]`) in the grid                                                         | **Recommended for number formats**     |

Excel's clipboard also puts **HTML with inline styles** next to the plain text, so a paste from Excel can keep bold, colours and number formats (values only: formulas aren't in the HTML).

## 3. Decisions for the human

1. **Import in Rust with umya-spreadsheet** (recommended) or in the webview with ExcelJS. Rust keeps parsing off the UI thread, matches the Notion importer and adds no bundle weight.
2. **Multi-sheet workbooks: one `.axgrid` with sheet tabs** (recommended, so cross-sheet formulas keep working) or one `.axgrid` per sheet in a folder (simpler, but `Sheet2!A1` formulas break).
3. **Unsupported formulas on import**: keep the formula and show Excel's last result with a "calculated by Excel" marker until edited (recommended; stores a cached value only for these cells), or show `#NAME?`.
4. **The original `.xlsx` is never changed** (per the suite rules). Import writes `Name.axgrid` beside it. Confirm whether opening an `.xlsx` in the app should show a read-only preview with a **Convert to grid** button (recommended).
5. Is **export back to `.xlsx`** wanted in this round, or later? (Planned as the last task.)

## 4. File format: `.axgrid` v2

Backward compatible: v1 files open unchanged; v2 is written only once a v2-only feature is used.

```jsonc
{
  "version": 2,
  "sheets": [
    {
      "name": "Budget",
      "rows": 200,
      "cols": 12,
      "cells": { "A1": "Item", "C5": "=SUM(C2:C4)", "D2": "45992" },
      "styles": {
        "s1": {
          "bold": true,
          "fill": "#FFF2CC",
          "color": "#7F6000",
          "numFmt": "#,##0.00",
          "border": { "b": "thin #999" },
        },
      },
      "formats": { "A1": "s1", "C5": "s1" }, // style id per cell (v1 inline objects still accepted)
      "colStyles": { "C": "s1" },
      "rowStyles": {}, // whole-column/row styles, no per-cell explosion
      "widths": { "A": 160 },
      "heights": { "1": 28 },
      "merges": ["A1:C1"],
      "freeze": { "rows": 1, "cols": 0 },
      "hidden": { "cols": [], "rows": [] },
      "conditional": [],
      "validation": [],
      "notes": {},
      "links": {},
      "cached": { "F9": { "v": 1234, "why": "XLOOKUP not supported" } }, // decision 3
    },
  ],
  "names": { "TaxRate": "Budget!$B$1" },
}
```

- Styles are a per-sheet table referenced by id: compact for big imports, diff-friendly.
- Dates stay Excel serial numbers with a date `numFmt`, so they round-trip.
- Unknown keys are preserved on load and written back (fixes the data-loss risk).
- Excel theme colours are resolved to RGB at import time.

## 5. Task plan

Each task is one branch/worktree, verified and reviewed per `AGENTS.md`. Order matters for T-331 and T-332; after that several can run in parallel (file ownership noted).

| ID        | Task                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Depends                                   | Main files                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | --------------------------------------------------------------------------------- |
| **T-331** | **Format safety first.** Preserve unknown keys and unknown format properties on load/save; stop `formatSelection` from dropping other properties. Grids from a newer format version open read-only. Ship before anything writes new keys, so older installs stop erasing them.                                                                                                                                                                                                                                                                                                                   | —                                         | `lib/formula/sheet.ts`, `features/grid/Grid.tsx`                                  |
| **T-332** | **`.axgrid` v2 model**: sheets, style table, col/row styles, merges, heights, freeze, hidden, names; v1 → v2 upgrade in memory; Rust index and history read v2; serializer stays stable and sorted. Decision log entry.                                                                                                                                                                                                                                                                                                                                                                          | T-331                                     | `lib/formula/sheet.ts`, `src-tauri/src/index/parse.rs`, `docs/DECISIONS.md`       |
| **T-333** | **Formatting UI**: italic/underline/strike, font colour, fill colour (theme palette + custom), font size, borders menu, wrap, vertical align, merge/unmerge, clear formatting, format painter, right-click cell menu, row-height resize. Styles render via CSS classes per style id.                                                                                                                                                                                                                                                                                                             | T-332                                     | `features/grid/**` (toolbar split into `GridToolbar.tsx`)                         |
| **T-334** | **Number formats**: add `numfmt` (license check + DECISIONS line); General/Number/Currency/Accounting/%/Date/Time/Text/Custom; ± decimals buttons; dates as serials; typing `12/05/2026` or `$1,200` sets value + format like Excel.                                                                                                                                                                                                                                                                                                                                                             | T-332                                     | `lib/formula/format.ts` (new), grid toolbar                                       |
| **T-335** | **Formula engine, part 1**: cross-sheet refs, `A:A`/`3:3` ranges, defined names, Excel date serials; native `XLOOKUP`, `XMATCH`, `FILTER`, `SEQUENCE`, `LET`, `IFERROR` paths; volatile `TODAY/NOW/RAND`; structural edits shift cross-sheet refs.                                                                                                                                                                                                                                                                                                                                               | T-332                                     | `lib/formula/{parser,evaluate,sheet}.ts`                                          |
| **T-336** | **Engine performance**: dependency graph + incremental recalc (dirty cells only), column virtualization, recalc off the UI thread for big sheets; benchmark 100k cells (open, edit, scroll) recorded with baseline per `AGENTS.md` rules.                                                                                                                                                                                                                                                                                                                                                        | T-335                                     | `lib/formula/recalc.ts` (new), `features/grid/Grid.tsx`                           |
| **T-337** | **Formula UX**: function autocomplete with argument hints, coloured reference highlighting, click/drag to insert refs while typing, fill handle (series + formula fill), AutoSum, `Ctrl+;` date, F4 to toggle `$`. Sheet tabs bar (add/rename/reorder/delete).                                                                                                                                                                                                                                                                                                                                   | T-335                                     | `features/grid/**`                                                                |
| **T-338** | **Excel import** (Rust, umya-spreadsheet): `.xlsx`/`.xlsm` → `.axgrid` v2 with values, formulas, styles, number formats, merges, widths/heights, freeze, hidden, sheets, names. Import report note listing anything not brought over (charts, pivots, macros, images, unsupported functions, conditional rules) with cell addresses. Entry points: drag an `.xlsx` into the app or file tree, **Import Excel…** command, and opening an `.xlsx` shows a preview with **Convert to grid**. Original untouched. Fixture workbooks + golden-file tests; 20 MB / 1M-cell guard with a clear message. | T-332, T-334 (T-335 for formula fidelity) | `src-tauri/src/import/xlsx.rs` (new), `Cargo.toml`, `lib/fileKinds.ts`, import UI |
| **T-339** | **Paste from Excel / Google Sheets with formatting**: read clipboard `text/html`, map inline styles and `mso-number-format` to grid styles; copy out of the grid as HTML + TSV so pasting into Excel keeps formatting.                                                                                                                                                                                                                                                                                                                                                                           | T-333, T-334                              | `features/grid/model.ts`, `features/grid/clipboardHtml.ts` (new)                  |
| **T-340** | **Later tier**: conditional formatting (colour scales, data bars, rules), data validation dropdowns, cell notes, hyperlinks, **Export to .xlsx and CSV** (round-trip test: import → export → import is identical), optional `.xls`/`.ods` value import via calamine.                                                                                                                                                                                                                                                                                                                             | T-338                                     | split when started                                                                |

Suggested release grouping: **Release A** = T-331 alone (safety, ships immediately). **Release B** = T-332 + T-333 + T-334 (colours and formatting). **Release C** = T-335 + T-338 + T-339 (Excel import and paste). **Release D** = T-336 + T-337. T-340 after feedback.

## 6. Acceptance scenarios

1. A real-world budget workbook (3 sheets, cross-sheet `SUM`, currency and date formats, fills, borders, merged title, frozen header) imports in under 3 s and looks the same; every formula recalculates to Excel's value or is listed in the import report.
2. Change a cell → dependent cells across sheets update in under 50 ms on a 100k-cell workbook; scrolling stays smooth.
3. Select a range in Excel, copy, paste into a grid: values, bold, fill and number formats kept.
4. A v2 grid saved, closed and reopened is byte-identical; a v1 grid opens unchanged and is not rewritten until edited.
5. An older-format reader never loses keys it doesn't understand (after T-331).
6. The original `.xlsx` file's bytes and modified time are unchanged after import.

## 7. Risks

- **Older installs on another device** can erase v2 keys until they update past T-331. Mitigation: T-331 ships first. From T-331 on, a build opens a grid with a higher `version` than it knows read-only and never saves over it, so additive keys can stay in version 1 and only a layout change (cells moved into `sheets`) needs version 2.
- **Formula fidelity**: some Excel functions will remain unsupported. The import report and the cached-value marker (decision 3) make this visible instead of silently wrong.
- **umya-spreadsheet** pulls a sizeable crate tree; check compile time and its `zip` version against our `zip` 7.3. rust_xlsxwriter is the export fallback.
- **Grid.tsx is already 788 lines**; T-333 should split the toolbar, cell renderer and menus into separate files before adding features.

## Sources

- ExcelJS maintenance: [Snyk exceljs](https://security.snyk.io/package/npm/exceljs), [npm exceljs](https://www.npmjs.com/exceljs), [@protobi/exceljs fork](https://www.pkgstats.com/pkg:@protobi/exceljs)
- SheetJS CVE and npm status: [GitLab advisory CVE-2024-22363](https://advisories.gitlab.com/npm/xlsx/CVE-2024-22363/), [SheetJS advisory](https://cdn.sheetjs.com/advisories/CVE-2024-22363.html), [Tenable](https://www.tenable.com/cve/CVE-2024-22363)
- umya-spreadsheet: [docs.rs 3.0.0](https://docs.rs/crate/umya-spreadsheet/3.0.0), [lib.rs](https://lib.rs/crates/umya-spreadsheet)
- calamine styles fork: [calamine-styles](https://docs.rs/crate/calamine-styles/0.1.0)
- IronCalc: [GitHub](https://github.com/ironcalc/IronCalc), [docs.rs](https://docs.rs/crate/ironcalc/0.8.3)
- rust_xlsxwriter: [docs.rs](https://docs.rs/crate/rust_xlsxwriter/latest)
- Excel HTML clipboard: [GraphPad guide](https://graphpad.com/guides/prism/latest/user-guide/options_when_pasting_data_from.htm), [Mozilla bug 1769235](https://bugzilla.mozilla.org/show_bug.cgi?id=1769235)
- formula.js function coverage: checked locally against the installed `@formulajs/formulajs` 4.6.
