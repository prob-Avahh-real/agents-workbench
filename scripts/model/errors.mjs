// 模型层配置错误：带稳定 code，便于 verify 断言与人工排查。
// 密钥、请求体都不得放进 message。
export class ModelConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ModelConfigError';
    this.code = code;
  }
}
