'use strict';
/* ==================================================================
 * office/index.js —— v3.0.0 批 4（REQ-2012/2013）：Office 只读导入 + PDF 挂载
 *
 * 范式（照 history/index.js：202 行）：
 *   - register(ipcMain, ctx) 单入口注册；ok/fail 封套 + guard 统一兜错
 *   - **模块内零 require('electron')**：dialog / shell / window 全由 ctx 注入（可无头测试）
 *   - 零第三方依赖：zip 解压自写（中央目录 + local header + zlib.inflateRawSync）
 *     ★ 禁 jszip / adm-zip —— _check_v212.js:270 钉死 dependencies 闭集
 *   - 绝不让导入异常影响主流程：任何解析失败 → fail()，不抛到 IPC 外
 *
 * 能力边界（本批只读，**绝不回写原文件**）：
 *   docx → 标题/加粗/斜体/列表/表格；xlsx → 首表转 md 表格；pptx → 每页一节 + 要点
 *   未支持特性一律进「降级清单」({ feature, count, where }) 交由 UI 逐条告知
 *
 * UI 导入 vs AI 工具导入：
 *   - office:import（UI 主动）**不设审批**（用户显式动作）
 *   - 注册表工具 office.import_doc（sideEffect write）走既有审批链
 *   两者共用同一实现 convertToMd()，不写第二套解析。
 * ================================================================== */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------- 错误码（与 history 模块口径一致：本地 IO 类） ----------
const E = {
  PARAM: 400, PATH_ESCAPE: 403, LOCAL_IO: 500, UNKNOWN: 599, FORMAT: 415,
  // v3.0 批 6a 裁决 1：办公能力在该库被关闭（场景 officeOn=false）。字符串码而非数字：
  // 它不是「参数错/IO 错」这类技术性失败，而是**产品语义上的拒绝**，渲染层要按它单独给文案。
  OFFICE_OFF: 'OFFICE_OFF',
};

// ==================== zip 解析（自写，零依赖） ====================

/** 从尾部找 EOCD（PK\x05\x06），返回中央目录起始偏移与条目数 */
function findEocd(buf) {
  const maxBack = Math.min(buf.length, 0xFFFF + 22);
  for (let i = buf.length - 22; i >= buf.length - maxBack && i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      return { count: buf.readUInt16LE(i + 10), cdOffset: buf.readUInt32LE(i + 16) };
    }
  }
  return null;
}

/**
 * 读 zip → Map<name, Buffer>（只解出内容，不落盘）。
 * 支持 method 0（store）与 8（deflate）；其余方法记入 unsupported 列表由调用方降级。
 */
function readZip(buf) {
  const eocd = findEocd(buf);
  if (!eocd) throw new Error('不是有效的 zip/OOXML 文件（找不到中央目录）');
  const files = new Map();
  const unsupported = [];
  let p = eocd.cdOffset;
  for (let i = 0; i < eocd.count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    // local header 的 nameLen/extraLen 可能与中央目录不同 → 以 local 为准
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    if (method === 0) files.set(name, raw);
    else if (method === 8) {
      try { files.set(name, zlib.inflateRawSync(raw)); } catch { unsupported.push(name); }
    } else unsupported.push(name);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return { files, unsupported };
}

// ==================== XML 小工具（字符级，不引 DOM 解析器） ====================

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function xmlUnescape(s) {
  return String(s == null ? '' : s).replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (m, g) => {
    if (g[0] === '#') {
      const n = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(XML_ENT, g) ? XML_ENT[g] : m;
  });
}
/** 取标签里的属性值：attrOf('<w:pStyle w:val="Heading1"/>', 'w:val') → 'Heading1' */
function attrOf(tag, name) {
  const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*"([^"]*)"');
  const m = re.exec(String(tag || ''));
  return m ? xmlUnescape(m[1]) : '';
}
/** 取某标签内所有 <t> / <a:t> 文本并拼接 */
function textsOf(chunk, tag) {
  const t = tag || 'w:t';
  const re = new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>', 'g');
  const out = [];
  let m;
  while ((m = re.exec(String(chunk || '')))) out.push(xmlUnescape(m[1]));
  return out.join('');
}
const countOf = (s, re) => (String(s || '').match(re) || []).length;

// ==================== docx → md ====================

function docxParagraphs(xml) {
  // 精确匹配 <w:p> / <w:p ...>（排除 <w:pPr> / <w:pStyle> 前缀误判）
  return String(xml || '').match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) || [];
}

function parseDocx(files) {
  const docBuf = files.get('word/document.xml');
  if (!docBuf) throw new Error('docx 缺 word/document.xml');
  const xml = docBuf.toString('utf8');
  const degrade = [];

  // 表格块先抽走，剩余文本再按段落处理（避免表格里的段落重复计入正文）
  const tables = xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) || [];
  const bodyOnly = xml.split(/<w:tbl>[\s\S]*?<\/w:tbl>/).join('\n<!--TBL-->\n');

  const lines = [];
  let tableIdx = 0;
  for (const raw of bodyOnly.split('\n')) {
    if (raw.indexOf('<!--TBL-->') >= 0) {
      const t = tables[tableIdx++];
      if (t) lines.push(tblToMd(t), '');
      continue;
    }
    for (const p of docxParagraphs(raw)) {
      const style = attrOf(p, 'w:val') && /<w:pStyle[^>]*>/.test(p) ? attrOf(p.match(/<w:pStyle[^>]*>/)[0], 'w:val') : '';
      const isList = /<w:numPr>/.test(p);
      const text = p.replace(/<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g, (m, inner) => {
        const t = textsOf(inner, 'w:t');
        if (!t) return '';
        const bold = /<w:b\s*\/>|<w:b\s+[^>]*\/>/.test(inner);
        const ital = /<w:i\s*\/>|<w:i\s+[^>]*\/>/.test(inner);
        return bold ? '**' + t + '**' : ital ? '*' + t + '*' : t;
      });
      const plain = text.replace(/<\/?[a-zA-Z:][^>]*>/g, '').trim();
      if (!plain) continue;
      if (/^Heading1$/i.test(style) || /^1$/i.test(style)) lines.push('# ' + plain);
      else if (/^Heading2$/i.test(style) || /^2$/i.test(style)) lines.push('## ' + plain);
      else if (/^Heading3$/i.test(style)) lines.push('### ' + plain);
      else if (isList) {
        const numId = attrOf((p.match(/<w:numId[^>]*>/) || [''])[0], 'w:val');
        lines.push((numId === '1' ? '1. ' : '- ') + plain);
      } else lines.push(plain);
      lines.push('');
    }
  }

  // 降级清单：按包内条目与标记一起收集（每项 { feature, count, where }）
  const names = Array.from(files.keys());
  const pick = (re) => names.filter((n) => re.test(n));
  const add = (feature, count, where) => { if (count > 0) degrade.push({ feature, count, where }); };
  add('页眉页脚', pick(/^word\/(header|footer)\d*\.xml$/).length, 'word/header*.xml, word/footer*.xml');
  add('脚注尾注', pick(/^word\/(footnotes|endnotes)\.xml$/).length, 'word/footnotes.xml');
  add('批注', pick(/^word\/comments\.xml$/).length, 'word/comments.xml');
  add('嵌入图片', pick(/^word\/media\//).length, 'word/media/');
  add('嵌入对象', pick(/^word\/embeddings\//).length, 'word/embeddings/');
  add('文本框', countOf(xml, /<w:txbxContent>/g), 'w:txbxContent');
  add('域代码', countOf(xml, /<w:instrText/g), 'w:instrText');
  add('修订痕迹', countOf(xml, /<w:(ins|del)\s/g), 'w:ins / w:del');
  add('合并单元格', countOf(xml, /<w:(vMerge|gridSpan)\s/g), 'w:vMerge / w:gridSpan');

  return { md: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n', degrade };
}

/** <w:tbl> → md 表格（首行当表头，其余当数据行） */
function tblToMd(tbl) {
  const rows = String(tbl || '').match(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g) || [];
  const cells = rows.map((r) => (r.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g) || [])
    .map((c) => textsOf(c, 'w:t').replace(/\|/g, '\\|').trim()));
  if (!cells.length) return '';
  const width = Math.max(...cells.map((c) => c.length));
  const pad = (arr) => { const a = arr.slice(); while (a.length < width) a.push(''); return a; };
  const out = [];
  out.push('| ' + pad(cells[0]).join(' | ') + ' |');
  out.push('|' + new Array(width).fill(' --- ').join('|') + '|');
  for (let i = 1; i < cells.length; i++) out.push('| ' + pad(cells[i]).join(' | ') + ' |');
  return out.join('\n');
}

// ==================== xlsx → md ====================

function colIndex(ref) {
  const m = /^([A-Z]+)/.exec(String(ref || ''));
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseXlsx(files) {
  const shBuf = files.get('xl/sharedStrings.xml');
  const shared = [];
  if (shBuf) {
    const xml = shBuf.toString('utf8');
    for (const si of xml.match(/<si>[\s\S]*?<\/si>/g) || []) shared.push(textsOf(si, 't'));
  }
  const sheetNames = Array.from(files.keys()).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => Number((a.match(/(\d+)\.xml$/) || [0, 0])[1]) - Number((b.match(/(\d+)\.xml$/) || [0, 0])[1]));
  if (!sheetNames.length) throw new Error('xlsx 缺 xl/worksheets/sheetN.xml');
  const sheet = files.get(sheetNames[0]).toString('utf8');
  const degrade = [];

  const rows = [];
  for (const r of sheet.match(/<row(?:\s[^>]*)?>[\s\S]*?<\/row>/g) || []) {
    const cells = [];
    for (const c of r.match(/<c(?:\s[^>]*)?>[\s\S]*?<\/c>/g) || []) {
      const ref = attrOf(c, 'r');
      const type = attrOf(c, 't');
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || ['', ''])[1];
      const val = type === 's' ? (shared[Number(v)] || '') : (type === 'inlineStr' ? textsOf(c, 't') : xmlUnescape(v));
      const idx = ref ? colIndex(ref) : cells.length;
      cells[idx] = String(val == null ? '' : val).replace(/\|/g, '\\|');
    }
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) throw new Error('xlsx 首表无数据行');
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (a) => { const x = a.slice(); while (x.length < width) x.push(''); return x; };
  const md = [];
  md.push('| ' + pad(rows[0]).join(' | ') + ' |');
  md.push('|' + new Array(width).fill(' --- ').join('|') + '|');
  for (let i = 1; i < rows.length; i++) md.push('| ' + pad(rows[i]).join(' | ') + ' |');

  const merges = (sheet.match(/<mergeCell\b[^>]*>/g) || []).map((t) => attrOf(t, 'ref')).filter(Boolean);
  if (merges.length) degrade.push({ feature: '合并单元格', count: merges.length, where: merges.slice(0, 8).join(', ') });
  const formulas = countOf(sheet, /<f[\s>]/g);
  if (formulas) degrade.push({ feature: '公式（仅保留计算结果）', count: formulas, where: sheetNames[0] });
  if (sheetNames.length > 1) degrade.push({ feature: '多工作表（仅导入第一张）', count: sheetNames.length - 1, where: sheetNames.slice(1).join(', ') });
  const imgs = Array.from(files.keys()).filter((n) => /^xl\/media\//.test(n)).length;
  if (imgs) degrade.push({ feature: '嵌入图片', count: imgs, where: 'xl/media/' });
  const charts = Array.from(files.keys()).filter((n) => /^xl\/charts\//.test(n)).length;
  if (charts) degrade.push({ feature: '图表', count: charts, where: 'xl/charts/' });

  return { md: md.join('\n') + '\n', degrade };
}

// ==================== pptx → md ====================

function parsePptx(files) {
  const slides = Array.from(files.keys()).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number((a.match(/slide(\d+)\.xml$/) || [0, 0])[1]) - Number((b.match(/slide(\d+)\.xml$/) || [0, 0])[1]));
  if (!slides.length) throw new Error('pptx 缺 ppt/slides/slideN.xml');
  const md = [];
  slides.forEach((name, i) => {
    const xml = files.get(name).toString('utf8');
    md.push('## 第' + (i + 1) + '页');
    md.push('');
    const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    const texts = paras.map((p) => textsOf(p, 'a:t').trim()).filter(Boolean);
    // 第一行当页标题（加粗强调），其余当要点 —— 视觉块结构最小化，不猜版式
    texts.forEach((t, k) => md.push(k === 0 ? '**' + t + '**' : '- ' + t));
    md.push('');
  });
  const degrade = [];
  const notes = Array.from(files.keys()).filter((n) => /^ppt\/notesSlides\//.test(n)).length;
  if (notes) degrade.push({ feature: '演讲者备注', count: notes, where: 'ppt/notesSlides/' });
  const media = Array.from(files.keys()).filter((n) => /^ppt\/media\//.test(n)).length;
  if (media) degrade.push({ feature: '嵌入图片', count: media, where: 'ppt/media/' });
  const charts = Array.from(files.keys()).filter((n) => /^ppt\/charts\//.test(n)).length;
  if (charts) degrade.push({ feature: '图表', count: charts, where: 'ppt/charts/' });
  // 版式文本框：pptx 的 p:sp 既可能是标题占位符也可能是一般文本框，无法稳定区分 →
  //   ★ 刻意不虚报（宁缺不假），只在能确证时列（媒体/备注/图表三条已覆盖主要信息丢失面）
  return { md: md.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n', degrade };
}

// ==================== 统一入口 ====================

function detectFormat(fileName, buf) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') return ext.slice(1);
  // 扩展名不可信时按包内条目猜（.doc 老二进制格式不支持 → 抛错由调用方降级）
  if (buf && buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) {
    const { files } = readZip(buf);
    if (files.has('word/document.xml')) return 'docx';
    if (files.has('xl/sharedStrings.xml') || Array.from(files.keys()).some((n) => /^xl\/worksheets\//.test(n))) return 'xlsx';
    if (Array.from(files.keys()).some((n) => /^ppt\/slides\//.test(n))) return 'pptx';
  }
  return '';
}

/**
 * convertToMd(buf, fileName) → { format, md, degrade }
 * 纯函数（不碰 fs）—— 门禁与单测直接喂 fixture buffer。
 */
function convertToMd(buf, fileName) {
  const format = detectFormat(fileName, buf);
  if (!format) throw Object.assign(new Error('仅支持 .docx / .xlsx / .pptx（旧版 .doc/.xls/.ppt 请先另存为新格式）'), { code: E.FORMAT });
  const { files } = readZip(buf);
  if (format === 'docx') return Object.assign({ format }, parseDocx(files));
  if (format === 'xlsx') return Object.assign({ format }, parseXlsx(files));
  return Object.assign({ format }, parsePptx(files));
}

/** 安全文件名：去掉路径分隔与非法字符，保留中文 */
function safeBaseName(name) {
  const base = path.basename(String(name || 'import'));
  const stem = base.replace(/\.(docx|xlsx|pptx)$/i, '').replace(/[\\/:*?"<>|]+/g, '').trim();
  return stem || 'import';
}

// ==================== 注册 ====================

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[office] ' + msg); } catch {} };
  const ok = (data) => ({ ok: true, code: 0, message: '成功', data: data === undefined ? null : data });
  const fail = (code, message, data) => ({ ok: false, code, message: message || '失败', data: data === undefined ? null : data });
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, String(e.message || '失败'));
      return fail(E.UNKNOWN, String((e && e.message) || e));
    }
  };
  const libOf = (libId) => {
    const lib = (typeof libId === 'string' && libId) ? ctx.findLib(libId) : ctx.activeLib();
    return lib && lib.path ? lib : null;
  };
  // ★ v3.0 批 6a 裁决 1：「officeOn 关 = 能力关闭」，不是「入口藏起来」。
  //   判据单点在这里，三条通道（import / convert / export）入口第一刀调用；
  //   **实现体（importFiles / exportDoc）内不重复判** —— 它们要保持可直接复用的纯粹性。
  //   ctx.officeOnOf 缺席时按「允许」处理：只为兼容无头单测的老 ctx（主进程恒注入，A5 门禁钉住）。
  const officeOff = (lib) => (typeof ctx.officeOnOf === 'function' ? ctx.officeOnOf(lib) !== true : false);
  const OFF_MSG = '该库未开启办公文档能力（场景关闭）';

  /**
   * 导入一份文件到库内（**唯一实现**：UI 通道与 AI 工具共用）。
   * @returns {ok, files:[{src, docPath, format, degrade, name}]} 或 {ok:false,error}
   */
  async function importFiles(lib, filePaths, relDir) {
    const out = [];
    for (const fp of filePaths) {
      let buf;
      try { buf = fs.readFileSync(fp); } catch (e) { return { ok: false, error: '读取失败：' + (e && e.message) }; }
      let conv;
      try { conv = convertToMd(buf, fp); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
      const base = safeBaseName(fp);
      const dir = relDir ? String(relDir).replace(/^\/+|\/+$/g, '') + '/' : '';
      let relPath = dir + base + '.md';
      // 同名已存在 → 加序号，绝不静默覆盖（用户可能已经在那篇 md 里记了东西）
      for (let n = 2; n < 1000; n++) {
        let probe;
        try { probe = ctx.safeJoin(lib.path, relPath); } catch { return { ok: false, error: '路径越界，已拒绝' }; }
        if (!fs.existsSync(probe)) break;
        relPath = dir + base + ' (' + n + ').md';
      }
      let abs;
      try { abs = ctx.safeJoin(lib.path, relPath); } catch { return { ok: false, error: '路径越界，已拒绝' }; }
      const head = '> 由 Office 文档导入：' + path.basename(fp) + '（格式 ' + conv.format + '，只读转换，原文件未改动）\n\n';
      try {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, head + conv.md, 'utf8');
      } catch (e) { return { ok: false, error: '写入失败：' + (e && e.message) }; }
      out.push({ src: fp, docPath: relPath, format: conv.format, degrade: conv.degrade || [], name: base });
      diag('已导入 ' + path.basename(fp) + ' → ' + relPath + '（降级项 ' + (conv.degrade || []).length + '）');
    }
    return { ok: true, files: out };
  }
  // AI 工具路径（走审批链）也调这一份；导出供 tools 层复用
  register._importFiles = importFiles;
  // 导入落盘后对账索引（与 UI 通道同口径：scheduleIndex 单点，不新增第二条索引链路）
  register._scheduleIndex = (lib) => {
    if (typeof ctx.scheduleIndex === 'function') { try { ctx.scheduleIndex(lib); } catch { } }
  };

  // ---------- office:import（UI 主动导入，不设审批） ----------
  ipcMain.handle('office:import', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);
    let picked;
    try {
      picked = await ctx.dialog.showOpenDialog(ctx.getWindow(), {
        title: '导入 Office 文档（只读转 Markdown）',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Office 文档', extensions: ['docx', 'xlsx', 'pptx'] }],
      });
    } catch (e) { return fail(E.LOCAL_IO, '打开文件选择器失败：' + (e && e.message)); }
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return ok({ canceled: true, files: [] });
    }
    const r = await importFiles(lib, picked.filePaths, args.relDir);
    if (!r.ok) return fail(E.LOCAL_IO, r.error);
    if (typeof ctx.scheduleIndex === 'function') { try { ctx.scheduleIndex(lib); } catch {} }
    return ok({ canceled: false, files: r.files });
  }));

  // ---------- office:convert（无对话框：AI 工具/拖放传入绝对路径时复用） ----------
  ipcMain.handle('office:convert', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);
    const list = Array.isArray(args.filePaths) ? args.filePaths.filter((x) => typeof x === 'string') : [];
    if (!list.length) return fail(E.PARAM, '未提供文件路径');
    const r = await importFiles(lib, list, args.relDir);
    if (!r.ok) return fail(E.LOCAL_IO, r.error);
    if (typeof ctx.scheduleIndex === 'function') { try { ctx.scheduleIndex(lib); } catch {} }
    return ok({ canceled: false, files: r.files });
  }));

  // ---------- office:openExternal（PDF 等不可编辑文件走系统默认程序） ----------
  ipcMain.handle('office:openExternal', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    let abs;
    try { abs = ctx.safeJoin(lib.path, String(args.rel || '')); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    if (!fs.existsSync(abs)) return fail(E.LOCAL_IO, '文件不存在');
    const msg = await ctx.shell.openPath(abs);
    if (msg) return fail(E.LOCAL_IO, '系统未能打开：' + msg);
    return ok({ opened: true, rel: String(args.rel || '') });
  }));

  // ---------- 导出（md → docx / xlsx / md 副本，REQ-2102~2104） ----------
  // ★ 绝不回写原 md、绝不覆盖既有文件：一律新文件名 xxx-导出.ext，存在则递增。
  // ★ 写侧两个模块**在函数内懒 require**：不导出就不加载 zip 写容器与 OOXML 构建（不占热路径）。
  async function exportDoc(lib, rel, format, opts) {
    const o = opts || {};
    const fmt = String(format || 'docx').toLowerCase();
    if (['docx', 'xlsx', 'pptx', 'md'].indexOf(fmt) < 0) return { ok: false, error: '不支持的导出格式：' + fmt };
    const src = String(rel || '');
    if (!/\.(md|markdown|txt)$/i.test(src)) return { ok: false, error: '只能导出 Markdown 文档' };
    let srcAbs;
    try { srcAbs = ctx.safeJoin(lib.path, src); } catch { return { ok: false, error: '路径越界，已拒绝' }; }
    let md;
    try { md = fs.readFileSync(srcAbs, 'utf8'); } catch (e) { return { ok: false, error: '读取失败：' + (e && e.message) }; }

    // 命名所需的 dir / stem 提前算：pptx 的封面在「文档没有一级标题」时要用 stem 当标题
    const slash = src.lastIndexOf('/');
    const dir = slash < 0 ? '' : src.slice(0, slash + 1);
    const stem = (slash < 0 ? src : src.slice(slash + 1)).replace(/\.(md|markdown|txt)$/i, '');
    const base = stem + '-导出';

    let buf;
    let slides = 0;
    let degrade = [];
    try {
      if (fmt === 'docx') buf = require('./ooxml').buildDocx(require('./mdblocks').mdToBlocks(md));
      else if (fmt === 'xlsx') buf = require('./ooxml').buildXlsx(require('./mdblocks').mdToBlocks(md));
      else if (fmt === 'pptx') {
        // ★ 批 8d：写侧第三份，与 buildDocx / buildXlsx 同组织方式（块模型进、Buffer 出）。
        //   slides / degrade 一并带出去 —— UI 要先 dryRun 拿到「本次改写了什么」再确认。
        const made = require('./pptxw').buildPptx(require('./mdblocks').mdToBlocks(md), { baseName: stem });
        buf = made.buf;
        slides = made.slides;
        degrade = made.degrade || [];
      } else buf = Buffer.from(md, 'utf8');
    } catch (e) { return { ok: false, error: '生成失败：' + (e && e.message) }; }

    // ★ dryRun：只生成不落盘，返回「会写成什么样」（页数 + 降级计数），bytes 恒 0。
    //   走的是同一条既有 office:export 通道（零新 IPC），由 args.dryRun 触发。
    if (o.dryRun) return { ok: true, rel: '', format: fmt, bytes: 0, slides: slides, degrade: degrade };

    let relPath = dir + base + '.' + fmt;
    for (let n = 2; n < 1000; n++) {
      let probe;
      try { probe = ctx.safeJoin(lib.path, relPath); } catch { return { ok: false, error: '路径越界，已拒绝' }; }
      if (!fs.existsSync(probe)) break;
      relPath = dir + base + ' (' + n + ').' + fmt;
    }
    let abs;
    try { abs = ctx.safeJoin(lib.path, relPath); } catch { return { ok: false, error: '路径越界，已拒绝' }; }
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    } catch (e) { return { ok: false, error: '写入失败：' + (e && e.message) }; }
    diag('已导出 ' + src + ' → ' + relPath + '（' + fmt + '，' + buf.length + ' 字节'
      + (fmt === 'pptx' ? '，' + slides + ' 页' : '') + '）');
    return { ok: true, rel: relPath, format: fmt, bytes: buf.length, slides: slides, degrade: degrade };
  }
  register._exportDoc = exportDoc;

  // ---------- office:export（md → docx/xlsx，UI 导出入口） ----------
  ipcMain.handle('office:export', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);
    if (!args.rel) return fail(E.PARAM, '缺少 rel（要导出的文档）');
    const r = await exportDoc(lib, String(args.rel), args.format, { dryRun: args.dryRun === true });
    if (!r.ok) return fail(r.error && /路径越界/.test(r.error) ? E.PATH_ESCAPE : E.LOCAL_IO, r.error);
    // md 副本会进库 → 立刻对账；docx/xlsx/pptx 不在 scanTree 白名单，无需索引
    if (r.format === 'md' && args.dryRun !== true && typeof ctx.scheduleIndex === 'function') { try { ctx.scheduleIndex(lib); } catch { } }
    // slides / degrade 透传出去：pptx 的 dryRun 靠这两个字段把「本次改写了什么」讲清楚
    return ok({ rel: r.rel, format: r.format, bytes: r.bytes, slides: r.slides || 0, degrade: r.degrade || [] });
  }));

  // ---------- office:preview（v3.3 REQ #2：库内 office 文档 → md 的只读转换预览） ----------
  // ★ 铁律①：预览**绝不复用 office:convert**（那是导入器：写库 + scheduleIndex，office/index.js importFiles）。
  //   本通道只读：libOf → safeJoin → officeOff 三道前置与既有 5 条同口径 → readFileSync → convertToMd 纯函数内核。
  //   ★★ 零副作用（规格 §4.1 第 3 条反向钉）：不写盘、不 scheduleIndex、不碰 importFiles、不动 mtime ——
  //   _check_v33_rd.js 对本切片断言 writeFileSync / scheduleIndex / importFiles 零出现，变异插回即红。
  //   老格式 .doc/.xls/.ppt：detectFormat 返回 '' → convertToMd 抛 E.FORMAT 415，
  //   message 自带「请先另存为新格式」指引，由渲染层显形成提示条（不许静默失败）。
  ipcMain.handle('office:preview', (_e, args) => guard(async () => {
    if (!args || typeof args.rel !== 'string' || !args.rel) return fail(E.PARAM, '缺少 rel（要预览的库内文档）');
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);
    let abs = '';
    try { abs = ctx.safeJoin(lib.path, args.rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    let buf;
    try { buf = fs.readFileSync(abs); } catch (err) {
      return fail(E.LOCAL_IO, '读取失败：' + String((err && err.message) || err));
    }
    try {
      const r = convertToMd(buf, args.rel);
      return ok({ format: r.format, md: r.md, degrade: r.degrade || [] });
    } catch (err) {
      const code = err && typeof err.code === 'number' ? err.code : E.LOCAL_IO;
      return fail(code, String((err && err.message) || err));
    }
  }));

  // ---------- office:clipboardHtml（剪藏：读剪贴板里的网页片段，REQ-2105/2106） ----------
  // 只读不写：不下载图片、不落盘快照（D-64 口径：默认仅保留图片链接）。
  ipcMain.handle('office:clipboardHtml', () => guard(async () => {
    if (!ctx.clipboard || typeof ctx.clipboard.readHTML !== 'function') {
      return fail(E.LOCAL_IO, '剪贴板不可用');
    }
    let html = '';
    let text = '';
    try { html = String(ctx.clipboard.readHTML() || ''); } catch { /* 空剪贴板 */ }
    try { text = String(ctx.clipboard.readText() || ''); } catch { /* 同上 */ }
    return ok({ html, text });
  }));

  return {
    importFiles,
    convertToMd,
    readZip,
    parseDocx: (buf) => parseDocx(readZip(buf).files),
    parseXlsx: (buf) => parseXlsx(readZip(buf).files),
    parsePptx: (buf) => parsePptx(readZip(buf).files),
    detectFormat,
  };
}

module.exports = {
  register,
  convertToMd,
  readZip,
  detectFormat,
  parseDocx: (buf) => parseDocx(readZip(buf).files),
  parseXlsx: (buf) => parseXlsx(readZip(buf).files),
  parsePptx: (buf) => parsePptx(readZip(buf).files),
};
