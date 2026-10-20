/* ============================================================================
 * _probe_s1_align2.js —— S-1 返工：直连 CDP 立即量，不依赖 _probe-kit 的 frame 等待
 *
 * 与 _probe_s1_align.js 同判据，但避开两个已知拖死点：
 *   ① kit.frame() 在 rAF 被 Chromium 暂停时会永久挂（CDP 下 visibilityState=hidden）
 *   ② 外层 bash 管道 tail -50 会缓冲到进程结束才吐 → 看不到中间输出
 * 本脚本直接 ws 连 page，同步取表达式结果，量完就打印、就退。
 * ========================================================================== */
'use strict';
const http = require('http');

const PORT = Number(process.argv[2] || 9491);
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };

const MEASURE = `(() => {
  const root = document.getElementById('tree');
  const rows = Array.from(root.querySelectorAll('.node'));
  const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, w: r.width, r: r.right }; };
  const pick = (row) => {
    const name = row.querySelector('.name');
    const caret = row.querySelector('.caret');
    const mark = row.querySelector('.dir-mark');
    const ext = row.querySelector('.node-ext');
    const pre = [];
    for (const ch of Array.from(row.children)) { if (ch === caret) break; pre.push(String(ch.className || ch.tagName)); }
    const svg = mark ? mark.querySelector('svg') : null;
    const rr = row.getBoundingClientRect();
    return {
      kind: row.dataset.kind,
      text: name ? (name.textContent || '').slice(0, 24) : '',
      paddingLeft: row.style.paddingLeft || '',
      rowLeft: rr.left, rowW: rr.width, rowH: rr.height,
      nameLeft: name ? rect(name).l : null,
      caret: caret ? Object.assign(rect(caret), { text: (caret.textContent || '') }) : null,
      mark: mark ? Object.assign(rect(mark), { svg: !!svg, svgW: svg ? rect(svg).w : null,
        svgH: svg ? rect(svg).h : null }) : null,
      ext: ext ? Object.assign(rect(ext), { text: (ext.textContent || '') }) : null,
      preChain: pre,
      visible: rr.width > 0,
    };
  };
  const ds = rows.filter((r) => r.dataset.kind === 'dir').map(pick);
  const fz = rows.filter((r) => r.dataset.kind === 'file').map(pick);
  return { rowCount: rows.length, dirCount: ds.length, fileCount: fz.length,
    dirs: ds.slice(0, 6), files: fz.slice(0, 6) };
})()`;

/* ★ 必须先切到「目录树」视图（S-1 返工踩到的坑）：
   fixture 里写了 sidebarView:'tree' 但启动后实际落在 #list，而 #tree 带 .hidden → display:none。
   display:none 下 getBoundingClientRect() 全部返回 0 —— 于是「dir left=0 / file left=0 / Δ=0.00」
   会假绿通过对齐断言。这不是对齐，是两者都没布局。所以断言前必须先证明树已参与布局。 */
const SHOW_TREE = `(() => {
  const t = document.getElementById('tree');
  const already = t && !t.classList.contains('hidden') && t.getBoundingClientRect().width > 0;
  if (already) return { switched: false, reason: 'already-visible' };
  const btn = document.getElementById('btn-view-tree');
  if (!btn) return { switched: false, reason: 'no-btn' };
  btn.click();
  return { switched: true, reason: 'clicked' };
})()`;

const LAYOUT_OK = `(() => {
  const t = document.getElementById('tree');
  if (!t) return { ok: false, why: 'no #tree' };
  const tr = t.getBoundingClientRect();
  const n = document.querySelector('#tree .node');
  const nr = n ? n.getBoundingClientRect() : null;
  return {
    ok: tr.width > 0 && tr.height > 0 && !!nr && nr.width > 0,
    treeW: tr.width, treeH: tr.height,
    nodeW: nr ? nr.width : null, nodeH: nr ? nr.height : null,
    treeDisp: getComputedStyle(t).display,
  };
})()`;

const EXPAND = `(() => {
  const ds = Array.from(document.querySelectorAll('#tree .node.dir'));
  let n = 0;
  for (const d of ds) { const c = d.querySelector('.caret'); if (c && (c.textContent || '').trim().indexOf('▾') < 0) { d.click(); n++; } }
  return n;
})()`;

function get(path) {
  return new Promise((res, rej) => {
    const rq = http.get({ host: '127.0.0.1', port: PORT, path }, (rs) => {
      let b = '';
      rs.on('data', (d) => { b += d; });
      rs.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
    });
    rq.on('error', rej);
    rq.setTimeout(6000, () => { rq.destroy(new Error('http timeout')); });
  });
}

(async () => {
  const list = await get('/json/list');
  const page = (list || []).find((t) => t.type === 'page');
  if (!page) { console.log('[abort] 没有 page target'); process.exitCode = 1; return; }
  const WS_URL = page.webSocketDebuggerUrl;
  console.log('[cdp] page = ' + page.url);

  // 用 Node 内置 WebSocket（Node 22+）；没有则回落到 ws 包
  let WS = global.WebSocket;
  if (!WS) { try { WS = require('ws'); } catch (_) { console.log('[abort] 无 WebSocket 实现'); process.exitCode = 1; return; } }
  const ws = new WS(WS_URL);
  let id = 0;
  const pend = new Map();
  const send = (method, params) => new Promise((res, rej) => {
    const i = ++id;
    pend.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
  });

  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', (e) => rej(new Error('ws error: ' + (e && e.message))));
    setTimeout(() => rej(new Error('ws open timeout')), 8000);
  });

  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id);
      if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
    }
  });

  await send('Runtime.enable');
  const evaluate = async (expr, awaitPromise) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, returnByValue: true, awaitPromise: !!awaitPromise, userGesture: true,
    });
    if (r && r.exceptionDetails) throw new Error('页面异常: ' + J(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r && r.result ? r.result.value : undefined;
  };

  console.log('\n===== S-1 返工：两行文字左对齐像素实测 =====');

  const before = await evaluate(`document.querySelectorAll('#tree .node').length`);
  console.log('  树内行数（切视图前）= ' + before);

  // ★ 第一步：必须让树真的参与布局，否则量到全是 0（假绿）
  const sw = await evaluate(SHOW_TREE);
  console.log('  切到目录树视图：' + J(sw));
  await new Promise((r) => setTimeout(r, 350));

  const lay = await evaluate(LAYOUT_OK);
  console.log('  布局校验：#tree ' + lay.treeW + '×' + lay.treeH + '  display=' + lay.treeDisp
    + '  首行 ' + lay.nodeW + '×' + lay.nodeH + '  → ' + (lay.ok ? 'OK（树已布局，可以量）' : 'FAIL（树未布局，数值全 0，不能当对齐）'));
  if (!lay.ok) {
    console.log('\n  [abort] #tree 未参与布局，拒绝出「Δ=0.00 假绿」。');
    ws.close(); process.exitCode = 3; return;
  }

  const clicked = await evaluate(EXPAND);
  console.log('  点击展开的文件夹数 = ' + clicked);
  await new Promise((r) => setTimeout(r, 500));

  const m = await evaluate(MEASURE);
  console.log('  行数：' + m.rowCount + '（dir=' + m.dirCount + ' file=' + m.fileCount + '）');
  if (!m.dirCount || !m.fileCount) { console.log('  [abort] 缺 dir 或 file 行，无法比较'); ws.close(); process.exitCode = 2; return; }

  // 按 paddingLeft(depth) 分组，同 depth 才可比
  const groups = new Map();
  for (const r of m.dirs.concat(m.files)) {
    const k = r.paddingLeft || 'none';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }

  let worst = null;
  const sameDepthPairs = [];
  console.log('\n  ---- 同层级（同 paddingLeft）dir vs file 名字起点 ----');
  for (const [k, arr] of groups) {
    const ds = arr.filter((x) => x.kind === 'dir');
    const fz = arr.filter((x) => x.kind === 'file');
    if (!ds.length || !fz.length) {
      console.log('    paddingLeft=' + k + '  dir=' + ds.length + ' file=' + fz.length + '  → 无同层配对，跳过');
      continue;
    }
    const dL = ds[0].nameLeft, fL = fz[0].nameLeft;
    const d = Math.abs(dL - fL);
    sameDepthPairs.push({ k, dL, fL, d, dt: ds[0].text, ft: fz[0].text });
    if (worst === null || d > worst.d) worst = { k, dL, fL, d, dt: ds[0].text, ft: fz[0].text };
    console.log('    paddingLeft=' + k + '  dir=' + J(ds[0].text) + ' left=' + dL.toFixed(2)
      + '   file=' + J(fz[0].text) + ' left=' + fL.toFixed(2) + '   Δ=' + d.toFixed(2) + 'px');
  }
  if (!sameDepthPairs.length) {
    console.log('    ⚠ 本次 fixture 未造出「同层级 dir+file」配对 —— 对齐无法用同层判据证明。');
  }

  const d0 = m.dirs[0], f0 = m.files[0];
  console.log('\n  ---- 文件夹行 ----');
  console.log('    text=' + J(d0.text) + '  paddingLeft=' + J(d0.paddingLeft) + '  nameLeft=' + (d0.nameLeft === null ? 'null' : d0.nameLeft.toFixed(2)));
  console.log('    preChain=' + J(d0.preChain));
  console.log('    mark=' + J(d0.mark) + '  caret=' + J(d0.caret) + '  ext=' + J(d0.ext));
  console.log('  ---- 文件行 ----');
  console.log('    text=' + J(f0.text) + '  paddingLeft=' + J(f0.paddingLeft) + '  nameLeft=' + (f0.nameLeft === null ? 'null' : f0.nameLeft.toFixed(2)));
  console.log('    preChain=' + J(f0.preChain));
  console.log('    mark=' + J(f0.mark) + '  caret=' + J(f0.caret) + '  ext=' + J(f0.ext));

  // 实算校验：paddingLeft + mark.w + caret.w + 2*gap == nameLeft - rowLeft
  const rowLeft = await evaluate(`(() => { const r = document.querySelector('.node'); return r ? r.getBoundingClientRect().left : null; })()`);
  console.log('\n  行盒 left（供实算校验）= ' + rowLeft);

  const results = [];
  const ok = (cond, label, detail) => { results.push({ cond: !!cond, label, detail }); };

  // ★ 前置：量到的必须是真盒子（w/h > 0），否则后面的「相等」毫无意义
  ok(lay.ok && d0.rowW > 0 && f0.rowW > 0,
    '★★★ 前置：两行都真的参与布局（w>0，非 display:none 空盒）',
    'dirRow=' + (d0.rowW ? d0.rowW.toFixed(1) + '×' + d0.rowH.toFixed(1) : '0') + ' fileRow=' + (f0.rowW ? f0.rowW.toFixed(1) + '×' + f0.rowH.toFixed(1) : '0'));

  // ★★★ 核心判据订正（本次实测发现原判据是错的）：
  //   原写「dir 首行 nameLeft == file 首行 nameLeft」—— 这是**错判据**。因为
  //   row.style.paddingLeft = 6 + depth*14（renderer.js:7794），顶层文件夹 depth=0 → 6px，
  //   其内部文件 depth=1 → 20px，两者本就该差 14px 缩进。
  //   正确判据：**同一 depth（同 paddingLeft）内**，dir 与 file 的 name 起点必须相等 ——
  //   depth 差异归层级，类型差异必须为 0。
  ok(sameDepthPairs.length > 0,
    '★★★ 前置：fixture 造出了同层级 dir+file 配对（否则本判据无法证明）',
    'pairs=' + sameDepthPairs.length);
  ok(worst !== null && worst.d < 0.5,
    '★★★ 同层级两行 name 起点相等（|dirLeft − fileLeft| < 0.5px；文件行缺图标时差 20px = mark.w+gap）',
    worst ? ('paddingLeft=' + worst.k + ' dir(' + J(worst.dt) + ')=' + worst.dL.toFixed(2)
      + ' file(' + J(worst.ft) + ')=' + worst.fL.toFixed(2) + ' Δ=' + worst.d.toFixed(2)) : '无配对');
  // 顺带记录跨层级差，证明它恰好等于缩进步长（不是错位）
  if (d0.nameLeft !== null && f0.nameLeft !== null) {
    const cross = Math.abs(d0.nameLeft - f0.nameLeft);
    const step = Math.abs((parseFloat(f0.paddingLeft) || 0) - (parseFloat(d0.paddingLeft) || 0));
    ok(Math.abs(cross - step) < 0.5,
      '★★ 跨层差异 == 缩进步长（证明跨层差来自 depth，不来自类型）',
      'crossΔ=' + cross.toFixed(2) + ' paddingLeftΔ=' + step);
  }
  ok(d0.preChain.length >= 1 && d0.preChain.length === f0.preChain.length,
    '★★ 前置链长度相等（两分支对称）', 'dir=' + J(d0.preChain) + ' file=' + J(f0.preChain));
  ok(d0.mark && f0.mark, '★★ 两行都画出了 .dir-mark', 'dirMark=' + !!(d0.mark) + ' fileMark=' + !!(f0.mark));
  ok(d0.mark && Math.abs(d0.mark.w - 16) < 0.5, '★ .dir-mark 容器 16px', d0.mark ? d0.mark.w : 'null');
  ok(d0.mark && d0.mark.svg && Math.abs(d0.mark.svgW - 15) < 0.5, '★ svg 15px', d0.mark ? d0.mark.svgW : 'null');
  ok(f0.mark && f0.mark.svg, '★ 文件行 svg 真画出来了', f0.mark ? J(f0.mark.svg) : 'null');
  ok(d0.mark && d0.caret && d0.mark.r <= d0.caret.l + 0.5 && d0.caret.r <= d0.nameLeft + 0.5,
    '★ 文件夹行 mark→caret→name 递增不重叠',
    'mark.r=' + (d0.mark ? d0.mark.r.toFixed(2) : 'n') + ' caret.l=' + (d0.caret ? d0.caret.l.toFixed(2) : 'n') + ' caret.r=' + (d0.caret ? d0.caret.r.toFixed(2) : 'n') + ' name.l=' + d0.nameLeft);
  ok(f0.mark && f0.caret && f0.mark.r <= f0.caret.l + 0.5 && f0.caret.r <= f0.nameLeft + 0.5,
    '★ 文件行 mark→caret→name 递增不重叠',
    'mark.r=' + (f0.mark ? f0.mark.r.toFixed(2) : 'n') + ' caret.l=' + (f0.caret ? f0.caret.l.toFixed(2) : 'n') + ' caret.r=' + (f0.caret ? f0.caret.r.toFixed(2) : 'n') + ' name.l=' + f0.nameLeft);

  // 实算校验：rowLeft + paddingLeft + mark.w + gap + caret.w + gap == nameLeft
  //   ★ 错位量口径（真机实测钉死，跑了修复前后两遍）：
  //     修好版同层 file nameLeft = 112；旧版（不插 mark）同层 file nameLeft = 92 → **错位 20px**
  //       修复版：56(rowL) + 20(padL) + 16(mark) + 4(gap) + 12(caret) + 4(gap) = 112 ✅
  //       旧  版：56(rowL) + 20(padL) +  0(mark) + 4(gap) + 12(caret)                =  92 ✅
  //     净增 = mark.w(16) + 一个新生的 flex gap(4) = **20px**。
  //     ★ 为什么是 20 而不是 16：`.node` 是 `display:flex; gap:4px`，gap 只插在**相邻子元素之间**。
  //       旧版 caret 是第一个子元素，caret 前不存在 gap；插入 mark 后变成 [mark][caret][name]，
  //       相邻对从 1 对（caret|name）变 2 对（mark|caret、caret|name）→ 多出 1 个 4px gap。
  //     旧版 caret.l = 76 = 56 + 20，精确；caret.r = 88，name.l = 92 = 88 + 4，精确闭合。
  const GAP = 4; // .node { gap: 4px }
  const calc = (r) => {
    const pl = parseFloat(r.paddingLeft) || 0;
    const mw = r.mark ? r.mark.w : 0;
    const cw = r.caret ? r.caret.w : 0;
    return r.rowLeft + pl + mw + GAP + cw + GAP;
  };
  const dCalc = calc(d0), fCalc = calc(f0);
  console.log('\n  ---- 实算校验（rowLeft + paddingLeft + mark + gap + caret + gap = nameLeft）----');
  console.log('    文件夹行(' + J(d0.text) + ')：' + d0.rowLeft.toFixed(2) + ' + ' + (parseFloat(d0.paddingLeft) || 0) + ' + '
    + (d0.mark ? d0.mark.w : 0) + ' + ' + GAP + ' + ' + (d0.caret ? d0.caret.w : 0) + ' + ' + GAP
    + ' = ' + dCalc.toFixed(2) + '   实测 nameLeft=' + d0.nameLeft.toFixed(2)
    + '   Δ=' + Math.abs(dCalc - d0.nameLeft).toFixed(2));
  console.log('    文件行  (' + J(f0.text) + ')：' + f0.rowLeft.toFixed(2) + ' + ' + (parseFloat(f0.paddingLeft) || 0) + ' + '
    + (f0.mark ? f0.mark.w : 0) + ' + ' + GAP + ' + ' + (f0.caret ? f0.caret.w : 0) + ' + ' + GAP
    + ' = ' + fCalc.toFixed(2) + '   实测 nameLeft=' + f0.nameLeft.toFixed(2)
    + '   Δ=' + Math.abs(fCalc - f0.nameLeft).toFixed(2));
  ok(Math.abs(dCalc - d0.nameLeft) < 0.5 && Math.abs(fCalc - f0.nameLeft) < 0.5,
    '★★ 实算公式闭合（算式结果 == 实测 nameLeft，误差 < 0.5px）',
    'dirΔ=' + Math.abs(dCalc - d0.nameLeft).toFixed(2) + ' fileΔ=' + Math.abs(fCalc - f0.nameLeft).toFixed(2));

  // ★ 反证必须在**同层级**上做才成立：拿同 paddingLeft 的 dir 当基准，
  //   假设文件行不插 mark（旧版），看它落到哪里、与同层 dir 差多少 —— 这个差才是「旧版错位量」。
  if (sameDepthPairs.length) {
    const p = sameDepthPairs[0];
    const peer = m.files.find((x) => x.paddingLeft === p.k);
    const brokenFile = peer.rowLeft + (parseFloat(peer.paddingLeft) || 0) + 0 + GAP + (peer.caret ? peer.caret.w : 0);
    const brokenDelta = Math.abs(p.dL - brokenFile);
    console.log('    ★ 反证（同层 ' + p.k + '，文件行若**不插** mark 的旧版）：'
      + peer.rowLeft.toFixed(2) + ' + ' + (parseFloat(peer.paddingLeft) || 0) + ' + 0 + ' + GAP + ' + '
      + (peer.caret ? peer.caret.w : 0) + ' = ' + brokenFile.toFixed(2)
      + '  → 同层 dir(' + J(p.dt) + ') 在 ' + p.dL.toFixed(2)
      + '，相差 ' + brokenDelta.toFixed(2) + 'px（= 本次修掉的错位量）');
    ok(Math.abs(p.d) < 0.5 && Math.abs(brokenDelta - ((peer.mark ? peer.mark.w : 0) + GAP)) < 0.5,
      '★★★ 反证：不插 mark 就会错位，且错位量 == mark.w + gap（16+4=20px，已真机两遍验证）',
      '修后Δ=' + p.d.toFixed(2) + ' 修前Δ=' + brokenDelta.toFixed(2)
      + ' mark.w+gap=' + ((peer.mark ? peer.mark.w : 0) + GAP));
  }

  console.log('\n  ---- 断言 ----');
  let pass = 0, fail = 0;
  for (const r of results) {
    console.log((r.cond ? '  ✓ ' : '  ✗ ') + r.label + '  [' + r.detail + ']');
    if (r.cond) pass++; else fail++;
  }
  console.log('\n  结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (worst) console.log('  最差同行级 Δ = ' + worst.d.toFixed(2) + 'px（paddingLeft=' + worst.k + '）');

  ws.close();
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.log('[fatal] ' + ((e && e.stack) || e)); process.exitCode = 1; });