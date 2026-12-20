import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEventLog, replayLog } from './events.mjs';
import { assertFlow, loadJson, loadRolesFromDir, normalizeTask } from './flow.mjs';
import { assertTransition } from './lifecycle.mjs';
import { createModel, ModelConfigError } from './model.mjs';

export class RuntimeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeError';
  }
}

function persistState(runDir, state) {
  writeFileSync(join(runDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`);
}

function snapshot(runDir) {
  return replayLog(runDir);
}

function blockersFor(task, tasks) {
  return (task.needs || []).filter((id) => tasks[id]?.status !== 'done');
}

function acceptanceFailed(task) {
  return (task.acceptance || []).some((item) => /!\s*$/.test(String(item)));
}

export function loadFlowFile(flowPath) {
  const flow = loadJson(flowPath);
  return assertFlow(flow, { catalogRoles: loadRolesFromDir() });
}

export function transitionTask(runDir, taskId, to, extra = {}) {
  const state = snapshot(runDir);
  const task = state.tasks[taskId];
  if (!task) throw new RuntimeError(`unknown task: ${taskId}`);
  assertTransition(task.status, to);
  const log = createEventLog(runDir);
  log.append({
    type: 'task.transitioned',
    taskId,
    data: { from: task.status, to, ...extra },
  });
  const next = snapshot(runDir);
  persistState(runDir, next);
  return next;
}

export function startRun({ flowPath, runDir, now = () => new Date() }) {
  const { flow } = loadFlowFile(flowPath);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, 'flow.json'), `${JSON.stringify(flow, null, 2)}\n`);
  const log = createEventLog(runDir);
  const startedAt = now().toISOString();
  log.append({
    type: 'flow.started',
    data: { flowId: flow.id, name: flow.name || flow.id, startedAt },
  });
  for (const raw of flow.tasks) {
    const task = normalizeTask(raw);
    log.append({
      type: 'task.created',
      taskId: task.id,
      data: {
        title: task.title,
        role: task.role,
        status: 'queued',
        needs: task.needs,
      },
    });
  }
  const state = snapshot(runDir);
  persistState(runDir, state);
  return { flow, state, runDir };
}

export async function executeRun({ flowPath, runDir }) {
  const { flow } = startRun({ flowPath, runDir });
  const log = createEventLog(runDir);
  const tasks = () => snapshot(runDir).tasks;

  const pending = () => Object.values(tasks()).filter((task) => task.status === 'queued');

  const blockedOnce = new Set();
  let progressed = true;
  while (pending().length && progressed) {
    progressed = false;
    for (const task of pending()) {
      const current = tasks();
      const blockers = blockersFor(task, current);
      if (blockers.length) {
        const key = `${task.id}:${blockers.join(',')}`;
        if (!blockedOnce.has(key)) {
          blockedOnce.add(key);
          log.append({
            type: 'task.blocked',
            taskId: task.id,
            data: { blockers },
          });
        }
        continue;
      }

      progressed = true;
      const definition = flow.tasks.find((item) => item.id === task.id);
      transitionTask(runDir, task.id, 'running');
      const attempt = snapshot(runDir).tasks[task.id].attempts;
      try {
        const adapter = createModel(flow.model, { taskId: task.id, attempt });
        adapter.complete(`task ${task.id}: ${definition.title}`, { attempt });
      } catch (error) {
        if (error instanceof ModelConfigError) throw error;
        const attempts = snapshot(runDir).tasks[task.id].attempts;
        const maxAttempts = definition.maxAttempts ?? 1;
        if (attempts < maxAttempts) {
          transitionTask(runDir, task.id, 'failed', { error: error.message });
          transitionTask(runDir, task.id, 'queued', { retry: true });
        } else {
          transitionTask(runDir, task.id, 'failed', { error: error.message });
        }
        continue;
      }

      transitionTask(runDir, task.id, 'review');
      if (acceptanceFailed(definition)) {
        transitionTask(runDir, task.id, 'failed', { reason: 'acceptance expected failure' });
      } else {
        transitionTask(runDir, task.id, 'done', { result: 'accepted' });
      }
    }
  }

  const finalState = snapshot(runDir);
  const failed = Object.values(finalState.tasks).some((task) => task.status === 'failed');
  const unfinished = Object.values(finalState.tasks).some((task) => !['done', 'failed'].includes(task.status));
  log.append({
    type: failed || unfinished ? 'flow.failed' : 'flow.completed',
    data: {
      failed: Object.values(finalState.tasks).filter((task) => task.status === 'failed').map((task) => task.id),
    },
  });
  const done = snapshot(runDir);
  persistState(runDir, done);
  return { flow, state: done, runDir };
}

export function boardFromRun(runDir) {
  return snapshot(runDir);
}
