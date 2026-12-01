import path from 'node:path';
import { prisma } from '../../db.js';
import { badRequest, notFound } from '../../errors.js';
import { kindOf, hashBuffer, readFileOrNull, removeFile, safeResolve, titleOf, writeAtomic } from './storage.js';

/**
 * 库 / 文档领域服务。
 * 所有入口第一个参数都是 userId：**归属校验写在这一层**，控制器不判断权限。
 * 越权一律按「不存在」处理（404），不返回 403——403 会告诉攻击者「这个 id 是存在的」。
 */

export interface LibraryDto {
  id: string;
  name: string;
  rootLabel: string;
  version: number;
  docCount: number;
  updatedAt: string;
}

export interface DocumentDto {
  relPath: string;
  title: string;
  docKind: string;
  contentHash: string;
  size: number;
  mtimeMs: number;
  version: number;
  updatedAt: string;
  deletedAt: string | null;
}

type DocRow = {
  relPath: string;
  title: string;
  docKind: string;
  contentHash: string;
  size: number;
  mtimeMs: bigint;
  version: number;
  updatedAt: Date;
  deletedAt: Date | null;
};

const toDocDto = (d: DocRow): DocumentDto => ({
  relPath: d.relPath,
  title: d.title,
  docKind: d.docKind,
  contentHash: d.contentHash,
  size: d.size,
  // Prisma BigInt 不能直接进 JSON → 转 Number（毫秒时间戳在安全整数范围内）
  mtimeMs: Number(d.mtimeMs),
  version: d.version,
  updatedAt: d.updatedAt.toISOString(),
  deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
});

export async function listLibraries(userId: string): Promise<LibraryDto[]> {
  const rows = await prisma.library.findMany({
    where: { ownerId: userId },
    orderBy: { updatedAt: 'desc' },
    include: { _count: { select: { documents: { where: { deletedAt: null } } } } },
  });
  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    rootLabel: l.rootLabel,
    version: l.version,
    docCount: l._count.documents,
    updatedAt: l.updatedAt.toISOString(),
  }));
}

export async function createLibrary(userId: string, name: string): Promise<LibraryDto> {
  const exists = await prisma.library.findFirst({ where: { ownerId: userId, name } });
  if (exists) throw badRequest('已经有同名的库了');
  const l = await prisma.library.create({ data: { ownerId: userId, name } });
  return { id: l.id, name: l.name, rootLabel: l.rootLabel, version: l.version, docCount: 0, updatedAt: l.updatedAt.toISOString() };
}

export async function requireLibrary(userId: string, libraryId: string) {
  const lib = await prisma.library.findUnique({ where: { id: libraryId } });
  if (!lib || lib.ownerId !== userId) throw notFound('库不存在');
  return lib;
}

/** 全量 / 增量清单：since 传库版本号，返回 version > since 的文档（含墓碑 deletedAt） */
export async function listDocuments(userId: string, libraryId: string, since?: number) {
  const lib = await requireLibrary(userId, libraryId);
  const docs = await prisma.document.findMany({
    where: { libraryId, ...(since && since > 0 ? { version: { gt: since } } : {}) },
    orderBy: { relPath: 'asc' },
  });
  return {
    library: { id: lib.id, name: lib.name, version: lib.version },
    serverVersion: lib.version,
    incremental: Boolean(since && since > 0),
    documents: docs.map(toDocDto),
  };
}

export interface UploadResult {
  unchanged: boolean;
  version: number;
  doc: DocumentDto;
}

/**
 * 上传（幂等）：内容 hash 与现存一致 → 不落盘、不升版本，直接返回 unchanged。
 * 这是同步器「断网重试不丢不重」的基础：同一份内容重推多少次都只算一次。
 */
export async function upsertDocument(
  opts: { storageDir: string; userId: string; libraryId: string; relPath: string; buf: Buffer; mtimeMs?: number; ip?: string },
): Promise<UploadResult> {
  const { storageDir, userId, libraryId, relPath, buf } = opts;
  const kind = kindOf(relPath);
  if (!kind) throw badRequest('不支持的文件类型（只收 md / markdown / txt / json / png / jpg / jpeg / webp / gif）');

  const lib = await requireLibrary(userId, libraryId);
  const hash = hashBuffer(buf);
  const existing = await prisma.document.findUnique({ where: { libraryId_relPath: { libraryId, relPath } } });

  if (existing && existing.deletedAt === null && existing.contentHash === hash && existing.size === buf.length) {
    await prisma.syncLog.create({
      data: { userId, libraryId, action: 'upload', relPath, ok: true, bytes: buf.length, message: '内容未变，跳过', ip: opts.ip ?? null },
    });
    return { unchanged: true, version: existing.version, doc: toDocDto(existing) };
  }

  const abs = safeResolve(storageDir, libraryId, relPath);
  await writeAtomic(abs, buf); // 先落盘再写索引：索引失败最多留个孤儿文件（可被重推覆盖），不会出现「索引说有、盘上没有」

  const nextVersion = lib.version + 1;
  const mtime = BigInt(opts.mtimeMs && Number.isFinite(opts.mtimeMs) ? Math.trunc(opts.mtimeMs) : Date.now());

  const doc = await prisma.$transaction(async (tx) => {
    const updated = await tx.document.upsert({
      where: { libraryId_relPath: { libraryId, relPath } },
      create: {
        libraryId,
        relPath,
        title: titleOf(relPath),
        docKind: kind,
        contentHash: hash,
        size: buf.length,
        mtimeMs: mtime,
        storageKey: `${libraryId}/${relPath}`,
        version: nextVersion,
      },
      update: {
        title: titleOf(relPath),
        docKind: kind,
        contentHash: hash,
        size: buf.length,
        mtimeMs: mtime,
        storageKey: `${libraryId}/${relPath}`,
        version: nextVersion,
        deletedAt: null,
      },
    });
    await tx.library.update({ where: { id: libraryId }, data: { version: nextVersion } });
    await tx.syncLog.create({
      data: { userId, libraryId, action: 'upload', relPath, ok: true, bytes: buf.length, ip: opts.ip ?? null },
    });
    return updated;
  });

  return { unchanged: false, version: nextVersion, doc: toDocDto(doc) };
}

/** 软删：索引打墓碑 + 升版本（客户端按增量能收到「这篇没了」），磁盘文件改名到 .trash 保留可恢复 */
export async function deleteDocument(opts: {
  storageDir: string;
  userId: string;
  libraryId: string;
  relPath: string;
  ip?: string;
}): Promise<{ version: number; alreadyDeleted: boolean }> {
  const { storageDir, userId, libraryId, relPath } = opts;
  const lib = await requireLibrary(userId, libraryId);
  const existing = await prisma.document.findUnique({ where: { libraryId_relPath: { libraryId, relPath } } });
  if (!existing || existing.deletedAt) return { version: lib.version, alreadyDeleted: true };

  const nextVersion = lib.version + 1;
  await prisma.$transaction(async (tx) => {
    await tx.document.update({ where: { id: existing.id }, data: { deletedAt: new Date(), version: nextVersion } });
    await tx.library.update({ where: { id: libraryId }, data: { version: nextVersion } });
    await tx.syncLog.create({ data: { userId, libraryId, action: 'delete', relPath, ok: true, ip: opts.ip ?? null } });
  });

  // 物理文件移入 .trash/<libraryId>/...，不直接删——用户误删还有救
  //   注：这里不走 safeResolve（库标识正则不接受 .trash 这种点开头目录），单独算并做同款越界断言
  try {
    const abs = safeResolve(storageDir, libraryId, relPath);
    const trashRoot = path.resolve(storageDir, '.trash');
    const trashAbs = path.resolve(trashRoot, libraryId, `${Date.now()}-${relPath.split('/').join(path.sep)}`);
    const relFromTrash = path.relative(trashRoot, trashAbs);
    if (relFromTrash.startsWith('..') || path.isAbsolute(relFromTrash)) throw new Error('trash path escape');
    const content = await readFileOrNull(abs);
    if (content) await writeAtomic(trashAbs, content);
    await removeFile(abs);
  } catch {
    /* 文件已不在盘上属正常（索引在、物理文件被手工删过），不影响软删结果 */
  }

  return { version: nextVersion, alreadyDeleted: false };
}

/** 读原样文件：先查索引（归属 + 未删除），再读盘 */
export async function readDocument(opts: {
  storageDir: string;
  userId: string;
  libraryId: string;
  relPath: string;
  ip?: string;
}): Promise<{ buf: Buffer; doc: DocumentDto }> {
  const { storageDir, userId, libraryId, relPath } = opts;
  await requireLibrary(userId, libraryId);
  const doc = await prisma.document.findUnique({ where: { libraryId_relPath: { libraryId, relPath } } });
  if (!doc || doc.deletedAt) throw notFound('文档不存在');
  const abs = safeResolve(storageDir, libraryId, relPath);
  const buf = await readFileOrNull(abs);
  if (!buf) throw notFound('文件内容缺失（索引存在但磁盘上没有，请重新同步）');
  await prisma.syncLog.create({ data: { userId, libraryId, action: 'download', relPath, ok: true, bytes: buf.length, ip: opts.ip ?? null } });
  return { buf, doc: toDocDto(doc) };
}

export async function logList(userId: string, libraryId: string, ip?: string): Promise<void> {
  await prisma.syncLog.create({ data: { userId, libraryId, action: 'list', ok: true, ip: ip ?? null } });
}
