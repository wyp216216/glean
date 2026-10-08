'use strict';
/* ==================================================================
   v2.13 M1.1：Glean 工具实现（tools/glean-tools.js）
   由 mcp-server.js L12-198 抽取而来（方案见 docs/v2.13 主进程方案 §5.4 / §5.4.1）。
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

  // ---------- MCP 工具集（只读 + append_diary，边界见 docs/v2/12 §5.3） ----------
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
      { name: 'append_diary', description: '向 Glean 某天的日记追加一段内容（默认今天；文件不存在会用模板创建）。唯一的写入口，只追加不修改已有内容',
        inputSchema: { type: 'object', properties: { content: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，缺省今天' } }, required: ['content'] } },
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
      default:
        return null; // 未知工具 → JSON-RPC error
    }
  }

  // walk / absOf / textResult 留在闭包内，不外露
  return { toolDefs, callTool, listDocs, readDoc, searchDocs, resolveDoc, diaryEntries, ensureDiary, todayISO };
}

module.exports = { createGleanTools };
