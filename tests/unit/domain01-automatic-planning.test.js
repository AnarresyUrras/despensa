import { test } from 'vitest';
import assert from 'node:assert/strict';
import { berlinCalendarDay, createAutomaticPlanRunner, selectDuePlan } from '../../src/features/household/automaticPlanCompletion.js';

const plan = (date, overrides = {}) => ({
  kind: 'plan', id: 'plan:' + date, data: {
    id: 'plan:' + date, date, recipeId: 'recipe', done: false, portions: 1,
    allocations: [{ batchId: 'batch', medium: 1, small: 0 }], ...overrides
  }
});
const snapshot = (...rows) => ({ domainVersion: 2, rows });
const now = Date.parse('2026-12-12T00:00:00+01:00');
const context = (rows, overrides = {}) => ({ enabled: true, online: true, queue: [], snapshot: snapshot(...rows), scopeKey: 'household', ...overrides });

test('Berlin calendar day changes at local midnight in winter and summer', () => {
  assert.equal(berlinCalendarDay(now - 1), '2026-12-11');
  assert.equal(berlinCalendarDay(now), '2026-12-12');
  assert.equal(berlinCalendarDay(Date.parse('2026-07-01T22:00:00Z')), '2026-07-02');
});
test('selects only the oldest unfinished plan strictly before today', () => {
  const oldest = plan('2026-12-09');
  const selected = selectDuePlan(snapshot(plan('2026-12-11'), plan('2026-12-08', { done: true }), plan('2026-12-12'), oldest), '2026-12-12');
  assert.deepEqual(selected.command, { type: 'plan', payload: { action: 'complete', date: '2026-12-09' } });
  assert.deepEqual(selected.plan, oldest.data);
  assert.equal(selectDuePlan(snapshot(plan('2026-12-12'), plan('2026-12-13')), '2026-12-12'), null);
});
test('does not silently skip an inconsistent active plan', () => {
  assert.throws(() => selectDuePlan(snapshot(plan('2026-12-09', { portions: 2 }), plan('2026-12-11')), '2026-12-12'));
  assert.throws(() => selectDuePlan(snapshot(plan('2026-12-09', { id: 'different' })), '2026-12-12'));
});
test('disabled, offline, busy or nonempty queue never submits a plan', async () => {
  const runner = createAutomaticPlanRunner({ clock: () => now });
  const execute = () => { throw new Error('Unexpected dispatch'); };
  for (const overrides of [{ enabled: false }, { online: false }, { queue: null }, { queue: [{ status: 'domain_review' }] }, { snapshot: null }, { snapshot: { domainVersion: 1, rows: [] } }]) {
    assert.equal(await runner(context([plan('2026-12-11')], overrides), execute), false);
  }
});
test('parallel ticks and repeated unchanged snapshots cannot submit twice', async () => {
  const runner = createAutomaticPlanRunner({ clock: () => now });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const calls = [];
  const execute = async command => { calls.push(command); await pending; return true; };
  const state = context([plan('2026-12-11')]);
  const first = runner(state, execute);
  assert.equal(await runner(state, execute), false);
  release();
  assert.equal(await first, true);
  assert.equal(await runner(structuredClone(state), execute), false);
  assert.equal(calls.length, 1);
});
test('an unresolved oldest plan blocks later plans rather than spinning on errors', async () => {
  const runner = createAutomaticPlanRunner({ clock: () => now });
  const calls = [];
  const execute = command => { calls.push(command.payload.date); return false; };
  const state = context([plan('2026-12-09'), plan('2026-12-11')]);
  assert.equal(await runner(state, execute), false);
  assert.equal(await runner(state, execute), false);
  assert.deepEqual(calls, ['2026-12-09']);
});
test('a confirmed refresh permits the next due plan; changed reservations permit fresh validation', async () => {
  const runner = createAutomaticPlanRunner({ clock: () => now });
  const calls = [];
  const execute = command => { calls.push(command.payload.date); return true; };
  await runner(context([plan('2026-12-09'), plan('2026-12-11')]), execute);
  await runner(context([plan('2026-12-09', { done: true }), plan('2026-12-11')]), execute);
  await runner(context([plan('2026-12-11', { allocations: [{ batchId: 'other', medium: 1, small: 0 }] })]), execute);
  assert.deepEqual(calls, ['2026-12-09', '2026-12-11', '2026-12-11']);
});
test('identical plan identifiers in different household scopes do not suppress a valid action', async () => {
  const runner = createAutomaticPlanRunner({ clock: () => now });
  let calls = 0;
  const execute = () => { calls++; return true; };
  await runner(context([plan('2026-12-11')]), execute);
  await runner(context([plan('2026-12-11')], { scopeKey: 'another-household' }), execute);
  assert.equal(calls, 2);
});
