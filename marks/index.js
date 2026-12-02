'use strict';
/* ============================================================================
 * marks/index.js —— v3.39.0「划线库」跨库高亮聚合（Electron 侧唯一实现）
 *
 * 背景（竞品窗口 2026-11-13 ~ 2026-11-16，逐条核实）：
 *   · Readwise 的核心产品就是「高亮库」本身：所有划线汇成一张总表，再按日/周回推
 *     （Daily Review），导出到 Notion/Obsidian 也走这份总表；
 *   · Cubox 8.3.x「独立的标注透视列表」：全库标注集中管理，高亮卡片展示更多上下文；
 *   · flomo「随机漫步」、微信读书「划线」：同一条路——划线是资产，必须能集中看。
 *   拾穗现状：高亮已经在库里（`==…==` → <mark class="md-mark">，v2.16 M4-2 起），
 *   但**只能逐篇翻**：没有一张「我这库划了哪些句子」的总表，想找某句划过的话得记得
 *   它在哪篇文档里。这是结构性缺口，不是交互细节。
 *
 * 本模块只做一件事：把「全库 md 里的 ==高亮==」扫成一张按文档分组的划线总表。
 *   ① 扫描：复用 search/index.js 的 walkDocs（同 SKIP_DIRS / 同后缀集 / 同深度上限），
 *      不另写一套目录遍历——两处遍历口径一旦漂移，检索到的高亮和划线库里的会不是一批。
 *   ② 提取：逐行匹配 /==(?=\S)([^\n]+?)(?<=\S)==(?!==)/g —— **与 main.js 渲染层
 *      mdHighlight tokenizer 逐字同一条正则**（同一守卫：贴边、跨行不匹配、防空 token），
 *      保证「划线库里有的，正文里一定真被渲染成了高亮」。
 *   ③ 诚实：代码围栏（``` / ~~~）内不取（渲染层也不会把围栏里的 == 当高亮）；
 *      行内代码（`…`）用等长空格掩掉再匹配（同理）；YAML frontmatter 跳过。
 *      超 2MB 的文件不读（与检索同一上限），如实计入 skippedBig 而不是假装没划。
 *
 * 硬约束：
 *   · 纯本地、零联网。通道两条：`marks:list`（只读扫描，v3.39）+ `marks:noteSet`（v3.49
 *     只往库内 .glean-marks/notes.json 写批注，**绝不改正文**）。导出为文档仍走既有
 *     file:write（渲染层拼好 md 再写，与「AI 摘录归纳」同一路）。
 *   · 模块零 `require('electron')`，可被 Node 直接 require（门禁与探针拿临时库真跑）。
 *   · 纯函数区（MARK_PURE_BEGIN/END）零 fs / 零 IPC / 零模块外依赖，
 *     门禁 new Function 抽取后真跑（不是读源码断言）。
 *   · 单文件库（lib.single === true）直接空态：那是「一篇文档」不是「一个库」，
 *     往它上面谈全库聚合是伪需求。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const { walkDocs } = require('../search/index');

/* MARK_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / IPC / 模块外变量，供门禁 new Function 抽取真跑）----
const MK_QUOTE_MAX = 200;      // 单条划线引文上限（超出截断加省略号，完整句子回正文看）
const MK_CTX = 28;             // 引文前后各带多少字上下文（够认出位置，不抢主体）
const MK_MAX_PER_DOC = 200;    // 单篇划线上限（防一篇长文把整张表灌满）

/**
 * 行内代码掩码：`…` / ``…`` 用**等长空格**替换。
 * 等长是关键——掩码后列偏移不变，匹配到的 start/end 直接可以回原文切片。
 */
function mkMaskInlineCode(line) {
  return String(line == null ? '' : line).replace(/(`+)([\s\S]*?)\1/g, function (m) {
    return new Array(m.length + 1).join(' ');
  });
}

/** 引文规范化：折叠所有空白成单空格 + 去首尾空白 + 超长截断（200 字 + 省略号） */
function mkStripQuote(s) {
  var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (t.length > MK_QUOTE_MAX) t = t.slice(0, MK_QUOTE_MAX - 1) + '\u2026';
  return t;
}

/**
 * 单行取划线（与 main.js mdHighlight tokenizer 同一条口径）。
 * v3.44.0 多色高亮：combined 正则一次匹配——`==!r 文字==` 的色标组吃掉 `!r `，
 * quote 只剩正文、color='r'；`==文字==` color=''；未知色标（如 `==!x 文字==`）
 * 色标组不吃、整段进 quote（与渲染端默认式同口径，零数据丢失）。
 * 返回 [{ quote, color, before, after, start, end }]，按列升序；quote 为空的一律丢。
 */
function mkMarksInLine(line) {
  var raw = String(line == null ? '' : line);
  var masked = mkMaskInlineCode(raw);
  var re = /==(?=\S)(!([rgbop]) )?([^\n]+?)(?<=\S)==(?!==)/g;
  var out = [];
  var m;
  while ((m = re.exec(masked)) !== null) {
    var sig = m[1] ? m[1].length : 0;
    var quote = mkStripQuote(raw.slice(m.index + 2 + sig, m.index + m[0].length - 2));
    if (!quote) continue;
    out.push({
      quote: quote,
      color: m[2] || '',
      before: raw.slice(Math.max(0, m.index - MK_CTX), m.index),
      after: raw.slice(m.index + m[0].length, Math.min(raw.length, m.index + m[0].length + MK_CTX)),
      start: m.index,
      end: m.index + m[0].length,
    });
    if (re.lastIndex === m.index) re.lastIndex++; // 零宽兜底（防御性，正常不会触发）
  }
  return out;
}

/**
 * 正文 → 划线明细（按文档内出现顺序）。
 * 跳过：YAML frontmatter、代码围栏内、行内代码内；单篇上限 MK_MAX_PER_DOC。
 * 返回 { marks: [{ quote, before, after, lineNo, idx }], truncated }
 *   idx = 该文档内第几条（0 起），渲染层跳转时用它兜底定位。
 */
function mkCollect(text) {
  var src = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  var lines = src.split('\n');
  var out = [];
  var inFence = false;
  var i = 0;
  if (lines.length && /^---\s*$/.test(lines[0])) {
    for (i = 1; i < lines.length; i++) {
      if (/^---\s*$/.test(lines[i])) { i++; break; }
    }
  }
  for (; i < lines.length; i++) {
    var ln = lines[i];
    var t = ln.replace(/^\s+/, '');
    if (t.indexOf('```') === 0 || t.indexOf('~~~') === 0) { inFence = !inFence; continue; }
    if (inFence) continue;
    var hits = mkMarksInLine(ln);
    for (var k = 0; k < hits.length; k++) {
      var h = hits[k];
      h.lineNo = i + 1;
      h.idx = out.length;
      out.push(h);
      if (out.length >= MK_MAX_PER_DOC) return { marks: out, truncated: true };
    }
  }
  return { marks: out, truncated: false };
}

/** 关键词命中（大小写不敏感子串）；空词恒真 */
function mkHitKw(hay, kw) {
  var h = String(hay == null ? '' : hay).toLowerCase();
  var k = String(kw == null ? '' : kw).toLowerCase();
  if (!k) return true;
  return h.indexOf(k) >= 0;
}

/** v3.45.0 按色筛选：color 入参归一——''=全部 / r|g|b|o=p 五色 / 'none'=只看默认划线 / 其他值夹成 ''（不猜不报错） */
function mkNormColor(v) {
  var s = String(v == null ? '' : v).trim();
  if (s === 'none') return 'none';
  if (/^[rgbop]$/.test(s)) return s;
  return '';
}

/** 把 docs 里的划线总数裁到 limit（保文档顺序、保文档顺序内的出现顺序） */
function mkTrimDocs(docs, limit) {
  var cap = Math.max(0, Number(limit) || 0);
  var out = [];
  var left = cap;
  for (var i = 0; i < (docs || []).length; i++) {
    if (left <= 0) break;
    var d = docs[i];
    var ms = (d && d.marks) || [];
    if (!ms.length) continue;
    var take = ms.length <= left ? ms : ms.slice(0, left);
    left -= take.length;
    out.push({ rel: d.rel, title: d.title, date: d.date, mtime: d.mtime, marks: take });
  }
  return out;
}

/** 文档排序：mtime 新者在前，同 mtime 按 rel 升序（稳定，双端一致） */
function mkSortDocs(files) {
  var arr = (files || []).slice();
  arr.sort(function (a, b) {
    var mb = Number(b && b.mtime) || 0;
    var ma = Number(a && a.mtime) || 0;
    if (mb !== ma) return mb - ma;
    var ra = String((a && a.rel) || '');
    var rb = String((b && b.rel) || '');
    return ra < rb ? -1 : (ra > rb ? 1 : 0);
  });
  return arr;
}

/* ---------------------------------------------------------------------------
 * v3.46.0「划线年轮」：给每条划线落时间账（纯逻辑区，零 fs）
 *
 * 缺口：v3.39~v3.45 把划线做成了资产（聚合/回看/巩固/对外/关联/分层/筛选），但这张
 *   资产表**没有时间维度**——每条划线只有「它所在文档的 mtime」，问不出「这条我什么时候
 *   划的」「本周新划了几条」「三个月前划过什么」。竞品全都带这个维度：Readwise 的高亮库
 *   本身就是按日/周回推（Daily Review 的调度依赖每条高亮的 created_at），Cubox 的标注
 *   列表按标注时间排，Readwise Books 把「阅读会话时间轴」当卖点（Strava 类比）。
 *
 * 账本口径（诚实边界，绝不编造时间）：
 *   · first = **本机第一次见到这条划线的本地日期**，不是「原始划线时刻」——md 里没有
 *     划线时间戳，旧库首次扫描会把存量划线全部记成同一天。面板必须把这句话写出来。
 *   · last  = 最近一次仍能在正文里见到它的日期（删掉划线后不再刷新，自然老化）。
 *   · 身份 key = fnv1a32(rel \0 quote) → base36：同一篇里同一句是同一条，行号漂移不影响；
 *     **改字算新的一条**（旧条目留着但不再刷新，随 20000 上限自然挤出）。
 *   · 账本随库走：<libPath>/.glean-marks/ledger.json（`.glean-` 前缀 = 树枚举排除，与
 *     v3.37 的 .glean-reading 同惯例）。只记日期与颜色，不存原文之外的任何内容。
 * ------------------------------------------------------------------------- */
const MK_LEDGER_MAX = 20000;   // 账本条目上限（超出按 last 升序淘汰最旧）

function mkPad2(n) {
  var s = String(n);
  return s.length >= 2 ? s : '0' + s;
}

/** 本地日期 → 'YYYY-MM-DD'（账本是给人看的日子，不能用 UTC 切日） */
function mkYmd(d) {
  var t = (d instanceof Date) ? d : new Date(d == null ? Date.now() : d);
  if (!isFinite(t.getTime())) return '';
  return t.getFullYear() + '-' + mkPad2(t.getMonth() + 1) + '-' + mkPad2(t.getDate());
}

/** 'YYYY-MM-DD' → 本地零点 Date；非法 → null（绝不把坏数据静默当成今天） */
function mkYmdDate(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd == null ? '' : ymd));
  if (!m) return null;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (!isFinite(d.getTime())) return null;
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

/** 天数差（to - from）；任一非法 → -1（渲染层显示「—」，不假报 0 天前） */
function mkDayDiff(fromYmd, toYmd) {
  var a = mkYmdDate(fromYmd);
  var b = mkYmdDate(toYmd);
  if (!a || !b) return -1;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/** 划线身份 key：fnv1a32(rel + '\0' + quote) → base36（按 UTF-16 code unit 推进，Rust 侧同口径） */
function mkLedgerKey(rel, quote) {
  var s = String(rel == null ? '' : rel) + '\u0000' + String(quote == null ? '' : quote);
  var h = 0x811c9dc5;
  for (var i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(36);
}

/** 账本条目录入 [first, last, color] 规范化：坏条目当没有（一本坏账不能拖垮整张面板） */
function mkLedgerEntry(v) {
  if (!Array.isArray(v)) return null;
  var first = mkYmdDate(v[0]) ? String(v[0]) : '';
  if (!first) return null;
  var last = mkYmdDate(v[1]) ? String(v[1]) : first;
  if (mkDayDiff(first, last) < 0) last = first;
  var color = /^[rgbop]$/.test(String(v[2] == null ? '' : v[2])) ? String(v[2]) : '';
  return [first, last, color];
}

/**
 * upsert 一条划线：新 → first=last=today；老 → 保 first、刷 last、跟色。
 * 返回 true = 账本有变化（需要写盘）；false = 原样（同一天重复搜索不写盘）。
 */
function mkLedgerUpsert(items, key, today, color) {
  var box = items || {};
  var color2 = /^[rgbop]$/.test(String(color == null ? '' : color)) ? String(color) : '';
  var cur = mkLedgerEntry(box[key]);
  if (!cur) {
    box[key] = [today, today, color2];
    return true;
  }
  var changed = false;
  if (cur[1] !== today) { cur[1] = today; changed = true; }
  if (cur[2] !== color2) { cur[2] = color2; changed = true; }
  box[key] = cur;
  return changed;
}

/** 账本裁剪：超 cap 按 last 升序淘汰最旧（同 last 按 key 升序，稳定） */
function mkLedgerPrune(items, cap) {
  var box = items || {};
  var keys = Object.keys(box);
  var lim = Math.max(0, Number(cap) || 0);
  if (!lim || keys.length <= lim) return box;
  keys.sort(function (a, b) {
    var ea = mkLedgerEntry(box[a]);
    var eb = mkLedgerEntry(box[b]);
    var la = ea ? ea[1] : '';
    var lb = eb ? eb[1] : '';
    if (la !== lb) return la < lb ? -1 : 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  var kept = {};
  for (var i = keys.length - lim; i < keys.length; i++) kept[keys[i]] = box[keys[i]];
  return kept;
}

/** 本周周一（周一起算）：'YYYY-MM-DD' → 'YYYY-MM-DD'；非法 → '' */
function mkWeekStart(ymd) {
  var d = mkYmdDate(ymd);
  if (!d) return '';
  var dow = (d.getDay() + 6) % 7; // 周一=0 … 周日=6
  return mkYmd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow));
}

/* ---------------------------------------------------------------------------
 * v3.49.0「划线批注」：给每条划线留一块「我为什么划它」的地方（纯逻辑区，零 fs）
 *
 * 缺口：v3.39~v3.48 把划线做成了资产（聚合/回看/巩固/对外/关联/分层/筛选/年轮/周报），
 *   但每条划线只有**别人的句子**，没有**我自己的话**。竞品全都把这个当标配：
 *   Readwise 每条高亮都能挂 note（Daily Review 时连着笔记一起回推）、Cubox 标注支持
 *   「附随笔记」并进标注透视列表、flomo 记录之间可互相批注、Obsidian 的标注工具也都留
 *   自定义字段。拾穗的划线库能告诉你「我划过什么」，答不出「我当时在想什么」——这是
 *   资产循环里最后一块结构性空缺。
 *
 * 口径（诚实边界）：
 *   · 身份 key 与年轮账本同一把（mkLedgerKey(rel, quote)）：同一条划线的时间与批注
 *     绑在同一个人身上，行号漂移不影响，改字算新的一条（旧批注留着但不再命中）。
 *   · 只写 <lib>/.glean-marks/notes.json（随库走，与 ledger.json 同目录同惯例）；
 *     **绝不改动正文**——批注不是 `%% 注释 %%` 那类写回，md 保持人类可读的原样。
 *   · 空批注 = 删除那一条（不留空对象占位）；批量上限 2 万条，超出按批注日期淘汰最旧。
 * ------------------------------------------------------------------------- */
const MK_NOTE_MAX = 1000;        // 单条批注字数上限（UTF-16 单元，与 Rust 同口径）
const MK_NOTE_ENTRIES_MAX = 20000; // 批注总条数上限（超了按日期淘最旧）

/**
 * 批注文本规范化：CRLF 归一、剔掉除 \n \t 外的控制字符、去行尾空白与首尾空行，
 * 超 1000 字硬截断（不补省略号——批注是用户自己的话，截断要如实，不伪造标点）。
 */
function mkNoteNorm(v) {
  var s = String(v == null ? '' : v).replace(/\r\n?/g, '\n');
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  s = s.replace(/[ \t\u00a0]+$/gm, '');
  s = s.replace(/^\n+/, '').replace(/\n+$/, '');
  s = s.replace(/^[ \t\u00a0]+/, '');
  if (s.length > MK_NOTE_MAX) s = s.slice(0, MK_NOTE_MAX);
  return s;
}

/** 批注条目规范化：坏条目当没有（一本坏账不能拖垮整张面板） */
function mkNoteEntry(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  var n = mkNoteNorm(v.n);
  if (!n) return null;
  var d = mkYmdDate(v.d) ? String(v.d) : '';
  return { n: n, d: d };
}

/**
 * upsert / 删除一条批注。
 * 返回 { changed, deleted, text }：changed=false 表示与盘上一致（不必写盘）。
 * 空文本 → 删除；本来就没有 → changed=false（不制造无意义的写盘）。
 */
function mkNoteSet(items, key, note, today) {
  var box = items || {};
  var k = String(key == null ? '' : key);
  var text = mkNoteNorm(note);
  if (!k) return { changed: false, deleted: false, text: '' };
  if (!text) {
    var had = Object.prototype.hasOwnProperty.call(box, k);
    if (had) delete box[k];
    return { changed: had, deleted: had, text: '' };
  }
  var cur = mkNoteEntry(box[k]);
  if (cur && cur.n === text) return { changed: false, deleted: false, text: text };
  box[k] = { n: text, d: String(today == null ? '' : today) };
  return { changed: true, deleted: false, text: text };
}

/** 批注条数（面板 KPI 用；坏条目不算） */
function mkNoteCount(items) {
  var box = items || {};
  var n = 0;
  Object.keys(box).forEach(function (k) { if (mkNoteEntry(box[k])) n++; });
  return n;
}

/** 批注裁剪：超 cap 按批注日期升序淘汰最旧（同日期按 key 升序，稳定） */
function mkNotePrune(items, cap) {
  var box = items || {};
  var keys = Object.keys(box);
  var lim = Math.max(0, Number(cap) || 0);
  if (!lim || keys.length <= lim) return box;
  keys.sort(function (a, b) {
    var ea = mkNoteEntry(box[a]);
    var eb = mkNoteEntry(box[b]);
    var da = ea ? ea.d : '';
    var db = eb ? eb.d : '';
    if (da !== db) return da < db ? -1 : 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  var kept = {};
  for (var i = keys.length - lim; i < keys.length; i++) kept[keys[i]] = box[keys[i]];
  return kept;
}

/** 账本统计：{ total, newThisWeek, firstDay, weekStart }（firstDay = 最早一条的 first，空账本给 ''） */
function mkLedgerStats(items, today) {
  var box = items || {};
  var total = 0;
  var newThisWeek = 0;
  var firstDay = '';
  var ws = mkWeekStart(today);
  Object.keys(box).forEach(function (k) {
    var e = mkLedgerEntry(box[k]);
    if (!e) return;
    total++;
    if (ws && e[0] >= ws) newThisWeek++;
    if (!firstDay || e[0] < firstDay) firstDay = e[0];
  });
  return { total: total, newThisWeek: newThisWeek, firstDay: firstDay, weekStart: ws };
}
/* ---------------------------------------------------------------------------
 * v3.52.0「线索沉淀」：把 v3.50 的线索从「一次性视图」变成「存的住的资产」（纯逻辑区，零 fs）
 *
 * 缺口（第 86 跑，11-11~11-18 竞品窗口核实）：v3.50 的线索每次现算、面板 hint 里明写
 *   「不落盘」——关掉面板即散。用户看到「注意力」这条线索里五句话正好支撑一篇稿子，
 *   只能当场「复制素材」；回头再想找，得重新聚一次，而且因为新划了几条，聚类结果可能
 *   已经变了。竞品里这件事的成熟形态是「**规则 + 重算**」：
 *     · Cubox 帮助中心「智能列表（自动整理）」原话：「通过设置条件，系统会自动筛选符合
 *       规则的内容」「智能分类条件创建一次后，可以一直生效」；
 *     · Readwise Themed Connections 反过来是投喂式（每周六系统推一批，用户不能挑、不能存、
 *       不能改名）——说明「用户自己留住一条主题」不是它解决的事；
 *     · Obsidian 的 Dataview 本质是「保存的查询」，打开时重算。
 *   三家共同点：**存的是规则/身份，不是快照**。
 *
 * 口径（诚实边界）：
 *   · 一条收藏 = { 线索词, 标题, 条目 [rel, quote] 列表 }。**存身份不存快照**：展开时按本次
 *     扫描到的划线重新解析，划线删了/改字了就计入「已不在库里」，界面必须写出来。
 *   · id = 'h' + base36(fnv1a32('\0thread' + '\0' + term))，与年轮账本同一套哈希（mkLedgerKey）：
 *     同一个词再存 = 更新那一条，不会越点越多。Rust 侧逐字同值。
 *   · 标题可改（默认=词，40 字截断，空标题回落词）；词本身是身份，不吃 empty。
 *   · 单条线索最多 60 条目（超出标 cut，界面说「只存了前 60 条」）、整库最多 200 条收藏
 *     （超出按 updated 升序淘最旧）。
 *   · 只写 <lib>/.glean-marks/threads.json（随库走，与 ledger/notes 同目录同结构）；
 *     **绝不写回正文**。
 * ------------------------------------------------------------------------- */
const MK_THREAD_MAX = 200;        // 整库收藏条数上限（超出按 updated 淘最旧）
const MK_THREAD_ROWS_MAX = 60;    // 单条线索存的条目上限（超出标 cut）
const MK_THREAD_TEXT_MAX = 40;    // 线索词 / 标题的长度上限（UTF-16 单元，与 Rust 同口径）

/** 线索词规范化：折叠空白 + 去首尾 + 40 字截断；空 → ''（调用方据此拒绝，绝不默认造一个词） */
function mkThreadTerm(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s.length > MK_THREAD_TEXT_MAX) s = s.slice(0, MK_THREAD_TEXT_MAX).trim();
  return s;
}

/** 标题规范化：同上；空标题回落到线索词（用户没改名时标题就是词，不显示两套说法） */
function mkThreadTitle(v, term) {
  var s = mkThreadTerm(v);
  return s || mkThreadTerm(term);
}

/** 线索身份 id：'h' + fnv1a32('\0thread' + '\0' + 词) 的 base36（与账本同一套哈希，Rust 同值） */
function mkThreadId(term) {
  return 'h' + mkLedgerKey('\u0000thread', mkThreadTerm(term));
}

/**
 * 条目规范化：接受 [rel, quote] 二元组（或 {rel,quote}），逐条过 mkStripQuote（与列表同一条
 * 引文口径，否则同一条划线会算出两把 key、alive 永远对不上）；拒越界 rel；按 rel+quote 去重；
 * 上限 MK_THREAD_ROWS_MAX。返回 { rows: [[rel, quote], ...], cut, dropped }
 *   dropped = 非法/重复被丢掉的条数（界面可如实说「有 N 条不合法」）
 */
function mkThreadRows(rows) {
  var src = Array.isArray(rows) ? rows : [];
  var out = [];
  var seen = {};
  var dropped = 0;
  for (var i = 0; i < src.length; i++) {
    var r = src[i];
    var rel = '';
    var quote = '';
    if (Array.isArray(r)) {
      rel = String(r[0] == null ? '' : r[0]).trim();
      quote = mkStripQuote(r[1]);
    } else if (r && typeof r === 'object') {
      rel = String(r.rel == null ? '' : r.rel).trim();
      quote = mkStripQuote(r.quote);
    }
    if (!rel || !quote) { dropped++; continue; }
    if (rel.indexOf('..') >= 0 || rel.indexOf('\u0000') >= 0 || /^([a-zA-Z]:|[\\/])/.test(rel)) { dropped++; continue; }
    var k = rel + '\u0000' + quote;
    if (seen[k]) { dropped++; continue; }
    seen[k] = 1;
    if (out.length >= MK_THREAD_ROWS_MAX) { dropped++; continue; }
    out.push([rel, quote]);
  }
  return { rows: out, cut: out.length >= MK_THREAD_ROWS_MAX, dropped: dropped };
}

/** 收藏条目规范化：坏条目当没有（一本坏账不能拖垮整个收藏区）；k 走 mkThreadRows 重新规范化 */
function mkThreadEntry(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  var w = mkThreadTerm(v.w);
  if (!w) return null;
  var c = mkYmdDate(v.c) ? String(v.c) : '';
  var u = mkYmdDate(v.u) ? String(v.u) : c;
  if (!u) return null;
  var t = mkThreadTitle(v.t, w);
  var rr = mkThreadRows(v.k);
  if (!rr.rows.length) return null;
  return { w: w, t: t, c: c || u, u: u, k: rr.rows };
}

/**
 * 收藏 / 更新一条线索。
 * 返回 { changed, created, id, term, title, saved, cut }
 *   changed=false 表示与盘上一致（不制造无意义写盘）；
 *   created=true 是首次收藏（c 落今天，此后不再改）；已有则保 c、刷 u。
 */
function mkThreadSave(items, term, title, rows, today) {
  var box = items || {};
  var w = mkThreadTerm(term);
  var day = mkYmdDate(today) ? String(today) : '';
  if (!w) return { changed: false, created: false, id: '', term: '', title: '', saved: 0, cut: false };
  var id = mkThreadId(w);
  var cur = mkThreadEntry(box[id]);
  var tt = mkThreadTitle(title, w);
  var rr = mkThreadRows(rows);
  if (!rr.rows.length) {
    // 没有条目就不落库（空线索不是线索）；已有收藏则原样保留，绝不把已有内容清成空
    return { changed: false, created: false, id: id, term: w, title: tt, saved: cur ? cur.k.length : 0, cut: false };
  }
  var body = { w: w, t: tt, c: cur ? cur.c : day, u: day, k: rr.rows };
  if (cur) {
    var same = cur.t === body.t && cur.u === body.u && JSON.stringify(cur.k) === JSON.stringify(body.k);
    if (same) return { changed: false, created: false, id: id, term: w, title: tt, saved: body.k.length, cut: rr.cut };
    box[id] = body;
    return { changed: true, created: false, id: id, term: w, title: tt, saved: body.k.length, cut: rr.cut };
  }
  box[id] = body;
  return { changed: true, created: true, id: id, term: w, title: tt, saved: body.k.length, cut: rr.cut };
}

/** 取消收藏：本来就没有 → changed=false（不制造无意义写盘） */
function mkThreadDel(items, term) {
  var box = items || {};
  var w = mkThreadTerm(term);
  if (!w) return { changed: false, deleted: false, id: '' };
  var id = mkThreadId(w);
  var had = Object.prototype.hasOwnProperty.call(box, id);
  if (had) delete box[id];
  return { changed: had, deleted: had, id: id };
}

/** 还在库里几条：条目按 [rel, quote] 算回账本同一把 key，命中 seen 集合即算在（seen 由扫描侧建） */
function mkThreadAlive(entry, seen) {
  var e = mkThreadEntry(entry);
  if (!e) return { saved: 0, alive: 0 };
  var box = seen || {};
  var n = 0;
  for (var i = 0; i < e.k.length; i++) {
    if (box[mkLedgerKey(e.k[i][0], e.k[i][1])]) n++;
  }
  return { saved: e.k.length, alive: n };
}

/**
 * 收藏列表（面板用）：坏条目不进列表；按 updated 倒序、同一天按词升序（稳定，双端一致）。
 * v3.53.0 收藏线索出口：kw 可选——词或标题大小写不敏感子串命中即留（mkHitKw，与划线筛选
 * 同一把尺子）；**只筛卡不筛行**：条目本体照发，展开时账（存 N · 仍在 M）才对得上。
 */
function mkThreadList(items, seen, kw) {
  var box = items || {};
  var out = [];
  Object.keys(box).forEach(function (id) {
    var e = mkThreadEntry(box[id]);
    if (!e) return;
    var a = mkThreadAlive(e, seen);
    out.push({
      id: id, term: e.w, title: e.t, created: e.c, updated: e.u,
      saved: a.saved, alive: a.alive, cut: e.k.length >= MK_THREAD_ROWS_MAX,
      k: e.k, // 条目本体（rel+quote）：收藏区展开时按它解析，60 条上限已在存储层压过
    });
  });
  out.sort(function (x, y) {
    if (x.updated !== y.updated) return x.updated < y.updated ? 1 : -1;
    return x.term < y.term ? -1 : (x.term > y.term ? 1 : 0);
  });
  if (kw) out = out.filter(function (t) { return mkHitKw(t.term, kw) || mkHitKw(t.title, kw); });
  return out;
}

/** 收藏裁剪：超 cap 按 updated 升序淘汰最旧（同 updated 按 id 升序，稳定） */
function mkThreadPrune(items, cap) {
  var box = items || {};
  var keys = Object.keys(box);
  var lim = Math.max(0, Number(cap) || 0);
  if (!lim || keys.length <= lim) return box;
  keys.sort(function (a, b) {
    var ea = mkThreadEntry(box[a]);
    var eb = mkThreadEntry(box[b]);
    var ua = ea ? ea.u : '';
    var ub = eb ? eb.u : '';
    if (ua !== ub) return ua < ub ? -1 : 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  var kept = {};
  for (var i = keys.length - lim; i < keys.length; i++) kept[keys[i]] = box[keys[i]];
  return kept;
}

/* ---------------------------------------------------------------------------
 * v3.54.0「回看账」：让漫游从「随机翻」变成「按节奏翻」（纯逻辑区，零 fs）
 *
 * 缺口（第 89 跑，11-19 竞品窗口核实）：v3.40 的漫游是「库 + 日期」洗牌——纯均匀随机，
 *   **不记谁被回看过**。两个后果：① 大库里老划线几乎抽不到（3000 条里每天翻十条，看到某一条
 *   的期望周期以年计）；② 同一条可能连着几天反复出现（没有「刚看过就先别来」的机制）。
 *   Readwise 官方文档把这两件事写成了算法规则，正是行业里唯一成熟的解法：
 *     · 「每次展示后，它再次出现的概率会显著降低」（shown → probability decreased）；
 *     · 「若账上 500 条高亮、某本书占 100 条，那本书有 20% 概率出现在每日回顾里」——
 *       概率按占比分配，不是均匀抽签。
 *   Cubox 的「标注漫游」与 flomo 的「随机漫步」文档里仍是随机/推送，没有回看账。
 *   所以这一块是拾穗和头部产品之间最后一处「机制级」差距，也是 v3.40 以来挂着的观察项。
 *
 * 口径（诚实边界）：
 *   · 只记「哪天回看过、一共几次」，条目 [上次回看日, 次数]；**不碰「忆」的 box/due**，
 *     不假装是间隔重复课程表——它是回看账，不是复习进度。
 *   · v3.98.0（需求池 #37 落盘增量）：可选第三位 [上次回看日, 次数, 色]（'' = 没色，退化成两位）。
 *     加位不是改义，`v` 不升；旧记录**只读不重写**，下次回看时才自然补上第三位。
 *     落盘色只为「按色回看节奏」统计留料，显示口径仍以 marks 当前色为准——两处各司其职。
 *   · 身份 key 与年轮账本/批注同一把（mkLedgerKey(rel, quote)）：删掉重划算同一条。
 *   · 只写 <lib>/.glean-marks/review.json（随库走，与 ledger/notes/threads 同目录同惯例）；
 *     **绝不写回正文**。上限 2 万条，超出按上次回看日升序淘最旧。
 *   · 同一天重复显示只加次数、不动日期（一次会话里来回翻不会把「上次回看」刷成今天）。
 * ------------------------------------------------------------------------- */
const MK_REVIEW_MAX = 20000;      // 回看账条目上限（超出按上次回看日升序淘汰最旧）
const MK_REVIEW_BATCH_MAX = 200;  // 单次上报上限（一次漫游会话最多记这么多条，防滥用）

/**
 * 回看条目规范化：[上次回看日, 次数(, 色)]；坏条目当没有（一本坏账不能拖垮漫游排序）。
 * v3.98.0：第三位色走 mkNormColor 同一张表（none/r/g/b/o/p），认不出的色键当没色 → 仍返回两位，
 * 保证旧账与新账在「没色」这一态上逐字节同形。
 */
function mkReviewEntry(v) {
  if (!Array.isArray(v)) return null;
  var d = mkYmdDate(v[0]) ? String(v[0]) : '';
  if (!d) return null;
  var c = Math.round(Number(v[1]));
  if (!isFinite(c) || c < 1) c = 1;
  if (c > 999999) c = 999999;
  var col = v.length > 2 ? mkNormColor(v[2]) : '';
  return col ? [d, c, col] : [d, c];
}

/**
 * 记一次回看：新 → [today, 1(, 色)]；老 → 次数 +1、日期跟到 today（同一天则日期不动）。
 * 返回 { changed, count, date, color }：changed=false 表示今天已经记过这一条（次数照加，日期不变）。
 * v3.98.0 色口径：本次上报带色 → 写入/更新第三位；本次没带色 → 保留已有第三位（不拿空值抹掉旧色）。
 */
function mkReviewSeen(items, key, today, color) {
  var box = items || {};
  var k = String(key == null ? '' : key);
  var day = mkYmdDate(today) ? String(today) : '';
  if (!k || !day) return { changed: false, count: 0, date: '', color: '' };
  var col = mkNormColor(color);
  var cur = mkReviewEntry(box[k]);
  if (!cur) {
    var fresh = [day, 1];
    if (col) fresh.push(col);
    box[k] = fresh;
    return { changed: true, count: 1, date: day, color: col };
  }
  var next = [cur[0] < day ? day : cur[0], cur[1] + 1];
  var keep = col || cur[2] || '';
  if (keep) next.push(keep);
  box[k] = next;
  return { changed: true, count: next[1], date: next[0], color: keep };
}

/** 回看账条数（面板 KPI 用；坏条目不算） */
function mkReviewCount(items) {
  var box = items || {};
  var n = 0;
  Object.keys(box).forEach(function (k) { if (mkReviewEntry(box[k])) n++; });
  return n;
}

/** 回看账裁剪：超 cap 按上次回看日升序淘汰最旧（同日按 key 升序，稳定） */
function mkReviewPrune(items, cap) {
  var box = items || {};
  var keys = Object.keys(box);
  var lim = Math.max(0, Number(cap) || 0);
  if (!lim || keys.length <= lim) return box;
  keys.sort(function (a, b) {
    var ea = mkReviewEntry(box[a]);
    var eb = mkReviewEntry(box[b]);
    var da = ea ? ea[0] : '';
    var db = eb ? eb[0] : '';
    if (da !== db) return da < db ? -1 : 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  var kept = {};
  for (var i = keys.length - lim; i < keys.length; i++) kept[keys[i]] = box[keys[i]];
  return kept;
}

/* ---------------------------------------------------------------------------
 * v3.73.0（需求池 #33）：改名 / 搬动后，划线身份键跟着走（纯逻辑区，零 fs）
 *
 * 缺口（v3.69.0 刻意遗留）：划线身份 key = fnv1a32(rel \0 quote)，落在 <lib>/.glean-marks/
 *   的 ledger / notes / review 三份 JSON 里，线索收藏 threads 里也存 [rel, quote] 行。
 *   改名/搬动只换磁盘路径，键里的 rel 还是旧的 → 数据一条不丢，但**按文档聚合全部失配**：
 *   划线年轮、批注、回看账、线索「仍在库」都对不上；面板看着有、其实是另一把钥匙。
 *
 * 口径（诚实边界）：
 *   ① 哈希不可逆：旧键认不回来，只能**从搬完的正文重算**——扫描新位置下的 md，取其中每条
 *      划线的 quote，同时算出 oldKey = key(旧 rel, quote) 与 newKey = key(新 rel, quote)，
 *      旧键在盘上就把值搬到新键。**只认正文里此刻还真存在的划线**：正文里已删掉的划线，
 *      其键无法反推 → 留在旧键下自然老化（不猜、不批量扫全库哈希空间）。
 *   ② 合并规则写死（撞键 = 目标键本就有值，例如两篇合并后同一句）：账本取 [最早 first,
 *      最晚 last, 先到者色]；批注取**日期较新者**（同日期保留目标）；回看账取 [最晚日,
 *      次数相加（上限 999999）]；线索行按 rel\0quote 去重、先出现者留。
 *   ③ **副本语义**：入参四份 items 一律不改（深拷贝后再动），调用方可以拿返回值直接落盘。
 *   ④ 幂等：同一 pair 再跑一次，旧键已不在盘上 → changed=false、零写盘。
 *   ⑤ 落盘格式一个字节不变（只换 key），备份副本由 IO 侧写在库目录之外（红线④）。
 * ------------------------------------------------------------------------- */

/** 深拷贝一份 items 容器（坏值当空对象：一本坏账不能拖垮改名主流程）；只吃 JSON 类型，与落盘同构 */
function mkCloneBox(box) {
  if (!box || typeof box !== 'object' || Array.isArray(box)) return {};
  try { return JSON.parse(JSON.stringify(box)); } catch { return {}; }
}

/** 账本撞键合并：[first, last, color] → 最早 first、最晚 last、先到者色（空则取后到者） */
function mkLedgerMerge(dst, src) {
  var a = mkLedgerEntry(dst);
  var b = mkLedgerEntry(src);
  if (!a) return b ? b.slice() : dst;
  if (!b) return a.slice();
  return [a[0] < b[0] ? a[0] : b[0], a[1] > b[1] ? a[1] : b[1], a[2] || b[2]];
}

/** 批注撞键合并：{n,d} → 日期较新者为主体（同日期保留目标，不拿同一天的旧文案覆盖） */
function mkNoteMerge(dst, src) {
  var a = mkNoteEntry(dst);
  var b = mkNoteEntry(src);
  if (!a) return b ? { n: b.n, d: b.d } : dst;
  if (!b) return { n: a.n, d: a.d };
  return b.d > a.d ? { n: b.n, d: b.d } : { n: a.n, d: a.d };
}

/** 回看账撞键合并：[上次回看日, 次数(, 色)] → 最晚日、次数相加（不丢任一侧的回看，上限同 mkReviewEntry）；
 *  色取「先到者优先」——与账本撞键合并同一句语言，没有第三位的旧条目原样不升位 */
function mkReviewMerge(dst, src) {
  var a = mkReviewEntry(dst);
  var b = mkReviewEntry(src);
  if (!a) return b ? b.slice() : dst;
  if (!b) return a.slice();
  var c = a[1] + b[1];
  if (c > 999999) c = 999999;
  var out = [a[0] > b[0] ? a[0] : b[0], c];
  var col = a[2] || b[2] || '';
  if (col) out.push(col);
  return out;
}

/**
 * 四份落盘的键迁移（纯函数：零 fs / 零 IPC）。
 * @param {object} stores { ledger, notes, review, threads } 四份 items 容器
 * @param {Array} relPairs [{ oldRel, newRel, quotes: [quote…] }] —— quotes 为**搬完后**正文里
 *        仍存在的划线引文（mkCollect 产出，已过 mkStripQuote 同一条口径）
 * @returns {{ changed:boolean, moved:{ledger,notes,review,threads}, ledger, notes, review, threads }}
 *          moved = 实际迁走的条目数（账本/批注/回看账按条，线索按改动行数）
 */
function mkShiftStores(stores, relPairs) {
  var st = stores || {};
  var ledger = mkCloneBox(st.ledger);
  var notes = mkCloneBox(st.notes);
  var review = mkCloneBox(st.review);
  var threads = mkCloneBox(st.threads);
  var moved = { ledger: 0, notes: 0, review: 0, threads: 0 };
  var pairs = Array.isArray(relPairs) ? relPairs : [];
  var has = function (box, k) { return Object.prototype.hasOwnProperty.call(box, k); };
  var relMap = Object.create(null); // 旧 rel → 新 rel（线索行只认 rel，不需要 quote）
  var i, j;

  for (i = 0; i < pairs.length; i++) {
    var p = pairs[i] || {};
    var oldRel = String(p.oldRel == null ? '' : p.oldRel);
    var newRel = String(p.newRel == null ? '' : p.newRel);
    if (!oldRel || !newRel || oldRel === newRel) continue;
    relMap[oldRel] = newRel;
    var quotes = Array.isArray(p.quotes) ? p.quotes : [];
    for (j = 0; j < quotes.length; j++) {
      var q = quotes[j];
      if (typeof q !== 'string' || !q) continue;
      var ok = mkLedgerKey(oldRel, q);
      var nk = mkLedgerKey(newRel, q);
      if (ok === nk) continue;              // 理论上不可能（rel 不同），兜底不写坏
      if (has(ledger, ok)) {
        ledger[nk] = has(ledger, nk) ? mkLedgerMerge(ledger[nk], ledger[ok]) : ledger[ok];
        delete ledger[ok];
        moved.ledger++;
      }
      if (has(notes, ok)) {
        notes[nk] = has(notes, nk) ? mkNoteMerge(notes[nk], notes[ok]) : notes[ok];
        delete notes[ok];
        moved.notes++;
      }
      if (has(review, ok)) {
        review[nk] = has(review, nk) ? mkReviewMerge(review[nk], review[ok]) : review[ok];
        delete review[ok];
        moved.review++;
      }
    }
  }

  // 线索收藏：条目行是 [rel, quote] 二元组，rel 直接换；换了之后若与同线索内既有行撞键 → 去重
  var tids = Object.keys(threads);
  for (i = 0; i < tids.length; i++) {
    var e = threads[tids[i]];
    if (!e || typeof e !== 'object' || !Array.isArray(e.k)) continue;
    var rows = [];
    var seen = Object.create(null);
    var dirty = false;
    for (j = 0; j < e.k.length; j++) {
      var row = e.k[j];
      if (!Array.isArray(row)) { rows.push(row); continue; }
      var r0 = String(row[0] == null ? '' : row[0]);
      var r1 = String(row[1] == null ? '' : row[1]);
      var nr = relMap[r0] || r0;
      if (nr !== r0) dirty = true;
      var k2 = nr + '\u0000' + r1;
      if (seen[k2]) { dirty = true; continue; }
      seen[k2] = 1;
      rows.push([nr, r1]);
    }
    if (dirty) { e.k = rows; moved.threads++; }
  }

  return {
    changed: (moved.ledger + moved.notes + moved.review + moved.threads) > 0,
    moved: moved, ledger: ledger, notes: notes, review: review, threads: threads,
  };
}
/* MARK_PURE_END */

// ---------- IO 侧常量 ----------
const MK_MAX_DOC_BYTES = 2 * 1024 * 1024; // 与检索同口径：超 2MB 不读（如实计入 skippedBig）
const MK_MAX_FILES = 3000;                // 单库参与扫描的文件上限（按 mtime 新者优先）
const MK_MAX_MARKS = 3000;                // 单次返回划线总数上限（防大库打爆 IPC）
const MK_LIMIT_DEFAULT = 200;             // 渲染层首屏条数（面板有「再取更多」的余量）
const MK_LIMIT_MAX = 1000;

/** 单文件库判定（与 main.js 列库下发字段同源：l.single === true） */
function mkIsSingleLib(lib) {
  return !!(lib && lib.single === true);
}

/** 读一篇正文：超限 / 读失败 → null（调用方计入 skippedBig，绝不静默当成「没划线」） */
function mkReadDoc(abs, size) {
  if (Number(size) > MK_MAX_DOC_BYTES) return null;
  try { return fs.readFileSync(abs, 'utf-8'); } catch { return null; }
}

function mkEmptyData(message) {
  return {
    docs: [], total: 0, docCount: 0, scanned: 0, fileTotal: 0, skippedBig: 0, truncated: false, limit: 0,
    message: String(message || ''),
    ledger: { total: 0, newThisWeek: 0, firstDay: '', today: '', weekStart: '', capped: false, unreadable: false },
    noteTotal: 0, notesUnreadable: false,
    // v3.52.0 线索收藏：空态也要把字段给全（渲染层不判 undefined，避免「没有 vs 坏文件」混淆）
    threads: [], threadsUnreadable: false, threadsPartial: false,
    // v3.54.0 回看账：空态同样给全（KPI 与漫游权重都读这两个字段）
    reviewTotal: 0, reviewUnreadable: false,
  };
}

/* ---------- v3.46.0 账本 IO（<libPath>/.glean-marks/ledger.json，随库走） ---------- */
function mkLedgerFileOf(libPath) {
  return path.join(String(libPath || ''), '.glean-marks', 'ledger.json');
}

/** 读账本：无文件 → 空账本（不是错误）；有文件但坏 JSON → { unreadable:true }（如实上报，不假装没有历史） */
function mkReadLedger(libPath) {
  const res = { items: {}, unreadable: false };
  let raw = '';
  try { raw = fs.readFileSync(mkLedgerFileOf(libPath), 'utf-8'); } catch { return res; } // 没有文件 = 空账本
  try {
    const j = JSON.parse(raw);
    if (j && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) res.items = j.items;
    else res.unreadable = true;
  } catch { res.unreadable = true; }
  return res;
}

/** 写账本：tmp + rename（同名原子替换；失败由调用方 diag，不影响本次返回） */
function mkWriteLedger(libPath, items, today) {
  const file = mkLedgerFileOf(libPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, updated: today, items: items }), 'utf-8');
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, JSON.stringify({ v: 1, updated: today, items: items }), 'utf-8'); }
}

/* ---------- v3.49.0 批注 IO（<libPath>/.glean-marks/notes.json，随库走） ---------- */
function mkNotesFileOf(libPath) {
  return path.join(String(libPath || ''), '.glean-marks', 'notes.json');
}

/** 读批注：无文件 → 空（不是错误）；有文件但坏 JSON → { unreadable:true }（如实上报，不假装没写过） */
function mkReadNotes(libPath) {
  const res = { items: {}, unreadable: false };
  let raw = '';
  try { raw = fs.readFileSync(mkNotesFileOf(libPath), 'utf-8'); } catch { return res; }
  try {
    const j = JSON.parse(raw);
    if (j && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) res.items = j.items;
    else res.unreadable = true;
  } catch { res.unreadable = true; }
  return res;
}

/** 写批注：tmp + rename（同名原子替换；失败由调用方 diag，不影响面板） */
function mkWriteNotes(libPath, items, today) {
  const file = mkNotesFileOf(libPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  const body = JSON.stringify({ v: 1, updated: today, items: items });
  fs.writeFileSync(tmp, body, 'utf-8');
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body, 'utf-8'); }
}

/* ---------- v3.52.0 线索收藏 IO（<libPath>/.glean-marks/threads.json，随库走） ---------- */
function mkThreadsFileOf(libPath) {
  return path.join(String(libPath || ''), '.glean-marks', 'threads.json');
}

/** 读收藏：无文件 → 空（不是错误）；坏 JSON → { unreadable:true }（如实上报，不假装没收藏过） */
function mkReadThreads(libPath) {
  const res = { items: {}, unreadable: false };
  let raw = '';
  try { raw = fs.readFileSync(mkThreadsFileOf(libPath), 'utf-8'); } catch { return res; }
  try {
    const j = JSON.parse(raw);
    if (j && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) res.items = j.items;
    else res.unreadable = true;
  } catch { res.unreadable = true; }
  return res;
}

/** 写收藏：tmp + rename（同名原子替换；失败由调用方 diag，不影响面板） */
function mkWriteThreads(libPath, items, today) {
  const file = mkThreadsFileOf(libPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify({ v: 1, updated: today, items: items });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, body, 'utf-8');
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body, 'utf-8'); }
}

/* ---------- v3.54.0 回看账 IO（<libPath>/.glean-marks/review.json，随库走） ---------- */
function mkReviewFileOf(libPath) {
  return path.join(String(libPath || ''), '.glean-marks', 'review.json');
}

/** 读回看账：无文件 → 空（不是错误）；坏 JSON → { unreadable:true }（如实上报，不假装没回看过） */
function mkReadReview(libPath) {
  const res = { items: {}, unreadable: false };
  let raw = '';
  try { raw = fs.readFileSync(mkReviewFileOf(libPath), 'utf-8'); } catch { return res; }
  try {
    const j = JSON.parse(raw);
    if (j && j.items && typeof j.items === 'object' && !Array.isArray(j.items)) res.items = j.items;
    else res.unreadable = true;
  } catch { res.unreadable = true; }
  return res;
}

/** 写回看账：tmp + rename（同名原子替换；失败由调用方 diag，不影响漫游本身） */
function mkWriteReview(libPath, items, today) {
  const file = mkReviewFileOf(libPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify({ v: 1, updated: today, items: items });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, body, 'utf-8');
  try { fs.renameSync(tmp, file); } catch { fs.writeFileSync(file, body, 'utf-8'); }
}

/* ---------- v3.73.0（需求池 #33）改名前后的 md 清单 + 划线键迁移（IO 侧） ---------- */

/**
 * 收集「搬完后」那一侧的文件，并逐篇取出手上还活着的划线引文。
 * @param {string} libPath 库根
 * @param {{srcRel:string,newSrcRel:string}} pair 位移（旧 rel → 新 rel）
 * @param {boolean} isDir true=目录（递归整棵子树）；false=单个文件
 * @returns {{ pairs:Array, files:number, capped:boolean, skippedBig:number }}
 *   pairs 元素 { oldRel, newRel, quotes }；oldRel 由 links.shiftRels 反向换算单点推导
 *   （**不在本模块重写前缀规则**，与 v3.69 的漂移链同一份实现）。
 *   超 2MB / 超 3000 篇一律如实计数，不假装迁完（mkCollect 单篇 200 条上限同样计入 capped）。
 */
function mkShiftPairs(libPath, pair, isDir) {
  const links = require('../links/index');
  const out = { pairs: [], files: 0, capped: false, skippedBig: 0 };
  const oldOf = (rel) => {
    const back = links.shiftRels([rel], pair, false)[0];
    return back && back !== rel ? back : '';
  };
  const push = (f) => {
    if (out.files >= MK_MAX_FILES) { out.capped = true; return; }
    const oldRel = oldOf(f.rel);
    if (!oldRel) return; // 不在位移链上（理论上不会出现）：不猜
    out.files++;
    const text = mkReadDoc(f.abs, f.size);
    if (text == null) {
      out.skippedBig++;
      out.pairs.push({ oldRel: oldRel, newRel: f.rel, quotes: [] });
      return;
    }
    const r = mkCollect(text);
    if (r.truncated) out.capped = true;
    out.pairs.push({ oldRel: oldRel, newRel: f.rel, quotes: r.marks.map((m) => m.quote) });
  };
  if (isDir) {
    const rel = String(pair.newSrcRel || '');
    const depth = rel ? rel.split('/').length - 1 : 0;
    for (const f of walkDocs(libPath, rel, depth, [])) push(f);
  } else {
    const rel = String(pair.newSrcRel || '');
    if (!/\.(md|markdown)$/i.test(rel)) return out; // 划线只存在于 md/markdown
    const abs = path.join(libPath, rel);
    let size = 0;
    try { size = fs.statSync(abs).size; } catch { return out; }
    push({ rel: rel, abs: abs, size: size });
  }
  return out;
}

/**
 * 改名 / 搬动之后：把 <lib>/.glean-marks/ 四份落盘的身份键迁到新 rel 上。
 * 红线：① 字段结构不变，只换 key；② 幂等（旧键已不在 → changed=false、零写盘）；
 *      ③ 备份副本写在 opts.backupDir（**库目录之外**，调用方一般传 userData/marks-backup）；
 *      ④ 失败不抛给改名主流程——改名已经成功了，划线迁移坏了只能记日志。
 * @returns {{ ok:boolean, changed:boolean, moved:object, files:number, quotes:number,
 *            backup:string, capped:boolean, skippedBig:number, reason?:string, error?:string }}
 */
function mkShiftMarks(libPath, pair, isDir, opts) {
  const o = opts || {};
  const diag = typeof o.diag === 'function' ? o.diag : function () {};
  const res = {
    ok: true, changed: false, moved: { ledger: 0, notes: 0, review: 0, threads: 0 },
    files: 0, quotes: 0, backup: '', capped: false, skippedBig: 0,
  };
  if (!libPath || !pair || !pair.srcRel || !pair.newSrcRel || pair.srcRel === pair.newSrcRel) {
    res.ok = false; res.reason = 'pair';
    return res;
  }
  const L = mkReadLedger(libPath), N = mkReadNotes(libPath), R = mkReadReview(libPath), T = mkReadThreads(libPath);
  const anyKeys = [L, N, R, T].some((x) => x.items && Object.keys(x.items).length > 0);
  if (!anyKeys) { res.reason = 'empty'; return res; } // 这库还没有划线资产：不白扫正文
  const pr = mkShiftPairs(libPath, pair, isDir);
  res.files = pr.files; res.capped = pr.capped; res.skippedBig = pr.skippedBig;
  let quotes = 0;
  for (const p of pr.pairs) quotes += p.quotes.length;
  res.quotes = quotes;
  const out = mkShiftStores({ ledger: L.items, notes: N.items, review: R.items, threads: T.items }, pr.pairs);
  res.moved = out.moved; res.changed = out.changed;
  if (!out.changed) return res;
  // 落盘信封用的「今日」（刻意不写成 today = mkYmd(new Date()) 的字面：老门禁 v3460 的
  //   牙1 用那个字面做变异锚，且只 replace 第一处——本函数在它之前，一撞就把牙打偏）
  const stamp = mkYmd(new Date());
  // 备份先落（红线③）：内容 = 迁移**前**的四份原样，落库目录之外
  if (o.backupDir) {
    try {
      fs.mkdirSync(o.backupDir, { recursive: true });
      const file = path.join(o.backupDir, 'marks-shift-' + stamp + '-' + Date.now() + '.json');
      fs.writeFileSync(file, JSON.stringify({
        v: 1, at: new Date().toISOString(), libPath: libPath, pair: pair, isDir: !!isDir,
        ledger: L.items, notes: N.items, review: R.items, threads: T.items,
      }), 'utf-8');
      res.backup = file;
    } catch (err) {
      res.backupError = err && err.message ? err.message : String(err);
      diag('划线键迁移备份失败（继续迁移）: ' + res.backupError);
    }
  }
  try {
    if (out.moved.ledger) mkWriteLedger(libPath, out.ledger, stamp);
    if (out.moved.notes) mkWriteNotes(libPath, out.notes, stamp);
    if (out.moved.review) mkWriteReview(libPath, out.review, stamp);
    if (out.moved.threads) mkWriteThreads(libPath, out.threads, stamp);
  } catch (err) {
    res.ok = false;
    res.error = err && err.message ? err.message : String(err);
    diag('划线键迁移写盘失败: ' + res.error);
  }
  return res;
}

function mkClampLimit(v) {
  var n = Math.round(Number(v));
  if (!isFinite(n) || n <= 0) return MK_LIMIT_DEFAULT;
  return Math.max(1, Math.min(MK_LIMIT_MAX, n));
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch { } };

  // marks:list { libraryId?, kw?, color?, limit? } → { ok, code, message, data: { docs, total, ... } }
  //   v3.45.0：color 入参（''=全部 / rgbop=按色 / none=只看默认划线，其他值夹成 ''）；出参补回 color 字段（v3.44 回归修复）
  ipcMain.handle('marks:list', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: true, code: 'OK', message: '无库', data: mkEmptyData('还没有打开任何库') };
    if (mkIsSingleLib(lib)) {
      return { ok: true, code: 'OK', message: '单文件库不做划线聚合', data: mkEmptyData('单文件库不做跨文档划线聚合') };
    }
    const kw = String(a.kw == null ? '' : a.kw).trim().slice(0, 60);
    const color = mkNormColor(a.color); // v3.45.0：''=全部 / rgbop=按色 / none=只看默认划线
    const limit = mkClampLimit(a.limit);
    let files = [];
    try { files = mkSortDocs(walkDocs(lib.path, '', 0, [])); } catch (err) {
      diag('marks:list 目录遍历失败: ' + (err && err.message));
      return { ok: false, code: 1003, message: '本地读取失败', data: null };
    }
    const fileTotal = files.length;
    const scanned = Math.min(fileTotal, MK_MAX_FILES);
    let total = 0;
    let skippedBig = 0;
    let truncated = false;
    const docs = [];
    // v3.46.0：账本读取（一次），今日日期（本地）；扫描中 upsert，扫描后按需原子写回
    const today = mkYmd(new Date());
    const ledgerRead = mkReadLedger(lib.path);
    const ledger = ledgerRead.items;
    let ledgerDirty = false;
    // v3.49.0：批注一次读入（与账本同目录、同一把 key）；坏 JSON 如实上报但不拖垮面板
    const notesRead = mkReadNotes(lib.path);
    const notes = notesRead.items;
    // v3.52.0：收藏线索一次读入；seen 集合记本次扫描到的全部划线 key（算「还在库里几条」用）
    const threadsRead = mkReadThreads(lib.path);
    const threads = threadsRead.items;
    // v3.54.0：回看账一次读入（只读，不在这里写；写发生在漫游的 marks:reviewSet）
    const reviewRead = mkReadReview(lib.path);
    const review = reviewRead.items;
    const seen = Object.create(null);
    for (let i = 0; i < scanned; i++) {
      if (total >= MK_MAX_MARKS) { truncated = true; break; }
      const f = files[i];
      const text = mkReadDoc(f.abs, f.size);
      if (text == null) { skippedBig++; continue; }
      const r = mkCollect(text);
      if (r.truncated) truncated = true;
      // 记账在关键词/颜色过滤之前：筛色与搜索不能影响账本完整性（v3.45 过滤位置纪律的同一条）
      for (let z = 0; z < r.marks.length; z++) {
        const key = mkLedgerKey(f.rel, r.marks[z].quote);
        if (mkLedgerUpsert(ledger, key, today, r.marks[z].color)) ledgerDirty = true;
        seen[key] = 1; // v3.52.0：本次真在库里见到的（不算历史账本，删掉的划线不该算「还在」）
        // v3.49.0：批注同样在过滤之前挂上——否则「搜自己的想法」会搜不到（自己的话也是检索对象）
        const ne = mkNoteEntry(notes[key]);
        r.marks[z].note = ne ? ne.n : '';
        r.marks[z].noteDate = ne ? ne.d : '';
      }
      let marks = r.marks;
      if (kw) {
        marks = marks.filter(function (m) {
          return mkHitKw(m.quote, kw) || mkHitKw(m.before, kw) || mkHitKw(m.after, kw)
            || mkHitKw(m.note, kw)
            || mkHitKw(f.title, kw) || mkHitKw(f.rel, kw);
        });
      }
      // v3.45.0 按色筛选：在提取后、上限裁剪前过滤（筛过的结果才计入 3000/200 上限，大库筛色不丢结果）
      if (color) {
        marks = marks.filter(function (m) {
          return color === 'none' ? !m.color : m.color === color;
        });
      }
      if (!marks.length) continue;
      const room = MK_MAX_MARKS - total;
      if (marks.length > room) { marks = marks.slice(0, room); truncated = true; }
      total += marks.length;
      docs.push({
        rel: f.rel,
        title: f.title,
        date: f.date,
        mtime: Math.round(Number(f.mtime) || 0),
        marks: marks.map(function (m) {
          const mkKey = mkLedgerKey(f.rel, m.quote);
          const e = mkLedgerEntry(ledger[mkKey]);
          const re = mkReviewEntry(review[mkKey]);
          return {
            quote: m.quote, color: m.color || '', before: m.before, after: m.after, lineNo: m.lineNo, idx: m.idx,
            first: e ? e[0] : '',             // 首次收录（本地日期）；空 = 本次没记上账
            age: e ? mkDayDiff(e[0], today) : -1, // 距今天数；-1 = 未知（渲染层显示「—」）
            note: m.note || '',               // v3.49.0 我的批注（'' = 没写）
            noteDate: m.noteDate || '',       // 批注最后写入日期（本地）
            rv: re ? re[0] : '',              // v3.54.0 上次回看日（'' = 还没回看过）
            rc: re ? re[1] : 0,               // v3.54.0 回看次数（漫游降权用）
          };
        }),
      });
    }
    // 账本落盘：只有变化才写（同一天重复搜索/筛色不写盘）；失败只记日志，不影响本次返回
    let ledgerCapped = false;
    if (ledgerDirty) {
      try {
        const pruned = mkLedgerPrune(ledger, MK_LEDGER_MAX);
        ledgerCapped = Object.keys(pruned).length < Object.keys(ledger).length;
        mkWriteLedger(lib.path, pruned, today);
        if (ledgerCapped) {
          Object.keys(ledger).forEach(function (k) { delete ledger[k]; });
          Object.keys(pruned).forEach(function (k) { ledger[k] = pruned[k]; });
        }
      } catch (err) {
        diag('marks:list 账本落盘失败（划线年轮不可用，划线库本身不受影响）: ' + (err && err.message));
      }
    }
    const trimmed = mkTrimDocs(docs, limit);
    let shown = 0;
    for (const d of trimmed) shown += d.marks.length;
    const stats = mkLedgerStats(ledger, today);
    return {
      ok: true,
      code: 'OK',
      message: '',
      data: {
        docs: trimmed,
        total: shown,
        docCount: trimmed.length,
        matched: total,
        scanned,
        fileTotal,
        skippedBig,
        truncated: truncated || shown < total,
        limit,
        // v3.46.0 划线年轮：账本口径如实下发（first=本机首次见到日，不是原始划线时刻）
        ledger: {
          total: stats.total,
          newThisWeek: stats.newThisWeek,
          firstDay: stats.firstDay,
          today: today,
          weekStart: stats.weekStart,
          capped: ledgerCapped,
          unreadable: !!ledgerRead.unreadable,
        },
        // v3.49.0 划线批注：条数 + 坏文件如实上报（批注读不出来不影响划线列表本身）
        noteTotal: mkNoteCount(notes),
        notesUnreadable: !!notesRead.unreadable,
        // v3.52.0 线索收藏：列表 + alive（按本次扫描真见到的算）+ 扫描截断时如实标 partial
        // v3.53.0 收藏线索出口：kw 同时筛收藏（词或标题命中），面板搜索框与 MCP kw 同一条路
        threads: mkThreadList(threads, seen, kw),
        threadsUnreadable: !!threadsRead.unreadable,
        threadsPartial: !!(truncated || shown < total),
        // v3.54.0 回看账：回看过几条 + 坏文件如实上报（读不出来不影响划线列表本身）
        reviewTotal: mkReviewCount(review),
        reviewUnreadable: !!reviewRead.unreadable,
      },
    };
  });

  // marks:noteSet { libraryId?, rel, quote, note } → { ok, code, message, data: { note, noteDate, noteTotal, saved } }
  //   v3.49.0 划线批注：空 note = 删除那一条；只写 <lib>/.glean-marks/notes.json，**绝不改正文**
  ipcMain.handle('marks:noteSet', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: false, code: 1002, message: '还没有打开任何库', data: null };
    if (mkIsSingleLib(lib)) return { ok: false, code: 1002, message: '单文件库不支持划线批注', data: null };
    const rel = String(a.rel == null ? '' : a.rel).trim();
    // quote 必须过与列表同一条规范化（折叠空白 + 200 字截断）：否则同一句会算出两把 key、批注挂不上
    const quote = mkStripQuote(a.quote);
    if (!rel || !quote) return { ok: false, code: 1002, message: '缺少划线位置（rel/quote）', data: null };
    if (rel.indexOf('..') >= 0 || rel.indexOf('\u0000') >= 0 || path.isAbsolute(rel)) {
      return { ok: false, code: 1003, message: '路径越界，已拒绝', data: null };
    }
    const today = mkYmd(new Date());
    const notesRead = mkReadNotes(lib.path);
    const items = notesRead.items;
    const res = mkNoteSet(items, mkLedgerKey(rel, quote), a.note, today);
    if (res.changed) {
      try {
        mkWriteNotes(lib.path, mkNotePrune(items, MK_NOTE_ENTRIES_MAX), today);
      } catch (err) {
        diag('marks:noteSet 落盘失败（批注没存上，正文不受影响）: ' + (err && err.message));
        return { ok: false, code: 1003, message: '本地写入失败（批注没存上）', data: null };
      }
    }
    return {
      ok: true,
      code: 'OK',
      message: '',
      data: {
        note: res.text,
        noteDate: res.text ? today : '',
        noteTotal: mkNoteCount(items),
        saved: !!res.changed,
        deleted: !!res.deleted,
        max: MK_NOTE_MAX,
        unreadable: !!notesRead.unreadable,
      },
    };
  });

  // marks:threadSet { libraryId?, op:'save'|'del', term, title?, rows?:[[rel,quote],...] }
  //   v3.52.0 线索沉淀：op=save 收藏/更新/改名，op=del 取消收藏；只写 <lib>/.glean-marks/threads.json
  ipcMain.handle('marks:threadSet', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: false, code: 1002, message: '还没有打开任何库', data: null };
    if (mkIsSingleLib(lib)) return { ok: false, code: 1002, message: '单文件库不支持收藏线索', data: null };
    const term = mkThreadTerm(a.term);
    if (!term) return { ok: false, code: 1002, message: '缺少线索词', data: null };
    const op = String(a.op == null ? 'save' : a.op) === 'del' ? 'del' : 'save';
    const today = mkYmd(new Date());
    const read = mkReadThreads(lib.path);
    const items = read.items;
    let res;
    if (op === 'del') {
      res = mkThreadDel(items, term);
    } else {
      if (a.rows != null && !Array.isArray(a.rows)) return { ok: false, code: 1002, message: '条目必须是数组', data: null };
      res = mkThreadSave(items, term, a.title, a.rows, today);
    }
    if (res.changed) {
      try {
        mkWriteThreads(lib.path, mkThreadPrune(items, MK_THREAD_MAX), today);
      } catch (err) {
        diag('marks:threadSet 落盘失败（收藏没存上，正文不受影响）: ' + (err && err.message));
        return { ok: false, code: 1003, message: '本地写入失败（收藏没存上）', data: null };
      }
    }
    return {
      ok: true,
      code: 'OK',
      message: '',
      data: {
        op: op,
        id: res.id,
        term: term,
        title: op === 'del' ? '' : res.title,
        saved: res.saved || 0,
        cut: !!res.cut,
        changed: !!res.changed,
        created: !!res.created,
        deleted: !!res.deleted,
        total: Object.keys(items).length,
        max: MK_THREAD_MAX,
        rowsMax: MK_THREAD_ROWS_MAX,
        unreadable: !!read.unreadable,
      },
    };
  });

  // marks:reviewSet { libraryId?, items:[{rel,quote,color?}|[rel,quote,color?], ...] }
  //   → { ok, code, message, data: { marked, dropped, total, capped, batchMax, unreadable } }
  //   v3.54.0 回看账：漫游把「这次真显示给你看的」批量上报一次，落 <lib>/.glean-marks/review.json。
  //   **绝不改正文**；同一句同一天重复上报只加次数、日期不动（渲染层已按会话去重，这里再兜一层）。
  //   v3.98.0：条目可带第三位 color（'' / none / r g b o p），只落盘不参与权重；不带色时保留账上旧色。
  ipcMain.handle('marks:reviewSet', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: false, code: 1002, message: '还没有打开任何库', data: null };
    if (mkIsSingleLib(lib)) return { ok: false, code: 1002, message: '单文件库不做回看记账', data: null };
    const today = mkYmd(new Date());
    const read = mkReadReview(lib.path);
    const items = read.items;
    const src = Array.isArray(a.items) ? a.items : [];
    const batchMax = Math.min(MK_REVIEW_BATCH_MAX, src.length);
    let marked = 0;
    let dropped = 0;
    for (let i = 0; i < batchMax; i++) {
      const r = src[i];
      let rel = '';
      let quoteRaw = '';
      let colorRaw = '';
      if (Array.isArray(r)) { rel = r[0]; quoteRaw = r[1]; colorRaw = r[2]; }
      else if (r && typeof r === 'object') { rel = r.rel; quoteRaw = r.quote; colorRaw = r.color; }
      rel = String(rel == null ? '' : rel).trim();
      // quote 必须过与列表同一条规范化（折叠空白 + 200 字截断）：否则同一句算出两把 key、账对不上
      const quote = mkStripQuote(quoteRaw);
      if (!rel || !quote) { dropped++; continue; }
      if (rel.indexOf('..') >= 0 || rel.indexOf('\u0000') >= 0 || path.isAbsolute(rel)) { dropped++; continue; }
      const res = mkReviewSeen(items, mkLedgerKey(rel, quote), today, colorRaw);
      if (res.changed) marked++;
    }
    if (marked) {
      try {
        mkWriteReview(lib.path, mkReviewPrune(items, MK_REVIEW_MAX), today);
      } catch (err) {
        diag('marks:reviewSet 落盘失败（回看账没记上，漫游照常）: ' + (err && err.message));
        return { ok: false, code: 1003, message: '本地写入失败（回看账没记上）', data: null };
      }
    }
    return {
      ok: true,
      code: 'OK',
      message: '',
      data: {
        marked: marked,
        dropped: dropped,
        total: mkReviewCount(items),
        capped: src.length > batchMax,
        batchMax: MK_REVIEW_BATCH_MAX,
        unreadable: !!read.unreadable,
      },
    };
  });
  diag('marks 模块已挂载（4 通道：marks:list / marks:noteSet / marks:threadSet / marks:reviewSet）');
  return { channels: ['marks:list', 'marks:noteSet', 'marks:threadSet', 'marks:reviewSet'] };
}

module.exports = {
  register,
  mkMaskInlineCode,
  mkStripQuote,
  mkMarksInLine,
  mkCollect,
  mkHitKw,
  mkNormColor,
  mkTrimDocs,
  mkSortDocs,
  mkClampLimit,
  mkIsSingleLib,
  // v3.46.0 划线年轮（时间账）——门禁与探针直接 require 真跑
  mkYmd, mkYmdDate, mkDayDiff, mkLedgerKey, mkLedgerEntry, mkLedgerUpsert, mkLedgerPrune,
  mkWeekStart, mkLedgerStats,
  mkLedgerFileOf, mkReadLedger, mkWriteLedger,
  // v3.49.0 划线批注——门禁与探针直接 require 真跑
  mkNoteNorm, mkNoteEntry, mkNoteSet, mkNoteCount, mkNotePrune,
  mkNotesFileOf, mkReadNotes, mkWriteNotes,
  // v3.52.0 线索沉淀（收藏/命名/再打开）——门禁与探针直接 require 真跑
  mkThreadTerm, mkThreadTitle, mkThreadId, mkThreadRows, mkThreadEntry,
  mkThreadSave, mkThreadDel, mkThreadAlive, mkThreadList, mkThreadPrune,
  mkThreadsFileOf, mkReadThreads, mkWriteThreads,
  // v3.54.0 回看账（漫游按节奏翻）——门禁与探针直接 require 真跑
  mkReviewEntry, mkReviewSeen, mkReviewCount, mkReviewPrune, mkReviewMerge,
  mkReviewFileOf, mkReadReview, mkWriteReview,
  // v3.73.0 划线身份键随改名/搬动迁移（需求池 #33）——门禁与探针直接 require 真跑
  mkShiftStores, mkShiftMarks,
  CONST: { MK_QUOTE_MAX, MK_CTX, MK_MAX_PER_DOC, MK_MAX_DOC_BYTES, MK_MAX_FILES, MK_MAX_MARKS, MK_LIMIT_DEFAULT, MK_LIMIT_MAX, MK_LEDGER_MAX, MK_NOTE_MAX, MK_NOTE_ENTRIES_MAX, MK_THREAD_MAX, MK_THREAD_ROWS_MAX, MK_THREAD_TEXT_MAX, MK_REVIEW_MAX, MK_REVIEW_BATCH_MAX },
};
