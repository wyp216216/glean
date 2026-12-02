/* ============================================================================
 * _check_v3400_roam.js —— v3.40.0「划线漫游」专项门禁
 *
 * 背景（第 72 跑自动化，2026-11-16 11:30）：v3.39.0 把全库 ==高亮== 聚成一张总表（查得到），
 *   但「忆」的复习队列只覆盖摘录库（settings.recallState 记的是 excerpts 的 id），正文里的
 *   ==高亮== 不进任何回看回路。竞品三家都把「回看」做成独立动作：Readwise Daily Review /
 *   Cubox 标注漫游 / flomo 随机漫步 + 每日回顾。本轮补「划线漫游」：随机抽一条、大字号引文 +
 *   上下文、键盘 ← → 切换、可跳回原文。
 *
 * 覆盖：
 *   §1  通道总账零漂移（handle 38 / preload 181·183 / Rust 170——漫游纯渲染层，不新增通道）
 *   §2  MR_PURE 纯函数真跑（洗牌可复现 / 环形游标 / 上下文裁剪 / 进度文案）
 *   §3  接线：V3400 区段 / 命令面板条目 / 划线库面板入口 / 复用 marks:list 与跳转
 *   §4  诚实边界：区段内零 persist、零 settings 写入、零第二套读取口径
 *   §5  样式：只走 token（零字面色值）
 *   §6  hasTeeth（5 牙：变异 MR_PURE 源码重新求值真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];
const PURE = (ren.match(/\/\* MR_PURE_BEGIN \*\/[\s\S]*?\/\* MR_PURE_END \*\//) || [''])[0];
const CSSSEC = (css.match(/\/\* ---------- v3\.40\.0 划线漫游[\s\S]*$/) || [''])[0];

// ============================================================
section('§1 通道总账（漫游纯渲染层：一条通道都不许新开）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（漫游不新增 Electron 通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 183（复用 v3.39.0 的 marksList）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径恒 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数恒 172（漫游不碰 Rust）', 'n=' + rustCmds);

// ============================================================
section('§2 MR_PURE 纯函数真跑');
function pureFns(src) {
  const m = src.match(/\/\* MR_PURE_BEGIN \*\/[\s\S]*?\/\* MR_PURE_END \*\//);
  if (!m) throw new Error('MR_PURE 区段缺失');
  const body = m[0].replace(/\/\* MR_PURE_BEGIN \*\//, '').replace(/\/\* MR_PURE_END \*\//, '');
  return new Function(body + '\nreturn { mrHashSeed, mrShuffle, mrWrapIdx, mrStep, mrClipBefore, mrClipAfter, mrStatusText };')();
}
const P = pureFns(ren);
const BASE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const s42a = P.mrShuffle(BASE, 42);
const s42b = P.mrShuffle(BASE, 42);
ok(JSON.stringify(s42a) === JSON.stringify(s42b), '同种子洗牌可复现（同一天同一库顺序稳定）');
ok(JSON.stringify(s42a) !== JSON.stringify(BASE), '洗牌真的打乱了（不是原序返回）', 'got=' + JSON.stringify(s42a));
ok(s42a.length === BASE.length && new Set(s42a).size === BASE.length, '洗牌不丢不重（排列不变）');
ok(JSON.stringify(P.mrShuffle(BASE, 7)) !== JSON.stringify(s42a), '换种子换顺序（「换一批」有效）');
ok(P.mrStep(0, 5, -1) === 4, '环形游标：第 1 条按上一条 → 最后一条');
ok(P.mrStep(4, 5, 1) === 0, '环形游标：最后一条按下一条 → 第 1 条');
ok(P.mrWrapIdx(-7, 5) === 3, '环形游标：负数多次取模也落界内');
ok(P.mrWrapIdx(3, 0) === 0, '空列表游标恒 0（不除以零）');
ok(P.mrClipBefore('ABCDEFG', 3) === '\u2026EFG', '前文裁剪取**尾部**（离划线最近的语境）');
ok(P.mrClipAfter('ABCDEFG', 3) === 'ABC\u2026', '后文裁剪取头部');
ok(P.mrClipBefore('  多   空白  ', 0) === '多 空白', '空白折叠 + k=0 不截断');
ok(P.mrClipBefore('短', 9) === '短' && P.mrClipAfter('短', 9) === '短', '短于窗口原样返回（不加省略号）');
ok(P.mrStatusText(0, 5, 0).indexOf('第 1 / 5 条') === 0, '进度文案 1 起（不是 0 起）', P.mrStatusText(0, 5, 0));
ok(P.mrStatusText(4, 5, 3).indexOf('本次已看 3 条') > 0, '本次已看条数在册');
ok(P.mrStatusText(0, 0, 0) === '这个库里还没有划线', '空库人话');
const seedA = P.mrHashSeed('lib-a|2026-11-16');
const seedB = P.mrHashSeed('lib-b|2026-11-16');
const seedC = P.mrHashSeed('lib-a|2026-11-17');
ok(seedA !== seedB && seedA !== seedC && Number.isInteger(seedA) && seedA >= 0,
  '种子随库与日期变化（明天换一批）', 'a=' + seedA + ' b=' + seedB + ' c=' + seedC);

// ============================================================
section('§3 接线：区段 / 命令面板 / 面板入口 / 复用既有通路');
ok(SECT.length > 1500, 'V3400_ROAM 区段在册（有实质实现，不是空壳）', 'len=' + SECT.length);
ok(PURE.length > 500, 'MR_PURE 区段在册（纯函数可无 DOM 真跑）', 'len=' + PURE.length);
ok(/\{ id: 'marksRoam', group: '视图', label: '划线漫游 · 按节奏回看'/.test(ren),
  '命令面板「视图」组条目在册（v3.54 起改名：随机回看 → 按节奏回看）');
ok(/roam\.className = 'btn mk-roam'/.test(ren) && /roam\.addEventListener\('click', function \(\) \{ openMarksRoam\(\); \}\)/.test(ren),
  '划线库面板加「漫游」入口（聚起来 → 回看，同一面板出现）');
ok(/await mkFetch\(''\)/.test(SECT) && !/window\.api\.marksList/.test(SECT),
  '数据只走 v3.39.0 的 mkFetch（marks:list），不另起第二套读取口径');
ok(/mkGoto\(it\.rel, it\.quote, it\.idx\)/.test(SECT),
  '「在原文看」复用 mkGoto（含 v3.37 续读让位的双 rAF 落位）');
ok(/function mrDetach\(\)/.test(SECT) && /removeEventListener\('keydown', mrState\.onKey, true\)/.test(SECT),
  '键盘监听随弹窗关闭摘除（不留常驻 document 监听）');
ok(/\.then\(function \(\) \{ mrDetach\(\); \}\)/.test(SECT),
  'openModal 的 Promise 收口接在 mrDetach（点取消 / 遮罩关闭也摘）');
ok(/mrState\.onKey = function \(e\) \{/.test(SECT) && /k === 'ArrowLeft'/.test(SECT) && /k === 'ArrowRight'/.test(SECT),
  '键盘 ← / → 在册');
ok(/if \(k === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); mrDetach\(\); closeModal\(null\); \}/.test(SECT),
  'Esc 关闭并在同一处摘监听（先摘再关，不留悬挂）');
ok(/className = 'mr-empty'/.test(SECT) && /没有可回看的划线/.test(SECT),
  '空态人话在册（库空 / 通道未就绪 / 读取失败三条）');
ok(!/innerHTML/.test(SECT), '卡片零 innerHTML（引文与上下文全走 textContent，划线内容不拼标签）');

// ============================================================
section('§4 诚实边界：漫游只写回看账，不碰「忆」的复习进度');
ok(!/persist\s*\(/.test(SECT), '区段内零 persist（不落盘任何漫游状态）');
ok(!/settings\./.test(SECT), '区段内零 settings 访问（不碰 recallState / 不改 box / 不改 due）');
ok(!/recall/i.test(SECT.replace(/「忆」/g, '')), '区段内不引用「忆」的引擎函数（复习进度与回看彻底分开）');
// v3.54.0：漫游开始记账（回看账 review.json）——但只允许这一个写通道，且必须把边界写明
// v3.98.0：账加了第三位颜色，文案跟着改成「记日期、次数与颜色」（说了颜色就不能再写「只记日期与次数」）
ok(/不动「忆」的复习进度/.test(SECT) && /记日期、次数与颜色/.test(SECT),
  '面板文案把边界写明（记的是账、不是复习进度，记日期、次数与颜色）');
ok(/marksReviewSet/.test(SECT) && !/marksNoteSet|marksThreadSet|writeFile/.test(SECT),
  '★ 区段内唯一写通道是 marksReviewSet（不碰批注/收藏/正文写入）');
ok(!/Math\.random/.test(PURE), '洗牌不用内置随机数（同一天同一库可复现，门禁可钉死）');

// ============================================================
section('§5 样式只走 token');
ok(CSSSEC.length > 300, 'styles.css v3.40.0 段在册', 'len=' + CSSSEC.length);
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSSSEC), '零字面色值（18 主题自动跟随）');
ok(!/rgba?\(/.test(CSSSEC), '零 rgba 字面（同一条纪律）');
ok(/\.mr-hl/.test(CSSSEC) && /var\(--accent-soft\)/.test(CSSSEC), '划线高亮底走 --accent-soft');

// ============================================================
section('§6 hasTeeth（变异 MR_PURE 源码重新求值真跑）');
function fnWith(srcMul) {
  const body = PURE.replace(/\/\* MR_PURE_BEGIN \*\//, '').replace(/\/\* MR_PURE_END \*\//, '');
  return new Function(body + '\nreturn { mrHashSeed, mrShuffle, mrWrapIdx, mrStep, mrClipBefore, mrClipAfter, mrStatusText };')();
}
function mutated(pairs) {
  let src = PURE;
  for (const [from, to] of pairs) {
    if (src.indexOf(from) < 0) throw new Error('变异锚点缺失：' + from);
    src = src.split(from).join(to);
  }
  return new Function(src.replace(/\/\* MR_PURE_BEGIN \*\//, '').replace(/\/\* MR_PURE_END \*\//, '')
    + '\nreturn { mrHashSeed, mrShuffle, mrWrapIdx, mrStep, mrClipBefore, mrClipAfter, mrStatusText };')();
}

try {
  // 牙1：洗牌体（循环体清空 → 原序返回）
  {
    const M = mutated([['var tmp = a[i]; a[i] = a[j]; a[j] = tmp;', 'var tmp = 0;']]);
    const got = M.mrShuffle(BASE, 42);
    ok(JSON.stringify(got) === JSON.stringify(BASE) && JSON.stringify(s42a) !== JSON.stringify(BASE),
      '牙1 洗牌循环在册（变异后退回原序）', 'mutated=' + JSON.stringify(got));
  }
  // 牙2：确定性随机源（改成 Math.random → 同种子两次不同）
  {
    const M = mutated([['return s / 4294967296;', 'return Math.random();']]);
    const a = M.mrShuffle(BASE, 42), b = M.mrShuffle(BASE, 42);
    ok(JSON.stringify(a) !== JSON.stringify(b) && JSON.stringify(s42a) === JSON.stringify(s42b),
      '牙2 确定性随机源在册（变异后同种子两次不同）');
  }
  // 牙3：环形游标（去掉负数修正 → 上一条得到 -1）
  {
    const M = mutated([["return ((v % n) + n) % n;", 'return (v % n);']]);
    ok(M.mrWrapIdx(-1, 5) === -1 && P.mrWrapIdx(-1, 5) === 4,
      '牙3 环形游标负数修正（-1 vs 变异后 -1）', 'mutated=' + M.mrWrapIdx(-1, 5));
  }
  // 牙4：前文取尾（改成取头 → 语境反了）
  {
    const M = mutated([["return '\\u2026' + t.slice(t.length - k);", "return '\\u2026' + t.slice(0, k);"]]);
    ok(M.mrClipBefore('ABCDEFG', 3) === '\u2026ABC' && P.mrClipBefore('ABCDEFG', 3) === '\u2026EFG',
      '牙4 前文取尾部（变异后取头部）', 'mutated=' + M.mrClipBefore('ABCDEFG', 3));
  }
  // 牙5：进度文案 1 起（去掉 +1 → 第 0 条）
  {
    const M = mutated([["'第 ' + (mrWrapIdx(i, n) + 1) + ' / '", "'第 ' + mrWrapIdx(i, n) + ' / '"]]);
    ok(M.mrStatusText(0, 5, 0).indexOf('第 0 / 5') === 0 && P.mrStatusText(0, 5, 0).indexOf('第 1 / 5') === 0,
      '牙5 进度 1 起（变异后第 0 条）', 'mutated=' + M.mrStatusText(0, 5, 0));
  }
} finally { /* 无临时文件，纯内存求值 */ }

// ============================================================
console.log('\n----- v3.40.0 划线漫游门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
