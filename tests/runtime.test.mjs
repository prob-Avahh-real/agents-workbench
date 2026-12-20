import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { replayLog } from '../src/events.mjs';
import { executeRun, startRun, transitionTask } from '../src/runtime.mjs';

function writeFlow(dir, flow) {
  const path = join(dir, 'flow.json');
  writeFileSync(path, `${JSON.stringify(flow, null, 2)}\n`);
  return path;
}

describe('runtime', () => {
  it('runs a tiny flow through queued -> running -> review -> done and replays it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-run-'));
    try {
      const flowPath = writeFlow(dir, {
        id: 'tiny',
        model: { provider: 'mock', id: 'mock-test' },
        tasks: [
          { id: 'A', title: 'First', role: 'builder', needs: [] },
          { id: 'B', title: 'Second', role: 'verifier', needs: ['A'] },
        ],
      });
      const runDir = join(dir, 'run');
      const { state } = await executeRun({ flowPath, runDir });
      assert.equal(state.status, 'done');
      assert.equal(state.tasks.A.status, 'done');
      assert.equal(state.tasks.B.status, 'done');

      const replayed = replayLog(runDir);
      assert.deepEqual(replayed.tasks.A.status, state.tasks.A.status);
      assert.deepEqual(replayed.tasks.B.status, state.tasks.B.status);
      assert.equal(replayed.status, 'done');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('retries injected mock failures up to maxAttempts, then can be transitioned by hand', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-retry-'));
    try {
      const flowPath = writeFlow(dir, {
        id: 'retry',
        model: { provider: 'mock', id: 'mock-test', failFirst: { A: 1 } },
        tasks: [{ id: 'A', title: 'Flaky', role: 'builder', maxAttempts: 2 }],
      });
      const runDir = join(dir, 'run');
      const { state } = await executeRun({ flowPath, runDir });
      assert.equal(state.tasks.A.status, 'done');
      assert.equal(state.tasks.A.attempts, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects an illegal manual transition', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-trans-'));
    try {
      const flowPath = writeFlow(dir, {
        id: 'manual',
        tasks: [{ id: 'A', title: 'Hold', role: 'builder' }],
      });
      const runDir = join(dir, 'run');
      startRun({ flowPath, runDir });
      assert.throws(() => transitionTask(runDir, 'A', 'done'), /illegal transition/);
      const next = transitionTask(runDir, 'A', 'running');
      assert.equal(next.tasks.A.status, 'running');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
