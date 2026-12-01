#!/usr/bin/env node
// Builds BLANK input workbooks (field labels, guidance and requirement columns only)
// from the operations workbooks that ship with the original generator projects.
//
// The source workbooks contain sample trade data (names, bank accounts, IDs), so they
// are NOT committed. This script copies only columns A-C plus the "Trade N" header
// row, drops scratch sheets such as "Sheet1", and writes the result to server/templates/.
//
// Usage (paths default to the local generator folders configured in .env):
//   node scripts/make-blank-templates.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', 'templates');

const sources = [
  {
    out: 'NSDL_Batch_Input_Template.xlsx',
    dirEnv: 'NSDL_BATCH_SOURCE_DIR',
    file: 'NSDL_Operations_Trade_Input_Template_Multi_Trade (1).xlsx',
    keep: ['Read Me', 'Pledge Invocation', 'BO-to-BO', 'IDT (NSDL to CDSL)'],
  },
  {
    out: 'NSDL_Response_Input_Template.xlsx',
    dirEnv: 'NSDL_RESPONSE_SOURCE_DIR',
    file: 'templates/NSDL_Response_Input_Template.xlsx',
    keep: ['Pledge Invocation', 'Pledge Closure', 'BO-to-BO', 'IDT (NSDL to CDSL)'],
  },
  {
    out: 'CDSL_Batch_Input_Template.xlsx',
    dirEnv: 'CDSL_BATCH_SOURCE_DIR',
    file: 'CDSL_Dummy_Input.xlsx',
    keep: ['BO-to-BO', 'IDT (NSDL to CDSL)', 'Pledge Invocation'],
    // generate.js also reads a "Pledge Release-Closure" sheet (07/U), but the supplied
    // workbook has none. Build it from the labels generate.js actually reads for 'unpledge'.
    addSheets: {
      'Pledge Release-Closure': {
        title: 'CDSL Operations Input — Pledge Release-Closure (Un-pledge 07/U). Labels taken from generate.js; no sample workbook was supplied.',
        header: [
          ['DP ID', '6-digit DP ID: digits 7–12 of the 16-digit CDSL BO ID', 'Static'],
          ['Operator ID', 'Operator name/ID (max 6 characters)', 'Static'],
          ['Total No. of Records', 'Actual number of detail transaction records in the file', 'Required'],
          ['File Extension / Running Serial', 'Unique 3/4/5-digit serial', 'Static'],
          ['Business Date', 'File generation date, DDMMYYYY', 'Required'],
          ['USN', 'Unique file detail number', 'Required'],
        ],
        details: [
          ['Pledge Sequence Number', 'Original pledge sequence number (max 10 characters)', 'Required'],
          ['Pledgor BO ID', '16-digit CDSL Client ID of the pledgor', 'Required'],
          ['Pledgee BO ID', '16-digit CDSL Client ID of the pledgee', 'Required'],
          ['ISIN', '12-character ISIN', 'Required'],
          ['Part Quantity', 'Quantity; up to 12 digits before and 3 after the decimal point', 'Optional'],
          ['Execution Date', 'DDMMYYYY', 'Optional'],
          ['Request Received Date From BO', 'DDMMYYYY', 'Required'],
          ['Pledgee Internal Reference', 'Max 16 characters', 'Optional'],
        ],
      },
    },
  },
  {
    out: 'CDSL_Response_Input_Template.xlsx',
    dirEnv: 'CDSL_RESPONSE_SOURCE_DIR',
    file: 'templates/CDSL_Response_Input_Template-v3-template.xlsx',
    keep: ['BO-to-BO (05)', 'IDT (04)', 'Pledge Invocation (07-C)', 'Pledge Release (07-U)'],
  },
];

function blankSheet(ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
  const out = rows.map((row) => {
    const label = String(row[0] ?? '').trim();
    const isTradeHeader = label === 'Field to provide';
    const kept = row.slice(0, 3);
    if (isTradeHeader) {
      const trades = row.slice(3).map((_, i) => `Trade ${i + 1}`);
      return [...kept, ...(trades.length ? trades : ['Trade 1', 'Trade 2', 'Trade 3'])];
    }
    return label ? kept : ['', '', ''];
  });
  const sheet = XLSX.utils.aoa_to_sheet(out);
  sheet['!cols'] = [{ wch: 38 }, { wch: 70 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 22 }];
  return sheet;
}

function builtSheet(def) {
  const aoa = [
    [def.title], [],
    ['Common Header — complete once per file (same value in every trade column)'],
    ['Field to provide', 'What operations should enter', 'Requirement', 'Trade 1', 'Trade 2', 'Trade 3'],
    ...def.header,
    ['Transaction Details — one transaction per column'],
    ['Field to provide', 'What operations should enter', 'Requirement', 'Trade 1', 'Trade 2', 'Trade 3'],
    ...def.details,
  ];
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet['!cols'] = [{ wch: 38 }, { wch: 70 }, { wch: 22 }, { wch: 22 }, { wch: 22 }, { wch: 22 }];
  return sheet;
}

fs.mkdirSync(outDir, { recursive: true });
let made = 0;
for (const src of sources) {
  const dir = process.env[src.dirEnv];
  if (!dir) { console.log(`SKIP ${src.out}: set ${src.dirEnv} to the generator project folder.`); continue; }
  const input = path.join(dir, src.file);
  if (!fs.existsSync(input)) { console.log(`SKIP ${src.out}: ${input} not found.`); continue; }
  const wb = XLSX.readFile(input, { cellDates: false });
  const out = XLSX.utils.book_new();
  for (const name of src.keep) {
    if (wb.Sheets[name]) XLSX.utils.book_append_sheet(out, blankSheet(wb.Sheets[name]), name);
  }
  for (const [name, def] of Object.entries(src.addSheets ?? {})) {
    if (!out.Sheets[name]) XLSX.utils.book_append_sheet(out, builtSheet(def), name);
  }
  XLSX.writeFile(out, path.join(outDir, src.out));
  console.log(`Wrote templates/${src.out} (${out.SheetNames.join(', ')})`);
  made++;
}
if (!made) process.exitCode = 1;
