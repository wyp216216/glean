/* ============================================================================
 * _check_v31_aiwrite.js —— v3.1 批次二 REQ #8 + REQ #11 专项门禁
 *
 * 覆盖：
 *   A 纯函数直跑：aiSplitSegments / aiJoinSegments / aiDefaultChecked（区外 new Function，真跑真断言）
 *   B #8 全部通过 / 全部放弃：按钮在位 + 放弃**不弄脏文档**（不 markDirty / 不 dispatch input）
 *   C #11 分段写入口径：只有 body 默认勾选；无标签降级单段；未勾选段绝不进文本
 *   D 审阅条口径：措辞「全部通过 / 全部放弃」、放弃走 reviewExit(true) 且不落 markDirty
 *   E 有牙自证 ≥ 6 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制；收尾显式 process.exit。
 * ★★ EOL 归一必做（见 _check_eol.js E2/E2b）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// 取两标记之间的源码（切片起点/终点都是**独立整行**标记，不落注释中间）
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');

console.log('===== v3.1 批次二 REQ #8/#11 AI 写入门禁 =====');

// ============================================================
section('A. 纯函数直跑（分段 / 拼接 / 默认勾选）');
// ============================================================
const SEG_SRC = between(REN, '/* v3.1_AI_SEG_BEGIN */', '/* v3.1_AI_SEG_END */');
ok(SEG_SRC.length > 400, 'A1 分段纯逻辑区可抽取（长度 ' + SEG_SRC.length + '）');
const SEG = (() => {
  try {
    return new Function(SEG_SRC + '\nreturn { aiSplitSegments, aiJoinSegments, aiDefaultChecked, AI_SEG_LABEL };')();
  } catch (e) { return null; }
})();
ok(!!SEG, 'A2 纯逻辑区可 new Function 直跑', SEG ? '' : '（构造失败 → 区里有 DOM / IO 引用）');

if (SEG) {
  const { aiSplitSegments, aiJoinSegments, aiDefaultChecked } = SEG;

  // A3 无标签 → 降级单段 body（绝大多数模型走这条，绝不能退化）
  const s1 = aiSplitSegments('第一行\n第二行');
  ok(s1.length === 1 && s1[0].kind === 'body' && s1[0].text === '第一行\n第二行',
    'A3 ★ 无标签降级为单段 body（不猜分段、不丢内容）', JSON.stringify(s1));

  // A4 三标签全给 → 三段按出现顺序
  const s2 = aiSplitSegments('<think>推理过程</think>\n<body>正文内容</body>\n<note>补充</note>');
  ok(s2.length === 3 && s2[0].kind === 'think' && s2[1].kind === 'body' && s2[2].kind === 'note',
    'A4 三标签按出现顺序拆段', s2.map((x) => x.kind).join(','));
  ok(s2[1].text === '正文内容' && s2[0].text === '推理过程',
    'A5 段文本被正确切出（无残留标签）');

  // A6 标签外的零散文字并入相邻段（不丢内容）
  const s3 = aiSplitSegments('前言\n<body>正文</body>\n尾巴');
  const joined3 = s3.map((x) => x.text).join('|');
  ok(joined3.indexOf('前言') >= 0 && joined3.indexOf('尾巴') >= 0,
    'A6 ★ 标签外的零散文字不丢（并入相邻段）', JSON.stringify(s3));

  // A7 不闭合标签 → 当普通文字，不吞内容
  const s4 = aiSplitSegments('<body>开着没关，后面的都在里面');
  ok(s4.map((x) => x.text).join('').indexOf('开着没关') >= 0, 'A7 不闭合标签不吞内容');

  // A8 默认勾选：只有 body
  const c2 = aiDefaultChecked(s2);
  ok(c2.has(1) && !c2.has(0) && !c2.has(2),
    'A8 ★★ 默认只勾正文；思考/说明默认不勾（思考不进正文）', 'checked=' + [...c2].join(','));

  // A9 全无 body（只有 think/note）→ 退回全勾，不许默认零勾导致「全部通过写空」
  const s5 = aiSplitSegments('<think>只有推理</think><note>只有说明</note>');
  const c5 = aiDefaultChecked(s5);
  ok(c5.size === s5.length && s5.length === 2,
    'A9 ★★ 无正文段时退回全勾（防「全部通过」写出空白）', 'checked=' + c5.size + '/' + s5.length);

  // A10 拼接只取勾选段，且顺序与模型给的一致
  const t = aiJoinSegments(s2, new Set([1]));
  ok(t === '正文内容', 'A10 只拼勾选段（未勾选的思考/说明不进文本）', JSON.stringify(t));
  const t2 = aiJoinSegments(s2, new Set([2, 1]));
  ok(t2 === '正文内容\n\n补充', 'A11 多段拼接按原顺序，不按勾选顺序重排', JSON.stringify(t2));

  // A12 零勾选 → 空串（调用侧据此提示，不许写出空文档）
  ok(aiJoinSegments(s2, new Set()) === '', 'A12 零勾选返回空串（调用侧须拦截）');

  // A13 空结果也有单段（不返回空数组，UI 不会炸）
  const s6 = aiSplitSegments('');
  ok(Array.isArray(s6) && s6.length === 1 && s6[0].kind === 'body', 'A13 空输入仍返回单段 body');

  // ---- 有牙自证：分段纯函数 ----
  hasTeeth('A-t1 默认勾选只勾 body',
    (src) => {
      const F = new Function(src + '\nreturn aiDefaultChecked;')();
      const seg = [{ kind: 'think', text: 'x' }, { kind: 'body', text: 'y' }];
      const c = F(seg);
      return c.has(1) && !c.has(0);
    },
    SEG_SRC,
    SEG_SRC.replace("if (!hasBody || s.kind === 'body') set.add(i);", 'set.add(i);'));

  hasTeeth('A-t2 无正文段退回全勾',
    (src) => {
      const F = new Function(src + '\nreturn aiDefaultChecked;')();
      const seg = [{ kind: 'think', text: 'x' }, { kind: 'note', text: 'y' }];
      return F(seg).size === 2;
    },
    SEG_SRC,
    SEG_SRC.replace('const hasBody = list.some((s) => s.kind === \'body\');',
      'const hasBody = list.length > 0;'));

  hasTeeth('A-t3 无标签降级单段且文本原样带出',
    (src) => {
      const F = new Function(src + '\nreturn aiSplitSegments;')();
      const r = F('纯文本无标签');
      // ★ 不能只判「length===1 && kind==='body'」—— 空数组也会被兜底
      //   `if (!kept.length) return [{kind:'body',...}]` 补成一个空 body 段，变异照样 PASS（假绿）。
      //   必须连带判**文本原样带出**，才咬得住「降级分支真的把内容交出来了」。
      return r.length === 1 && r[0].kind === 'body' && r[0].text === '纯文本无标签';
    },
    SEG_SRC,
    // 变异：让「整份无标签」这条路不再把原文带出（真实降级失效的样子）
    SEG_SRC.replace("else out.push({ kind: 'body', text: tail, title: '' });", '/* 降级被破坏 */'));
}

// ============================================================
section('B. REQ #8 全部通过 / 全部放弃');
// ============================================================
const DIFF = between(REN, 'function aiAppendDiff(before, after, scope) {', '\n// ==================================================================\n// v2.18 M4：AI 变更内联审阅态');
ok(DIFF.length > 2000, 'B1 aiAppendDiff 可切片（长度 ' + DIFF.length + '）');

ok(DIFF.indexOf("mk('全部通过'") >= 0 || DIFF.indexOf("btnPass = mk(") >= 0,
  'B2 ★ diff 卡有「全部通过」主钮');
ok(DIFF.indexOf("mk('全部放弃'") >= 0, 'B3 ★ diff 卡有「全部放弃」钮');
ok(/mk\('全部放弃', '丢弃这次 AI 结果，文档一个字都不改', \(\) => \{ card\.remove\(\); \}\)/.test(DIFF),
  'B4 ★★ 全部放弃 = 只关卡片，不写文档、不标脏、不派发 input');

// 放弃动作里不许出现任何写文档的调用（markDirty / dispatchEvent / aiWriteEditor）
const abortLine = (DIFF.match(/mk\('全部放弃'[^\n]*/) || [''])[0];
ok(!/markDirty|dispatchEvent|aiWriteEditor/.test(abortLine),
  'B5 ★★ 全部放弃那一行不含 markDirty / dispatchEvent / aiWriteEditor', abortLine);

// 全部通过走一次 aiWriteEditor（不是逐段写入）
ok(/aiWriteEditor\(text, 'replace', scope\.selected\);/.test(DIFF),
  'B6 ★★ 全部通过 = 拼成一份文本后**一次**写入（合并原「替换」语义）');
ok(/aiJoinSegments\(segs, checked\)/.test(DIFF), 'B7 写入文本来自 aiJoinSegments(segs, checked)');

// 空勾选必须拦截，不许写出空文档
ok(/if \(!text\) \{ toast\('没有勾选任何内容', true\); return; \}/.test(DIFF),
  'B8 ★ 零勾选被拦截并提示（不写出空文档）');

// 旧「替换 / 插入」在单段时仍在（零回归）
ok(/scope\.selected \? '替换选区' : '替换全文'/.test(DIFF), 'B9 单段场景保留原「替换选区/全文」按钮');

// ============================================================
section('C. REQ #11 分段勾选区 UI');
// ============================================================
ok(DIFF.indexOf("segBox.className = 'ai-segs'") >= 0, 'C1 出现分段勾选区容器 .ai-segs');
ok(/const segs = aiSplitSegments\(after\);/.test(DIFF), 'C2 diff 卡按 aiSplitSegments 拆段');
ok(/const checked = aiDefaultChecked\(segs\);/.test(DIFF), 'C3 默认勾选来自 aiDefaultChecked');
ok(/if \(!ro && !same && segs.length > 0\)/.test(DIFF),
  'C4 ★ 分段区只在「可写 + 有差异」时出现（只读/无差异不给假开关）');
ok(/if \(segs\.length > 1\) \{/.test(DIFF) && /} else {[\s\S]{0,400}替换选区/.test(DIFF),
  'C5 单段/多段两套按钮分支都在');

// 提示语告知「思考不写」
ok(/AI_SEG_HINT\s*=\s*\{[\s\S]*?think:\s*'AI 的推理过程，默认不写'/.test(REN),
  'C6 ★ 思考段提示「默认不写」');
ok(/AI_SEG_LABEL\s*=\s*\{\s*body:\s*'正文',\s*think:\s*'思考',\s*note:\s*'说明'\s*\}/.test(REN),
  'C7 三类段标签文案齐全（正文/思考/说明）');

// 系统提示语里挂了分段约定，但只在编辑意图下
ok(/const AI_SEG_PROTOCOL = /.test(REN), 'C8 分段约定常量在位');
ok(/if \(!generalQA && editIntent\) sys \+= AI_SEG_PROTOCOL;/.test(REN),
  'C9 ★ 只在编辑意图下告知分段约定（通用问答不挂，避免污染回答）');

// ============================================================
section('D. 审阅条口径（内联审阅态）');
// ============================================================
ok(/mk\('全部放弃', 'rv-btn-abort'/.test(REN), 'D1 审阅条「全部放弃」在位');
ok(/mk\('全部通过', 'rv-btn-pass'/.test(REN), 'D2 审阅条「全部通过」在位');
ok(!/mk\('全部确认', 'rv-btn-primary'/.test(REN), 'D3 旧「全部确认」措辞已退役（对齐需求原文）');

const REJ = between(REN, 'function reviewCommitRejectAll() {', '\n// 一次性提交：生成终稿');
ok(REJ.length > 400, 'D4 reviewCommitRejectAll 可切片（长度 ' + REJ.length + '）');
ok(/reviewExit\(true\)/.test(REJ), 'D5 全部放弃调 reviewExit(true) 恢复原文');
ok(!/markDirty/.test(REJ), 'D6 ★★ 全部放弃路径全程不 markDirty（真放弃，不谎报脏）');
ok(!/dispatchEvent/.test(REJ), 'D7 ★★ 全部放弃路径不 dispatch input');
ok(/文档保持原样，不会标记为已修改/.test(REJ), 'D8 确认弹层文案写明「不会标记为已修改」');

const ACC = between(REN, 'function reviewCommitAcceptAll() {', '\n// 全部放弃：二次确认弹层（§H3）');
ok(ACC.length > 300, 'D9 reviewCommitAcceptAll 可切片');
ok(/一次写入文档后即退出审阅/.test(ACC), 'D10 全部通过确认文案写明「一次写入后退出」');

// reviewExit(true) 走 cmSilent（否则恢复原文会触发 change→input→markDirty）
const EXIT = between(REN, 'function reviewExit(restoreDoc) {', '\n// ==================================================================\n// v2.17：历史会话弹层');
ok(/cmSilent\+\+;[\s\S]{0,300}cm\.setValue\(s\.docBefore != null \? s\.docBefore : s\.before\);[\s\S]{0,400}cmSilent--;/
  .test(EXIT), 'D11 ★★ reviewExit 恢复原文走 cmSilent（抑制 change→input 桥）');

// ============================================================
section('E. 样式（亮色可读，无暗色硬编码）');
// ============================================================
ok(/\.ai-segs \{/.test(CSS) && /\.ai-seg-tag \{/.test(CSS), 'E1 分段区样式在位');
ok(/#review-bar \.rv-btn-pass \{/.test(CSS) && /#review-bar \.rv-btn-abort \{/.test(CSS),
  'E2 审阅条新按钮样式在位');
ok(!/#0[0-9a-f]{2}|#1[0-9a-f]{2}/i.test((CSS.match(/\.ai-segs[\s\S]{0,900}/) || [''])[0]),
  'E3 ★ 分段区样式不含深色硬编码（走主题变量）');

// ============================================================
section('F. 有牙自证（源码切片类断言）');
// ============================================================
// ★ 这几处必须用**全局替换同一整串**做变异：只换局部会导致变异没落到被测位置，牙变死。
hasTeeth('F-t1 全部放弃不写文档（变异：改成会写文档）',
  (src) => {
    const line = (src.match(/mk\('全部放弃'[^\n]*/) || [''])[0];
    return line.length > 0 && !/markDirty|dispatchEvent|aiWriteEditor/.test(line);
  },
  DIFF,
  DIFF.replace("mk('全部放弃', '丢弃这次 AI 结果，文档一个字都不改', () => { card.remove(); })",
    "mk('全部放弃', '丢弃这次 AI 结果，文档一个字都不改', () => { markDirty(); card.remove(); })"));

hasTeeth('F-t2 全部通过只写一次（变异：逐段写两次）',
  (src) => (src.match(/aiWriteEditor\(text, 'replace', scope\.selected\);/g) || []).length === 1,
  DIFF,
  DIFF.replace("aiWriteEditor(text, 'replace', scope.selected);",
    "aiWriteEditor(text, 'replace', scope.selected);aiWriteEditor(text, 'replace', scope.selected);"));

hasTeeth('F-t3 零勾选被拦截（变异：两处拦截全去掉）',
  (src) => (src.match(/if \(!text\) \{ toast\('没有勾选任何内容', true\); return; \}/g) || []).length === 2,
  // ★ 该串在「全部通过」和「插入到光标」两个分支各出现一次 → 变异必须**全局**去掉，
  //   只删一处的话另一处还在，谓词照绿 → 牙是死的（本轮实跑抓到）。
  DIFF,
  DIFF.replace(/if \(!text\) \{ toast\('没有勾选任何内容', true\); return; \}/g, ''));

hasTeeth('F-t4 分段区只对可写且有差异出现（变异：去掉条件）',
  (src) => /if \(!ro && !same && segs\.length > 0\)/.test(src),
  DIFF,
  DIFF.replace('if (!ro && !same && segs.length > 0) {', 'if (true) {'));

hasTeeth('F-t5 审阅条全部放弃不 markDirty（变异：加回 markDirty）',
  (src) => {
    const seg = between(src, 'function reviewCommitRejectAll() {', '\n// 一次性提交：生成终稿');
    return seg.length > 400 && !/markDirty/.test(seg);
  },
  REN,
  REN.replace("    const n = s.hunks.length;\n    reviewExit(true);",
    "    const n = s.hunks.length;\n    markDirty();\n    reviewExit(true);"));

hasTeeth('F-t6 只在编辑意图挂分段约定（变异：无条件挂）',
  (src) => /if \(!generalQA && editIntent\) sys \+= AI_SEG_PROTOCOL;/.test(src),
  REN,
  REN.replace('if (!generalQA && editIntent) sys += AI_SEG_PROTOCOL;', 'sys += AI_SEG_PROTOCOL;'));

console.log('\n===== 门禁结果：通过 ' + pass + ' / 失败 ' + fail + '（有牙自证 ' + teeth + ' 处）=====');
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
