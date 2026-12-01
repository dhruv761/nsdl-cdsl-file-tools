#!/usr/bin/env node
// Copies the original generator projects into server/vendor/ WITHOUT modifying them,
// so this repository stays self-contained while the original projects remain the
// source of truth. Run after the generator projects change, then re-run `npm test`.
//
// Configure the source folders in server/.env (see .env.example):
//   NSDL_BATCH_SOURCE_DIR, NSDL_RESPONSE_SOURCE_DIR, CDSL_BATCH_SOURCE_DIR, CDSL_RESPONSE_SOURCE_DIR
//
//   node scripts/sync-generators.js          # copy changed files
//   node scripts/sync-generators.js --check  # only report differences (exit 1 if any)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.resolve(here, '..', 'vendor');
const check = process.argv.includes('--check');

const projects = [
  { env: 'NSDL_BATCH_SOURCE_DIR', dest: 'nsdl-batch', files: ['generate.js', 'compare.js', 'package.json', 'README.md'] },
  { env: 'NSDL_RESPONSE_SOURCE_DIR', dest: 'nsdl-response', files: ['package.json', 'README.md', 'src/cli.js', 'src/create-template.js', 'src/generator.js', 'src/input-workbook.js'] },
  { env: 'CDSL_BATCH_SOURCE_DIR', dest: 'cdsl-batch', files: ['generate.js', 'compare.js', 'package.json', 'README.md'] },
  { env: 'CDSL_RESPONSE_SOURCE_DIR', dest: 'cdsl-response', files: ['package.json', 'README.md', 'src/cli.js', 'src/create-template.js', 'src/create-dummy-response-workbook.js', 'src/generator.js', 'src/input-workbook.js'] },
];

let differences = 0;
for (const p of projects) {
  const dir = process.env[p.env];
  if (!dir) { console.log(`SKIP ${p.dest}: ${p.env} is not set.`); continue; }
  for (const f of p.files) {
    const from = path.join(dir, f);
    const to = path.join(vendor, p.dest, f);
    if (!fs.existsSync(from)) { console.log(`MISSING ${p.dest}/${f} in source folder`); differences++; continue; }
    const a = fs.readFileSync(from);
    const b = fs.existsSync(to) ? fs.readFileSync(to) : null;
    if (b && a.equals(b)) continue;
    differences++;
    console.log(`${check ? 'DIFFERS' : 'UPDATED'} ${p.dest}/${f}`);
    if (!check) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, a); }
  }
}
console.log(differences ? `${differences} file(s) ${check ? 'differ' : 'synced'}.` : 'Vendored generators match their sources.');
if (check && differences) process.exitCode = 1;
