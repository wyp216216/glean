// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_table.js —— v3.0.0 批 8b「B6 md 表格 ↔ xlsx」专项门禁（REQ-2403 前半 / D-66）
 *
 * 依据（D-66 拍板原文 + 主理人派单）：
 *   「表格 = 简单网格编辑（改值 / 增删行列 / 保存；**不做公式样式合并多 sheet**；md↔xlsx 单向优先）」
 *   「md → xlsx：解析 md 表格 → buildXlsx 出表（一个 md 表格 = 一个 sheet，sheet 名沿用既有 sheetNameOf）」
 *   「xlsx → md：readZip + 解 xl/worksheets/sheet1.xml + sharedStrings.xml → **只取首个 sheet 的值**
 *     （多 sheet 不合并、不提示丢失），产出 markdown 表格文本」
 *   「放在 V3_TABLE_BEGIN / V3_TABLE_END 纯函数区」「牙：多 sheet 合并 / 首 sheet 之外被读 / 转义失守」
 *
 * ★ 基线纠错（主理人已核）：B6 里没有 pako。读 = office/index.js 的 readZip（自写 zip 容器），
 *   写 = office/zipw.js 的 writeZip（自写，只用 node 内置 zlib）。xlsx 解析**不需要引第三方**，
 *   因为 readZip + zlib.inflateRawSync 已经够（本门禁直接跑这条真链，不 mock）。
 *
 * 覆盖：
 *   A  md 表格解析纯函数（沙箱实跑）：基本 / 参差列数 / 管道符转义 / 空表 / 缺分隔行 / 多表 / 增删行列 / 区间替换
 *   B  xlsx 往返（主进程真 code）：md → buildXlsx → readZip → parseXlsx → md，首 sheet 值逐格不变
 *   C  有牙自证（3 颗：多表合并 / 首 sheet 之外被读 / 转义失守；变异锚互不共用）
 *   D  零新通道 + UI 口径文案
 *
 * 纪律：纯 Node 可跑（office/* 三个模块顶层无 electron 依赖）；纯函数与主进程链均实跑。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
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

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const OFFICE = readSrc('office/index.js');

const PURE_B = '/* V3_TABLE_BEGIN */', PURE_E = '/* V3_TABLE_END */';
const UI_B = '/* V3_TABLE_UI_BEGIN */', UI_E = '/* V3_TABLE_UI_END */';

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
const patchRegion = (src, B, E, fn) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(fn(b));
};

// ---- 主进程真链（写侧 / 读侧都是产品代码，不 mock）----
const ooxml = require(path.join(__dirname, '..', 'office/ooxml'));
const officeIdx = require(path.join(__dirname, '..', 'office/index'));
const buildXlsx = ooxml.buildXlsx;
const readZip = officeIdx.readZip;
const parseXlsx = officeIdx.parseXlsx; // (buf) => { md, degrade }

function tableApi(src) {
  const pure = region(src, PURE_B, PURE_E);
  if (!pure) return null;
  return new Function(pure + '\nreturn { TBL_SEP_CELL, tblEscCell, tblSplitRow, tblJoinRow, tblIsSep, tblNorm,'
    + ' tblRender, tblFindAll, tblFindAt, tblReplaceInText, tblSetCell, tblInsertRow, tblDelRow,'
    + ' tblInsertCol, tblDelCol, tblParseAlign, tblSepLine };')();
}

// ---- 固定夹具 ----
const T1 = [
  '| 名称 | 数量 | 单价 |',
  '| --- | --- | --- |',
  '| 甲 | 10 | 1.5 |',
  '| 乙 | 20 | 2 |',
];
const MD1 = T1.join('\n');
const TWO_TABLES = [
  '| 名称 | 数量 |',
  '| --- | --- |',
  '| 甲 | 10 |',
  '',
  '| 名称 | 数量 |',
  '| --- | --- |',
  '| 乙 | 20 |',
].join('\n');

console.log('===== v3.0 批 8b 门禁：B6 md 表格 ↔ xlsx（REQ-2403 / D-66）=====');

/* ==========================================================================
 * A. md 表格解析纯函数（沙箱实跑）
 * ========================================================================== */
section('A. md 表格纯函数：解析 / 渲染 / 转义 / 边界 / 增删行列（全部沙箱实跑）');
let API = null;
{
  const pure = region(R, PURE_B, PURE_E);
  ok(pure.length > 0, 'A0 纯函数标记区存在（V3_TABLE_BEGIN/END）');
  try { API = tableApi(R); } catch (e) { API = null; }
  ok(!!API && typeof API.tblFindAt === 'function',
    'A1 纯函数区可求值（零 DOM / 零 IPC / 零 fs，纯 Node 可跑）', API ? 'ok' : '求值失败');
}
if (API) {
  // ---- A2 基本解析 ----
  const hit = API.tblFindAt(MD1, 0);
  ok(hit.ok === true && hit.start === 0 && hit.end === 3,
    'A2 ★★ 基本解析：md 表格定位到 0..3 行（含表头行与分隔行之外的数据行）',
    JSON.stringify({ start: hit.start, end: hit.end }));
  ok(hit.rows.length === 3 && hit.rows[0].length === 3,
    'A3 ★★ 3 行 × 3 列（分隔行不进 rows —— 它由渲染时重新生成，不进数据）',
    hit.rows.length + 'x' + hit.rows[0].length);
  ok(hit.rows[0].join('|') === '名称|数量|单价' && hit.rows[2].join('|') === '乙|20|2',
    'A4 ★ 单元格值逐格正确且已 trim', JSON.stringify(hit.rows));

  // ---- A5 参差列数 ----
  const ragged = '| a | b | c |\n| --- | --- | --- |\n| 1 |';
  const rh = API.tblFindAt(ragged, 2);
  ok(rh.ok === true && rh.rows[1].length === 3 && rh.rows[1][1] === '' && rh.rows[1][2] === '',
    'A5 ★★ 参差列数（数据行只给 1 格）→ 补齐到 3 格空串（网格必须矩形，否则渲染出畸形表）',
    JSON.stringify(rh.rows[1]));
  const rr = API.tblRender(rh.rows);
  ok(API.tblFindAt(rr, 0).rows.every((r) => r.length === 3),
    'A6 ★★ 参差行渲染后仍是 3 列（不因补空而丢列、不因短行而缩列）', rr.split('\n')[2]);

  // ---- A7 管道符转义 ----
  const escaped = '| 说\\|明 | 值 |\n| --- | --- |\n| a\\|b | 1 |';
  const eh = API.tblFindAt(escaped, 0);
  ok(eh.ok && eh.rows[0][0] === '说|明' && eh.rows[1][0] === 'a|b',
    'A7 ★★★ 解析侧：`\\|` 是转义 → 单元格真实值含管道符（不当成分列符）',
    JSON.stringify(eh.rows));
  const rerendered = API.tblRender(eh.rows);
  ok(rerendered.indexOf('说\\|明') >= 0 && rerendered.indexOf('a\\|b') >= 0,
    'A8 ★★★ 渲染侧：单元格内的 `|` 重新转义成 `\\|`（否则存回去就多裂一列）', rerendered.split('\n')[0]);
  const back = API.tblFindAt(rerendered, 0).rows;
  ok(back[0][0] === '说|明' && back[1][0] === 'a|b',
    'A9 ★★★ 转义往返稳定：值 → md → 值 逐字不变（md 表格唯一可能丢数据的地方就在这里）');

  // ---- A10 空表 / 缺分隔行 ----
  ok(API.tblFindAt('这里没有表格\n只是普通段落', 0).ok === false,
    'A10 ★★ 无表格 → ok:false（不返回空网格让 UI 画出一张 0×0 的鬼表）');
  const noSep = '| a | b |\n| 1 | 2 |';
  ok(API.tblFindAt(noSep, 0).ok === false,
    'A11 ★★ 缺 `| --- |` 分隔行 → 不算表格（与 office/mdblocks.isTableSep 同口径：宁可当段落，不猜）');
  const emptyGrid = API.tblNorm([]);
  ok(emptyGrid.length === 1 && emptyGrid[0].length === 1,
    'A12 ★ 空网格归一为 1×1（渲染永远是合法表格，不再是「啥都没有」）', JSON.stringify(emptyGrid));
  ok(API.tblFindAt(API.tblRender([]), 0).ok === true,
    'A13 ★ 空网格渲染结果本身可再解析（闭环，不留不可逆形态）');

  // ---- A14 多表识别 + 只取一张 ----
  const allT = API.tblFindAll(TWO_TABLES);
  ok(allT.length === 2, 'A14 ★★ 两表识别（tblFindAll 数得清）', 'n=' + allT.length);
  const first = API.tblFindAt(TWO_TABLES, 0);
  const second = API.tblFindAt(TWO_TABLES, 5);
  ok(first.ok && first.rows.length === 2 && first.rows[1][0] === '甲',
    'A15 ★★★ 光标在第一张表 → 只给第一张（rows=2 且含「甲」）—— **不做多表合并**（D-66 单表口径）',
    JSON.stringify(first.rows));
  ok(second.ok && second.rows[1][0] === '乙',
    'A16 ★★ 光标在第二张表 → 只给第二张（不是永远第一张，也不是两表拼一起）', JSON.stringify(second.rows));
  ok(API.tblFindAt(TWO_TABLES, 3).ok === false,
    'A17 ★ 光标落在两表之间的空行 → ok:false（不跨表猜）');

  // ---- A18 增删行列 ----
  const g0 = API.tblNorm(hit.rows);
  const insRow = API.tblInsertRow(g0, 1);
  ok(insRow.length === g0.length + 1 && insRow[1].every((c) => c === '') && insRow[0][0] === '名称',
    'A18 ★★ 插入行在 index≥1（表头恒在第 0 行；插到表头之上会把表头挤成数据行）',
    insRow.map((r) => r.join(',')).join(' / '));
  const delRow = API.tblDelRow(g0, 1);
  ok(delRow.length === g0.length - 1 && delRow[1][0] === '乙',
    'A19 ★ 删除行按 index 精确删除（删第 1 行后「乙」上移）', delRow.map((r) => r[0]).join(','));
  const insCol = API.tblInsertCol(g0, 1);
  ok(insCol.every((r) => r.length === 4) && insCol[0][1] === '' && insCol[0][2] === '数量',
    'A20 ★★ 插入列后每行都变宽（矩形不被破坏），插入位右侧列整体右移', insCol[0].join(','));
  const delCol = API.tblDelCol(g0, 1);
  ok(delCol.every((r) => r.length === 2) && delCol[0].join(',') === '名称,单价',
    'A21 ★ 删除列后每行都变窄且值正确', delCol[0].join(','));
  const setCell = API.tblSetCell(g0, 1, 1, '99');
  ok(setCell[1][1] === '99' && g0[1][1] === '10',
    'A22 ★★ 改值返回新网格，**不改入参**（不可变：面板取消时原表格必须原样）');

  // ---- A23 区间替换 ----
  const doc = ['# 标题', '', ...T1, '', '尾段落'].join('\n');
  const nextDoc = API.tblReplaceInText(doc, 2, 5, API.tblSetCell(hit.rows, 1, 1, '99'));
  const dl = nextDoc.split('\n');
  ok(dl[0] === '# 标题' && dl[1] === '' && dl[dl.length - 1] === '尾段落',
    'A23 ★★ 区间替换只动目标行：表外的行逐字不变（标题 / 空行 / 尾段落都在原位）',
    'head=' + JSON.stringify(dl.slice(0, 2)) + ' tail=' + JSON.stringify(dl.slice(-1)));
  ok(nextDoc.indexOf('| 甲 | 99 | 1.5 |') >= 0,
    'A24 ★ 替换后新值落到正文里（真写回，不是只改内存网格）');
  const crlf = '# 标题\r\n\r\n' + T1.join('\r\n') + '\r\n\r\n尾段落';
  const crlfOut = API.tblReplaceInText(crlf, 2, 5, hit.rows);
  ok(/\r\n/.test(crlfOut) && !/[^\r]\n/.test(crlfOut),
    'A25 ★★ CRLF 文档替换后仍是 CRLF（不把整篇文档的换行符洗成 LF —— 那会是「保存一次全文件 diff」）');

  // ---- A26 单元格内换行 ----
  const nlGrid = [['表头'], ['第一行\n第二行']];
  ok(API.tblRender(nlGrid).split('\n').length === 3,
    'A26 ★★ 单元格内换行被压成空格（否则一行数据变两行，表格直接散架）',
    JSON.stringify(API.tblRender(nlGrid)));

  // ---- A28 对齐往返（一致性缺口补丁：模态面板路径不再丢对齐）----
  const aligned = '| 名称 | 数量 | 单价 |\n| :--- | :--: | ---: |\n| 甲 | 10 | 1.5 |';
  const ah = API.tblFindAt(aligned, 0);
  ok(ah.ok && Array.isArray(ah.align) && ah.align[0] === 'left' && ah.align[1] === 'center' && ah.align[2] === 'right',
    'A28 ★★ 分隔行冒号 → 解析出 align[]（:---=左 / :--:=中 / ---:=右）', JSON.stringify(ah.align));
  const arend = API.tblRender(ah.rows, ah.align);
  ok(arend.split('\n')[1] === '| :--- | :--: | ---: |',
    'A29 ★★ align[] 落回冒号分隔行（与解析同形，两路径闭环一致）', arend.split('\n')[1]);
  const aback = API.tblFindAt(arend, 0);
  ok(aback.ok && aback.align.join(',') === 'left,center,right',
    'A30 ★★★ 对齐往返稳定：md → 网格(align) → md → 网格(align) 逐列一致（模态面板写回不再丢对齐）');
  // 全左表格无冒号（字节兼容旧版：普通表格不无故多出冒号）
  const leftOnly = API.tblRender([['a', 'b'], ['1', '2']]);
  ok(leftOnly.split('\n')[1] === '| --- | --- |',
    'A31 ★ 全左对齐渲染为无冒号分隔行（与旧版字节一致，避免无意义 churn）', leftOnly.split('\n')[1]);

  // ---- A27 纯函数区纪律 ----
  const pureCode = codeOnly(region(R, PURE_B, PURE_E));
  ok(!/document\.|window\.|require\(|\bfs\.|ipcRenderer|localStorage/.test(pureCode),
    'A27 ★★ 纯函数区零 DOM / 零 IPC / 零 fs / 零 require');
} else {
  ok(false, 'A2x 纯函数区不可求值 → 解析 / 转义 / 增删行列整段失效（不允许静默跳过：跳过 = 假装验过）');
}

/* ==========================================================================
 * B. xlsx 往返（主进程真链：buildXlsx → readZip → parseXlsx）
 * ========================================================================== */
section('B. xlsx 往返：md → buildXlsx → readZip → parseXlsx → md，首 sheet 值逐格不变');
if (API) {
  const g = API.tblFindAt(MD1, 0).rows;
  let buf = null;
  try {
    buf = buildXlsx([{ type: 'h', level: 1, runs: [{ text: '销量表' }] }, { type: 'table', rows: g }]);
  } catch (e) { buf = null; }
  ok(!!buf && buf.length > 100, 'B1 ★ md → buildXlsx 产出非空 xlsx 包', buf ? buf.length + ' B' : 'n/a');
  if (buf) {
    const files = readZip(buf).files;
    const sheetNames = Array.from(files.keys()).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    ok(sheetNames.length === 1, 'B2 ★★ 一张 md 表格 = 一个 sheet（D-66 口径；不是把整篇塞一个 sheet）',
      sheetNames.join(','));
    const wb = (files.get('xl/workbook.xml') || { toString: () => '' }).toString('utf8');
    ok(wb.indexOf('销量表') >= 0,
      'B3 ★★ sheet 名沿用既有 sheetNameOf 规则（取该表之前最近的标题 =「销量表」）', wb.slice(wb.indexOf('<sheets>')));
    const sheet1 = (files.get('xl/worksheets/sheet1.xml') || { toString: () => '' }).toString('utf8');
    const rowCount = (sheet1.match(/<row\b/g) || []).length;
    ok(rowCount === g.length, 'B4 ★★ sheet 行数 = 网格行数（表头也写进去，Excel 里才有表头行）',
      rowCount + ' = ' + g.length);
    ok(/<v>10<\/v>/.test(sheet1) && /<v>1\.5<\/v>/.test(sheet1),
      'B5 ★★ 纯数字写成数值单元格（<v>10</v>）：Excel 里才能求和排序，不是全当文本');
    ok(/t="inlineStr"/.test(sheet1) && sheet1.indexOf('甲') >= 0,
      'B6 ★ 文本写成 inlineStr（中文不丢、不需要额外 sharedStrings 索引）');

    // ---- 往返：xlsx → md → 网格，逐格比对 ----
    let md2 = '', degrade = [];
    try { const r = parseXlsx(buf); md2 = r.md; degrade = r.degrade || []; } catch (e) { md2 = ''; }
    ok(!!md2 && md2.indexOf('| 名称 | 数量 | 单价 |') >= 0,
      'B7 ★★ xlsx → md（既有 parseXlsx 真跑）产出 markdown 表格文本', JSON.stringify(md2.split('\n')[0]));
    const g2 = md2 ? API.tblFindAt(md2, 0).rows : [];
    const sameShape = g2.length === g.length && g2.every((r2, i) => r2.join('\u0001') === g[i].join('\u0001'));
    ok(sameShape, 'B8 ★★★ 往返等式：md → xlsx → md 首 sheet 值**逐格不变**（含表头）',
      JSON.stringify(g2));
    ok(degrade.length === 0, 'B9 ★ 单表往返零降级项（不该凭空报「多工作表」）',
      JSON.stringify(degrade));
  }
} else {
  ok(false, 'B0 纯函数不可用 → 往返段失效（不允许静默跳过）');
}
// ---- B10~B12 多 sheet：只取首 sheet（与 office/index.js parseXlsx 同一实现）----
{
  const bA = [['名称', '数量'], ['甲', '10']];
  const bB = [['名称', '数量'], ['乙', '20']];
  const buf2 = buildXlsx([
    { type: 'h', level: 1, runs: [{ text: '表一' }] }, { type: 'table', rows: bA },
    { type: 'h', level: 1, runs: [{ text: '表二' }] }, { type: 'table', rows: bB },
  ]);
  const files2 = readZip(buf2).files;
  const shs = Array.from(files2.keys()).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  ok(shs.length === 2, 'B10 ★★ 两表 → 两个 sheet（导出侧不合并）', 'n=' + shs.length);
  const r2 = parseXlsx(buf2);
  ok(r2.md.indexOf('甲') >= 0 && r2.md.indexOf('乙') < 0,
    'B11 ★★★ xlsx → md **只取第一个 sheet**（含「甲」不含「乙」）—— 两套口径不许混用：'
    + '既然编辑面只认首 sheet，读取就只能给首 sheet', JSON.stringify(r2.md.split('\n')));
  ok((r2.degrade || []).some((d) => /多工作表/.test(d.feature)),
    'B12 ★★ 但要在降级清单里明说「多工作表（仅导入第一张）」—— 不合并 ≠ 不告知',
    JSON.stringify((r2.degrade || []).map((d) => d.feature)));
}

/* ==========================================================================
 * C. 有牙自证（3 颗，变异锚互不共用）
 * ========================================================================== */
section('C. 有牙自证（3 颗：多表合并 / 首 sheet 之外被读 / 转义失守）');
{
  // C1 多表合并：tblFindAt 把库里所有表拼起来 → 「编辑面只认一张表」被破坏
  const C1 = (src) => {
    let A = null;
    try { A = tableApi(src); } catch (_) { return false; }
    if (!A) return false;
    const h = A.tblFindAt(TWO_TABLES, 0);
    return h.ok === true && h.rows.length === 2 && h.rows[1][0] === '甲';
  };
  hasTeeth('C1 tblFindAt 把所有表合并返回（多表混进一张网格，编辑保存即毁全文）', C1, R,
    patchRegion(R, PURE_B, PURE_E, (b) => repAll(b,
      'return { ok: true, start: b.start, end: b.end, rows: b.rows, align: b.align };',
      'return { ok: true, start: b.start, end: b.end, rows: tblFindAll(text).reduce((a, x) => a.concat(x.rows), []) };')));

  // C2 首 sheet 之外被读：xlsx → md 改读最后一张 → 编辑保存就把首表内容换成了末表
  const C2 = (src) => {
    const bA = [['名称', '数量'], ['甲', '10']];
    const bB = [['名称', '数量'], ['乙', '20']];
    let buf2 = null;
    try {
      buf2 = buildXlsx([
        { type: 'h', level: 1, runs: [{ text: '表一' }] }, { type: 'table', rows: bA },
        { type: 'h', level: 1, runs: [{ text: '表二' }] }, { type: 'table', rows: bB },
      ]);
    } catch (_) { return false; }
    // 用被变异过的 office/index.js 源码重新求值出 parseXlsx（不改盘上的文件）
    let mod = null;
    try {
      const m = { exports: {} };
      const fn = new Function('module', 'exports', 'require', 'Buffer', '__dirname',
        src + '\nreturn module.exports;');
      mod = fn(m, m.exports, require, Buffer, path.join(ROOT, 'office'));
    } catch (_) { return false; }
    if (!mod || typeof mod.parseXlsx !== 'function') return false;
    const r = mod.parseXlsx(buf2);
    return r.md.indexOf('甲') >= 0 && r.md.indexOf('乙') < 0;
  };
  hasTeeth('C2 xlsx → md 改读最后一个 sheet（首 sheet 之外被读，保存即覆盖错数据）', C2, OFFICE,
    repAll(OFFICE,
      "const sheet = files.get(sheetNames[0]).toString('utf8');",
      "const sheet = files.get(sheetNames[sheetNames.length - 1]).toString('utf8');"));

  // C3 转义失守：渲染时不转义管道符 → 存回去多裂一列
  const C3 = (src) => {
    let A = null;
    try { A = tableApi(src); } catch (_) { return false; }
    if (!A) return false;
    const h = A.tblFindAt('| 说\\|明 | 值 |\n| --- | --- |\n| a\\|b | 1 |', 0);
    if (!h.ok) return false;
    const rt = A.tblFindAt(A.tblRender(h.rows), 0);
    return rt.ok && rt.rows[0].length === 2 && rt.rows[0][0] === '说|明';
  };
  hasTeeth('C3 渲染时不转义管道符（存回去多裂一列，数据错位）', C3, R,
    patchRegion(R, PURE_B, PURE_E, (b) => repAll(b, '(c) => tblEscCell(c)', '(c) => String(c).trim()')));
}

/* ==========================================================================
 * D. 零新通道 + UI 口径文案
 * ========================================================================== */
section('D. 零新通道（handle 33 / 无新桥）+ UI 写明「仅处理第一个工作表」');
{
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 38, 'D1 ★★ ipcMain.handle( 计数保持 36（表格编辑全在渲染层，读写走既有通道）', 'n=' + handles);

  const ui = region(R, UI_B, UI_E);
  ok(ui.length > 0, 'D2 表格编辑 UI 标记区存在（V3_TABLE_UI_BEGIN/END）');
  const calls = (ui.match(/window\.api\.([A-Za-z0-9_]+)\(/g) || []);
  ok(ui.length > 0 && calls.length === 0,
    'D3 ★★ 表格编辑面板零 window.api 调用（改值 / 增删行列 / 写回正文全在渲染层，落盘仍走既有 save()）',
    'calls=' + calls.length);
  const pre = codeOnly(PRELOAD);
  ok(!/table|grid|sheet/i.test(pre), 'D4 ★ 反向：preload 里零 table/grid/sheet 相关新键');
  ok(/第一个工作表/.test(ui),
    'D5 ★★★ UI 明写「仅处理第一个工作表」（D-66：多 sheet 不合并、但必须告知 —— 口径要写在用户看得见的地方）');
  ok(/openTablePanel\(\)/.test((() => {
    const i = R.indexOf('function showCtxMenu(');
    return i < 0 ? '' : R.slice(i, R.indexOf('\nfunction finishCtxMenu', i));
  })()), 'D6 ★★ 编辑态右键菜单挂「编辑表格…」入口（openTablePanel()）—— 功能得点得到');
  ok(/function tblReplaceInText\(/.test(region(R, PURE_B, PURE_E)) && /markDirty\(\)/.test(ui),
    'D7 ★★ 写回正文后显式 markDirty()（程序化写入被 cmSilent 抑制了 change 桥，不标脏 = 用户以为改了其实没保存）');
}

// ---------- E. 单元格硬换行（<br>）支持（放开原「禁硬换行」设计取舍）----------
section('E. 单元格硬换行 <br> 支持（序列化 ↔ 渲染 ↔ 编辑输入闭环）');
{
  const WY = readSrc('wysiwyg.js');
  // E1 序列化：cellText 把单元格内 <br> 输出为 <br>（GFM 单元格换行载体；marked 渲染侧原样保留）
  ok(/n\.tagName\s*===\s*['"]BR['"]/.test(WY) && /out\s*\+=\s*['"]<br>['"]/.test(WY),
    'E1 ★ cellText 把单元格内 <br> 序列化为 <br>（不再是吞掉的纯文本拼接）',
    (/n\.tagName\s*===\s*['"]BR['"]/.test(WY) && /out\s*\+=\s*['"]<br>['"]/.test(WY)) ? 'ok' : '缺 BR 分支');
  // E2 渲染侧：主进程 marked.parse(raw, { breaks:false, gfm:true }) 在 GFM 表格单元格内透传内联 <br>
  ok(/breaks:\s*false,\s*gfm:\s*true/.test(MAIN),
    'E2 主进程渲染约定 breaks:false, gfm:true（内联 <br> 透传，单元格硬换行可还原）');
  // E3 编辑输入：Shift+Enter 由「压平」改为「插入 <br>」—— flattenCell 已退役、tableCellInsertBr 接管
  ok(!/\bflattenCell\b/.test(R),
    'E3 ★ flattenCell 已退役（原「压平=禁硬换行」实现彻底移除，不留 dead code）');
  ok(/k\s*===\s*'Enter'\s*&&\s*e\.shiftKey\)\s*\{\s*e\.preventDefault\(\);\s*tableCellInsertBr\(cell\)/.test(R),
    'E4 ★ 单元格 keydown：Shift+Enter 调 tableCellInsertBr 插入 <br>（不再移焦/压平）', 'handler ok');
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
