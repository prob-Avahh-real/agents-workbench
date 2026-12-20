import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ROOT } from '../src/paths.mjs';

function runCli(args, opts = {}) {
  return spawnSync(process.execPath, [join(ROOT, 'bin/workbench.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    ...opts,
  });
}

describe('unified CLI', () => {
  it('validates the demo flow from the single entry point', () => {
    const result = runCli(['validate', '--flow', 'flows/demo.flow.json']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /flow OK: demo/);
  });

  it('runs, boards, lists events, and replays through the same CLI', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-cli-'));
    try {
      const run = runCli(['run', '--flow', 'flows/demo.flow.json', '--run', dir]);
      assert.equal(run.status, 1, run.stderr); // demo T-010 is an expected failure
      assert.match(run.stdout, /T-010\s+failed/);

      const board = runCli(['board', '--run', dir]);
      assert.equal(board.status, 0, board.stderr);
      assert.match(board.stdout, /T-001\s+done/);

      const events = runCli(['events', '--run', dir]);
      assert.equal(events.status, 0, events.stderr);
      assert.match(events.stdout, /task.transitioned/);

      const replay = runCli(['replay', '--run', dir, '--json']);
      assert.equal(replay.status, 0, replay.stderr);
      const payload = JSON.parse(replay.stdout);
      assert.equal(payload.state.tasks['T-001'].status, 'done');
      assert.equal(payload.state.tasks['T-010'].status, 'failed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
