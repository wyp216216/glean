/* 走查批次九：切到「素材收集」场景后侧栏几何探针
   复现用户截图：切场景 → 侧栏变形（窄条、文字竖排）。量：body class、#sidebar 宽、可见 pane、view 值 */
'use strict';
const path = require('path');
const PORT = Number((process.argv.slice(2).indexOf('--port') >= 0)
  ? process.argv.slice(2)[process.argv.slice(2).indexOf('--port') + 1] : 9507);
const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SNAP = `(() => {
  const q = (s) => document.querySelector(s);
  const rect = (s) => { const e = q(s); if (!e) return null; const b = e.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height), l: Math.round(b.left), display: getComputedStyle(e).display }; };
  const visiblePanes = ['tree','list','cardwall-pane','outline-pane','writing-pane','studio-pane','search-pane','recent-pane','todo-pane']
    .filter((id) => { const e = document.getElementById(id); return e && !e.classList.contains('hidden') && e.getBoundingClientRect().width > 1; });
  return {
    bodyClass: document.body.className,
    sidebarView: (document.body.dataset.sideView || null),
    sidebarRect: rect('#sidebar'),
    railRect: rect('#activity-rail') || rect('.activity-rail'),
    sideTools: rect('#side-tools'),
    visiblePanes,
    activeLib: (window.glean && glean.activeLibId) || null,
    scenePill: (q('#rail-scene') && q('#rail-scene').textContent) || (q('.scene-pill') && q('.scene-pill').textContent) || null,
  };
})()`;

(async () => {
  const conn = await kit.connect({ port: PORT });
  let evRef = conn.ev;
  const ev = (...a) => evRef(...a);
  await ev('1');
  await sleep(800);
  const before = JSON.parse(await ev('JSON.stringify(' + SNAP + ')') || '{}');
  console.log('BEFORE:', JSON.stringify(before, null, 1));
  // 打开场景弹窗（点 rail 顶部场景胶囊）→ 点「素材收集」行
  const openRes = await ev(`(() => { const b = document.querySelector('.scene-pill-btn'); if (!b) return 'no-pill'; b.click(); return 'opened'; })()`);
  console.log('open:', openRes);
  await sleep(600);
  const clickRes = await ev(`(() => { const rows = document.querySelectorAll('.scene-item'); for (const r of rows) { if (r.dataset.scene === 'collect') { r.click(); return 'clicked'; } } return 'no-row:' + rows.length; })()`);
  console.log('click:', clickRes);
  await sleep(1200);
  const after = JSON.parse(await ev('JSON.stringify(' + SNAP + ')') || '{}');
  console.log('AFTER :', JSON.stringify(after, null, 1));
  ok(after && after.sidebarRect && after.sidebarRect.w >= 200,
    '切素材收集后 #sidebar 宽度 >= 200（实测 ' + (after && after.sidebarRect && after.sidebarRect.w) + '）');
  ok(after && !/sidebar-rail|sidebar-collapsed/.test(after.bodyClass || ''),
    '切场景后不落入 rail/collapsed 档（实测 class=' + (after && after.bodyClass) + '）');
  // 截图取证（变形长什么样，直接看）
  const shot = await conn.send && null; // 占位，kit 无 send 则跳过
  try {
    const cdpSend = conn.send || (conn.page && conn.page.send);
    if (typeof cdpSend === 'function') {
      const r = await cdpSend('Page.captureScreenshot', { format: 'png' });
      if (r && r.data) { require('fs').writeFileSync(__dirname + '/build-tmp/_b9_after.png', Buffer.from(r.data, 'base64')); console.log('screenshot saved'); }
    }
  } catch (e) { console.log('shot skip:', e.message); }
  T.done();
})().catch((e) => { console.error('PROBE ERR', e); process.exit(1); });
