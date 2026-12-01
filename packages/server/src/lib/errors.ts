export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /** Yggdrasil 协议错误码，仅 YggdrasilError 会设置 */
  readonly yggdrasilCode?: string;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, 'bad_request', message, details);

export const unauthorized = (message = '请先登录') => new ApiError(401, 'unauthorized', message);

export const forbidden = (message = '没有权限执行该操作') => new ApiError(403, 'forbidden', message);

export const notFound = (message = '资源不存在') => new ApiError(404, 'not_found', message);

export const conflict = (message: string) => new ApiError(409, 'conflict', message);

export const tooManyRequests = (message = '操作太频繁，请稍后再试') =>
  new ApiError(429, 'too_many_requests', message);

export const notInitialized = () =>
  new ApiError(409, 'not_initialized', '站点尚未完成部署向导，请访问 /setup 完成初始化');

export const badGateway = (message: string) => new ApiError(502, 'bad_gateway', message);

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Yggdrasil 协议要求 `{ error, errorMessage }` 结构，单独一个类型便于统一转换 */
export class YggdrasilError extends ApiError {
  override readonly yggdrasilCode: string;

  constructor(status: number, code: string, message: string) {
    super(status, code, message);
    this.name = 'YggdrasilError';
    this.yggdrasilCode = code;
  }
}
