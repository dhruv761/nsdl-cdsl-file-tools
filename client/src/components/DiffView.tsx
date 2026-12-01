import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import { diffArrays, diffChars } from 'diff';

interface Line { n: number; text: string; eol: string }
type RowKind = 'same' | 'del' | 'add' | 'chg';
interface Row { kind: RowKind; l?: Line; r?: Line }

export type DiffMode = 'exact' | 'normalized';

function splitLines(text: string, mode: DiffMode): Line[] {
  let t = text;
  if (mode === 'normalized') t = t.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const parts = t.split(/(?<=\n)/);
  if (parts.length && parts[parts.length - 1] === '') parts.pop();
  return parts.map((p, i) => {
    const eol = p.endsWith('\r\n') ? '\r\n' : p.endsWith('\n') ? '\n' : p.endsWith('\r') ? '\r' : '';
    return { n: i + 1, text: p.slice(0, p.length - eol.length), eol };
  });
}

/** Line-level diff, pairing removed/added runs into "changed" rows like Diffchecker. */
export function buildRows(left: string, right: string, mode: DiffMode): Row[] {
  const a = splitLines(left, mode);
  const b = splitLines(right, mode);
  // Exact mode compares line endings too; normalised mode compares content only (as compare.js does).
  const key = (l: Line) => (mode === 'exact' ? l.text + l.eol : l.text);
  const parts = diffArrays(a.map(key), b.map(key));
  const rows: Row[] = [];
  let i = 0;
  let j = 0;
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    const count = part.value.length;
    if (!part.added && !part.removed) {
      for (let k = 0; k < count; k++) rows.push({ kind: 'same', l: a[i++], r: b[j++] });
    } else if (part.removed) {
      const next = parts[p + 1];
      const addCount = next?.added ? next.value.length : 0;
      const paired = Math.min(count, addCount);
      for (let k = 0; k < Math.max(count, addCount); k++) {
        if (k < paired) rows.push({ kind: 'chg', l: a[i++], r: b[j++] });
        else if (k < count) rows.push({ kind: 'del', l: a[i++] });
        else rows.push({ kind: 'add', r: b[j++] });
      }
      if (addCount) p++;
    } else {
      for (let k = 0; k < count; k++) rows.push({ kind: 'add', r: b[j++] });
    }
  }
  return rows;
}

const EOL_LABEL: Record<string, string> = { '\r\n': '␍␊', '\n': '␊', '\r': '␍', '': '' };

function renderText(text: string, showWs: boolean): ReactNode {
  if (!showWs) return text;
  return text.split(/( +|\t+)/).map((seg, i) => {
    if (seg.startsWith(' ')) return <span key={i} className="ws">{'·'.repeat(seg.length)}</span>;
    if (seg.startsWith('\t')) return <span key={i} className="ws">{'→'.repeat(seg.length)}</span>;
    return <Fragment key={i}>{seg}</Fragment>;
  });
}

function Code({ line, other, side, showWs, showEol }: { line?: Line; other?: Line; side: 'l' | 'r'; showWs: boolean; showEol: boolean }) {
  if (!line) return null;
  const eol = showEol && line.eol ? <span className="eol">{EOL_LABEL[line.eol]}</span> : null;
  if (!other) return <>{renderText(line.text, showWs)}{eol}</>;
  // Character-level highlighting for changed lines; tooltips give 1-based positions.
  const parts = side === 'l' ? diffChars(line.text, other.text) : diffChars(other.text, line.text);
  let pos = 0;
  const out: ReactNode[] = [];
  parts.forEach((part, i) => {
    const isMine = side === 'l' ? !part.added : !part.removed;
    if (!isMine) return;
    const changed = side === 'l' ? part.removed : part.added;
    const start = pos + 1;
    pos += part.value.length;
    out.push(changed
      ? <mark key={i} className={side === 'l' ? 'd' : 'a'} title={`Position ${start}${part.value.length > 1 ? `–${pos}` : ''}`}>{renderText(part.value, showWs)}</mark>
      : <Fragment key={i}>{renderText(part.value, showWs)}</Fragment>);
  });
  const eolDiffers = line.eol !== other.eol;
  return <>{out}{showEol && line.eol ? <span className="eol" style={eolDiffers ? { background: side === 'l' ? 'var(--del-strong)' : 'var(--add-strong)' } : undefined}>{EOL_LABEL[line.eol]}</span> : null}</>;
}

function Ruler({ width }: { width: number }) {
  let s = '';
  for (let c = 10; c <= Math.max(width, 10); c += 10) s += String(c).padStart(10, ' ');
  return <span className="eol">{s}</span>;
}

interface Props {
  left: { name: string; text: string; label: string };
  right: { name: string; text: string; label: string };
  mode: DiffMode;
}

export function DiffView({ left, right, mode }: Props) {
  const [layout, setLayout] = useState<'split' | 'unified'>('split');
  const [showWs, setShowWs] = useState(true);
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const rows = useMemo(() => buildRows(left.text, right.text, mode), [left.text, right.text, mode]);
  const stats = useMemo(() => ({
    chg: rows.filter((r) => r.kind === 'chg').length,
    del: rows.filter((r) => r.kind === 'del').length,
    add: rows.filter((r) => r.kind === 'add').length,
  }), [rows]);
  const maxWidth = useMemo(() => Math.max(0, ...rows.map((r) => Math.max(r.l?.text.length ?? 0, r.r?.text.length ?? 0))), [rows]);
  const showEol = mode === 'exact';

  // Collapse long unchanged stretches (keep 3 lines of context) when "only changes" is on.
  type Item = { row: Row; idx: number } | { fold: number; count: number };
  const items: Item[] = useMemo(() => {
    if (!onlyChanges) return rows.map((row, idx) => ({ row, idx }));
    const keep = rows.map((r, i) => r.kind !== 'same' || rows.slice(Math.max(0, i - 3), i + 4).some((x) => x.kind !== 'same'));
    const out: Item[] = [];
    for (let i = 0; i < rows.length;) {
      if (keep[i] || expanded.has(i)) { out.push({ row: rows[i], idx: i }); i++; continue; }
      let k = i;
      while (k < rows.length && !keep[k]) k++;
      if (expanded.has(i)) { for (let x = i; x < k; x++) out.push({ row: rows[x], idx: x }); }
      else out.push({ fold: i, count: k - i });
      i = k;
    }
    return out;
  }, [rows, onlyChanges, expanded]);

  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);
  const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to || syncing.current) return;
    syncing.current = true;
    to.scrollTop = from.scrollTop;
    to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => { syncing.current = false; });
  };

  const expand = (start: number, count: number) => setExpanded((prev) => { const n = new Set(prev); for (let i = start; i < start + count; i++) n.add(i); return n; });
  const gutter = (k: RowKind, side: 'l' | 'r') => (k === 'same' ? '' : side === 'l' ? (k === 'add' ? '' : '−') : (k === 'del' ? '' : '+'));

  const side = (s: 'l' | 'r') => (
    <table className="diff-table">
      <tbody>
        <tr><td className="ln l"> </td><td className="gut" /><td className="code"><Ruler width={maxWidth} /></td></tr>
        {items.map((it, i) => {
          if ('fold' in it) return <tr key={`f${i}`} className="fold" onClick={() => expand(it.fold, it.count)}><td colSpan={3}>⋯ {it.count} unchanged line(s) — click to show</td></tr>;
          const { row } = it;
          const line = s === 'l' ? row.l : row.r;
          const other = row.kind === 'chg' ? (s === 'l' ? row.r : row.l) : undefined;
          return (
            <tr key={it.idx} className={row.kind}>
              <td className="ln l">{line?.n ?? ''}</td>
              <td className={`gut ${s === 'l' ? 'left' : 'right'}`}>{gutter(row.kind, s)}</td>
              <td className={`code ${s === 'l' ? 'left' : 'right'}${line ? '' : ' empty'}`}>
                {line ? <Code line={line} other={other} side={s} showWs={showWs} showEol={showEol} /> : ' '}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="card flush">
      <div className="diff-toolbar">
        <div className="segmented" role="group" aria-label="Layout">
          <button type="button" aria-pressed={layout === 'split'} onClick={() => setLayout('split')}>Side by side</button>
          <button type="button" aria-pressed={layout === 'unified'} onClick={() => setLayout('unified')}>Unified</button>
        </div>
        <label className="checkbox small"><input type="checkbox" checked={showWs} onChange={(e) => setShowWs(e.target.checked)} />Show spaces</label>
        <label className="checkbox small"><input type="checkbox" checked={onlyChanges} onChange={(e) => { setOnlyChanges(e.target.checked); setExpanded(new Set()); }} />Collapse unchanged lines</label>
        <div className="diff-legend" style={{ marginLeft: 'auto' }}>
          <span><span className="swatch" style={{ background: 'var(--del-strong)' }} />{stats.del + stats.chg} removed/changed</span>
          <span><span className="swatch" style={{ background: 'var(--add-strong)' }} />{stats.add + stats.chg} added/changed</span>
        </div>
      </div>
      {layout === 'split' ? (
        <>
          <div className="diff-cols">
            <div className="diff-colhead"><span className="badge neutral">{left.label}</span><span className="mono small">{left.name}</span></div>
            <div className="diff-colhead"><span className="badge info">{right.label}</span><span className="mono small">{right.name}</span></div>
          </div>
          <div className="diff-cols">
            <div className="diff-scroll" ref={leftRef} onScroll={() => sync(leftRef.current, rightRef.current)} style={{ borderRight: '1px solid var(--border)' }}>{side('l')}</div>
            <div className="diff-scroll" ref={rightRef} onScroll={() => sync(rightRef.current, leftRef.current)}>{side('r')}</div>
          </div>
        </>
      ) : (
        <div className="diff-scroll">
          <table className="diff-table">
            <tbody>
              <tr><td className="ln"> </td><td className="ln"> </td><td className="gut" /><td className="code"><Ruler width={maxWidth} /></td></tr>
              {items.flatMap((it, i) => {
                if ('fold' in it) return [<tr key={`f${i}`} className="fold" onClick={() => expand(it.fold, it.count)}><td colSpan={4}>⋯ {it.count} unchanged line(s) — click to show</td></tr>];
                const { row, idx } = it;
                const out: ReactNode[] = [];
                if (row.kind === 'same') {
                  out.push(<tr key={idx}><td className="ln">{row.l?.n}</td><td className="ln">{row.r?.n}</td><td className="gut" /><td className="code"><Code line={row.l} side="l" showWs={showWs} showEol={showEol} /></td></tr>);
                }
                if (row.l && row.kind !== 'same') {
                  out.push(<tr key={`${idx}l`} className="unified-del"><td className="ln">{row.l.n}</td><td className="ln" /><td className="gut">−</td><td className="code"><Code line={row.l} other={row.kind === 'chg' ? row.r : undefined} side="l" showWs={showWs} showEol={showEol} /></td></tr>);
                }
                if (row.r && row.kind !== 'same') {
                  out.push(<tr key={`${idx}r`} className="unified-add"><td className="ln" /><td className="ln">{row.r.n}</td><td className="gut">+</td><td className="code"><Code line={row.r} other={row.kind === 'chg' ? row.l : undefined} side="r" showWs={showWs} showEol={showEol} /></td></tr>);
                }
                return out;
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
