// 兼容入口：模型层实现已迁到 scripts/model/。
// 新代码请直接 import './model/index.mjs'。
export {
  PROVIDERS,
  ModelConfigError,
  resolveModelConfig,
  describeModel,
  createModel,
  createMockAdapter,
  createOpenAiCompatibleAdapter,
} from './model/index.mjs';
