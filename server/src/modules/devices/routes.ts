import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import { prisma } from '../../db.js';
import { notFound } from '../../errors.js';
import { ah } from '../../http.js';
import { requireAuth, uid } from '../../middleware/auth.js';
import { zCuid } from '../../validate.js';
import { DEVICE_TOKEN_PREFIX, newOpaqueToken } from '../auth/tokens.js';

/**
 * 设备管理：列出登录过的设备、吊销（连带其 refresh 会话一起失效）、签发设备令牌（给移动端）。
 * 设备令牌明文只返回一次，库里只有 hash。
 */
export function deviceRoutes(cfg: AppConfig): Router {
  const r = Router();
  r.use(requireAuth(cfg));

  r.get(
    '/',
    ah(async (req, res) => {
      const list = await prisma.device.findMany({ where: { userId: uid(req) }, orderBy: { createdAt: 'desc' } });
      res.json({
        ok: true,
        data: {
          devices: list.map((d) => ({
            id: d.id,
            name: d.name,
            platform: d.platform,
            lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
            createdAt: d.createdAt.toISOString(),
            revokedAt: d.revokedAt ? d.revokedAt.toISOString() : null,
            hasToken: Boolean(d.tokenHash),
          })),
        },
      });
    }),
  );

  r.post(
    '/:id/revoke',
    ah(async (req, res) => {
      const { id } = req.params as { id: string };
      const device = await prisma.device.findUnique({ where: { id: zCuid.parse(id) } });
      if (!device || device.userId !== uid(req)) throw notFound('设备不存在');

      const now = new Date();
      const [dev] = await prisma.$transaction([
        prisma.device.update({ where: { id: device.id }, data: { revokedAt: now, tokenHash: null } }),
        // 吊销设备 = 它签出的会话全部作废（否则「踢设备」只是踢个名头）
        prisma.refreshToken.updateMany({ where: { deviceId: device.id, revokedAt: null }, data: { revokedAt: now } }),
        prisma.syncLog.create({ data: { userId: uid(req), action: 'device_revoke', ok: true, message: device.name } }),
      ]);
      res.json({ ok: true, data: { device: { id: dev.id, revokedAt: now.toISOString() } } });
    }),
  );

  // 签发设备令牌：移动端拿它当 Bearer，不用存账号密码，也能被单独吊销
  r.post(
    '/:id/token',
    ah(async (req, res) => {
      const { id } = req.params as { id: string };
      const device = await prisma.device.findUnique({ where: { id: zCuid.parse(id) } });
      if (!device || device.userId !== uid(req)) throw notFound('设备不存在');
      if (device.revokedAt) throw notFound('设备已吊销');

      const t = newOpaqueToken(DEVICE_TOKEN_PREFIX);
      await prisma.device.update({ where: { id: device.id }, data: { tokenHash: t.hash, lastSeenAt: new Date() } });
      res.status(201).json({
        ok: true,
        data: { token: t.plain, deviceId: device.id, note: '令牌只显示这一次，请立刻填到客户端；遗失就重新签发' },
      });
    }),
  );

  return r;
}
