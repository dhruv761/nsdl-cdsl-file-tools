const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

const CONFIGS = [
  { sheet: 'BO-to-BO', kind: 'bobo', filenameId: () => '1234567890123456' },
  { sheet: 'IDT (NSDL to CDSL)', kind: 'idt', filenameId: () => '1234567890123456' },
  { sheet: 'Pledge Invocation', kind: 'confiscation', filenameId: () => '1234567890123456' },
  { sheet: 'Pledge Release-Closure', kind: 'unpledge', filenameId: () => '1234567890123456' },
];

function fail(message) { throw new Error(message); }
function value(v) { return v == null ? '' : String(v).trim(); }
function required(row, name) {
  const got = value(row[name]);
  if (!got) fail(`${name} is required in the Excel sheet.`);
  return got;
}
function escapeXml(v) {
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function tag(name, v) { return `<${name}>${escapeXml(v)}</${name}>`; }
function tags(entries) { return entries.map(([name, v]) => tag(name, v)).join(''); }
function optional(row, name) { return value(row[name]); }
function validateDate(v, label, optionalValue = false) {
  const s = value(v);
  if (!s && optionalValue) return '';
  if (!/^\d{8}$/.test(s)) fail(`${label} must be DDMMYYYY (8 digits), got "${s}".`);
  const dd=+s.slice(0,2), mm=+s.slice(2,4), yyyy=+s.slice(4,8);
  const d=new Date(Date.UTC(yyyy,mm-1,dd));
  if (d.getUTCDate()!==dd || d.getUTCMonth()!==mm-1 || d.getUTCFullYear()!==yyyy) fail(`${label} is not a valid date: ${s}.`);
  return s;
}
function validateQuantity(v, label) {
  const s=value(v).replace(/,/g,'');
  if (!/^(?:\d{1,12})(?:\.\d{1,3})?$/.test(s)) fail(`${label} must have up to 12 digits before and 3 after the decimal point.`);
  return s;
}
function validateText(v, label, max, requiredValue=true) {
  const s=value(v);
  if (!s && requiredValue) fail(`${label} is required in the Excel sheet.`);
  if (s.length > max) fail(`${label} exceeds the ${max}-character limit.`);
  return s;
}
function common(values) {
  const first=values[0];
  const header={
    dp: validateText(required(first,'DP ID'),'DP ID',6),
    operator: validateText(required(first,'Operator ID'),'Operator ID',6),
    serial: validateText(required(first,'File Extension / Running Serial'),'File Extension / Running Serial',5),
    date: validateDate(required(first,'Business Date'),'Business Date')
  };
  if (!/^\d{6}$/.test(header.dp)) fail('DP ID must contain exactly 6 digits.');
  if (!/^\d{3,5}$/.test(header.serial)) fail('File Extension / Running Serial must contain 3, 4, or 5 digits.');
  for (const [i,row] of values.entries()) {
    for (const [field, expected] of [['DP ID',header.dp],['Operator ID',header.operator],['File Extension / Running Serial',header.serial],['Business Date',header.date]]) {
      if (required(row,field)!==expected) fail(`${field} must be identical across all trade columns in ${i+1} or later.`);
    }
  }
  return header;
}
function makeDetail(kind, row, usn) {
  usn=String(usn);
  if (!/^\d+$/.test(usn)) fail(`USN must be a whole number, got "${usn}".`);
  if (usn.length>8) fail('USN exceeds 8 digits.');
  const U=['Tp','7'], usnPair=['Usn',usn];
  switch(kind) {
    case 'bobo': return tags([
      ['Tp','5'],usnPair,['Dt',validateDate(required(row,'Execution Date'),'Execution Date')],
      ['Bnfcry',validateText(required(row,'BO ID'),'BO ID',16)],['CtrPty',validateText(required(row,'Counter BO ID'),'Counter BO ID',16)],
      ['ISIN',validateText(required(row,'ISIN'),'ISIN',12)],['Qty',validateQuantity(required(row,'Quantity'),'Quantity')],
      ['Flg','S'],['Trf','X'],['Rsn','1'],['Ref',validateText(optional(row,'Internal Reference / Transaction ID'),'Internal Reference / Transaction ID',16,false)],
      ['Sttlm',''],['CntrSttlm',''],['Arf',''],['Txnelflg','Y'],['Poa',''],['Dis',''],['Mkropid',''],['Ckropid',''],['Vfropid',''],
      ['Conamt',validateQuantity(required(row,'Consideration Amount'),'Consideration Amount')],['Remk',''],['Paymod','2'],
      ['Bnkno',validateText(optional(row,'Transferee Bank Account'),'Transferee Bank Account',35,false)],
      ['Bnkname',validateText(optional(row,'Transferee Bank Name'),'Transferee Bank Name',100,false)],['Brnchname',''],
      ['Xfername',validateText(optional(row,'Transferee Name'),'Transferee Name',150,false)],
      ['Xferdt',optional(row,'Date of Issue') ? validateDate(row['Date of Issue'],'Date of Issue') : ''],
      ['Chqrefno',validateText(optional(row,'Cheque/Reference No'),'Cheque/Reference No',22,false)],
      ['EntIdntfr',''],['Ucc',''],['Seg',''],['Ucmid',''],['Tm',''],['Uexid',''],['CuspaTxn',''],['CuspaID','']
    ]);
    case 'idt': return tags([
      ['Tp','4'],usnPair,['Dt',validateDate(required(row,'Execution Date'),'Execution Date')],
      ['Bnfcry',validateText(required(row,'CDSL BO ID'),'CDSL BO ID',16)],['ISIN',validateText(required(row,'ISIN'),'ISIN',12)],
      ['Qty',validateQuantity(required(row,'Quantity'),'Quantity')],['Flg','S'],['Trf','X'],
      ['Clnt',validateText(optional(row,'NSDL Client ID'),'NSDL Client ID',8,false)],
      ['Brkr',validateText(required(row,'NSDL CMBP ID / DPID'),'NSDL CMBP ID / DPID',8)],['Sttlm',''],
      ['Ref',validateText(optional(row,'Internal Reference / Transaction ID'),'Internal Reference / Transaction ID',16,false)],
      ['CntrSttlm',''],['Rsn','1'],['Arf',''],['Txnelflg','Y'],['Poa',''],['Dis',''],['Mkropid',''],['Ckropid',''],['Vfropid',''],
      ['Conamt',optional(row,'Consideration Amount') ? validateQuantity(row['Consideration Amount'],'Consideration Amount') : ''],
      ['Remk',''],['Paymod','2'],['Bnkno',optional(row,'Transferee Bank Account')],['Bnkname',optional(row,'Transferee Bank Name')],
      ['Brnchname',''],['Xfername',optional(row,'Transferee Name')],
      ['Xferdt',optional(row,'Date of Issue') ? validateDate(row['Date of Issue'],'Date of Issue') : ''],
      ['Chqrefno',optional(row,'Cheque/Reference No')],['EPidntfr',''],['EntIdntfr',''],['Ucc',''],['Seg',''],['Ucmid',''],['Tm',''],['Uexid',''],['CuspaTxn',''],['CuspaClnt',''],['CuspaCMBP','']
    ]);
    case 'confiscation': return tags([
      ['Tp','7'],usnPair,['Pldgtp','C'],['Subtp','S'],['Psn',validateText(required(row,'Pledge Sequence Number'),'Pledge Sequence Number',10)],
      ['Bnfcry',validateText(required(row,'Pledgor BO ID'),'Pledgor BO ID',16)],['Ctrpty',validateText(required(row,'Pledgee BO ID'),'Pledgee BO ID',16)],
      ['ISIN',validateText(required(row,'ISIN'),'ISIN',12)],['Ctrptyref',validateText(optional(row,'Pledgee Internal Reference'),'Pledgee Internal Reference',16,false)],
      ['Cntr',''],['Prtqty',optional(row,'Part Quantity') ? validateQuantity(row['Part Quantity'],'Part Quantity') : ''],['Remk',''],
      ['Excdt',optional(row,'Execution Date') ? validateDate(row['Execution Date'],'Execution Date') : ''],
      ['Rcvdt',validateDate(required(row,'Request Received Date From BO'),'Request Received Date From BO')],
      ['Invamt',validateQuantity(required(row,'Pledge Confiscation Amount'),'Pledge Confiscation Amount')],
      ['CuspaTxn',''],['Ctgry',''],['EPAcct',''],['Sttlm',''],['Brkr',''],['Xchg',''],['Ucc',''],['Seg',''],['Clr',''],['Mmb',''],['Tm',''],['EntIdntfr','']
    ]);
    case 'unpledge': return tags([
      ['Tp','7'],usnPair,['Pldgtp','U'],['Subtp','E'],['Psn',validateText(required(row,'Pledge Sequence Number'),'Pledge Sequence Number',10)],
      ['Bnfcry',validateText(required(row,'Pledgor BO ID'),'Pledgor BO ID',16)],['Ctrpty',validateText(required(row,'Pledgee BO ID'),'Pledgee BO ID',16)],
      ['ISIN',validateText(required(row,'ISIN'),'ISIN',12)],['Ctrptyref',validateText(optional(row,'Pledgee Internal Reference'),'Pledgee Internal Reference',16,false)],
      ['Ref',''],['Cntr',''],['Prtqty',optional(row,'Part Quantity') ? validateQuantity(row['Part Quantity'],'Part Quantity') : ''],['Remk',''],
      ['Excdt',optional(row,'Execution Date') ? validateDate(row['Execution Date'],'Execution Date') : ''],
      ['Rcvdt',validateDate(required(row,'Request Received Date From BO'),'Request Received Date From BO')]
    ]);
    default: fail(`Unknown transaction kind: ${kind}`);
  }
}
function rowsForSheet(wb, sheetName) {
  const ws=wb.Sheets[sheetName];
  if (!ws) fail(`Workbook is missing sheet "${sheetName}".`);
  const rows=XLSX.utils.sheet_to_json(ws,{header:1,defval:''});
  const cols=[];
  for(let c=3;c<(ws['!ref']?XLSX.utils.decode_range(ws['!ref']).e.c+1:4);c++) {
    const obj={};
    for(const row of rows) {
      const label=value(row[0]);
      if(!label || label==='Field to provide' || label.startsWith('CDSL Operations Input') || label.startsWith('Common Header') || label.startsWith('Transaction Details') || label.startsWith('Use one trade') || label.startsWith('Sample values')) continue;
      obj[label]=row[c];
    }
    const headerFields=new Set(['DP ID','Operator ID','Total No. of Records','File Extension / Running Serial','Business Date','USN']);
    if(Object.entries(obj).some(([k,x])=>!headerFields.has(k) && value(x)!=='')) cols.push(obj);
  }
  return cols;
}
function main() {
  const args=process.argv.slice(2); const opts={input:'CDSL_Dummy_Multi_Trade_Test_Data.xlsx',outdir:'output'};
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--input'||args[i]==='-i') opts.input=args[++i];
    else if(args[i]==='--outdir'||args[i]==='-o') opts.outdir=args[++i];
    else if(args[i]==='--help'||args[i]==='-h') { console.log('Usage: node generate.js [--input workbook.xlsx] [--outdir output]'); return; }
    else fail(`Unknown argument: ${args[i]}`);
  }
  const input=path.resolve(opts.input); if(!fs.existsSync(input)) fail(`Input workbook not found: ${input}`);
  const wb=XLSX.readFile(input,{cellDates:true}); let generated=0;
  for(const cfg of CONFIGS) {
    const trades=rowsForSheet(wb,cfg.sheet);
    if(!trades.length) { console.log(`SKIP ${cfg.sheet}: no trade values entered.`); continue; }
    try {
      const header=common(trades); const first=trades[0];
      const totalRecords=required(first,'Total No. of Records');
      if (!/^\d+$/.test(totalRecords)) fail('Total No. of Records must be a whole number.');
      const details=trades.map(r=>makeDetail(cfg.kind,r,required(r,'USN')));
      const commonHeader=`${header.dp}${header.operator}${String(Number(totalRecords)).padStart(6,'0')}${header.serial}${header.date}`;
      if(commonHeader.length!==26+header.serial.length) fail(`${cfg.sheet}: common header length is inconsistent with the file extension.`);
      const id=validateText(cfg.filenameId(first),'BO ID for output filename',16);
      if(!/^\d{16}$/.test(id)) fail(`${cfg.sheet}: filename BO ID must be 16 digits.`);
      const outDir=path.resolve(opts.outdir,cfg.kind); fs.mkdirSync(outDir,{recursive:true});
      const file=`18${id}.${header.date}.${header.serial}.txt`; const out=path.join(outDir,file);
      fs.writeFileSync(out,[commonHeader,...details].join('\r\n')+'\r\n','ascii');
      console.log(`PASS ${cfg.sheet}: wrote ${out} (${details.length} records)`); generated++;
    } catch(e) { console.error(`SKIP ${cfg.sheet}: ${e.message}`); }
  }
  if(!generated) fail('No files generated. Complete the required header and transaction values on at least one transaction sheet.');
}
try { main(); } catch(e) { console.error(`ERROR: ${e.message}`); process.exit(1); }
