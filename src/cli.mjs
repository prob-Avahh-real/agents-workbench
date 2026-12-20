import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DEFAULT_FLOW, DEFAULT_RUNS_DIR, ROOT } from './paths.mjs';
import { formatEvent, readEvents, replayLog } from './events.mjs';
import { inspectFlow, loadJson, loadRolesFromDir } from './flow.mjs';
import { ModelConfigError } from './model.mjs';
import { boardFromRun, executeRun, loadFlowFile, transitionTask } from './runtime.mjs';
import { validateRole, validateTask } from './schema.mjs';

export const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2, MODEL: 3 });

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.exitCode = EXIT.USAGE;
  }
}

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
        flags[arg.slice(2)] = argv[i + 1];
        i += 1;
      } else {
        flags[arg.slice(2)] = true;
      }
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

function usage() {
  return [
    'agents-workbench — unified local orchestration CLI',
    '',
    'Usage:',
    '  node bin/workbench.mjs validate --flow flows/demo.flow.json [--json]',
    '  node bin/workbench.mjs validate --task <file> | --role <file>',
    '  node bin/workbench.mjs run [--flow flows/demo.flow.json] [--run <dir>]',
    '  node bin/workbench.mjs board [--run <dir|latest>] [--json]',
    '  node bin/workbench.mjs transition <taskId> --to <status> [--run <dir|latest>]',
    '  node bin/workbench.mjs events [--run <dir|latest>]',
    '  node bin/workbench.mjs replay [--run <dir|latest>] [--json]',
    '',
    'Task lifecycle: queued -> running -> review -> done|failed',
    'Exit codes: 0 ok / 1 failed / 2 usage / 3 model config',
  ].join('\n');
}

function resolvePath(input, fallback) {
  if (!input || input === true) return fallback;
  const raw = String(input);
  if (isAbsolute(raw)) return raw;
  const cwdHit = resolve(process.cwd(), raw);
  if (existsSync(cwdHit)) return cwdHit;
  return resolve(ROOT, raw);
}

function listRunDirs(baseDir = DEFAULT_RUNS_DIR) {
  if (!existsSync(baseDir)) return [];
  return readdirSync(baseDir)
    .map((name) => join(baseDir, name))
    .filter((path) => {
      try {
        return statSync(path).isDirectory() && existsSync(join(path, 'events.jsonl'));
      } catch {
        return false;
      }
    })
    .sort();
}

function resolveRunDir(flags) {
  const value = flags.run;
  if (!value || value === true || value === 'latest') {
    const latest = listRunDirs().at(-1);
    if (!latest) throw new UsageError('no run directory found; run `workbench run` first');
    return latest;
  }
  const dir = resolvePath(value);
  if (!existsSync(dir)) throw new UsageError(`run directory not found: ${value}`);
  return dir;
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function cmdValidate(flags) {
  if (flags.task && flags.task !== true) {
    const task = loadJson(resolvePath(flags.task));
    const errors = validateTask(task);
    if (flags.json === true) printJson({ kind: 'task', errors, ok: errors.length === 0 });
    else process.stdout.write(errors.length ? `${errors.join('\n')}\n` : 'task OK\n');
    return errors.length ? EXIT.FAIL : EXIT.OK;
  }
  if (flags.role && flags.role !== true) {
    const role = loadJson(resolvePath(flags.role));
    const errors = validateRole(role);
    if (flags.json === true) printJson({ kind: 'role', errors, ok: errors.length === 0 });
    else process.stdout.write(errors.length ? `${errors.join('\n')}\n` : 'role OK\n');
    return errors.length ? EXIT.FAIL : EXIT.OK;
  }

  const flowPath = resolvePath(flags.flow, DEFAULT_FLOW);
  const flow = loadJson(flowPath);
  const { errors } = inspectFlow(flow, { catalogRoles: loadRolesFromDir() });
  if (flags.json === true) printJson({ kind: 'flow', flowPath, errors, ok: errors.length === 0 });
  else if (errors.length) process.stdout.write(`${errors.join('\n')}\n`);
  else process.stdout.write(`flow OK: ${flow.id} (${flow.tasks.length} tasks)\n`);
  return errors.length ? EXIT.FAIL : EXIT.OK;
}

async function cmdRun(flags) {
  const flowPath = resolvePath(flags.flow, DEFAULT_FLOW);
  loadFlowFile(flowPath);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = flags.run && flags.run !== true ? resolvePath(flags.run) : join(DEFAULT_RUNS_DIR, `run-${stamp}`);
  mkdirSync(runDir, { recursive: true });
  const { state } = await executeRun({ flowPath, runDir });
  process.stdout.write(`run dir: ${runDir}\n`);
  process.stdout.write(`flow: ${state.flowId} status=${state.status}\n`);
  for (const task of Object.values(state.tasks).sort((a, b) => a.id.localeCompare(b.id))) {
    process.stdout.write(`  ${task.id.padEnd(8)} ${task.status.padEnd(8)} ${task.title}\n`);
  }
  return state.status === 'done' ? EXIT.OK : EXIT.FAIL;
}

function cmdBoard(flags) {
  const runDir = resolveRunDir(flags);
  const state = boardFromRun(runDir);
  if (flags.json === true) {
    printJson({ runDir, state });
    return EXIT.OK;
  }
  process.stdout.write(`run: ${runDir}\n`);
  process.stdout.write(`flow: ${state.flowId} status=${state.status}\n`);
  for (const task of Object.values(state.tasks).sort((a, b) => a.id.localeCompare(b.id))) {
    process.stdout.write(`  ${task.id.padEnd(8)} ${String(task.status).padEnd(8)} role=${task.role} ${task.title}\n`);
  }
  return EXIT.OK;
}

function cmdTransition(positionals, flags) {
  const taskId = positionals[0];
  const to = flags.to;
  if (!taskId) throw new UsageError('transition requires <taskId>');
  if (!to || to === true) throw new UsageError('transition requires --to <status>');
  const runDir = resolveRunDir(flags);
  const state = transitionTask(runDir, taskId, String(to));
  process.stdout.write(`${taskId} -> ${state.tasks[taskId].status}\n`);
  return EXIT.OK;
}

function cmdEvents(flags) {
  const runDir = resolveRunDir(flags);
  const events = readEvents(runDir);
  process.stdout.write(`events: ${events.length} (${runDir})\n`);
  for (const event of events) process.stdout.write(`${formatEvent(event)}\n`);
  return EXIT.OK;
}

function cmdReplay(flags) {
  const runDir = resolveRunDir(flags);
  const state = replayLog(runDir);
  if (flags.json === true) printJson({ runDir, state });
  else {
    process.stdout.write(`replay ${runDir}\n`);
    process.stdout.write(`flow: ${state.flowId} status=${state.status} lastSeq=${state.lastSeq}\n`);
    for (const task of Object.values(state.tasks).sort((a, b) => a.id.localeCompare(b.id))) {
      process.stdout.write(`  ${task.id.padEnd(8)} ${String(task.status).padEnd(8)} attempts=${task.attempts}\n`);
    }
  }
  return EXIT.OK;
}

export async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  if (flags.help || positionals[0] === 'help' || positionals.length === 0) {
    process.stdout.write(`${usage()}\n`);
    return positionals.length === 0 && !flags.help ? EXIT.USAGE : EXIT.OK;
  }

  const command = positionals[0];
  try {
    if (command === 'validate') return cmdValidate(flags);
    if (command === 'run') return await cmdRun(flags);
    if (command === 'board') return cmdBoard(flags);
    if (command === 'transition') return cmdTransition(positionals.slice(1), flags);
    if (command === 'events') return cmdEvents(flags);
    if (command === 'replay') return cmdReplay(flags);
    throw new UsageError(`unknown command: ${command}`);
  } catch (error) {
    if (error instanceof ModelConfigError) {
      process.stderr.write(`model error: ${error.message}\n`);
      return EXIT.MODEL;
    }
    const code = Number.isInteger(error.exitCode) ? error.exitCode : EXIT.FAIL;
    process.stderr.write(`${error.message}\n`);
    if (Array.isArray(error.errors)) {
      for (const item of error.errors) process.stderr.write(`  - ${item}\n`);
    }
    if (code === EXIT.USAGE) process.stderr.write(`\n${usage()}\n`);
    return code;
  }
}
