// openai-compatible adapter：complete(prompt, opts) -> { text, usage }
// 密钥只从 apiKeyEnv 指向的环境变量读取，不读文件、不写日志、不出现在错误信息里。
// baseUrl 可在配置或 complete(opts.baseUrl) 注入；测试可注入 opts.fetchImpl，避免真实出网。
// runtime.requireNoNetwork=true 时，未注入 fetchImpl 就拒绝调用全局 fetch。
import { createHash } from 'node:crypto';

import { ModelConfigError } from './errors.mjs';

function digest(input, size = 16) {
  return createHash('sha256').update(String(input)).digest('hex').slice(0, size);
}

function readEnv(name) {
  const raw = name ? process.env[name] : '';
  return typeof raw === 'string' ? raw.trim() : '';
}

export function displayBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw || raw === 'about:mock://local' || raw.startsWith('about:')) return '(未配置 baseUrl)';
  return raw;
}

/** 把 baseUrl + chatPath 拼成 chat completions 端点。占位地址返回空串。 */
export function resolveChatEndpoint(baseUrl, chatPath = '/chat/completions') {
  const raw = String(baseUrl || '').trim();
  if (!raw || raw === 'about:mock://local' || raw.startsWith('about:')) return '';
  const base = raw.replace(/\/+$/, '');
  const path = String(chatPath || '/chat/completions');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  if (base.endsWith(suffix)) return base;
  return `${base}${suffix}`;
}

function redact(text, apiKey) {
  const raw = String(text ?? '');
  if (!apiKey) return raw;
  return raw.split(apiKey).join('[redacted]');
}

function readContent(payload) {
  const choice = payload && Array.isArray(payload.choices) ? payload.choices[0] : null;
  if (!choice || typeof choice !== 'object') return '';
  if (choice.message && typeof choice.message.content === 'string') return choice.message.content;
  if (typeof choice.text === 'string') return choice.text;
  return '';
}

/**
 * @param {{provider?:string, id?:string, baseUrl?:string, apiKeyEnv?:string, chatPath?:string, requireNoNetwork?:boolean}} cfg
 * @param {{requireNoNetwork?:boolean, fetchImpl?:Function}} [options]
 */
export function createOpenAiCompatibleAdapter(cfg, options = {}) {
  const apiKeyEnv = String(cfg.apiKeyEnv || 'WORKBENCH_MODEL_API_KEY').trim() || 'WORKBENCH_MODEL_API_KEY';
  const apiKey = readEnv(apiKeyEnv);
  if (!apiKey) {
    throw new ModelConfigError(
      'MODEL_API_KEY_MISSING',
      `provider=openai-compatible 需要环境变量 ${apiKeyEnv} 提供 API key，当前未设置或为空。` +
        `请先 export ${apiKeyEnv}=... 再重试；离线自测请保持 provider=mock。`,
    );
  }

  const requireNoNetwork = options.requireNoNetwork === true || cfg.requireNoNetwork === true;
  const defaultFetch = typeof options.fetchImpl === 'function' ? options.fetchImpl : null;
  const chatPath = cfg.chatPath || '/chat/completions';
  const info = {
    provider: 'openai-compatible',
    id: String(cfg.id || '(unnamed)'),
    baseUrl: displayBaseUrl(cfg.baseUrl),
    apiKeyEnv,
    apiKeyLoaded: true,
    apiKeyLength: apiKey.length,
    transport: 'fetch',
    offline: false,
    requireNoNetwork,
  };
  let calls = 0;

  return {
    ...info,
    describe: () => ({ ...info }),
    async complete(prompt, opts = {}) {
      const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : defaultFetch;
      const endpoint = resolveChatEndpoint(opts.baseUrl || cfg.baseUrl, opts.chatPath || chatPath);
      if (!fetchImpl && requireNoNetwork) {
        throw new ModelConfigError(
          'MODEL_NETWORK_FORBIDDEN',
          `runtime.requireNoNetwork=true，拒绝调用全局 fetch。` +
            `要使用真实模型：把 workbench.config.json 的 model.provider 改为 openai-compatible，` +
            `model.baseUrl 改为上游地址（例如 https://api.openai.com/v1），` +
            `runtime.requireNoNetwork 改为 false，并在环境变量 ${apiKeyEnv} 中提供密钥（不要写入仓库）。`,
        );
      }
      const impl = fetchImpl || globalThis.fetch;
      if (typeof impl !== 'function') {
        throw new ModelConfigError('MODEL_FETCH_UNAVAILABLE', '当前运行时没有 fetch，无法调用 openai-compatible 上游。');
      }
      if (!endpoint) {
        throw new ModelConfigError(
          'MODEL_BASE_URL_MISSING',
          'provider=openai-compatible 需要可用的 model.baseUrl（例如 https://api.openai.com/v1）。' +
            '当前 baseUrl 为空，或仍是离线占位 about:mock://local。',
        );
      }

      const modelId = String(opts.model || cfg.id || 'gpt-4o-mini');
      const body = JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: String(prompt ?? '') }],
      });
      let response;
      try {
        response = await impl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body,
        });
      } catch (error) {
        throw new ModelConfigError(
          'MODEL_UPSTREAM_ERROR',
          `openai-compatible 请求失败：${redact(error && error.message ? error.message : error, apiKey)}`,
        );
      }

      const status = Number(response && response.status);
      let raw = '';
      if (response && typeof response.text === 'function') {
        raw = await response.text();
      } else if (response && typeof response.json === 'function') {
        raw = JSON.stringify(await response.json());
      }
      if (!response || response.ok !== true) {
        throw new ModelConfigError(
          'MODEL_UPSTREAM_ERROR',
          `openai-compatible 上游返回 HTTP ${Number.isFinite(status) ? status : '?'}：${redact(raw, apiKey).slice(0, 300)}`,
        );
      }

      let payload;
      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch (error) {
        throw new ModelConfigError(
          'MODEL_UPSTREAM_ERROR',
          `openai-compatible 上游返回的不是 JSON：${redact(error.message, apiKey)}`,
        );
      }

      const text = readContent(payload);
      calls += 1;
      const promptChars = String(prompt ?? '').length;
      const usageSrc = payload && typeof payload.usage === 'object' && payload.usage ? payload.usage : {};
      return {
        text,
        digest: digest(prompt, 16),
        usage: {
          calls,
          promptChars,
          completionChars: text.length,
          promptTokens: Number.isFinite(Number(usageSrc.prompt_tokens)) ? Number(usageSrc.prompt_tokens) : null,
          completionTokens: Number.isFinite(Number(usageSrc.completion_tokens)) ? Number(usageSrc.completion_tokens) : null,
          totalTokens: Number.isFinite(Number(usageSrc.total_tokens)) ? Number(usageSrc.total_tokens) : null,
        },
        model: modelId,
        provider: 'openai-compatible',
        transport: 'fetch',
        offline: false,
        endpoint,
      };
    },
  };
}
