'use strict';
/* ============================================================================
 * _check_v3129_fix.js —— v3.12.9 真机反馈批（若云老师 2026-11-07）门禁
 *
 * 三件事：
 *   #1 「文档」浮层 #doc-peek 重排：首字圆点横排 → 竖排完整标题列表（对齐 #rail-lib-peek 排列）。
 *   #2 主面板污染根修：syncStudioMain 尾部复活 #empty-state 前必须问 mainAreaOwned()——
 *      switchLibrary 清 currentRel 后，每次 setView/updateOverview 尾部都会无条件复活
 *      「从左侧选择一篇文档开始阅读」，盖在任务/摘书工作台主区上（用户多次反馈的残留）。
 *   #3 tooltip 残影根修：rail innerHTML='' 重建会丢掉悬停中的旧钮（脱离文档树的元素
 *      不会再派发 mouseout）→ tipShow 拒绝对已销毁目标弹出 + mouseover 前置回收已销毁目标。
 *
 * 读源一律 fs 直读（不走 readSrc('renderer.js') 门禁计数），不触发 _check_eol rendererChks 重基线。
 * 有牙自证 4 处：C1 污染守卫拆除 / C2 tipShow 守卫拆除 / C3 mouseover 守卫拆除 / C4 圆点回潮。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');
const between = (s, a, b) => { const i = s.indexOf(a); if (i < 0) return ''; const j = s.indexOf(b, i + a.length); return j < 0 ? '' : s.slice(i, j + b.length); };

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const R = norm(readSrc('renderer.js'));
const S = norm(readSrc('styles.css'));

// —— 判据（纯函数：同一套判据既跑原样也跑变异体，有牙自证才成立）——
const PEEK = () => between(R, 'function renderDocPeek() {', '\n}\n');
const A1 = (s) => /if \(!currentRel && !ovVisible\(\) && !mindmapOpen && !isWritable\(\) && !mainAreaOwned\(\)\) emptyEl\.style\.display = '';/.test(s);
const A2 = (s) => /function tipShow\(target\) \{[\s\S]{0,420}?if \(target && target\.isConnected === false\) return;/.test(s);
const A3 = (s) => /if \(tipTarget && tipTarget\.isConnected === false\) tipHide\(\);\n    const t = e\.target\.closest\('\[title\], \[data-tip\]'\);/.test(s); // 上下文锚：mouseover 守卫后紧随 closest 行（mousemove 守卫后是 });，不串）
const A3N = (s) => s.split("if (tipTarget && tipTarget.isConnected === false) tipHide();").length - 1 === 2; // mouseover + mousemove 双挂
// v3.98.0 重基线：竖排完整标题从 dot.textContent 改为 top.appendChild(createTextNode(t||'（无标题）'))
//   （气泡条目两行化：首行 file 图标+标题，次行 folder 图标+dirRel）。防「回潮成首字圆点」意图不变。
const A4 = (s) => { const p = between(s, 'function renderDocPeek() {', '\n}\n'); return /top\.appendChild\(document\.createTextNode\(t \|\| '（无标题）'\)\);/.test(p) && p.indexOf('Array.from(t)[0]') < 0 && p.indexOf("'▾'") < 0; };
const A5 = (s) => { const blk = between(s, '.doc-peek {', '\n}'); return /display: block;/.test(blk) === false && blk.indexOf('flex-wrap') < 0 && blk.indexOf('padding: 6px;') >= 0; };
// v3.98.0 重基线：ellipsis 从 .doc-dot 块下移到 .peek-dot-top,.peek-dot-sub 块（防两行被压成一行）
const A6 = (s) => { const blk = between(s, '.peek-dot-top,', '\n}'); return /display: block;/.test(blk) && /text-overflow: ellipsis;/.test(blk) && /\.doc-dot \{[\s\S]{0,400}?text-align: left;/.test(s); };
const A7 = (s) => s.indexOf('.doc-dot .g {') < 0; // 退役 CSS 零残留（v216 M5-a R6 锚已迁 .doc-dot.on）

console.log('===== v3.12.9：doc-peek 竖排 / 主面板污染根修 / tooltip 残影守卫 门禁 =====');

section('A 判据本体');
ok(A1(R), 'A1 syncStudioMain 复活 #empty-state 前问 mainAreaOwned()（污染根修）');
ok(A2(R), 'A2 tipShow 拒绝对已销毁目标弹出（isConnected === false 早退）');
ok(A3(R), 'A3 mouseover 前置回收已销毁的 tipTarget（否则残影挂到下一次悬停）');
ok(A3N(R), 'A3b mousemove 同款守卫双挂（mouseover 只在跨元素边界派发；同元素内滑动只有 mousemove）');
ok(A4(R), 'A4 #doc-peek 竖排完整标题（createTextNode 全名；首字截取 / ▾ 角标零残留；v3.98.0 两行化）');
ok(A5(S), 'A5 .doc-peek 竖排布局（flex-wrap 网格流已退役，padding 6px 对齐浮层族）');
ok(A6(S), 'A6 .doc-dot 行化（display:block + 左对齐 + 子 span ellipsis，与 .lib-peek-item 同构）');
ok(A7(S), 'A7 退役 CSS 零残留（.doc-dot .g 组末角标规则已删）');

section('B 接线');
ok(R.split(" && !mainAreaOwned()) emptyEl.style.display = '';").length - 1 === 1,
  'B1 污染守卫恰一处（syncStudioMain 唯一复活点，不散落第二处）');
ok(R.split("top.appendChild(document.createTextNode(t || '（无标题）'));").length - 1 === 1, 'B2 竖排标题行恰一处（renderDocPeek 唯一渲染点；v3.98.0 两行化）');

section('C 有牙自证（4 处变异：原样 PASS / 变异 FAIL）');
{
  // C1：拆掉 mainAreaOwned 守卫（= 本次修的 bug 原状）
  const M1 = R.replace(" && !mainAreaOwned()) emptyEl.style.display = '';", ") emptyEl.style.display = '';");
  ok(A1(R) && !A1(M1), 'C1 变异1：删 && !mainAreaOwned() → A1 必红（切库后进工作台空态又盖回主区）');

  // C2：tipShow 守卫拆除（残影回潮 · 待定时器路径）
  const M2 = R.replace('if (target && target.isConnected === false) return;', 'if (false) return;');
  ok(A2(R) && !A2(M2), 'C2 变异2：tipShow 守卫拆除 → A2 必红（悬停中按钮被重建销毁后定时器仍弹残影）');

  // C3：mouseover 守卫拆除（残影回潮 · 移动路径）—— 变异带上文锚，只拆 mouseover 那一处
  const M3 = R.replace("if (tipTarget && tipTarget.isConnected === false) tipHide();\n    const t = e.target.closest", "void 0;\n    const t = e.target.closest");
  ok(A3(R) && !A3(M3), 'C3 变异3：mouseover 守卫拆除 → A3 必红（移入无 title 区永远不触发收起）');

  // C5：mousemove 守卫拆除（同元素内滑动路径失守）
  const M5 = R.split('if (tipTarget && tipTarget.isConnected === false) tipHide();').length - 1;
  const M5s = R.replace("  document.addEventListener('mousemove', () => {\n    if (tipTarget && tipTarget.isConnected === false) tipHide();\n  });", '');
  ok(A3N(R) && M5 === 2 && !A3N(M5s), 'C5 变异5：mousemove 守卫整块删除 → A3N 必红（大段文本内滑动不收残影）');

  // C4：doc-peek 回潮成首字圆点（= 用户点名不要的排列）—— v3.98.0 变异锚随两行化同步
  const M4 = R.replace("top.appendChild(document.createTextNode(t || '（无标题）'));", "top.appendChild(document.createTextNode(t ? Array.from(t)[0] : '•'));");
  ok(A4(R) && !A4(M4), 'C4 变异4：竖排全名退回首字截取 → A4 必红（用户点名的错误排列复辟）');
}

console.log('\n----------------------------------------');
console.log('v3.12.9 修复门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
