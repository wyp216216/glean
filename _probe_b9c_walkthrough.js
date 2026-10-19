/* ============================================================================
 * _probe_b9c_walkthrough.js —— 批 9c CDP 真机走查（设定卡真读 + danger 徽标覆盖）
 *
 * 为什么必须有这一轮（门禁证不了的活体事实）：
 *   ① 修 A：真机提示词里**真的**出现设定卡里的「类型｜一句话」（`Keep 玉玄枢（人物｜白衣银发…）`），
 *      而不是降级成 `Keep 玉玄枢 consistent across shots.` —— 门禁只能证明「代码路径对」，
 *      真机才证明「用户在弹层里看到的就是这一句」。
 *   ② 修 B：真机审批卡的**风险徽标实际文本**是「计费操作 · 会联网，可能产生费用」，
 *      不再是 danger 档的通用句「危险操作 · 可能删除文件或执行系统命令」。
 *      （通用句本身**没被动过** —— 它的逐字钉子在 _probe_v213_toolui.js，那条仍绿。）
 *   ③ 两条改动**同时**成立时，danger 档的按钮仍是「拒绝 / 允许一次」两颗 ——
 *      说明「改措辞」没有顺手把风险等级/授权粒度改掉。
 *
 * ⚠ 本探针**不验**「卡不存在时的降级」：真机上要造一个查不到卡的库等于换库重启，
 *   那一条的证据在门禁 `_check_v3_getcard.js` D 段（真库无卡的端到端 D4）。
 *
 * ★ 取值纪律：poll() 返回布尔不是取值，取值一律再 ev 一次。
 * ★ 环境纪律：只杀本批进程树（见 _launch_b9c.sh），端口 9471，profile / 库全部隔离。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b9c.sh。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9471);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const CARD1 = 'S01-山巅月下';
// 卡字段原文（与 _launch_b9c.sh 的 fixture 逐字一致）
const CHAR_LINE = 'Keep 玉玄枢（人物｜白衣银发，眉心一点朱砂）的外貌、服饰与气质 consistent across shots.';
const PLAIN_LINE = 'Keep 玉玄枢 consistent across shots.';
const BADGE_NEW = '计费操作 · 会联网，可能产生费用';
const BADGE_GENERIC = '危险操作 · 可能删除文件或执行系统命令';

(async () => {
  console.log('===== 批 9c 真机走查：设定卡真读 / danger 徽标覆盖（port=' + PORT + '）=====');
  const P = await kit.connect({ port: PORT });
  const before = L.snapshot();
  console.log('  库快照（走查前）：' + Object.keys(before).length + ' 个文件');

  await P.poll('!!document.querySelector("#content:not(.hidden)")', 20000);
  await P.frame();

  /* ---------------- A. 分镜工具条在（走查前置） ---------------- */
  console.log('\n--- A 前置：分镜卡工具条 ---');
  ok(await P.ev('document.querySelectorAll(".sb-gen").length') === 2,
    'A1 两张分镜卡各一条 .sb-gen（走查前置条件成立）',
    '实测=' + (await P.ev('document.querySelectorAll(".sb-gen").length')));

  /* ---------------- B. 修 B：审批卡徽标实际文本 ---------------- */
  console.log('\n--- B 修 B：真机审批卡的风险徽标 ---');
  await P.ev('document.querySelectorAll(".sb-gen .sb-gen-btn")[0].click()');
  const aw = await P.poll('!!document.querySelector("#approve-risk") '
    + '&& !document.querySelector("#approve-mask").classList.contains("hidden")', 20000);
  ok(aw, 'B1 点「生成提示词」弹出审批卡（danger 档照旧每次都要点头）');
  const badge = String(await P.ev('(function(){var n=document.querySelector("#approve-risk .approve-risk-txt");'
    + 'return n?String(n.textContent||""):"";})()'));
  console.log('  真机审批卡徽标实际文本：' + J(badge));
  ok(badge === BADGE_NEW,
    'B2 \u2605\u2605\u2605 徽标逐字 =「' + BADGE_NEW + '」（按工具 id 覆盖命中，不再是通用句）', J(badge));
  ok(badge.indexOf('可能删除文件') < 0 && badge.indexOf('执行系统命令') < 0,
    'B3 \u2605\u2605\u2605 真机文案里**没有**「可能删除文件 / 执行系统命令」（这只工具只编译文本）');
  const tone = String(await P.ev('(function(){var n=document.querySelector("#approve-risk");'
    + 'return n?String(n.className||""):"";})()'));
  ok(tone.indexOf('tone-danger') >= 0,
    'B4 \u2605\u2605\u2605 措辞改了、**档位没改**：容器仍是 tone-danger（风险等级仍是 danger）', tone);
  const impact = String(await P.ev('(function(){var n=document.querySelector("#approve-box .approve-meta");'
    + 'return n?String(n.textContent||""):"";})()'));
  ok(impact.indexOf('高危：') >= 0,
    'B5 \u2605\u2605 「影响」行仍是原句「高危：命令 / 目标路径 / 外发域名见下方参数」（覆盖只管徽标）',
    impact.slice(0, 60));

  /* ---------------- C. 授权粒度未被措辞改动牵连 ---------------- */
  console.log('\n--- C danger 档授权粒度（改措辞不许牵连） ---');
  const dbtn = async (d) => await P.ev('!!document.querySelector("#approve-box [data-decision=\\"' + d + '\\"]")');
  const m = { deny: await dbtn('deny'), once: await dbtn('once'), session: await dbtn('session'), always: await dbtn('always') };
  ok(m.deny && m.once && !m.session && !m.always,
    'C1 \u2605\u2605\u2605 仍只给「拒绝 / 允许一次」两颗钮（danger 禁 session / always 的硬规则没被措辞改动带跑）', J(m));

  /* ---------------- D. 修 A：允许一次后提示词真带卡字段 ---------------- */
  console.log('\n--- D 修 A：提示词里真读到设定卡字段 ---');
  await P.ev('document.querySelector("#approve-box [data-decision=\\"once\\"]").click()');
  const hasPrompt = await P.poll('!!document.querySelector(".sb-prompt-text")', 30000);
  ok(hasPrompt, 'D1 允许后出了提示词弹层（整条链：桥 → 闸门 → 工具 → 回渲染层）');
  const prompt = String(await P.ev('(function(){var t=document.querySelector(".sb-prompt-text");return t?t.value:"";})()'));
  const keepLine = prompt.split('\n').filter((l) => /^Keep /.test(l))[0] || '(无一致性句)';
  console.log('  真机提示词里的一致性句：' + J(keepLine));
  ok(keepLine === CHAR_LINE,
    'D2 \u2605\u2605\u2605 一致性句逐字 = 卡字段版（工具侧真读了 `设定/人物册.md` 的玉玄枢卡）', J(keepLine));
  ok(prompt.indexOf(CHAR_LINE) >= 0 && prompt.indexOf(PLAIN_LINE) < 0,
    'D3 \u2605\u2605\u2605 正文里**没有**降级句 `Keep 玉玄枢 consistent across shots.`（不再降级）');
  ok(/白衣银发/.test(prompt) && /人物｜/.test(prompt),
    'D4 \u2605\u2605 卡里的「一句话」与「类型」真的进了产物（白衣银发 / 人物 都在）');
  ok(/镜头：大仰拍远景/.test(prompt),
    'D5 \u2605\u2605 槽位内容照旧在（卡字段是**加进来**的，不是把分镜内容挤掉）', 'len=' + prompt.length);

  /* ---------------- E. 弹层其他行未被牵连 ---------------- */
  console.log('\n--- E 成本 / 下一步未被牵连 ---');
  const notes = await P.rowsOf('.sb-prompt .sb-prompt-note');
  console.log('  弹层成本/下一步原文：\n    ' + notes.join('\n    '));
  ok(notes.length >= 2 && /不产生费用/.test(notes[0]) && /素材\/S01-山巅月下\//.test(notes[1] || ''),
    'E1 \u2605\u2605 成本行与下一步行照旧（本修不碰成本口径）', J(notes.slice(0, 2)));
  ok(L.exists('素材/' + CARD1 + '/') === true,
    'E2 \u2605\u2605 允许路照旧建出 素材/' + CARD1 + '/（落盘行为未被牵连）');

  T.done(P);
})().catch((e) => {
  console.error('探针自身异常:', (e && e.stack) || e);
  process.exitCode = 2;
});
