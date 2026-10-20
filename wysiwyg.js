/* wysiwyg.js —— v3.1（REQ #7）「预览即编辑」：编辑档在渲染后的形态上直接改（contenteditable）
 *
 * 【分工边界】
 *   - renderer.js 只做「进入/离开 WYSIWYG 档」的接线（mode='edit' 时启用本模块）；
 *   - 本模块管三件事：
 *     ① enter(root)：把已渲染的预览 HTML 容器变成 contenteditable 可编辑；
 *     ② exit(root)：去 contenteditable、剥离编辑期状态（不动内容——内容归渲染链管）；
 *     ③ toMarkdown(root)：DOM 清洗 + turndown → md 源码（保存链用）。
 *   - 本模块**不改**任何保存/脏标记/撤销栈逻辑；只提供「从 DOM 拿回 md」这一个纯函数式出口。
 *
 * 【DOM 清洗白名单】（保存前必须转回源码形态的渲染增强产物）
 *   .katex           → annotation[x-tex] 取回 TeX 源，行内 $…$ / 块级 $$…$$（依赖 output:'htmlAndMathml'）
 *   .katex-raw       → 文本即源（含定界符），原样取回
 *   pre.md-mermaid   → code 文本即源 → ```mermaid 围栏
 *   pre>code         → 围栏代码块（language-xxx → 语言标注）
 *   figure.md-video  → data-md-video-src → ![cap](src) 图链接形态回写（与源 md 一致的写法）
 *   .md-todo / checkbox → - [ ] / - [x]
 *   其余：turndown 默认规则 + keep（img/表格）已覆盖；未知节点一律按 turndown 默认（unknownHandler 保文本）。
 *
 * 【为什么不能直接 turndown(root.innerHTML)】
 *   KaTeX 的 HTML 分支会把 'E=mc^2' 渲成一堆 span/mord，直接转 = 公式全毁；
 *   mermaid 包一层 bar/graph DOM = 围栏里混进工具条文本。必须先按白名单逐块摘出来。
 */
'use strict';
(function () {
  // turndown 由 index.html 以本地 script 引入（UMD 全局）；缺失时不炸启动，保存时给降级提示
  function turndownAvailable() { return typeof window.TurndownService === 'function'; }

  let td = null; // TurndownService 单例（懒建）
  function svc() {
    if (td) return td;
    td = new window.TurndownService({
      headingStyle: 'atx',        // # 风格标题（与仓内产出文档一致）
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      fence: '```',
      emDelimiter: '*',
      strongDelimiter: '**',
      hr: '---',
    });
    // 保留原生 md 语法的直通：这些节点 turndown 自带规则已覆盖（img/a/表格/列表），
    // 这里只补仓内特有形态：
    // 1) task list checkbox → - [ ] / - [x]（turndown 默认会把 <input> 丢掉）
    td.addRule('taskItem', {
      filter: function (node) {
        return node.nodeName === 'INPUT' && node.type === 'checkbox';
      },
      replacement: function (content, node) {
        return node.checked ? '[x] ' : '[ ] ';
      },
    });
    // 2) 删除线 → ~~…~~（GFM；turndown 默认不认 <del>）
    td.addRule('strikethrough', {
      filter: ['del', 's'],
      replacement: function (content) { return '~~' + content + '~~'; },
    });
    return td;
  }

  // ---- 白名单摘取：把渲染增强产物换成「带源码信息的占位注释节点」，turndown 再统一翻译 ----
  // 每个占位是 <template data-wd="…">，replacement 里按 data-wd 分发。
  var WD = { KATEX: 'katex', MERMAID: 'mermaid', VIDEO: 'video' };

  function makeHolder(kind, payload) {
    var t = document.createElement('template');
    t.setAttribute('data-wd', kind);
    t.setAttribute('data-wd-payload', payload);
    return t;
  }
  function holderReplacement(kindPrefix) {
    return {
      filter: function (node) {
        return node.nodeType === 1 && node.getAttribute && node.getAttribute('data-wd') === kindPrefix;
      },
      replacement: function (content, node) {
        return node.getAttribute('data-wd-payload') || '';
      },
    };
  }

  // KaTeX：annotation 里拿 TeX；display 判据 = 外层是否 .katex-display（块级）
  function extractKatex(root) {
    var out = [];
    var nodes = root.querySelectorAll('.katex, .katex-raw');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var tex, display = false;
      if (n.classList.contains('katex-raw')) {
        tex = n.textContent || ''; // 已含 $ / $$ 定界符，原样
      } else {
        var ann = n.querySelector('annotation[encoding="application/x-tex"]');
        if (!ann) continue; // output 配置没给 mathml → 摘不出源码，保守跳过（正文里留渲染结果也不丢块）
        tex = ann.textContent || '';
        display = !!n.closest('.katex-display');
        tex = display ? '$$\n' + tex + '\n$$' : '$' + tex + '$';
      }
      var holder = makeHolder(WD.KATEX, tex);
      n.parentNode.replaceChild(holder, n);
      out.push(holder);
    }
    return out;
  }

  // mermaid：pre.md-mermaid（或其 wrap）→ ```mermaid 围栏
  function extractMermaid(root) {
    var out = [];
    var wraps = root.querySelectorAll('.md-mermaid-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var w = wraps[i];
      var src = w.getAttribute('data-mmd-src') || '';
      var holder = makeHolder(WD.MERMAID, '```mermaid\n' + src + '\n```');
      w.parentNode.replaceChild(holder, w);
      out.push(holder);
    }
    // 未被增强的裸 pre.md-mermaid（增强失败回落态）
    var pres = root.querySelectorAll('pre.md-mermaid');
    for (var j = 0; j < pres.length; j++) {
      var p = pres[j];
      if (p.parentNode && p.parentNode.nodeType === 1 && p.parentNode.classList &&
          p.parentNode.classList.contains('md-mermaid-wrap')) continue;
      var code = p.querySelector('code');
      var src2 = (code || p).textContent || '';
      var h2 = makeHolder(WD.MERMAID, '```mermaid\n' + src2.trim() + '\n```');
      p.parentNode.replaceChild(h2, p);
      out.push(h2);
    }
    return out;
  }

  // 素材视频：figure.md-video → ![cap](src)（回写与源 md 一致的图链接写法）
  function extractVideo(root) {
    var out = [];
    var figs = root.querySelectorAll('figure.md-video');
    for (var i = 0; i < figs.length; i++) {
      var f = figs[i];
      var src = f.getAttribute('data-md-video-src') ||
                (f.querySelector('video') && f.querySelector('video').getAttribute('data-md-video-src')) || '';
      var cap = f.querySelector('figcaption');
      var capText = cap ? (cap.textContent || '').trim() : '';
      var holder = makeHolder(WD.VIDEO, '![' + capText + '](' + src + ')');
      f.parentNode.replaceChild(holder, f);
      out.push(holder);
    }
    return out;
  }

  // 围栏代码块：pre>code.language-xxx → ```xxx（turndown fenced 自带，但语言标注要自己补）
  function extractCode(root) {
    var out = [];
    var pres = root.querySelectorAll('pre');
    for (var i = 0; i < pres.length; i++) {
      var p = pres[i];
      if (p.querySelector('template[data-wd]')) continue; // 已被其他规则摘过
      var code = p.querySelector('code');
      if (!code) continue;
      var lang = '';
      (code.className || '').split(/\s+/).some(function (c) {
        var m = /^language-(.+)$/.exec(c);
        if (m) { lang = m[1]; return true; }
        return false;
      });
      if (!lang) continue; // 无语言标注 → turndown 默认规则可正确处理
      var holder = makeHolder('code', '```' + lang + '\n' + (code.textContent || '').replace(/\n$/, '') + '\n```');
      p.parentNode.replaceChild(holder, p);
      out.push(holder);
    }
    return out;
  }

  // ---- 主出口：DOM → md ----
  function toMarkdown(root) {
    if (!root || !root.cloneNode) return null;
    if (!turndownAvailable()) return null;
    var work = root.cloneNode(true); // 永不动真 DOM
    var holders = []
      .concat(extractKatex(work))
      .concat(extractMermaid(work))
      .concat(extractVideo(work))
      .concat(extractCode(work));
    var s = svc();
    s.addRule('wdKatex', holderReplacement(WD.KATEX));
    s.addRule('wdMermaid', holderReplacement(WD.MERMAID));
    s.addRule('wdVideo', holderReplacement(WD.VIDEO));
    s.addRule('wdCode', holderReplacement('code'));
    var md;
    try {
      md = s.turndown(work);
    } catch (e) {
      return null;
    } finally {
      holders.length = 0;
      // 规则只加不删会泄漏：本服务实例生命周期与页面同，同名 addRule 幂等覆盖，无需删
    }
    // turndown 会把占位 template 前后的空行吞掉，修补常见破排：围栏/公式块前后补空行
    md = md
      .replace(/\n{3,}/g, '\n\n') // 归一空行
      .replace(/([^\n])\n(```)/g, '$1\n\n$2')
      .replace(/(```[^\n]*\n[\s\S]*?\n```)\n([^\n`])/g, '$1\n\n$2');
    return md;
  }

  // ---- 编辑态开关 ----
  function enter(root) {
    if (!root) return false;
    root.setAttribute('contenteditable', 'true');
    root.setAttribute('spellcheck', 'false');
    root.classList.add('wysiwyg-editing');
    return true;
  }
  function exit(root) {
    if (!root) return;
    root.removeAttribute('contenteditable');
    root.removeAttribute('spellcheck');
    root.classList.remove('wysiwyg-editing');
    // 清掉残留选区（避免退出后光标悬在只读内容上）
    var sel = window.getSelection && window.getSelection();
    if (sel && sel.rangeCount && root.contains(sel.anchorNode)) sel.removeAllRanges();
  }

  window.WYSIWYG = {
    available: turndownAvailable,
    enter: enter,
    exit: exit,
    toMarkdown: toMarkdown,
  };
})();
