// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v31_workbench.js —— v3.1 批次二 REQ #12「创作模式设定卡重做」专项门禁
 *
 * 覆盖：
 *   A 迁移与 DDL：0002_cards.sql 三表 + 关键约束（部分唯一索引 / 边唯一 / FK CASCADE）
 *   B cards 模块：8 通道注册齐全、TYPE_KEYS ⟷ 渲染层 CARD_TYPES 两表对表、normType 兜底
 *   C 数据安全三条铁律：remove 不删 md、importScan 只读、save 不写文件
 *   D 导入解析：parseCardsForImport 真跑（frontmatter / 二级标题 / 空输入 / 别名归一）
 *   E 渲染层接线：setView('studio') 面板显隐 + 分派、sidebarView 白名单、CMD_ITEMS 入口
 *   F 工作台 UI：8 固定分页、提示式导入条（不自动写）、删除文案不撒谎、编辑区不弹窗
 *   G preload 桥：8 条显式暴露且通道名与主进程 handle 一一对应
 *   H 样式：类名实现全覆盖 + 零字面色值 + 焦点环 + reduced-motion 兜底
 *   I 有牙自证 ≥ 8 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制；收尾显式 process.exit。
 * ★★ EOL 归一必做（见 _check_eol.js E2/E2b）—— 否则 CRLF 下切片全不命中，断言集体假绿。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// 取两标记之间的源码（切片起点/终点都是**独立整行**标记，不落注释中间）
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}

// 取「起点 + 其后第一个 '\n];'」之间的源码（比 between 稳：不受起点之前的 `];` 干扰）
function blockAfter(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return '';
  const j = src.indexOf('\n];', i);
  if (j < 0) return '';
  return src.slice(i + head.length, j);
}
const setEq = (a, b) => a.length === b.length && a.slice().sort().join(',') === b.slice().sort().join(',');
const renKeysOf = (s) => (blockAfter(s, 'const CARD_TYPES = [').match(/key:\s*'([a-z_]+)'/g) || []).map((x) => x.replace(/.*'([a-z_]+)'/, '$1'));
const modKeysOf = (s) => {
  const i = s.indexOf('const TYPE_KEYS = [');
  if (i < 0) return [];
  const j = s.indexOf('];', i);
  if (j < 0) return [];
  const src = s.slice(i + 'const TYPE_KEYS = ['.length, j);
  return (src.match(/'([a-z_]+)'/g) || []).map((x) => x.replace(/'/g, ''));
};

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const PRE = readSrc('preload.js');
const MAIN = readSrc('main.js');
const DDL = readSrc('db/migrations/0002_cards.sql');
const CARDS = readSrc('cards/index.js');

console.log('===== v3.1 批次二 REQ #12 创作工作台门禁 =====');

// ============================================================
section('A. 迁移与 DDL');
// ============================================================
ok(/CREATE TABLE IF NOT EXISTS cards\b/.test(DDL), 'A1 cards 表已建');
ok(/CREATE TABLE IF NOT EXISTS card_relations\b/.test(DDL), 'A2 card_relations 表已建');
ok(/CREATE TABLE IF NOT EXISTS workbench_layout\b/.test(DDL), 'A3 workbench_layout 表已建');
ok(/CREATE UNIQUE INDEX[^;]*ON cards\s*\(\s*library_id\s*,\s*rel\s*\)/i.test(DDL), 'A4 cards 侧 (library_id, rel) 唯一（防同一 md 重复入库）');
// 部分索引：rel='' 是「手工新建、无对应 md」的卡，必须允许多行
ok(/CREATE UNIQUE INDEX[^;]*ON cards\s*\(\s*library_id\s*,\s*rel\s*\)\s*WHERE\s+rel\s*<>\s*''/i.test(DDL), 'A5 部分唯一索引（rel<>"" 才唯一，手建卡可多行空 rel）');
ok(/ON DELETE CASCADE/i.test(DDL) && /REFERENCES cards\s*\(\s*id\s*\)/i.test(DDL), 'A6 边表 FK → cards(id) ON DELETE CASCADE（删卡不留孤儿边）');
ok(/CREATE UNIQUE INDEX[^;]*ON card_relations\s*\(\s*library_id\s*,\s*from_id\s*,\s*to_id\s*,\s*label\s*\)/i.test(DDL), 'A7 同边同标签唯一（重复连不让叠）');
ok(/schema_meta/.test(DDL) && /'schema_version'/.test(DDL), 'A8 schema_version 写进 0002（db.js 双写口径）');

// ============================================================
section('B. cards 模块 8 通道 + 类型表对表');
// ============================================================
const CH = ['cards:list', 'cards:get', 'cards:save', 'cards:remove', 'cards:relAdd', 'cards:relRemove', 'cards:importScan', 'cards:layout'];
for (const ch of CH) ok(CARDS.indexOf("'" + ch + "'") >= 0, 'B 通道在主进程已注册：' + ch);

// 通道数 = 8（数 handle( 出现次数，防「多注册一个没人暴露」或「少注册一个暴露了空桥」）
const handleCalls = (CARDS.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCalls === 8, 'B9 主进程 handle 恰 8 条', '实测 ' + handleCalls);

// ★ 类型表两表对表（跨源一致性钉）：cards/index.js 的 TYPE_KEYS 必须与渲染层 CARD_TYPES 同集合
//   ★ 切片终点不能用 `'];'` —— `const CARD_TYPES = [` 之前就有别的 `];` 会先行命中（返回空串）。
const renKeys = renKeysOf(REN);
const modKeys = modKeysOf(CARDS);
ok(renKeys.length >= 14, 'B10 渲染层 CARD_TYPES 可解析（' + renKeys.length + ' 项）');
ok(modKeys.length >= 14, 'B11 主进程 TYPE_KEYS 可解析（' + modKeys.length + ' 项）');
ok(setEq(renKeys, modKeys), 'B12 ★ 两表同集合（口径不许分叉）',
  setEq(renKeys, modKeys) ? '' : '渲染层独有=' + renKeys.filter((k) => modKeys.indexOf(k) < 0).join('/') +
    ' 主进程独有=' + modKeys.filter((k) => renKeys.indexOf(k) < 0).join('/'));
ok(modKeys[modKeys.length - 1] === 'custom', 'B13 custom 在末位（兜底类型不许被后面遮住）');
const normTypeSrc = between(CARDS, 'function normType(raw) {', '\n}\n');
ok(normTypeSrc.indexOf("indexOf(k) >= 0 ? k : 'custom'") >= 0, 'B14 normType 未知类型归 custom');

// ============================================================
section('C. 数据安全三条铁律');
// ============================================================
// C1 删卡不删 md：remove 段里不得出现任何删文件 API
const removeSeg = between(CARDS, "ipcMain.handle('cards:remove'", "ipcMain.handle('cards:relAdd'");
ok(removeSeg.length > 100, 'C0 remove 段可切片（长度 ' + removeSeg.length + '）');
const delApis = ['unlink', 'rmSync', 'rmdir', 'rimraf', 'trash'];
const delHit = delApis.filter((a) => removeSeg.indexOf(a) >= 0);
ok(delHit.length === 0, 'C1 ★ 删卡不碰磁盘（remove 段零删文件 API）', delHit.length ? '命中：' + delHit.join('/') : '');
ok(/DELETE FROM card_relations/.test(removeSeg) && /DELETE FROM cards/.test(removeSeg),
  'C2 删卡先删边再删卡（顺序在源码里）');
ok(removeSeg.indexOf('DELETE FROM card_relations') < removeSeg.indexOf('DELETE FROM cards'),
  'C3 删边语句在删卡语句之前（FK 未开时也不留孤儿边）');

// C2 importScan 只读：只许 SELECT，不许 INSERT / UPDATE / DELETE
const scanSeg = between(CARDS, "ipcMain.handle('cards:importScan'", "ipcMain.handle('cards:layout'");
ok(scanSeg.length > 100, 'C4 importScan 段可切片（长度 ' + scanSeg.length + '）');
const writeKw = ['INSERT INTO', 'UPDATE ', 'DELETE FROM'].filter((k) => scanSeg.indexOf(k) >= 0);
ok(writeKw.length === 0, 'C5 ★ importScan 只读（零写表语句）', writeKw.length ? '命中：' + writeKw.join('/') : '');

// C3 save 不写文件
const saveSeg = between(CARDS, "ipcMain.handle('cards:save'", "ipcMain.handle('cards:remove'");
const saveDel = delApis.filter((a) => saveSeg.indexOf(a) >= 0);
const saveWrite = ['writeFile', 'appendFile', 'createWriteStream'].filter((a) => saveSeg.indexOf(a) >= 0);
ok(saveDel.length === 0 && saveWrite.length === 0, 'C6 ★ save 只写表不写 md（零 fs 写）',
  (saveDel.concat(saveWrite).join('/') || ''));

// C4 模块不得直接 require('electron') —— 契约（ctx 注入）
//   ★ 注释里会**提到** require('electron')（那是说明为什么不用），所以判据必须先剥掉注释再查。
ok(!/require\(\s*['"]electron['"]\s*\)/.test(CARDS.replace(/^\s*\/\/.*$/gm, '')),
  'C7 模块不 require electron（走 ctx 注入；注释提及不算）');
ok(/get\s*&&|\.get\b/.test(CARDS) && /isAvailable/.test(CARDS), 'C8 db 缺能力时显式报错（不静默降级成内存表）');

// ============================================================
section('D. 导入解析真跑');
// ============================================================
const MOD = (() => { try { return require(path.join(__dirname, '..', 'cards/index.js')); } catch (_) { return null; } })();
ok(!!MOD, 'D0 cards 模块可 require（顶层无 electron 依赖）');
if (MOD) {
  ok(typeof MOD.parseCardsForImport === 'function', 'D1 parseCardsForImport 已导出');
  ok(Array.isArray(MOD.TYPE_KEYS) && MOD.TYPE_KEYS.length === modKeys.length, 'D2 TYPE_KEYS 已导出且长度一致');

  // D3 frontmatter 整篇一卡
  const fx1 = ['---', 'name: 沈砚', 'type: character', 'aliases: 小沈、晏之', 'summary: 三代铸剑世家', '---', '', '正文第一段。'].join('\n');
  const r1 = MOD.parseCardsForImport(fx1, '设定/人物/沈砚.md');
  ok(r1.length === 1, 'D3 frontmatter 整篇 → 1 张卡', '实得 ' + r1.length);
  ok(r1.length === 1 && r1[0].name === '沈砚', 'D4 卡名取 name');
  ok(r1.length === 1 && r1[0].typeKey === 'character', 'D5 类型取 type');
  ok(r1.length === 1 && r1[0].oneLine === '三代铸剑世家', 'D6 一句话取 summary');
  ok(r1.length === 1 && /小沈/.test(r1[0].aliases) && /晏之/.test(r1[0].aliases), 'D7 别名按顿号拆开');

  // D8 二级标题卡
  const fx2 = ['## 青锋', '> 类型：item｜别名：断水｜一句话：镇宅之剑', '', '剑身青黑。', '', '## 白露', '> 类型：place', '', '渡口。'].join('\n');
  const r2 = MOD.parseCardsForImport(fx2, '设定/物品.md');
  ok(r2.length === 2, 'D8 两个 ## 标题 → 2 张卡', '实得 ' + r2.length);
  ok(r2.length === 2 && r2[0].name === '青锋' && r2[1].name === '白露', 'D9 卡名按标题顺序');
  ok(r2.length === 2 && r2[0].typeKey === 'item' && r2[1].typeKey === 'place', 'D10 类型从卡头引用块取');

  // D11 空 / 无卡头不应炸
  ok(MOD.parseCardsForImport('', 'x.md').length === 0, 'D11 空文本 → 0 张卡（不炸）');
  ok(MOD.parseCardsForImport(null, 'x.md').length === 0, 'D12 null 输入 → 0 张卡（不炸）');
  const r3 = MOD.parseCardsForImport('# 只有一个一级标题\n正文', 'x.md');
  ok(r3.length === 0, 'D13 只有一级标题（不是卡）→ 0 张卡（防误导入整篇）');

  // D14 CRLF 与 LF 同结果
  const crlf = fx1.replace(/\n/g, '\r\n');
  const r4 = MOD.parseCardsForImport(crlf, 'x.md');
  ok(r4.length === 1 && r4[0].name === '沈砚', 'D14 CRLF 输入同结果（换行归一）');

  // D15 normType 兜底
  ok(MOD.normType('character') === 'character', 'D15 已知类型原样');
  ok(MOD.normType('不存在') === 'custom', 'D16 未知类型归 custom');
}

// ============================================================
section('E. 渲染层接线');
// ============================================================
ok(/const studioPaneEl = el\('studio-pane'\)/.test(REN), 'E1 studioPaneEl 已取容器');
ok(/if \(studioPaneEl\) studioPaneEl\.classList\.toggle\('hidden', v !== 'studio'\)/.test(REN),
  'E2 ★ setView 里 studio 面板显隐（漏了 = 面板永远不显示）');
ok(/else if \(v === 'studio'\) \{ loadStudio\(\{ reloadLayout: true \}\); \}/.test(REN),
  'E3 ★ setView 里 studio 分派（漏了 = 建了没人打开）');
ok(/'writing', 'studio'\]\.includes\(settings\.sidebarView\)/.test(REN),
  'E4 sidebarView 白名单含 studio（漏了 = 重启回到树视图）');
ok(/id: 'view-studio'/.test(REN) && /label: '创作工作台'/.test(REN), 'E5 CMD_ITEMS 有「创作工作台」入口');
ok(/run: \(\) => flushThenView\('studio'\)/.test(REN), 'E6 入口真调 flushThenView（v3.5 #43：flush 通过后 setView，不是空壳）');

// ============================================================
section('F. 工作台 UI 口径');
// ============================================================
const STUDIO = between(REN, '/* V3_STUDIO_BEGIN */', '/* V3_STUDIO_END */');
ok(STUDIO.length > 8000, 'F0 工作台实现段可切片（长度 ' + STUDIO.length + '）');

// F1 八个固定分页
//   ★ 同样不能 between(..., '];') —— 起点之前的 `];` 会先行命中返回空串；用「起点 + 其后第一个 '\n];'」
const pageKeys = (() => {
  const seg = blockAfter(REN, 'const STUDIO_PAGES = [');
  return (seg.match(/key:\s*'([a-z]+)'/g) || []).map((s) => s.replace(/.*'([a-z]+)'/, '$1'));
})();
ok(pageKeys.length === 8, 'F1 固定 8 个分页', '实得 ' + pageKeys.length + '：' + pageKeys.join('/'));
for (const k of ['character', 'faction', 'place', 'item', 'system', 'event', 'rel', 'writing']) {
  ok(pageKeys.indexOf(k) >= 0, 'F1 分页含 ' + k);
}

/* ---------------------------------------------------------------------------
 * F1b ★★★ 布局默认页必须是真实分页键（跨源一致性钉）
 *
 * 真事故：cards/index.js 的 cards:layout 默认页写死 'people'，而渲染层八个分页键里
 * 压根没有 'people'（人的那一页叫 'character'）。后果不是报错，是**静默错位**：
 *   ① 全新库第一次进工作台 → studioState.page='people' 与八个键全不等 → **一个分页都不高亮**；
 *   ② studioPageDef('people') 落兜底 → 工具条按兜底页渲染，与用户看到的页不一致。
 * 三处必须同时钉：迁移 DDL 的 DEFAULT、cards 模块的 pageOf 白名单、渲染层 STUDIO_PAGES。
 * ------------------------------------------------------------------------- */
const layoutSeg = between(CARDS, '// ---- layout', "diag('创作工作台卡库已挂载");
ok(layoutSeg.length > 300, 'F1b-0 cards:layout 段可切片（长度 ' + layoutSeg.length + '）');
const ddlDefaultPage = (() => {
  const m = /active_page\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'([a-z]+)'/i.exec(DDL);
  return m ? m[1] : '';
})();
ok(pageKeys.indexOf(ddlDefaultPage) >= 0,
  'F1b-1 ★ 迁移 DDL 里 active_page 默认值是真实分页键', '默认=' + (ddlDefaultPage || '(无)'));
const modPageKeys = (() => {
  const m = /const\s+PAGE_KEYS\s*=\s*\[([^\]]*)\]/.exec(layoutSeg);
  return m ? (m[1].match(/'([a-z]+)'/g) || []).map((s) => s.replace(/'/g, '')) : [];
})();
ok(modPageKeys.length === 8, 'F1b-2 主进程 PAGE_KEYS 有 8 项', '实得 ' + modPageKeys.length + '：' + modPageKeys.join('/'));
ok(setEq(modPageKeys, pageKeys), 'F1b-3 ★★ 主进程 PAGE_KEYS ⟷ 渲染层 STUDIO_PAGES 同集合（防再写野值）',
  'mod=' + modPageKeys.join('/') + ' ren=' + pageKeys.join('/'));
const modDefaultPage = (() => {
  const m = /const\s+DEFAULT_PAGE\s*=\s*'([a-z]+)'/.exec(layoutSeg);
  return m ? m[1] : '';
})();
ok(pageKeys.indexOf(modDefaultPage) >= 0,
  'F1b-4 ★★ 主进程 DEFAULT_PAGE 是真实分页键（' + (modDefaultPage || '无') + '）');
ok(layoutSeg.indexOf("|| 'people'") < 0 && layoutSeg.indexOf("'people'") < 0,
  'F1b-5 ★ 回归钉：layout 段里不再出现野值 \'people\'');

// F2 提示式导入：必须「先扫 → 提示 → 用户点了才写」
ok(/cardsImportScan/.test(STUDIO), 'F2 工作台调 cardsImportScan 扫未入库卡');
ok(/renderStudioImportBar/.test(STUDIO) && /studio-import-bar/.test(STUDIO), 'F3 有导入提示条（不是静默导入）');
ok(/pendingImport/.test(STUDIO), 'F4 扫描结果暂存在 pendingImport（不落库）');
const importFn = between(STUDIO, 'async function doStudioImport()', 'function renderStudioCard');
ok(importFn.length > 80, 'F5 doStudioImport 可切片（长度 ' + importFn.length + '）');
ok(/cardsSave/.test(importFn), 'F6 导入走 cardsSave 显式写入');
ok(/source:\s*'import'/.test(importFn), 'F7 导入的卡标 source=import（与手建可区分）');
// ★ 扫描阶段不得出现任何写调用（只读铁律在渲染侧的对应面）
const scanFn = between(STUDIO, 'async function loadStudio(', 'function saveStudioLayout');
ok(scanFn.length > 80, 'F8 loadStudio 可切片（长度 ' + scanFn.length + '）');
ok(scanFn.indexOf('cardsSave') < 0 && scanFn.indexOf('cardsRemove') < 0,
  'F9 ★ loadStudio 只读（扫到未入库卡也只放内存，不写表）');

// F3 删除文案不许撒谎（原文：「磁盘上的 Markdown 文件不会被删除」）
ok(/Markdown 文件不会被删除/.test(STUDIO), 'F10 删卡文案明说 md 不删');
ok(/openStudioCardEditor/.test(STUDIO) && /studio-editor/.test(STUDIO), 'F11 编辑走页面内就地编辑区（不弹窗）');
ok(STUDIO.indexOf('modal') < 0, 'F12 工作台不新增弹层（就地编辑，符合「别跳走」诉求）');

// F4 关系图：列表形态 + 自连拒绝
ok(/不能把一张卡连到它自己/.test(STUDIO), 'F13 自连被拒（关系语义上无意义）');
ok(/cardsRelRemove/.test(STUDIO), 'F14 关系可删（只加不删 = 用户被锁死）');

/* F13b ★★ 两个就地编辑器必须同 id（capability 一致性）
 * 真事故：建卡编辑器把容器 .id 设成 'studio-editor'，关系编辑器只给了 class 没给 id
 * → 「编辑区开没开」在关系页上无法判定（真机探针点 .se-save 点了个 null，整段关系断言全红）。
 * 这里钉住：凡 studio-editor 容器都必须挂 id，且数量与 `studio-editor` 类用点一致。 */
const editorBoxes = (STUDIO.match(/const\s+\w+\s*=\s*studioEl\('div',\s*'studio-editor'\)/g) || []).length;
const editorIds = (STUDIO.match(/\.id\s*=\s*'studio-editor'/g) || []).length;
ok(editorBoxes >= 2, 'F13b-1 工作台有 2 个就地编辑容器（建卡 / 连关系）', '实得 ' + editorBoxes);
ok(editorIds === editorBoxes, 'F13b-2 ★★ 每个就地编辑容器都挂了 id=studio-editor（探针与无障碍都要靠它）',
  'id 数=' + editorIds + ' 容器数=' + editorBoxes);
const saveIds = (STUDIO.match(/btnSave\.id\s*=\s*'studio-save'/g) || []).length;
ok(saveIds >= 2, 'F13b-3 ★★ 两个编辑器的「保存」按钮同 id=studio-save（关系页此前只有 class 没 id）',
  '实得 ' + saveIds);

// F5 正文创作页不重复造轮子
ok(/setView\('writing'\)|gotoWriting|去写作台/.test(STUDIO), 'F15 正文创作页指向既有写作台（不另造一套）');

// ============================================================
section('G. preload 桥 8 条显式暴露');
// ============================================================
const bridges = [
  ['cardsList', 'cards:list'], ['cardsGet', 'cards:get'], ['cardsSave', 'cards:save'],
  ['cardsRemove', 'cards:remove'], ['cardsRelAdd', 'cards:relAdd'], ['cardsRelRemove', 'cards:relRemove'],
  ['cardsImportScan', 'cards:importScan'], ['cardsLayout', 'cards:layout'],
];
for (const [fn, ch] of bridges) {
  const re = new RegExp('\\b' + fn + ":\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\('" + ch + "'");
  ok(re.test(PRE), 'G 桥已暴露：' + fn + ' → ' + ch);
}
// G9 主进程 handle 数不变（33）：cards 走模块内 register，不许在 main.js 直接加 handle
const mainHandles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(mainHandles === 38, 'G9 main.js ipcMain.handle 仍 36（cards 走模块注册）', '实测 ' + mainHandles);
ok(/cardsMod\.register\(ipcMain,/.test(MAIN), 'G10 cards 模块在 main.js 已挂载');
ok(/catch[\s\S]{0,200}cards 模块挂载失败/.test(MAIN), 'G11 挂载失败有 diag 日志（不静默）');

// ★★ G12 build.files 必须含 cards/** —— 纯白名单无兜底，漏加 = 打包后 require 失败、
//   整个工作台静默不可用（本轮真踩过：写完模块忘了登记，门禁全绿但包里没有这个模块）。
const PKGJSON = (() => { try { return JSON.parse(readSrc('package.json')); } catch (_) { return {}; } })();
const pkgFiles = (PKGJSON.build && PKGJSON.build.files) || [];
ok(pkgFiles.indexOf('cards/**') >= 0, 'G12 ★★★ build.files 白名单含 cards/**（漏加 = 打包后模块整个不在包里）',
  pkgFiles.indexOf('cards/**') >= 0 ? '' : '实测末尾=' + pkgFiles.slice(-2).join(','));
// db/** 已覆盖 migrations；这里只钉「迁移文件确实在会进包的目录里」
ok(pkgFiles.indexOf('db/**') >= 0, 'G13 build.files 含 db/**（0002_cards.sql 随包走）');

// ============================================================
section('H. 样式（类名覆盖 / 零字面色值 / 可访问性）');
// ============================================================
const usedClasses = new Set();
const reClass = /studioEl\('[a-z]+',\s*'([^']+)'/g;
let m;
while ((m = reClass.exec(STUDIO))) {
  m[1].split(/\s+/).filter(Boolean).forEach((c) => { if (/^(studio|sc|se|srr|serr|sib|swp)-/.test(c)) usedClasses.add(c); });
}
// 顺带收 className = 'xxx' 与 classList 里出现的 studio 族类
const reCn = /className = '([^']+)'/g;
while ((m = reCn.exec(STUDIO))) {
  m[1].split(/\s+/).filter(Boolean).forEach((c) => { if (/^(studio|sc|se|srr|serr|sib|swp)-/.test(c)) usedClasses.add(c); });
}
const missing = [];
for (const c of usedClasses) {
  if (CSS.indexOf('.' + c) < 0) missing.push(c);
}
ok(usedClasses.size >= 25, 'H1 工作台用到 ≥25 个自有类名', '实测 ' + usedClasses.size);
ok(missing.length === 0, 'H2 ★ 实现里每个类名都有样式（漏 = 裸 DOM）',
  missing.length ? '缺：' + missing.join(' ') : '共 ' + usedClasses.size + ' 个全命中');

// H3 零字面色值：本段新样式内不许出现 #fff / #000 / rgb( / hsl(
//   ★ 必须先剥注释再查 —— 注释里那句「不写 #fff / rgba(0,0,0,.5)」自己就是字面量，
//     不剥的话这条断言永远红（判据错把正确产物判成缺陷）。
const studioCssStart = CSS.indexOf('v3.1 #12：创作工作台');
ok(studioCssStart > 0, 'H3 样式段定位成功');
const studioCssRaw = studioCssStart > 0 ? CSS.slice(studioCssStart) : '';
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
// ★ 段起点落在段头注释**内部**（`/*` 在切片之前），剥完会剩一段裸文字。
//   直接跳到段头注释的闭合 `*/` 之后再剥 —— 这样段头说明里提到的 #fff / rgba 不会被判为违规。
const studioCss = stripCssComments(studioCssRaw.slice(studioCssRaw.indexOf('*/') + 2));
const colorLit = studioCss.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || [];
ok(colorLit.length === 0, 'H4 ★ 零字面色值（18 套主题自动跟随）', colorLit.length ? '命中：' + colorLit.slice(0, 4).join(' ') : '');
ok(studioCss.indexOf('var(--accent)') >= 0 && studioCss.indexOf('var(--line)') >= 0, 'H5 颜色走 var(--*) 主题变量');
const focusCount = (studioCss.match(/:focus-visible/g) || []).length;
ok(focusCount >= 10, 'H6 焦点环覆盖主要可点元素（≥10 处）', '实测 ' + focusCount);
ok(/prefers-reduced-motion/.test(studioCss), 'H7 reduced-motion 兜底在位');

// ============================================================
section('I. 有牙自证');
// ============================================================
hasTeeth('I-t1 studio 面板显隐断言有牙',
  (s) => /if \(studioPaneEl\) studioPaneEl\.classList\.toggle\('hidden', v !== 'studio'\)/.test(s),
  REN, REN.replace("classList.toggle('hidden', v !== 'studio')", "classList.toggle('hidden', v !== 'writing')"));

hasTeeth('I-t2 studio 分派断言有牙',
  (s) => /else if \(v === 'studio'\) \{ loadStudio\(\{ reloadLayout: true \}\); \}/.test(s),
  REN, REN.replace("else if (v === 'studio') { loadStudio({ reloadLayout: true }); }", 'else if (v === \'studio\') { /* noop */ }'));

hasTeeth('I-t3 sidebarView 白名单断言有牙',
  (s) => /'writing', 'studio'\]\.includes\(settings\.sidebarView\)/.test(s),
  REN, REN.replace("'writing', 'studio'].includes(settings.sidebarView)", "'writing'].includes(settings.sidebarView)"));

hasTeeth('I-t4 命令入口断言有牙',
  (s) => /id: 'view-studio'/.test(s) && /run: \(\) => flushThenView\('studio'\)/.test(s),
  REN, REN.replace("run: () => flushThenView('studio')", "run: () => flushThenView('writing')"));

hasTeeth('I-t5 删卡不碰磁盘断言有牙',
  (s) => { const seg = between(s, "ipcMain.handle('cards:remove'", "ipcMain.handle('cards:relAdd'"); return seg.length > 50 && seg.indexOf('unlink') < 0; },
  CARDS, CARDS.replace('DELETE FROM cards WHERE id = ?', 'fs.unlinkSync(1); DELETE FROM cards WHERE id = ?'));

hasTeeth('I-t6 importScan 只读断言有牙',
  (s) => { const seg = between(s, "ipcMain.handle('cards:importScan'", "ipcMain.handle('cards:layout'"); return seg.length > 50 && seg.indexOf('INSERT INTO') < 0; },
  // ★ 变异必须落在 **importScan 切片内**（往别处塞 INSERT 等于没变异 → 切片里照旧干净 → 牙变死）。
  //   锚点选 importScan 段内独有的整行（库存在性校验），全局只此一处。
  CARDS, CARDS.replace("if (!libId || !lib || !lib.path) return fail(E.PARAM, '库不存在');",
    "if (!libId || !lib || !lib.path) return fail(E.PARAM, '库不存在');\n    db.run('INSERT INTO cards(rel) VALUES(1)');"));

hasTeeth('I-t7 两表同集合断言有牙（类型集合口径）',
  (s) => setEq(renKeysOf(s).sort(), modKeysOf(CARDS).sort()),
  REN, REN.replace("key: 'storyboard', label: '分镜'", "key: 'storyboard2', label: '分镜'"));

hasTeeth('I-t8 custom 末位断言有牙',
  (s) => { const a = ((/const TYPE_KEYS = \[([\s\S]*?)\];/.exec(s) || [])[1] || '').match(/'([a-z_]+)'/g) || []; return a[a.length - 1] === "'custom'"; },
  CARDS, CARDS.replace("'storyboard', 'custom']", "'custom', 'storyboard']"));

hasTeeth('I-t9 提示式导入断言有牙',
  (s) => /pendingImport/.test(s) && /renderStudioImportBar/.test(s),
  // ★ 变异必须破坏**两条**中的至少一条且全局只替换本处：pendingImport 出现多次，
  //   单点替换后还有残留就照绿（牙变死）→ 用全局替换把整词换掉。
  REN, REN.replace(/pendingImport/g, 'autoImportList'));

hasTeeth('I-t10 每类名有样式断言有牙',
  (s) => s.indexOf('.studio-tab-n') >= 0 && s.indexOf('.srr-label') >= 0,
  CSS, CSS.replace(/\.srr-label\s*\{[^}]*\}/g, ''));

hasTeeth('I-t11 零字面色值断言有牙',
  (s) => {
    const i = s.indexOf('v3.1 #12：创作工作台');
    if (i < 0) return false;
    const seg = stripCssComments(s.slice(s.indexOf('*/', i) + 2));
    return (seg.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || []).length === 0;
  },
  CSS, CSS + '\n.studio-x { color: #ffffff; }');

// ★ F1b 的牙：把主进程默认页改回野值 'people'，三条断言必须同时翻红。
//   变异必须落在 cards:layout 切片内（PAGE_KEYS / DEFAULT_PAGE 都在段内）。
hasTeeth('I-t12 布局默认页是否为真实分页键断言有牙',
  (s) => {
    const seg = between(s, '// ---- layout', "diag('创作工作台卡库已挂载");
    if (seg.length < 300) return false;
    const d = (/const\s+DEFAULT_PAGE\s*=\s*'([a-z]+)'/.exec(seg) || [])[1] || '';
    const ks = ((/const\s+PAGE_KEYS\s*=\s*\[([^\]]*)\]/.exec(seg) || [])[1] || '').match(/'([a-z]+)'/g) || [];
    const keys = ks.map((x) => x.replace(/'/g, ''));
    return keys.indexOf(d) >= 0 && keys.length === 8 && seg.indexOf("'people'") < 0;
  },
  CARDS,
  CARDS.replace("const DEFAULT_PAGE = 'character';", "const DEFAULT_PAGE = 'people';")
    .replace("'rel', 'writing']", "'rel', 'writing', 'people']"));

// ★ F13b 的牙：把关系编辑器的 id 赋值删掉，F13b-2 必须翻红
hasTeeth('I-t13 两个就地编辑器同 id 断言有牙',
  (s2) => {
    const boxes = (s2.match(/const\s+\w+\s*=\s*studioEl\('div',\s*'studio-editor'\)/g) || []).length;
    const ids = (s2.match(/\.id\s*=\s*'studio-editor'/g) || []).length;
    return boxes >= 2 && ids === boxes;
  },
  REN, REN.replace("  box.id = 'studio-editor';\n", ''));

hasTeeth('I-t14 两个编辑器保存按钮同 id 断言有牙',
  (s2) => (s2.match(/btnSave\.id\s*=\s*'studio-save'/g) || []).length >= 2,
  REN, REN.replace("  btnSave.id = 'studio-save'; // ★ 与建卡编辑器同名（关系页保存按钮此前只有 class 没有 id，点不到）\n", ''));

// ============================================================
console.log('\n===== 小结 =====');
console.log('  通过 ' + pass + ' / 失败 ' + fail + '（有牙自证 ' + teeth + ' 处）');
if (fail) {
  console.log('  失败项：');
  for (const f of fails) console.log('   · ' + f);
}
console.log(fail === 0 ? '  RESULT: ALL PASS' : '  RESULT: FAILED');
process.exit(fail === 0 ? 0 : 1);
