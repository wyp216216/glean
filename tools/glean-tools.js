'use strict';
/* ==================================================================
   v2.13 M1.1：Glean 工具实现（tools/glean-tools.js）
   由 mcp-server.js L12-198 抽取而来（方案见 docs/v2.13/主进程方案 §5.4 / §5.4.1）。
   本步「只搬不改」：逻辑、文案、错误码、数字与原实现逐字一致。
   - 显式依赖注入：createGleanTools({ activeLib, settings, diag })
   - 不接受整个 payload；仅取真正用到的三项
   - 不得 require('electron')（M2.1 会从 GUI 主进程 require 本文件）
   - 返回超集：除 toolDefs / callTool 外，另导出 runCli 所需的
     listDocs / readDoc / searchDocs / resolveDoc / diaryEntries / ensureDiary / todayISO
   ================================================================== */
const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN']);
const MAX_DEPTH = 8;
const DIARY_DIR = '日记';
const DIARY_RE = /^日记\/(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$/;

/* V3_MEETING_BEGIN */
// ===== v3.0 批 8c（REQ-2401 会议纪要行动项）：纯函数区 =====
// ★ 硬约束（主理人裁决心口径）：产出的行必须被 main.js **既有** checkbox 扫描器原样解析回来 ——
//   TODO_LINE_RE `^\s*[-*]\s+\[( |x|X)\]\s+` / TODO_DUE_RE `截止\s*(\d{4}-\d{2}-\d{2})` /
//   TODO_MENTION_RE `@([^\s@，。、,;；]+)` / scope 由「待办」小节标题标注 meeting_todo_section。
//   **不许改解析器去迁就这里的写法**；门禁 _check_v3_meeting.js A 段两边都真跑、逐字段比对。
// ★ 本区零 fs / 零 electron：读盘写盘归调用方（createGleanTools 的 callTool）。
// ★ 行动项**不做卡片**：载体是 todos 表的行，CARD_TYPES 不得出现 action。
const MEET_TODO_HEAD_RE = /^#{1,6}\s*(待办|待办事项|Action|TODO)/i; // 与 main.js TODO_SECTION_HEAD_RE 同集
const MEET_HEAD_RE = /^(#{1,6})\s*/;
const MEET_FENCE_RE = /^\s*(```|~~~)/;
const MEET_DUE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// 拒绝文案里的「判定依据」—— 与渲染层 meetingLooksLikeMinutes 的那句**逐字节相同**
// （门禁 A11 比对；用户被拒后要知道该补什么，不能只说「不像」）。
const MEET_MIN_CRITERIA = '判定依据：需至少满足一项 —— ①「| 参与人 | 姓名 |」表格行；'
  + '②「**标签：** 会议…」标签行；③ 同时有「## 议题」与「## 结论与决议」小节。';

/**
 * 行动项行（格式与会议模板示例行逐字节同口径）：
 *   `- [ ] 事项描述 @负责人 截止 YYYY-MM-DD`（负责人 / 截止可缺）
 * @param {{text?:string, owner?:string, due?:string}} item
 * @returns {string} 行文本；事项为空 → ''（绝不产出裸 `- [ ] `，那会被扫成一条空待办）
 */
function meetingActionLine(item) {
  const it = (item && typeof item === 'object') ? item : {};
  const clean = (v) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const text = clean(it.text);
  if (!text) return '';
  let line = '- [ ] ' + text;
  const owner = clean(it.owner).replace(/^@+/, '');
  if (owner) line += ' @' + owner;
  const due = clean(it.due);
  if (MEET_DUE_RE.test(due)) line += ' 截止 ' + due;
  return line;
}

/**
 * 「待办」小节范围：[head, end) —— end = 下一个同级或更高级标题（或文末）。
 * 标题识别跳过代码围栏（与 main.js 扫描器同口径：围栏里的 ## 不是标题）。
 * @returns {{head:number,end:number,level:number}|null} 没有待办小节 → null
 */
function meetingSectionRange(lines) {
  const arr = Array.isArray(lines) ? lines : [];
  let head = -1;
  let level = 0;
  let fence = false;
  for (let i = 0; i < arr.length; i++) {
    const ln = String(arr[i] == null ? '' : arr[i]);
    if (MEET_FENCE_RE.test(ln)) fence = !fence;
    if (fence) continue;
    const h = MEET_HEAD_RE.exec(ln);
    if (!h) continue;
    const lv = h[1].length;
    if (head >= 0) {
      if (lv <= level) return { head: head, end: i, level: level };
      continue;
    }
    if (MEET_TODO_HEAD_RE.test(ln)) { head = i; level = lv; }
  }
  return head < 0 ? null : { head: head, end: arr.length, level: level };
}

/**
 * 只往「待办」小节**末尾追加**行动项：既有行逐字保留、其他段 byte 级不动、绝不覆盖整篇。
 * 没有待办小节 → 在文末新建（不塞进无关段落）。
 * 抽不出（空数组 / 全是空事项）→ ok:false 且 text 与输入**逐字节相同**（不许写空行）。
 * @param {string} raw 文档正文
 * @param {Array<{text?:string,owner?:string,due?:string}>} items
 * @returns {{ok:boolean,created?:boolean,text:string,added:number,reason?:string}}
 */
function meetingAppendActions(raw, items) {
  const src = String(raw == null ? '' : raw);
  const list = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    const one = meetingActionLine(it);
    if (one) list.push(one);
  }
  if (!list.length) return { ok: false, reason: 'empty', text: src, added: 0 };
  const lines = src.split('\n');
  const rng = meetingSectionRange(lines);
  const out = [];
  if (!rng) {
    for (const ln of lines) out.push(ln);
    while (out.length && out[out.length - 1].trim() === '') out.pop();
    out.push('', '## 待办', '');
    for (const ln of list) out.push(ln);
    out.push('');
    return { ok: true, created: true, text: out.join('\n'), added: list.length };
  }
  // 插入点 = 小节内最后一条非空行之后（空小节则紧跟标题下一行）
  let ins = rng.head + 1;
  for (let i = rng.head + 1; i < rng.end; i++) {
    if (String(lines[i] == null ? '' : lines[i]).trim() !== '') ins = i + 1;
  }
  for (let i = 0; i < ins; i++) out.push(lines[i]);
  for (const ln of list) out.push(ln);
  for (let i = ins; i < lines.length; i++) out.push(lines[i]);
  return { ok: true, created: false, text: out.join('\n'), added: list.length };
}

/**
 * 文档类型判定：只给「会议纪要」写行动项（别的文档一律拒绝）。
 * 三处签名任一命中即认：参与人表格行 / 会议类标签 / 议题 + 结论与决议双段。
 * @param {string} raw 文档正文
 * @returns {boolean}
 */
function meetingIsMinutes(raw) {
  const head = String(raw == null ? '' : raw).slice(0, 1200);
  if (!/^\s*#\s+\S/m.test(head)) return false;
  if (/\|\s*参与人\s*\|/.test(head)) return true;
  if (/\*\*标签：\*\*\s*会议/.test(head)) return true;
  if (/^#{1,6}\s*议题\s*$/m.test(head) && /^#{1,6}\s*(结论与决议|结论|决议)\s*$/m.test(head)) return true;
  return false;
}

/**
 * 交给模型的正文长度上限（字符数；UTF-16 code unit 口径，与 String#length / slice 一致）。
 * 12000 是「一份正常周会纪要远用不到、超了就该提醒」的经验值，不是模型硬上限。
 */
const MEET_PROMPT_LIMIT = 12000;

/**
 * 交给模型的正文 —— **截断必须告知**（不许静默降级：后段行动项漏了，用户得知道）。
 * 未超限 → text 与原文**逐字节相同**（不加省略号、不 trim、不改行尾）；
 * 超限 → text 只含前 limit 字，truncated:true，totalChars 报原文全长。
 * @param {string} raw 文档正文
 * @param {number} [limit] 上限，缺省 MEET_PROMPT_LIMIT
 * @returns {{text:string, truncated:boolean, totalChars:number, limit:number}}
 */
function meetingPromptBody(raw, limit) {
  const src = String(raw == null ? '' : raw);
  const n = (typeof limit === 'number' && isFinite(limit) && limit > 0)
    ? Math.floor(limit) : MEET_PROMPT_LIMIT;
  const totalChars = src.length;
  if (totalChars <= n) return { text: src, truncated: false, totalChars: totalChars, limit: n };
  return { text: src.slice(0, n), truncated: true, totalChars: totalChars, limit: n };
}
/* V3_MEETING_END */

function createGleanTools({ activeLib, settings, diag }) {
  // ---------- 文件系统扫描（独立实现，与 GUI 的 scanTree 互不依赖） ----------
  function walk(root, rel, depth, out) {
    if (depth > MAX_DEPTH || out.length >= 5000) return;
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        walk(root, childRel, depth + 1, out);
      } else if (e.isFile() && /\.(md|markdown|txt)$/i.test(e.name)) {
        let mtime = 0;
        try { mtime = fs.statSync(path.join(root, childRel)).mtimeMs; } catch {}
        out.push({ rel: childRel, mtime });
      }
    }
  }

  function listDocs() {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) return [];
    const out = [];
    walk(lib.path, '', 0, out);
    return out;
  }

  function absOf(rel) {
    const lib = activeLib();
    if (!lib) return null;
    const p = path.resolve(lib.path, rel);
    const root = path.resolve(lib.path);
    if (p !== root && !p.startsWith(root + path.sep)) return null; // 越库防护
    return p;
  }

  function readDoc(rel) {
    const abs = absOf(rel);
    if (!abs || !fs.existsSync(abs)) return null;
    try { return fs.readFileSync(abs, 'utf-8'); } catch { return null; }
  }

  // rel / 标题 / 文件名（不含扩展名）三种寻址（v2.10 D3：同步认 txt）
  function resolveDoc(key) {
    const k = String(key || '').trim().replace(/\\/g, '/').replace(/\.(md|markdown|txt)$/i, '');
    if (!k) return null;
    const docs = listDocs();
    let hit = docs.find((d) => d.rel === k || d.rel === k + '.md' || d.rel === k + '.txt');
    if (hit) return hit;
    const base = k.split('/').pop();
    hit = docs.find((d) => d.rel.split('/').pop().replace(/\.(md|markdown|txt)$/i, '') === base);
    return hit || null;
  }

  function searchDocs(kw, fulltext) {
    const k = String(kw || '').trim().toLowerCase();
    if (!k) return [];
    const hits = [];
    for (const d of listDocs()) {
      const nameHit = d.rel.toLowerCase().includes(k);
      let snippet = '';
      if (!nameHit || fulltext) {
        const raw = readDoc(d.rel);
        if (!raw) continue;
        const lower = raw.toLowerCase();
        const idx = lower.indexOf(k);
        if (idx < 0) { if (!nameHit) continue; } else {
          const start = Math.max(0, idx - 30);
          snippet = raw.slice(start, idx + k.length + 60).replace(/\s+/g, ' ');
        }
      }
      hits.push({ rel: d.rel, mtime: d.mtime, snippet });
      if (hits.length >= 30) break;
    }
    return hits;
  }

  function diaryEntries() {
    return listDocs()
      .map((d) => { const m = DIARY_RE.exec(d.rel); return m ? { rel: d.rel, date: m[3], mtime: d.mtime } : null; })
      .filter(Boolean)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  function ensureDiary(dateISO, template) {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateISO || ''));
    if (!m) return { ok: false, error: '日期不合法，需 YYYY-MM-DD' };
    const rel = '日记/' + m[1] + '/' + m[1] + '-' + m[2] + '/' + dateISO + '.md';
    const abs = path.join(lib.path, rel);
    if (!fs.existsSync(abs)) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const wd = '日一二三四五六'[d.getDay()];
      const tpl = template == null
        ? '# {{date}} {{weekday}}\n\n## 今日\n\n## 摘录\n\n## 相关\n'
        : template;
      const content = String(tpl)
        .replace(/\{\{date\}\}/g, dateISO)
        .replace(/\{\{weekday\}\}/g, '周' + wd);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf-8');
    }
    return { ok: true, rel, abs };
  }

  function todayISO() {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  // ---------- MCP 工具集（只读 + 两个只追加写入口：append_diary / meeting_extract_actions，边界见 docs/v2/12 §5.3） ----------
  function toolDefs() {
    return [
      { name: 'list_docs', description: '列出 Glean 当前文档库的全部文档（md / txt，相对路径 + 修改时间）',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'search_notes', description: '按关键词搜索 Glean 摘抄库（默认搜文件名，fulltext=true 时同时搜正文），返回命中片段',
        inputSchema: { type: 'object', properties: { query: { type: 'string' }, fulltext: { type: 'boolean' } }, required: ['query'] } },
      { name: 'read_note', description: '读取 Glean 库内指定文档全文。path 支持相对路径、文件名或标题',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      { name: 'recent_notes', description: 'Glean 库内最近修改的 N 篇文档（默认 10）',
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
      { name: 'list_diary', description: '列出 Glean 日记（日记/YYYY/YYYY-MM/ 目录下按日期命名的文档）',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'append_diary', description: '向 Glean 某天的日记追加一段内容（默认今天；文件不存在会用模板创建）。只追加不修改已有内容',
        inputSchema: { type: 'object', properties: { content: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，缺省今天' } }, required: ['content'] } },
      // v3.0 批 8c（REQ-2401）：会议纪要行动项 —— 只追加到「待办」小节末尾，非会议纪要拒绝
      { name: 'meeting_extract_actions', description: '把模型抽出的行动项追加到某份**会议纪要**的「待办」小节末尾（只追加，不改既有行、不动其他段；非会议纪要一律拒绝）',
        inputSchema: { type: 'object', properties: {
          rel: { type: 'string', description: '会议纪要文档的相对路径' },
          items: { type: 'array', description: '行动项数组；每条 { text, owner?, due? }，due 用 YYYY-MM-DD',
            items: { type: 'object', properties: { text: { type: 'string' }, owner: { type: 'string' }, due: { type: 'string' } }, required: ['text'] } },
        }, required: ['rel', 'items'] } },
    ];
  }

  function textResult(t) { return { content: [{ type: 'text', text: String(t) }] }; }

  function callTool(name, args) {
    args = args || {};
    switch (name) {
      case 'list_docs': {
        const docs = listDocs();
        return textResult(docs.length
          ? '共 ' + docs.length + ' 篇：\n' + docs.map((d) => d.rel).join('\n')
          : '（当前库没有文档或未选择文档库）');
      }
      case 'search_notes': {
        const hits = searchDocs(args.query, !!args.fulltext);
        return textResult(hits.length
          ? hits.map((h) => '- ' + h.rel + (h.snippet ? '\n  …' + h.snippet + '…' : '')).join('\n')
          : '没有匹配结果');
      }
      case 'read_note': {
        const hit = resolveDoc(args.path);
        if (!hit) return textResult('未找到文档：' + args.path);
        const raw = readDoc(hit.rel);
        return textResult(raw == null ? '读取失败：' + hit.rel : raw);
      }
      case 'recent_notes': {
        const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
        const docs = listDocs().sort((a, b) => b.mtime - a.mtime).slice(0, limit);
        return textResult(docs.length ? docs.map((d) => d.rel).join('\n') : '（空）');
      }
      case 'list_diary': {
        const list = diaryEntries();
        return textResult(list.length
          ? '共 ' + list.length + ' 篇：\n' + list.map((d) => d.rel).join('\n')
          : '（还没有日记；日记放在库内 日记/YYYY/YYYY-MM/ 目录）');
      }
      case 'append_diary': {
        const content = String(args.content || '').trim();
        if (!content) return textResult('content 不能为空');
        const date = args.date ? String(args.date) : todayISO();
        const r = ensureDiary(date, (settings && settings.diaryTemplate) || null);
        if (!r.ok) return textResult('失败：' + r.error);
        const stamp = new Date().toTimeString().slice(0, 5);
        try {
          fs.appendFileSync(r.abs, '\n\n## ' + stamp + ' 记录\n\n' + content + '\n', 'utf-8');
        } catch (err) {
          return textResult('追加失败：' + err.message);
        }
        return textResult('已追加到 ' + r.rel + '（' + stamp + ' 段）');
      }
      case 'meeting_extract_actions': {
        const rel = String(args.rel || '').trim();
        if (!rel) return textResult('rel 不能为空');
        const hit = resolveDoc(rel);
        if (!hit) return textResult('未找到文档：' + rel);
        const raw = readDoc(hit.rel);
        if (raw == null) return textResult('读取失败：' + hit.rel);
        // 先判类型：非会议纪要一律拒绝（绝不往技术笔记 / 正文里写行动项）
        if (!meetingIsMinutes(raw)) {
          return textResult('拒绝：' + hit.rel + ' 不像会议纪要，未改动文件。' + MEET_MIN_CRITERIA
            + ' 补齐后再试。');
        }
        const res = meetingAppendActions(raw, args.items);
        if (!res.ok) return textResult('没抽到行动项（正文里没有可执行的决议）—— 未改动文件');
        const abs = absOf(hit.rel);
        if (!abs) return textResult('路径越界，拒绝写入：' + hit.rel);
        try {
          fs.writeFileSync(abs, res.text, 'utf-8');
        } catch (err) {
          return textResult('写入失败：' + ((err && err.message) || String(err)));
        }
        return textResult('已追加 ' + res.added + ' 条行动项到 ' + hit.rel
          + (res.created ? '（文末新建了「## 待办」小节）' : ' 的「## 待办」小节末尾'));
      }
      default:
        return null; // 未知工具 → JSON-RPC error
    }
  }

  // walk / absOf / textResult 留在闭包内，不外露
  return { toolDefs, callTool, listDocs, readDoc, searchDocs, resolveDoc, diaryEntries, ensureDiary, todayISO };
}

// v3.0 批 8c：行动项纯函数另导出（门禁沙箱实跑同一段源码；也便于别处复用同一口径）
module.exports = {
  createGleanTools, meetingActionLine, meetingSectionRange, meetingAppendActions, meetingIsMinutes,
  meetingPromptBody, MEET_PROMPT_LIMIT,
};
