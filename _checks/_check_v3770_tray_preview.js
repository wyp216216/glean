/* ============================================================================
 * _check_v3770_tray_preview.js —— v3.77.0 专项门禁：预览顶栏常驻 + 托盘缩后台 + 亮色图标
 *
 * 背景（用户四条反馈的三条落地，第四条「面板内悬浮按钮 RAG」归 v3.78.0 独立单元）：
 *   ① 预览态悬浮抬头（#zen-bar 浮现条）易误触 → 预览默认不再自动满幅（顶栏常驻、浮条不再自动出现）；
 *     「预览默认满幅」设置保留，喜欢沉浸的可在设置面板勾回（默认值三处翻转：renderer DEFAULTS /
 *     renderer init 归一 / main.js 下发兜底）。
 *   ② 点 X 缩到后台不是退出：托盘常驻 + close 拦截 hide + 托盘菜单唯一真退出 +
 *     before-quit 放行 + will-quit 摘托盘 + second-instance 唤回 hidden 窗。
 *   ③ 应用图标亮色温和改版：scripts/icon.svg / icon-small.svg 换暖米白渐变底 + 麦金穗，
 *     旧松烟深底退役；build/png 八档 / icon.ico / icon.png 重出，tauri Android 图标集字节级同步。
 *
 * 红线（本门禁逐条咬住）：
 *   · zen 无干扰模式不动：#zen-bar 仍是 zen 态唯一 chrome（本单元只关「预览自动满幅」）；
 *   · 退出路径唯一化：真正的退出只走托盘「退出拾穗」/ 系统级 quit（before-quit 统一放行）；
 *   · 悬浮球不受影响：球窗由 minimize 驱动，hide 不派发 minimize；
 *   · 图标单一管线：所有位图产物来自 scripts/icon.svg / icon-small.svg → build-icon.js，禁止手工改 png。
 *
 * 覆盖：
 *   §1  预览默认关三处 + 设置面板文案（v3.77.0 标记）
 *   §2  托盘/关闭语义（import、创建、close 拦截、appQuitting 双写、will-quit 摘除、唤回）
 *   §3  图标亮色改版（SVG 源、旧深底退役、png 档位齐、tauri 图标字节一致）
 *   §4  hasTeeth 5 组（变异 → 必须 FAIL）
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
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const rend = readSrc('renderer.js');
const mainjs = readSrc('main.js');
const iconSvg = readSrc('scripts/icon.svg');
const iconSmallSvg = readSrc('scripts/icon-small.svg');

/* ============================== §1 预览默认关 ============================== */
section('§1 预览默认关（顶栏常驻 / 悬浮抬头退役）');
ok(/previewCleanAuto: false,/.test(rend) && !/previewCleanAuto: true,/.test(rend),
  '渲染层 DEFAULTS previewCleanAuto=false（预览=常规界面，顶栏常驻）');
ok(/if \(settings\.previewCleanAuto === undefined\) settings\.previewCleanAuto = false;/.test(rend),
  'init 归一：undefined 老配置 → false（不强迫老用户继续吃满幅）');
ok(/previewCleanAuto: false,/.test(mainjs),
  'main.js 下发兜底 previewCleanAuto=false（主/渲两处同值）');
ok(/chkControl\('预览默认满幅'/.test(rend) && /v3\.77\.0/.test(rend),
  '设置面板「预览默认满幅」勾选保留（喜欢沉浸可勾回），文案带 v3.77.0 标记');
ok(/function readerClean\(\) \{ return !isWritable\(\) && !!currentRel && previewCleanAutoOn\(\); \}/.test(rend),
  '红线：readerClean 判定真源不动（v2.19 走查批九语义 + V3.6 R3 开关收口原样）');

/* ============================== §2 托盘/关闭语义 ============================== */
section('§2 点 X 缩到后台（托盘常驻）');
ok(/const \{ app, BrowserWindow, ipcMain, dialog, shell, clipboard, safeStorage, nativeTheme, Notification, Tray, Menu \} = require\('electron'\);/.test(mainjs),
  'electron 解构补 Tray/Menu（单行 import，不另起 require）');
ok(/let tray = null;\s*\nlet appQuitting = false;/.test(mainjs),
  '模块级 tray / appQuitting 双旗标在册');
ok(/win\.on\('close', \(e\) => \{\s*\n      if \(appQuitting\) return; \/\/ 托盘「退出拾穗」\/ before-quit 放行\s*\n      e\.preventDefault\(\);\s*\n      win\.hide\(\);/.test(mainjs),
  'close 拦截：appQuitting 才放行，否则 preventDefault + hide（点 X ≠ 退出）');
ok(/\{ label: '退出拾穗', click: \(\) => \{ appQuitting = true; app\.quit\(\); \} \},/.test(mainjs) && /\{ label: '显示拾穗', click: showMain \},/.test(mainjs),
  '托盘菜单：显示拾穗 / 退出拾穗（退出唯一入口置位 appQuitting）');
ok(/tray\.on\('click', showMain\);/.test(mainjs) && /if \(win\.isHidden\(\)\) win\.show\(\);/.test(mainjs),
  '唤回双路：托盘左键 click → showMain；second-instance 对 hidden 窗补 show');
ok(/app\.on\('before-quit', \(\) => \{ appQuitting = true; \}\);/.test(mainjs),
  'before-quit 统一放行（任何 quit 路径不被 close 拦截卡死）');
ok(/if \(tray\) \{ tray\.destroy\(\); tray = null; \} \} catch \{\}/.test(mainjs),
  'will-quit 摘托盘（不留僵尸图标）');
ok(/path\.join\(__dirname, 'build', 'png', 'icon-32\.png'\)/.test(mainjs),
  '托盘图标走 build/png/icon-32.png（与亮色新图标同一管线，零新增资产）');
ok(!/win\.on\('minimize'[\s\S]{0,200}win\.hide\(\)/.test(mainjs),
  '红线：悬浮球驱动事件（minimize）不与 hide 语义混接（缩后台不出球）');

/* ============================== §3 图标亮色改版 ============================== */
section('§3 应用图标亮色温和改版');
ok(/fill="url\(#glean-bg\)"/.test(iconSvg) && /#F7F9FE/.test(iconSvg) && /#E8ECF8/.test(iconSvg),
  '主稿底：冷调浅灰白渐变（#F7F9FE → #E8ECF8，微冷近白，替代原暖米白）');
ok(/stroke="#4B57D6"/.test(iconSvg) && !/#2C363F/.test(iconSvg),
  '主稿穗：靛蓝紫 #4B57D6；旧松烟深底 #2C363F 全稿退役');
ok(/stroke-width="5\.2"/.test(iconSmallSvg) && /#4B57D6/.test(iconSmallSvg) && !/#2C363F/.test(iconSmallSvg),
  '小尺寸变体：笔画 5.2 加粗 + 同一靛蓝色（≤48px 16px 不糊口径延续）');
const pngSizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const missing = pngSizes.filter((s) => {
  const p = path.join(ROOT, 'build', 'png', 'icon-' + s + '.png');
  try { return fs.statSync(p).size < 200; } catch (_) { return true; }
});
ok(missing.length === 0, 'build/png 八档齐且非空（16/32/48/64/128/256/512/1024）',
  missing.length ? '缺 ' + missing.join(',') : '八档全在');
ok(fs.statSync(path.join(ROOT, 'build', 'icon.ico')).size > 100000
  && fs.statSync(path.join(ROOT, 'build', 'icon.png')).size > 30000,
  'build/icon.ico（>100KB 多尺寸）与 icon.png（1024 mac 兜底源）重出');
const tauriPairs = [['32x32.png', 32], ['64x64.png', 64], ['128x128.png', 128], ['128x128@2x.png', 256]];
const mismatch = tauriPairs.filter(([name, size]) => {
  const a = fs.readFileSync(path.join(ROOT, 'tauri-poc', 'src-tauri', 'icons', name));
  const b = fs.readFileSync(path.join(ROOT, 'build', 'png', 'icon-' + size + '.png'));
  return !a.equals(b);
});
ok(mismatch.length === 0, 'tauri Android 图标集与 build/png 字节级一致（4 档同步）',
  mismatch.length ? '漂移 ' + mismatch.map((m) => m[0]).join(',') : '逐字节相等');

/* ============================== §4 牙（变异自证） ============================== */
section('§4 有牙自证（5 组）');
hasTeeth('T1 预览默认关（DEFAULTS 翻回 true → FAIL）',
  (src) => /previewCleanAuto: false,/.test(src),
  rend, rend.replace('previewCleanAuto: false,', 'previewCleanAuto: true,'));
hasTeeth('T2 close 拦截（抽掉 preventDefault → FAIL）',
  (src) => /e\.preventDefault\(\);\s*\n      win\.hide\(\);/.test(src),
  mainjs, mainjs.replace('e.preventDefault();\n      win.hide();', 'win.hide(); // 变异：拦不住'));
hasTeeth('T3 退出放行（before-quit 置位删除 → FAIL）',
  (src) => /app\.on\('before-quit', \(\) => \{ appQuitting = true; \}\);/.test(src),
  mainjs, mainjs.replace("app.on('before-quit', () => { appQuitting = true; });", "// 变异：置位丢失"));
hasTeeth('T4 图标亮色（靛蓝换回旧深底 → FAIL）',
  (src) => /#4B57D6/.test(src) && !/#2C363F/.test(src),
  iconSvg, iconSvg.replace(/#4B57D6/g, '#2C363F'));
const tauri32Bytes = fs.readFileSync(path.join(ROOT, 'tauri-poc', 'src-tauri', 'icons', '32x32.png'));
const build32Bytes = fs.readFileSync(path.join(ROOT, 'build', 'png', 'icon-32.png'));
const drift32 = Buffer.from(build32Bytes); drift32[0] ^= 0xff; // 内存翻字节模拟漂移（不动真实文件）
hasTeeth('T5 tauri 图标同步（字节比对失配 → FAIL）',
  ([x, y]) => x.equals(y),
  [tauri32Bytes, build32Bytes],
  [tauri32Bytes, drift32]);

/* ============================== 汇总 ============================== */
console.log('\n=========================================');
console.log('结果：' + pass + ' 通过 / ' + fail + ' 失败  （牙 ' + teeth + ' 组）');
if (fail > 0) { console.log('红项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
