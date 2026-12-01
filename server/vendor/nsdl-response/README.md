# NSDL Response File Generator

Reads transaction values from an Excel workbook and creates the fixed-width NSDL response text file. The workbook layout follows the supplied `NSDL_Operations_Trade_Input_Template_Multi_Trade (1).xlsx`: one sheet per transaction family and one trade per column from D onward.

## Start

1. Install Node.js 20 or newer.
2. Run `npm install` once.
3. Run `npm run template` to create `templates/NSDL_Response_Input_Template.xlsx`.
4. Fill the relevant sheet; enter IDs as text to preserve leading zeroes.
5. Put the workbook in `input/` and run `npm start`.
6. Choose a workbook, then choose whether to reject one transaction for test output.

The sheet identifies the response family: `BO-to-BO` (904), `IDT (NSDL to CDSL)` (925), `Pledge Invocation` (908), or `Pledge Closure` (908). Each output transaction is read from its corresponding column. The generator checks required values, shared batch/account values, and exact output record lengths.

## Required input values

For both 904 and 925, enter the header batch number, source DP/client IDs, total detail count, response creation date and time. Enter each trade's quantity, NSDL internal transaction ID, internal instruction ID, status, acceptance/rejection timestamp, and all four rejection reason code fields. Internal Reference Number is optional in the NSDL response specification. The detail count must equal the number of populated trade columns. The response creation values must match across the trade columns.

For 908 invocation and closure, provide batch number, pledgee DP/client IDs, total detail count, and accepted-record count. Each trade needs ISIN, quantity, execution date, A/R flag, and original SPEED-e instruction ID; remark is optional. Both header counts are checked against the populated trade columns and A flags. Invocation and closure both use response transaction type 908.

The share transfer response creation date/time, per-trade status, instruction acceptance/rejection date/time, and reason codes are taken from the workbook. Status must be `10` (accepted) or `99` (rejected). Blank optional reason code cells are filled with `00000`. The test rejection prompt overrides the selected share transfer detail to flag `R` and status `99`, and sets reason code 1 to `00001`. For pledge, the test prompt uses `TEST REJECTION` as the remark.

## Output format

Based on the supplied NSDL response specification:

- Instruction response: 50-character header (11), 106-character details (12), and 285-character trailer (19).
- Pledge response: 38-character header (01) and 111-character details (02), without a trailer.
- Numeric quantities use the 15 digit 12+3 representation. Filler, count, status, flag, and record type fields use the documented widths and values.

The supplied workbook is used as an example of how operations organizes input. It is not copied into the project because it contains sample transaction data and generator reports. Use the blank template created by `npm run template` for new input.

## Folders

- `input/` — completed `.xlsx` workbooks (ignored by Git)
- `output/` — generated `.txt` response files (ignored by Git)
- `templates/` — blank Excel input template
- `src/` — CLI, workbook reader, template creator and fixed-width response builder
