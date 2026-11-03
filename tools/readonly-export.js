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

  // ---------- 生成自包含 HTML ----------
  function buildReadonlyHtml(opts) {
    opts = opts || {};
    var libName = opts.libName || 'Glean 文档库';
    var docs = opts.docs || [];
    var data = JSON.stringify(docs).replace(/</g, '\\u003c');
    var miniSrc = miniMarkdown.toString();
    var appSrc = appInit.toString();
    var scriptBody = '(function(){\n  var miniMarkdown = ' + miniSrc + ';\n  var DOCSVIEW = ' + appSrc + ';\n  DOCSVIEW();\n})();';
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
    + '@media(max-width:640px){nav{width:44%;min-width:140px}.view{padding:16px}.top{flex-wrap:wrap}.search{order:3;max-width:none;flex-basis:100%}}';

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

  function serveReadonly(opts) {
    opts = opts || {};
    var http = require('http');
    var fs = require('fs');
    var path = require('path');
    var os = require('os');
    var filePath = opts.filePath;
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在：' + filePath };
    var port = opts.port || 8848;
    var server = http.createServer(function (req, res) {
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
      var ips = [];
      var ifs = os.networkInterfaces();
      for (var k in ifs) { ifs[k].forEach(function (a) { if (a.family === 'IPv4' && !a.internal) ips.push(a.address); }); }
      console.log('只读伴随视图已启动：');
      console.log('  本机：  http://localhost:' + port + '/');
      ips.forEach(function (ip) { console.log('  手机：  http://' + ip + ':' + port + '/  （同一 Wi-Fi 下打开）'); });
      console.log('  按 Ctrl+C 停止服务。');
    });
    return { ok: true, server: server, port: port };
  }

  return { miniMarkdown: miniMarkdown, buildReadonlyHtml: buildReadonlyHtml, exportReadonly: exportReadonly, serveReadonly: serveReadonly, titleOf: titleOf };
});
