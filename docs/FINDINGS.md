# Inspection findings (30-11-2026)

What the source projects and specifications actually support, and where they disagree.
Nothing below was "fixed" in the generators: the app preserves their behaviour and surfaces these points.

## Generators

| Project | Kind | Entry point | Workbook sheets read | Output |
|---|---|---|---|---|
| `NSDL_NodeJS_Manual_File_Generator` | NSDL batch (CommonJS CLI, runs on load) | `generate.js --input --outdir` | `Pledge Invocation` (910), `BO-to-BO` (904), `IDT (NSDL to CDSL)` (925) | `pledge-invocation-<batch>.txt`, `bo-to-bo-<batch>.txt`, `idt-<batch>.txt`, CRLF, ASCII |
| same | comparator | `compare.js --expected --actual --outdir` | — | `.txt` + `.csv` report; exit 0/1/2 |
| `NSDL Response file Generation` | NSDL response (ESM, exports functions) | `src/input-workbook.js`, `src/generator.js` (+ interactive `cli.js`) | `BO-to-BO`, `IDT (NSDL to CDSL)`, `Pledge Invocation`, `Pledge Closure` | `<batch>.txt`, CRLF, ASCII; optional test rejection |
| `CDSL_NodeJS_File_Tool` | CDSL Common Upload (CommonJS CLI) | `generate.js --input --outdir` | `BO-to-BO` (05), `IDT (NSDL to CDSL)` (04), `Pledge Invocation` (07/C), `Pledge Release-Closure` (07/U) | `<kind>/18<id>.<DDMMYYYY>.<serial>.txt`, CRLF |
| same | comparator | `compare.js` | — | XML-tag-aware report; exit 0/1/2 |
| `CDSL-Response-File-Generation` | CDSL DPM6 response (ESM) | `src/input-workbook.js`, `src/generator.js` | `BO-to-BO (05)`, `IDT (04)`, `Pledge Invocation (07-C)`, `Pledge Release (07-U)` | `CDSL BO-BO.txt`, `CDSL IDT.txt`, `CDSL Pledge Confiscation.txt`, CRLF, UTF-8 |

All four depend only on `xlsx@^0.18.5`. Workbooks are key/value grids: labels in column A, guidance in B–C, one trade per column from D.

## Integrations

No Google Drive, OneDrive or Microsoft Graph code, credentials or folder IDs exist in any project. Both integrations are new and configured through `server/.env`.

## Gaps and conflicts (flagged, not changed)

1. **NSDL Pledge Closure (911) batch file is not implemented.** The pledge spec defines a 138-character 911 detail; `generate.js` has no 911 path and the workbook has no closure sheet. Shown as unavailable in the UI. (The NSDL *response* generator does support Pledge Closure, type 908.)
2. **NSDL batch file name.** Both NSDL batch specs say the file name is exactly `<Batch Number>.txt`; `generate.js` writes `<type>-<batch>.txt` and its README says to rename for upload. The app keeps the generator's `<type>-` prefix and shows a reminder. **Changed in the app:** `generate.js` builds the name from the raw *Batch Number* cell, so a number-formatted cell (e.g. from Google Sheets) gave `bo-to-bo-6.txt` while the header held `0000006`. The app now names the file after the 7-digit batch written in the header (`bo-to-bo-0000006.txt`). The file content is unchanged, and the log says when it renamed a file. NSDL response files follow the same rule and are always named with a 7-digit batch: `0000006.txt` for 904/925, and `0000012.txt` for 908 pledge responses, even though the pledge header itself carries the 8-digit `00000012`.
3. **NSDL pledge header uses fixed pledgee IDs.** `generate.js` hard-codes `IN987654` / `88888888` in the 910 header and ignores the workbook's `Pledgee DP ID` / `Pledgee Client ID` rows.
4. **CDSL batch file name uses a placeholder BO ID.** `generate.js` always uses `1234567890123456` in `18<BO ID>.<date>.<serial>`, not a value from the workbook; it also appends `.txt`, while the CDSL pattern and the `sysGen` reference files have no `.txt`.
5. **CDSL batch: missing sheet is fatal.** Running every sheet (the CLI behaviour) stops with `Workbook is missing sheet "Pledge Release-Closure"` because `CDSL_Dummy_Input.xlsx` has no 07/U sheet. Per-category runs in the app are not blocked by other sheets. A 07/U sheet was added to the blank template from the labels `generate.js` reads (no sample existed).
6. **CDSL response 07/U has no output filename.** The reader and builder support `Pledge Release (07-U)`, but `cli.js` has no file name for it and errors. Shown as unavailable until a name is confirmed.
7. **CDSL response blank lines for success-only files.** The CDSL response spec says two blank lines follow the success records when there are no failures; `generator.js` writes none (`…</Usn>\r\n1~1~0`). The app preserves the generator; confirm against a real DPM6 file.
8. **CDSL response tag casing / repeated `<PldgRemk>`.** Documented in the generator README as known spec inconsistencies (07/C vs 07/U tags; `PldgRemk` emitted twice for 07/C).
9. **Line endings.** All generators write CRLF; the CDSL spec example files use LF. Both comparators normalise CRLF/LF, so the app also reports exact-byte differences separately.
10. **`xlsx@0.18.5` advisories.** The npm release has known prototype-pollution/ReDoS advisories (fixed versions are only on the SheetJS CDN). It is kept to match the generators; uploads are size-limited, local, and parsed only after type checks.
11. **NSDL response template contains sample data.** `templates/NSDL_Response_Input_Template.xlsx` in the source project is filled in. Blank templates were derived for this repo (`server/templates`), keeping only columns A–C.
12. **Personal data in source code.** The `--self-test` sample in `NSDL_NodeJS_Manual_File_Generator/generate.js` contains what looks like a real transferee name and bank account number. The vendored copy is kept byte-identical, so it carries that data too. Replace the values with dummy data in the source project, then run `npm run sync:generators`, **before** pushing this repository anywhere.
