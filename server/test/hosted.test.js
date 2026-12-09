// Hosted (Vercel) behaviour: password login with a signed cookie, served through the
// real Vercel entry point (api/index.js).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

Object.assign(process.env, { HOSTED: 'true', APP_PASSWORD: 'correct horse battery', SESSION_SECRET: 'test-secret-value-0123456789' });
for (const k of Object.keys(process.env)) if (/^(MS_|GOOGLE_)/.test(k)) delete process.env[k];

let server; let base;
const H = { 'X-Requested-With': 'file-tools', 'Content-Type': 'application/json' };

before(async () => {
  const { default: app } = await import('../../api/index.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server?.close());

const login = (password) => fetch(`${base}/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ password }) });

test('hosted config: /tmp data dir and 4 MB upload limit', async () => {
  const { config } = await import('../src/config.js');
  assert.equal(config.isHosted, true);
  assert.ok(config.dataDir.startsWith(os.tmpdir() + path.sep));
  assert.equal(config.maxWorkbookBytes, 4 * 1024 * 1024);
});

test('health is public; everything else needs a login', async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  const status = await (await fetch(`${base}/auth/status`)).json();
  assert.deepEqual(status, { required: true, authenticated: false, problem: null });
  for (const p of ['/catalog', '/history', '/gdrive/folders', '/templates/NSDL_Batch_Input_Template.xlsx']) {
    const res = await fetch(`${base}${p}`);
    assert.equal(res.status, 401, p);
    assert.equal((await res.json()).code, 'LOGIN_REQUIRED');
  }
});

test('wrong password is refused; right password gives a working, tamper-proof cookie', async () => {
  assert.equal((await login('nope')).status, 401);
  const ok = await login('correct horse battery');
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /^ft_auth=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200/);
  const value = cookie.split(';')[0];
  const res = await fetch(`${base}/catalog`, { headers: { cookie: value } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).hosted, true);
  const tampered = value.replace(/\.(.)/, (m, c) => `.${c === 'A' ? 'B' : 'A'}`);
  assert.equal((await fetch(`${base}/catalog`, { headers: { cookie: tampered } })).status, 401);
  const out = await fetch(`${base}/auth/logout`, { method: 'POST', headers: H });
  assert.match(out.headers.get('set-cookie'), /ft_auth=; .*Max-Age=0/);
});

test('hosted Google: no in-app connect; missing token explains the env variable', async () => {
  const gd = await import('../src/integrations/gdrive.js');
  // Hosted: the in-app OAuth round trip is not offered (no shared session or disk).
  const s = gd.status();
  assert.equal(s.canConnect, false);
  const ok = await login('correct horse battery');
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const res = await fetch(`${base}/gdrive/oauth/start?returnTo=%2Fdrive`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /local app.*GOOGLE_OAUTH_REFRESH_TOKEN/);
});
