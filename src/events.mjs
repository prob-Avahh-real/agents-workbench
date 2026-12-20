import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TASK_STATUSES } from './lifecycle.mjs';

export const EVENT_TYPES = Object.freeze([
  'flow.started',
  'flow.completed',
  'flow.failed',
  'task.created',
  'task.transitioned',
  'task.blocked',
]);

export class EventLogError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EventLogError';
  }
}

export function eventLogPath(runDir) {
  return join(runDir, 'events.jsonl');
}

export function createEventLog(runDir) {
  mkdirSync(runDir, { recursive: true });
  const path = eventLogPath(runDir);
  let seq = 0;
  if (existsSync(path)) {
    for (const event of readEvents(path)) {
      if (typeof event.seq === 'number' && event.seq > seq) seq = event.seq;
    }
  }

  return {
    path,
    append(event) {
      const type = String(event?.type || '');
      if (!EVENT_TYPES.includes(type)) {
        throw new EventLogError(`unknown event type: ${type}`);
      }
      const record = {
        ts: event.ts || new Date().toISOString(),
        seq: ++seq,
        type,
        taskId: event.taskId ?? null,
        data: event.data && typeof event.data === 'object' ? event.data : {},
      };
      appendFileSync(path, `${JSON.stringify(record)}\n`);
      return record;
    },
  };
}

export function readEvents(pathOrRunDir) {
  const path = pathOrRunDir.endsWith('.jsonl') ? pathOrRunDir : eventLogPath(pathOrRunDir);
  if (!existsSync(path)) return [];
  const events = [];
  const raw = readFileSync(path, 'utf8');
  let lineNo = 0;
  for (const line of raw.split('\n')) {
    lineNo += 1;
    if (!line.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (error) {
      throw new EventLogError(`invalid JSONL at line ${lineNo}: ${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || !EVENT_TYPES.includes(parsed.type)) {
      throw new EventLogError(`invalid event at line ${lineNo}`);
    }
    events.push(parsed);
  }
  return events;
}

function emptyTask(id, extras = {}) {
  return {
    id,
    title: extras.title || id,
    role: extras.role || null,
    status: extras.status || 'queued',
    needs: extras.needs || [],
    attempts: extras.attempts || 0,
    result: extras.result ?? null,
  };
}

/**
 * Replay an event log into flow/task state.
 * Line order is the source of truth; seq is informational.
 */
export function replayEvents(events) {
  const state = {
    flowId: null,
    status: 'idle',
    startedAt: null,
    endedAt: null,
    tasks: {},
    lastSeq: 0,
  };

  for (const event of events) {
    state.lastSeq = typeof event.seq === 'number' ? event.seq : state.lastSeq + 1;
    const data = event.data || {};

    if (event.type === 'flow.started') {
      state.flowId = data.flowId ?? state.flowId;
      state.status = 'running';
      state.startedAt = event.ts;
      continue;
    }

    if (event.type === 'task.created') {
      const id = event.taskId || data.id;
      if (!id) throw new EventLogError('task.created missing taskId');
      state.tasks[id] = emptyTask(id, data);
      continue;
    }

    if (event.type === 'task.transitioned') {
      const id = event.taskId;
      const task = state.tasks[id];
      if (!task) throw new EventLogError(`task.transitioned for unknown task ${id}`);
      const to = data.to;
      if (!TASK_STATUSES.includes(to)) {
        throw new EventLogError(`task.transitioned has invalid status ${to}`);
      }
      if (data.from && task.status !== data.from) {
        throw new EventLogError(
          `replay mismatch for ${id}: log says ${data.from} -> ${to}, state is ${task.status}`,
        );
      }
      task.status = to;
      if (to === 'running') task.attempts += 1;
      if (data.result !== undefined) task.result = data.result;
      continue;
    }

    if (event.type === 'task.blocked') {
      const id = event.taskId;
      if (!state.tasks[id]) throw new EventLogError(`task.blocked for unknown task ${id}`);
      state.tasks[id].blockedBy = data.blockers || [];
      continue;
    }

    if (event.type === 'flow.completed') {
      state.status = 'done';
      state.endedAt = event.ts;
      continue;
    }

    if (event.type === 'flow.failed') {
      state.status = 'failed';
      state.endedAt = event.ts;
    }
  }

  return state;
}

export function replayLog(pathOrRunDir) {
  return replayEvents(readEvents(pathOrRunDir));
}

export function formatEvent(event) {
  const time = String(event.ts || '').slice(11, 23);
  const task = (event.taskId || '-').padEnd(8);
  const detail = event.data && Object.keys(event.data).length ? ` ${JSON.stringify(event.data)}` : '';
  return `[${time}] #${event.seq ?? '-'} ${task} ${event.type}${detail}`;
}

export function ensureParentDir(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
}
