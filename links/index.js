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
// v3.62.0（需求池 #21）：追加 findRefsToRel / rewriteRefsToRel 两个导出纯函数（改名体检 + 用户确认
//   后改链，main.js file:rename 的 probe / updateLinks 分支消费，不新增 IPC 通道）。
// v3.63.0（需求池 #21 遗留②）：追加 computeUnresolved 导出纯函数（断链只读清单），出口给
//   MCP unresolved_links / CLI glean unresolved；与反链同一解析器，零新增通道、零写盘。
// v3.64.0（需求池 #21 遗留①）：改名改链补路径式口径 —— findRefsToRel/rewriteRefsToRel 多认一个
//   可选 renameCtx={oldRel,newRel}，把「[[子/旧名]]」这类路径式引用也体检/改写（判定仍只问
//   resolveLinkTarget，歧义目标天然不进清单）。不给 ctx 时行为与 v3.62 逐字一致。
// v3.66.0（需求池 #21 遗留③）：围栏代码块掩码 —— 反链/关系图/断链清单**三处一起改**（v3.63.0
//   登记的已知误报就此闭环）：computeBacklinks / links:graph / computeUnresolved 共用
//   eachLinkMatch 扫描，围栏代码块（``` 或 ~~~）里的 [[…]] 不再计入。三处同源才能对得上：
//   断链清单不再报的，反链/关系图同样不认。**口径差异（刻意保留）**：改名体检/改链
//   （findRefsToRel/rewriteRefsToRel）仍不跳围栏 —— v3.62「宁多勿漏」：把代码块里的示例
//   `[[旧名]]` 随改名一起更新是好事，漏了才会静默过期。
// v3.67.0（需求池 #21 遗留②）：断链清单接上 GUI —— 新增 `links:unresolved` 通道（模块内 register，
//   main.js 通道计数不变）＋渲染层命令面板「断链清单」。三出口同源：GUI 通道 / MCP unresolved_links /
//   CLI glean unresolved 一律走 computeUnresolved，判定与排序逐字段一致。
// v3.68.0（需求池 #21 遗留①）：移动体检 —— `file:move` 与改名**同一套问答**（搬之前先问「有 N 处
//   引用会断，一并更新吗？」）。移动不改基名 ⇒ 名字式引用天生不断（[[旧名]] 仍按文件名命中）；
//   真正会断的只有「基名歧义 + 路径式」[[子/旧名]]（基名与后缀两条回退都指不回原来那篇）。
//   判定仍只问 resolveLinkTarget（与反链/断链同一解析器），目录移动按子树前缀整体映射。
//
// 3 条通道：
//   links:backlinks  { libraryId, rel }  → { items: [{ from, fromName, snippet, line }] }
//   links:graph      { libraryId }       → { nodes: [{ rel, name, degree, inDegree, outDegree }],
//                                            edges: [{ from, to }], truncated: boolean }
//   links:unresolved { libraryId }       → { count, items: [{ from, fromName, target, line }], truncated }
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

// ---- v3.66.0（需求池 #21 遗留③）：围栏代码块掩码（反链/关系图/断链清单三处同源） ----
// 口径（GFM/CommonMark）：行首 ≤3 空格缩进 + ≥3 个 ` 或 ~ 开启围栏（开启行可带 info 串）；
//   只有同字符、长度 ≥ 开启长度、行内无其他内容的行才闭合；未闭合围到文件尾。
// 性能：文件里没有 ``` / ~~~ 字面时直接回 null（绝大多数 md 零额外开销），掩码根本不算。
function fenceRangesOf(raw) {
  if (raw.indexOf('```') < 0 && raw.indexOf('~~~') < 0) return null;
  const ranges = [];
  const lines = raw.split('\n');
  let off = 0;
  let open = null; // { ch, len, start }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const len = line.length;
    const mm = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      // 闭合行：同字符、≥ 开启长度、行内只有围栏 run（容首尾空白，不带 info 串）
      if (mm && mm[1][0] === open.ch && mm[1].length >= open.len && line.trim() === mm[1]) {
        ranges.push([open.start, off + len]);
        open = null;
      }
    } else if (mm) {
      open = { ch: mm[1][0], len: mm[1].length, start: off };
    }
    off += len + 1; // +1 补换行符；末行多算 1 无害（不会误盖任何匹配，匹配必在文件内）
  }
  if (open) ranges.push([open.start, raw.length]); // 未闭合围到文件尾
  return ranges;
}

// 三处同源的围栏感知扫描：逐个产出**不在围栏代码块内**的 [[…]] 匹配。
// cb(m) 收到与 LINK_TARGET_RE.exec 相同的 m（m[0]/m[1]/m.index 全量）；返回 false 提前终止
//   （断链清单的 UNRESOLVED_MAX 截断用）。cb 内跳过某个匹配用普通 return，终止才用 return false。
function eachLinkMatch(raw, cb) {
  if (!raw || raw.indexOf('[[') < 0) return;
  const ranges = fenceRangesOf(raw);
  let m;
  LINK_TARGET_RE.lastIndex = 0;
  while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
    // 守卫：raw 含 ``` 字面但无合法开启行（如 tab 缩进）时 ranges 为空数组 → 不得误入区间判定
    if (ranges && ranges.length > 0 && m.index >= ranges[0][0] && m.index < ranges[ranges.length - 1][1]) {
      let inside = false;
      for (const r of ranges) { if (m.index >= r[0] && m.index < r[1]) { inside = true; break; } }
      if (inside) continue;
    }
    if (cb(m) === false) return;
  }
}

// v3.59.0（需求池 #3）：核心计算抽成**纯函数导出** —— IPC 通道与 CLI 工具侧共用同一份
//   解析/缓存（单一真源）。CLI（mcp-server.js → tools/glean-tools.js）无 ipcMain 可挂，
//   直接调本函数；GUI 大纲浮层反链区段走 links:backlinks 通道，两者结果逐字段一致。
function computeBacklinks(libPath, rel, libId) {
  if (!libPath || !rel || !fs.existsSync(libPath)) return { items: [] };
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  const rels = files.map((f) => f.rel);
  ensureCache(files, cache);
  // 全库前向链反解：把每个 [[目标]] 归到被引用文档的 rel 上（v3.66.0 起跳围栏代码块）
  const inbound = new Map(); // 目标 rel → [{ from, fromName, snippet, line }]
  for (const f of files) {
    const raw = rawOf(f, cache);
    if (!raw) continue;
    eachLinkMatch(raw, (m) => {
      const target = resolveLinkTarget(m[1], rels);
      if (!target || target === f.rel) return; // 自引用不计
      if (!inbound.has(target)) inbound.set(target, []);
      const list = inbound.get(target);
      if (list.length >= MAX_BACKLINKS_PER_TARGET) return; // 单目标引用者兜底
      if (list.some((it) => it.from === f.rel)) return; // 同一引用者只记首次提及（去重）
      const CTX = 30;
      const s = Math.max(0, m.index - CTX);
      list.push({
        from: f.rel,
        fromName: f.title,
        snippet: raw.slice(s, m.index) + m[0] + raw.slice(m.index + m[0].length, m.index + m[0].length + CTX),
        line: raw.slice(0, m.index).split('\n').length,
      });
    });
  }
  return { items: inbound.get(rel) || [] };
}

// v3.63.0（需求池 #21 遗留②）：断链只读清单 —— 出口给 MCP（unresolved_links）与 CLI（glean unresolved）。
//   口径：与反链/图谱**同一个解析器**（resolveLinkTarget）判定 —— 解析不出来就是断链，
//   包括「目标文档不存在」与「同名歧义（反链也不认）」两类；不另写第二套判定。
//   · 只读：零写盘、上限 UNRESOLVED_MAX(200)。
//   · v3.67.0（需求池 #21 遗留②）：GUI 侧接上了 —— `links:unresolved` 通道（模块内 register）+ 命令面板
//     「断链清单」；GUI / MCP / CLI 三个出口**共用本函数**，不是两套判定。
//   · v3.66.0 起跳围栏代码块（#21 遗留③，与反链/关系图三处一起改）：正文里写示例 `[[旧名]]`
//     不再被报出来；旧口径「宁可多报」就此退役（登记在需求池 #21）。
//   · 输出按「引用者 rel → 行号」排序（确定性，便于双端逐字段比对），上限 UNRESOLVED_MAX。
const UNRESOLVED_MAX = 200;

function computeUnresolved(libPath, libId) {
  if (!libPath || !fs.existsSync(libPath)) return { count: 0, items: [], truncated: false };
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  const rels = files.map((f) => f.rel);
  ensureCache(files, cache);
  const items = [];
  let truncated = false;
  for (const f of files) {
    const raw = rawOf(f, cache);
    if (!raw || raw.indexOf('[[') < 0) continue;
    eachLinkMatch(raw, (m) => {
      if (resolveLinkTarget(m[1], rels)) return; // 能解析 → 不是断链
      if (items.length >= UNRESOLVED_MAX) { truncated = true; return false; }
      items.push({
        from: f.rel,
        fromName: f.title,
        target: String(m[1]).trim(),
        line: raw.slice(0, m.index).split('\n').length,
      });
    });
    if (truncated) break;
  }
  items.sort((a, b) => (a.from === b.from ? a.line - b.line : (a.from < b.from ? -1 : 1)));
  return { count: items.length, items, truncated };
}

// v3.75.0（需求池 #3 剩余①）：孤岛文档只读清单 —— 出口给 MCP（orphan_docs）与 CLI（glean orphans）。
//   口径：与反链（computeBacklinks）**同一份入链判定** —— resolveLinkTarget 能解析且非自引用才算入链；
//   零入链的 md 文档即孤岛。同名歧义不救孤岛（反链也不认歧义，同一答案）；txt 不进双链解析面
//   （scanMd 只收 .md）；围栏代码块内的 [[示例]] 不算入链（v3.66.0 同款，eachLinkMatch 收口）。
//   · 只读：零写盘、上限 ORPHANS_MAX(200)、按 rel 排序（确定性，便于双端逐字段比对）。
const ORPHANS_MAX = 200;

function computeOrphans(libPath, libId) {
  if (!libPath || !fs.existsSync(libPath)) return { count: 0, items: [], truncated: false };
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  const rels = files.map((f) => f.rel);
  ensureCache(files, cache);
  const inbound = new Set();
  for (const f of files) {
    const raw = rawOf(f, cache);
    if (!raw) continue;
    eachLinkMatch(raw, (m) => {
      const target = resolveLinkTarget(m[1], rels);
      if (!target || target === f.rel) return; // 歧义不救孤岛；自引用不计（与反链同口径）
      inbound.add(target);
    });
  }
  const items = [];
  let truncated = false;
  for (const f of files) {
    if (inbound.has(f.rel)) continue;
    if (items.length >= ORPHANS_MAX) { truncated = true; break; }
    items.push({ rel: f.rel, title: f.title });
  }
  items.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { count: items.length, items, truncated };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('links:backlinks', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    if (!lib) return { items: [] };
    return computeBacklinks(lib.path, String((args && args.rel) || ''), lib.id);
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
      eachLinkMatch(raw, (m) => {
        const target = resolveLinkTarget(m[1], rels);
        if (!target || target === f.rel) return; // 自引用不计（与反链同口径）
        const key = f.rel + '\u0000' + target;
        if (edgeSet.has(key)) return;
        edgeSet.add(key);
        if (!degree.has(f.rel)) degree.set(f.rel, { in: 0, out: 0 });
        if (!degree.has(target)) degree.set(target, { in: 0, out: 0 });
        degree.get(f.rel).out++;
        degree.get(target).in++;
      });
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

  // v3.67.0（需求池 #21 遗留②）：GUI 断链清单入口 —— 与 MCP `unresolved_links` / CLI `glean unresolved`
  //   **同一个 computeUnresolved**（同一解析器、同一排序、同一 200 上限），只读零写盘。
  //   通道挂在模块内 register（main.js 的 `ipcMain.handle(` 计数仍是 38，不进主进程通道总账）。
  //   lib 缺席（未选库 / 库被删）回空清单，不抛——渲染层据此走「没有断链」空态而非报错。
  ipcMain.handle('links:unresolved', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    if (!lib || !lib.path) return { count: 0, items: [], truncated: false };
    return computeUnresolved(lib.path, lib.id);
  });

  diag('links 模块已挂载（3 通道：links:backlinks / links:graph / links:unresolved）');
  return { channels: ['links:backlinks', 'links:graph', 'links:unresolved'] };
}

// ---- v3.62.0（需求池 #21）：改名体检 + 用户确认后改链 —— 两个纯函数导出 ----
//   主进程 file:rename 的 probe / updateLinks 两分支与专项门禁共用同一份真源（v3.59 computeBacklinks
//   同款先例）。口径（与需求池 #21 红线逐条对齐）：
//   · 只认「名字式」引用：[[旧名]] / [[旧名|别名]] / [[旧名.md]] —— 目标（剥尾部 .md 后）与旧文件
//     基名全等才算。路径式（[[子/旧名]]）自 v3.64.0 起按 renameCtx 判定（见 renameRefKind）：
//     改名前解析到被改名文件、改名后解析不到新文件 → 计入并改写成新文件的相对路径；歧义目标
//     （resolveLinkTarget 返回 null）一律不进清单，不做任何「猜」。
//   · 文件自身的自引用也计入（改名后同样会断，一并改写才完整；与反链「自引用不计」口径的差异
//     在于反链是「谁引用了我」面板去噪，这里是「哪里会断」体检，宁多勿漏）。
//   · 改写只动 [[ ]] 内的目标名：别名（| 之后）与正文零改动；不做行级操作，行号结构不变
//     （关系图靠 [[双链]] 行号换算，见 renderer.js:1316 那条链路）。
//   · utf-8 读写 + 纯目标名子串替换，编码与 EOL 保持原文件不变（既有写盘纪律）。
//   · 体检上限 RENAME_REFS_MAX(500)，超出截断并标 truncated=true（防打爆 IPC）。
const RENAME_REFS_MAX = 500;

// 目标文本剥尾部 .md（与 resolveLinkTarget 的 withMd 归一同向，但这里只剥不补）
function stripMdSuffix(t) {
  return String(t || '').trim().replace(/\.md$/i, '');
}

// v3.64.0（需求池 #21 遗留①）：路径式引用的改名改链口径 —— **不另立判定，只问解析器**。
//   v3.62 只认名字式（[[旧名]] / [[旧名|别名]] / [[旧名.md]]），路径式（[[子/旧名]]）既不计数
//   也不改写，理由是「唯一后缀匹配的归属有歧义，盲改造新断链」。本轮把口径收紧成两条可判定的问句：
//     ① 改名前这条引用是否解析到被改名的那个文件？（resolveLinkTarget = 反链/断链同一个解析器）
//        歧义目标（同名多份 / 后缀多份）解析器本来就返回 null → 不进清单，零「猜」的成分。
//     ② 改名后这条引用还能解析到新文件吗？（能 → 不写盘：比如同基名换目录时后缀式引用自己就活了）
//   两条都成立才判 path 并改写；改写目标取**新文件库内相对路径**（新基名在原名式里不成立）。
//   name 分支保持 v3.62 原样（目标剥 .md 后与旧基名全等，无条件改写：即使旧名仍能解析到别的
//   同名文件，那条引用本意也是被改名的这篇）。
function renameRefKind(target, base, relsBefore, relsAfter, oldRel, newRel) {
  if (stripMdSuffix(target) === base) return 'name';
  if (!oldRel || !newRel) return ''; // 未给改名上下文 → 与 v3.62 口径完全一致（三参调用向后兼容）
  const before = resolveLinkTarget(target, relsBefore);
  if (before !== oldRel) return '';
  const after = resolveLinkTarget(target, relsAfter);
  if (after === newRel) return ''; // 改名后仍解析到同一篇 → 零写盘（当前「改名不动目录」下几乎不命中，
  //                                  留给将来「移到别处」时避免把稳定的后缀式引用拉成全路径）
  return 'path';
}

// 体检：扫全库 md，收集「改名后会断的引用」。返回 { count, refs, truncated }，
//   refs 元素 { from, fromName, target, kind, line }（from=引用者 rel / target=[[ 内目标原文 /
//   kind='name'|'path' / line=1 基行号）。
//   renameCtx={ oldRel, newRel }（v3.64.0）：给了才把**路径式**引用算进来；不给则回到 v3.62
//   的「只认名字式」口径（三参调用者——含 v3.62 专项门禁——行为逐字不变）。
function findRefsToRel(libPath, oldBase, libId, renameCtx) {
  const base = stripMdSuffix(oldBase);
  if (!libPath || !base || !fs.existsSync(libPath)) return { count: 0, refs: [], truncated: false };
  const ctx = (renameCtx && typeof renameCtx === 'object') ? renameCtx : null;
  const oldRel = (ctx && ctx.oldRel) ? String(ctx.oldRel) : '';
  const newRel = (ctx && ctx.newRel) ? String(ctx.newRel) : '';
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  ensureCache(files, cache);
  const rels = files.map((f) => f.rel);
  // 改名后的清单：只把旧 rel 换成新 rel（probe 在 renameSync 之前跑，改名后的世界要自己推）
  const relsAfter = (oldRel && newRel) ? rels.map((r) => (r === oldRel ? newRel : r)) : rels;
  const refs = [];
  let truncated = false;
  for (const f of files) {
    const raw = rawOf(f, cache);
    if (!raw) continue;
    let m;
    LINK_TARGET_RE.lastIndex = 0;
    while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
      const kind = renameRefKind(m[1], base, rels, relsAfter, oldRel, newRel);
      if (!kind) continue;
      if (refs.length >= RENAME_REFS_MAX) { truncated = true; break; }
      refs.push({
        from: f.rel,
        fromName: f.title,
        target: m[1],
        kind,
        line: raw.slice(0, m.index).split('\n').length,
      });
    }
    if (truncated) break;
  }
  return { count: refs.length, refs, truncated };
}

// 改链：把「改名后会断」的引用（名字式 + v3.64.0 起的路径式）目标名换成新名。只动 [[ ]] 内的
//   目标名子串（保留 [[ 内原空白与 |别名 部分，[[旧名.md]] 形态保留 .md 后缀）；确有替换的文件
//   才写盘。返回 { files: 重写文件数, replaced: 替换处数 }。
//   renameCtx={ oldRel, newRel }（v3.64.0）：路径式引用改写成新文件的库内相对路径；不给则只改
//   名字式（v3.62 口径）。改写**在 renameSync 之后**调用，故 relsBefore 由 rels 里把 newRel 还原成
//   oldRel 反推——判定仍走同一个 renameRefKind，与体检清单逐条一致（清单几处，改写就几处）。
function rewriteRefsToRel(libPath, oldBase, newBase, libId, renameCtx) {
  const base = stripMdSuffix(oldBase);
  const nb = String(newBase || '').trim();
  if (!libPath || !base || !nb || !fs.existsSync(libPath)) return { files: 0, replaced: 0 };
  const ctx = (renameCtx && typeof renameCtx === 'object') ? renameCtx : null;
  const oldRel = (ctx && ctx.oldRel) ? String(ctx.oldRel) : '';
  const newRel = (ctx && ctx.newRel) ? String(ctx.newRel) : '';
  if (base === nb && (!oldRel || !newRel || oldRel === newRel)) return { files: 0, replaced: 0 }; // 防呆
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  ensureCache(files, cache);
  const rels = files.map((f) => f.rel);
  const relsBefore = (oldRel && newRel) ? rels.map((r) => (r === newRel ? oldRel : r)) : rels;
  let fileCount = 0;
  let replaced = 0;
  for (const f of files) {
    const raw = rawOf(f, cache);
    if (!raw || raw.indexOf('[[') < 0) continue;
    let out = '';
    let last = 0;
    let n = 0;
    let m;
    LINK_TARGET_RE.lastIndex = 0;
    while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
      const trimmed = String(m[1]).trim();
      const kind = renameRefKind(trimmed, base, relsBefore, rels, oldRel, newRel);
      if (!kind) continue;
      const hadMd = /\.md$/i.test(trimmed);
      // name：只换基名（v3.62 原样）；path：换库内相对路径（路径式引用换了基名就必然要带目录）
      const newTrimmed = kind === 'path'
        ? (hadMd ? newRel : stripMdSuffix(newRel))
        : (hadMd ? nb + '.md' : nb);
      const idx = m[1].indexOf(trimmed);
      const newM1 = idx >= 0
        ? m[1].slice(0, idx) + newTrimmed + m[1].slice(idx + trimmed.length)
        : newTrimmed;
      // 目标名本来就没变（同基名换目录等形态会走到这）→ 不记账、不写盘（mtime 脏写同样算改了用户文件）
      if (newM1 === m[1]) continue;
      // 别名段从 m[0] 反推（LINK_TARGET_RE 的别名段是非捕获组，m[2] 恒 undefined——
      //   不能用 m[2]，否则 [[旧名|备注]] 会静默丢别名，v3620 门禁 T2 探针抓到的实缺陷）
      const tail = m[0].slice(2 + m[1].length, m[0].length - 2);
      out += raw.slice(last, m.index) + '[[' + newM1 + tail + ']]';
      last = m.index + m[0].length;
      n++;
    }
    if (n > 0) {
      out += raw.slice(last);
      fs.writeFileSync(f.abs, out, 'utf-8');
      cache.set(f.abs, { mtimeMs: fs.statSync(f.abs).mtimeMs, raw: out }); // 缓存同帧刷新，反链/图谱不读旧值
      fileCount++;
      replaced += n;
    }
  }
  return { files: fileCount, replaced };
}

// ---- v3.68.0（需求池 #21 遗留①）：移动体检 + 确认后改链（file:move） ----
//   与改名体检（v3.62 名字式 / v3.64 路径式）**同一套问答**：搬之前先问「有 N 处引用会断，
//   一并更新吗？」，用户勾了才写盘。三条口径，逐条都有门禁钉：
//     ① **只问解析器**：搬家前这条 [[…]] 解析到的文件是否属于「被搬走的那批」？搬家后还能不能
//        解析到同一篇？—— 能（基名回溯接住）就零写盘（不因「位置变了」去拉成全路径，否则是噪音
//        式批量改写）；不能才判 kind='move' 并改写成**新位置的库内相对路径**。
//     ② **移动不改基名** ⇒ 名字式引用（[[旧名]] / [[旧名|别名]] / [[旧名.md]]）天生不断，永远
//        不进清单（与改名体检相反：那边基名一变所有名字式全断）。真正会断的只有「基名在库内有
//        多份（歧义）+ 路径式 [[子/旧名]]」——解析器的 byBase 回落失效、bySuffix 也对不上。
//        歧义目标搬之前就解析不出（null）→ 不进清单，零「猜」。
//     ③ **目录移动整棵子树一起算**：pair={srcRel,newSrcRel} 按库内相对路径前缀整体映射，
//        不逐个文件单独问（一次移动只弹一次）。
//   纯函数、零新增 IPC 通道：main.js 的 file:move 在 renameSync 之前调 probe、之后调 rewrite。
const MOVE_REFS_MAX = 500;

// 单条 rel 的迁移换算：rel 恰等于 from 或落在 from/ 子树内 → 换成 to；其余回 null（不在这条链上）
function shiftRel(rel, from, to) {
  if (!rel || !from || !to) return null;
  if (rel === from) return to;
  if (rel.indexOf(from + '/') === 0) return to + rel.slice(from.length);
  return null;
}

// 整份 rel 清单的迁移换算（forward=true：旧→新；false：新→旧）。不在链上的 rel 原样保留。
//   v3.69.0（需求池 #28）：导出给主进程算「渲染层关心的那批 rel」——pair 无效时**原样返回副本**
//   （语义与「不在链上原样保留」一致：全都是链外），调用方不必先判空；脏元素照样原样通过。
function shiftRels(rels, pair, forward) {
  const list = Array.isArray(rels) ? rels : [];
  if (!pair || !pair.srcRel || !pair.newSrcRel) return list.slice();
  const from = forward ? pair.srcRel : pair.newSrcRel;
  const to = forward ? pair.newSrcRel : pair.srcRel;
  return list.map((r) => { const t = shiftRel(r, from, to); return t == null ? r : t; });
}

// 搬家前后的世界：probe 阶段（renameSync 之前）磁盘即「搬之前」，after 阶段（之后）磁盘即「搬之后」。
//   返回 { files, cache, rels, relsBefore, relsAfter, movedTo }；movedTo 只收**真正搬走的 md**
//   （旧 rel → 新 rel），非 md / 未动的条目天然不在表里 ⇒ 引用判定自动只认 md。
function moveContext(libPath, pair, libId, phase) {
  const cache = cacheOf(libId || libPath);
  const files = scanMd(libPath);
  ensureCache(files, cache);
  const rels = files.map((f) => f.rel);
  const after = phase === 'after';
  const relsBefore = after ? shiftRels(rels, pair, false) : rels;
  const relsAfter = after ? rels : shiftRels(rels, pair, true);
  const movedTo = new Map();
  for (const r of relsBefore) {
    const t = shiftRel(r, pair.srcRel, pair.newSrcRel);
    if (t != null && t !== r) movedTo.set(r, t);
  }
  return { files, cache, rels, relsBefore, relsAfter, movedTo };
}

// 单条引用的移动判定：返回 null（不断、零写盘）或 { kind:'move', to:新 rel }。
//   与 renameRefKind 同构，只是「名字式」在移动场景下不可能断，故不需要 name 分支。
function moveRefTarget(target, relsBefore, relsAfter, movedTo) {
  const t = String(target || '').trim();
  if (!t) return null;
  const before = resolveLinkTarget(t, relsBefore);
  if (!before || !movedTo.has(before)) return null; // 搬之前就指不到被搬走的文件（歧义/指向别处）→ 不管
  const to = movedTo.get(before);
  if (resolveLinkTarget(t, relsAfter) === to) return null; // 搬完还解析得到同一篇（基名回溯接住）→ 零写盘
  return { kind: 'move', to };
}

// 体检：扫全库 md，收集「移动后会断的引用」。返回 { count, refs, truncated }，
//   refs 元素 { from, fromName, target, to, kind:'move', line }（to = 搬迁后的库内相对路径）。
//   phase='probe' 在 renameSync 之前调用（磁盘还是搬之前）；'after' 在之后（位移已完成）。
function findRefsToMove(libPath, pair, libId, phase) {
  const src = (pair && pair.srcRel) ? String(pair.srcRel) : '';
  const dst = (pair && pair.newSrcRel) ? String(pair.newSrcRel) : '';
  if (!libPath || !src || !dst || src === dst || !fs.existsSync(libPath)) {
    return { count: 0, refs: [], truncated: false };
  }
  const c = moveContext(libPath, pair, libId, phase === 'after' ? 'after' : 'probe');
  const refs = [];
  let truncated = false;
  for (const f of c.files) {
    const raw = rawOf(f, c.cache);
    if (!raw || raw.indexOf('[[') < 0) continue;
    let m;
    LINK_TARGET_RE.lastIndex = 0;
    while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
      const hit = moveRefTarget(m[1], c.relsBefore, c.relsAfter, c.movedTo);
      if (!hit) continue;
      if (refs.length >= MOVE_REFS_MAX) { truncated = true; break; }
      refs.push({
        from: f.rel,
        fromName: f.title,
        target: m[1],
        to: hit.to,
        kind: 'move',
        line: raw.slice(0, m.index).split('\n').length,
      });
    }
    if (truncated) break;
  }
  return { count: refs.length, refs, truncated };
}

// 改链：把「移动后会断」的引用目标改写成新位置的库内相对路径（原样保留 |别名 与 .md 后缀、
//   保留 [[ 内首尾空白）。**必须在 renameSync 之后调用**（磁盘已是搬之后，relsBefore 由 pair
//   反向还原，与体检清单逐条同判据）。确有替换的文件才写盘（mtime 脏写同样算改了用户文件）。
function rewriteRefsToMove(libPath, pair, libId) {
  const src = (pair && pair.srcRel) ? String(pair.srcRel) : '';
  const dst = (pair && pair.newSrcRel) ? String(pair.newSrcRel) : '';
  if (!libPath || !src || !dst || src === dst || !fs.existsSync(libPath)) return { files: 0, replaced: 0 };
  const c = moveContext(libPath, pair, libId, 'after');
  if (c.movedTo.size === 0) return { files: 0, replaced: 0 };
  let fileCount = 0;
  let replaced = 0;
  for (const f of c.files) {
    const raw = rawOf(f, c.cache);
    if (!raw || raw.indexOf('[[') < 0) continue;
    let out = '';
    let last = 0;
    let n = 0;
    let m;
    LINK_TARGET_RE.lastIndex = 0;
    while ((m = LINK_TARGET_RE.exec(raw)) !== null) {
      const trimmed = String(m[1]).trim();
      const hit = moveRefTarget(trimmed, c.relsBefore, c.relsAfter, c.movedTo);
      if (!hit) continue;
      const newTrimmed = /\.md$/i.test(trimmed) ? hit.to : stripMdSuffix(hit.to);
      const idx = m[1].indexOf(trimmed);
      const newM1 = idx >= 0
        ? m[1].slice(0, idx) + newTrimmed + m[1].slice(idx + trimmed.length)
        : newTrimmed;
      if (newM1 === m[1]) continue; // 目标名没变（理论上不会走到）→ 不记账、不写盘
      const tail = m[0].slice(2 + m[1].length, m[0].length - 2); // 别名段从 m[0] 反推（v3.62 教训）
      out += raw.slice(last, m.index) + '[[' + newM1 + tail + ']]';
      last = m.index + m[0].length;
      n++;
    }
    if (n > 0) {
      out += raw.slice(last);
      fs.writeFileSync(f.abs, out, 'utf-8');
      c.cache.set(f.abs, { mtimeMs: fs.statSync(f.abs).mtimeMs, raw: out });
      fileCount++;
      replaced += n;
    }
  }
  return { files: fileCount, replaced };
}

module.exports = { register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf };
