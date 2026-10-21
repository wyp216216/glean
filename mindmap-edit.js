/* ============================================================================
 * mindmap-edit.js —— V3.2 #12 脑图编辑的**纯逻辑核**（零依赖、零 DOM、可在 node 里跑）
 *
 * 为什么单独成文件（而不是塞进 renderer.js）：
 *   ① 这段逻辑是本需求唯一的「会写坏用户文档」的地方，必须能被门禁**真跑**（变异源码 →
 *      require 临时副本 → 断言真模块满足判据 / 变异体违反判据）。renderer.js 依赖 window，
 *      node 里 require 不进来，塞进去就只能做字符串断言 = 假牙。
 *   ② 载入方式与 wysiwyg.js 一致：index.html 里普通 <script>（全局 MindmapEdit）+ 打包白名单。
 *
 * 铁律（规格 §一 1.1）：**绝不「树 → 整篇 md」重生成**。这里所有函数只做「行级最小补丁」，
 *   输入输出都是行数组 / 单行，任何时候都不重建文档结构。
 * ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MindmapEdit = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // ---------- 基础 ----------
  function detectEol(raw) {
    return String(raw == null ? '' : raw).indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  }
  function rtrim(s) { return String(s == null ? '' : s).replace(/[ \t]+$/, ''); }
  function ltrim(s) { return String(s == null ? '' : s).replace(/^[ \t]+/, ''); }
  function indentOf(s) { const m = /^[ \t]*/.exec(String(s == null ? '' : s)); return m ? m[0].length : 0; }

  /**
   * 解析单行 → { kind, level, indent, marker, sep, check, inline, trail }
   * 不认识的行（段落/引用/代码/表格/分隔线）返回 null —— 它们**不进索引**。
   */
  function parseLine(line) {
    const s = String(line == null ? '' : line);
    const trail = (/[ \t]*$/.exec(s) || [''])[0];
    const head = s.slice(0, s.length - trail.length);
    let m = /^(#{1,6})([ \t]+)(.*)$/.exec(head);
    if (m) {
      const body = rtrim(m[3]);
      return {
        kind: 'heading', level: m[1].length, indent: 0,
        marker: m[1], sep: m[2], check: '', inline: body, text: body, trail: trail,
      };
    }
    m = /^([ \t]*)([-*+]|\d+\.)([ \t]+)(.*)$/.exec(head);
    if (m) {
      const rest = rtrim(m[4]);
      const chk = /^\[([ xX])\][ \t]+/.exec(rest);
      const check = chk ? chk[0] : '';
      const inline = check ? rest.slice(check.length) : rest;
      return {
        kind: 'li', level: 0, indent: m[1].length, pad: m[1],
        marker: m[2], sep: m[3], check: check, inline: inline,
        text: check + inline, trail: trail,
      };
    }
    return null;
  }

  /**
   * 行内 markdown → 纯文本（用于与 markmap 节点 textContent 比对；只求「能对上」，不求完美）
   * ★ 实测必踩：markmap 的节点 content 是**转义后的 HTML**，中文一律变成数字实体
   *   （`甲` → `&#x7532;`，见 markmap-lib.js:18655 render）。DOM 的 textContent 是解码后的，
   *   所以这里必须解数字实体，否则任何中文节点都比不上 → 编辑整体禁用（假故障）。
   *   顺序：先解数字实体、最后解 &amp;（否则 `&amp;#x7532;` 会被二次解码）。
   */
  function plainOf(s) {
    let t = String(s == null ? '' : s);
    t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    t = t.replace(/`([^`]*)`/g, '$1');
    t = t.replace(/(\*\*|__)(.*?)\1/g, '$2');
    t = t.replace(/(\*|_)(.*?)\1/g, '$2');
    t = t.replace(/~~(.*?)~~/g, '$1');
    t = t.replace(/<br\s*\/?>/gi, ' ');
    t = t.replace(/<[^>]+>/g, '');
    t = t.replace(/&#x([0-9a-fA-F]{1,6});/g, function (_m, h) {
      try { return String.fromCodePoint(parseInt(h, 16)); } catch (_e) { return _m; }
    });
    t = t.replace(/&#(\d{1,7});/g, function (_m, d) {
      try { return String.fromCodePoint(parseInt(d, 10)); } catch (_e) { return _m; }
    });
    t = t.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    return t.replace(/\s+/g, ' ').trim();
  }

  /** 行内「标记签名」：纯文本编辑前后必须完全一致，否则视为格式化（__x__→**x** 这类归一化把格式改坏） */
  function inlineSig(s) {
    const t = String(s == null ? '' : s);
    const out = [];
    const re = /(\*\*|__|~~|`|!\[|\]\(|\[|\]\(|<\/?[a-zA-Z][^>]*>)/g;
    let m;
    while ((m = re.exec(t))) out.push(m[1]);
    return out.join('|');
  }

  // ---------- 行索引 ----------
  /**
   * buildLineIndex(raw) → { eol, lines, entries }
   *   entries：按源码顺序（= markmap 的渲染前序）排列的「会被画成节点」的行
   *   ★ 段落 / 引用 / 表格 / 分隔线 / **围栏代码块内的行** 一律不进索引
   */
  function buildLineIndex(raw) {
    const src = String(raw == null ? '' : raw);
    const eol = detectEol(src);
    const lines = src.split(/\r?\n/);
    const entries = [];
    let fence = '';
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
      if (fence) {                       // 代码块内部：整段跳过
        if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = '';
        continue;
      }
      if (fm) { fence = fm[1]; continue; }   // 代码块起始行本身也不是节点
      if (/^[ \t]*>/.test(line)) continue;   // 引用不进树
      if (/^[ \t]*\|/.test(line)) continue;  // 表格不进树
      if (/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/.test(line)) continue; // 分隔线
      const e = parseLine(line);
      if (!e) continue;
      e.line = i;
      entries.push(e);
    }
    return { eol: eol, lines: lines, entries: entries };
  }

  // ---------- 自建树（父子 + 块范围）----------
  /**
   * buildTree(index) → { roots, flat }
   *   flat：前序（= 源码顺序），每个节点带 parent / children / depth / blockStart / blockEnd（行号，含首不含尾）
   *   父子规则：标题按 # 数量入栈；列表项按缩进入栈；列表项可挂在最近的标题下。
   */
  function buildTree(index) {
    const entries = (index && index.entries) || [];
    const total = (index && index.lines ? index.lines.length : 0);
    const roots = [];
    const stack = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      while (stack.length) {
        const top = stack[stack.length - 1];
        let pops = false;
        if (e.kind === 'heading') {
          pops = top.kind === 'heading' && top.level >= e.level;
        } else if (top.kind === 'heading') {
          pops = false;                       // 列表项挂在标题下
        } else {
          pops = top.indent >= e.indent;
        }
        if (!pops) break;
        stack.pop();
      }
      e.parent = stack.length ? stack[stack.length - 1] : null;
      e.children = [];
      e.depth = stack.length;
      (e.parent ? e.parent.children : roots).push(e);
      stack.push(e);
    }
    // 块范围：把「本节点 + 它的子节点 + 它的续行」圈成一块，供缩进/换序整块搬动
    //   ★ 两块规则不同，实测踩过：
    //     标题 = 一直吃到「下一个同级/更高级条目」之前（标题拥有其下全部正文，段落也算）；
    //     列表项 = 只吃「子条目 + 缩进更深的续行（含围栏代码块内部）」，遇到**顶格**的段落/代码块就停。
    //     踩坑现场：`- [ ] 待办` 后面空行 + 顶格段落，若按「下一个同级条目」算块，段落与代码块会被
    //     当成它的子内容一起搬走 → 换序后段落跑到别的条目下面（结构改写，违反铁律①）。
    const lineDepth = Object.create(null);
    for (let i = 0; i < entries.length; i++) lineDepth[entries[i].line] = entries[i].depth;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      let nextSame = total;
      for (let j = i + 1; j < entries.length; j++) {
        if (entries[j].depth <= e.depth) { nextSame = entries[j].line; break; }
      }
      e.blockStart = e.line;
      if (e.kind === 'heading') { e.blockEnd = nextSame; continue; }
      let end = e.line + 1;
      let fence = '';
      for (let ln = e.line + 1; ln < nextSame; ln++) {
        const s = index.lines[ln] == null ? '' : index.lines[ln];
        const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(s);
        if (fence) {
          if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = '';
          end = ln + 1;
          continue;
        }
        if (fm && indentOf(s) > e.indent) { fence = fm[1]; end = ln + 1; continue; }
        if (!s.trim()) continue;                                  // 空行不判定
        const d = lineDepth[ln];
        if ((d != null && d > e.depth) || indentOf(s) > e.indent) { end = ln + 1; continue; }
        break;                                                    // 顶格段落/代码块 = 父级内容
      }
      e.blockEnd = Math.min(end, nextSame);
    }
    return { roots: roots, flat: entries };
  }

  /**
   * bindNodes(flat, domTexts) —— 规格 §3.4 的「当场断言」：节点 ↔ 原文行 的对应必须能对上。
   *   返回 { ok:true, mode:'strict'|'partial', map:[DOM 索引 → flat 索引] } | { ok:false, reason }
   *
   * 两档：
   *   ① strict：节点数与索引项数**相等**，逐个文本全等 → 1:1。
   *   ② partial：节点数不等时（markmap-lib 会**静默丢整段子树**，见下），按顺序做子序列匹配。
   *
   * ★ 为什么要有 partial 档（实测事实，不是宽容）：
   *   markmap-lib.js:6212-6220 的 addChild 里，同一父节点下「先来了列表(level 8) 又来标题/pre/table
   *   (level ≤7)」会把 parent.children 直接**清空**（`parent.childrenLevel > node.level → children=[]`），
   *   于是 `# A` / `- 甲` / `## B` 这种最常见的结构，脑图里 甲 直接消失。
   *   若坚持「数不等即禁用」，绝大多数真实文档都不可编辑 —— 但也不能为了能编辑就错位写回：
   *   partial 只在「该文本在索引里**唯一**」时才接受（唯一文本 ⟺ 唯一行），有重名一律禁用。
   */
  function bindNodes(flat, domTexts) {
    const a = Array.isArray(flat) ? flat : [];
    const b = (Array.isArray(domTexts) ? domTexts : [])
      .map((t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim());
    // markmap 在「文档不以标题开头」时会造一个 content 为空的**合成根**（纯列表文档实测）→ 不对应任何一行
    if (b.length === a.length + 1 && b[0] === '' && a.length && plainOf(a[0].text) !== '') b.shift();
    if (a.length === b.length) {
      for (let i = 0; i < a.length; i++) {
        const want = plainOf(a[i].text);
        if (want !== b[i]) return { ok: false, reason: 'text', at: i, want: want, got: b[i] };
      }
      return { ok: true, mode: 'strict', map: a.map(function (_x, i) { return i; }) };
    }
    const map = [];
    let cursor = 0;
    for (let i = 0; i < b.length; i++) {
      let hit = -1;
      for (let j = cursor; j < a.length; j++) {
        if (plainOf(a[j].text) === b[i]) { hit = j; break; }
      }
      if (hit < 0) return { ok: false, reason: 'text', at: i, want: '(未匹配)', got: b[i] };
      // 唯一性硬约束：该文本在**整个索引**里只能出现一次，否则无法断定这个节点来自哪一行
      let dup = 0;
      for (let k = 0; k < a.length; k++) if (plainOf(a[k].text) === b[i]) dup++;
      if (dup !== 1) return { ok: false, reason: 'ambiguous', at: i, text: b[i], dup: dup };
      map.push(hit);
      cursor = hit + 1;
    }
    return { ok: true, mode: 'partial', map: map };
  }

  // ---------- 单行补丁 ----------
  function patchLine(line, newInline) {
    const e = parseLine(line);
    if (!e) return null;
    if (e.kind === 'heading') return e.marker + e.sep + newInline + e.trail;
    // ★ 缩进原样回填（pad 是原文的前导空白，Tab 文档不会被悄悄改成空格）
    return e.pad + e.marker + e.sep + e.check + newInline + e.trail;
  }

  /**
   * planEdits(raw, edits) —— 规格 §3.3 的核心：**要么整批成功，要么一条都不改**。
   *   edits: [{ line(0-based), oldText, newText }]
   *   返回 { ok:true, next, changed } | { ok:false, error, failed:[{line,reason}] }
   *   error：STALE_ANCHOR（双锚不符）/ READONLY（复选框行）/ FORMAT（行内标记变了）/
   *          BAD_LINE（不是标题或列表行）/ EMPTY（空文本）/ DUP（同一行两条）
   *   ★ 不存在「部分写」的路径：任一失败即 return，next 不生成。
   */
  function planEdits(raw, edits) {
    const src = String(raw == null ? '' : raw);
    const eol = detectEol(src);
    const lines = src.split(/\r?\n/);
    const list = Array.isArray(edits) ? edits : [];
    if (!list.length) return { ok: true, next: src, changed: 0, eol: eol };
    const failed = [];
    const seen = Object.create(null);
    const linesOut = lines.slice();
    let changed = 0;
    for (const ed of list) {
      const line = Number(ed && ed.line);
      const oldText = String(ed && ed.oldText == null ? '' : ed.oldText);
      const newText = String(ed && ed.newText == null ? '' : ed.newText);
      if (!(line >= 0) || line >= lines.length) { failed.push({ line: line, reason: 'BAD_LINE' }); continue; }
      if (seen[line]) { failed.push({ line: line, reason: 'DUP' }); continue; }
      seen[line] = true;
      const e = parseLine(lines[line]);
      if (!e) { failed.push({ line: line, reason: 'BAD_LINE' }); continue; }
      if (e.check) { failed.push({ line: line, reason: 'READONLY' }); continue; }
      if (e.inline !== oldText) { failed.push({ line: line, reason: 'STALE_ANCHOR' }); continue; }
      if (!newText.trim()) { failed.push({ line: line, reason: 'EMPTY' }); continue; }
      if (/[\r\n]/.test(newText)) { failed.push({ line: line, reason: 'FORMAT' }); continue; }
      // FORMAT 判据（inlineSig 序列相等才放行）的边界（fix(review) S3，写明不写错）：
      //   「标记签名**序列**相等」理论上可穿过 —— 如 old = `[甲](x)`、new = `[乙](y)`，两者 sig 同为
      //   [ '[', ']', '(', ')' ]，会通过本判据把新文本整行写入 → 凭空造出一个链接。
      //   但 UI 路径**不可达**：mmStartEdit 在进入编辑前就对 old inline 做了 inlineSig 非空拦截
      //   （「该节点含行内格式，脑图只支持纯文本编辑」），能走到 planEdits 的 old 一定 sig===''；
      //   此时本判据退化为「new 的 sig 也必须是 ''」—— 即纯文本编辑，链接/加粗凭空造不出来。
      //   ★ 若未来出现绕过 mmStartEdit 的调用方（如 AI 直写），必须先在此加严：
      //     `if (inlineSig(oldText) !== '' || inlineSig(newText) !== '') → FORMAT`。
      if (inlineSig(newText) !== inlineSig(oldText)) { failed.push({ line: line, reason: 'FORMAT' }); continue; }
      const out = patchLine(lines[line], newText);
      if (out == null) { failed.push({ line: line, reason: 'BAD_LINE' }); continue; }
      linesOut[line] = out;
      changed++;
    }
    if (failed.length) return { ok: false, error: failed[0].reason, failed: failed, changed: 0 };
    return { ok: true, next: linesOut.join(eol), changed: changed, eol: eol };
  }

  // ---------- 结构操作（同父重排 / 缩进升降）----------
  const INDENT_UNIT = 2;

  /** 缩进升降：整块（含子节点与正文）同移，只动列表项；标题不缩进 */
  function shiftIndent(raw, line, dir) {
    const src = String(raw == null ? '' : raw);
    const eol = detectEol(src);
    const idx = buildLineIndex(src);
    const tree = buildTree(idx);
    const node = tree.flat.find(function (x) { return x.line === Number(line); });
    if (!node) return { ok: false, error: 'NO_NODE' };
    if (node.kind !== 'li') return { ok: false, error: 'BAD_KIND' };
    const delta = (dir > 0 ? 1 : -1) * INDENT_UNIT;
    if (node.indent + delta < 0) return { ok: false, error: 'NO_ROOM' };
    const lines = idx.lines.slice();
    for (let i = node.blockStart; i < node.blockEnd; i++) {
      const s = lines[i];
      if (!s || !s.trim()) continue;
      if (delta > 0) lines[i] = new Array(delta + 1).join(' ') + s;
      else {
        let k = 0;
        while (k < -delta && (s[k] === ' ' || s[k] === '\t')) k++;
        lines[i] = s.slice(k);
      }
    }
    return { ok: true, next: lines.join(eol), changed: 1 };
  }

  /** 同父重排：与紧邻兄弟整块交换（兄弟块在源码里必然连续） */
  function moveSibling(raw, line, dir) {
    const src = String(raw == null ? '' : raw);
    const eol = detectEol(src);
    const idx = buildLineIndex(src);
    const tree = buildTree(idx);
    const node = tree.flat.find(function (x) { return x.line === Number(line); });
    if (!node) return { ok: false, error: 'NO_NODE' };
    const sibs = node.parent ? node.parent.children : tree.roots;
    const at = sibs.indexOf(node);
    const to = at + (dir > 0 ? 1 : -1);
    if (at < 0 || to < 0 || to >= sibs.length) return { ok: false, error: 'NO_ROOM' };
    const a = sibs[at];
    const b = sibs[to];
    const first = a.blockStart < b.blockStart ? a : b;
    const second = first === a ? b : a;
    if (first.blockEnd !== second.blockStart) return { ok: false, error: 'NOT_ADJACENT' };
    const lines = idx.lines.slice();
    const head = lines.slice(0, first.blockStart);
    const blkA = lines.slice(first.blockStart, first.blockEnd);
    const blkB = lines.slice(second.blockStart, second.blockEnd);
    const tail = lines.slice(second.blockEnd);
    const next = head.concat(blkB, blkA, tail).join(eol);
    return { ok: true, next: next, changed: 1 };
  }

  return {
    INDENT_UNIT: INDENT_UNIT,
    detectEol: detectEol,
    parseLine: parseLine,
    plainOf: plainOf,
    inlineSig: inlineSig,
    buildLineIndex: buildLineIndex,
    buildTree: buildTree,
    bindNodes: bindNodes,
    patchLine: patchLine,
    planEdits: planEdits,
    shiftIndent: shiftIndent,
    moveSibling: moveSibling,
  };
});
