/**
 * 集中配置：全部来自环境变量，**启动时一次性校验并快速失败**。
 * 任何缺失/非法都直接抛错退出，绝不允许「带病启动后某个接口 500」。
 */
import path from 'node:path';

export type Env = 'development' | 'production' | 'test';

export interface AppConfig {
  env: Env;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  accessTokenTtlSec: number;
  refreshTokenTtlDays: number;
  corsOrigins: string[];
  storageDir: string;
  maxUploadBytes: number;
  allowRegister: boolean;
  registerInvite: string | null;
  trustProxy: boolean;
  cookieSecure: boolean;
  publicDir: string;
}

function req(name: string): string {
  const v = process.env[name];
  if (v === undefined || v.trim() === '') {
    throw new Error(`[config] 缺少必需环境变量 ${name}（参考 server/.env.example）`);
  }
  return v.trim();
}

function int(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`[config] ${name} 必须是 ${min}..${max} 的整数，当前=${raw}`);
  }
  return n;
}

function bool(name: string, def: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const s = raw.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  throw new Error(`[config] ${name} 只接受 true/false，当前=${raw}`);
}

export function loadConfig(): AppConfig {
  const env = (process.env.NODE_ENV ?? 'development').trim() as Env;
  if (!['development', 'production', 'test'].includes(env)) {
    throw new Error(`[config] NODE_ENV 只接受 development/production/test，当前=${env}`);
  }

  const jwtSecret = req('JWT_SECRET');
  // HS256 的密钥短于 32 字节等于把签名强度交出去，直接拒绝启动
  if (jwtSecret.length < 32) {
    throw new Error('[config] JWT_SECRET 至少 32 个字符（请用 openssl rand -hex 32 生成）');
  }

  const rawOrigins = (process.env.CORS_ORIGINS ?? '').trim();
  const corsOrigins = rawOrigins
    ? rawOrigins.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  for (const o of corsOrigins) {
    if (!/^https?:\/\/[^\s/]+(:\d+)?$/.test(o)) {
      throw new Error(`[config] CORS_ORIGINS 里的来源不合法：${o}（要形如 https://glean.example.com）`);
    }
  }
  if (env === 'production' && corsOrigins.includes('*')) {
    throw new Error('[config] 生产环境禁止 CORS 通配符 *（显式列出前端来源）');
  }

  const storageDir = path.resolve(req('STORAGE_DIR'));

  return {
    env,
    port: int('PORT', 8090, 1, 65535),
    databaseUrl: req('DATABASE_URL'),
    jwtSecret,
    accessTokenTtlSec: int('ACCESS_TOKEN_TTL_SEC', 900, 60, 24 * 3600),
    refreshTokenTtlDays: int('REFRESH_TOKEN_TTL_DAYS', 30, 1, 365),
    corsOrigins,
    storageDir,
    maxUploadBytes: int('MAX_UPLOAD_BYTES', 20 * 1024 * 1024, 1024, 512 * 1024 * 1024),
    allowRegister: bool('ALLOW_REGISTER', true),
    registerInvite: (process.env.REGISTER_INVITE ?? '').trim() || null,
    trustProxy: bool('TRUST_PROXY', false),
    cookieSecure: bool('COOKIE_SECURE', env === 'production'),
    // 后台页目录：默认 server/web（用 cwd 解析，编译到 dist 后路径不变；不依赖 import.meta 的路径清洗）
    publicDir: path.resolve(process.env.WEB_DIR ?? path.join(process.cwd(), 'web')),
  };
}
