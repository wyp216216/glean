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
const { createGleanTools, unresolvedText, orphanText } = require('./tools/glean-tools');
const readonlyExport = require('./tools/readonly-export');

// ---------- MCP stdio 主循环 ----------
function runMcp(payload) {
  let buf = '';
  // io 可注入（测试用 PassThrough），缺省用真实 stdio
  const inp = payload.stdin || process.stdin;
  const out = payload.stdout || process.stdout;
  const write = (obj) => { out.write(JSON.stringify(obj) + '\n'); };
  const lib = payload.activeLib();
  payload.diag && payload.diag('MCP 启动 lib=' + (lib ? lib.path : '(无)'));

  // v2.13 M1.2 §6.1.1：exposed 总闸「真拒服务」（不能只是展示位）。
  // fail-open：仅当设置【显式】为 false 才拒；缺 mcpServer 节 / 读不到 → 视为 true（兼容存量，不升级即断）。
  const exposed = !(payload.settings && payload.settings.mcpServer
    && payload.settings.mcpServer.exposed === false);
  if (!exposed) {
    try { process.stderr.write('[glean-mcp] 服务端已在 Glean 设置中关闭（mcpServer.exposed=false），拒绝服务。\n'); } catch {}
    payload.diag && payload.diag('[mcp] 拒绝启动：exposed=false');
    if (payload.done) return payload.done(3); // 非零退出码 3：外部客户端据此报「连接失败」而非静默挂起
    try { require('electron').app.exit(3); } catch { return process.exit(3); }
  }
  const gt = createGleanTools({ activeLib: payload.activeLib, settings: payload.settings, diag: payload.diag });

  // v2.13 M1.2 §6.1：按 settings.mcpServer 过滤工具（缺省全放行 —— 兼容存量 / tools/list 恒 6 工具）
  function allowedTools() {
    const m = (payload.settings && payload.settings.mcpServer) || {};
    const all = gt.toolDefs();
    const allow = Array.isArray(m.toolAllow) ? m.toolAllow : null;
    return all.filter((t) => {
      if (allow && !allow.includes(t.name)) return false;
      // v3.86.0：allowAppend 总闸从「唯一写入口」扩为「写工具双闸」（append_diary + append_section
      // 同挂一道闸 —— 用户关掉它 = MCP 面零写入；meeting_extract_actions 仍只受 toolAllow 管，现状平移）
      if ((t.name === 'append_diary' || t.name === 'append_section') && m.allowAppend === false) return false;
      return true;
    });
  }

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
        write({ jsonrpc: '2.0', id, result: { tools: allowedTools() } });
        return;
      case 'tools/call': {
        const p = msg.params || {};
        // v2.13 M1.2 裁定 D：tools/call 也必须拒绝未获准工具（藏起来 ≠ 拦住；否则总闸是假的）。
        // 先分「未知工具」与「已知但未获准」，两类都给 -32602（沿用既有错误码，不引入新码）。
        if (!gt.toolDefs().some((t) => t.name === p.name)) {
          write({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知工具：' + p.name } });
          return;
        }
        if (!allowedTools().some((t) => t.name === p.name)) {
          write({ jsonrpc: '2.0', id, error: { code: -32602, message: '工具未获准：' + p.name } });
          return;
        }
        const r = gt.callTool(p.name, p.arguments);
        if (r) write({ jsonrpc: '2.0', id, result: r });
        else write({ jsonrpc: '2.0', id, error: { code: -32602, message: '未知工具：' + p.name } });
        return;
      }
      default:
        write({ jsonrpc: '2.0', id, error: { code: -32601, message: '方法不存在：' + method } });
    }
  }
  // Electron 主进程常驻：stdin 结束前不退出
  // v2.13 M1.5：无头引导经 ELECTRON_RUN_AS_NODE=1 启动（纯 Node），此时 require('electron') 不可用
  // （dev 解析到 node_modules/electron 返回字符串 / 打包态直接 throw「Cannot find module 'electron'」）
  // → 容错取 app；拿不到则用 process.exit 兜底（见下方 inp.on('end') 与 exposed=false 分支的 try/catch）。
  let app0 = null;
  try { app0 = require('electron').app; } catch { app0 = null; }
}

// ---------- CLI ----------
function runCli(payload, argv) {
  const idx = argv.indexOf('--glean-cli');
  const args = argv.slice(idx + 1).filter((a) => a !== '--json');
  const cmd = args.shift() || 'help';
  const out = (s) => process.stdout.write(String(s) + '\n');
  const j = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  const asJson = argv.includes('--json');
  const gt = createGleanTools({ activeLib: payload.activeLib, settings: payload.settings, diag: payload.diag });

  const lib = payload.activeLib();
  if (!lib) { out('未选择文档库：先在 Glean GUI 里添加并选中一个库。'); return payload.done(2); }

  switch (cmd) {
    case 'list': {
      const docs = gt.listDocs();
      asJson ? j(docs) : out(docs.length ? docs.map((d) => d.rel).join('\n') : '（空）');
      break;
    }
    case 'search': {
      const kw = args.shift();
      if (!kw) { out('用法：glean search <关键词> [--lines] [--full] [--json]'); return payload.done(2); }
      const hits = gt.searchDocs(kw, args.includes('--full') || true); // CLI 默认搜正文（更符合直觉）
      if (asJson) { j(hits); break; } // v3.59.0（需求池 #4）：--json 命中项带 line / lineText 字段
      if (argv.includes('--lines')) {
        // v3.59.0（需求池 #4，对标 Obsidian CLI search:context）：grep 式 rel:line: 文本，
        //   可管道给外部工具 / LLM；文件名命中（无正文匹配）没有行号 → 只出 rel。
        if (!hits.length) { out('没有匹配结果'); break; }
        out(hits.map((h) => h.line ? (h.rel + ':' + h.line + ': ' + h.lineText) : h.rel).join('\n'));
        break;
      }
      out(hits.length
        ? hits.map((h) => h.rel + (h.snippet ? '\n    …' + h.snippet + '…' : '')).join('\n')
        : '没有匹配结果');
      break;
    }
    case 'read': {
      const key = args.shift();
      const hit = key && gt.resolveDoc(key);
      if (!hit) { out('未找到文档：' + key); return payload.done(1); }
      const raw = gt.readDoc(hit.rel);
      asJson ? j({ rel: hit.rel, content: raw }) : out(raw == null ? '读取失败' : raw);
      break;
    }
    case 'open': {
      const key = args.shift();
      const hit = key && gt.resolveDoc(key);
      if (!hit) { out('未找到文档：' + key); return payload.done(1); }
      payload.diag && payload.diag('CLI open → ' + hit.rel);
      const { spawn } = require('child_process');
      const child = spawn(payload.exePath, ['--open-rel', hit.rel], { detached: true, stdio: 'ignore' });
      child.unref();
      out('已在 Glean 中打开：' + hit.rel);
      break;
    }
    case 'related': {
      const key = args.shift();
      if (!key) { out('用法：glean related <文档关键词或rel> [--top N] [--json]'); return payload.done(2); }
      let hit = gt.resolveDoc(key);
      if (!hit) { const s = gt.searchDocs(key, false); if (s.length) hit = { rel: s[0].rel }; }
      if (!hit) { out('未找到可作为基准的文档：' + key); return payload.done(1); }
      let topN = 8; const ti = args.indexOf('--top'); if (ti >= 0 && args[ti + 1]) topN = parseInt(args[ti + 1], 10) || 8;
      const list = gt.relatedExcerpts(hit.rel, { topN: topN });
      if (!list.length) { out('没有找到相关摘录（可换一篇文档作基准）'); break; }
      asJson ? j(list) : out(list.map(function (r, i) {
        return (i + 1) + '. ' + r.rel + '  (相关度 ' + (r.score * 100).toFixed(1) + '%)  共词：' + (r.shared || []).join('、');
      }).join('\n'));
      break;
    }
    case 'backlinks': {
      // v3.59.0（需求池 #3）：Obsidian CLI 对位 —— backlinks 出口（谁引用了我）。
      //   能力自 v3.6 R1 已在 links/index.js（GUI 大纲浮层反链区段同一份解析/缓存），
      //   本命令只是把出口补上；MCP 工具面需跨源同步 Rust runnable 实现，留下轮独立单元。
      const key = args.shift();
      if (!key) { out('用法：glean backlinks <路径|标题> [--json]'); return payload.done(2); }
      const hit = gt.resolveDoc(key);
      if (!hit) { out('未找到文档：' + key); return payload.done(1); }
      const r = gt.backlinksOf(hit.rel);
      if (r.error) { out(r.error); return payload.done(1); }
      if (asJson) { j({ rel: hit.rel, count: r.items.length, items: r.items }); break; }
      if (!r.items.length) { out('没有文档引用《' + hit.rel + '》（孤岛文档）'); break; }
      out('《' + hit.rel + '》被 ' + r.items.length + ' 篇文档引用：');
      out(r.items.map((it) => '- ' + it.from + '（第 ' + it.line + ' 行）\n    …' + it.snippet + '…').join('\n'));
      break;
    }
    case 'unresolved': {
      // v3.63.0（需求池 #21 遗留②）：断链只读清单 —— 与 MCP unresolved_links 同一份
      //   computeUnresolved（links/index.js），本命令只做限流与文本/JSON 编排，零写盘。
      let limit = 40;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--limit') { limit = parseInt(args[++i], 10) || 40; continue; }
      }
      const r = gt.unresolvedOf();
      if (r.error) { out(r.error); return payload.done(1); }
      if (asJson) { j({ count: r.count, truncated: r.truncated, items: r.items.slice(0, limit) }); break; }
      out(unresolvedText(r, limit));
      break;
    }
    case 'orphans': {
      // v3.75.0（需求池 #3 剩余①）：孤岛只读清单 —— 与 MCP orphan_docs 同一份
      //   computeOrphans（links/index.js），本命令只做限流与文本/JSON 编排，零写盘。
      let limit = 40;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--limit') { limit = parseInt(args[++i], 10) || 40; continue; }
      }
      const r = gt.orphanOf();
      if (r.error) { out(r.error); return payload.done(1); }
      if (asJson) { j({ count: r.count, truncated: r.truncated, items: r.items.slice(0, limit) }); break; }
      out(orphanText(r, limit));
      break;
    }
    case 'append': {
      // v3.86.0（需求池 #3 补充候选收尾，Obsidian CLI「指定标题下追加」对位）：
      //   与 MCP append_section 同一份 gt.appendSection（判定 / 写盘闸零第二份）。
      //   只追加不改既有行；标题不存在 / 重名歧义明确报错不猜（红线在 appendUnderHeading）。
      const key = args.shift();
      const heading = args.shift();
      const content = args.join(' ').trim();
      if (!key || !heading || !content) {
        out('用法：glean append <路径|标题> <小节标题> <追加内容> [--json]');
        return payload.done(2);
      }
      const r = gt.appendSection(key, heading, content);
      if (asJson) { j(r.ok ? { ok: true, rel: r.rel, heading: r.heading, headingLine: r.headingLine } : { ok: false, error: r.error }); break; }
      out(r.ok
        ? '已追加到 ' + r.rel + ' 的「' + r.heading + '」小节末尾（标题在第 ' + r.headingLine + ' 行）'
        : r.error);
      if (!r.ok) return payload.done(1);
      break;
    }
    case 'ask': {
      // v3.9.9 P1-2 Phase2：问整库 · 带引用 —— CLI 侧只做**本地检索**与提示词组装，不发任何网络请求。
      //   问答本身在 GUI 命令面板「问整库 · 带引用」里完成（用你自己配置的模型）；
      //   这里把检索结果与 messages 交出来，方便接自己的模型 / 脚本 / MCP 客户端。
      const qa = require('./qa-cite.js');
      const words = [];
      let topN = 6;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--json') continue;
        if (a === '--top') { topN = parseInt(args[++i], 10) || 6; continue; }
        words.push(a);
      }
      const q = words.join(' ').trim();
      if (!q) { out('用法：glean ask "<问题>" [--top N] [--json]'); return payload.done(2); }
      const docs = gt.listDocs() || [];
      const sources = [];
      for (let i = 0; i < docs.length; i++) {
        const d = docs[i];
        if (!d || !d.rel) continue;
        const txt = gt.readDoc(d.rel);
        if (txt) sources.push({ rel: d.rel, title: d.title || d.rel, text: txt });
      }
      const hits = qa.rankSources(q, sources, { topN: topN });
      const messages = qa.buildMessages(q, hits);
      if (asJson) {
        j({
          question: q,
          hits: hits.map((h) => ({ n: h.n, rel: h.rel, title: h.title, score: h.score, matched: h.matched, snippet: h.snippet })),
          messages: messages,
        });
        break;
      }
      if (!hits.length) { out('库里没有检索到与问题相关的资料：' + q); break; }
      out('本地检索到 ' + hits.length + ' 条资料（只把这几条发给模型，整库不上传）：');
      for (let i = 0; i < hits.length; i++) {
        const h = hits[i];
        out('  [' + h.n + '] 《' + h.title + '》  相关度 ' + Math.round(h.score * 100) + '%\n      ' + h.snippet);
      }
      out('');
      out('提示：问答在 GUI 里完成（命令面板 Ctrl+K → 问整库 · 带引用，回答里的 [n] 可点回原文）；');
      out('      本命令只输出检索结果与提示词，加 --json 可取走 messages 自己接模型。');
      break;
    }
    case 'feihua': {
      // v3.12.1 P2-3：飞花令 —— CLI 侧列题库（库里含令字的句子，可指定 seed 复现出题序列）。
      //   对局（遮句回忆 + 判卷 + 点回原文）在 GUI 命令面板「飞花令 · 摘抄接龙」里完成；
      //   纯函数在 feihua.js，与 GUI 共用同一把尺子（同 seed 同序列，确定性）。
      const fh = require('./feihua.js');
      let ch = ''; let topN = 20; let seed = '';
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '--json') continue;
        if (a === '--top') { topN = parseInt(args[++i], 10) || 20; continue; }
        if (a === '--seed') { seed = args[++i] || ''; continue; }
        if (!ch) ch = a;
      }
      ch = (ch || '').trim();
      if (!fh.isValidChar(ch)) { out('用法：glean feihua <单个汉字> [--top N] [--seed S] [--json]'); return payload.done(2); }
      const docs = gt.listDocs() || [];
      const srcs = [];
      for (let i = 0; i < docs.length; i++) {
        const d = docs[i];
        if (!d || !d.rel) continue;
        const txt = gt.readDoc(d.rel);
        if (txt) srcs.push({ rel: d.rel, title: d.title || d.rel, text: txt });
      }
      const fr = fh.collectVerses(srcs, ch, { topN: topN });
      if (fr.error) { out(fr.error); return payload.done(1); }
      const deck = seed ? fh.shuffleSeeded(fr.verses, seed) : fr.verses;
      if (asJson) { j({ char: ch, total: fr.verses.length, docsHit: fr.docsHit, verses: deck }); break; }
      if (!fr.verses.length) { out('库里没有含「' + ch + '」的句子（可先 glean import --sample 导入古典名篇）'); break; }
      out('飞花令 ·「' + ch + '」题库 ' + fr.verses.length + ' 句（来自 ' + fr.docsHit + ' 篇' + (seed ? '，seed=' + seed : '') + '）：');
      for (let i = 0; i < deck.length; i++) {
        out('  ' + (i + 1) + '. ' + deck[i].line + '   ——《' + deck[i].title + '》' + (deck[i].rel ? ' (' + deck[i].rel + ')' : ''));
      }
      out('');
      out('提示：对局在 GUI 里完成（命令面板 Ctrl+K → 飞花令 · 摘抄接龙，遮句回忆 + 点回原文）。');
      break;
    }
    case 'import': {
      const sub = args.shift() || '--sample';
      if (sub !== '--sample') { out('用法：glean import --sample [<篇名>]'); return payload.done(2); }
      const name = args.shift() || '';
      const r = gt.importSample(name ? { name: name } : {});
      if (!r.ok) { out(r.error); return payload.done(1); }
      out('精选文库导入完成（文库共 ' + r.total + ' 篇）：');
      if (r.copied.length) out('  已导入 ' + r.copied.length + ' 篇：\n    ' + r.copied.join('\n    '));
      if (r.skipped.length) out('  已跳过 ' + r.skipped.length + ' 篇（已存在/异常）：\n    ' + r.skipped.join('\n    '));
      break;
    }
    case 'export': {
      // P2-1 Phase1：导出只读 Web 伴随视图（单文件、零外部依赖、可手机/平板打开）
      const outIdx = args.indexOf('--out');
      const outPath = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : '';
      const r = readonlyExport.exportReadonly({ gt: gt, libPath: lib ? lib.path : '', libName: lib ? lib.name : '', outPath: outPath });
      if (!r.ok) { out(r.error); return payload.done(1); }
      out('只读伴随视图已生成：' + r.path + '（共 ' + r.count + ' 篇）');
      out('提示：在该目录运行  glean serve  可在同一 Wi-Fi 下的手机/平板上浏览，并支持随手速记写回文库。');
      break;
    }
    case 'serve': {
      // P2-1 Phase1：本地静态服务（LAN），手机扫码/输 IP 即可只读浏览
      // v3.9.1 Phase2：传入 libPath 开启 POST /glean-note 速记写回（落库「速记/」目录）
      const portIdx = args.indexOf('--port');
      const port = portIdx >= 0 && args[portIdx + 1] ? parseInt(args[portIdx + 1], 10) || 8848 : 8848;
      const fIdx = args.indexOf('--file');
      const def = lib ? path.join(lib.path, 'glean-readonly.html') : '';
      const filePath = (fIdx >= 0 && args[fIdx + 1]) ? args[fIdx + 1] : def;
      const s = readonlyExport.serveReadonly({ filePath: filePath, port: port, libPath: lib ? lib.path : '' });
      if (!s.ok) { out(s.error); return payload.done(1); }
      out('速记写回已开启：伴随页右下角「✎ 速记」可写回库内「速记/」目录。');
      return; // 常驻服务，保持进程不退出（Ctrl+C 终止）
    }
    case 'diary': {
      const sub = args.shift() || 'list';
      if (sub === 'list') {
        const list = gt.diaryEntries();
        asJson ? j(list) : out(list.length ? list.map((d) => d.rel).join('\n') : '（还没有日记）');
      } else if (sub === '--append' || sub === '-a') {
        const content = args.join(' ').trim();
        if (!content) { out('用法：glean diary --append "内容"'); return payload.done(2); }
        const date = gt.todayISO();
        const r = gt.ensureDiary(date, (payload.settings && payload.settings.diaryTemplate) || null);
        if (!r.ok) { out(r.error); return payload.done(1); }
        const stamp = new Date().toTimeString().slice(0, 5);
        fs.appendFileSync(r.abs, '\n\n## ' + stamp + ' 记录\n\n' + content + '\n', 'utf-8');
        out('已追加到 ' + r.rel);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(sub)) {
        const hit = gt.diaryEntries().find((d) => d.date === sub);
        if (!hit) { out('该日期没有日记：' + sub); return payload.done(1); }
        out(gt.readDoc(hit.rel) || '');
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
        '  glean search <关键词>         搜索（默认搜正文，--lines 输出 rel:行号: 文本，--json 输出 JSON）',
        '  glean read <路径|标题>        输出文档内容',
        '  glean open <路径|标题>        在 Glean GUI 中打开',
        '  glean backlinks <路径|标题>   列出引用了某篇文档的全部文档（[[wiki]] 反链，谁引用了我）',
        '  glean unresolved [--limit N] [--json]  断链只读清单：解析不到目标文档的 [[双链]]（引用文档 · 行号 · 原目标）',
        '  glean orphans [--limit N] [--json]     孤岛文档只读清单：没有任何其他文档双链指向的篇目',
        '  glean append <路径|标题> <小节标题> <内容>  向指定 md 小节末尾追加内容（只追加；标题不存在 / 重名歧义报错）',
        '  glean ask "<问题>" [--top N] [--json]  本地检索相关摘录 + 组装带引用的提示词（--json 取 messages）',
        '  glean feihua <单个汉字> [--top N] [--seed S] [--json]  飞花令题库：列出库里含令字的句子',
        '  glean import --sample [<篇名>]  一键导入精选文库（古典名篇，开箱即用）',
        '  glean export --readonly [--out <路径>]  导出只读网页伴随视图（单文件，可手机/平板打开）',
        '  glean serve [--port 8848] [--file <html>]  本地静态服务，同 Wi-Fi 手机/平板浏览 · 支持速记写回',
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
