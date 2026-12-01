// End-to-end checks of the HTTP API: validation, CSRF header, generate → download,
// comparison, and "not configured" behaviour for OneDrive and Google Drive.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// fixtures.js imports config, so load it only after DATA_DIR is set below.
let buildWorkbook;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-tools-test-'));
process.env.DATA_DIR = dataDir;
for (const k of Object.keys(process.env)) if (/^(MS_|GOOGLE_)/.test(k)) delete process.env[k];

let server;
let base;
before(async () => {
  ({ buildWorkbook } = await import('./fixtures.js'));
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const H = { 'X-Requested-With': 'file-tools' };
const xlsxBlob = (buf) => new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

function form(fields, files = {}) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const [k, [blob, name]] of Object.entries(files)) fd.append(k, blob, name);
  return fd;
}

test('catalog lists only implemented categories as available', async () => {
  const res = await fetch(`${base}/catalog`);
  const body = await res.json();
  const nsdlBatch = body.catalog.NSDL.operations.batch.categories;
  assert.equal(nsdlBatch.find((c) => c.id === 'pledge-closure').unavailable !== null, true);
  assert.equal(nsdlBatch.find((c) => c.id === 'bo-bo').unavailable, null);
  assert.equal(body.onedrive.configured, false);
  assert.equal(body.gdrive.configured, false);
});

test('state-changing requests require the client header', async () => {
  const res = await fetch(`${base}/generate`, { method: 'POST', body: form({ depository: 'NSDL' }) });
  assert.equal(res.status, 403);
});

test('rejects non-xlsx and corrupt workbooks with a clear message', async () => {
  let res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'bo-bo' }, { workbook: [new Blob(['hello']), 'notes.txt'] }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Only \.xlsx/);
  res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'bo-bo' }, { workbook: [xlsxBlob(Buffer.from('not a zip')), 'bad.xlsx'] }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not a valid \.xlsx/);
});

test('missing response sheet is explained with the sheets that exist', async () => {
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'CDSL', operation: 'response', category: 'idt' }, { workbook: [xlsxBlob(buildWorkbook('NSDL_BATCH')), 'wrong.xlsx'] }) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /no sheet named "IDT \(04\)"/);
});

test('generate → history → download round trip, with no server paths in logs', async () => {
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'idt' }, { workbook: [xlsxBlob(buildWorkbook('NSDL_BATCH')), 'ops.xlsx'] }) });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.status, 'success');
  assert.equal(body.files[0].name, 'idt-0000007.txt');
  assert.ok(!JSON.stringify(body.logs).match(/[A-Z]:\\|\/tmp\/|AppData/i), 'logs leak a path');
  const dl = await fetch(`${base}${body.files[0].url.replace('/api', '')}`);
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), body.files[0].preview);
  const hist = await (await fetch(`${base}/history`)).json();
  assert.equal(hist.items[0].id, body.id);
});

test('generation errors return a location in the workbook', async () => {
  const { VALUES } = await import('./fixtures.js');
  const wb = buildWorkbook('NSDL_BATCH', { 'Pledge Invocation': [{ ...VALUES.NSDL_BATCH['Pledge Invocation'][0], 'Execution Date': '20261345' }] });
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'pledge-invocation' }, { workbook: [xlsxBlob(wb), 'ops.xlsx'] }) });
  const body = await res.json();
  assert.equal(body.status, 'failed');
  assert.match(body.errors[0].message, /Execution Date is not a valid calendar date/);
  assert.equal(body.errors[0].location.cell, 'D10');
});

test('compare: pass, character mismatch, and line-ending-only difference', async () => {
  const a = 'LINE ONE  \r\nLINE TWO\r\n';
  const run = async (sys, man, depository = 'NSDL', fileKind = 'batch') => (await fetch(`${base}/compare`, {
    method: 'POST', headers: H,
    body: form({ depository, fileKind }, { system: [new Blob([sys]), 'sys.txt'], manual: [new Blob([man]), 'man.txt'] }),
  })).json();
  let r = await run(a, a);
  assert.equal(r.status, 'pass');
  assert.equal(r.exact.identical, true);
  r = await run(a, a.replace('TWO', 'TW0'));
  assert.equal(r.status, 'fail');
  assert.equal(r.rows[0].record, 2);
  assert.equal(r.rows[0].position, 8);
  r = await run(a, a.replace(/\r\n/g, '\n'));
  assert.equal(r.status, 'pass', 'existing comparators normalise line endings');
  assert.equal(r.exact.identical, false);
  assert.equal(r.exact.manual.lineEndings, 'LF');
  assert.ok(!r.reportText.includes(dataDir));
  r = await run('<Tp>4</Tp>\r\n1~1~0\r\n', '<Tp>5</Tp>\r\n1~1~0\r\n', 'CDSL', 'response');
  assert.equal(r.comparator.id, 'cdsl-response');
  assert.equal(r.status, 'fail');
});

test('Google Drive upload without configuration reports it instead of pretending', async () => {
  const res = await fetch(`${base}/gdrive/upload`, {
    method: 'POST', headers: H,
    body: form({ group: 'manual-generated', depository: 'NSDL', category: 'bo-bo', date: '2026-11-30' }, { files: [new Blob(['x\r\n']), 'a.txt'] }),
  });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /not configured/);
});

test('OneDrive source without configuration explains the fallback', async () => {
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'idt', source: 'onedrive', driveId: 'b!abc', itemId: '01ABC' }) });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /OneDrive is not configured.*upload the workbook manually/);
});

test('same file name from two sheets: names are kept exactly and a warning is shown', async () => {
  // The CDSL fixture uses one Business Date and running serial for every sheet, exactly
  // like the supplied CDSL_Dummy_Input.xlsx, so all four outputs share one file name.
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'CDSL', operation: 'batch', category: 'all' }, { workbook: [xlsxBlob(buildWorkbook('CDSL_BATCH')), 'cdsl.xlsx'] }) });
  const body = await res.json();
  assert.equal(body.status, 'success', JSON.stringify(body.errors));
  const expected = '181234567890123456.25112026.001.txt';
  assert.deepEqual([...new Set(body.files.map((f) => f.originalName))], [expected]);
  assert.match(body.warnings.map((w) => w.message).join(' '), /same name "181234567890123456\.25112026\.001\.txt".*Running Serial/);
  for (const f of body.files) {
    const dl = await fetch(`${base}${f.url.replace('/api', '')}`);
    assert.match(dl.headers.get('content-disposition'), new RegExp(`filename="${expected.replace(/\./g, '\.')}"`));
  }
});
