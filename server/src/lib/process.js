import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';

// Child processes get a minimal environment: never the Microsoft/Google secrets.
function childEnv(extra) {
  const keep = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'TZ', 'LANG', 'HOME', 'USERPROFILE'];
  const env = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

/** Run a vendored Node CLI and capture its output. Never throws for a non-zero exit. */
export function runNodeScript(scriptPath, args, { cwd, env = {}, preload, timeoutMs = config.generatorTimeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const nodeArgs = [...(preload ? ['--require', preload] : []), scriptPath, ...args];
    const child = spawn(process.execPath, nodeArgs, { cwd, env: childEnv(env), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: timedOut ? -1 : code, stdout, stderr, timedOut }); });
  });
}

export async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nsdl-cdsl-tools-'));
  try { return await fn(dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

export async function listFilesRecursive(dir, base = dir) {
  const out = [];
  let entries = [];
  try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFilesRecursive(full, base));
    else out.push({ full, rel: path.relative(base, full).split(path.sep).join('/') });
  }
  return out;
}
