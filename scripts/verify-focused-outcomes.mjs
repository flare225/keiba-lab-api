const API='https://keiba-lab-api.sekai-no-bancyou.workers.dev';
const targets=[
 {name:'Naruo Kinen',date:'2026-12-05',venue:'阪神',raceNo:11},
 {name:'Champions Cup',date:'2026-12-06',venue:'中京',raceNo:11},
 {name:'Chunichi Shimbun Hai',date:'2026-12-12',venue:'中京',raceNo:11},
 {name:'Capella Stakes',date:'2026-12-13',venue:'中山',raceNo:11}
];
async function readJson(url,{requireOk=true}={}){
 const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(15000),headers:{accept:'application/json'}});
 const text=await response.text();
 if(!response.ok)throw Error(`GET ${new URL(url).pathname} returned HTTP ${response.status}: ${text.slice(0,240)}`);
 let body;try{body=JSON.parse(text)}catch{throw Error('Read-only endpoint returned invalid JSON')}
 if(requireOk&&body?.ok!==true)throw Error('Read-only endpoint did not confirm ok=true');
 return body;
}
const candidates=[];
for(const target of targets){
 const url=new URL('/v1/lab/automatic-learning-candidate',API);
 url.search=new URLSearchParams({date:target.date,venue:target.venue,race_no:String(target.raceNo)}).toString();
 const body=await readJson(url);
 const record=body.available?body.record:null;
 candidates.push({
  name:target.name,raceKey:`${target.date}:${target.venue}:${target.raceNo}`,
  available:body.available===true,integrityVerified:body.integrityVerified===true,
  modelVersion:record?.modelVersion??null,rowCount:Array.isArray(record?.rows)?record.rows.length:0,
  predictionSha256:record?.predictionSha256??null,resultSha256:record?.resultSha256??null,
  labelSha256:body.labelSha256??null
 });
}
const auditUrl=new URL('/v1/lab/pre-race-lock-disposition-audit',API);
auditUrl.search=new URLSearchParams({from:'2026-12-05',through:'2026-12-13'}).toString();
const audit=await readJson(auditUrl,{requireOk:false});
if(audit.guardrails?.readOnly!==true||audit.guardrails?.trainingExecuted!==false||audit.guardrails?.candidateSupplementation!==false)throw Error('LOCK/result audit did not confirm read-only guardrails');
const raceKeys=new Set(targets.map(t=>`${t.date}:${t.venue}:${t.raceNo}`));
const lockRows=(audit.models||[]).flatMap(model=>(model.races||[])
 .filter(r=>raceKeys.has(r.raceKey))
 .map(r=>({modelVersion:model.modelVersion,...r})));
const report={
 checkedAt:new Date().toISOString(),
 scope:'four explicitly reviewed main races only',
 candidates,
 lockAndResultAudit:{scopeCounts:audit.scopeCounts,matchingRaces:lockRows,
  candidateComparison:audit.candidateComparison,
  guardrails:audit.guardrails}
};
console.log(JSON.stringify(report,null,2));
if(process.env.GITHUB_STEP_SUMMARY){
 const lines=[
  '# KEIBA LABO focused outcome readback',
  '',
  '| Race | Candidate | Integrity | Rows | Model | Prediction SHA | Result SHA | Label SHA |',
  '|---|---:|---:|---:|---|---|---|---|',
  ...candidates.map(c=>`| ${c.name} | ${c.available?'saved':'not saved'} | ${c.integrityVerified?'verified':'—'} | ${c.rowCount} | ${c.modelVersion??'—'} | ${c.predictionSha256??'—'} | ${c.resultSha256??'—'} | ${c.labelSha256??'—'} |`),
  '',
  '## Pre-race LOCK and official-result audit',
  '',
  '`scopeCounts`: `'+JSON.stringify(audit.scopeCounts)+'`',
  '',
  ...lockRows.map(r=>`- ${r.raceKey}: ${r.classification}${r.reason?'; '+r.reason:''}; pre-start LOCK SHA verified=${r.predictionShaVerified}; official result reconciled=${r.officialResultReconciled}`),
  '',
  '`candidateComparison`: `'+JSON.stringify(audit.candidateComparison)+'`',
  '',
  '`guardrails`: `'+JSON.stringify(audit.guardrails)+'`'
 ];
 const {appendFile}=await import('node:fs/promises');
 await appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\\n')+'\\n');
}
