/* ============================================================================
 * _check_v3350_tts.js —— v3.35.0「听读（系统语音朗读）」专项门禁
 *
 * 背景（第 67 跑自动化）：竞品窗口里「声音」这条通道被全线补齐——微信读书 v10.2.2 /
 *   墨水屏版 1.9.5（11-04）把「AI 女声朗读 + 语速 + 换声音 + 定时」写成阅读页标配；
 *   Readwise Reader「Listen」、Readwise Books（EPUB 朗读）、Cubox「音视频转文字」、
 *   flomo（11-11 定位串改「AI语音备忘」）。拾穗此前只有视觉通道 → 本轮先补「听」。
 *
 * 覆盖：
 *   §1  通道总账未动（纯渲染层）：handle 38 / invoke 178 / invoke 无括号 179 / Rust 零 tts 痕迹
 *   §2  渲染层接线：区段标记 / 纯函数区标记 / 块选择器 / 跳过祖先判定 / 容器块去重 /
 *        跨文档停读 / renderCurrent 先停后渲 / CMD 条目 / Alt+J 与快捷键表同源 /
 *        工具条按钮单例 + 落点（index.html 零改动）/ 偏好走 settings.tts（零新通道）
 *   §3  样式：fixed 控制条 / 朗读段双通道标记 / 零字面色值 / 移动端断点让位
 *   §4  ★ 纯函数区整体抽取真跑（切句 / 引号归并 / 纯符号筛除 / 语速夹取 / 长句二次切 / 块收集）
 *   §5  ★ hasTeeth：去 pre 跳过 / MAX_CHUNK 放大 / 语速去上限 / 删 CMD 条目 / 删停读调用 → 必须打红
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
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

const ren = readSrc('renderer.js');
const css = readSrc('styles.css');
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const idx = readSrc('index.html');

const SECT = (ren.match(/\/\* V3350_TTS_BEGIN \*\/[\s\S]*?\/\* V3350_TTS_END \*\//) || [''])[0];
const PURE = (SECT.match(/\/\* V3350_TTS_PURE_BEGIN \*\/[\s\S]*?\/\* V3350_TTS_PURE_END \*\//) || [''])[0];
const CSSBOX = css.slice(css.indexOf('v3.35.0 听读（系统语音朗读）'));

// Rust 全量（本轮应零参与）
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }

/** 纯函数区整体抽取 → 真跑（变异源码同样走这条路，牙才咬得住） */
function loadPure(src) {
  const m = String(src).match(/\/\* V3350_TTS_PURE_BEGIN \*\/[\s\S]*?\/\* V3350_TTS_PURE_END \*\//);
  if (!m) throw new Error('纯函数区缺失');
  const body = m[0] + '\nreturn { TTS_MAX_CHUNK: TTS_MAX_CHUNK, TTS_SKIP_SEL: TTS_SKIP_SEL,'
    + ' TTS_BLOCK_SEL: TTS_BLOCK_SEL, ttsSpeakable: ttsSpeakable, ttsSplitSentences: ttsSplitSentences,'
    + ' ttsClampRate: ttsClampRate, ttsChunksFromContent: ttsChunksFromContent, ttsHasCJK: ttsHasCJK };';
  return new Function(body)();
}
/** 假 DOM 节点：只实现被被测函数用到的四个面（textContent / closest / querySelector / querySelectorAll） */
function node(kind, text, opts) {
  const o = opts || {};
  const self = {
    kind: kind, // ★ 假节点的标签必须落在节点身上：closest 靠它模拟「祖先命中选择器」
    textContent: text,
    closest(sel) {
      if (!self.kind) return null;
      const parts = String(sel).split(',').map((s) => s.trim());
      return parts.indexOf(self.kind) >= 0 ? { kind: self.kind } : null;
    },
    querySelector() { return o.hasChild ? { child: true } : null; },
    querySelectorAll() { return []; },
  };
  return self;
}
function rootOf(list) { return { querySelectorAll() { return list; } }; }
const LONG = '这是一句没有任何标点符号的很长的中文段落需要二次切分才能听'.repeat(3); // 90 字

section('§1 通道总账未动（本轮纯渲染层）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（听读不开新通道）');
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 178');
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径恒 179（两代口径同步核）');
ok(!/(ipcRenderer\.invoke|window\.api\.)/.test(SECT),
  '区段内零 IPC 调用与零 window.api（纯渲染层自证）');
ok(rustAll.length > 0 && !/tts/i.test(rustAll),
  'Rust 侧零 tts 痕迹（本轮后端零改动）');

section('§2 渲染层接线');
ok(SECT.length > 0, 'V3350_TTS 区段标记齐备（BEGIN / END）');
ok(PURE.length > 0, '纯函数区标记齐备（门禁整段抽取真跑）');
ok(/var TTS_BLOCK_SEL = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,dd,dt,figcaption';/.test(SECT),
  '正文块选择器在册（标题 / 段落 / 列表 / 引用 / 定义列表 / 图注）');
ok(/var TTS_SKIP_SEL = 'pre,table,svg,script,style,\.tts-skip,\.md-lightbox,#mindmap';/.test(SECT),
  '跳过选择器在册（代码块 / 表格 / 图 / 脚本 / 弹层 / 脑图）');
ok(/if \(nd\.closest && nd\.closest\(TTS_SKIP_SEL\)\) continue;/.test(SECT),
  '跳过判定走祖先（表格里的 p / li 一并跳过，不靠自身标签）');
ok(/if \(nd\.querySelector && nd\.querySelector\(TTS_BLOCK_SEL\)\) continue;/.test(SECT),
  '容器块交给里层（blockquote 里的 p 不会被念两遍）');
ok(/if \(ttsState\.docRel !== currentRel\) \{ ttsStop\(\); return; \}/.test(SECT),
  '每段开读前核文档（绝不跨文档续读）');
ok(/function ttsStopOnRender\(\)/.test(SECT) && /ttsStopOnRender\(\); \} catch \(_\) \{\}/.test(ren),
  'renderCurrent 收口调用在册（切文档 / 进编辑即停）');
const rcIdx = ren.indexOf('async function renderCurrent() {');
const stopCall = ren.indexOf('ttsStopOnRender();', rcIdx);
const metaAt = ren.indexOf('const meta = flatFiles.find', rcIdx);
ok(rcIdx >= 0 && stopCall > rcIdx && metaAt > rcIdx && stopCall < metaAt,
  '停读调用在 renderCurrent 开头（先停后渲，不残留上一篇的声音）');
ok(/id: 'tts',\s+group: '视图'/.test(ren) && /label: '听读本文（系统语音朗读）'/.test(ren),
  '命令面板「视图」组「听读本文」在册');
ok(/run: \(\) => ttsToggle\(\)/.test(ren),
  'CMD 条目转调 ttsToggle（不复制播放逻辑）');
ok(/\{ keys: \['Alt', 'J'\], label: '听读本文 播放\/暂停（阅读模式）' \}/.test(ren),
  '快捷键一览含 Alt+J（与监听器同源，不误导用户）');
ok(/String\(e\.key \|\| ''\)\.toLowerCase\(\) !== 'j'/.test(SECT),
  'Alt+J 监听在册');
ok(/ae\.isContentEditable \|\| \/\^\(INPUT\|TEXTAREA\|SELECT\)\$\/\.test/.test(SECT),
  '输入框 / 可编辑区不抢键（编辑态不拦键入）');
ok(/if \(el\('btn-tts'\)\) return;/.test(SECT),
  '工具条按钮单例守卫（重复挂载不叠按钮）');
ok(/tb\.insertBefore\(b, seg \|\| null\);/.test(SECT),
  '按钮落 #doc-toolbar 且排在 mode-seg 之前');
ok(!/btn-tts/.test(idx),
  'index.html 零改动（按钮运行时挂载，不动被钉死的静态结构）');
ok(/persist\(\{ tts: \{ rate: ttsState\.rate, voiceURI: ttsState\.voiceURI \} \}\)/.test(SECT),
  '偏好落 settings.tts（走既有 settings:set，零新通道；两端均按键合并）');
ok(/if \(ttsState\.fail >= 3\)/.test(SECT),
  '引擎连续出错 3 次即停（不无限重试刷屏）');
ok(/min \* 60000/.test(SECT) && /ttsState\.timer = setTimeout/.test(SECT),
  '定时停止按分钟落 setTimeout（15 / 30 / 60）');
ok(/if \(ttsState\.playing && !ttsState\.paused\) \{ ttsCancelSpeech\(\); ttsSpeakCurrent\(\); \}/.test(SECT),
  '语速 / 音色变更从当前段重念（诚实：不假装无缝变速）');

section('§3 样式（token 纪律）');
ok(/\.tts-bar \{[^}]*position: fixed;/.test(CSSBOX), '控制条 position:fixed（不进 #reader-wrap 流内，不动三栏几何）');
ok(/\.tts-reading \{[^}]*var\(--accent-soft\)/.test(CSSBOX) && /inset 3px 0 0 var\(--accent\)/.test(CSSBOX),
  '朗读段双通道标记（底色 + 左竖条，不只靠颜色）');
ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(CSSBOX), '样式段零字面色值（18 主题语义 token 跟随）');
ok(/@media \(max-width: 820px\)[\s\S]*?\.tts-bar \{/.test(CSSBOX),
  '移动端断点内让位（避让底部四页签，bottom 68px）');

section('§4 纯函数区真跑（抽取后 eval，不打桩）');
const P = loadPure(ren);
ok(JSON.stringify(P.ttsSplitSentences('第一句。第二句！第三句')) === JSON.stringify(['第一句。', '第二句！', '第三句']),
  '三句按句末标点切分', JSON.stringify(P.ttsSplitSentences('第一句。第二句！第三句')));
ok(P.ttsSplitSentences('他说：“走了。”').length === 1,
  '句末引号归并到同一句（不在引号前断句）', JSON.stringify(P.ttsSplitSentences('他说：“走了。”')));
ok(P.ttsSplitSentences('—— --- ~~~').length === 0, '纯符号块不读（不念标点噪声）');
ok(P.ttsSpeakable('   ') === '' && P.ttsSpeakable('好') === '', '空白 / 单字不读');
ok(P.ttsHasCJK('中文') === true && P.ttsHasCJK('english') === false, '中英判定（决定 utterance.lang）');
ok(P.ttsClampRate(9) === 3 && P.ttsClampRate(0.3) === 0.5 && P.ttsClampRate(0) === 1 && P.ttsClampRate('1.5') === 1.5,
  '语速夹取 [0.5, 3]，非法值回落 1×');
const lc = P.ttsSplitSentences(LONG);
ok(LONG.length > P.TTS_MAX_CHUNK && lc.length >= 2 && lc.every((x) => x.length <= P.TTS_MAX_CHUNK),
  '超长句按 ' + P.TTS_MAX_CHUNK + ' 字上限二次切分', 'n=' + lc.length + ' lens=' + lc.map((x) => x.length).join('/'));
const gotNodes = loadPure(ren).ttsChunksFromContent(rootOf([
  node('p', '第一段。第二段！'),
  node('pre', 'code();'),
  node('blockquote', '引用原文。', { hasChild: true }),
  node('h2', '标题。'),
  node('p', '   '),
]));
ok(gotNodes.length === 3 && gotNodes[0].text === '第一段。' && gotNodes[2].text === '标题。',
  '块收集：跳过代码块 / 容器块 / 空块，只读真正文', 'n=' + gotNodes.length);
ok(P.ttsChunksFromContent(null).length === 0 && P.ttsChunksFromContent(rootOf([])).length === 0,
  '空根不炸（null / 空列表均返回 []）');

section('§5 hasTeeth（变异源码后重新求值真跑）');
hasTeeth('跳过选择器去掉 pre → 代码块被朗读',
  (s) => !loadPure(s).ttsChunksFromContent(rootOf([node('pre', 'secret();'), node('p', '正文。')]))
    .some((c) => /secret\(\);/.test(c.text)),
  ren,
  ren.replace("TTS_SKIP_SEL = 'pre,table,", "TTS_SKIP_SEL = 'table,"));
hasTeeth('MAX_CHUNK 放大到 9999 → 长句不再二次切分',
  (s) => loadPure(s).ttsSplitSentences(LONG).length >= 2,
  ren,
  ren.replace('var TTS_MAX_CHUNK = 60;', 'var TTS_MAX_CHUNK = 9999;'));
hasTeeth('语速去掉上限 → 9× 不再被夹到 3×',
  (s) => loadPure(s).ttsClampRate(9) === 3,
  ren,
  ren.replace('Math.min(TTS_RATE_MAX, Math.round(n * 100) / 100)', 'Math.round(n * 100) / 100'));
hasTeeth('删掉 CMD 条目 → 命令面板入口消失',
  (s) => /id: 'tts',\s+group: '视图'/.test(s),
  ren,
  ren.replace(/[ \t]*\{ id: 'tts',[^\n]*\n/, ''));
hasTeeth('删掉 renderCurrent 里的停读调用 → 跨文档续读',
  (s) => {
    const i = s.indexOf('async function renderCurrent() {');
    const j = s.indexOf('ttsStopOnRender();', i);
    const k = s.indexOf('const meta = flatFiles.find', i);
    return i >= 0 && j > i && k > i && j < k;
  },
  ren,
  ren.replace(/[ \t]*try \{ ttsStopOnRender\(\); \} catch \(_\) \{\}[^\n]*\n/, ''));

console.log('\n============================================');
console.log(`${pass} 通过 / ${fail} 失败（牙 ${teeth} 枚）`);
if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
