import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { VENDOR_DIR, config } from '../config.js';
import { badRequest } from './errors.js';

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const XLSX_MIME = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', 'application/zip', 'application/x-zip-compressed', 'application/vnd.ms-excel', '',
]);

const cellText = (v) => (v == null ? '' : String(v).trim());
const colLetter = (index0) => XLSX.utils.encode_col(index0);

/** Validate type, size and readability of a workbook before any generator sees it. */
export function validateWorkbook(buffer, fileName, mimeType = '') {
  if (!buffer?.length) throw badRequest('The workbook is empty.');
  if (!/\.xlsx$/i.test(fileName || '')) throw badRequest('Only .xlsx workbooks are supported (the generators read Excel 2007+ workbooks).');
  if (buffer.length > config.maxWorkbookBytes) {
    throw badRequest(`The workbook is ${(buffer.length / 1048576).toFixed(1)} MB; the limit is ${config.maxWorkbookBytes / 1048576} MB.`);
  }
  if (!XLSX_MIME.has(mimeType || '')) throw badRequest('The uploaded file is not an Excel workbook.');
  if (!buffer.subarray(0, 4).equals(ZIP_MAGIC)) throw badRequest('The file is not a valid .xlsx workbook (it may be corrupted, password-protected, or a renamed file).');
  try {
    return XLSX.read(buffer, { type: 'buffer', cellDates: false, raw: false });
  } catch {
    throw badRequest('The workbook could not be read. Open it in Excel, save it as .xlsx, and try again.');
  }
}

function sheetRows(wb, sheetName) {
  const ws = wb.Sheets[sheetName];
  return ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false }) : null;
}

const STRUCTURAL = /^(field to provide|operations input|nsdl operations input|cdsl operations input|nsdl response input|cdsl response input|common header|transaction details|use one trade|sample values|enter one|fill the fields|success records)/i;

/** Labels in column A (field rows) with their 1-based Excel row numbers. */
export function fieldLabels(wb, sheetName) {
  const rows = sheetRows(wb, sheetName) || [];
  const labels = [];
  rows.forEach((row, i) => {
    const label = cellText(row[0]);
    if (label && !STRUCTURAL.test(label)) labels.push({ label, row: i + 1, help: cellText(row[1]), requirement: cellText(row[2]) });
  });
  return labels;
}

/** Columns from D onward that contain at least one value in a labelled field row. */
export function populatedTradeColumns(wb, sheetName) {
  const rows = sheetRows(wb, sheetName);
  if (!rows) return [];
  const labelled = rows.filter((r) => cellText(r[0]) && !STRUCTURAL.test(cellText(r[0])));
  const max = Math.max(4, ...rows.map((r) => r.length));
  const cols = [];
  for (let c = 3; c < max; c++) if (labelled.some((r) => cellText(r[c]) !== '')) cols.push(colLetter(c));
  return cols;
}

export function describeWorkbook(wb, sheets) {
  return {
    sheetNames: wb.SheetNames,
    sheets: sheets.map((name) => ({
      name,
      present: Boolean(wb.Sheets[name]),
      populatedColumns: wb.Sheets[name] ? populatedTradeColumns(wb, name) : [],
    })),
  };
}

/** Confirm the sheet a category needs exists, listing what the workbook does contain. */
export function requireSheet(wb, sheetName) {
  if (!wb.Sheets[sheetName]) {
    throw badRequest(`The workbook has no sheet named "${sheetName}". Sheets found: ${wb.SheetNames.map((s) => `"${s}"`).join(', ') || 'none'}. Sheet names must match the template exactly.`, { code: 'MISSING_SHEET' });
  }
}

// ---- Error location --------------------------------------------------------------
// The response generators report record keys (e.g. "quantity", "fromBoId") rather
// than workbook labels. Read the key→label mapping from the vendored source so the
// mapping always follows the generator, instead of maintaining a second copy here.
let keyLabelCache;
function keyLabelMap() {
  if (keyLabelCache) return keyLabelCache;
  keyLabelCache = new Map();
  for (const rel of ['nsdl-response/src/input-workbook.js', 'cdsl-response/src/input-workbook.js']) {
    try {
      const src = fs.readFileSync(path.join(VENDOR_DIR, rel), 'utf8');
      for (const m of src.matchAll(/'([^'\n]{2,80})':\s*'([a-zA-Z0-9]+)'/g)) if (!keyLabelCache.has(m[2])) keyLabelCache.set(m[2], m[1]);
      for (const m of src.matchAll(/\['([^'\n]{2,80})',\s*'([a-zA-Z0-9]+)'\]/g)) if (!keyLabelCache.has(m[2])) keyLabelCache.set(m[2], m[1]);
    } catch { /* location hints are best-effort */ }
  }
  return keyLabelCache;
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Workbook labels for the record keys a response-generator message mentions (e.g. "reference"). */
export function labelForKeyInMessage(message) {
  const keys = keyLabelMap();
  const labels = [...String(message).matchAll(/[a-z][a-zA-Z0-9]+/g)].map((m) => keys.get(m[0])).filter(Boolean);
  return labels.length ? [...new Set(labels)].join(', ') : null;
}

/**
 * Best-effort mapping of a generator error message to a sheet/row/column.
 * Returns null when the message does not identify a field.
 */
export function locateError(message, wb, sheetName) {
  if (!wb || !sheetName || !wb.Sheets[sheetName]) return null;
  const labels = fieldLabels(wb, sheetName);
  const msg = String(message);
  const nmsg = norm(msg);

  // 1) Workbook label mentioned verbatim (batch generators use labels in messages).
  let match = labels.filter((l) => norm(l.label).length > 1 && nmsg.includes(norm(l.label)))
    .sort((a, b) => norm(b.label).length - norm(a.label).length)[0];

  // 2) Record key mentioned (response generators).
  let missingLabel = null;
  if (!match) {
    const keys = keyLabelMap();
    const tokens = [...msg.matchAll(/[“"]?([a-z][a-zA-Z0-9]+)[”"]?/g)].map((m) => m[1]);
    for (const t of tokens) {
      const label = keys.get(t);
      if (!label) continue;
      const hit = labels.find((l) => norm(l.label) === norm(label));
      if (hit) { match = hit; break; }
      missingLabel ||= `${label} (no row with this label in column A)`;
    }
  }

  // Trade column: "trade N" (response generators) or "column N" (NSDL batch warnings).
  let column = null;
  let columnCertain = false;
  const trade = /trade (\d+)/i.exec(msg);
  const colNum = /column (\d+)/i.exec(msg);
  if (trade) { column = colLetter(3 + Number(trade[1]) - 1); columnCertain = true; }
  else if (colNum) { column = colLetter(Number(colNum[1]) - 1); columnCertain = true; }
  else {
    const cols = populatedTradeColumns(wb, sheetName);
    if (cols.length === 1) column = cols[0];
  }
  if (!match && !column && !missingLabel) return null;
  return {
    sheet: sheetName,
    field: match?.label ?? missingLabel,
    row: match?.row ?? null,
    column,
    cell: match && column ? `${column}${match.row}` : null,
    columnCertain,
  };
}
