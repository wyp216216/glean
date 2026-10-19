/* ============================================================================
 * _probe_b9b_walkthrough.js —— 批 9b-2 CDP 真机走查（REQ-2507：生成提示词 / 审批 / 成本明示）
 *
 * 为什么必须有这一轮（门禁证不了的活体事实）：
 *   ① `.sb-gen` 工具条**真的画在页面上、挂在正确的那张分镜卡下面**（门禁只看源码里有没有那段增强）；
 *   ② 点「生成提示词」**真的弹出审批卡**，且 danger 档**真的只给 deny / once**
 *      （`本次会话允许` / `总是允许此工具` 两颗钮不在 —— 这是 §7.2 硬规则的**可见**证据）；
 *   ③ 点「允许一次」后**真的**跑出提示词：弹层里的 textarea 有内容、成本行有「不产生费用」、
 *      下一步行有 `素材/S01-山巅月下/`；
 *   ④ 库盘上**真的**多了 `素材/S01-山巅月下/`（含 `.gitignore` 一行 `*`），且**其他文件一个字节没动**；
 *   ⑤ 点「拒绝」时**真的零副作用**：`素材/S02-雪后空镜/` 一个目录都没建（先闸门、后落盘）；
 *   ⑥ 复制按钮**真的存在并被点过**（读回 toast 实际文案，成功/失败都如实打印 —— 不假装已复制）。
 *
 * ⚠ 本探针**不验** `gen.mode:'api'` 的真机报错：生产适配器全部是 copy（这是设计如此），
 *   真机上没有任何入口能造出 api 模式。那一条的证据在门禁 `_check_v3_generate.js` D 段
 *   —— 它往**同一份源码**里真注册一个 api 适配器，再跑真 `sbGeneratePlan`，拿到 ok:false / NOT_IMPLEMENTED。
 *   把这句写在这里，免得下一个人以为「真机没测 = 没验」。
 *
 * ★ 取值纪律：poll() 返回布尔不是取值，取值一律再 ev 一次。
 * ★ 环境纪律：只杀本批进程树（见 _launch_b9b.sh），端口 9461，profile / 库全部隔离。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b9b.sh。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9461);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const CARD1 = 'S01-山巅月下';
const CARD2 = 'S02-雪后空镜';
const DIR1 = '素材/' + CARD1;
const DIR2 = '素材/' + CARD2;

// 页面里取「某条 .sb-gen 属于哪张卡」——与渲染层同一个判据（往上找最近的前一个 h1/h2）
// ★ 方向别搞反：判据是「标题 h 在工具条 b 之前」→ h.compareDocumentPosition(b) 含 FOLLOWING(4)
const CARD_OF_BAR = (i) => '(function(){var bars=document.querySelectorAll(".sb-gen");var b=bars[' + i + '];'
  + 'if(!b)return "";var heads=[].slice.call(document.querySelectorAll("h1,h2,h3,h4,h5,h6"));'
  + 'var card="";for(var k=0;k<heads.length;k++){var h=heads[k];'
  + 'if(!(h.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING))continue;'
  + 'var lv=parseInt(String(h.tagName||"").replace(/[^0-9]/g,""),10)||6;'
  + 'if(lv<=2){card=String(h.textContent||"").trim();}}return card;})()';

(async () => {
  console.log('===== 批 9b-2 真机走查：生成提示词 / 审批卡 / 成本明示（port=' + PORT + '）=====');
  const P = await kit.connect({ port: PORT });
  const before = L.snapshot();
  console.log('  库快照（走查前）：' + Object.keys(before).length + ' 个文件');

  await P.poll('!!document.querySelector("#content:not(.hidden)")', 20000);
  await P.frame();

  /* ---------------- A. 工具条画出来了、挂在正确的卡下面 ---------------- */
  console.log('\n--- A 工具条落位 ---');
  const barCount = await P.ev('document.querySelectorAll(".sb-gen").length');
  ok(barCount === 2, 'A1 两张分镜卡各一条 .sb-gen（`### 产出` 子段一条，不多不少）', '实测=' + barCount);
  ok(await P.ev(CARD_OF_BAR(0)) === CARD1 && await P.ev(CARD_OF_BAR(1)) === CARD2,
    'A2 \u2605\u2605 工具条归属正确：第 1 条属 S01-山巅月下、第 2 条属 S02-雪后空镜（分镜名取自最近的 h1/h2）',
    J({ first: await P.ev(CARD_OF_BAR(0)), second: await P.ev(CARD_OF_BAR(1)) }));
  const optsRaw = await P.ev('(function(){var b=document.querySelectorAll(".sb-gen")[0];if(!b)return "[]";'
    + 'return JSON.stringify([].slice.call(b.querySelectorAll(".sb-gen-adapter option"))'
    + '.map(function(o){return String(o.textContent||"").trim();}));})()');
  let opts = [];
  try { opts = JSON.parse(String(optsRaw)); } catch (_) { opts = []; }
  ok(opts.length === 5 && opts.every((t) => /（复制提示词）$/.test(t)),
    'A3 \u2605\u2605\u2605 适配器下拉 5 项且每项都标「（复制提示词）」（gen.mode=copy 的界面证据：不谎称能直连平台）',
    J(opts));
  const hint = String(await P.textOf('.sb-gen .sb-gen-hint'));
  ok(/不产生费用/.test(hint) && /审批卡/.test(hint),
    'A4 \u2605\u2605\u2605 工具条自己就写明「会先弹审批卡；本步只编译提示词，不产生费用」', hint);
  ok(await P.ev('!!document.querySelector(".sb-gen .sb-gen-btn")'),
    'A5 生成按钮存在（真机渲染，不是源码字符串）');

  /* ---------------- B. 点生成 → 审批卡（danger 只给 deny/once） ---------------- */
  console.log('\n--- B 审批卡（danger 档可见证据）---');
  await P.ev('document.querySelectorAll(".sb-gen .sb-gen-btn")[0].click()');
  const aw = await P.poll('!!document.querySelector("#approve-box") && !document.querySelector("#approve-box").classList.contains("hidden")', 20000);
  ok(aw, 'B1 \u2605\u2605\u2605 点「生成提示词」真的弹出审批卡（不是静默执行 —— 这是 danger 档的落地场景）');
  const boxText = String(await P.ev('(function(){var b=document.querySelector("#approve-box");return b?b.textContent:"";})()'));
  // ★ 批 9c 改判：这只工具**只编译文本**（不删文件、不执行命令），danger 档的**通用**徽标那句
  //   「危险操作 · 可能删除文件或执行系统命令」对它就是谎报。批 9c 在 renderer 加了按工具 id 的覆盖表
  //   （`TOOL_RISK_BADGE_OVERRIDE`），这里钉的是**覆盖命中后的真机文本**；通用兜底本身没动一个字节，
  //   它的逐字钉子在 _probe_v213_toolui.js（那条仍绿）。
  const badgeTxt = String(await P.ev('(function(){var n=document.querySelector("#approve-risk .approve-risk-txt");'
    + 'return n?String(n.textContent||""):"";})()'));
  console.log('  审批卡徽标实际文本：' + JSON.stringify(badgeTxt) + '（整卡前 60 字：'
    + JSON.stringify(boxText.slice(0, 60)) + '）');
  ok(badgeTxt === '计费操作 · 会联网，可能产生费用',
    'B2 \u2605\u2605\u2605 审批卡风险徽标 = 该工具自己的「计费操作 · 会联网，可能产生费用」（危险操作通用句对它已不适用）',
    badgeTxt);
  const has = async (d) => await P.ev('!!document.querySelector("#approve-box [data-decision=\\"' + d + '\\"]")');
  const btnMap = { deny: await has('deny'), once: await has('once'), session: await has('session'), always: await has('always') };
  ok(btnMap.deny && btnMap.once && !btnMap.session && !btnMap.always,
    'B3 \u2605\u2605\u2605 danger 档只给「拒绝 / 允许一次」两颗钮（本次会话允许、总是允许此工具**不在**）',
    J(btnMap));

  /* ---------------- C. 允许一次 → 提示词弹层（成本 + 下一步） ---------------- */
  console.log('\n--- C 提示词弹层（成本明示 / 下一步）---');
  await P.ev('document.querySelector("#approve-box [data-decision=\\"once\\"]").click()');
  const hasPrompt = await P.poll('!!document.querySelector(".sb-prompt-text")', 30000);
  ok(hasPrompt, 'C1 \u2605\u2605\u2605 允许后真的出了提示词弹层（编译走通了整条链：桥 → 闸门 → 工具 → 回渲染层）');
  const prompt = String(await P.ev('(function(){var t=document.querySelector(".sb-prompt-text");return t?t.value:"";})()'));
  ok(/镜头：大仰拍远景/.test(prompt) && /玉玄枢/.test(prompt),
    'C2 \u2605\u2605\u2605 提示词真的是**这张卡**编出来的（含镜头段与角色名，逐字节来自渲染层同一份编译函数）',
    'len=' + prompt.length + ' 首行=' + J(prompt.split('\n')[0]));
  const notes = await P.rowsOf('.sb-prompt .sb-prompt-note');
  console.log('  弹层成本/下一步原文：\n    ' + notes.join('\n    '));
  ok(notes.length >= 2 && /不产生费用/.test(notes[0]) && /未调用平台/.test(notes[0]),
    'C3 \u2605\u2605\u2605 成本行原样呈现「本步不产生费用（仅编译提示词，未调用平台）」', notes[0] || '(缺)');
  ok(/素材\/S01-山巅月下\//.test(notes[1] || ''),
    'C4 \u2605\u2605\u2605 下一步行给了可执行指令（复制到平台 → 产出放回 素材/S01-山巅月下/）', notes[1] || '(缺)');
  ok(!/[¥$]|\d+\s*元/.test(notes[0] || ''), 'C5 \u2605\u2605 成本行里零金额（本版没有计费调用，写钱就是编）');

  /* ---------------- D. 复制按钮（如实读数，不假装成功） ---------------- */
  console.log('\n--- D 复制按钮 ---');
  ok(await P.ev('!!document.querySelector(".sb-prompt-copy")'), 'D1 复制按钮存在（preload 无写剪贴板通道，走选区 + execCommand）');
  await P.ev('document.querySelector(".sb-prompt-copy").click()');
  await P.poll('document.querySelectorAll("#toast .toast-item").length > 0', 5000);
  const toastTxt = String(await P.ev('(function(){var n=document.querySelectorAll("#toast .toast-item");'
    + 'return n.length?String(n[n.length-1].textContent||""):"";})()'));
  console.log('  复制后的 toast 实际文案：' + J(toastTxt));
  ok(/已复制|复制失败/.test(toastTxt),
    'D2 \u2605\u2605 点复制有**明确**反馈（成功说已复制、失败说手动全选 —— 两种都说真话，不静默）', toastTxt);

  /* ---------------- E. 落盘与库完整性 ---------------- */
  console.log('\n--- E 落盘（素材目录 + .gitignore）与库完整性 ---');
  ok(L.exists(DIR1) && L.exists(DIR1 + '/.gitignore'),
    'E1 \u2605\u2605\u2605 允许后真的建出 ' + DIR1 + '/ 且带 .gitignore', J(L.list(DIR1)));
  ok(L.read(DIR1 + '/.gitignore') === '*\n', 'E2 \u2605\u2605\u2605 .gitignore 内容仍是一行 `*`（素材不进版本库）');
  const after = L.snapshot();
  const diff = L.diff(before, after);
  ok(diff.changed.length === 0 && diff.removed.length === 0,
    'E3 \u2605\u2605\u2605 整库只多了素材目录，**零修改零删除**（作品文件一个字节没动）',
    J({ added: diff.added, changed: diff.changed, removed: diff.removed }));

  /* ---------------- F. 拒绝 → 零副作用 ---------------- */
  console.log('\n--- F 拒绝路（零副作用）---');
  await P.ev('document.querySelector("#modal-cancel").click()');
  await P.poll('document.querySelector("#modal-mask").classList.contains("hidden")', 8000);
  await P.ev('document.querySelectorAll(".sb-gen .sb-gen-btn")[1].click()');
  const aw2 = await P.poll('!!document.querySelector("#approve-box") && !document.querySelector("#approve-box").classList.contains("hidden")', 20000);
  ok(aw2, 'F1 第二张卡（S02）点生成同样先弹审批卡');
  await P.ev('document.querySelector("#approve-box [data-decision=\\"deny\\"]").click()');
  const toastDeny = await P.poll('(function(){var n=document.querySelectorAll("#toast .toast-item");'
    + 'for(var i=n.length-1;i>=0;i--){var t=String(n[i].textContent||"");if(t.indexOf("已取消生成")>=0)return true;}return false;})()', 10000);
  const denyTxt = String(await P.ev('(function(){var n=document.querySelectorAll("#toast .toast-item");'
    + 'return n.length?String(n[n.length-1].textContent||""):"";})()'));
  console.log('  拒绝后的 toast 实际文案：' + J(denyTxt));
  ok(toastDeny, 'F2 \u2605\u2605\u2605 拒绝后明确告知「已取消生成」（不静默、不假装正在生成）', denyTxt);
  ok(!L.exists(DIR2),
    'F3 \u2605\u2605\u2605 拒绝 = 零副作用：' + DIR2 + '/ 一个目录都没建（先闸门、后落盘）', J(L.list('素材')));
  const snap2 = L.snapshot();
  const diff2 = L.diff(after, snap2);
  ok(diff2.added.length === 0 && diff2.changed.length === 0 && diff2.removed.length === 0,
    'F4 \u2605\u2605\u2605 拒绝路跑完，库盘与「允许之后」完全一致（零新增零改动）', J(diff2));

  T.done(P);
})().catch((e) => {
  console.error('探针自身异常:', (e && e.stack) || e);
  process.exitCode = 2;
});
