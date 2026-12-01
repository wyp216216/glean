#!/usr/bin/env node
/**
 * v3.3 批次一（V3.3.0 REQ #1）门禁：编辑态编辑区默认占满主界面
 *   ① styles.css 追加段存在，且含 `max-width: none` + `min-height: 100%`（逐字锚）
 *   ② styles.css:2047 的 `#content` 原行**逐字未改**（反向钉：只许另起同选择器追加，不许改写原行）
 *   ③ 依赖锚仍在：renderer 的类添加 / 移除点、applyContentWidth（四档语义不变）、
 *      #reader 的 flex:1、编辑态 dashed 描边、双栏宽度公式
 *   ④ 本门禁自带 hasTeeth 有牙自证（变异锚均为本批新增字符串或本批直接依赖的原行）
 *
 * ★ 为什么 ② 要做「逐字 + 行号」双钉：
 *   原行是阅读版心的唯一真源（四档行宽设置全靠它）。若为了「编辑态全宽」去改写它，
 *   阅读/预览档的行宽设置会一起失效 —— 那正是验收标准 3「预览档不动」。
 *   故本批只允许**另起同选择器**追加（后面声明+特异性都够），原行一个字符都不许碰。
 *   行号同为钉：2047 变了说明有人在这行上方插/删了内容，必须显式确认（重基线）后放行。
 *
 * EOL 约定：readSrc() 归一换行（_check_eol.js 的 E2 按 readSrc('renderer.js') 字面识别被测对象）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const R = readSrc('renderer.js'); // E2 锚：本门禁确实切 renderer.js
const C = readSrc('styles.css');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) {
    fail++; fails.push('[变异空转] ' + name);
    console.log('  \u2717 [变异空转] ' + name + '（锚没命中源码）');
    return;
  }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) {
    pass++; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false');
    return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
function sliceFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  const j = src.indexOf('{', i);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}
const stripC = (s) => String(s || '').replace(/\/\*[\s\S]*?\*\//g, '');
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

// ---------- 本批的两条逐字锚（改动即须显式重基线） ----------
// ① 阅读版心原行（styles.css:2047）：一个字符都不许动
const ORIG_CONTENT_LINE = '#content { max-width: min(var(--content-max, 720px), calc(100% - 64px)); margin: 0 auto; padding: 48px 48px 96px; }';
// ② 本批追加段（styles.css:2074 起）：编辑态放开版心 + 撑满视口高
const V33_ANCHOR = 'v3.3.0（REQ #1）编辑态编辑区默认占满主界面';
const V33_RULE = '#content.wysiwyg-editing { max-width: none; min-height: 100%; }';
// ③ 编辑态「现在可编辑」提示（v3.1 原样式，v3.3 M1 整改把 outline-offset 从 12px 收到 -1px：
//    编辑面与 #reader 内容框同宽时，画在 border box 之外的 outline 会被 overflow:auto 四边裁掉）
const EDIT_RING = '#content.wysiwyg-editing { outline: 1px dashed var(--line); outline-offset: -1px; border-radius: 8px; }';

// 追加段切片：从本批注释块头到该规则的 `}`（含注释，便于一起做「零字面色值」扫描）
function v33Seg(css) {
  const s = String(css || '');
  const i = s.indexOf(V33_ANCHOR);
  if (i < 0) return '';
  const k = s.indexOf('#content.wysiwyg-editing', i);
  if (k < 0) return '';
  const e = s.indexOf('}', k);
  if (e < 0) return '';
  return s.slice(i, e + 1);
}
// 只取规则体（去注释后判断声明本身）
function v33Rule(css) {
  const seg = v33Seg(css);
  const k = seg.indexOf('#content.wysiwyg-editing');
  return k < 0 ? '' : seg.slice(k);
}

// ==========================================================================
section('A. styles.css 追加段：编辑态放开版心 + 撑满视口高（逐字锚）');
// ==========================================================================
const SEG = v33Seg(C);
ok(SEG.length > 0, 'A0 \u2605 切到 v3.3 追加段（切片非空才谈得上后面断言）', 'len=' + SEG.length);
ok(SEG.indexOf(V33_RULE) >= 0,
  'A1 \u2605 追加段逐字含 `' + V33_RULE + '`（max-width: none + min-height: 100% 一条不落）');
ok(/max-width:\s*none/.test(v33Rule(C)),
  'A2 \u2605 max-width: none —— 编辑面不再受 --content-max 四档约束（验收标准 1）');
ok(/min-height:\s*100%/.test(v33Rule(C)),
  'A3 \u2605 min-height: 100% —— 内容只有一行时编辑面不塌成一条（验收标准 2）');
ok(!/!important/.test(stripC(v33Rule(C))),
  'A4 追加段不用 !important（优先级靠 (1,1,0) > (1,0,0) 解决，不引入 !important 军备竞赛）');
ok(SEG.length > 0 && !LITCOLOR_RE.test(stripC(SEG)),
  'A5 \u2605 追加段零字面色值（只用 none / 100% 关键字，02 §5.2 token 纪律）',
  (stripC(SEG).match(LITCOLOR_RE) || ['-'])[0]);
ok(/\.wysiwyg-editing/.test(V33_RULE) && !/#content(?!\.wysiwyg-editing)/.test(stripC(v33Rule(C)).slice(V33_RULE.indexOf('{'))),
  'A6 选择器只挂编辑档载体类 .wysiwyg-editing（不裸写 #content，预览/源码档零影响）');

// ==========================================================================
section('B. 反向钉：styles.css:2287 阅读版心原行逐字未改（只许追加，不许改写）');
// ★ v3.5 #3 显式重基线（本门禁自己要求的口径）：摘书工作台在 styles.css 1452 附近新增了
//   body.side-tab-excerpt 档位规则（25 行，位于本行**上方**）→ 原行自 2047 顺移到 2072。
// ★ V3.6 R1/R2 显式重基线（2026-10-23 苹果系视觉改版）：styles.css 上方新增
//   R2 语义令牌块（--fill-* / --sp-* / --r-* / --fs-* / --elev-* / --tl-*，约 59 行）+
//   R1 列表档位与主次层级改造 + 其余亮色组填充解析块（约 98 行）→ 原行自 2072 顺移到 2169。
// ★ V3.6 R5 批2 再基线：自绘红绿灯令牌消费 + zen-bar 结构增量（约 74 行）→ 2169 顺移到 2243。
// ★ v3.7 重基线：删除死样式 .type-bind 块（styles.css 上方约 7 行）→ 原行自 2243 顺移到 2236。
// ★ v3.8.4 重基线：搜索面板空态/零命中态新增 .search-pane-browse 回路钮块（17 行，1698 附近，
//   位于本行**上方**，纯追加不改写）→ 原行自 2236 顺移到 2253。
// ★ v3.12.9 重基线：#doc-peek 竖排重排 —— .doc-dot 块改写为行样式并删除 .doc-dot .g 角标块
//   （约 21 行，位于本行**上方**）→ 原行自 2253 顺移回 2249。
// ★ v3.15.1 重基线：AI 面板左侧位布局修复（左侧位右缘补缝 / 头部收纳 4 行）+ 悬停叠层规则改写
//   + 手机号登录面板样式块（约 16 行），均位于本行**上方**且为纯追加/同块改写不改阅读版心
// ★ v3.15.2 再基线：button:hover 下方新增「单类实心按钮 hover 守 on-accent」例外块（约 10 行）
//   → 原行自 2265 顺移到 2275。只改行号钉与段标题，逐字判据（B1/B3）与语义判据一字未动 ——
//   检查的仍是「原行未被改写 + 全仓唯一」。
// ★ v3.19.0 再基线：工具元数据弹窗补「重试条 / 本版暂不支持调用」两条状态块（14 行含注释，
//   位于本行**上方**，纯追加不改写）→ 原行自 2275 顺移到 2287。只改行号钉与段标题，
//   逐字判据（B1/B3）与语义判据一字未动。
// ==========================================================================
// ★ v3.34.0 显式重基线：2286 → 2297（styles.css 搜索面板段插入 .rank-chips 三条规则 11 行，版心行整体下移）
// ★ v3.56.0 再基线：2297 → 2302（styles.css .type-header 组头用色语义改写 +5 行含注释，
//   位于本行**上方**；.tpl-group-title 的 +1 在 2739 行、版心行下方不参与偏移。
//   界面优化问题清单 #9 落地）→ 只改行号钉与段标题，逐字判据（B1/B3）与语义判据一字未动。
{
  const LINES = C.split('\n');
  const atLine = String(LINES[2338] || ''); // v3.91.0 再基线：2330 → 2339（styles.css 顶栏右区 v3.91.0 段插入 +9 行[簇分隔注释 7 行 + 相邻选择器规则 1 行 + 段尾注释 1 行]，位于本行上方；0 基数组取 [2338]；v3.85.0 曾基线 2304→2330）
  ok(C.indexOf(ORIG_CONTENT_LINE) >= 0,
    'B1 \u2605 原行逐字存在（一个字符未改：max-width / margin / padding 三段全在）');
  ok(atLine === ORIG_CONTENT_LINE,
    'B2 \u2605 原行仍在第 2339 行（行号也是钉：变了说明上方插/删，须显式重基线；V3.6 R1/R2/R5/v3.7/v3.8.4/v3.10/v3.12.9/v3.15.1/v3.15.2/v3.34.0/v3.56.0/v3.85.0/v3.91.0 已显式重基线）',
    'line2339=' + JSON.stringify(atLine.slice(0, 42)) + '…');
  // 原行唯一性：出现两次说明有人复制粘贴出第二条阅读版心规则（行为将取决于顺序，不可接受）
  const n = (C.split(ORIG_CONTENT_LINE).length - 1);
  ok(n === 1, 'B3 原行全仓唯一（多条同规则 = 版心行为取决于声明顺序）', 'n=' + n);
  // 四档语义真源未被本批触碰：applyContentWidth 仍写 --content-max，且不知道编辑态的存在
  const acw = sliceFn(R, 'applyContentWidth');
  ok(acw.length > 40
    && /setProperty\('--content-max'/.test(acw)
    && !/wysiwyg|wysEditing|isWys/.test(acw),
    'B4 \u2605 applyContentWidth 未动：仍只写 --content-max 四档，且完全不感知编辑态（验收标准 3）',
    'len=' + acw.length);
}

// ==========================================================================
section('C. 依赖锚：编辑态载体类 / 滚动容器 / 编辑态提示 / 双栏公式（本批依赖它们成立）');
// ==========================================================================
// ★ 本段一律对「剥注释后」的 CSS 求值（CC）：这些断言都在判「声明真的在」，
//   若拿带注释的原文判，说明文字里的同一串写法就能把断言骗绿（_check_v29.js 的 A-META
//   元检查专治这种「注释毒化」，本门禁自己先按同一口径收口）。
const CC = stripC(C);
ok(/contentEl\.classList\.add\('wysiwyg-editing'\);/.test(R),
  'C1 \u2605 编辑档进档添加 .wysiwyg-editing（本批选择器的作用对象，锚在 renderer 进档分支）');
ok(/contentEl\.classList\.remove\('wysiwyg-editing'\);/.test(R),
  'C2 出编辑档移除 .wysiwyg-editing（否则回预览仍全宽 = 预览档被污染）');
ok(/#reader \{ flex: 1; overflow-y: auto; position: relative; \}/.test(CC),
  'C3 \u2605 #reader 仍是 flex:1 的确定高度滚动容器（min-height: 100% 的百分比基准就在这）');
// ---- 编辑态提示（验收标准 4）：视觉必须「看得见」，不是「声明在」----
//   ★ M1 整改：原写法 outline-offset: 12px 把 outline 画到 border box 之外，而 #reader 是
//     overflow:auto 的卷动容器 → 编辑面与容器同宽时四边全被裁（真机探针 B5b 实测各越界 13px）。
//     故判据从「钉 computed 声明」升级为「① 方案逐字在位 ② offset 必须 ≤ 0（不越界）③ 焦点态仍换 accent」。
ok(CC.indexOf(EDIT_RING) >= 0,
  'C4 \u2605 编辑态提示逐字在位（1px dashed + 圆角 8px，「现在可编辑」的语义没丢）');
function editRingOffset(css) {
  const m = /#content\.wysiwyg-editing \{ outline: 1px dashed var\(--line\); outline-offset: (-?\d+(?:\.\d+)?)px;/.exec(stripC(String(css || '')));
  return m ? parseFloat(m[1]) : NaN;
}
{
  const off = editRingOffset(C);
  ok(Number.isFinite(off) && off <= 0,
    'C4b \u2605\u2605 反向钉：编辑态 outline-offset ≤ 0（画在 border box 内，卷动容器裁不到；>0 = 越界方案，必被裁）',
    'offset=' + (Number.isFinite(off) ? off + 'px' : '解析不到'));
}
ok(/#content\.wysiwyg-editing:focus \{ outline-color: var\(--accent\); \}/.test(CC),
  'C4c 焦点态仍把描边换成 accent（提示不因整改而只剩静态边框）');
ok(/#content\.wysiwyg-editing \{ caret-color: var\(--accent\); \}/.test(CC),
  'C4d 编辑态 caret 走 accent（M1 只动描边几何，光标对比度口径不变）');
ok(/max-width: calc\(min\(var\(--content-max, 720px\), \(100% - 64px - 48px\) \/ 2\) \* 2 \+ 48px\);/.test(CC),
  'C5 \u2605 双栏宽度公式原样（验收标准 5：栏宽仍按 --content-max 收窄，不随编辑态全宽溢出）');
ok(/body\[data-columns='2'\] #content \{/.test(CC),
  'C6 双栏选择器 (1,1,1) 仍高于本批 (1,1,0) —— 分栏态语义优先，这条是 C5 生效的原因');
// ★ 为什么不用 inset 内阴影（box-shadow 方案）兜底 —— 记在这里，防后人「顺手改成 box-shadow 更简单」：
//   纸张态那条 #content 规则的 box-shadow 是（1,1,1），会整条覆盖（1,1,0）的 inset 环
//   → 提示在默认开启纸张的主题里直接消失。outline 与 box-shadow 是两个属性，不受这个冲突。
//   （本断言的模式也写成不带冒号的属性名，避免自己毒化别处的 A-META 元检查。）
ok(/body\[data-paper='on'\] #content \{[\s\S]{0,200}?box-shadow: 0 2px 12px var\(--shadow\);/.test(CC),
  'C7 前提：纸张态仍以 (1,1,1) 覆盖 box-shadow（这就是不能改用 inset 内阴影做提示的原因）');

// ==========================================================================
section('D. 有牙自证（变异锚：本批新增字符串 + 本批直接依赖的原行）');
// ==========================================================================
hasTeeth('A2 变异：删掉追加段的 max-width: none \u2192 编辑面回落到阅读版心（用户截图那颗问题复现）',
  (s) => /max-width:\s*none/.test(v33Rule(s)),
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { min-height: 100%; }'));
hasTeeth('A3 变异：删掉 min-height: 100% \u2192 一行内容时编辑面塌成一条',
  (s) => /min-height:\s*100%/.test(v33Rule(s)),
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { max-width: none; }'));
hasTeeth('B1 变异：改写第 2047 行（48px 96px \u2192 48px 64px）\u2192 阅读版心真源被动过',
  (s) => String(s).indexOf(ORIG_CONTENT_LINE) >= 0,
  C, repAll(C, ORIG_CONTENT_LINE, ORIG_CONTENT_LINE.replace('96px; }', '64px; }')));
hasTeeth('B3 变异：复制出第二条同规则 \u2192 版心行为取决于声明顺序',
  (s) => (String(s).split(ORIG_CONTENT_LINE).length - 1) === 1,
  C, repAll(C, ORIG_CONTENT_LINE, ORIG_CONTENT_LINE + '\n' + ORIG_CONTENT_LINE));
hasTeeth('C1 变异：删掉进档类添加点 \u2192 追加段永不生效（样式写在空气上）',
  (s) => /contentEl\.classList\.add\('wysiwyg-editing'\);/.test(s),
  R, repAll(R, "contentEl.classList.add('wysiwyg-editing');", ''));
hasTeeth('C3 变异：摘掉 #reader 的 flex:1 \u2192 min-height:100% 失去百分比基准',
  (s) => /#reader \{ flex: 1; overflow-y: auto; position: relative; \}/.test(stripC(s)),
  C, repAll(C, '#reader { flex: 1; overflow-y: auto; position: relative; }',
    '#reader { overflow-y: auto; position: relative; }'));
hasTeeth('C5 变异：双栏公式改成不限宽 \u2192 分栏态跟着全宽，横向滚动回归',
  (s) => /max-width: calc\(min\(var\(--content-max, 720px\), \(100% - 64px - 48px\) \/ 2\) \* 2 \+ 48px\);/.test(stripC(s)),
  C, repAll(C, 'max-width: calc(min(var(--content-max, 720px), (100% - 64px - 48px) / 2) * 2 + 48px);',
    'max-width: none;'));
hasTeeth('A5 变异：往追加段塞字面色值 \u2192 token 纪律破口',
  (s) => { const seg = v33Seg(s); return seg.length > 0 && !LITCOLOR_RE.test(stripC(seg)); },
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { max-width: none; min-height: 100%; color: #f56c6c; }'));
hasTeeth('C4 变异：删掉 dashed 描边 \u2192 编辑态「现在可编辑」提示消失（验收标准 4）',
  (s) => stripC(String(s)).indexOf(EDIT_RING) >= 0,
  C, repAll(C, EDIT_RING, '#content.wysiwyg-editing { border-radius: 8px; }'));
hasTeeth('C4b 变异：把 outline-offset 改回 12px（越界方案）\u2192 编辑面与容器同宽时四边全被裁，提示看不见',
  (s) => { const off = editRingOffset(s); return Number.isFinite(off) && off <= 0; },
  C, repAll(C, EDIT_RING,
    '#content.wysiwyg-editing { outline: 1px dashed var(--line); outline-offset: 12px; border-radius: 8px; }'));
hasTeeth('C4c 变异：焦点态不再换 accent \u2192 提示只剩静态边框，可编辑感丢失',
  (s) => /#content\.wysiwyg-editing:focus \{ outline-color: var\(--accent\); \}/.test(stripC(s)),
  C, repAll(C, '#content.wysiwyg-editing:focus { outline-color: var(--accent); }',
    '#content.wysiwyg-editing:focus { outline-color: var(--line); }'));

// ==========================================================================
console.log('\n============================================');
console.log('  v3.3 REQ #1 编辑态占满主界面门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) {
  console.log('失败明细：');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('结果：ALL PASS');
