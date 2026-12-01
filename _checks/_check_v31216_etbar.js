'use strict';
/* ============================================================================
 * _check_v31216_etbar.js —— v3.12.16 巡检修复：编辑工作栏的主区让位（#edit-toolbar）
 *
 * 背景（v3.12.14 反馈#4 引入的缺口，本轮巡检修）：
 *   syncEditToolbar() 原判据只有 `!!currentRel && isWritable()`，漏了「正文不可见但档位仍可写」两态：
 *     · view === 'studio'  —— syncStudioMain() 把 #content / #editor 都隐掉、主区交 #studio-body，
 *       而 currentRel 仍在（暂存进 studioStashRel）→ 工作栏悬在创作工作台上方，点 B / H1 走 CM 写口
 *       改的是被隐掉的源码（静默污染，用户回文档才发现多了 ** ** / '# '）；
 *     · mindmapOpen        —— 脑图铺满主区，正文同样不可见（同源）。
 *   修法：判据补 `view !== 'studio' && !mindmapOpen`，并把 syncEditToolbar 挂到 updateOverview()
 *   （setView / openMindmap / closeMindmap / setMode 全过它）与 refresh()（删档 / 切库）两处收口。
 *
 * 覆盖（带牙 = 变异必须翻红）：
 *   A 判据结构（有牙：判据退化成只问 currentRel + isWritable → 必红）
 *   B 收口调用点 updateOverview / refresh（有牙：删掉 updateOverview 那行 → 必红）
 *   C 行为真跑（vm + 最小桩，5 态直判 + 2 处变异自证）—— 静态正则钉不住「判据跑起来对不对」
 *   D 版本号同步（package.json / tauri.conf.json 双处）
 *
 * 纪律：fs 直读（不经 readSrc 计数口径，不动 _check_eol 的 E2 基线）；变异只改内存字符串，不写盘。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const PKG = read('package.json');
const TAURI = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let depth = 0;
  const j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}

// ---------- A 判据结构 ----------
section('A syncEditToolbar 判据（currentRel + 可写 + 主区归属）');
const fnSrc = extractFn(R, 'syncEditToolbar');
ok(fnSrc.length > 200, 'A0 ★ syncEditToolbar 已定义且非空壳', 'len=' + fnSrc.length);
const showPred = (src) =>
  /const show = !!currentRel && isWritable\(\) && view !== 'studio' && !mindmapOpen;/.test(src);
teeth(showPred, R,
  "const show = !!currentRel && isWritable() && view !== 'studio' && !mindmapOpen;",
  'const show = !!currentRel && isWritable();',
  'A1 ★ 判据含 studio 让位与脑图让位（退化成只问 currentRel + isWritable 即红）');
ok(/if \(!editToolbarEl\) return;/.test(fnSrc), 'A2 空节点守卫在位（门禁 VM 里 #edit-toolbar 可能缺）');
ok(/editToolbarEl\.classList\.toggle\('hidden', !show\);/.test(fnSrc), 'A3 显隐落到 .hidden（唯一真源）');

// ---------- B 收口调用点 ----------
section('B 主区归属收口调用点');
const ovPred = (src) =>
  /function updateOverview\(\) \{\s*\n\s*syncDocToolbar\(\); \/\/ v3\.2 REQ #9[^\n]*\n\s*syncEditToolbar\(\); \/\/ v3\.12\.16/.test(src);
teeth(ovPred, R,
  'syncEditToolbar(); // v3.12.16：编辑工作栏同一处收口',
  'syncEditToolbarXX(); // mutated',
  'B1 ★ updateOverview 顶部并列收口（setView / openMindmap / closeMindmap / setMode 全过它）');
ok(/renderTypeOps\(\);\s*\n\s*syncEditToolbar\(\); \/\/ v3\.12\.16：同口径补一次/.test(R),
  'B2 refresh 处收口（删当前文档 / 切库后 currentRel 变空 → 工作栏随文档隐）');
ok(/function updateOverview\(\) \{\s*\n\s*syncDocToolbar\(\);/.test(R),
  'B3 收口位置在 updateOverview 早退之前（todo / 工作台分支都覆盖）');

// ---------- C 行为真跑（vm + 最小桩） ----------
section('C 行为真跑（5 态 + 2 处变异自证）');
/**
 * 跑一次 syncEditToolbar，返回「是否隐藏」。
 * 桩只给函数真正碰到的东西：editToolbarEl.classList.toggle / currentRel / isWritable() / view / mindmapOpen。
 */
function judge(over, src) {
  const el = { _hidden: null };
  el.classList = { toggle(name, on) { el._hidden = !!on; } };
  const ctx = {
    editToolbarEl: el,
    currentRel: 'a.md',
    isWritable: () => true,
    view: 'tree',
    mindmapOpen: false,
  };
  if (over) Object.keys(over).forEach((k) => { ctx[k] = over[k]; });
  vm.createContext(ctx);
  vm.runInContext((src || fnSrc) + '\nthis.__sync = syncEditToolbar;', ctx);
  ctx.__sync();
  return el._hidden;
}
ok(judge() === false, 'C1 文档打开 + 可写 + 普通视图 → 工作栏显示');
ok(judge({ view: 'studio' }) === true, 'C2 ★ view=studio（创作工作台接管主区）→ 工作栏隐藏');
ok(judge({ mindmapOpen: true }) === true, 'C3 ★ 脑图铺满主区 → 工作栏隐藏');
ok(judge({ currentRel: '' }) === true, 'C4 无文档 → 工作栏隐藏');
ok(judge({ isWritable: () => false }) === true, 'C5 预览档 / 二进制只读 → 工作栏隐藏');

// 牙 6：砍掉 studio 分支 → C2 的判据必红
const mutStudio = fnSrc.replace(" && view !== 'studio'", '');
ok(mutStudio !== fnSrc, 'C6 变异锚点命中（studio 让位分支）');
ok(judge({ view: 'studio' }, mutStudio) === false, 'C6 ★ 牙：砍掉 studio 让位 → 工作台视图下工作栏又显示');
// 牙 7：砍掉脑图分支 → C3 的判据必红
const mutMind = fnSrc.replace(' && !mindmapOpen', '');
ok(mutMind !== fnSrc, 'C7 变异锚点命中（脑图让位分支）');
ok(judge({ mindmapOpen: true }, mutMind) === false, 'C7 ★ 牙：砍掉脑图让位 → 脑图态工作栏又显示');
// 牙 8：判据恒真 → C4/C5 至少一条必红
const mutAlways = fnSrc.replace('const show = !!currentRel && isWritable() && view !== \'studio\' && !mindmapOpen;', 'const show = true;');
ok(mutAlways !== fnSrc, 'C8 变异锚点命中（判据恒真）');
ok(judge({ currentRel: '' }, mutAlways) === false, 'C8 ★ 牙：判据恒真 → 无文档也显示（C4 必红）');

// ---------- D 版本号双处同步 ----------
section('D 版本号同步');
const pkgVer = (PKG.match(/"version":\s*"([^"]+)"/) || [])[1] || '';
const tauriVer = (TAURI.match(/"version":\s*"([^"]+)"/) || [])[1] || '';
// v3.13.0 起：版本号钉死改为**下限**断言（3.12.16 是本门禁覆盖的最低版本；升版不再假红）
const verGe = (v, min) => {
  const a = String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
  const b = String(min).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) > (b[i] || 0)) return true; if ((a[i] || 0) < (b[i] || 0)) return false; }
  return true;
};
ok(verGe(pkgVer, '3.12.16'), 'D1 ★ package.json 版本 ≥ 3.12.16（本门禁覆盖下限）', 'n=' + pkgVer);
ok(tauriVer === pkgVer, 'D2 ★ tauri.conf.json 版本与 package.json 一致', 'n=' + tauriVer);

// ---------- E 结果 ----------
section('E 结果');
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (fail) { console.log('\n失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
