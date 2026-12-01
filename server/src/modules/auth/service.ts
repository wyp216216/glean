import { timingSafeEqual } from 'node:crypto';
import { prisma } from '../../db.js';
import type { AppConfig } from '../../config.js';
import { AppError, ErrorCode, badRequest, conflict, unauthorized } from '../../errors.js';
import { logger } from '../../logger.js';
import { burnPasswordTime, hashPassword, verifyPassword } from './password.js';
import { newOpaqueToken, sha256, signAccessToken } from './tokens.js';

export interface SessionMeta {
  ip?: string;
  userAgent?: string;
  platform?: 'web' | 'pc' | 'android';
  deviceName?: string;
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: string;
  status: string;
}

type UserRow = { id: string; email: string; displayName: string; role: string; status: string };

const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  role: u.role,
  status: u.status,
});

/** 会话出口：access 给前端放内存，refresh 明文交路由写 httpOnly cookie（库里只有 hash） */
export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
  refreshPlain: string;
  refreshExpiresAt: Date;
  deviceId: string;
}

function defaultDeviceName(platform: string, ua?: string): string {
  if (platform === 'android') return 'Android 手机';
  if (platform === 'pc') return 'PC 客户端';
  if (/Windows/i.test(ua ?? '')) return '网页后台 · Windows';
  if (/Macintosh/i.test(ua ?? '')) return '网页后台 · macOS';
  return '网页后台';
}

async function findOrCreateDevice(userId: string, meta: SessionMeta): Promise<string> {
  const platform = meta.platform ?? 'web';
  const name = (meta.deviceName ?? defaultDeviceName(platform, meta.userAgent)).slice(0, 60);

  const existing = await prisma.device.findFirst({
    where: { userId, platform, name, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (existing) {
    await prisma.device.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } });
    return existing.id;
  }
  const created = await prisma.device.create({ data: { userId, platform, name, lastSeenAt: new Date() } });
  return created.id;
}

async function issueSession(
  user: UserRow,
  cfg: AppConfig,
  meta: SessionMeta,
  forcedDeviceId?: string,
): Promise<IssuedSession> {
  const deviceId = forcedDeviceId ?? (await findOrCreateDevice(user.id, meta));
  const rt = newOpaqueToken('rt_');
  const expiresAt = new Date(Date.now() + cfg.refreshTokenTtlDays * 24 * 3600 * 1000);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: rt.hash,
      expiresAt,
      deviceId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
    },
  });

  return {
    accessToken: signAccessToken(user, cfg, deviceId),
    expiresIn: cfg.accessTokenTtlSec,
    user: toPublic(user),
    refreshPlain: rt.plain,
    refreshExpiresAt: expiresAt,
    deviceId,
  };
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(sha256(a));
  const bb = Buffer.from(sha256(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function register(
  cfg: AppConfig,
  input: { email: string; password: string; displayName: string; invite?: string },
  meta: SessionMeta,
): Promise<IssuedSession> {
  if (!cfg.allowRegister) throw new AppError(ErrorCode.FORBIDDEN, '本站未开放注册，请联系管理员开号');
  if (cfg.registerInvite && !safeEqual(input.invite ?? '', cfg.registerInvite)) {
    throw new AppError(ErrorCode.FORBIDDEN, '邀请码不正确');
  }

  const email = input.email.trim().toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) throw conflict('这个邮箱已经注册过了');

  const isFirst = (await prisma.user.count()) === 0;
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: hashPassword(input.password),
      displayName: input.displayName.trim().slice(0, 40) || email.split('@')[0] || '拾穗用户',
      role: isFirst ? 'admin' : 'member',
    },
  });

  // 首个用户顺手建一个默认库：空账号进去没库反而更困惑
  if (isFirst) {
    await prisma.library.create({ data: { ownerId: user.id, name: '我的拾穗', rootLabel: 'main' } });
  }

  await prisma.syncLog.create({
    data: { userId: user.id, action: 'register', ok: true, ip: meta.ip ?? null, message: isFirst ? '首个用户（admin）' : null },
  });
  logger.info('user_registered', { userId: user.id, role: user.role, first: isFirst });

  return issueSession(user, cfg, meta);
}

export async function login(
  cfg: AppConfig,
  input: { email: string; password: string },
  meta: SessionMeta,
): Promise<IssuedSession> {
  const email = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    // 恒定成本占位：账号不存在也跑一遍 scrypt，避免「不存在响应更快」被用来枚举
    burnPasswordTime(input.password);
    throw unauthorized('邮箱或密码不正确');
  }

  if (!verifyPassword(input.password, user.passwordHash)) {
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } } });
    await prisma.syncLog.create({
      data: { userId: user.id, action: 'login', ok: false, ip: meta.ip ?? null, message: '密码错误' },
    });
    throw unauthorized('邮箱或密码不正确');
  }

  if (user.status !== 'active') throw new AppError(ErrorCode.ACCOUNT_DISABLED, '账号已被停用，请联系管理员');

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date(), failedLogins: 0 } });
  await prisma.syncLog.create({ data: { userId: user.id, action: 'login', ok: true, ip: meta.ip ?? null } });

  return issueSession(user, cfg, meta);
}

export async function refreshSession(cfg: AppConfig, refreshPlain: string | undefined, meta: SessionMeta): Promise<IssuedSession> {
  if (!refreshPlain) throw unauthorized('缺少刷新令牌');
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshPlain) }, include: { user: true } });
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
    throw unauthorized('刷新令牌已失效，请重新登录');
  }
  if (row.user.status !== 'active') throw new AppError(ErrorCode.ACCOUNT_DISABLED, '账号已被停用');

  // 轮换：旧令牌立刻作废（重放已用过的 refresh 直接失败）
  await prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } });

  // 沿用原设备，避免每刷新一次就多出一台「设备」
  return issueSession(row.user, cfg, meta, row.deviceId ?? undefined);
}

export async function logout(refreshPlain: string | undefined): Promise<void> {
  if (!refreshPlain) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: sha256(refreshPlain), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllSessions(userId: string): Promise<number> {
  const r = await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  return r.count;
}

export async function getUser(id: string): Promise<PublicUser> {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw unauthorized('账号不存在');
  if (u.status !== 'active') throw new AppError(ErrorCode.ACCOUNT_DISABLED, '账号已被停用');
  return toPublic(u);
}

export async function changePassword(userId: string, oldPw: string, newPw: string): Promise<number> {
  const u = await prisma.user.findUnique({ where: { id: userId } });
  if (!u) throw unauthorized('账号不存在');
  if (!verifyPassword(oldPw, u.passwordHash)) throw badRequest('原密码不正确');
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: hashPassword(newPw) } });
  // 改密后其余会话全部失效（当前这台的 refresh 也会被吊销 → 前端收到 401 就回登录页，属预期）
  return revokeAllSessions(userId);
}
