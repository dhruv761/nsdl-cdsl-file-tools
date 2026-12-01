import { useRef, useState } from 'react';
import { api, fmtBytes, type CompareResponse, type Depository, type ByteFacts } from '../lib/api';
import { useAppState } from '../lib/appState';
import { Banner, Notice, Section, Spinner, StatusBadge } from '../components/ui';
import { DiffView, type DiffMode } from '../components/DiffView';

type Kind = 'batch' | 'response';

/** Guess the file family from content; the user can always override. */
async function detect(file: File): Promise<{ depository: Depository; kind: Kind } | null> {
  const head = (await file.slice(0, 2000).text()).replace(/^﻿/, '');
  const first = head.split(/\r?\n/)[0] ?? '';
  if (first === '{}') return { depository: 'NSDL', kind: 'batch' };
  if (/^<(RecNo|Recno)>/.test(first) || (first === '' && /<(RecNo|Recno)>/.test(head))) return { depository: 'CDSL', kind: 'response' };
  if (/^\d{6}.{1,6}\d{6}\d{3,5}\d{8}$/.test(first) && /<Tp>/.test(head)) return { depository: 'CDSL', kind: 'batch' };
  if (/^\d{7}11 {6}/.test(first) || /^\d{8}01/.test(first)) return { depository: 'NSDL', kind: 'response' };
  return null;
}

function FileSlot({ label, hint, file, onFile }: { label: string; hint: string; file: File | null; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 6 }}>{label}</div>
      {file ? (
        <div className="file-pill">
          <div className="file-icon txt">TXT</div>
          <div><div className="name mono">{file.name}</div><div className="small muted">{fmtBytes(file.size)}</div></div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => ref.current?.click()}>Replace</button>
        </div>
      ) : (
        <div className={`dropzone${drag ? ' drag' : ''}`} role="button" tabIndex={0}
          onClick={() => ref.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter') ref.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}>
          <strong>Drop file</strong> or browse<div className="small muted">{hint}</div>
        </div>
      )}
      <input ref={ref} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </div>
  );
}

function FactsRow({ label, a, b, fmt }: { label: string; a: ByteFacts; b: ByteFacts; fmt: (f: ByteFacts) => string }) {
  const same = fmt(a) === fmt(b);
  return <tr><td>{label}</td><td className="mono">{fmt(a)}</td><td className="mono">{fmt(b)}</td><td>{same ? <span className="badge ok">Same</span> : <span className="badge warn">Differs</span>}</td></tr>;
}

export function ComparePage() {
  const { data } = useAppState();
  const [system, setSystem] = useState<File | null>(null);
  const [manual, setManual] = useState<File | null>(null);
  const [depository, setDepository] = useState<Depository>('NSDL');
  const [kind, setKind] = useState<Kind>('batch');
  const [detected, setDetected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<CompareResponse | null>(null);
  const [mode, setMode] = useState<DiffMode>('exact');
  const [rowLimit, setRowLimit] = useState(200);

  const pick = async (which: 'system' | 'manual', f: File) => {
    const max = (data?.limits.textFileMb ?? 5) * 1048576;
    if (f.size > max) { setErr(`${f.name} is larger than ${data?.limits.textFileMb ?? 5} MB.`); return; }
    setErr(null);
    (which === 'system' ? setSystem : setManual)(f);
    const d = await detect(f);
    if (d) { setDepository(d.depository); setKind(d.kind); setDetected(`${d.depository} ${d.kind} file`); }
  };

  const compare = async () => {
    if (!system || !manual) return;
    setBusy(true); setErr(null);
    const fd = new FormData();
    fd.append('depository', depository);
    fd.append('fileKind', kind);
    fd.append('system', system, system.name);
    fd.append('manual', manual, manual.name);
    try { setResult(await api.postForm<CompareResponse>('/api/compare', fd)); setRowLimit(200); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Comparison failed.'); setResult(null); }
    finally { setBusy(false); }
  };

  const c = result?.counts;
  return (
    <>
      <Banner crumb="Validation" title="Compare generated files" aside="System generated vs manually generated" />
      <main className="page wide">
        <Section title="Files">
          <div className="card">
            <div className="grid-2">
              <FileSlot label="System-generated file (reference / “expected”)" hint="e.g. the sysGen file from the Prelisto system" file={system} onFile={(f) => pick('system', f)} />
              <FileSlot label="Manually generated file (“actual”)" hint="e.g. the output of this tool or the CLI" file={manual} onFile={(f) => pick('manual', f)} />
            </div>
            <hr className="divider" />
            <div className="row">
              <label className="field" style={{ minWidth: 160 }}>
                <span>Depository</span>
                <select className="input" value={depository} onChange={(e) => setDepository(e.target.value as Depository)}>
                  <option value="NSDL">NSDL</option><option value="CDSL">CDSL</option>
                </select>
              </label>
              <label className="field" style={{ minWidth: 200 }}>
                <span>File type</span>
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  <option value="batch">Batch / upload file</option><option value="response">Response file</option>
                </select>
              </label>
              {detected && <span className="small muted" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>Detected from content: {detected}</span>}
              <span style={{ flex: 1 }} />
              <button type="button" className="btn btn-primary btn-wide" style={{ alignSelf: 'flex-end' }} disabled={!system || !manual || busy} onClick={compare}>
                {busy ? <><Spinner /> Comparing…</> : result ? 'Compare again' : 'Compare'}
              </button>
            </div>
          </div>
          {err && <div style={{ marginTop: 12 }}><Notice tone="err" title={err} /></div>}
        </Section>

        {result && (
          <>
            <Section title="Summary">
              <div className="card">
                <div className="result-head">
                  <StatusBadge status={result.status} />
                  <h3>{result.status === 'pass' ? 'Files match' : result.status === 'fail' ? 'Discrepancies found' : 'The comparator could not run'}</h3>
                  {result.status === 'pass' && !result.exact.identical && <span className="badge warn">Bytes differ (line endings / BOM)</span>}
                  {result.exact.identical && <span className="badge ok">Byte-for-byte identical</span>}
                </div>
                <p className="small muted" style={{ marginBottom: 12 }}>
                  <strong style={{ color: 'var(--ink)' }}>{result.comparator.label}.</strong> {result.comparator.note} Like the original tool, it treats CRLF and LF as equivalent and ignores a leading BOM; exact-byte differences are listed separately below.
                </p>
                {result.error && <Notice tone="err" title={result.error} />}
                {c && (
                  <div className="stat-row">
                    <div className="stat"><div className="n">{c.expectedRecords}</div><div className="k">Records — system</div></div>
                    <div className="stat"><div className="n">{c.actualRecords}</div><div className="k">Records — manual</div></div>
                    <div className="stat"><div className="n">{c.recordsWithDifferences}</div><div className="k">Records with differences</div></div>
                    <div className="stat"><div className="n">{c.lengthMismatches}</div><div className="k">Record length mismatches</div></div>
                    <div className="stat"><div className="n">{c.characterMismatches}</div><div className="k">Character mismatches</div></div>
                  </div>
                )}
                <hr className="divider" />
                <div className="small muted" style={{ marginBottom: 6 }}>Exact-byte checks</div>
                <div className="card flush tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Check</th><th>System</th><th>Manual</th><th /></tr></thead>
                    <tbody>
                      <FactsRow label="Size" a={result.exact.system} b={result.exact.manual} fmt={(f) => `${f.bytes} bytes`} />
                      <FactsRow label="Line endings" a={result.exact.system} b={result.exact.manual} fmt={(f) => f.lineEndings} />
                      <FactsRow label="Byte-order mark" a={result.exact.system} b={result.exact.manual} fmt={(f) => (f.bom ? 'yes' : 'no')} />
                      <FactsRow label="Ends with newline" a={result.exact.system} b={result.exact.manual} fmt={(f) => (f.finalNewline ? 'yes' : 'no')} />
                      <FactsRow label="Non-ASCII characters" a={result.exact.system} b={result.exact.manual} fmt={(f) => (f.nonAscii ? 'yes' : 'no')} />
                    </tbody>
                  </table>
                </div>
              </div>
            </Section>

            {result.rows.length > 0 && (
              <Section title={`Discrepancies reported by the comparator (${result.rows.length})`}>
                <div className="card flush tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Record</th><th>Position</th><th>Field</th><th>System (expected)</th><th>Manual (actual)</th><th>Issue</th></tr></thead>
                    <tbody>
                      {result.rows.slice(0, rowLimit).map((r, i) => (
                        <tr key={i}>
                          <td className="num">{r.record}</td>
                          <td className="num">{r.position ?? '—'}</td>
                          <td>{r.field}</td>
                          <td className="mono">{JSON.stringify(r.expected)}</td>
                          <td className="mono">{JSON.stringify(r.actual)}</td>
                          <td className="small">{r.issue}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {result.rows.length > rowLimit && <button type="button" className="link-action" style={{ marginTop: 8 }} onClick={() => setRowLimit(result.rows.length)}>Show all {result.rows.length} rows</button>}
              </Section>
            )}

            <Section
              title="Line-by-line diff"
              action={
                <div className="segmented" role="group" aria-label="Diff comparison mode">
                  <button type="button" aria-pressed={mode === 'exact'} onClick={() => setMode('exact')}>Exact (line endings compared)</button>
                  <button type="button" aria-pressed={mode === 'normalized'} onClick={() => setMode('normalized')}>Line endings normalised (as comparator)</button>
                </div>
              }
            >
              <p className="small muted" style={{ marginTop: 0 }}>
                Showing the <strong>{mode === 'exact' ? 'exact' : 'line-ending-normalised'}</strong> comparison. Spaces are never trimmed. Hover a highlighted change to see its 1-based character position; the ruler marks every 10 characters.
              </p>
              <DiffView mode={mode}
                left={{ name: result.files.system.name, text: result.files.system.text, label: 'System generated' }}
                right={{ name: result.files.manual.name, text: result.files.manual.text, label: 'Manual' }} />
            </Section>

            <Section title="Comparator report">
              <details className="help"><summary>Show the text report produced by compare.js</summary><pre className="preview" style={{ maxHeight: 400 }}>{result.reportText}</pre></details>
            </Section>
          </>
        )}
      </main>
    </>
  );
}
