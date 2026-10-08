'use strict';
/* ==================================================================
   v2.4 F3+F4：Glean MCP stdio 服务 + CLI（mcp-server.js）
   由 main.js 无头分支调用：Glean.exe --glean-mcp（MCP）｜ --glean-cli ...（CLI）
   - 不建窗口、不占单实例锁，可与 GUI 并存（只读为主，写入仅限日记追加）
   - MCP：newline-delimited JSON-RPC 2.0，工具集见 TOOLS
   - 安全：所有路径经 safeJoin 限定在当前库内；无删除/任意写工具
   ================================================================== */
const fs = require('fs');
const path = require('path');

const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN']);
const MAX_DEPTH = 8;
const DIARY_DIR = '日记';
const DIARY_RE = /^日记\/(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$/;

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

function listDocs(payload) {
  const lib = payload.activeLib();
  if (!lib || !fs.existsSync(lib.path)) return [];
  const out = [];
  walk(lib.path, '', 0, out);
  return out;
}

function absOf(payload, rel) {
  const lib = payload.activeLib();
  if (!lib) return null;
  const p = path.resolve(lib.path, rel);
  const root = path.resolve(lib.path);
  if (p !== root && !p.startsWith(root + path.sep)) return null; // 越库防护
  return p;
}

function readDoc(payload, rel) {
  const abs = absOf(payload, rel);
  if (!abs || !fs.existsSync(abs)) return null;
  try { return fs.readFileSync(abs, 'utf-8'); } catch { return null; }
}

// rel / 标题 / 文件名（不含扩展名）三种寻址（v2.10 D3：同步认 txt）
function resolveDoc(payload, key) {
  const k = String(key || '').trim().replace(/\\/g, '/').replace(/\.(md|markdown|txt)$/i, '');
  if (!k) return null;
  const docs = listDocs(payload);
  let hit = docs.find((d) => d.rel === k || d.rel === k + '.md' || d.rel === k + '.txt');
  if (hit) return hit;
  const base = k.split('/').pop();
  hit = docs.find((d) => d.rel.split('/').pop().replace(/\.(md|markdown|txt)$/i, '') === base);
  return hit || null;
}

function searchDocs(payload, kw, fulltext) {
  const k = String(kw || '').trim().toLowerCase();
  if (!k) return [];
  const hits = [];
  for (const d of listDocs(payload)) {
    const nameHit = d.rel.toLowerCase().includes(k);
    let snippet = '';
    if (!nameHit || fulltext) {
      const raw = readDoc(payload, d.rel);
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

function diaryEntries(payload) {
  return listDocs(payload)
    .map((d) => { const m = DIARY_RE.exec(d.rel); return m ? { rel: d.rel, date: m[3], mtime: d.mtime } : null; })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

function ensureDiary(payload, dateISO, template) {
  const lib = payload.activeLib();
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

function callTool(payload, name, args) {
  args = args || {};
  switch (name) {
    case 'list_docs': {
      const docs = listDocs(payload);
      return textResult(docs.length
        ? '共 ' + docs.length + ' 篇：\n' + docs.map((d) => d.rel).join('\n')
        : '（当前库没有文档或未选择文档库）');
    }
    case 'search_notes': {
      const hits = searchDocs(payload, args.query, !!args.fulltext);
      return textResult(hits.length
        ? hits.map((h) => '- ' + h.rel + (h.snippet ? '\n  …' + h.snippet + '…' : '')).join('\n')
        : '没有匹配结果');
    }
    case 'read_note': {
      const hit = resolveDoc(payload, args.path);
      if (!hit) return textResult('未找到文档：' + args.path);
      const raw = readDoc(payload, hit.rel);
      return textResult(raw == null ? '读取失败：' + hit.rel : raw);
    }
    case 'recent_notes': {
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
      const docs = listDocs(payload).sort((a, b) => b.mtime - a.mtime).slice(0, limit);
      return textResult(docs.length ? docs.map((d) => d.rel).join('\n') : '（空）');
    }
    case 'list_diary': {
      const list = diaryEntries(payload);
      return textResult(list.length
        ? '共 ' + list.length + ' 篇：\n' + list.map((d) => d.rel).join('\n')
        : '（还没有日记；日记放在库内 日记/YYYY/YYYY-MM/ 目录）');
    }
    case 'append_diary': {
      const content = String(args.content || '').trim();
      if (!content) return textResult('content 不能为空');
      const date = args.date ? String(args.date) : todayISO();
      const r = ensureDiary(payload, date, (payload.settings && payload.settings.diaryTemplate) || null);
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

// ---------- MCP stdio 主循环 ----------
function runMcp(payload) {
  let buf = '';
  // io 可注入（测试用 PassThrough），缺省用真实 stdio
  const inp = payload.stdin || process.stdin;
  const out = payload.stdout || process.stdout;
  const write = (obj) => { out.write(JSON.stringify(obj) + '\n'); };
  const lib = payload.activeLib();
  payload.diag && payload.diag('MCP 启动 lib=' + (lib ? lib.path : '(无)'));

  inp.setEncoding('utf8');
  inp.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      handleMsg(msg);
    }
  });
  inp.on('end', () => { try { app0.exit(0); } catch { process.exit(0); } });

  function handleMsg(msg) {
    const id = msg && msg.id !== undefined ? msg.id : null;
    const method = msg && msg.method;
    if (!method) return; // response/unknown → 忽略
    if (String(method).startsWith('notifications/')) return;
    switch (method) {
      case 'initialize':
        write({ jsonrpc: '2.0', id, result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'glean', version: payload.version || '0.0.0' },
        } });
        return;
      case 'ping':
        write({ jsonrpc: '2.0', id, result: {} });
        return;
      case 'tools/list':
        write({ jsonrpc: '2.0', id, result: { tools: toolDefs() } });
        return;
      case 'tools/call': {
        const p = msg.params || {};
        const r = callTool(payload, p.name, p.arguments);
        if (r) write({ jsonrpc: '2.0', id, result: r });
        else write({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知工具：' + p.name } });
        return;
      }
      default:
        write({ jsonrpc: '2.0', id, error: { code: -32601, message: '方法不存在：' + method } });
    }
  }
  // Electron 主进程常驻：stdin 结束前不退出
  const app0 = require('electron').app;
}

// ---------- CLI ----------
function runCli(payload, argv) {
  const idx = argv.indexOf('--glean-cli');
  const args = argv.slice(idx + 1).filter((a) => a !== '--json');
  const cmd = args.shift() || 'help';
  const out = (s) => process.stdout.write(String(s) + '\n');
  const j = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  const asJson = argv.includes('--json');

  const lib = payload.activeLib();
  if (!lib) { out('未选择文档库：先在 Glean GUI 里添加并选中一个库。'); return payload.done(2); }

  switch (cmd) {
    case 'list': {
      const docs = listDocs(payload);
      asJson ? j(docs) : out(docs.length ? docs.map((d) => d.rel).join('\n') : '（空）');
      break;
    }
    case 'search': {
      const kw = args.shift();
      if (!kw) { out('用法：glean search <关键词> [--full] [--json]'); return payload.done(2); }
      const hits = searchDocs(payload, kw, args.includes('--full') || true); // CLI 默认搜正文（更符合直觉）
      asJson ? j(hits) : out(hits.length
        ? hits.map((h) => h.rel + (h.snippet ? '\n    …' + h.snippet + '…' : '')).join('\n')
        : '没有匹配结果');
      break;
    }
    case 'read': {
      const key = args.shift();
      const hit = key && resolveDoc(payload, key);
      if (!hit) { out('未找到文档：' + key); return payload.done(1); }
      const raw = readDoc(payload, hit.rel);
      asJson ? j({ rel: hit.rel, content: raw }) : out(raw == null ? '读取失败' : raw);
      break;
    }
    case 'open': {
      const key = args.shift();
      const hit = key && resolveDoc(payload, key);
      if (!hit) { out('未找到文档：' + key); return payload.done(1); }
      payload.diag && payload.diag('CLI open → ' + hit.rel);
      const { spawn } = require('child_process');
      const child = spawn(payload.exePath, ['--open-rel', hit.rel], { detached: true, stdio: 'ignore' });
      child.unref();
      out('已在 Glean 中打开：' + hit.rel);
      break;
    }
    case 'diary': {
      const sub = args.shift() || 'list';
      if (sub === 'list') {
        const list = diaryEntries(payload);
        asJson ? j(list) : out(list.length ? list.map((d) => d.rel).join('\n') : '（还没有日记）');
      } else if (sub === '--append' || sub === '-a') {
        const content = args.join(' ').trim();
        if (!content) { out('用法：glean diary --append "内容"'); return payload.done(2); }
        const date = todayISO();
        const r = ensureDiary(payload, date, (payload.settings && payload.settings.diaryTemplate) || null);
        if (!r.ok) { out(r.error); return payload.done(1); }
        const stamp = new Date().toTimeString().slice(0, 5);
        fs.appendFileSync(r.abs, '\n\n## ' + stamp + ' 记录\n\n' + content + '\n', 'utf-8');
        out('已追加到 ' + r.rel);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(sub)) {
        const hit = diaryEntries(payload).find((d) => d.date === sub);
        if (!hit) { out('该日期没有日记：' + sub); return payload.done(1); }
        out(readDoc(payload, hit.rel) || '');
      } else {
        out('用法：glean diary [list | YYYY-MM-DD | --append "内容"]');
        return payload.done(2);
      }
      break;
    }
    case 'mcp':
      runMcp(payload);
      return; // 不退出，走 stdio
    case 'help':
    default:
      out([
        'Glean CLI（拾穗命令行）',
        '',
        '  glean list                    列出当前库全部文档',
        '  glean search <关键词>         搜索（默认搜正文，--json 输出 JSON）',
        '  glean read <路径|标题>        输出文档内容',
        '  glean open <路径|标题>        在 Glean GUI 中打开',
        '  glean diary [list|日期]       查看日记',
        '  glean diary --append "内容"   向今日日记追加一段',
        '  glean mcp                     以 MCP stdio 服务运行',
      ].join('\n'));
      if (cmd !== 'help') return payload.done(2);
  }
  payload.done(0);
}

// payload.done：main.js 未提供时兜底为 process.exit（Electron headless 下 app.exit 更干净）
module.exports = { runMcp, runCli };
