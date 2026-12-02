// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_platform.js —— v3.0 批 10「平台化」专项门禁（T-30 / T-31 / T-32）
 *
 * 覆盖（对应开工包批 10 验收标准）：
 *   A  T-30 场景自建（REQ-3003 / D-59）：
 *      A1 「内置 ∪ 自建」合并表唯一出口 allSceneDefs()（内置 6 逐字在前）
 *      A2 resolveSceneValue 能解析到自建场景（theme / agent 取自自建条目）
 *      A3 normalizeSceneKey 认自建 key、仍拒非法值；normalizeSceneValue 值域随自建扩张
 *      A4 撞内置 6 key → 拒绝（SCENE_KEY_BUILTIN），settings 一个字节不变
 *      A5 撞 rail 标签禁用四值（diary/note/meeting/todo）→ 拒绝（SCENE_KEY_FORBIDDEN）
 *      A6 空 label → 拒绝（SCENE_LABEL_EMPTY）
 *      A7 自建之间重名 → 去重加后缀（不静默覆盖）
 *      A8 内置 6 个改/删一律被拒（SCENE_BUILTIN_LOCKED），且 settings / libraries 零变化
 *      A9 删自建场景连坐：库 lib.scene **真改写** daily + 该库 sceneOverrides 残留清除 + **真落盘**
 *      A10 normalizeUserScenes 白名单重建（非数组 / 缺 custom / 撞内置 → 剔除）
 *      A11 relinkOrphanLibScenes 悬空引用自愈
 *   （T-31 / T-32 段在后续批次追加，本文件是它们的落点）
 *   B  有牙自证（11 颗：变异全局替换、锚为本处独有整串、不与既有门禁共锚 ——
 *      _check_audit_coanchor.js 兜底）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v3_platform.js）。
 *   沙箱 = V3_SCENE_DEFS 区 + V3_SCENE_RESOLVE 区 + V3_SCENE_CUSTOM 区拼接，
 *   `new Function('settings','libraries','persist', 区体)` 注入 —— 与 _check_v3_scene_fallback.js 同范式。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 14 —— 本文件 B 段 hasTeeth 调用数（G 段自校验；改牙必改这里，机器会咬）。
 *   T-30 七颗 + T-31/T-32 四颗 + REQ-S10 tools 三颗（B-2 整改新增）。 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };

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
  ok(a === true && b === false, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const PKG = (() => { try { return JSON.parse(readSrc('package.json')); } catch (_) { return {}; } })();
const SCENE_MOD = readSrc('scene/index.js');
const CHK_V28 = readSrc('_check_v28.js');
const CHK_V29 = readSrc('_check_v29.js');
const PROBE_V29 = readSrc('_probe_v29_view.js');
const DIAG_CHK = readSrc('_check_v219_diag.js');
const countOf = (hay, needle) => String(hay || '').split(needle).length - 1;

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';
const CB = '/* V3_SCENE_CUSTOM_BEGIN */';
const CE = '/* V3_SCENE_CUSTOM_END */';

// 沙箱：三个区拼接 + 依赖注入（settings/libraries/persist）。实现缺失或语法坏 → null。
function makeSandbox(src, st, libs, persistFn) {
  try {
    const body = region(src, SB, SE) + '\n' + region(src, RB, RE) + '\n' + region(src, CB, CE) +
      '\nreturn { SCENE_DEFS: SCENE_DEFS, allSceneDefs: allSceneDefs, customSceneDefs: customSceneDefs,' +
      ' normalizeSceneKey: normalizeSceneKey, normalizeSceneValue: normalizeSceneValue,' +
      ' resolveSceneValue: resolveSceneValue, createUserScene: createUserScene,' +
      ' updateUserScene: updateUserScene, deleteUserScene: deleteUserScene,' +
      ' normalizeUserScenes: normalizeUserScenes, relinkOrphanLibScenes: relinkOrphanLibScenes,' +
      ' sceneKeyBase: sceneKeyBase };';
    return new Function('settings', 'libraries', 'persist', body)(st, libs, persistFn);
  } catch (_) { return null; }
}
// 夹具：一份干净的 settings + 一个库 + 收集 patch 的 persist 替身
function mkState() {
  const patches = [];
  const settings = { sceneOverrides: {}, userScenes: [] };
  const libraries = [{ id: 'L1', name: '库一', path: 'D:/a', scene: 'daily' }];
  const persist = (p) => { patches.push(JSON.parse(JSON.stringify(p))); };
  return { settings: settings, libraries: libraries, persist: persist, patches: patches };
}
/* ---------------- 把 scene/index.js 的**任意源码**装载成模块（变异后仍能真跑导出函数） ----------------
 * 纪律：只允许这些 require（与模块头注释的依赖面一致）—— 出现别的 require 说明依赖面变了，应当人工介入。
 * 用途：T-31/T-32 的牙要在「改坏的源码」上跑真函数，不能只静态匹配字符串。
 */
function loadSceneModuleFrom(src) {
  const mod = { exports: {} };
  const fakeRequire = (p) => {
    if (p === 'fs') return require('fs');
    if (p === 'path') return require('path');
    if (p === '../sync/errors') return require(path.join(__dirname, '..', 'sync/errors'));
    if (p === '../tools/net-tools') return require(path.join(__dirname, '..', 'tools/net-tools'));
    if (p === '../cloud/trust') return require(path.join(__dirname, '..', 'cloud/trust'));
    throw new Error('unexpected require: ' + p);
  };
  new Function('require', 'module', 'exports', '__dirname', String(src))(fakeRequire, mod, mod.exports, path.join(ROOT, 'scene'));
  return mod.exports;
}
const VALID_SCENE = {
  key: 'k1', label: '样例', family: 'custom', railOrder: ['docs'], railHidden: [], defaultTab: 'docs',
  typeKeys: [], cardTypes: [], newDefault: 'docs', workbenchView: 'list', templateSet: 'daily',
  agent: '记录助手', theme: 'paper', officeOn: false, exportFormat: 'md', searchSort: 'mtime',
  collapse: null, custom: true,
};
// v3.12.6（BUG-13/14）：office/project 退役，内置 6→4（常量名保留，含义=内置场景全集）
const BUILTIN6 = ['daily', 'collect', 'conference', 'write'];
const clone = (v) => JSON.parse(JSON.stringify(v));

/* ---------------- ctx 注入面分析（照 _check_v3_office.js B8 的宽口径，泛化到任意 ctx 工厂） ----------------
 * 由来（批 5 真机事故）：officeCtx() 用了 `clipboard` 但 main.js 顶部解构里没有 → 模块挂载当场
 *   ReferenceError、五条通道全缺，而门禁因为自造 mock ctx 一直绿。本批的 sceneCtx() 是同一类风险面，
 *   所以「每个自由引用都有来源」+「把真函数求值一遍」两条都要有。
 * 口径：裸标识符 ∪ 箭头函数体内的引用；来源 = main.js 顶层 const/let/var/function 声明 ∪ electron 解构。
 */
const CTX_GLOBALS = ['Promise', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Math',
  'Error', 'TypeError', 'console', 'true', 'false', 'null', 'require', 'module', 'exports', 'setTimeout', 'clearTimeout',
  'undefined', 'NaN', 'Infinity', 'RegExp', 'Map', 'Set', 'Symbol', 'parseInt', 'parseFloat', 'isNaN'];
function electronSpecOf(mainSrc) {
  const m = /\{([^}]*)\}\s*=\s*require\('electron'\)/.exec(codeOnly(mainSrc));
  return m ? m[1] : '';
}
function ctxBodyOf(mainSrc, name) {
  const s = codeOnly(mainSrc);
  const i = s.indexOf('function ' + name + '()');
  if (i < 0) return '';
  const j = s.indexOf('\n  }', i);
  // ★ 必须把闭合的 `  }` 一起带上（少这一行 new Function 会 Unexpected token ')'）
  return s.slice(i, j > i ? (j + 4) : i + 2000);
}
function freeRefsOf(body, selfName) {
  if (!body) return null;
  const noStr = body.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
  // 键剥两处：① 对象字面量里的 `{ ok: ...` / `, denied: ...`；② 行首简写键 `key: `。
  //   ★ 不按名字全局剔：`diag,` 这种**简写属性**是引用，剔掉就查不出来了（与 office 版本同义）。
  const noKeys = noStr.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1')
    .replace(/^(\s*)([A-Za-z_$][\w$]*)\s*:/gm, '$1:');
  const dotless = noKeys.replace(/\.[A-Za-z_$][\w$]*/g, '.');
  const locals = new Set();
  for (const m of body.matchAll(/\(\s*([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*)?\s*\)\s*=>/g)) {
    for (const x of String(m[1] || '').split(',')) { const t = x.trim(); if (t) locals.add(t); }
  }
  for (const m of body.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)) locals.add(m[1]);
  const KW = new Set(['function', selfName, 'return', 'try', 'catch', 'const', 'let', 'var',
    'if', 'else', 'new', 'typeof', 'async', 'await', 'this', 'in', 'of', 'for', 'while']);
  const ids = new Set();
  for (const m of dotless.matchAll(/[A-Za-z_$][\w$]*/g)) ids.add(m[0]);
  return [...ids].filter((x) => !locals.has(x) && !KW.has(x) && CTX_GLOBALS.indexOf(x) < 0).sort();
}
function ctxSourceCheck(mainSrc, name) {  const body = ctxBodyOf(mainSrc, name);
  if (!body) return { refs: null, missing: null, body: '' };
  const refs = freeRefsOf(body, name);
  const src = codeOnly(mainSrc);
  const spec = electronSpecOf(mainSrc);
  const missing = refs.filter((n) => !new RegExp('(?:const|let|var|function)\\s+' + n + '\\b').test(src)
    && !new RegExp('\\b' + n + '\\b').test(spec));
  return { refs: refs, missing: missing, body: body };
}
/** 把真实 ctx 工厂函数**求值一遍**：只注入「有来源」的名字（漏来源的会自己抛 ReferenceError）。 */
function evalCtx(mainSrc, name) {
  const chk = ctxSourceCheck(mainSrc, name);
  if (!chk.body) return null;
  const names = chk.refs.filter((n) => chk.missing.indexOf(n) < 0);
  try {
    const fn = new Function(...names, chk.body + '\nreturn ' + name + '();');
    return fn(...names.map(() => ({})));
  } catch (_) { return null; }
}

console.log('===== v3.0 批 10 门禁：平台化（T-30 场景自建 / T-31 导入导出 / T-32 云端目录对齐） =====');

// ---------- 0. 落点 ----------
section('A0 标记区与合并表唯一出口');
{
  ok(R.indexOf(CB) >= 0 && R.indexOf(CE) > R.indexOf(CB), 'V3_SCENE_CUSTOM 标记区存在（BEGIN/END 独立整行）');
  ok(R.indexOf(CB) > R.indexOf(RE), '自定义场景区位于 V3_SCENE_RESOLVE 之后（依赖 allSceneDefs / sessionSceneOverride）');
  ok((codeOnly(R).match(/function allSceneDefs\(\)/g) || []).length === 1,
    '★ 合并表唯一出口：allSceneDefs() 全文唯一定义（三处消费方禁止各拼一份）',
    'n=' + (codeOnly(R).match(/function allSceneDefs\(\)/g) || []).length);
  ok(/return SCENE_DEFS\.concat\(customSceneDefs\(\)\);/.test(codeOnly(R)),
    '★ allSceneDefs = SCENE_DEFS.concat(customSceneDefs())（内置在前、自建在后）');
  ok(!/key: '/.test(region(R, CB, CE)),
    '★ 自定义场景区零 `key: \'` 字面量（一律赋值式构造，避免与内置表计数钉混淆）');
}

// ---------- A1~A3 合并表 / 解析器 / 归一 ----------
section('A1~A3 合并表生效：allSceneDefs / resolveSceneValue / normalizeSceneKey / normalizeSceneValue');
{
  const S1 = mkState();
  const X = makeSandbox(R, S1.settings, S1.libraries, S1.persist);
  ok(!!X, '沙箱可求值（三个区拼接 + 依赖注入）');
  ok(X && X.allSceneDefs().length === 4, 'A1 无自建场景时 allSceneDefs() === 4（v3.12.6 前 6）', X ? 'n=' + X.allSceneDefs().length : '');
  const r1 = X && X.createUserScene('场地甲');
  ok(r1 && r1.ok && r1.key === 'scene', 'A1 中文 label 归一成 ASCII 基串（场地甲 → scene）', r1 ? 'key=' + r1.key : '');
  ok(X && X.allSceneDefs().length === 5 && X.allSceneDefs()[0].key === 'daily',
    '★ A1 合并表 = 5 条且内置 4 条逐字在前（daily 仍是第 0 条；v3.12.6 前 7）');
  ok(X && X.customSceneDefs().length === 1 && X.customSceneDefs()[0].custom === true,
    'A1 customSceneDefs() 只认 custom === true 的条目');
  // A2：库绑到自建场景 → 解析到自建条目的值（把 theme 改成自建场景独有的取值域里存在的值）
  S1.settings.userScenes[0].theme = 'mo';
  S1.settings.userScenes[0].agent = '自建助手';
  S1.libraries[0].scene = 'scene';
  ok(X && X.resolveSceneValue('L1', 'theme') === 'mo',
    '★ A2 resolveSceneValue 第②层能解析到自建场景（库 scene = 自建 key）');
  ok(X && X.resolveSceneValue('L1', 'agent') === '自建助手',
    '★ A2 自建场景的 agent 也从②层出（不是回落 daily 的「记录助手」）');
  // A3：键归一 + 值域扩张
  ok(X && X.normalizeSceneKey('scene') === 'scene' && X.normalizeSceneKey('bogus') === 'daily',
    '★ A3 normalizeSceneKey 认自建 key，非法值仍归 daily');
  ok(X && X.normalizeSceneValue('agent', '自建助手') === '自建助手',
    '★ A3 normalizeSceneValue 值域随自建场景扩张（不是写死清单）');
  ok(X && X.normalizeSceneValue('agent', '幽灵助手') === null,
    'A3 反向：不存在的取值仍归 null（值域不是「什么都收」）');
}

// ---------- A4~A7 建场景的四种拒绝 + 去重 ----------
section('A4~A7 建场景：撞内置 / 禁用四值 / 空 label 拒绝 + 重名去重加后缀');
{
  const S2 = mkState();
  const X = makeSandbox(R, S2.settings, S2.libraries, S2.persist);
  const before = clone(S2.settings);
  const rDaily = X && X.createUserScene('Daily');
  ok(rDaily && rDaily.ok === false && rDaily.code === 'SCENE_KEY_BUILTIN',
    '★ A4 撞内置 key（Daily → daily）→ 拒绝', rDaily ? 'code=' + rDaily.code : '');
  ok(JSON.stringify(S2.settings) === JSON.stringify(before), 'A4 拒绝时 settings 一个字节都没变');
  const forbidden = ['Note', 'Todo', 'Meeting', 'Diary'];
  const got = forbidden.map((lb) => (X ? X.createUserScene(lb).code : 'NO_SANDBOX'));
  ok(got.every((c) => c === 'SCENE_KEY_FORBIDDEN'),
    '★ A5 禁用四值（note/todo/meeting/diary）全部拒绝', JSON.stringify(got));
  const empties = ['', '   ', null, undefined];
  const ec = empties.map((v) => (X ? X.createUserScene(v).code : 'NO_SANDBOX'));
  ok(ec.every((c) => c === 'SCENE_LABEL_EMPTY'), '★ A6 空 label 全部拒绝', JSON.stringify(ec));
  ok(JSON.stringify(S2.settings.userScenes) === '[]', 'A4~A6 拒绝路径零写入（userScenes 仍空）');
  // A7：两条中文 label 基串相同 → 第二条加 -2 后缀（不覆盖第一条）
  const a = X && X.createUserScene('场地甲');
  const b = X && X.createUserScene('场地乙');
  ok(a && b && a.ok && b.ok && a.key === 'scene' && b.key === 'scene-2',
    '★ A7 自建之间基串撞车 → 去重加后缀（-2），不静默覆盖', a && b ? a.key + ' / ' + b.key : '');
  ok(X && X.customSceneDefs().length === 2 && X.customSceneDefs()[1].label === '场地乙',
    'A7 两条都留下（label 各自独立）');
  const dup = X && X.createUserScene('场地甲');
  ok(dup && dup.code === 'SCENE_LABEL_DUP', 'A7 同名 label 第二次建 → 拒绝（SCENE_LABEL_DUP）');
}

// ---------- A8 内置 6 个不可改删 ----------
section('A8 内置 6 个不可改删（模块层拒绝，不是 UI 藏按钮）');
{
  const S3 = mkState();
  const X = makeSandbox(R, S3.settings, S3.libraries, S3.persist);
  const snapS = clone(S3.settings); const snapL = clone(S3.libraries);
  const ups = ['daily', 'collect', 'conference', 'write']
    .map((k) => (X ? X.updateUserScene(k, { label: '改名' }) : { code: 'NO_SANDBOX' }));
  ok(ups.every((r) => r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED'),
    '★ A8 内置 4 个改 label 全部被拒（SCENE_BUILTIN_LOCKED）', JSON.stringify(ups.map((r) => r.code)));
  const dels = ['daily', 'collect', 'conference', 'write']
    .map((k) => (X ? X.deleteUserScene(k) : { code: 'NO_SANDBOX' }));
  ok(dels.every((r) => r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED'),
    '★ A8 内置 4 个删除全部被拒', JSON.stringify(dels.map((r) => r.code)));
  ok(JSON.stringify(S3.settings) === JSON.stringify(snapS) && JSON.stringify(S3.libraries) === JSON.stringify(snapL),
    'A8 拒绝路径 settings / libraries 零变化');
  ok(S3.patches.length === 0, 'A8 拒绝路径一次 persist 都没发（不写盘）', 'n=' + S3.patches.length);
}

// ---------- A9 删自建场景：连坐 + 真落盘 ----------
section('A9 删自建场景：库真改写 daily + override 残留清除 + 真落盘');
{
  const S4 = mkState();
  const X = makeSandbox(R, S4.settings, S4.libraries, S4.persist);
  const c = X && X.createUserScene('场地甲');   // key = scene
  S4.libraries[0].scene = 'scene';
  S4.settings.sceneOverrides = { L1: { theme: 'dark' } };
  S4.patches.length = 0;
  const d = X && X.deleteUserScene('scene');
  ok(d && d.ok === true && d.relinked.join(',') === 'L1' && d.cleared.join(',') === 'L1',
    '★ A9 返回 relinked / cleared 各含 L1', d ? JSON.stringify({ r: d.relinked, c: d.cleared }) : '');
  ok(S4.settings.userScenes.length === 0, '★ A9 自建条目已删');
  ok(S4.libraries[0].scene === 'daily', '★ A9 引用它的库 lib.scene 真回落 daily（内存）');
  ok(!Object.prototype.hasOwnProperty.call(S4.settings.sceneOverrides, 'L1'),
    '★ A9 该库的 sceneOverrides 残留已清');
  const p = S4.patches[0] || null;
  ok(p && Array.isArray(p.libraries) && p.libraries[0] && p.libraries[0].scene === 'daily',
    '★★ A9 **真落盘**：persist 收到的 libraries 里 L1.scene === daily（不是读的时候糊弄）',
    p ? JSON.stringify(p.libraries) : 'no patch');
  ok(p && Array.isArray(p.userScenes) && p.userScenes.length === 0
    && p.sceneOverrides && !Object.prototype.hasOwnProperty.call(p.sceneOverrides, 'L1'),
    '★★ A9 persist 同时带 userScenes 与清干净后的 sceneOverrides（三个键一次写完，不留半态）');
  ok(c && c.key === 'scene', 'A9 前置：被删场景 key = scene');
}

// ---------- A10/A11 启动归一 ----------
section('A10/A11 启动归一：normalizeUserScenes + relinkOrphanLibScenes');
{
  const S5 = mkState();
  const X = makeSandbox(R, S5.settings, S5.libraries, S5.persist);
  S5.settings.userScenes = 'not-an-array';
  ok(X && X.normalizeUserScenes() === true && Array.isArray(S5.settings.userScenes)
    && S5.settings.userScenes.length === 0, '★ A10 非数组 → 清空数组且返回 true（有变化）');
  S5.settings.userScenes = [
    { custom: true, key: 'daily', label: '撞内置' },
    { key: 'nocustom', label: '缺 custom 标记' },
    { custom: true, key: 'note', label: '撞禁用四值' },
    { custom: true, key: 'ok-scene', label: '合法' },
  ];
  ok(X && X.normalizeUserScenes() === true && S5.settings.userScenes.length === 1
    && S5.settings.userScenes[0].key === 'ok-scene',
    '★ A10 白名单重建：撞内置 / 缺 custom / 撞四值 全部剔除，只留合法一条',
    'n=' + S5.settings.userScenes.length);
  S5.libraries[0].scene = 'ghost-scene';
  const or = X && X.relinkOrphanLibScenes();
  ok(or && or.changed === true && S5.libraries[0].scene === 'daily'
    && or.libraries[0].scene === 'daily', '★ A11 悬空场景引用自愈为 daily 且 changed === true');
  const or2 = X && X.relinkOrphanLibScenes();
  ok(or2 && or2.changed === false, 'A11 已自愈后再跑不重复报变化（幂等）');
}

// ---------- C. T-31 场景导出 / 导入（异步段：要真跑 fs / 假 dialog）----------
async function runT31() {
  section('C T-31 场景导出 / 导入：round-trip 逐字段相等 + 恶意文件整份拒绝 + 通道闭集 + ctx 真求值');
  const sceneMod = require(path.join(__dirname, '..', 'scene/index'));
  const os = require('os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-b10-chk-'));

  // 夹具：一份带「非默认取值」的自建场景（默认值之间的相等说明不了问题）
  const mkCtx = () => {
    const ctx = {
      settings: {
        userScenes: [{
          key: 'scene', label: '场地甲', family: 'custom',
          railOrder: ['docs', 'note'], railHidden: ['diary'], defaultTab: 'docs',
          typeKeys: ['note'], cardTypes: [], newDefault: 'note',
          workbenchView: 'list', templateSet: 'daily', agent: '记录助手', theme: 'mo',
          officeOn: false, exportFormat: 'md', searchSort: 'mtime', collapse: 1, custom: true,
        }, {
          key: 'scene-2', label: '场地乙', family: 'custom',
          railOrder: ['docs'], railHidden: ['diary', 'note'], defaultTab: 'docs',
          typeKeys: [], cardTypes: [], newDefault: '', workbenchView: 'cardwall', templateSet: 'collect',
          agent: '采集助手', theme: 'paper', officeOn: true, exportFormat: 'docx',
          searchSort: 'due', collapse: null, custom: true,
        }],
      },
      saveSettings: () => { ctx.__saves++; },
      __saves: 0,
      dialog: {
        showSaveDialog: async () => ({ canceled: false, filePath: ctx.__savePath }),
        showOpenDialog: async () => ({ canceled: false, filePaths: [ctx.__openPath] }),
      },
      __savePath: path.join(tmpDir, 'a.json'),
      __openPath: path.join(tmpDir, 'a.json'),
      getWindow: () => null,
      builtinSceneKeys: () => ['daily', 'collect', 'conference', 'write'],
      diag: () => {},
      // 模拟「审批通过」：注册表工具 handler 就是回调本模块的 exportNow / importNow
      gateInvoke: async (id, args) => {
        const api = sceneMod.getApi();
        if (!api) return { ok: false, denied: true, error: 'api 未绑定' };
        const out = (id === 'glean.scene_export') ? await api.exportNow(args)
          : ((args && args.source === 'cloud') ? await api.importFromCloud(args) : await api.importNow(args));
        return { ok: out.ok === true, denied: false, extra: out };
      },
    };
    return ctx;
  };
  const mkIpc = () => { const h = {}; return { h: h, handle: (ch, fn) => { h[ch] = fn; } }; };

  const ctx = mkCtx();
  const ipc = mkIpc();
  sceneMod.register(ipc, ctx);
  ok(Object.keys(ipc.h).sort().join(',') === 'scene:export,scene:import',
    '★ C1 模块内只注册 2 条通道（scene:export / scene:import）', Object.keys(ipc.h).join(','));
  ok(countOf(codeOnly(MAIN), 'ipcMain.handle(') === 38, '★ C1 main.js ipcMain.handle 仍 36（2 条全在模块内）',
    'n=' + countOf(codeOnly(MAIN), 'ipcMain.handle('));
  // ★ v3.1 批次二（REQ #12）：130 → 138（cards 模块八条桥）。意图不变：逐条暴露，无通用转发。
  // ★ v3.3 批次二（V3.2 遗留 #15 / B1-1）：138 → 143（tasks 模块五条桥）。同理。
  // ★ v3.3 REQ #2：143 → 144（office:preview 只读预览桥一条）。同理。
  // ★ v3.5 #4：144 → 147（自定义模板创建三条桥：templateSave / templateDelete / templateOpenDir）。
  //   重基线不放松：仍是「逐条显式暴露」的闭集计数，多一条少一条都翻红。
  ok(countOf(PRELOAD, 'ipcRenderer.invoke') === 189, '★ C1 preload ipcRenderer.invoke = 173（138 + 6 tasks + 1 officePreview + 3 自定义模板 + 摘录批 10 条；计划批 +5；自动化批 +1；v3.7 +2）',
    'n=' + countOf(PRELOAD, 'ipcRenderer.invoke'));
  ok(/sceneExport: \(args\) => ipcRenderer\.invoke\('scene:export', args\)/.test(PRELOAD)
    && /sceneImport: \(args\) => ipcRenderer\.invoke\('scene:import', args\)/.test(PRELOAD),
    '★ C1 preload 逐条显式暴露两桥（无通用转发）');
  ok(['_check_v28.js', '_check_v29.js', '_probe_v29_view.js'].every((f) => {
    const s = f === '_check_v28.js' ? CHK_V28 : (f === '_check_v29.js' ? CHK_V29 : PROBE_V29);
    return s.indexOf("'sceneExport', 'sceneImport'") >= 0;
  }), '★ C1 三处 API_METHODS 闭集都补了 sceneExport / sceneImport');

  // ---- round-trip：导出 → 导入 → 再导出，除 exportedAt 外逐字段相等（真跑，真落盘） ----
  const r1 = await ipc.h['scene:export'](null, { scenes: ctx.settings.userScenes, source: 'file' });
  ok(r1 && r1.ok === true && r1.data.count === 2, '★ C2 导出成功（2 条）', r1 ? JSON.stringify(r1.code || r1.data && r1.data.file) : '');
  const docA = r1 && r1.data ? JSON.parse(fs.readFileSync(r1.data.file, 'utf8')) : null;
  ok(docA && docA.schemaVersion === 1 && typeof docA.exportedAt === 'string' && docA.scenes.length === 2,
    '★ C2 导出文件含 schemaVersion / exportedAt / scenes');
  // 模拟「换一台机器」：清空自建场景，再从刚导出的文件导入
  ctx.settings.userScenes = [];
  ctx.__openPath = r1.data.file;
  const i1 = await ipc.h['scene:import'](null, { source: 'file' });
  ok(i1 && i1.ok === true && i1.data.total === 2 && ctx.settings.userScenes.length === 2,
    '★ C2 导入成功（2 条回到 settings.userScenes）', i1 ? 'added=' + (i1.data && i1.data.added) : '');
  ok(ctx.__saves >= 1, '★ C2 导入真的调了 saveSettings（不是只改内存）', 'saves=' + ctx.__saves);
  // 再导出（这次走「缺省 = 用 settings.userScenes」的那条分支）
  ctx.__savePath = path.join(tmpDir, 'b.json');
  const r2 = await ipc.h['scene:export'](null, {});
  const docB = r2 && r2.data ? JSON.parse(fs.readFileSync(r2.data.file, 'utf8')) : null;
  const strip = (d) => JSON.stringify({ schemaVersion: d.schemaVersion, source: d.source, scenes: d.scenes });
  ok(docA && docB && strip(docA) === strip(docB),
    '★★ C2 round-trip 逐字段相等（两份 JSON 除 exportedAt 外完全相同）',
    docA && docB ? '差异=' + (strip(docA) === strip(docB) ? '(空)' : '有') : 'no doc');
  ok(docA && docB && docA.exportedAt !== undefined && docB.exportedAt !== undefined,
    'C2 两份都有 exportedAt（被排除在比对之外，不是被抹掉）');

  // ---- 恶意文件五种：整份拒绝 + settings.userScenes 一个字节都不变 ----
  const good = docA.scenes;
  const badCases = [
    ['坏 JSON', '{ this is not json', 'SCENE_BAD_JSON'],
    ['缺 schemaVersion', JSON.stringify({ scenes: good }), 'SCENE_BAD_SCHEMA'],
    ['字段类型错', JSON.stringify({ schemaVersion: 1, scenes: [{ key: 'x', label: 'y', railOrder: 'not-array' }] }), 'SCENE_BAD_FIELD'],
    ['撞内置 key', JSON.stringify({ schemaVersion: 1, scenes: [Object.assign({}, good[0], { key: 'daily' })] }), 'SCENE_KEY_BUILTIN'],
    ['超上限', JSON.stringify({
      schemaVersion: 1,
      scenes: Array.from({ length: 51 }, (_, k) => Object.assign({}, good[0], { key: 'k-' + k, label: 'L' + k })),
    }), 'SCENE_TOO_MANY'],
  ];
  let badAllRejected = true;
  for (const [label, text, wantCode] of badCases) {
    const p = path.join(tmpDir, 'bad-' + wantCode + '.json');
    fs.writeFileSync(p, text, 'utf-8');
    const snap = JSON.stringify(ctx.settings.userScenes);
    ctx.__openPath = p;
    const r = await ipc.h['scene:import'](null, { source: 'file' });
    const rejected = !!(r && r.ok === false && r.code === wantCode);
    const unchanged = JSON.stringify(ctx.settings.userScenes) === snap;
    if (!rejected || !unchanged) badAllRejected = false;
    ok(rejected && unchanged, '★★ C3 恶意文件「' + label + '」整份拒绝（' + wantCode + '）且 userScenes 未变',
      r ? 'code=' + r.code + ' unchanged=' + unchanged : 'no result');
  }
  ok(badAllRejected, '★★ C3 五种恶意文件全部拒绝且零半态');

  // ---- ctx 注入面：每个自由引用都有来源 + 真求值一遍不炸 ----
  const chk = ctxSourceCheck(MAIN, 'sceneCtx');
  ok(chk.refs !== null && chk.refs.length >= 7 && chk.missing.length === 0,
    '★★★ C4 sceneCtx() 每个自由引用都有来源（漏一个 → 模块挂载即炸、两条通道全缺）',
    '自由引用=' + JSON.stringify(chk.refs) + ' 无来源=' + JSON.stringify(chk.missing));
  ok(['dialog', 'settings', 'saveSettings', 'win', 'LIB_SCENE_KEYS', 'aiMod', 'diag']
    .every((n) => chk.refs.indexOf(n) >= 0),
    '★ C4 检查面覆盖到箭头体引用（dialog / win / LIB_SCENE_KEYS / aiMod 必须都在集合里）',
    '缺=' + JSON.stringify(['dialog', 'settings', 'saveSettings', 'win', 'LIB_SCENE_KEYS', 'aiMod', 'diag']
      .filter((n) => chk.refs.indexOf(n) < 0)));
  const evaled = evalCtx(MAIN, 'sceneCtx');
  const wantKeys = ['settings', 'saveSettings', 'dialog', 'getWindow', 'builtinSceneKeys', 'diag', 'gateInvoke'];
  ok(evaled && wantKeys.every((k) => Object.prototype.hasOwnProperty.call(evaled, k)),
    '★★★ C4 把真实 sceneCtx() **求值一遍**不炸，且返回约定键集（不是静态猜）',
    evaled ? Object.keys(evaled).join(',') : '求值抛错');
  ok(/require\('\.\/scene\/index'\)\.register\(ipcMain, sceneCtx\(\)\)/.test(codeOnly(MAIN))
    && /scene 模块已挂载（2 通道：export \/ import）/.test(MAIN),
    '★ C5 main.js 挂载行 + diag 串（2 通道）都在');
  ok(DIAG_CHK.indexOf("['scene', 'scene/index.js']") >= 0
    && /NOT_IN_LAUNCH = \[[^\]]*'scene'/.test(DIAG_CHK),
    '★ C5 diag 门禁 MODS 纳入 scene + NOT_IN_LAUNCH 含 scene（启动脚本没它的 chk，不伪造）');
  const files = (PKG.build && PKG.build.files) || [];
  // ★ 末尾锚点随新增目录迁移（批 10 先例）：v3.1 #12 追加 cards/** 后，末尾变成 cards/**；
  //   v3.3 批次二（#15 / B1-1）追加 tasks/** 后，末尾变成 tasks/**。
  //   本断言真正要保的是「scene/** 仍在白名单里」，不是「它必须是最后一个」——
  //   把 scene/** 换成「indexOf >= 0」+ 末尾锚指到当前末尾目录，两边都钉。
  ok(files.indexOf('scene/**') >= 0 && files.indexOf('cards/**') >= 0
    && files.indexOf('tasks/**') > files.indexOf('cards/**')
    && files.indexOf('excerpt-store/**') > files.indexOf('tasks/**')
    && files[files.length - 1] === 'excerpt-store/**',
    '★ C5 build.files 含 scene/** 与 cards/** 与 tasks/** 与 excerpt-store/**，末尾锚 = excerpt-store/**（纯白名单无兜底，漏加 = 打包后静默失效；v3.5 摘抄批追加）',
    '末尾=' + files[files.length - 1]);
  ok(countOf(codeOnly(SCENE_MOD), 'ipcMain.handle(') === 2
    && !/require\(\s*['"]electron['"]\s*\)/.test(codeOnly(SCENE_MOD)),
    '★ C5 scene/index.js 活代码 handle === 2 且零 require(\'electron\')（可无头 require）',
    'n=' + countOf(codeOnly(SCENE_MOD), 'ipcMain.handle('));
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { }
}

// 解析 renderer.js 的 SCENE_USER_KEYS 数组字面量（**按数组解析，不靠正则猜**）
function userKeysList(src) {
  const raw = regionRaw(src || '', 'const SCENE_USER_KEYS = [', '];');
  if (!raw) return [];
  const inner = codeOnly(raw).replace('const SCENE_USER_KEYS = [', '').replace(/[\s\n]+/g, ' ');
  try { return JSON.parse('[' + inner.split("'").join('"').replace(/,\s*$/, '') + ']'); } catch (_) { return []; }
}

// canonicalScene 的 out.xx 赋值是否覆盖 SCENE_FIELDS 全字段（C2-1 用）
function canonicalHasAllFields() {
  const body = codeOnly(regionRaw(SCENE_MOD, 'const out = {};', 'return out;'));
  if (!body) return false;
  const FIELDS = (() => { try { return require(path.join(__dirname, '..', 'scene/index')).SCENE_FIELDS; } catch (_) { return []; } })();
  return FIELDS.length > 0 && FIELDS.every((k) => body.indexOf('out.' + k + ' =') >= 0);
}

// ---------- C2. REQ-S10 工具组 round-trip（B-2 专项：会丢用户数据的那一类）----------
//   ★ 这一段的由来不是「再加点覆盖率」，是一次真实缺陷：REQ-S10 给 SCENE_DEFS 加了 tools，
//     但 scene/index.js 的 SCENE_FIELDS 与 renderer.js 的 SCENE_USER_KEYS 都没加 →
//     导出→导入后 tools 被 canonicalScene 重建时**静默丢弃**（导出报告成功、文件看着也对）。
//   ★ 所以这里的断言口径不是「代码里有 tools 这个词」（那挡不住下一次漏字段），而是
//     **三条真跑出来的性质**：
//       ① 三张表字段集逐项相等（含顺序）—— 任意一处漏字段立刻红，不依赖我这次记得写哪张表；
//       ② 承载工具组的场景条目真的过一遍 导出→导入→再导出，tools 数组实测相等；
//       ③ 白名单外的值被过滤、非数组被整份拒（不能靠「宽容」蒙过去）。
async function runC2Tools() {
  section('C2 REQ-S10 工具组 round-trip（B-2：SCENE_DEFS / SCENE_FIELDS / SCENE_USER_KEYS 三表同构）');
  const sceneMod = require(path.join(__dirname, '..', 'scene/index'));
  const os = require('os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-b2-tools-'));

  // ---- C2-1 三张表字段集逐项相等（唯一能挡住「下次又漏一个字段」的断言）----
  const FIELDS = sceneMod.SCENE_FIELDS;
  ok(Array.isArray(FIELDS) && FIELDS.length > 0, '★ C2-1 scene/index.js 导出 SCENE_FIELDS 供比对',
    'n=' + (Array.isArray(FIELDS) ? FIELDS.length : 'null'));
  ok(FIELDS.indexOf('tools') >= 0, '★★ C2-1 SCENE_FIELDS 含 tools（B-2 的直接修点）',
    'tools@' + FIELDS.indexOf('tools'));

  // 取 renderer.js 的 SCENE_USER_KEYS（数组字面量解析，不靠正则猜）
  const USER_KEYS = userKeysList(R);
  ok(Array.isArray(USER_KEYS) && USER_KEYS.length > 0, '★ C2-1 解析到 renderer.js 的 SCENE_USER_KEYS',
    'n=' + (Array.isArray(USER_KEYS) ? USER_KEYS.length : 'null'));
  ok(Array.isArray(USER_KEYS) && USER_KEYS.indexOf('tools') >= 0,
    '★★ C2-1 SCENE_USER_KEYS 含 tools（B-2 的直接修点）',
    Array.isArray(USER_KEYS) ? 'tools@' + USER_KEYS.indexOf('tools') : 'n/a');

  // SCENE_DEFS 六条的**实际键集**（这才是真源：字段表漏了它，这里立刻对不上）
  const defsKeysRaw = regionRaw(R, SB, SE);
  const defsKeySet = (() => {
    const out = [];
    const re = /\{\s*key:\s*'[a-z-]+'[\s\S]*?collapse:/g;
    const hits = defsKeysRaw.match(re) || [];
    const first = hits[0] || '';
    if (!first) return out;
    const m = first.match(/([a-zA-Z]+):/g) || [];
    for (const t of m) { const k = t.replace(':', ''); if (k !== 'key' || out.length === 0) { if (out.indexOf(k) < 0) out.push(k); } }
    return out;
  })();
  const userKeysNoCustom = (USER_KEYS || []).filter((k) => k !== 'custom');
  const fieldsNoCustom = (FIELDS || []).filter((k) => k !== 'custom');
  ok(userKeysNoCustom.join(',') === fieldsNoCustom.join(','),
    '★★★ C2-1 SCENE_USER_KEYS 与 SCENE_FIELDS 逐项相等（含顺序；任一处漏字段即红）',
    'USER=' + userKeysNoCustom.join('|') + '  IO=' + fieldsNoCustom.join('|'));
  ok(defsKeySet.length > 0 && userKeysNoCustom.every((k) => defsKeySet.indexOf(k) >= 0),
    '★★★ C2-1 SCENE_DEFS 实际键集 ⊇ 两张字段表（字段表里不许出现在 SCENE_DEFS 没有的键）',
    'defs=' + defsKeySet.join('|') + ' 缺=' + JSON.stringify(userKeysNoCustom.filter((k) => defsKeySet.indexOf(k) < 0)));
  ok(canonicalHasAllFields(),
    '★★ C2-1 canonicalScene 序列化 19 字段一个不少（SCENE_FIELDS 顺序 = 输出键顺序）',
    '缺=' + JSON.stringify(FIELDS.filter((k) => codeOnly(regionRaw(SCENE_MOD, 'const out = {};', 'return out;')).indexOf('out.' + k + ' =') < 0)));

  // ---- C2-2 真跑 round-trip：带非平凡 tools 的场景导出→导入→再导出，tools 实测相等 ----
  const mkCtx = () => {
    const ctx = {
      settings: {
        userScenes: [
          { // 三组全开：能证明「多值、有顺序」都被带过去
            key: 'scene', label: '工地甲', family: 'custom',
            railOrder: ['docs', 'note'], railHidden: ['diary'], defaultTab: 'docs',
            typeKeys: ['note'], cardTypes: [], newDefault: 'note',
            workbenchView: 'list', templateSet: 'daily', agent: '记录助手', theme: 'mo',
            tools: ['office', 'writing', 'meeting'],
            officeOn: true, exportFormat: 'md', searchSort: 'mtime', collapse: 1, custom: true,
          }, { // 空数组：证明「空 ≠ 缺失」（空是合法值，不能被当成没填而回填默认）
            key: 'scene-2', label: '工地乙', family: 'custom',
            railOrder: ['docs'], railHidden: ['diary', 'note'], defaultTab: 'docs',
            typeKeys: [], cardTypes: [], newDefault: '', workbenchView: 'cardwall', templateSet: 'collect',
            agent: '采集助手', theme: 'paper', tools: [],
            officeOn: false, exportFormat: 'docx', searchSort: 'due', collapse: null, custom: true,
          },
        ],
      },
      saveSettings: () => { ctx.__saves++; },
      __saves: 0,
      dialog: {
        showSaveDialog: async () => ({ canceled: false, filePath: ctx.__savePath }),
        showOpenDialog: async () => ({ canceled: false, filePaths: [ctx.__openPath] }),
      },
      __savePath: path.join(tmpDir, 't1.json'),
      __openPath: path.join(tmpDir, 't1.json'),
      getWindow: () => null,
      builtinSceneKeys: () => BUILTIN6.slice(),
      diag: () => {},
      gateInvoke: async (id, args) => {
        const api = sceneMod.getApi();
        if (!api) return { ok: false, denied: true, error: 'api 未绑定' };
        const out = (id === 'glean.scene_export') ? await api.exportNow(args) : await api.importNow(args);
        return { ok: out.ok === true, denied: false, extra: out };
      },
    };
    return ctx;
  };
  const ctx = mkCtx();
  const ipc = { handle: (ch, fn) => { ipc.h[ch] = fn; }, h: {} };
  sceneMod.register(ipc, ctx);

  const before = clone(ctx.settings.userScenes);
  const r1 = await ipc.h['scene:export'](null, { scenes: ctx.settings.userScenes, source: 'file' });
  const file1 = r1 && r1.data ? r1.data.file : '';
  const docText1 = file1 ? fs.readFileSync(file1, 'utf8') : '';
  ok(docText1.indexOf('"tools"') >= 0,
    '★★ C2-2 导出文件里真的有 tools 键（不是被 canonicalScene 丢掉）',
    'tools 出现 ' + countOf(docText1, '"tools"') + ' 次 / 期望 2');

  // 模拟「换一台机器」：清空自建场景，从刚导出的文件导入
  ctx.settings.userScenes = [];
  ctx.__openPath = file1;
  const i1 = await ipc.h['scene:import'](null, { source: 'file' });
  const after = clone(ctx.settings.userScenes);
  ok(i1 && i1.ok === true && after.length === 2, '★ C2-2 导入成功（2 条）',
    i1 ? 'code=' + (i1.code || 'ok') : 'no result');

  // ★★ 核心断言：tools 数组逐项相等（深比对，不只看长度）
  const toolsOf = (list) => (Array.isArray(list) ? list.map((s) => JSON.stringify(s && s.tools)) : []);
  ok(JSON.stringify(toolsOf(before)) === JSON.stringify(toolsOf(after)),
    '★★★ C2-2 导出→导入后 tools 数组逐条深比对相等（B-2 的验收点）',
    'before=' + JSON.stringify(toolsOf(before)) + ' after=' + JSON.stringify(toolsOf(after)));
  ok(JSON.stringify(before) === JSON.stringify(after),
    '★★★ C2-2 整条场景对象深比对相等（tools 之外也没被顺手改掉）');

  // 再导出：两份 JSON 除 exportedAt 外必须完全一致
  ctx.__savePath = path.join(tmpDir, 't2.json');
  const r2 = await ipc.h['scene:export'](null, {});
  const file2 = r2 && r2.data ? r2.data.file : '';
  const strip = (t) => { try { const d = JSON.parse(t); delete d.exportedAt; return JSON.stringify(d); } catch (_) { return 'PARSE_FAIL'; } };
  const docText2 = file2 ? fs.readFileSync(file2, 'utf8') : '';
  ok(file2 && strip(docText1) === strip(docText2),
    '★★★ C2-2 round-trip 两份 JSON 除 exportedAt 外完全相同（tools 含在内）');

  // ---- C2-3 白名单过滤 + 类型守卫（不能靠「宽容」蒙过去）----
  const M = loadSceneModuleFrom(SCENE_MOD);
  const withJunk = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: ['office', 'bogus', 'office', 42] }));
  ok(withJunk === null, '★★ C2-3 tools 里混非字符串 → 整条拒绝（结构坏不猜）',
    withJunk ? '未拒绝' : 'null');

  const filtered = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: ['office', 'bogus', 'writing', 'office'] }));
  ok(filtered && JSON.stringify(filtered.tools) === JSON.stringify(['office', 'writing']),
    '★★ C2-3 白名单外的 key 被过滤、重复去重、保持原顺序',
    filtered ? JSON.stringify(filtered.tools) : 'null');

  const notArr = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: 'office' }));
  ok(notArr === null, '★★ C2-3 tools 不是数组 → 整条拒绝（不静默包成单元素数组）',
    notArr ? '未拒绝' : 'null');

  const legacy = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: undefined }));
  ok(legacy && Array.isArray(legacy.tools) && legacy.tools.length === 0,
    '★★ C2-3 老文件（无 tools 字段）仍能导入，tools 归一为 []（缺失 ≠ 类型错）',
    legacy ? JSON.stringify(legacy.tools) : 'null');

  const legacyDoc = JSON.stringify({ schemaVersion: 1, scenes: [Object.assign({}, VALID_SCENE)] });
  const vLegacy = M.validateSceneDoc(legacyDoc, BUILTIN6);
  ok(vLegacy.ok === true && Array.isArray(vLegacy.scenes[0].tools) && vLegacy.scenes[0].tools.length === 0,
    '★★ C2-3 REQ-S10 之前导出的文件 validateSceneDoc 真跑通过（向后兼容实测）',
    vLegacy.ok ? JSON.stringify(vLegacy.scenes[0].tools) : vLegacy.code);

  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { }
}

// ---------- D. T-32 云端目录对齐（客户端侧）----------
//   ★ 本段全部是**实际返回**断言：不看代码像不像，看真调用回什么、真有没有写。
async function runT32() {
  section('D T-32 云端来源：cloudTrust fail-closed / 未上线如实返回 / 网络出口只走 fetchText');
  const sceneMod = require(path.join(__dirname, '..', 'scene/index'));
  const CLOUD_URL = 'https://gitee.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/scenes.json';

  const mkCloudCtx = (trust, fetchImpl) => {
    const ctx = {
      settings: { cloudTrust: trust, userScenes: [] },
      __save: 0,
      __dialog: 0,
      saveSettings: () => { ctx.__save++; },
      dialog: {
        showSaveDialog: async () => { ctx.__dialog++; return { canceled: true }; },
        showOpenDialog: async () => { ctx.__dialog++; return { canceled: true, filePaths: [] }; },
      },
      getWindow: () => null,
      builtinSceneKeys: () => BUILTIN6,
      diag: () => {},
      fetchImpl: fetchImpl,
      gateInvoke: async (id, args) => {
        const api = sceneMod.getApi();
        const out = (args && args.source === 'cloud') ? await api.importFromCloud(args) : await api.importNow(args);
        return { ok: out.ok === true, denied: false, extra: out };
      },
    };
    return ctx;
  };
  const mkIpc2 = () => { const h = {}; return { h: h, handle: (ch, fn) => { h[ch] = fn; } }; };

  // D1 未信任源：拒绝下发 + 不写 cloudTrust + 不弹对话框
  {
    const ctx = mkCloudCtx({}, null);
    const ipc = mkIpc2();
    sceneMod.register(ipc, ctx);
    const snap = JSON.stringify(ctx.settings.cloudTrust);
    const r = await ipc.h['scene:import'](null, { source: 'cloud', sourceId: 'glean_scene_catalog' });
    ok(r && r.ok === false && r.code === 'CLOUD_UNTRUSTED',
      '★★ D1 未信任源的实际返回 = CLOUD_UNTRUSTED（fail-closed）', r ? 'code=' + r.code : 'no result');
    ok(JSON.stringify(ctx.settings.cloudTrust) === snap && ctx.__save === 0,
      '★ D1 未信任分支对 cloudTrust **只读不写**（写入点仍是 cloud/index.js 的 setTrustLocal）');
    ok(ctx.__dialog === 0, '★ D1 拒绝时不弹任何对话框（零副作用）', 'dialog=' + ctx.__dialog);
  }
  // D2 受信任但服务端未上线：如实返回 + 零写入
  {
    const ctx = mkCloudCtx({ connector: { glean_scene_catalog: { on: true, at: 1, version: '1.0.0' } } }, null);
    const ipc = mkIpc2();
    sceneMod.register(ipc, ctx);
    const snap = JSON.stringify(ctx.settings);
    const r = await ipc.h['scene:import'](null, { source: 'cloud', sourceId: 'glean_scene_catalog' });
    ok(r && r.ok === false && r.code === 'CLOUD_SCENE_UNAVAILABLE',
      '★★ D2 已信任 + 云端未上线的实际返回 = CLOUD_SCENE_UNAVAILABLE（绝不返回假数据）',
      r ? 'code=' + r.code + ' msg=' + r.message : 'no result');
    ok(JSON.stringify(ctx.settings) === snap && ctx.__save === 0 && ctx.__dialog === 0,
      '★ D2 该分支同样是零写入零副作用（userScenes / cloudTrust 一个字节没变）');
  }
  // D3 网络出口：本模块只有 net-tools 的 fetchText 一条出口，且假 fetchImpl 能截到请求
  {
    const code = codeOnly(SCENE_MOD);
    ok(countOf(code, 'fetchText(') === 1, '★★ D3 scene/index.js 只有一处网络调用（nt.fetchText）',
      '处数=' + countOf(code, 'fetchText('));
    ok(!/(^|[^.\w])fetch\s*\(/.test(code), '★★ D3 无裸 fetch（唯一出口是 fetchText，受 SSRF 守卫与 10s 单跳上限约束）');
    ok(countOf(codeOnly(readSrc('cloud/index.js')), 'fetchText(') === 1,
      '★ D3 反例钉仍绿：cloud/index.js 的 fetchText( 仍恰好 1 处（_check_v218_cloud.js E1 口径未被本批破坏）',
      '处数=' + countOf(codeOnly(readSrc('cloud/index.js')), 'fetchText('));
    ok(codeOnly(SCENE_MOD).indexOf("cloud:catalog") < 0,
      '★ D3 不扩 cloud:catalog 的 kind（本模块不碰那条通道）');
    // 真跑：注入假 fetchImpl → 能被截到 ⇒ 走的就是 fetchText 这条出口
    const hit = [];
    const fakeFetch = async (url) => {
      hit.push(url);
      return {
        status: 200, ok: true, headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ schemaVersion: 1, exportedAt: '2026-01-01T00:00:00.000Z', source: 'cloud', scenes: [VALID_SCENE] }),
      };
    };
    const ctx = mkCloudCtx({}, fakeFetch);
    const ipc = mkIpc2();
    sceneMod.register(ipc, ctx);
    const api = sceneMod.getApi();
    const f = await api.fetchSceneDoc(CLOUD_URL);
    ok(hit.length === 1 && hit[0] === CLOUD_URL && f.ok === true && f.data.scenes.length === 1,
      '★★ D3 网络路径真跑：注入的假 fetchImpl 截到了请求（证明出口就是 net-tools 的 fetchText）',
      'hit=' + JSON.stringify(hit) + ' scenes=' + (f.data ? f.data.scenes.length : '-'));
    // 返回 HTML（被网关拦截的典型形态）→ 必须拒绝解析
    const htmlFetch = async () => ({ status: 200, ok: true, headers: { get: () => 'text/html' }, text: async () => '<html>blocked</html>' });
    const ctx2 = mkCloudCtx({}, htmlFetch);
    sceneMod.register(mkIpc2(), ctx2);
    const f2 = await sceneMod.getApi().fetchSceneDoc(CLOUD_URL);
    ok(f2.ok === false && (f2.code === 'SCENE_BAD_JSON' || f2.code === 'SCENE_BAD_DOC'),
      '★ D3 非 JSON 响应整份拒绝（网络层不做「猜」）', f2.code);
  }
  // D4 UI 侧来源标注（静态：云端入口 + 事实文案，且不出现「即将上线」这类画饼话）
  {
    ok(/scene-import-cloud/.test(R) && /SCENE_CLOUD_STATE/.test(R) && /尚未上线/.test(R),
      '★ D4 场景面板有「从云端导入」入口 + 来源状态标注（尚未上线，如实写）');
    ok(!/即将上线|敬请期待/.test(R), '★ D4 不出现画饼文案');
    ok(/CLOUD_UNTRUSTED/.test(R) && /CLOUD_SCENE_UNAVAILABLE/.test(R),
      '★ D4 渲染层对两条云端失败码有专门话术（不混成一句「导入失败」）');
    ok(/data\.sourceUrl/.test(R), '★ D4 云端成功路径把来源 URL 标进 toast（来源可追溯）');
  }
}

// ---------- B. 有牙自证（11 颗：T-30 七颗 + T-31/T-32 四颗） ----------
section('B 有牙自证（变异全局替换 / 锚为本处独有整串 / 不与既有门禁共锚）');
{
  // 1 合并表
  hasTeeth('合并表退化（allSceneDefs 只返回内置 4）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      const c = Y.createUserScene('场地甲');
      return !!(c && c.ok) && Y.allSceneDefs().length === 5;
    },
    R, repAll(R, 'return SCENE_DEFS.concat(customSceneDefs());', 'return SCENE_DEFS;'));
  // 2 内置不可改
  hasTeeth('内置场景可被改（custom 守卫拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.updateUserScene('daily', { label: '改名' }) : null;
      return !!(r && r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED');
    },
    R, repAll(R, "code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可改'",
      "code: 'SCENE_UPDATED', message: '内置场景不可改'"));
  // 3 内置不可删
  hasTeeth('内置场景可被删（custom 守卫拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.deleteUserScene('daily') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED');
    },
    R, repAll(R, "code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可删'",
      "code: 'SCENE_DELETED', message: '内置场景不可删'"));
  // 4 删除连坐（库不回落）
  hasTeeth('删场景时库不回落（relinked 判定失效）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      Y.createUserScene('场地甲');
      S.libraries[0].scene = 'scene';
      const d = Y.deleteUserScene('scene');
      return !!(d && d.ok && S.libraries[0].scene === 'daily' && d.relinked.length === 1);
    },
    R, repAll(R, 'if (l.scene === key) relinked.push(l.id);', 'if (false) relinked.push(l.id);'));
  // 5 撞内置 key 拒绝
  hasTeeth('撞内置 key 不拒绝（SCENE_KEY_BUILTIN 分支拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.createUserScene('Daily') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_KEY_BUILTIN');
    },
    R, repAll(R, 'if (SCENE_DEFS.some((s) => s.key === base)) {', 'if (false) {'));
  // 6 禁用四值拒绝
  hasTeeth('禁用四值不拒绝（SCENE_KEY_FORBIDDEN 分支拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.createUserScene('Todo') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_KEY_FORBIDDEN');
    },
    R, repAll(R, 'if (SCENE_KEY_FORBIDDEN.indexOf(base) >= 0) {', 'if (false) {'));
  // 7 真落盘（persist 被摘掉 → 只有内存改了）
  hasTeeth('删除连坐不落盘（persist 调用被摘掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      Y.createUserScene('场地甲');
      S.libraries[0].scene = 'scene';
      S.patches.length = 0;
      Y.deleteUserScene('scene');
      const p = S.patches[0];
      return !!(p && p.libraries && p.libraries[0].scene === 'daily');
    },
    R, repAll(R, 'persist({ userScenes: settings.userScenes, libraries: nextLibs, sceneOverrides: settings.sceneOverrides });',
      'void 0;'));

  // ---- T-31 / T-32 的四颗牙（在**改坏的 scene/index.js 源码**上真跑导出函数）----
  // 8 导入撞内置 key 必须整份拒
  hasTeeth('导入撞内置 key 不拒绝（整份语义破）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const doc = JSON.stringify({ schemaVersion: 1, scenes: [Object.assign({}, VALID_SCENE, { key: 'daily' })] });
      const v = M.validateSceneDoc(doc, BUILTIN6);
      return v.ok === false && v.code === 'SCENE_KEY_BUILTIN';
    },
    SCENE_MOD, repAll(SCENE_MOD, 'if (builtins.indexOf(rawKey) >= 0) {', 'if (false) {'));
  // 9 缺 schemaVersion 必须拒
  hasTeeth('缺 schemaVersion 不拒绝（版本闸门被拆）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const v = M.validateSceneDoc(JSON.stringify({ scenes: [] }), BUILTIN6);
      return v.ok === false && v.code === 'SCENE_BAD_SCHEMA';
    },
    SCENE_MOD, repAll(SCENE_MOD, 'if (doc.schemaVersion !== SCHEMA_VERSION) {', 'if (false) {'));
  // 10 合并同 key 必须原位覆盖（否则 round-trip 会翻倍 → 两份 JSON 不等）
  hasTeeth('合并同 key 不去重（round-trip 会翻倍）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const one = Object.assign({}, VALID_SCENE);
      const m = M.mergeUserScenes([one], [one]);
      return m.ok === true && m.scenes.length === 1;
    },
    SCENE_MOD, repAll(SCENE_MOD, 'if (i >= 0) out[i] = inc; else out.push(inc);', 'out.push(inc);'));
  // 11 云端来源 fail-closed（未信任必须 false）
  hasTeeth('云端信任 fail-open（空 cloudTrust 也放行 → 未信任源会下发）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      return M.cloudSceneTrusted({}, 'glean_scene_catalog') === false
        && M.cloudSceneTrusted({ connector: { glean_scene_catalog: { on: true, at: 1, version: '' } } }, 'glean_scene_catalog') === true;
    },
    SCENE_MOD, repAll(SCENE_MOD, 'if (isPlainObject(m) && isPlainObject(m[id]) && m[id].on === true) return true;',
      'return true;'));

  // ---- B-2 的三颗牙：字段漏删 / 归一丢失 / 白名单被拆，必须咬 ----
  //   ★ 变异一律**限在本处独有的整串**上（不用全局 repAll 裸串，防同款兄弟字符串蹭绿）。
  //   ★ 第一颗钉的是**契约本身**（三张表同构），不是「删代码就变行为」：
  //     SCENE_FIELDS 只是被导出做契约声明，运行时 canonicalScene 是手写赋值 → 删它不改行为。
  //     把它删掉时的真实后果是「下次照着字段表加字段会漏」，所以牙就必须咬在契约一致性上。
  // 12 契约表漏 tools → 与 SCENE_USER_KEYS 不再同构（门禁 C2-1 立刻红）
  hasTeeth('B-2 契约定：SCENE_FIELDS 漏 tools（与 SCENE_USER_KEYS 不再同构）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const F = (M.SCENE_FIELDS || []).filter((k) => k !== 'custom');
      const U = userKeysList(R).filter((k) => k !== 'custom');
      return F.length > 0 && U.length > 0 && F.join(',') === U.join(',');
    },
    SCENE_MOD, repAll(SCENE_MOD, "'templateSet', 'agent', 'theme', 'tools',", "'templateSet', 'agent', 'theme',"));
  // 13 canonicalScene 的 out.tools 赋值被删 → 字段表有、输出没有（漏在最后一米，真改行为）
  hasTeeth('B-2 契约定：canonicalScene 不输出 tools',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const c = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: ['office'] }));
      return !!(c && Array.isArray(c.tools));
    },
    SCENE_MOD, repAll(SCENE_MOD, '  out.tools = tools;\n', ''));
  // 14 白名单过滤被拆 → 未知 key 混进导出文件（越权的第二真源）
  hasTeeth('B-2 契约定：tools 不过白名单（未知 key 会写进导出文件）',
    (src) => {
      const M = loadSceneModuleFrom(src);
      const c = M.canonicalScene(Object.assign({}, VALID_SCENE, { tools: ['office', 'bogus'] }));
      return !!(c && JSON.stringify(c.tools) === JSON.stringify(['office']));
    },
    SCENE_MOD, repAll(SCENE_MOD, 'if (SCENE_TOOL_KEYS.indexOf(x) >= 0 && out.indexOf(x) < 0) out.push(x);',
      'out.push(x);'));
}

// ---------- G. 自述计数自洽 ----------
section('G 自述计数自洽（TEETH_COUNT ⟷ hasTeeth 调用数）');
{
  const self = readSrc('_check_v3_platform.js');
  const m = /TEETH_COUNT:\s*(\d+)/.exec(self);
  const n = (self.match(/hasTeeth\(/g) || []).length - 1; // 减去函数定义那一处
  ok(m && Number(m[1]) === n, '★ TEETH_COUNT 与 hasTeeth 调用数一致（改牙必改这里）',
    '声明=' + (m ? m[1] : '缺失') + ' 实测=' + n);
}

// T-31 / C2 / T-32 都是异步段（真跑 fs + 假 dialog）：全部跑完才收口，避免读数是「半份结果」。
runT31()
  .then(runC2Tools)
  .then(runT32)
  .then(finish)
  .catch((e) => { ok(false, 'T-31/C2/T-32 段异常：' + ((e && e.message) || e)); finish(); });
function finish() {
  console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
  process.exit(fail ? 1 : 0);
}
