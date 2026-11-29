import test from 'node:test';
import assert from 'node:assert/strict';
import {sha256} from '../src/card-evidence.js';
import {hash as experimentHash,EXPERIMENT} from '../src/learning-experiment-v3.40.0.js';
import {candidateDispositionReason,preRaceLockDispositionAudit} from '../src/pre-race-lock-disposition-audit.js';
import worker from '../src/index-v3.49.0.js';

const raceKey='2026-11-29:東京:12';
const sourceSha='a'.repeat(64);
const resultUrl=key=>{const raceNo=key.split(':')[2];return `https://www.jra.go.jp/JRADB/accessS.html?CNAME=pw01sde010520260508${String(raceNo).padStart(2,'0')}20261129/F9`;};
const runners=components=>[
 {horseNo:1,horseName:'サンプルホースA',rank:1,components},
 {horseNo:2,horseName:'サンプルホースB',rank:2,components}
];
function lock(model,at,featureValues=true){
 const components=featureValues?{basicAbilityResults:70,recentPerformanceDevelopment:60,paceStyleFit:50,courseDistanceFit:80,ground:70,conditionPrep:55}:{basicAbilityResults:null,recentPerformanceDevelopment:null,paceStyleFit:null,courseDistanceFit:null,ground:null,conditionPrep:null};
 const snapshot={race:{raceKey,date:'2026-11-29',trackCondition:'良',runnerCount:2},sealKind:'prospective-holdout',quality:{validationCreditEligible:true,outcomeCountAtSeal:0},runners:runners(components)};
 const snapshot_json=JSON.stringify(snapshot);
 return{lock_id:1,race_key:raceKey,model_version:model,track_condition:'良',seal_kind:'prospective-holdout',snapshot_json,sealed_at:at,race_date:'2026-11-29',snapshot_sha256:null,runner_count:2,metadata_sealed_at:at,official_runner_count:2,future_day_lock:1,outcome_count_at_seal:0,start_time:'16:15',program_url:'https://www.jra.go.jp/JRA...'};
}
function fixture({locks,features=[],resultsOverride={},protocolRow=null}){
 const results=Object.fromEntries(locks.map(l=>[l.race_key,resultsOverride[l.model_version]||[
  {race_key:l.race_key,horse_no:1,horse_name:'サンプルホースA',finish_position:1,finish_status:'finished',source_url:resultUrl(l.race_key),source_sha256:sourceSha},
  {race_key:l.race_key,horse_no:2,horse_name:'サンプルホースB',finish_position:2,finish_status:'finished',source_url:resultUrl(l.race_key),source_sha256:sourceSha}
 ]]));
 return{prepare(sql){const statement={bind(...args){return statement;},
  async all(){
   if(sql.includes('FROM lab_model_locks l'))return{results:locks};
   if(sql.includes('FROM lab_race_result_details'))return{results:locks.flatMap(l=>results[l.race_key]||[])};
   if(sql.includes('lab_automatic_shadow_validation_v1'))return{results:[]};
   if(sql.includes('FROM lab_learning_features'))return{results:features};
   return{results:[]};
  },async first(){return sql.includes('lab_learning_protocols')?protocolRow:null;},async run(){throw Error('audit must be read-only');}
 };return statement;}};
}

test('audit includes only prior-start SHA-verified locks with complete official result reconciliation; validation is predeclared and others remain training or neither',async()=>{
 const legacy=lock('3.3.0-prospective','2026-11-28T06:00:00.000Z',true);
 const thin=lock('3.3.0-prospective','2026-11-28T06:01:00.000Z',false);thin.race_key='2026-11-29:東京:11';thin.snapshot_json=JSON.stringify({...JSON.parse(thin.snapshot_json),race:{...JSON.parse(thin.snapshot_json).race,raceKey:thin.race_key}});thin.race_date='2026-11-29';
 const other=lock('untracked-model-v1','2026-11-29T06:02:00.000Z',true);other.race_key='2026-11-29:東京:10';other.snapshot_json=JSON.stringify({...JSON.parse(other.snapshot_json),race:{...JSON.parse(other.snapshot_json).race,raceKey:other.race_key}});
 const late=lock('untracked-model-v1','2026-11-29T07:20:00.000Z',true);late.race_key='2026-11-29:東京:9';late.snapshot_json=JSON.stringify({...JSON.parse(late.snapshot_json),race:{...JSON.parse(late.snapshot_json).race,raceKey:late.race_key}});
 const validationRace='2026-11-29:東京:8',validationLock=lock(EXPERIMENT.baselineModelVersion,'2026-11-29T06:03:00.000Z',true);validationLock.race_key=validationRace;validationLock.snapshot_json=JSON.stringify({...JSON.parse(validationLock.snapshot_json),race:{...JSON.parse(validationLock.snapshot_json).race,raceKey:validationRace}});
 const automaticLock=lock('existing-safe-core-1.5-recent-three-v1','2026-11-29T06:04:00.000Z',true);automaticLock.race_key='2026-11-29:東京:7';automaticLock.snapshot_json=JSON.stringify({...JSON.parse(automaticLock.snapshot_json),race:{...JSON.parse(automaticLock.snapshot_json).race,raceKey:automaticLock.race_key}});
 const featureJson=JSON.stringify({race:{raceKey:validationRace,date:'2026-11-29'},runners:runners({basicAbilityResults:70,recentPerformanceDevelopment:60})});
 const labelJson=JSON.stringify([{horse_no:1,horse_name:'サンプルホースA',finish_position:1,finish_status:'finished',source_url:resultUrl(validationRace),source_sha256:sourceSha},{horse_no:2,horse_name:'サンプルホースB',finish_position:2,finish_status:'finished',source_url:resultUrl(validationRace),source_sha256:sourceSha}]);
 const features=[{race_key:validationRace,race_date:'2026-11-29',phase:'validation',features_json:featureJson,features_sha256:await experimentHash(featureJson),labels_json:labelJson,labels_sha256:await experimentHash(labelJson)}];
 const locks=[legacy,thin,other,late,validationLock,automaticLock];
 const protocolJson=JSON.stringify(EXPERIMENT),protocolRow={protocol_json:protocolJson,protocol_sha256:await experimentHash(protocolJson),frozen_at:'2026-10-01T00:00:00.000Z'};
 const db=fixture({locks,features,protocolRow});
 // Fill the lock digest after serialization without changing any other stored fields.
 for(const l of locks)l.snapshot_sha256=await sha256(l.snapshot_json);
 const audit=await preRaceLockDispositionAudit(db,{from:'2026-11-29',through:'2026-11-29'},Date.parse('2026-11-30T00:00:00Z'));
 const grouped=Object.fromEntries(audit.models.map(x=>[x.modelVersion,x]));
 assert.deepEqual(grouped['3.3.0-prospective'].counts,{validationCounted:0,trainingUsable:1,neither:1});
 assert.equal(grouped['3.3.0-prospective'].races.find(x=>x.raceKey.endsWith(':11')).reason,'sealed-features-insufficient');
 assert.equal(grouped['untracked-model-v1'].counts.neither,1);
 assert.equal(grouped['untracked-model-v1'].races[0].reason,'no-verified-model-linked-training-or-validation-manifest');
 assert.equal(grouped[EXPERIMENT.baselineModelVersion].counts.validationCounted,1);
 assert.equal(grouped['existing-safe-core-1.5-recent-three-v1'].counts.neither,1);
 assert.equal(grouped['existing-safe-core-1.5-recent-three-v1'].races[0].reason,'automatic-candidate-not-saved');
 assert.equal(audit.scopeCounts.preStartLocks,5);
 assert.equal(audit.scopeCounts.officialResultsReconciled,5);
 assert.equal(audit.guardrails.retroactiveValidationAssignment,false);
});

test('audit endpoint is GET-only and can read stored counts without exposing an operator token',async()=>{
 let calls=0;const env={DB:{prepare(){calls++;throw Error('must not read');}},USER_MARK_WRITE_TOKEN:'x'.repeat(24)};
 const post=await worker.fetch(new Request('https://api.test/v1/lab/pre-race-lock-disposition-audit',{method:'POST',headers:{authorization:'Bearer '+env.USER_MARK_WRITE_TOKEN}}),env,{});
 assert.equal(post.status,405);assert.equal(calls,0);
 const get=await worker.fetch(new Request('https://api.test/v1/lab/pre-race-lock-disposition-audit'),env,{});
 assert.equal(get.status,503);assert.ok(calls>0);assert.notEqual(get.status,401);
});

test('candidate comparison distinguishes a missing same-model lock from a lock after official start',async()=>{
 const candidate={modelVersion:'existing-safe-core-1.5-recent-three-v1',raceKey,predictionSha256:'b'.repeat(64)};
 assert.equal(await candidateDispositionReason(candidate,[],new Map(),new Set()),'no-same-model-lock');
 const late=lock(candidate.modelVersion,'2026-11-29T07:20:00.000Z',true);
 late.seal_id=9;late.metadata_sealed_at=late.sealed_at;late.snapshot_sha256=await sha256(late.snapshot_json);
 assert.equal(await candidateDispositionReason(candidate,[late],new Map(),new Set()),'prediction-sha-not-verified');
 candidate.predictionSha256=late.snapshot_sha256;
 assert.equal(await candidateDispositionReason(candidate,[late],new Map(),new Set()),'lock-at-or-after-official-start');
});
