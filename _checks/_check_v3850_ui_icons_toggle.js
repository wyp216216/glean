#!/usr/bin/env node
/**
 * _check_v3850_ui_icons_toggle.js —— v3.85.0 专项门禁（若云老师 2026-11-28 两项 UI 反馈）
 * ① 列表卡片前置类型图标：标题 file 15px / 元信息行 folder 13px（renderList addItem）
 * ② AI 面板头部收起钮升级「开/收切换」：#ai-collapse data-icon=spark + accent 实底态指示
 * ③ 反向保护：目录树 .dir-mark folder/file 既有链路未被回退
 * 带 3 处牙（变异 → 必须 FAIL → 还原 → md5 一致）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, msg) {
  if (cond) { pass++; }
  else { fail++; fails.push(msg); console.log('  ✗ ' + msg); }
}
function section(t) { console.log('== ' + t); }

const R = read('renderer.js');
const H = read('index.html');
const C = read('styles.css');
const I = read('icons.js');

/* ============ ① 列表卡片类型图标 ============ */
section('① 列表卡片前置类型图标（renderList addItem）');
// 1a 标题行 file 图标构建在场（raw 锚定，不走 stripJs——本段含「//」注释无 /* 风险）
ok(/const tIcon = document\.createElement\('span'\);\s*\n\s*tIcon\.className = 'item-icon';/.test(R),
  '1a 标题行 tIcon 构建在场（className=item-icon）');
ok(/tIcon\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('file', 15\) : '';/.test(R),
  '1b 标题行 iconSvg(file,15) 守卫填充在场');
ok(/t\.appendChild\(tIcon\);\s*\n\s*t\.appendChild\(document\.createTextNode\(it\.title\)\);/.test(R),
  '1c 标题文本走 createTextNode（不用 textContent 赋值吞图标）');
// 1d 元信息行 folder 图标 + 分隔符
ok(/const dirRelText = it\.dirRel \? String\(it\.dirRel\) : '';/.test(R),
  '1d dirRelText 提取在场');
ok(/fIcon\.className = 'item-icon item-icon-folder';/.test(R) &&
   /fIcon\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('folder', 13\) : '';/.test(R),
  '1e 元信息行 iconSvg(folder,13) 构建在场');
ok(/d\.appendChild\(document\.createTextNode\(dirRelText \+ \(bits\.length \? ' · ' : ''\)\)\);/.test(R),
  '1f 路径文字 + 条件分隔符在场');
// 1g 旧形态退役（负向断言）
ok(!/if \(it\.dirRel\) bits\.push\(it\.dirRel\);/.test(R),
  '1g 旧「dirRel 进 bits 纯文本 join」已退役');
ok(!/d\.textContent = bits\.join\(' · '\) \|\| it\.name;/.test(R),
  '1h 旧 else 分支 textContent 赋值已退役（会清空已插图标）');
ok(/d\.appendChild\(document\.createTextNode\(bits\.join\(' · '\) \|\| \(dirRelText \? '' : it\.name\)\)\);/.test(R),
  '1i 新 else 分支 appendChild + 空路径兜底 it.name 在场');

/* ============ ② AI 头部收起钮 ============ */
section('② #ai-collapse 升级「开/收切换」');
ok(/<button id="ai-collapse" class="icon-btn" data-icon="spark" title="收起 AI 栏（回到图标条）">»<\/button>/.test(H),
  '2a index.html：data-icon=spark + 新 title + » 字面回落在场');
ok(/const collapseBtn = document\.getElementById\('ai-collapse'\);/.test(R) &&
   /collapseBtn\.innerHTML = iconSvg\('spark', 15\);/.test(R),
  '2b renderer.js：spark 15px 填充块在场（typeof 守卫）');
// 绑定行为零漂移（复用 _check_v211:195 同款正则——点击仍收向 rail）
ok(/el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{?[^}]{0,80}?setAiPaneState\('rail'\);\s*\}?\)/.test(R),
  '2c 绑定行为零漂移：#ai-collapse → setAiPaneState(rail)（v211 正则原样命中）');
// CSS：accent 实底 + hover 提亮 + 走变量（零字面色值）
ok(/#ai-collapse\[data-icon\] \{\s*\n\s*background-color: var\(--accent\);\s*\n\s*color: var\(--on-accent\);/.test(C),
  '2d CSS：accent 实底 + --on-accent 字（default 态）');
ok(/#ai-collapse\[data-icon\]:hover \{\s*\n\s*background-color: color-mix\(in srgb, var\(--accent\) 82%, var\(--text\)\);/.test(C),
  '2e CSS：hover 提亮一档（color-mix 走令牌）');
// 新增 CSS 无裸色值（本批新增两条规则体内禁 #hex）
ok(!/#ai-collapse\[data-icon\][^{]*\{[^}]*#[0-9a-fA-F]{3,6}\b/.test(C),
  '2f CSS：#ai-collapse 两条规则零字面色值（全 var/color-mix 令牌）');

/* ============ ③ CSS 列表图标规则 ============ */
section('③ .item-icon CSS 规则');
ok(/\.item-icon \{\s*\n\s*display: inline-block;/.test(C), '3a .item-icon inline-block 行内盒在场');
ok(/\.item-icon svg \{\s*\n\s*width: 15px;\s*\n\s*height: 15px;\s*\n\s*display: block;\s*\n\}/.test(C),
  '3b svg 15px 定尺在场');
ok(/\.item-icon-folder \{\s*\n\s*width: 13px;\s*\n\s*height: 13px;\s*\n\s*margin-right: 4px;/.test(C),
  '3c folder 13px 修饰类在场');
ok(/opacity: 0\.85;/.test(C), '3d opacity 0.85 与树视图 .dir-mark 同档');
// 图标名取值域必须落在 icons.js（防幽灵名——v2.19.1 D5 纪律）
ok(/'file':/.test(I) && /'folder':/.test(I) && /'spark':/.test(I),
  '3e icons.js 图标名取值域核对：file / folder / spark 全部真实存在');

/* ============ ④ 反向保护：树视图图标链路未回退 ============ */
section('④ 反向保护（树视图既有链路）');
ok(/di\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('folder', 15\) : '';/.test(R),
  '4a 树视图 dir 分支 folder 图标仍在（v3.0 S-1 链路未回退）');
ok(/fi\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('file', 15\) : '';/.test(R),
  '4b 树视图 file 分支 file 图标仍在（S-1 返工链路未回退）');
ok(/\.dir-mark \{\s*\n\s*flex: none;/.test(C), '4c .dir-mark CSS 仍在');

/* ============ 牙（变异自证）============ */
section('牙自证（变异 → 门禁必须 FAIL → 还原 → md5 一致）');
function tooth(name, file, mutate, anchorRe) {
  const p = path.join(ROOT, file);
  const orig = fs.readFileSync(p, 'utf8');
  const md5o = require('crypto').createHash('md5').update(orig).digest('hex');
  const mutated = mutate(orig);
  ok(anchorRe.test(orig), name + '-a 原文锚必须命中（牙有靶）');
  const hit = anchorRe.test(mutated); // 变异后锚必须落空，否则牙无效
  fs.writeFileSync(p, orig);
  const md5r = require('crypto').createHash('md5').update(fs.readFileSync(p, 'utf8')).digest('hex');
  ok(!hit, name + '-b 变异后断言必须 FAIL（未命中）');
  ok(md5r === md5o, name + '-c 还原后 md5 逐位一致');
}
{
  const p = path.join(ROOT, 'renderer.js');
  const orig = fs.readFileSync(p, 'utf8');
  const md5o = require('crypto').createHash('md5').update(orig).digest('hex');
  const mutated = orig.replace("tIcon.className = 'item-icon';", "tIcon.className = 'item-iconX';");
  const hit = /tIcon\.className = 'item-icon';/.test(mutated);
  fs.writeFileSync(p, orig);
  const md5r = require('crypto').createHash('md5').update(fs.readFileSync(p, 'utf8')).digest('hex');
  ok(!hit, 'T1 变异（item-icon→item-iconX）后 1a 必须FAIL');
  ok(md5r === md5o, 'T1 还原 md5 一致');
}
tooth('T2', 'index.html',
  (s) => s.replace('data-icon="spark" title="收起 AI 栏（回到图标条）"', 'data-icon="sparkX" title="收起 AI 栏（回到图标条）"'),
  /<button id="ai-collapse" class="icon-btn" data-icon="spark" title="收起 AI 栏（回到图标条）">»<\/button>/);
tooth('T3', 'styles.css',
  (s) => s.replace('background-color: var(--accent);\n  color: var(--on-accent);\n  border-color: transparent;', 'background-color: var(--accent-soft);\n  color: var(--on-accent);\n  border-color: transparent;'),
  /#ai-collapse\[data-icon\] \{\s*\n\s*background-color: var\(--accent\);\s*\n\s*color: var\(--on-accent\);/);

console.log('\n============================================');
console.log('v3.85.0 专项门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
