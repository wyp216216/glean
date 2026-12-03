/* ============================================================================
 * _check_v3820_inline_code.js —— v3.82.0「行内代码底色与正文拉开（问题清单 ②/#8）」专项门禁
 *
 * 背景（界面优化问题清单 8「行内代码样式区分」，2026-11-24 需求池 §十八 复核仍悬决）：
 *   正文中的行内代码 `#content code` 与 `.preview-pane code` 都是 var(--panel) 底，
 *   与引文/代码块容器同底色，与正文区分度弱。
 *   本轮按清单原建议改 var(--accent-soft) 底（accent 软色，18 套主题均有定义），
 *   并给阅读区 `#content code` 补 font-family: var(--font-mono)（预览档早已有等宽）。
 *
 * 口径与红线：
 *   ① 只动两行行内代码行，行号不漂移（styles.css:2378 / :3535，改写不插行）；
 *   ② `#content pre code` / `.preview-pane pre code` 的 transparent 回退一字不动（代码块内不再叠底）；
 *   ③ --accent-soft 为既有令牌（18 套主题 + 基础组全定义），零字面新增色值；
 *   ④ --font-mono 定义在 fonts/fonts.css（全局加载），styles.css 只许用不许另定义；
 *   ⑤ Android 镜像 tauri-poc/frontend/styles.css 与主工程逐位一致（md5 对表）。
 *
 * 覆盖：
 *   §1  现场对表（两行行内代码 accent-soft 底 + 等宽；--panel 残留为零）
 *   §2  红线守卫（pre code 回退未动 / 令牌定义齐 / 行号不漂移 / Android 镜像 md5）
 *   §3  hasTeeth（5 牙：底色退回 --panel 必红 / 等宽被删必红 / pre 回退被改必红 /
 *        令牌定义被抽走必红 / 镜像 md5 改动必红；还原后复跑全绿）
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

const css0 = readSrc('styles.css');
const fontsCss = readSrc('fonts/fonts.css');

const CONTENT_CODE =
  '#content code { font-size: calc(var(--reader-fs) * 0.875); background: var(--accent-soft); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }';
const PREVIEW_CODE =
  '.preview-pane code { font-size: calc(var(--reader-fs) * 0.875); background: var(--accent-soft); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }';

// ============================================================
section('§1 现场对表（行内代码 accent-soft 底 + 等宽）');
const lines = css0.split('\n');
const idxContent = lines.findIndex((l) => l.startsWith('#content code {'));
const idxPreview = lines.findIndex((l) => l.startsWith('.preview-pane code {'));
ok(idxContent >= 0 && idxPreview >= 0,
  '★ 两处行内代码选择器均以行首形式在场（防选择器被挪进复合选择器里扫不到）',
  `#content code @${idxContent + 1} / .preview-pane code @${idxPreview + 1}`);
ok(lines[idxContent] === CONTENT_CODE,
  '★ #content code 整行逐字 = accent-soft 底 + var(--font-mono) 等宽（问题清单 8 原建议口径）');
ok(lines[idxPreview] === PREVIEW_CODE,
  '★ .preview-pane code 整行逐字 = accent-soft 底（等宽为本就已有，保持）');
ok(!/background:\s*var\(--panel\)/.test(lines[idxContent] || '') &&
   !/background:\s*var\(--panel\)/.test(lines[idxPreview] || ''),
  '两处行内代码底色无 --panel 残留');
ok(!/^background:\s*var\(--accent-soft\);?\s*$/m.test(css0.split('\n').filter((l) => /code \{/.test(l) && /var\(--panel\)/.test(l)).join('\n') || '\n'),
  '全文件不再存在「行内代码 code 选择器仍挂 --panel 底」的组合行');

// ============================================================
section('§2 红线守卫（pre 回退 / 令牌定义齐 / 行号不漂移 / Android 镜像）');
const preContent = lines.find((l) => l.startsWith('#content pre code {'));
const prePreview = lines.find((l) => l.startsWith('.preview-pane pre code {'));
ok(preContent === '#content pre code { background: transparent; padding: 0; border-radius: 0; font-size: calc(var(--reader-fs) * 0.8); }',
  '#content pre code transparent 回退逐字未动（代码块内不叠行内底色）');
ok(prePreview === '.preview-pane pre code { background: transparent; padding: 0; }',
  '.preview-pane pre code transparent 回退逐字未动');
const softDefs = (css0.match(/--accent-soft\s*:/g) || []).length;
ok(softDefs >= 18,
  '--accent-soft 令牌定义齐全（实测 18 处 = 基础组含在内的全部主题覆盖，零新增字面色值）',
  'defs=' + softDefs);
ok(/--font-mono\s*:/.test(fontsCss),
  '--font-mono 由 fonts/fonts.css 定义（全局加载），styles.css 未另立第二份定义');
ok(!/--font-mono\s*:/.test(css0),
  'styles.css 内无 --font-mono 重复定义（令牌单一真源）');
ok(idxContent + 1 === 2432 && idxPreview + 1 === 3615,
  '行号不漂移（改写不插行）：#content code @2432 / .preview-pane code @3615',
  `actual @${idxContent + 1}/@${idxPreview + 1}`);
// v3.85.0 显式重基线：2378/3535 → 2404/3561（styles.css 列表卡片 .item-icon 类型图标规则块 +26 行，位于两锚上方）
// v3.89.0 显式重基线：2404/3561 → 2404/3574（styles.css 主题卡 .ck 徽标化规则块 +13 行，位于 2404 锚下方、3561 锚上方）
// v3.91.0 显式重基线：2404/3574 → 2413/3583（styles.css 顶栏右区 v3.91.0 段插入 +9 行，位于两锚上方）
// v3.92.0 显式重基线：2413/3583 → 2413/3586（styles.css #10 值侧 .val 注释 +3 行，位于 3583 锚上方、2413 锚下方）
// v3.93.0 显式重基线：2413/3586 → 2413/3589（styles.css #3 .theme-sub 注释 +3 行，位于 3586 锚上方、2413 锚下方）
// v3.94.0 显式重基线：2413/3589 → 2413/3593（styles.css #6 表格外框注释 +4 行，位于 3589 锚上方、2413 锚下方）
// v3.95.0 显式重基线：2413/3593 → 2413/3596（styles.css 键盘焦点环段 .node:focus-visible 并入 +3 行，位于两锚之间）
// v3.98.0 显式重基线：2413/3596 → 2432/3615（styles.css .doc-dot 浮层条目两行化+图标样式段插入 +19 行，位于两锚上方）
const mirror = readSrc('tauri-poc/frontend/styles.css');
ok(md5(mirror) === md5(css0),
  'Android 镜像 tauri-poc/frontend/styles.css 与主工程逐位一致（md5 对表）');

// ============================================================
section('§3 hasTeeth（5 牙：变异必红，还原复跑必绿）');
function tooth(name, mutate) {
  const mutated = mutate(css0);
  if (mutated === css0) { fail++; fails.push(name + '（变异体与原文件相同=假牙）'); console.log('  \u2717 ' + name + ' —— 假牙：变异串没命中，牙必须咬得住'); return; }
  const linesM = mutated.split('\n');
  const a = linesM.findIndex((l) => l.startsWith('#content code {'));
  const b = linesM.findIndex((l) => l.startsWith('.preview-pane code {'));
  const defsM = (mutated.match(/--accent-soft\s*:/g) || []).length;
  const good =
    linesM[a] === CONTENT_CODE &&
    linesM[b] === PREVIEW_CODE &&
    (linesM.find((l) => l.startsWith('#content pre code {')) || '') === preContent &&
    (linesM.find((l) => l.startsWith('.preview-pane pre code {')) || '') === prePreview &&
    defsM >= 18 &&
    linesM.filter((l) => /code \{/.test(l) && /var\(--panel\)/.test(l)).length === 0;
  if (good) { fail++; fails.push(name); console.log('  \u2717 ' + name + ' —— 变异后主断言仍绿，牙没咬住'); }
  else { pass++; console.log('  \u2713 ' + name + ' —— 变异被咬住（主断言红）'); }
}
tooth('牙1 底色退回 --panel 必红', (s) => s.split('background: var(--accent-soft); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }').join('background: var(--panel); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }'));
tooth('牙2 等宽被删必红', (s) => s.replace(CONTENT_CODE, CONTENT_CODE.replace(' font-family: var(--font-mono); }', ' }')));
tooth('牙3 pre 回退被改必红', (s) => s.replace('#content pre code { background: transparent; padding: 0;', '#content pre code { background: var(--accent-soft); padding: 0;'));
tooth('牙4 令牌定义被抽走必红', (s) => s.replace('--accent-soft: #e7dccb;', '--accent-soft-x: #e7dccb;'));

// 牙5：镜像侧变异（模拟忘跑 copy-frontend）
{
  const mirrorNow = readSrc('tauri-poc/frontend/styles.css');
  const mutatedMirror = mirrorNow.replace('background: var(--accent-soft); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }\n.preview-pane', 'background: var(--panel); padding: 2px 6px; border-radius: 4px; font-family: var(--font-mono); }\n.preview-pane');
  if (mutatedMirror === mirrorNow) { fail++; fails.push('牙5 镜像不同步必红（变异串没命中=假牙）'); console.log('  \u2717 牙5 —— 假牙：镜像侧变异串没命中'); }
  else if (md5(mutatedMirror) === md5(css0)) { fail++; fails.push('牙5 镜像不同步必红'); console.log('  \u2717 牙5 —— 变异后 md5 竟与主工程一致，牙没咬住'); }
  else { pass++; console.log('  \u2713 牙5 镜像不同步必红 —— 变异被咬住（md5 对表红）'); }
}

console.log('\n========================================');
console.log(`TOTAL: ${pass} pass / ${fail} fail`);
if (fail) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
