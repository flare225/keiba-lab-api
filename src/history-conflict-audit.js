import {assessmentContext,targetInput} from './race-history-assessment-v3.31.0.js';
import {EXPECTED_SOURCES,historyForExpected} from './expected-runner-preview-v3.30.0.js';

export async function readHistoryConflictAudit(db,input,deps={}){
 const target=targetInput(input);
 const raw=String(input.horseNos??input.horse_no??'');
 const horseNos=raw.split(',').map(v=>Number(v.trim()));
 if(!raw||horseNos.length<1||horseNos.length>18||horseNos.some(n=>!Number.isInteger(n)||n<1||n>18)||new Set(horseNos).size!==horseNos.length)throw Error('馬番は重複なしで1〜18頭を指定してください。');
 const context=await(deps.assessmentContext||assessmentContext)(db,target);
 if(!context.official)throw Error('正式出馬表が未保存のため履歴照合できません。');
 const results=[];
 for(const horseNo of horseNos){
  const runner=context.runners.find(r=>Number(r.horse_no)===horseNo);
  if(!runner)throw Error('指定馬番が正式出馬表にありません：'+horseNo);
  const supplement=(deps.expectedSources||EXPECTED_SOURCES).find(s=>s.raceKey===context.raceKey&&s.names.includes(runner.horse_name));
  const source={...context,age:Number(runner.age),snapshotId:supplement?.snapshotId||context.snapshotId||'no-expected-supplement'};
  const history=await(deps.historyForExpected||historyForExpected)(db,source,runner.horse_name,8);
  results.push({
   horseNo,horseName:runner.horse_name,available:history.available===true,
   warnings:history.warnings||[],conflictDetails:history.conflictDetails||[],
   summary:history.summary??null,supplementalSummary:history.supplementalSummary??null
  });
 }
 return{
  ok:true,race:{raceKey:context.raceKey,date:target.date,venue:target.venue,raceNo:target.raceNo},
  results,guardrails:{readOnly:true,externalRequests:0,sourceCollection:false,historyRowsChanged:false,scoreMutation:false,lockMutation:false,candidateMutation:false}
 };
}
