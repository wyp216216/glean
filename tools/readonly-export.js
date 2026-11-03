'use strict';
/* ============================================================================
 * tools/readonly-export.js —— P2-1 Phase1：只读 Web 伴随视图（本地优先 · 零上报）
 *
 * 把当前 Glean 库导出为**一份自包含、零外部依赖**的静态 HTML：
 *   · 内嵌全部文档原文（raw markdown）+ 浏览器端轻量渲染器，离线可用、零 CDN、零上报；
 *   · 自带搜索框 + 列表 + 阅读区，移动端/平板/任意浏览器直接打开；
 *   · 配合 `glean serve` 本地静态服务，可在同局域网手机上“随行阅览”。
 *
 * 设计纪律（与既有关卡一致）：
 *   · 零新增 Electron 通道（ipcMain.handle 计数保持 36）、零新增 Tauri Rust command；
 *   · 纯函数 / 纯字符串拼接，不依赖 Glean 主进程、不读写用户原文（只读 listDocs/readDoc）；
 *   · 输出的 HTML 不允许出现任何 http(s):// 外链、CDN、外部字体（隐私 + 离线双保险）。
 *
 * UMD 形态：Node 侧 require 拿全部能力（CLI / serve）；前端经 copy-frontend 注入
 *   <script src="readonly-export.js"> 后挂 window.GleanReadonly（浏览器只调用
 *   buildReadonlyHtml / miniMarkdown，node-only 的 exportReadonly/serveReadonly 仅在
 *   调用时才 require('fs'/'http')，加载期不报错）。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.GleanReadonly = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {

  // ---------- 轻量 markdown → HTML（浏览器端 + 真机可读，覆盖常用子集） ----------
  // 纯字符串操作，无闭包变量、无模板字面量（避免被 toString 嵌入时反引号冲突）。
  function miniMarkdown(md) {
    var raw = String(md == null ? '' : md);
    // 去掉首部 YAML frontmatter（Glean 文档常在顶部放元数据）
    raw = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n/, '');
    var esc = function (s) {
      return String(s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    };
    var inline = function (s) {
      s = esc(s);
      s = s.replace(/`([^`]+)`/g, function (_, c) { return '<code>' + c + '</code>'; });
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
      s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
      s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_, t, u) {
        var safe = /^(https?:|mailto:|#|\/)/.test(u) ? u : '#';
        return '<a href="' + safe + '" target="_blank" rel="noopener">' + t + '</a>';
      });
      return s;
    };
    var lines = raw.replace(/\r\n/g, '\n').split('\n');
    var out = [];
    var i = 0;
    var codeOpen = false;
    var listBuf = null;
    var listType = '';
    function flushList() {
      if (listBuf && listBuf.length) {
        out.push('<' + listType + '>' + listBuf.join('') + '</' + listType + '>');
      }
      listBuf = null; listType = '';
    }
    while (i < lines.length) {
      var line = lines[i];
      // 围栏代码块
      if (/^```/.test(line)) {
        if (codeOpen) { out.push('</code></pre>'); codeOpen = false; }
        else { flushList(); out.push('<pre><code>'); codeOpen = true; }
        i++; continue;
      }
      if (codeOpen) { out.push(esc(line) + '\n'); i++; continue; }
      // 分隔线
      if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) { flushList(); out.push('<hr>'); i++; continue; }
      // 标题
      var h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) { flushList(); var lvl = h[1].length; out.push('<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>'); i++; continue; }
      // 引用
      if (/^>\s?/.test(line)) { flushList(); out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>'); i++; continue; }
      // 列表
      var ul = /^\s*[-*]\s+(.*)$/.exec(line);
      var ol = /^\s*\d+\.\s+(.*)$/.exec(line);
      if (ul || ol) {
        var ty = ul ? 'ul' : 'ol';
        var content = ul ? ul[1] : ol[1];
        if (!listBuf || listType !== ty) { flushList(); listBuf = []; listType = ty; }
        listBuf.push('<li>' + inline(content) + '</li>');
        i++; continue;
      }
      flushList();
      if (line.trim() === '') { i++; continue; }
      out.push('<p>' + inline(line) + '</p>');
      i++;
    }
    if (codeOpen) out.push('</code></pre>');
    flushList();
    return out.join('\n');
  }

  function titleOf(rel) {
    var base = String(rel || '').split('/').pop().replace(/\.(md|markdown|txt)$/i, '');
    return base || String(rel || '未命名');
  }

  // ---------- 浏览器端查看器逻辑（被 toString 嵌入导出 HTML，零依赖） ----------
  function appInit() {
    var DOCS = (window.__GLEAN_DOCS__ || []);
    var q = document.getElementById('gq');
    var listEl = document.getElementById('glist');
    var viewEl = document.getElementById('gview');
    function renderList(filter) {
      var f = String(filter || '').trim().toLowerCase();
      var items = DOCS.filter(function (d) {
        if (!f) return true;
        return (d.title + ' ' + d.rel + ' ' + d.raw).toLowerCase().indexOf(f) >= 0;
      });
      listEl.innerHTML = '';
      document.getElementById('gcount').textContent = items.length + ' / ' + DOCS.length;
      if (!items.length) { listEl.innerHTML = '<li class="empty">没有匹配的摘录</li>'; return; }
      items.forEach(function (d, idx) {
        var li = document.createElement('li');
        li.className = 'doc';
        li.innerHTML = '<span class="t">' + miniMarkdown(d.title) + '</span><span class="p">' + miniMarkdown(d.rel) + '</span>';
        li.addEventListener('click', function () { show(d); markActive(li); });
        listEl.appendChild(li);
      });
    }
    function markActive(li) {
      var all = listEl.querySelectorAll('li.doc');
      for (var k = 0; k < all.length; k++) all[k].classList.remove('active');
      li.classList.add('active');
    }
    function show(d) {
      viewEl.innerHTML = '<article>' + miniMarkdown(d.raw) + '</article>';
      viewEl.scrollTop = 0;
    }
    q.addEventListener('input', function () { renderList(q.value); });
    renderList('');
    if (DOCS.length) show(DOCS[0]);
  }

  // ---------- 浏览器端速记写回逻辑（被 toString 嵌入导出 HTML，零依赖） ----------
  // v3.9.1 P2-1 Phase2：碎片速记写回——只读伴随页可直接把随手记 POST 回 `glean serve`
  //   本地服务（同源 /glean-note），落库「速记/」目录。file:// 直开时 fetch 失败 → 降级为只读提示。
  function noteInit() {
    var btn = document.getElementById('gnbtn');
    var panel = document.getElementById('gnpanel');
    var ta = document.getElementById('gntext');
    var save = document.getElementById('gnsave');
    var status = document.getElementById('gnstatus');
    if (!btn || !panel || !ta || !save || !status) return;
    function showStatus(msg, isErr) {
      status.textContent = msg;
      status.className = 'gn-status' + (isErr ? ' err' : '');
    }
    btn.addEventListener('click', function () {
      var open = panel.classList.toggle('open');
      if (open) { ta.focus(); showStatus('速记将写回库内「速记/」目录', false); }
    });
    save.addEventListener('click', function () {
      var text = ta.value.trim();
      if (!text) { showStatus('先写点内容再保存', true); return; }
      fetch('/glean-note', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text })
      })
        .then(function (r) {
          return r.json().catch(function () { return { ok: false, error: '服务响应异常' }; });
        })
        .then(function (d) {
          if (d && d.ok) { ta.value = ''; panel.classList.remove('open'); showStatus('✓ 已写回库内：' + d.path, false); }
          else { showStatus('写回失败：' + ((d && d.error) || '未知错误'), true); }
        })
        .catch(function () {
          showStatus('速记写回不可用：当前为直接打开的只读文件，请通过 glean serve 启动服务后使用', true);
        });
    });
  }

  // ---------- 生成自包含 HTML ----------
  function buildReadonlyHtml(opts) {
    opts = opts || {};
    var libName = opts.libName || 'Glean 文档库';
    var docs = opts.docs || [];
    var enableNote = opts.enableNote !== false; // v3.9.1 默认带速记框（file:// 直开自动降级只读）
    var data = JSON.stringify(docs).replace(/</g, '\\u003c');
    var miniSrc = miniMarkdown.toString();
    var appSrc = appInit.toString();
    var scriptBody = '(function(){\n  var miniMarkdown = ' + miniSrc + ';\n  var DOCSVIEW = ' + appSrc + ';\n  DOCSVIEW();\n';
    if (enableNote) {
      scriptBody += '  var NOTEVIEW = ' + noteInit.toString() + ';\n  NOTEVIEW();\n';
    }
    scriptBody += '})();';
    var noteBtn = enableNote
      ? '<button id="gnbtn" class="gn-btn" type="button">✎ 速记</button>\n'
        + '<div id="gnpanel" class="gn-panel" role="dialog" aria-label="碎片速记">\n'
        + '  <div class="gn-head">碎片速记 <span>写回库内「速记/」目录</span></div>\n'
        + '  <textarea id="gntext" placeholder="随手记一条想法、灵感或待查问题…"></textarea>\n'
        + '  <div class="gn-foot"><span id="gnstatus" class="gn-status"></span>'
        + '<button id="gnsave" class="gn-save" type="button">写回文库</button></div>\n'
        + '</div>\n'
      : '';
    var html = '<!DOCTYPE html>\n'
      + '<html lang="zh-CN">\n<head>\n'
      + '<meta charset="utf-8">\n'
      + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
      + '<title>' + escText(libName) + ' · 只读伴随</title>\n'
      + '<style>' + CSS + '</style>\n'
      + '</head>\n<body>\n'
      + '<header class="top">\n'
      + '  <div class="brand">' + escText(libName) + ' <span class="sub">只读伴随视图</span></div>\n'
      + '  <input id="gq" class="search" type="search" placeholder="搜索标题或正文…" autocomplete="off">\n'
      + '  <div id="gcount" class="count">0 / 0</div>\n'
      + '</header>\n'
      + '<main class="layout">\n'
      + '  <nav><ul id="glist" class="list"></ul></nav>\n'
      + '  <section id="gview" class="view"></section>\n'
      + '</main>\n'
      + noteBtn
      + '<script>window.__GLEAN_DOCS__ = ' + data + ';</script>\n'
      + '<script>' + scriptBody + '</script>\n'
      + '</body>\n</html>\n';
    return html;
  }

  function escText(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  var CSS = ''
    + '*{box-sizing:border-box}html,body{margin:0;height:100%}'
    + 'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;'
    + 'background:#f7f5f0;color:#2b2b2b;line-height:1.7}'
    + '.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;padding:10px 16px;'
    + 'background:#fffdf8;border-bottom:1px solid #e7e2d6}'
    + '.brand{font-weight:700;font-size:15px;white-space:nowrap}'
    + '.brand .sub{font-weight:400;font-size:12px;color:#9b8f7a;margin-left:6px}'
    + '.search{flex:1;max-width:420px;padding:8px 12px;border:1px solid #e0d9c8;border-radius:20px;font-size:14px;outline:none}'
    + '.search:focus{border-color:#c9a14a}'
    + '.count{font-size:12px;color:#9b8f7a;white-space:nowrap}'
    + '.layout{display:flex;height:calc(100% - 53px)}'
    + 'nav{width:280px;flex:none;overflow:auto;border-right:1px solid #e7e2d6;background:#fffdf8}'
    + 'ul.list{list-style:none;margin:0;padding:6px}'
    + 'li.doc{padding:9px 12px;border-radius:8px;cursor:pointer}'
    + 'li.doc:hover{background:#f1ece0}li.doc.active{background:#efe6d2}'
    + 'li.doc .t{display:block;font-weight:600;font-size:14px}li.doc .p{display:block;font-size:12px;color:#9b8f7a}'
    + 'li.empty{padding:16px;color:#9b8f7a;font-size:13px}'
    + '.view{flex:1;overflow:auto;padding:24px 32px}'
    + '.view article{max-width:760px;margin:0 auto}'
    + '.view h1,.view h2,.view h3{line-height:1.3;margin:1.2em 0 .5em}'
    + '.view h1{font-size:1.7em;border-bottom:2px solid #e7e2d6;padding-bottom:.2em}'
    + '.view p{margin:.7em 0}.view blockquote{margin:.8em 0;padding:.4em 1em;border-left:3px solid #c9a14a;background:#f3ede0;color:#5b5345}'
    + '.view code{background:#efe9db;padding:.1em .35em;border-radius:4px;font-size:.92em}'
    + '.view pre{background:#2b2b2b;color:#f3ede0;padding:14px;border-radius:8px;overflow:auto}'
    + '.view pre code{background:none;color:inherit;padding:0}'
    + '.view a{color:#9a6b1e}.view ul,.view ol{margin:.6em 0;padding-left:1.4em}'
    + '.view hr{border:none;border-top:1px solid #e0d9c8;margin:1.4em 0}'
    + '@media(max-width:640px){nav{width:44%;min-width:140px}.view{padding:16px}.top{flex-wrap:wrap}.search{order:3;max-width:none;flex-basis:100%}}'
    + '.gn-btn{position:fixed;right:18px;bottom:18px;z-index:9;padding:10px 16px;border:none;border-radius:24px;'
    + 'background:#c9a14a;color:#fffdf8;font-size:14px;font-weight:600;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.15)}'
    + '.gn-btn:hover{background:#b38c39}'
    + '.gn-panel{position:fixed;right:18px;bottom:70px;z-index:9;width:min(340px,calc(100vw - 36px));display:none;'
    + 'flex-direction:column;background:#fffdf8;border:1px solid #e7e2d6;border-radius:12px;padding:12px;'
    + 'box-shadow:0 4px 16px rgba(0,0,0,.12)}'
    + '.gn-panel.open{display:flex}'
    + '.gn-head{font-weight:700;font-size:14px;margin-bottom:8px}'
    + '.gn-head span{font-weight:400;font-size:12px;color:#9b8f7a;margin-left:4px}'
    + '#gntext{width:100%;height:110px;resize:vertical;padding:8px 10px;border:1px solid #e0d9c8;border-radius:8px;'
    + 'font-size:14px;font-family:inherit;line-height:1.6;outline:none;background:#fff}'
    + '#gntext:focus{border-color:#c9a14a}'
    + '.gn-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px}'
    + '.gn-status{font-size:12px;color:#5b7a4a;flex:1;min-height:1em}'
    + '.gn-status.err{color:#a24a3c}'
    + '.gn-save{flex:none;padding:8px 16px;border:none;border-radius:18px;background:#c9a14a;color:#fffdf8;'
    + 'font-size:13px;font-weight:600;cursor:pointer}'
    + '.gn-save:hover{background:#b38c39}';

  // ---------- Node 侧能力（浏览器不调用，调用时才 require node 模块） ----------
  function exportReadonly(opts) {
    opts = opts || {};
    var fs = require('fs');
    var path = require('path');
    var gt = opts.gt;
    var libPath = opts.libPath || (opts.activeLib && opts.activeLib() && opts.activeLib().path) || process.cwd();
    var libName = opts.libName || (opts.activeLib && opts.activeLib() && opts.activeLib().name) || 'Glean 文档库';
    if (!gt || typeof gt.listDocs !== 'function') return { ok: false, error: '缺少 glean-tools 实例（gt）' };
    var docs = (gt.listDocs() || [])
      .map(function (d) {
        var raw = gt.readDoc(d.rel);
        if (raw == null) return null;
        return { rel: d.rel, title: titleOf(d.rel), raw: raw };
      })
      .filter(Boolean);
    var html = buildReadonlyHtml({ libName: libName, libPath: libPath, docs: docs });
    var outPath = opts.outPath || path.join(libPath, 'glean-readonly.html');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, html, 'utf-8');
    return { ok: true, count: docs.length, path: outPath };
  }

  // ---------- v3.9.1 P2-1 Phase2：碎片速记写回（纯函数 + 落盘） ----------
  var NOTE_MAX_LEN = 20000;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // 把一条速记文本构建为带元数据的 markdown（纯函数、确定性：同一 text+now 恒得同一结果）
  function buildNoteMarkdown(text, now) {
    var body = String(text == null ? '' : text).trim();
    if (!body) return { ok: false, error: '速记内容为空' };
    if (body.length > NOTE_MAX_LEN) return { ok: false, error: '速记过长（上限 2 万字）' };
    var d = now instanceof Date ? now : new Date();
    var dateNum = '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
    var timeNum = '' + pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
    var dateShow = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    var timeShow = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    var filename = '速记-' + dateNum + '-' + timeNum + '.md';
    var md = '---\n'
      + 'title: 速记 ' + dateShow + ' ' + timeShow + '\n'
      + 'created: ' + dateShow + 'T' + timeShow + '\n'
      + 'source: 速记写回（只读伴随视图）\n'
      + '---\n\n'
      + body + '\n';
    return { ok: true, filename: filename, md: md };
  }

  // 落盘到库内「速记/」目录（调用方保证 notesDir 在库根内；绝不越库）
  function writeNoteFile(fsMod, notesDir, text, now) {
    var r = buildNoteMarkdown(text, now);
    if (!r.ok) return r;
    try {
      fsMod.mkdirSync(notesDir, { recursive: true });
      var abs = require('path').join(notesDir, r.filename);
      fsMod.writeFileSync(abs, r.md, 'utf-8');
      return { ok: true, filename: r.filename, rel: '速记/' + r.filename, abs: abs };
    } catch (e) {
      return { ok: false, error: '写回失败：' + (e && e.message) };
    }
  }

  function serveReadonly(opts) {
    opts = opts || {};
    var http = require('http');
    var fs = require('fs');
    var path = require('path');
    var os = require('os');
    var filePath = opts.filePath;
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在：' + filePath };
    var port = (opts.port === 0) ? 0 : (opts.port || 8848); // port 0 = 随机端口（测试友好），不被 || 吞成 8848
    // v3.9.1 速记写回：传入 libPath 时开启 POST /glean-note，落库「速记/」目录；不传则只读
    var notesDir = opts.libPath ? path.join(opts.libPath, '速记') : '';
    var server = http.createServer(function (req, res) {
      if (req.method === 'POST' && String(req.url).indexOf('/glean-note') === 0) {
        if (!notesDir) {
          res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '服务未开启速记写回：glean serve 需在库目录下运行' }));
          return;
        }
        var chunks = [];
        var size = 0;
        var tooLarge = false;
        req.on('data', function (c) {
          size += c.length;
          if (size > 262144) { tooLarge = true; chunks.length = 0; return; }
          if (!tooLarge) chunks.push(c);
        });
        req.on('end', function () {
          if (tooLarge) {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: false, error: '请求体过大' }));
            return;
          }
          var body = null;
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf-8')); } catch (_) { body = null; }
          var r = writeNoteFile(fs, notesDir, body && body.text, new Date());
          if (r.ok) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, path: r.rel }));
          } else {
            res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(r));
          }
        });
        return;
      }
      try {
        var body = fs.readFileSync(filePath);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(body);
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 ' + (e && e.message));
      }
    });
    server.listen(port, '0.0.0.0', function () {
      var realPort = server.address() ? server.address().port : port;
      var ips = [];
      var ifs = os.networkInterfaces();
      for (var k in ifs) { ifs[k].forEach(function (a) { if (a.family === 'IPv4' && !a.internal) ips.push(a.address); }); }
      console.log('只读伴随视图已启动：');
      console.log('  本机：  http://localhost:' + realPort + '/');
      ips.forEach(function (ip) { console.log('  手机：  http://' + ip + ':' + realPort + '/  （同一 Wi-Fi 下打开）'); });
      console.log('  按 Ctrl+C 停止服务。');
    });
    return { ok: true, server: server, port: port };
  }

  return { miniMarkdown: miniMarkdown, buildReadonlyHtml: buildReadonlyHtml, exportReadonly: exportReadonly, serveReadonly: serveReadonly, titleOf: titleOf, buildNoteMarkdown: buildNoteMarkdown, writeNoteFile: writeNoteFile };
});
