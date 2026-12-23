import {EXPECTED_ROSTER_SEEDS,prepareReviewedRoster} from './expected-roster-seeds.js';
import {targetInput} from './race-history-assessment-v3.31.0.js';
import {jstDay,collectHistoryBatch,collectionStatus} from './history-collection-v3.37.0.js';
import {collectMissingOfficialCard} from './missing-official-cards.js';
import {recoverMissingPrograms} from './program-recovery.js';
import {storedExpectedSources} from './expected-roster-registry.js';
import {readConfirmedPredraw} from './confirmed-predraw-roster.js';
import {confirmedPredrawSource} from './confirmed-predraw-history-source.js';
import {collectUpcomingExpectedHistory} from './expected-history-collection-v3.46.0.js';
import {discoverSharedSelectedCard} from './shared-page-acquisition.js';
import {runSourceCoordinator} from './source-coordinator-v3.40.0.js';
import {scheduledAutomaticPrediction} from './automatic-pre-race-prediction.js';
import {readSavedAutomaticSeal} from './saved-automatic-seal.js';
import {scheduledSavedAutomaticSeal} from './saved-automatic-seal-queue.js';
import {scheduledProvisionalPrediction} from './provisional-prediction-queue.js';
import {collectFocusedOutcomes} from './focused-race-outcomes.js';

// Explicit, temporary one-race scope. Invalid/expired scope never falls back to
// the broad queue. Source slots, persisted retry clocks and budget remain owned
// by the existing collectors and coordinator.
export function focusedRaceTarget(value){
 if(value==null||value==='')return null;
 const v=JSON.parse(value),t=targetInput(v),expires=Date.parse(v.expiresAt);
 if(!Number.isFinite(expires)||jstDay(expires)!==t.date)throw Error('Focused race expiry must be on its race date');
 return {...t,expiresAt:new Date(expires).toISOString()};
}
export function focusScheduleState(target,event,stamp){
 const today=jstDay(stamp),until=jstDay(stamp+7*86400000);
 const expiry=Date.parse(target.expiresAt);
 // Pre-race work still stops at expiry. Retain only the same race's outcome
 // lane for a bounded 21-day reconciliation window; never fall back to all races.
 if(target.date>until||stamp>=expiry+21*86400000)return 'focus-expired-or-outside-window';
 if(stamp>=expiry)return event.cron==='*/3 * * * *'?'outcomes':'focus-background-deferred';
 if(target.date<today)return 'focus-expired-or-outside-window';
 return ['*/3 * * * *','0 * * * *'].includes(event.cron)?'active':'focus-background-deferred';
}
// Explicitly authorized data preparation only. It does not add prediction,
// LOCK or results targets, timers, or source slots to the primary focus.
function additionalMainTargets(value,focus){
 if(value==null||value==='')return[];
 const list=JSON.parse(value);
 if(!Array.isArray(list)||!list.length||list.length>8)throw Error('Preparation requires one to eight explicit main races');
 const targets=list.map(v=>focusedRaceTarget(JSON.stringify(v)));
 if(targets.some(t=>!t||![11,12].includes(t.raceNo)||t.date>focus.date||t.date<jstDay(Date.parse(focus.expiresAt)-14*86400000)||key(t)===key(focus))||new Set(targets.map(t=>`${t.date}:${t.venue}:${t.raceNo}`)).size!==targets.length)throw Error('Preparation targets must be distinct main races in the reviewed focus window (14 days)');
 return targets;
}

// Explicitly retained past races are eligible only for the bounded outcome
// lane. They never become preparation, prediction, or LOCK targets.
export function additionalOutcomeTargets(value,focus){
 if(value==null||value==='')return[];
 const list=JSON.parse(value);
 if(!Array.isArray(list)||!list.length||list.length>8)throw Error('Outcome retention requires one to eight explicit past races');
 const targets=list.map(v=>focusedRaceTarget(JSON.stringify(v)));
 if(targets.some(t=>!t||![11,12].includes(t.raceNo)||t.date>=focus.date||key(t)===key(focus))||
   new Set(targets.map(key)).size!==targets.length)throw Error('Outcome targets must be distinct past main races');
 return targets;
}
export function preparationRaceTargets(value,focus,stamp){
 return additionalMainTargets(value,focus).filter(t=>focusScheduleState(t,{cron:'*/3 * * * *'},stamp)==='active');
}
const key=t=>`${t.date}:${t.venue}:${t.raceNo}`;
const worked=r=>r&&(r.attempted||r.externalRequests||r.saveMayHaveSucceeded||r.formalCardSaved||['roster-saved','partial-roster-saved','roster-reconciled','cooldown','paused','lease-unavailable','shared-gate-unavailable'].includes(r.status));
async function optionalFirst(db,sql,args){try{return await db.prepare(sql).bind(...args).first();}catch(e){if(/no such table/i.test(String(e)))return null;throw e;}}
// Reuse only reviewed registration facts for the explicit focus. No source HTTP.
export function prepareFocusedReviewedRoster(db,target,stamp){
 const seeds=EXPECTED_ROSTER_SEEDS.filter(s=>s.record.date===target.date&&s.record.venue===target.venue&&s.record.raceNo===target.raceNo);
 return prepareReviewedRoster(db,target.date,target.date,stamp,seeds);
}
export async function focusedStoredSources(db,target,stamp){
 const predraw=await readConfirmedPredraw(db,target),confirmed=predraw&&confirmedPredrawSource(predraw,stamp);
 if(confirmed)return[confirmed];
 const stored=await storedExpectedSources(db,target.date,target.date,target);
 // JRA remains authoritative. Use one reviewed Netkeiba snapshot only when no
 // JRA registration/confirmed-pre-draw source exists; never merge rosters.
 const jra=stored.filter(s=>s.provider==='JRA');
 return jra.length?jra:stored.filter(s=>s.provider==='netkeiba').slice(0,1);
}
export async function collectFocusedRace(db,target,context={},deps={}){
 const now=deps.now||Date.now,stamp=now();
 const gate=await optionalFirst(db,"SELECT next_batch_at,locked_until FROM lab_history_collection_budget WHERE name='jra-history'",[]);
 if(!gate)return{ok:true,status:'shared-gate-unavailable',externalRequests:0};
 const wait=Math.max(Number(gate.next_batch_at)||0,Number(gate.locked_until)||0);
 if(wait>stamp)return{ok:true,status:'cooldown',externalRequests:0,nextBatchAt:new Date(wait).toISOString()};
 const program=await optionalFirst(db,'SELECT start_time FROM jra_race_program WHERE race_date=? AND venue=? AND race_no=? LIMIT 1',[target.date,target.venue,target.raceNo]);
 if(!program){
  // A missing program clock must not strand already verified registration
  // profiles. Use the existing bounded expected-history lane first, while
  // retaining the program recovery lane when no history work was possible.
  if(context.previousHistoryWorkStage!=='history'){
   const sources=await(deps.sources||focusedStoredSources)(db,target,stamp);
   if(sources.length){
    const result=await(deps.expected||collectUpcomingExpectedHistory)(db,{now,sources,verifyStoredCoverage:true,previousExpectedHistoryWorkKind:context.previousExpectedHistoryWorkKind});
    if(worked(result))return{...result,historyWorkStage:'history',focusRaceKey:key(target)};
   }
  }
  return await(deps.programs||recoverMissingPrograms)(db,{now,target})||{ok:true,status:'focused-program-not-due',externalRequests:0};
 }
 const start=/^\d{2}:\d{2}$/.test(program.start_time||'')?Date.parse(`${target.date}T${program.start_time}:00+09:00`):NaN;
 if(!Number.isFinite(start)||stamp>=start-300000)return{ok:true,status:'focus-start-unverified-or-cutoff',externalRequests:0};
 const formal=await optionalFirst(db,`SELECT race_key FROM jra_races r WHERE race_date=? AND venue=? AND race_no=? AND runner_count>0 AND runner_count=(SELECT COUNT(*) FROM jra_runners x WHERE x.race_key=r.race_key) AND NOT EXISTS(SELECT 1 FROM jra_runners x WHERE x.race_key=r.race_key AND (x.horse_no NOT BETWEEN 1 AND 18 OR x.horse_name IS NULL OR TRIM(x.horse_name)='')) AND (SELECT COUNT(DISTINCT x.horse_no) FROM jra_runners x WHERE x.race_key=r.race_key)=r.runner_count AND (SELECT COUNT(DISTINCT x.horse_name) FROM jra_runners x WHERE x.race_key=r.race_key)=r.runner_count LIMIT 1`,[target.date,target.venue,target.raceNo]);
 if(formal)return{...await(deps.collect||collectHistoryBatch)(db,{...target,historyLimit:3,batchSize:1,storedBatchSize:2,verifyStoredCoverage:true},{now}),historyWorkStage:'history',focusRaceKey:key(target)};
 let waitingHistory=null;
 const history=async()=>{
  const sources=await(deps.sources||focusedStoredSources)(db,target,stamp);
  waitingHistory=await(deps.expected||collectUpcomingExpectedHistory)(db,{now,sources,verifyStoredCoverage:true,previousExpectedHistoryWorkKind:context.previousExpectedHistoryWorkKind});
  return waitingHistory;
 };
 if(context.previousHistoryWorkStage!=='history'&&!context.formalCardFirst){
  const r=await history();if(worked(r))return{...r,historyWorkStage:'history'};
 }
 const card=await(deps.cards||collectMissingOfficialCard)(db,{...target},{now,previousCardSelection:context.previousCardSelection,...(deps.shared?{discover:discoverSharedSelectedCard}:{})});
 if(worked(card)||card?.reusedBody)return{...card,historyWorkStage:'acquisition'};
 if(context.previousHistoryWorkStage==='history'||context.formalCardFirst){
  const r=await history();if(worked(r))return{...r,historyWorkStage:'history'};
 }
 // No supplementary netkeiba roster or unrelated calendar fallback.
 return{ok:true,status:'focus-awaiting-jra-card-or-profiles',historyWorkStage:'history',focusRaceKey:key(target),cardStatus:card?.status||null,...(card?.status==='source-storage-budget'?{cardStorageBudget:{reason:card.storageBudgetReason??null,scopeBytes:card.scopeBytes??null}}:{}),historyStatus:waitingHistory?.status||null,blockedStage:card?.status==='awaiting-official-publication'?'official-publication':'jra-card-or-profile-readiness',waiting:waitingHistory?.waiting||[],externalRequests:0};
}
export async function runFocusedScheduled(event,env,target,deps={}){
 const now=deps.now||Date.now,stamp=now(),state=focusScheduleState(target,event,stamp);
 const preparation=preparationRaceTargets(env.LAB_COMPLETION_PREPARATION_TARGETS,target,stamp);
 // Explicitly promoted mains reuse the existing forecast/seal/outcome writers.
 // One forecast/seal target per tick and one source job remain the upper bound.
 const mains=additionalMainTargets(env.LAB_COMPLETION_MAIN_TARGETS,target);
 const retainedOutcomes=additionalOutcomeTargets(env.LAB_COMPLETION_OUTCOME_TARGETS,target);
 const configuredKeys=[...mains,...retainedOutcomes].map(key);
 if(new Set(configuredKeys).size!==configuredKeys.length)throw Error('Main and outcome targets must not overlap');
 const outcomeTargets=[target,...mains,...retainedOutcomes].filter(t=>focusScheduleState(t,event,stamp)==='outcomes');
 const outcomes=outcomeTargets.length?()=> (deps.outcomes||collectFocusedOutcomes)(db,outcomeTargets[Math.floor(stamp/1080000)%outcomeTargets.length],{now}):null;
 if(!['active','outcomes'].includes(state))return{ok:true,status:state,focusRaceKey:key(target),externalRequests:0};
 const db=env.DB;
 if(state==='outcomes'){
  const deferred=async()=>({ok:true,status:'focus-background-deferred',focusRaceKey:key(target),externalRequests:0});
  return(deps.coordinate||runSourceCoordinator)(event,env,{now,jobs:{archive:deferred,history:deferred,results:outcomes||deferred}});
 }
 if(event.cron==='0 * * * *'){
  const active=[target,...mains].filter(t=>focusScheduleState(t,{cron:'*/3 * * * *'},stamp)==='active');
  if(!active.length)return{ok:true,status:'focus-background-deferred',externalRequests:0};
  const provisionalTarget=active[Math.floor(stamp/3600000)%active.length];
  return(deps.provisional||scheduledProvisionalPrediction)(db,stamp,{prepareRoster:()=>(deps.prepareRoster||prepareFocusedReviewedRoster)(db,provisionalTarget,stamp),sources:()=>focusedStoredSources(db,provisionalTarget,stamp)});
 }
 // Preserve the ordinary scheduler's failure isolation. A local forecast or
 // seal validation error must not prevent the target's missing-data work;
 // quota exhaustion still stops before any later stage or source request.
 const stageErrors=[];
 const activeTargets=[target,...mains].filter(t=>focusScheduleState(t,event,stamp)==='active');
 const serial=env.LAB_FINISH_NEAREST_MAIN==='true';
 let predictionTarget=activeTargets[Math.floor(stamp/360000)%activeTargets.length];
 if(serial){
  predictionTarget=null;
  for(const candidate of activeTargets.sort((a,b)=>Date.parse(a.expiresAt)-Date.parse(b.expiresAt))){
   if(stamp>=Date.parse(candidate.expiresAt)-300000)continue;
   const lock=await (deps.readSeal||readSavedAutomaticSeal)(db,candidate);
   if(lock?.available&&lock.locked&&lock.integrityVerified&&lock.preRaceVerified)continue;
   predictionTarget=candidate;
   break;
  }
 }
 if(predictionTarget){
 if(env.LAB_FOCUSED_STORED_HISTORY==='true')try{
  await (deps.storedHistory||collectHistoryBatch)(db,{...predictionTarget,historyLimit:3,batchSize:1,storedBatchSize:2,verifyStoredCoverage:true},{now,cacheOnly:true});
 }catch(e){
  if(e?.d1DailyReadLimit||/exceeded D1.*daily row read limit/i.test(String(e)))throw e;
  if(!/正式出馬表が未保存/.test(String(e)))stageErrors.push({stage:'stored-history',error:String(e.message||e)});
 }
 // Keep the earliest unsealed main as the source target. If that race
 // has no official card yet, a later ready main can use the local save lane.
 const forecastTargets=serial?activeTargets.slice(activeTargets.indexOf(predictionTarget)):[predictionTarget];
 for(const forecastTarget of forecastTargets){
  if(forecastTarget!==predictionTarget){
   if(stamp>=Date.parse(forecastTarget.expiresAt)-300000)continue;
   const lock=await(deps.readSeal||readSavedAutomaticSeal)(db,forecastTarget);
   if(lock?.available&&lock.locked&&lock.integrityVerified&&lock.preRaceVerified)continue;
  }
  if(forecastTarget!==predictionTarget||mains.some(t=>key(t)===key(forecastTarget)))try{
   const coverage=await(deps.readiness||collectionStatus)(db,{...forecastTarget,historyLimit:3,verifyStoredCoverage:true},stamp);
   if(coverage.ok!==true||coverage.remainingHorses!==0||coverage.unverifiedStoredHorses!==0)break;
  }catch(e){
   if(e?.d1DailyReadLimit||/exceeded D1.*daily row read limit/i.test(String(e)))throw e;
   const error=String(e.message||e);
   stageErrors.push({stage:'main-history-readiness',raceKey:key(forecastTarget),error});
   if(serial&&error==='正式出馬表が未保存です。保存後に収集します。')continue;
   break;
  }
  for(const [stage,work] of [
   ['prediction',()=>(deps.predict||scheduledAutomaticPrediction)(db,stamp,forecastTarget)],
   ['lock',()=>(deps.seal||scheduledSavedAutomaticSeal)(db,{enabled:env.LAB_SAVED_AUTOMATIC_LOCK==='true',now,target:forecastTarget})]
  ])try{await work();}catch(e){if(e?.d1DailyReadLimit||/exceeded D1.*daily row read limit/i.test(String(e)))throw e;stageErrors.push({stage,raceKey:key(forecastTarget),error:String(e.message||e),saveMayHaveSucceeded:!!e.saveMayHaveSucceeded});}
  break;
 }
 }
 const deferred=async()=>({ok:true,status:'focus-background-deferred',focusRaceKey:key(target),externalRequests:0});
 // Retain the existing 3-lane rotation: do not turn deferred archive/result
 // slots into extra source requests while reserving DB work for this target.
 const history=async context=>{
  const historyTargets=preparation.length&&mains.length?[...preparation,...(focusScheduleState(target,event,stamp)==='active'?[target]:[])]:preparation;
  const prior=context.previousCardSelection,previousIndex=historyTargets.findIndex(t=>key(t)===prior?.target);
  const checkpoints=preparation.length?(prior?.preparationContexts||{}):{};
  const runTarget=async workTarget=>{
   let targetContext=context;
   const workKey=key(workTarget);
   const checkpoint=checkpoints[workKey];
   if(checkpoint)targetContext={...targetContext,previousCardSelection:checkpoint.selection,previousHistoryWorkStage:checkpoint.historyWorkStage,previousExpectedHistoryWorkKind:checkpoint.expectedHistoryWorkKind,previousOfficialHistoryCursor:checkpoint.officialHistoryCursor};
   // The coordinator intentionally carries old metadata forward. A new focus
   // must not inherit another race's selection or one-shot history handoff.
   const same=targetContext.previousCardSelection?.target===workKey;
   const scoped=same?targetContext:{...targetContext,previousCardSelection:null,previousHistoryWorkStage:null,previousExpectedHistoryWorkKind:null,previousOfficialHistoryCursor:0};
   const rosterPreparation=await(deps.prepareRoster||prepareFocusedReviewedRoster)(db,workTarget,stamp);
   const focusedContext={...(rosterPreparation.saved>0?{...scoped,previousHistoryWorkStage:'acquisition'}:scoped),...(preparation.length?{formalCardFirst:true}:{})};
   const result=await(deps.collect||collectFocusedRace)(db,workTarget,focusedContext,{now,shared:env.LAB_SHARED_PAGE_ACQUISITION==='true'});
   if(result.cardSelection?.target&&result.cardSelection.target!==workKey)throw Error('Focused collector returned another race selection');
   const selection=result.cardSelection||scoped.previousCardSelection||{lane:'discovery',reason:'focused-race-completion'};
   const historyWorkStage=result.historyWorkStage||(!result.historyWorkStage&&rosterPreparation.saved>0?'acquisition':scoped.previousHistoryWorkStage);
   const selected={...selection,target:workKey};delete selected.preparationContexts;
   const nextCheckpoints=preparation.length?Object.fromEntries(historyTargets.map(t=>key(t)).filter(k=>k===workKey||checkpoints[k]).map(k=>[k,k===workKey?{selection:selected,historyWorkStage,expectedHistoryWorkKind:result.expectedHistoryWorkKind||scoped.previousExpectedHistoryWorkKind,officialHistoryCursor:result.officialHistoryCursor??scoped.previousOfficialHistoryCursor}:checkpoints[k]])):null;
   return{...result,...(historyWorkStage?{historyWorkStage}:{}),rosterPreparation,focusRaceKey:workKey,...(preparation.length?{primaryFocusRaceKey:key(target),dataPreparationOnly:workKey!==key(target)&&!mains.some(t=>key(t)===workKey)}:{}),cardSelection:{...selected,...(nextCheckpoints?{preparationContexts:nextCheckpoints}:{})},...(stageErrors.length?{stageErrors}:{})};
  };
  // A reviewed source that cannot do work may pass the same slot on. Any actual
  // work, shared wait or uncertain result ends this coordinator invocation.
  if(serial&&!predictionTarget)return deferred();
  const candidates=serial?activeTargets.slice(activeTargets.indexOf(predictionTarget)).filter(t=>stamp<Date.parse(t.expiresAt)-300000):historyTargets.length?historyTargets:[target];
  const skipped=[];
  let firstDeferred;
  for(let i=0;i<candidates.length;i++){
   const candidate=candidates[serial?i:(previousIndex+1+i)%candidates.length];
   if(serial&&i>0){
    const lock=await (deps.readSeal||readSavedAutomaticSeal)(db,candidate);
    if(lock?.available&&lock.locked&&lock.integrityVerified&&lock.preRaceVerified)continue;
   }
   const result=await runTarget(candidate);
   const programDeferred=result.status==='focused-program-not-due';
   const publicationDeferred=serial&&result.status==='focus-awaiting-jra-card-or-profiles'&&
     result.cardStatus==='awaiting-official-publication'&&[null,'idle','awaiting-source-readiness'].includes(result.historyStatus);
   const pageVersionDeferred=serial&&result.status==='focus-awaiting-jra-card-or-profiles'&&
     result.cardStatus==='source-storage-budget'&&result.cardStorageBudget?.reason==='page-version-limit'&&result.historyStatus==='idle';
   if(result.ok!==true||!(programDeferred||publicationDeferred||pageVersionDeferred)||result.externalRequests!==0||
      result.attempted||result.saveMayHaveSucceeded||result.reusedBody||result.formalCardSaved||
      !['no-reviewed-candidate',...(serial?['reviewed-candidates-already-stored']:[])].includes(result.rosterPreparation.status)||result.rosterPreparation.saved!==0||
      result.rosterPreparation.externalRequests!==0)return skipped.length?{...result,programNotDueRaceKeys:skipped}:result;
   firstDeferred??=result;
   skipped.push(result.focusRaceKey);
  }
  return skipped.length>1?{...firstDeferred,programNotDueRaceKeys:skipped}:firstDeferred;
 };
 return(deps.coordinate||runSourceCoordinator)(event,env,{now,jobs:{archive:deferred,results:outcomes||deferred,history}});
}
