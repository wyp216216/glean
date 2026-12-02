/*
 * tauri-render.js —— Tauri 版 Markdown 渲染层（渲染计算下沉前端的关键拼图）
 *
 * 为什么要有它：Electron 里 file:read / file:preview 返回的是**主进程已渲染好的 html**
 * （main.js renderMarkdown：marked + highlight.js + KaTeX + wikilink + ==高亮== + 相对图改写），
 * 渲染层阅读态直接 `contentEl.innerHTML = res.html`（renderer.js renderCurrent 阅读分支 /
 * WYSIWYG 分支 / renderPreview 三处消费）。Tauri 的 file_read 只回 raw、html 恒空 ——
 * 真机表现就是「点开 .md 没内容」（2026-10-29 用户截图 #2）。
 *
 * 本文件在 bridge.js 之后、renderer.js 之前加载，做两件事：
 *   ① 用浏览器版 marked（vendor/marked.umd.js）+ hljs（vendor/hljs-common.js，copy-frontend.js
 *      从 node_modules/highlight.js 拼的 CJS bundle）+ katex（index.html 已挂）**逐特性复刻**
 *      main.js renderMarkdown：wikilink / $…$ 与 $$…$$ / ==mark== / 代码高亮(>80 块回落) /
 *      mermaid 原样 / 素材视频 / 库内相对图按文档目录解析。
 *   ② 把 window.api 包一层：readFile / previewFile 两个方法的返回值补上 html 字段。
 *      其余方法原样透传给 bridge Proxy（迁移版走真通道，未迁移走 fallback，均不受影响）。
 *
 * 与 Electron 的唯一差异：相对图/视频不走 file://（WebView2 拦 file:// 子资源），
 * 改走 Tauri asset 协议（convertFileSrc；tauri.conf.json assetProtocol + CSP 已放行）。
 * Electron 无 window.__TAURI__ → 本文件不会被加载（copy-frontend.js 只注入 Tauri frontend）。
 */
(function () {
  'use strict';
  if (!window.__TAURI__ || !window.__TAURI__.core || typeof window.__TAURI__.core.convertFileSrc !== 'function') return;

  var MKT = window.marked || null;           // vendor/marked.umd.js 的 UMD 导出对象
  var hljs = window.hljs || null;            // vendor/hljs-common.js
  var katex = window.katex || null;          // index.html 已加载 katex/dist
  var convertFileSrc = window.__TAURI__.core.convertFileSrc;
  if (!MKT || typeof MKT.parse !== 'function') { console.warn('[tauri-render] marked 未加载，阅读态将无渲染'); return; }

  var baseApi = window.api;                  // bridge.js 装好的 Proxy

  // ---------- 与 main.js 同口径的工具 ----------
  var escHl = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var escAttr = function (s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  // 库内相对路径判据（正向白名单，与 main.js isLibRelImg 一致）：外链 / data / file / 绝对路径一律不算
  var isLibRelImg = function (s) {
    if (!s) return false;
    if (/^[\/\\#?]/.test(s)) return false;
    if (s.slice(0, 2) === '//') return false;
    if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:/.test(s)) return false;
    return true;
  };
  var SB_VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;
  var isMaterialRel = function (rel) { return /^素材\//.test(String(rel || '').replace(/\\/g, '/')); };

  // 素材视频（与 main.js sbVideoHtml 同结构；error 兜底仍由渲染层 enhanceMdVideo 接）
  function sbVideoHtml(src, relFromRoot, alt, title) {
    var cap = String(alt || title || '').trim();
    return '<figure class="md-video" data-md-video="1">'
      + '<video controls preload="metadata" playsinline src="' + escAttr(src) + '"'
      + ' data-md-video-src="' + escAttr(relFromRoot) + '"></video>'
      + (cap ? '<figcaption class="md-video-cap">' + escAttr(cap) + '</figcaption>' : '')
      + '<div class="md-video-fb" hidden>视频播不了：当前内核不支持该编码，或文件正被占用 / 已移动。'
      + '<button type="button" class="md-video-open" data-md-video-src="' + escAttr(relFromRoot) + '">用系统播放器打开</button>'
      + '</div></figure>';
  }

  // ---------- 活动库路径（相对图解析基准；5s 缓存，失败回落空串=原样保留） ----------
  var libPathCache = { at: 0, path: '' };
  function activeLibPath() {
    if (Date.now() - libPathCache.at < 5000) return Promise.resolve(libPathCache.path);
    return baseApi.listLibraries().then(function (r) {
      var libs = (r && r.libraries) || [];
      var activeId = r && r.activeId;
      var active = null;
      for (var i = 0; i < libs.length; i++) if (libs[i] && libs[i].id === activeId) active = libs[i];
      if (!active && libs.length === 1) active = libs[0];
      libPathCache = { at: Date.now(), path: (active && active.path) || '' };
      return libPathCache.path;
    }).catch(function () { return ''; });
  }

  // 相对路径 → asset:// URL：库根 + 文档目录 + 相对段，折叠 ./ 与 ../，越界原样放弃
  function resolveRelToAsset(libPath, docRel, rawRel) {
    if (!libPath) return null;
    var d = docRel ? posixDirname(String(docRel).replace(/\\/g, '/')) : '';
    var relFromRoot = (d && d !== '.') ? d + '/' + rawRel : rawRel;
    relFromRoot = posixNormalize(relFromRoot);
    if (relFromRoot.slice(0, 2) === '..' || relFromRoot.slice(0, 1) === '/') return { relFromRoot: '' };
    var base = String(libPath).replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
    var segs = relFromRoot.split('/').filter(Boolean);
    return { relFromRoot: relFromRoot, abs: base + '/' + segs.join('/') };
  }
  function posixDirname(p) { var i = p.lastIndexOf('/'); return i < 0 ? '.' : (i === 0 ? '/' : p.slice(0, i)); }
  function posixNormalize(p) {
    var abs = p.slice(0, 1) === '/';
    var parts = p.split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (seg === '' || seg === '.') continue;
      if (seg === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); continue; }
      out.push(seg);
    }
    var joined = out.join('/');
    return (abs ? '/' : '') + joined;
  }

  // ---------- KaTeX（逐条兜底，与 main.js renderMath 同口径：>200 条回落原样） ----------
  var KATEX_OPTS = { throwOnError: false, output: 'htmlAndMathml' };
  var mathCount = 0;
  function renderMath(tex, displayMode) {
    mathCount++;
    var delim = displayMode ? '$$' : '$';
    if (!katex || mathCount > 200) return '<span class="katex-raw">' + escHl(delim + tex + delim) + '</span>';
    try { return katex.renderToString(String(tex), Object.assign({}, KATEX_OPTS, { displayMode: !!displayMode })); }
    catch (_) { return '<span class="katex-raw">' + escHl(delim + tex + delim) + '</span>'; }
  }

  // ---------- 主体：与 main.js renderMarkdown 逐特性对齐 ----------
  var hlBlockCount = 0;
  function renderMarkdown(raw, docRel) {
    hlBlockCount = 0;
    mathCount = 0;
    try {
      var libPathPromise = activeLibPath();   // image renderer 里同步取不到 → 先发请求，渲染时读缓存快照
      // marked 的 image renderer 是同步的；相对图解析依赖 libPath。用「同步读缓存 + 微任务后重渲一次」
      // 会在首次打开时闪一帧无图 —— 不可接受。改法：readFile/previewFile 包装层先 await libPath
      // 再进渲染（见下方 renderWithLibPath），renderMarkdown 收 libPath 为同步参数。
      return libPathPromise.then(function (libPath) { return renderWithLibPath(raw, docRel, libPath); });
    } catch (e) {
      return Promise.resolve('<pre>' + String(raw == null ? '' : raw).replace(/</g, '&lt;') + '</pre>');
    }
  }

  function renderWithLibPath(raw, docRel, libPath) {
    try {
      var M = MKT; // UMD 导出对象本身带 use / parse（main.js 对 require('marked') 同样直接 .use）
      M.use({
        extensions: [{
          // v2.4 F1：[[wiki 链接]]（跳转由渲染层既有 .wikilink 点击链路接，与 Electron 同 DOM 契约）
          name: 'wikilink',
          level: 'inline',
          start: function (src) { var i = src.indexOf('[['); return i < 0 ? undefined : i; },
          tokenizer: function (src) {
            var m = /^\[\[([^\]\n]+)\]\]/.exec(src);
            if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim() };
          },
          renderer: function (token) {
            var t = String(token.target || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
            return '<a class="wikilink" href="#" data-wikilink="' + t + '">' + t + '</a>';
          },
        },
        { // 块级数学 $$…$$（start 的 off-by-one 机制照抄 main.js 注释口径）
          name: 'katexMathBlock',
          level: 'block',
          start: function (src) { var m = /\n\$\$/.exec(src); return m ? m.index + 1 : undefined; },
          tokenizer: function (src) {
            var m = /^\$\$([\s\S]+?)\$\$(?:\n|$)/.exec(src);
            if (m) return { type: 'katexMathBlock', raw: m[0], text: m[1].trim() };
          },
          renderer: function (token) { return renderMath(token.text, true) + '\n'; },
        },
        { // 行内数学 $…$（三条语法守卫照抄 main.js）
          name: 'katexMathInline',
          level: 'inline',
          start: function (src) { var i = src.indexOf('$'); return i < 0 ? undefined : i; },
          tokenizer: function (src) {
            var m = /^\$(?!\$)(?!\s)([^\n`$]+?)(?<!\s)\$(?!\$)/.exec(src);
            if (m) return { type: 'katexMathInline', raw: m[0], text: m[1] };
          },
          renderer: function (token) { return renderMath(token.text, false); },
        },
        { // ==高亮== → <mark class="md-mark[ md-mark-色]">（守卫照抄 main.js；v3.44 多色与 main.js 同口径：彩色式先试、默认式兜底，未知色标整段保留）
          name: 'mdHighlight',
          level: 'inline',
          start: function (src) { var i = src.indexOf('=='); return i < 0 ? undefined : i; },
          tokenizer: function (src) {
            var c = /^==(?=\S)!([rgbop]) ([^\n]+?)(?<=\S)==(?!==)/.exec(src);
            if (c) return { type: 'mdHighlight', raw: c[0], text: c[2], color: c[1] };
            var m = /^==(?=\S)([^\n]+?)(?<=\S)==(?!==)/.exec(src);
            if (m) return { type: 'mdHighlight', raw: m[0], text: m[1] };
          },
          renderer: function (token) {
            var t = String(token.text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            return '<mark class="md-mark' + (token.color ? ' md-mark-' + String(token.color) : '') + '">' + t + '</mark>';
          } }],
        renderer: {
          code: function (token) {
            var t = typeof token === 'string' ? { text: token, lang: arguments[1] } : (token || {});
            var text = String(t.text || '');
            var lang = String(t.lang || '').trim().split(/\s+/)[0].toLowerCase();
            if (lang === 'mermaid') return '<pre class="md-mermaid"><code class="language-mermaid">' + escHl(text) + '</code></pre>';
            hlBlockCount++;
            if (hlBlockCount > 80 || !hljs) return '<pre><code>' + escHl(text) + '</code></pre>';
            try {
              if (lang && hljs.getLanguage(lang)) {
                return '<pre><code class="hljs language-' + lang + '">' +
                  hljs.highlight(text, { language: lang, ignoreIllegals: true }).value + '</code></pre>';
              }
              if (text.length > 80) {
                var r = hljs.highlightAuto(text);
                if (r.language && r.relevance >= 5) {
                  return '<pre><code class="hljs language-' + r.language + '">' + r.value + '</code></pre>';
                }
              }
            } catch (_) {}
            return '<pre><code>' + escHl(text) + '</code></pre>';
          },
          image: function (token) {
            var href, title, alt;
            if (token && typeof token === 'object') { href = token.href; title = token.title; alt = token.text; }
            else { href = arguments[0]; title = arguments[1]; alt = arguments[2]; }
            var rawHref = String(href == null ? '' : href);
            var src = rawHref;
            var relFromRoot = '';
            if (isLibRelImg(rawHref)) {
              var hit = resolveRelToAsset(libPath, docRel, rawHref);
              if (hit && hit.abs) { relFromRoot = hit.relFromRoot; src = convertFileSrc(hit.abs); }
              else relFromRoot = '';
            }
            var t2 = title == null ? '' : String(title);
            var a = alt == null ? '' : String(alt);
            if (relFromRoot && isMaterialRel(relFromRoot) && SB_VIDEO_EXT_RE.test(relFromRoot)) {
              return sbVideoHtml(src, relFromRoot, a, t2);
            }
            var originalSrc = src === rawHref ? '' : ' data-md-src="' + escAttr(rawHref) + '"';
            return '<img src="' + escAttr(src) + '" alt="' + escAttr(a) + '"' + (t2 ? ' title="' + escAttr(t2) + '"' : '') + originalSrc + '>';
          },
        },
      });
      return M.parse(raw, { breaks: false, gfm: true });
    } catch (e) {
      return '<pre>' + String(raw == null ? '' : raw).replace(/</g, '&lt;') + '</pre>';
    }
  }

  // v2.10 D2：.txt 纯文本渲染（与 main.js txtToHtml 同口径）
  function txtToHtml(raw) {
    return '<pre class="txt-view">' + String(raw == null ? '' : raw)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') + '</pre>';
  }

  // ---------- 包装 window.api：readFile / previewFile 补 html，其余透传 ----------
  function readFileShim() {
    var args = Array.prototype.slice.call(arguments);
    return baseApi.readFile.apply(baseApi, args).then(function (res) {
      if (!res || !res.ok) return res;
      var rel = (res && res.rel) || (typeof args[0] === 'string' ? args[0] : (args[0] && args[0].rel)) || '';
      var rawOut = (res && res.raw) || '';
      var htmlOut = /\.txt$/i.test(rel) ? txtToHtml(rawOut) : renderMarkdown(rawOut, rel);
      return Promise.resolve(htmlOut).then(function (html) {
        return Object.assign({}, res, { html: html, docKind: res.docKind || (/\.txt$/i.test(rel) ? 'txt' : 'md') });
      });
    });
  }
  function previewFileShim() {
    var args = Array.prototype.slice.call(arguments);
    var a0 = args[0];
    var content = a0 && typeof a0 === 'object' ? String(a0.content == null ? '' : a0.content) : String(a0 == null ? '' : a0);
    var rel = a0 && typeof a0 === 'object' ? a0.rel : args[1];
    return Promise.resolve(renderMarkdown(content, rel)).then(function (html) {
      return { ok: true, html: html };
    });
  }

  window.api = new Proxy(baseApi, {
    get: function (t, prop) {
      var name = String(prop);
      if (name === 'readFile') return readFileShim;
      if (name === 'previewFile') return previewFileShim;
      return t[prop];
    },
  });

  console.log('[tauri-render] markdown 渲染层就绪（marked=' + (MKT ? 'ok' : 'missing')
    + ', hljs=' + (hljs ? 'ok' : 'missing') + ', katex=' + (katex ? 'ok' : 'missing') + ')');
})();
