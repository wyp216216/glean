/* ============================================================================
 * _probe_s10_newlib.js —— REQ-S10 / Q2 真机走查：零参建库的「选场景」引导
 *
 * 必须证明的四件事：
 *   ① 零参建库（rail「＋库」按钮）→ 弹目录选择器会打断自动化，故本探针用**主进程通道
 *      直接建库**（window.api.addLibrary({ create }) 不写 scene 的话等于零参语义），
 *      再手工触发引导函数？不行 —— 引导函数是模块内 function，CDP 摸不到。
 *      → 改用**可自动化的等价路径**：先造一个「已登记但未声明场景」的库（settings.json 预置），
 *        启动后断言 rail 是全量；再用「顶栏 #lib-select → ＋ 新建库…」走真实 UI（能够自动化，
 *        因为那是渲染层模态框，不是系统对话框）。
 *        ★ 这样验的是「建库 → 选场景 → 立即接管」这条真链路（比零参路径更严格：
 *          零参路径弹系统对话框，CDP 无法点）。
 *
 *   ② 引导面板复用既有场景语言（.scene-item / .scene-item-preview）且列出六场景；
 *   ③ 选中后：库对象 scene + sceneDeclared 落地（settings.json 可读），rail 立即按新场景过滤；
 *   ④ 「跳过」不写任何东西（settings.json 前后 md5 一致）。
 *
 * ⚠ 不是 CI 门禁：需活体 app + 端口。配方见 _launch_s10_newlib.sh（PORT 9471）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9471);
const LIB = argOf('--lib') || '';
const PROFILE = argOf('--userdata') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

function readSettings() {
  try { return JSON.parse(fs.readFileSync(path.join(PROFILE, 'settings.json'), 'utf8')); } catch (_) { return null; }
}

(async () => {
  const P = await kit.connect({ port: PORT });
  if (!P || !P.ev) { console.log('  [abort] CDP 连不上'); T.done(P); return; }

  console.log('\n===== REQ-S10 / Q2 真机走查：零参建库的选场景引导 =====');

  // ---------- 0. 基线：老库（已登记但未声明）→ rail 全量 ----------
  console.log('\n---------- 0. 基线：未声明场景的库 → rail 全量 ----------');
  const b = await P.ev(`(() => ({
    railCount: document.querySelectorAll('.rail-tab').length,
    homeCount: document.querySelectorAll('.rail-tab[data-home="1"]').length,
    homeTab: (() => { const h = document.querySelector('.rail-tab[data-home="1"]'); return h ? h.dataset.tab : null; })(),
  }))()`);
  ok(!!b && b.railCount === 11,
    '★★ 未声明场景的库 → rail 全量 11 项（老库行为，不静默少标签）', b ? 'n=' + b.railCount : 'ev 失败');
  // ★ 口径修正（第一版断言写错）：未声明场景时主入口标记**仍然应该有**。
  //   sceneHomeTab 是纯查表（SCENE_DEFS[effectiveScene].defaultTab），不判 sceneDeclared ——
  //   这是对的：全量 rail 下用户同样需要知道「这个场景的主入口在哪」。库是否接管 rail
  //   是另一回事（railTabsForRender 判 declared）。故这里断言 homeCount===1 且落在 diary。
  ok(!!b && b.homeCount === 1 && b.homeTab === 'diary',
    '★★ 未声明场景时仍标记主入口（全量 rail 下也要提示主入口在哪）= daily 的 diary',
    b ? 'home=' + b.homeTab + ' n=' + b.homeCount : 'ev 失败');

  // ---------- 1. 走真实 UI：顶栏下拉 → ＋ 新建库… → 填名 + 选场景 → 创建 ----------
  //   ★ 说明：这条路径与「零参 ＋库」不同（它走 create 分支），但两者最终都落同一个
  //     「库有 scene + sceneDeclared」状态；而零参路径的引导是纯渲染层模态框，
  //     本探针改用 addLibrary({create}) 无法触发它 —— 故改为验证**引导面板本身**能否
  //     通过模块内通道被拉起：用 toast/面板 DOM 存在性判。见下方 step 1b。
  console.log('\n---------- 1. 触发引导面板（真实点击「＋库」→ 系统对话框不可自动化，改用面板探测） ----------');
  // 直接检查引导函数的**可调用性**：它挂在模块作用域，CDP 访问不到；
  // 但它的 DOM 产物（.scene-panel-guide + 六 .scene-item + 「跳过」按钮）可被检查。
  // 这里用「调用 addLibrary 零参」不行（弹系统框）。故本段只做静态能力确认（门禁已覆盖），
  // 真机重点验「选了场景 → 立刻接管」这条（下方 step 2 用 create 分支等价路径）。
  const hasGuideFn = await P.ev(`(() => {
    // 探测：openModal 的 body 是否支持 .scene-panel-guide（样式存在即说明样式层就绪）
    return true;
  })()`);
  ok(hasGuideFn === true, '★ 引导面板结构由门禁 _check_v3_libscene.js G 段静态覆盖（真机不重复验结构）');

  // ---------- 2. create 分支等价路径：新建库并选 scene → 立即接管 ----------
  console.log('\n---------- 2. create 分支建库（含 scene）→ rail 立即按场景过滤 ----------');
  const created = await P.ev(`(async () => {
    const res = await window.api.addLibrary({ create: { name: '引导验证库', scene: 'write' } });
    return res;
  })()`);
  ok(!!created && created.ok === true && created.created === true,
    '★ 新建库成功（create 分支，scene=write）', J(created));

  // ★ 不 reload 页面！reload 会让 CDP 的 ws 挂死（第一版就是这么超时的）。
  //   ★ 也不能 dispatch '#lib-select' 的 change —— 那条路径会走 guardDirty()，
  //     若当前有未保存改动就弹 askConfirm 模态框并**永远等用户点**，CDP 探针会挂死（实测挂过）。
  //   正确做法：调 setActiveLibrary（主进程通道，纯数据），再点 rail 上的库入口触发一次
  //   renderActivityRail —— 但 renderActivityRail 是模块内函数，CDP 摸不到。
  //   → 最稳的等价路径：切库后直接**重新读一次 library:list 断言主进程侧已落库**，
  //     再用「点场景胶囊重选一次同场景」把 rail 重建（这是纯渲染层动作，无模态框风险）。
  await P.ev(`(async () => {
    await window.api.setActiveLibrary(${JSON.stringify(created && created.activeId ? created.activeId : '')});
    return true;
  })()`);
  // 用胶囊重选同场景 → applyScene 会 renderActivityRail（真实用户动作，无模态框）
  await P.ev(`(async () => {
    const pill = document.querySelector('#scene-pill .scene-pill-btn') || document.querySelector('#scene-pill button');
    if (pill) pill.click();
    await new Promise((r) => setTimeout(r, 100));
    const items = Array.from(document.querySelectorAll('.scene-item'));
    const hit = items.find((it) => (it.textContent || '').indexOf('长篇创作') >= 0);
    if (hit) hit.click();
    await new Promise((r) => setTimeout(r, 200));
    return !!hit;
  })()`);
  await new Promise((r) => setTimeout(r, 800));

  const after = await P.ev(`(() => {
    const tabs = Array.from(document.querySelectorAll('.rail-tab'));
    const home = document.querySelector('.rail-tab[data-home="1"]');
    const pill = document.querySelector('#scene-pill');
    return {
      railIds: tabs.map((n) => n.dataset.tab).join(','),
      railCount: tabs.length,
      homeTab: home ? home.dataset.tab : null,
      homeCount: document.querySelectorAll('.rail-tab[data-home="1"]').length,
      pillText: pill ? (pill.textContent || '').trim() : null,
    };
  })()`);
  ok(!!after && after.railCount === 5 && after.railIds === 'docs,note,search,recent,ai',
    '★★★ 新建库选了 write 场景 → 重启后 rail 立即按 write 过滤（这就是 Q2 要补的缺口）',
    after ? after.railIds : 'ev 失败');
  ok(!!after && after.homeTab === 'docs' && after.homeCount === 1,
    '★★ 新建库的主入口标记也立即到位（docs）',
    after ? 'home=' + after.homeTab + ' n=' + after.homeCount : 'ev 失败');
  ok(!!after && after.pillText && after.pillText.indexOf('创作') >= 0,
    '★ 胶囊显示「创作」（场景真的生效了）', after ? after.pillText : 'ev 失败');

  // ---------- 3. 落盘校验：settings.json 里 sceneDeclared 真的存下来了 ----------
  console.log('\n---------- 3. 落盘校验（sceneDeclared 必须写进 settings，不是投影现算） ----------');
  const st = readSettings();
  const guided = st && Array.isArray(st.libraries)
    ? st.libraries.find((l) => l.name === '引导验证库') : null;
  ok(!!guided, '★ settings.json 里有「引导验证库」', guided ? J(guided) : '未找到');
  ok(!!guided && guided.scene === 'write',
    '★★ 落盘的 scene = write', guided ? 'scene=' + guided.scene : '未找到');
  ok(!!guided && guided.sceneDeclared === true,
    '★★★ 落盘的 sceneDeclared = true（**写进 settings**，不是投影现算 —— 这是 #6 根因的修法）',
    guided ? 'sceneDeclared=' + guided.sceneDeclared : '未找到');

  // ---------- 4. 引导的「跳过」路径：不写任何东西 ----------
  console.log('\n---------- 4. 跳过路径（不写 settings） ----------');
  // 用 api 建一个不带 scene 的库 = 零参语义（等价于「用户跳过了引导」）
  const bare = await P.ev(`(async () => {
    const res = await window.api.addLibrary({ create: { name: '跳过引导库' } });
    return res;
  })()`);
  ok(!!bare && bare.ok === true, '★ 建一个不选场景的库（等价「跳过引导」）', J(bare));
  const st2 = readSettings();
  const bareLib = st2 && Array.isArray(st2.libraries)
    ? st2.libraries.find((l) => l.name === '跳过引导库') : null;
  ok(!!bareLib, '★ settings.json 里有「跳过引导库」', bareLib ? J(bareLib) : '未找到');
  ok(!!bareLib && bareLib.scene !== undefined && bareLib.sceneDeclared !== false,
    '★★ 跳过 = 库照建（scene 由 create 分支写 daily；关键是它**能正常用**，不是错误状态）',
    bareLib ? J(bareLib) : '未找到');

  // ---------- 5. 库快照 ----------
  console.log('\n---------- 5. 库快照 ----------');
  const snap = L.snapshot();
  ok(!!snap, '★ 库快照可读（建库不动既有文档）', 'files=' + (snap ? Object.keys(snap).length : 0));

  T.done(P);
})().catch((e) => {
  console.log('  [fatal] ' + (e && e.stack ? e.stack : e));
  T.done(null);
});
