'use strict';
/* ==================================================================
 * office/ooxml.js —— v3.0.0 批 5（REQ-2102~2104）：块模型 → 最小 OOXML 包
 *
 * 两个产物：
 *   buildDocx(blocks, meta) → Buffer（docx 包：Content_Types / _rels / document / styles / numbering）
 *   buildXlsx(blocks, meta) → Buffer（xlsx 包：Content_Types / _rels / workbook / rels / sheetN）
 *
 * ★ 与导入侧**强制互认**（本批最硬的验收 = round-trip）：
 *   - 标题：pStyle w:val="Heading1|2|3"（导入侧按此还原 #/##/###）
 *   - 列表：w:numPr + numId=1（有序 decimal）/ 2（无序 bullet）—— 与导入侧 numId==='1' 判据一致
 *   - 加粗/斜体：w:b / w:i
 *   - 表格：w:tbl → w:tr → w:tc → w:p → w:r → w:t（导入侧首行当表头）
 *   - 单元格：t="inlineStr" + <is><t>（比 sharedStrings 少一层索引表，导入侧同样能读）
 *
 * 为什么带 numbering.xml / styles.xml：不写这两份，Word 里标题没有大纲级别、列表退化成普通段落
 * （能打开 ≠ 能用）。最小集指的是「不含 theme/fontTable/settings 等非必需件」，不是「能省则省」。
 * ================================================================== */

const { zipWrite } = require('./zipw');

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_SML = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** XML 文本转义（& < > 必转；引号在属性里才需要，文本节点里一并转更安全） */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// ==================== docx ====================

const CONTENT_TYPES_DOCX = XML_HEAD + `
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;

const RELS_DOCX = XML_HEAD + `
<Relationships xmlns="${NS_PKG_REL}">
<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS_DOCX = XML_HEAD + `
<Relationships xmlns="${NS_PKG_REL}">
<Relationship Id="rId1" Type="${NS_R}/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="${NS_R}/numbering" Target="numbering.xml"/>
</Relationships>`;

const STYLES_DOCX = XML_HEAD + `
<w:styles xmlns:w="${NS_W}">
<w:docDefaults><w:rPrDefault><w:rPr>
<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/>
<w:sz w:val="22"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>
<w:pPr><w:outlineLvl w:val="0"/><w:spacing w:before="240" w:after="120"/></w:pPr>
<w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/>
<w:pPr><w:outlineLvl w:val="1"/><w:spacing w:before="200" w:after="100"/></w:pPr>
<w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/>
<w:pPr><w:outlineLvl w:val="2"/><w:spacing w:before="160" w:after="80"/></w:pPr>
<w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/>
<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`;

const NUMBERING_DOCX = XML_HEAD + `
<w:numbering xmlns:w="${NS_W}">
<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/>
<w:pPr><w:ind w:left="420" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>
<w:pPr><w:ind w:left="420" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`;

/** 一个 run（bold / ital / code 三态） */
function runXml(r, forceMono) {
  const text = String((r && r.text) || '');
  if (!text) return '';
  const props = [];
  if (r && r.bold) props.push('<w:b/>');
  if (r && r.ital) props.push('<w:i/>');
  if ((r && r.code) || forceMono) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
  const rPr = props.length ? '<w:rPr>' + props.join('') + '</w:rPr>' : '';
  // xml:space="preserve" 保前后空格（否则 Word 吞空格，round-trip 文本会短一截）
  return '<w:r>' + rPr + '<w:t xml:space="preserve">' + esc(text) + '</w:t></w:r>';
}

function paraXml(block) {
  const runs = (block.runs || []).map((r) => runXml(r, false)).join('') || '<w:r><w:t xml:space="preserve"></w:t></w:r>';
  if (block.type === 'h') return '<w:p><w:pPr><w:pStyle w:val="Heading' + block.level + '"/></w:pPr>' + runs + '</w:p>';
  if (block.type === 'li') {
    const numId = block.ordered ? 1 : 2;
    return '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + numId + '"/></w:numPr></w:pPr>' + runs + '</w:p>';
  }
  if (block.quote) return '<w:p><w:pPr><w:ind w:left="420"/></w:pPr>' + runs + '</w:p>';
  return '<w:p>' + runs + '</w:p>';
}

function tableXml(rows) {
  const width = Math.max(...(rows || []).map((r) => r.length), 1);
  const out = ['<w:tbl>'];
  // 表格边框（不写 tblPr 时 Word 显示无框线，肉眼看不出是表格）
  out.push('<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>'
    + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((k) => '<w:' + k + ' w:val="single" w:sz="4" w:space="0" w:color="999999"/>').join('')
    + '</w:tblBorders></w:tblPr>');
  for (const r of (rows || [])) {
    out.push('<w:tr>');
    for (let c = 0; c < width; c++) {
      const cell = r[c] == null ? '' : String(r[c]);
      out.push('<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr><w:p>'
        + (cell ? runXml({ text: cell, bold: false, ital: false, code: false }, false) : '') + '</w:p></w:tc>');
    }
    out.push('</w:tr>');
  }
  out.push('</w:tbl>');
  return out.join('');
}

function buildDocx(blocks) {
  const body = [];
  for (const b of blocks || []) {
    if (b.type === 'table') { body.push(tableXml(b.rows)); continue; }
    if (b.type === 'code') {
      // 代码块 → 每行一个等宽段落（round-trip 会还原成普通段落，已在保真清单声明）
      for (const line of String(b.text || '').split('\n')) {
        body.push('<w:p><w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr>'
          + '<w:t xml:space="preserve">' + esc(line) + '</w:t></w:r></w:p>');
      }
      continue;
    }
    body.push(paraXml(b));
  }
  const doc = XML_HEAD + '\n<w:document xmlns:w="' + NS_W + '"><w:body>'
    + body.join('')
    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>'
    + '</w:body></w:document>';

  return zipWrite([
    { name: '[Content_Types].xml', data: CONTENT_TYPES_DOCX },
    { name: '_rels/.rels', data: RELS_DOCX },
    { name: 'word/document.xml', data: doc },
    { name: 'word/styles.xml', data: STYLES_DOCX },
    { name: 'word/numbering.xml', data: NUMBERING_DOCX },
    { name: 'word/_rels/document.xml.rels', data: DOC_RELS_DOCX },
  ], { deflate: true });
}

// ==================== xlsx ====================

const CONTENT_PREFIX = XML_HEAD + `
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`;

const RELS_XLSX = XML_HEAD + `
<Relationships xmlns="${NS_PKG_REL}">
<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

/** sheet 名：取该表之前最近的标题文本（去掉非法字符、截 20 字），否则「表N」 */
function sheetNameOf(blocks, idx, tableNo) {
  for (let i = idx - 1; i >= 0; i--) {
    const b = blocks[i];
    if (b && b.type === 'h') {
      const t = (b.runs || []).map((r) => r.text).join('').replace(/[\\\/?*[\]:]/g, '').trim();
      if (t) return t.slice(0, 20);
      break;
    }
    if (b && b.type === 'table') break; // 上一个表之前才找标题，避免两张表同名
  }
  return '表' + tableNo;
}

function cellXml(ref, value) {
  const v = value == null ? '' : String(value);
  if (!v) return '';
  // 纯数字 → 数值单元格（Excel 才能求和）；其余走 inlineStr
  if (/^-?\d+(\.\d+)?$/.test(v)) return '<c r="' + ref + '"><v>' + v + '</v></c>';
  return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
}

function colName(i) {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sheetXml(rows) {
  const out = [XML_HEAD, '<worksheet xmlns="' + NS_SML + '"><sheetData>'];
  rows.forEach((r, ri) => {
    const cells = (r || []).map((v, ci) => cellXml(colName(ci) + (ri + 1), v)).join('');
    out.push('<row r="' + (ri + 1) + '">' + cells + '</row>');
  });
  out.push('</sheetData></worksheet>');
  return out.join('');
}

/**
 * 块模型 → xlsx 包。
 * 口径（写清）：**每张表格一个 sheet**；无表格时把全文按行塞进单个 sheet（列 A），保证「导出必定有内容」。
 */
function buildXlsx(blocks) {
  const list = blocks || [];
  const tables = [];
  list.forEach((b, i) => { if (b.type === 'table') tables.push({ rows: b.rows, idx: i }); });

  let sheets;
  if (tables.length) {
    sheets = tables.map((t, k) => ({ name: sheetNameOf(list, t.idx, k + 1), rows: t.rows }));
  } else {
    const lines = [];
    for (const b of list) {
      if (b.type === 'table' || b.type === 'code') lines.push([String(b.text || '')]);
      else {
        const txt = (b.runs || []).map((r) => r.text).join('');
        if (txt) lines.push([txt]);
      }
    }
    sheets = [{ name: '正文', rows: lines.length ? lines : [['（空文档）']] }];
  }

  // sheet 名去重（Excel 不允许同名）
  const used = new Set();
  for (const s of sheets) {
    let name = s.name || '表';
    let n = 2;
    while (used.has(name)) { name = (s.name || '表').slice(0, 17) + '(' + n + ')'; n++; }
    used.add(name);
    s.name = name;
  }

  const entries = [
    { name: '[Content_Types].xml', data: CONTENT_PREFIX
      + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')
      + '</Types>' },
    { name: '_rels/.rels', data: RELS_XLSX },
    { name: 'xl/workbook.xml', data: XML_HEAD + '\n<workbook xmlns="' + NS_SML + '" xmlns:r="' + NS_R + '"><sheets>'
      + sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('')
      + '</sheets></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">'
      + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + NS_R + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('')
      + '</Relationships>' },
  ];
  sheets.forEach((s, i) => entries.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s.rows) }));
  return zipWrite(entries, { deflate: true });
}

module.exports = { buildDocx, buildXlsx, esc, sheetNameOf, colName };
