import type { RequestHandler } from 'express';
import type { AppConfig } from '../config.js';
import { prisma } from '../db.js';
import { unauthorized } from '../errors.js';
import { ah } from '../http.js';
import { isDeviceToken, sha256, verifyAccessToken } from '../modules/auth/tokens.js';

/**
 * 鉴权中间件：两种凭证都收
 *  · Bearer <JWT>       —— 网页后台 / PC 客户端（短时效，前端只放内存）
 *  · Bearer dt_<随机>    —— 移动端设备令牌（只存 hash，按设备吊销）
 *
 * 每次请求都回查用户状态（停用即时生效），不做「令牌有效就放行」的偷懒实现。
 */
export function requireAuth(cfg: AppConfig): RequestHandler {
  return ah(async (req, _res, next) => {
    const header = req.get('authorization') ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!m || !m[1]) throw unauthorized('缺少访问令牌');
    const token = m[1].trim();

    if (isDeviceToken(token)) {
      const device = await prisma.device.findFirst({
        where: { tokenHash: sha256(token) },
        include: { user: true },
      });
      if (!device || device.revokedAt) throw unauthorized('设备已被吊销，请重新授权');
      if (device.user.status !== 'active') throw unauthorized('账号已被停用');
      // lastSeenAt 只做粗粒度更新（5 分钟一次），避免每个请求一次写盘
      const stale = !device.lastSeenAt || Date.now() - device.lastSeenAt.getTime() > 5 * 60 * 1000;
      if (stale) await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });

      req.deviceId = device.id;
      req.user = { id: device.user.id, email: device.user.email, role: device.user.role, status: device.user.status };
      return next();
    }

    const claims = verifyAccessToken(token, cfg);
    // 设备归属断言：设备被吊销 → 它签出的 access token 立刻作废（不等 15 分钟自然过期）。
    // 一次查询同时拿到 user，避免多打一次库。
    const device = await prisma.device.findUnique({ where: { id: claims.did }, include: { user: true } });
    if (!device || device.revokedAt) throw unauthorized('设备已被吊销，请重新登录');
    if (device.userId !== claims.sub) throw unauthorized('令牌与设备不匹配');
    if (device.user.status !== 'active') throw unauthorized('账号已被停用');

    req.user = { id: device.user.id, email: device.user.email, role: device.user.role, status: device.user.status };
    req.deviceId = device.id;
    next();
  });
}

/** 取当前用户 id（中间件已保证存在，这里只做类型收窄） */
export function uid(req: { user?: { id: string } }): string {
  if (!req.user) throw unauthorized();
  return req.user.id;
}
