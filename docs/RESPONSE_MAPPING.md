# Response files from batch files — field mapping

**Response file → Build the response from → Batch file** reads a batch (upload) file, maps its fields, and asks only for what a batch file cannot contain:

- the outcome (Success / Fail) of each transaction,
- the error details for failed transactions.

The mapped values fill the same response template that used to be uploaded, and the **existing, unmodified response generator** writes the file. Format, validations and file names are therefore unchanged.

Code: `server/src/responses/batchParse.js` (reading batch files) and `server/src/responses/fromBatch.js` (mapping).

Source legend:

- **Batch**: copied from the batch file ("same as uploaded" in the specs).
- **Static**: a fixed value from the spec.
- **Default**: an editable default for a value the depository assigns.
- **User**: chosen per transaction in the UI.

## NSDL instruction response (904 BO-BO / 925 IDT)

| Response field | Source |
|---|---|
| Batch Number, DP ID, Client ID | Batch header (positions 1-7, 16-23, 24-31) |
| Total Number of Detail Records | Number of batch detail records |
| Line Number, Transaction Type | Batch detail order / type (904 or 925) |
| Quantity | Batch detail 38-52 (12+3) |
| Internal Reference Number | Batch detail 94-113 |
| Transaction Flag / Status | **User**: Success → A / 10, Fail → R / 99 |
| Rejection Reason Code 1-4 | **User** (Fail): up to 4 codes, comma-separated; blank → 00000 |
| Internal Transaction ID | **Default**: batch number + line number, 15 digits (unique per record); editable per row |
| Internal Instruction ID | **Default**: batch number, 15 digits (same for the whole file, per spec); editable |
| Response Creation Date / Time, Acceptance/Rejection Date Time | **System**: date/time the response is generated; editable |
| Trailer totals | Calculated by the generator |

NSDL instruction responses have no error-text field, so only reason codes are asked for.

## NSDL pledge response (908, from 910 invocation / 911 closure)

| Response field | Source |
|---|---|
| Batch Number, Pledgee DP ID, Pledgee Client ID | Batch header (the generator writes IN987654 / 88888888 there) |
| Total / Number of Accepted Records | Calculated from the outcomes |
| ISIN, Quantity, Execution Date, SPEED-e Instruction ID | Batch detail (910: 28-39, 40-54, 71-78, 19-27; 911 per the closure spec) |
| Accept/Reject Flag | **User**: A / R |
| Remark | **User**: optional, max 20 characters |

## CDSL DPM6 response (05 BO-BO, 04 IDT, 07/C confiscation)

| Response field | Source |
|---|---|
| Record number | **Default**: position in the batch (1, 2, …); editable |
| Upload Type | **Static**: 05 / 04 / 07 |
| From BO, To BO / Pledgee, ISIN | Batch `<Bnfcry>`, `<CtrPty>`/`<Ctrpty>`, `<ISIN>` |
| Quantity | Batch `<Qty>` (07/C: `<Prtqty>`) |
| Internal reference number | Batch `<Ref>` (07/C: `<Ctrptyref>`) |
| Business date | **System**: today (spec: "date of file generation"); editable for the file |
| Buy/Sell flag, Reason code, Txn electronic flag, Pledge type / sub type | Batch `<Flg>`, `<Rsn>`, `<Txnelflg>`, `<Pldgtp>`, `<Subtp>` |
| NSDL DPID Client ID (04) | Batch `<Brkr>` (buyer's 8-character NSDL DP ID) |
| Settlement / pledge accept date | **Default**: batch `<Excdt>` or `<Dt>`; editable |
| Pledge Value (07/C) | **Default**: batch `<Invamt>`; editable |
| Transaction id, Remarks | **Default**: blank ("returned by CDSL"); editable |
| Rejected quantity (07/C) | 0 on Success, full quantity on Fail |
| USN | Batch `<Usn>` |
| Outcome | **User**: Success / Fail |
| Error Description / Error Code | **User** (Fail): max 240 / 16 characters; at least one is required by the generator |

Not covered: the CDSL 07/U response, because the response generator defines no output filename for it (see FINDINGS item 6).

## Response workbook (old way): system dates

When a response workbook leaves a system date blank, or has no row for it, the app fills it with the generation date/time before the generator reads the workbook. This covers the NSDL Response Creation Date, Response Creation Time and Acceptance/Rejection Date Time (BO-BO / IDT), and the CDSL Business date. It happens in memory only; the workbook itself is not changed. Values you enter are kept, and the generator log notes each value it filled.
