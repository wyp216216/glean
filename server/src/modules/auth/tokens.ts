import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { AppConfig } from '../../config.js';
import { AppError, ErrorCode } from '../../errors.js';

/**
 * 令牌三件套：
 *  · access token：JWT HS256，短时效（默认 15 分钟），前端只放**内存**（禁 localStorage / URL）。
 *  · refresh token：不透明随机串，服务端只存 sha256，放 httpOnly cookie；刷新即轮换（旧的立刻吊销）。
 *  · device token：给移动端等不便走 cookie 的客户端，前缀 dt_，同样只存 hash、按设备吊销。
 */

const ISSUER = 'glean-cloud';
const AUDIENCE = 'glean-client';

export interface AccessClaims {
  sub: string;
  role: string;
  typ: 'access';
  /** 设备归属：吊销设备时，已签发的 access token 也要立刻失效（不等 15 分钟自然过期） */
  did: string;
}

export function signAccessToken(user: { id: string; role: string }, cfg: AppConfig, deviceId: string): string {
  return jwt.sign({ role: user.role, typ: 'access', did: deviceId }, cfg.jwtSecret, {
    subject: user.id,
    expiresIn: cfg.accessTokenTtlSec,
    algorithm: 'HS256',
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

export function verifyAccessToken(token: string, cfg: AppConfig): AccessClaims {
  try {
    const payload = jwt.verify(token, cfg.jwtSecret, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (typeof payload === 'string' || !payload.sub || payload.typ !== 'access') {
      throw new AppError(ErrorCode.UNAUTHORIZED, '令牌无效');
    }
    const did = (payload as jwt.JwtPayload).did;
    if (!did) throw new AppError(ErrorCode.UNAUTHORIZED, '令牌缺少设备归属，请重新登录');
    return {
      sub: String(payload.sub),
      role: String((payload as jwt.JwtPayload).role ?? 'member'),
      typ: 'access',
      did: String(did),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(ErrorCode.TOKEN_EXPIRED, '登录已过期，请刷新令牌');
    }
    throw new AppError(ErrorCode.UNAUTHORIZED, '令牌无效');
  }
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** 生成不透明令牌：明文只返回给调用方一次，库里只落 hash */
export function newOpaqueToken(prefix = ''): { plain: string; hash: string } {
  const raw = randomBytes(32).toString('base64url');
  const plain = prefix + raw;
  return { plain, hash: sha256(plain) };
}

export const DEVICE_TOKEN_PREFIX = 'dt_';

export function isDeviceToken(token: string): boolean {
  return token.startsWith(DEVICE_TOKEN_PREFIX);
}
