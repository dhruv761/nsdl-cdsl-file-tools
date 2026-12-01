// A hosted deployment without APP_PASSWORD must stay locked (fail closed).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { HOSTED: 'true' });
delete process.env.APP_PASSWORD;
delete process.env.SESSION_SECRET;

let server; let base;
before(async () => {
  const { default: app } = await import('../../api/index.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server?.close());

test('hosted without APP_PASSWORD: API locked with a clear setup message', async () => {
  const status = await (await fetch(`${base}/auth/status`)).json();
  assert.equal(status.authenticated, false);
  assert.match(status.problem, /APP_PASSWORD is not set/);
  const res = await fetch(`${base}/catalog`);
  assert.equal(res.status, 503);
  const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'X-Requested-With': 'file-tools', 'Content-Type': 'application/json' }, body: '{"password":""}' });
  assert.equal(login.status, 503);
});
