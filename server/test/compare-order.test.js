// "Ignore detail order" comparison: same trades in a different order must pass, while
// any real difference (in a detail, header or trailer) must still fail.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-tools-order-'));
process.env.DATA_DIR = dataDir;
for (const k of Object.keys(process.env)) if (/^(MS_|GOOGLE_|APP_PASSWORD|HOSTED)/.test(k)) delete process.env[k];

let server; let base; let generate; let fixtures;
const H = { 'X-Requested-With': 'file-tools' };

before(async () => {
  fixtures = await import('./fixtures.js');
  ({ generate } = await import('../src/generators/index.js'));
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function compare(system, manual, depository, fileKind = 'batch', ignoreOrder = true) {
  const fd = new FormData();
  fd.append('depository', depository); fd.append('fileKind', fileKind); fd.append('ignoreOrder', String(ignoreOrder));
  fd.append('system', new Blob([system]), 'system.txt');
  fd.append('manual', new Blob([manual]), 'manual.txt');
  return (await fetch(`${base}/compare`, { method: 'POST', headers: H, body: fd })).json();
}
const batch = async (dep, category, overrides) => (await generate({ depository: dep, operation: 'batch', category, workbookBuffer: fixtures.buildWorkbook(dep === 'NSDL' ? 'NSDL_BATCH' : 'CDSL_BATCH', overrides) })).files[0].content;

test('NSDL batch: the same two trades in swapped order pass (line numbers renumbered)', async () => {
  const trades = fixtures.VALUES.NSDL_BATCH['IDT (NSDL to CDSL)'];
  const system = await batch('NSDL', 'idt');
  const manual = await batch('NSDL', 'idt', { 'IDT (NSDL to CDSL)': [trades[1], trades[0]] });
  assert.notEqual(system.toString(), manual.toString());

  const positional = await compare(system, manual, 'NSDL', 'batch', false);
  assert.equal(positional.status, 'fail');
  assert.equal(positional.orderFree, null);

  const r = await compare(system, manual, 'NSDL');
  assert.equal(r.status, 'fail', 'the existing positional comparator still reports the reorder');
  assert.equal(r.orderFree.status, 'pass');
  assert.equal(r.orderFree.kind, 'NSDL batch');
  assert.equal(r.orderFree.moved, 2);
  assert.deepEqual(r.orderFree.pairs.map((p) => [p.system, p.manual, p.identical]), [[3, 4, true], [4, 3, true]]);
  assert.match(r.orderFree.reportText, /DETAIL ORDER IGNORED[\s\S]*Same trade, different position: 2[\s\S]*Overall result: PASS/);
  assert.match(r.orderFree.reportText, /Expected file: system\.txt/);
  // Aligned to the system order, the manual file differs only in the (ignored) line numbers.
  const maskLine = (t) => t.split('\r\n').map((l) => (l.length === 600 ? `${l.slice(0, 9)}#####${l.slice(14)}` : l)).join('\r\n');
  assert.equal(maskLine(r.orderFree.alignedManualText), maskLine(system.toString()));
  assert.notEqual(r.orderFree.alignedManualText, system.toString());
});

test('NSDL batch: a real difference inside a moved trade is still caught', async () => {
  const trades = fixtures.VALUES.NSDL_BATCH['IDT (NSDL to CDSL)'];
  const system = await batch('NSDL', 'idt');
  const manual = await batch('NSDL', 'idt', { 'IDT (NSDL to CDSL)': [{ ...trades[1], Quantity: '26' }, trades[0]] });
  const r = await compare(system, manual, 'NSDL');
  assert.equal(r.orderFree.status, 'fail');
  const bad = r.orderFree.pairs.find((p) => !p.identical);
  assert.deepEqual([bad.system, bad.manual], [4, 3]);
  assert.ok(bad.diffs.some((d) => d.position >= 38 && d.position <= 52), 'difference reported in the quantity field');
  // Header/trailer differences are not hidden either: the trailer here is unchanged, header unchanged.
  assert.ok(r.orderFree.fixed.every((f) => f.equal));
});

test('NSDL batch: header difference fails even when details match', async () => {
  const trades = fixtures.VALUES.NSDL_BATCH['IDT (NSDL to CDSL)'];
  const system = await batch('NSDL', 'idt');
  const manual = await batch('NSDL', 'idt', { 'IDT (NSDL to CDSL)': [trades[1], trades[0]].map((t) => ({ ...t, 'File creation Date & time': '202611271241' })) });
  const r = await compare(system, manual, 'NSDL');
  assert.equal(r.orderFree.status, 'fail');
  assert.equal(r.orderFree.fixed.find((f) => f.label === 'Header').equal, false);
});

test('CDSL Common Upload: trades in swapped order pass (USN travels with the trade)', async () => {
  const base1 = fixtures.VALUES.CDSL_BATCH['BO-to-BO'][0];
  const t1 = { ...base1, 'Total No. of Records': '2', USN: '1' };
  const t2 = { ...base1, 'Total No. of Records': '2', USN: '2', ISIN: 'INE000B01012', Quantity: '20' };
  const system = await batch('CDSL', 'bo-bo', { 'BO-to-BO': [t1, t2] });
  const manual = await batch('CDSL', 'bo-bo', { 'BO-to-BO': [t2, t1] });
  const r = await compare(system, manual, 'CDSL');
  assert.equal(r.status, 'fail');
  assert.equal(r.orderFree.status, 'pass');
  assert.equal(r.orderFree.moved, 2);
});

test('CDSL response: records matched across order, record number ignored, summary compared', async () => {
  const sys = '<RecNo>1</RecNo><Tp>04</Tp><ISIN>A</ISIN><Usn>1</Usn>\r\n<RecNo>2</RecNo><Tp>04</Tp><ISIN>B</ISIN><Usn>2</Usn>\r\n2~2~0\r\n';
  const man = '<RecNo>1</RecNo><Tp>04</Tp><ISIN>B</ISIN><Usn>2</Usn>\r\n<RecNo>2</RecNo><Tp>04</Tp><ISIN>A</ISIN><Usn>1</Usn>\r\n2~2~0\r\n';
  let r = await compare(sys, man, 'CDSL', 'response');
  assert.equal(r.orderFree.status, 'pass');
  assert.equal(r.orderFree.masked, 'record number <RecNo>/<Recno>');
  r = await compare(sys, man.replace('2~2~0', '2~1~1'), 'CDSL', 'response');
  assert.equal(r.orderFree.status, 'fail');
});

test('unrecognised layout falls back to the positional result', async () => {
  const r = await compare('hello\r\n', 'world\r\n', 'NSDL');
  assert.deepEqual(r.orderFree, { unsupported: true });
});
