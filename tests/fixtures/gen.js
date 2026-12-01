'use strict';
/* tests/fixtures/gen.js —— 生成最小 OOXML fixture（docx / xlsx / pptx）
 *
 * 为什么自写 zip 而不是引 jszip：`_check_v212.js:270` 钉死 dependencies 闭集，禁新增依赖。
 * zip 用 **store（不压缩）** 模式写出，逻辑最短、产物可被任何解压器打开（真实文件级单测）。
 *
 * 用法：node tests/fixtures/gen.js
 * 产物：tests/fixtures/min.docx / min.xlsx / min.pptx（入库，供 _check_v3_office.js 读）
 * 纪律：本目录不进 build.files（测试资产不打进安装包）。
 */
const fs = require('fs');
const path = require('path');

// ---------- CRC32（zip 必需） ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// ---------- 最小 zip 写入器（store 模式） ----------
function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const dosTime = 0; // 固定时间戳 → 产物字节稳定（可复现，便于 diff）
  const dosDate = 0x2821; // 2020-01-01
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);   // local file header signature
    lh.writeUInt16LE(20, 4);            // version needed
    lh.writeUInt16LE(0x0800, 6);        // flags: UTF-8
    lh.writeUInt16LE(0, 8);             // method: store
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);  // compressed size
    lh.writeUInt32LE(data.length, 22);  // uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);            // extra len
    locals.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);    // central dir signature
    ch.writeUInt16LE(20, 4);            // version made by
    ch.writeUInt16LE(20, 6);            // version needed
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);            // extra
    ch.writeUInt16LE(0, 32);            // comment
    ch.writeUInt16LE(0, 34);            // disk
    ch.writeUInt16LE(0, 36);            // internal attrs
    ch.writeUInt32LE(0, 38);            // external attrs
    ch.writeUInt32LE(offset, 42);       // local header offset
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([Buffer.concat(locals), cdBuf, eocd]);
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="xml" ContentType="application/xml"/>
</Types>`;

// ---------- docx：标题(H1/H2) + 加粗/斜体 + 有序/无序列表 + 表格 ----------
const DOCX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>季度总结</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>背景</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>加粗片段</w:t></w:r><w:r><w:t>与普通文字</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>斜体片段</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>有序第一条</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>无序第一条</w:t></w:r></w:p>
<w:p><w:ins w:id="1" w:author="审校" w:date="2020-01-01T00:00:00Z"><w:r><w:t>修订插入的句子</w:t></w:r></w:ins></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>指标</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>数值</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>收入</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>100</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
<w:p><w:r><w:t>结尾段落</w:t></w:r></w:p>
</w:body>
</w:document>`;

// ---------- xlsx：共享串 + 两行三列 + 合并单元格（降级项） ----------
const XLSX_SHARED = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">
<si><t>姓名</t></si><si><t>部门</t></si><si><t>工时</t></si><si><t>张三</t></si><si><t>研发部</t></si><si><t>产品部</t></si>
</sst>`;
const XLSX_SHEET = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>7.5</v></c></row>
<row r="3"><c r="B3" t="s"><v>5</v></c><c r="C3"><v>8</v></c></row>
</sheetData>
<mergeCells count="1"><mergeCell ref="A2:A3"/></mergeCells>
</worksheet>`;

// ---------- pptx：三页，每页标题 + 若干要点 ----------
const slide = (n, title, bullets) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
<p:cSld><p:spTree>
<p:sp><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p>${bullets.map((b) => `<a:p><a:r><a:t>${b}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>
</p:spTree></p:cSld>
</p:sld>`;

// ---------- 页眉（只用于触发「页眉页脚」降级项，不影响正文解析） ----------
const DOCX_HEADER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>页眉</w:t></w:r></w:p></w:hdr>`;
// 1x1 透明 PNG（字节真实，只为让 word/media/ 条目存在 → 触发「嵌入图片」降级项）
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const OUT = __dirname;
fs.writeFileSync(path.join(OUT, 'min.docx'), zipStore([
  { name: '[Content_Types].xml', data: CONTENT_TYPES },
  { name: 'word/document.xml', data: DOCX_XML },
  { name: 'word/header1.xml', data: DOCX_HEADER },
  { name: 'word/media/image1.png', data: PNG_1PX },
]));
fs.writeFileSync(path.join(OUT, 'min.xlsx'), zipStore([
  { name: '[Content_Types].xml', data: CONTENT_TYPES },
  { name: 'xl/sharedStrings.xml', data: XLSX_SHARED },
  { name: 'xl/worksheets/sheet1.xml', data: XLSX_SHEET },
]));
fs.writeFileSync(path.join(OUT, 'min.pptx'), zipStore([
  { name: '[Content_Types].xml', data: CONTENT_TYPES },
  { name: 'ppt/slides/slide1.xml', data: slide(1, '第一页标题', ['要点一', '要点二']) },
  { name: 'ppt/slides/slide2.xml', data: slide(2, '第二页标题', ['要点三']) },
  { name: 'ppt/slides/slide3.xml', data: slide(3, '第三页标题', ['要点四', '要点五']) },
  { name: 'ppt/notesSlides/notesSlide1.xml', data: '<notes/>' }, // → 「演讲者备注」降级项
]));
console.log('fixtures 已生成：min.docx / min.xlsx / min.pptx');
