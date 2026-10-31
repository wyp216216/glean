'use strict';
// links/index.js —— v3.6 R1：反向链接（双链补全：[[wiki]] 从「只出不进」到「出 + 进」）
//
// 竞品对标（Obsidian 反链面板是知识库场景一票否决项）：拾穗前向链已全量铺（输入补全 REQ-2214 /
//   写作台扫本章双链），但「谁引用了我」一直缺失。本模块扫库内全部 md，解析前向链并反解
//   「目标文档 → 引用者列表」，供大纲浮层 #toc-panel 底部的反链区段消费。
//
// 挂载方式与 history/sync 同口径：main.js 只 `require('./links/index').register(ipcMain, linksCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 36 不变**（1 条通道全在本模块内 register）。
//
// 1 条通道：
//   links:backlinks  { libraryId, rel }  → { items: [{ from, fromName, snippet, line }] }
//
// 硬性守卫（会被 _check_v36_backlinks.js 逐条断言）：
//   · 目标解析规则（与既有 wikilink 打开语义对齐）：rel 精确 → 文件名精确（唯一才认）→ 后缀路径
//     唯一匹配；歧义目标一律不认（避免反链噪音）。
//   · 自引用不计（文档链自己不算反链）。
//   · 同一引用者只记首次提及（去重，同一篇引用多次只出一条）。
//   · 单目标引用者上限 200（兜底防打爆 IPC）。
//   · mtime 缓存：按库缓存「路径 → { mtimeMs, raw }」，未变不重读（与 R2 搜索索引同一策略）；
//     单文件 > LINK_CACHE_FILE_MAX(2MB) 不进缓存（与版本快照同阈值，退化为实时读取）。
//   · 模块零 `require('electron')`（与 history 同口径，可无头 require）。

const fs = require('fs');
const path = require('path');

const LINK_TARGET_RE = /\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]/g;
const LINK_CACHE_FILE_MAX = 2 * 1024 * 1024;
const MAX_BACKLINKS_PER_TARGET = 200;

// 库内 md 清单扫描（模块内自含，不依赖 main.js 的 scanTree/flatten —— history 同口径）
function scanMd(root) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue; // 隐藏目录/文件不进反链（.git 等）
      const abs = path.join(dir, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(abs, r);
      else if (/\.md$/i.test(e.name)) out.push({ rel: r, abs, title: e.name.replace(/\.md$/i, '') });
    }
  };
  walk(root, '');
  return out;
}

function resolveLinkTarget(target, rels) {
  const t = String(target || '').trim().replace(/^\.?\//, '');
  if (!t) return null;
  const withMd = /\.md$/i.test(t) ? t : t + '.md';
  if (rels.indexOf(withMd) >= 0) return withMd;
  const base = withMd.split('/').pop();
  const byBase = rels.filter((r) => r.split('/').pop() === base);
  if (byBase.length === 1) return byBase[0];
  const bySuffix = rels.filter((r) => r.endsWith(withMd));
  return bySuffix.length === 1 ? bySuffix[0] : null;
}

// 模块级 mtime 缓存：libId → Map(absPath → { mtimeMs, raw })
const LINK_CACHE = new Map();

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('links:backlinks', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    const rel = String((args && args.rel) || '');
    if (!lib || !rel || !fs.existsSync(lib.path)) return { items: [] };
    const cache = (() => {
      let m = LINK_CACHE.get(lib.id);
      if (!m) { m = new Map(); LINK_CACHE.set(lib.id, m); }
      return m;
    })();
    const files = scanMd(lib.path);
    const rels = files.map((f) => f.rel);
    // 先 stat 全清单做缓存增删（消失的文件出索引）
    const seen = new Set();
    for (const f of files) {
      seen.add(f.abs);
      try {
        const st = fs.statSync(f.abs);
        const hit = cache.get(f.abs);
        if (!(hit && hit.mtimeMs === st.mtimeMs)) cache.set(f.abs, { mtimeMs: st.mtimeMs, raw: null });
      } catch { cache.delete(f.abs); }
    }
    for (const k of Array.from(cache.keys())) if (!seen.has(k)) cache.delete(k);
    // 全库前向链反解：把每个 [[目标]] 归到被引用文档的 rel 上
    const inbound = new Map(); // 目标 rel → [{ from, fromName, snippet, line }]
    for (const f of files) {
      let raw = '';
      try {
        const st = fs.statSync(f.abs);
        const hit = cache.get(f.abs);
        if (hit && hit.raw != null) raw = hit.raw;
        else {
          try { raw = fs.readFileSync(f.abs, 'utf-8'); } catch { continue; }
          if (st.size <= LINK_CACHE_FILE_MAX) cache.set(f.abs, { mtimeMs: st.mtimeMs, raw });
        }
      } catch { continue; }
      if (!raw) continue;
      let m;
      LINK_TARGET_RE.lastIndex = 0;
      while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
        const target = resolveLinkTarget(m[1], rels);
        if (!target || target === f.rel) continue; // 自引用不计
        if (!inbound.has(target)) inbound.set(target, []);
        const list = inbound.get(target);
        if (list.length >= MAX_BACKLINKS_PER_TARGET) continue; // 单目标引用者兜底
        if (list.some((it) => it.from === f.rel)) continue; // 同一引用者只记首次提及（去重）
        const CTX = 30;
        const s = Math.max(0, m.index - CTX);
        list.push({
          from: f.rel,
          fromName: f.title,
          snippet: raw.slice(s, m.index) + m[0] + raw.slice(m.index + m[0].length, m.index + m[0].length + CTX),
          line: raw.slice(0, m.index).split('\n').length,
        });
      }
    }
    return { items: inbound.get(rel) || [] };
  });

  diag('links 模块已挂载（1 通道：links:backlinks）');
  return { channels: ['links:backlinks'] };
}

module.exports = { register };
