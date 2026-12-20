import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TASK_STATUSES,
  assertTransition,
  canTransition,
  nextStatuses,
} from '../src/lifecycle.mjs';

describe('task lifecycle', () => {
  it('exposes the five Wave 1 statuses', () => {
    assert.deepEqual(TASK_STATUSES, ['queued', 'running', 'review', 'done', 'failed']);
  });

  it('allows the happy path and review rework', () => {
    assert.equal(canTransition('queued', 'running'), true);
    assert.equal(canTransition('running', 'review'), true);
    assert.equal(canTransition('review', 'done'), true);
    assert.equal(canTransition('review', 'running'), true);
    assert.equal(canTransition('running', 'failed'), true);
    assert.equal(canTransition('review', 'failed'), true);
    assert.equal(canTransition('failed', 'queued'), true);
  });

  it('rejects skips and reverse edges from terminal done', () => {
    assert.equal(canTransition('queued', 'done'), false);
    assert.equal(canTransition('queued', 'review'), false);
    assert.equal(canTransition('done', 'queued'), false);
    assert.throws(() => assertTransition('done', 'running'), /illegal transition/);
    assert.deepEqual(nextStatuses('done'), []);
  });
});
