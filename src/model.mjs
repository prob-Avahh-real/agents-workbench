import { createHash } from 'node:crypto';

export const PROVIDERS = Object.freeze(['mock', 'openai-compatible']);

export class ModelConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ModelConfigError';
    this.code = code;
  }
}

function digest(input, size = 16) {
  return createHash('sha256').update(String(input)).digest('hex').slice(0, size);
}

function readEnv(name) {
  const raw = name ? process.env[name] : '';
  return typeof raw === 'string' ? raw.trim() : '';
}

export function resolveModelConfig(modelCfg = {}) {
  const model = modelCfg && typeof modelCfg === 'object' ? modelCfg : {};
  const provider = String(model.provider ?? 'mock').trim() || 'mock';
  if (!PROVIDERS.includes(provider)) {
    throw new ModelConfigError(
      'MODEL_PROVIDER_UNKNOWN',
      `unsupported model.provider: ${provider} (expected ${PROVIDERS.join(' / ')})`,
    );
  }
  return {
    provider,
    id: String(model.id ?? 'mock-workbench-v1'),
    baseUrl: String(model.baseUrl ?? ''),
    apiKeyEnv: String(model.apiKeyEnv ?? 'WORKBENCH_MODEL_API_KEY').trim() || 'WORKBENCH_MODEL_API_KEY',
    failFirst: model.failFirst && typeof model.failFirst === 'object' ? { ...model.failFirst } : {},
  };
}

export function createModel(modelCfg, { taskId = null, attempt = 1 } = {}) {
  const cfg = resolveModelConfig(modelCfg);
  if (cfg.provider === 'mock') return createMockAdapter(cfg, { taskId, attempt });
  return createOpenAiCompatibleAdapter(cfg);
}

export function createMockAdapter(cfg, ctx = {}) {
  const taskId = ctx.taskId == null ? '(unknown-task)' : String(ctx.taskId);
  return {
    provider: 'mock',
    id: cfg.id,
    transport: 'none',
    offline: true,
    complete(prompt, opts = {}) {
      const attemptNo = Number(opts.attempt ?? ctx.attempt ?? 1) || 1;
      const injected = Number(cfg.failFirst[taskId]);
      if (Number.isFinite(injected) && injected > 0 && attemptNo <= injected) {
        const error = new Error(`mock injected failure for ${taskId} attempt ${attemptNo}`);
        error.code = 'MOCK_INJECTED_FAILURE';
        throw error;
      }
      const text = String(prompt ?? '');
      const body = [
        `[${cfg.id}] mock deterministic output (offline)`,
        `task=${taskId} attempt=${attemptNo} digest=${digest(`${taskId}\0${attemptNo}\0${text}`)}`,
        `prompt-head=${text.split('\n')[0] || ''}`,
      ].join('\n');
      return {
        text: body,
        digest: digest(text),
        provider: 'mock',
        model: cfg.id,
        transport: 'none',
        offline: true,
      };
    },
  };
}

export function createOpenAiCompatibleAdapter(cfg) {
  const apiKey = readEnv(cfg.apiKeyEnv);
  if (!apiKey) {
    throw new ModelConfigError(
      'MODEL_API_KEY_MISSING',
      `provider=openai-compatible requires env ${cfg.apiKeyEnv}`,
    );
  }
  return {
    provider: cfg.provider,
    id: cfg.id,
    transport: 'external-not-bundled',
    offline: false,
    complete() {
      throw new ModelConfigError(
        'MODEL_TRANSPORT_NOT_BUNDLED',
        'this runtime keeps mock as the default offline provider; external transport is not bundled',
      );
    },
  };
}
