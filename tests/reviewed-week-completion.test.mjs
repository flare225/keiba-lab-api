import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runFocusedScheduled,focusedRaceTarget,focusScheduleState,preparationRaceTargets} from '../src/focused-race-completion.js';
const primary={date:'2026-11-23',venue:'東京',raceNo:11,expiresAt:'2026-11-23T15:25:00+09:00'};
const mains=['2026-11-21','2026-11-22','2026-11-23'].flatMap(date=>['東京','京都','福島'].map(venue=>({...primary,date,venue,expiresAt:date+'T15:00:00+09:00'}))).filter(t=>t.date!==primary.date||t.venue!==primary.venue);
const env={DB:{},LAB_SAVED_AUTOMATIC_LOCK:'true',LAB_COMPLETION_MAIN_TARGETS:JSON.stringify(mains),LAB_COMPLETION_PREPARATION_TARGETS:JSON.stringify(mains)};
const key=t=>t.date+':'+t.venue+':'+t.raceNo;
const event={cron:'*/3 * * * *'};
test('reviewed three-day nine-main scope gives each target history, forecast and seal with one source job per tick',async()=>{
 const forecasts=[],seals=[],history=[];let prior=null,stamp=Date.parse('2026-11-18T09:00:00Z');
 for(let i=0;i<9;i++,stamp+=360000){let calls=0;
  const r=await runFocusedScheduled(event,env,primary,{now:()=>stamp,readiness:async()=>({ok:true,remainingHorses:0,unverifiedStoredHorses:0}),predict:async(_,n,t)=>forecasts.push(key(t)),seal:async(_,o)=>seals.push(key(o.target)),prepareRoster:async()=>({saved:0}),collect:async(_,t,c)=>{history.push(key(t));assert.equal(c.previousCardSelection?.target??key(t),key(t));return{ok:true,status:'complete',externalRequests:0}},coordinate:async(e,v,o)=>{calls++;return o.jobs.history({previousCardSelection:prior})}});
  assert.equal(calls,1);prior=r.cardSelection;
 }
 assert.equal(new Set(forecasts).size,9);assert.deepEqual(seals,forecasts);assert.equal(new Set(history).size,9);
});
test('hourly provisional preparation rotates within all reviewed mains without extra source invocations',async()=>{
 const got=[];let stamp=Date.parse('2026-11-18T00:00:00Z');
 for(let i=0;i<9;i++,stamp+=3600000)await runFocusedScheduled({cron:'0 * * * *'},env,primary,{now:()=>stamp,provisional:async(db,n,o)=>{await o.prepareRoster();return{ok:true}},prepareRoster:async(_,t)=>{got.push(key(t));return{saved:0}},coordinate:()=>assert.fail('no extra source job')});
 assert.equal(new Set(got).size,9);
});
test('old expired focus and invalid reviewed targets remain closed; no broad fallback',async()=>{
 const now=()=>Date.parse('2026-11-18T09:00:00Z');
 const old={...primary,date:'2026-10-15',expiresAt:'2026-10-15T15:35:00+09:00'};
 const r=await runFocusedScheduled(event,{DB:{}},old,{now,coordinate:()=>assert.fail('no fallback')});assert.equal(r.status,'focus-expired-or-outside-window');
 for(const targets of [[primary],[...mains,mains[0]],[{...mains[0],date:'2026-11-24'}],[{...mains[0],date:'2026-11-16',expiresAt:'2026-11-16T15:00:00+09:00'}],[{...mains[0],raceNo:10}]])await assert.rejects(runFocusedScheduled(event,{...env,LAB_COMPLETION_MAIN_TARGETS:JSON.stringify(targets)},primary,{now}));
});
test('only unexpired reviewed targets get forecasts and only ended targets get outcomes',async()=>{
 const stamp=Date.parse('2026-11-22T07:00:00Z'),seen=[];
 for(let i=0;i<9;i++)await runFocusedScheduled(event,env,primary,{now:()=>stamp+i*360000,readiness:async()=>({ok:true,remainingHorses:0,unverifiedStoredHorses:0}),predict:async(_,n,t)=>assert.equal(t.date,'2026-11-23'),seal:async()=>{},coordinate:async(e,v,o)=>o.jobs.results({}),outcomes:async(_,t)=>{seen.push(t);assert.equal(focusScheduleState(t,event,stamp),'outcomes');return{externalRequests:0}}});
 assert(seen.length>0);assert(seen.every(t=>t.date!=='2026-11-23'));
});
test('release configuration keeps December mains and explicit historical outcome targets',()=>{
 const {vars}=JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 const p=focusedRaceTarget(vars.LAB_COMPLETION_FOCUS),m=JSON.parse(vars.LAB_COMPLETION_MAIN_TARGETS);
 assert.equal(key(p),'2027-01-04:中山:11');
 assert.equal(p.expiresAt,'2027-01-04T06:40:00.000Z');
 assert.deepEqual(m,[
  {date:'2027-01-04',venue:'京都',raceNo:11,expiresAt:'2027-01-04T15:25:00+09:00'}
 ]);
 assert.deepEqual(JSON.parse(vars.LAB_COMPLETION_OUTCOME_TARGETS),[
  {date:'2026-12-05',venue:'阪神',raceNo:11,expiresAt:'2026-12-05T23:59:59+09:00'},
  {date:'2026-12-06',venue:'中京',raceNo:11,expiresAt:'2026-12-06T23:59:59+09:00'},
  {date:'2026-12-12',venue:'中京',raceNo:11,expiresAt:'2026-12-12T15:45:00+09:00'},
  {date:'2026-12-13',venue:'中山',raceNo:11,expiresAt:'2026-12-13T15:20:00+09:00'},
  {date:'2026-12-26',venue:'中山',raceNo:11,expiresAt:'2026-12-26T15:40:00+09:00'},
  {date:'2026-12-27',venue:'中山',raceNo:11,expiresAt:'2026-12-27T15:35:00+09:00'}
 ]);
 assert.equal(vars.LAB_COMPLETION_PREPARATION_TARGETS,'');
 assert.deepEqual(preparationRaceTargets(vars.LAB_COMPLETION_PREPARATION_TARGETS,p,Date.parse('2026-12-23T12:00:00+09:00')),[]);
});

test('one natural history slot skips only no-op program deferrals and keeps race checkpoints separate',async()=>{
 const seen=[],pending={ok:true,status:'focused-program-not-due',externalRequests:0};
 const prep={status:'no-reviewed-candidate',saved:0,externalRequests:0};
 const run=(getResult,prepareRoster=async()=>prep)=>runFocusedScheduled(event,env,primary,{
  now:()=>Date.parse('2026-11-18T09:24:52Z'),readiness:async()=>({ok:false}),
  predict:async()=>{},seal:async()=>{},prepareRoster,
  collect:async(_,t,c)=>{
   seen.push(key(t));assert.equal(c.previousOfficialHistoryCursor??0,key(t)===key(mains[1])?3:0);
   return getResult(t);
  },
  coordinate:async(e,v,o)=>o.jobs.history({previousCardSelection:{target:key(primary),preparationContexts:{
   [key(mains[1])]:{selection:{target:key(mains[1])},officialHistoryCursor:3}
  }}})
 });
 const r=await run(t=>key(t)===key(mains[0])?pending:{ok:true,status:'collected',externalRequests:1});
 assert.deepEqual(seen,mains.slice(0,2).map(key));
 assert.deepEqual(r.programNotDueRaceKeys,[key(mains[0])]);assert.equal(r.cardSelection.target,key(mains[1]));
 assert.equal(r.cardSelection.preparationContexts[key(mains[1])].officialHistoryCursor,3);
 for(const stop of ['cooldown','lease-unavailable','source-unconfirmed','pending-readback']){
  seen.length=0;assert.equal((await run(()=>({...pending,status:stop}))).status,stop);assert.equal(seen.length,1);
 }
 seen.length=0;await run(()=>pending,async()=>({...prep,status:'roster-saved',saved:1}));assert.equal(seen.length,1);
 seen.length=0;const waiting=await run(()=>pending);assert.equal(seen.length,9);assert.equal(waiting.externalRequests,0);
 assert.equal(waiting.cardSelection.target,key(mains[0]));
});

test('serial preparation passes a publication no-op to Sunday but stops on work or a shared wait',async()=>{
 const {vars}=JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 const legacyEnv={...vars,LAB_COMPLETION_FOCUS:JSON.stringify({date:'2026-12-27',venue:'中山',raceNo:11,expiresAt:'2026-12-27T15:35:00+09:00'}),LAB_COMPLETION_MAIN_TARGETS:JSON.stringify([{date:'2026-12-26',venue:'中山',raceNo:11,expiresAt:'2026-12-26T15:40:00+09:00'}]),LAB_COMPLETION_OUTCOME_TARGETS:JSON.stringify([{date:'2026-12-05',venue:'阪神',raceNo:11,expiresAt:'2026-12-05T23:59:59+09:00'},{date:'2026-12-06',venue:'中京',raceNo:11,expiresAt:'2026-12-06T23:59:59+09:00'},{date:'2026-12-12',venue:'中京',raceNo:11,expiresAt:'2026-12-12T15:45:00+09:00'},{date:'2026-12-13',venue:'中山',raceNo:11,expiresAt:'2026-12-13T15:20:00+09:00'}]),LAB_COMPLETION_PREPARATION_TARGETS:''};
 const focus=focusedRaceTarget(legacyEnv.LAB_COMPLETION_FOCUS),seen=[];
 const waiting={ok:true,status:'focus-awaiting-jra-card-or-profiles',cardStatus:'awaiting-official-publication',historyStatus:'idle',externalRequests:0};
 const run=(patch={},saved=0)=>runFocusedScheduled(event,{...legacyEnv,DB:{}},focus,{
  now:()=>Date.parse('2026-12-23T12:00:00Z'),readSeal:async()=>null,readiness:async()=>({ok:false}),storedHistory:async()=>{},
  prepareRoster:async()=>({status:saved?'roster-saved':'reviewed-candidates-already-stored',saved,externalRequests:0}),
  collect:async(_,t)=>{seen.push(key(t));return t.date==='2026-12-26'?{...waiting,...patch}:{ok:true,status:'discovered',externalRequests:1}},
  coordinate:async(_,__,jobs)=>jobs.jobs.history({})
 });
 assert.equal((await run()).externalRequests,1);
 assert.deepEqual(seen,['2026-12-26:中山:11','2026-12-27:中山:11']);
 seen.length=0;assert.equal((await run({cardStatus:'source-storage-budget',cardStorageBudget:{reason:'page-version-limit'}})).externalRequests,1);
 assert.deepEqual(seen,['2026-12-26:中山:11','2026-12-27:中山:11']);
 for(const [patch,saved] of [[{cardStatus:'source-storage-budget',cardStorageBudget:{reason:'scope-byte-limit'}},0],[{cardStatus:'source-storage-budget'},0],[{cardStatus:'source-storage-budget',cardStorageBudget:{reason:'page-version-limit'},historyStatus:'cooldown'},0],[{status:'cooldown'},0],[{status:'lease-unavailable'},0],[{externalRequests:1},0],[{saveMayHaveSucceeded:true},0],[{},1]]){
  seen.length=0;await run(patch,saved);assert.deepEqual(seen,['2026-12-26:中山:11']);
 }
});

test('an unpublished Saturday card does not block a ready Sunday forecast or change the source target order',async()=>{
 const {vars}=JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 const legacyEnv={...vars,LAB_COMPLETION_FOCUS:JSON.stringify({date:'2026-12-27',venue:'中山',raceNo:11,expiresAt:'2026-12-27T15:35:00+09:00'}),LAB_COMPLETION_MAIN_TARGETS:JSON.stringify([{date:'2026-12-26',venue:'中山',raceNo:11,expiresAt:'2026-12-26T15:40:00+09:00'}]),LAB_COMPLETION_OUTCOME_TARGETS:JSON.stringify([{date:'2026-12-05',venue:'阪神',raceNo:11,expiresAt:'2026-12-05T23:59:59+09:00'},{date:'2026-12-06',venue:'中京',raceNo:11,expiresAt:'2026-12-06T23:59:59+09:00'},{date:'2026-12-12',venue:'中京',raceNo:11,expiresAt:'2026-12-12T15:45:00+09:00'},{date:'2026-12-13',venue:'中山',raceNo:11,expiresAt:'2026-12-13T15:20:00+09:00'}])};
 const focus=focusedRaceTarget(legacyEnv.LAB_COMPLETION_FOCUS), ready={ok:true,remainingHorses:0,unverifiedStoredHorses:0};
 assert.equal(legacyEnv.LAB_COMPLETION_PREPARATION_TARGETS,'');
 assert.equal(JSON.parse(legacyEnv.LAB_COMPLETION_OUTCOME_TARGETS).length,4);
 for(const [sat,sun,expected] of [
  ['missing',ready,['2026-12-27']],
  ['missing',{...ready,unverifiedStoredHorses:1},[]],
  ['missing','sealed',[]],
  [{...ready,remainingHorses:1},ready,[]],
  ['other',ready,[]],
  [ready,ready,['2026-12-26']],
  ['quota',ready,null]
 ]){
  const predictions=[],locks=[],sources=[];
  const run=runFocusedScheduled(event,{...legacyEnv,DB:{}},focus,{
   now:()=>Date.parse('2026-12-23T11:30:47Z'),
   readSeal:async(_,t)=>t.date==='2026-12-27'&&sun==='sealed'?{available:true,locked:true,integrityVerified:true,preRaceVerified:true}:null,
   storedHistory:async()=>{},
   readiness:async(_,t)=>{
    if(t.date==='2026-12-26'){
     if(sat==='missing')throw Error('正式出馬表が未保存です。保存後に収集します。');
     if(sat==='other')throw Error('unexpected read failure');
     if(sat==='quota')throw Object.assign(Error('read limit reached'),{d1DailyReadLimit:true});
     return sat;
    }
    return sun;
   },
   predict:async(_,__,t)=>predictions.push(t.date),seal:async(_,o)=>locks.push(o.target.date),
   prepareRoster:async()=>({status:'reviewed-candidates-already-stored',saved:0,externalRequests:0}),
   collect:async(_,t)=>{sources.push(t.date);return {ok:true,status:'collected',externalRequests:1}},
   coordinate:async(_,__,o)=>o.jobs.history({})
  });
  if(expected===null){await assert.rejects(run,/read limit reached/);assert.deepEqual(sources,[]);continue;}
  await run;
  assert.deepEqual(predictions,expected);
  assert.deepEqual(locks,expected);
  assert.deepEqual(sources,['2026-12-26']);
 }
});
