import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROLES_DIR } from './paths.mjs';
import { validateFlowDocument, validateRole, validateTask, SchemaError } from './schema.mjs';

export class FlowError extends Error {
  constructor(message, errors = []) {
    super(message);
    this.name = 'FlowError';
    this.errors = errors;
  }
}

export function loadJson(file) {
  if (!existsSync(file)) throw new FlowError(`file not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new FlowError(`invalid JSON in ${file}: ${error.message}`);
  }
}

export function loadRolesFromDir(dir = ROLES_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => {
      const role = loadJson(join(dir, name));
      const errors = validateRole(role);
      if (errors.length) throw new SchemaError(`role ${name} failed schema validation`, errors);
      return role;
    });
}

function findCycle(tasksById) {
  const state = new Map();
  const stack = [];
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const need of tasksById.get(id)?.needs || []) {
      if (!tasksById.has(need)) continue;
      const mark = state.get(need) || 0;
      if (mark === 1) return [...stack.slice(stack.indexOf(need)), need];
      if (mark === 0) {
        const found = visit(need);
        if (found) return found;
      }
    }
    state.set(id, 2);
    stack.pop();
    return null;
  };
  for (const id of tasksById.keys()) {
    if ((state.get(id) || 0) === 0) {
      const found = visit(id);
      if (found) return found;
    }
  }
  return null;
}

export function inspectFlow(flow, { catalogRoles = [] } = {}) {
  const errors = [...validateFlowDocument(flow)];
  if (errors.length) return { errors, flow };

  const roles = [...(flow.roles || []), ...catalogRoles];
  const roleIds = new Set();
  for (const role of roles) {
    const roleErrors = validateRole(role);
    if (roleErrors.length) errors.push(...roleErrors.map((item) => `role ${role.id || '?'}: ${item}`));
    if (roleIds.has(role.id)) errors.push(`duplicate role id: ${role.id}`);
    roleIds.add(role.id);
  }

  const tasksById = new Map();
  for (const task of flow.tasks) {
    const taskErrors = validateTask(task);
    if (taskErrors.length) errors.push(...taskErrors);
    if (tasksById.has(task.id)) errors.push(`duplicate task id: ${task.id}`);
    else tasksById.set(task.id, task);
    if (roleIds.size && !roleIds.has(task.role)) {
      errors.push(`task ${task.id} references unknown role ${task.role}`);
    }
    if (task.status && task.status !== 'queued') {
      errors.push(`task ${task.id} in a flow definition must start queued or omit status`);
    }
  }

  for (const task of tasksById.values()) {
    for (const need of task.needs || []) {
      if (need === task.id) errors.push(`task ${task.id} depends on itself`);
      else if (!tasksById.has(need)) errors.push(`task ${task.id} depends on missing task ${need}`);
    }
  }

  const cycle = findCycle(tasksById);
  if (cycle) errors.push(`dependency cycle: ${cycle.join(' -> ')}`);

  if (flow.model?.latencyMs) {
    const [min, max] = flow.model.latencyMs;
    if (min > max) errors.push('model.latencyMs must satisfy min <= max');
  }

  return { errors, flow, roles, tasksById };
}

export function assertFlow(flow, options) {
  const result = inspectFlow(flow, options);
  if (result.errors.length) throw new FlowError('flow validation failed', result.errors);
  return result;
}

export function normalizeTask(task) {
  return {
    id: task.id,
    title: task.title,
    role: task.role,
    status: 'queued',
    needs: [...(task.needs || [])],
    acceptance: [...(task.acceptance || [])],
    writeScopes: [...(task.writeScopes || [])],
    steps: [...(task.steps || [])],
    maxAttempts: task.maxAttempts ?? 1,
    result: task.result ?? null,
    attempts: 0,
  };
}
