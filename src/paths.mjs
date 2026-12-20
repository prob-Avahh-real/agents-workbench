import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const ROOT = resolve(HERE, '..');
export const SCHEMA_DIR = resolve(ROOT, 'schema');
export const FLOWS_DIR = resolve(ROOT, 'flows');
export const ROLES_DIR = resolve(ROOT, 'roles');
export const DEFAULT_RUNS_DIR = resolve(ROOT, 'runs');
export const DEFAULT_FLOW = resolve(FLOWS_DIR, 'demo.flow.json');
