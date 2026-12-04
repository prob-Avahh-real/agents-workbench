// 把 runs/run-*.json 聚合成一份 markdown。
// unverified 是独立档位，不得并入 done / 成功。
// 本模块只读运行日志，不写 tasks/。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const EMPTY_REPORT_MESSAGE =
  '没有可汇总的运行日志：runs/ 下未找到 run-*.json。可以先执行 node scripts/workbench.mjs run <taskId>，再运行 node scripts/workbench.mjs report。';

export const RUN_STATUSES = Object.freeze(['done', 'blocked', 'failed', 'unverified']);

const RUN_FILE = /^run-.*\.json$/;

export function normalizeStatus(record) {
  const status = String(record && record.status != null ? record.status : '').trim().toLowerCase();
  const outcome = String(record && record.outcome != null ? record.outcome : '').trim().toLowerCase();
  // 任一字段标明 unverified，都不得当成成功。
  if (status === 'unverified' || outcome === 'unverified') return 'unverified';
  if (status === 'blocked' || outcome === 'blocked') return 'blocked';
  if (status === 'failed' || outcome === 'failed') return 'failed';
  if (status === 'done' || outcome === 'success') return 'done';
  return status || 'unknown';
}

function asDuration(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function asExit(value) {
  if (value === null || value === undefined || value === '') return '-';
  return String(value);
}

function timeOf(record) {
  const stamp = Date.parse(record.endedAt || record.startedAt || '');
  return Number.isFinite(stamp) ? stamp : 0;
}

export function loadRunLogs(runsDir) {
  if (!runsDir || !existsSync(runsDir)) return [];
  const names = readdirSync(runsDir)
    .filter((name) => RUN_FILE.test(name))
    .sort();
  const records = [];
  for (const name of names) {
    const full = join(runsDir, name);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(full, 'utf8'));
    } catch (error) {
      const failure = new Error(`运行日志解析失败 ${name}：${error.message}`);
      failure.code = 'RUN_LOG_PARSE_FAILED';
      throw failure;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const failure = new Error(`运行日志不是 JSON 对象：${name}`);
      failure.code = 'RUN_LOG_INVALID';
      throw failure;
    }
    records.push({ ...parsed, _file: name });
  }
  return records;
}

function countStatuses(items, pick) {
  const counts = Object.fromEntries(RUN_STATUSES.map((status) => [status, 0]));
  let unknown = 0;
  for (const item of items) {
    const status = pick(item);
    if (Object.prototype.hasOwnProperty.call(counts, status)) counts[status] += 1;
    else unknown += 1;
  }
  return { counts, unknown };
}

export function aggregateRuns(records) {
  const groups = new Map();
  for (const record of records) {
    const taskId = String(record.taskId || '(missing)');
    if (!groups.has(taskId)) groups.set(taskId, []);
    groups.get(taskId).push(record);
  }
  const tasks = [];
  for (const [taskId, runs] of groups) {
    const ordered = runs.slice().sort((a, b) => {
      const delta = timeOf(a) - timeOf(b);
      if (delta !== 0) return delta;
      return String(a.runId || a._file || '').localeCompare(String(b.runId || b._file || ''));
    });
    const latest = ordered[ordered.length - 1];
    const durationMs = ordered.reduce((sum, run) => sum + asDuration(run.durationMs), 0);
    tasks.push({
      taskId,
      status: normalizeStatus(latest),
      durationMs,
      exitCode: asExit(latest.exitCode),
      runs: ordered.length,
    });
  }
  tasks.sort((a, b) => a.taskId.localeCompare(b.taskId));
  const orderedRuns = records.slice().sort((a, b) => {
    const delta = timeOf(a) - timeOf(b);
    if (delta !== 0) return delta;
    return String(a.runId || a._file || '').localeCompare(String(b.runId || b._file || ''));
  });
  return { tasks, runs: orderedRuns };
}

function formatCountLine(prefix, counts, unknown) {
  const parts = RUN_STATUSES.map((status) => `${status}=${counts[status]}`);
  if (unknown) parts.push(`unknown=${unknown}`);
  return `${prefix} ${parts.join(' ')}`;
}

export function renderReport(records, { generatedAt } = {}) {
  const stamp = generatedAt || new Date().toISOString();
  const { tasks, runs } = aggregateRuns(records);
  const runCounts = countStatuses(runs, (record) => normalizeStatus(record));
  const taskCounts = countStatuses(tasks, (task) => task.status);
  const lines = [
    '# agents-workbench 运行报告',
    '',
    `- generatedAt: ${stamp}`,
    `- runs: ${runs.length}`,
    `- tasks: ${tasks.length}`,
    '- 成功只统计 status=done。unverified、blocked、failed 都不是成功。',
    '',
    '## 状态汇总',
    '',
    formatCountLine('运行档位', runCounts.counts, runCounts.unknown),
    formatCountLine('任务档位', taskCounts.counts, taskCounts.unknown),
    '',
    '## 按任务聚合',
    '',
    '同一 taskId 取最近一次运行的 status 与 exitCode；durationMs 为该任务全部运行耗时之和。',
    '',
    '| taskId | status | durationMs | exitCode | runs |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const task of tasks) {
    lines.push(`| ${task.taskId} | ${task.status} | ${task.durationMs} | ${task.exitCode} | ${task.runs} |`);
  }
  lines.push('', '## 运行明细', '', '| runId | taskId | status | durationMs | exitCode |', '| --- | --- | --- | --- | --- |');
  for (const run of runs) {
    lines.push(
      `| ${run.runId || run._file || '-'} | ${run.taskId || '(missing)'} | ${normalizeStatus(run)} | ${asDuration(run.durationMs)} | ${asExit(run.exitCode)} |`,
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}
