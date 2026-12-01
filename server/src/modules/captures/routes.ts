import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import { prisma } from '../../db.js';
import { notFound } from '../../errors.js';
import { ah } from '../../http.js';
import { requireAuth, uid } from '../../middleware/auth.js';
import { body, query, zCuid } from '../../validate.js';
import { requireLibrary } from '../documents/service.js';

/**
 * 移动端捕捉暂存区。
 * 口径（PRD 红线）：移动端**永不直接改真源**——捕捉先落这里，由 PC 拉取合并，
 * 冲突合并只在 PC 一处发生。所以这里没有「写文件」接口，只有暂存与标记已合并。
 */
const createSchema = z.object({
  libraryId: zCuid,
  text: z.string().min(1, '内容不能为空').max(20000, '单条捕捉最多 2 万字'),
  source: z.string().trim().max(200).optional(),
});

const listSchema = z.object({ status: z.enum(['pending', 'merged', 'discarded']).optional() });

export function captureRoutes(cfg: AppConfig): Router {
  const r = Router();
  r.use(requireAuth(cfg));

  r.post(
    '/',
    ah(async (req, res) => {
      const input = body(createSchema, req);
      await requireLibrary(uid(req), input.libraryId); // 归属校验
      const c = await prisma.capture.create({
        data: { userId: uid(req), libraryId: input.libraryId, text: input.text, source: input.source ?? null },
      });
      await prisma.syncLog.create({
        data: { userId: uid(req), libraryId: input.libraryId, action: 'capture', ok: true, bytes: Buffer.byteLength(input.text), ip: req.ip ?? null },
      });
      res.status(201).json({ ok: true, data: { capture: { id: c.id, status: c.status, createdAt: c.createdAt.toISOString() } } });
    }),
  );

  r.get(
    '/',
    ah(async (req, res) => {
      const q = query(listSchema, req);
      const list = await prisma.capture.findMany({
        where: { userId: uid(req), ...(q.status ? { status: q.status } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      res.json({
        ok: true,
        data: {
          captures: list.map((c) => ({
            id: c.id,
            libraryId: c.libraryId,
            text: c.text,
            source: c.source,
            status: c.status,
            createdAt: c.createdAt.toISOString(),
            mergedAt: c.mergedAt ? c.mergedAt.toISOString() : null,
          })),
        },
      });
    }),
  );

  // PC 拉取并合并完成后回调：标记已合并（幂等）
  r.post(
    '/:id/merge',
    ah(async (req, res) => {
      const { id } = req.params as { id: string };
      const c = await prisma.capture.findUnique({ where: { id: zCuid.parse(id) } });
      if (!c || c.userId !== uid(req)) throw notFound('捕捉不存在');
      if (c.status === 'merged') return res.json({ ok: true, data: { id: c.id, status: 'merged', already: true } });
      const updated = await prisma.capture.update({
        where: { id: c.id },
        data: { status: 'merged', mergedAt: new Date() },
      });
      res.json({ ok: true, data: { id: updated.id, status: updated.status, already: false } });
    }),
  );

  r.delete(
    '/:id',
    ah(async (req, res) => {
      const { id } = req.params as { id: string };
      const c = await prisma.capture.findUnique({ where: { id: zCuid.parse(id) } });
      if (!c || c.userId !== uid(req)) throw notFound('捕捉不存在');
      const updated = await prisma.capture.update({ where: { id: c.id }, data: { status: 'discarded' } });
      res.json({ ok: true, data: { id: updated.id, status: updated.status } });
    }),
  );

  return r;
}

/** 同步日志：给后台「最近发生了什么」用，只读自己的 */
export function logRoutes(cfg: AppConfig): Router {
  const r = Router();
  r.use(requireAuth(cfg));

  r.get(
    '/',
    ah(async (req, res) => {
      const limit = Math.min(200, Math.max(1, Number((req.query as { limit?: string }).limit ?? 50) || 50));
      const list = await prisma.syncLog.findMany({
        where: { userId: uid(req) },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { library: { select: { name: true } } },
      });
      res.json({
        ok: true,
        data: {
          logs: list.map((l) => ({
            id: l.id,
            action: l.action,
            libraryName: l.library?.name ?? null,
            relPath: l.relPath,
            ok: l.ok,
            bytes: l.bytes,
            message: l.message,
            createdAt: l.createdAt.toISOString(),
          })),
        },
      });
    }),
  );

  return r;
}
