import path from 'node:path';
import { SERVER_ROOT } from '../config.js';

// Remove server-side absolute paths from generator output before it reaches the UI.
export function scrubPaths(text, replacements = []) {
  let out = String(text ?? '');
  const pairs = [...replacements, [SERVER_ROOT, '<server>']];
  for (const [p, label] of pairs) {
    if (!p) continue;
    const variants = new Set([p, p.replace(/\\/g, '/'), p.replace(/\//g, '\\')]);
    for (const v of variants) out = out.split(v + path.sep).join(label ? `${label}/` : '').split(v).join(label);
  }
  return out;
}

// Only allow simple file names (no directories, no control characters).
export function safeFileName(name, fallback = 'file.txt') {
  const base = String(name ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  return base && base !== '.' && base !== '..' ? base.slice(0, 180) : fallback;
}
