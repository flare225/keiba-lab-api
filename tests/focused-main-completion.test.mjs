import test from 'node:test';
import assert from 'node:assert/strict';
import {runFocusedScheduled} from '../src/focused-race-completion.js';
const primary={date:'2026-11-15',venue:'京都',raceNo:11,expiresAt:'2026-11-15T06:35:00.000Z'};
const mains=['東京','京都'].map(venue=>({date:'2026-11-14',venue,raceNo:11,expiresAt:'2026-11-14T06:00:00.000Z'}));
const env={DB:{},LAB_SAVED_AUTOMATIC_LOCK:'true',LAB_COMPLETION_MAIN_TARGETS:JSON.stringify(mains)};
const event={cron:'*/3 * * * *'};
test('explicit weekend mains each reach prediction and seal without increasing per-tick DB stages',async()=>{
 const seen=[],sealed=[];let tick=Date.parse('2026-11-13T12:00:00Z');
 for(let i=0;i<3;i++,tick+=360000)await runFocusedScheduled(event,env,primary,{readiness:async()=>({ok:true,remainingHorses:0,unverifiedStoredHorses:0}),now:()=>tick,predict:async(_,n,t)=>seen.push(t),seal:async(_,o)=>sealed.push(o.target),coordinate:async()=>({ok:true})});
 assert.deepEqual(new Set(seen.map(t=>t.date+':'+t.venue)),new Set(['2026-11-14:東京','2026-11-14:京都','2026-11-15:京都']));
 assert.deepEqual(sealed,seen);assert.equal(seen.length,3);
});
test('Saturday outcomes use only existing results slot while Eliza stays pre-race, with fair rotation',async()=>{
 const got=[];let tick=Date.parse('2026-11-14T07:30:00Z');
 for(let i=0;i<2;i++,tick+=1080000){
  const r=await runFocusedScheduled(event,env,primary,{readiness:async()=>({ok:true,remainingHorses:0,unverifiedStoredHorses:0}),now:()=>tick,predict:async(_,n,t)=>assert.deepEqual(t,primary),seal:async(_,o)=>assert.deepEqual(o.target,primary),coordinate:async(e,v,o)=>o.jobs.results({}),outcomes:async(_,t)=>{got.push(t.venue);return{status:'focus-awaiting-result-window',externalRequests:0};}});
  assert.equal(r.externalRequests,0);
 }
 assert.deepEqual(new Set(got),new Set(['東京','京都']));
});
test('additional mains validation fails closed and quota prevents seal/source dispatch',async()=>{
 for(const value of ['{}','[]',JSON.stringify([mains[0],mains[0]]),JSON.stringify([{...mains[0],raceNo:10}]),JSON.stringify([primary])])await assert.rejects(runFocusedScheduled(event,{...env,LAB_COMPLETION_MAIN_TARGETS:value},primary,{now:()=>Date.parse('2026-11-13T12:00:00Z')}));
 const error=Object.assign(Error('quota'),{d1DailyReadLimit:true});
 await assert.rejects(runFocusedScheduled(event,env,primary,{readiness:async()=>({ok:true,remainingHorses:0,unverifiedStoredHorses:0}),now:()=>Date.parse('2026-11-13T12:00:00Z'),predict:async()=>{throw error},seal:()=>assert.fail('quota must stop'),coordinate:()=>assert.fail('quota must stop')}),e=>e===error);
});
test('expired Saturday outcomes never broaden the Sunday focus or return to pre-race work',async()=>{
 const r=await runFocusedScheduled(event,{...env,LAB_COMPLETION_MAIN_TARGETS:''},primary,{now:()=>Date.parse('2026-11-15T07:00:00Z'),coordinate:async(e,v,o)=>o.jobs.results({}),outcomes:async(_,t)=>{assert.deepEqual(t,primary);return{status:'focus-awaiting-result-window',externalRequests:0}},predict:()=>assert.fail('no post-cutoff forecast'),seal:()=>assert.fail('no reseal')});
 assert.equal(r.externalRequests,0);
});

test('unverified stored rows cannot freeze a Saturday forecast before supplementation finishes',async()=>{
 let coordinated=0;
 const tick=Date.parse('2026-11-13T12:06:00Z');
 const r=await runFocusedScheduled(event,env,primary,{now:()=>tick,readiness:async(_,input)=>{assert.equal(input.verifyStoredCoverage,true);return{ok:true,remainingHorses:4,unverifiedStoredHorses:4}},predict:()=>assert.fail('unverified immutable forecast'),seal:()=>assert.fail('unverified seal'),coordinate:async()=>{coordinated++;return{ok:true}}});
 assert.equal(coordinated,1);assert.equal(r.ok,true);
});

test('reviewed historical main races remain in the bounded outcomes lane without reopening prediction or LOCK',async()=>{
 const historical=[
  {date:'2026-12-05',venue:'阪神',raceNo:11,expiresAt:'2026-12-05T23:59:59+09:00'},
  {date:'2026-12-06',venue:'中京',raceNo:11,expiresAt:'2026-12-06T23:59:59+09:00'},
  {date:'2026-12-12',venue:'中京',raceNo:11,expiresAt:'2026-12-12T15:45:00+09:00'}
 ];
 const focus={date:'2026-12-13',venue:'中山',raceNo:11,expiresAt:'2026-12-13T15:20:00+09:00'};
 const env={DB:{},LAB_COMPLETION_MAIN_TARGETS:JSON.stringify(historical)};
 const seen=[];let tick=Date.parse('2026-12-16T03:00:00Z');
 for(let i=0;i<4;i++,tick+=1080000){
  await runFocusedScheduled(event,env,focus,{now:()=>tick,
   coordinate:async(e,v,o)=>o.jobs.results({}),
   outcomes:async(_,t)=>{seen.push(t.date+':'+t.venue+':'+t.raceNo);return{status:'cooldown',externalRequests:0}},
   predict:()=>assert.fail('historical recovery must not predict'),
   seal:()=>assert.fail('historical recovery must not reseal'),
   collect:()=>assert.fail('historical recovery must not restart history')
  });
 }
 assert.deepEqual(new Set(seen),new Set([
  '2026-12-13:中山:11','2026-12-12:中京:11',
  '2026-12-05:阪神:11','2026-12-06:中京:11'
 ]));
});
