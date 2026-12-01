import 'express';

/**
 * Express 请求上的挂载点（只加我们自己写的东西，不改 Express 原有类型）。
 * requestId 由 requestId 中间件写入；user 由鉴权中间件写入（未登录访问受保护路由时不存在）。
 */
declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: {
        id: string;
        email: string;
        role: string;
        status: string;
      };
      /** 走设备令牌鉴权时记录设备 id（走 JWT 时为空） */
      deviceId?: string;
    }
  }
}

export {};
