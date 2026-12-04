import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileHistoryStarterCounts} from '../src/history-starter-count.js';

test('verified JRA exclusion and complete saved result reconcile both Naruo runners without changing stored evidence',async()=>{
 const race_key='2026-11-21:京都:11',source_url='https://www.jra.go.jp/JRADB/accessS.html?CNAME=pw01sde0108202605051120261121/E1';
 const row={race_key,source_url,race_date:'2026-11-21',venue:'京都',field_size:16},profile={race_date:row.race_date,venue:row.venue,field_size:15};
 const results=Array.from({length:16},(_,i)=>({race_key,source_url,horse_no:i+1,horse_name:i===15?'サイモンシュバリエ':'runner'+i,finish_status:i===15?'excluded':'finished',finish_position:i===15?null:i+1}));
 const run=rows=>reconcileHistoryStarterCounts({prepare(q){return{bind(){return{async all(){return {results:q.includes('lab_race_result_details')?rows:[]}}}}}}},[row,row],[profile],'2026-12-05');
 const good=await run(results);
 assert.deepEqual(good.map(r=>r.field_size),[15,15]);
 assert.equal(good[0].field_size_basis.withdrawals[0].proofKind,'reviewed-public-JRA-result-notice');
 assert.equal(row.field_size,16);
 assert.deepEqual((await run(results.slice(1))).map(r=>r.field_size),[16,16]);
 assert.deepEqual((await run(results.map(r=>r.horse_no===16?{...r,horse_name:'other'}:r))).map(r=>r.field_size),[16,16]);
});
