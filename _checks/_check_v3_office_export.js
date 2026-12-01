/* ============================================================================
 * _check_v3_office_export.js —— v3.0.0 批 5「办公编辑闭环 + 剪藏」专项门禁（REQ-2101~2106）
 *
 * 覆盖（对应开工包 T-14~T-16 验收标准）：
 *   A  zip **写**容器：EOCD / 中央目录 / local header / CRC32 / store·deflate / UTF-8 标志 / 字节可复现
 *   B  OOXML 必需条目：docx 六件齐、xlsx workbook+rels+sheetN；document 里的样式与编号契约
 *   C  导出行为（伪 ipcMain + 注入 ctx，真 fs 真落盘）：命名递增 / **不回写原文件** / 非 md 拒绝 / 子目录保持
 *   D  保真边界告知：七条 loss 结构 + 「不再提示」+ 布尔位两侧默认
 *   E  ★ round-trip 强验收：md → docx → 自带导入解析 → 结构签名**逐项等价**；xlsx 逐 sheet 单元格等价
 *   F  officeOn 门控：右键导入项与命令面板 office 条目按场景隐藏
 *   G  exportFormat 默认项：getSceneExportFormat → md/docx 归一 + 「· 默认」标记 + 不碰既有 doExport
 *   H  剪藏 HTML→md：h/p/ul·ol/a/strong·em/code/table/pre/br 真跑分支 + 来源行 + 纯文本不拦
 *   I  图片仅链接（反向钉：区域里没有下载/落盘调用）+ clipSaveImages 开关位
 *   J  裁决 3/4 收口：拖放落点 data-rel、二进制徽标
 *   K  有牙自证（11 处，变异锚全为本批新增字符串）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_office_export.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一：本文件多处用 `'\n}\n'` 这类带 LF 的整串当切片锚，源文件一旦变 CRLF，
//   indexOf 找不到锚 → 兜底切到文件尾 → 谓词判到邻居代码上（假绿/假红混合）。
//   当前仓库源文件都是纯 LF（_check_eol.js E1 钉住），这行是防未来的哨兵。
const readSrc = (p) => {
  try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; }
};
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const ZIPW = readSrc(path.join('office', 'zipw.js'));
const MB = readSrc(path.join('office', 'mdblocks.js'));
const OX = readSrc(path.join('office', 'ooxml.js'));
const OFF = readSrc(path.join('office', 'index.js'));
const M = readSrc('main.js');
const P = readSrc('preload.js');
const R = readSrc('renderer.js');
const MNC = codeOnly(M);
const PNC = codeOnly(P);
const RNC = codeOnly(R);

const OFFMOD = require(path.join(ROOT, 'office', 'index.js'));
const { mdToBlocks } = require(path.join(ROOT, 'office', 'mdblocks.js'));
const { buildDocx, buildXlsx } = require(path.join(ROOT, 'office', 'ooxml.js'));
const { zipWrite, crc32 } = require(path.join(ROOT, 'office', 'zipw.js'));

// 渲染层两个标记区。
// ★ 两套：region() 保留原文（喂给 new Function 真跑，注释是合法 JS 不能剥，
//   且剥注释会误伤字符串里的 https://）；regionText() 剥注释（只供文本断言，
//   避免匹配到注释里的字眼造成假绿）。批 4 教训：先 codeOnly 再切片会连标记一起剥掉 → 恒空假绿。
function region(B, E) {
  const i = R.indexOf(B);
  const j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const regionText = (B, E) => codeOnly(region(B, E));
const EXPORT_REGION = region('/* V3_OFFICE_EXPORT_BEGIN */', '/* V3_OFFICE_EXPORT_END */');
const CLIP_REGION = region('/* V3_CLIP_BEGIN */', '/* V3_CLIP_END */');
const EXPORT_TEXT = regionText('/* V3_OFFICE_EXPORT_BEGIN */', '/* V3_OFFICE_EXPORT_END */');
const CLIP_TEXT = regionText('/* V3_CLIP_BEGIN */', '/* V3_CLIP_END */');

function loadRegion(body, deps, ret) {
  const names = Object.keys(deps || {});
  const fn = new Function(...names, body + '\nreturn {' + (ret || []).join(',') + '};');
  return fn(...names.map((n) => deps[n]));
}

// ==========================================================================
section('A. zip 写容器（EOCD / 中央目录 / CRC32 / store·deflate / UTF-8 / 可复现）');
// ==========================================================================
{
  ok(/function zipWrite\(entries, opts\)/.test(codeOnly(ZIPW)), 'A1 zipWrite(entries, opts) 存在');
  const zc = codeOnly(ZIPW);
  ok(/0x04034b50/.test(zc) && /0x02014b50/.test(zc) && /0x06054b50/.test(zc),
    'A2 ★ 三段签名俱全（local header / 中央目录 / EOCD）');
  ok(crc32(Buffer.from('abc')) === 0x352441C2 && crc32(Buffer.from('')) === 0,
    'A3 ★ CRC32 值正确（"abc"→0x352441c2，空串→0；zip 规范校验基准）', crc32(Buffer.from('abc')).toString(16));
  const pack = zipWrite([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: '中文目录/文档.xml', data: '<x>中文</x>' },
  ]);
  const back = OFFMOD.readZip(pack);
  ok(back.files.size === 2 && back.files.get('中文目录/文档.xml').toString('utf8') === '<x>中文</x>',
    'A4 ★ 写→读闭环：条目数/中文名/内容逐字节一致（自己的 readZip 能解自己的包）');
  ok(pack.readUInt16LE(6) === 0x0800 && pack.readUInt16LE(pack.indexOf(Buffer.from('中文目录/文档.xml')) - 30 + 6) === 0x0800,
    'A5 UTF-8 名标志位 0x0800 已置（中文路径不乱码）');
  const big = Buffer.from(new Array(200).fill('重复内容重复内容').join(''), 'utf8');
  const dz = zipWrite([{ name: 'a.xml', data: big }], { deflate: true });
  const db = OFFMOD.readZip(dz);
  ok(dz.length < big.length && db.files.get('a.xml').equals(big),
    'A6 ★ deflate 分支可用且解压等价（体积变小 + 内容逐字节相同）', big.length + '→' + dz.length);
  const tiny = Buffer.from('x');
  const tz = zipWrite([{ name: 'a.xml', data: tiny }], { deflate: true });
  ok(tz.readUInt16LE(8) === 0, 'A7 压不小就回落 store（不硬压小文件，避免体积反增）');
  ok(zipWrite([{ name: 'a.xml', data: 'q' }]).equals(zipWrite([{ name: 'a.xml', data: 'q' }])),
    'A8 字节可复现（固定 DOS 时间戳 → 同输入同 Buffer，门禁可做快照比对）');
}

// ==========================================================================
section('B. OOXML 必需条目与样式契约');
// ==========================================================================
const SAMPLE_MD = [
  '# 季度总结',
  '',
  '## 背景',
  '',
  '**加粗片段**与普通文字',
  '',
  '*斜体片段*',
  '',
  '1. 有序第一条',
  '',
  '- 无序第一条',
  '',
  '| 指标 | 数值 |',
  '| --- | --- |',
  '| 收入 | 100 |',
  '| 成本 | 40 |',
  '',
  '结尾段落',
  '',
].join('\n');
{
  const blocks = mdToBlocks(SAMPLE_MD);
  const docx = buildDocx(blocks);
  const dx = OFFMOD.readZip(docx);
  const names = [...dx.files.keys()];
  ok(names.length === 6 && names[0] === '[Content_Types].xml', 'B1 docx 六件齐且 Content_Types 第一', names.join(' '));
  ok(['_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels']
    .every((n) => dx.files.has(n)), 'B2 rels / document / styles / numbering / document.rels 全在');
  const doc = dx.files.get('word/document.xml').toString('utf8');
  ok(/w:pStyle w:val="Heading1"/.test(doc) && /w:pStyle w:val="Heading2"/.test(doc),
    'B3 标题落 pStyle Heading1/Heading2（与导入侧判据同源）');
  ok(/<w:numId w:val="1"\/>/.test(doc) && /<w:numId w:val="2"\/>/.test(doc),
    'B4 列表落 numId=1（有序）/ 2（无序）（与导入侧 numId===\'1\' 判据同源）');
  ok(/<w:tbl>/.test(doc) && /<w:tr>/.test(doc) && /<w:tc>/.test(doc), 'B5 表格落 w:tbl → w:tr → w:tc');
  ok(/<w:b\/>/.test(doc) && /<w:i\/>/.test(doc), 'B6 加粗/斜体落 w:b / w:i');
  const styles = dx.files.get('word/styles.xml').toString('utf8');
  ok(/w:styleId="Heading1"/.test(styles) && /w:outlineLvl w:val="0"/.test(styles),
    'B7 styles 里 Heading1 带 outlineLvl（Word 导航窗格才认大纲）');
  const numb = dx.files.get('word/numbering.xml').toString('utf8');
  ok(/w:numFmt w:val="decimal"/.test(numb) && /w:numFmt w:val="bullet"/.test(numb),
    'B8 numbering 里 decimal / bullet 两种编号定义都在');

  const xlsx = buildXlsx(blocks);
  const xx = OFFMOD.readZip(xlsx);
  const xnames = [...xx.files.keys()];
  ok(xnames.indexOf('xl/workbook.xml') >= 0 && xnames.indexOf('xl/_rels/workbook.xml.rels') >= 0
    && xnames.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).length === 1,
    'B9 xlsx：workbook + rels + 一张 sheet（样本文档只有一张表）', xnames.length + ' 件');
  const sheet = xx.files.get('xl/worksheets/sheet1.xml').toString('utf8');
  ok(/t="inlineStr"/.test(sheet) && /<v>100<\/v>/.test(sheet),
    'B10 单元格：文本走 inlineStr、纯数字走 <v>（Excel 可求和）');
  ok(/r="A1"/.test(sheet) && /r="B2"/.test(sheet), 'B11 单元格 ref 列行号正确（A1/B2 落位）');
  const wb = xx.files.get('xl/workbook.xml').toString('utf8');
  ok(/<sheet name="[^"]+" sheetId="1" r:id="rId1"\/>/.test(wb), 'B12 workbook 里的 sheet 声明与 rels 对齐');
}

// ==========================================================================
section('C. 导出行为（真 fs：命名递增 / 不回写 / 拒绝非 md / 子目录）');
// ==========================================================================
let TMP = '';
let lib = null;
let handlers = {};
const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');

// C 段起有 await（导出通道本身是 async）——CommonJS 顶层不能 await，
// 统一收进 main()，末尾 main().then(finish) 出结论并 exit。
async function main() {
{
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-x-'));
  lib = { id: 'lib-x', name: '导出库', path: path.join(TMP, 'lib') };
  fs.mkdirSync(path.join(lib.path, '笔记'), { recursive: true });
  fs.writeFileSync(path.join(lib.path, '笔记', '季度.md'), SAMPLE_MD, 'utf8');
  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { openPath: async () => '' },
    clipboard: { readHTML: () => '<h1>t</h1>', readText: () => 't' },
    getWindow: () => null,
    scheduleIndex: () => {},
    diag: () => {},
  };
  OFFMOD.register({ handle: (c, f) => { handlers[c] = f; } }, ctx);

  const srcMd5 = md5(path.join(lib.path, '笔记', '季度.md'));
  const r1 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'docx' });
  ok(r1 && r1.ok === true && r1.data.rel === '笔记/季度-导出.docx',
    'C1 导出落「同目录 / 原名-导出.docx」', JSON.stringify(r1 && r1.data));
  ok(fs.existsSync(path.join(lib.path, '笔记', '季度-导出.docx')), 'C2 文件真在磁盘上');
  ok(md5(path.join(lib.path, '笔记', '季度.md')) === srcMd5, 'C3 ★ 原 md md5 不变（绝不回写）');

  const r2 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'docx' });
  ok(r2.ok && r2.data.rel === '笔记/季度-导出 (2).docx', 'C4 二次导出递增 (2)（不覆盖既有产物）', r2 && r2.data.rel);

  const r3 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'xlsx' });
  ok(r3.ok && /\.xlsx$/.test(r3.data.rel), 'C5 xlsx 导出可用', r3 && r3.data.rel);

  const r4 = await handlers['office:export'](null, { rel: '笔记/季度-导出.docx', format: 'docx' });
  ok(r4.ok === false && r4.code === 500 && /只能导出 Markdown/.test(r4.message),
    'C6 非 md 源拒绝（不给自己导自己造成循环）', r4 && r4.message);

  const r5 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'epub' });
  ok(r5.ok === false, 'C7 不支持的格式拒绝', r5 && r5.message);

  const r6 = await handlers['office:export'](null, { rel: '../../evil.md', format: 'docx' });
  ok(r6.ok === false && r6.code === 403, 'C8 越界路径 403', r6 && r6.message);

  const r7 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'md' });
  ok(r7.ok && /季度-导出\.md$/.test(r7.data.rel), 'C9 md 副本导出（默认格式为 md 的场景需要）', r7 && r7.data.rel);

  const c1 = await handlers['office:clipboardHtml'](null);
  ok(c1.ok === true && c1.data.html === '<h1>t</h1>' && c1.data.text === 't',
    'C10 office:clipboardHtml 读到 html/text（只读通道）');
}

// ==========================================================================
section('D. 保真边界告知（导出前逐条讲清「不会带过去」）');
// ==========================================================================
{
  const m = /const OFFICE_EXPORT_LOSSES = \[([\s\S]*?)\n\];/.exec(EXPORT_REGION);
  const body = m ? m[1] : '';
  const items = (body.match(/\{ feature:/g) || []).length;
  ok(items >= 6, 'D1 保真清单 ≥6 条', 'n=' + items);
  ok(/feature: '[^']+'/.test(body) && /why: '[^']+'/.test(body), 'D2 每条都有 feature + why（讲清丢什么、为什么）');
  ok(/showOfficeExportNotice/.test(EXPORT_REGION) && /不再提示/.test(EXPORT_REGION) && /officeExportHintShown/.test(EXPORT_REGION),
    'D3 弹窗逐条渲染 + 「不再提示」+ 一次性布尔位');
  ok(/officeExportHintShown: false/.test(MNC) && /officeExportHintShown: false/.test(RNC),
    'D4 布尔位两侧默认（主进程 + 渲染层兜底）');
  ok(/persist\(\{ officeExportHintShown: true \}\)/.test(RNC), 'D5 勾选后走 persist 唯一写盘链路');
}

// ==========================================================================
section('E. ★ round-trip 强验收：导出产物再走自己的导入解析器，结构等价');
// ==========================================================================
{
  const textOf = (b) => (b.runs || []).map((r) => r.text).join('');
  const sig = (md) => mdToBlocks(md)
    .filter((b) => b.type !== 'code')
    .map((b) => {
      if (b.type === 'h') return 'h' + b.level + ':' + textOf(b);
      if (b.type === 'li') return 'li' + (b.ordered ? 'O' : 'U') + ':' + textOf(b);
      if (b.type === 'table') return 'tbl:' + b.rows.map((r) => r.join('|')).join(' / ');
      return 'p:' + textOf(b);
    }).join('\n');

  const backDocx = OFFMOD.convertToMd(fs.readFileSync(path.join(lib.path, '笔记', '季度-导出.docx')), 'x.docx');
  ok(sig(backDocx.md) === sig(SAMPLE_MD), 'E1 ★★ docx round-trip 结构签名逐项等价（标题层级/列表类型/表格行列/段落序）');
  ok(/\*\*加粗片段\*\*/.test(backDocx.md) && /\*斜体片段\*/.test(backDocx.md),
    'E2 ★ 加粗/斜体往返后仍是 md 标记（run 属性没丢）');
  ok((backDocx.degrade || []).length === 0, 'E3 自家产物导入零降级项（没有自己制造降级噪声）');
  ok(OFFMOD.detectFormat('a.bin', fs.readFileSync(path.join(lib.path, '笔记', '季度-导出.docx'))) === 'docx',
    'E4 产物可被 detectFormat 按包内条目识别（不是靠扩展名）');

  // 代码块：按保真清单声明降级为等宽段落（不虚报「保留围栏」）
  const codeMd = '# 码\n\n```js\nconst a = 1;\n```\n';
  const codeBack = OFFMOD.convertToMd(buildDocx(mdToBlocks(codeMd)), 'c.docx');
  ok(/const a = 1;/.test(codeBack.md) && !/```/.test(codeBack.md),
    'E5 代码块按声明降级为等宽段落（内容在、围栏不在）');

  // xlsx：逐 sheet 直读，单元格文本与表一致
  const xbuf = fs.readFileSync(path.join(lib.path, '笔记', '季度-导出.xlsx'));
  const xfiles = OFFMOD.readZip(xbuf).files;
  const sheets = [...xfiles.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
  const tableCount = mdToBlocks(SAMPLE_MD).filter((b) => b.type === 'table').length;
  ok(sheets.length === tableCount, 'E6 ★ 每张表一个 sheet（sheet 数 === 表数）', sheets.length + ' sheet / ' + tableCount + ' 表');
  const sheetXml = xfiles.get(sheets[0]).toString('utf8');
  const texts = [...sheetXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>|<v>([\s\S]*?)<\/v>/g)]
    .map((m) => (m[1] != null ? m[1] : m[2]));
  ok(texts.join(',') === '指标,数值,收入,100,成本,40', 'E7 ★ sheet 单元格文本与表逐格一致', texts.join(','));
  const backXlsx = OFFMOD.convertToMd(xbuf, 'x.xlsx');
  ok(/\| 指标 \| 数值 \|/.test(backXlsx.md) && /\| 成本 \| 40 \|/.test(backXlsx.md),
    'E8 xlsx 首表回来仍是 md 表格（导入侧能读自己写的）');
}

// ==========================================================================
section('F. officeOn 门控（场景关闭时入口不出现）');
// ==========================================================================
{
  // ★ REQ-S10 ① 口径迁移：isOfficeEnabled 不再是「自己读 officeOn」，而是 hasTool('office') 的投影。
  //   原断言钉的是 `isOfficeEnabled(libId) { return resolveSceneValue(libId, 'officeOn') === true; }` ——
  //   那正是本批要消灭的第二真源（tools 与 officeOn 双读会漂移）。
  //   改为钉三层，且**保持 F1 的原本意图**（唯一解析出口，不另建一套）：
  //     ① isOfficeEnabled 是 hasTool('office') 的投影（不是自己算）
  //     ② hasTool → getSceneTools → resolveSceneValue 单点出口（链没断）
  //     ③ 反证：isOfficeEnabled 体内零 resolveSceneValue / 零 'officeOn'（不许退回老写法）
  ok(/function isOfficeEnabled\(libId\) \{ return hasTool\(libId, 'office'\); \}/.test(RNC),
    'F1 开关真源 = hasTool(\'office\') 的投影（REQ-S10：officeOn 降为派生值，tools 是真源）');
  ok(/function hasTool\(libId, toolKey\) \{ return getSceneTools\(libId\)\.indexOf\(toolKey\) >= 0; \}/.test(RNC)
    || /return getSceneTools\(libId\)\.indexOf\(toolKey\) >= 0/.test(RNC),
    'F1b hasTool 走 getSceneTools（唯一谓词，不另建一套）');
  ok(/function getSceneTools\(libId\)[\s\S]{0,120}resolveSceneValue\(libId, 'tools'\)/.test(RNC),
    'F1c getSceneTools 走 resolveSceneValue(\'tools\')（唯一解析出口，链未断）');
  ok(!/function isOfficeEnabled\(libId\) \{ return resolveSceneValue\(libId, 'officeOn'\)/.test(RNC),
    'F1d 反向钉：isOfficeEnabled 不许退回自己读 officeOn（tools/officeOn 双读必然漂移）');
  const dirGate = /if \(isOfficeEnabled\(activeLibId\)\) \{\s*addCtxItem\('导入 Office 文档…'/.test(EXPORT_REGION) ||
    /if \(isOfficeEnabled\(activeLibId\)\) \{\s*addCtxItem\('导入 Office 文档…'/.test(RNC);
  ok(dirGate, 'F2 目录右键的导入项被 officeOn 包住（false 时**不生成**，不是灰显）');
  ok(/if \(isOfficeEnabled\(activeLibId\)\) addCtxItem\('导入 Office 文档…'/.test(RNC),
    'F3 库根右键的导入项同样门控');
  ok(/function officeExportMenuItems\(rel\) \{\s*if \(!isOfficeEnabled\(activeLibId\)\) return \[\];/.test(EXPORT_REGION),
    'F4 导出整组由 officeExportMenuItems 统一门控（空数组 = 连分组标题都不出现）');
  const vis = (RNC.match(/visible: \(\) => isOfficeEnabled\(activeLibId\)/g) || []).length;
  ok(vis === 4, 'F5 命令面板四条 office 入口都带 visible 谓词（导入 + 三导出）', 'n=' + vis);
  ok(/\.filter\(\(it\) => !it\.visible \|\| it\.visible\(\)\)/.test(RNC),
    'F6 面板在「编辑态过滤」之后统一收口 visible（不会漏筛）');
}

// ==========================================================================
section('G. exportFormat 默认项（只影响默认高亮，不改既有 doExport）');
// ==========================================================================
{
  ok(/function officeExportDefault\(libId\) \{\s*const v = String\(getSceneExportFormat\(libId\) \|\| 'md'\)\.toLowerCase\(\);\s*return v === 'md' \? 'md' : 'docx';/.test(EXPORT_REGION),
    'G1 默认项来源 = getSceneExportFormat，值域外一律回落 docx（不造假映射）');
  let sandboxOut = null;
  try {
    const api = loadRegion(EXPORT_REGION, {
      getSceneExportFormat: (libId) => (libId === 'a' ? 'docx' : libId === 'b' ? 'md' : 'docx'),
      isOfficeEnabled: () => true,
      settings: {}, activeLibId: 'a', currentRel: 'x.md', persist: () => {}, toast: () => {},
      openModal: () => Promise.resolve(true), refresh: async () => {}, window: {}, document: {},
    }, ['officeExportDefault', 'officeExportMenuItems']);
    sandboxOut = { docx: api.officeExportDefault('a'), md: api.officeExportDefault('b'), unknown: api.officeExportDefault('c') };
  } catch (e) { sandboxOut = { err: String(e && e.message) }; }
  ok(sandboxOut && sandboxOut.docx === 'docx' && sandboxOut.md === 'md' && sandboxOut.unknown === 'docx',
    'G2 沙箱实跑：docx→docx / md→md / 未知值→docx', JSON.stringify(sandboxOut));
  ok(/it\.format === def \? ' · 默认' : ''/.test(EXPORT_REGION), 'G3 默认项带「· 默认」标记（菜单里看得见）');
  ok(/addCtxGroupLabel\('导出为 Office'\)/.test(RNC), 'G4 右键独立分组「导出为 Office」，与 html/pdf 分列');
  ok(/addCtxItem\('导出为 HTML', \(\) => doExport\('html', node\.rel\)\)/.test(RNC)
    && /addCtxItem\('导出为 PDF', \(\) => doExport\('pdf', node\.rel\)\)/.test(RNC),
    'G5 反向钉：既有 doExport(html/pdf) 两条逐字未动（不硬映射成 Office 格式）');

  // G6/G7 沙箱实跑门控两侧（不是只看代码形状：真的要调一次拿返回值）
  const mkApi = (on, fmt) => loadRegion(EXPORT_REGION, {
    getSceneExportFormat: () => fmt,
    isOfficeEnabled: () => on,
    settings: {}, activeLibId: 'a', currentRel: 'x.md', persist: () => {}, toast: () => {},
    openModal: () => Promise.resolve(true), refresh: async () => {}, window: {}, document: {},
  }, ['officeExportMenuItems']);
  let off = null, onItems = null;
  try {
    off = mkApi(false, 'docx').officeExportMenuItems('笔记/x.md');
    onItems = mkApi(true, 'docx').officeExportMenuItems('笔记/x.md');
  } catch (e) { off = { err: String(e && e.message) }; }
  ok(Array.isArray(off) && off.length === 0,
    'G6 ★ 沙箱实跑：officeOn=false → 导出项为空数组（分组标题也一起消失，不是灰显）', JSON.stringify(off));
  // 批 8d 加了 pptx 一项 → 3 变 4（默认标记仍只能有一个，仍落 docx）
  ok(Array.isArray(onItems) && onItems.length === 4
    && onItems.filter((it) => / · 默认$/.test(it.label)).length === 1
    && /· 默认$/.test(onItems[0].label)
    && onItems.some((it) => it.format === 'pptx'),
    'G7 ★ 沙箱实跑：officeOn=true → 四条导出项（docx/xlsx/pptx/md）且**恰好一条**带「· 默认」（默认落 docx）',
    JSON.stringify((onItems || []).map((it) => it.label)));
}

// ==========================================================================
section('H. 剪藏 HTML→md（沙箱真跑各标签分支）');
// ==========================================================================
let CLIP = null;
{
  try {
    CLIP = loadRegion(CLIP_REGION, {}, ['htmlToMd', 'clipSourceOf', 'clipMdWithSource', 'clipTableToMd']);
  } catch (e) { CLIP = { err: String(e && e.message) }; }

  const H = (html) => (CLIP && CLIP.htmlToMd ? CLIP.htmlToMd(html) : '');
  ok(H('<h1>大标题</h1><h2>小标题</h2>').indexOf('# 大标题') === 0 && /\n## 小标题/.test(H('<h1>大标题</h1><h2>小标题</h2>')),
    'H1 h1/h2 → #/##', JSON.stringify(H('<h1>大标题</h1><h2>小标题</h2>')));
  ok(/\*\*重点\*\*/.test(H('<p>这是<strong>重点</strong></p>')), 'H2 strong → **粗**');
  ok(/\*斜\*/.test(H('<p><em>斜</em></p>')), 'H3 em → *斜*');
  ok(/- 甲\n- 乙/.test(H('<ul><li>甲</li><li>乙</li></ul>')), 'H4 ul/li → 无序列表', JSON.stringify(H('<ul><li>甲</li><li>乙</li></ul>')));
  ok(H('<ol><li>甲</li><li>乙</li></ol>').indexOf('1. 甲\n2. 乙') >= 0,
    'H4b ★ ol/li → 有序编号 1./2.（不降级成「- 」，顺序语义不丢）', JSON.stringify(H('<ol><li>甲</li><li>乙</li></ol>')));
  ok(/- 甲\n\n1. 乙/.test(H('<ul><li>甲</li></ul><ol><li>乙</li></ol>')),
    'H4c 无序紧接有序之间保留空行（否则两个列表被读成一个）', JSON.stringify(H('<ul><li>甲</li></ul><ol><li>乙</li></ol>')));
  ok(H('<html><head><title>站点名 - 栏目</title></head><body><h1>正文标题</h1></body></html>').indexOf('站点名') < 0,
    'H4d ★ 整段 <head> 丢弃（<title> 文字不漏进正文首行）',
    JSON.stringify(H('<html><head><title>站点名 - 栏目</title></head><body><h1>正文标题</h1></body></html>')));
  ok(/\[官网\]\(https:\/\/example\.com\)/.test(H('<a href="https://example.com">官网</a>')), 'H5 a → [文本](url)');
  ok(/\| 列一 \| 列二 \|/.test(H('<table><tr><td>列一</td><td>列二</td></tr><tr><td>1</td><td>2</td></tr></table>')),
    'H6 table → md 表格（首行当表头）');
  ok(/```/.test(H('<pre><code>const a = 1;</code></pre>')) && /const a = 1;/.test(H('<pre><code>const a = 1;</code></pre>')),
    'H7 pre/code → 围栏代码块');
  ok(/!\[图注\]\(https:\/\/x\.y\/a\.png\)/.test(H('<img src="https://x.y/a.png" alt="图注">')), 'H8 img → ![alt](链接)');
  ok(H('<p>前<img src="data:image/png;base64,AAAA">后</p>') === '前后',
    'H9 ★ data: 内联图直接丢弃（不下载、不落盘、不撑库）', JSON.stringify(H('<p>前<img src="data:image/png;base64,AAAA">后</p>')));
  ok(!/<[a-z]/i.test(H('<p>正文</p><div><span style="color:red">尾</span></div>')), 'H10 剩余标签一律剥净（不留 HTML）');

  const src = CLIP && CLIP.clipSourceOf ? CLIP.clipSourceOf('<html><head><title>标题甲</title><meta property="og:url" content="https://n.example/p/1"></head></html>', '') : {};
  ok(src.title === '标题甲' && src.url === 'https://n.example/p/1', 'H11 来源三元组从 title / og:url 取', JSON.stringify(src));
  const src2 = CLIP && CLIP.clipSourceOf ? CLIP.clipSourceOf('', '正文\nhttps://m.example/a') : {};
  ok(src2.url === 'https://m.example/a', 'H12 兜底：从纯文本末尾 URL 取', JSON.stringify(src2));
  const withSrc = CLIP && CLIP.clipMdWithSource ? CLIP.clipMdWithSource('# 题\n\n正文', { title: '标题甲', url: 'https://n.example/p/1' }) : '';
  // v3.14.0 M1 重钉：URL 改成尖括号显式 autolink（`<https://…>`）——裸 URL 紧跟全角括号时
  //   GFM 会把「（剪藏于」吞进 href，产出残链。断言口径不变（仍是一行来源：标题 · URL · 日期），
  //   只把 URL 的书写形态钉到新真源，并加一条「只附一行」的直接计数。
  ok(/^> 来源：标题甲 · <https:\/\/n\.example\/p\/1>（剪藏于 \d{4}-\d{2}-\d{2}）$/m.test(withSrc),
    'H13 文末只附一行来源（标题 · <URL> · 剪藏日期），快照不存', JSON.stringify(withSrc.slice(-60)));
  ok((withSrc.match(/来源：/g) || []).length === 1, 'H13b ★ 来源行确实只有一行（不许重复附）',
    'n=' + (withSrc.match(/来源：/g) || []).length);
  const PASTE_SPLIT = "if (!/<[a-z][\\s\\S]*>/i.test(rawHtml)) return;";
  ok(RNC.indexOf("getData('text/html')") >= 0 && RNC.indexOf(PASTE_SPLIT) >= 0,
    'H14 ★ 粘贴分流：没有 HTML 结构就 return（纯文本放行给编辑器默认行为，不抢）');
  ok(/id: 'clip-web'/.test(RNC) && /剪藏当前剪贴板网页/.test(RNC), 'H15 命令面板入口存在（无粘贴动作也能用）');
  ok(/officeClipboardHtml/.test(RNC) && /clipFromClipboard/.test(RNC), 'H16 剪藏走 office:clipboardHtml 读剪贴板（不经渲染层直接读系统剪贴板）');
}

// ==========================================================================
section('I. 图片仅链接（反向钉）+ clipSaveImages 预留开关位');
// ==========================================================================
{
  ok(!/assetsSave|uploadAndReplace|fetch\(|downloadImage|writeFile\(/.test(CLIP_REGION),
    'I1 ★ 反向钉：剪藏区零下载/零落盘调用（assetsSave / uploadAndReplace / fetch / writeFile 全不出现）');
  ok(/clipSaveImages: false/.test(MNC) && /clipSaveImages: false/.test(RNC),
    'I2 预留开关位 clipSaveImages 两侧默认 false（默认仅保留链接，D-64）');
  ok(/data:/i.test(CLIP_REGION) && /丢弃|直接丢弃/.test(RNC), 'I3 data: 内联图丢弃有明确注释（不静默）');
  ok(/原文快照一律不存|快照不存/.test(CLIP_REGION) || /快照不存/.test(RNC), 'I4 原文快照不存的口径写在代码里');
}

// ==========================================================================
section('J. 裁决 3/4 收口：拖放落点 data-rel + 二进制徽标');
// ==========================================================================
{
  ok(/closest\('\[data-rel\]'\)/.test(RNC) && /row\.dataset\.kind === 'dir'/.test(RNC),
    'J1 拖放认 e.target.closest(\'[data-rel]\') 且只认目录行（空白处落库根）');
  ok(/const relDir = \(row && row\.dataset && row\.dataset\.kind === 'dir'\) \? row\.dataset\.rel : '';/.test(RNC),
    'J2 relDir 直接来自目录行 rel（不猜、不拼）');
  ok(/badge\.className = 'fmt-badge'/.test(RNC) && /badge\.textContent = ext/.test(RNC),
    'J3 二进制节点显示格式徽标（PDF 等）');
  ok(/if \(!it\.binary && w > 0\) bits\.push\(w \+ ' 字'\)/.test(RNC),
    'J4 反向钉：二进制节点不再显示字数（0 字是伪信息）');
  ok(/\.fmt-badge \{/.test(readSrc('styles.css')), 'J5 徽标样式在 styles.css（色值走变量表）');
}

// ==========================================================================
section('K. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  hasTeeth('A2 去掉 EOCD 签名（包结构坏）',
    (s) => /0x06054b50/.test(codeOnly(s)), ZIPW, repAll(ZIPW, '0x06054b50', '0x00000000'));

  hasTeeth('A3 CRC32 多项式被改坏（校验值错）',
    (s) => { try { return new Function('module', 'exports', 'require', s + '\nreturn crc32;')({}, {}, require)(Buffer.from('abc')) === 0x352441C2; } catch (_) { return false; } },
    ZIPW, repAll(ZIPW, '0xEDB88320', '0x00000000'));

  hasTeeth('A6 deflate 分支被删（永远 store）',
    (s) => /deflateRawSync/.test(codeOnly(s)), ZIPW, repAll(ZIPW, 'zlib.deflateRawSync(raw, { level: 9 })', 'null'));

  hasTeeth('A5 UTF-8 名标志位被清（中文名乱码）',
    (s) => (codeOnly(s).match(/0x0800/g) || []).length >= 2, ZIPW,
    repAll(repAll(ZIPW, 'lh.writeUInt16LE(0x0800, 6);', 'lh.writeUInt16LE(0, 6);'), 'ch.writeUInt16LE(0x0800, 8);', 'ch.writeUInt16LE(0, 8);'));

  hasTeeth('B1 docx 少 styles.xml（Word 里标题没大纲）',
    (s) => {
      const m = { exports: {} };
      try { new Function('module', 'exports', 'require', s)(m, m.exports, makeReq()); } catch (_) { return false; }
      try {
        return OFFMOD.readZip(m.exports.buildDocx([{ type: 'p', runs: [{ text: 'T' }] }])).files.has('word/styles.xml');
      } catch (_) { return false; }
    },
    OX, repAll(OX, "    { name: 'word/styles.xml', data: STYLES_DOCX },\n", ''));

  hasTeeth('B3 Heading1 改 Heading9（标题层级全丢）',
    (s) => {
      const m = { exports: {} };
      try { new Function('module', 'exports', 'require', s)(m, m.exports, makeReq()); } catch (_) { return false; }
      try {
        const buf = m.exports.buildDocx([{ type: 'h', level: 1, runs: [{ text: 'T' }] }]);
        return /Heading1/.test(OFFMOD.readZip(buf).files.get('word/document.xml').toString('utf8'));
      } catch (_) { return false; }
    },
    OX, repAll(OX, "w:val=\"Heading' + block.level", "w:val=\"H' + block.level"));

  hasTeeth('C4 导出名去掉「-导出」（覆盖用户原文件的风险）',
    (s) => /-导出/.test(s) && /\+ '-导出'/.test(s), OFF, repAll(OFF, "+ '-导出';", "+ '';"));

  const docxLossCount = (s) => {
    const i = String(s).indexOf('const OFFICE_EXPORT_LOSSES = [');
    if (i < 0) return 0;
    const j = String(s).indexOf('];', i);
    return (String(s).slice(i, j + 2).match(/\{ feature:/g) || []).length;
  };
  hasTeeth('D1 保真清单被删到只剩两条（告知不完整）',
    // ★ 谓词从「全区域 >= 6 条」收紧成「**docx 那份** >= 7 条」：批 8d 往同一区域加了
    //   OFFICE_EXPORT_LOSSES_PPTX（4 条），松谓词会让这颗牙变死（实测踩到）。
    (s) => docxLossCount(s) >= 7, EXPORT_REGION,
    repAll(repAll(EXPORT_REGION, "{ feature: '目录（TOC 域）'", "{ _x: '目录（TOC 域）'"), "{ feature: '脚注 / 尾注 / 批注 / 修订痕迹'", "{ _x: '脚注'"));

  hasTeeth('F4 导出整组不再门控（officeOn=false 仍出现）',
    (s) => /function officeExportMenuItems\(rel\) \{\s*if \(!isOfficeEnabled\(activeLibId\)\) return \[\];/.test(s),
    EXPORT_REGION, repAll(EXPORT_REGION, '  if (!isOfficeEnabled(activeLibId)) return [];\n', ''));

  hasTeeth('H9 data: 内联图不再丢弃（会诱导落盘）',
    (s) => {
      const fn = new Function(s + '\nreturn htmlToMd;')();
      return fn('<p>前<img src="data:image/png;base64,AAAA">后</p>') === '前后';
    },
    CLIP_REGION, repAll(CLIP_REGION, "if (!src || /^data:/i.test(src)) return '';", "if (!src) return '';"));

  hasTeeth('H4b 有序列表编号被拆掉（有序降级成无序）',
    (s) => {
      const fn = new Function(s + '\nreturn htmlToMd;')();
      return fn('<ol><li>甲</li><li>乙</li></ol>').indexOf('1. 甲\n2. 乙') >= 0;
    },
    CLIP_REGION, repAll(CLIP_REGION, "(n + 1) + '. ' + li", "'- ' + li"));

  hasTeeth('H4d <head> 不再整段丢弃（<title> 文字漏进正文）',
    (s) => {
      const fn = new Function(s + '\nreturn htmlToMd;')();
      return fn('<html><head><title>站点名</title></head><body><h1>正文标题</h1></body></html>').indexOf('站点名') < 0;
    },
    CLIP_REGION, repAll(CLIP_REGION, "  s = s.replace(/<head(\\s[^>]*)?>[\\s\\S]*?<\\/head>/gi, '');\n", ''));

  hasTeeth('I1 剪藏区混入图片落盘调用',
    (s) => !/assetsSave|\bfetch\(/.test(s), CLIP_REGION,
    repAll(CLIP_REGION, 'function insertAtCursor(text) {', 'function insertAtCursor(text) { void api.assetsSave;'));

  hasTeeth('J3 徽标被删（二进制节点又显示 0 字）',
    (s) => /badge\.className = 'fmt-badge'/.test(s), RNC,
    repAll(RNC, "badge.className = 'fmt-badge';", "badge.className = '';"));
}

} // ← main 结束

function makeReq() {
  const realReq = require;
  return (n) => {
    if (/^\.\//.test(n)) return realReq(path.join(ROOT, 'office', n.slice(2)));
    return realReq(n);
  };
}

// ==========================================================================
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}

main().then(finish).catch((e) => {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
});
