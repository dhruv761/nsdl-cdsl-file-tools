import { useRef, useState } from 'react';
import { fmtBytes, type BatchInfo, type Decision } from '../lib/api';
import { Notice, Spinner } from './ui';

interface Props {
  file: File | null;
  onFile: (f: File) => void;
  info: BatchInfo | null;
  loading: boolean;
  error: string | null;
  decisions: Decision[];
  setDecisions: (d: Decision[]) => void;
  fileValues: Record<string, string>;
  setFileValues: (v: Record<string, string>) => void;
  onSwitchCategory: (categoryId: string) => void;
  detectedAvailable: boolean;
}

const HEADER_LABELS: Record<string, string> = {
  batch: 'Batch number', dpId: 'DP ID', clientId: 'Client ID', detailCount: 'Detail records',
  creationDate: 'Created', businessDate: 'Business date', operatorId: 'Operator ID', serial: 'Running serial', totalRecords: 'Records',
};

/** Response file from a batch file: pick the file, then Success / Fail per transaction. */
export function ResponseFromBatch(p: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const update = (i: number, patch: Partial<Decision>) => p.setDecisions(p.decisions.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setAll = (outcome: 'S' | 'F') => p.setDecisions(p.decisions.map((d) => ({ ...d, outcome })));
  const fmt = p.info?.format;
  const failed = p.decisions.filter((d) => d.outcome === 'F').length;

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        {p.file ? (
          <div className="file-pill" style={{ flex: 1 }}>
            <div className="file-icon txt">TXT</div>
            <div><div className="name mono">{p.file.name}</div><div className="small muted">Batch file · {fmtBytes(p.file.size)}</div></div>
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => input.current?.click()}>Replace</button>
          </div>
        ) : (
          <div className="dropzone" style={{ flex: 1 }} role="button" tabIndex={0} onClick={() => input.current?.click()}
            onKeyDown={(e) => { if (e.key === 'Enter') input.current?.click(); }}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) p.onFile(f); }}>
            <strong>Drop the batch (upload) file</strong> or browse
            <div className="small muted">The .txt this response is for — generated here or by the system. Its fields are read and mapped automatically.</div>
          </div>
        )}
        <input ref={input} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) p.onFile(f); e.target.value = ''; }} />
      </div>

      {p.loading && <div className="muted small" style={{ marginTop: 12 }}><Spinner /> Reading the batch file…</div>}
      {p.error && <div style={{ marginTop: 12 }}><Notice tone="err" title="This batch file cannot be used">{p.error}</Notice></div>}

      {p.info && (
        <>
          {!p.info.matchesCategory && (
            <div style={{ marginTop: 12 }}>
              <Notice tone="warn" title={`This batch file contains ${p.info.detected.label} transactions`}>
                It does not match the category selected above.{' '}
                {p.detectedAvailable
                  ? <button type="button" className="link-action" onClick={() => p.onSwitchCategory(p.info!.detected.category)}>Switch to {p.info.detected.label}</button>
                  : 'A response for that category is not available.'}
              </Notice>
            </div>
          )}

          <hr className="divider" />
          <div className="kv" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
            <div><div className="k">Detected</div><div className="v">{p.info.detected.label}</div></div>
            {Object.entries(p.info.header).filter(([k]) => HEADER_LABELS[k]).map(([k, v]) => (
              <div key={k}><div className="k">{HEADER_LABELS[k]}</div><div className="v mono">{String(v)}</div></div>
            ))}
          </div>

          {fmt && fmt.fileFields.length > 0 && (
            <>
              <hr className="divider" />
              <div className="small muted" style={{ marginBottom: 8 }}>Response values for the whole file (defaults shown — change only if needed)</div>
              <div className="grid-2">
                {fmt.fileFields.map((f) => (
                  <label key={f.key} className="field">
                    <span>{f.label} <span className="muted">— {f.help}</span></span>
                    <input className="input mono" value={p.fileValues[f.key] ?? ''} onChange={(e) => p.setFileValues({ ...p.fileValues, [f.key]: e.target.value })} />
                  </label>
                ))}
              </div>
            </>
          )}

          <hr className="divider" />
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <div className="small muted">
              {p.info.transactions.length} transaction(s) · <strong style={{ color: 'var(--ok)' }}>{p.decisions.length - failed} success</strong> · <strong style={{ color: 'var(--err)' }}>{failed} fail</strong>
            </div>
            <div className="row">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll('S')}>Mark all Success</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll('F')}>Mark all Fail</button>
            </div>
          </div>
          {fmt?.kind === 'nsdl-instruction' && <p className="small muted" style={{ marginTop: 0 }}>NSDL instruction responses carry rejection reason codes only (no error text). Failed records are written with flag R and status 99.</p>}

          <div className="card flush tbl-wrap">
            <table className="tbl">
              <thead><tr><th>#</th><th>Transaction (from batch file)</th><th>Outcome</th><th>Error details</th></tr></thead>
              <tbody>
                {p.info.transactions.map((t, i) => {
                  const d = p.decisions[i];
                  if (!d) return null;
                  const isOpen = open.has(i);
                  return (
                    <tr key={t.n}>
                      <td className="num">{t.n}</td>
                      <td className="small">
                        {Object.entries(t.summary).filter(([, v]) => v).map(([k, v]) => (
                          <div key={k}><span className="muted">{k}:</span> <span className="mono">{v}</span></div>
                        ))}
                        {fmt && fmt.rowFields.length > 0 && (
                          <button type="button" className="link-action" style={{ marginTop: 6 }} onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })}>
                            {isOpen ? 'Hide response fields' : 'Edit response fields'}
                          </button>
                        )}
                        {isOpen && fmt && (
                          <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
                            {fmt.rowFields.map((f) => (
                              <label key={f.key} className="field">
                                <span>{f.label} <span className="muted">— {f.help}</span></span>
                                <input className="input mono" style={{ height: 32 }} value={d.values[f.key] ?? ''} onChange={(e) => update(i, { values: { ...d.values, [f.key]: e.target.value } })} />
                              </label>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="segmented" role="group" aria-label={`Outcome of transaction ${t.n}`}>
                          <button type="button" aria-pressed={d.outcome === 'S'} onClick={() => update(i, { outcome: 'S' })}>Success</button>
                          <button type="button" aria-pressed={d.outcome === 'F'} onClick={() => update(i, { outcome: 'F' })} style={d.outcome === 'F' ? { background: 'var(--err)' } : undefined}>Fail</button>
                        </div>
                      </td>
                      <td style={{ minWidth: 240 }}>
                        {d.outcome === 'S' && <span className="muted small">—</span>}
                        {d.outcome === 'F' && fmt && (
                          <div style={{ display: 'grid', gap: 6 }}>
                            {fmt.error.message && (
                              <input className="input" placeholder={`${fmt.error.message.label} (${fmt.error.message.help})`} maxLength={fmt.error.message.max}
                                value={d.errorMessage} onChange={(e) => update(i, { errorMessage: e.target.value })} />
                            )}
                            {fmt.error.code && (
                              <input className="input mono" placeholder={`${fmt.error.code.label} — ${fmt.error.code.help}`} maxLength={fmt.error.code.max}
                                value={d.errorCode} onChange={(e) => update(i, { errorCode: e.target.value })} />
                            )}
                            {fmt.kind === 'cdsl' && !d.errorMessage.trim() && !d.errorCode.trim() && <span className="small" style={{ color: 'var(--err)' }}>CDSL failure records need a description or a code.</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
