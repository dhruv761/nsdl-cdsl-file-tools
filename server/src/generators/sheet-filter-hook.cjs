// Preloaded with `node --require` when running a vendored batch generator CLI.
//
// The batch generators (generate.js) process every transaction sheet in one run and
// stop if any configured sheet is missing. When the user picks one category, this hook
// makes the generator see empty versions of the OTHER configured sheets, so the exact,
// unmodified generator code runs for the selected sheet only. The workbook on disk is
// never changed; only the in-memory copy returned by XLSX.readFile is scoped.
//
//   GEN_SHEETS_ALL  JSON array of every sheet the generator reads
//   GEN_SHEET_ONLY  the sheet to keep (unset = run exactly like the CLI)
'use strict';
const Module = require('module');

const only = process.env.GEN_SHEET_ONLY;
let all = [];
try { all = JSON.parse(process.env.GEN_SHEETS_ALL || '[]'); } catch { all = []; }

if (only) {
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    const mod = originalLoad.apply(this, arguments);
    if (request === 'xlsx' && mod && !mod.__sheetFilterPatched) {
      const readFile = mod.readFile;
      mod.readFile = function scopedReadFile(...args) {
        const wb = readFile.apply(this, args);
        for (const name of all) {
          if (name !== only) wb.Sheets[name] = {}; // empty sheet → generator logs "SKIP … no trade values"
        }
        return wb;
      };
      Object.defineProperty(mod, '__sheetFilterPatched', { value: true });
    }
    return mod;
  };
}
