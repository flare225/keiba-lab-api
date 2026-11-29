import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {EXPECTED_ROSTER_SEEDS,prepareReviewedRoster} from '../src/expected-roster-seeds.js';
import {storedExpectedSources} from '../src/expected-roster-registry.js';
import {sha256} from '../src/card-evidence.js';

const targets=[
 {date:'2026-12-05',venue:'阪神',raceNo:11,raceName:'鳴尾記念',provider:'netkeiba',kind:'expected-runners',count:18},
 {date:'2026-12-06',venue:'中京',raceNo:11,raceName:'チャンピオンズカップ',provider:'JRA',kind:'special-registration',count:19}
];
const selected=targets.map(t=>{
 const seed=EXPECTED_ROSTER_SEEDS.find(s=>s.naturalPreparation&&s.record.date===t.date&&s.record.venue===t.venue&&s.record.raceNo===t.raceNo);
 assert.ok(seed,`reviewed seed exists for ${t.date}:${t.venue}:${t.raceNo}`);
 return seed;
});
const stamp=Date.parse('2026-11-29T12:01:00.000Z');
function fixture(){
 const sql=new DatabaseSync(':memory:');
 const db={prepare(q){const wrap=(args=[])=>({bind(...values){return wrap(values)},async first(){return sql.prepare(q).get(...args)||null},async all(){return{results:sql.prepare(q).all(...args)}},async run(){const r=sql.prepare(q).run(...args);return{meta:{changes:r.changes}}}});return wrap()}};
 return{db,sql};
}

test('Dec 5 Naruo and Dec 6 Champions Cup enter only the existing source-reviewed roster preparation flow',async()=>{
 for(let i=0;i<selected.length;i++){
  const {record}=selected[i],target=targets[i];
  assert.equal(record.date,target.date);assert.equal(record.venue,target.venue);assert.equal(record.raceNo,target.raceNo);
  assert.equal(record.raceName,target.raceName);assert.equal(record.provider,target.provider);assert.equal(record.kind,target.kind);
  assert.equal(record.runners.length,target.count);assert.equal(record.rosterCoverage.observedRunnerCount,target.count);
  assert.equal(record.rosterCoverage.complete,true);assert.ok(record.sourceText.includes('正式出走馬'));
  assert.ok(record.runners.every(r=>record.sourceText.includes(r.horseName)&&Number.isInteger(r.age)&&r.horseNo==null&&r.frameNo==null));
  assert.equal(selected[i].naturalPreparation,true);
 }
 assert.match(selected[0].record.sourceText,/netkeiba独自想定/);
 assert.match(selected[1].record.sourceText,/出走可能16頭/);

 const {db,sql}=fixture();
 const first=await prepareReviewedRoster(db,'2026-11-30','2026-12-06',stamp,selected);
 assert.equal(first.saved,1);assert.equal(first.target,'2026-12-05:阪神:11');assert.equal(first.externalRequests,0);
 const second=await prepareReviewedRoster(db,'2026-11-30','2026-12-06',stamp+3600000,selected);
 assert.equal(second.saved,1);assert.equal(second.target,'2026-12-06:中京:11');assert.equal(second.externalRequests,0);

 const stored=await storedExpectedSources(db,'2026-12-05','2026-12-06');
 assert.equal(stored.length,2);
 for(const record of selected.map(s=>s.record)){
  const row=sql.prepare('SELECT snapshot_id,record_json,source_sha256 FROM lab_expected_roster_registry WHERE race_key=?').get(`${record.date}:${record.venue}:${record.raceNo}`);
  assert.ok(row);assert.equal(await sha256(row.record_json),row.snapshot_id);assert.equal(await sha256(record.sourceText),row.source_sha256);
 }
 const again=await prepareReviewedRoster(db,'2026-11-30','2026-12-06',stamp+7200000,selected);
 assert.equal(again.saved,0);assert.equal(again.status,'reviewed-candidates-already-stored');assert.equal(again.externalRequests,0);
 assert.equal(sql.prepare('SELECT count(*) n FROM lab_expected_roster_registry').get().n,2);
 sql.close();
});
