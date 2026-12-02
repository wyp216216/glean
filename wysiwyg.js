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
 *   .md-mermaid-wrap → 取 wrap 内 pre.md-mermaid>code 的原始图源 → ```mermaid 围栏
 *   pre>code         → 围栏代码块（language-xxx → 语言标注；class 可能是 "hljs language-js"）
 *   figure.md-video  → data-md-video-src → ![cap](src) 图链接形态回写（与源 md 一致的写法）
 *   .md-todo / checkbox → - [ ] / - [x]
 *   其余：turndown 默认规则 + keep（img/表格）已覆盖；未知节点一律按 turndown 默认（unknownHandler 保文本）。
 *
 * 【为什么不能直接 turndown(root.innerHTML)】
 *   KaTeX 的 HTML 分支会把 'E=mc^2' 渲成一堆 span/mord，直接转 = 公式全毁；
 *   mermaid 包一层 bar/graph DOM = 围栏里混进工具条文本。必须先按白名单逐块摘出来。
 *
 * 【占位载体必须是普通元素，不能用 <template>】（v3.1 真机走查踩过，静默丢全文）
 *   turndown 遍历走 childNodes，而 <template> 的子节点在 .content 里、childNodes 恒空
 *   → 占位被当作「无内容节点」整体丢弃 → 公式/mermaid/代码块全消失且不报错。
 *   故用 <span data-wd data-wd-payload>（源码放属性，不进 childNodes 免被二次转换）。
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
    // turndown **没有**内置 table 规则：默认会把 <table> 展平成纯文本，WYSIWYG 保存即丢表格
    // （本 bug 根因）。img/a/列表 turndown 确实自带规则；「表格」须本项目手写补 GFM 表格
    // （见下方 addRule('table')）。以下再补两类仓内特有形态：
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
    // 3) 表格 → GFM（turndown 无内置 table 规则，必须手写，否则保存丢表格）
    //    - 遍历 thead/tbody 的 tr，每个 th/td 文本拼成 `| 单元格 |`；
    //    - 表头后补分隔行 `| --- | --- |`；列对齐从 th/td 的 text-align / align 映射
    //      （:--- 左 / :--: 中 / ---: 右；无对齐则纯 ---）；
    //    - 单元格内 `|` 转义为 `\|`、换行压成空格，避免破坏 `|` 分隔结构。
    td.addRule('table', {
      filter: 'table',
      replacement: function (content, node) {
        function cellsOf(row) {
          return row ? [].slice.call(row.querySelectorAll('th, td')) : [];
        }
        function alignmentOf(cell) {
          var a = (cell.getAttribute && cell.getAttribute('align')) || '';
          var st = (cell.style && cell.style.textAlign) || '';
          var v = (st || a).toLowerCase();
          if (v === 'center' || v === 'centre') return 'center';
          if (v === 'right') return 'right';
          if (v === 'left') return 'left';
          return '';
        }
        // 单元格文本：递归取子节点；白名单占位 span（katex/mermaid 等）取回源码载荷，避免丢公式
        function cellText(cell) {
          if (!cell) return '';
          var out = '', cn = cell.childNodes;
          for (var i = 0; i < cn.length; i++) {
            var n = cn[i];
            if (n.nodeType === 3) out += n.nodeValue;                 // 文本节点
            else if (n.nodeType === 1) {                              // 元素节点
              if (n.tagName === 'BR') { out += '<br>'; continue; }    // 硬换行：单元格内 <br> 序列化为 <br>（GFM 单元格换行载体；marked 渲染侧原样保留）
              if (n.getAttribute && n.getAttribute('data-tbl-ctrl')) continue; // 内联表格控制件：零文本，跳过（防序列化污染）
              if (n.getAttribute && n.getAttribute('data-wd')) out += (n.getAttribute('data-wd-payload') || '');
              else out += cellText(n);                                // 递归取文本
            }
          }
          return out;
        }
        // 转义：先反斜杠、再管道（避免 \| 被二次转义）、换行压空格（GFM 单元格内禁裸换行）
        function escapeCell(t) {
          return String(t)
            .replace(/\\/g, '\\\\')
            .replace(/\|/g, '\\|')
            .replace(/\r?\n/g, ' ');
        }

        // 收集行：有 thead 取 thead 首 tr 作表头、tbody 作数据；无 thead 则首 tr 当表头
        var thead = node.querySelector('thead');
        var tbody = node.querySelector('tbody');
        var allTrs = [].slice.call(node.querySelectorAll('tr'));
        var headerRow, dataRows = [];
        if (thead && thead.querySelector('tr')) {
          headerRow = thead.querySelector('tr');
          if (tbody) dataRows = [].slice.call(tbody.querySelectorAll('tr'));
        } else {
          headerRow = allTrs[0];
          dataRows = allTrs.slice(1);
        }
        if (!headerRow) return '';

        var headerCells = cellsOf(headerRow);
        var colCount = headerCells.length;
        dataRows.forEach(function (r) {
          var c = cellsOf(r).length;
          if (c > colCount) colCount = c;
        });
        if (colCount === 0) return '';

        var aligns = [];
        for (var k = 0; k < colCount; k++) aligns.push(alignmentOf(headerCells[k]));

        function lineFor(row) {
          var cells = cellsOf(row), parts = [];
          for (var k = 0; k < colCount; k++) {
            var c = cells[k];
            if (!c) parts.push('');
            else if (node.hasAttribute('data-wd-copy')) {
              parts.push(td.turndown(c).replace(/(^|[^\\])\|/g, '$1\\|').replace(/\r?\n/g, ' '));
            } else parts.push(escapeCell(cellText(c).trim()));
          }
          return '| ' + parts.join(' | ') + ' |';
        }
        function sepLine() {
          var anyNonLeft = aligns.indexOf('center') >= 0 || aligns.indexOf('right') >= 0;
          var parts = [];
          for (var k = 0; k < colCount; k++) {
            var a = aligns[k];
            if (anyNonLeft) {
              if (a === 'center') parts.push(':--:');
              else if (a === 'right') parts.push('---:');
              else parts.push(':---'); // 混合对齐时左也显式（与 tbl* 同形，两路径闭环）
            } else {
              parts.push('---');       // 全左 / 无对齐 → 纯 ---（字节兼容旧版）
            }
          }
          return '| ' + parts.join(' | ') + ' |';
        }

        var lines = [lineFor(headerRow), sepLine()];
        dataRows.forEach(function (r) { lines.push(lineFor(r)); });
        return lines.join('\n');
      },
    });
    Object.keys(WD).forEach(function (key) {
      td.addRule('wd-' + WD[key], holderReplacement(WD[key]));
    });
    return td;
  }

  // ---- 白名单摘取：把渲染增强产物换成「带源码信息的占位节点」，turndown 再统一翻译 ----
  // 每个占位是 <span data-wd data-wd-payload>源码</span>，replacement 里按 data-wd 分发。
  //
  // ★★★ 载体与内容都必须满足 turndown 的「非空」前提（v3.1 真机走查两次踩坑）：
  //   ① 载体不能是 <template>：turndown 遍历走 childNodes，而 template 的子节点在 .content
  //      里、childNodes 恒空 → 占位被当无内容节点整体丢弃。
  //   ② 载体里**必须放一段非空文本**：turndown 的行内处理会先 isBlank(node)，
  //      属性再丰富也救不了"空元素被判空白"——实测 <span data-wd data-wd-payload>$x$</span>
  //      若不含文本，turndown 直接输出 "前后"（占位整块蒸发，且不报错）。
  //      故 textContent 放一份**可见占位文字**，源码仍放属性（replacement 只读属性）。
  var WD = { KATEX: 'katex', MERMAID: 'mermaid', VIDEO: 'video', CODE: 'code', INLINE: 'inline' };
  var HOLDER_TEXT = '\u2063'; // 不可见分隔符：只为让 turndown 认为节点非空，不会漏进正文

  function makeHolder(kind, payload) {
    var s = document.createElement('span');
    s.setAttribute('data-wd', kind);
    s.setAttribute('data-wd-payload', payload);
    s.textContent = HOLDER_TEXT;
    return s;
  }
  // ★ 围栏 / 块公式的载荷归一：结束标记前绝不带空行。
  //   真机实测：往返后 md 从 239 字涨到 241 字，多出的正是「结束围栏前」与「结束 $$ 前」两处空行。
  //   在**载荷出口**收掉最稳：不会误伤正文里本来就有的空行（那些由 turndown 正常产出）。
  //
  //   ★★★ 替换串必须用**函数形式**（v3.1 真机走查踩过，块公式被削成单个 $）：
  //     String.replace 的替换串里 `$` 是特殊字符 —— '$1' 是分组引用、'$$' 是**字面 $**。
  //     写 replace(re, '\n$$') 实际得到的是「一个换行 + 一个 $」，结束定界符直接少一个。
  //     返回函数时返回值按字面处理，不再有任何 $ 解析。
  function cleanFence(payload) {
    var s = String(payload);
    s = s.replace(/\n+$/, '');                                        // 末尾多余换行
    s = s.replace(/\n+(\n?```)$/, function () { return '\n```'; });   // 结束围栏前压成一个 \n
    s = s.replace(/\n+(\n?\$\$)$/, function () { return '\n$$'; });   // 结束 $$ 前压成一个 \n
    return s;
  }
  // ★ 块公式可能被 turndown 在定界符中间插换行（'$$\n…\n$' + '\n$' 这类），
  //   真机见过 '$$$' —— 即结束定界符被拆成 '$' + '$$'。统一收：连续 3 个以上 $ 压回 2 个。
  function fixDollarRuns(md) {
    return md.replace(/\${3,}/g, '$$');
  }
  function holderReplacement(kindPrefix) {
    return {
      filter: function (node) {
        return node.nodeType === 1 && node.getAttribute && node.getAttribute('data-wd') === kindPrefix;
      },
      replacement: function (content, node) {
        return cleanFence(node.getAttribute('data-wd-payload') || '');
      },
    };
  }

  // KaTeX：annotation 里拿 TeX；display 判据 = 自己或祖先命中 .katex-display（块级）
  //   ★ 真机实测：块公式的外层就是 <span class="katex-display">，自己就是那个节点，
  //     故 closest 必须能命中自身（Element.closest 包含自身，✓）。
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
        if (!ann) continue; // output 配置没给 mathml → 摘不出源码，保守跳过
        // ★ 去掉 tex 自身可能带的定界符（KaTeX annotation 偶尔回带 $，若再包一层 → '$$$'）
        tex = String(ann.textContent || '').replace(/^\s*\$+|\$+\s*$/g, '').trim();
        display = !!n.closest('.katex-display');
        tex = display ? '$$\n' + tex + '\n$$' : '$' + tex + '$';
      }
      // 块公式：连外层 .katex-display 一起换掉（否则留下空 span，turndown 会产出空行）
      var target = display && n.closest('.katex-display') ? n.closest('.katex-display') : n;
      var holder = makeHolder(WD.KATEX, tex);
      target.parentNode.replaceChild(holder, target);
      out.push(holder);
    }
    return out;
  }

  // mermaid：优先从 wrap 里的「码」视图 pre>code 取原始图源（★ 比 data-mmd-src 可靠：
  //   真机实测 data-mmd-src 在某些时序下读不到，而 pre.md-mermaid>code 是渲染链必留的实体）
  function extractMermaid(root) {
    var out = [];
    var wraps = root.querySelectorAll('.md-mermaid-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var w = wraps[i];
      var codeEl = w.querySelector('pre.md-mermaid code') || w.querySelector('pre code');
      var src = codeEl ? String(codeEl.textContent || '') : (w.getAttribute('data-mmd-src') || '');
      src = src.replace(/\n+$/, '');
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
  //   ★ 真机实测 class 形如 "hljs language-js"（高亮库里插了 hljs 类），
  //     故必须按空白切分逐个试，不能用 === 'language-js' 或前缀匹配。
  function extractCode(root) {
    var out = [];
    var pres = root.querySelectorAll('pre');
    for (var i = 0; i < pres.length; i++) {
      var p = pres[i];
      if (p.querySelector('[data-wd]')) continue;   // 已被其他规则摘过
      var code = p.querySelector('code');
      if (!code) continue;
      var lang = '';
      (code.className || '').split(/\s+/).some(function (c) {
        var m = /^language-(.+)$/.exec(c);
        if (m) { lang = m[1]; return true; }
        return false;
      });
      if (!lang) continue; // 无语言标注 → turndown 默认规则可正确处理
      var holder = makeHolder(WD.CODE, '```' + lang + '\n' + (code.textContent || '').replace(/\n$/, '') + '\n```');
      p.parentNode.replaceChild(holder, p);
      out.push(holder);
    }
    return out;
  }

  // ---- 主出口：DOM → md ----
  function toMarkdown(root, options) {
    if (!root || !root.cloneNode) return null;
    if (!turndownAvailable()) return null;
    var work = root.cloneNode(true); // 永不动真 DOM
    extractKatex(work);
    extractMermaid(work);
    extractVideo(work);
    var forCopy = options && options.forCopy;
    if (forCopy) {
      work.querySelectorAll('a.wikilink, mark.md-mark').forEach(function (node) {
        var wiki = node.tagName === 'A';
        var payload = wiki ? '[[' + node.textContent + ']]' : '==' + node.textContent + '==';
        node.replaceWith(makeHolder(WD.INLINE, payload));
      });
      work.querySelectorAll('table').forEach(function (table) { table.setAttribute('data-wd-copy', ''); });
    } else extractCode(work);
    var s = svc();
    var md;
    try {
      md = s.turndown(work);
    } catch (e) {
      return null;
    }
    // ★★★ 后处理只做「归一」，**不做**"给围栏/公式补空行"（v3.1 真机走查踩过）
    //   曾写 /([^\n])\n(```)/g → $1\n\n$2 想补"围栏前空行"，但它分不清**开头**围栏和
    //   **结尾**围栏 —— 结尾 ``` 前面也是 [^\n]\n，于是每块末尾都多出一行空行，
    //   往返后 md 从 239 字涨到 241 字（正是"往返擅自改写格式"）。
    //   而真机实测 turndown 原样输出是 "代码块：```js\n…\n```最后一段"，块间隔由
    //   turndown 自己的 blankReplacement / 段落规则保证，根本不需要我们补。
    //   → 只保留空行归一 + HOLDER_TEXT 兜底清理。
    if (!forCopy) md = md.replace(/\n{3,}/g, '\n\n');       // 复制时保留代码块里的连续空行
    if (md.indexOf(HOLDER_TEXT) >= 0) md = md.split(HOLDER_TEXT).join('');
    // ★ 补末尾换行：turndown 输出不带结尾换行，而源 md 几乎都有（POSIX 文本约定）。
    //   不补的话每次「进去改一个字再保存」都会削掉文件末尾那个换行 —— 属于擅自改写格式。
    if (md.length && md.charAt(md.length - 1) !== '\n') md += '\n';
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
