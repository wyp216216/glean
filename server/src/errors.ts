/**
 * 类型化错误体系。
 * 原则：客户端只看到规范化错误结构（code/message/requestId），**绝不返回堆栈或内部细节**；
 * 服务层抛 AppError，控制器不自己拼错误响应，统一由 errorHandler 收口。
 */

export const ErrorCode = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  INTERNAL: 'INTERNAL',
} as const;

export type ErrorCodeName = (typeof ErrorCode)[keyof typeof ErrorCode];

const STATUS_BY_CODE: Record<ErrorCodeName, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHORIZED: 401,
  TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  TOO_MANY_REQUESTS: 429,
  ACCOUNT_DISABLED: 403,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCodeName;
  readonly status: number;
  /** 可选：字段级校验详情（只放安全信息，如字段名与原因） */
  readonly details: unknown;

  constructor(code: ErrorCodeName, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export const badRequest = (m: string, d?: unknown) => new AppError(ErrorCode.BAD_REQUEST, m, d);
export const unauthorized = (m = '请先登录') => new AppError(ErrorCode.UNAUTHORIZED, m);
export const forbidden = (m = '没有权限') => new AppError(ErrorCode.FORBIDDEN, m);
export const notFound = (m = '资源不存在') => new AppError(ErrorCode.NOT_FOUND, m);
export const conflict = (m: string) => new AppError(ErrorCode.CONFLICT, m);
export const tooMany = (m = '请求过于频繁，请稍后再试') => new AppError(ErrorCode.TOO_MANY_REQUESTS, m);
