// Generator adapters. Each adapter takes a workbook buffer plus the user's choices and
// returns { ok, files, logs, errors }. File-format logic lives only in server/vendor.
//
//  - Batch generators (NSDL/CDSL generate.js) are CLI scripts that run on load, so they
//    are executed unmodified as child processes (see sheet-filter-hook.cjs).
//  - Response generators export readInputWorkbook()/makeResponse(), so they are
//    imported and called directly, mirroring what their cli.js does.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VENDOR_DIR } from '../config.js';
import { findCategory } from '../catalog.js';
import { badRequest } from '../lib/errors.js';
import { runNodeScript, withTempDir, listFilesRecursive } from '../lib/process.js';
import { scrubPaths } from '../lib/sanitize.js';
import { withSystemDates } from './systemDates.js';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sheet-filter-hook.cjs');

function classify(line) {
  const t = line.trim();
  if (/^PASS\b/.test(t)) return 'success';
  if (/^SKIP\b/.test(t)) return 'skip';
  if (/^WARNING\b/i.test(t)) return 'warning';
  if (/^ERROR\b/.test(t)) return 'error';
  return 'info';
}

const stripPrefix = (t) => t.replace(/^(ERROR|SKIP [^:]+|WARNING):\s*/i, '').trim();

async function runBatch({ generator, op, category, workbookBuffer }) {
  const dir = path.join(VENDOR_DIR, generator);
  return withTempDir(async (tmp) => {
    const input = path.join(tmp, 'input.xlsx');
    const outdir = path.join(tmp, 'out');
    await fs.writeFile(input, workbookBuffer);
    const env = { GEN_SHEETS_ALL: JSON.stringify(op.generatorSheets) };
    if (category.sheet) env.GEN_SHEET_ONLY = category.sheet;
    const run = await runNodeScript(path.join(dir, 'generate.js'), ['--input', input, '--outdir', outdir], { cwd: dir, env, preload: HOOK });

    const scrub = (s) => scrubPaths(s, [[outdir, '<output>'], [tmp, '<work>'], [dir, '<generator>']])
      .replace(/<output>\/(\S*)/g, (m) => m.replace(/\\/g, '/'));
    const others = op.generatorSheets.filter((s) => s !== category.sheet);
    const logs = [];
    for (const [stream, text] of [['stdout', run.stdout], ['stderr', run.stderr]]) {
      for (const raw of text.split(/\r?\n/)) {
        if (!raw.trim()) continue;
        // In single-category mode the other sheets were blanked by the hook; hide their SKIP noise.
        if (category.sheet && others.some((s) => raw.startsWith(`SKIP ${s}: no trade values entered.`))) continue;
        logs.push({ level: classify(raw), stream, text: scrub(raw) });
      }
    }
    if (run.timedOut) logs.push({ level: 'error', stream: 'app', text: 'The generator did not finish in time and was stopped.' });

    const files = [];
    for (const f of await listFilesRecursive(outdir)) {
      files.push({ name: path.basename(f.rel), folder: path.dirname(f.rel) === '.' ? '' : path.dirname(f.rel), content: await fs.readFile(f.full) });
    }
    // Errors: fatal "ERROR:" lines plus per-sheet "SKIP <sheet>: <reason>" failures (CDSL).
    const errors = logs.filter((l) => l.level === 'error' || (l.level === 'skip' && !/no trade values entered/.test(l.text)))
      .map((l) => {
        const sheet = /^SKIP ([^:]+):/.exec(l.text)?.[1] || category.sheet;
        return { message: stripPrefix(l.text), sheet };
      });
    if (generator === 'nsdl-batch') for (const f of files) nameFromHeaderBatch(f, logs);
    const ok = run.code === 0 && files.length > 0;
    return { ok, partial: !ok && files.length > 0, exitCode: run.code, files, logs, errors };
  });
}

/**
 * NSDL specs: "The File Name is going to be exactly as the 'Batch Number' in the header
 * record." generate.js pads the batch inside the records (0000006) but builds the file
 * name from the raw cell value, so a number-formatted cell gives "bo-to-bo-6.txt".
 * Rename to the batch actually written in the header, keeping the generator's prefix.
 * The file content is never changed.
 */
function nameFromHeaderBatch(file, logs) {
  const lines = file.content.toString('ascii').split(/\r?\n/);
  const header = lines[0] === '{}' ? lines[1] : null;
  const batch = header && /^\d{7}/.exec(header)?.[0];
  const m = /^(.*)-([^-]+)\.txt$/.exec(file.name);
  if (!batch || !m || m[2] === batch) return;
  const renamed = `${m[1]}-${batch}.txt`;
  logs.push({ level: 'info', stream: 'app', text: `Named ${renamed} after the header batch number ${batch} (the workbook cell held "${m[2]}"; the generator would have written ${file.name}).` });
  file.name = renamed;
}

/**
 * Same rule for NSDL responses: name the file after the batch written in the header,
 * always as 7 digits (agreed naming). The pledge (908) header holds an 8-digit batch,
 * so its value is re-padded to 7; a batch with more than 7 significant digits is kept whole.
 */
function responseNameFromHeader(text, rawBatch, kind) {
  const width = kind === 'pledge' ? 8 : 7; // header batch width: pledge 8, instruction 7
  const batch = /^\d+/.exec(text)?.[0]?.slice(0, width);
  if (!batch || batch.length !== width) return String(rawBatch);
  return BigInt(batch).toString().padStart(7, '0');
}

const responseModules = {};
async function loadResponseModules(generator) {
  if (!responseModules[generator]) {
    const base = path.join(VENDOR_DIR, generator, 'src');
    const [wbMod, genMod] = await Promise.all([
      import(pathToFileURL(path.join(base, 'input-workbook.js')).href),
      import(pathToFileURL(path.join(base, 'generator.js')).href),
    ]);
    responseModules[generator] = { readInputWorkbook: wbMod.readInputWorkbook, makeResponse: genMod.makeResponse };
  }
  return responseModules[generator];
}

async function runResponse({ generator, category, workbookBuffer, errorIndex }) {
  const { readInputWorkbook, makeResponse } = await loadResponseModules(generator);
  return withTempDir(async (tmp) => {
    const input = path.join(tmp, 'input.xlsx');
    await fs.writeFile(input, workbookBuffer);
    const logs = [];
    try {
      const { value: rows, notes } = withSystemDates(generator, category.sheet, () => readInputWorkbook(input, category.sheet));
      for (const text of notes) logs.push({ level: 'info', stream: 'app', text });
      if (generator === 'nsdl-response') {
        const typeName = rows[0].kind === 'pledge' ? 'Pledge response (908)' : `Share transfer response (${rows[0].type})`;
        logs.push({ level: 'info', stream: 'app', text: `Sheet: ${rows[0].sourceSheet}` });
        logs.push({ level: 'info', stream: 'app', text: `Found ${rows.length} transaction(s) for ${typeName}.` });
        let idx = -1;
        if (errorIndex != null && errorIndex !== '') {
          const pick = Number(errorIndex);
          if (!Number.isInteger(pick) || pick < 1 || pick > rows.length) throw new Error(`Invalid transaction number. Choose 1-${rows.length}.`);
          idx = pick - 1;
          logs.push({ level: 'warning', stream: 'app', text: `Test rejection applied to transaction ${pick}.` });
        }
        const text = makeResponse(rows, { errorIndex: idx });
        // cli.js uses the raw cell value (`${rows[0].batch}.txt`); use the padded header batch instead.
        const headerBatch = responseNameFromHeader(text, rows[0].batch, rows[0].kind);
        const name = `${headerBatch}.txt`;
        if (headerBatch !== String(rows[0].batch)) {
          logs.push({ level: 'info', stream: 'app', text: `Named ${name} after the header batch number (the workbook cell held "${rows[0].batch}").` });
        }
        logs.push({ level: 'success', stream: 'app', text: `Created ${name} (${rows.length} transactions).` });
        return { ok: true, files: [{ name, folder: '', content: Buffer.from(text, 'ascii') }], logs, errors: [], meta: { transactions: rows.length } };
      }
      const text = makeResponse(rows);
      const name = category.outputName; // as CDSL cli.js outputNames
      if (!name) throw new Error(`No configured output filename for ${rows[0].sourceSheet}.`);
      logs.push({ level: 'success', stream: 'app', text: `Created ${name} (${rows.length} response records).` });
      return { ok: true, files: [{ name, folder: '', content: Buffer.from(text, 'utf8') }], logs, errors: [], meta: { transactions: rows.length } };
    } catch (err) {
      const message = scrubPaths(err?.message || String(err), [[tmp, '<work>']]);
      logs.push({ level: 'error', stream: 'app', text: `Error: ${message}` });
      return { ok: false, files: [], logs, errors: [{ message, sheet: category.sheet }] };
    }
  });
}

/** Count transactions a response sheet yields (used to offer test-rejection choices). */
export async function previewResponse({ depository, operation, category: categoryId, workbookBuffer }) {
  const found = findCategory(depository, operation, categoryId);
  if (!found || operation !== 'response') return null;
  const { readInputWorkbook } = await loadResponseModules(found.op.generator);
  return withTempDir(async (tmp) => {
    const input = path.join(tmp, 'input.xlsx');
    await fs.writeFile(input, workbookBuffer);
    try { return { transactions: withSystemDates(found.op.generator, found.category.sheet, () => readInputWorkbook(input, found.category.sheet)).value.length }; }
    catch (err) { return { error: scrubPaths(err.message, [[tmp, '<work>']]) }; }
  });
}

export async function generate({ depository, operation, category: categoryId, workbookBuffer, errorIndex }) {
  const found = findCategory(depository, operation, categoryId);
  if (!found) throw badRequest('Unknown depository, operation or category.');
  const { op, category } = found;
  if (category.unavailable) throw badRequest(category.unavailable);
  if (categoryId === 'all' && !op.generatorSheets) throw badRequest('This operation processes one sheet at a time. Choose a category.');
  if (op.generatorSheets) return runBatch({ generator: op.generator, op, category, workbookBuffer });
  return runResponse({ generator: op.generator, category, workbookBuffer, errorIndex });
}
