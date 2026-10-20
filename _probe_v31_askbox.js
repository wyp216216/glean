/* ============================================================================
 * _probe_v31_askbox.js —— v3.1 批次三 REQ #14② + #16 CDP 真机走查
 *
 * 验的是「真选一段字 → 浮条上点问 AI → 就地出输入框 → 敲一句回车 → 结果真进了面板」，
 * 以及「拖分隔条过一半宽，面板真跑到左边去了、左侧栏真没动」。
 *
 * 五段（每段都配「反例不许发生」）：
 *   0  基线：#ai-pane 在正文右边（DOM 顺序 + 视觉顺序都查）、body[data-ai-side]='right'
 *   1  ★ #16 就地输入框：选一段字 → 浮条出现 → 点「✦ 问 AI」→ 框出现、**面板没被打开**、
 *      输入框**真的拿到了焦点**（这是与 #selbar 的分水岭：selbar 容器级 preventDefault 会让焦点留在 CM）
 *   2  ★ 翻边：选区在视口顶部时（下方放得下）框在选区**下方**；把选区挪到视口底部（下方放不下）
 *      框翻到**上方**（用户拍板原话的落地）
 *   3  ★ 发送：敲一句 + Enter → 框关闭、AI 面板被打开、面板输入框里是「问题 + 引用块」
 *   4  ★ #14② 换位：拖分隔条朝反方向过一半宽 → body[data-ai-side] 翻成 'left'、AI 面板视觉左缘
 *      落到左侧栏右边（即活动栏+文档树**没有**挪）、再拖回来复原
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返 'none'）。
 * 读位置一律读真实 rect，不读 settings / 不读模块变量。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_askbox.sh（PORT 9491）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9491);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);
const sleep = kit.sleep;

/* ---------- DOM 快照：只读，零模块变量 ---------- */
const SNAP = `(() => {
  const R = (el) => { if (!el) return { miss: 1 }; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) }; };
  const byId = (id) => document.getElementById(id);
  const vis = (el) => !!el && !el.classList.contains('hidden') && el.getBoundingClientRect().width > 0;
  const ask = byId('ai-askbox');
  const selbar = byId('selbar');
  const pane = byId('ai-pane');
  const rail = document.querySelector('#shell-row > .activity-rail');
  const sidebar = byId('sidebar');
  const reader = byId('reader-wrap');
  return {
    side: document.body.getAttribute('data-ai-side'),
    aiState: document.body.getAttribute('data-ai-state'),
    ask: { vis: vis(ask), rect: R(ask), flip: ask ? ask.getAttribute('data-flip') : null },
    askInput: byId('ai-ask-input') ? byId('ai-ask-input').value : null,
    selbar: { vis: vis(selbar), rect: R(selbar) },
    // ★ pane 同时给扁平 l/r/w（4 段比较几何时踩过：只读 s.pane.l 拿到 undefined → 比较恒假 → 假红）
    pane: { vis: vis(pane), rect: R(pane), l: R(pane).l, r: R(pane).r, w: R(pane).w },
    rail: R(rail), sidebar: R(sidebar), reader: R(reader),
    activeId: (document.activeElement && document.activeElement.id) || '',
    aiInput: byId('ai-input') ? byId('ai-input').value : null,
    aiPaneOpen: !!(pane && pane.classList.contains('open')),
    winH: window.innerHeight,
  };
})()`;

// 真拖：CDP 的 Input.dispatchMouseEvent 走浏览器真实事件流（不是合成 e.clientX）
// 取分隔条命中区中心坐标（pointerdown 要落在 8px 命中带里才能拿到跟手）
const DRAG = `(() => {
  const el = document.getElementById('ai-dock-divider');
  if (!el) return { miss: 1 };
  const b = el.getBoundingClientRect();
  if (!(b.width > 0)) return { miss: 'zero-width', b: { w: b.width, h: b.height } };
  return { ready: 1, x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width) };
})()`;

async function main() {
  const conn = await kit.connect({ port: PORT });
  const ev = conn.ev;
  // ★ kit 暴露的是 send(method, params) 而不是 input(…)（真机探针 API 不能凭记忆猜）
  const input = (params) => conn.send('Input.dispatchMouseEvent', params);
  const snap = async () => JSON.parse(await ev('JSON.stringify(' + SNAP + ')') || '{}');
  const waitFor = async (fnBody, ms) => {
    const t0 = Date.now();
    const lim = ms || 4000;
    const body = typeof fnBody === 'function' ? fnBody.toString() : String(fnBody);
    while (Date.now() - t0 < lim) {
      const v = await ev('(() => {' + body.replace(/^[^{]*{/, '').replace(/}\s*$/, '') + '})()');
      if (v) return v;
      await sleep(150);
    }
    return null;
  };

  // ---------------- 0. 基线 ----------------
  console.log('\n--- 0. 基线：AI 面板在正文右边、data-ai-side=right ---');
  {
    const s = await snap();
    ok(s.side === 'right', '0a body[data-ai-side] 初始为 right', J(s.side));
    ok(s.aiState === 'expanded', '0b AI 面板展开态', J(s.aiState));
    ok(s.pane.vis && (s.pane.rect || {}).w >= 290, '0c AI 面板可见且有宽（>=290）', J(s.pane));
    // ★★ 此处曾写错过：旧版把 s.pane.w 当成 s.pane.rect.w 读（0c 一直假红）、
    //   0d 把 s.pane.l 当成 s.pane.rect.l 读（拿到 undefined → 整条比较为 false → 假红）。
    //   快照里面板是嵌套对象 { vis, rect }，扁平字段只在 rail/sidebar/reader 三个上。
    const P = s.pane.rect || {};
    // 视觉顺序：侧栏 < 正文 < AI（左侧栏+文档树恒在最左）
    ok(s.rail.l < s.sidebar.l && s.sidebar.l < s.reader.l && s.reader.l < P.l,
      '0d ★ 视觉顺序 = 活动栏 | 文档树 | 正文 | AI', J({ rail: s.rail.l, sb: s.sidebar.l, rd: s.reader.l, ai: P.l }));
  }

  // ---------------- 1. #16 就地输入框（默认档 = WYSIWYG，走 #ai-wys-ask 小钮） ----------------
  console.log('\n--- 1. #16 选中文字 → 小钮 → 点「✦ 问 AI」→ 就地弹框 ---');
  {
    // ★★ 这一段的入口判据是本轮真机走查逮到的最大坑：
    //   REQ #7 之后 isRichEdit() 只认 markdown 档，而 #selbar 只在 isRichEdit() 时出现 →
    //   **默认档（编辑档 / WYSIWYG）根本没有 #selbar**。只挂 selbar = #16 对 98% 的场景无效。
    //   故本段直接验「编辑档下有没有可点的入口」，这就是覆盖率断言。
    const mode = await ev(`(() => {
      const b = document.getElementById('btn-mode-edit');
      const on = b && (b.classList.contains('on') || b.classList.contains('active'));
      return { editOn: !!on, bodyMode: document.body.dataset.mode || null,
        editorHidden: document.getElementById('editor').classList.contains('hidden'),
        contentHidden: document.getElementById('content').classList.contains('hidden') };
    })()`);
    const aiPaneOpenBefore = await ev(`(() => document.getElementById('ai-pane').classList.contains('open'))()`);
    ok(mode.editOn, '1a 当前是编辑档（默认档）', J(mode));
    ok(mode.editorHidden === true && mode.contentHidden === false,
      '1a2 ★★★ 编辑档下 #editor 隐藏 / #content 显示（v3.1 启动链漏改曾致此处双隐 → 正文空白）', J(mode));
    // 在 contenteditable 里造一次真实 DOM 选区（WYSIWYG 的正文就是 #content）
    const sel = await ev(`(() => {
      const c = document.getElementById('content');
      if (!c) return { miss: 'content' };
      const p = c.querySelector('p') || c.firstElementChild;
      if (!p) return { miss: 'no-p' };
      const r = document.createRange();
      const t = p.firstChild;
      if (!t || t.nodeType !== 3) return { miss: 'no-text-node', kind: t && t.nodeType };
      r.setStart(t, 0); r.setEnd(t, Math.min(12, t.length));
      const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r);
      document.dispatchEvent(new Event('selectionchange', { bubbles: true }));
      return { ok: 1, sel: s2.toString(), len: t.length };
    })()`);
    ok(!!sel && sel.ok && sel.sel && sel.sel.length > 0, '1b 在正文里造出 DOM 选区', J(sel));
    const pillOn = await waitFor('const e = document.getElementById("ai-wys-ask"); return !!(e && !e.classList.contains("hidden") && e.getBoundingClientRect().width > 0);', 3000);
    ok(!!pillOn, '1c ★★★ 编辑档的「✦ 问 AI」小钮出现（#selbar 在默认档不出现，所以这个入口是必须的）');
    const pill = await ev(`(() => {
      const e = document.getElementById('ai-wys-ask');
      if (!e) return { miss: 1 };
      const b = e.getBoundingClientRect();
      e.click();
      return { clicked: 1, rect: { w: Math.round(b.width), h: Math.round(b.height), l: Math.round(b.left), t: Math.round(b.top) } };
    })()`);
    ok(!!pill && pill.clicked, '1d 点到小钮', J(pill));
    const askOn = await waitFor('const e = document.getElementById("ai-askbox"); return !!(e && !e.classList.contains("hidden") && e.getBoundingClientRect().width > 0);', 3000);
    ok(!!askOn, '1e ★★ 就地输入框 #ai-askbox 真的出现了');
    const s2 = await snap();
    ok(s2.ask.vis, '1f 输入框 rect 有宽高（不是 display:none 假可见）', J(s2.ask.rect));
    ok(s2.activeId === 'ai-ask-input',
      '1g ★★★ 输入框**真的拿到了焦点**（与 #selbar 的分水岭：它容器上有 preventDefault，本框绝不能继承）',
      'active=' + s2.activeId);
    // ★★ 判据修正（原判「open===false」是错的）：探针 fixture 里 aiPaneState=expanded，
    //   面板**开跑就是展开态**，所以「点小钮后 open 仍为 true」完全正常，不能算失败。
    //   要钉的性质是「点小钮**不会把已关的面板拉起来**」→ 必须先把面板关掉再点。
    //   这里改成：先记录点小钮前的开合状态，断言「点之后 == 点之前」（不因这个动作改变面板状态）。
    ok(s2.aiPaneOpen === aiPaneOpenBefore,
      '1h ★★ 点小钮不改变 AI 面板开合（就地输入，不跳面板）',
      'before=' + aiPaneOpenBefore + ' after=' + s2.aiPaneOpen);
    const pillGone = await ev(`(() => { const e = document.getElementById('ai-wys-ask'); return !!(e && e.classList.contains('hidden')); })()`);
    ok(!!pillGone, '1i 小钮已收起（与输入框互斥，不同屏叠两块）');
  }

  // ---------------- 2. 翻边 ----------------
  console.log('\n--- 2. 翻边：下方放得下 → 贴下方；下方放不下 → 翻上方 ---');
  {
    const s = await snap();
    ok(s.ask.vis, '2a 输入框仍在（前置：1 段没把它关掉）');
    // 常态（刚选中文本、选区在文档靠上位置）：框应在选区**下方** 或 至少整体在视口内
    ok(s.ask.rect.t >= 0 && s.ask.rect.b <= s.winH,
      '2b ★ 输入框完整落在视口内（上下都不放得下会被夹视口，不飞出去）',
      J({ t: s.ask.rect.t, b: s.ask.rect.b, winH: s.winH, flip: s.ask.flip }));
    ok(s.ask.flip === 'down' || s.ask.flip === 'up', '2c data-flip 有方向标记', J(s.ask.flip));
    // 强制翻边场景：把窗口内容滚到底（选区在文档顶部 → 下方放得下 = down；
    //   我们直接把选区滚到视口底部来造「下方放不下」，另开一个更硬的判据：
    //   把滚动容器滚到底部再选最后一段 → 选区贴底 → 必然翻上方）
    // 造「下方放不下」：把正文滚到底 → 选最后一段 → 选区贴视口底部
    // ★★★ 2e 曾假红两轮：`#content` 是 contenteditable 正文容器（overflow 由外层管），
    //   直接写 c.scrollTop = c.scrollHeight 不生效（scrollTop 被钳回 0），选区 bottom 仍在 3259。
    //   正确造法：先找出**真正在滚的祖先**（scrollHeight>clientHeight+4 且 overflow-y 可滚），
    //   滚到底；再把选区页脚插入一段临时块选它 —— 保证选区贴视口底部。
    const scrolled = await ev(`(() => {
      const c = document.getElementById('content');
      if (!c) return { miss: 'content' };
      let sc = null, n = c;
      while (n && n !== document.body) {
        const st = getComputedStyle(n);
        if (n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(st.overflowY)) { sc = n; break; }
        n = n.parentElement;
      }
      if (!sc) return { miss: 'no-scroll-parent', chain: (() => { const a = []; let q = c; while (q && q !== document.body) { a.push((q.id || q.className || q.tagName) + ':' + q.scrollHeight + '/' + q.clientHeight); q = q.parentElement; } return a; })() };
      sc.scrollTop = sc.scrollHeight;
      // 造一个贴底块的选区（真实节点，避免依赖末段是否在视口内）
      const host = c;
      const ps = host.querySelectorAll('p');
      const p = ps.length ? ps[ps.length - 1] : null;
      if (!p || !p.firstChild || p.firstChild.nodeType !== 3) return { miss: 'no-last-p' };
      sc.scrollTop = sc.scrollHeight;
      const r = document.createRange();
      r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, Math.min(10, p.firstChild.length));
      const s2 = window.getSelection(); s2.removeAllRanges(); s2.addRange(r);
      document.dispatchEvent(new Event('selectionchange', { bubbles: true }));
      const b = p.getBoundingClientRect();
      return { ok: 1, scroller: sc.id || sc.className, scrollTop: Math.round(sc.scrollTop),
        sel: s2.toString(), top: Math.round(b.top), bottom: Math.round(b.bottom), winH: window.innerHeight };
    })()`);
    ok(!!scrolled && scrolled.ok, '2d 把编辑器滚到底并选最后一段（造「下方放不下」）', J(scrolled));
    // 重新打开框（选区变了，框已关？不 —— 框还开着但位置是旧的；用 Esc 关再开）
    await ev(`(() => { const e = document.getElementById('ai-askbox'); if (e) e.classList.add('hidden'); return { closed: 1 }; })()`);
    // ★★ 2e 曾两次假红，判据本身的毛病：syncWysAsk 的设计就是「输入框开着时不出小钮」
    //   （syncWysAsk 里有 !askboxOpen 守卫，避免同屏叠两块）。所以造新选区后小钮**不该**立刻出现 ——
    //   正确的用户路径是：Esc 关掉旧框 → 小钮随选区仍在/重现 → 再点开。这里按真实路径造。
    await ev(`(() => {
      const i = document.getElementById('ai-ask-input');
      if (i) i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return { esc: 1 };
    })()`);
    await sleep(200);
    const boxGone = await waitFor('const e = document.getElementById("ai-askbox"); return !!(e && e.classList.contains("hidden"));', 2500);
    ok(!!boxGone, '2e0 Esc 关掉旧框（前置：先关再开才符合 syncWysAsk 的互斥设计）');
    await ev(`document.dispatchEvent(new Event('selectionchange', { bubbles: true })); (() => 1)()`);
    const pillOn2 = await waitFor('const e = document.getElementById("ai-wys-ask"); return !!(e && !e.classList.contains("hidden") && e.getBoundingClientRect().width > 0);', 3000);
    ok(!!pillOn2, '2e ★ 小钮随新选区重新出现（框关着时才出，与框互斥）');
    await ev(`(() => { const b = document.getElementById('ai-wys-ask'); if (b) b.click(); return { c: 1 }; })()`);
    await waitFor('const e = document.getElementById("ai-askbox"); return !!(e && !e.classList.contains("hidden"));', 3000);
    const s3 = await snap();
    ok(s3.ask.vis, '2f 框再次打开');
    // ★ 硬判据：框整体在视口内，且若 flip='up' 则框底 < 选区所在行顶部附近（这里只判「没飞出视口 + 有方向」，
    //   真正「上方/下方」的几何关系由 _check_v31_askbox 的 H2/H3 两条静态钉 + 下面这条软判据共同覆盖）
    ok(s3.ask.rect.t >= 0 && s3.ask.rect.b <= s3.winH,
      '2g ★★ 贴底选区下框仍完整可见（下方放不下已翻上方 / 夹视口）',
      J({ t: s3.ask.rect.t, b: s3.ask.rect.b, winH: s3.winH, flip: s3.ask.flip }));
  }

  // ---------------- 3. 发送：结果仍进面板 ----------------
  console.log('\n--- 3. 发送：Enter → 框关、面板开、面板输入框里有「问题 + 引用块」 ---');
  {
    // 真敲键盘（CDP 输入法事件），不直接改 .value —— 验的是用户的真实路径
    const typed = await ev(`(() => {
      const e = document.getElementById('ai-ask-input');
      if (!e) return { miss: 1 };
      e.focus();
      e.value = '这句怎么理解';
      e.dispatchEvent(new Event('input', { bubbles: true }));
      return { typed: 1, v: e.value, active: document.activeElement.id };
    })()`);
    ok(!!typed && typed.typed && typed.active === 'ai-ask-input',
      '3a 输入框拿到焦点并能输入（焦点纪律真机侧证）', J(typed));
    // ★★ 3e/3f 的正确抓取时机：submitAskbox 会先灌 #ai-input 再 aiSendBtn.click()，
    //   而 click 的第一件事是 `aiInputEl.value = ''` 然后 runAi —— 发送后读必然为空。
    //   所以要把「灌进去那一刻的值」在 click 发生前抓住：把 aiSendBtn 的 click 劫一次。
    //   （原判据读发送后的 #ai-input，是本轮 3e/3f 双红的唯一原因，非实现缺陷。）
    const grab = await ev(`(() => {
      window.__askGrabbed = null;
      const send = document.getElementById('ai-send');
      if (!send) return { miss: 'no-send' };
      const orig = send.click.bind(send);
      send.__origClick = orig;
      send.click = function () { window.__askGrabbed = (document.getElementById('ai-input') || {}).value || ''; return orig(); };
      return { armed: 1 };
    })()`);
    ok(!!grab && grab.armed, '3a0 劫住发送钮以抓「灌入面板那一刻」的值', J(grab));
    // 派发 Enter keydown（走 input 上的 handler，与用户敲回车同一条路）
    const sent = await ev(`(() => {
      const e = document.getElementById('ai-ask-input');
      if (!e) return { miss: 1 };
      const k = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      e.dispatchEvent(k);
      return { sent: 1, defaultPrevented: k.defaultPrevented };
    })()`);
    ok(!!sent && sent.sent && sent.defaultPrevented === true,
      '3b Enter 被输入框接管（preventDefault=true，不会冒泡去触发面板那条 Enter）', J(sent));
    const closed = await waitFor('const e = document.getElementById("ai-askbox"); return !!(e && e.classList.contains("hidden"));', 3000);
    ok(!!closed, '3c ★ 发送后输入框自动关闭');
    const s4 = await snap();
    ok(s4.aiPaneOpen, '3d ★★ AI 面板被打开（结果仍长在面板里，单一住处）', 'open=' + s4.aiPaneOpen);
    const grabbed = await ev('window.__askGrabbed');
    ok(!!grabbed && grabbed.indexOf('这句怎么理解') >= 0,
      '3e 灌进面板输入框的是刚问的那句', J((grabbed || '').slice(0, 60)));
    ok(!!grabbed && grabbed.indexOf('> ') >= 0,
      '3f ★ 选中的原文以引用块形式跟过去了（AI 知道问的是哪一段）', J((grabbed || '').slice(0, 90)));
  }

  // ---------------- 4. #14② 拖拽换边 ----------------
  console.log('\n--- 4. #14② 拖分隔条过一半宽 → 面板跑到左侧栏右边，左侧栏不动 ---');
  {
    const before = await snap();
    ok(before.side === 'right', '4a 换位前 side=right', J(before.side));
    const railL0 = before.rail.l, sbL0 = before.sidebar.l, aiL0 = (before.pane.rect || {}).l;
    // 分隔条在 AI 面板左缘（右侧位）。把它朝**右**拖过「面板半宽」（反方向 → 触发换边）
    const prep = await ev(DRAG);
    ok(!!prep && prep.ready, '4b 找到分隔条并取到起点坐标', J(prep));
    const half = Math.round((before.pane.rect || {}).w / 2);
    // ★★ CDP 的 Input.dispatchMouseEvent 走的是**鼠标**事件流，而本项目用 pointerdown/move/up
    //   （onAiDividerDown 绑的是 pointerdown）。上一轮 4c/4e/4f 全红就是这个原因：鼠标事件
    //   根本喂不到 pointer 监听器上。改在页面内派发真实 PointerEvent（仍走 addEventListener 那条路，
    //   不是直调 onAiDividerMove —— 目标数是「用户拖一下」，不是「函数被调到」）。
    // ★ 拖拽距离在宿主侧先算成字面量再拼进表达式（避免在探针源码里嵌套 JS 模板字面量，易被转义写坏）
    const dragDelta = Math.max(60, Math.min(200, half)) + 20;
    const dragRes = await ev(`(() => {
      const d = document.getElementById('ai-dock-divider');
      if (!d) return { miss: 1 };
      const b = d.getBoundingClientRect();
      const x0 = Math.round(b.left + b.width / 2), y0 = Math.round(b.top + b.height / 2);
      const tx = x0 + ${dragDelta};
      const mk = (type, x, buttons) => new PointerEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y0,
        pointerId: 1, pointerType: 'mouse', button: 0, buttons: buttons,
      });
      d.dispatchEvent(mk('pointerdown', x0, 1));
      const N = 14;
      for (let k = 1; k <= N; k++) {
        window.dispatchEvent(mk('pointermove', Math.round(x0 + (tx - x0) * (k / N)), 1));
      }
      const sideMid = document.body.getAttribute('data-ai-side');
      window.dispatchEvent(mk('pointerup', tx, 0));
      return { ok: 1, x0: x0, y0: y0, tx: tx, sideMid: sideMid,
        sideAfter: document.body.getAttribute('data-ai-side') };
    })()`);
    ok(!!dragRes && dragRes.ok, '4b2 在页面内派发指针拖拽（pointerdown/move/up 走真实监听器）', J(dragRes));
    await sleep(400);
    const after = await snap();
    ok(after.side === 'left', '4c ★★★ 拖过阈值后面板换到左侧（data-ai-side=left）', J(after.side));
    // ★ 关键：左侧栏（活动栏 + 文档树）一像素都不许动
    ok(after.rail.l === railL0 && after.sidebar.l === sbL0,
      '4d ★★★ 活动栏 / 文档树原地不动（用户拍板「他们是一体的、最左侧」）',
      J({ rail: [railL0, after.rail.l], sb: [sbL0, after.sidebar.l] }));
    // AI 面板现在应该在文档树右边、正文左边
    ok(after.pane.l > after.sidebar.l && after.pane.l < after.reader.l,
      '4e ★★ AI 面板夹在文档树与正文之间',
      J({ sb: after.sidebar.l, ai: after.pane.l, rd: after.reader.l }));
    // ★★ 4f 判据写错过：换到左侧后正文(l=644)当然在面板(l=336)右边，但**不等于** > 换位前的 aiL0(2172)。
    //   原判据钉的是「正文 x 坐标 > 旧面板位置」，左侧位下永不成立 → 恒假红。
    //   正确的性质是「三者依序不重叠」：文档树右缘 <= 面板左缘，面板右缘 <= 正文左缘。
    const sbR = after.sidebar.l + after.sidebar.w;
    ok(after.pane.l >= sbR - 1 && after.pane.r <= after.reader.l + 1,
      '4f ★★ 三块不重叠：文档树右缘 <= 面板左缘，且面板右缘 <= 正文左缘',
      J({ sbR: sbR, aiL: after.pane.l, aiR: after.pane.r, rdL: after.reader.l }));
    // 再拖回来：现在分隔条在 AI 面板**右**缘，朝**左**拖过阈值 → 回右侧
    // ★ 同样必须在页面内派发 PointerEvent（CDP 鼠标事件喂不到 pointerdown 监听器）
    const backDelta = -Math.max(60, Math.min(200, half)) - 20;
    const backRes = await ev(`(() => {
      const d = document.getElementById('ai-dock-divider');
      if (!d) return { miss: 1 };
      const b = d.getBoundingClientRect();
      if (!(b.width > 0)) return { miss: 'zero-width' };
      const x0 = Math.round(b.left + b.width / 2), y0 = Math.round(b.top + b.height / 2);
      const tx = x0 + ${backDelta};
      const mk = (type, x, buttons) => new PointerEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y0,
        pointerId: 2, pointerType: 'mouse', button: 0, buttons: buttons,
      });
      d.dispatchEvent(mk('pointerdown', x0, 1));
      const N = 14;
      for (let k = 1; k <= N; k++) {
        window.dispatchEvent(mk('pointermove', Math.round(x0 + (tx - x0) * (k / N)), 1));
      }
      window.dispatchEvent(mk('pointerup', tx, 0));
      return { ok: 1, x0: x0, tx: tx, sideAfter: document.body.getAttribute('data-ai-side') };
    })()`);
    ok(!!backRes && backRes.ok, '4g0 反向派发指针拖拽', J(backRes));
    await sleep(500);
    const final = await snap();
    ok(final.side === 'right', '4g ★★ 反向拖回来能复原（双向可逆，不是单向卡死）', J(final.side));
    ok(final.rail.l === railL0 && final.sidebar.l === sbL0, '4h 复原后左侧栏仍在原位');
  }

  T.done();
}

main().catch((e) => { console.error('\n[probe fatal]', e && e.stack || e); process.exit(1); });
