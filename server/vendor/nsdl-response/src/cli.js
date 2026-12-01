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
  console.log('NSDL Batch Response File Generator');
  const files = (await readdir(inbox)).filter((f) => /\.xlsx$/i.test(f));
  if (!files.length) {
    console.log('No input workbooks found. Place the completed response input .xlsx workbook in the input folder and run again.');
    process.exitCode = 0;
  } else {
    console.log('\nInput workbooks:');
    files.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
    const selected = Number(await rl.question('\nChoose a file number: '));
    if (!Number.isInteger(selected) || selected < 1 || selected > files.length) throw new Error('Invalid file selection.');
    const file = files[selected - 1];
    const workbookPath = path.join(inbox, file);
    const sheets = listInputSheets(workbookPath);
    if (!sheets.length) throw new Error('The workbook has no supported response input sheets.');
    console.log('\nResponse input sheets:');
    sheets.forEach((name, i) => console.log(`  ${i + 1}. ${name}`));
    const sheetPick = Number(await rl.question('\nChoose the sheet to process: '));
    if (!Number.isInteger(sheetPick) || sheetPick < 1 || sheetPick > sheets.length) throw new Error('Invalid sheet selection.');
    const rows = readInputWorkbook(workbookPath, sheets[sheetPick - 1]);
    const typeName = rows[0].kind === 'pledge' ? 'Pledge response (908)' : `Share transfer response (${rows[0].type})`;
    console.log(`\nSheet: ${rows[0].sourceSheet}`);
    console.log(`Found ${rows.length} transaction(s) for ${typeName}.`);
    const answer = (await rl.question('\nDo you want to put an error in the file for testing? (y/N): ')).trim().toLowerCase();
    let errorIndex = -1;
    if (answer === 'y' || answer === 'yes') {
      const pick = Number(await rl.question(`Transaction number to reject (1-${rows.length}): `));
      if (!Number.isInteger(pick) || pick < 1 || pick > rows.length) throw new Error('Invalid transaction number.');
      errorIndex = pick - 1;
    }
    const result = makeResponse(rows, { errorIndex });
    const outputName = `${rows[0].batch}.txt`;
    await writeFile(path.join(outbox, outputName), result, 'ascii');
    console.log(`\nCreated output/${outputName} (${rows.length} transactions).`);
  }
} catch (err) {
  console.error(`\nError: ${err.message}`);
  process.exitCode = 1;
} finally { rl.close(); }
