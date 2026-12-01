import cookieParser from 'cookie-parser';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config.js';
import { prisma } from './db.js';
import { cors, errorHandler, notFoundHandler, requestId, securityHeaders, ah } from './http.js';
import { authRoutes } from './modules/auth/routes.js';
import { captureRoutes, logRoutes } from './modules/captures/routes.js';
import { deviceRoutes } from './modules/devices/routes.js';
import { documentRoutes } from './modules/documents/routes.js';
import { ensureDir } from './modules/documents/storage.js';

/**
 * 应用装配：中间件顺序即安全边界，别随手调换。
 *   requestId → 安全头 → CORS → cookie → body 解析（**上传路径跳过**）→ 路由 → 404 → 错误收口
 */
export function createApp(cfg: AppConfig): Express {
  ensureDir(cfg.storageDir);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', cfg.trustProxy ? 1 : false);

  app.use(requestId());
  app.use(securityHeaders(cfg));
  app.use(cors(cfg));
  app.use(cookieParser());

  // ★ 上传路由要拿到**原始字节**：绝不能让 express.json 先把 application/json 解析成对象，
  //   否则上传一份 .json 文件会被改写成 JS 对象的序列化结果（原样文件红线当场破）。
  const jsonParser = express.json({ limit: '1mb' });
  const urlencoded = express.urlencoded({ extended: false, limit: '1mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isUpload = req.method === 'PUT' && /\/documents$/.test(req.path);
    if (isUpload) return next();
    jsonParser(req, res, (err?: unknown) => (err ? next(err) : urlencoded(req, res, next)));
  });

  // ---- 健康检查 ----
  app.get('/health', (_req, res) => {
    res.json({ ok: true, data: { status: 'up', uptimeSec: Math.round(process.uptime()), version: '0.1.0' } });
  });
  app.get(
    '/ready',
    ah(async (_req, res) => {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ ok: true, data: { ready: true } });
    }),
  );

  // ---- 业务接口 ----
  app.use('/api/v1/auth', authRoutes(cfg));
  app.use('/api/v1/libraries', documentRoutes(cfg));
  app.use('/api/v1/devices', deviceRoutes(cfg));
  app.use('/api/v1/captures', captureRoutes(cfg));
  app.use('/api/v1/logs', logRoutes(cfg));

  // ---- 后台页（同源托管，零构建）----
  if (fs.existsSync(cfg.publicDir)) {
    app.use(
      express.static(cfg.publicDir, {
        index: 'index.html',
        etag: true,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    app.get('/', (_req, res) => res.sendFile(path.join(cfg.publicDir, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler(cfg));
  return app;
}
