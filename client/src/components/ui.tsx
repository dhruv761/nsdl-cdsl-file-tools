import type { ReactNode } from 'react';
import type { LogLine, ErrorLocation } from '../lib/api';

export function Banner({ crumb, title, aside }: { crumb: string; title: string; aside?: ReactNode }) {
  return (
    <div className="banner">
      <div className="banner-inner">
        <div>
          <div className="crumb">{crumb}</div>
          <h1>{title}</h1>
        </div>
        {aside && <div className="aside">{aside}</div>}
      </div>
    </div>
  );
}

export function Section({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PencilIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

export function Notice({ tone, title, children }: { tone: 'info' | 'warn' | 'err' | 'ok'; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`notice ${tone}`} role={tone === 'err' ? 'alert' : 'status'}>
      <div>
        {title && <strong>{title}</strong>}
        {children && <div className="body small" style={{ marginTop: title ? 2 : 0 }}>{children}</div>}
      </div>
    </div>
  );
}

export function Spinner() { return <span className="spinner" aria-hidden="true" />; }

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    success: ['ok', 'Generated'], pass: ['ok', 'Pass'], partial: ['warn', 'Partially generated'],
    failed: ['err', 'Failed'], fail: ['err', 'Fail'], error: ['err', 'Error'],
  };
  const [tone, label] = map[status] || ['neutral', status];
  return <span className={`badge ${tone}`}>{label}</span>;
}

export function LogView({ logs }: { logs: LogLine[] }) {
  if (!logs.length) return null;
  return (
    <div className="logs" aria-label="Generator log">
      {logs.map((l, i) => <div key={i} className={`l ${l.level}`}>{l.text}</div>)}
    </div>
  );
}

export function LocationText({ loc }: { loc: ErrorLocation | null }) {
  if (!loc) return null;
  const parts: ReactNode[] = [<span key="s">Sheet “{loc.sheet}”</span>];
  if (loc.field) parts.push(<span key="f">field “{loc.field}”</span>);
  if (loc.row) parts.push(<span key="r">row {loc.row}</span>);
  if (loc.column) parts.push(<span key="c">column {loc.column}{loc.columnCertain ? '' : ' (only populated trade column)'}</span>);
  return (
    <div className="where">
      {parts.reduce<ReactNode[]>((acc, p, i) => (i ? [...acc, ' · ', p] : [p]), [])}
      {loc.cell && <> · cell <span className="cellref">{loc.cell}</span></>}
    </div>
  );
}

/** Show a fixed-width/text file with spaces made visible (whitespace is data here). */
export function TextPreview({ text, showWhitespace = true }: { text: string; showWhitespace?: boolean }) {
  const lines = text.split(/(?<=\n)/);
  return (
    <pre className="preview">
      {lines.map((line, i) => {
        const eol = line.endsWith('\r\n') ? '␍␊' : line.endsWith('\n') ? '␊' : '';
        const body = line.replace(/\r?\n$/, '');
        return (
          <span key={i}>
            {showWhitespace ? body.split(/( +)/).map((seg, j) => (seg.startsWith(' ') ? <span key={j} className="ws">{'·'.repeat(seg.length)}</span> : seg)) : body}
            {showWhitespace && eol && <span className="ws">{eol}</span>}
            {'\n'}
          </span>
        );
      })}
    </pre>
  );
}
