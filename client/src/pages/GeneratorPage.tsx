import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, bytesToFile, downloadBytes, fmtBytes, fmtDate, ApiError, type BatchInfo, type Decision, type Depository, type GenerateResponse, type InspectResponse, type OperationId } from '../lib/api';
import { useAppState } from '../lib/appState';
import { Banner, LocationText, LogView, Notice, Section, Spinner, StatusBadge, TextPreview } from '../components/ui';
import { WorkbookSource, type WorkbookSelection } from '../components/WorkbookSource';
import { WorkbookHelp } from '../components/WorkbookHelp';
import { ResponseFromBatch } from '../components/ResponseFromBatch';

// Batch output file → matching response category (for "Create response file").
const NSDL_PREFIX: Record<string, string> = { 'bo-to-bo': 'bo-bo', idt: 'idt', 'pledge-invocation': 'pledge-invocation' };
const CDSL_FOLDER: Record<string, string> = { bobo: 'bo-bo', idt: 'idt', confiscation: 'pledge-invocation', unpledge: 'pledge-release' };

export function GeneratorPage({ depository }: { depository: Depository }) {
  const { data, error: appError, refresh } = useAppState();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const dep = data?.catalog[depository];

  const operation = (params.get('op') === 'response' ? 'response' : 'batch') as OperationId;
  const op = dep?.operations[operation];
  const categoryId = params.get('cat') || '';
  const category = categoryId === 'all' ? { id: 'all', label: 'All populated sheets', code: '', sheet: null, unavailable: null } : op?.categories.find((c) => c.id === categoryId);

  const [workbook, setWorkbook] = useState<WorkbookSelection>(null);
  const [inspect, setInspect] = useState<InspectResponse | null>(null);
  const [inspectErr, setInspectErr] = useState<string | null>(null);
  const [testReject, setTestReject] = useState(false);
  const [rejectIndex, setRejectIndex] = useState(1);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<GenerateResponse | null>(null);
  const [runErr, setRunErr] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<string | null>(null);
  const [autoDownload, setAutoDownload] = useState(true);
  const resultRef = useRef<HTMLDivElement>(null);

  // Response built from a batch file (default for responses) or from a response workbook.
  const location = useLocation();
  const [respSource, setRespSource] = useState<'batch' | 'workbook'>('batch');
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [batchInfo, setBatchInfo] = useState<BatchInfo | null>(null);
  const [batchErr, setBatchErr] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [fileValues, setFileValues] = useState<Record<string, string>>({});
  const fromBatch = operation === 'response' && respSource === 'batch';

  // Arriving from a batch result's "Create response file" button.
  const handoff = (location.state as { batchFile?: { name: string; contentBase64: string } } | null)?.batchFile;
  useEffect(() => { if (handoff) { setRespSource('batch'); setBatchFile(bytesToFile(handoff.contentBase64, handoff.name)); } }, [handoff]);

  useEffect(() => {
    setBatchInfo(null); setBatchErr(null);
    if (!fromBatch || !batchFile || !categoryId) return;
    let cancelled = false;
    const fd = new FormData();
    fd.append('depository', depository); fd.append('category', categoryId); fd.append('batch', batchFile, batchFile.name);
    setBatchLoading(true);
    api.postForm<BatchInfo>('/api/response/inspect', fd).then((info) => {
      if (cancelled) return;
      setBatchInfo(info);
      setDecisions(info.transactions.map((t) => ({ outcome: 'S', errorMessage: '', errorCode: '', values: { ...t.defaults } })));
      setFileValues(Object.fromEntries(info.format.fileFields.map((f) => [f.key, f.value ?? ''])));
    }).catch((e) => { if (!cancelled) setBatchErr(e.message); }).finally(() => { if (!cancelled) setBatchLoading(false); });
    return () => { cancelled = true; };
  }, [fromBatch, batchFile, categoryId, depository]);

  // Show the outcome of a Microsoft sign-in redirect.
  const odError = params.get('onedrive_error') || params.get('gdrive_error');
  useEffect(() => {
    if (params.get('onedrive') === 'connected' || params.get('gdrive') === 'connected') { void refresh(); params.delete('onedrive'); params.delete('gdrive'); setParams(params, { replace: true }); }
  }, [params, refresh, setParams]);

  const setChoice = (next: { op?: OperationId; cat?: string }) => {
    const p = new URLSearchParams(params);
    if (next.op) { p.set('op', next.op); p.delete('cat'); }
    if (next.cat !== undefined) p.set('cat', next.cat);
    p.delete('onedrive_error');
    setParams(p, { replace: true });
    setResult(null); setRunErr(null);
  };

  const formFor = (sel: NonNullable<WorkbookSelection>) => {
    const fd = new FormData();
    fd.append('depository', depository);
    fd.append('operation', operation);
    fd.append('category', categoryId);
    if (sel.kind === 'upload') {
      fd.append('source', 'upload');
      fd.append('lastModified', new Date(sel.file.lastModified).toISOString());
      fd.append('workbook', sel.file, sel.file.name);
    } else if (sel.kind === 'gsheets') {
      fd.append('source', 'gsheets');
      fd.append('fileId', sel.item.id);
    } else {
      fd.append('source', 'onedrive');
      fd.append('driveId', sel.item.driveId);
      fd.append('itemId', sel.item.id);
    }
    return fd;
  };

  // Inspect the workbook whenever it or the category changes (sheet presence, trade columns).
  useEffect(() => {
    setInspect(null); setInspectErr(null);
    if (!workbook || !category || category.unavailable) return;
    let cancelled = false;
    api.postForm<InspectResponse>('/api/workbook/inspect', formFor(workbook))
      .then((r) => { if (!cancelled) setInspect(r); })
      .catch((e) => { if (!cancelled) setInspectErr(e.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workbook, categoryId, operation, depository]);

  const transactions = inspect?.response?.transactions ?? 0;
  useEffect(() => { if (rejectIndex > Math.max(transactions, 1)) setRejectIndex(1); }, [transactions, rejectIndex]);

  const batchReady = Boolean(batchInfo?.matchesCategory && decisions.length === batchInfo.transactions.length);
  const canRun = Boolean(category && !category.unavailable && !running && (fromBatch ? batchReady : workbook));

  const run = async () => {
    if (!category || (!fromBatch && !workbook) || (fromBatch && !batchFile)) return;
    setRunning(true); setRunErr(null); setResult(null); setPreviewFile(null);
    let fd: FormData;
    if (fromBatch) {
      fd = new FormData();
      fd.append('depository', depository); fd.append('category', categoryId);
      fd.append('batch', batchFile!, batchFile!.name);
      fd.append('decisions', JSON.stringify(decisions));
      fd.append('fileValues', JSON.stringify(fileValues));
    } else {
      fd = formFor(workbook!);
      if (op?.supportsTestRejection && testReject) fd.append('errorIndex', String(rejectIndex));
    }
    try {
      const r = await api.postForm<GenerateResponse>(fromBatch ? '/api/response/generate' : '/api/generate', fd);
      setResult(r);
      if (r.files.length) setPreviewFile(r.files[0].name);
      if (autoDownload && r.status === 'success') r.files.forEach((f, i) => setTimeout(() => downloadBytes(f.contentBase64, f.originalName), i * 400));
    } catch (e) {
      setRunErr(e instanceof Error ? e.message : 'Generation failed.');
      if (e instanceof ApiError && (e.code === 'ONEDRIVE_SIGNIN' || e.code === 'GOOGLE_RECONNECT')) void refresh();
    } finally {
      setRunning(false);
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    }
  };

  const reset = () => { setWorkbook(null); setResult(null); setRunErr(null); setTestReject(false); setBatchFile(null); setBatchInfo(null); setDecisions([]); };

  const createResponse = (f: GenerateResponse['files'][number]) => {
    const cat = categoryId !== 'all' ? categoryId
      : depository === 'CDSL' ? CDSL_FOLDER[f.folder] ?? ''
        : NSDL_PREFIX[f.originalName.replace(/-[^-]*\.txt$/, '')] ?? '';
    navigate(`/${depository.toLowerCase()}?op=response&cat=${cat}`, { state: { batchFile: { name: f.originalName, contentBase64: f.contentBase64 } } });
  };

  const sheetInfo = useMemo(() => inspect?.sheets ?? [], [inspect]);
  const preview = result?.files.find((f) => f.name === previewFile);

  if (appError) return <main className="page"><Notice tone="err" title="The local server is not reachable">{appError} Start it with <code>npm run dev</code>.</Notice></main>;
  if (!dep || !op) return <main className="page"><Spinner /></main>;

  return (
    <>
      <Banner crumb={`${depository} · Generate files`} title={`${depository} · ${op.label}`} aside={operation === 'response' ? 'Batch file → response file, using the existing generator' : 'Excel → file, using the existing generator'} />
      <main className="page">
        {odError && <div style={{ marginBottom: 16 }}><Notice tone="err" title="Sign-in failed">{odError}</Notice></div>}

        <Section title="File type">
          <div className="tiles" role="radiogroup" aria-label="File type">
            {(Object.entries(dep.operations) as [OperationId, typeof op][]).map(([id, o]) => (
              <button key={id} type="button" role="radio" aria-checked={operation === id} className="tile" onClick={() => setChoice({ op: id })}>
                <div className="t">{o.label}</div>
                <div className="d">{o.description}</div>
              </button>
            ))}
          </div>
        </Section>

        <Section title="Transaction category">
          <div className="tiles" role="radiogroup" aria-label="Transaction category">
            {op.categories.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={categoryId === c.id} className="tile" disabled={Boolean(c.unavailable)} title={c.unavailable || undefined} onClick={() => setChoice({ cat: c.id })}>
                <div className="t">{c.label} <span className="code-chip">{c.code}</span></div>
                <div className="d">{c.unavailable ? `Not available — ${c.unavailable}` : <>Sheet “{c.sheet}”</>}</div>
              </button>
            ))}
            {op.allowAll && (
              <button type="button" role="radio" aria-checked={categoryId === 'all'} className="tile" onClick={() => setChoice({ cat: 'all' })}>
                <div className="t">All populated sheets</div>
                <div className="d">Runs the generator exactly like its command line: one file per sheet with trades. Every sheet must exist.</div>
              </button>
            )}
          </div>
        </Section>

        {operation === 'response' && (
          <Section title="Build the response from">
            <div className="segmented" role="group" aria-label="Response source">
              <button type="button" aria-pressed={respSource === 'batch'} onClick={() => { setRespSource('batch'); setResult(null); }}>Batch file (recommended)</button>
              <button type="button" aria-pressed={respSource === 'workbook'} onClick={() => { setRespSource('workbook'); setResult(null); }}>Response workbook (old way)</button>
            </div>
          </Section>
        )}

        {fromBatch && (
          <Section title="Batch file and outcomes">
            {!categoryId && <div style={{ marginBottom: 10 }}><Notice tone="info" title="Choose the transaction category above first" /></div>}
            <ResponseFromBatch file={batchFile} onFile={(f) => { setBatchFile(f); setResult(null); }} info={batchInfo} loading={batchLoading} error={batchErr}
              decisions={decisions} setDecisions={setDecisions} fileValues={fileValues} setFileValues={setFileValues}
              onSwitchCategory={(c) => setChoice({ cat: c })}
              detectedAvailable={Boolean(batchInfo && op.categories.find((c) => c.id === batchInfo.detected.category && !c.unavailable))} />
          </Section>
        )}

        {!fromBatch && <Section
          title="Input workbook"
          action={<a className="link-action" href={`/api/templates/${op.template}`}>Download blank template</a>}
        >
          <WorkbookSource value={workbook} onChange={(v) => { setWorkbook(v); setResult(null); setRunErr(null); }} maxMb={data!.limits.workbookMb} />
          <div style={{ marginTop: 10 }}>
            <WorkbookHelp depository={depository} operation={operation} categoryId={category?.sheet ? category.id : undefined} />
          </div>
        </Section>}

        {!fromBatch && workbook && category && !category.unavailable && (
          <Section title="Review before generating">
            <div className="card">
              <div className="kv">
                <div><div className="k">Depository</div><div className="v">{depository}</div></div>
                <div><div className="k">File type</div><div className="v">{op.label}</div></div>
                <div><div className="k">Category</div><div className="v">{category.label} {category.code && <span className="code-chip">{category.code}</span>}</div></div>
                <div><div className="k">Workbook</div><div className="v">{workbook.kind === 'upload' ? workbook.file.name : workbook.item.name}</div></div>
              </div>
              <hr className="divider" />
              {inspectErr && <Notice tone="err" title="The workbook cannot be used">{inspectErr}</Notice>}
              {!inspect && !inspectErr && <div className="muted small"><Spinner /> Checking workbook structure…</div>}
              {inspect && (
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Sheet</th><th>Status</th><th>Populated trade columns</th></tr></thead>
                    <tbody>
                      {sheetInfo.map((s) => (
                        <tr key={s.name}>
                          <td>{s.name}</td>
                          <td>{s.present ? <span className="badge ok">Found</span> : <span className="badge err">Missing</span>}</td>
                          <td className="mono small">{s.present ? (s.populatedColumns.join(', ') || <span className="muted">none — enter trades in column D onward</span>) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {inspect.response?.error && <div style={{ marginTop: 10 }}><Notice tone="warn" title="The generator will reject this sheet">{inspect.response.error}</Notice></div>}
                  {inspect.response?.transactions != null && <div className="small muted" style={{ marginTop: 8 }}>{inspect.response.transactions} transaction(s) will be written.</div>}
                  {inspect.source.kind !== 'upload' && <div className="small muted" style={{ marginTop: 8 }}>{inspect.source.kind === 'gsheets' ? 'Google Sheet' : 'OneDrive'} version last modified {fmtDate(inspect.source.lastModified)}; it will be fetched again when you generate.</div>}
                </div>
              )}
              {op.supportsTestRejection && (
                <>
                  <hr className="divider" />
                  <label className="checkbox">
                    <input type="checkbox" checked={testReject} onChange={(e) => setTestReject(e.target.checked)} />
                    <span>
                      Put a test rejection in the file
                      <div className="small muted">Same as answering “y” in the response CLI: the chosen transaction is written as rejected (flag R / status 99, reason 00001, or remark “TEST REJECTION” for pledges).</div>
                    </span>
                  </label>
                  {testReject && (
                    <label className="field" style={{ maxWidth: 260, marginTop: 10 }}>
                      <span>Transaction to reject</span>
                      <select className="input" value={rejectIndex} onChange={(e) => setRejectIndex(Number(e.target.value))}>
                        {Array.from({ length: Math.max(transactions, 1) }, (_, i) => <option key={i} value={i + 1}>Transaction {i + 1}</option>)}
                      </select>
                    </label>
                  )}
                </>
              )}
            </div>
          </Section>
        )}

        <div ref={resultRef} />
        {runErr && <Section title="Result"><Notice tone="err" title="Generation could not start">{runErr}</Notice></Section>}
        {result && (
          <Section title="Result" action={<button type="button" className="link-action" onClick={run} disabled={!canRun}>Run again</button>}>
            <div className="card">
              <div className="result-head">
                <StatusBadge status={result.status} />
                <h3>{result.status === 'success' ? `${result.files.length} file(s) generated` : result.status === 'partial' ? 'Some files were generated, with errors' : 'No file was generated'}</h3>
                <span className="small muted" style={{ marginLeft: 'auto' }}>
                  {result.source.kind === 'gsheets' ? 'Google Sheet' : result.source.kind === 'onedrive' ? 'OneDrive' : result.source.kind === 'batch-file' ? 'From batch file' : 'Uploaded'}: {result.source.name}{result.source.lastModified ? ` · modified ${fmtDate(result.source.lastModified)}` : ''}
                </span>
              </div>

              {result.errors.length > 0 && (
                <>
                  <hr className="divider" />
                  <ul className="err-list">
                    {result.errors.map((e, i) => (
                      <li key={i}>
                        <strong>{e.message}</strong>
                        <LocationText loc={e.location} />
                        {e.transaction != null && <div className="where">Transaction {e.transaction}{e.field ? ` · field “${e.field}”` : ''} — {fromBatch ? 'edit it in the table above, or fix the batch file' : 'check that trade column'}</div>}
                      </li>
                    ))}
                  </ul>
                  {!fromBatch && <p className="small muted" style={{ marginBottom: 0 }}>Correct the workbook in Excel, save it, then {workbook && workbook.kind !== 'upload' ? 'press Run again — the latest version is fetched automatically.' : 'choose it again (Replace) and press Run again.'}</p>}
                </>
              )}
              {result.warnings.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  {result.warnings.map((w, i) => <Notice key={i} tone="warn" title={w.message}><LocationText loc={w.location} /></Notice>)}
                </div>
              )}

              {result.files.length > 0 && (
                <>
                  <hr className="divider" />
                  <div className="card flush tbl-wrap">
                    <table className="tbl">
                      <thead><tr><th>File</th><th>Size</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
                      <tbody>
                        {result.files.map((f) => (
                          <tr key={f.name}>
                            <td><span className="mono">{f.originalName}</span>{f.folder && <div className="small muted">CLI sub-folder: {f.folder}/</div>}</td>
                            <td className="num">{fmtBytes(f.size)}</td>
                            <td style={{ textAlign: 'right' }}>
                              <div className="row" style={{ justifyContent: 'flex-end' }}>
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewFile(f.name)}>Preview</button>
                                <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadBytes(f.contentBase64, f.originalName)}>Download</button>
                                {operation === 'batch' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => createResponse(f)}>Create response</button>}
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/drive', { state: { files: [{ name: f.originalName, contentBase64: f.contentBase64 }], depository, category: categoryId === 'all' ? '' : categoryId, group: operation === 'response' ? 'manual-response' : 'manual-generated' } })}>Send to Drive</button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {depository === 'NSDL' && operation === 'batch' && (
                    <p className="small muted">The NSDL specifications name the upload file exactly <span className="mono">&lt;Batch Number&gt;.txt</span>; the generator adds a type prefix (e.g. <span className="mono">idt-0000006.txt</span>) to avoid collisions. Rename the copy you upload if the portal requires it.</p>
                  )}
                  {preview && (
                    <div style={{ marginTop: 12 }}>
                      <div className="small muted" style={{ marginBottom: 6 }}>Preview of <span className="mono">{preview.originalName}</span> — spaces shown as <span className="ws">·</span>, line endings as <span className="ws">␍␊</span></div>
                      <TextPreview text={preview.preview} />
                    </div>
                  )}
                </>
              )}

              <hr className="divider" />
              <details className="help" open={result.status !== 'success'}>
                <summary>Generator log</summary>
                <LogView logs={result.logs} />
              </details>
            </div>
          </Section>
        )}
      </main>

      <div className="action-bar">
        <div className="action-bar-inner">
          <Link to="/" className="link-action" style={{ textTransform: 'none', fontSize: 13 }}>Back to dashboard</Link>
          <label className="checkbox small muted" style={{ alignItems: 'center' }}>
            <input type="checkbox" checked={autoDownload} onChange={(e) => setAutoDownload(e.target.checked)} style={{ marginTop: 0 }} /> Download automatically
          </label>
          <span className="spacer" />
          <button type="button" className="btn btn-outline btn-wide" onClick={reset} disabled={running}>Reset</button>
          <button type="button" className="btn btn-primary btn-wide" onClick={run} disabled={!canRun}>
            {running ? <><Spinner /> Generating…</> : 'Generate and download'}
          </button>
        </div>
      </div>
    </>
  );
}
