#!/usr/bin/env node
// =============================================================================
// _check_v3124_bugfix.js — v3.12.4 真机测试修复批（2026-11-06《测试Bug整理》5 条）
//   BUG-01 两个文档入口 tooltip 语义化
//   BUG-02 doclist 悬停/点击弹 #doc-peek + 渲染集归一「文档列表紧贴文档库」
//   BUG-03 功能档自动切库不再被「临时场景未恢复」弹窗拦截
//   BUG-04 待办侧栏新建钮 + 待办/摘书空态引导卡（CTA）
//   BUG-05 阅读态选区浮条 #read-selbar（摘录/复制/问 AI）
// =============================================================================
'use strict';
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0; const fails = [];
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; fails.push(msg); console.log('  ✗ ' + msg); } };
const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const R = readSrc('renderer.js');

// —— 有牙自证：pristine=true 且 mutated=false 才算咬住 ——
const teeth = (pred, src, from, to, msg) => {
  const pristine = pred(src);
  const mutated = pred(src.split(from).join(to));
  ok(pristine && !mutated, msg + '（牙口 pristine=' + pristine + ' mutated=' + mutated + '）');
};

console.log('\n========== A BUG-01 tooltip 语义化 ==========');
// v3.12.7（第三轮 #5）：tooltip 全面改短句（用户拍板「像『切换文档库』那样的短样式」）。
//   BUG-01 的可区分性诉求由短名本身承接：文档库 / 文档列表 两名仍一眼可分。
ok(/title: '文档库'/.test(R), 'A1 docs title = 短句「文档库」（v3.12.7 #5）');
ok(/title: '文档列表'/.test(R), 'A2 doclist title = 短句「文档列表」（v3.12.7 #5）');

console.log('\n========== B BUG-02 doclist 气泡 + 相邻归一 ==========');
ok((R.match(/if \(t\.id === 'doclist'\) \{\n      b\.addEventListener\('mouseenter', \(\) => openDocPeek\(b\)\);/) || []).length === 1,
  'B1 doclist 悬停 → openDocPeek（与 docs 同款交互）');
ok(/if \(t\.id === 'doclist'\) toggleDocPeekByClick\(b\);/.test(R), 'B2 doclist 点击 → toggleDocPeekByClick（docs 行逐字钉样保留）');
teeth(
  (src) => /const ids = def\.railOrder\.filter\(\(id\) => hidden\.indexOf\(id\) < 0[\s\S]{0,400}?ids\.splice\(ids\.indexOf\('docs'\) \+ 1, 0, 'doclist'\);/.test(src),
  R, "ids.splice(ids.indexOf('docs') + 1, 0, 'doclist');", "// norm-removed",
  'B3 ★ 渲染集归一：doclist 恒紧贴 docs（消费的是归一后 key；v3.12.6 起谓词容忍 retired 过滤续行）');

console.log('\n========== C BUG-03 自动切库不弹临时场景窗 ==========');
ok(/if \(!_light && sessionSceneOverride && sessionSceneOverride !== sceneOfLib\(id\)\) \{/.test(R),
  'C1 switchLibrary 临时场景确认加 !_light 门（用排队前快照，不用会被复位的全局 fnLibAutoSwitch）');
ok(/临时切到「/.test(R) && /还没恢复/.test(R), 'C2 询问文案保留（手动切库路径语义不变）');
teeth(
  (src) => /if \(!_light && sessionSceneOverride/.test(src),
  R, '!_light && sessionSceneOverride', '!_light2 && sessionSceneOverride',
  'C3 ★ 自动切库放行的判据真的被消费');

console.log('\n========== D BUG-04 待办/摘书 写入口与空态 ==========');
ok(/menuAdd\.className = 'task-new task-menu-new';/.test(R) && /openTaskComposer\(menuAdd, taskWbEl\)/.test(R),
  'D1 待办侧栏菜单顶部「＋ 新建任务」（同一 openTaskComposer 收口）');
teeth(
  (src) => /frag\.appendChild\(mkEmptyGuide\(\{\n        icon: st === 'done' \? '✅'/.test(src) && /onCta: \(\) => \{ todoWbPage = 'list'; openTaskComposer\(null, taskWbEl\); \},/.test(src),
  R, "openTaskComposer(null, taskWbEl); },\n      }));", "// x",
  'D2 ★ 待办空态引导卡 CTA 就地唤起新建（消费 todoWbPage/openTaskComposer）');
teeth(
  (src) => /title: '还没有摘抄与摘录',/.test(src) && /cta: '＋ 新建摘抄',/.test(src) && /await newFile\('', \{ typeKey: 'note' \}\); if \(settings\.sideTab === 'excerpt'\) renderExcerptPane\(\);/.test(src),
  R, "cta: '＋ 新建摘抄',", "cta: '',",
  'D3 ★ 摘书空态引导卡 CTA → 新建摘抄（newFile note 模板）');
ok(/const filtered = !!\(exFilter\.q \|\| exFilter\.tag/.test(R), 'D4 摘书空态区分「筛选无结果」与「真的空」');

console.log('\n========== E BUG-05 阅读态选区浮条 ==========');
ok(/\/\* V3124_READSEL_BEGIN \*\//.test(R) && /\/\* V3124_READSEL_END \*\//.test(R), 'E1 区段标记在位');
// v3.15.5 加强：阅读根改由 readSelRootEl() 决定（预览档=#content 原口径不变；分栏预览=#preview-pane）
ok(/function readSelInfo\(\) \{[\s\S]*?if \(!currentRel \|\| !contentEl\) return null;[\s\S]*?const rootEl = readSelRootEl\(\);[\s\S]*?if \(!rootEl\) return null;/.test(R),
  'E2 判据：有文档 + 有容器 + 阅读根由 readSelRootEl 决定（v3.15.5 加强）');
ok(/function readSelRootEl\(\) \{[\s\S]*?if \(isPreview\(\)\) return contentEl;[\s\S]*?if \(previewPaneOn\(\)\) return previewPaneEl;[\s\S]*?return null;/.test(R),
  'E2b ★ v3.15.5 阅读面根唯一真源：预览档=#content / 分栏开=#preview-pane / 其余=null');
ok(/if \(typeof window === 'undefined' \|\| !window\.getSelection\) return null;/.test(R),
  'E3 vm stub 无 getSelection → 静默（门禁环境不炸）');
ok(/mk\('❝ 摘录', [\s\S]*?excerptFromReadingSel\);[\s\S]*?mk\('⧉ 复制', [\s\S]*?copyReadingSel\);[\s\S]*?mk\('✦ 问 AI', [\s\S]*?askAiAboutReadingSel\);/.test(R),
  'E4 三动作：摘录 / 复制 / 问 AI');
teeth(
  (src) => /res = await window\.api\.excerptsCreate\(\{ libraryId: activeLibId, content: text, sourceDocId: currentRel, sourceAnchor: '' \}\);/.test(src),
  R, "content: text, sourceDocId: currentRel, sourceAnchor: ''", "content: text, sourceDocId: currentRel, sourceAnchor: 'x'",
  'E5 ★ 阅读态摘录走 excerptsCreate 表通道（与编辑态右键同源）');
// v3.15.5 加强：比较对象从 contentEl 换成阅读根 rootEl（编辑器选区不误弹的口径不变）
ok(/while \(cur\) \{ if \(cur === rootEl\) \{ inside = true; break; \} cur = cur\.parentNode; \}/.test(R),
  'E6 选区锚点必须落在当前阅读根子树内（编辑器选区不误弹；v3.15.5 加强）');
ok(/document\.addEventListener\('mouseup', \(\) => \{ if \(isPreview\(\) \|\| previewPaneOn\(\)\) setTimeout\(syncReadSelbar, 0\); \}\);/.test(R),
  'E7 mouseup 触发（预览档 || 分栏预览开；v3.15.5 加强）');
ok(/document\.addEventListener\('scroll', hideReadSelbar, true\);/.test(R) && /window\.addEventListener\('blur', hideReadSelbar\);/.test(R),
  'E8 滚动 / 失焦收口');
ok(/bar\.addEventListener\('mousedown', \(e\) => \{ e\.preventDefault\(\); \}\);/.test(R),
  'E9 浮条容器 preventDefault（点按钮不塌选区，与 #selbar 同款）');
ok(/if \(!rect \|\| \(!rect\.width && !rect\.height\)\) \{ hideReadSelbar\(\); return; \}/.test(R),
  'E10 零尺寸 rect 防御（display:none 子树选区不弹错位）');

console.log('\n========== F 样式与纪律 ==========');
const S = readSrc('styles.css');
ok(/\.read-selbar \{/.test(S) && /\.read-selbar\.hidden \{ display: none !important; \}/.test(S), 'F1 .read-selbar 样式 + hidden !important');
ok(!/#[0-9a-fA-F]{3,6}\b/.test(S.slice(S.indexOf('v3.12.4（真机测试修复批'))), 'F2 v3.12.4 追加段零字面 hex（token 派生）');
ok(/\.task-menu-new \{/.test(S), 'F3 .task-menu-new 间距样式');

console.log('\n----------------------------------------');
console.log('v3.12.4 测试修复批门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
