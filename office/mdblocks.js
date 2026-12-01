'use strict';
/* ==================================================================
 * office/mdblocks.js —— v3.0.0 批 5（REQ-2102）：Markdown → 块模型（导出侧共用）
 *
 * 为什么先转「块模型」而不是直接拼 OOXML：
 *   docx 与 xlsx 两条导出链路都要吃同一份 md；块模型是两边唯一的中间表示，
 *   避免「docx 一套解析、xlsx 另一套解析」的第二套真源（与导入侧 convertToMd 单点同纪律）。
 *
 * 支持的块（与导入侧能产出的结构对齐，多出来的也尽量认）：
 *   h1~h6（h4~h6 归 H3） / p / li（有序、无序） / table / code（围栏） / 引用（降级为段）
 * 行内：**粗** / *斜* / `码`
 *
 * 纪律：纯函数、零依赖、不碰 fs；无匹配时宁可当普通段落，也不猜。
 * ================================================================== */

/** 行内切分：**粗** / *斜* / `码` → run 列表 [{ text, bold, ital, code }] */
function parseInline(text) {
  const runs = [];
  const s = String(text == null ? '' : text);
  // 顺序敏感：先粗后斜（** 比 * 长），再行内码
  const re = /(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) runs.push({ text: s.slice(last, m.index), bold: false, ital: false, code: false });
    if (m[2] != null) runs.push({ text: m[2], bold: true, ital: false, code: false });
    else if (m[4] != null) runs.push({ text: m[4], bold: false, ital: true, code: false });
    else runs.push({ text: m[6], bold: false, ital: false, code: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) runs.push({ text: s.slice(last), bold: false, ital: false, code: false });
  return runs.length ? runs : [{ text: '', bold: false, ital: false, code: false }];
}

/** 表格行切分：按未转义的 | 切，去掉首尾空段，`\|` 还原成 | */
function splitRow(line) {
  const s = String(line || '').trim();
  const body = s.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const isTableSep = (line) => /^\s*\|?[\s:-]*-[\s:-]*\|/.test(String(line || '')) && /^\s*\|?[\s:|-]+\|?\s*$/.test(String(line || ''));
const TBL_START = (line) => /^\s*\|/.test(String(line || ''));

/**
 * md → 块数组。
 * @returns {Array<{type:'h'|'p'|'li'|'table'|'code', level?:number, ordered?:boolean, runs?:Array, rows?:Array<Array<string>>, text?:string}>}
 */
function mdToBlocks(md) {
  const lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // 围栏代码块
    if (/^\s*```/.test(line)) {
      const lang = String(line).replace(/^\s*```/, '').trim();
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++; }
      if (i < lines.length) i++; // 跳过收尾围栏
      blocks.push({ type: 'code', lang, text: buf.join('\n') });
      continue;
    }

    // 表格：当前行是 | 开头且下一行是分隔行
    if (TBL_START(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const rows = [splitRow(line)];
      const aligns = splitRow(lines[i + 1]);
      i += 2;
      while (i < lines.length && TBL_START(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      blocks.push({ type: 'table', rows, aligns });
      continue;
    }

    // 标题
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      // ★ v3.0 批 8d：**加** mdLevel 保留原始级别（h4~h6 仍是 4~6），level 继续 clamp 到 3。
      //   为什么要两者并存：docx/xlsx 的样式契约只认 Heading1~3（改 level 会让它们的
      //   既有断言与产物集体变形），而 pptx 要按「#### 及更深 → 并入正文」计数降级，
      //   必须拿到原始级别。加字段是向后兼容的最小改法。
      blocks.push({ type: 'h', level: Math.min(3, h[1].length), mdLevel: h[1].length, runs: parseInline(h[2].trim()) });
      i++;
      continue;
    }

    // 列表项（有序 / 无序）
    const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1][0]);
      blocks.push({ type: 'li', ordered, runs: parseInline(li[2].trim()) });
      i++;
      continue;
    }

    // 引用 → 普通段落（降级：md 的 > 不映射，导出前已在保真清单里声明）
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) {
      blocks.push({ type: 'p', quote: true, runs: parseInline(q[1].trim()) });
      i++;
      continue;
    }

    // 分隔线 / 空行 → 跳过
    if (/^\s*([-*_])\1{2,}\s*$/.test(line) || !line.trim()) { i++; continue; }

    // 普通段落（逐行 1:1；与导入侧「每段一个 <w:p>」同粒度，round-trip 才可比）
    blocks.push({ type: 'p', runs: parseInline(line.trim()) });
    i++;
  }
  return blocks;
}

/** 块模型 → 纯文本（用于 xlsx 无表格时的兜底 sheet，以及保真清单里的「字数」提示） */
function blocksToText(blocks) {
  const out = [];
  for (const b of blocks || []) {
    if (b.type === 'table') {
      const w = Math.max(...b.rows.map((r) => r.length), 0);
      for (const r of b.rows) {
        const cells = r.slice();
        while (cells.length < w) cells.push('');
        out.push('| ' + cells.join(' | ') + ' |');
      }
    } else if (b.type === 'code') out.push(b.text);
    else out.push((b.runs || []).map((r) => r.text).join(''));
  }
  return out.join('\n');
}

module.exports = { mdToBlocks, parseInline, splitRow, blocksToText };
