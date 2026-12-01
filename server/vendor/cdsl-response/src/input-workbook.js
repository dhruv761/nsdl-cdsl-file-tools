import XLSX from 'xlsx';

const SHEETS = {
  'BO-to-BO (05)': { type: '05', fields: [
    ['Record number in the file', 'recordNumber'], ['Upload Type', 'uploadType'], ['Settlement id', 'settlementId'],
    ['From BO id', 'fromBoId'], ['To BO id', 'toBoId'], ['ISIN', 'isin'], ['Quantity', 'quantity'],
    ['Internal reference number', 'reference'], ['Business date / Off-Market Transaction Date', 'businessDate'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN', 'transactionId'], ['Buy or Sell flag', 'flag'],
    ['Settlement date', 'settlementDate'], ['Settle status flag', 'settleStatus'],
    ['Reason code for the Trade / freeze reason code', 'reasonCode'], ['Counter Settlement Id', 'counterSettlementId'],
    ['Transaction/TXN electronic flag', 'transactionElectronicFlag'],
    ['Pledge/Transaction Remarks', 'remarks'], ['Unique Serial NO (USN)', 'usn'],
  ] },
  'IDT (04)': { type: '04', fields: [
    ['Record number in the file', 'recordNumber'], ['Upload Type', 'uploadType'], ['Settlement id', 'settlementId'],
    ['From BO id', 'fromBoId'], ['ISIN', 'isin'], ['Quantity', 'quantity'], ['Internal reference number', 'reference'],
    ['Business date/ Off-Market Transaction Date', 'businessDate'], ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN', 'transactionId'],
    ['Buy or Sell flag', 'flag'], ['Settlement date', 'settlementDate'], ['Reason code for the trade', 'reasonCode'],
    ['NSDL DPID Client ID', 'nsdlDpId'], ['Counter Settlement Id', 'counterSettlementId'],
    ['Transaction/TXN electronic flag', 'transactionElectronicFlag'],
    ['Pledge/Transaction Remarks', 'remarks'], ['Unique Serial NO (USN)', 'usn'],
  ] },
  'Pledge Invocation (07-C)': { type: '07/C', fields: [
    ['Record number in the file', 'recordNumber'], ['Upload Type', 'uploadType'], ['From BO id / Pledgor BO', 'fromBoId'],
    ['To BO id / Pledgee BO', 'toBoId'], ['ISIN', 'isin'], ['Quantity', 'quantity'], ['Internal reference number', 'reference'],
    ['Business date / Off market transaction date', 'businessDate'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN', 'transactionId'],
    ['Settlement date/pledge accept date', 'settlementDate'], ['Pledge Type / Transaction Type', 'pledgeType'],
    ['Pledge Sub Type', 'pledgeSubType'], ['Pledge Value', 'pledgeValue'], ['Pledge Remarks', 'pledgeRemarks'],
    ['Rejected quantity / Unpledge/Confiscate Part Quantity', 'rejectedQuantity'], ['Pledge/Transaction Remarks', 'remarks'],
    ['Unique Serial NO (USN)', 'usn'],
  ] },
  'Pledge Release (07-U)': { type: '07/U', fields: [
    ['Record number in the file', 'recordNumber'], ['Upload Type', 'uploadType'], ['From BO id / Pledgor BO', 'fromBoId'],
    ['To BO id / Pledgee BO', 'toBoId'], ['ISIN', 'isin'], ['Quantity', 'quantity'], ['Internal reference number', 'reference'],
    ['Business date', 'businessDate'], ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN', 'transactionId'],
    ['Pledge Type / Transaction Type', 'pledgeType'], ['Pledge Sub Type', 'pledgeSubType'], ['Pledge Remarks', 'pledgeRemarks'],
    ['Pledge Value', 'pledgeValue'], ['Rejected quantity / Unpledge/Confiscate Part Quantity', 'rejectedQuantity'],
    ['Unique Serial NO (USN)', 'usn'],
  ] },
};
const REQUIRED = {
  '05': ['recordNumber', 'uploadType', 'fromBoId', 'toBoId', 'isin', 'quantity', 'reference', 'businessDate', 'flag', 'usn'],
  '04': ['recordNumber', 'uploadType', 'fromBoId', 'isin', 'quantity', 'reference', 'businessDate', 'flag', 'usn'],
  '07/C': ['recordNumber', 'uploadType', 'fromBoId', 'toBoId', 'isin', 'quantity', 'reference', 'businessDate', 'pledgeType', 'pledgeSubType', 'usn'],
  '07/U': ['recordNumber', 'uploadType', 'fromBoId', 'toBoId', 'isin', 'quantity', 'reference', 'businessDate', 'pledgeType', 'pledgeSubType'],
};

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const value = (v) => v == null ? '' : String(v).trim();
export function listInputSheets(filePath) {
  const workbook = XLSX.readFile(filePath, { cellDates: false, raw: false });
  return Object.keys(SHEETS).filter((name) => Boolean(workbook.Sheets[name]));
}

export function readInputWorkbook(filePath, selected) {
  const config = SHEETS[selected];
  if (!config) throw new Error(`Unsupported CDSL response sheet “${selected}”.`);
  const workbook = XLSX.readFile(filePath, { cellDates: false, raw: false });
  const sheet = workbook.Sheets[selected];
  if (!sheet) throw new Error(`Workbook does not contain a supported sheet named ${selected}.`);
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  const labels = new Map();
  rows.forEach((row, idx) => { const label = value(row[0]); if (label) labels.set(norm(label), idx); });
  const records = [];
  const maxCol = Math.max(0, ...rows.map((row) => row.length));
  for (let col = 3; col < maxCol; col += 1) {
    const record = { type: config.type, outcome: '', sourceSheet: selected };
    for (const [label, key] of config.fields) {
      const row = labels.get(norm(label));
      record[key] = row == null ? '' : value(rows[row][col]);
    }
    const outcomeRow = labels.get(norm('Outcome (S/F)'));
    const errorRow = labels.get(norm('Error Description'));
    const codeRow = labels.get(norm('Error Code'));
    record.outcome = outcomeRow == null ? '' : value(rows[outcomeRow][col]).toUpperCase();
    record.errorMessage = errorRow == null ? '' : value(rows[errorRow][col]);
    record.errorCode = codeRow == null ? '' : value(rows[codeRow][col]);
    const fieldValues = config.fields.map(([, key]) => record[key]);
    if ([...fieldValues, record.outcome, record.errorMessage, record.errorCode].every((v) => !value(v))) continue;
    if (!record.outcome && record.errorMessage) record.outcome = 'F';
    if (!record.outcome && record.errorCode) record.outcome = 'F';
    if (!record.outcome) throw new Error(`${selected}, trade ${col - 2}: Outcome (S/F) is required.`);
    if (!['S', 'F'].includes(record.outcome)) throw new Error(`${selected}, trade ${col - 2}: Outcome must be S or F.`);
    if (record.uploadType && record.uploadType !== (config.type.startsWith('07/') ? '07' : config.type)) {
      throw new Error(`${selected}, trade ${col - 2}: Upload Type must be ${config.type.startsWith('07/') ? '07' : config.type}.`);
    }
    record.uploadType = config.type.startsWith('07/') ? '07' : config.type;
    const missing = REQUIRED[config.type].filter((key) => !record[key]);
    if (missing.length) throw new Error(`${selected}, trade ${col - 2}: missing required response field(s): ${missing.join(', ')}.`);
    if (record.quantity && !/^\d{1,12}(?:\.\d{1,3})?$/.test(record.quantity)) throw new Error(`${selected}, trade ${col - 2}: Quantity must have up to 12 integer and 3 decimal digits.`);
    if (record.errorMessage.length > 240) throw new Error(`${selected}, trade ${col - 2}: Error Description exceeds 240 characters.`);
    if (record.errorCode.length > 16) throw new Error(`${selected}, trade ${col - 2}: Error Code exceeds 16 characters.`);
    records.push(record);
  }
  if (!records.length) throw new Error(`No response values found in ${selected}; enter trades in columns D onward.`);
  return records;
}
