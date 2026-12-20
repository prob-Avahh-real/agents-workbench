import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createEventLog, readEvents, replayEvents, replayLog } from '../src/events.mjs';

describe('event log replay', () => {
  it('appends JSONL events and reconstructs task state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-events-'));
    try {
      const log = createEventLog(dir);
      log.append({ type: 'flow.started', data: { flowId: 'tiny' } });
      log.append({
        type: 'task.created',
        taskId: 'T-1',
        data: { title: 'One', role: 'builder', status: 'queued', needs: [] },
      });
      log.append({ type: 'task.transitioned', taskId: 'T-1', data: { from: 'queued', to: 'running' } });
      log.append({ type: 'task.transitioned', taskId: 'T-1', data: { from: 'running', to: 'review' } });
      log.append({ type: 'task.transitioned', taskId: 'T-1', data: { from: 'review', to: 'done' } });
      log.append({ type: 'flow.completed', data: { failed: [] } });

      const events = readEvents(dir);
      assert.equal(events.length, 6);
      assert.equal(events[0].seq, 1);
      assert.equal(events[5].seq, 6);

      const replayed = replayLog(dir);
      assert.equal(replayed.flowId, 'tiny');
      assert.equal(replayed.status, 'done');
      assert.equal(replayed.tasks['T-1'].status, 'done');
      assert.equal(replayed.tasks['T-1'].attempts, 1);
      assert.deepEqual(replayEvents(events).tasks['T-1'].status, 'done');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails replay when a transition does not match current state', () => {
    assert.throws(
      () =>
        replayEvents([
          { seq: 1, type: 'flow.started', data: { flowId: 'x' } },
          { seq: 2, type: 'task.created', taskId: 'T-1', data: { title: 'One', role: 'builder' } },
          { seq: 3, type: 'task.transitioned', taskId: 'T-1', data: { from: 'running', to: 'review' } },
        ]),
      /replay mismatch/,
    );
  });
});
