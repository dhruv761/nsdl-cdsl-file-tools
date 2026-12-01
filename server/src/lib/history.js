// Local activity history: a JSON index plus the generated files of each run, kept in
// DATA_DIR (gitignored). Lets users re-download outputs and send them to Google Drive.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { safeFileName } from './sanitize.js';

const indexFile = () => path.join(config.dataDir, 'history.json');
const runDir = (id) => path.join(config.dataDir, 'runs', id);
let queue = Promise.resolve();

async function readIndex() {
  try { return JSON.parse(await fs.readFile(indexFile(), 'utf8')); } catch { return []; }
}
async function writeIndex(items) {
  await fs.mkdir(config.dataDir, { recursive: true });
  const tmp = `${indexFile()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(items, null, 2));
  await fs.rename(tmp, indexFile());
}
// Serialise writes so concurrent requests cannot interleave read-modify-write.
const locked = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

export const newId = () => `${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;

export async function saveRunFiles(id, files) {
  const dir = runDir(id);
  await fs.mkdir(dir, { recursive: true });
  const used = new Set();
  const stored = [];
  for (const f of files) {
    let name = safeFileName(f.name);
    // Internal storage name only: two categories can yield the same file name (e.g. CDSL
    // bobo/ and idt/). originalName is what users download and what goes to Drive.
    if (used.has(name.toLowerCase())) name = safeFileName(`${f.folder || 'file'}-${name}`);
    used.add(name.toLowerCase());
    await fs.writeFile(path.join(dir, name), f.content);
    stored.push({ name, originalName: f.name, folder: f.folder || '', size: f.content.length });
  }
  return stored;
}

export async function readRunFile(id, name) {
  if (!/^[0-9]{14}-[0-9a-f]{6}$/.test(id)) return null;
  const safe = safeFileName(name, '');
  if (!safe || safe !== name) return null;
  try { return await fs.readFile(path.join(runDir(id), safe)); } catch { return null; }
}

export function addEntry(entry) {
  return locked(async () => {
    const items = await readIndex();
    items.unshift({ at: new Date().toISOString(), ...entry });
    const removed = items.splice(config.historyLimit);
    await writeIndex(items);
    for (const old of removed) if (old.files?.length) await fs.rm(runDir(old.id), { recursive: true, force: true }).catch(() => {});
    return entry;
  });
}

export function updateEntry(id, patch) {
  return locked(async () => {
    const items = await readIndex();
    const item = items.find((i) => i.id === id);
    if (item) { Object.assign(item, typeof patch === 'function' ? patch(item) : patch); await writeIndex(items); }
    return item;
  });
}

export async function listEntries(limit = 50) {
  return (await readIndex()).slice(0, limit);
}

export async function getEntry(id) {
  return (await readIndex()).find((i) => i.id === id) || null;
}
