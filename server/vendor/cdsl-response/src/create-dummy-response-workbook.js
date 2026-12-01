import XLSX from 'xlsx';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const target = path.join(process.cwd(), 'input', 'CDSL_DPM6_Dummy_Success_Failure.xlsx');
const sheetDefinitions = {
  'BO-to-BO (05)': [
    ['Record number in the file','CDSL record number','Required'],['Upload Type','05','Required'],['Settlement id','','Optional'],
    ['From BO id','1208870283574791','Required'],['To BO id','1208870212345678','Required'],['ISIN','INE249H01010','Required'],
    ['Quantity','100','Required'],['Internal reference number','BOBO0000000001','Required'],['Business date / Off-Market Transaction Date','24092026','Required'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','50012345','As returned'],['Buy or Sell flag','S','Required'],
    ['Settlement date','24092026','As returned'],['Settle status flag','1','As returned'],['Reason code for the Trade / freeze reason code','1','As returned'],
    ['Counter Settlement Id','','Optional'],['Transaction/TXN electronic flag','Y','Required'],
    ['Pledge/Transaction Remarks','Dummy successful response','As returned'],['Unique Serial NO (USN)','123','Required'],
  ],
  'IDT (04)': [
    ['Record number in the file','CDSL record number','Required'],['Upload Type','04','Required'],['Settlement id','','Optional'],['From BO id','1208870283574791','Required'],
    ['ISIN','INE249H01010','Required'],['Quantity','100','Required'],['Internal reference number','IDT000000000001','Required'],
    ['Business date/ Off-Market Transaction Date','24092026','Required'],['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','50012346','As returned'],
    ['Buy or Sell flag','S','Required'],['Settlement date','24092026','As returned'],['Reason code for the trade','1','As returned'],['NSDL DPID Client ID','IN303303','As returned'],
    ['Counter Settlement Id','','Optional'],['Transaction/TXN electronic flag','Y','Required'],
    ['Pledge/Transaction Remarks','Dummy successful response','As returned'],['Unique Serial NO (USN)','124','Required'],
  ],
  'Pledge Invocation (07-C)': [
    ['Record number in the file','CDSL record number','Required'],['Upload Type','07','Required'],['From BO id / Pledgor BO','1208870212345678','Required'],
    ['To BO id / Pledgee BO','1208870283574791','Required'],['ISIN','INE249H01010','Required'],['Quantity','100','Required'],
    ['Internal reference number','BOBO0000000001','Required'],['Business date / Off market transaction date','24092026','Required'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','50012347','As returned'],['Settlement date/pledge accept date','24092026','As returned'],
    ['Pledge Type / Transaction Type','C','Required'],['Pledge Sub Type','S','Required'],['Pledge Value','12500','As returned'],
    ['Pledge Remarks','Dummy invocation success','As returned'],['Rejected quantity / Unpledge/Confiscate Part Quantity','0','As returned'],
    ['Pledge/Transaction Remarks','Dummy invocation success','As returned'],['Unique Serial NO (USN)','125','Required'],
  ],
  'Pledge Release (07-U)': [
    ['Record number in the file','CDSL record number','Required'],['Upload Type','07','Required'],['From BO id / Pledgor BO','1208870212345678','Required'],
    ['To BO id / Pledgee BO','1208870283574791','Required'],['ISIN','INE249H01010','Required'],['Quantity','100','Required'],
    ['Internal reference number','ORDER0000000001','Required'],['Business date','24092026','Required'],['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','50012348','As returned'],
    ['Pledge Type / Transaction Type','U','Required'],['Pledge Sub Type','E','Required'],['Pledge Remarks','Dummy release success','As returned'],
    ['Pledge Value','12500','As returned'],['Rejected quantity / Unpledge/Confiscate Part Quantity','0','As returned'],['Unique Serial NO (USN)','126','Optional (document applicability note)'],
  ],
};
const wb = XLSX.utils.book_new();
for (const [sheetName, fields] of Object.entries(sheetDefinitions)) {
  const rows = [
    [`CDSL DPM6 Test Data — ${sheetName}`],
    ['Synthetic test fixture based on the supplied CDSL dummy upload examples; success/failure results are simulated for exercising output formatting.'],
    ['Trade 1 is successful. Trade 2 is a simulated failure and includes a sample CDSL error message and code.'],
    ['Field to provide','What to enter','Requirement','Trade 1','Trade 2'],
    ['Outcome (S/F)','S = success; F = failure','Required','S','F'],
    ['Error Description','Synthetic test failure message','Failure only','','Synthetic test rejection: dummy failure record'],
    ['Error Code','Synthetic test code','Failure only','','DUMMY001'],
    ...fields.map(([label, value, requirement]) => {
      if (label === 'Record number in the file') return [label, value, requirement, '1', '2'];
      if (label === 'Unique Serial NO (USN)') return [label, value, requirement, value, String(Number(value) + 100)];
      if (label === 'Pledge/Transaction Remarks' || label === 'Pledge Remarks') return [label, value, requirement, value, ''];
      return [label, value, requirement, value, value];
    }),
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{wch:44},{wch:78},{wch:35},{wch:34},{wch:50}];
  ws['!freeze'] = {xSplit:3,ySplit:4};
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
}
await mkdir(path.dirname(target), {recursive:true});
XLSX.writeFile(wb, target);
console.log(`Created ${path.relative(process.cwd(), target)}`);
