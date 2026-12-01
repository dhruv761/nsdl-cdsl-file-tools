import XLSX from 'xlsx';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const out = path.join(process.cwd(), 'templates', 'NSDL_Response_Input_Template.xlsx');
const defs = {
  'Pledge Invocation': [
    ['Batch Number', '8 digit response batch number', 'Required'],
    ['Pledgee DP ID', '8 character Prelisto NSDL DP ID', 'Required'],
    ['Pledgee Client ID', '8 digit Prelisto NSDL Client ID', 'Required'],
    ['Total Number of Detail Records', 'Total populated trades in this sheet; must equal the number of trade columns used', 'Required'],
    ['Number of Accepted Records', 'Count of trades with response status A; checked against trade statuses', 'Required'],
    ['ISIN', '12 character security ISIN', 'Required'],
    ['Quantity', 'Actual quantity; decimals allowed up to 3 places', 'Required'],
    ['Execution Date', 'YYYYMMDD', 'Required'],
    ['Accept/Reject Flag', 'A = Accepted; R = Rejected', 'Required'],
    ['Remark', 'Optional response remark', 'Optional'],
    ['SPEED-e Instruction ID', 'Original 9 digit ID from the upload', 'Required'],
  ],
  'Pledge Closure': [
    ['Batch Number', '8 digit response batch number', 'Required'],
    ['Pledgee DP ID', '8 character Prelisto NSDL DP ID', 'Required'],
    ['Pledgee Client ID', '8 digit Prelisto NSDL Client ID', 'Required'],
    ['Total Number of Detail Records', 'Total populated trades in this sheet; must equal the number of trade columns used', 'Required'],
    ['Number of Accepted Records', 'Count of trades with response status A; checked against trade statuses', 'Required'],
    ['ISIN', '12 character security ISIN', 'Required'],
    ['Quantity', 'Actual quantity; decimals allowed up to 3 places', 'Required'],
    ['Execution Date', 'YYYYMMDD', 'Required'],
    ['Accept/Reject Flag', 'A = Accepted; R = Rejected', 'Required'],
    ['Remark', 'Optional response remark', 'Optional'],
    ['SPEED-e Instruction ID', 'Original 9 digit ID from the upload', 'Required'],
  ],
  'BO-to-BO': [
    ['Batch Number', '7 digit response batch number', 'Required'],
    ['DP ID', '8 character Prelisto source NSDL DP ID', 'Required'],
    ['Client ID', '8 digit Prelisto source NSDL Client ID', 'Required'],
    ['Total Number of Detail Records', 'Total populated trades in this sheet; must equal the number of trade columns used', 'Required'],
    ['Response Creation Date', 'YYYYMMDD', 'Required'],
    ['Response Creation Time', 'HHMM in 24-hour time', 'Required'],
    ['Quantity', 'Actual quantity; decimals allowed up to 3 places', 'Required'],
    ['Internal Reference Number', 'Optional transaction/reference value', 'Optional'],
    ['Internal Transaction ID', '15 digit NSDL transaction ID', 'Required'],
    ['Internal Instruction ID', '15 digit NSDL instruction ID', 'Required'],
    ['Status', '10 = Accepted; 99 = Rejected', 'Required'],
    ['Instruction Acceptance/Rejection Date Time', 'YYYYMMDDHHMMSS', 'Required'],
    ['Rejection Reason Code 1', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 2', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 3', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 4', '5 digits; use 00000 if not applicable', 'Optional'],
  ],
  'IDT (NSDL to CDSL)': [
    ['Batch Number', '7 digit response batch number', 'Required'],
    ['DP ID', '8 character Prelisto source NSDL DP ID', 'Required'],
    ['Client ID', '8 digit Prelisto source NSDL Client ID', 'Required'],
    ['Total Number of Detail Records', 'Total populated trades in this sheet; must equal the number of trade columns used', 'Required'],
    ['Response Creation Date', 'YYYYMMDD', 'Required'],
    ['Response Creation Time', 'HHMM in 24-hour time', 'Required'],
    ['Quantity', 'Actual quantity; decimals allowed up to 3 places', 'Required'],
    ['Internal Reference Number', 'Optional transaction/reference value', 'Optional'],
    ['Internal Transaction ID', '15 digit NSDL transaction ID', 'Required'],
    ['Internal Instruction ID', '15 digit NSDL instruction ID', 'Required'],
    ['Status', '10 = Accepted; 99 = Rejected', 'Required'],
    ['Instruction Acceptance/Rejection Date Time', 'YYYYMMDDHHMMSS', 'Required'],
    ['Rejection Reason Code 1', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 2', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 3', '5 digits; use 00000 if not applicable', 'Optional'],
    ['Rejection Reason Code 4', '5 digits; use 00000 if not applicable', 'Optional'],
  ],
};
const wb = XLSX.utils.book_new();
for (const [name, fields] of Object.entries(defs)) {
  const data = [
    [`NSDL Response Input — ${name}`],
    ['Enter one transaction per column. D = Trade 1, E = Trade 2, and so on. Use text cells for IDs to preserve leading zeroes.'],
    ['Fill the fields in columns D onward. Batch number and DP/client IDs must match across trades in one output file.'],
    ['Field to provide', 'What to enter', 'Requirement', 'Trade 1', 'Trade 2', 'Trade 3'],
    ...fields.map((field) => [...field, '', '', '']),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(data);
  sheet['!cols'] = [{ wch: 32 }, { wch: 68 }, { wch: 18 }, { wch: 24 }, { wch: 24 }, { wch: 24 }];
  sheet['!freeze'] = { xSplit: 3, ySplit: 4 };
  XLSX.utils.book_append_sheet(wb, sheet, name);
}
await mkdir(path.dirname(out), { recursive: true });
XLSX.writeFile(wb, out);
console.log(`Created ${path.relative(process.cwd(), out)}`);
