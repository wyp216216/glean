#!/usr/bin/env node
/**
 * _probe_v33_degrade.js — v3.3 REQ #2 多类型阅读：degrade 实测清单（无头，不开 Electron）
 *
 * 目的：门禁/探针的 fixture 只有「纯段落 + 标题」，degrade 恒为 0 条，不足以写进交付说明。
 * 本脚本构造「全特性」docx / xlsx / pptx 各一份（覆盖 office/index.js degrade 探测的全部类别），
 * 走真 office:preview handler（复用 _check_v33_rd.js B9 的无头 harness），逐条打印 {feature,count,where}。
 *
 * 运行：node _probe_v33_degrade.js
 * 退出码：全类命中 = 0，有类未命中 = 1
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = __dirname;

// ---- zip 构造器（store 方法，真 CRC）——第 3 处复用，已登记 ooxml-fixture 块候选 ----
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const makeZip = (entries) => {
  const chunks = []; const central = []; let off = 0;
  for (const [name, data] of entries) {
    const nb = Buffer.from(name, 'utf8'); const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
    chunks.push(lh, nb, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nb.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(off, 42);
    central.push(Buffer.concat([cd, nb]));
    off += 30 + nb.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat(chunks.concat([cdBuf, eocd]));
};

// ---- 无头 ctx（同 B9） ----
const makeCtx = (dir) => ({
  diag: () => {},
  findLib: (id) => (id === 'L1' ? { id: 'L1', path: dir } : null),
  activeLib: () => ({ id: 'L1', path: dir }),
  officeOnOf: () => true,
  scheduleIndex: () => {},
  clipboard: null,
  safeJoin: (base, rel) => {
    const p = path.resolve(String(base), String(rel));
    const b = path.resolve(String(base));
    if (p !== b && !p.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
    return p;
  },
});

const runPreview = (mod, dir, rel) => {
  const handlers = new Map();
  mod.register({ handle: (name, fn) => handlers.set(name, fn) }, makeCtx(dir));
  return handlers.get('office:preview')(null, { libId: 'L1', rel });
};

// ==================== 全特性 fixture ====================
// 1px 透明 PNG（哑媒体占位即可，探测按条目名计数）
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

// docx：覆盖 9 类 degrade（页眉页脚/脚注尾注/批注/嵌入图片/嵌入对象/文本框/域代码/修订痕迹/合并单元格）
// 正文另含：普通段/加粗/斜体/有序列表/无序列表/H1-H3/普通表格（验证 tblToMd 本体）
const DOC_XML = XML
  + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
  + '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>全特性测试文档</w:t></w:r></w:p>'
  + '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>加粗文本</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>斜体文本</w:t></w:r></w:p>'
  + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>有序项甲</w:t></w:r></w:p>'
  + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>无序项乙</w:t></w:r></w:p>'
  + '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>小节</w:t></w:r></w:p>'
  + // 表格：表头 2 列 + 数据 2 行，首行数据行带 gridSpan（合并单元格 degrade①）+ vMerge（②）
  '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>名称</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>数量</w:t></w:r></w:p></w:tc></w:tr>'
  + '<w:tr><w:tc><w:p><w:r><w:t>合并跨列</w:t></w:r></w:p></w:tc>'
  + '<w:tc><w:p><w:r><w:t>占位</w:t></w:r></w:p></w:tc></w:tr>'
  + '<w:tr><w:tc><w:tcPr><w:vMerge w:val="continue"/></w:tcPr><w:p><w:r><w:t>纵合并</w:t></w:r></w:p></w:tc>'
  + '<w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  + // 文本框（w:txbxContent）+ 域代码（w:instrText）+ 修订痕迹（w:ins）
  '<w:p><w:r><w:txbxContent><w:p><w:r><w:t>文本框内容</w:t></w:r></w:p></w:txbxContent></w:r></w:p>'
  + '<w:r><w:instrText>PAGE \\* MERGEFORMAT</w:instrText></w:r>'
  + '<w:p><w:ins w:id="1" w:author="甲"><w:r><w:t>修订插入文本</w:t></w:r></w:ins></w:p>'
  + '</w:body></w:document>';
const DOCX = makeZip([
  ['word/document.xml', Buffer.from(DOC_XML, 'utf8')],
  ['word/header1.xml', Buffer.from(XML + '<w:hdr/>', 'utf8')],
  ['word/footer1.xml', Buffer.from(XML + '<w:ftr/>', 'utf8')],
  ['word/footnotes.xml', Buffer.from(XML + '<w:footnotes/>', 'utf8')],
  ['word/comments.xml', Buffer.from(XML + '<w:comments/>', 'utf8')],
  ['word/media/image1.png', PNG],
  ['word/embeddings/oleObject1.bin', Buffer.from('OLE哑字节')],
]);

// xlsx：覆盖 5 类（合并单元格/公式/多工作表/嵌入图片/图表）
const XLSX = makeZip([
  ['xl/sharedStrings.xml', Buffer.from(XML + '<sst><si><t>品名</t></si><si><t>数量</t></si><si><t>苹果</t></si><si><t>3</t></si></sst>', 'utf8')],
  ['xl/worksheets/sheet1.xml', Buffer.from(XML
    + '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row>'
    + // 公式探测只扫第一张表（office/index.js:235 sheet = sheetNames[0]）
    '<row r="3"><c r="A3"><f>SUM(B2:B2)</f><v>3</v></c></row>'
    + '</sheetData>'
    + '<mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>'
    + '</worksheet>', 'utf8')],
  ['xl/worksheets/sheet2.xml', Buffer.from(XML + '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>2</v></c></row></sheetData></worksheet>', 'utf8')],
  ['xl/media/image1.png', PNG],
  ['xl/charts/chart1.xml', Buffer.from(XML + '<chartSpace/>', 'utf8')],
]);

// pptx：覆盖 3 类（演讲者备注/嵌入图片/图表）
const PPTX = makeZip([
  ['ppt/slides/slide1.xml', Buffer.from(XML
    + '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
    + '<p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>封面页标题</a:t></a:r></a:p><a:p><a:r><a:t>要点一</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>', 'utf8')],
  ['ppt/notesSlides/notesSlide1.xml', Buffer.from(XML + '<notes/>', 'utf8')],
  ['ppt/media/image1.png', PNG],
  ['ppt/charts/chart1.xml', Buffer.from(XML + '<chartSpace/>', 'utf8')],
]);

// ==================== 跑 + 断言命中 ====================
const EXPECT = {
  docx: ['页眉页脚', '脚注尾注', '批注', '嵌入图片', '嵌入对象', '文本框', '域代码', '修订痕迹', '合并单元格'],
  xlsx: ['合并单元格', '公式（仅保留计算结果）', '多工作表（仅导入第一张）', '嵌入图片', '图表'],
  pptx: ['演讲者备注', '嵌入图片', '图表'],
};

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v33dg-'));
  const lib = path.join(tmpDir, 'lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, '全特性.docx'), DOCX);
  fs.writeFileSync(path.join(lib, '全特性.xlsx'), XLSX);
  fs.writeFileSync(path.join(lib, '全特性.pptx'), PPTX);
  const mod = require(path.join(ROOT, 'office', 'index.js'));

  let allHit = true;
  const mdPeek = (md) => String(md).split('\n').filter(Boolean).slice(0, 10).join(' ⏎ ');
  for (const fmt of ['docx', 'xlsx', 'pptx']) {
    const r = await runPreview(mod, lib, '全特性.' + fmt);
    if (!r || r.ok !== true) { console.log('✗ ' + fmt + ' 转换失败: ' + JSON.stringify(r)); allHit = false; continue; }
    console.log('\n===== ' + fmt.toUpperCase() + '（全特性 fixture）=====');
    console.log('[md 前 10 行] ' + mdPeek(r.data.md));
    const got = r.data.degrade || [];
    const missing = EXPECT[fmt].filter((f) => !got.some((d) => d.feature === f));
    const extra = got.filter((d) => !EXPECT[fmt].includes(d.feature));
    if (missing.length) { allHit = false; console.log('  ✗ 未命中: ' + missing.join(' | ')); }
    if (extra.length) console.log('  ! 额外条目: ' + extra.map((d) => d.feature).join(' | '));
    console.log('  degrade 共 ' + got.length + ' 条:');
    for (const d of got) console.log('    - { feature: "' + d.feature + '", count: ' + d.count + ', where: "' + d.where + '" }');
  }
  console.log('\n' + (allHit ? 'degrade 实测：全部预期类别命中（PASS）' : 'degrade 实测：有类别未命中（FAIL）'));
  process.exitCode = allHit ? 0 : 1;
})().catch((e) => { console.error('探针异常: ' + (e && e.stack || e)); process.exit(1); });
