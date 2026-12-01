import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import { ah } from '../../http.js';
import { rateLimit } from '../../rateLimit.js';
import { body, zEmail, zPassword } from '../../validate.js';
import { requireAuth, uid } from '../../middleware/auth.js';
import * as auth from './service.js';
import type { SessionMeta } from './service.js';

export const REFRESH_COOKIE = 'glean_rt';

/** refresh cookie 只在 auth 路径下发送，缩小暴露面 */
const cookiePath = '/api/v1/auth';

export function setRefreshCookie(res: Response, cfg: AppConfig, plain: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, plain, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cfg.cookieSecure,
    path: cookiePath,
    expires: expiresAt,
  });
}

export function clearRefreshCookie(res: Response, cfg: AppConfig): void {
  res.clearCookie(REFRESH_COOKIE, { httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, path: cookiePath });
}

function metaOf(req: { ip?: string; get: (k: string) => string | undefined }, platform?: 'web' | 'pc' | 'android', deviceName?: string): SessionMeta {
  const ua = req.get('user-agent');
  return {
    ip: req.ip,
    ...(ua ? { userAgent: ua } : {}),
    ...(platform ? { platform } : {}),
    ...(deviceName ? { deviceName } : {}),
  };
}

const registerSchema = z.object({
  email: zEmail,
  password: zPassword,
  displayName: z.string().trim().max(40).optional().default(''),
  invite: z.string().max(200).optional(),
  platform: z.enum(['web', 'pc', 'android']).optional(),
  deviceName: z.string().trim().max(60).optional(),
});

const loginSchema = z.object({
  email: zEmail,
  password: z.string().min(1).max(200),
  platform: z.enum(['web', 'pc', 'android']).optional(),
  deviceName: z.string().trim().max(60).optional(),
});

const changePwSchema = z.object({
  oldPassword: z.string().min(1).max(200),
  newPassword: zPassword,
});

export function authRoutes(cfg: AppConfig): Router {
  const r = Router();

  // 登录/注册限流：同一 IP 15 分钟内最多 20 次（防撞库）
  const loginLimit = rateLimit({ name: 'auth', max: 20, windowMs: 15 * 60 * 1000 });

  r.post(
    '/register',
    loginLimit,
    ah(async (req, res) => {
      const input = body(registerSchema, req);
      const s = await auth.register(cfg, input, metaOf(req, input.platform, input.deviceName));
      setRefreshCookie(res, cfg, s.refreshPlain, s.refreshExpiresAt);
      res.status(201).json({
        ok: true,
        data: {
          accessToken: s.accessToken,
          expiresIn: s.expiresIn,
          user: s.user,
          deviceId: s.deviceId,
        },
      });
    }),
  );

  r.post(
    '/login',
    loginLimit,
    ah(async (req, res) => {
      const input = body(loginSchema, req);
      const s = await auth.login(cfg, input, metaOf(req, input.platform, input.deviceName));
      setRefreshCookie(res, cfg, s.refreshPlain, s.refreshExpiresAt);
      res.json({
        ok: true,
        data: { accessToken: s.accessToken, expiresIn: s.expiresIn, user: s.user, deviceId: s.deviceId },
      });
    }),
  );

  // 刷新：优先用 httpOnly cookie；非浏览器客户端（PC/Android）可把 refresh 放 body
  r.post(
    '/refresh',
    ah(async (req, res) => {
      const fromCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
      const fromBody = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
      const s = await auth.refreshSession(cfg, fromCookie ?? fromBody, metaOf(req));
      setRefreshCookie(res, cfg, s.refreshPlain, s.refreshExpiresAt);
      res.json({ ok: true, data: { accessToken: s.accessToken, expiresIn: s.expiresIn, user: s.user, deviceId: s.deviceId } });
    }),
  );

  r.post(
    '/logout',
    ah(async (req, res) => {
      const fromCookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
      const fromBody = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
      await auth.logout(fromCookie ?? fromBody);
      clearRefreshCookie(res, cfg);
      res.json({ ok: true, data: { loggedOut: true } });
    }),
  );

  r.get(
    '/me',
    requireAuth(cfg),
    ah(async (req, res) => {
      const user = await auth.getUser(uid(req));
      res.json({ ok: true, data: { user } });
    }),
  );

  r.post(
    '/password',
    requireAuth(cfg),
    ah(async (req, res) => {
      const input = body(changePwSchema, req);
      const revoked = await auth.changePassword(uid(req), input.oldPassword, input.newPassword);
      clearRefreshCookie(res, cfg);
      res.json({ ok: true, data: { changed: true, revokedSessions: revoked, reloginRequired: true } });
    }),
  );

  return r;
}
