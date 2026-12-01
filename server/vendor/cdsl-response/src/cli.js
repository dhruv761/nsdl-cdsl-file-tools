import { readdir, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { makeResponse } from './generator.js';
import { listInputSheets, readInputWorkbook } from './input-workbook.js';

const root = process.cwd();
const inbox = path.join(root, 'input');
const outbox = path.join(root, 'output');
await mkdir(inbox, { recursive: true });
await mkdir(outbox, { recursive: true });
const rl = readline.createInterface({ input, output, terminal: false });
try {
  console.log('CDSL DPM6 Response File Generator');
    const includeDummy = process.env.CDSL_INCLUDE_DUMMY === '1';
    const files = (await readdir(inbox)).filter((f) => /\.xlsx$/i.test(f) && (includeDummy || !/^CDSL_DPM6_Dummy_/.test(f)));
  if (!files.length) console.log('No input workbooks found. Put a completed CDSL response input .xlsx workbook in input/ and run again.');
  else {
    files.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
    const selected = Number(await rl.question('\nChoose a file number: '));
    if (!Number.isInteger(selected) || selected < 1 || selected > files.length) throw new Error('Invalid file selection.');
    const file = path.join(inbox, files[selected - 1]);
    const sheets = listInputSheets(file);
    if (!sheets.length) throw new Error('Workbook has no supported CDSL response input sheets.');
    console.log('\nResponse input sheets:');
    sheets.forEach((name, i) => console.log(`  ${i + 1}. ${name}`));
    const sheetPick = Number(await rl.question('\nChoose the sheet to process: '));
    if (!Number.isInteger(sheetPick) || sheetPick < 1 || sheetPick > sheets.length) throw new Error('Invalid sheet selection.');
    const rows = readInputWorkbook(file, sheets[sheetPick - 1]);
    const result = makeResponse(rows);
    const outputNames = {
      'BO-to-BO (05)': 'CDSL BO-BO.txt',
      'IDT (04)': 'CDSL IDT.txt',
      'Pledge Invocation (07-C)': 'CDSL Pledge Confiscation.txt',
    };
    const name = outputNames[rows[0].sourceSheet];
    if (!name) throw new Error(`No configured output filename for ${rows[0].sourceSheet}.`);
    await writeFile(path.join(outbox, name), result, 'utf8');
    console.log(`Created output/${name} (${rows.length} response records).`);
  }
} catch (err) { console.error(`\nError: ${err.message}`); process.exitCode = 1; }
finally { rl.close(); }
