const TRANSACTIONS = {
  '05': [
    ['recordNumber', 'RecNo'], ['uploadType', 'Tp'], ['settlementId', 'Sttlm'], ['fromBoId', 'Bnfcry'],
    ['toBoId', 'CtrPty'], ['isin', 'ISIN'], ['quantity', 'Qty'], ['reference', 'Ref'], ['businessDate', 'BizDt'],
    ['transactionId', 'TxnId'], ['flag', 'Flg'], ['settlementDate', 'SettleDt'], ['settleStatus', 'SettleStatus'],
    ['reasonCode', 'Rsn'], ['counterSettlementId', 'CntrSttlm'], ['transactionElectronicFlag', 'Txnelflg'],
    ['remarks', 'PldgRemk'], ['usn', 'Usn'],
  ],
  '04': [
    ['recordNumber', 'RecNo'], ['uploadType', 'Tp'], ['settlementId', 'Sttlm'], ['fromBoId', 'Bnfcry'],
    ['isin', 'ISIN'], ['quantity', 'Qty'], ['reference', 'Ref'], ['businessDate', 'BizDt'], ['transactionId', 'TxnId'],
    ['flag', 'Flg'], ['settlementDate', 'SettleDt'], ['reasonCode', 'Rsn'], ['nsdlDpId', 'Brkr'],
    ['counterSettlementId', 'CntrSttlm'], ['transactionElectronicFlag', 'Txnelflg'],
    ['remarks', 'PldgRemk'], ['usn', 'Usn'],
  ],
  '07/C': [
    ['recordNumber', 'Recno'], ['uploadType', 'Tp'], ['fromBoId', 'Bnfcry'], ['toBoId', 'Ctrpty'],
    ['isin', 'ISIN'], ['quantity', 'Qty'], ['reference', 'Ctrptyref'], ['businessDate', 'Bizdt'],
    ['transactionId', 'Txnid'], ['settlementDate', 'Excdt'], ['pledgeType', 'Pldgtp'], ['pledgeSubType', 'Subtp'],
    ['pledgeValue', 'Pldgval'], ['pledgeRemarks', 'PldgRemk'], ['rejectedQuantity', 'Prtqty'], ['remarks', 'PldgRemk'], ['usn', 'Usn'],
  ],
  '07/U': [
    ['recordNumber', 'Recno'], ['uploadType', 'Tp'], ['fromBoId', 'FromBO'], ['toBoId', 'ToBO'],
    ['isin', 'ISIN'], ['quantity', 'Qty'], ['reference', 'Ref'], ['businessDate', 'BizDt'], ['transactionId', 'TxnId'],
    ['pledgeType', 'PldgTp'], ['pledgeSubType', 'SubTp'], ['pledgeRemarks', 'PldgRemk'], ['pledgeValue', 'Pldgval'],
    ['rejectedQuantity', 'Prtqty'], ['usn', 'Usn'],
  ],
};

const text = (v) => String(v ?? '').trim();
const escapeXml = (value) => text(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
function detail(row, index, failed) {
  const fields = TRANSACTIONS[row.type];
  if (!fields) throw new Error(`Transaction ${index + 1}: unsupported upload type “${row.type}”.`);
  let output = '';
  for (const [key, rawTag] of fields) {
    const tag = rawTag;
    let value = text(row[key]);
    if (key === 'recordNumber' && !value) throw new Error(`Transaction ${index + 1}: CDSL Record Number is required.`);
    if (key === 'uploadType' && value !== (row.type.startsWith('07/') ? '07' : row.type)) throw new Error(`Transaction ${index + 1}: Upload Type does not match sheet ${row.type}.`);
    if (key === 'usn' && !value) throw new Error(`Transaction ${index + 1}: USN is required for reconciliation.`);
    if (!value) continue;
    output += `<${tag}>${escapeXml(value)}</${tag}>`;
  }
  if (failed) {
    const msg = text(row.errorMessage);
    const code = text(row.errorCode);
    if (!msg && !code) throw new Error(`Transaction ${index + 1}: failure records need an Error Description or Error Code.`);
    if (msg) output += `<ErrorMsg>${escapeXml(msg)}</ErrorMsg>`;
    if (code) output += `<Error>${escapeXml(code)}</Error>`;
  }
  return output;
}

export function makeResponse(rows) {
  if (!rows.length) throw new Error('Cannot generate a response with no detail records.');
  const success = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.outcome === 'S');
  const failure = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.outcome === 'F');
  if (success.length + failure.length !== rows.length) throw new Error('Every record must have outcome S (success) or F (failure).');
  const lines = [];
  lines.push(...success.map(({ row, index }) => detail(row, index, false)));
  if (success.length && failure.length) lines.push('');
  if (!success.length && failure.length) lines.push('');
  lines.push(...failure.map(({ row, index }) => detail(row, index, true)));
  if (failure.length) lines.push('');
  lines.push(`${rows.length}~${success.length}~${failure.length}`);
  return `${lines.join('\r\n')}\r\n`;
}
