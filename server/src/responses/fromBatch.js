// Build a response file from a BATCH file instead of a hand-filled response workbook.
//
//   batch file ──parse──▶ fields ──map + user decisions──▶ response template (in memory)
//              ──▶ existing, unmodified response generator (readInputWorkbook + makeResponse)
//
// Field sources follow the NSDL / CDSL response specifications:
//   • "Same as uploaded / as in the upload file"   → copied from the batch file
//   • static values (Upload Type, flags, record types) → fixed by the spec
//   • values the depository assigns (NSDL internal IDs, CDSL transaction id, pledge value,
//     settlement date, timestamps)                   → editable defaults
//   • outcome and error details                     → chosen by the user per transaction
import { findCategory } from '../catalog.js';
import { badRequest } from '../lib/errors.js';
import { fillTemplate } from '../lib/templateFill.js';
import { parseBatchFile } from './batchParse.js';
import { systemNow } from '../generators/systemDates.js';

const pad = (s, w) => String(s ?? '').padStart(w, '0');

// ---- Per-format description of what the user can set --------------------------------
// fileFields: one value for the whole response; rowFields: optional per-transaction values.
// error: which failure details the format supports.
function formatFor(parsed) {
  if (parsed.depository === 'NSDL' && (parsed.type === '904' || parsed.type === '925')) {
    const t = systemNow();
    return {
      kind: 'nsdl-instruction',
      error: { message: null, code: { label: 'Rejection reason code(s)', help: 'Up to 4 five-digit NSDL codes, comma-separated (e.g. 00012). Blank = 00000.', max: 23 } },
      fileFields: [
        { key: 'responseDate', label: 'Response creation date', help: 'YYYYMMDD — system date', value: t.ymd, pattern: '^\\d{8}$' },
        { key: 'responseTime', label: 'Response creation time', help: 'HHMM (24-hour) — system time', value: t.hm, pattern: '^\\d{4}$' },
        { key: 'statusDateTime', label: 'Acceptance / rejection date-time', help: 'YYYYMMDDHHMMSS — system date-time, used for every record', value: t.ymdhms, pattern: '^\\d{14}$' },
        { key: 'instructionId', label: 'Internal Instruction ID', help: 'Assigned by NSDL; the same for the entire file (15 digits)', value: pad(parsed.header.batch, 15), pattern: '^\\d{1,15}$' },
      ],
      rowFields: [
        { key: 'transactionId', label: 'Internal Transaction ID', help: 'Assigned by NSDL; unique per record (15 digits)', pattern: '^\\d{1,15}$' },
      ],
    };
  }
  if (parsed.depository === 'NSDL') {
    return {
      kind: 'nsdl-pledge',
      error: { message: { label: 'Remark', help: 'Response remark, max 20 characters (optional).', max: 20 }, code: null },
      fileFields: [],
      rowFields: [],
    };
  }
  const pledge = parsed.type === '7C' || parsed.type === '7U';
  return {
    kind: 'cdsl',
    error: {
      message: { label: 'Error description', help: 'CDSL <ErrorMsg>, max 240 characters', max: 240 },
      code: { label: 'Error code', help: 'CDSL <Error>, max 16 characters', max: 16 },
    },
    fileFields: [
      // CDSL spec: "date of file generation in DDMMYYYY format" → today, from the system clock.
      { key: 'businessDate', label: 'Business date', help: `DDMMYYYY — today's date (response generation); the batch was ${parsed.header.businessDate}`, value: systemNow().dmy, pattern: '^\\d{8}$' },
    ],
    rowFields: [
      { key: 'recordNumber', label: 'Record number', help: 'Given by CDSL; defaults to the record position', pattern: '^\\d{1,6}$' },
      { key: 'transactionId', label: 'Transaction id', help: 'Returned by CDSL (optional)', max: 16 },
      { key: 'settlementDate', label: pledge ? 'Pledge accept / settlement date' : 'Settlement date', help: 'DDMMYYYY (optional)', pattern: '^(\\d{8})?$' },
      ...(pledge ? [{ key: 'pledgeValue', label: 'Pledge value', help: 'Amount CDSL returns for the quantity invoked (optional)', max: 18 }] : []),
      { key: 'remarks', label: 'Remarks', help: 'Remarks returned by CDSL (optional)', max: 100 },
    ],
  };
}

/** Defaults for the per-transaction editable fields. */
function rowDefaults(parsed, t) {
  if (parsed.depository === 'NSDL') {
    // Unique per record: batch + line number, zero-padded to 15 digits.
    return parsed.type === '904' || parsed.type === '925' ? { transactionId: pad(`${parsed.header.batch}${t.line}`, 15) } : {};
  }
  const g = t.tags;
  return {
    recordNumber: String(t.n),
    transactionId: '',
    settlementDate: g.Excdt || g.Dt || '',
    ...(parsed.type === '7C' || parsed.type === '7U' ? { pledgeValue: g.Invamt || '' } : {}),
    remarks: '',
  };
}

/** What the UI shows for each transaction (read-only, from the batch file). */
function summary(parsed, t) {
  if (parsed.depository === 'NSDL') {
    const to = t.destination?.clientCode ? `IDT → ${t.destination.clientCode}` : t.destination ? `→ ${t.destination.dpId} / ${t.destination.clientId}` : `Pledgor ${t.pledgor.dpId} / ${t.pledgor.clientId}`;
    return { ISIN: t.isin, Quantity: t.quantity, Reference: t.reference || t.speedEId, Counterparty: to, 'Execution date': t.executionDate };
  }
  const g = t.tags;
  return {
    USN: g.Usn, ISIN: g.ISIN, Quantity: g.Qty || g.Prtqty || '', Reference: g.Ref || g.Ctrptyref || '',
    Counterparty: g.CtrPty || g.Ctrpty || (g.Brkr ? `NSDL ${g.Brkr}${g.Clnt ? ` / ${g.Clnt}` : ''}` : ''),
  };
}

export function describeBatch({ depository, category: categoryId, buffer }) {
  const parsed = parseBatchFile(depository, buffer);
  const found = findCategory(depository, 'response', categoryId);
  const format = formatFor(parsed);
  return {
    depository,
    detected: { category: parsed.category, label: parsed.typeLabel },
    matchesCategory: parsed.category === categoryId,
    selectedAvailable: Boolean(found && !found.category.unavailable),
    header: parsed.header,
    format,
    transactions: parsed.transactions.map((t) => ({ n: t.n, summary: summary(parsed, t), defaults: rowDefaults(parsed, t) })),
  };
}

// ---- Validation of user input (whitelisted keys only) -------------------------------
function cleanDecisions(format, parsed, decisions, fileValues) {
  if (!Array.isArray(decisions) || decisions.length !== parsed.transactions.length) {
    throw badRequest(`Choose Success or Fail for all ${parsed.transactions.length} transaction(s).`);
  }
  const file = {};
  for (const f of format.fileFields) {
    const v = String(fileValues?.[f.key] ?? f.value ?? '').trim();
    if (f.pattern && !new RegExp(f.pattern).test(v)) throw badRequest(`${f.label}: "${v}" is not valid (${f.help}).`);
    file[f.key] = v;
  }
  const rows = decisions.map((d, i) => {
    const n = i + 1;
    const outcome = d?.outcome === 'F' ? 'F' : d?.outcome === 'S' ? 'S' : null;
    if (!outcome) throw badRequest(`Transaction ${n}: choose Success or Fail.`);
    const msg = String(d.errorMessage ?? '').trim();
    const code = String(d.errorCode ?? '').trim();
    if (format.error.message && msg.length > format.error.message.max) throw badRequest(`Transaction ${n}: ${format.error.message.label} exceeds ${format.error.message.max} characters.`);
    if (format.error.code && code.length > format.error.code.max) throw badRequest(`Transaction ${n}: ${format.error.code.label} is too long.`);
    const values = { ...rowDefaults(parsed, parsed.transactions[i]) };
    for (const f of format.rowFields) {
      if (d.values?.[f.key] === undefined) continue;
      const v = String(d.values[f.key]).trim();
      if (f.pattern && !new RegExp(f.pattern).test(v)) throw badRequest(`Transaction ${n}: ${f.label} "${v}" is not valid (${f.help}).`);
      if (f.max && v.length > f.max) throw badRequest(`Transaction ${n}: ${f.label} exceeds ${f.max} characters.`);
      values[f.key] = v;
    }
    return { outcome, msg: outcome === 'F' ? msg : '', code: outcome === 'F' ? code : '', values };
  });
  return { file, rows };
}

function reasonCodes(code, n) {
  const codes = code ? code.split(/[\s,;]+/).filter(Boolean) : [];
  if (codes.length > 4) throw badRequest(`Transaction ${n}: at most 4 rejection reason codes.`);
  for (const c of codes) if (!/^\d{1,5}$/.test(c)) throw badRequest(`Transaction ${n}: reason code "${c}" must be up to 5 digits.`);
  return [0, 1, 2, 3].map((i) => (codes[i] ? codes[i].padStart(5, '0') : ''));
}

// ---- Mapping to the response templates (labels exactly as in server/templates) -------
function toTemplateRows(parsed, file, rows) {
  const h = parsed.header;
  const count = String(parsed.transactions.length);
  if (parsed.depository === 'NSDL' && (parsed.type === '904' || parsed.type === '925')) {
    return parsed.transactions.map((t, i) => {
      const r = rows[i];
      const [c1, c2, c3, c4] = reasonCodes(r.code, t.n);
      return {
        'Batch Number': h.batch, 'DP ID': h.dpId, 'Client ID': h.clientId, // same as uploaded
        'Total Number of Detail Records': count,
        'Response Creation Date': file.responseDate, 'Response Creation Time': file.responseTime,
        Quantity: t.quantity, 'Internal Reference Number': t.reference,
        'Internal Transaction ID': r.values.transactionId.padStart(15, '0'), 'Internal Instruction ID': file.instructionId.padStart(15, '0'),
        Status: r.outcome === 'S' ? '10' : '99',
        'Instruction Acceptance/Rejection Date Time': file.statusDateTime,
        'Rejection Reason Code 1': c1, 'Rejection Reason Code 2': c2, 'Rejection Reason Code 3': c3, 'Rejection Reason Code 4': c4,
      };
    });
  }
  if (parsed.depository === 'NSDL') {
    const accepted = String(rows.filter((r) => r.outcome === 'S').length);
    return parsed.transactions.map((t, i) => ({
      'Batch Number': h.batch, 'Pledgee DP ID': h.dpId, 'Pledgee Client ID': h.clientId,
      'Total Number of Detail Records': count, 'Number of Accepted Records': accepted,
      ISIN: t.isin, Quantity: t.quantity, 'Execution Date': t.executionDate,
      'Accept/Reject Flag': rows[i].outcome === 'S' ? 'A' : 'R', Remark: rows[i].msg, 'SPEED-e Instruction ID': t.speedEId,
    }));
  }
  return parsed.transactions.map((t, i) => {
    const g = t.tags;
    const r = rows[i];
    const base = {
      'Outcome (S/F)': r.outcome, 'Error Description': r.msg, 'Error Code': r.code,
      'Record number in the file': r.values.recordNumber, 'ISIN': g.ISIN,
      'Transaction id / Sender Txn Ref No / DRN / PSN / FRN': r.values.transactionId,
      'Unique Serial NO (USN)': g.Usn,
    };
    if (parsed.type === '5') {
      return {
        ...base, 'Upload Type': '05', 'From BO id': g.Bnfcry, 'To BO id': g.CtrPty, Quantity: g.Qty,
        'Internal reference number': g.Ref, 'Business date / Off-Market Transaction Date': file.businessDate,
        'Buy or Sell flag': g.Flg, 'Settlement date': r.values.settlementDate,
        'Reason code for the Trade / freeze reason code': g.Rsn, 'Transaction/TXN electronic flag': g.Txnelflg,
        'Pledge/Transaction Remarks': r.values.remarks,
      };
    }
    if (parsed.type === '4') {
      return {
        ...base, 'Upload Type': '04', 'From BO id': g.Bnfcry, Quantity: g.Qty,
        'Internal reference number': g.Ref, 'Business date/ Off-Market Transaction Date': file.businessDate,
        'Buy or Sell flag': g.Flg, 'Settlement date': r.values.settlementDate, 'Reason code for the trade': g.Rsn,
        'NSDL DPID Client ID': g.Brkr, 'Transaction/TXN electronic flag': g.Txnelflg,
        'Pledge/Transaction Remarks': r.values.remarks,
      };
    }
    // 07/C confiscation (07/U shares the same source tags).
    const q = g.Prtqty || g.Qty || '';
    return {
      ...base, 'Upload Type': '07', 'From BO id / Pledgor BO': g.Bnfcry, 'To BO id / Pledgee BO': g.Ctrpty, Quantity: q,
      'Internal reference number': g.Ctrptyref, 'Business date / Off market transaction date': file.businessDate,
      'Settlement date/pledge accept date': r.values.settlementDate,
      'Pledge Type / Transaction Type': g.Pldgtp, 'Pledge Sub Type': g.Subtp, 'Pledge Value': r.values.pledgeValue,
      'Pledge Remarks': r.values.remarks,
      // Rejected quantity: none when accepted, the full quantity when rejected.
      'Rejected quantity / Unpledge/Confiscate Part Quantity': r.outcome === 'S' ? '0' : q,
      'Pledge/Transaction Remarks': r.values.remarks,
    };
  });
}

/** Returns { workbookBuffer, parsed } ready for the existing response generator. */
export function buildResponseWorkbook({ depository, category: categoryId, buffer, decisions, fileValues }) {
  const found = findCategory(depository, 'response', categoryId);
  if (!found) throw badRequest('Choose a response category.');
  if (found.category.unavailable) throw badRequest(found.category.unavailable);
  const parsed = parseBatchFile(depository, buffer);
  if (parsed.category !== categoryId) {
    throw badRequest(`This batch file contains ${parsed.typeLabel} transactions, but the ${found.category.label} response was selected.`, { code: 'CATEGORY_MISMATCH' });
  }
  const format = formatFor(parsed);
  const { file, rows } = cleanDecisions(format, parsed, decisions, fileValues);
  const template = found.op.template;
  const workbookBuffer = fillTemplate(template, { [found.category.sheet]: toTemplateRows(parsed, file, rows) });
  return { workbookBuffer, parsed };
}
