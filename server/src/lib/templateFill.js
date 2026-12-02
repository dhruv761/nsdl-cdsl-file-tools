// Fill a blank input template (server/templates) with values by column-A label:
// one trade per column from D. Values are written as text so leading zeroes survive,
// exactly as an operator would type them into the workbook.
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { TEMPLATES_DIR } from '../config.js';

/** data: { [sheetName]: Array<{ [label]: string }> } → .xlsx Buffer */
export function fillTemplate(templateFile, data) {
  const wb = XLSX.read(fs.readFileSync(path.join(TEMPLATES_DIR, templateFile)), { type: 'buffer' });
  for (const [sheet, trades] of Object.entries(data)) {
    const ws = wb.Sheets[sheet];
    if (!ws) throw new Error(`Template ${templateFile} has no sheet "${sheet}".`);
    const range = XLSX.utils.decode_range(ws['!ref']);
    const seen = new Set();
    for (let r = range.s.r; r <= range.e.r; r++) {
      const label = String(ws[XLSX.utils.encode_cell({ r, c: 0 })]?.v ?? '').trim();
      if (!label) continue;
      trades.forEach((t, i) => {
        if (t[label] !== undefined && t[label] !== null && t[label] !== '') {
          ws[XLSX.utils.encode_cell({ r, c: 3 + i })] = { t: 's', v: String(t[label]) };
          seen.add(label);
        }
      });
    }
    // Guard against a label typo silently dropping a value.
    const wanted = new Set(trades.flatMap((t) => Object.keys(t).filter((k) => t[k] !== '' && t[k] != null)));
    const missing = [...wanted].filter((l) => !seen.has(l));
    if (missing.length) throw new Error(`Template ${templateFile} / "${sheet}" has no row labelled: ${missing.join(', ')}`);
    range.e.c = Math.max(range.e.c, 3 + trades.length - 1);
    ws['!ref'] = XLSX.utils.encode_range(range);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
