import { useEffect, useState } from 'react';
import { api, fmtDate, type HistoryItem } from '../lib/api';
import { Banner, Notice, Section, Spinner, StatusBadge } from '../components/ui';
import { useAppState } from '../lib/appState';

export function HistoryList({ limit = 50, compact = false }: { limit?: number; compact?: boolean }) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.get<{ items: HistoryItem[] }>(`/api/history?limit=${limit}`).then((r) => setItems(r.items)).catch((e) => setErr(e.message)); }, [limit]);
  if (err) return <Notice tone="err" title={err} />;
  if (!items) return <div className="muted"><Spinner /></div>;
  if (!items.length) return <div className="card muted small">No activity yet. Generated files, comparisons and Drive uploads appear here.</div>;
  return (
    <div className="card flush tbl-wrap">
      <table className="tbl">
        <thead><tr><th>When</th><th>Activity</th><th>Status</th>{!compact && <th>Files / links</th>}</tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(i.at)}</td>
              <td>
                <div style={{ fontWeight: 600 }}>{i.title}</div>
                {i.source && <div className="small muted">{i.source.kind === 'gsheets' ? 'Google Sheet' : i.source.kind === 'onedrive' ? 'OneDrive' : 'Upload'}: {i.source.name}</div>}
              </td>
              <td>{i.type === 'drive-upload' ? <span className="badge info">Uploaded</span> : <StatusBadge status={i.status} />}</td>
              {!compact && (
                <td className="small">
                  {i.files?.map((f) => <div key={f.name}><a href={`/api/runs/${i.id}/files/${encodeURIComponent(f.name)}`} download={f.originalName || f.name} className="mono">{f.originalName || f.name}</a></div>)}
                  {i.links?.map((l) => <div key={l.link}><a href={l.link} target="_blank" rel="noreferrer noopener">{l.name}</a></div>)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HistoryPage() {
  const { data } = useAppState();
  return (
    <>
      <Banner crumb="Activity" title="Recent activity" aside="Stored locally on this computer" />
      <main className="page">
        {data?.hosted && <div style={{ marginBottom: 16 }}><Notice tone="info" title="History is temporary on the hosted version">Each server instance keeps its own short-lived history, so entries and re-downloads can disappear. Download files (or send them to Drive) right after generating.</Notice></div>}
        <Section title="Generation, comparison and upload history"><HistoryList limit={100} /></Section>
      </main>
    </>
  );
}
