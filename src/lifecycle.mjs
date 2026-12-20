export const TASK_STATUSES = Object.freeze(['queued', 'running', 'review', 'done', 'failed']);

export const TERMINAL_STATUSES = Object.freeze(['done', 'failed']);

/** Legal edges for the Wave 1 task lifecycle. */
export const TRANSITIONS = Object.freeze({
  queued: Object.freeze(['running']),
  running: Object.freeze(['review', 'failed']),
  review: Object.freeze(['done', 'failed', 'running']),
  done: Object.freeze([]),
  failed: Object.freeze(['queued']),
});

export class LifecycleError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LifecycleError';
  }
}

export function isStatus(value) {
  return TASK_STATUSES.includes(value);
}

export function isTerminal(status) {
  return TERMINAL_STATUSES.includes(status);
}

export function canTransition(from, to) {
  return Boolean(TRANSITIONS[from] && TRANSITIONS[from].includes(to));
}

export function assertTransition(from, to) {
  if (!isStatus(from)) throw new LifecycleError(`unknown status: ${from}`);
  if (!isStatus(to)) throw new LifecycleError(`unknown status: ${to}`);
  if (!canTransition(from, to)) {
    throw new LifecycleError(`illegal transition ${from} -> ${to}`);
  }
  return to;
}

export function nextStatuses(from) {
  if (!isStatus(from)) throw new LifecycleError(`unknown status: ${from}`);
  return [...TRANSITIONS[from]];
}
