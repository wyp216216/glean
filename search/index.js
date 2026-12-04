'use strict';
/* ============================================================================
 * search/index.js —— v3.34.0「相关度检索」本地混合检索引擎（Electron 侧唯一实现）
 *
 * 背景（竞品窗口 2026-11-15）：Readwise Reader 上线 Better Search（beta，服务端检索
 *   替换本地检索，主打「更快 / 更准 / 排序稳定」）；Obsidian 1.15 强化模糊搜索
 *   （忽略音标、词首匹配优先、结果分级）。检索质量已是阅读类产品的正面战场。
 *   拾穗现状：excerpts:search = 字面量/正则子串扫描，结果按目录树顺序返回 ——
 *   多词查询（「阅读 笔记」）必须字面相邻才命中，且没有相关度排序、只给首次出现的片段。
 *
 * 本模块只做一件事：把「一次查询」算成「按相关度排好序的命中列表」。
 *   ① 分词：空白/中英文标点切分 → 去重 → 上限 8 词（每词 ≤ 40 字）
 *   ② 打分：BM25 变体 —— idf(词) × (1+ln(1+正文词频)) + 标题 2.5×idf + 路径 0.6×idf
 *   ③ 覆盖：命中词数 / 总词数 折减（0.6 + 0.4×覆盖），全词命中天然排前
 *   ④ 近义：内置领域词典（待办=todo/待办事项…）低权重 0.35 扩展，结果带 near 标记
 *   ⑤ 片段：命中密度最高的窗口（60 字窗口 + 两侧 24 字上下文），最多 3 段
 *
 * 硬约束：
 *   · 纯本地、零联网、零新增 IPC 通道 —— 由 main.js 的 excerpts:search 在
 *     q.ranked === true 时委托（信封仍是数组，降级语义与旧通道完全一致）。
 *   · 旧路径（字面量/正则）逐字不动：全库替换、剪藏判重探针都挂在旧语义上。
 *   · 双端同语义：Rust 侧 tauri-poc/src-tauri/src/search_ranked.rs 逐条对齐本文件常量
 *     （WINDOW / EDGE / TITLE_BONUS / PATH_BONUS / NEAR_WEIGHT / COVERAGE_FLOOR）；
 *     v3.99.2 起归一化也双端同表（normForMatch ↔ Rust norm_for_match，unicode-normalization NFKD）。
 *
 * 纪律：本模块可被 Node 直接 require（无 electron 依赖、无全局状态外泄），
 *   门禁与功能探针拿临时库直调 ranked()，测的是真 IO 真算法，不是替身。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

// ---------- 查询侧常量 ----------
const MAX_TERMS = 8;          // 词项上限：再多也只会稀释排序信号
const MAX_TERM_LEN = 40;      // 单词长度上限（防超长串退化成全文比对）
const MAX_QUERY_LEN = 200;    // 与旧通道同口径（BAD_QUERY 上限 200 字符）

// ---------- 扫描侧常量（与 main.js 的 scanTree 口径对齐：同 SKIP_DIRS / 同后缀集）----------
const MAX_DOC_BYTES = 2 * 1024 * 1024; // 与 SEARCH_CACHE_FILE_MAX 同值：超 2MB 的大文件不进相关度索引
const MAX_DEPTH = 8;
const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN', '投稿']);
const DOC_EXT_RE = /\.(md|markdown|txt)$/i;

// ---------- 打分常量（Rust 侧逐条对齐；改动必须双端同改 + 门禁牙）----------
const WINDOW = 60;            // 片段窗口宽度（字符）
const EDGE = 24;              // 窗口两侧附加上下文（字符）
const MAX_WINDOWS = 3;        // 每篇最多给几段片段
const TITLE_BONUS = 2.5;      // 标题命中：额外 idf 倍数
const PATH_BONUS = 0.6;       // 路径命中：额外 idf 倍数
const NEAR_WEIGHT = 0.35;     // 近义扩展命中：按其 idf 的 0.35 计
const COVERAGE_FLOOR = 0.6;   // 覆盖率折减下限（只命中 1/8 词 → ×0.65）
const DEFAULT_LIMIT = 120;
const MAX_LIMIT = 500;
const MAX_POS_PER_TERM = 400; // 单词在单篇里的位置采样上限（片段选取够用，防大文件打爆内存）
const CACHE_MAX_CHARS = 32 * 1024 * 1024; // 正文缓存预算（32M 字符）；超预算整体清空重来

/**
 * 近义/别名词典（领域内固定 16 组，双向展开）。
 * ★ 刻意不做同义词典的用户可编辑：那是产品决策项，本批只给内置表（诚实边界写进 PRD）。
 * ★ 每组第一个是「主词」，展开时同组其余词以 NEAR_WEIGHT 低权重参与。
 */
const SYNONYM_GROUPS = [
  ['待办', 'todo', '待办事项', '任务清单'],
  ['摘录', '摘抄', '引用', '高亮'],
  ['日记', '日志', 'daily'],
  ['剪藏', '剪贴', 'clip', 'clipper'],
  ['笔记', '记录', 'notes'],
  ['阅读', '读书', 'reading'],
  ['会议', 'meeting', '纪要'],
  ['计划', '规划', 'roadmap', '里程碑'],
  ['模板', 'template', '骨架'],
  ['标签', 'tag', '分类'],
  ['同步', '备份', 'sync', 'backup'],
  ['统计', '报表', 'stats', '图表'],
  ['灵感', '想法', 'idea'],
  ['复盘', '回顾', 'retro', '总结'],
  ['作者', '书籍', 'book'],
  ['检索', '搜索', '查询', 'search'],
];

// 词 → 同组其余词（运行时现建，模块内只读）
const SYN_MAP = (() => {
  const m = new Map();
  for (const g of SYNONYM_GROUPS) {
    for (const w of g) {
      const others = g.filter((x) => x !== w);
      const prev = m.get(w) || [];
      m.set(w, prev.concat(others.filter((x) => prev.indexOf(x) < 0)));
    }
  }
  return m;
})();

/**
 * 查询串 → 词项数组（保序、去重、截断）。
 * 切分：空白（含全角空格）+ 中英文逗号/顿号/分号。引号只是用户习惯，剥掉不进词。
 * v3.99.2：切出的词经 normForMatch 归一化（全角折半 + 音标折叠 + 小写）再进词表。
 * @param {string} kw
 * @returns {string[]}
 */
function tokenize(kw) {
  const raw = String(kw == null ? '' : kw).trim();
  if (!raw) return [];
  const out = [];
  for (let part of raw.split(/[\s\u3000,，、;；]+/)) {
    part = part.replace(/^["'“”‘’「」]+|["'“”‘’「」]+$/g, '').trim();
    // v3.99.2（需求池 #18 第二小步）：词项归一化取代裸 toLowerCase——全角折半 + 音标折叠
    //   后再匹配。只作用于匹配键；回显 / 行号 / snippet 仍走原文（红线①）。Rust 侧同表。
    part = normForMatch(part);
    if (!part) continue;
    if (part.length > MAX_TERM_LEN) part = part.slice(0, MAX_TERM_LEN);
    if (out.indexOf(part) >= 0) continue;
    out.push(part);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

/** 同组近义词（不含自身），最多取 2 个（再多只会灌噪声） */
function synonymsOf(term) {
  const list = SYN_MAP.get(term);
  return list ? list.slice(0, 2) : [];
}

// v3.99.2（需求池 #18 第二小步）：匹配用归一化纯函数（Node 侧副本）。
//   与 renderer.js 的 normForMatch（v3.99.1 GUI 侧真源）同表同语义，双副本一致性由
//   _check_v3992_search_norm.js 抽双源真跑对表强制（改任一侧必须双侧同步）。
//   NFKC 折全角（ＡＢＣ/１２３/全角括号）→ NFD 拆音标 + 去 U+0300-036F 组合记号（café→cafe）
//   → NFC → toLowerCase → 特殊字母查表（照 Obsidian 折叠表，零第三方依赖 / 零网络）。
//   红线①：只作用于**匹配键**——绝不回写原文 / 命中回显文本 / 行号定位 / snippet 切片真源；
//   红线②：正则查询不走此路。
const MATCH_FOLD_MAP = {
  'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'ħ': 'h', 'ı': 'i',
  'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'th'
};
function normForMatch(s) {
  let t = String(s == null ? '' : s)
    .normalize('NFKC')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
    .toLowerCase();
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    out += MATCH_FOLD_MAP[c] !== undefined ? MATCH_FOLD_MAP[c] : c;
  }
  return out;
}

/**
 * 子串出现次数 + 前 cap 个位置（大小写由调用方先统一成小写）。
 * ★ 用 indexOf 推进而不是正则：词是用户输入，转义成本与回溯风险都不值得。
 */
function occurrences(hay, needle, cap) {
  const h = String(hay == null ? '' : hay);
  const n = String(needle == null ? '' : needle);
  if (!n) return { count: 0, pos: [] };
  const pos = [];
  let from = 0;
  let count = 0;
  while (true) {
    const at = h.indexOf(n, from);
    if (at < 0) break;
    count++;
    if (pos.length < cap) pos.push(at);
    from = at + n.length; // 非重叠计数（与 Rust str::matches 同语义）
  }
  return { count, pos };
}

/** 换行位置表（片段要给行号：一次建表，二分查） */
function lineTable(text) {
  const t = [];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) t.push(i + 1);
  return t;
}
function lineOf(table, pos) {
  let lo = 0;
  let hi = table.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (table[mid] <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans + 1; // 1-based
}

const squash = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ');

/**
 * 命中密度最高的窗口（最多 maxN 段，互不重叠）。
 * @param {string} text   原文
 * @param {Array<{pos:number,len:number,termIdx:number}>} hits 命中位置（未排序亦可）
 * @param {number} maxN
 * @returns {Array<{line:number,index:number,length:number,text:string,before:string,after:string}>}
 */
function pickWindows(text, hits, maxN) {
  const src = String(text == null ? '' : text);
  const pool = (Array.isArray(hits) ? hits : [])
    .filter((h) => h && h.len > 0 && h.pos >= 0 && h.pos < src.length)
    .slice()
    .sort((a, b) => a.pos - b.pos);
  const table = lineTable(src);
  const out = [];
  const want = Math.max(1, maxN || 1);
  while (out.length < want && pool.length) {
    let best = null;
    for (let i = 0; i < pool.length; i++) {
      const seen = new Set();
      let j = i;
      while (j < pool.length && (pool[j].pos + pool[j].len - pool[i].pos) <= WINDOW) {
        seen.add(pool[j].termIdx);
        j++;
      }
      const score = seen.size * 1000 + (j - i); // 先看覆盖几个不同词，再看命中总数
      if (!best || score > best.score) best = { i, j, score };
    }
    if (!best || best.j <= best.i) break;
    const first = pool[best.i];
    const last = pool[best.j - 1];
    const start = Math.max(0, first.pos - EDGE);
    const end = Math.min(src.length, last.pos + last.len + EDGE);
    out.push({
      line: lineOf(table, first.pos),
      index: first.pos,
      length: last.pos + last.len - first.pos,
      text: squash(src.slice(start, end)),
      before: squash(src.slice(Math.max(0, start - EDGE), start)),
      after: squash(src.slice(end, Math.min(src.length, end + EDGE))),
    });
    pool.splice(best.i, best.j - best.i); // 已占用区间的命中不再参与（片段不重复）
  }
  return out;
}

/** 递归收集 md/txt 文档（与 main.js scanTree 同：跳过点目录 / SKIP_DIRS / 深度 8）*/
function walkDocs(root, rel, depth, acc) {
  const base = rel ? path.join(root, rel) : root;
  let entries = [];
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const childRel = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      if (depth + 1 <= MAX_DEPTH) walkDocs(root, childRel, depth + 1, acc);
      continue;
    }
    if (!DOC_EXT_RE.test(e.name)) continue;
    let st = { size: 0, mtimeMs: 0 };
    try { st = fs.statSync(path.join(base, e.name)); } catch { continue; }
    const m = /^(\d{4}-\d{2}-\d{2})_(.+)\.md$/.exec(e.name);
    acc.push({
      rel: childRel,
      abs: path.join(base, e.name),
      size: st.size,
      mtime: st.mtimeMs,
      date: m ? m[1] : '',
      title: m ? m[2] : e.name.replace(DOC_EXT_RE, ''),
    });
  }
  return acc;
}

// 正文缓存：abs → { mtime, size, raw, norm }，mtime+size 不变不重读（与旧通道 mtime 缓存同思路）
// ★ 原文与归一化匹配键都留：匹配走 norm（v3.99.2：全角/音标/大小写无关，normForMatch），
//   片段切片走 raw（raw/norm 长度相等时才切原文；不等退回 norm，索引安全优先）。
const TEXT_CACHE = new Map();
let cacheChars = 0;
function dropCache() {
  TEXT_CACHE.clear();
  cacheChars = 0;
}
/**
 * 读正文（原文 + 归一化匹配键）。超 2MB 的大文件/读失败 → null，跳过该篇。
 * @returns {{raw:string, norm:string}|null}
 */
function readDoc(abs, size, mtime) {
  const hit = TEXT_CACHE.get(abs);
  if (hit && hit.mtime === mtime && hit.size === size) return hit;
  if (size > MAX_DOC_BYTES) return null;
  let raw = '';
  try { raw = fs.readFileSync(abs, 'utf-8'); } catch { return null; }
  const norm = normForMatch(raw);
  const cost = raw.length + norm.length;
  if (cacheChars + cost > CACHE_MAX_CHARS) dropCache();
  const item = { mtime, size, raw, norm };
  if (cost <= CACHE_MAX_CHARS) {
    TEXT_CACHE.set(abs, item);
    cacheChars += cost;
  }
  return item;
}

/**
 * 相关度检索主入口。
 * @param {string} rootPath 库根目录（绝对路径）
 * @param {{kw:string, limit?:number}} opts
 * @returns {Array<object>} 命中数组（相关度降序；信封与旧通道同形状，多带 score/termHits）
 */
function ranked(rootPath, opts) {
  const o = opts || {};
  const kw = String(o.kw == null ? '' : o.kw).trim();
  if (!kw) return [];
  if (kw.length > MAX_QUERY_LEN) throw new Error('BAD_QUERY: 关键词过长（上限 200 字符）');
  let limit = parseInt(o.limit, 10);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIMIT;
  if (limit > MAX_LIMIT) limit = MAX_LIMIT;
  const terms = tokenize(kw);
  if (!terms.length) return [];
  if (!rootPath || !fs.existsSync(rootPath)) return [];

  const docs = walkDocs(rootPath, '', 0, []);
  const N = Math.max(1, docs.length);

  // ---------- 第一遍：逐篇计数（正文/标题/路径/近义），不做打分 ----------
  const rows = [];
  for (const d of docs) {
    const text = readDoc(d.abs, d.size, d.mtime);
    if (!text) continue;
    const norm = text.norm;
    const titleLower = normForMatch(d.title);
    const pathLower = normForMatch(d.rel);
    const entries = [];
    const hits = [];
    let exactTotal = 0;
    for (let ti = 0; ti < terms.length; ti++) {
      const t = terms[ti];
      const occ = occurrences(norm, t, MAX_POS_PER_TERM);
      const inTitle = titleLower.indexOf(t) >= 0;
      const inPath = pathLower.indexOf(t) >= 0;
      if (occ.count > 0) {
        for (const p of occ.pos) hits.push({ pos: p, len: t.length, termIdx: ti });
        exactTotal += occ.count;
      }
      if (occ.count > 0 || inTitle || inPath) {
        entries.push({ t, count: occ.count, inTitle, inPath, near: 0, via: '' });
        continue;
      }
      // 精确零命中 → 试近义扩展（每词最多 2 个，取命中数最多的那个）
      let nearCount = 0;
      let nearVia = '';
      let nearPos = [];
      let nearLen = 0;
      for (const syn of synonymsOf(t)) {
        const synN = normForMatch(syn);
        const so = occurrences(norm, synN, MAX_POS_PER_TERM);
        if (so.count > nearCount) { nearCount = so.count; nearVia = syn; nearPos = so.pos; nearLen = synN.length; }
      }
      if (nearCount > 0) {
        for (const p of nearPos) hits.push({ pos: p, len: nearLen, termIdx: ti });
        entries.push({ t, count: 0, inTitle: false, inPath: false, near: nearCount, via: nearVia });
      }
    }
    if (!entries.length) continue;
    rows.push({ doc: d, entries, hits, exactTotal, raw: text.raw, norm });
  }

  // ---------- 文档频率（只看精确命中：近义不该抬高主词的稀缺度）----------
  const df = new Array(terms.length).fill(0);
  for (const r of rows) {
    for (const e of r.entries) {
      if (e.count > 0 || e.inTitle || e.inPath) {
        const idx = terms.indexOf(e.t);
        if (idx >= 0) df[idx]++;
      }
    }
  }
  const idf = terms.map((_, i) => Math.log(1 + N / (1 + df[i])));

  // ---------- 第二遍：打分 + 片段 ----------
  const out = [];
  for (const r of rows) {
    let score = 0;
    let matched = 0;
    let nearMatched = 0;
    const termHits = [];
    for (const e of r.entries) {
      const idx = terms.indexOf(e.t);
      const w = idx >= 0 ? idf[idx] : Math.log(2);
      if (e.count > 0 || e.inTitle || e.inPath) {
        matched++;
        score += w * (1 + Math.log(1 + e.count));
        if (e.inTitle) score += TITLE_BONUS * w;
        else if (e.inPath) score += PATH_BONUS * w;
        termHits.push({ t: e.t, count: e.count, near: false });
      } else if (e.near > 0) {
        nearMatched++;
        score += NEAR_WEIGHT * w * (1 + Math.log(1 + e.near));
        termHits.push({ t: e.t, count: e.near, near: true, via: e.via });
      }
    }
    if (score <= 0) continue;
    const coverage = terms.length ? matched / terms.length : 0;
    score *= (COVERAGE_FLOOR + (1 - COVERAGE_FLOOR) * coverage);
    // 片段切片用原文（大写不被抹掉）；个别 Unicode 让 raw/norm 长度不齐时退回 norm（索引安全优先，
    //   v3.99.2 起匹配键是归一化串，长度不齐概率比纯 lower 略高——同一纪律：宁可退回也不错位）
    const sliceSrc = (r.raw && r.raw.length === r.norm.length) ? r.raw : r.norm;
    const snips = pickWindows(sliceSrc, r.hits, MAX_WINDOWS);
    const first = snips[0];
    out.push({
      file: r.doc.rel,
      title: r.doc.title,
      date: r.doc.date,
      mtime: r.doc.mtime,
      snippet: first ? (first.before + first.text + first.after).trim() : '',
      matchCount: r.exactTotal,
      snippets: snips,
      truncated: r.exactTotal > snips.length,
      score: Math.round(score * 100) / 100,
      matched,
      nearMatched,
      termTotal: terms.length,
      termHits,
    });
  }

  out.sort((a, b) => (b.score - a.score) || (b.matched - a.matched) || (b.mtime - a.mtime) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return out.slice(0, limit);
}

module.exports = {
  ranked,
  tokenize,
  synonymsOf,
  occurrences,
  pickWindows,
  walkDocs,
  dropCache,
  normForMatch,
  MATCH_FOLD_MAP,
  CONST: {
    MAX_TERMS, MAX_TERM_LEN, MAX_QUERY_LEN, MAX_DOC_BYTES,
    WINDOW, EDGE, MAX_WINDOWS, TITLE_BONUS, PATH_BONUS, NEAR_WEIGHT, COVERAGE_FLOOR,
    DEFAULT_LIMIT, MAX_LIMIT,
  },
  SYNONYM_GROUPS,
};
