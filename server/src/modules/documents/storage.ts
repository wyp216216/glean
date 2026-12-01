import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { badRequest } from '../../errors.js';

/**
 * 原样文件存储（本地磁盘）。
 * 红线：
 *  · 云端**只存原样文件**，不做私有格式——随时可整目录打包回本地，用户自有 Git 不受影响。
 *  · 路径**必须**经 safeResolve 归一后仍在库根之内（防 ../ 穿越与绝对路径注入）。
 *  · 后缀白名单：只收 md / txt / json / 常见图片；其它一律 415。
 */

export type DocKind = 'md' | 'txt' | 'json' | 'binary';

const EXT_KIND: Record<string, DocKind> = {
  '.md': 'md',
  '.markdown': 'md',
  '.txt': 'txt',
  '.json': 'json',
  '.png': 'binary',
  '.jpg': 'binary',
  '.jpeg': 'binary',
  '.webp': 'binary',
  '.gif': 'binary',
};

export const ALLOWED_EXTS = Object.keys(EXT_KIND);

export function kindOf(relPath: string): DocKind | null {
  const ext = path.extname(relPath).toLowerCase();
  return EXT_KIND[ext] ?? null;
}

export function titleOf(relPath: string): string {
  const base = relPath.split('/').pop() ?? relPath;
  return base.replace(/\.[^.]+$/, '');
}

/**
 * 把 (libraryId, relPath) 收敛成一个绝对路径，并断言它没跑出库根。
 * 任一环节不合法 → 400（不把内部路径回显给客户端）。
 */
export function safeResolve(storageDir: string, libraryId: string, relPath: string): string {
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(libraryId)) throw badRequest('库标识不合法');
  const root = path.resolve(storageDir, libraryId);
  const abs = path.resolve(root, relPath.split('/').join(path.sep));
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw badRequest('文件路径越界');
  return abs;
}

export function hashBuffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** 原子写：先写 .tmp 再 rename，避免半截文件被同步器读到 */
export async function writeAtomic(absPath: string, data: Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(absPath), { recursive: true });
  const tmp = absPath + '.tmp-' + process.pid;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, absPath);
}

export async function readFileOrNull(absPath: string): Promise<Buffer | null> {
  try {
    return await fsp.readFile(absPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function removeFile(absPath: string): Promise<void> {
  try {
    await fsp.unlink(absPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}
