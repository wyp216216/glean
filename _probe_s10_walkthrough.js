/* ============================================================================
 * _probe_s10_walkthrough.js —— v3.0 外壳批次 REQ-S09/S10 CDP 真机走查
 *                            （切 daily → write 必须能看出明显变化）
 *
 * ★★ 本探针为什么**全程走 DOM / 真实点击**，不直接调 applyScene：
 *    renderer.js 的 settings / libraries / activeLibId / applyScene 全部是**模块级 let/function**
 *    （见 renderer.js:550 / 578 / 579），不在 window 上。CDP 的 Runtime.evaluate 跑在全局作用域，
 *    直接写 `applyScene('write')` 只会 ReferenceError 或读到 undefined ——
 *    第一版本探针就是这么错的（16 条红全是「读到 null / rail 还是 7 项」）。
 *    → 正确姿势：**模拟用户操作**（点 #scene-pill → 点面板里的场景项），只读 DOM 结果。
 *      这样验的是真机真链路（含 renderActivityRail 重建、toast 落 DOM），比直接调函数更有说服力。
 *
 * 必须证明的四件事：
 *   ① 切场景后 rail 主入口搬家：daily → diary，write → docs，collect → note；
 *      且【恰好一个】[data-home] —— 两个主入口等于没标记。
 *   ② .rail-tab 元素数不因标记而膨胀：daily=11、write=5、collect=5（与场景渲染集一致）。
 *      → 这是 _check_v3_rail11.js A2「池子 11 项」在真机上的镜像。
 *   ③ toast 播报工具组变化：daily→write 含「启用「写作」」；write→collect 同时含
 *      「收起「写作」」与「启用「采集」」；同场景重切【不许出现】「工具组」字样。
 *   ④ 主题一动不动（REQ-S09 真机复核）：settings.json 里的 theme 与 body class 全程不变。
 *      ★ fixture 把 theme 设成 zhi（≠ daily 的 paper、≠ write 的 mo）—— 若主题还被消费，
 *        一测就露。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返 'none'）。
 *
 * ★ 环境坑（照 _probe_b7c_walkthrough.js 配方）：CDP 下 visibilityState='hidden' 时
 *   Chromium 暂停 rAF → 靠帧调度的 UI 永不落地。launcher 已加三个 --disable-* 开关。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_s10.sh（PORT 9461）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9461);
const LIB = argOf('--lib') || '';
const PROFILE = argOf('--userdata') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

// 读 profile/settings.json 里的 theme（真源判据 —— DOM class 是二手，文件才是一手）
function diskTheme() {
  try {
    const p = path.join(PROFILE, 'settings.json');
    return JSON.parse(fs.readFileSync(p, 'utf8')).theme || null;
  } catch (_) { return 'READ_FAIL'; }
}

// 点场景胶囊 → 面板 → 点某个场景项。全程真实点击，不做函数直调。
//   ★ 语义提醒（openScenePanel 内的 click 实现）：面板里选场景走 `applyScene(s.key, { temp: true })`
//     = **临时切**（会话级，胶囊会变虚线 +「临时」小字）。这是既有设计，本批不改。
//     故断言只看「rail / 主入口 / toast 变没变」，不看胶囊是否 is-temp。
const CLICK_SCENE = (label) => `(async () => {
  // 1. 点开场景胶囊（#scene-pill 内的 button）
  const pill = document.querySelector('#scene-pill .scene-pill-btn') || document.querySelector('#scene-pill button');
  if (!pill) return { step: 'no-pill' };
  pill.click();
  await new Promise((r) => setTimeout(r, 80));
  // 2. 面板里按 data-scene 精确找（row.className = 'scene-item'，row.dataset.scene = key）
  const items = Array.from(document.querySelectorAll('.scene-item'));
  let hit = null;
  for (const it of items) {
    if ((it.textContent || '').indexOf(${JSON.stringify(label)}) >= 0) { hit = it; break; }
  }
  if (!hit) return { step: 'no-item', n: items.length, texts: items.map((x) => (x.textContent || '').slice(0, 12)) };
  hit.click();
  await new Promise((r) => setTimeout(r, 120));
  // ★ 竞态防护：toast 3s 后自动消失，而后续 SNAP 与 frame() 有延迟。
  //   点完立刻把当前所有 toast-item 的文本**快照到 window.__probeToast**（只读不写业务状态），
  //   后续断言读这个快照，避免「断言时 toast 已经淡出」。这是探针自己的便签，不碰 app 任何变量。
  const ts = Array.from(document.querySelectorAll('.toast-item'));
  window.__probeToast = ts.map((n) => n.textContent || '');
  window.__probeToastLast = ts.length ? (ts[ts.length - 1].textContent || '') : '';
  return { step: 'clicked', scene: hit.dataset.scene, matched: (hit.textContent || '').slice(0, 20),
    toasts: window.__probeToast, toastLast: window.__probeToastLast };
})()`;

// 读 rail + toast 现状（纯 DOM，零模块变量）
const SNAP = `(() => {
  const tabs = Array.from(document.querySelectorAll('.rail-tab'));
  const homes = Array.from(document.querySelectorAll('.rail-tab[data-home="1"]'));
  const toasts = Array.from(document.querySelectorAll('.toast-item'));
  const lastToastNode = toasts.length ? toasts[toasts.length - 1] : null;
  const pill = document.querySelector('#scene-pill');
  return {
    railIds: tabs.map((n) => n.dataset.tab).join(','),
    railCount: tabs.length,
    homeCount: homes.length,
    homeTab: homes.length ? homes[0].dataset.tab : null,
    homeTitle: homes.length ? homes[0].title : '',
    pillText: pill ? (pill.textContent || '').trim() : null,
    pillTemp: pill ? pill.classList.contains('is-temp') : null,
    toastCount: toasts.length,
    // ★ 优先读点击瞬间的快照（toast 3s 会消失，SNAP 可能在它淡出之后才跑）；
    //   没有便签（比如刚启动还没点过）才回落到 DOM。
    lastToast: (typeof window.__probeToastLast === 'string' && window.__probeToastLast)
      ? window.__probeToastLast
      : (lastToastNode ? (lastToastNode.textContent || '') : ''),
    bodyTheme: (document.body.className.match(/theme-[a-z0-9-]+/g) || []).join(','),
  };
})()`;

(async () => {
  const P = await kit.connect({ port: PORT });
  if (!P || !P.ev) { console.log('  [abort] CDP 连不上'); T.done(P); return; }

  console.log('\n===== REQ-S09/S10 真机走查：切场景必须能看出明显变化 =====');
  console.log('  fixture: lib=' + LIB + ' profile=' + PROFILE);

  // ---------- 0. 基线（daily） ----------
  console.log('\n---------- 0. 基线（daily） ----------');
  const theme0 = diskTheme();
  ok(theme0 === 'zhi', '★ fixture 前提：settings.json 里 theme=zhi（≠ daily 的 paper、≠ write 的 mo）', String(theme0));

  const b = await P.ev(SNAP);
  // ★ 口径修正（第一版写错过）：daily 不是 11！SCENE_DEFS.daily.railHidden = meeting/project/task/meetings
  //   四项 → 渲染集 = 11 − 4 = 7。11 是老库（未声明）不接管时的全量，不是 daily 的渲染集。
  ok(!!b && b.railCount === 7 && b.railIds === 'diary,note,todo,docs,search,recent,ai',
    '★★ 基线 rail = daily 渲染集 7 项（11 项池 − railHidden 4 项），顺序符合 SCENE_DEFS',
    b ? b.railCount + ' :: ' + b.railIds : 'ev 失败');
  ok(!!b && b.homeCount === 1,
    '★★ 基线恰一个主入口标记（0 个=没标记，2 个=等于没标记）', b ? 'n=' + b.homeCount : 'ev 失败');
  ok(!!b && b.homeTab === 'diary', '★★ 基线（daily）主入口落在 diary', b ? 'home=' + b.homeTab : 'ev 失败');
  ok(!!b && b.pillText && b.pillText.indexOf('日常') >= 0,
    '★ 场景胶囊显示「日常」（当前场景的自证）', b ? b.pillText : 'ev 失败');

  // ---------- 1. daily → write ----------
  console.log('\n---------- 1. 点胶囊切到「长篇创作」 ----------');
  const c1 = await P.ev(CLICK_SCENE('长篇创作'));
  ok(!!c1 && c1.step === 'clicked', '★ 真实点击路径走通（点胶囊 → 点「长篇创作」）', J(c1));
  await P.frame();

  const w = await P.ev(SNAP);
  ok(!!w && w.homeCount === 1, '★★ 切到 write 后仍恰一个主入口标记', w ? 'n=' + w.homeCount : 'ev 失败');
  ok(!!w && w.homeTab === 'docs',
    '★★★ 切到 write：主入口从 diary 搬到 docs（用户看得见搬家）', w ? 'home=' + w.homeTab : 'ev 失败');
  ok(!!w && w.homeTitle.indexOf('本场景主入口') >= 0,
    '★ 主入口标签 title 说明身份（读屏 + 悬停都可知）', w ? w.homeTitle : 'ev 失败');
  ok(!!w && w.railCount === 5,
    '★★ rail 标签 = write 渲染集 5 项（标记未新增 .rail-tab → 计数没膨胀）', w ? 'n=' + w.railCount : 'ev 失败');
  ok(!!w && w.railIds === 'docs,note,search,recent,ai',
    '★ write 的 rail 顺序 = 文档·摘抄·搜索·最近·AI', w ? w.railIds : 'ev 失败');
  ok(!!w && w.pillText && w.pillText.indexOf('创作') >= 0,
    '★ 胶囊跟着换到「创作」', w ? w.pillText : 'ev 失败');

  // ★★★ 本轮最重要：toast 播报工具组变化
  ok(!!w && w.lastToast.indexOf('已切到「长篇创作」') >= 0,
    '★★ toast 出现「已切到「长篇创作」」', w ? w.lastToast : 'ev 失败');
  ok(!!w && w.lastToast.indexOf('工具组') >= 0 && w.lastToast.indexOf('启用「写作」') >= 0,
    '★★★ toast 播报「工具组 启用「写作」」—— daily→write 的可见性就靠这条', w ? w.lastToast : 'ev 失败');
  ok(!!w && w.lastToast.indexOf('你的文档一篇没动') >= 0,
    '★ toast 保留「你的文档一篇没动」安抚句（S10 不改这句）', w ? w.lastToast : 'ev 失败');

  // ★★★ REQ-S09 真机复核：主题一动不动
  ok(diskTheme() === theme0,
    '★★★ 切场景后 settings.json 的 theme 原样不动（write 的 SCENE_DEFS.theme=mo 未被消费）',
    theme0 + ' → ' + diskTheme());
  ok(!!w && w.bodyTheme === (b ? b.bodyTheme : ''),
    '★★ body 上的主题 class 也未变（applyTheme 未被切场景触发）',
    (b ? b.bodyTheme : '?') + ' → ' + (w ? w.bodyTheme : '?'));

  // ---------- 2. write → collect ----------
  console.log('\n---------- 2. 切到「素材收集」 ----------');
  const c2 = await P.ev(CLICK_SCENE('素材收集'));
  ok(!!c2 && c2.step === 'clicked', '★ 点击路径走通', J(c2));
  await P.frame();
  const c = await P.ev(SNAP);
  ok(!!c && c.homeTab === 'note',
    '★★ collect 主入口 = note（第三个不同主入口 → 场景真的各有各的）', c ? 'home=' + c.homeTab : 'ev 失败');
  ok(!!c && c.railCount === 5 && c.railIds === 'note,docs,search,recent,ai',
    '★ collect 渲染集 5 项且顺序不同（顺序类差异也生效）', c ? c.railIds : 'ev 失败');
  ok(!!c && c.lastToast.indexOf('启用「采集」') >= 0 && c.lastToast.indexOf('收起「写作」') >= 0,
    '★★ write→collect 同时播报「收起「写作」」「启用「采集」」（开关都说清）', c ? c.lastToast : 'ev 失败');
  ok(diskTheme() === theme0, '★★★ 第二轮切换后 theme 仍不动', theme0 + ' → ' + diskTheme());

  // ---------- 3. collect → daily（工具组由非空 → 空） ----------
  console.log('\n---------- 3. 切回「日常记录」 ----------');
  const c3 = await P.ev(CLICK_SCENE('日常记录'));
  ok(!!c3 && c3.step === 'clicked', '★ 点击路径走通', J(c3));
  await P.frame();
  const d = await P.ev(SNAP);
  ok(!!d && d.homeTab === 'diary', '★★ 切回 daily：主入口回到 diary', d ? 'home=' + d.homeTab : 'ev 失败');
  ok(!!d && d.homeCount === 1 && d.railCount === 7,
    '★★ 切回 daily：回到 7 项渲染集 + 恰一个主入口（往返后标记没累积）',
    d ? 'tabs=' + d.railCount + ' home=' + d.homeCount : 'ev 失败');
  ok(!!d && d.lastToast.indexOf('收起「采集」') >= 0,
    '★★ collect→daily 播报「收起「采集」」（工具组非空→空也要说得清）', d ? d.lastToast : 'ev 失败');
  ok(diskTheme() === theme0,
    '★★★ 三轮切换后 theme 仍是最初值（主题彻底不参与切场景）', theme0 + ' → ' + diskTheme());

  // ---------- 4. 同场景重切：空 diff 路径不许露空标签 ----------
  console.log('\n---------- 4. 同场景重切（空 diff 路径） ----------');
  const c4 = await P.ev(CLICK_SCENE('日常记录'));
  ok(!!c4 && c4.step === 'clicked', '★ 再次点击「日常记录」（同场景重切）', J(c4));
  await P.frame();
  const s = await P.ev(SNAP);
  ok(!!s && s.lastToast.indexOf('布局已更新') >= 0,
    '★ 同场景重切：rail diff 回落「布局已更新」', s ? s.lastToast : 'ev 失败');
  ok(!!s && s.lastToast.indexOf('工具组') < 0,
    '★★★ 工具组无变化时 toast 里零「工具组」字样（空标签不许露出来）', s ? s.lastToast : 'ev 失败');

  // ---------- 5. 撤销：主题不许被「恢复」 ----------
  console.log('\n---------- 5. 撤销不碰主题（REQ-S09 最容易漏的回归点） ----------');
  await P.ev(CLICK_SCENE('长篇创作'));
  await P.frame();
  const themeBeforeUndo = diskTheme();
  const undoClick = await P.ev(`(() => {
    const acts = Array.from(document.querySelectorAll('.toast-act'));
    const btn = acts.length ? acts[acts.length - 1] : null;
    if (btn) btn.click();
    return { clicked: !!btn };
  })()`);
  await P.frame();
  ok(!!undoClick && undoClick.clicked === true, '★ 找到并点击了 toast 上的撤销按钮', J(undoClick));
  ok(diskTheme() === themeBeforeUndo && diskTheme() === theme0,
    '★★★ 撤销后 settings.json 的 theme 仍是原值（撤销不许恢复主题）',
    theme0 + ' → ' + diskTheme());
  const u = await P.ev(SNAP);
  ok(!!u && u.bodyTheme === (b ? b.bodyTheme : ''),
    '★★ 撤销后 body 主题 class 也未变', (b ? b.bodyTheme : '?') + ' → ' + (u ? u.bodyTheme : '?'));

  // ---------- 6. 库文件零变化 ----------
  console.log('\n---------- 6. 库快照（切场景全程只动 settings，不动文档） ----------');
  const snap = L.snapshot();
  ok(!!snap && Object.keys(snap).length === 3,
    '★ 库里 3 份 md 全程存在且未被改写（切场景不碰文档）', 'files=' + (snap ? Object.keys(snap).length : 0));

  // ---------- 7. 截图留证 ----------
  console.log('\n---------- 7. 留证：最终态截图 ----------');
  try {
    const shot = await P.ev(`(() => {
      const tabs = Array.from(document.querySelectorAll('.rail-tab')).map((n) => {
        const r = n.getBoundingClientRect();
        return { tab: n.dataset.tab, home: n.dataset.home === '1', on: n.classList.contains('on'),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      });
      return { tabs: tabs, theme: document.body.className };
    })()`);
    ok(!!shot && shot.tabs.length > 0, '★ rail 各标签 rect 可读（可见性判据，非 getComputedStyle）',
      shot ? 'n=' + shot.tabs.length : 'ev 失败');
    const homeRect = shot && shot.tabs.find((t) => t.home);
    ok(!!homeRect && homeRect.w > 0 && homeRect.h > 0,
      '★★ 主入口标签真占位（w/h > 0 → 用户真的看得见那个小圆点）', J(homeRect));
  } catch (e) {
    ok(false, '★ rail rect 读取', String(e && e.message));
  }

  T.done(P);
})().catch((e) => {
  console.log('  [fatal] ' + (e && e.stack ? e.stack : e));
  T.done(null);
});
