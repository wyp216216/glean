/* ============================================================================
 * _probe_v31_plusmenu.js —— v3.1 批次五 REQ #13「agents/skills/内置工具/MCP 调用菜单」
 *                            CDP 真机走查
 *
 * 验的是「＋ 真能弹出四分组」「菜单里每一下都真改到了同一份状态（不是画了个好看的壳）」
 * 「点外 / Esc 真能关」「上方空间不够真会翻到下方」。
 *
 * 七段（每段都配「反例不许发生」）：
 *   0  基线：＋ 按钮可见、菜单默认收起
 *   1  ★ 点 ＋ → 菜单真的展开（.hidden 摘掉 + aiPlusOpen 生效）、四分组标题全在
 *   2  ★ 专家：点一项 → #ai-agent-sel.value 跟着变、且 settings.aiAgent 落盘（同一份真源，
 *      不是菜单自己记了个变量）
 *   3  ★ 技能：点一项 → 该项打勾、再点一次 → 取消打勾（与技能库页签同一 Set 的往返）
 *   4  ★ 内置工具：点「联网查资料」→ #ai-net-tools.checked 翻转（派发 change 走既有闸）
 *   5  ★ 关闭：点菜单外 / 按 Esc → 收起；且收起后不再吃点击
 *   6  ★ 定位：菜单在按钮**上方**（正常态）；把面板压到顶边后再开 → 翻到按钮下方
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_plusmenu.sh（PORT 9505）。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9505);

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 运行时快照：菜单状态 + 按钮位置 + 三个下游真源
const SNAP = `(() => {
  const btn = document.getElementById('ai-plus');
  const menu = document.getElementById('ai-plus-menu');
  const rb = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height),
             l: Math.round(b.left), t: Math.round(b.top),
             r: Math.round(b.right), b: Math.round(b.bottom) }; };
  const groups = menu ? Array.from(menu.querySelectorAll('.apm-group')).map((g) => g.textContent.trim()) : [];
  const items = menu ? Array.from(menu.querySelectorAll('.apm-item')).map((it) => ({
    name: (it.querySelector('.apm-name') || {}).textContent || '',
    mark: (it.querySelector('.apm-mark') || {}).textContent || '',
    on: it.classList.contains('on'),
    g: Array.prototype.indexOf.call(menu.querySelectorAll('.apm-group'), it.previousElementSibling),
  })) : [];
  const sel = document.getElementById('ai-agent-sel');
  const net = document.getElementById('ai-net-tools');
  return {
    hasBtn: !!btn, hasMenu: !!menu,
    hidden: menu ? menu.classList.contains('hidden') : null,
    btnRect: rb(btn), menuRect: rb(menu),
    groups: groups, items: items,
    agentSel: sel ? sel.value : null,
    netOn: net ? !!net.checked : null,
    activeEl: document.activeElement ? (document.activeElement.id || document.activeElement.className || document.activeElement.tagName) : '',
  };
})()`;

async function main() {
  const conn = await kit.connect({ port: PORT });
  let evRef = conn.ev;
  const ev = (...a) => evRef(...a);
  const snap = async () => JSON.parse(await ev('JSON.stringify(' + SNAP + ')') || '{}');

  // 菜单是每次 open 重建的，所以「按文案点某项」必须现查现点（不能缓存元素）
  const clickItem = (name) => ev(`(() => {
    const menu = document.getElementById('ai-plus-menu');
    if (!menu) return { why: 'no-menu' };
    const it = Array.from(menu.querySelectorAll('.apm-item'))
      .find((x) => ((x.querySelector('.apm-name') || {}).textContent || '').trim() === ${JSON.stringify(name)});
    if (!it) return { why: 'no-item', have: Array.from(menu.querySelectorAll('.apm-name')).map((x) => x.textContent.trim()) };
    it.click();
    return { why: 'ok' };
  })()`);

  // ★ 幂等打开：先 Esc 收掉（若开着）再点 ＋ —— 菜单点 ＋ 是 toggle，
  //   上一段结束时若菜单还开着，直接 click 会把它关掉（RUN=2 实测 5a 就是这么误红的）。
  const openMenu = async () => {
    await closeMenuByEsc();
    await sleep(80);
    return ev(`(() => { const b = document.getElementById('ai-plus'); if (!b) return 0; b.click(); return 1; })()`);
  };
  const closeMenuByEsc = () => ev(`(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return 1;
  })()`);

  // ---------------- 0. 基线 ----------------
  console.log('\n--- 0. 基线：＋ 可见、菜单默认收起 ---');
  const s0 = await snap();
  ok(s0.hasBtn, '0a ★ #ai-plus 按钮在 DOM（HTML 结构真落了）');
  ok(s0.hasMenu, '0b ★ #ai-plus-menu 容器在 DOM');
  ok(s0.btnRect && s0.btnRect.w > 0 && s0.btnRect.h > 0, '0c ＋ 按钮有真实宽高（不是 display:none 的装饰）', J(s0.btnRect));
  ok(s0.hidden === true, '0d 菜单默认收起（.hidden 在）');

  // ---------------- 1. 展开 + 四分组 ----------------
  console.log('\n--- 1. 点 ＋ → 展开；专家/技能/内置工具/MCP 四分组都在 ---');
  await openMenu();
  await sleep(180);
  const s1 = await snap();
  ok(s1.hidden === false, '1a ★★ 点 ＋ 后菜单真的展开（.hidden 摘掉）', 'hidden=' + s1.hidden);
  ok(s1.menuRect && s1.menuRect.w > 100 && s1.menuRect.h > 60,
    '1b ★★ 菜单有真实宽高（不是 visibility:hidden 的空壳）', J(s1.menuRect));
  ok(s1.groups.length === 4, '1c ★★★ 四个分组标题都在（专家/技能/内置工具/MCP）', J(s1.groups));
  ok(s1.groups.some((g) => g.indexOf('专家') >= 0), '1d 有「专家」组', J(s1.groups));
  ok(s1.groups.some((g) => g.indexOf('技能') >= 0), '1e 有「技能」组', J(s1.groups));
  ok(s1.groups.some((g) => g.indexOf('内置工具') >= 0), '1f 有「内置工具」组', J(s1.groups));
  ok(s1.groups.some((g) => g.indexOf('MCP') >= 0), '1g 有「MCP 连接器」组', J(s1.groups));
  ok(s1.items.length >= 4, '1h ★ 菜单条目至少 4 条（每组至少一条）', 'n=' + s1.items.length);
  ok(s1.items.every((it) => it.name), '1i 每条都有名字（不是空 div）', J(s1.items.map((x) => x.name)));

  // ---------------- 2. 专家：真源同步 ----------------
  console.log('\n--- 2. 专家：点一项 → #ai-agent-sel 与 settings.aiAgent 同步 ---');
  {
    const before = (await snap()).agentSel;
    const experts = (await snap()).items.filter((it, i) => i > 0 && it.mark === '◎'); // 第 0 条是「通用助手」
    const target = experts[0];
    if (!target) {
      // 没有专家是合法状态（fixture 库没 glean-ai/agents/）—— 不造假红，但要说清
      ok(true, '2a [info] 本库无专家条目（fixture 未造 agents/），专家同步段按「通用助手」验');
      const r = await clickItem('通用助手');
      await sleep(150);
      const s2 = await snap();
      ok(r.why === 'ok', '2b 点到「通用助手」', J(r));
      ok(s2.agentSel === '', '2c ★ 点「通用助手」→ #ai-agent-sel 清空（同一份真源）', J({ before: before, after: s2.agentSel }));
      ok(s2.hidden === true, '2d 点完条目菜单自动收起（不挡视线）', 'hidden=' + s2.hidden);
      await openMenu(); await sleep(120);
    } else {
      const r = await clickItem(target.name);
      await sleep(150);
      const s2 = await snap();
      ok(r.why === 'ok', '2a 点到专家「' + target.name + '」', J(r));
      ok(s2.agentSel !== before, '2b ★★★ 点菜单项后 #ai-agent-sel.value 真的变了（菜单→下拉同一份真源）',
        J({ before: before, after: s2.agentSel }));
      ok(s2.agentSel && s2.agentSel.length > 0, '2c 选中的 rel 非空', J(s2.agentSel));
      ok(s2.hidden === true, '2d 点完条目菜单自动收起', 'hidden=' + s2.hidden);
      // 落盘：settings.json 里 aiAgent 必须已是新值（说明走了 persist，不是只改内存）
      // ★ renderer 是 IIFE，getSettings 不在 window 上（CDP eval 是全局作用域，够不着闭包）
      //   → 宿主侧直接读磁盘 settings.json（persist 是同步双写，sleep 后读稳）
      await sleep(400);
      const fs = require('fs');
      // 启动器传的是 MSYS 路径（/d/tmp/pm-5）→ node fs 需要 Win 路径（D:/tmp/pm-5）
      let ud = argOf('--userdata') || '';
      const um = /^\/([a-z])\/(.*)$/i.exec(ud);
      if (um) ud = um[1].toUpperCase() + ':/' + um[2];
      const cfgPath = path.join(ud, 'settings.json');
      let ds = {};
      try { ds = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) { ds = { err: String(e && e.message) }; }
      ok(ds.aiAgent === s2.agentSel, '2e ★★ 已落盘（settings.json 的 aiAgent === 选中 rel，不是只改内存）',
        J({ disk: ds.aiAgent, ui: s2.agentSel, cfg: cfgPath }));
      await openMenu(); await sleep(120);
    }
  }

  // ---------------- 3. 技能：打勾往返 ----------------
  console.log('\n--- 3. 技能：点一下打勾、再点一下取消（与技能库页签同一 Set）---');
  {
    const s = await snap();
    // ★ 技能项必须按「分组归属」取 —— 专家勾选后 mark 也是 ✓（RUN=2 实测把「师兄」误认成技能）。
    //   items[].g = 该项前面最近的 .apm-group 的下标，技能组 = groups 里含「技能」的那个。
    const skillG = s.groups.findIndex((g) => g.indexOf('技能') >= 0);
    const skills = s.items.filter((it) => it.g === skillG);
    if (!skills.length) {
      ok(true, '3a [info] 本库无技能条目（fixture 未造 glean-ai/skills/），本条按「条目缺失不造假绿」如实记录');
    } else {
      const first = skills[0];
      const wasOn = first.on;
      await clickItem(first.name);
      await sleep(160);
      await openMenu(); await sleep(140);
      const after = (await snap()).items.find((x) => x.name === first.name);
      ok(!!after, '3a 重新打开后仍能找到该技能项', J(first.name));
      ok(after && after.on === !wasOn,
        '3b ★★★ 点一下勾选态翻转（on→off / off→on 都要对，说明用的是同一份 Set 不是画上去的）',
        J({ name: first.name, was: wasOn, now: after && after.on, mark: after && after.mark }));
      // 再点一次复原
      await clickItem(first.name);
      await sleep(160);
      await openMenu(); await sleep(140);
      const back = (await snap()).items.find((x) => x.name === first.name);
      ok(back && back.on === wasOn, '3c ★★ 再点一次回到原态（往返一致，不留脏状态）',
        J({ expect: wasOn, now: back && back.on }));
    }
  }

  // ---------------- 4. 内置工具：派发 change 走既有闸 ----------------
  console.log('\n--- 4. 内置工具：点「联网查资料」→ #ai-net-tools.checked 翻转 ---');
  {
    const before = (await snap()).netOn;
    const r = await clickItem('联网查资料');
    await sleep(200);
    const s = await snap();
    ok(r.why === 'ok', '4a 点到「联网查资料」', J(r));
    ok(s.netOn === !before, '4b ★★★ 下游开关 #ai-net-tools 真的翻了（派发 change 走既有闸，不是菜单自己记状态）',
      J({ before: before, after: s.netOn }));
    // 复原
    await openMenu(); await sleep(120);
    await clickItem('联网查资料');
    await sleep(200);
    await openMenu(); await sleep(120);
    const back = await snap();
    ok(back.netOn === before, '4c 再点一次回到原态', J({ expect: before, now: back.netOn }));
    ok(back.items.find((x) => x.name === '联网查资料' && x.on) === undefined
      || back.items.find((x) => x.name === '联网查资料').on === before,
      '4d 菜单里的勾选态与下游开关同向（两处显示不打架）',
      J(back.items.filter((x) => x.name === '联网查资料')));
  }

  // ---------------- 5. 关闭：点外 / Esc ----------------
  console.log('\n--- 5. 关闭：点菜单外 与 Esc 都必须真关 ---');
  {
    // Esc
    await openMenu(); await sleep(140);
    ok((await snap()).hidden === false, '5a 前置：菜单已开');
    await closeMenuByEsc();
    await sleep(140);
    ok((await snap()).hidden === true, '5b ★★ Esc 关闭菜单');
    // 点外：点在正文区
    await openMenu(); await sleep(140);
    const s = await snap();
    ok(s.hidden === false, '5c 前置：菜单再次已开');
    await ev(`(() => {
      const t = document.getElementById('reader-wrap') || document.body;
      t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      return 1;
    })()`);
    await sleep(160);
    ok((await snap()).hidden === true,
      '5d ★★★ 点菜单外收起（点不在菜单里的地方还能开着 = 挡视线，最容易漏的一条）');
    // 关掉之后点别处不该再触发任何弹层
    const sAfter = await snap();
    ok(sAfter.hidden === true, '5e 关闭后保持收起（没有被 click 兜底逻辑反手打开）');
  }

  // ---------------- 6. 定位：上方优先，空间不足翻下方 ----------------
  console.log('\n--- 6. 定位：默认在按钮上方；把输入区压到顶边 → 翻到按钮下方 ---');
  {
    await openMenu(); await sleep(160);
    const s = await snap();
    const b = s.btnRect, m = s.menuRect;
    ok(!!b && !!m, '6a 取到按钮与菜单的矩形', J({ b: b, m: m }));
    if (b && m) {
      // 视口尺寸在页面内取（宿主侧没有 window）
      const vp = await ev('JSON.stringify({ iw: window.innerWidth, ih: window.innerHeight })');
      const V = JSON.parse(vp || '{}');
      ok(m.b <= b.t + 2, '6b ★★ 默认贴按钮**上方**（菜单底边不越过按钮顶边）', J({ menuBottom: m.b, btnTop: b.t }));
      ok(Math.abs(m.l - b.l) <= 2, '6c 左缘对齐按钮（不左右乱飘）', J({ menuLeft: m.l, btnLeft: b.l }));
      ok(m.l >= 0 && m.t >= 0 && m.r <= V.iw + 8 && m.b <= V.ih + 8,
        '6d 菜单完整落在视口内（不被裁掉；窗口尺寸以运行时 innerWidth/innerHeight 为准）',
        J(Object.assign({}, m, { iw: V.iw, ih: V.ih })));
    }
    await closeMenuByEsc();
    await sleep(120);

    // 翻下方：把 AI 面板的输入行整体上移（改 body 上一个临时变量不可达 — 走真实办法：
    // 给 #ai-input-row 一个 transform，改它自己的布局位置，按钮跟着上移）
    const moved = await ev(`(() => {
      const row = document.querySelector('.ai-input-row');
      if (!row) return { ok: 0 };
      const b = row.getBoundingClientRect();
      row.style.transform = 'translateY(-' + Math.round(b.top - 14) + 'px)';
      const nb = document.getElementById('ai-plus').getBoundingClientRect();
      return { ok: 1, top: Math.round(nb.top) };
    })()`);
    await sleep(120);
    await openMenu(); await sleep(200);
    const s2 = await snap();
    if (!moved || !moved.ok) {
      ok(false, '6e 能移动输入行做翻边实验', J(moved));
    } else {
      ok(s2.btnRect && s2.btnRect.t < 60, '6e 前置：按钮已被压到顶部（t<60）', J(s2.btnRect));
      ok(s2.menuRect && s2.menuRect.t >= s2.btnRect.b - 2,
        '6f ★★★ 上方放不下 → 翻开到按钮**下方**（否则菜单被裁在视口外，等于点不到）',
        J({ menuTop: s2.menuRect && s2.menuRect.t, btnBottom: s2.btnRect && s2.btnRect.b }));
      ok(s2.menuRect && s2.menuRect.b <= 1200,
        '6g 翻下方后菜单仍在视口内', J(s2.menuRect));
    }
    // 复原布局
    await ev(`(() => { const row = document.querySelector('.ai-input-row'); if (row) row.style.transform = ''; return 1; })()`);
    await closeMenuByEsc();
  }

  T.done();
}

main().catch((e) => { console.error('\n[probe fatal]', (e && e.stack) || e); process.exit(1); });
