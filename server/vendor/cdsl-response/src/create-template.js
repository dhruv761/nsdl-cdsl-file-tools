import XLSX from 'xlsx';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const out = path.join(process.cwd(), 'templates', 'CDSL_Response_Input_Template-v3.xlsx');
const definitions = {
  'BO-to-BO (05)': [
    ['Record number in the file','CDSL-assigned detail number','Required'], ['Upload Type','05','Required'], ['Settlement id','Blank in documented mapping','Optional'],
    ['From BO id','Prelisto 16-digit CDSL Client ID','Required'], ['To BO id','Buyer 16-digit CDSL Client ID','Required'], ['ISIN','12-character security ISIN','Required'],
    ['Quantity','Exact CDSL quantity; up to 12 integer and 3 decimals','Required'], ['Internal reference number','Prelisto Transaction ID','Required'],
    ['Business date / Off-Market Transaction Date','DDMMYYYY','Required'], ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','Identifier returned by CDSL','As returned'],
    ['Buy or Sell flag','S (same as upload)','Required'], ['Settlement date','As returned by CDSL','As returned'], ['Settle status flag','Settlement status returned by CDSL','As returned'],
    ['Reason code for the Trade / freeze reason code','Off-market reason code','As returned'], ['Counter Settlement Id','Blank in documented mapping','Optional'],
    ['Transaction/TXN electronic flag','Y (same as upload)','Required'],
    ['Pledge/Transaction Remarks','Remarks returned by CDSL','As returned'], ['Unique Serial NO (USN)','Same as upload USN','Required'],
  ],
  'IDT (04)': [
    ['Record number in the file','CDSL-assigned detail number','Required'], ['Upload Type','04','Required'], ['Settlement id','Blank in documented mapping','Optional'],
    ['From BO id','Prelisto 16-digit CDSL Client ID','Required'], ['ISIN','12-character security ISIN','Required'], ['Quantity','Exact CDSL quantity; up to 12 integer and 3 decimals','Required'],
    ['Internal reference number','Prelisto Transaction ID','Required'], ['Business date/ Off-Market Transaction Date','Business date returned by CDSL; DDMMYYYY','Required'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','Identifier returned by CDSL','As returned'], ['Buy or Sell flag','S (same as upload)','Required'],
    ['Settlement date','As returned by CDSL','As returned'], ['Reason code for the trade','1 per documented implementation','As returned'],
    ['NSDL DPID Client ID','Buyer DP ID','As returned'], ['Counter Settlement Id','Blank in documented mapping','Optional'],
    ['Transaction/TXN electronic flag','Y (same as upload)','Required'],
    ['Pledge/Transaction Remarks','Remarks returned by CDSL','As returned'], ['Unique Serial NO (USN)','Same as upload USN','Required'],
  ],
  'Pledge Invocation (07-C)': [
    ['Record number in the file','CDSL-assigned detail number','Required'], ['Upload Type','07','Required'], ['From BO id / Pledgor BO','16-digit CDSL Client ID of seller','Required'],
    ['To BO id / Pledgee BO','Prelisto 16-digit CDSL Client ID','Required'], ['ISIN','12-character security ISIN','Required'], ['Quantity','Exact CDSL quantity; up to 12 integer and 3 decimals','Required'],
    ['Internal reference number','Prelisto Transaction ID','Required'], ['Business date / Off market transaction date','Date processed by CDSL; DDMMYYYY','Required'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','Identifier returned by CDSL','As returned'], ['Settlement date/pledge accept date','Execution/pledge invocation date; DDMMYYYY','As returned'],
    ['Pledge Type / Transaction Type','C (same as upload)','Required'], ['Pledge Sub Type','S (same as upload)','Required'], ['Pledge Value','Amount returned by CDSL','As returned'],
    ['Pledge Remarks','Confiscation remarks returned by CDSL','As returned'], ['Rejected quantity / Unpledge/Confiscate Part Quantity','Rejected quantity','As returned'],
    ['Pledge/Transaction Remarks','Remarks returned by CDSL (spec repeats PldgRemk)','As returned'], ['Unique Serial NO (USN)','Same as upload USN','Required'],
  ],
  'Pledge Release (07-U)': [
    ['Record number in the file','CDSL-assigned detail number','Required'], ['Upload Type','07','Required'], ['From BO id / Pledgor BO','16-digit CDSL Client ID of seller','Required'],
    ['To BO id / Pledgee BO','Prelisto 16-digit CDSL Client ID','Required'], ['ISIN','12-character security ISIN','Required'], ['Quantity','Exact CDSL quantity; up to 12 integer and 3 decimals','Required'],
    ['Internal reference number','Prelisto Transaction ID','Required'], ['Business date','Date unpledge processed by CDSL; DDMMYYYY','Required'],
    ['Transaction id / Sender Txn Ref No / DRN / PSN / FRN','Identifier returned by CDSL','As returned'], ['Pledge Type / Transaction Type','U (same as upload)','Required'],
    ['Pledge Sub Type','E (same as upload)','Required'], ['Pledge Remarks','Unpledge remarks returned by CDSL','As returned'], ['Pledge Value','Amount returned by CDSL','As returned'],
    ['Rejected quantity / Unpledge/Confiscate Part Quantity','Rejected quantity','As returned'], ['Unique Serial NO (USN)','Same as upload USN','Required'],
  ],
};
const common = [
  ['Outcome (S/F)','S = success; F = failure','Required'],
  ['Error Description','Complete CDSL message; maximum 240 characters','Failure only'],
  ['Error Code','CDSL error code; maximum 16 characters','Failure only'],
];
const wb = XLSX.utils.book_new();
for (const [name, fields] of Object.entries(definitions)) {
  const data = [
    [`CDSL Response Input — ${name}`],
    ['Enter one response transaction per column. D = Trade 1, E = Trade 2, and so on. Enter IDs and quantities as text to preserve their exact representation.'],
    ['Success records are written first, then failure records. For failures, provide the CDSL Error Description and/or Error Code.'],
    ['Field to provide','What to enter','Requirement','Trade 1','Trade 2','Trade 3'],
    ...[...common, ...fields].map((row) => [...row, '', '', '']),
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [{wch:42},{wch:76},{wch:18},{wch:28},{wch:28},{wch:28}];
  ws['!freeze'] = {xSplit:3,ySplit:4};
  XLSX.utils.book_append_sheet(wb,ws,name);
}
await mkdir(path.dirname(out),{recursive:true});
XLSX.writeFile(wb,out);
console.log(`Created ${path.relative(process.cwd(),out)}`);
