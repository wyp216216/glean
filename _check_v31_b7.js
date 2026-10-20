#!/usr/bin/env node
// v3.1 走查批次七门禁（2026-10-20）
//   W1 场景弹窗 hover 大小恒定：预览行「始终占位 + visibility 切换」
//   W2 创作工作台主页：#studio-home + syncStudioHome 双调用点 + renderStudioHome 全景/最近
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

// ---------- W1 场景弹窗：预览行占位 ----------
hasTeeth('W1 预览行 show 切换（不再用 hidden）',
  (s) => {
    const seg = between(s, "preview.className = 'scene-item-preview';", "preview.classList.remove('show'))");
    return seg.indexOf("classList.add('show')") >= 0
      && seg.indexOf("classList.remove('show')") >= 0
      && seg.indexOf(".hidden')") < 0
      && seg.indexOf('mouseenter') >= 0
      && seg.indexOf('mouseleave') >= 0;
  },
  REN,
  () => mut(REN, "preview.classList.add('show')", "preview.classList.add('hidden')"));
hasTeeth('W1 CSS 占位规则（visibility 恒定）',
  (s) => {
    const seg = between(s, '.scene-item-preview {', '.scene-item-preview.show');
    return /visibility:\s*hidden/.test(seg)
      && /\.scene-item-preview\.show\s*\{\s*visibility:\s*visible;\s*\}/.test(s);
  },
  CSS,
  () => mut(CSS, '.scene-item-preview.show { visibility: visible; }', '.scene-item-preview.show { visibility: hidden; }'));

// ---------- W2 创作工作台主页 ----------
hasTeeth('W2 容器挂载（index.html）',
  (s) => s.indexOf('<div id="studio-home" class="hidden"></div>') >= 0,
  HTML,
  () => mut(HTML, '<div id="studio-home" class="hidden"></div>', '<div id="studio-home-x" class="hidden"></div>'));
hasTeeth('W2 studioHomeEl 取元素',
  (s) => s.indexOf("const studioHomeEl = el('studio-home');") >= 0,
  REN,
  () => mut(REN, "const studioHomeEl = el('studio-home');", "const studioHomeEl = null;"));
hasTeeth('W2 syncStudioHome 判据（studio 且未开文档）',
  (s) => s.indexOf("const show = view === 'studio' && !currentRel;") >= 0,
  REN,
  () => mut(REN, "const show = view === 'studio' && !currentRel;", "const show = false;"));
hasTeeth('W2 setView 调用点（updateOverview 之后）',
  (s) => between(s, 'updateOverview(); // v2.9 P3', 'renderAiScope()').indexOf('syncStudioHome();') >= 0,
  REN,
  () => mut(REN, 'syncStudioHome(); // v3.1 走查批次七（#2）：创作视图主区接管（在 updateOverview 之后，归属唯一裁决仍收口）', '/* removed */'));
hasTeeth('W2 renderCurrent 调用点（开/关文档交接）',
  (s) => between(s, "emptyEl.style.display = '';\n  }\n  syncStudioHome(); // v3.1 走查批次七（#2）：开/关文档后主页 ↔ 空态即时交接",
    'syncStudioHome(); // v3.1 走查批次七（#2）：开/关文档后主页 ↔ 空态即时交接')
    .indexOf("editorEl.classList.add('hidden');") >= 0,
  REN,
  () => mut(REN, 'syncStudioHome(); // v3.1 走查批次七（#2）：开/关文档后主页 ↔ 空态即时交接', '/* removed */'));
hasTeeth('W2 主页分页入口全景（STUDIO_PAGES 全量 + 卡数）',
  (s) => {
    const seg = between(s, 'function renderStudioHome()', 'function syncStudioHome()');
    return seg.indexOf('for (const p of STUDIO_PAGES)') >= 0
      && seg.indexOf('c.typeKey === p.type') >= 0
      && seg.indexOf('saveStudioLayout({ activePage: p.key })') >= 0
      && seg.indexOf('loadStudio({})') >= 0;
  },
  REN,
  () => mut(REN, 'for (const p of STUDIO_PAGES) {', 'for (const p of []) {'));
hasTeeth('W2 主页最近编辑（recentList 口径 + recentCard 复用）',
  (s) => {
    const seg = between(s, 'function renderStudioHome()', 'function syncStudioHome()');
    return seg.indexOf("recentList('recentDocs')") >= 0
      && seg.indexOf('recentCard(it, false)') >= 0
      && seg.indexOf('e.libraryId === activeLibId') >= 0;
  },
  REN,
  () => mut(REN, 'recentCard(it, false)', '/* removed */'));
hasTeeth('W2 renderStudio 数据回来后补刷主页',
  (s) => {
    const seg = between(s, 'function renderStudio() {', '// ---------- v3.1 走查批次七（#2）');
    return seg.indexOf('renderStudioBody();') >= 0
      && seg.indexOf("!studioHomeEl.classList.contains('hidden')") >= 0
      && seg.indexOf('renderStudioHome();') >= 0;
  },
  REN,
  () => mut(REN, "if (studioHomeEl && !studioHomeEl.classList.contains('hidden')) renderStudioHome();", '/* removed */'));
hasTeeth('W2 交还口径守卫（非 studio 且无文档且无总览）',
  (s) => {
    const seg = between(s, "} else if (view !== 'studio' && !currentRel", 'emptyEl');
    return seg.indexOf('!ovVisible()') >= 0 && seg.indexOf('!mindmapOpen') >= 0 && seg.indexOf('!isWritable()') >= 0;
  },
  REN,
  () => mut(REN, '!ovVisible() && !mindmapOpen && !isWritable()', '!ovVisible() && !mindmapOpen'));
hasTeeth('W2 主页样式段存在（sh-grid / sh-entry）',
  (s) => s.indexOf('.sh-grid {') >= 0 && s.indexOf('.sh-entry:hover { border-color: var(--accent); }') >= 0,
  CSS,
  () => mut(CSS, '.sh-entry:hover { border-color: var(--accent); }', '.sh-entry:hover { border-color: var(--line); }'));

console.log('v3.1 走查批次七门禁：' + pass + ' 通过 / ' + fail + ' 失败');
for (const n of notes) console.log(n);
process.exit(fail ? 1 : 0);
