// Response files built from batch files: batch → parsed fields → response template →
// the existing response generator. Batch files come from the real batch generators.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-tools-resp-'));
process.env.DATA_DIR = dataDir;
for (const k of Object.keys(process.env)) if (/^(MS_|GOOGLE_|APP_PASSWORD|HOSTED)/.test(k)) delete process.env[k];

let server; let base; let generate; let fixtures; let parse;
const H = { 'X-Requested-With': 'file-tools' };
const batches = {};

before(async () => {
  fixtures = await import('./fixtures.js');
  ({ generate } = await import('../src/generators/index.js'));
  parse = await import('../src/responses/batchParse.js');
  const nsdl = await generate({ depository: 'NSDL', operation: 'batch', category: 'all', workbookBuffer: fixtures.buildWorkbook('NSDL_BATCH') });
  for (const f of nsdl.files) batches[`NSDL:${f.name.split('-0')[0]}`] = f.content;
  const cdsl = await generate({ depository: 'CDSL', operation: 'batch', category: 'all', workbookBuffer: fixtures.buildWorkbook('CDSL_BATCH') });
  for (const f of cdsl.files) batches[`CDSL:${f.folder}`] = f.content;
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

function form(fields, batch, name = 'batch.txt') {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  fd.append('batch', new Blob([batch]), name);
  return fd;
}
const inspect = (depository, category, batch) => fetch(`${base}/response/inspect`, { method: 'POST', headers: H, body: form({ depository, category }, batch) }).then((r) => r.json());
const respond = (depository, category, batch, decisions, fileValues = {}) =>
  fetch(`${base}/response/generate`, { method: 'POST', headers: H, body: form({ depository, category, decisions, fileValues }, batch) });
const S = { outcome: 'S', errorMessage: '', errorCode: '', values: {} };
// CDSL business date defaults to the response generation date (system clock).
const now = new Date();
const today = `${String(now.getDate()).padStart(2, '0')}${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;

test('NSDL batch parser reads the spec positions of generated files', () => {
  const p = parse.parseNsdlBatch(batches['NSDL:idt'].toString());
  assert.equal(p.type, '925');
  assert.deepEqual(p.header, { batch: '0000007', recordType: '11', dpId: 'IN900001', clientId: '90000001', detailCount: 2, creationDate: '20261127', creationTime: '1240' });
  assert.deepEqual(p.transactions.map((t) => [t.isin, t.quantity, t.reference, t.destination.clientCode]), [
    ['INE000A01011', '1000.125', 'T26112000004', '1200000000000001'],
    ['INE000B01012', '25', 'T26112000005', '1300000000000002'],
  ]);
  const pl = parse.parseNsdlBatch(batches['NSDL:pledge-invocation'].toString());
  assert.deepEqual([pl.type, pl.transactions[0].speedEId, pl.transactions[0].pledgor.dpId], ['910', '123456789', 'IN300001']);
});

test('NSDL IDT response: mapped from the batch, one success and one failure', async () => {
  const info = await inspect('NSDL', 'idt', batches['NSDL:idt']);
  assert.equal(info.matchesCategory, true);
  assert.equal(info.transactions.length, 2);
  const fileValues = { responseDate: '20261202', responseTime: '1015', statusDateTime: '20261202101500', instructionId: '456' };
  const res = await respond('NSDL', 'idt', batches['NSDL:idt'], [S, { ...S, outcome: 'F', errorCode: '00012, 7' }], fileValues);
  const body = await res.json();
  assert.equal(body.status, 'success', JSON.stringify(body));
  assert.equal(body.files[0].originalName, '0000007.txt');
  const [header, d1, d2, trailer] = body.files[0].preview.split('\r\n');
  assert.equal(header, '000000711      IN9000019000000100002202612021015  ');
  assert.equal(d1.slice(0, 18), '00000071200001925A');
  assert.equal(d1.slice(18, 38), 'T26112000004        '); // internal reference from the batch
  assert.equal(d1.slice(38, 53), '000000000700001');      // default transaction id: batch + line
  assert.equal(d1.slice(53, 68), '000000000000456');      // instruction id, same for the file
  assert.equal(d1.slice(68, 70), '10');
  assert.equal(d2.slice(17, 18), 'R');
  assert.equal(d2.slice(68, 104), '992026120210150000012000070000000000');
  // Trailer: IDT accepted 1000.125, rejected 25 (12+3 implied decimals).
  assert.equal(trailer.slice(75, 90), '000000001000125');
  assert.equal(trailer.slice(90, 105), '000000000025000');
});

test('NSDL pledge response: remark on failure and accepted count in the header', async () => {
  const res = await respond('NSDL', 'pledge-invocation', batches['NSDL:pledge-invocation'], [{ ...S, outcome: 'F', errorMessage: 'PLEDGE NOT FOUND' }]);
  const body = await res.json();
  assert.equal(body.status, 'success', JSON.stringify(body));
  const [header, d1] = body.files[0].preview.split('\r\n');
  // Pledgee IDs come from the batch header, which generate.js always writes as IN987654 / 88888888.
  assert.equal(header, '0000001201IN98765488888888000001000000');
  assert.equal(d1.slice(19, 20), 'R');
  assert.equal(d1.slice(71, 91), 'PLEDGE NOT FOUND    ');
  assert.equal(d1.slice(91, 100), '123456789');
  assert.equal(body.files[0].originalName, '0000012.txt');
});

test('CDSL responses: fields copied from the batch tags, failure adds ErrorMsg/Error', async () => {
  let res = await respond('CDSL', 'idt', batches['CDSL:idt'], [{ ...S, outcome: 'F', errorMessage: 'ISIN suspended', errorCode: 'E101' }]);
  let body = await res.json();
  assert.equal(body.status, 'success', JSON.stringify(body));
  assert.equal(body.files[0].originalName, 'CDSL IDT.txt');
  assert.equal(body.files[0].preview,
    '\r\n<RecNo>1</RecNo><Tp>04</Tp><Bnfcry>1200000000000001</Bnfcry><ISIN>INE000A01011</ISIN><Qty>3500</Qty><Ref>T26112300002</Ref>'
    + `<BizDt>${today}</BizDt><Flg>S</Flg><SettleDt>25112026</SettleDt><Rsn>1</Rsn><Brkr>IN300001</Brkr><Txnelflg>Y</Txnelflg><Usn>1</Usn>`
    + '<ErrorMsg>ISIN suspended</ErrorMsg><Error>E101</Error>\r\n\r\n1~0~1\r\n');

  res = await respond('CDSL', 'pledge-invocation', batches['CDSL:confiscation'], [{ ...S, values: { transactionId: '55501', remarks: 'OK' } }]);
  body = await res.json();
  assert.equal(body.status, 'success', JSON.stringify(body));
  assert.equal(body.files[0].preview,
    '<Recno>1</Recno><Tp>07</Tp><Bnfcry>1200000000000003</Bnfcry><Ctrpty>1200000000000001</Ctrpty><ISIN>INE000A01011</ISIN><Qty>1000</Qty>'
    + `<Ctrptyref>T26112000003</Ctrptyref><Bizdt>${today}</Bizdt><Txnid>55501</Txnid><Excdt>24112026</Excdt><Pldgtp>C</Pldgtp><Subtp>S</Subtp>`
    + '<Pldgval>415000</Pldgval><PldgRemk>OK</PldgRemk><Prtqty>0</Prtqty><PldgRemk>OK</PldgRemk><Usn>1</Usn>\r\n1~1~0\r\n');
});

test('wrong category, missing decisions and an empty CDSL failure are explained', async () => {
  const info = await inspect('NSDL', 'bo-bo', batches['NSDL:idt']);
  assert.equal(info.matchesCategory, false);
  assert.equal(info.detected.category, 'idt');
  let res = await respond('NSDL', 'bo-bo', batches['NSDL:idt'], [S, S]);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'CATEGORY_MISMATCH');
  res = await respond('NSDL', 'idt', batches['NSDL:idt'], [S]);
  assert.match((await res.json()).error, /all 2 transaction/);
  res = await respond('CDSL', 'bo-bo', batches['CDSL:bobo'], [{ ...S, outcome: 'F' }]);
  const body = await res.json();
  assert.equal(body.status, 'failed');
  assert.equal(body.errors[0].transaction, 1);
  assert.match(body.errors[0].message, /Error Description or Error Code/);
  res = await respond('NSDL', 'idt', Buffer.from('not a batch file\r\n'), [S]);
  assert.match((await res.json()).error, /not an NSDL batch file/);
});
