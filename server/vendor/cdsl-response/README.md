# CDSL DPM6 Response File Generator

This project follows the NSDL generator's workbook workflow: one transaction type per sheet, field labels and instructions in columns A–C, then one transaction per column from D onward. It generates the CDSL DPM6 success/failure response representation from the supplied CDSL response specification.

## Run

1. Install Node.js 20 or newer.
2. Run `npm install` once.
3. Run `npm run template` to create `templates/CDSL_Response_Input_Template-v3.xlsx`.
4. Fill the matching sheet: `BO-to-BO (05)`, `IDT (04)`, `Pledge Invocation (07-C)`, or `Pledge Release (07-U)`.
5. Enter one response transaction per column, mark `Outcome (S/F)`, and place the workbook in `input/`.
6. Run `npm start`, choose the workbook, then choose the response sheet.

## Output conventions from the CDSL response specification

- Success records are listed first.
- Mixed output has one blank line between successes and failures.
- All-failure output has a blank line before failures.
- A blank line follows failure records; then the summary is `total~success~failure`.
- Failure records append the CDSL `<ErrorMsg>` (up to 240 characters) and/or `<Error>` (up to 16 characters) fields.
- Generated filenames are selected by transaction sheet: `CDSL BO-BO.txt`, `CDSL IDT.txt`, and `CDSL Pledge Confiscation.txt` for the three currently requested flows.
- Optional empty semantic fields are omitted. Values are emitted as supplied, without fixed-width padding or zero-filling.
- The CDSL record number and USN should be entered as supplied; the generator does not fabricate reconciliation values. The specification's 07/U row marks USN applicability as 07/C, so USN remains optional on that sheet.

## Specification issues captured

The document has minor conflicts in tag casing and field references. The implementation follows each section's listed tags: 07/C uses `<Recno>`, `<Ctrpty>`, `<Bizdt>`, `<Txnid>`, `<Pldgtp>`, `<Subtp>`; 07/U uses `<Recno>`, `<FromBO>`, `<ToBO>`, `<BizDt>`, `<TxnId>`, `<PldgTp>`, `<SubTp>`. The 07/C field list repeats `<PldgRemk>` for both pledge remarks and transaction remarks, so both values are emitted under that tag when supplied. The 07/U USN row is marked applicability `07/C` in the document even though the developer notes call for USN reconciliation across records; the sheet retains the USN field for input and reconciliation. Verify these points with a real DPM6 report if CDSL supplies a corrected specification.

## Folders

- `input/` — completed `.xlsx` workbooks
- `output/` — generated DPM6 `.txt` reports
- `templates/` — generated blank workbook template
- `src/` — CLI, workbook reader, template creator, and response builder
