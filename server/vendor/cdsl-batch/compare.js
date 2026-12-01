#!/usr/bin/env node
"use strict";

// Compare two CDSL Common Upload files without trimming meaningful content.
// Usage: node compare.js --expected "reference.txt" --actual "output\bobo\generated.txt"
const fs=require('fs');
const path=require('path');
function arg(name,fallback=null){const i=process.argv.indexOf(`--${name}`);return i>=0?(process.argv[i+1]||fallback):fallback;}
function usage(){console.log(`CDSL Common Upload File Comparator\nRequired: --expected <file> --actual <file>\nOptional: --outdir <folder> (default: comparison_reports)\nExample: node compare.js --expected "manual-reference.txt" --actual "output\\bobo\\18...txt"`);}
function read(file){if(!fs.existsSync(file))throw new Error(`File not found: ${file}`);const s=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n');if(s.at(-1)==='')s.pop();return s;}
function cell(v){return `"${String(v??'').replace(/"/g,'""')}"`;}
const HEADER_FIELDS=[
 ['DP ID',6],['Operator ID',6],['Total No. of Records',6],['File Extension / Running Serial',null],['Business Date',8]
];
function headerFieldAt(pos){let start=0;for(const [name,width] of HEADER_FIELDS){const size=width??(pos-start);if(pos>=start&&pos<start+size)return name;start+=size;}return 'Common header';}
const DETAIL_TAGS={
 '4':['Tp','Usn','Dt','Bnfcry','ISIN','Qty','Flg','Trf','Clnt','Brkr','Sttlm','Ref','CntrSttlm','Rsn','Arf','Txnelflg','Poa','Dis','Mkropid','Ckropid','Vfropid','Conamt','Remk','Paymod','Bnkno','Bnkname','Brnchname','Xfername','Xferdt','Chqrefno','EPidntfr','EntIdntfr','Ucc','Seg','Ucmid','Tm','Uexid','CuspaTxn','CuspaClnt','CuspaCMBP'],
 '5':['Tp','Usn','Dt','Bnfcry','CtrPty','ISIN','Qty','Flg','Trf','Rsn','Ref','Sttlm','CntrSttlm','Arf','Txnelflg','Poa','Dis','Mkropid','Ckropid','Vfropid','Conamt','Remk','Paymod','Bnkno','Bnkname','Brnchname','Xfername','Xferdt','Chqrefno','EntIdntfr','Ucc','Seg','Ucmid','Tm','Uexid','CuspaTxn','CuspaID'],
 '7':['Tp','Usn','Pldgtp','Subtp','Psn','Bnfcry','Ctrpty','ISIN','Ctrptyref','Cntr','Prtqty','Remk','Excdt','Rcvdt','Invamt','CuspaTxn','Ctgry','EPAcct','Sttlm','Brkr','Xchg','Ucc','Seg','Clr','Mmb','Tm','EntIdntfr']
};
function detailTags(s){return [...s.matchAll(/<([A-Za-z][A-Za-z0-9]*)>(.*?)<\/\1>/g)].map(m=>({name:m[1],value:m[2],start:m.index,end:m.index+m[0].length}));}
function describe(r,c,expected,actual){
 if(r===0)return `${headerFieldAt(c)} in common header`;
 const et=detailTags(expected),at=detailTags(actual);
 let i=et.findIndex(t=>c>=t.start&&c<t.end);if(i<0)i=at.findIndex(t=>c>=t.start&&c<t.end);
 if(i<0){i=Math.min(et.length,at.length);if(i>=et.length)return at[i]?`Unexpected <${at[i].name}> tag in actual detail`:'Detail record content';return `Missing <${et[i].name}> tag in actual detail`;}
 const x=et[i],y=at[i];
 if(!y)return `Missing <${x.name}> tag in actual detail`;
 if(x.name!==y.name)return `Tag mismatch: expected <${x.name}>, found <${y.name}>`;
 return `<${x.name}> tag value mismatch`;
}
function main(){
 if(process.argv.includes('--help')||process.argv.includes('-h'))return usage();
 const ep=arg('expected'),ap=arg('actual');if(!ep||!ap){usage();throw new Error('Both --expected and --actual are required.');}
 const e=read(ep),a=read(ap),rows=[];let diffRecords=0,charDiffs=0,lengthMismatches=0;
 for(let r=0;r<Math.max(e.length,a.length);r++){
  if(e[r]===undefined||a[r]===undefined){diffRecords++;rows.push([r+1,'Record','',e[r]??'<MISSING RECORD>',a[r]??'<MISSING RECORD>','Detail record missing']);continue;}
  let changed=false;if(e[r].length!==a[r].length){changed=true;lengthMismatches++;rows.push([r+1,r===0?'Common header':'Detail record','',e[r].length,a[r].length,r===0?'Common header length mismatch':'Detail record length mismatch']);}
  for(let c=0;c<Math.max(e[r].length,a[r].length);c++){const x=e[r][c]??'',y=a[r][c]??'';if(x!==y){changed=true;charDiffs++;rows.push([r+1,describe(r,c,e[r],a[r]),c+1,x||'<END>',y||'<END>',r===0?'Header value mismatch':'XML tag content mismatch']);}}
  if(changed)diffRecords++;
 }
 const dir=arg('outdir','comparison_reports');fs.mkdirSync(dir,{recursive:true});const stamp=new Date().toISOString().replace(/[:.]/g,'-');
 const csv=path.join(dir,`cdsl_comparison_${stamp}.csv`),txt=path.join(dir,`cdsl_comparison_${stamp}.txt`);
 fs.writeFileSync(csv,[['Record','Field','Position (1-based)','Expected','Actual','Issue'],...rows].map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n','utf8');
 const summary=['CDSL COMMON UPLOAD FILE COMPARISON REPORT','',`Expected file: ${path.resolve(ep)}`,`Actual file:   ${path.resolve(ap)}`,'',`Expected record count: ${e.length}`,`Actual record count: ${a.length}`,`Records with differences: ${diffRecords}`,`Record length mismatches: ${lengthMismatches}`,`Character position mismatches: ${charDiffs}`,`Overall result: ${rows.length?'FAIL — discrepancies found':'PASS — files match exactly'}`];
 if(!rows.length)summary.push('','No discrepancies found.');else{summary.push('','Differences (positions are 1-based):');for(const x of rows)summary.push(`Record ${x[0]} | ${x[5]} | Position ${x[2]||'-'} | Expected ${JSON.stringify(x[3])} | Actual ${JSON.stringify(x[4])}`);}
 fs.writeFileSync(txt,summary.join('\n')+'\n','utf8');console.log(summary.join('\n'));console.log(`\nText report: ${path.resolve(txt)}\nCSV report:  ${path.resolve(csv)}`);if(rows.length)process.exitCode=1;
}
try{main();}catch(err){console.error(`ERROR: ${err.message}`);process.exitCode=2;}
