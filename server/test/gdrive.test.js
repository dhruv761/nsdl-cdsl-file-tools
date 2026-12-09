// Google Sheets input + Google Drive upload, exercised against an in-memory fake of the
// Drive v3 client (no network, no credentials).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-tools-gdrive-'));
Object.assign(process.env, {
  DATA_DIR: dataDir,
  GOOGLE_AUTH_MODE: 'oauth',
  GOOGLE_OAUTH_CLIENT_ID: 'test-client',
  GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret',
  GOOGLE_OAUTH_REFRESH_TOKEN: 'test-refresh',
  GOOGLE_DRIVE_ROOT_FOLDER_ID: 'ROOT000000001',
  GOOGLE_DRIVE_SHARE_MODE: 'none',
});

import { fakeDrive } from './fake-drive.js';

let server; let base; let drive; let gd; let fixtures; let generate;
const H = { 'X-Requested-With': 'file-tools' };

before(async () => {
  fixtures = await import('./fixtures.js');
  gd = await import('../src/integrations/gdrive.js');
  ({ generate } = await import('../src/generators/index.js'));
  drive = fakeDrive(fixtures.buildWorkbook('NSDL_BATCH'));
  gd.__setDriveClientForTests(drive);
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { gd.__setDriveClientForTests(null); server?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const post = (url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function form(fields, files = []) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  for (const [blob, name] of files) fd.append('files', blob, name);
  return fd;
}

test('Google Sheets links are parsed; other hosts are refused', () => {
  assert.equal(gd.parseFileId('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp_q-r/edit#gid=0'), '1AbCdEfGhIjKlMnOp_q-r');
  assert.equal(gd.parseFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing'), '1AbCdEfGhIjKlMn');
  assert.equal(gd.parseFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMn'), '1AbCdEfGhIjKlMn');
  assert.throws(() => gd.parseFileId('https://evil.example.com/spreadsheets/d/1AbCdEfGhIjKlMn'), /Only docs\.google\.com/);
});

test('status: connected and configured from env', async () => {
  const body = await (await fetch(`${base}/catalog`)).json();
  assert.equal(body.gdrive.connected, true);
  assert.equal(body.gdrive.configured, true);
});

test('resolve a sheet link and refuse a folder link', async () => {
  let res = await post('/gsheets/resolve', { link: 'https://docs.google.com/spreadsheets/d/SHEET0000001/edit' });
  const sheet = await res.json();
  assert.equal(res.status, 200, JSON.stringify(sheet));
  assert.deepEqual([sheet.name, sheet.kind], ['NSDL Ops Input', 'google-sheet']);
  res = await post('/gsheets/resolve', { link: 'https://drive.google.com/drive/folders/FOLDERMG0001' });
  assert.equal(res.status, 400);
});

test('generate from a Google Sheet: exported .xlsx gives the same file as a direct upload', async () => {
  const res = await fetch(`${base}/generate`, { method: 'POST', headers: H, body: form({ depository: 'NSDL', operation: 'batch', category: 'idt', source: 'gsheets', fileId: 'SHEET0000001' }) });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.status, 'success');
  assert.equal(body.source.kind, 'gsheets');
  assert.equal(body.source.lastModified, '2026-11-30T10:00:00Z');
  const direct = await generate({ depository: 'NSDL', operation: 'batch', category: 'idt', workbookBuffer: fixtures.buildWorkbook('NSDL_BATCH') });
  assert.equal(body.files[0].preview, direct.files[0].content.toString('utf8'));
});

test('folder listing shows the real tree and refuses folders outside the root', async () => {
  let r = await (await fetch(`${base}/gdrive/folders`)).json();
  assert.deepEqual(r.folders.map((f) => f.name).sort(), ['Manual generated files', 'Manual response files']);
  r = await (await fetch(`${base}/gdrive/folders?parentId=FOLDERNSDL01`)).json();
  assert.deepEqual(r.folders.map((f) => f.name), ['IDT']);
  const res = await fetch(`${base}/gdrive/folders?parentId=OUTSIDE00001`);
  assert.equal(res.status, 400);
});

test('upload creates the date folder once, reuses it, and returns links', async () => {
  const up = (name) => fetch(`${base}/gdrive/upload`, {
    method: 'POST', headers: H,
    body: form({ folderId: 'FOLDERIDT001', newFolderName: '01-12-2026', folderPath: JSON.stringify(['Manual generated files', 'NSDL', 'IDT']) }, [[new Blob(['{}\r\nX\r\n']), name]]),
  }).then((r) => r.json());
  const first = await up('idt-0000007.txt');
  assert.equal(first.createdFolder, true, JSON.stringify(first));
  assert.equal(first.folderPath, 'Manual generated files / NSDL / IDT / 01-12-2026');
  assert.match(first.files[0].link, /^https:\/\/drive\.google\.com\/file\/d\//);
  const second = await up('idt-0000008.txt');
  assert.equal(second.createdFolder, false);
  assert.equal(drive.uploads[0].parent, drive.uploads[1].parent);
  assert.equal(drive.uploads[0].content.toString(), '{}\r\nX\r\n');
});

test('upload outside the configured root folder is refused', async () => {
  const res = await fetch(`${base}/gdrive/upload`, { method: 'POST', headers: H, body: form({ folderId: 'OUTSIDE00001' }, [[new Blob(['x']), 'a.txt']]) });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /outside the configured upload folder/);
});

test('an expired Google token asks the user to reconnect', async () => {
  drive.failWith = new Error('invalid_grant: Token has been expired or revoked.');
  try {
    const res = await post('/gsheets/resolve', { link: 'https://docs.google.com/spreadsheets/d/SHEET0000001/edit' });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.code, 'GOOGLE_RECONNECT');
    // The page must stop claiming "Connected" and offer Reconnect, even for an env token.
    const status = (await (await fetch(`${base}/catalog`)).json()).gdrive;
    assert.deepEqual([status.connected, status.needsConnect, status.tokenExpired], [false, true, true]);
  } finally { drive.failWith = null; }
});
