import test from 'node:test';
import assert from 'node:assert/strict';
import {readHistoryConflictAudit} from '../src/history-conflict-audit.js';

const target={date:'2026-12-13',venue:'中山',raceNo:11};
const context={official:true,raceKey:'2026-12-13:中山:11',...target,surface:'ダート',distance:1200,
 runners:[{horse_no:4,horse_name:'クラスペディア',age:5},{horse_no:11,horse_name:'インビンシブルパパ',age:5}]};
const deps={
 assessmentContext:async(db,t)=>{assert.deepEqual(t,target);return context},
 expectedSources:[{raceKey:context.raceKey,names:['クラスペディア'],snapshotId:'reviewed-supplement-v1'}],
 historyForExpected:async(db,source,name,limit)=>{
  assert.equal(limit,8);assert.equal(source.age,5);
  return{name,available:false,warnings:['conflicting-history-identity'],conflictDetails:[{date:'2026-11-29',venue:'京都',field:'distance',observations:[{provider:'official-result',value:1200},{provider:'stored-profile-history',value:1400}]}],summary:null,supplementalSummary:{storedStarts:0}};
 }
};

test('read-only audit returns exact source conflicts for only requested official runners',async()=>{
 const result=await readHistoryConflictAudit({}, {...target,horseNos:'4,11'},deps);
 assert.equal(result.ok,true);assert.equal(result.results.length,2);
 assert.equal(result.results[0].horseName,'クラスペディア');
 assert.equal(result.results[0].conflictDetails[0].field,'distance');
 assert.equal(result.results[0].conflictDetails[0].observations.length,2);
 assert.equal(result.results[1].horseName,'インビンシブルパパ');
 assert.deepEqual(result.guardrails,{readOnly:true,externalRequests:0,sourceCollection:false,historyRowsChanged:false,scoreMutation:false,lockMutation:false,candidateMutation:false});
});

test('invalid, duplicate, or absent horse numbers fail closed before history reads',async()=>{
 let reads=0;
 const guarded={...deps,assessmentContext:async()=>{reads++;return context},historyForExpected:async()=>{reads++;return{}}};
 await assert.rejects(readHistoryConflictAudit({}, {...target,horseNos:'4,4'},guarded),/重複なし/);
 await assert.rejects(readHistoryConflictAudit({}, {...target,horseNos:'18'},guarded),/正式出馬表にありません/);
 assert.equal(reads,1);
});

test('missing official card fails closed without reading history',async()=>{
 let reads=0;
 await assert.rejects(readHistoryConflictAudit({}, {...target,horseNos:'4'},{
  assessmentContext:async()=>({official:false}),historyForExpected:async()=>{reads++;return{}}
 }),/正式出馬表が未保存/);
 assert.equal(reads,0);
});
