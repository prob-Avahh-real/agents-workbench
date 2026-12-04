// mock adapter：确定性（同一 prompt 永远产出同一 text）、完全离线、无副作用。
// 本文件不得引用 fetch / http / net 等出网原语。输出固定体现四段流转。
import { createHash } from 'node:crypto';

function digest(input, size = 16) {
  return createHash('sha256').update(String(input)).digest('hex').slice(0, size);
}

export function createMockAdapter(cfg) {
  let calls = 0;
  const info = { provider: 'mock', id: cfg.id, transport: 'none', offline: true };
  return {
    ...info,
    describe: () => ({ ...info }),
    complete(prompt) {
      calls += 1;
      const text = [
        `[${cfg.id}] 离线确定性输出 —— 四段流转：`,
        '1. 领取 claim    —— 读取任务文件、校验 blockedBy 是否全部 done，登记 owner 与写入范围',
        '2. 执行 execute  —— provider=mock，不发起任何外部请求，按 prompt 生成确定性执行方案',
        '3. 产物 artifact —— 落盘 runs/run-<timestamp>-<taskId>.json 与同名 .log',
        '4. 验收 verify   —— 逐条跑 acceptance 断言，输出 PASS / FAIL / SKIP',
        `prompt-digest: ${digest(prompt, 16)}`,
        `prompt-head: ${String(prompt).split('\n')[0]}`,
      ].join('\n');
      return {
        text,
        digest: digest(prompt, 16),
        usage: { calls, promptChars: String(prompt).length, completionChars: text.length },
        model: cfg.id,
        provider: 'mock',
        transport: 'none',
        offline: true,
      };
    },
  };
}
