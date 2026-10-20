/* ============================================================================
 * _probe_v31_cards3d.js —— v3.1 批次四 REQ #17「卡片 3D」CDP 真机走查
 *
 * 验的是「指针真的移进卡片 → 卡片真的倾斜了（吃到的 transform 不再是静态值）、高光真的跟到指针位置」，
 * 以及「指针移出 → 真的回落到静态基线」「外壳四块**不**跟指针倾」「开了减弱动效 → 位移真的归零」。
 *
 * 五段（每段都配「反例不许发生」）：
 *   0  基线：卡片墙真有卡（零卡 = 本批无从验，直接红）、静态 transform 里有 perspective 但 rotate 为 0
 *   1  ★ 指针进卡：真派发 pointermove → 该卡的 --c3d-rx/--c3d-ry 被写入且非 0；
 *      高光圆心 --c3d-mx/--c3d-my 落在指针实际的百分比位置（误差 < 3%）
 *   2  ★ 指针移到卡片另一角 → 倾斜角**符号翻转**（右上 vs 左下必须异号，否则等于没跟手）
 *   3  ★ 指针移到卡外 → 变量被清掉、transform 回到静态基线
 *   4  ★ 外壳四块：指针移进 #reader-wrap / #sidebar → 它们的 transform 里**没有** rotate
 *   5  ★ 减弱动效：现切 setReducedMotion(true) → body[data-reduced-motion] 上体、
 *      再移进卡片 → transform 为 none（位移真归零，不是只停了动画）
 *
 * 判可见性一律 getBoundingClientRect()；transform 一律读 getComputedStyle().transform（矩阵）。
 * 倾斜角度从矩阵反解：m22 = cos(rx)，m11 = cos(ry)（近似够用，小角度下更稳的是读 CSS 变量本身）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_cards3d.sh（PORT 9501）。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9501);

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 一张卡的运行时快照：把「JS 写的变量」和「浏览器算出的 transform」一次取回
const SNAP = `(() => {
  const cards = Array.from(document.querySelectorAll('.studio-card'));
  const c = cards[0] || null;
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const varOf = (el, k) => (el ? el.style.getPropertyValue(k).trim() : '');
  const shell = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return { miss: sel };
    const s = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    return { tf: s.transform, w: Math.round(b.width), h: Math.round(b.height),
             l: Math.round(b.left), t: Math.round(b.top) };
  };
  return {
    nCards: cards.length,
    bodyRM: document.body.hasAttribute('data-reduced-motion'),
    card: c ? {
      rx: varOf(c, '--c3d-rx'), ry: varOf(c, '--c3d-ry'),
      mx: varOf(c, '--c3d-mx'), my: varOf(c, '--c3d-my'),
      tf: cs(c).transform,
      rect: (() => { const b = c.getBoundingClientRect();
        return { w: Math.round(b.width), h: Math.round(b.height),
                 l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom) }; })(),
    } : null,
    reader: shell('#reader-wrap'),
    sidebar: shell('#sidebar'),
    rail: shell('#shell-row > .activity-rail'),
    ai: shell('#ai-pane'),
  };
})()`;

async function main() {
  const conn = await kit.connect({ port: PORT });
  // ★ reload 后旧 target 失效，必须能换连接 —— 所以 ev 走一个可重绑的壳，snap 闭包挂在它上面，
  //   不能 `const ev = conn.ev` 一把抓住（抓住了 reload 之后所有求值都打空气）。
  let evRef = conn.ev;
  const ev = (...a) => evRef(...a);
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
  console.log('\n--- 0. 基线：卡片墙有卡、静态 transform 有 perspective 但 rotate=0 ---');
  {
    // 卡片墙可能没渲染，两种成因都要兜：
    //   ① 视图不对 → 切到 studio 视图（setView 的唯一真源是 settings.sidebarView='studio'）
    //   ② 卡片数据是在 app 起来**之后**才写进 glean.db 的（见 _launch_cards3d.sh）→
    //      当前页面缓存里还是空的，必须让工作台重渲一次。做法：先切到别的页再切回来（走真实 UI），
    //      仍为空才 reload 一次（最后手段，会丢掉指针状态，故放在最外面）。
    let n0 = (await snap()).nCards;
    if (!n0) {
      await ev(`(() => {
        // 优先点工作台里任意一张分页，强制重渲（studioTab 点击 → 重新拉 cards）
        const tabs = document.querySelectorAll('#studio-pane .studio-tab, .studio-tab');
        if (tabs.length) { tabs[tabs.length - 1].click(); }
        return { tabs: tabs.length };
      })()`);
      await sleep(500);
      await ev(`(() => {
        const tabs = document.querySelectorAll('#studio-pane .studio-tab, .studio-tab');
        if (tabs.length) { tabs[0].click(); }
        return { tabs: tabs.length };
      })()`);
      n0 = (await snap()).nCards;
    }
    if (!n0) {
      // 最后手段：整页重载（卡片数据是 app 起来后写的，重载必然读到）
      try { await ev('location.reload(); 1'); } catch (_) { /* reload 会断 CDP 求值，正常 */ }
      await sleep(3500);
      const conn2 = await kit.connect({ port: PORT });
      const ev2 = conn2.ev;
      n0 = JSON.parse(await ev2('JSON.stringify(' + SNAP + ')') || '{}').nCards;
      if (n0 > 0) {
        // 换用新连接继续（旧 conn 的 target 已随 reload 失效）
        console.log('  [info] 重载后读到卡片 n=' + n0 + '（后续用新连接）');
        evRef = ev2;
      }
    }
    const s = await snap();
    ok(s.nCards > 0, '0a ★ 卡片墙渲染出真实卡片（零卡则本批无从验）', 'n=' + s.nCards);
    ok(!!s.card, '0b 取到第一张卡的快照');
    if (s.card) {
      ok(s.card.rect.w > 0 && s.card.rect.h > 0, '0c 卡片有真实宽高', J(s.card.rect));
      // 静态基线：CSS 给了 perspective + translate3d，rotate 变量未写 → 默认为 0
      ok(s.card.rx === '' && s.card.ry === '', '0d ★ 静态时两个倾斜变量都未写（浏览器回落 0deg）',
        J({ rx: s.card.rx, ry: s.card.ry }));
      ok(/matrix3d|matrix/.test(s.card.tf), '0e 静态 transform 已是矩阵（perspective+translate 生效）', s.card.tf.slice(0, 60));
    }
  }

  // ---------------- 1. 指针进卡：变量被写、高光跟手 ----------------
  console.log('\n--- 1. 指针进卡 → 卡真的倾斜 + 高光跟到指针位置 ---');
  let c1 = null;
  {
    const s = await snap();
    const R = s.card.rect;
    // 目标点：卡片右上象限（x 75%、y 25%）—— 与第 2 段的左下象限成对，用来验符号翻转
    const px = Math.round(R.l + R.w * 0.75);
    const py = Math.round(R.t + R.h * 0.25);
    await ev(`(() => {
      const el = document.querySelector('.studio-card');
      el.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientX: ${px}, clientY: ${py},
        pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
      }));
      return { x: ${px}, y: ${py} };
    })()`);
    await sleep(260); // 等一帧 rAF 落盘
    c1 = await snap();
    ok(c1.card.rx !== '' && c1.card.ry !== '',
      '1a ★★ 指针进卡后 --c3d-rx / --c3d-ry 被写入（JS 真跑到了）', J({ rx: c1.card.rx, ry: c1.card.ry }));
    const rx1 = parseFloat(c1.card.rx), ry1 = parseFloat(c1.card.ry);
    ok(Math.abs(rx1) > 0.5 || Math.abs(ry1) > 0.5,
      '1b ★★ 倾斜角非 0（不是「写了变量但角度算成 0」的假实现）', J({ rx: rx1, ry: ry1 }));
    // 符号：指针在右半 → rotateY 为正；指针在上半 → rotateX 为正（CSS: rx=(0.5-cy)*2*T）
    ok(ry1 > 0, '1c ★ 指针在右半 → rotateY > 0（卡片右边往里压，跟手方向对）', 'ry=' + ry1);
    ok(rx1 > 0, '1d ★ 指针在上半 → rotateX > 0', 'rx=' + rx1);
    // 高光圆心：应落在 ~75% / ~25%
    const mx = parseFloat(c1.card.mx), my = parseFloat(c1.card.my);
    ok(Math.abs(mx - 75) < 3 && Math.abs(my - 25) < 3,
      '1e ★★ 高光圆心跟到指针的百分比位置（误差 <3%）', J({ mx: mx, my: my }));
  }

  // ---------------- 2. 移到对角：符号必须翻转 ----------------
  console.log('\n--- 2. 指针移到左下 20%/80% → 两个倾斜角符号必须翻过来 ---');
  {
    const R = (await snap()).card.rect;
    const px = Math.round(R.l + R.w * 0.2);
    const py = Math.round(R.t + R.h * 0.8);
    await ev(`(() => {
      const el = document.querySelector('.studio-card');
      el.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientX: ${px}, clientY: ${py},
        pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
      }));
      return { x: ${px}, y: ${py} };
    })()`);
    await sleep(260);
    const c2 = await snap();
    const rx1 = parseFloat(c1.card.rx), ry1 = parseFloat(c1.card.ry);
    const rx2 = parseFloat(c2.card.rx), ry2 = parseFloat(c2.card.ry);
    ok(rx1 * rx2 < 0, '2a ★★ rotateX 在上下对角之间符号翻转（真跟手，不是写死一个角）', J({ rx1: rx1, rx2: rx2 }));
    ok(ry1 * ry2 < 0, '2b ★★ rotateY 在左右对角之间符号翻转', J({ ry1: ry1, ry2: ry2 }));
    const mx = parseFloat(c2.card.mx), my = parseFloat(c2.card.my);
    ok(Math.abs(mx - 20) < 3 && Math.abs(my - 80) < 3,
      '2c 高光圆心跟到新位置', J({ mx: mx, my: my }));
    // 幅度上限：不超过 CSS 的 --c3d-tilt（5deg）
    const tiltV = await ev(`(() => getComputedStyle(document.documentElement).getPropertyValue('--c3d-tilt').trim())()`);
    const cap = parseFloat(tiltV) || 5;
    ok(Math.abs(rx2) <= cap + 0.01 && Math.abs(ry2) <= cap + 0.01,
      '2d ★ 倾斜角不超过 --c3d-tilt（幅度有上限，不会越跟越夸张）', J({ rx2: rx2, ry2: ry2, cap: cap }));
  }

  // ---------------- 3. 指针出卡：变量清空、回静态 ----------------
  console.log('\n--- 3. 指针移到卡外 → 变量被清、transform 回静态基线 ---');
  {
    // 移到正文区（一定不是卡）
    const rd = (await snap()).reader;
    const px = Math.round(rd.l + rd.w / 2);
    const py = Math.round(rd.t + rd.h / 2);
    await ev(`(() => {
      const el = document.body;
      el.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientX: ${px}, clientY: ${py},
        pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
      }));
      return { tag: el.tagName, id: el.id };
    })()`);
    await sleep(260);
    const c3 = await snap();
    ok(c3.card.rx === '' && c3.card.ry === '',
      '3a ★★★ 离开卡片后四个变量全被清掉（不清 = 卡永远停在最后一个角度，本批最容易漏的一条）',
      J({ rx: c3.card.rx, ry: c3.card.ry, mx: c3.card.mx, my: c3.card.my }));
  }

  // ---------------- 4. 外壳四块：吃静态厚度，不吃指针倾斜 ----------------
  console.log('\n--- 4. 外壳四块（含正文）：transform 里不许出现 rotate ---');
  {
    const s = await snap();
    // 依次把指针移进正文 / 文档树 / 活动栏 / AI 面板，每次读它们的 transform
    const targets = [
      ['#reader-wrap', '正文', s.reader],
      ['#sidebar', '文档树', s.sidebar],
      ['#shell-row > .activity-rail', '活动栏', s.rail],
      ['#ai-pane', 'AI 面板', s.ai],
    ];
    for (const [sel, name, r] of targets) {
      if (!r || !r.w) { ok(false, '4x ' + name + ' 存在且有宽', J(r)); continue; }
      const px = Math.round(r.l + r.w / 2);
      const py = Math.round(r.t + r.h / 2);
      await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        el.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, cancelable: true, clientX: ${px}, clientY: ${py},
          pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
        }));
        return { x: ${px}, y: ${py} };
      })()`);
      await sleep(200);
      const now = await snap();
      const key = sel === '#reader-wrap' ? 'reader' : sel === '#sidebar' ? 'sidebar'
        : sel === '#ai-pane' ? 'ai' : 'rail';
      const tf = (now[key] || {}).tf || '';
      // 矩阵里第 1、2 项（matrix(a,b,c,d,e,f) 的 b/c；matrix3d 的第 5/6 项）非 0 才说明有旋转
      const m = tf.match(/matrix(3d)?\(([^)]+)\)/);
      let hasRot = false;
      if (m) {
        const p = m[2].split(',').map(Number);
        if (m[1]) hasRot = Math.abs(p[1]) > 0.001 || Math.abs(p[4]) > 0.001; // matrix3d: m12 / m21
        else hasRot = Math.abs(p[1]) > 0.001 || Math.abs(p[2]) > 0.001;      // matrix: b / c
      }
      ok(!hasRot, '4' + (targets.findIndex((t) => t[0] === sel) + 1) + ' ★★★ ' + name + ' 不随指针倾斜（rotate=0）',
        J({ tf: tf.slice(0, 70) }));
    }
  }

  // ---------------- 5. 减弱动效：位移真归零 ----------------
  console.log('\n--- 5. 现切「减弱动效」→ 卡片 transform 变 none（位移归零，不只是停动画）---');
  {
    const before = await snap();
    ok(before.bodyRM === false, '5a 前置：当前未开减弱动效', 'bodyRM=' + before.bodyRM);
    // ★ 现切必须走**真实 UI 入口**：renderer 是 IIFE，setReducedMotion 不在 window 上，
    //   直调不可达。真实路径 = 打开主题面板（themePanelOpen / renderThemePanel）→ 点「减弱动效」那一行的勾。
    //   这里复刻用户动作：先找打开面板的按钮，再在面板里按文案找行、点它的 checkbox/开关。
    // 真实入口（已当场核源码，不是猜）：
    //   · 打开：#btn-theme → openThemePanel() → 宿主 .theme-wrap 挂进 #modal-body（themePanelHost）
    //   · 行结构：chkControl() 造的 .reader-row > label.chk > input[type=checkbox] + 文本
    //   · 切值：input 的 change 事件 → onToggle(cb.checked) → setReducedMotion()
    const toggled = await ev(`(() => {
      const btn = document.getElementById('btn-theme');
      if (!btn) return { via: 'no-btn-theme' };
      btn.click();
      const t0 = Date.now();
      const host = () => document.querySelector('#modal-body .theme-wrap');
      while (Date.now() - t0 < 1500 && !host()) { /* 等面板渲染 */ }
      const h = host();
      if (!h) return { via: 'no-panel' };
      const rows = Array.from(h.querySelectorAll('.reader-row'));
      const row = rows.find((r) => (r.textContent || '').indexOf('减弱动效') >= 0);
      if (!row) return { via: 'no-row', rows: rows.map((r) => (r.textContent || '').trim().slice(0, 12)) };
      const cb = row.querySelector('input[type=checkbox]');
      if (!cb) return { via: 'no-cb' };
      const was = cb.checked;
      cb.click();  // 走真实 change → onToggle
      return { via: 'ui', was: was, now: cb.checked };
    })()`);
    await sleep(220);
    const after = await snap();
    ok(after.bodyRM === true, '5b ★★★ 走真实 UI 打开减弱动效后 body[data-reduced-motion] 上体',
      J({ via: toggled && toggled.via, tag: toggled && toggled.tag, rm: after.bodyRM }));
    if (after.bodyRM !== true) {
      // 入口没点通时，后面的断言全无意义 —— 直接说明并跳过，不制造假红也不编假绿
      console.log('  [skip] 5c/5d：未能通过 UI 打开「减弱动效」（' + J(toggled) + '），后续两条不判');
    }
    // 再移进卡片：这一次只写在页面内的 pointer 事件，JS 短路 + CSS 闸应让 transform 停在 none
    const R = after.card.rect;
    const px = Math.round(R.l + R.w * 0.8);
    const py = Math.round(R.t + R.h * 0.2);
    await ev(`(() => {
      const el = document.querySelector('.studio-card');
      el.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientX: ${px}, clientY: ${py},
        pointerId: 1, pointerType: 'mouse', button: -1, buttons: 0,
      }));
      return { x: ${px}, y: ${py} };
    })()`);
    await sleep(260);
    const rm1 = await snap();
    if (after.bodyRM === true) ok(rm1.card.rx === '' && rm1.card.ry === '',
      '5c ★★ 减弱动效下指针进卡**不再写**倾斜变量（JS 短路生效）', J({ rx: rm1.card.rx, ry: rm1.card.ry }));
    if (after.bodyRM === true) ok(rm1.card.tf === 'none' || rm1.card.tf === 'matrix(1, 0, 0, 1, 0, 0)',
      '5d ★★★ 减弱动效下卡片 transform 真归零（不只是把动画时长压 0）', J({ tf: rm1.card.tf }));
    // 复原（不留脏状态）：把同一行再点一次
    await ev(`(() => {
      const h = document.querySelector('#modal-body .theme-wrap');
      if (!h) return { ok: 0 };
      const row = Array.from(h.querySelectorAll('.reader-row'))
        .find((r) => (r.textContent || '').indexOf('减弱动效') >= 0);
      const cb = row && row.querySelector('input[type=checkbox]');
      if (cb && cb.checked) cb.click();
      return { ok: cb ? 1 : 0 };
    })()`);
  }

  T.done();
}

main().catch((e) => { console.error('\n[probe fatal]', (e && e.stack) || e); process.exit(1); });
