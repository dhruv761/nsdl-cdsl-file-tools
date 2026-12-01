import XLSX from 'xlsx';

const SHEETS = {
  'BO-to-BO': { kind: 'instruction', type: '904', rows: {
    'Batch Number': 'batch', 'DP ID': 'dpId', 'Client ID': 'clientId', 'Quantity': 'quantity',
    'Total Number of Detail Records': 'detailCount', 'Response Creation Date': 'responseDate',
    'Response Creation Time': 'responseTime',
    'Internal Reference Number': 'reference', 'Internal Transaction ID': 'transactionId',
    'Internal Instruction ID': 'instructionId', 'Status': 'status',
    'Instruction Acceptance/Rejection Date Time': 'statusDateTime',
    'Rejection Reason Code 1': 'reason1', 'Rejection Reason Code 2': 'reason2',
    'Rejection Reason Code 3': 'reason3', 'Rejection Reason Code 4': 'reason4',
  } },
  'IDT (NSDL to CDSL)': { kind: 'instruction', type: '925', rows: {
    'Batch Number': 'batch', 'DP ID': 'dpId', 'Client ID': 'clientId', 'Quantity': 'quantity',
    'Total Number of Detail Records': 'detailCount', 'Response Creation Date': 'responseDate',
    'Response Creation Time': 'responseTime',
    'Internal Reference Number': 'reference', 'Internal Transaction ID': 'transactionId',
    'Internal Instruction ID': 'instructionId', 'Status': 'status',
    'Instruction Acceptance/Rejection Date Time': 'statusDateTime',
    'Rejection Reason Code 1': 'reason1', 'Rejection Reason Code 2': 'reason2',
    'Rejection Reason Code 3': 'reason3', 'Rejection Reason Code 4': 'reason4',
  } },
  'Pledge Invocation': { kind: 'pledge', type: '908', rows: {
    'Batch Number': 'batch', 'Pledgee DP ID': 'dpId', 'Pledgee Client ID': 'clientId',
    'Total Number of Detail Records': 'detailCount', 'Number of Accepted Records': 'acceptedCount',
    'ISIN': 'isin', 'Quantity': 'quantity', 'Execution Date': 'executionDate',
    'Accept/Reject Flag': 'flag', 'Remark': 'remark', 'SPEED-e Instruction ID': 'speedEId',
  } },
  'Pledge Closure': { kind: 'pledge', type: '908', rows: {
    'Batch Number': 'batch', 'Pledgee DP ID': 'dpId', 'Pledgee Client ID': 'clientId',
    'Total Number of Detail Records': 'detailCount', 'Number of Accepted Records': 'acceptedCount',
    'ISIN': 'isin', 'Quantity': 'quantity', 'Execution Date': 'executionDate',
    'Accept/Reject Flag': 'flag', 'Remark': 'remark', 'SPEED-e Instruction ID': 'speedEId',
  } },
};

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const canonicalAliases = new Map([
  ['internalreferencetransactionid', 'Internal Reference Number'],
  ['internalreference', 'Internal Reference Number'],
  ['totalnoofrecords', 'Total Number of Detail Records'], ['totalnumberofrecords', 'Total Number of Detail Records'],
  ['filecreationdate', 'Response Creation Date'], ['filecreationtime', 'Response Creation Time'],
  ['instructionacceptancerejectiondatetime', 'Instruction Acceptance/Rejection Date Time'],
  ['prelistosourcedpid', 'DP ID'], ['prelistosourceclientid', 'Client ID'],
  ['originalspeedeinstructionid', 'SPEED-e Instruction ID'], ['speedeinstructionid', 'SPEED-e Instruction ID'],
]);
const value = (v) => v == null ? '' : String(v).trim();
const required = (record, keys, context) => {
  for (const key of keys) if (!record[key]) throw new Error(`${context}: missing required value “${key}”.`);
};

export function listInputSheets(filePath) {
  const workbook = XLSX.readFile(filePath, { cellDates: false, raw: false });
  return Object.keys(SHEETS).filter((name) => Boolean(workbook.Sheets[name]));
}

export function readInputWorkbook(filePath, selected) {
  const workbook = XLSX.readFile(filePath, { cellDates: false, raw: false });
  if (!SHEETS[selected] || !workbook.Sheets[selected]) throw new Error(`Workbook does not contain a supported sheet named ${selected}.`);
  const config = SHEETS[selected];
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[selected], { header: 1, defval: '', raw: false });
  const labels = new Map();
  rows.forEach((row, idx) => {
    const rawLabel = value(row[0]);
    if (!rawLabel) return;
    let label = canonicalAliases.get(norm(rawLabel)) ?? rawLabel;
    if (config.kind === 'instruction' && norm(label) === 'pledgeedpid') label = 'DP ID';
    if (config.kind === 'instruction' && norm(label) === 'pledgeeclientid') label = 'Client ID';
    labels.set(norm(label), idx);
  });
  const tradeCols = Math.max(...rows.map((row) => row.length), 0);
  const records = [];
  for (let col = 3; col < tradeCols; col += 1) {
    const record = { kind: config.kind, type: config.type, sourceSheet: selected };
    for (const [label, key] of Object.entries(config.rows)) {
      const rowIndex = labels.get(norm(label));
      record[key] = rowIndex == null ? '' : value(rows[rowIndex][col]);
    }
    if (Object.values(config.rows).every((key) => !value(record[key]))) continue;
    required(record, config.kind === 'pledge'
      ? ['batch', 'dpId', 'clientId', 'detailCount', 'acceptedCount', 'isin', 'quantity', 'executionDate', 'flag', 'speedEId']
      : ['batch', 'dpId', 'clientId', 'detailCount', 'responseDate', 'responseTime', 'quantity', 'transactionId', 'instructionId', 'status', 'statusDateTime'],
    `${selected}, trade ${col - 2}`);
    if (config.kind === 'pledge' && !['A', 'R'].includes(record.flag)) throw new Error(`${selected}, trade ${col - 2}: Accept/Reject Flag must be A or R.`);
    if (config.kind === 'instruction') {
      if (!['10', '99'].includes(record.status)) throw new Error(`${selected}, trade ${col - 2}: Status must be 10 or 99.`);
      for (const [key, size, label] of [['responseDate', 8, 'Response Creation Date'], ['responseTime', 4, 'Response Creation Time'], ['statusDateTime', 14, 'Instruction Acceptance/Rejection Date Time']]) {
        if (!new RegExp(`^\\d{${size}}$`).test(record[key])) throw new Error(`${selected}, trade ${col - 2}: ${label} must contain exactly ${size} digits.`);
      }
      for (const key of ['reason1', 'reason2', 'reason3', 'reason4']) {
        record[key] ||= '00000';
        if (!/^\d{5}$/.test(record[key])) throw new Error(`${selected}, trade ${col - 2}: ${key} must be 5 digits.`);
      }
    }
    records.push(record);
  }
  if (!records.length) throw new Error(`No trade values found in ${selected}; enter trades in columns D onward.`);
  const first = records[0];
  for (const row of records.slice(1)) {
    for (const key of ['batch', 'dpId', 'clientId', 'detailCount', ...(first.kind === 'pledge' ? ['acceptedCount'] : ['responseDate', 'responseTime'])]) {
      if (row[key] !== first[key]) throw new Error(`${selected}: ${key} must be the same for every trade.`);
    }
  }
  if (Number(first.detailCount) !== records.length) {
    throw new Error(`${selected}: Total Number of Detail Records is ${first.detailCount}, but ${records.length} trade columns contain data.`);
  }
  if (first.kind === 'pledge') {
    const acceptedCount = records.filter((row) => row.flag === 'A').length;
    if (Number(first.acceptedCount) !== acceptedCount) throw new Error(`${selected}: Number of Accepted Records is ${first.acceptedCount}, but ${acceptedCount} trade rows have flag A.`);
  }
  return records;
}
