// ============================================================================
// agents-workbench / 模型层
//   接口：complete(prompt, opts) -> { text, usage }
//   - mock：默认定时输出，零网络请求
//   - openai-compatible：fetch，baseUrl 可注入；密钥只读 apiKeyEnv
// 详见 TEAM.md 第 6 节与 workbench.config.json 的 model 字段。
// ============================================================================
import { ModelConfigError } from './errors.mjs';
import { createMockAdapter } from './mock.mjs';
import { createOpenAiCompatibleAdapter } from './openai-compatible.mjs';

export { ModelConfigError } from './errors.mjs';
export { createMockAdapter } from './mock.mjs';
export { createOpenAiCompatibleAdapter } from './openai-compatible.mjs';

export const PROVIDERS = Object.freeze(['mock', 'openai-compatible']);

function readEnv(name) {
  const raw = process.env[name];
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * 解析 workbench.config.json 的 model 字段。
 * options.providerOverride 允许 CLI 用 --provider=mock 临时覆盖（不落盘、不改配置）。
 */
export function resolveModelConfig(config, options = {}) {
  const model = config && typeof config === 'object' ? config.model : null;
  if (!model || typeof model !== 'object') {
    throw new ModelConfigError('MODEL_CONFIG_INVALID', 'workbench.config.json 缺少 model 对象');
  }
  const provider = String(options.providerOverride || model.provider || '').trim();
  if (!provider) {
    throw new ModelConfigError('MODEL_PROVIDER_MISSING', `model.provider 为空；期望 ${PROVIDERS.join(' / ')}`);
  }
  return {
    provider,
    id: String(model.id || '(unnamed)'),
    baseUrl: String(model.baseUrl || ''),
    apiKeyEnv: String(model.apiKeyEnv || 'WORKBENCH_MODEL_API_KEY').trim() || 'WORKBENCH_MODEL_API_KEY',
    chatPath: String(model.chatPath || '/chat/completions'),
    note: typeof model.note === 'string' ? model.note : '',
    requireNoNetwork: config?.runtime?.requireNoNetwork === true && options.allowNetwork !== true,
  };
}

/** 只读描述（不创建 adapter、不校验 key 是否抛错）：给 board 用。 */
export function describeModel(config, options = {}) {
  const cfg = resolveModelConfig(config, options);
  if (cfg.provider === 'mock') {
    return { ...cfg, transport: 'none', offline: true, ready: true, problem: null };
  }
  if (cfg.provider === 'openai-compatible') {
    const key = readEnv(cfg.apiKeyEnv);
    let problem = null;
    if (!key) problem = `环境变量 ${cfg.apiKeyEnv} 未设置或为空`;
    else if (cfg.requireNoNetwork) {
      problem = 'runtime.requireNoNetwork=true，complete() 不会调用全局 fetch；设为 false 后才会请求 baseUrl';
    }
    return {
      ...cfg,
      transport: 'fetch',
      offline: false,
      ready: key.length > 0 && !cfg.requireNoNetwork,
      problem,
    };
  }
  return {
    ...cfg,
    transport: 'unknown',
    offline: false,
    ready: false,
    problem: `不支持的 provider：${cfg.provider}（可选 ${PROVIDERS.join(' / ')}）`,
  };
}

/**
 * 创建模型 adapter。
 * 配置不合法（未知 provider / 缺少 API key）时抛 ModelConfigError → 调用方以非 0 退出码收尾。
 */
export function createModel(config, options = {}) {
  const cfg = resolveModelConfig(config, options);
  if (cfg.provider === 'mock') return createMockAdapter(cfg);
  if (cfg.provider === 'openai-compatible') {
    return createOpenAiCompatibleAdapter(cfg, {
      requireNoNetwork: cfg.requireNoNetwork,
      fetchImpl: options.fetchImpl,
    });
  }
  throw new ModelConfigError(
    'MODEL_PROVIDER_UNKNOWN',
    `不支持的 model.provider：${cfg.provider}（可选 ${PROVIDERS.join(' / ')}）`,
  );
}
