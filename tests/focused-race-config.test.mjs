import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { focusedRaceTarget, focusScheduleState, additionalOutcomeTargets } from '../src/focused-race-completion.js';

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const stampBefore = Date.parse('2027-01-02T03:00:00Z');
const stampAfter = Date.parse('2027-01-04T07:00:00Z');

test('production focus targets the January 4 Nakayama Kimpai before the official card', () => {
  const focus = focusedRaceTarget(config.vars.LAB_COMPLETION_FOCUS);
  assert.deepEqual(
    { date: focus.date, venue: focus.venue, raceNo: focus.raceNo },
    { date: '2027-01-04', venue: '中山', raceNo: 11 },
  );
  assert.equal(focusScheduleState(focus, { cron: '*/3 * * * *' }, stampBefore), 'active');
  assert.equal(focusScheduleState(focus, { cron: '0 * * * *' }, stampBefore), 'active');
});

test('the January 4 Kyoto Kimpai is retained as the second explicit main target', () => {
  const mains = JSON.parse(config.vars.LAB_COMPLETION_MAIN_TARGETS);
  assert.equal(mains.length, 1);
  assert.deepEqual(
    { date: mains[0].date, venue: mains[0].venue, raceNo: mains[0].raceNo },
    { date: '2027-01-04', venue: '京都', raceNo: 11 },
  );
  assert.equal(Date.parse(mains[0].expiresAt), Date.parse('2027-01-04T15:25:00+09:00'));
  assert.equal(focusScheduleState(mains[0], { cron: '*/3 * * * *' }, Date.parse('2027-01-04T15:24:00+09:00')), 'active');
  assert.equal(focusScheduleState(mains[0], { cron: '*/3 * * * *' }, Date.parse('2027-01-04T15:25:00+09:00')), 'outcomes');
});

test('past outcome retention preserves existing December targets and adds Hopeful/Arima only to the bounded outcome lane', () => {
  const focus = focusedRaceTarget(config.vars.LAB_COMPLETION_FOCUS);
  const outcomes = additionalOutcomeTargets(config.vars.LAB_COMPLETION_OUTCOME_TARGETS, focus);
  const keys = outcomes.map(({ date, venue, raceNo }) => `${date}:${venue}:${raceNo}`);
  for (const key of [
    '2026-12-05:阪神:11',
    '2026-12-06:中京:11',
    '2026-12-12:中京:11',
    '2026-12-13:中山:11',
    '2026-12-26:中山:11',
    '2026-12-27:中山:11',
  ]) assert.ok(keys.includes(key), `missing retained outcome ${key}`);
  const active = outcomes.filter(target => focusScheduleState(target, { cron: '*/3 * * * *' }, stampAfter) === 'outcomes');
  assert.deepEqual(active.map(({date}) => date).sort(), ['2026-12-26','2026-12-27']);
});

test('the target configuration remains explicitly bounded and does not schedule Tokyo Daishoten as JRA', () => {
  const focus = focusedRaceTarget(config.vars.LAB_COMPLETION_FOCUS);
  const mains = JSON.parse(config.vars.LAB_COMPLETION_MAIN_TARGETS);
  assert.equal(focus.venue, '中山');
  assert.ok(mains.every(target => target.venue === '京都'));
  assert.ok(![focus, ...mains].some(target => target.venue === '大井'));
  assert.equal(config.vars.LAB_COMPLETION_PREPARATION_TARGETS, '');
});
