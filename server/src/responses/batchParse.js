// Reads NSDL / CDSL batch (upload) files back into fields, using the positions and tags
// of the technical specifications (NSDL BO-BO/IDT and Pledge specs; CDSL Common Upload
// spec / DP 178). Used to build response files from a batch file instead of a workbook.
import { badRequest } from '../lib/errors.js';

const lines = (text) => {
  const all = String(text).replace(/^﻿/, '').split(/\r\n|\n|\r/);
  if (all.length && all[all.length - 1] === '') all.pop();
  return all;
};
// 1-based inclusive positions, exactly as written in the specs.
const at = (rec, from, to) => rec.slice(from - 1, to);

/** 15-digit 12+3 quantity → plain decimal text (000000001000125 → 1000.125). */
export function qty15ToText(q) {
  if (!/^\d{15}$/.test(q)) throw badRequest(`Quantity "${q}" is not a 15-digit 12+3 value.`);
  const whole = String(BigInt(q.slice(0, 12)));
  const frac = q.slice(12).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

const NSDL_DETAIL_TYPES = {
  904: { category: 'bo-bo', length: 600, label: 'BO-to-BO (904)' },
  925: { category: 'idt', length: 600, label: 'IDT (925)' },
  910: { category: 'pledge-invocation', length: 300, label: 'Pledge Invocation (910)' },
  911: { category: 'pledge-closure', length: 138, label: 'Pledge Closure (911)' },
};

/** NSDL fixed-width batch: {} / 50-char header / details / 150-char trailer / {}. */
export function parseNsdlBatch(text) {
  const recs = lines(text);
  if (recs[0] !== '{}' || recs[recs.length - 1] !== '{}') throw badRequest('This is not an NSDL batch file: the first and last lines must be {}.');
  if (recs.length < 5) throw badRequest('The NSDL batch file has no detail records.');
  const header = recs[1];
  if (header.length !== 50) throw badRequest(`NSDL header record must be 50 characters; found ${header.length}.`);
  const headerType = at(header, 8, 9);
  const details = recs.slice(2, -2);
  const types = new Set(details.map((d) => at(d, 15, 17)));
  if (types.size !== 1) throw badRequest(`The batch mixes transaction types (${[...types].join(', ')}); one response file covers one type.`);
  const type = [...types][0];
  const meta = NSDL_DETAIL_TYPES[type];
  if (!meta) throw badRequest(`Unsupported NSDL transaction type "${type}". Supported: 904, 925, 910, 911.`);
  const batch = at(header, 1, 7);
  const out = {
    depository: 'NSDL', type, category: meta.category, typeLabel: meta.label,
    header: {
      batch, recordType: headerType,
      dpId: at(header, 16, 23).trim(), clientId: at(header, 24, 31).trim(),
      detailCount: Number(at(header, 32, 36)), creationDate: at(header, 37, 44), creationTime: at(header, 45, 48),
    },
    transactions: [],
  };
  details.forEach((d, i) => {
    const n = i + 1;
    if (d.length !== meta.length) throw badRequest(`Detail record ${n} is ${d.length} characters; ${meta.label} details are ${meta.length}.`);
    if (at(d, 1, 7) !== batch) throw badRequest(`Detail record ${n} has batch ${at(d, 1, 7)}, but the header has ${batch}.`);
    const common = { line: at(d, 10, 14), speedEId: '', reference: '' };
    let t;
    if (type === '904' || type === '925') {
      // BO-BO / IDT detail (600): ISIN 26-37, Quantity 38-52, Execution Date 62-69,
      // destination 70-93, Internal Reference 94-113 (spec section 4 / BO-BO section).
      t = {
        ...common,
        isin: at(d, 26, 37).trim(),
        quantity: qty15ToText(at(d, 38, 52)),
        executionDate: at(d, 62, 69),
        destination: type === '925'
          ? { clientCode: at(d, 70, 85).trim(), otherDepositoryId: at(d, 86, 93).trim() }
          : { dpId: at(d, 70, 77).trim(), clientId: at(d, 78, 85).trim() },
        reference: at(d, 94, 113).trim(),
      };
    } else if (type === '910') {
      // Pledge Invocation detail (300): SPEED-e 19-27, ISIN 28-39, Qty 40-54,
      // Pledgor DP 55-62, Pledgor Client 63-70, Execution Date 71-78.
      t = {
        ...common, speedEId: at(d, 19, 27), isin: at(d, 28, 39).trim(), quantity: qty15ToText(at(d, 40, 54)),
        pledgor: { dpId: at(d, 55, 62).trim(), clientId: at(d, 63, 70).trim() }, executionDate: at(d, 71, 78),
      };
    } else {
      // Pledge Closure detail (138): SPEED-e 19-27, ISIN 28-39, Qty 40-54, Closure type 55,
      // Execution Date 56-63, Pledgor DP 72-79, Pledgor Client 80-87, Reference 88-122.
      t = {
        ...common, speedEId: at(d, 19, 27), isin: at(d, 28, 39).trim(), quantity: qty15ToText(at(d, 40, 54)),
        executionDate: at(d, 56, 63), pledgor: { dpId: at(d, 72, 79).trim(), clientId: at(d, 80, 87).trim() },
        reference: at(d, 88, 122).trim(),
      };
    }
    out.transactions.push({ n, ...t });
  });
  return out;
}

const tagRe = /<([A-Za-z][A-Za-z0-9]*)>(.*?)<\/\1>/g;
const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** CDSL Common Upload: common header line, then one XML-tagged line per transaction. */
export function parseCdslBatch(text) {
  const recs = lines(text).filter((l) => l.trim() !== '');
  if (recs.length < 2) throw badRequest('The CDSL batch file needs a common header line and at least one detail line.');
  const header = recs[0];
  // DP ID (6) + Operator ID (6) + Total No. of Records (6) + File Extension (3–5) + Business Date (8).
  const m = /^(\d{6})(.{6})(\d{6})(\d{3,5})(\d{8})$/.exec(header);
  if (!m) throw badRequest('The first line is not a CDSL common header (DP ID, Operator ID, record count, serial, business date).');
  const details = recs.slice(1).map((line, i) => {
    const tags = {};
    for (const t of line.matchAll(tagRe)) if (!(t[1] in tags)) tags[t[1]] = unescapeXml(t[2]);
    if (!tags.Tp) throw badRequest(`Detail line ${i + 1} has no <Tp> tag.`);
    return { n: i + 1, tags };
  });
  const kinds = new Set(details.map(({ tags }) => (tags.Tp === '7' ? `7${tags.Pldgtp || ''}` : tags.Tp)));
  if (kinds.size !== 1) throw badRequest(`The batch mixes upload types (${[...kinds].join(', ')}); one response file covers one type.`);
  const kind = [...kinds][0];
  const KIND = {
    5: { category: 'bo-bo', label: 'BO-to-BO (05)' },
    4: { category: 'idt', label: 'IDT (04)' },
    '7C': { category: 'pledge-invocation', label: 'Pledge Invocation / Confiscation (07/C)' },
    '7U': { category: 'pledge-release', label: 'Un-pledge / Pledge Release (07/U)' },
  }[kind];
  if (!KIND) throw badRequest(`Unsupported CDSL upload type "${kind}".`);
  return {
    depository: 'CDSL', type: kind, category: KIND.category, typeLabel: KIND.label,
    header: { dpId: m[1], operatorId: m[2].trim(), totalRecords: Number(m[3]), serial: m[4], businessDate: m[5] },
    transactions: details.map(({ n, tags }) => ({ n, tags })),
  };
}

export function parseBatchFile(depository, buffer) {
  const text = buffer.toString('utf8');
  return depository === 'CDSL' ? parseCdslBatch(text) : parseNsdlBatch(text);
}
