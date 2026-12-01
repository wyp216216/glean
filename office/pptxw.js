'use strict';
/* ==================================================================
 * office/pptxw.js —— v3.0.0 批 8d（REQ-2403 / D-65）：块模型 → 最小合法 PPTX 包
 *
 * 定位：写侧**第三份**，与 ooxml.js 的 buildDocx / buildXlsx 同组织方式
 *   （块模型进 → Buffer 出；只 require 内置与同目录模块；不碰 fs）。
 *
 * ★ 与读侧**强制互认**（本批最硬的验收 = round-trip）：
 *   每页第 1 个 `<a:p>` = 页标题，其后每个 `<a:p>` = 一个正文段落。
 *   `parsePptx` 读回时把第 1 个当 `**标题**`、其余当 `- 要点` —— 所以：
 *     · `p` 与 `li` 在 pptx 里都渲染成 body 段落，读回同形。**这是映射表的一部分，
 *       不是降级**（对我们没有信息损失，只是读侧分不出这两者）。
 *     · `<a:p>` 必须写成**无属性**的 `<a:p>`（读侧用 `/<a:p>/` 精确匹配）。
 *
 * ★ 分页口径（D-65 拍板）：**一页对应一个 `##`**，封面恒有 1 页。
 *   **不拆页** —— 一节要点再多也不自动拆成两页：「一页一个 `##`」的可预期性
 *   优先于版面美观，版式让用户打开 PowerPoint 自己调。
 *   **空文档也产出 1 页封面**（标题用文件名），绝不产 0 页 ——
 *   `parsePptx` 找不到 slideN.xml 会抛错，自产自销就炸。
 *
 * ★ 降级清单（D-65）：「做不到可以，瞒着不行」。每项带**本次**计数 ——
 *   只说「不支持表格」不说「本次有几张表」等于没说。
 *
 * ★ 最小合法包：PPTX 是 OPC 包，缺件 PowerPoint 直接拒开。两大主因是
 *   ① `[Content_Types].xml` 漏 Override ② 某条 `.rels` 的 Target 悬空。
 *   两条都由 _check_v3_pptx.js D 段逐条咬住。
 * ================================================================== */

const { zipWrite } = require('./zipw');
const { esc } = require('./ooxml');

const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

// 幻灯片尺寸：10in × 7.5in（EMU，914400 = 1in）—— 4:3，最保守的默认
const SLIDE_W = 9144000;
const SLIDE_H = 6858000;
const PAD_X = 838200;
const TITLE_Y = 365125;
const TITLE_H = 1325563;
const BODY_Y = 1825625;
const BODY_H = 4351338;

/** 取块的纯文本（runs 拼起来） */
function textOf(b) {
  return ((b && b.runs) || []).map((r) => String((r && r.text) || '')).join('');
}

// ---------- 单页 XML ----------

/**
 * 一个 p:sp。
 * @param {number} id 形状 id（同页内唯一）
 * @param {string} name 形状名
 * @param {string} paras 已拼好的 `<a:p>` 串
 */
function spXml(id, name, x, y, cx, cy, paras, anchor) {
  return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + esc(name) + '"/>'
    + '<p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr/></p:nvSpPr>'
    + '<p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>'
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
    + '<p:txBody><a:bodyPr' + (anchor ? ' anchor="' + anchor + '"' : '') + '><a:normAutofit/></a:bodyPr>'
    + '<a:lstStyle/>' + paras + '</p:txBody></p:sp>';
}

/** 一个 `<a:p>`（★ 无属性 —— 读侧按 `/<a:p>/` 精确匹配，带属性就读不回来） */
function paraXml(text, opts) {
  const t = String(text == null ? '' : text);
  if (!t) return '';
  const o = opts || {};
  const sz = o.sz || 1800;
  const b = o.bold ? ' b="1"' : '';
  const face = o.mono ? '<a:latin typeface="Consolas"/><a:ea typeface="Consolas"/>' : '';
  return '<a:p><a:r><a:rPr lang="zh-CN" sz="' + sz + '"' + b + '>' + face + '</a:rPr>'
    + '<a:t>' + esc(t) + '</a:t></a:r></a:p>';
}

const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
  + '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>'
  + '<a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

function slideXml(page) {
  const titleParas = paraXml(page.title, { sz: 3200, bold: true });
  const bodyParas = (page.body || []).map((it) => paraXml(it.text, { sz: 1800, mono: it.mono })).join('');
  const shapes = spXml(2, 'Title', PAD_X, TITLE_Y, SLIDE_W - PAD_X * 2, TITLE_H, titleParas, 'ctr')
    + (bodyParas ? spXml(3, 'Body', PAD_X, BODY_Y, SLIDE_W - PAD_X * 2, BODY_H, bodyParas, 't') : '');
  return XML_HEAD + '\n<p:sld xmlns:a="' + NS_A + '" xmlns:r="' + NS_R + '" xmlns:p="' + NS_P + '">'
    + '<p:cSld><p:spTree>' + EMPTY_TREE + shapes + '</p:spTree></p:cSld>'
    + '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
}

// ---------- 包内固定部件 ----------

const PRESENTATION_HEAD = XML_HEAD + '\n<p:presentation xmlns:a="' + NS_A + '" xmlns:r="' + NS_R
  + '" xmlns:p="' + NS_P + '" saveSubsetFonts="1">'
  + '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>';

function presentationXml(slideCount) {
  const ids = [];
  for (let i = 0; i < slideCount; i++) ids.push('<p:sldId id="' + (256 + i) + '" r:id="rId' + (i + 3) + '"/>');
  return PRESENTATION_HEAD + '<p:sldIdLst>' + ids.join('') + '</p:sldIdLst>'
    + '<p:sldSz cx="' + SLIDE_W + '" cy="' + SLIDE_H + '"/>'
    + '<p:notesSz cx="' + SLIDE_H + '" cy="' + SLIDE_W + '"/></p:presentation>';
}

function presentationRelsXml(slideCount) {
  const out = ['<Relationship Id="rId1" Type="' + NS_R + '/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rId2" Type="' + NS_R + '/theme" Target="theme/theme1.xml"/>'];
  for (let i = 0; i < slideCount; i++) {
    out.push('<Relationship Id="rId' + (i + 3) + '" Type="' + NS_R + '/slide" Target="slides/slide' + (i + 1) + '.xml"/>');
  }
  return XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">' + out.join('') + '</Relationships>';
}

const ROOT_RELS = XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">'
  + '<Relationship Id="rId1" Type="' + NS_R + '/officeDocument" Target="ppt/presentation.xml"/>'
  + '</Relationships>';

const SLIDE_MASTER = XML_HEAD + '\n<p:sldMaster xmlns:a="' + NS_A + '" xmlns:r="' + NS_R + '" xmlns:p="' + NS_P + '">'
  + '<p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>'
  + '<p:spTree>' + EMPTY_TREE + '</p:spTree></p:cSld>'
  + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2"'
  + ' accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6"'
  + ' hlink="hlink" folHlink="folHlink"/>'
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
  + '</p:sldMaster>';

const SLIDE_MASTER_RELS = XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">'
  + '<Relationship Id="rId1" Type="' + NS_R + '/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
  + '<Relationship Id="rId2" Type="' + NS_R + '/theme" Target="../theme/theme1.xml"/>'
  + '</Relationships>';

const SLIDE_LAYOUT = XML_HEAD + '\n<p:sldLayout xmlns:a="' + NS_A + '" xmlns:r="' + NS_R + '" xmlns:p="' + NS_P + '"'
  + ' type="blank" preserve="1">'
  + '<p:cSld name="空白"><p:spTree>' + EMPTY_TREE + '</p:spTree></p:cSld>'
  + '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>';

const SLIDE_LAYOUT_RELS = XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">'
  + '<Relationship Id="rId1" Type="' + NS_R + '/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'
  + '</Relationships>';

/** 每个 slide 的 rels（★ T4 的变异锚就是这条 Target —— 写成相对 correct 的一级目录才对） */
function slideRelsXml() {
  return XML_HEAD + '\n<Relationships xmlns="' + NS_PKG_REL + '">'
    + '<Relationship Id="rId1" Type="' + NS_R + '/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>'
    + '</Relationships>';
}

const THEME = XML_HEAD + '\n<a:theme xmlns:a="' + NS_A + '" name="Glean">'
  + '<a:themeElements>'
  + '<a:clrScheme name="Glean">'
  + '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>'
  + '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>'
  + '<a:dk2><a:srgbClr val="44546A"/></a:dk2>'
  + '<a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>'
  + '<a:accent1><a:srgbClr val="4472C4"/></a:accent1>'
  + '<a:accent2><a:srgbClr val="ED7D31"/></a:accent2>'
  + '<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>'
  + '<a:accent4><a:srgbClr val="FFC000"/></a:accent4>'
  + '<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>'
  + '<a:accent6><a:srgbClr val="70AD47"/></a:accent6>'
  + '<a:hlink><a:srgbClr val="0563C1"/></a:hlink>'
  + '<a:folHlink><a:srgbClr val="954F72"/></a:folHlink>'
  + '</a:clrScheme>'
  + '<a:fontScheme name="Glean">'
  + '<a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
  + '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>'
  + '</a:fontScheme>'
  + '<a:fmtScheme name="Glean">'
  + '<a:fillStyleLst>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '</a:fillStyleLst>'
  + '<a:lnStyleLst>'
  + '<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:prstDash val="solid"/></a:ln>'
  + '<a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:prstDash val="solid"/></a:ln>'
  + '<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:prstDash val="solid"/></a:ln>'
  + '</a:lnStyleLst>'
  + '<a:effectStyleLst>'
  + '<a:effectStyle><a:effectLst/></a:effectStyle>'
  + '<a:effectStyle><a:effectLst/></a:effectStyle>'
  + '<a:effectStyle><a:effectLst/></a:effectStyle>'
  + '</a:effectStyleLst>'
  + '<a:bgFillStyleLst>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  + '</a:bgFillStyleLst>'
  + '</a:fmtScheme>'
  + '</a:themeElements>'
  + '<a:objectDefaults/><a:extraClrSchemeLst/></a:theme>';

const CT_THEME = '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>';

function contentTypesXml(slideCount) {
  const ov = [
    '<Override PartName="/ppt/presentation.xml" ContentType="' + CT + '.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="' + CT + '.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="' + CT + '.slideLayout+xml"/>',
    CT_THEME,
  ];
  for (let i = 0; i < slideCount; i++) {
    ov.push('<Override PartName="/ppt/slides/slide' + (i + 1) + '.xml" ContentType="' + CT + '.slide+xml"/>');
  }
  return XML_HEAD + '\n<Types xmlns="' + CT_NS + '">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + ov.join('') + '</Types>';
}

/** 把页数组打成一条完整 OPC 包 */
function packPages(pages) {
  const n = pages.length;
  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml(n) },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'ppt/presentation.xml', data: presentationXml(n) },
    { name: 'ppt/_rels/presentation.xml.rels', data: presentationRelsXml(n) },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: SLIDE_MASTER },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: SLIDE_MASTER_RELS },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: SLIDE_LAYOUT },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: SLIDE_LAYOUT_RELS },
    { name: 'ppt/theme/theme1.xml', data: THEME },
  ];
  pages.forEach((p, i) => {
    entries.push({ name: 'ppt/slides/slide' + (i + 1) + '.xml', data: slideXml(p) });
    entries.push({ name: 'ppt/slides/_rels/slide' + (i + 1) + '.xml.rels', data: slideRelsXml() });
  });
  return zipWrite(entries, { deflate: true });
}

/** 空文档 / 空块：1 页封面（标题用文件名），**绝不产 0 页** */
function emptyPptx(meta) {
  const m = meta || {};
  return packPages([{ title: String(m.baseName || '未命名'), body: [] }]);
}

/**
 * 块模型 → pptx 包。
 * @param {Array} blocks mdToBlocks 的产物
 * @param {{baseName?:string}} [meta] 无 `#` 时封面标题取 baseName（rel 的 basename，去扩展名）
 * @returns {{buf:Buffer, slides:number, degrade:Array<{feature:string,count:number,where:string}>}}
 */
function buildPptx(blocks, meta) {
  const m = meta || {};
  const list = Array.isArray(blocks) ? blocks : [];
  if (!list.length) return { buf: emptyPptx(meta), slides: 1, degrade: [
    { feature: '文档标题', count: 1, where: '第1页 · 文档没有一级标题，封面标题取文件名' },
  ] };

  // ---- 降级聚合：同 feature 累计 count，where 记首次出现的位置 ----
  const agg = new Map();
  function bump(feature, pageNo, label, n) {
    const add = (typeof n === 'number' && isFinite(n)) ? n : 1;
    const hit = agg.get(feature);
    if (hit) { hit.count += add; return; }
    agg.set(feature, { feature: feature, count: add, where: '第' + pageNo + '页 · ' + label });
  }

  const pages = [{ title: '', body: [] }];
  let cur = pages[0];
  let pageNo = 1;
  let titled = false;
  // ★ 累加型降级项必须记「首次出现的那一页」：收尾统一 bump 时若把页码写死成 1，
  //   where 就会给出一个可核对、但假的位置 —— 比不说更糟。0 表示尚未出现。
  let deepTitle = 0, deepTitlePage = 0;
  let inlineMarks = 0, inlineMarksPage = 0;
  let images = 0, imagesPage = 0;

  const bodyTextOf = (runs) => {
    let out = '';
    for (const r of (runs || [])) {
      let t = String((r && r.text) || '');
      // 图片：不嵌入，只留 alt 文字（D-65）
      const imgs = t.match(/!\[([^\]]*)\]\(([^)]*)\)/g);
      if (imgs) {
        if (!imagesPage) imagesPage = pageNo;
        images += imgs.length;
        t = t.replace(/!\[([^\]]*)\]\(([^)]*)\)/g, '$1');
      }
      if (r && (r.bold || r.ital || r.code)) {
        if (!inlineMarksPage) inlineMarksPage = pageNo;
        inlineMarks += 1;
      }
      out += t;
    }
    return out;
  };

  for (const b of list) {
    if (b.type === 'h') {
      const lv = (typeof b.mdLevel === 'number') ? b.mdLevel : b.level;
      const txt = textOf(b);
      if (lv === 1 && !titled && pages.length === 1 && !pages[0].title) {
        pages[0].title = txt;
        titled = true;
        continue;
      }
      if (b.level === 2) {
        cur = { title: txt, body: [] };
        pages.push(cur);
        pageNo = pages.length;
        continue;
      }
      if (lv >= 4) {
        if (!deepTitlePage) deepTitlePage = pageNo;
        deepTitle += 1;
      }
      // ### 与 ####+ 都并入当前页正文（文字不丢；### 加粗、#### 普通，读侧都当 body 段）
      cur.body.push(textOf(b));
      continue;
    }
    if (b.type === 'li' || b.type === 'p') { cur.body.push(bodyTextOf(b.runs)); continue; }
    if (b.type === 'table') {
      bump('表格', pageNo, 'md 表格拍平成文本网格');
      const rows = b.rows || [];
      const w = rows.reduce((mx, r) => Math.max(mx, (r || []).length), 0);
      for (const r of rows) {
        const cells = (r || []).slice();
        while (cells.length < w) cells.push('');
        cur.body.push(cells.map((c) => String(c == null ? '' : c)).join('  '));
      }
      continue;
    }
    if (b.type === 'code') {
      bump('代码块', pageNo, '代码块导出为等宽正文，高亮与缩进语意见 D-65');
      const lines = String(b.text == null ? '' : b.text).split('\n');
      for (const ln of lines) cur.body.push({ text: ln, mono: true });
      continue;
    }
    cur.body.push(textOf(b));
  }

  // 无 `#` → 封面标题取文件名（并告知：这个标题是编出来的）
  if (!pages[0].title) {
    pages[0].title = String(m.baseName || '未命名');
    bump('文档标题', 1, '文档没有一级标题，封面标题取文件名');
  }
  if (deepTitle) bump('深层标题', deepTitlePage || 1, '#### 及更深的标题并入当前页正文（文字不丢）', deepTitle);
  if (inlineMarks) bump('行内格式', inlineMarksPage || 1, '粗体/斜体/行内代码不保留格式，只留文字', inlineMarks);
  if (images) bump('图片', imagesPage || 1, '图片不嵌入，只留 alt 文字', images);

  // body 项可能是字符串（表格网格/普通正文）或 {text, mono}（代码行）
  for (const pg of pages) {
    pg.body = (pg.body || []).map((it) => (typeof it === 'string' ? { text: it, mono: false } : it))
      .filter((it) => String(it.text || '').length > 0);
  }

  return { buf: packPages(pages), slides: pages.length, degrade: Array.from(agg.values()) };
}

module.exports = { buildPptx, emptyPptx };
