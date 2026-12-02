// Verifies that the app's adapters produce byte-identical output to the original,
// unmodified generator CLIs, and that errors are mapped back to workbook cells.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import XLSX from 'xlsx';
import { VENDOR_DIR } from '../src/config.js';
import { generate } from '../src/generators/index.js';
import { withTempDir, listFilesRecursive } from '../src/lib/process.js';
import { locateError } from '../src/lib/workbook.js';
import { buildWorkbook } from './fixtures.js';

async function runOriginalBatchCli(generator, workbook) {
  return withTempDir(async (tmp) => {
    const input = path.join(tmp, 'in.xlsx');
    await fs.writeFile(input, workbook);
    const dir = path.join(VENDOR_DIR, generator);
    const r = spawnSync(process.execPath, ['generate.js', '--input', input, '--outdir', path.join(tmp, 'out')], { cwd: dir, encoding: 'utf8' });
    const files = {};
    for (const f of await listFilesRecursive(path.join(tmp, 'out'))) files[f.rel] = await fs.readFile(f.full);
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, files };
  });
}

async function runOriginalResponseCli(generator, workbook, answers) {
  return withTempDir(async (tmp) => {
    await fs.mkdir(path.join(tmp, 'input'));
    await fs.writeFile(path.join(tmp, 'input', 'input.xlsx'), workbook);
    // readline drops lines piped before each question is asked, so answer prompt by prompt.
    const r = await new Promise((resolve) => {
      const child = spawn(process.execPath, [path.join(VENDOR_DIR, generator, 'src', 'cli.js')], { cwd: tmp });
      const queue = answers.split('\n').filter(Boolean);
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d;
        // Prompts end with ": " and no newline (e.g. "Choose a file number: ").
        if (/: $/.test(String(d)) && queue.length) child.stdin.write(`${queue.shift()}\n`);
        if (!queue.length) child.stdin.end();
      });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (status) => resolve({ status, stdout, stderr }));
    });
    const files = {};
    for (const f of await listFilesRecursive(path.join(tmp, 'output'))) files[f.rel] = await fs.readFile(f.full);
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, files };
  });
}

const rel = (f) => (f.folder ? `${f.folder}/${f.name}` : f.name);

test('NSDL batch: each category matches the original generate.js output byte-for-byte', async () => {
  const wb = buildWorkbook('NSDL_BATCH');
  const original = await runOriginalBatchCli('nsdl-batch', wb);
  assert.equal(original.code, 0, original.stderr);
  assert.deepEqual(Object.keys(original.files).sort(), ['bo-to-bo-0000006.txt', 'idt-0000007.txt', 'pledge-invocation-0000012.txt']);
  for (const category of ['bo-bo', 'idt', 'pledge-invocation']) {
    const r = await generate({ depository: 'NSDL', operation: 'batch', category, workbookBuffer: wb });
    assert.equal(r.ok, true, JSON.stringify(r.logs));
    assert.equal(r.files.length, 1);
    assert.ok(original.files[rel(r.files[0])].equals(r.files[0].content), `${category} differs from CLI output`);
  }
  const all = await generate({ depository: 'NSDL', operation: 'batch', category: 'all', workbookBuffer: wb });
  assert.equal(all.files.length, 3);
  const idt = all.files.find((f) => f.name.startsWith('idt-')).content.toString('ascii').split('\r\n');
  assert.deepEqual(idt.slice(0, -1).map((l) => l.length), [2, 50, 600, 600, 150, 2]);
});

test('CDSL batch: each category matches the original generate.js output byte-for-byte', async () => {
  const wb = buildWorkbook('CDSL_BATCH');
  const original = await runOriginalBatchCli('cdsl-batch', wb);
  assert.equal(original.code, 0, original.stderr);
  for (const category of ['bo-bo', 'idt', 'pledge-invocation', 'pledge-release']) {
    const r = await generate({ depository: 'CDSL', operation: 'batch', category, workbookBuffer: wb });
    assert.equal(r.ok, true, JSON.stringify(r.logs));
    assert.ok(original.files[rel(r.files[0])].equals(r.files[0].content), `${category} differs from CLI output`);
  }
});

test('NSDL response: matches the original interactive cli.js, including a test rejection', async () => {
  const wb = buildWorkbook('NSDL_RESPONSE');
  // Sheets are listed in generator order: BO-to-BO, IDT, Pledge Invocation, Pledge Closure.
  const original = await runOriginalResponseCli('nsdl-response', wb, '1\n2\ny\n1\n');
  assert.equal(original.code, 0, original.stdout + original.stderr);
  const r = await generate({ depository: 'NSDL', operation: 'response', category: 'idt', workbookBuffer: wb, errorIndex: '1' });
  assert.equal(r.ok, true);
  assert.equal(r.files[0].name, '0000006.txt');
  assert.ok(original.files['0000006.txt'].equals(r.files[0].content));

  const pledgeCli = await runOriginalResponseCli('nsdl-response', wb, '1\n3\nn\n');
  const pledge = await generate({ depository: 'NSDL', operation: 'response', category: 'pledge-invocation', workbookBuffer: wb });
  assert.ok(pledgeCli.files['0000012.txt'].equals(pledge.files[0].content));
  // Same content; the 8-digit pledge header batch (00000012) is named with 7 digits.
  assert.equal(pledge.files[0].name, '0000012.txt');
  const pledgeNum = await generate({
    depository: 'NSDL', operation: 'response', category: 'pledge-invocation',
    workbookBuffer: buildWorkbook('NSDL_RESPONSE', { 'Pledge Invocation': [{ ...(await import('./fixtures.js')).VALUES.NSDL_RESPONSE['Pledge Invocation'][0], 'Batch Number': '12' }] }),
  });
  assert.equal(pledgeNum.files[0].name, '0000012.txt');
});

test('NSDL file names use the zero-padded header batch even when the cell holds a number', async () => {
  const { VALUES } = await import('./fixtures.js');
  const wb = buildWorkbook('NSDL_BATCH', {
    'BO-to-BO': [{ ...VALUES.NSDL_BATCH['BO-to-BO'][0], 'Batch Number': '6' }],
    'Pledge Invocation': [{ ...VALUES.NSDL_BATCH['Pledge Invocation'][0], 'Batch Number': '12' }],
  });
  const original = await runOriginalBatchCli('nsdl-batch', wb);
  assert.ok(original.files['bo-to-bo-6.txt'], 'the unmodified CLI names it after the raw cell value');
  const bobo = await generate({ depository: 'NSDL', operation: 'batch', category: 'bo-bo', workbookBuffer: wb });
  assert.equal(bobo.files[0].name, 'bo-to-bo-0000006.txt');
  assert.ok(original.files['bo-to-bo-6.txt'].equals(bobo.files[0].content), 'content must be unchanged');
  assert.match(bobo.logs.map((l) => l.text).join('\n'), /Named bo-to-bo-0000006\.txt after the header batch number 0000006/);
  const pledge = await generate({ depository: 'NSDL', operation: 'batch', category: 'pledge-invocation', workbookBuffer: wb });
  assert.equal(pledge.files[0].name, 'pledge-invocation-0000012.txt');

  const resp = buildWorkbook('NSDL_RESPONSE', { 'IDT (NSDL to CDSL)': [{ ...VALUES.NSDL_RESPONSE['IDT (NSDL to CDSL)'][0], 'Batch Number': '6' }] });
  const r = await generate({ depository: 'NSDL', operation: 'response', category: 'idt', workbookBuffer: resp });
  assert.equal(r.files[0].name, '0000006.txt');
});

test('CDSL response: matches the original cli.js (success + failure records)', async () => {
  const wb = buildWorkbook('CDSL_RESPONSE');
  const original = await runOriginalResponseCli('cdsl-response', wb, '1\n2\n');
  assert.equal(original.code, 0, original.stdout + original.stderr);
  const r = await generate({ depository: 'CDSL', operation: 'response', category: 'idt', workbookBuffer: wb });
  assert.equal(r.files[0].name, 'CDSL IDT.txt');
  assert.ok(original.files['CDSL IDT.txt'].equals(r.files[0].content));
  assert.match(r.files[0].content.toString(), /<ErrorMsg>TEST FAILURE MESSAGE<\/ErrorMsg><Error>E001<\/Error>\r\n\r\n2~1~1\r\n$/);
});

test('CDSL response 07-U is refused exactly as the CLI has no output filename', async () => {
  await assert.rejects(generate({ depository: 'CDSL', operation: 'response', category: 'pledge-release', workbookBuffer: buildWorkbook('CDSL_RESPONSE') }), /no output filename/);
});

test('batch errors are reported and mapped to the workbook cell', async () => {
  const bad = buildWorkbook('NSDL_BATCH', { 'BO-to-BO': [{ ...(await import('./fixtures.js')).VALUES.NSDL_BATCH['BO-to-BO'][0], ISIN: '' }] });
  const r = await generate({ depository: 'NSDL', operation: 'batch', category: 'bo-bo', workbookBuffer: bad });
  assert.equal(r.ok, false);
  assert.equal(r.files.length, 0);
  assert.match(r.errors[0].message, /ISIN is required/);
  const wb = XLSX.read(bad, { type: 'buffer' });
  const loc = locateError(r.errors[0].message, wb, 'BO-to-BO');
  assert.equal(loc.field, 'ISIN');
  assert.equal(loc.cell, 'D5');
  // Other sheets are untouched by a single-category run, so their errors cannot block it.
  const idt = await generate({ depository: 'NSDL', operation: 'batch', category: 'idt', workbookBuffer: bad });
  assert.equal(idt.ok, true);
});

test('response errors identify the trade column and field', async () => {
  const { VALUES } = await import('./fixtures.js');
  const t = { ...VALUES.CDSL_RESPONSE['IDT (04)'][0] };
  delete t['Unique Serial NO (USN)'];
  const wbBuf = buildWorkbook('CDSL_RESPONSE', { 'IDT (04)': [VALUES.CDSL_RESPONSE['IDT (04)'][0], t] });
  const r = await generate({ depository: 'CDSL', operation: 'response', category: 'idt', workbookBuffer: wbBuf });
  assert.equal(r.ok, false);
  const loc = locateError(r.errors[0].message, XLSX.read(wbBuf, { type: 'buffer' }), 'IDT (04)');
  assert.equal(loc.column, 'E');
  assert.equal(loc.field, 'Unique Serial NO (USN)');
});

test('response workbooks: blank system dates are filled with the generation date/time', async () => {
  const { VALUES } = await import('./fixtures.js');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const dmy = `${p(d.getDate())}${p(d.getMonth() + 1)}${d.getFullYear()}`;

  // NSDL: no Response Creation Date / Time / Acceptance date-time at all.
  const { 'Response Creation Date': _a, 'Response Creation Time': _b, 'Instruction Acceptance/Rejection Date Time': _c, ...nsdlTrade } = VALUES.NSDL_RESPONSE['IDT (NSDL to CDSL)'][0];
  const nsdl = await generate({ depository: 'NSDL', operation: 'response', category: 'idt', workbookBuffer: buildWorkbook('NSDL_RESPONSE', { 'IDT (NSDL to CDSL)': [nsdlTrade] }) });
  assert.equal(nsdl.ok, true, JSON.stringify(nsdl.errors));
  const [header, detail] = nsdl.files[0].content.toString().split('\r\n');
  assert.equal(header.slice(36, 44), ymd);
  assert.equal(detail.slice(70, 78), ymd);
  assert.match(nsdl.logs.map((l) => l.text).join('\n'), /Response Creation Date was blank for trade 1 — used the system value/);

  // CDSL: blank business date → today (DDMMYYYY).
  const { 'Business date/ Off-Market Transaction Date': _d, ...cdslTrade } = VALUES.CDSL_RESPONSE['IDT (04)'][0];
  const cdsl = await generate({ depository: 'CDSL', operation: 'response', category: 'idt', workbookBuffer: buildWorkbook('CDSL_RESPONSE', { 'IDT (04)': [cdslTrade] }) });
  assert.equal(cdsl.ok, true, JSON.stringify(cdsl.errors));
  assert.match(cdsl.files[0].content.toString(), new RegExp(`<BizDt>${dmy}</BizDt>`));

  // A date the user entered is kept as-is.
  const kept = await generate({ depository: 'NSDL', operation: 'response', category: 'idt', workbookBuffer: buildWorkbook('NSDL_RESPONSE') });
  assert.equal(kept.files[0].content.toString().slice(36, 44), '20261127');
});
