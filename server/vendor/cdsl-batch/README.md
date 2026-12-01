# CDSL Common Upload Test Tool

A Node.js utility for generating CDSL Common Upload test files from an Excel workbook and comparing generated files with reference files.

## Requirements

- Node.js (with npm)
- An input workbook containing the expected transaction sheets and fields

## Setup

```bash
npm install
```

## Generate CDSL files

The generator reads `CDSL_Dummy_Multi_Trade_Test_Data.xlsx` by default and writes files under `output/`.

```bash
npm run generate
```

To choose a workbook or output folder:

```bash
node generate.js --input path/to/workbook.xlsx --outdir output
npm run generate -- --input "CDSL_Dummy_Input.xlsx" --outdir output 
```

The workbook can contain these transaction sheets: `BO-to-BO`, `IDT (NSDL to CDSL)`, `Pledge Invocation`, and `Pledge Release-Closure`. Sheets without transaction values are skipped. The generator validates required fields, dates, quantities, and common header values before writing files.

## Compare files

Compare a reference file with a generated file:

```bash
node compare.js --expected path/to/reference.txt --actual path/to/generated.txt
```

Comparison reports are written to `comparison_reports/` by default. Choose another report folder with `--outdir`:

```bash
node compare.js --expected reference.txt --actual output/file.txt --outdir reports
```

The comparator writes text and CSV reports. It returns a nonzero exit code when files differ or an error occurs.

## Project files

- `generate.js` — workbook validation and CDSL file generation
- `compare.js` — line-by-line file comparison and report generation
- `CDSL_Dummy_Input.xlsx` — sample workbook included in this repository
- `output/`, `reports/`, `sysGen/` — sample output, comparison reports, and reference data

Installable dependencies are recorded in `package.json` and `package-lock.json`. The `node_modules/` directory is intentionally excluded from Git.


 npm run generate -- --input "CDSL_Dummy_Input.xlsx" --outdir output

 