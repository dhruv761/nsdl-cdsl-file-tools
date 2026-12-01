import { useEffect, useState } from 'react';
import { api, type WorkbookHelp as Help } from '../lib/api';

let cache: Promise<Help> | null = null;
export const loadHelp = () => (cache ||= api.get<Help>('/api/help/workbooks'));

/** Concise workbook-format help built from the blank templates served by the backend. */
export function WorkbookHelp({ depository, operation, categoryId }: { depository: string; operation: string; categoryId?: string }) {
  const [help, setHelp] = useState<Help | null>(null);
  useEffect(() => { loadHelp().then(setHelp).catch(() => setHelp(null)); }, []);
  const entry = help?.[`${depository}.${operation}`];
  if (!entry) return null;
  const sheets = categoryId ? entry.sheets.filter((s) => s.category === categoryId) : entry.sheets;
  return (
    <details className="help">
      <summary>Required workbook structure</summary>
      <div className="card small">
        <p style={{ marginTop: 0 }}>
          The generator reads each sheet as a key/value grid: <strong>field labels in column A</strong> (do not rename them),
          one <strong>trade per column from D onward</strong> (D = trade 1, E = trade 2 …). Columns B and C are guidance only.
          Enter IDs and dates as text so leading zeroes are preserved. Sheet names must match exactly.
        </p>
        {sheets.map((s) => (
          <div key={s.sheet} style={{ marginTop: 10 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Sheet “{s.sheet}”</div>
            <div className="tbl-wrap card flush">
              <table className="tbl">
                <thead><tr><th>Column A label</th><th>What to enter</th><th>Requirement</th></tr></thead>
                <tbody>
                  {s.fields.map((f) => (
                    <tr key={f.row}><td className="mono">{f.label}</td><td>{f.help}</td><td className="muted">{f.requirement}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}
