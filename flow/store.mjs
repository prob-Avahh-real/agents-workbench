// ============================================================================
// flow/store.mjs — 一次 flow 运行的状态存储（state.json）
//
//   与 tasks/ 任务板无关：runner 不写任务板，本模块也只写调用方给定的 runDir。
//   状态更新走目录锁 + 同目录 .tmp + rename，读者只会看到完整 JSON。
//   claim 锁用 mkdir 的原子性；没抢到锁的一方不得删除别人的锁。
// ============================================================================
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const STATE_FILE = 'state.json';
const CONTROL_FILE = 'control.json';
const INJECTED_FILE = 'injected.jsonl';
const STALE_LOCK_MS = 30_000;

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

function atomicWriteJson(dir, filename, value) {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, filename);
  const tmp = join(dir, `.${filename}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(tmp, target);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      /* 清理失败不影响原错误 */
    }
    throw error;
  }
}

function stateLockPath(runDir) {
  return join(runDir, 'locks', 'state.lock');
}

function taskLockPath(runDir, taskId) {
  return join(runDir, 'locks', `claim-${taskId}`);
}

function reapIfStale(lockPath) {
  try {
    const info = statSync(lockPath);
    if (Date.now() - info.mtimeMs < STALE_LOCK_MS) return false;
    rmSync(lockPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function withStateLock(runDir, fn) {
  mkdirSync(join(runDir, 'locks'), { recursive: true });
  const lock = stateLockPath(runDir);
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (reapIfStale(lock)) continue;
      if (Date.now() - started > STALE_LOCK_MS) {
        throw new Error(`state lock timeout：${lock}`);
      }
      sleepSync(5);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function readState(runDir) {
  const file = join(runDir, STATE_FILE);
  if (!existsSync(file)) throw new Error(`state.json 不存在：${file}`);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`state.json 无法解析：${file}（${error.message}）`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`state.json 必须是对象：${file}`);
  }
  if (!parsed.tasks || typeof parsed.tasks !== 'object') parsed.tasks = {};
  return parsed;
}

/** 初始化或整体覆盖 state.json（revision 缺省为 0）。 */
export function writeState(runDir, state) {
  mkdirSync(runDir, { recursive: true });
  const next = { revision: 0, tasks: {}, ...state };
  if (!next.tasks || typeof next.tasks !== 'object') next.tasks = {};
  atomicWriteJson(runDir, STATE_FILE, next);
  return next;
}

/**
 * 在 state 锁内读-改-写。mutator 返回 null 表示放弃本次写入（不增加 revision）。
 * 返回落盘后的 state；放弃时返回锁内读到的原 state。
 */
export function updateState(runDir, mutator) {
  return withStateLock(runDir, () => {
    const state = readState(runDir);
    const revision = Number(state.revision) || 0;
    const draft = mutator(state);
    if (draft == null) return state;
    draft.revision = revision + 1;
    atomicWriteJson(runDir, STATE_FILE, draft);
    return draft;
  });
}

export function summarize(state) {
  const tasks = Object.values((state && state.tasks) || {});
  const count = (status) => tasks.filter((task) => task && task.status === status).length;
  const done = count('done');
  const failed = count('failed');
  const skipped = count('skipped');
  return {
    total: tasks.length,
    done,
    running: count('running'),
    pending: count('pending'),
    retrying: count('retrying'),
    failed,
    skipped,
    injected: tasks.filter((task) => task && task.injected).length,
    terminal: done + failed + skipped,
  };
}

export function readControl(runDir) {
  const file = join(runDir, CONTROL_FILE);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeControl(runDir, command) {
  mkdirSync(runDir, { recursive: true });
  const record = { command: String(command), at: new Date().toISOString() };
  atomicWriteJson(runDir, CONTROL_FILE, record);
  return record;
}

export function readInjected(runDir) {
  const file = join(runDir, INJECTED_FILE);
  if (!existsSync(file)) return [];
  const items = [];
  let raw = '';
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      items.push(JSON.parse(line));
    } catch {
      /* 跳过坏行 */
    }
  }
  return items;
}

export function injectTask(runDir, record) {
  mkdirSync(runDir, { recursive: true });
  appendFileSync(join(runDir, INJECTED_FILE), `${JSON.stringify(record)}\n`);
  return record;
}

export function latestRunDir(baseDir) {
  if (!baseDir || !existsSync(baseDir)) return null;
  const dirs = readdirSync(baseDir)
    .filter((name) => name.startsWith('flow-'))
    .map((name) => join(baseDir, name))
    .filter((path) => {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    });
  if (!dirs.length) return null;
  dirs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return dirs[0];
}

function claimDecision(state, taskId) {
  const task = state.tasks?.[taskId];
  if (!task) return { ok: false, reason: 'missing', detail: `任务不存在：${taskId}` };
  const needs = Array.isArray(task.needs) ? task.needs : [];
  const blockers = needs.filter((id) => state.tasks?.[id]?.status !== 'done');
  if (blockers.length) return { ok: false, reason: 'blocked', detail: blockers.join(',') };
  if (!['pending', 'retrying'].includes(task.status)) {
    return { ok: false, reason: 'not-claimable', detail: `status=${task.status}` };
  }
  return null;
}

/**
 * 认领任务。成功时持有 claim 锁并返回 { ok:true, task }。
 * 失败时由本函数 abandon 自己刚创建的锁；从未抢到锁则不删除别人的锁。
 */
export function claimTask(runDir, taskId, meta = {}) {
  mkdirSync(dirname(taskLockPath(runDir, taskId)), { recursive: true });
  const lock = taskLockPath(runDir, taskId);
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') return { ok: false, reason: 'locked', detail: 'claim lock held' };
    throw error;
  }
  writeFileSync(join(lock, 'owner'), `${process.pid}\n`);
  let committed = false;
  try {
    let result = { ok: false, reason: 'not-claimable', detail: null };
    updateState(runDir, (state) => {
      const rejected = claimDecision(state, taskId);
      if (rejected) {
        result = rejected;
        return null;
      }
      const task = state.tasks[taskId];
      task.attempts = (Number(task.attempts) || 0) + 1;
      task.status = 'running';
      task.slotId = meta.slotId ?? null;
      task.pid = meta.pid ?? process.pid;
      task.startedAt = new Date().toISOString();
      task.endedAt = null;
      task.error = null;
      result = { ok: true, task: structuredClone(task) };
      return state;
    });
    committed = result.ok === true;
    return result;
  } finally {
    if (!committed) rmSync(lock, { recursive: true, force: true });
  }
}

export function releaseClaim(runDir, taskId) {
  rmSync(taskLockPath(runDir, taskId), { recursive: true, force: true });
  return true;
}

export function setTaskStatus(runDir, taskId, patch) {
  return updateState(runDir, (state) => {
    const task = state.tasks?.[taskId];
    if (!task) throw new Error(`任务不存在：${taskId}`);
    Object.assign(task, patch || {});
    if (task.startedAt && task.endedAt) {
      const duration = Date.parse(task.endedAt) - Date.parse(task.startedAt);
      if (Number.isFinite(duration) && duration >= 0) task.durationMs = duration;
    }
    return state;
  });
}
