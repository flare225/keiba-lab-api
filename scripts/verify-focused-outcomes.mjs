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
const predictionChecks=[];
for(const target of targets.slice(2)){
 const url=new URL('/v1/lab/automatic-prediction',API);
 url.search=new URLSearchParams({date:target.date,venue:target.venue,race_no:String(target.raceNo),include_pending:'1',include_lock:'1'}).toString();
 const body=await readJson(url);
 predictionChecks.push({
  name:target.name,raceKey:`${target.date}:${target.venue}:${target.raceNo}`,
  available:body.available===true,integrityVerified:body.integrityVerified===true,
  modelVersion:body.snapshot?.modelVersion??null,snapshotSha256:body.snapshotSha256??null,
  pendingStatus:body.pending?.status??null,
  missingHistoryDetails:Array.isArray(body.pending?.detail?.missingHistoryDetails)?body.pending.detail.missingHistoryDetails.map(h=>({horseNo:h.horseNo,horseName:h.horseName,reason:h.reason,storedPriorRows:h.storedPriorRows,selectedPriorRows:h.selectedPriorRows,validFinishRows:h.validFinishRows,warnings:h.warnings,notes:h.notes})):[],
  lock:body.lock?{
   available:body.lock.available===true,locked:body.lock.locked===true,
   integrityVerified:body.lock.integrityVerified===true,preRaceVerified:body.lock.preRaceVerified===true,
   snapshotSha256:body.lock.snapshotSha256??null,lockedAt:body.lock.lockedAt??null,
   status:body.lock.status??null,pendingStatus:body.lock.pending?.status??null
  }:null
 });
}
const historyConflictChecks=[];
for(const [target,horseNos] of [
 [targets[2],[4]],
 [targets[3],[4,11,15]]
]){
 const url=new URL('/v1/lab/history-conflict-audit',API);
 url.search=new URLSearchParams({date:target.date,venue:target.venue,race_no:String(target.raceNo),horse_no:horseNos.join(',')}).toString();
 const body=await readJson(url);
 if(body.guardrails?.readOnly!==true||body.guardrails?.externalRequests!==0||body.guardrails?.historyRowsChanged!==false)throw Error('History conflict endpoint did not confirm read-only guardrails');
 historyConflictChecks.push({raceKey:target.date+':'+target.venue+':'+target.raceNo,results:body.results,guardrails:body.guardrails});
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
 candidates,predictionChecks,historyConflictChecks,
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
  '## Saved prediction and pre-race LOCK for the two December mains',
  '',
  ...predictionChecks.map(p=>`- ${p.name}: prediction saved=${p.available}; prediction SHA verified=${p.integrityVerified}; LOCK=${p.lock?.locked?'locked':'not locked'}; LOCK SHA=${p.lock?.snapshotSha256??'—'}; pending=${p.pendingStatus??p.lock?.pendingStatus??'—'}`),
  ...predictionChecks.flatMap(p=>p.missingHistoryDetails.map(h=>`  - 馬番${h.horseNo} ${h.horseName}: ${h.reason}; stored=${h.storedPriorRows??'unknown'}, selected=${h.selectedPriorRows}, valid=${h.validFinishRows}; warnings=${(h.warnings||[]).join(',')||'none'}`)),
  '',
  '## Source-value conflict details for blocked runners',
  '',
  ...historyConflictChecks.flatMap(p=>p.results.map(r=>`- ${p.raceKey} 馬番${r.horseNo} ${r.horseName}: ${(r.warnings||[]).join(',')||'no warnings'}; ${(r.conflictDetails||[]).map(d=>d.date+'/'+d.venue+' '+d.field+': '+d.observations.map(o=>o.provider+'='+o.value+' ('+o.sourceUrl+')').join(' vs ')).join(' | ')||'no conflict details'}`)),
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
 await appendFile(process.env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
