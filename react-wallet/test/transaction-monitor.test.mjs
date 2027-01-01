import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorTransaction } from '../shared/transaction-monitor.mjs';

function timers() {
  let scheduled;
  return { schedule(fn) { scheduled = fn; return fn; }, clear(id) { if (scheduled === id) scheduled = null; },
    async next() { const fn = scheduled; scheduled = null; assert.ok(fn); await fn(); }, pending: () => !!scheduled };
}
test('monitor survives transient status errors and confirms without an open sheet', async () => {
  const timer = timers(), updates = [];
  let checks = 0, errors = 0;
  const stop = monitorTransaction({ ...timer, check: async () => {
    checks++;
    if (checks === 1) throw new Error('temporary outage');
    return { id: 'fixture', status: checks === 2 ? 'unknown' : 'confirmed' };
  }, update: op => updates.push(op.status), unavailable: () => errors++ });
  await timer.next(); await timer.next(); await timer.next();
  assert.deepEqual(updates, ['unknown', 'confirmed']);
  assert.equal(errors, 1); assert.equal(timer.pending(), false);
  stop();
});
test('sign-out cancels polling and discards a late response from the previous account', async () => {
  const timer = timers(); let resolve, updated = false;
  const stop = monitorTransaction({ ...timer, check: () => new Promise(r => { resolve = r; }), update: () => { updated = true; } });
  const pending = timer.next(); stop(); resolve({ status: 'confirmed' }); await pending;
  assert.equal(updated, false); assert.equal(timer.pending(), false);
});
