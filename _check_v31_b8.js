#!/usr/bin/env node
// v3.1 走查批次八门禁（2026-10-20，覆盖批次七+八两次走查的最终形态）
//   W1 场景弹窗零活动：预览行**常显**（hover 切换彻底移除，display/visibility 都不许切）
//   W2 创作工作台「侧边选择、中间详情」：#studio-body 迁入 #reader 主区（DOM 搬家）+
//      syncStudioMain 双调用点 + 侧栏只留 tabs/工具条 + 主区全宽（不限 --content-max）
//   W3 rail ↔ sidebar 零缝：负 margin 吃掉 --shell-gap（态① sidebar-rail 除外）
// 牙判定：pristine=true 且 mutated=false（变异全局替换，必须落在谓词读到的切片内）。
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// EOL 归一约定（eol 门禁按 readSrc('renderer.js') 字面识别被测对象）
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const REN = 'renderer.js';
const CSS = 'styles.css';
const HTML = 'index.html';

function between(s, a, b) {
  const i = s.indexOf(a);
  if (i < 0) return '';
  const j = s.indexOf(b, i + a.length);
  return j < 0 ? s.slice(i) : s.slice(i, j + b.length);
}
function mut(file, from, to) {
  const s = readSrc(file);
  const m = s.split(from).join(to); // 全局替换（变异必须全局，防存活副本）
  return m === s ? null : m;
}
let pass = 0, fail = 0;
const notes = [];
function hasTeeth(name, fn, file, mutation) {
  let pristine = false, mutated = null;
  try { pristine = fn(readSrc(file)) === true; } catch (e) { pristine = false; }
  const m = mutation();
  if (m == null) { fail++; notes.push('  [变异空转] ' + name + '（锚没命中源码）'); return; }
  try { mutated = fn(m) === true; } catch (e) { mutated = false; }
  if (pristine === true && mutated === false) { pass++; return; }
  fail++;
  notes.push('  [红] ' + name + '  pristine=' + pristine + ' mutated=' + mutated);
}

// ---------- W1 场景弹窗：预览行常显，hover 切换零残留 ----------
// ★ 走查批次九教训：这个弹窗里有**两处**预览行创建（内置场景循环 + 自建场景循环），
//   上一轮只改到后者 → 用户依旧看到跳动。谓词必须同时钉两处 + 全函数零 hover 联动。
hasTeeth('W1 弹窗内两处预览行都常显（内置 + 自建）',
  (s) => {
    const seg = between(s, 'function openScenePanel(', 'async function runSceneExport');
    const made = (seg.match(/scene-item-preview/g) || []).length;
    return made === 2
      && (seg.match(/mouseenter/g) || []).length === 0
      && (seg.match(/mouseleave/g) || []).length === 0
      && (seg.match(/preview\.classList/g) || []).length === 0
      && seg.indexOf("'scene-item-preview hidden'") < 0;
  },
  REN,
  () => mut(REN, "const preview = document.createElement('div');\n      preview.className = 'scene-item-preview';",
    "const preview = document.createElement('div');\n      preview.className = 'scene-item-preview hidden';"));
hasTeeth('W1 CSS 无 visibility 切换规则（常显）',
  (s) => {
    const seg = between(s, '.scene-item-preview {', '.scene-set-default');
    return /font-size:\s*11px/.test(seg)
      && seg.indexOf('visibility') < 0
      && s.indexOf('.scene-item-preview.show') < 0;
  },
  CSS,
  () => mut(CSS, '.scene-item-preview { font-size: 11px;', '.scene-item-preview { visibility: hidden; font-size: 11px;'));

// ---------- W2 创作工作台：侧边选择、中间详情 ----------
hasTeeth('W2 #studio-body 在 #reader 主区（index.html DOM 搬家）',
  (s) => {
    const seg = between(s, '<main id="reader-wrap">', '</main>');
    return seg.indexOf('<div id="studio-body" class="studio-body hidden"></div>') >= 0
      && seg.indexOf('studio-home') < 0;
  },
  HTML,
  () => mut(HTML, '<div id="studio-body" class="studio-body hidden"></div>', '<div id="studio-body-x" class="studio-body hidden"></div>'));
hasTeeth('W2 侧栏 #studio-pane 不再含 body（只留 tabs/工具条）',
  (s) => {
    const seg = between(s, '<div id="studio-pane"', '<!-- v2.18 M2');
    return seg.indexOf('studio-tabs') >= 0
      && seg.indexOf('studio-toolbar') >= 0
      && seg.indexOf('studio-body') < 0;
  },
  HTML,
  () => mut(HTML, '<div id="studio-toolbar" class="studio-toolbar"></div>\n      </div>', '<div id="studio-toolbar" class="studio-toolbar"></div>\n        <div id="studio-body" class="studio-body"></div>\n      </div>'));
hasTeeth('W2 syncStudioMain 判据（studio 且未开文档）',
  (s) => s.indexOf("const show = view === 'studio' && !currentRel;") >= 0,
  REN,
  () => mut(REN, "const show = view === 'studio' && !currentRel;", "const show = false;"));
hasTeeth('W2 setView 调用点（updateOverview 之后）',
  (s) => between(s, 'updateOverview(); // v2.9 P3', 'renderAiScope()').indexOf('syncStudioMain();') >= 0,
  REN,
  () => mut(REN, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：创作视图主区详情（在 updateOverview 之后，归属唯一裁决仍收口）', '/* removed */'));
hasTeeth('W2 renderCurrent 调用点（开/关文档交接）',
  (s) => between(s, "emptyEl.style.display = '';\n  }\n  syncStudioMain();", 'syncStudioMain(); // v3.1 走查批次八')
    .indexOf("editorEl.classList.add('hidden');") >= 0,
  REN,
  () => mut(REN, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：开/关文档后主区详情 ↔ 文档即时交接', '/* removed */'));
hasTeeth('W2 主区详情显隐真源收敛（toggle studioBodyEl）',
  (s) => {
    const seg = between(s, 'function syncStudioMain()', '// ---------- 卡片编辑器');
    return seg.indexOf("studioBodyEl.classList.toggle('hidden', !show)") >= 0
      && seg.indexOf("!ovVisible() && !mindmapOpen && !isWritable()") >= 0
      && seg.indexOf('renderStudioHome') < 0;
  },
  REN,
  () => mut(REN, "studioBodyEl.classList.toggle('hidden', !show)", 'studioBodyEl.classList.add(\'hidden\')'));
hasTeeth('W2 主区全宽（不限 --content-max）',
  (s) => {
    const seg = between(s, '#reader > #studio-body {', '.studio-cards');
    return /max-width:\s*none/.test(seg) && /position:\s*relative/.test(seg);
  },
  CSS,
  () => mut(CSS, '#reader > #studio-body { width: 100%; max-width: none;', '#reader > #studio-body { width: 100%; max-width: min(var(--content-max, 720px), calc(100% - 64px));'));
hasTeeth('W2 主页残留清零（studio-home / sh-* 全家）',
  (s) => s.indexOf('studio-home') < 0 && s.indexOf('.sh-grid') < 0 && s.indexOf('.sh-entry') < 0,
  CSS,
  () => mut(CSS, '.studio-cards { display: grid; gap: 10px; }', '.sh-grid { display: grid; }\n.studio-cards { display: grid; gap: 10px; }'));
hasTeeth('W2 渲染代码无 studioHome 残留',
  (s) => s.indexOf('studioHomeEl') < 0 && s.indexOf('renderStudioHome') < 0,
  REN,
  () => mut(REN, 'const studioBodyEl = el(\'studio-body\');', 'const studioBodyEl = el(\'studio-body\');\nconst studioHomeEl = el(\'studio-home\');'));

// ---------- W3 rail ↔ sidebar 零缝 ----------
hasTeeth('W3 负 margin 吃掉 --shell-gap（态①除外）',
  (s) => /body:not\(\.sidebar-rail\) #shell-row > \.activity-rail \{ margin-right: calc\(-1 \* var\(--shell-gap\)\); \}/.test(s),
  CSS,
  () => mut(CSS, 'body:not(.sidebar-rail) #shell-row > .activity-rail { margin-right: calc(-1 * var(--shell-gap)); }',
    'body:not(.sidebar-rail) #shell-row > .activity-rail { margin-right: 0; }'));
hasTeeth('W3 合体卡分界仍由 sidebar border-left 承担（批次六契约不回退）',
  (s) => {
    const seg = between(s, '#shell-row > #sidebar {', 'body.sidebar-rail');
    return seg.indexOf('border-left: 1px solid') >= 0;
  },
  CSS,
  () => mut(CSS, 'border-left: 1px solid color-mix(in srgb, var(--line) 62%, var(--text-dim));', 'border-left: none;'));

// ---------- W4 空库不被当成阅读态（顶栏连「＋库」被收起 = 新用户锁死） ----------
hasTeeth('W4 readerClean 判据含 currentRel（真的在阅读才收顶栏）',
  (s) => s.indexOf('function readerClean() { return !isWritable() && !!currentRel; }') >= 0,
  REN,
  () => mut(REN, 'function readerClean() { return !isWritable() && !!currentRel; }',
    'function readerClean() { return !isWritable(); }'));
hasTeeth('W4 renderCurrent 收尾重算阅读态（开关文档即更新顶栏）',
  (s) => {
    const seg = between(s, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：开/关文档后主区详情', '}');
    return seg.indexOf('syncReaderChrome();') >= 0;
  },
  REN,
  () => mut(REN, '  syncReaderChrome();\n}', '}'));

console.log('v3.1 走查批次八门禁：' + pass + ' 通过 / ' + fail + ' 失败');
for (const n of notes) console.log(n);
process.exit(fail ? 1 : 0);
