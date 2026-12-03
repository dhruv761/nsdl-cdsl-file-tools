// File comparison: runs the existing compare.js tools (unmodified) and adds exact-byte
// facts that those tools deliberately normalise away (BOM, CRLF vs LF, final newline).
import fs from 'node:fs/promises';
import path from 'node:path';
import { VENDOR_DIR } from '../config.js';
import { badRequest } from '../lib/errors.js';
import { runNodeScript, withTempDir, listFilesRecursive } from '../lib/process.js';
import { scrubPaths } from '../lib/sanitize.js';
import { compareIgnoringOrder, orderFreeReport } from './orderFree.js';

export const COMPARATORS = {
  'nsdl': {
    script: 'nsdl-batch/compare.js',
    label: 'NSDL fixed-width comparator (NSDL_NodeJS_Manual_File_Generator/compare.js)',
    note: 'Compares every character position, including spaces. Fields are reported as "Unmapped field".',
  },
  'cdsl-batch': {
    script: 'cdsl-batch/compare.js',
    label: 'CDSL Common Upload comparator (CDSL_NodeJS_File_Tool/compare.js)',
    note: 'Compares every character; labels common-header fields on record 1 and XML tags on detail records.',
  },
  // The CDSL comparator assumes record 1 is a Common Upload header, which is wrong for a
  // DPM6 response report. The NSDL comparator is a generic character comparator.
  'cdsl-response': {
    script: 'nsdl-batch/compare.js',
    label: 'Generic character comparator (NSDL_NodeJS_Manual_File_Generator/compare.js)',
    note: 'No dedicated CDSL DPM6 response comparator exists; the CDSL batch comparator would mislabel record 1 as a common header, so the generic character comparator is used.',
  },
};

export function pickComparator(depository, fileKind) {
  if (depository === 'NSDL') return 'nsdl';
  if (depository === 'CDSL') return fileKind === 'response' ? 'cdsl-response' : 'cdsl-batch';
  throw badRequest('Choose NSDL or CDSL.');
}

/** Minimal RFC 4180 CSV parser (the compare tools quote every cell). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function normaliseRows(csvRows) {
  const [header, ...rows] = csvRows;
  if (!header) return [];
  const idx = (name) => header.indexOf(name);
  const get = (r, name) => (idx(name) >= 0 ? r[idx(name)] : '');
  return rows.filter((r) => r.length > 1).map((r) => ({
    record: Number(get(r, 'Record')) || null,
    field: get(r, 'Field'),
    position: get(r, 'Position (1-based)') ? Number(get(r, 'Position (1-based)')) : null,
    expected: idx('Expected Value') >= 0 ? get(r, 'Expected Value') : get(r, 'Expected'),
    actual: idx('Actual Value') >= 0 ? get(r, 'Actual Value') : get(r, 'Actual'),
    expectedLength: get(r, 'Expected Record Length') || null,
    actualLength: get(r, 'Actual Record Length') || null,
    issue: get(r, 'Issue'),
  }));
}

export function byteFacts(buf) {
  const text = buf.toString('utf8');
  const bom = text.charCodeAt(0) === 0xfeff;
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  const cr = (text.match(/\r(?!\n)/g) || []).length;
  const kinds = [crlf && 'CRLF', lf && 'LF', cr && 'CR'].filter(Boolean);
  return {
    bytes: buf.length,
    bom,
    lineEndings: kinds.length === 0 ? 'none' : kinds.length === 1 ? kinds[0] : `mixed (${kinds.join(', ')})`,
    finalNewline: /\n$|\r$/.test(text),
    nonAscii: /[^\x00-\x7f]/.test(text.replace(/^﻿/, '')),
  };
}

export function validateTextFile(buf, name, maxBytes) {
  if (!buf?.length) throw badRequest(`${name || 'The file'} is empty.`);
  if (buf.length > maxBytes) throw badRequest(`${name} is larger than ${maxBytes / 1048576} MB.`);
  if (buf.includes(0)) throw badRequest(`${name} looks like a binary file. Upload the generated .txt (or extension-less CDSL) file.`);
}

/**
 * system = "expected" (reference, system generated), manual = "actual" (manually generated),
 * matching how the original projects were used: --expected sysGen\… --actual output\….
 */
export async function compareFiles({ system, manual, depository, fileKind, ignoreOrder = false }) {
  const comparatorId = pickComparator(depository, fileKind);
  const comparator = COMPARATORS[comparatorId];
  const script = path.join(VENDOR_DIR, comparator.script);
  return withTempDir(async (tmp) => {
    const expected = path.join(tmp, 'system-generated.txt');
    const actual = path.join(tmp, 'manual-generated.txt');
    const reports = path.join(tmp, 'reports');
    await fs.writeFile(expected, system.content);
    await fs.writeFile(actual, manual.content);
    const run = await runNodeScript(script, ['--expected', expected, '--actual', actual, '--outdir', reports], { cwd: path.dirname(script) });

    const relabel = (s) => scrubPaths(s, [[expected, system.name], [actual, manual.name], [reports, '<report>'], [tmp, '<work>']]);
    const files = await listFilesRecursive(reports);
    const csvFile = files.find((f) => f.rel.endsWith('.csv'));
    const txtFile = files.find((f) => f.rel.endsWith('.txt'));
    const rows = csvFile ? normaliseRows(parseCsv(await fs.readFile(csvFile.full, 'utf8'))) : [];
    const reportText = txtFile ? relabel(await fs.readFile(txtFile.full, 'utf8')) : '';
    const num = (re) => Number(re.exec(reportText)?.[1] ?? NaN);

    const sysFacts = byteFacts(system.content);
    const manFacts = byteFacts(manual.content);
    const errorText = relabel(run.stderr.replace(/^ERROR:\s*/m, '').trim());
    return {
      comparator: { id: comparatorId, label: comparator.label, note: comparator.note },
      status: run.code === 0 ? 'pass' : run.code === 1 ? 'fail' : 'error',
      error: run.code === 0 || run.code === 1 ? null : (errorText || 'The comparator could not run.'),
      counts: {
        expectedRecords: num(/Expected record count:\s*(\d+)/),
        actualRecords: num(/Actual record count:\s*(\d+)/),
        recordsWithDifferences: num(/Records with differences:\s*(\d+)/),
        lengthMismatches: num(/Record length mismatches:\s*(\d+)/),
        characterMismatches: num(/Character position mismatches:\s*(\d+)/),
      },
      rows,
      reportText,
      exact: {
        identical: Buffer.compare(system.content, manual.content) === 0,
        system: sysFacts,
        manual: manFacts,
      },
      // Optional: detail records matched by content regardless of their order.
      orderFree: ignoreOrder ? withReport(compareIgnoringOrder(system.content.toString('utf8'), manual.content.toString('utf8'), depository), system.name, manual.name) : null,
      files: {
        system: { name: system.name, text: system.content.toString('utf8') },
        manual: { name: manual.name, text: manual.content.toString('utf8') },
      },
    };
  });
}

function withReport(r, systemName, manualName) {
  return r ? { ...r, reportText: orderFreeReport(r, systemName, manualName) } : { unsupported: true };
}
