import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AppError, ErrorCode } from './errors.js';
import { logger } from './logger.js';
import type { AppConfig } from './config.js';

/** 包一层 async 处理器：抛出的错误统一进 errorHandler，避免每个 handler 手写 try/catch */
export function ah(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/** 请求 ID：贯穿日志与错误响应，便于按一次请求串起全链路 */
export function requestId(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    const id = incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.requestId = id;
    res.setHeader('X-Request-Id', id);
    const started = Date.now();
    res.on('finish', () => {
      logger.info('http', {
        requestId: id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        ms: Date.now() - started,
        ip: req.ip,
        userId: req.user?.id,
      });
    });
    next();
  };
}

/** 安全响应头（不引 helmet，只设真正需要的几条） */
export function securityHeaders(cfg: AppConfig): RequestHandler {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // 后台页只加载同源资源；禁止内联脚本以外的外部来源
    const csp = [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');
    res.setHeader('Content-Security-Policy', csp);
    if (cfg.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}

/**
 * CORS：**显式来源**，绝不回显 *（生产）。
 * 同源请求（后台页由本服务托管）不带 Origin，直接放行。
 */
export function cors(cfg: AppConfig): RequestHandler {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (!origin) return next();
    const allowed = cfg.corsOrigins.includes(origin) || (cfg.env !== 'production' && cfg.corsOrigins.length === 0 && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin));
    if (!allowed) return next(); // 不在白名单：不加 CORS 头，浏览器侧自然拦住；服务端不返回 500
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Content-Hash, X-Request-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  };
}

/** 兜底 404（未命中任何路由） */
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(ErrorCode.NOT_FOUND, '接口不存在'));
};

/**
 * 全局错误处理：**唯一**决定响应体的地方。
 * 非 AppError 一律按 500 处理，日志留内部细节，响应体只给一句通用文案。
 */
export function errorHandler(cfg: AppConfig): (err: unknown, req: Request, res: Response, next: NextFunction) => void {
  return (err, req, res, _next) => {
    const requestId = req.requestId ?? '-';
    if (err instanceof AppError) {
      if (err.status >= 500) logger.error('app_error', { requestId, code: err.code, msg: err.message, stack: err.stack });
      else logger.warn('app_error', { requestId, code: err.code, msg: err.message });
      res.status(err.status).json({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details === undefined ? {} : { details: err.details }),
          requestId,
        },
      });
      return;
    }

    // body-parser 的超限错误（raw body 场景）
    const anyErr = err as { type?: string; status?: number; message?: string };
    if (anyErr?.type === 'entity.too.large') {
      res.status(413).json({
        ok: false,
        error: { code: ErrorCode.PAYLOAD_TOO_LARGE, message: `文件超过上限 ${Math.round(cfg.maxUploadBytes / 1024 / 1024)}MB`, requestId },
      });
      return;
    }
    if (typeof anyErr?.status === 'number' && anyErr.status >= 400 && anyErr.status < 500) {
      res.status(anyErr.status).json({
        ok: false,
        error: { code: ErrorCode.BAD_REQUEST, message: '请求格式不正确', requestId },
      });
      return;
    }

    logger.error('unhandled_error', { requestId, msg: anyErr?.message, stack: (err as Error)?.stack });
    res.status(500).json({
      ok: false,
      error: { code: ErrorCode.INTERNAL, message: '服务器内部错误，请稍后重试', requestId },
    });
  };
}
