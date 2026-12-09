import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { api, bytesToFile, fmtBytes, fmtDate, ApiError, type FolderList, type HistoryItem, type UploadResult } from '../lib/api';
import { useAppState } from '../lib/appState';
import { Banner, Notice, Section, Spinner } from '../components/ui';

interface Prefill { files?: { name: string; contentBase64: string }[]; depository?: string; category?: string; group?: string }
type Picked = { kind: 'local'; file: File } | { kind: 'run'; runId: string; name: string; label: string; size: number };
type Folder = { id: string; name: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Hints used only to pre-select one of YOUR existing folders; nothing is hard-coded.
const GROUP_HINTS: Record<string, (n: string) => boolean> = {
  'manual-generated': (n) => n.includes('manual') && n.includes('gen'),
  'system-generated': (n) => n.includes('system') || n.includes('sysgen'),
  'manual-response': (n) => n.includes('response'),
};
const CATEGORY_HINTS: Record<string, (n: string) => boolean> = {
  'bo-bo': (n) => n.includes('bobo') || n.includes('botobo'),
  idt: (n) => n.includes('idt') || n.includes('interdepository'),
  'pledge-invocation': (n) => n.includes('invocation') || n.includes('confiscation'),
  'pledge-closure': (n) => n.includes('closure') && !n.includes('release'),
  'pledge-release': (n) => n.includes('release') || n.includes('unpledge'),
};
const LEVELS = ['File group', 'Depository', 'Transaction category'];

function formatDate(iso: string, fmt: string) {
  const [y, m, d] = iso.split('-');
  return y ? fmt.replace('YYYY', y).replace('MM', m).replace('DD', d) : '';
}

const folderCache = new Map<string, Promise<FolderList>>();
const loadFolders = (parentId: string) => {
  const key = parentId || 'root';
  if (!folderCache.has(key)) {
    const p = api.get<FolderList>(`/api/gdrive/folders?parentId=${encodeURIComponent(parentId)}`);
    p.catch(() => folderCache.delete(key));
    folderCache.set(key, p);
  }
  return folderCache.get(key)!;
};

/** One level of the folder tree: lists the real sub-folders of `parentId`. */
function FolderSelect({ label, parentId, value, hint, onChange }: { label: string; parentId: string; value: Folder | null; hint?: (n: string) => boolean; onChange: (f: Folder | null) => void }) {
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { refresh } = useAppState();
  useEffect(() => {
    let cancelled = false;
    setFolders(null); setErr(null);
    loadFolders(parentId).then((r) => {
      if (cancelled) return;
      setFolders(r.folders);
      if (!value && hint) {
        const matches = r.folders.filter((f) => hint(norm(f.name)));
        if (matches.length === 1) onChange(matches[0]);
      }
    }).catch((e) => {
      if (cancelled) return;
      setErr(e.message);
      // Expired Google sign-in: reload the status so the page shows "Reconnect Google".
      if (e instanceof ApiError && e.code === 'GOOGLE_RECONNECT') { folderCache.clear(); void refresh(); }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentId]);
  return (
    <label className="field">
      <span>{label}</span>
      {err ? <Notice tone="err" title={err} /> : (
        <select className="input" value={value?.id ?? ''} disabled={!folders} onChange={(e) => onChange(folders?.find((f) => f.id === e.target.value) ?? null)}>
          <option value="">{folders ? (folders.length ? 'Choose…' : 'No sub-folders here') : 'Loading…'}</option>
          {folders?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      )}
    </label>
  );
}

export function DrivePage() {
  const { data, refresh } = useAppState();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const prefill = (location.state || {}) as Prefill;
  const status = data?.gdrive;
  const dateFmt = data?.driveDateFormat || 'DD-MM-YYYY';

  const [path, setPath] = useState<(Folder | null)[]>([null, null, null]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [dateMode, setDateMode] = useState<'date' | 'existing' | 'custom' | 'none'>('date');
  const [existingDate, setExistingDate] = useState<Folder | null>(null);
  const [customFolder, setCustomFolder] = useState('');
  const [dateFolders, setDateFolders] = useState<Folder[] | null>(null);
  const [conflict, setConflict] = useState<'keep-both' | 'replace'>('keep-both');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [recent, setRecent] = useState<HistoryItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const connected = params.get('gdrive') === 'connected';
  const connectErr = params.get('gdrive_error');
  useEffect(() => { if (connected) { folderCache.clear(); void refresh(); } }, [connected, refresh]);

  // "Send to Drive" hands over the generated bytes directly, so it works even when the
  // server keeps no history (hosted). The recent list below is a best-effort extra.
  const prefillFiles = prefill.files;
  useEffect(() => {
    if (prefillFiles?.length) setPicked(prefillFiles.map((f) => ({ kind: 'local' as const, file: bytesToFile(f.contentBase64, f.name) })));
  }, [prefillFiles]);
  useEffect(() => {
    api.get<{ items: HistoryItem[] }>('/api/history?limit=30')
      .then((r) => setRecent(r.items.filter((i) => i.type === 'generate' && i.files?.length)))
      .catch(() => {});
  }, []);

  const setLevel = (i: number, f: Folder | null) => setPath((p) => [...p.slice(0, i), f, ...p.slice(i + 1).map(() => null)]);
  const hints = [
    prefill.group ? GROUP_HINTS[prefill.group] : undefined,
    prefill.depository ? (n: string) => n.includes(prefill.depository!.toLowerCase()) : undefined,
    prefill.category ? CATEGORY_HINTS[prefill.category] : undefined,
  ];

  // Existing date folders under the chosen category; pick today's if it already exists.
  const category = path[2];
  const dateName = formatDate(date, dateFmt);
  useEffect(() => {
    setDateFolders(null); setExistingDate(null);
    if (!category) return;
    loadFolders(category.id).then((r) => setDateFolders(r.folders)).catch(() => setDateFolders([]));
  }, [category]);
  const sameNameExists = dateFolders?.find((f) => f.name === dateName);

  const target = useMemo(() => {
    if (!category) return null;
    const base = path.filter(Boolean) as Folder[];
    if (dateMode === 'existing') return existingDate ? { folderId: existingDate.id, newFolderName: '', labels: [...base.map((f) => f.name), existingDate.name] } : null;
    if (dateMode === 'none') return { folderId: category.id, newFolderName: '', labels: base.map((f) => f.name) };
    const name = dateMode === 'custom' ? customFolder.trim() : dateName;
    return name ? { folderId: category.id, newFolderName: name, labels: base.map((f) => f.name) } : null;
  }, [category, path, dateMode, existingDate, customFolder, dateName]);

  const addLocal = (files: FileList | null) => {
    if (!files) return;
    const max = (data?.limits.textFileMb ?? 5) * 1048576;
    const next = [...picked];
    for (const f of Array.from(files)) {
      if (f.size > max) { setErr(`${f.name} is larger than ${data?.limits.textFileMb} MB.`); continue; }
      next.push({ kind: 'local', file: f });
    }
    setPicked(next.slice(0, 10));
  };

  const upload = async () => {
    if (!target) return;
    setBusy(true); setErr(null); setResult(null);
    const fd = new FormData();
    fd.append('folderId', target.folderId);
    if (target.newFolderName) fd.append('newFolderName', target.newFolderName);
    fd.append('folderPath', JSON.stringify(target.labels));
    fd.append('conflict', conflict);
    if (prefill.depository) fd.append('depository', prefill.depository);
    if (prefill.category) fd.append('category', prefill.category);
    picked.forEach((p) => { if (p.kind === 'local') fd.append('files', p.file, p.file.name); });
    fd.append('runFiles', JSON.stringify(picked.flatMap((p) => (p.kind === 'run' ? [{ runId: p.runId, name: p.name }] : []))));
    try {
      const r = await api.postForm<UploadResult>('/api/gdrive/upload', fd);
      setResult(r); setPicked([]);
      if (r.createdFolder && category) { folderCache.delete(category.id); setDateFolders(null); loadFolders(category.id).then((x) => setDateFolders(x.folders)).catch(() => {}); }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Upload failed.');
      if (e instanceof ApiError && e.code === 'GOOGLE_RECONNECT') void refresh();
    } finally { setBusy(false); }
  };

  const copy = async (link: string) => { await navigator.clipboard.writeText(link); setCopied(link); setTimeout(() => setCopied(null), 1500); };
  const canUpload = Boolean(status?.configured && picked.length && target && !busy);
  const disconnect = async () => { await api.postJson('/api/gdrive/disconnect', {}); folderCache.clear(); void refresh(); };

  return (
    <>
      <Banner crumb="Sharing" title="Google Drive uploads" aside="Upload into your existing folders and copy the link" />
      <main className="page">
        {connected && <div style={{ marginBottom: 16 }}><Notice tone="ok" title="Google account connected" /></div>}
        {connectErr && <div style={{ marginBottom: 16 }}><Notice tone="err" title="Google connection failed">{connectErr}</Notice></div>}
        {status && !status.configured && (
          <div style={{ marginBottom: 20 }}>
            {status.needsConnect || (status.canConnect && !status.connected)
              ? (
                <Notice tone="warn" title={status.tokenExpired ? 'Your Google connection has expired' : 'Connect your Google account'}>
                  {status.tokenExpired
                    ? 'Google ended the saved sign-in (while the OAuth app is in "Testing", Google does this every 7 days). Sign in again with the account that owns the Drive folders and sheets.'
                    : 'The Google client is set up. Connect the account that owns the Drive folders and sheets (one time).'}
                  <div style={{ marginTop: 10 }}>
                    <a className="btn btn-primary btn-sm" href="/api/gdrive/oauth/start?returnTo=%2Fdrive" onClick={() => setParams({})}>{status.tokenExpired ? 'Reconnect Google' : 'Connect Google'}</a>
                  </div>
                </Notice>
              )
              : <Notice tone="warn" title="Google Drive uploads are not configured">{status.problems.join(' ')} See README → Google. Generation and comparison keep working; nothing is uploaded until this is set up.</Notice>}
          </div>
        )}
        {status?.configured && (
          <div className="row small muted" style={{ marginBottom: 12 }}>
            Connected with Google ({status.authMode === 'oauth' ? 'your account' : 'service account'}).
            {status.canConnect && <a className="link-action" href="/api/gdrive/oauth/start?returnTo=%2Fdrive">Reconnect</a>}
            {status.canDisconnect && <button type="button" className="link-action" onClick={disconnect}>Disconnect</button>}
          </div>
        )}

        {status?.configured && (
          <Section title="Destination — your existing Drive folders">
            <div className="card">
              <div className="grid-3">
                {LEVELS.map((label, i) => (
                  <FolderSelect key={`${i}-${i === 0 ? 'root' : path[i - 1]?.id ?? 'none'}`} label={label}
                    parentId={i === 0 ? '' : path[i - 1]?.id ?? ''} value={path[i]} hint={hints[i]}
                    onChange={(f) => setLevel(i, f)} />
                )).filter((_, i) => i === 0 || path[i - 1])}
              </div>

              {category && (
                <>
                  <hr className="divider" />
                  <div className="small muted" style={{ marginBottom: 8 }}>Date folder inside “{category.name}”</div>
                  <div className="grid-2">
                    <div>
                      <label className="checkbox small"><input type="radio" name="dm" checked={dateMode === 'date'} onChange={() => setDateMode('date')} />
                        <span>Folder for date <input className="input" type="date" style={{ width: 160, height: 32, marginLeft: 6 }} value={date} onChange={(e) => { setDate(e.target.value); setDateMode('date'); }} />
                          <div className="muted">“{dateName}” — {sameNameExists ? 'already exists, files go into it' : 'will be created'}</div></span>
                      </label>
                      <label className="checkbox small" style={{ marginTop: 8 }}><input type="radio" name="dm" checked={dateMode === 'custom'} onChange={() => setDateMode('custom')} />
                        <span>New folder named <input className="input" style={{ width: 230, height: 32, marginLeft: 6 }} placeholder="e.g. Test File 7 - 01-12-2026" value={customFolder} onFocus={() => setDateMode('custom')} onChange={(e) => setCustomFolder(e.target.value)} /></span>
                      </label>
                    </div>
                    <div>
                      <label className="checkbox small"><input type="radio" name="dm" checked={dateMode === 'existing'} onChange={() => setDateMode('existing')} />
                        <span>Existing folder
                          <select className="input" style={{ marginTop: 4, height: 32 }} value={existingDate?.id ?? ''} disabled={!dateFolders?.length} onChange={(e) => { setExistingDate(dateFolders?.find((f) => f.id === e.target.value) ?? null); setDateMode('existing'); }}>
                            <option value="">{dateFolders ? (dateFolders.length ? 'Choose…' : 'none yet') : 'Loading…'}</option>
                            {dateFolders?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                          </select>
                        </span>
                      </label>
                      <label className="checkbox small" style={{ marginTop: 8 }}><input type="radio" name="dm" checked={dateMode === 'none'} onChange={() => setDateMode('none')} />
                        <span>No date folder — upload straight into “{category.name}”</span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              <hr className="divider" />
              <div className="small muted">Upload to</div>
              <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>
                {target ? [...target.labels, target.newFolderName].filter(Boolean).join(' / ') : 'Choose the folders above'}
              </div>
              <div className="row small" style={{ marginTop: 10 }}>
                <span className="muted">If a file with the same name exists:</span>
                <label className="checkbox"><input type="radio" name="conflict" checked={conflict === 'keep-both'} onChange={() => setConflict('keep-both')} /> keep both</label>
                <label className="checkbox"><input type="radio" name="conflict" checked={conflict === 'replace'} onChange={() => setConflict('replace')} /> replace its content</label>
              </div>
              <div className="small muted" style={{ marginTop: 8 }}>Sharing: {status.sharing}</div>
            </div>
          </Section>
        )}

        <Section title="Files" action={<button type="button" className="link-action" onClick={() => input.current?.click()}>Add from computer</button>}>
          <div className="card">
            {picked.length === 0 && <div className="muted small">No files selected. Add a local file (e.g. a system-generated or response file), or pick one generated in this app below.</div>}
            {picked.map((p, i) => (
              <div key={i} className="file-pill" style={{ marginTop: i ? 8 : 0 }}>
                <div className="file-icon txt">TXT</div>
                <div>
                  <div className="name mono">{p.kind === 'local' ? p.file.name : p.label}</div>
                  <div className="small muted">{p.kind === 'local' ? `From computer · ${fmtBytes(p.file.size)}` : `Generated in this app · ${fmtBytes(p.size)}`}</div>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setPicked(picked.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
            <input ref={input} type="file" multiple hidden onChange={(e) => { addLocal(e.target.files); e.target.value = ''; }} />
            {recent.length > 0 && (
              <details className="help" style={{ marginTop: 14 }}>
                <summary>Pick from recently generated files</summary>
                <div className="picker-list">
                  {recent.flatMap((r) => (r.files || []).map((f) => (
                    <button type="button" key={`${r.id}/${f.name}`} onClick={() => setPicked([...picked, { kind: 'run' as const, runId: r.id, name: f.name, label: f.originalName || f.name, size: f.size }].slice(0, 10))}>
                      <span className="mono">{f.originalName || f.name}{f.folder ? ` (${f.folder})` : ""}</span>
                      <span className="meta">{r.title} · {fmtDate(r.at)}</span>
                    </button>
                  )))}
                </div>
              </details>
            )}
          </div>
        </Section>

        {err && <div style={{ marginBottom: 16 }}><Notice tone="err" title="Upload failed">{err}</Notice></div>}
        {result && (
          <Section title="Uploaded" action={result.folderLink ? <a className="link-action" href={result.folderLink} target="_blank" rel="noreferrer noopener">Open folder in Drive</a> : undefined}>
            <div className="card">
              <div className="small muted">Folder: <span className="mono">{result.folderPath}</span>{result.createdFolder ? ' (new folder created)' : ''} · {result.sharing}</div>
              <div className="card flush tbl-wrap" style={{ marginTop: 10 }}>
                <table className="tbl">
                  <thead><tr><th>File</th><th>Link</th><th /></tr></thead>
                  <tbody>
                    {result.files.map((f) => (
                      <tr key={f.id}>
                        <td className="mono">{f.name}{f.replaced && <span className="badge neutral" style={{ marginLeft: 8 }}>replaced</span>}</td>
                        <td style={{ wordBreak: 'break-all' }}><a href={f.link} target="_blank" rel="noreferrer noopener">{f.link}</a></td>
                        <td><button type="button" className="btn btn-outline btn-sm" onClick={() => copy(f.link)}>{copied === f.link ? 'Copied' : 'Copy link'}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Section>
        )}
      </main>
      <div className="action-bar">
        <div className="action-bar-inner">
          <span className="small muted">{picked.length} file(s) selected</span>
          <span className="spacer" />
          <button type="button" className="btn btn-primary btn-wide" disabled={!canUpload} onClick={upload}>{busy ? <><Spinner /> Uploading…</> : 'Upload and get link'}</button>
        </div>
      </div>
    </>
  );
}
