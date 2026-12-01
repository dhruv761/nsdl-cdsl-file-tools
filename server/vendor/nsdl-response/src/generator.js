const pad = (value, width, label, { numeric = false, right = false } = {}) => {
  const text = String(value ?? '');
  if (text.length > width) throw new Error(`${label} exceeds ${width} characters.`);
  if (numeric && text && !/^\d+$/.test(text)) throw new Error(`${label} must contain digits only.`);
  return right ? text.padEnd(width, ' ') : text.padStart(width, numeric ? '0' : ' ');
};
const quantityToScaled = (value, label = 'Quantity') => {
  const text = String(value ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) throw new Error(`${label} must be a non-negative number with at most 3 decimal places.`);
  return BigInt(match[1]) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0') || '0');
};
const formatScaledQuantity = (scaled, label = 'Quantity') => pad(String(scaled), 15, label, { numeric: true });
const toQuantity = (value, label = 'Quantity') => formatScaledQuantity(quantityToScaled(value, label), label);
const sum = (values) => values.reduce((a, b) => a + b, 0n);
const nowParts = (date = new Date()) => ({
  date: `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`,
  time: `${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`,
  datetime: `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}00`,
});

function instructionDetail(row, i, testRejected) {
  const rejected = testRejected || row.status === '99';
  return [
    pad(row.batch, 7, 'Batch number', { numeric: true }), '12',
    pad(String(i + 1), 5, 'Line number', { numeric: true }), row.type,
    rejected ? 'R' : 'A', pad(row.reference, 20, 'Internal reference', { right: true }),
    pad(row.transactionId, 15, 'Internal transaction ID', { numeric: true }),
    pad(row.instructionId, 15, 'Internal instruction ID', { numeric: true }),
    rejected ? '99' : row.status, row.statusDateTime, testRejected ? '00001' : row.reason1,
    row.reason2, row.reason3, row.reason4, '  ',
  ].join('');
}
function instructionTrailer(rows, errorIndex) {
  const accepted = [0n, 0n, 0n]; const rejected = [0n, 0n, 0n];
  rows.forEach((row, i) => {
    const category = row.type === '925' ? 2 : 1;
    ((i === errorIndex || row.status === '99') ? rejected : accepted)[category] += quantityToScaled(row.quantity);
  });
  return [pad(rows[0].batch, 7, 'Batch number', { numeric: true }), '19', '      ',
    ...[accepted[0], rejected[0], accepted[1], rejected[1], accepted[2], rejected[2]].map(formatScaledQuantity),
    ...Array(10).fill('000000000000000'),
    formatScaledQuantity(sum(accepted)), formatScaledQuantity(sum(rejected)),
  ].join('');
}
function pledgeDetail(row, i, rejected, stamp) {
  const isRejected = rejected || row.flag === 'R';
  return [pad(row.batch, 8, 'Batch number', { numeric: true }), '02',
    pad(String(i + 1), 6, 'Line number', { numeric: true }), '908', isRejected ? 'R' : 'A',
    pad(row.dpId, 8, 'Pledgee DP ID'), pad(row.clientId, 8, 'Pledgee Client ID', { numeric: true }),
    pad(row.isin, 12, 'ISIN', { right: true }), toQuantity(row.quantity), row.executionDate || stamp.date,
    pad(rejected ? 'TEST REJECTION' : row.remark, 20, 'Remark', { right: true }),
    pad(row.speedEId, 9, 'SPEED-e Instruction ID', { numeric: true }), '00000000000',
  ].join('');
}

export function makeResponse(rows, { errorIndex = -1, now = new Date() } = {}) {
  if (!rows.length) throw new Error('Cannot generate a response with no detail records.');
  if (errorIndex >= rows.length) throw new Error('Rejection index is outside the detail record range.');
  const stamp = nowParts(now);
  let lines;
  if (rows[0].kind === 'pledge') {
    const acceptedCount = rows.filter((row, i) => row.flag === 'A' && i !== errorIndex).length;
    const header = [pad(rows[0].batch, 8, 'Batch number', { numeric: true }), '01', pad(rows[0].dpId, 8, 'Pledgee DP ID'),
      pad(rows[0].clientId, 8, 'Pledgee Client ID', { numeric: true }), pad(rows[0].detailCount, 6, 'Detail count', { numeric: true }),
      pad(acceptedCount, 6, 'Accepted count', { numeric: true })].join('');
    lines = [header, ...rows.map((r, i) => pledgeDetail(r, i, i === errorIndex, stamp))];
  } else {
    const header = [pad(rows[0].batch, 7, 'Batch number', { numeric: true }), '11', '      ', pad(rows[0].dpId, 8, 'DP ID'),
      pad(rows[0].clientId, 8, 'Client ID', { numeric: true }), pad(rows[0].detailCount, 5, 'Detail count', { numeric: true }),
      rows[0].responseDate, rows[0].responseTime, '  '].join('');
    lines = [header, ...rows.map((r, i) => instructionDetail(r, i, i === errorIndex)), instructionTrailer(rows, errorIndex)];
  }
  const expected = rows[0].kind === 'pledge' ? [38, ...rows.map(() => 111)] : [50, ...rows.map(() => 106), 285];
  lines.forEach((line, i) => { if (line.length !== expected[i]) throw new Error(`Generated record ${i + 1} has ${line.length} characters; expected ${expected[i]}.`); });
  return `${lines.join('\r\n')}\r\n`;
}
