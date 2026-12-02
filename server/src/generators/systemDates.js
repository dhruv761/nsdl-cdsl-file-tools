// Response dates are "system" values: the date/time the response file is generated.
// When a response workbook leaves them blank (or lacks the row), fill them with the
// current date/time before the unmodified response generator reads the workbook.
//
// Only the in-memory workbook that readInputWorkbook() loads is touched: XLSX.readFile is
// wrapped for the duration of one synchronous call, so the user's file is never rewritten
// and every other cell is read exactly as before. Values the user did enter are kept.
import XLSX from 'xlsx';

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

export function systemNow(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const hm = `${p(d.getHours())}${p(d.getMinutes())}`;
  return { ymd, hm, ymdhms: `${ymd}${hm}${p(d.getSeconds())}`, dmy: `${p(d.getDate())}${p(d.getMonth() + 1)}${d.getFullYear()}` };
}

// Per response sheet: the system-date fields, with every label the generator accepts.
function rulesFor(generator, sheet, now) {
  if (generator === 'nsdl-response' && (sheet === 'BO-to-BO' || sheet === 'IDT (NSDL to CDSL)')) {
    return [
      { label: 'Response Creation Date', aliases: ['File creation Date'], value: now.ymd },
      { label: 'Response Creation Time', aliases: ['File creation Time'], value: now.hm },
      { label: 'Instruction Acceptance/Rejection Date Time', aliases: [], value: now.ymdhms },
    ];
  }
  if (generator === 'cdsl-response') {
    const label = {
      'BO-to-BO (05)': 'Business date / Off-Market Transaction Date',
      'IDT (04)': 'Business date/ Off-Market Transaction Date',
      'Pledge Invocation (07-C)': 'Business date / Off market transaction date',
      'Pledge Release (07-U)': 'Business date',
    }[sheet];
    return label ? [{ label, aliases: [], value: now.dmy }] : [];
  }
  return []; // NSDL pledge responses carry no response date
}

/** Fill blank system-date cells for every trade column that has data. Returns log lines. */
function fill(ws, rules) {
  const notes = [];
  if (!ws?.['!ref'] || !rules.length) return notes;
  const range = XLSX.utils.decode_range(ws['!ref']);
  const cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  const text = (r, c) => String(cell(r, c)?.w ?? cell(r, c)?.v ?? '').trim();
  // Field rows only: skip titles and the "Field to provide | … | Trade 1 | Trade 2" header
  // row, whose "Trade N" captions must not make empty columns look like trades.
  const STRUCTURAL = /^(field to provide|nsdl response input|cdsl response input|nsdl operations input|cdsl operations input|common header|transaction details|use one trade|sample values|enter one|fill the fields|success records)/i;
  const labelRows = [];
  for (let r = range.s.r; r <= range.e.r; r++) if (text(r, 0) && !STRUCTURAL.test(text(r, 0))) labelRows.push(r);
  const tradeCols = [];
  for (let c = 3; c <= range.e.c; c++) if (labelRows.some((r) => text(r, c) !== '')) tradeCols.push(c);
  if (!tradeCols.length) return notes;
  for (const rule of rules) {
    const names = [rule.label, ...rule.aliases].map(norm);
    let row = labelRows.find((r) => names.includes(norm(text(r, 0))));
    if (row === undefined) { // the row is missing entirely: add it below the sheet
      row = range.e.r + 1;
      range.e.r = row;
      ws[XLSX.utils.encode_cell({ r: row, c: 0 })] = { t: 's', v: rule.label, w: rule.label };
    }
    const filled = [];
    for (const c of tradeCols) {
      if (text(row, c) !== '') continue;
      ws[XLSX.utils.encode_cell({ r: row, c })] = { t: 's', v: rule.value, w: rule.value };
      filled.push(c - 2);
    }
    if (filled.length) notes.push(`${rule.label} was blank for trade ${filled.join(', ')} — used the system value ${rule.value}.`);
  }
  ws['!ref'] = XLSX.utils.encode_range(range);
  return notes;
}

/** Run fn() (which calls readInputWorkbook) with system dates filled in. */
export function withSystemDates(generator, sheet, fn, now = systemNow()) {
  const original = XLSX.readFile;
  const notes = [];
  XLSX.readFile = function patchedReadFile(...args) {
    const wb = original.apply(this, args);
    notes.push(...fill(wb.Sheets[sheet], rulesFor(generator, sheet, now)));
    return wb;
  };
  try {
    return { value: fn(), notes };
  } finally {
    XLSX.readFile = original;
  }
}
