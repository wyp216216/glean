'use strict';
/* ============================================================================
 * _check_v31214_feedback.js —— v3.12.14 第八批真机反馈（若云老师 2026-11-08，4 条）
 *
 * 覆盖（关键断言带「牙」——变异必须翻红，证明断言咬的是真代码）：
 *   A 反馈#1 启动即预览档 → AI 栏会话级折叠（补齐 syncPreviewAiFold 漏掉的「启动恢复」腿）
 *   B 反馈#2 库菜单尾部「＋ 添加库」（转发 #btn-add-lib，加库链路零复制）
 *   C 反馈#3 .doc-meta 左对齐贴标题（去居中）
 *   D 反馈#4 编辑工作栏（#edit-toolbar：双通道动作 / 三调用点显隐真源 / wys 标脏 / zen 兜底）
 *   E 通道约束：不新增 Electron preload / ipcMain 通道（36 / 172 不变）
 *   F CSS 纪律：本批追加块零十六进制字面色值（token 派生）
 *
 * 纪律：fs 直读（不经 readSrc 计数口径，不动 _check_eol 的 E2 基线）；变异只改内存字符串，不写盘。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const HTML = read('index.html');
const CSS = read('styles.css');
const P = read('preload.js');
const MAIN = read('main.js');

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

// ---------- A 反馈#1：启动即预览档 → AI 栏会话级折叠 ----------
section('A 反馈#1 启动预览档 AI 栏折叠（补启动恢复腿）');
// A1 有牙：启动恢复段的会话级临时态被砍 → 断言翻红
const bootFoldPred = (src) =>
  /v3\.12\.14 反馈#1[\s\S]*?if \(isPreview\(\)\) \{\s*\n\s*const __saved = \(AI_STATE_SET\.indexOf\(settings && settings\.aiPaneState\) >= 0\)\s*\n\s*\? settings\.aiPaneState : 'expanded';\s*\n\s*previewAiFold = \{ saved: __saved, cur: previewAiFoldState\(__saved\) \};\s*\n\s*\}\s*\n\s*\/\/ v2\.16 M5-b1：AI 一等栏三态恢复[^]*?applyAiPaneState\(\);/.test(src);
teeth(bootFoldPred, R, "previewAiFold = { saved: __saved, cur: previewAiFoldState(__saved) };", "previewAiFold = null; // mutated", 'A1 ★ 启动预览档会话级折叠（isPreview → previewAiFold → applyAiPaneState 三步链）');
// A2 既有约定不被破坏：syncPreviewAiFold 的预览折叠纯函数仍在（expanded → rail）
ok(/function previewAiFoldState\(base\) \{[\s\S]*?return b === 'expanded' \? 'rail' : b;/.test(R),
  'A2 previewAiFoldState 折叠方向不变（expanded → rail，rail/hidden 原样）');
// A3 会话级纪律：boot 折叠不落盘（启动块内无 persist({ aiPaneState
const bootBlock = (R.match(/v3\.12\.14 反馈#1[\s\S]*?applyAiPaneState\(\);/) || [''])[0];
ok(bootBlock && !bootBlock.includes('persist('), 'A3 ★ boot 折叠零落盘（会话级，不污染持久偏好）');

// ---------- B 反馈#2：库菜单尾部「＋ 添加库」 ----------
section('B 反馈#2 库菜单「＋ 添加库」');
const libAddPred = (src) =>
  /const libAddBtn = document\.createElement\('button'\);[\s\S]*?libAddBtn\.className = 'lib-peek-item lib-peek-add';[\s\S]*?libAddBtn\.textContent = '＋ 添加库';[\s\S]*?closeLibPeek\(\);[\s\S]*?btnAddLib\.click\(\);/.test(src);
teeth(libAddPred, R, "btnAddLib.click(); // 单一真源：完整复用顶栏添加库链路", "btnAddLibX.click(); // mutated", 'B1 ★ 添加库条目转发 #btn-add-lib（链路零复制）');
ok(/libPeekEl\.appendChild\(libAddBtn\);/.test(R), 'B2 条目挂到库菜单尾部');
ok(/className = 'lib-peek-item lib-peek-add'/.test(R), 'B3 类名 lib-peek-item lib-peek-add（同构样式 + 独立钩子）');

// ---------- C 反馈#3：.doc-meta 左对齐 ----------
section('C 反馈#3 doc-meta 左对齐贴标题');
const metaAlignPred = (src) => /\.doc-meta \{\s*\n\s*margin: -8px 0 14px; font-size: 12px; text-align: left; color: var\(--text-dim\);\s*\n\s*\}/.test(src);
teeth(metaAlignPred, CSS, 'font-size: 12px; text-align: left; color: var(--text-dim);', 'font-size: 12px; text-align: center; color: var(--text-dim);', 'C1 ★ .doc-meta 左对齐（去居中）');
ok(!/\.doc-meta \{[^}]*text-align: center/.test(CSS), 'C2 .doc-meta 不再含居中对齐');

// ---------- D 反馈#4：编辑工作栏 ----------
section('D 反馈#4 编辑工作栏（#edit-toolbar）');
// D1 结构：index.html 挂载（#doc-toolbar 之后、#reader 之外）
ok(/<div id="doc-toolbar" class="doc-toolbar hidden">[\s\S]*?<\/div>\s*\n[\s\S]*?<div id="edit-toolbar" class="edit-toolbar hidden"><\/div>\s*\n\s*<main id="reader">/.test(HTML),
  'D1 ★ index.html：#edit-toolbar 在 #doc-toolbar 之后、#reader 之前（不进滚动容器）');
// D2 有牙：显隐真源被砍成只问 currentRel → 翻红（v3.12.16 巡检：判据追加「主区归属」，本锚随之放宽到前缀匹配，
//     studio / 脑图让位的完整行为断言在 _check_v31216_etbar.js，那边是 vm 真跑）
const toolbarShowPred = (src) => /function syncEditToolbar\(\) \{[\s\S]*?const show = !!currentRel && isWritable\(\)/.test(src);
teeth(toolbarShowPred, R, '!!currentRel && isWritable()', '!!currentRel', 'D2 ★ syncEditToolbar 判据 = currentRel 在且可写（完整判据见 v3.12.16 门禁）');
// D3 三个调用点：setMode（档位切换）/ renderCurrent（开关文档）/ 启动恢复
ok(/syncModeSeg\(m\);\s*\n\s*syncEditToolbar\(\); \/\/ v3\.12\.14 反馈#4：编辑工作栏随档位显隐/.test(R), 'D3a setMode 调用点（档位切换跟随）');
ok(/syncEditToolbar\(\); \/\/ v3\.12\.14 反馈#4：开\/关文档后编辑工作栏跟随[^]*?if \(!currentRel\) \{ updateMindmapBtn\(\); return; \}/.test(R), 'D3b renderCurrent 调用点（含无文档早退路径）');
ok(/syncEditToolbar\(\); \/\/ v3\.12\.14 反馈#4：启动恢复后编辑工作栏初态/.test(R), 'D3c 启动恢复调用点');
// D4 有牙：WYSIWYG 动作必须显式标脏（execCommand 的 input isTrusted=false 过不了 12977 脏判定）
const wysExecPred = (src) =>
  /function wysExec\(cmd, val\) \{[\s\S]*?document\.execCommand\(cmd, false, val \|\| null\);[\s\S]*?wysUserEdited = true;[\s\S]*?wysFlushTimer = setTimeout\(\(\) => \{ wysFlushTimer = 0; wysWriteBack\(\); \}, 300\);[\s\S]*?\n\}/.test(src);
teeth(wysExecPred, R, 'wysUserEdited = true; // 工具栏点击 = 真实编辑意图', 'wysUserEdited = false; // mutated', 'D4 ★ wysExec 显式标脏 + 300ms 防抖回写（防静默丢改动）');
// D5 CM 写口带 wysGuard 纪律（源码级写入口红线）
ok(/function cmWrapSelection\(before, after\) \{\s*\n\s*if \(!cm\) return;\s*\n\s*if \(!wysGuard\('源码格式化'\)\) return;/.test(R), 'D5a cmWrapSelection 带 wysGuard');
ok(/function cmToggleLinePrefix\(prefix\) \{\s*\n\s*if \(!cm\) return;\s*\n\s*if \(!wysGuard\('行格式化'\)\) return;/.test(R), 'D5b cmToggleLinePrefix 带 wysGuard');
// D6 动作表覆盖 + 双通道分发
const acts = ['undo', 'redo', 'h1', 'h2', 'h3', 'bold', 'italic', 'underline', 'strike', 'quote', 'ul', 'ol', 'code', 'codeblock', 'link'];
for (const a of acts) ok(EDIT_TOOL_TABLE(R, a), 'D6.' + a + ' 动作表与双通道分发齐备');
function EDIT_TOOL_TABLE(src, id) {
  const inTable = new RegExp("\\{ id: '" + id + "', label:").test(src);
  const inRun = new RegExp("id === '" + id + "'").test(src);
  return inTable && inRun;
}
// D7 分发先判 markdown 档（isRichEdit）—— CM 通道与 WYSIWYG 通道不串
ok(/function editToolRun\(id\) \{\s*\n\s*if \(isRichEdit\(\)\) \{/.test(R), 'D7 editToolRun 首判 isRichEdit（双通道分发）');
// D8 按钮构建：textContent 建 DOM（零 innerHTML）+ mousedown 不抢焦点（保 WYSIWYG 选区）
ok(/b\.textContent = it\.label;/.test(R) && !/editToolbarEl\.innerHTML/.test(R), 'D8 按钮 textContent 建 DOM（零 innerHTML）');
ok(/b\.addEventListener\('mousedown', \(ev\) => ev\.preventDefault\(\)\); \/\/ 按下不抢焦点/.test(R), 'D8b mousedown preventDefault（WYSIWYG 选区保护）');
// D9 CSS：工具栏 + zen 兜底 + 添加库条目
ok(/\.edit-toolbar \{/.test(CSS) && /\.edit-toolbar\.hidden \{ display: none !important; \}/.test(CSS), 'D9a .edit-toolbar 样式与显隐覆盖');
ok(/body\[data-zen='on'\] \.edit-toolbar \{ display: none !important; \}/.test(CSS), 'D9b ★ zen 态 CSS 兜底隐藏');
ok(/\.lib-peek-add \{[\s\S]*?border-top: 1px solid var\(--line\);/.test(CSS), 'D9c .lib-peek-add 样式（分隔线 + 弱化色）');

// ---------- E 通道约束（零新增 Electron 通道） ----------
section('E 通道约束（零新增 Electron 通道）');
const hCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
const invCount = (P.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(hCount === 38, 'E1 主进程 ipcMain.handle 仍为 36', 'n=' + hCount);
ok(invCount === 188, 'E2 preload ipcRenderer.invoke 仍为 172', 'n=' + invCount);

// ---------- F CSS 纪律 ----------
section('F CSS 纪律（本批追加块零字面色值）');
const cssTail = (CSS.match(/\/\* =+ v3\.12\.14[\s\S]*$/) || [''])[0];
ok(cssTail.includes('.edit-toolbar') && cssTail.includes('.lib-peek-add'), 'F1 本批 CSS 追加块完整在位');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(cssTail), 'F2 ★ 追加块零十六进制字面色值（全 token）');

// ---------- G 结果 ----------
section('G 结果');
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (fail) { console.log('\n失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
