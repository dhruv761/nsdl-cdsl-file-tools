// Builds synthetic input workbooks from the blank templates in server/templates.
// All values are dummy test data (no real names, accounts or IDs).
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { TEMPLATES_DIR } from '../src/config.js';

export const VALUES = {
  NSDL_BATCH: {
    'Pledge Invocation': [{
      'Original SPEED-e Instruction ID': '123456789', ISIN: 'INE000A01011', Quantity: '1000', 'Pledgor DP ID': 'IN300001',
      'Pledgor Client ID': '10000001', 'Execution Date': '20261124', Consideration: '400000', 'Batch Number': '0000012',
      'Pledgee DP ID': 'IN900001', 'Pledgee Client ID': '90000001', 'Total no. of records': '1', 'File creation Date & time': '202611271149',
    }],
    'BO-to-BO': [{
      ISIN: 'INE000A01011', Quantity: '1500', 'Execution Date': '20261123', 'Destination DP ID': 'IN300002', 'Destination Client ID': '20000002',
      'Internal Reference / Transaction ID': 'T26111900001', Consideration: '742500', 'Payment Date': '20261119', 'Transferee Name': 'TEST TRANSFEREE ONE',
      'Transferee Bank Account': '000111222333', 'Transferee Bank Name': 'TEST BANK', 'Payment Reference / UTR': 'UTR0000000001',
      'Batch Number': '0000006', 'Total no. of records': '1', 'File creation Date & time': '202611231559', 'Pledgee DP ID': 'IN900001', 'Pledgee Client ID': '90000001',
    }],
    'IDT (NSDL to CDSL)': [
      {
        ISIN: 'INE000A01011', Quantity: '1000.125', 'Execution Date': '20261124', 'Client Code': '1200000000000001', 'Other Depository ID': '12000000',
        'Internal Reference / Transaction ID': 'T26112000004', Consideration: '400000', 'Payment Date': '20261120', 'Transferee Name': 'TEST TRANSFEREE TWO',
        'Transferee Bank Account': '000444555666', 'Transferee Bank Name': 'TEST BANK', 'Payment Reference / UTR': 'UTR0000000002',
        'Batch Number': '0000007', 'DP ID': 'IN900001', 'Client ID': '90000001', 'Total no. of records': '2', 'File creation Date & time': '202611271240',
      },
      {
        ISIN: 'INE000B01012', Quantity: '25', 'Execution Date': '20261124', 'Client Code': '1300000000000002', 'Other Depository ID': '13000000',
        'Internal Reference / Transaction ID': 'T26112000005', Consideration: '5000', 'Payment Date': '20261120', 'Transferee Name': 'TEST TRANSFEREE THREE',
        'Transferee Bank Account': '000777888999', 'Transferee Bank Name': 'TEST BANK', 'Payment Reference / UTR': 'UTR0000000003',
        'Batch Number': '0000007', 'DP ID': 'IN900001', 'Client ID': '90000001', 'Total no. of records': '2', 'File creation Date & time': '202611271240',
      },
    ],
  },
  CDSL_BATCH: (() => {
    const header = { 'DP ID': '345678', 'Operator ID': 'Testop', 'Total No. of Records': '1', 'File Extension / Running Serial': '001', 'Business Date': '25112026', USN: '1' };
    return {
      'BO-to-BO': [{ ...header, 'Execution Date': '25112026', 'BO ID': '1200000000000001', 'Counter BO ID': '1200000000000002', ISIN: 'INE000A01011', Quantity: '1500',
        'Consideration Amount': '247500', 'Internal Reference / Transaction ID': 'T26112300006', 'Transferee Bank Account': '000111222333',
        'Transferee Name': 'TEST TRANSFEREE ONE', 'Transferee Bank Name': 'TEST BANK', 'Date of Issue': '23112026', 'Cheque/Reference No': 'UTR0000000001' }],
      'IDT (NSDL to CDSL)': [{ ...header, 'Execution Date': '25112026', 'CDSL BO ID': '1200000000000001', ISIN: 'INE000A01011', Quantity: '3500',
        'NSDL CMBP ID / DPID': 'IN300001', 'NSDL Client ID': '10000001', 'Internal Reference / Transaction ID': 'T26112300002', 'Consideration Amount': '910000',
        'Transferee Bank Account': '000111222333', 'Transferee Name': 'TEST TRANSFEREE ONE', 'Transferee Bank Name': 'TEST BANK', 'Date of Issue': '23112026', 'Cheque/Reference No': 'UTR0000000004' }],
      'Pledge Invocation': [{ ...header, 'Pledge Sequence Number': '123456789', 'Pledgor BO ID': '1200000000000003', 'Pledgee BO ID': '1200000000000001', ISIN: 'INE000A01011',
        'Part Quantity': '1000', 'Execution Date': '24112026', 'Request Received Date From BO': '20112026', 'Pledge Confiscation Amount': '415000', 'Pledgee Internal Reference': 'T26112000003' }],
      'Pledge Release-Closure': [{ ...header, 'Pledge Sequence Number': '123456780', 'Pledgor BO ID': '1200000000000003', 'Pledgee BO ID': '1200000000000001', ISIN: 'INE000A01011',
        'Part Quantity': '500', 'Request Received Date From BO': '20112026', 'Pledgee Internal Reference': 'T26112000009' }],
    };
  })(),
  NSDL_RESPONSE: {
    'IDT (NSDL to CDSL)': [{
      'Batch Number': '0000006', 'DP ID': 'IN900001', 'Client ID': '90000001', 'Total Number of Detail Records': '1', 'Response Creation Date': '20261127',
      'Response Creation Time': '1240', Quantity: '1000', 'Internal Reference Number': 'T26112000004', 'Internal Transaction ID': '000000000000123',
      'Internal Instruction ID': '000000000000456', Status: '10', 'Instruction Acceptance/Rejection Date Time': '20261127124003',
    }],
    'Pledge Invocation': [{
      'Batch Number': '0000012', 'Pledgee DP ID': 'IN900001', 'Pledgee Client ID': '90000001', 'Total Number of Detail Records': '1', 'Number of Accepted Records': '1',
      ISIN: 'INE000A01011', Quantity: '1000', 'Execution Date': '20261124', 'Accept/Reject Flag': 'A', Remark: 'OK', 'SPEED-e Instruction ID': '123456789',
    }],
  },
  CDSL_RESPONSE: {
    'IDT (04)': [
      { 'Outcome (S/F)': 'S', 'Record number in the file': '1', 'Upload Type': '04', 'From BO id': '1200000000000001', ISIN: 'INE000A01011', Quantity: '1000',
        'Internal reference number': 'T26112000003', 'Business date/ Off-Market Transaction Date': '25112026', 'Transaction id / Sender Txn Ref No / DRN / PSN / FRN': 'T26112000003',
        'Buy or Sell flag': 'S', 'Settlement date': '24112026', 'Reason code for the trade': '1', 'NSDL DPID Client ID': '12345678', 'Transaction/TXN electronic flag': 'Y',
        'Unique Serial NO (USN)': '1' },
      { 'Outcome (S/F)': 'F', 'Error Description': 'TEST FAILURE MESSAGE', 'Error Code': 'E001', 'Record number in the file': '2', 'Upload Type': '04', 'From BO id': '1200000000000001',
        ISIN: 'INE000B01012', Quantity: '25.5', 'Internal reference number': 'T26112000004', 'Business date/ Off-Market Transaction Date': '25112026',
        'Buy or Sell flag': 'S', 'Transaction/TXN electronic flag': 'Y', 'Unique Serial NO (USN)': '2' },
    ],
  },
};

const TEMPLATE_FOR = {
  NSDL_BATCH: 'NSDL_Batch_Input_Template.xlsx',
  CDSL_BATCH: 'CDSL_Batch_Input_Template.xlsx',
  NSDL_RESPONSE: 'NSDL_Response_Input_Template.xlsx',
  CDSL_RESPONSE: 'CDSL_Response_Input_Template.xlsx',
};

/** Fill a template's trade columns (D, E, …) and return the workbook as a Buffer. */
export function buildWorkbook(kind, overrides = {}) {
  const wb = XLSX.read(fs.readFileSync(path.join(TEMPLATES_DIR, TEMPLATE_FOR[kind])), { type: 'buffer' });
  const data = { ...VALUES[kind], ...overrides };
  for (const [sheet, trades] of Object.entries(data)) {
    const ws = wb.Sheets[sheet];
    if (!ws) continue;
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let r = range.s.r; r <= range.e.r; r++) {
      const label = String(ws[XLSX.utils.encode_cell({ r, c: 0 })]?.v ?? '').trim();
      trades.forEach((t, i) => {
        if (label && t[label] !== undefined) ws[XLSX.utils.encode_cell({ r, c: 3 + i })] = { t: 's', v: String(t[label]) };
      });
    }
    range.e.c = Math.max(range.e.c, 3 + trades.length - 1);
    ws['!ref'] = XLSX.utils.encode_range(range);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
