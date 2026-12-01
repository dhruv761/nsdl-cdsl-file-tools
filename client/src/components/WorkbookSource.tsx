import { useEffect, useRef, useState } from 'react';
import { api, fmtBytes, fmtDate, type DriveItem, type SheetItem, ApiError } from '../lib/api';
import { useAppState } from '../lib/appState';
import { Notice, Spinner } from './ui';

export type WorkbookSelection =
  | { kind: 'upload'; file: File }
  | { kind: 'gsheets'; item: SheetItem }
  | { kind: 'onedrive'; item: DriveItem }
  | null;

interface Props {
  value: WorkbookSelection;
  onChange: (v: WorkbookSelection) => void;
  maxMb: number;
}

type Tab = 'upload' | 'gsheets' | 'onedrive';

export function WorkbookSource({ value, onChange, maxMb }: Props) {
  const { data } = useAppState();
  const showSheets = Boolean(data?.gdrive.connected || data?.gdrive.canConnect || data?.gdrive.authMode);
  const showOneDrive = Boolean(data?.onedrive.configured);
  const [tab, setTab] = useState<Tab>(value?.kind ?? (data?.gdrive.connected ? 'gsheets' : 'upload'));
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <div className="segmented" role="group" aria-label="Workbook source">
          {showSheets && <button type="button" aria-pressed={tab === 'gsheets'} onClick={() => setTab('gsheets')}>Google Sheets</button>}
          <button type="button" aria-pressed={tab === 'upload'} onClick={() => setTab('upload')}>Upload .xlsx</button>
          {showOneDrive && <button type="button" aria-pressed={tab === 'onedrive'} onClick={() => setTab('onedrive')}>OneDrive</button>}
        </div>
        <span className="muted small">max {maxMb} MB · the source sheet is never modified</span>
      </div>
      {tab === 'upload' && <UploadPanel value={value?.kind === 'upload' ? value.file : null} onFile={(file) => onChange(file ? { kind: 'upload', file } : null)} maxMb={maxMb} />}
      {tab === 'gsheets' && <GoogleSheetsPanel value={value?.kind === 'gsheets' ? value.item : null} onItem={(item) => onChange(item ? { kind: 'gsheets', item } : null)} />}
      {tab === 'onedrive' && <OneDrivePanel value={value?.kind === 'onedrive' ? value.item : null} onItem={(item) => onChange(item ? { kind: 'onedrive', item } : null)} />}
    </div>
  );
}

function GoogleSheetsPanel({ value, onItem }: { value: SheetItem | null; onItem: (i: SheetItem | null) => void }) {
  const { data, refresh } = useAppState();
  const status = data?.gdrive;
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [items, setItems] = useState<SheetItem[] | null>(null);
  const [q, setQ] = useState('');

  const load = async (term = '') => {
    setErr(null); setItems(null);
    try { setItems((await api.get<{ items: SheetItem[] }>(`/api/gsheets/list?q=${encodeURIComponent(term)}`)).items); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not list Google Sheets.'); setItems([]); }
  };
  useEffect(() => { if (browsing) void load(); }, [browsing]);

  if (!status) return null;
  if (!status.connected) {
    if (status.canConnect) {
      const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
      return (
        <div className="row">
          <a className="btn btn-outline" href={`/api/gdrive/oauth/start?returnTo=${returnTo}`}>Connect Google</a>
          <span className="small muted">Connect the Google account that owns the sheets and the Drive folders (one time). The token stays on this computer.</span>
        </div>
      );
    }
    return <Notice tone="warn" title="Google is not configured on this server">{status.problems.join(' ')} See README → Google. Until then, download the sheet as .xlsx and use <strong>Upload .xlsx</strong>.</Notice>;
  }

  const resolve = async () => {
    setBusy(true); setErr(null);
    try { onItem(await api.postJson<SheetItem>('/api/gsheets/resolve', { link })); setLink(''); }
    catch (e) {
      setErr(e instanceof Error ? e.message : 'The link could not be used.');
      if (e instanceof ApiError && e.code === 'GOOGLE_RECONNECT') void refresh();
    } finally { setBusy(false); }
  };

  if (value) {
    return (
      <div className="file-pill">
        <div className="file-icon">{value.kind === 'google-sheet' ? 'GS' : 'XLSX'}</div>
        <div>
          <div className="name">{value.name}</div>
          <div className="small muted">{value.kind === 'google-sheet' ? 'Google Sheet' : 'Excel file in Drive'} · last modified {fmtDate(value.lastModified)}. The latest version is fetched each time you generate.</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => onItem(null)}>Change</button>
      </div>
    );
  }

  return (
    <div>
      <div className="row">
        <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="Paste the Google Sheets link (https://docs.google.com/spreadsheets/d/…)" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && link.trim()) void resolve(); }} />
        <button type="button" className="btn btn-outline" disabled={!link.trim() || busy} onClick={resolve}>{busy ? <Spinner /> : 'Use link'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => setBrowsing((b) => !b)}>{browsing ? 'Hide list' : 'Choose from Drive'}</button>
      </div>
      {browsing && (
        <div style={{ marginTop: 12 }}>
          <input className="input" style={{ marginBottom: 8 }} placeholder="Search sheets by name, press Enter" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void load(q); }} />
          <div className="picker-list">
            {items === null && <div style={{ padding: 12 }} className="muted"><Spinner /> Loading…</div>}
            {items?.length === 0 && <div style={{ padding: 12 }} className="muted small">No Google Sheets or .xlsx files found.</div>}
            {items?.map((it) => (
              <button type="button" key={it.id} onClick={() => { onItem(it); setBrowsing(false); }}>
                <span className="file-icon" style={{ width: 26, height: 26, fontSize: 9 }}>{it.kind === 'google-sheet' ? 'GS' : 'XLSX'}</span>
                <span>{it.name}</span>
                <span className="meta">{fmtDate(it.lastModified)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {err && <div style={{ marginTop: 10 }}><Notice tone="err" title="Could not use this Google Sheet">{err}</Notice></div>}
    </div>
  );
}

function UploadPanel({ value, onFile, maxMb }: { value: File | null; onFile: (f: File | null) => void; maxMb: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const accept = (f?: File | null) => {
    setErr(null);
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setErr('Choose an .xlsx workbook.'); return; }
    if (f.size > maxMb * 1048576) { setErr(`The workbook is larger than ${maxMb} MB.`); return; }
    onFile(f);
  };

  return (
    <div>
      {value ? (
        <div className="file-pill">
          <div className="file-icon">XLSX</div>
          <div>
            <div className="name">{value.name}</div>
            <div className="small muted">{fmtBytes(value.size)} · modified {fmtDate(new Date(value.lastModified).toISOString())}</div>
          </div>
          <div className="row" style={{ marginLeft: 'auto' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => input.current?.click()}>Replace</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onFile(null)}>Remove</button>
          </div>
        </div>
      ) : (
        <div
          className={`dropzone${drag ? ' drag' : ''}`}
          role="button" tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current?.click(); }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); accept(e.dataTransfer.files?.[0]); }}
        >
          <strong>Drop the Excel workbook here</strong> or <span style={{ color: 'var(--brand-600)', fontWeight: 600 }}>browse</span>
          <div className="small muted" style={{ marginTop: 4 }}>After correcting the workbook in Excel, save it and choose it again.</div>
        </div>
      )}
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden
        onChange={(e) => { accept(e.target.files?.[0]); e.target.value = ''; }} />
      {err && <div style={{ marginTop: 10 }}><Notice tone="err" title={err} /></div>}
    </div>
  );
}

function OneDrivePanel({ value, onItem }: { value: DriveItem | null; onItem: (i: DriveItem | null) => void }) {
  const { data, refresh } = useAppState();
  const status = data?.onedrive;
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);

  if (!status) return null;
  if (!status.configured) {
    return (
      <Notice tone="warn" title="OneDrive is not configured on this server">
        An administrator must register a Microsoft Entra app and set <code>MS_CLIENT_ID</code>, <code>MS_CLIENT_SECRET</code> and <code>MS_TENANT_ID</code> in <code>server/.env</code> (see README → OneDrive).
        Until then, use <strong>Upload workbook</strong>.
      </Notice>
    );
  }
  if (!status.signedIn) {
    const returnTo = encodeURIComponent(window.location.pathname);
    return (
      <div className="row">
        <a className="btn btn-outline" href={`/api/onedrive/login?returnTo=${returnTo}`}>Sign in with Microsoft</a>
        <span className="small muted">Sign in to choose a private workbook from your OneDrive or SharePoint. Tokens stay on the local server.</span>
      </div>
    );
  }

  const resolve = async () => {
    setBusy(true); setErr(null);
    try { onItem(await api.postJson<DriveItem>('/api/onedrive/resolve', { link })); setLink(''); }
    catch (e) {
      setErr(e instanceof Error ? e.message : 'The link could not be resolved.');
      if (e instanceof ApiError && e.code === 'ONEDRIVE_SIGNIN') void refresh();
    } finally { setBusy(false); }
  };

  const logout = async () => { await api.postJson('/api/onedrive/logout', {}); onItem(null); void refresh(); };

  return (
    <div>
      <div className="row small muted" style={{ marginBottom: 10 }}>
        Signed in as <strong style={{ color: 'var(--ink)' }}>{status.account?.username}</strong>
        <button type="button" className="link-action" onClick={logout}>Sign out</button>
      </div>
      {value && (
        <div className="file-pill" style={{ marginBottom: 12 }}>
          <div className="file-icon">XLSX</div>
          <div>
            <div className="name">{value.name}</div>
            <div className="small muted">OneDrive · last modified {fmtDate(value.lastModified)} · {fmtBytes(value.size)}. The latest version is fetched each time you generate.</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => onItem(null)}>Change</button>
        </div>
      )}
      {!value && (
        <>
          <div className="row">
            <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="Paste a OneDrive or SharePoint link to the workbook" value={link} onChange={(e) => setLink(e.target.value)} />
            <button type="button" className="btn btn-outline" disabled={!link.trim() || busy} onClick={resolve}>{busy ? <Spinner /> : 'Use link'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setBrowsing((b) => !b)}>{browsing ? 'Hide browser' : 'Browse OneDrive'}</button>
          </div>
          {browsing && <OneDriveBrowser onPick={(i) => { onItem(i); setBrowsing(false); }} />}
        </>
      )}
      {err && <div style={{ marginTop: 10 }}><Notice tone="err" title="Could not use this OneDrive item">{err} You can also download the workbook and use <strong>Upload workbook</strong>.</Notice></div>}
    </div>
  );
}

type Crumb = { label: string; driveId?: string; itemId?: string; view?: 'shared' };

function OneDriveBrowser({ onPick }: { onPick: (i: DriveItem) => void }) {
  const [trail, setTrail] = useState<Crumb[]>([{ label: 'My files' }]);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const here = trail[trail.length - 1];

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setErr(null);
    const params = new URLSearchParams();
    if (here.view) params.set('view', here.view);
    if (here.driveId && here.itemId) { params.set('driveId', here.driveId); params.set('itemId', here.itemId); }
    api.get<{ items: DriveItem[] }>(`/api/onedrive/browse?${params}`)
      .then((r) => { if (!cancelled) setItems(r.items); })
      .catch((e) => { if (!cancelled) setErr(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [here]);

  const search = async () => {
    if (!q.trim()) return;
    setLoading(true); setErr(null);
    try { setItems((await api.get<{ items: DriveItem[] }>(`/api/onedrive/search?q=${encodeURIComponent(q)}`)).items); setTrail([{ label: 'My files' }, { label: `Search “${q}”` }]); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Search failed.'); }
    finally { setLoading(false); }
  };

  return (
    <div style={{ marginTop: 12 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="segmented">
          <button type="button" aria-pressed={!here.view && trail.length === 1} onClick={() => setTrail([{ label: 'My files' }])}>My files</button>
          <button type="button" aria-pressed={trail[0]?.view === 'shared'} onClick={() => setTrail([{ label: 'Shared with me', view: 'shared' }])}>Shared with me</button>
        </div>
        <input className="input" style={{ flex: 1, minWidth: 160 }} placeholder="Search workbooks" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void search(); }} />
      </div>
      <div className="small muted" style={{ marginBottom: 6 }}>
        {trail.map((c, i) => (
          <span key={i}>{i > 0 && ' / '}
            {i < trail.length - 1 ? <button type="button" className="link-action" style={{ textTransform: 'none', fontSize: 12 }} onClick={() => setTrail(trail.slice(0, i + 1))}>{c.label}</button> : c.label}
          </span>
        ))}
      </div>
      {err && <Notice tone="err" title={err} />}
      <div className="picker-list">
        {loading && <div style={{ padding: 12 }} className="muted"><Spinner /> Loading…</div>}
        {!loading && !items.length && <div style={{ padding: 12 }} className="muted small">No folders or .xlsx workbooks here.</div>}
        {!loading && items.map((it) => (
          <button type="button" key={`${it.driveId}:${it.id}`} onClick={() => (it.isFolder ? setTrail([...trail, { label: it.name, driveId: it.driveId, itemId: it.id }]) : onPick(it))}>
            <span className={`file-icon${it.isFolder ? ' txt' : ''}`} style={{ width: 26, height: 26, fontSize: 9 }}>{it.isFolder ? 'DIR' : 'XLSX'}</span>
            <span>{it.name}</span>
            <span className="meta">{it.isFolder ? '' : `${fmtDate(it.lastModified)} · ${fmtBytes(it.size)}`}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
