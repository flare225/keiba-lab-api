import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {focusedRaceTarget,focusScheduleState,preparationRaceTargets,additionalOutcomeTargets,collectFocusedRace,runFocusedScheduled,focusedStoredSources,prepareFocusedReviewedRoster} from '../src/focused-race-completion.js';
import {scheduledAutomaticPrediction} from '../src/automatic-pre-race-prediction.js';
import {scheduledSavedAutomaticSeal} from '../src/saved-automatic-seal-queue.js';
import {recoverMissingPrograms} from '../src/program-recovery.js';
import {saveExpectedRoster} from '../src/expected-roster-registry.js';
import {runPipelineJob} from '../src/pipeline-runs-v3.40.0.js';
const stamp=Date.parse('2026-11-12T01:00:00Z'),target={date:'2026-11-15',venue:'京都',raceNo:11,expiresAt:'2026-11-15T06:35:00.000Z'},sourceEvent={cron:'*/3 * * * *',scheduledTime:stamp};
const saturday=[{date:'2026-11-14',venue:'東京',raceNo:11,expiresAt:'2026-11-14T06:00:00.000Z'},{date:'2026-11-14',venue:'京都',raceNo:11,expiresAt:'2026-11-14T06:00:00.000Z'}];
function fixture(){const sql=new DatabaseSync(':memory:'),queries=[];const db={prepare(q){queries.push(q);const w=(a=[])=>({bind(...b){return w(b)},async first(){return sql.prepare(q).get(...a)||null},async all(){return{results:sql.prepare(q).all(...a)}},async run(){const r=sql.prepare(q).run(...a);return{meta:{changes:r.changes}}}});return w()}};return{db,sql,queries};}
function gateDb({blocked=0,program=true,formal=false}={}){const queries=[];return{queries,prepare(q){queries.push(q);return{bind(...args){assert.ok(!q.includes('race_date=?')||args.join(':')==='2026-11-15:京都:11');return this},async first(){if(q.includes('lab_history_collection_budget'))return{next_batch_at:blocked,locked_until:0};if(q.includes('FROM jra_race_program'))return program?{start_time:'15:40'}:null;if(q.includes('FROM jra_races'))return formal?{race_key:'official-target'}:null;assert.fail(q)}}}};}
test('explicit scope fails closed on malformed/expired settings; no broad scheduler work',async()=>{
 assert.deepEqual(focusedRaceTarget(JSON.stringify(target)),target);
 assert.throws(()=>focusedRaceTarget('{'));assert.throws(()=>focusedRaceTarget(JSON.stringify({...target,expiresAt:'2026-11-16T00:00:00+09:00'})));
 assert.equal(focusScheduleState(target,sourceEvent,Date.parse(target.expiresAt)),'outcomes');
 assert.equal(focusScheduleState(target,sourceEvent,Date.parse(target.expiresAt)+86400000),'outcomes');
 assert.equal(focusScheduleState(target,sourceEvent,Date.parse(target.expiresAt)+21*86400000),'focus-expired-or-outside-window');
 const app=(await import('../src/index-v3.49.0.js')).default;let sql=0;const DB={prepare(){sql++;throw Error('must not touch D1')}};
 await app.scheduled({cron:'0,10,20,30,40,50 * * * *',scheduledTime:stamp},{DB,LAB_COMPLETION_FOCUS:JSON.stringify(target)},{});
 assert.equal(sql,0);
 const past={...target,date:'2026-10-01',expiresAt:'2026-10-01T15:35:00+09:00'};
 await app.scheduled(sourceEvent,{DB,LAB_COMPLETION_FOCUS:JSON.stringify(past)},{});assert.equal(sql,0);
});
test('real coordinator retains three source slots but defers archives/results and scopes prediction plus seal',async()=>{
 const {db,sql}=fixture();let tick=stamp,collections=0,predictions=0,seals=0;
 for(let i=0;i<6;i++){
  await runFocusedScheduled({...sourceEvent,scheduledTime:tick},{DB:db,LAB_SAVED_AUTOMATIC_LOCK:'true'},target,{now:()=>tick,predict:async(_,n,t)=>{assert.equal(n,tick);assert.deepEqual(t,target);predictions++},seal:async(_,o)=>{assert.deepEqual(o.target,target);assert.equal(o.enabled,true);seals++},collect:async(_,t)=>{assert.deepEqual(t,target);collections++;return{ok:true,status:'cooldown',externalRequests:0}}});tick+=360000;
 }
 assert.equal(collections,2);assert.equal(predictions,6);assert.equal(seals,6);
 for(const job of ['archive','results']){const rows=sql.prepare('SELECT result_json FROM lab_bounded_pipeline_runs WHERE job=?').all(job);assert.equal(rows.length,2);assert.ok(rows.every(r=>JSON.parse(r.result_json).status==='focus-background-deferred'));}sql.close();
});
test('shared safety wait exits before target plans; formal card goes only to its existing history collector',async()=>{
 const blocked=gateDb({blocked:stamp+3600000});const a=await collectFocusedRace(blocked,target,{}, {now:()=>stamp});assert.equal(a.status,'cooldown');assert.equal(blocked.queries.length,1);
 const db=gateDb({formal:true});let calls=0;const r=await collectFocusedRace(db,target,{}, {now:()=>stamp,collect:async(_,input)=>{calls++;assert.deepEqual(input,{...target,historyLimit:3,batchSize:1,storedBatchSize:2,verifyStoredCoverage:true});return{status:'collected',savedRows:1,externalRequests:0}},cards:()=>assert.fail('saved card must not be refetched'),sources:()=>assert.fail('formal history needs no roster scan')});assert.equal(calls,1);assert.equal(r.historyWorkStage,'history');
});
test('ordinary prediction/LOCK failures cannot block target supplementation, but quota stops every later stage',async()=>{
 for(const phase of ['prediction','lock'])for(const quota of [false,true]){
  const calls=[],error=Object.assign(Error('stage failed'),quota?{d1DailyReadLimit:true}:{});
  const deps={now:()=>stamp,predict:async()=>{calls.push('prediction');if(phase==='prediction')throw error},seal:async()=>{calls.push('lock');if(phase==='lock')throw error},coordinate:async(e,env,o)=>o.jobs.history({}),collect:async()=>{calls.push('history');return{status:'collected',externalRequests:1}}};
  const run=runFocusedScheduled(sourceEvent,{DB:{}},target,deps);
  if(quota){await assert.rejects(run,e=>e===error);assert.deepEqual(calls,phase==='prediction'?['prediction']:['prediction','lock']);}
  else{const r=await run;assert.deepEqual(calls,['prediction','lock','history']);assert.equal(r.stageErrors[0].stage,phase);}
 }
});
test('target-only card/history handoff cannot fall through to another race or netkeiba roster',async()=>{
 const db=gateDb(),calls=[];
 const deps={now:()=>stamp,shared:true,sources:async(_,t)=>{assert.deepEqual(t,target);return[]},expected:async(_,o)=>{calls.push('history');assert.deepEqual(o.sources,[]);return{status:'idle',externalRequests:0}},cards:async(_,input)=>{calls.push('card');assert.equal(input.date,target.date);assert.equal(input.venue,target.venue);assert.equal(input.raceNo,11);return{status:'confirmed-predraw-saved',attempted:true,externalRequests:1}}};
 const first=await collectFocusedRace(db,target,{},deps);assert.equal(first.historyWorkStage,'acquisition');assert.deepEqual(calls,['history','card']);
 calls.length=0;deps.expected=async()=>{calls.push('history');return{status:'collected',attempted:1,externalRequests:1}};
 const next=await collectFocusedRace(db,target,{previousHistoryWorkStage:first.historyWorkStage},deps);assert.equal(next.historyWorkStage,'history');assert.deepEqual(calls,['history']);
 deps.expected=async()=>({status:'idle',externalRequests:0});deps.cards=async()=>({status:'card-discovery-not-due',externalRequests:0});
 assert.equal((await collectFocusedRace(db,target,{},deps)).status,'focus-awaiting-jra-card-or-profiles');
});
test('verified registration history can advance without a program clock, but idle history still recovers the program',async()=>{
 const db=gateDb({program:false}),calls=[];
 const source={date:target.date,venue:target.venue,raceNo:target.raceNo,provider:'JRA',names:['registered']};
 const deps={now:()=>stamp,sources:async()=>[source],expected:async(_,o)=>{calls.push('history');assert.deepEqual(o.sources,[source]);assert.equal(o.verifyStoredCoverage,true);return{status:'collected',attempted:1,externalRequests:1}},programs:async()=>{calls.push('program');return{status:'program-not-due',externalRequests:0}}};
 const collected=await collectFocusedRace(db,target,{},deps);assert.deepEqual(calls,['history']);assert.equal(collected.historyWorkStage,'history');assert.equal(collected.focusRaceKey,'2026-11-15:京都:11');
 calls.length=0;deps.expected=async()=>{calls.push('history');return{status:'idle',externalRequests:0}};
 const idle=await collectFocusedRace(db,target,{},deps);assert.deepEqual(calls,['history','program']);assert.equal(idle.status,'program-not-due');
 calls.length=0;await collectFocusedRace(db,target,{previousHistoryWorkStage:'history'},deps);assert.deepEqual(calls,['program']);
});
test('missing target program preserves exact date and a shared wait without inspecting other dates',async()=>{
 const db=gateDb({program:false});let called=0;
 const r=await collectFocusedRace(db,target,{}, {now:()=>stamp,sources:async()=>[],programs:async(_,o)=>{called++;assert.deepEqual(o.target,target);return{status:'cooldown',externalRequests:0}}});assert.equal(called,1);assert.equal(r.status,'cooldown');
 const f=fixture();let requests=0;const result=await recoverMissingPrograms(f.db,{now:()=>stamp,target,fetcher:async()=>{requests++;return new Response('',{status:403})}});
 assert.equal(requests,1);assert.equal(result.date,target.date);assert.deepEqual(f.sql.prepare('SELECT date FROM lab_program_recovery_v1').all().map(r=>r.date),[target.date]);assert.equal(result.meetingAbsenceInferred,false);f.sql.close();
});
test('real coordinator replaces another race selection and handoff flags before persisting focused waiting',async()=>{
 const {db,sql}=fixture();
 for(const [job,age] of [['archive',1],['results',2],['history',3]])await runPipelineJob(db,job,'scheduled',async()=>({status:'cooldown',cardSelection:{lane:'discovery',target:'2026-11-14:京都:11',savedPredrawHistoryPending:true},historyWorkStage:'acquisition',expectedHistoryWorkKind:'discovery'}),{scheduledTime:stamp-age,now:()=>stamp-age});
 let seen;const r=await runFocusedScheduled(sourceEvent,{DB:db},target,{now:()=>stamp,predict:async()=>{},seal:async()=>{},collect:async(_,t,context)=>{seen=context;return{ok:true,status:'focus-awaiting-jra-card-or-profiles',externalRequests:0}}});
 assert.equal(seen.previousCardSelection,null);assert.equal(seen.previousHistoryWorkStage,null);assert.equal(seen.previousExpectedHistoryWorkKind,null);
 assert.equal(r.focusRaceKey,'2026-11-15:京都:11');assert.equal(r.cardSelection.target,r.focusRaceKey);assert.equal(r.cardSelection.savedPredrawHistoryPending,undefined);
 const saved=JSON.parse(sql.prepare("SELECT result_json FROM lab_bounded_pipeline_runs WHERE job='history' ORDER BY started_at DESC LIMIT 1").get().result_json);assert.equal(saved.cardSelection.target,saved.focusRaceKey);sql.close();
});
test('focused publication wait retains its real card and history blockers without claiming a fetch',async()=>{
 const r=await collectFocusedRace(gateDb(),target,{}, {now:()=>stamp,cards:async()=>({status:'awaiting-official-publication',externalRequests:0}),sources:async()=>[],expected:async()=>({status:'idle',waiting:[],externalRequests:0})});
 assert.equal(r.cardStatus,'awaiting-official-publication');assert.equal(r.historyStatus,'idle');assert.equal(r.blockedStage,'official-publication');assert.equal(r.externalRequests,0);
});
test('prediction and LOCK SQL contain exact target predicates with adjacent races present',async()=>{
 const {db,sql,queries}=fixture();sql.exec(`CREATE TABLE jra_races(race_key TEXT,race_date TEXT,venue TEXT,race_no INTEGER,runner_count INTEGER);CREATE TABLE jra_race_program(program_key TEXT,race_date TEXT,venue TEXT,race_no INTEGER,start_time TEXT);CREATE TABLE lab_prospective_seals(race_key TEXT,model_version TEXT,track_condition TEXT,seal_kind TEXT);INSERT INTO jra_races VALUES('other','2026-11-14','東京',3,1);INSERT INTO jra_race_program VALUES('2026-11-14:東京:3','2026-11-14','東京',3,'10:00');`);
 const p=await scheduledAutomaticPrediction(db,stamp,target);assert.equal(p.status,'no-due-race');
 assert.ok(queries.some(q=>q.includes('AND r.race_date=? AND r.venue=? AND r.race_no=?')));
 const seal=await scheduledSavedAutomaticSeal(db,{enabled:true,now:()=>stamp,target});assert.equal(seal.status,'no-due-saved-prediction');assert.ok(queries.some(q=>q.includes('AND a.race_key=?')));sql.close();
});
test('stored source lookup is exact, prefers JRA and uses one Netkeiba supplemental roster only as fallback',async()=>{
 const {db,sql,queries}=fixture();const base={...target,raceName:'test',kind:'expected-runners',provider:'netkeiba',sourceUrl:'https://race.netkeiba.com/race/shutuba.html?race_id=202608050411',observedAt:new Date(stamp).toISOString(),sourceText:'馬名の原典を照合するための充分な本文です。対象馬',runners:[{horseName:'対象馬',age:4}]};
 await saveExpectedRoster(db,base,stamp);sql.prepare('INSERT INTO lab_expected_roster_registry VALUES(?,?,?,?,?)').run('bad-other','2026-11-14:東京:3','corrupt unrelated record','bad',new Date(stamp).toISOString());
 queries.length=0;const supplemental=await focusedStoredSources(db,target,stamp);assert.equal(supplemental.length,1);assert.equal(supplemental[0].provider,'netkeiba');assert.deepEqual(supplemental[0].names,['対象馬']);assert.ok(queries.some(q=>q.includes('WHERE race_key=? ORDER BY stored_at')));
 const jra={...base,provider:'JRA',sourceUrl:'https://www.jra.go.jp/keiba/tokubetsu/pdf/2026/example.pdf',sourceText:'JRA公式の登録名簿を照合した根拠本文です。JRA対象馬',runners:[{horseName:'JRA対象馬',age:4}]};
 await saveExpectedRoster(db,jra,stamp);const preferred=await focusedStoredSources(db,target,stamp);assert.equal(preferred.length,1);assert.equal(preferred[0].provider,'JRA');assert.deepEqual(preferred[0].names,['JRA対象馬']);sql.close();
});

test('focused collection uses real discovery before the estimated publication hour and starts history from registration',async()=>{
 const calls=[],source={date:target.date,venue:target.venue,raceNo:11,provider:'JRA',kind:'special-registration',names:['登録馬']};
 const deps={now:()=>stamp,sources:async()=>[source],expected:async(_,o)=>{calls.push('registration-history');assert.deepEqual(o.sources,[source]);assert.equal(o.verifyStoredCoverage,true);return{status:'collected',attempted:1,externalRequests:1};},cards:async(_,input)=>{calls.push('card');assert.notEqual(input.publicationWindowOnly,true);return{status:'not-published',externalRequests:1};}};
 const first=await collectFocusedRace(gateDb(),target,{},deps);assert.deepEqual(calls,['registration-history']);assert.equal(first.historyWorkStage,'history');
 calls.length=0;const next=await collectFocusedRace(gateDb(),target,{previousHistoryWorkStage:'history'},deps);assert.deepEqual(calls,['card']);assert.equal(next.historyWorkStage,'acquisition');
});
test('natural focused preparation persists only the verified registration and reuses its immutable snapshot',async()=>{
 const {db,sql}=fixture(),now=Date.parse('2026-11-12T01:02:00Z');
 const r=await prepareFocusedReviewedRoster(db,target,now);assert.equal(r.saved,1);assert.equal(r.formalCardSaved,false);assert.equal(r.storedRunners,23);
 const sources=await focusedStoredSources(db,target,now);assert.equal(sources.length,1);assert.equal(sources[0].names.length,23);assert.equal(sources[0].officialHorsePage,'https://www.jra.go.jp/keiba/g1/eliza/horse.html');
 assert.ok(sources[0].names.includes('カムニャック'));assert.equal(sources[0].ages['ジュウリョクピエロ'],3);assert.equal(sources[0].rosterCoverage.complete,true);
 const again=await prepareFocusedReviewedRoster(db,target,now);assert.equal(again.saved,0);assert.equal(sql.prepare('SELECT COUNT(*) n FROM lab_expected_roster_registry').get().n,1);
 const none=await prepareFocusedReviewedRoster(db,{...target,raceNo:10},now);assert.equal(none.saved,0);assert.equal(sql.prepare('SELECT COUNT(*) n FROM lab_expected_roster_registry').get().n,1);sql.close();
});
test('natural source turn prepares registration before its real focused history handoff',async()=>{
 const {db,sql}=fixture(),now=Date.parse('2026-11-12T01:02:00Z');
 sql.exec("CREATE TABLE lab_history_collection_budget(name TEXT,next_batch_at INTEGER,locked_until INTEGER);INSERT INTO lab_history_collection_budget VALUES('jra-history',0,0);CREATE TABLE jra_race_program(race_date TEXT,venue TEXT,race_no INTEGER,start_time TEXT);INSERT INTO jra_race_program VALUES('2026-11-15','京都',11,'15:40');CREATE TABLE jra_races(race_key TEXT,race_date TEXT,venue TEXT,race_no INTEGER,runner_count INTEGER);CREATE TABLE jra_runners(race_key TEXT,horse_no INTEGER,horse_name TEXT)");
 const r=await runFocusedScheduled(sourceEvent,{DB:db},target,{now:()=>now,predict:async()=>{},seal:async()=>{},coordinate:async(e,env,o)=>o.jobs.history({previousCardSelection:{target:'2026-11-15:京都:11'},previousHistoryWorkStage:'history'}),collect:(d,t,c)=>collectFocusedRace(d,t,c,{now:()=>now,expected:async(_,o)=>{assert.equal(o.sources.length,1);assert.equal(o.sources[0].names.length,23);return{status:'collected',attempted:1,externalRequests:0};},cards:()=>assert.fail('registration work precedes card discovery')})});
 assert.equal(r.rosterPreparation.storedRunners,23);assert.equal(r.rosterPreparation.saved,1);assert.equal(r.historyWorkStage,'history');assert.equal(r.focusRaceKey,'2026-11-15:京都:11');sql.close();
});

test('focused collector does not treat duplicate runner numbers as a complete formal card',async()=>{
 const {db,sql}=fixture();sql.exec(`CREATE TABLE lab_history_collection_budget(name TEXT,next_batch_at INTEGER,locked_until INTEGER);INSERT INTO lab_history_collection_budget VALUES('jra-history',0,0);CREATE TABLE jra_race_program(race_date TEXT,venue TEXT,race_no INTEGER,start_time TEXT);INSERT INTO jra_race_program VALUES('2026-11-15','京都',11,'15:40');CREATE TABLE jra_races(race_key TEXT,race_date TEXT,venue TEXT,race_no INTEGER,runner_count INTEGER);CREATE TABLE jra_runners(race_key TEXT,horse_no INTEGER,horse_name TEXT);INSERT INTO jra_races VALUES('target','2026-11-15','京都',11,2);INSERT INTO jra_runners VALUES('target',1,'A'),('target',1,'B');`);
 let historyCalls=0,cardCalls=0;
 const result=await collectFocusedRace(db,target,{}, {now:()=>stamp,collect:async()=>{historyCalls++;throw Error('incomplete card must not reach formal history')},cards:async()=>{cardCalls++;return{status:'awaiting-official-publication',externalRequests:0}},sources:async()=>[],expected:async()=>({status:'idle',externalRequests:0})});
 assert.equal(historyCalls,0);assert.equal(cardCalls,1);assert.equal(result.cardStatus,'awaiting-official-publication');sql.close();
});

test('authorized Saturday preparation validates exact main targets and expires without broad fallback',()=>{
 assert.deepEqual(preparationRaceTargets(JSON.stringify(saturday),target,stamp),saturday);
 assert.deepEqual(preparationRaceTargets('',target,stamp),[]);
 assert.deepEqual(preparationRaceTargets(JSON.stringify(saturday),target,Date.parse(saturday[0].expiresAt)),[]);
 for(const bad of ['{}','[]',JSON.stringify([saturday[0],saturday[0]]),JSON.stringify([...saturday,saturday[0]]),JSON.stringify([{...saturday[0],raceNo:10}]),JSON.stringify([target])])assert.throws(()=>preparationRaceTargets(bad,target,stamp));
});
test('natural source rotation alternates only the two authorized data targets and restores each target handoff',async()=>{
 const {db,sql}=fixture(),seen=[],predictions=[],seals=[];let tick=stamp;
 const env={DB:db,LAB_SAVED_AUTOMATIC_LOCK:'true',LAB_COMPLETION_PREPARATION_TARGETS:JSON.stringify(saturday)};
 for(let i=0;i<12;i++){
  await runFocusedScheduled({...sourceEvent,scheduledTime:tick},env,target,{now:()=>tick,predict:async(_,n,t)=>predictions.push(t),seal:async(_,o)=>seals.push(o.target),prepareRoster:async(_,t)=>{assert.ok(saturday.some(s=>s.venue===t.venue&&s.date===t.date));return{saved:0}},collect:async(_,t,c)=>{
   const n=seen.filter(x=>x.venue===t.venue).length;seen.push(t);
   assert.equal(c.formalCardFirst,true);
   assert.equal(c.previousCardSelection?.target,n?`${t.date}:${t.venue}:11`:undefined);
   assert.equal(c.previousHistoryWorkStage,n?'acquisition':null);
   assert.equal(c.previousOfficialHistoryCursor,n?7:0);
   return{ok:true,status:'official-card-link-found',externalRequests:1,historyWorkStage:'acquisition',officialHistoryCursor:7,cardSelection:{lane:'card',target:`${t.date}:${t.venue}:11`,savedPredrawHistoryPending:true}};
  }});tick+=360000;
 }
 assert.deepEqual(seen.map(t=>t.venue),['東京','京都','東京','京都']);
 assert.equal(predictions.length,12);assert.ok(predictions.every(t=>t===target));assert.ok(seals.every(t=>t===target));
 const rows=sql.prepare("SELECT job,result_json FROM lab_bounded_pipeline_runs").all();
 assert.equal(rows.filter(r=>r.job==='history').length,4);assert.ok(rows.filter(r=>r.job!=='history').every(r=>JSON.parse(r.result_json).externalRequests===0));
 const latest=JSON.parse(rows.filter(r=>r.job==='history').at(-1).result_json);assert.equal(latest.dataPreparationOnly,true);assert.equal(latest.primaryFocusRaceKey,'2026-11-15:京都:11');assert.equal(Object.keys(latest.cardSelection.preparationContexts).length,2);sql.close();
});
test('expired preparation returns to Eliza and its outcome lane never dispatches Saturday work',async()=>{
 const calls=[],env={DB:{},LAB_COMPLETION_PREPARATION_TARGETS:JSON.stringify(saturday)};
 const base={prepareRoster:async()=>({saved:0}),predict:async()=>{},seal:async()=>{},coordinate:async(e,env,o)=>o.jobs.history({}),collect:async(_,t)=>{calls.push(t);return{status:'idle',externalRequests:0}}};
 await runFocusedScheduled(sourceEvent,env,target,{...base,now:()=>Date.parse('2026-11-14T06:00:00Z')});assert.deepEqual(calls,[target]);
 const result=await runFocusedScheduled(sourceEvent,env,target,{now:()=>Date.parse('2026-11-15T07:15:00Z'),coordinate:async(e,env,o)=>o.jobs.results({}),outcomes:async(_,t)=>{assert.equal(t,target);return{status:'focus-awaiting-result-window',externalRequests:0}},collect:()=>assert.fail('Saturday after expiry'),predict:()=>assert.fail('no rescoring after cutoff'),seal:()=>assert.fail('no reseal')});assert.equal(result.externalRequests,0);
});

test('published Saturday card is selected before available profile work, while a not-due card falls back safely',async()=>{
 const calls=[],deps={now:()=>stamp,sources:async()=>[{}],expected:async()=>{calls.push('history');return{status:'collected',attempted:1,externalRequests:1}},cards:async()=>{calls.push('card');return{status:'official-card-saved',attempted:true,externalRequests:1}}};
 const oldOrder=await collectFocusedRace(gateDb(),target,{},deps);assert.deepEqual(calls,['history']);assert.equal(oldOrder.historyWorkStage,'history');
 calls.length=0;const r=await collectFocusedRace(gateDb(),target,{formalCardFirst:true},deps);assert.deepEqual(calls,['card']);assert.equal(r.historyWorkStage,'acquisition');assert.equal(r.externalRequests,1);
 calls.length=0;deps.cards=async()=>{calls.push('card');return{status:'card-discovery-not-due',externalRequests:0}};
 const fallback=await collectFocusedRace(gateDb(),target,{formalCardFirst:true},deps);assert.deepEqual(calls,['card','history']);assert.equal(fallback.externalRequests,1);
 calls.length=0;const blocked=await collectFocusedRace(gateDb({blocked:stamp+3600000}),target,{formalCardFirst:true},deps);assert.equal(blocked.externalRequests,0);assert.deepEqual(calls,[]);
});

test('nearest main keeps the source slot through a shared wait and advances only on a verified seal',async()=>{
 const later={date:'2026-11-23',venue:'東京',raceNo:11,expiresAt:'2026-11-23T15:25:00+09:00'};
 const early={date:'2026-11-21',venue:'福島',raceNo:11,expiresAt:'2026-11-21T15:15:00+09:00'};
 const next={date:'2026-11-21',venue:'京都',raceNo:11,expiresAt:'2026-11-21T15:35:00+09:00'};
 const configured=JSON.stringify([next,early]), calls=[];
 let lock=null;
 const env={DB:{},LAB_FINISH_NEAREST_MAIN:'true',LAB_COMPLETION_MAIN_TARGETS:configured,LAB_COMPLETION_PREPARATION_TARGETS:configured,LAB_FOCUSED_STORED_HISTORY:'true'};
 const deps={now:()=>Date.parse('2026-11-20T09:30:00Z'),readSeal:async(_,t)=>t.venue===early.venue?lock:null,
  storedHistory:async(_,t,o)=>{assert.equal(o.cacheOnly,true);calls.push('stored:'+t.venue)},
  readiness:async()=>({ok:true,remainingHorses:1,unverifiedStoredHorses:1}),predict:()=>assert.fail('unverified history'),seal:()=>assert.fail('unverified history'),
  prepareRoster:async()=>({saved:0}),coordinate:async(e,env,o)=>o.jobs.history({previousCardSelection:{target:'2026-11-21:福島:11'}}),
  collect:async(_,t)=>{calls.push('source:'+t.venue);return {ok:true,status:'cooldown',externalRequests:0}}};
 await runFocusedScheduled(sourceEvent,env,later,deps);
 lock={available:true,locked:true,integrityVerified:true,preRaceVerified:false};
 await runFocusedScheduled(sourceEvent,env,later,deps);
 lock.preRaceVerified=true;
 await runFocusedScheduled(sourceEvent,env,later,deps);
 assert.deepEqual(calls,['stored:福島','source:福島','stored:福島','source:福島','stored:京都','source:京都']);
});


test('new main focus retains only explicitly configured past races in the outcome lane',async()=>{
 const focus={date:'2026-12-27',venue:'中山',raceNo:11,expiresAt:'2026-12-27T15:35:00+09:00'};
 const main=[{date:'2026-12-26',venue:'中山',raceNo:11,expiresAt:'2026-12-26T15:40:00+09:00'}];
 const past=[
  {date:'2026-12-05',venue:'阪神',raceNo:11,expiresAt:'2026-12-05T23:59:59+09:00'},
  {date:'2026-12-06',venue:'中京',raceNo:11,expiresAt:'2026-12-06T23:59:59+09:00'},
  {date:'2026-12-12',venue:'中京',raceNo:11,expiresAt:'2026-12-12T15:45:00+09:00'},
  {date:'2026-12-13',venue:'中山',raceNo:11,expiresAt:'2026-12-13T15:20:00+09:00'}
 ];
 const raceKey=t=>`${t.date}:${t.venue}:${t.raceNo}`;
 const retained=additionalOutcomeTargets(JSON.stringify(past),focus);
 assert.deepEqual(retained.map(raceKey),past.map(raceKey));
 assert.throws(()=>additionalOutcomeTargets(JSON.stringify([focus]),focus));
 assert.throws(()=>additionalOutcomeTargets(JSON.stringify([{...past[0],raceNo:10}]),focus));
 assert.throws(()=>additionalOutcomeTargets(JSON.stringify([past[0],past[0]]),focus));
 assert.throws(()=>additionalOutcomeTargets('[]',focus));
 const stamp=Date.parse('2026-12-23T01:00:00Z'),seen=[];
 const env={DB:{},LAB_FINISH_NEAREST_MAIN:'true',LAB_COMPLETION_MAIN_TARGETS:JSON.stringify(main),LAB_COMPLETION_OUTCOME_TARGETS:JSON.stringify(past)};
 for(let i=0;i<4;i++){
  const tick=stamp+i*18*60*1000;
  await runFocusedScheduled({cron:'*/3 * * * *',scheduledTime:tick},env,focus,{
   now:()=>tick,
   readSeal:async()=>({available:true,locked:true,integrityVerified:true,preRaceVerified:true}),
   coordinate:async(e,environment,options)=>options.jobs.results({}),
   outcomes:async(_,selected)=>{seen.push(raceKey(selected));return{status:'cooldown',externalRequests:0}},
   collect:()=>assert.fail('outcome-only work must not collect history'),
   predict:()=>assert.fail('outcome-only work must not predict'),
   seal:()=>assert.fail('outcome-only work must not create LOCKs')
  });
 }
 assert.equal(new Set(seen).size,4);
 assert.deepEqual(new Set(seen),new Set(past.map(raceKey)));
});
