#!/usr/bin/env node
// 存储并发压测：多进程抢同一把 claim 锁、并发 CAS 自增、并发读取始终能解析。
// 退出码 0 = 通过；1 = 有断言失败。
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { claimTask, readState, releaseClaim, updateState, writeState } from '../store.mjs';

const HERE = new URL(import.meta.url);
const CLAIMERS = 24;
const INCREMENTERS = 30;
const READERS = 8;

function fail(message) {
  process.stderr.write(`FAIL ${message}\n`);
  process.exitCode = 1;
}

function runChild(mode, runDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HERE.pathname, mode, runDir], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

async function worker(mode, runDir) {
  if (mode === '--claim') {
    const result = claimTask(runDir, 'T-A', { slotId: 1, pid: process.pid });
    process.stdout.write(`${JSON.stringify({ ok: result.ok === true })}\n`);
    return 0;
  }
  if (mode === '--inc') {
    updateState(runDir, (state) => {
      state.tick = (Number(state.tick) || 0) + 1;
      return state;
    });
    return 0;
  }
  if (mode === '--read') {
    for (let i = 0; i < 40; i += 1) {
      const state = readState(runDir);
      if (!state || typeof state !== 'object' || typeof state.revision !== 'number') return 1;
      if (!state.tasks || !state.tasks['T-A']) return 1;
    }
    return 0;
  }
  return 1;
}

function seed(runDir) {
  writeState(runDir, {
    flowId: 'stress',
    flowRunId: 'stress-1',
    status: 'running',
    agentSlots: 4,
    tick: 0,
    tasks: {
      'T-A': { id: 'T-A', title: 'claim target', status: 'pending', attempts: 0, maxAttempts: 3, needs: [] },
      'T-B': { id: 'T-B', title: 'idle', status: 'pending', attempts: 0, maxAttempts: 1, needs: [] },
    },
  });
}

function leftoverTemps(runDir) {
  return readdirSync(runDir).filter((name) => name.includes('.tmp'));
}

async function main() {
  const runDir = mkdtempSync(join(tmpdir(), 'agents-workbench-store-'));
  try {
    seed(runDir);
    const revisionBeforeClaim = readState(runDir).revision;

    const claims = await Promise.all(Array.from({ length: CLAIMERS }, () => runChild('--claim', runDir)));
    const badClaim = claims.find((item) => item.code !== 0);
    if (badClaim) {
      fail(`claim 子进程退出 ${badClaim.code}：${badClaim.stderr}`);
      return;
    }
    const winners = claims.filter((item) => {
      try {
        return JSON.parse(item.stdout).ok === true;
      } catch {
        return false;
      }
    });
    if (winners.length !== 1) {
      fail(`同一任务应恰好 1 个 claim 成功，实际 ${winners.length}`);
      return;
    }
    const afterClaim = readState(runDir);
    if (afterClaim.tasks['T-A'].status !== 'running' || afterClaim.tasks['T-A'].attempts !== 1) {
      fail(`claim 后状态异常：${JSON.stringify(afterClaim.tasks['T-A'])}`);
      return;
    }
    if (afterClaim.tasks['T-B'].status !== 'pending') {
      fail('未被认领的 T-B 状态被改写');
      return;
    }
    if (afterClaim.revision !== revisionBeforeClaim + 1) {
      fail(`失败的 claim 不应增加 revision，期望 ${revisionBeforeClaim + 1}，实际 ${afterClaim.revision}`);
      return;
    }

    releaseClaim(runDir, 'T-A');
    const again = claimTask(runDir, 'T-A', { slotId: 2, pid: process.pid });
    if (again.ok) {
      fail('running 任务被第二次认领');
      return;
    }
    releaseClaim(runDir, 'T-A');

    const revisionBeforeInc = readState(runDir).revision;
    const readers = Array.from({ length: READERS }, () => runChild('--read', runDir));
    const increments = Array.from({ length: INCREMENTERS }, () => runChild('--inc', runDir));
    const mixed = await Promise.all([...readers, ...increments]);
    const bad = mixed.find((item) => item.code !== 0);
    if (bad) {
      fail(`并发子进程退出 ${bad.code}：${bad.stderr || bad.stdout}`);
      return;
    }
    const finalState = readState(runDir);
    if (finalState.tick !== INCREMENTERS) {
      fail(`并发自增丢失更新：期望 tick=${INCREMENTERS}，实际 ${finalState.tick}`);
      return;
    }
    if (finalState.revision !== revisionBeforeInc + INCREMENTERS) {
      fail(`revision 期望 ${revisionBeforeInc + INCREMENTERS}，实际 ${finalState.revision}`);
      return;
    }
    const temps = leftoverTemps(runDir);
    if (temps.length) {
      fail(`原子写留下临时文件：${temps.join(', ')}`);
      return;
    }
    process.stdout.write(
      `stress-store PASS claimers=${CLAIMERS} winners=1 increments=${INCREMENTERS} readers=${READERS} revision=${finalState.revision} tick=${finalState.tick}\n`,
    );
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

const mode = process.argv[2];
if (mode === '--claim' || mode === '--inc' || mode === '--read') {
  worker(mode, process.argv[3])
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
      process.exitCode = 1;
    });
} else {
  main().catch((error) => {
    process.stderr.write(`${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 1;
  });
}
