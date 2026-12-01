import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * 密码哈希：Node 内置 scrypt（**零 native 依赖**，避开 bcrypt/argon2 的编译坑）。
 * 存储格式：scrypt$N$r$p$saltBase64$hashBase64 —— 参数随哈希一起存，将来调参可平滑升级。
 * 口令先做 NFKC 归一：同一个中文/emoji 口令在不同输入法下字节不同，不归一会「明明输对了却登不上」。
 */
const N = 16384;
const R = 8;
const P = 1;
const KEY_LEN = 64;
const MAXMEM = 64 * 1024 * 1024;

export function hashPassword(plain: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(plain.normalize('NFKC'), salt, KEY_LEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // 上限护栏：防止库里的参数被人改成 2^30 把进程拖死（DoS）
  if (n > 1 << 20 || r > 32 || p > 16) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4] as string, 'base64');
    expected = Buffer.from(parts[5] as string, 'base64');
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;

  let actual: Buffer;
  try {
    actual = scryptSync(plain.normalize('NFKC'), salt, expected.length, { N: n, r, p, maxmem: MAXMEM });
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * 恒定成本占位校验：账号不存在时也跑一遍同样开销的 scrypt，
 * 避免「用户不存在响应更快」这种时间侧信道（枚举账号）。
 */
const DUMMY = hashPassword('dummy-password-for-timing-equalization-0');
export function burnPasswordTime(plain: string): void {
  verifyPassword(plain, DUMMY);
}
