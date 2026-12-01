import express, { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config.js';
import { ah } from '../../http.js';
import { rateLimit } from '../../rateLimit.js';
import { body, query, zCuid, zRelPath } from '../../validate.js';
import { requireAuth, uid } from '../../middleware/auth.js';
import * as docs from './service.js';
import { kindOf } from './storage.js';

const createLibSchema = z.object({ name: z.string().trim().min(1, '库名不能为空').max(40, '库名最多 40 字') });
const listQuery = z.object({ since: z.coerce.number().int().min(0).optional() });
const pathQuery = z.object({ path: zRelPath });

const MIME: Record<string, string> = {
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function documentRoutes(cfg: AppConfig): Router {
  const r = Router();
  r.use(requireAuth(cfg));

  // 上传限流：同一 IP 每分钟最多 240 个文件（同步器批量推时够用，防灌盘）
  const uploadLimit = rateLimit({ name: 'upload', max: 240, windowMs: 60 * 1000 });

  r.get(
    '/',
    ah(async (req, res) => {
      res.json({ ok: true, data: { libraries: await docs.listLibraries(uid(req)) } });
    }),
  );

  r.post(
    '/',
    ah(async (req, res) => {
      const input = body(createLibSchema, req);
      const lib = await docs.createLibrary(uid(req), input.name);
      res.status(201).json({ ok: true, data: { library: lib } });
    }),
  );

  r.get(
    '/:libraryId/documents',
    ah(async (req, res) => {
      const { libraryId } = req.params as { libraryId: string };
      const q = query(listQuery, req);
      const out = await docs.listDocuments(uid(req), zCuid.parse(libraryId), q.since);
      await docs.logList(uid(req), libraryId, req.ip).catch(() => undefined);
      res.json({ ok: true, data: out });
    }),
  );

  // 上传：raw body（原样字节），path 走 query（含 / 的相对路径不适合放路径段）
  r.put(
    '/:libraryId/documents',
    uploadLimit,
    express.raw({ type: () => true, limit: cfg.maxUploadBytes }),
    ah(async (req, res) => {
      const { libraryId } = req.params as { libraryId: string };
      const { path: relPath } = query(pathQuery, req);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ ok: false, error: { code: 'BAD_REQUEST', message: '请求体为空（请以原始字节上传文件内容）', requestId: req.requestId } });
        return;
      }
      const headerHash = req.get('x-content-hash');
      const rawMtime = Number(req.get('x-file-mtime'));
      const out = await docs.upsertDocument({
        storageDir: cfg.storageDir,
        userId: uid(req),
        libraryId: zCuid.parse(libraryId),
        relPath,
        buf: req.body,
        ...(Number.isFinite(rawMtime) && rawMtime > 0 ? { mtimeMs: rawMtime } : {}),
        ...(req.ip ? { ip: req.ip } : {}),
      });
      res.status(out.unchanged ? 200 : 201).json({
        ok: true,
        data: { unchanged: out.unchanged, version: out.version, document: out.doc, ...(headerHash ? { clientHash: headerHash } : {}) },
      });
    }),
  );

  // 下载 / 预览：返回原样字节（文本类带 charset，后台页可直接显示）
  r.get(
    '/:libraryId/documents/content',
    ah(async (req, res) => {
      const { libraryId } = req.params as { libraryId: string };
      const { path: relPath } = query(pathQuery, req);
      const { buf, doc } = await docs.readDocument({
        storageDir: cfg.storageDir,
        userId: uid(req),
        libraryId: zCuid.parse(libraryId),
        relPath,
        ...(req.ip ? { ip: req.ip } : {}),
      });
      const kind = kindOf(relPath);
      res.setHeader('Content-Type', MIME[`.${(relPath.split('.').pop() ?? '').toLowerCase()}`] ?? 'application/octet-stream');
      res.setHeader('X-Content-Hash', doc.contentHash);
      res.setHeader('X-Doc-Version', String(doc.version));
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
      void kind;
    }),
  );

  r.delete(
    '/:libraryId/documents',
    ah(async (req, res) => {
      const { libraryId } = req.params as { libraryId: string };
      const { path: relPath } = query(pathQuery, req);
      const out = await docs.deleteDocument({
        storageDir: cfg.storageDir,
        userId: uid(req),
        libraryId: zCuid.parse(libraryId),
        relPath,
        ...(req.ip ? { ip: req.ip } : {}),
      });
      res.json({ ok: true, data: out });
    }),
  );

  return r;
}
