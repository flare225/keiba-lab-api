import {sha256} from './card-evidence.js';
import {resultSourceMeta} from './official-result-sources-v3.39.0.js';
import {readVerifiedAutomaticExample} from './automatic-reference-training.js';
import {readAutomaticValidation} from './automatic-reference-validation.js';
import {readAutomaticLearningCandidate} from './automatic-learning-candidates.js';
import {EXPERIMENT,hash as experimentHash} from './learning-experiment-v3.40.0.js';
import {LEARNING_POLICY} from './learning-readiness-v3.34.0.js';
import {jstDay} from './history-collection-v3.37.0.js';

const LIMIT=10000;
const dateOk=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const parseKey=key=>{const m=/^(\d{4}-\d{2}-\d{2}):([^:]{1,12}):([1-9]|1[0-2])$/.exec(String(key||''));return m&&dateOk(m[1])?{date:m[1],venue:m[2],raceNo:Number(m[3])}:null};
const startMs=(date,time)=>{const m=/^(\d{1,2}):(\d{2})$/.exec(String(time||''));if(!m||Number(m[1])>23||Number(m[2])>59)return null;const n=Date.parse(`${date}T${String(Number(m[1])).padStart(2,'0')}:${m[2]}:00+09:00`);return Number.isFinite(n)?n:null};
const snapshotRunners=s=>Array.isArray(s?.runners)?s.runners:Array.isArray(s?.referenceAssessment?.allRunners)?s.referenceAssessment.allRunners:null;
const runnerIdentity=r=>({horseNo:Number(r?.horseNo??r?.horse_no),horseName:String(r?.horseName??r?.horse_name??'')});
const terminal=new Set(['scratched','excluded','did-not-finish','disqualified']);
const candidateRejectionPrefixes=Object.freeze([
 ['自動学習候補のハッシュ','candidate-record-hash'],
 ['自動事前予想と学習候補の対応','prediction-linkage'],
 ['独立事前予想と公式結果の検証済み学習候補','prediction-or-candidate-missing'],
 ['公式結果のSHA','result-sha'],
 ['独立事前評価の由来・全馬対応','runner-coverage-or-provenance'],
 ['保存時の特徴量・順位・スコア','prediction-feature-mismatch'],
 ['公式結果ラベルの形式','invalid-result-label'],
 ['勝馬を含む比較可能な結果','no-comparable-winner'],
]);

async function optionalRows(db,sql){try{return(await db.prepare(sql).all()).results||[]}catch(e){if(/no such table/i.test(String(e)))return[];throw e}}

function resultReconciled(lock,results){
 const runners=snapshotRunners(lock.snapshot);if(!runners?.length||runners.length!==Number(lock.runner_count))return false;
 const byNo=new Map(results.map(x=>[Number(x.horse_no),x]));
 if(results.length!==runners.length||byNo.size!==runners.length)return false;
 const urls=new Set(results.map(x=>x.source_url)),pageShas=new Set(results.map(x=>x.source_sha256));
 if(urls.size!==1||pageShas.size!==1||! /^[a-f0-9]{64}$/.test(String(results[0]?.source_sha256||'')))return false;
 const meta=resultSourceMeta(results[0].source_url);if(!meta||meta.raceKey!==lock.race_key)return false;
 return runners.every(raw=>{
  const r=runnerIdentity(raw),o=byNo.get(r.horseNo);
  if(!r.horseName||!o||o.horse_name!==r.horseName)return false;
  return o.finish_position!=null?Number.isInteger(Number(o.finish_position))&&Number(o.finish_position)>=1&&Number(o.finish_position)<=runners.length:terminal.has(o.finish_status);
 })&&results.some(x=>Number(x.finish_position)===1);
}

async function validationManifestMembership(db,resultsByKey){
 const map=new Map(),invalid=new Map(),resultHashes=new Map();
 const resultDigest=async key=>{
  if(!resultHashes.has(key)){
   const rows=(resultsByKey.get(key)||[]).map(({horse_no,horse_name,finish_position,finish_status,source_url,source_sha256})=>({horse_no,horse_name,finish_position,finish_status,source_url,source_sha256}));
   resultHashes.set(key,await sha256(JSON.stringify(rows)));
  }
  return resultHashes.get(key);
 };
 const rows=await optionalRows(db,'SELECT validation_sha256 FROM lab_automatic_shadow_validation_v1 ORDER BY validation_sha256');
 for(const row of rows){
  const read=await readAutomaticValidation(db,row.validation_sha256);
  if(!read.integrityVerified)throw Error('validation manifest integrity unavailable');
  for(const race of read.record.races||[]){
   if(!parseKey(race.raceKey)||typeof race.predictionSha256!=='string')continue;
   const k=`${read.record.sourceModel}\n${race.raceKey}\n${race.predictionSha256}`;
   if(race.resultSha256===await resultDigest(race.raceKey))map.set(k,'automatic-validation-manifest');
   else invalid.set(k,'validation-result-sha-mismatch');
  }
 }
 let frozenProtocol=false;
 try{
  const p=await db.prepare('SELECT protocol_json,protocol_sha256,frozen_at FROM lab_learning_protocols WHERE id=?').bind(EXPERIMENT.id).first();
  frozenProtocol=!!p&&p.protocol_json===JSON.stringify(EXPERIMENT)&&await experimentHash(p.protocol_json)===p.protocol_sha256&&jstDay(Date.parse(p.frozen_at))<EXPERIMENT.validationFrom;
 }catch(e){if(!/no such table/i.test(String(e)))throw e;}
 if(!frozenProtocol)return{map,invalid};
 const features=await optionalRows(db,`SELECT f.race_key,f.race_date,f.phase,f.features_json,f.features_sha256,l.labels_json,l.labels_sha256
  FROM lab_learning_features f LEFT JOIN lab_learning_labels l ON l.experiment_id=f.experiment_id AND l.race_key=f.race_key
  WHERE f.experiment_id='${EXPERIMENT.id}' AND f.phase IN ('training','validation') ORDER BY f.race_key`);
 for(const row of features){
  const k=`${EXPERIMENT.baselineModelVersion}\n${row.race_key}\n*`;
  if(!row.labels_json||await experimentHash(row.features_json)!==row.features_sha256||await experimentHash(row.labels_json)!==row.labels_sha256){invalid.set(k,'frozen-experiment-label-or-feature-integrity-invalid');continue;}
  let featuresJson,labels;try{featuresJson=JSON.parse(row.features_json);labels=JSON.parse(row.labels_json)}catch{continue}
  if(!dateOk(row.race_date)||featuresJson.race?.date!==row.race_date||featuresJson.race?.raceKey!==row.race_key||!Array.isArray(featuresJson.runners)||labels.length!==featuresJson.runners.length)continue;
  const official=resultsByKey.get(row.race_key)||[],byNo=new Map(official.map(x=>[Number(x.horse_no),x]));
  const exactLabels=labels.length===official.length&&labels.every(l=>{const r=byNo.get(Number(l.horse_no));return r&&r.horse_name===l.horse_name&&r.finish_position===l.finish_position&&r.finish_status===l.finish_status&&r.source_url===l.source_url&&r.source_sha256===l.source_sha256;});
  const exactRunners=featuresJson.runners.length===official.length&&featuresJson.runners.every(r=>{const x=byNo.get(Number(r.horseNo));return x&&x.horse_name===r.horseName;});
  if(!exactLabels||!exactRunners){invalid.set(k,'frozen-experiment-result-linkage-mismatch');continue;}
  const model=EXPERIMENT.baselineModelVersion;
  map.set(`${model}\n${row.race_key}\n${featuresJson.predictionSha256||''}`,row.phase==='validation'?'frozen-experiment-validation':'frozen-experiment-training');
  // This protocol fixed its race-date split before validation began. Its feature
  // manifest predates predictionSha256, so match the already-sealed same-model race
  // by key and model; never infer validation from a newly chosen date boundary.
  if(!featuresJson.predictionSha256)map.set(k,row.phase==='validation'?'frozen-experiment-validation':'frozen-experiment-training');
 }
 return{map,invalid};
}

async function automaticTrainingKeys(db,locks,resultsByKey){
 const keys=new Set(),reasons=new Map();
 for(const lock of locks){
  if(lock.model_version!=='existing-safe-core-1.5-recent-three-v1')continue;
  const t=parseKey(lock.race_key);if(!t)continue;
  const saved=await readAutomaticLearningCandidate(db,t);
  if(!saved.available){reasons.set(lock.race_key,'automatic-candidate-not-saved');continue;}
  try{
   const candidate=await readVerifiedAutomaticExample(db,t);
   const rows=(resultsByKey.get(lock.race_key)||[]).map(({horse_no,horse_name,finish_position,finish_status,source_url,source_sha256})=>({horse_no,horse_name,finish_position,finish_status,source_url,source_sha256}));
   const resultSha256=await sha256(JSON.stringify(rows));
   if(candidate.original&&candidate.label.modelVersion===lock.model_version&&candidate.evidence.predictionSha256===lock.prediction_sha256&&candidate.label.resultSha256===resultSha256)
    keys.add(`${lock.model_version}\n${lock.race_key}\n${lock.prediction_sha256}`);
   else reasons.set(lock.race_key,candidate.label.resultSha256!==resultSha256?'automatic-candidate-result-sha-mismatch':'automatic-candidate-model-or-prediction-sha-mismatch');
  }catch(e){
   const message=String(e.message||e);
   if(e.d1DailyReadLimit||/exceeded D1.*daily row read limit/i.test(message)||!/^自動学習候補のハッシュ|^自動事前予想と学習候補の対応|^独立事前予想と公式結果の検証済み学習候補/.test(message))throw e;
   reasons.set(lock.race_key,'automatic-candidate-integrity-invalid');
  }
 }
 return{keys,reasons};
}

export async function candidateDispositionReason(candidate,locks,resultsByKey,qualifiedKeys){
 const identity=`${candidate.modelVersion}\n${candidate.raceKey}\n${candidate.predictionSha256}`;
 if(qualifiedKeys.has(identity))return null;
 const matches=locks.filter(l=>l.race_key===candidate.raceKey&&l.model_version===candidate.modelVersion);
 if(!matches.length)return'no-same-model-lock';
 for(const row of matches){
  if(!row.seal_id)return'prospective-seal-missing';
  if(row.sealed_at!==row.metadata_sealed_at)return'seal-timestamp-mismatch';
  let snapshot;try{snapshot=JSON.parse(row.snapshot_json)}catch{return'prediction-sha-not-verified';}
  const digestOk=!!row.snapshot_sha256&&row.snapshot_sha256===candidate.predictionSha256&&await sha256(row.snapshot_json)===row.snapshot_sha256;
  if(!digestOk)return'prediction-sha-not-verified';
  const key=parseKey(row.race_key),start=startMs(row.race_date,row.start_time);
  if(!key||!start||!row.program_url)return'official-start-unverified';
  if(!/^https:\/\/(www\.)?jra\.(go\.jp|jp)\//.test(row.program_url))return'official-program-unverified';
  if(Date.parse(row.sealed_at)>=start)return'lock-at-or-after-official-start';
  const lock={...row,snapshot,runner_count:Number(row.runner_count)};
  if(!resultReconciled(lock,resultsByKey.get(row.race_key)||[]))return'official-results-not-reconciled';
 }
 return'model-prediction-lock-mismatch';
}

async function readCandidateComparison(db,{from,through,automaticTraining,qualified}){
 let rows=[];
 try{rows=(await db.prepare(`SELECT race_key,record_json FROM lab_automatic_learning_candidates_v1
  WHERE race_key>=? AND race_key<? ORDER BY race_key LIMIT ?`).bind(`${from}:`,`${through};`,LIMIT+1).all()).results||[];}
 catch(e){if(!/no such table/i.test(String(e)))throw e;}
 if(rows.length>LIMIT)throw Error('保存済候補が上限を超えたため監査期間を分割してください。');
 const candidates=[],groups=new Map();
 for(const row of rows){
  let record;try{record=JSON.parse(row.record_json)}catch{continue;}
  const modelVersion=typeof record?.modelVersion==='string'&&record.modelVersion.trim()?record.modelVersion:'unknown';
  const group=groups.get(modelVersion)||{modelVersion,savedCount:0,usableCount:0,usableDays:new Set(),unmatched:[]};
  group.savedCount++;groups.set(modelVersion,group);
  const key=parseKey(row.race_key);
  if(!key||record.raceKey!==row.race_key)continue;
  try{
   const example=await readVerifiedAutomaticExample(db,key);
   if(example.label.modelVersion!==modelVersion)continue;
   const identity=`${modelVersion}\n${row.race_key}\n${example.evidence.predictionSha256}`;
   candidates.push({modelVersion,raceKey:row.race_key,predictionSha256:example.evidence.predictionSha256,date:key.date,identity});
   group.usableCount++;group.usableDays.add(key.date);
  }catch(e){
   const message=String(e.message||e);
   if(e.d1DailyReadLimit||/exceeded D1.*daily row read limit/i.test(message))throw e;
   if(!candidateRejectionPrefixes.some(([prefix])=>message.startsWith(prefix)))throw e;
  }
 }
 const raceKeys=[...new Set(candidates.map(x=>x.raceKey))];
 const locks=[];
 if(raceKeys.length){
  const raw=(await db.prepare(`SELECT l.id lock_id,l.race_key,l.model_version,l.track_condition,l.seal_kind,l.snapshot_json,l.sealed_at,
   s.id seal_id,s.snapshot_sha256,s.runner_count,s.sealed_at metadata_sealed_at,
   r.race_date,r.runner_count official_runner_count,p.start_time,p.source_url program_url
   FROM lab_model_locks l LEFT JOIN lab_prospective_seals s ON s.race_key=l.race_key AND s.model_version=l.model_version AND s.track_condition=l.track_condition AND s.seal_kind=l.seal_kind
   LEFT JOIN jra_races r ON r.race_key=l.race_key
   LEFT JOIN jra_race_program p ON p.race_date=r.race_date AND p.venue=r.venue AND p.race_no=r.race_no
   WHERE l.race_key IN (SELECT value FROM json_each(?)) ORDER BY l.model_version,l.race_key,l.sealed_at`).bind(JSON.stringify(raceKeys)).all()).results||[];
  locks.push(...raw);
 }
 const lockRaceKeys=[...new Set(locks.map(x=>x.race_key))];
 const lockResults=lockRaceKeys.length?((await db.prepare(`SELECT race_key,horse_no,horse_name,finish_position,finish_status,source_url,source_sha256
  FROM lab_race_result_details WHERE race_key IN (SELECT value FROM json_each(?)) ORDER BY race_key,horse_no`).bind(JSON.stringify(lockRaceKeys)).all()).results||[]):[];
 const resultsByKey=new Map();for(const r of lockResults){const a=resultsByKey.get(r.race_key)||[];a.push(r);resultsByKey.set(r.race_key,a)}
 const qualifiedKeys=new Set(qualified.map(x=>`${x.model_version}\n${x.race_key}\n${x.prediction_sha256}`));
 for(const candidate of candidates){
  const group=groups.get(candidate.modelVersion);
  const reason=await candidateDispositionReason(candidate,locks,resultsByKey,qualifiedKeys);
  if(reason)group.unmatched.push({raceKey:candidate.raceKey,reason});
 }
 return{savedCount:rows.length,models:[...groups.values()].sort((a,b)=>a.modelVersion.localeCompare(b.modelVersion)).map(g=>({
  modelVersion:g.modelVersion,savedCandidateCount:g.savedCount,usableCandidateCount:g.usableCount,
  usableRaceDays:g.usableDays.size,preStartLockAndResultsCount:g.usableCount-g.unmatched.length,
  outsidePreStartLockAndResultsCount:g.unmatched.length,
  outsideReasons:Object.fromEntries([...g.unmatched.reduce((m,x)=>m.set(x.reason,(m.get(x.reason)||0)+1),new Map())].sort(([a],[b])=>a.localeCompare(b))),
  outsidePreStartLockAndResults:g.unmatched.sort((a,b)=>a.raceKey.localeCompare(b.raceKey))
 }))};
}

async function legacyTrainingEligibility(locks){
 const legacy=locks.filter(x=>x.model_version===LEARNING_POLICY.modelVersion);
 const eligible=new Set(),excluded=new Map();
 for(const lock of legacy){
  const runners=snapshotRunners(lock.snapshot)||[],ranks=runners.map(r=>Number(r.rank));
  const snapshotMatches=lock.snapshot.race?.raceKey===lock.race_key&&lock.snapshot.race?.trackCondition===lock.track_condition&&lock.snapshot.sealKind===lock.seal_kind&&lock.snapshot.quality?.validationCreditEligible===true&&lock.snapshot.quality?.outcomeCountAtSeal===0&&lock.snapshot.quality?.targetResultUsed!==true&&lock.snapshot.quality?.humanMarksUsed!==true;
  const futureLockMatches=lock.seal_kind==='prospective-holdout'&&Number(lock.future_day_lock)===1&&Number(lock.outcome_count_at_seal)===0&&jstDay(Date.parse(lock.sealed_at))<lock.race_date;
  const fullRankPool=runners.length===Number(lock.runner_count)&&ranks.every(n=>Number.isInteger(n)&&n>=1&&n<=runners.length)&&new Set(ranks).size===runners.length;
  const featureReady=fullRankPool&&runners.every(r=>Object.values(r.components||{}).filter(v=>typeof v==='number'&&Number.isFinite(v)).length>=2);
  if(snapshotMatches&&futureLockMatches&&featureReady)eligible.add(lock.race_key);else excluded.set(lock.race_key,!snapshotMatches?'sealed-snapshot-provenance-mismatch':!futureLockMatches?'not-eligible-as-future-day-training-lock':'sealed-features-insufficient');
 }
 return{eligible,excluded};
}

export async function preRaceLockDispositionAudit(db,{from='2016-01-01',through}={},now=Date.now()){
 const today=jstDay(now);
 through=through||today;
 if(!dateOk(from)||!dateOk(through)||from>through||through>today)throw Error('監査期間の日付を確認してください。');
 const raw=(await db.prepare(`SELECT l.id lock_id,l.race_key,l.model_version,l.track_condition,l.seal_kind,l.snapshot_json,l.sealed_at,
  s.race_date,s.snapshot_sha256,s.runner_count,s.future_day_lock,s.outcome_count_at_seal,s.sealed_at metadata_sealed_at,
  r.runner_count official_runner_count,p.start_time,p.source_url program_url
  FROM lab_model_locks l JOIN lab_prospective_seals s ON s.race_key=l.race_key AND s.model_version=l.model_version AND s.track_condition=l.track_condition AND s.seal_kind=l.seal_kind
  JOIN jra_races r ON r.race_key=l.race_key JOIN jra_race_program p ON p.race_date=r.race_date AND p.venue=r.venue AND p.race_no=r.race_no
  WHERE r.race_date>=? AND r.race_date<=? AND datetime(l.sealed_at)<datetime(r.race_date||'T'||p.start_time||':00+09:00')
   AND (p.source_url LIKE 'https://www.jra.go.jp/%' OR p.source_url LIKE 'https://jra.go.jp/%' OR p.source_url LIKE 'https://www.jra.jp/%' OR p.source_url LIKE 'https://jra.jp/%')
  ORDER BY l.model_version,l.race_key,l.sealed_at LIMIT ?`).bind(from,through,LIMIT+1).all()).results||[];
 if(raw.length>LIMIT)throw Error('対象が上限を超えたため期間を分割してください。');
 const candidateLocks=[],base={preStartLocks:0,predictionShaVerified:0,officialResultsReconciled:0};
 for(const row of raw){
  const start=startMs(row.race_date,row.start_time);if(!start||Date.parse(row.sealed_at)>=start)continue;
  base.preStartLocks++;
  if(row.sealed_at!==row.metadata_sealed_at||!row.snapshot_sha256||await sha256(row.snapshot_json)!==row.snapshot_sha256)continue;
  base.predictionShaVerified++;
  let snapshot;try{snapshot=JSON.parse(row.snapshot_json)}catch{continue}
  const runners=snapshotRunners(snapshot);
  if(!Array.isArray(runners)||!runners.length||runners.length!==Number(row.runner_count)||Number(row.runner_count)!==Number(row.official_runner_count))continue;
  const identities=runners.map(runnerIdentity);if(identities.some(x=>!x.horseName||!Number.isInteger(x.horseNo)||x.horseNo<1)||new Set(identities.map(x=>x.horseNo)).size!==identities.length)continue;
  const key=parseKey(row.race_key);if(!key||snapshot.race?.raceKey!==row.race_key&&snapshot.race?.storedCardKey!==row.race_key)continue;
  candidateLocks.push({...row,prediction_sha256:row.snapshot_sha256,snapshot,runner_count:Number(row.runner_count),race_date:key.date,venue:key.venue,race_no:key.raceNo});
 }
 const keyJson=JSON.stringify([...new Set(candidateLocks.map(x=>x.race_key))]);
 const results=keyJson==='[]'?[]:((await db.prepare(`SELECT race_key,horse_no,horse_name,finish_position,finish_status,source_url,source_sha256
  FROM lab_race_result_details WHERE race_key IN (SELECT value FROM json_each(?)) ORDER BY race_key,horse_no`).bind(keyJson).all()).results||[]);
 const resultsByKey=new Map();for(const r of results){const a=resultsByKey.get(r.race_key)||[];a.push(r);resultsByKey.set(r.race_key,a)}
 const qualified=[];
 for(const lock of candidateLocks){if(resultReconciled(lock,resultsByKey.get(lock.race_key)||[]))qualified.push(lock)}
 base.officialResultsReconciled=qualified.length;
 const validations=await validationManifestMembership(db,resultsByKey),automaticTraining=await automaticTrainingKeys(db,qualified,resultsByKey),legacy=await legacyTrainingEligibility(qualified);
 const candidateComparison=await readCandidateComparison(db,{from,through,qualified});
 const groups=new Map();
 for(const lock of qualified){
  const version=lock.model_version,key=`${version}\n${lock.race_key}\n${lock.prediction_sha256}`;
  const validation=validations.map.get(key)||validations.map.get(`${version}\n${lock.race_key}\n*`);
  const trained=automaticTraining.keys.has(key)||legacy.eligible.has(lock.race_key)||validations.map.get(`${version}\n${lock.race_key}\n*`)==='frozen-experiment-training';
  let classification,reason=null,evidence=null;
  if(validation){classification='validation-counted';evidence=validation;}
  else if(trained){classification='training-usable';evidence=legacy.eligible.has(lock.race_key)?'verified-pre-race-sealed-features':automaticTraining.keys.has(key)?'verified-automatic-candidate':'frozen-experiment-training';}
  else{classification='neither';reason=version===LEARNING_POLICY.modelVersion?legacy.excluded.get(lock.race_key)||'no-training-eligible-sealed-features':automaticTraining.reasons.get(lock.race_key)||validations.invalid.get(key)||validations.invalid.get(`${version}\n${lock.race_key}\n*`)||'no-verified-model-linked-training-or-validation-manifest';}
  if(!groups.has(version))groups.set(version,{modelVersion:version,races:[],counts:{validationCounted:0,trainingUsable:0,neither:0},neitherReasons:{}});
  const g=groups.get(version);g.races.push({raceKey:lock.race_key,lockedAt:lock.sealed_at,raceStartAt:`${lock.race_date}T${String(Number(lock.start_time.slice(0,2))).padStart(2,'0')}:${lock.start_time.slice(-2)}:00+09:00`,predictionShaVerified:true,officialResultReconciled:true,classification,...(reason?{reason}:{}),...(evidence?{evidence}: {})});
  g.counts[classification==='validation-counted'?'validationCounted':classification==='training-usable'?'trainingUsable':'neither']++;
  if(classification==='neither')g.neitherReasons[reason]=(g.neitherReasons[reason]||0)+1;
 }
 return{from,through,scopeCounts:base,models:[...groups.values()].sort((a,b)=>a.modelVersion.localeCompare(b.modelVersion)).map(g=>({...g,races:g.races.sort((a,b)=>a.raceKey.localeCompare(b.raceKey)),neitherReasons:Object.fromEntries(Object.entries(g.neitherReasons).sort(([a],[b])=>a.localeCompare(b)))})),candidateComparison,guardrails:{readOnly:true,retroactiveValidationAssignment:false,trainingExecuted:false,candidateSupplementation:false,hashesAndCandidateBodiesOmitted:true}};
}
