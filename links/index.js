'use strict';
// links/index.js —— v3.6 R1：反向链接（双链补全：[[wiki]] 从「只出不进」到「出 + 进」）
//               —— v3.7 F1：全库图谱（G4：关系图从 novel 设定子树扩到全库文档）
//
// 竞品对标（Obsidian 反链面板是知识库场景一票否决项）：拾穗前向链已全量铺（输入补全 REQ-2214 /
//   写作台扫本章双链），但「谁引用了我」一直缺失。本模块扫库内全部 md，解析前向链并反解
//   「目标文档 → 引用者列表」，供大纲浮层 #toc-panel 底部的反链区段消费。
// v3.7 追加 links:graph：把同一套解析成果汇聚成「节点=文档 / 边=双链」的全库图数据，
//   供关系图面板「全库」视图消费（复用 mtime 缓存，二次打开零重扫）。
//
// 挂载方式与 history/sync 同口径：main.js 只 `require('./links/index').register(ipcMain, linksCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 36 不变**（2 条通道全在本模块内 register）。
//
// 2 条通道：
//   links:backlinks  { libraryId, rel }  → { items: [{ from, fromName, snippet, line }] }
//   links:graph      { libraryId }       → { nodes: [{ rel, name, degree, inDegree, outDegree }],
//                                            edges: [{ from, to }], truncated: boolean }
//
// 硬性守卫（会被 _check_v36_backlinks.js / _check_v39_graph.js 逐条断言）：
//   · 目标解析规则（与既有 wikilink 打开语义对齐）：rel 精确 → 文件名精确（唯一才认）→ 后缀路径
//     唯一匹配；歧义目标一律不认（避免反链噪音）。
//   · 自引用不计（文档链自己不算反链）。
//   · 同一引用者只记首次提及（去重，同一篇引用多次只出一条）。
//   · 单目标引用者上限 200（兜底防打爆 IPC）。
//   · mtime 缓存：按库缓存「路径 → { mtimeMs, raw }」，未变不重读（与 R2 搜索索引同一策略）；
//     单文件 > LINK_CACHE_FILE_MAX(2MB) 不进缓存（与版本快照同阈值，退化为实时读取）。
//   · 图谱：只收「有边」的文档（孤立文档不入图）；节点上限 GRAPH_NODE_MAX(300)，超出按度数
//     截断并返回 truncated=true（防渲染打爆）；同显示名碰撞时加序号后缀（echarts 以 name 为
//     唯一键，撞名会并点破图）；零 require('electron')（与 history 同口径，可无头 require）。

const fs = require('fs');
const path = require('path');

const LINK_TARGET_RE = /\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]/g;
const LINK_CACHE_FILE_MAX = 2 * 1024 * 1024;
const MAX_BACKLINKS_PER_TARGET = 200;
const GRAPH_NODE_MAX = 300;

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

// ---- v3.7 F1：缓存与读文件助手（两条通道共用，逻辑与原内联版逐行等价） ----

// 模块级 mtime 缓存：libId → Map(absPath → { mtimeMs, raw })
const LINK_CACHE = new Map();

function cacheOf(libId) {
  let m = LINK_CACHE.get(libId);
  if (!m) { m = new Map(); LINK_CACHE.set(libId, m); }
  return m;
}

// 先 stat 全清单做缓存增删（消失的文件出索引）
function ensureCache(files, cache) {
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
}

// 读单文件正文：命中缓存直接回；未命中实时读，≤2MB 才回填缓存
function rawOf(f, cache) {
  try {
    const st = fs.statSync(f.abs);
    const hit = cache.get(f.abs);
    if (hit && hit.raw != null) return hit.raw;
    let raw = '';
    try { raw = fs.readFileSync(f.abs, 'utf-8'); } catch { return ''; }
    if (st.size <= LINK_CACHE_FILE_MAX) cache.set(f.abs, { mtimeMs: st.mtimeMs, raw });
    return raw;
  } catch { return ''; }
}

function titleOfRel(rel) {
  return String(rel || '').split('/').pop().replace(/\.md$/i, '');
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('links:backlinks', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    const rel = String((args && args.rel) || '');
    if (!lib || !rel || !fs.existsSync(lib.path)) return { items: [] };
    const cache = cacheOf(lib.id);
    const files = scanMd(lib.path);
    const rels = files.map((f) => f.rel);
    ensureCache(files, cache);
    // 全库前向链反解：把每个 [[目标]] 归到被引用文档的 rel 上
    const inbound = new Map(); // 目标 rel → [{ from, fromName, snippet, line }]
    for (const f of files) {
      const raw = rawOf(f, cache);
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

  // v3.7 F1：全库图谱 —— 节点 = 有边的文档，边 = 解析成功的双链（与反链同一套解析/缓存）
  ipcMain.handle('links:graph', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    if (!lib || !fs.existsSync(lib.path)) return { nodes: [], edges: [], truncated: false };
    const cache = cacheOf(lib.id);
    const files = scanMd(lib.path);
    const rels = files.map((f) => f.rel);
    ensureCache(files, cache);
    const degree = new Map(); // rel → { in, out }
    const edgeSet = new Set(); // from\u0000to 去重（同一篇链同一目标多条只算一条边）
    for (const f of files) {
      const raw = rawOf(f, cache);
      if (!raw) continue;
      let m;
      LINK_TARGET_RE.lastIndex = 0;
      while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
        const target = resolveLinkTarget(m[1], rels);
        if (!target || target === f.rel) continue; // 自引用不计（与反链同口径）
        const key = f.rel + '\u0000' + target;
        if (edgeSet.has(key)) continue;
        edgeSet.add(key);
        if (!degree.has(f.rel)) degree.set(f.rel, { in: 0, out: 0 });
        if (!degree.has(target)) degree.set(target, { in: 0, out: 0 });
        degree.get(f.rel).out++;
        degree.get(target).in++;
      }
    }
    // 度数降序截断：只画联系最密的前 GRAPH_NODE_MAX 篇（孤立文档本就不入图）
    let nodes = Array.from(degree.entries()).map(([rel, d]) => ({
      rel,
      degree: d.in + d.out,
      inDegree: d.in,
      outDegree: d.out,
    }));
    nodes.sort((a, b) => b.degree - a.degree);
    let truncated = false;
    if (nodes.length > GRAPH_NODE_MAX) { truncated = true; nodes = nodes.slice(0, GRAPH_NODE_MAX); }
    // 显示名去碰撞（echarts graph 以 name 为唯一键）：撞名加「 · 2」「 · 3」序号
    const usedName = new Set();
    const relToName = new Map();
    for (const n of nodes) {
      let name = titleOfRel(n.rel);
      if (usedName.has(name)) {
        let i = 2;
        while (usedName.has(name + ' · ' + i)) i++;
        name = name + ' · ' + i;
      }
      usedName.add(name);
      relToName.set(n.rel, name);
      n.name = name;
    }
    const keep = relToName;
    const edges = [];
    for (const key of edgeSet) {
      const i = key.indexOf('\u0000');
      const from = key.slice(0, i);
      const to = key.slice(i + 1);
      if (keep.has(from) && keep.has(to)) edges.push({ from, to });
    }
    return { nodes, edges, truncated };
  });

  diag('links 模块已挂载（2 通道：links:backlinks / links:graph）');
  return { channels: ['links:backlinks', 'links:graph'] };
}

module.exports = { register };
