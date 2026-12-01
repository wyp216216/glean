import type { Server } from 'node:http';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { closeDb } from './db.js';
import { logger } from './logger.js';

/**
 * 进程入口：配置校验失败**直接退出**（快速失败），不带着半套配置跑起来。
 * 优雅停机：停止接新连接 → 等在途请求收尾 → 关数据库 → 超时兜底强退。
 */
async function main(): Promise<void> {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    process.stderr.write(`[boot] 配置校验失败：${(err as Error).message}\n`);
    process.exit(1);
  }

  const app = createApp(cfg);
  let server: Server;
  try {
    server = app.listen(cfg.port, () => {
      logger.info('server_started', {
        port: cfg.port,
        env: cfg.env,
        storageDir: cfg.storageDir,
        corsOrigins: cfg.corsOrigins.length,
      });
      process.stdout.write(`\n拾穗云端后台已启动： http://localhost:${cfg.port}\n后台页： http://localhost:${cfg.port}/\n健康检查： http://localhost:${cfg.port}/health\n\n`);
    });
  } catch (err) {
    logger.error('listen_failed', { msg: (err as Error).message });
    process.exit(1);
  }

  const shutdown = (signal: string) => {
    logger.info('shutdown_begin', { signal });
    const force = setTimeout(() => {
      logger.error('shutdown_timeout_force_exit', { signal });
      process.exit(1);
    }, 10_000);
    force.unref();

    server.close(() => {
      void (async () => {
        await closeDb();
        logger.info('shutdown_done', { signal });
        process.exit(0);
      })();
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandled_rejection', { reason: String(reason) });
  });
  process.on('uncaughtException', (err) => {
    logger.error('uncaught_exception', { msg: err.message, stack: err.stack });
    // 未知异常后进程状态不可信，收掉再退出（交给 pm2/docker 拉起）
    shutdown('uncaughtException');
  });
}

void main();
