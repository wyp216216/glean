/* ============================================================================
 * _check_v3570_pdf_outline.js —— v3.57.0「导出 PDF 大纲书签 + 状态栏阅读分钟」专项门禁
 *
 * 背景（需求池 #10，2026-11-19 竞品 Typora 1.14.15 调研登记）：
 *   ① main.js 导出 PDF 的 printToPDF 一直只给 { printBackground, pageSize: 'A4' }，
 *      未开 generateDocumentOutline —— 导出的 PDF 没有标题大纲书签，发给别人看时
 *      侧栏空空（Typora 长期具备此能力，Chromium 111+ / Electron ^33 原生支持）。
 *   ② 状态栏 #status-count 只报「字（中文 X）· Y 行」，无阅读分钟口径。
 *      本轮按池内默认值补「约 N 分钟」，口径 Math.max(1, Math.round(字数/400))，
 *      tooltip 明写「按 400 字/分钟估算」，不新开存储、不动版式。
 *
 * 覆盖：
 *   §1  现场对表（printToPDF 三参数正向存在；阅读分钟公式与 tooltip 锚）
 *   §2  红线守卫（printBackground / pageSize 原值保留；Android 镜像副本 tauri-poc/frontend/renderer.js 与主工程逐位一致）
 *   §3  hasTeeth（3 牙：大纲参数被删必红 / pageSize 版式被改必红 / 400 口径被改必红；还原 md5 一致复跑绿）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main0 = readSrc('main.js');
const rnd0 = readSrc('renderer.js');

// printToPDF 参数体抽取：锚定调用点到配平的 })（参数体内无嵌套右括号对，安全）
function pdfCallBody(src) {
  const m = src.match(/printToPDF\(\{/);
  if (!m) return '';
  const start = m.index + m[0].length;
  const end = src.indexOf('})', start);
  return end < 0 ? '' : src.slice(start, end);
}

// 状态栏阅读分钟行抽取（锚 v3.57 注释所在语句）
function readMinLine(src) {
  const m = src.match(/statusCountEl\.textContent = chars[^\n]*分钟/);
  return m ? m[0] : '';
}

const pdfBody = pdfCallBody(main0);

// ============================================================
section('§1 现场对表（PDF 大纲书签 + 阅读分钟口径）');
ok(pdfBody.length > 20,
  '★ printToPDF 参数体在场且非空（防调用点写错 → 扫不到恒过）',
  'len=' + pdfBody.length);
ok(/generateDocumentOutline:\s*true/.test(pdfBody),
  '★ 需求池 #10：printToPDF 开 generateDocumentOutline（导出 PDF 自带标题大纲书签）');
ok(/printBackground:\s*true/.test(pdfBody) && /pageSize:\s*'A4'/.test(pdfBody),
  'printBackground / pageSize 原值保留（PDF 版式属排版规范覆盖范围，不动）');
const pdfIdx = main0.search(/printToPDF\(\{/);
ok(/v3\.57/.test(main0.slice(Math.max(0, pdfIdx - 300), pdfIdx)),
  'v3.57 变更注释锚在场（正向存在断言：改动理由要留在代码现场）');
const rmLine = readMinLine(rnd0);
ok(rmLine.length > 0,
  '★ 状态栏阅读分钟语句在场（#status-count 补「约 N 分钟」）');
ok(/Math\.max\(1,\s*Math\.round\(chars\s*\/\s*400\)\)/.test(rmLine),
  '口径公式 = Math.max(1, Math.round(chars / 400))（池内默认值：400 字/分钟，至少 1 分钟）');
ok(/title\s*=\s*'阅读分钟按 400 字\/分钟估算'/.test(rnd0),
  'tooltip 明写口径「阅读分钟按 400 字/分钟估算」（悬停可见，不在 UI 里另占一栏）');
ok(/v3\.57/.test(rnd0),
  'renderer.js v3.57 注释锚在场');

// ============================================================
section('§2 红线守卫（版式不动 + Android 镜像同步）');
ok(!/pageSize:\s*'(?![A']\w*')A4'/.test('') && /pageSize:\s*'A4'/.test(pdfBody),
  'pageSize 仍为 A4（未经确认不改导出版式）');
ok(!/generateDocumentOutline:\s*false/.test(pdfBody),
  'generateDocumentOutline 不得为 false（守卫「加了参数但关掉」的静默回退）');
const apkRd = readSrc('tauri-poc/frontend/renderer.js');
ok(md5(apkRd) === md5(rnd0),
  '★ Android 镜像 tauri-poc/frontend/renderer.js 与主工程 renderer.js 逐位一致（改主工程必同步副本）',
  'md5=' + md5(rnd0).slice(0, 8));

// ============================================================
section('§3 hasTeeth（3 牙：变异后本节断言必红，还原 md5 一致复跑绿）');
// 断言工厂：对给定 main/renderer 源码重新执行 §1 核心判定
function check(srcMain, srcRnd) {
  const b = pdfCallBody(srcMain);
  return /generateDocumentOutline:\s*true/.test(b) && /pageSize:\s*'A4'/.test(b) &&
    /Math\.max\(1,\s*Math\.round\(chars\s*\/\s*400\)\)/.test(readMinLine(srcRnd || ''));
}
ok(check(main0, rnd0) === true, '牙0（原样）：核心判定在 pristine 源码上为真');
// 牙1：generateDocumentOutline 被删（模拟「参数被静默回退」）
const mut1 = main0.replace('generateDocumentOutline: true,', '/* outline deleted */');
ok(mut1 !== main0 && check(mut1, rnd0) === false,
  '牙1 ★ 大纲参数被删 → 判定必红（有牙：篡改这行门禁就响）');
// 牙2：版式被改（A4 → Letter，红线：版式属排版规范覆盖范围）
const mut2 = main0.replace("pageSize: 'A4'", "pageSize: 'Letter'");
ok(mut2 !== main0 && check(mut2, rnd0) === false,
  '牙2 ★ pageSize 被改版式 → 判定必红（排版规范守卫）');
// 牙3：400 口径被改（400 → 200，口径锚被篡改）
const mut3 = rnd0.replace('Math.round(chars / 400)', 'Math.round(chars / 200)');
ok(mut3 !== rnd0 && check(main0, mut3) === false,
  '牙3 ★ 阅读分钟口径被改 → 判定必红（tooltip 与公式必须同源）');
// 还原核验：变异只在内存里做，不碰盘
ok(md5(main0) === md5(readSrc('main.js')) && md5(rnd0) === md5(readSrc('renderer.js')) && check(main0, rnd0) === true,
  '还原核验：pristine 源码 md5 一致且判定仍真（变异只在内存里做，不碰盘）');

// ============================================================
console.log('\n============================================');
console.log('v3.57.0 导出 PDF 大纲书签 + 阅读分钟专项门禁：' + pass + ' 通过 / ' + fail + ' 失败' +
  (fail ? '\n失败清单：\n  - ' + fails.join('\n  - ') : ''));
process.exit(fail ? 1 : 0);
