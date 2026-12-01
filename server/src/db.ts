import { PrismaClient } from '@prisma/client';
import { logger } from './logger.js';

/**
 * Prisma 单例：进程内只开一个连接池。
 * 关闭时由 server.ts 调 disconnect（优雅停机的最后一步）。
 */
export const prisma = new PrismaClient({
  log:
    process.env.PRISMA_LOG === '1'
      ? [{ emit: 'event', level: 'query' }, { emit: 'stdout', level: 'warn' }, { emit: 'stdout', level: 'error' }]
      : [{ emit: 'stdout', level: 'warn' }, { emit: 'stdout', level: 'error' }],
});

export async function closeDb(): Promise<void> {
  try {
    await prisma.$disconnect();
  } catch (err) {
    logger.error('db disconnect failed', { err: (err as Error).message });
  }
}
