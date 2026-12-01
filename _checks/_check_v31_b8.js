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

const ROOT = path.join(__dirname, "..");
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
// ★ 走查批次九教训：同类预览行创建曾有**三处**（openScenePanel 内置循环 / 自建循环 /
//   guideNewLibraryScene 建库引导）——前两轮各漏一处，用户连报三次。
//   批次九裁决「新库默认日常、不弹引导」→ guideNewLibraryScene 整函数删除，现役仅剩两处。
hasTeeth('W1 弹窗内两处预览行都常显（内置 + 自建），全仓无第三处',
  (s) => {
    const made = (s.match(/scene-item-preview/g) || []).length;
    const seg = between(s, 'function buildScenePanelBody(', 'async function runSceneExport');
    return made === 2
      && (seg.match(/mouseenter/g) || []).length === 0
      && (seg.match(/mouseleave/g) || []).length === 0
      && (seg.match(/preview\.classList/g) || []).length === 0
      && s.indexOf("'scene-item-preview hidden'") < 0
      && s.indexOf('guideNewLibraryScene') < 0;
  },
  REN,
  () => mut(REN, "preview.className = 'scene-item-preview';\n      preview.textContent = sceneRailPreviewLine(s.key);",
    "preview.className = 'scene-item-preview hidden';\n      preview.textContent = sceneRailPreviewLine(s.key);"));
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
// v3.2 REQ #19（C07）重基线：syncStudioMain 从「show 布尔一次算完 + toggle」重写为
//   「view==='studio' 优先接管主区（暂存 currentRel）→ 否则交还文档层」两段式。
//   原判据的两条意图（studio 态必须由它接管 / 显隐真源必须收敛在这一处）改判到新结构，语义更强：
//   ①不只判「条件读 view/currentRel」，而是判整段接管动作（暂存 + 主区显形 + 文档/编辑器双收起）；
//   ②不判 toggle 单点，而是判「主区 add/remove 成对 + 暂存回填 + 空态守卫」三件事都在同一函数内。
hasTeeth('W2 syncStudioMain 判据（studio 优先接管主区 + 暂存 currentRel）',
  (s) => {
    const seg = between(s, 'function syncStudioMain()', '// ---------- 卡片编辑器');
    return seg.indexOf("if (view === 'studio') {") >= 0
      && seg.indexOf('if (currentRel) studioStashRel = currentRel;') >= 0
      && seg.indexOf("studioBodyEl.classList.remove('hidden');") >= 0
      && seg.indexOf("contentEl.classList.add('hidden');") >= 0
      && seg.indexOf("editorEl.classList.add('hidden');") >= 0;
  },
  REN,
  () => mut(REN, "if (view === 'studio') {\n    if (currentRel) studioStashRel = currentRel;",
    "if (false) {\n    if (currentRel) studioStashRel = currentRel;"));
hasTeeth('W2 setView 调用点（updateOverview 之后）',
  (s) => between(s, 'updateOverview(); // v2.9 P3', 'renderAiScope()').indexOf('syncStudioMain();') >= 0,
  REN,
  () => mut(REN, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：创作视图主区详情（在 updateOverview 之后，归属唯一裁决仍收口）', '/* removed */'));
hasTeeth('W2 renderCurrent 调用点（开/关文档交接）',
  (s) => between(s, "emptyEl.style.display = '';\n  }\n  syncStudioMain();", 'syncStudioMain(); // v3.1 走查批次八')
    .indexOf("editorEl.classList.add('hidden');") >= 0,
  REN,
  () => mut(REN, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：开/关文档后主区详情 ↔ 文档即时交接', '/* removed */'));
hasTeeth('W2 主区详情显隐真源收敛（add/remove + 暂存回填 + 空态守卫同函数）',
  (s) => {
    const seg = between(s, 'function syncStudioMain()', '// ---------- 卡片编辑器');
    return seg.indexOf("studioBodyEl.classList.add('hidden');") >= 0
      && seg.indexOf('const back = studioStashRel;') >= 0
      && seg.indexOf('if (!currentRel && backAlive) { currentRel = back; renderCurrent()') >= 0
      && seg.indexOf('!ovVisible() && !mindmapOpen && !isWritable()') >= 0
      && seg.indexOf('renderStudioHome') < 0;
  },
  REN,
  () => mut(REN, 'const back = studioStashRel;', 'const back = null;'));
// v3.2 审查整改（清单 #1 · 必须修复）：回填锚点前必须校验该路径**仍在本库 flatFiles 内**。
//   变异「删掉存在性校验」必须翻红 —— 否则把已删除 / 跨库路径塞回 currentRel，
//   保存链 / 状态栏 / AI 作用域全部指向不存在的文件（REQ-C07「返回路径清晰」的反面）。
hasTeeth('W2 暂存回填前校验路径仍存在（变异：删掉存在性校验即红）',
  (s) => {
    const seg = between(s, 'function syncStudioMain()', '// ---------- 卡片编辑器');
    return seg.indexOf('const backAlive = !!back && flatFiles.some((f) => f.rel === back);') >= 0
      && seg.indexOf('if (!currentRel && backAlive) {') >= 0
      && seg.indexOf('if (!currentRel && back) {') < 0; // 反向钉：裸 back 回填形态不得残留
  },
  REN,
  () => mut(REN, 'const backAlive = !!back && flatFiles.some((f) => f.rel === back);', 'const backAlive = !!back;'));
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
// V3.6 R3 重基线（2026-10-23）：函数体追加 && previewCleanAutoOn()（满幅自动挂载开关）——
//   本牙仍钉「currentRel 守卫在谓词里」，锚同步到新函数体（变异 = 摘掉 currentRel 守卫）。
hasTeeth('W4 readerClean 判据含 currentRel（真的在阅读才收顶栏）',
  (s) => s.indexOf('function readerClean() { return !isWritable() && !!currentRel && previewCleanAutoOn(); }') >= 0,
  REN,
  () => mut(REN, 'function readerClean() { return !isWritable() && !!currentRel && previewCleanAutoOn(); }',
    'function readerClean() { return !isWritable() && previewCleanAutoOn(); }'));
hasTeeth('W4 renderCurrent 收尾重算阅读态（开关文档即更新顶栏）',
  (s) => {
    const seg = between(s, 'syncStudioMain(); // v3.1 走查批次八（#2/#3）：开/关文档后主区详情', '}');
    return seg.indexOf('syncReaderChrome();') >= 0;
  },
  REN,
  () => mut(REN, '  syncReaderChrome();\n}', '}'));

// ---------- W5 新库默认「日常记录」直接接管（不弹引导） ----------
hasTeeth('W5 建库成功 → scene=daily + sceneDeclared=true 落库',
  (s) => {
    const seg = between(s, 'V3_S10_NEWLIB_SCENE_GUIDE_CALL_BEGIN', 'V3_S10_NEWLIB_SCENE_GUIDE_CALL_END');
    return seg.indexOf("lib.scene = 'daily';") >= 0
      && seg.indexOf('lib.sceneDeclared = true;') >= 0
      && seg.indexOf("scene: 'daily', sceneDeclared: true") >= 0
      && seg.indexOf('guideNewLibraryScene') < 0;
  },
  REN,
  () => mut(REN, "lib.scene = 'daily';", "lib.scene = 'write';"));

// ---------- W6 切场景后不残留上一场景的类型过滤 ----------
// ★ v3.2 REQ #2 口径变更：类型记忆（tagSelection）退役 → 原「清记忆键 → syncTagSelection 走场景默认」
//   的整条链路已不存在。新契约（判据更严，两个方向都钉死）：
//     ① 正：applyScene 必须把 currentType 归零（否则切场景后列表还按旧类型视图筛）；
//     ② 反：该段**不得**再写任何 tagSelection（写了也没人读 = 幽灵状态，下次读的人会被骗）。
hasTeeth('W6 applyScene 归零 currentType（类型记忆已退役）',
  (s) => {
    const seg = between(s, 'applySceneCollapse(activeLibId);', 'document.body.classList.add')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    return seg.indexOf("currentType = '';") >= 0 && seg.indexOf('tagSelection') < 0;
  },
  REN,
  () => mut(REN, "\n  currentType = '';\n  // 第 4 拍", '\n  // 第 4 拍'));

console.log('v3.1 走查批次八门禁：' + pass + ' 通过 / ' + fail + ' 失败');
for (const n of notes) console.log(n);
process.exit(fail ? 1 : 0);
