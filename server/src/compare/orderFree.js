// Order-independent comparison of detail records.
//
// compare.js compares record N with record N. When the same trades appear in a different
// order in the system and manual files, every shifted record is reported as different.
// This module keeps the structural records (markers, header, trailer, summary) positional
// and exact, but matches DETAIL records by content wherever they are in the file.
//
// Fields that only encode a record's position are ignored while matching, because they
// must change when records move: the NSDL detail line number and the CDSL response
// <RecNo>/<Recno>. Everything else, including CDSL <Usn> ("same as upload"), must match.

const splitLines = (text) => {
  const lines = String(text).replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
};

/** Describe the file layout: which line indexes are details and how to mask them. */
export function layoutOf(lines, depository) {
  const n = lines.length;
  if (depository === 'NSDL') {
    if (lines[0] === '{}' && lines[n - 1] === '{}' && n >= 4) {
      // Batch: {} / header / details / trailer / {}; line number at positions 10-14.
      return { kind: 'NSDL batch', fixed: [0, 1, n - 2, n - 1], details: range(2, n - 2), mask: maskSlice(9, 14), masked: 'detail line number (positions 10-14)' };
    }
    if (lines[0]?.length === 50 && lines[0].slice(7, 9) === '11') {
      // Instruction response: header / details / trailer (record type 19).
      const hasTrailer = lines[n - 1]?.slice(7, 9) === '19';
      return { kind: 'NSDL instruction response', fixed: hasTrailer ? [0, n - 1] : [0], details: range(1, hasTrailer ? n - 1 : n), mask: maskSlice(9, 14), masked: 'detail line number (positions 10-14)' };
    }
    if (lines[0]?.length === 38 && lines[0].slice(8, 10) === '01') {
      // Pledge response: header / details; line number at positions 11-16.
      return { kind: 'NSDL pledge response', fixed: [0], details: range(1, n), mask: maskSlice(10, 16), masked: 'detail line number (positions 11-16)' };
    }
    return null;
  }
  // CDSL
  const summaryAt = /^\d+~\d+~\d+$/.test(lines[n - 1] || '') ? n - 1 : -1;
  if (summaryAt >= 0) {
    // DPM6 response: detail lines, blank separator lines, then total~success~failure.
    const details = range(0, summaryAt).filter((i) => lines[i] !== '');
    const fixed = [...range(0, n).filter((i) => !details.includes(i))];
    return { kind: 'CDSL response', fixed, details, mask: (s) => s.replace(/<(RecNo|Recno)>[^<]*<\/\1>/, '<$1>·</$1>'), masked: 'record number <RecNo>/<Recno>', structural: true };
  }
  if (/^\d{6}.{6}\d{6}\d{3,5}\d{8}$/.test(lines[0] || '')) {
    return { kind: 'CDSL Common Upload', fixed: [0], details: range(1, n).filter((i) => lines[i] !== ''), mask: (s) => s, masked: null };
  }
  return null;
}

function range(from, to) { const out = []; for (let i = from; i < to; i++) out.push(i); return out; }
function maskSlice(start, end) {
  return (s) => (s.length >= end ? `${s.slice(0, start)}${'·'.repeat(end - start)}${s.slice(end)}` : s);
}

function charDiffs(a, b, mask) {
  const x = mask(a);
  const y = mask(b);
  const out = [];
  for (let c = 0; c < Math.max(x.length, y.length); c++) {
    if (x[c] !== y[c]) out.push({ position: c + 1, expected: c < a.length ? a[c] : '<END>', actual: c < b.length ? b[c] : '<END>' });
  }
  return out;
}

/**
 * Returns null when the layout is not recognised (fall back to the positional result),
 * otherwise { status, kind, masked, fixed, pairs, unmatchedSystem, unmatchedManual, alignedManualText }.
 * Record numbers in the result are 1-based line numbers in each file.
 */
export function compareIgnoringOrder(systemText, manualText, depository) {
  const sys = splitLines(systemText);
  const man = splitLines(manualText);
  const ls = layoutOf(sys, depository);
  const lm = layoutOf(man, depository);
  if (!ls || !lm || ls.kind !== lm.kind) return null;
  const mask = ls.mask;

  // Structural records: compared by position, exactly.
  const fixed = [];
  if (ls.kind === 'CDSL response') {
    // Compare the summary line; the blank-line layout depends on the success/failure split,
    // which is checked through the summary and the matched records.
    fixed.push({ label: 'Summary (total~success~failure)', system: sys[sys.length - 1], manual: man[man.length - 1] });
  } else {
    const names = ls.kind === 'NSDL batch' ? ['Opening {}', 'Header', 'Trailer', 'Closing {}'] : ls.kind === 'NSDL instruction response' ? ['Header', 'Trailer'] : ['Header'];
    ls.fixed.forEach((si, k) => {
      const mi = lm.fixed[k];
      fixed.push({ label: names[k] || 'Record', systemLine: si + 1, manualLine: mi == null ? null : mi + 1, system: sys[si], manual: mi == null ? undefined : man[mi] });
    });
  }
  for (const f of fixed) {
    f.equal = f.system === f.manual;
    f.diffs = f.equal || f.manual === undefined ? [] : charDiffs(f.system, f.manual, (s) => s);
  }

  // Detail records: exact match (after masking positional fields) anywhere in the file.
  const freeManual = new Map(); // masked text -> queue of manual indexes
  for (const mi of lm.details) {
    const key = mask(man[mi]);
    if (!freeManual.has(key)) freeManual.set(key, []);
    freeManual.get(key).push(mi);
  }
  const pairs = [];
  const leftoverSys = [];
  for (const si of ls.details) {
    const q = freeManual.get(mask(sys[si]));
    if (q?.length) pairs.push({ system: si, manual: q.shift(), identical: true });
    else leftoverSys.push(si);
  }
  const leftoverMan = [...freeManual.values()].flat().sort((a, b) => a - b);

  // Leftovers: pair each with the most similar remaining record so differences are shown.
  const usedMan = new Set();
  for (const si of leftoverSys) {
    let best = null;
    for (const mi of leftoverMan) {
      if (usedMan.has(mi)) continue;
      const d = charDiffs(sys[si], man[mi], mask);
      if (!best || d.length < best.diffs.length) best = { mi, diffs: d };
    }
    if (best) { usedMan.add(best.mi); pairs.push({ system: si, manual: best.mi, identical: false, diffs: best.diffs }); }
  }
  const unmatchedSystem = leftoverSys.filter((si) => !pairs.some((p) => p.system === si)).map((i) => i + 1);
  const unmatchedManual = leftoverMan.filter((mi) => !usedMan.has(mi)).map((i) => i + 1);
  pairs.sort((a, b) => a.system - b.system);

  // Manual file re-ordered to the system's detail order, for an aligned diff view.
  const eol = /\r\n/.test(manualText) ? '\r\n' : '\n';
  const alignedDetails = [...pairs.map((p) => man[p.manual]), ...unmatchedManual.map((n) => man[n - 1])];
  const aligned = [...man];
  const slots = [...lm.details];
  slots.forEach((slot, k) => { aligned[slot] = alignedDetails[k] ?? ''; });
  if (alignedDetails.length > slots.length) aligned.splice(slots[slots.length - 1] + 1, 0, ...alignedDetails.slice(slots.length));

  const moved = pairs.filter((p) => p.identical && ls.details.indexOf(p.system) !== lm.details.indexOf(p.manual)).length;
  const ok = fixed.every((f) => f.equal) && pairs.every((p) => p.identical) && !unmatchedSystem.length && !unmatchedManual.length;
  return {
    status: ok ? 'pass' : 'fail',
    kind: ls.kind,
    masked: ls.masked,
    fixed,
    pairs: pairs.map((p) => ({ system: p.system + 1, manual: p.manual + 1, identical: p.identical, moved: ls.details.indexOf(p.system) !== lm.details.indexOf(p.manual), diffs: p.diffs || [] })),
    moved,
    unmatchedSystem,
    unmatchedManual,
    alignedManualText: aligned.join(eol) + (/\r?\n$/.test(manualText) ? eol : ''),
  };
}

/** Plain-text report in the same style as compare.js, for the order-ignored result. */
export function orderFreeReport(r, systemName, manualName) {
  const v = (s) => JSON.stringify(s === ' ' ? '<SPACE>' : s);
  const lines = [
    'FIXED-WIDTH FILE COMPARISON REPORT — DETAIL ORDER IGNORED',
    '=========================================================',
    `Expected file: ${systemName}`,
    `Actual file:   ${manualName}`,
    `Layout: ${r.kind}`,
    `Matching: detail records are matched by content wherever they are in the file${r.masked ? `, ignoring the ${r.masked}` : ''}.`,
    'Structural records (markers, header, trailer, summary) are compared by position.',
    '',
    `Detail records — system: ${r.pairs.length + r.unmatchedSystem.length}, manual: ${r.pairs.length + r.unmatchedManual.length}`,
    `Same trade, same position: ${r.pairs.filter((p) => p.identical && !p.moved).length}`,
    `Same trade, different position: ${r.pairs.filter((p) => p.identical && p.moved).length}`,
    `Trades with differences: ${r.pairs.filter((p) => !p.identical).length}`,
    `Missing from manual file: ${r.unmatchedSystem.length}`,
    `Extra in manual file: ${r.unmatchedManual.length}`,
    `Structural records with differences: ${r.fixed.filter((f) => !f.equal).length}`,
    `Overall result: ${r.status === 'pass' ? 'PASS — all trades match (order ignored)' : 'FAIL — discrepancies found'}`,
    '',
    'Details (line numbers are 1-based lines in each file; positions are 1-based characters):',
  ];
  for (const f of r.fixed) {
    if (f.equal) lines.push(`${f.label} | system line ${f.systemLine ?? '-'} | manual line ${f.manualLine ?? '-'} | Same`);
    else {
      lines.push(`${f.label} | system line ${f.systemLine ?? '-'} | manual line ${f.manualLine ?? '-'} | DIFFERENT`);
      for (const d of f.diffs) lines.push(`    Position: ${d.position} | Expected: ${v(d.expected)} | Actual: ${v(d.actual)}`);
    }
  }
  for (const p of r.pairs) {
    if (p.identical) lines.push(`Detail | system line ${p.system} | manual line ${p.manual} | ${p.moved ? 'Same trade, different position' : 'Same'}`);
    else {
      lines.push(`Detail | system line ${p.system} | manual line ${p.manual} (closest match) | DIFFERENT`);
      for (const d of p.diffs) lines.push(`    Position: ${d.position} | Expected: ${v(d.expected)} | Actual: ${v(d.actual)}`);
    }
  }
  for (const n of r.unmatchedSystem) lines.push(`Detail | system line ${n} | MISSING from manual file`);
  for (const n of r.unmatchedManual) lines.push(`Detail | manual line ${n} | EXTRA in manual file`);
  return `${lines.join('\n')}\n`;
}
