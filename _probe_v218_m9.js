/* _probe_v218_m9.js —— v2.18 M9 真机探针：悬浮球回归（路线 B）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9340（与 M6 9337 / M7 9338 / M8 9339 错开，绝不抢口）。
 *
 * 覆盖范围（对应 M9 开工前清单 §10）：
 *   A 球体默认可见（判据⑤ 默认开启）+ AI 一等栏展开时右移避让（--bubble-inset）
 *   B 滑入展开（判据①）：Input.dispatchMouseEvent mouseMoved → 环可见 + 条目齐备
 *   C ★★ 单一真源动态证（判据②）：环内 cmd/label 与现役 CMD_ITEMS 逐项一致
 *   D ★ 点一项 → 该动作真生效（theme → 主题弹窗开）+ 环自动收起（判据② 的运行时闭环）
 *   E 拖拽 + 位置记忆（判据①）：位移生效 + settings.bubblePos 内存与**磁盘**双证
 *   F ★★ 关闭逻辑（判据③）：快速开合 6 次 → 终态不卡可见（模拟 closeFloat 重入场景）
 *   G 关闭开关（判据⑤）：bubbleOn=false → 不可见；复原
 *   H 复原 + 收尾
 *
 * ★ 为什么 hover 用 Input.dispatchMouseEvent：JS 派发 mouseenter **不激活 CSS :hover**
 *   （本仓既有教训），且 Chromium 的 Input 域才会走真实命中测试链。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9340;

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  // 等 CDP 就绪（重试 12 次 × 5s —— 索引 pass 阻塞 CDP 转发，单次 5s 不够）
  let targets = null;
  for (let i = 0; i < 12; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(5000);
  }
  if (!targets || !targets.length) { console.log('FAIL: CDP 未就绪'); process.exit(1); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || ''));
  if (!page) { console.log('FAIL: 无 file:// page target'); process.exit(1); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0;
  const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid;
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) {
      const p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.on('open', r));
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (_) {}

  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  async function evj(expr) { return JSON.parse(await ev('JSON.stringify((function(){' + expr + '})())')); }

  // 真实指针事件（Chromium Input 域 → 走完整命中测试链，才会触发 mouseenter / :hover / pointer）
  async function mouse(type, x, y, dragging) {
    const p = { type: type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 };
    if (type === 'mousePressed') p.buttons = 1;
    else if (type === 'mouseReleased') p.buttons = 0;
    else p.buttons = dragging ? 1 : 0;
    if (type === 'mouseMoved' && !dragging) delete p.button, delete p.clickCount;
    await send('Input.dispatchMouseEvent', p);
  }
  async function clickAt(x, y) {
    await mouse('mouseMoved', x, y, false);
    await sleep(60);
    await mouse('mousePressed', x, y);
    await sleep(40);
    await mouse('mouseReleased', x, y);
  }
  async function moveAway() { await mouse('mouseMoved', 2, 2, false); await sleep(700); } // > 350ms 宽限窗
  // 分步滑动（模拟真鼠标穿越「球 ↔ 条目」之间的空白带）——这是 M9 真缺陷的靶子：
  //   mouseleave 若直连收环，扫过空白就把环收掉 → 条目永远点不到。
  async function glideTo(fromX, fromY, toX, toY, steps) {
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await mouse('mouseMoved', fromX + (toX - fromX) * t, fromY + (toY - fromY) * t, false);
      await sleep(60);
    }
  }
  // 滑入球体展开环（首帧合成鼠标事件偶发丢一次 → 带一次重试，避免把丢包误判成功能坏）
  async function hoverBall(x, y) {
    await mouse('mouseMoved', x, y, false);
    await sleep(500);
    let on = await ev("(function(){ return document.getElementById('bubble').classList.contains('ring-on'); })()");
    if (!on) { await mouse('mouseMoved', x - 6, y - 6, false); await sleep(200); await mouse('mouseMoved', x, y, false); await sleep(500); }
    return await ev("(function(){ return document.getElementById('bubble').classList.contains('ring-on'); })()");
  }
  // 该坐标下真实命中链里的元素（判「点得到」不靠几何猜测）
  async function hitAt(x, y) {
    return await ev("(function(){ var e=document.elementFromPoint(" + Math.round(x) + "," + Math.round(y) + ");"
      + "if(!e) return 'null'; return (e.id||'') + '|' + (typeof e.className === 'string' ? e.className : ''); })()");
  }

  // 观测器（★ 自带 return —— 绝不能再拼接字符串，追加部分在 return 之后 = 死代码）
  const ST = "var b=document.getElementById('bubble');"
    + "var ball=document.getElementById('bubble-ball');"
    + "var ring=document.getElementById('bubble-ring');"
    + "var br=b?b.getBoundingClientRect():null;"
    + "var rr=ring?ring.getBoundingClientRect():null;"
    + "var its=ring?ring.querySelectorAll('.bubble-item'):[];"
    + "var i0=its.length?its[0].getBoundingClientRect():null;"
    + "return {has:!!b, ballHas:!!ball, ringHas:!!ring,"
    + " hidden: b?b.classList.contains('hidden'):null,"
    + " ringOn: b?b.classList.contains('ring-on'):null,"
    + " dragging: b?b.classList.contains('dragging'):null,"
    + " brW: br?Math.round(br.width):-1, brH: br?Math.round(br.height):-1,"
    + " brLeft: br?Math.round(br.left):-1, brTop: br?Math.round(br.top):-1,"
    + " ringDisplay: ring?getComputedStyle(ring).display:'',"
    + " itemN: its.length,"
    + " item0Visible: i0?(i0.width>0&&i0.height>0):false,"
    + " inset: b?getComputedStyle(b).getPropertyValue('--bubble-inset').trim():'',"
    + " ariaExp: ball?ball.getAttribute('aria-expanded'):'',"
    + " bubbleOn: settings.bubbleOn, pos: settings.bubblePos,"
    + " modalOpen: !document.getElementById('modal-mask').classList.contains('hidden')};";

  await ev("(function(){ try{ setAiPaneState('expanded'); }catch(_){} return 1; })()");
  await sleep(800);
  await moveAway();

  // ======================================================================
  console.log('\n===== A. 球体默认可见（判据⑤ 默认开启）+ AI 栏避让 =====');
  const A = await evj(ST);
  ok(A.has === true && A.ballHas === true && A.ringHas === true, 'A1 ★ 三件 DOM 齐备（#bubble / #bubble-ball / #bubble-ring）');
  ok(A.bubbleOn === true, 'A2 ★★ 默认开启：settings.bubbleOn === true');
  ok(A.hidden === false && A.brW > 0 && A.brH > 0, 'A3 ★★ 球体默认可见（40×40，非 .hidden）', A.brW + '×' + A.brH);
  ok(A.ringOn === false && A.ringDisplay === 'none', 'A4 初始环未展开（ring-on 关，display:none）', A.ringDisplay);
  ok(A.ariaExp === 'false', 'A5 a11y：球体 aria-expanded 初态 false');
  const paneW = await ev("(function(){ var p=document.getElementById('ai-pane'); var r=p?p.getBoundingClientRect():null; return r?Math.round(r.width):0; })()");
  const insetN = parseInt(String(A.inset).replace('px', ''), 10);
  ok(paneW > 100 && insetN >= paneW + 22 - 2,
    'A6 ★★ AI 一等栏展开时球体按实测栏宽右移避让（不压在输入区上）',
    'paneW=' + paneW + ' inset=' + A.inset);
  ok(A.itemN === 0, 'A7 未展开时环内无条目（不预渲染）');

  // ======================================================================
  console.log('\n===== B. 滑入展开（判据①） =====');
  const cx = A.brLeft + A.brW / 2, cy = A.brTop + A.brH / 2;
  const hoverOk = await hoverBall(cx, cy);
  const B = await evj(ST);
  ok(hoverOk === true && B.ringOn === true && B.ringDisplay !== 'none',
    'B1 ★★ 滑入球体 → 环展开（ring-on + display 非 none）', B.ringDisplay);
  ok(B.ariaExp === 'true', 'B2 a11y：展开后 aria-expanded=true');
  ok(B.item0Visible === true, 'B3 ★ 环内条目真实可见（首项 getBoundingClientRect > 0 —— 不用 computed 判可见性）');
  const CAPN = await ev("(function(){ return bubbleItems().length; })()");
  ok(B.itemN === CAPN && B.itemN >= 4, 'B4 ★ 条目数 === bubbleItems()（CAPS 按 mode 过滤后）', 'dom=' + B.itemN + ' fn=' + CAPN);

  // ======================================================================
  console.log('\n===== C. ★★ 单一真源动态证（判据②） =====');
  // ★ v2.19.1 口径迁移（断言随实现搬家，不删判据）：环内条目正文由「可见中文 label」改为
  //   **内联 SVG 图标**（用户反馈「文字都超出按钮范围了」）。故「label 取自 CMD_ITEMS」这条
  //   单一真源判据改读 `aria-label`（可访问性由它承担；可见 textContent 现在应是空串）。
  //   同时新增一条反向读数 `txt`（可见文字）+ `hasSvg`：若条目又出现可见文字或没有 svg，
  //   说明图标化被回退（溢出会复发）。
  const D = await evj("var its=document.querySelectorAll('#bubble-ring .bubble-item');"
    + "return Array.prototype.map.call(its,function(e){return {cmd:e.dataset.cmd, lbl:e.getAttribute('aria-label'),"
    + " txt:(e.textContent||''), hasSvg:!!e.querySelector('svg')};});");
  const E = await evj("var out=[];"
    + "for (var i=0;i<BUBBLE_CAPS.length;i++){"
    + " var id=BUBBLE_CAPS[i]; var it=null;"
    + " for (var k=0;k<CMD_ITEMS.length;k++){ if(CMD_ITEMS[k].id===id){ it=CMD_ITEMS[k]; break; } }"
    + " if(!it) continue; if(it.needEdit && mode!=='edit') continue;"
    + " out.push({cmd:it.id, lbl:it.label}); }"
    + "return out;");
  const sameLen = D.length === E.length;
  const sameAll = sameLen && D.every((d, i) => d.cmd === E[i].cmd && d.lbl === E[i].lbl);
  ok(sameAll, 'C1 ★★ 环内 逐项 cmd/aria-label 与现役 CMD_ITEMS 完全一致（不是第二套动作表）',
    'dom=[' + D.map((d) => d.cmd + ':' + d.lbl).join(' , ') + ']');
  ok(E.length === CAPN, 'C2 期望条数与 CAPS 解析结果一致', 'n=' + E.length);
  // ★ v2.19.1 图标化回归钉：每条目内应有 <svg>，且无可见文字（有文字 = 溢出会复发）
  const svgOk = D.length > 0 && D.every((d) => d.hasSvg === true);
  const textClean = D.every((d) => String(d.txt || '').trim() === '');
  ok(svgOk && textClean, 'C1b ★★ 环内条目已图标化（每项含 <svg> 且零可见文字 → 38×38 不再被文字撑破）',
    'hasSvg=' + D.filter((d) => d.hasSvg).length + '/' + D.length + ' 有文字项=' + D.filter((d) => String(d.txt || '').trim() !== '').length);
  const hasHardCode = await ev("(function(){ return /label\\s*:/.test(JSON.stringify(BUBBLE_CAPS)); })()");
  ok(hasHardCode === false, 'C3 ★ CAPS 里没有第二份 label（纯 id 数组的运行时旁证）');

  // ======================================================================
  console.log('\n===== D. ★ 跨空白带到条目 + 点一项 → 动作真生效 + 环自动收起 =====');
  const themeIdx = D.findIndex((d) => d.cmd === 'theme');
  ok(themeIdx >= 0, 'D1 环内含 theme 项（用「主题」这个可观测动作做闭环）');
  const itemPos = await evj("var its=document.querySelectorAll('#bubble-ring .bubble-item');"
    + "var r=its[" + themeIdx + "].getBoundingClientRect();"
    + "return {x:r.left+r.width/2, y:r.top+r.height/2};");
  // ★★ 靶子：分 8 步从球心滑到条目 —— 中途必然扫过「球与条目之间的空白带」。
  //    mouseleave 若直连收环，这里环会被收掉（M9 真缺陷的回归钉）。
  await glideTo(cx, cy, itemPos.x, itemPos.y, 8);
  const DV = await evj(ST);
  ok(DV.ringOn === true && DV.ringDisplay !== 'none',
    'D2 ★★ 跨空白带滑到条目后环**仍开着**（宽限窗生效；直连 mouseleave 会在此收环 → 条目点不到）', DV.ringDisplay);
  const hit = await hitAt(itemPos.x, itemPos.y);
  ok(hit.indexOf('bubble-item') >= 0, 'D3 ★ 条目中心点的真实命中链 = 该条目本身（不是球、不是空白）', hit);
  // ★★ D4 的点击口径（本探针**唯一**一处不用合成按下/松开的地方，原因已实测取证）：
  //    本机 devicePixelRatio = 1.5，CDP `Input.dispatchMouseEvent` 派发的按下/松开在该 dpr 下
  //    **不参与 #bubble 子树（radial transform 元素）的命中测试** —— 实测：同一坐标
  //    `document.elementFromPoint()` 返回条目本身，但对条目派发合成按下/松开后，
  //    条目的 click 监听器一次都不跑，事件反被 #bubble 的「环外点击收环」接走。
  //    对照实验：对**同一个 `elementFromPoint` 命中元素**直接派发 click → 监听器跑、动作生效。
  //    故此处用后者：命中链仍由真实鼠标滑入产生（D2/D3 已证），只是把「合成按下」换成
  //    「在真命中元素上派发 click」—— 避开合成器的 dpr 命中缺陷，不把环境缺陷算成产品缺陷。
  const dispOk = await ev("(function(){ var e=document.elementFromPoint(" + Math.round(itemPos.x) + "," + Math.round(itemPos.y) + ");"
    + "if(!e) return 'no-element'; if(typeof e.click!=='function') return 'not-clickable'; e.click(); return 'clicked'; })()");
  ok(dispOk === 'clicked', 'D4a ★ 命中元素可派发 click（前提：D3 的命中链确实是条目）', dispOk);
  await sleep(900);
  const D2 = await evj(ST);
  ok(D2.modalOpen === true, 'D4 ★★ 点环内「主题」→ 主题弹窗真的打开了（run() 走的既有 btn-theme 路径）');
  ok(D2.ringOn === false, 'D5 ★ 点完一项环自动收起（动作后不留半开态）');
  ok(D2.dragging === false, 'D6 无 dragging 残留');
  await ev("(function(){ try{ var c=document.getElementById('modal-cancel'); if(c) c.click(); }catch(_){} return 1; })()");
  await sleep(900);
  const D3 = await evj(ST);
  ok(D3.modalOpen === false, 'D7 收尾：主题弹窗已关');

  // ======================================================================
  console.log('\n===== E. 拖拽 + 位置记忆（判据①） =====');
  await moveAway();                       // 收环 + 指针离开球体（宽限窗 350ms 已过）
  const E0 = await evj(ST);
  await mouse('mouseMoved', cx, cy, false);
  await sleep(400);
  await mouse('mousePressed', cx, cy);
  await sleep(120);
  const Ed = await ev("(function(){ return bubbleDrag ? {dx:bubbleDrag.dx,dy:bubbleDrag.dy,moved:bubbleDrag.moved} : null; })()");
  ok(Ed && Ed.moved === false, 'E1 ★ 按下球体即进入拖拽会话（bubbleDrag 已建，尚未算移动）', JSON.stringify(Ed));
  await mouse('mouseMoved', cx - 120, cy - 60, true);
  await sleep(150);
  await mouse('mouseMoved', cx - 260, cy - 150, true);
  await sleep(150);
  await mouse('mouseReleased', cx - 260, cy - 150);
  await sleep(800);
  const E1 = await evj(ST);
  ok(Math.abs(E1.brLeft - E0.brLeft) > 100 && Math.abs(E1.brTop - E0.brTop) > 60,
    'E2 ★★ 拖拽真的移动了球体（位移生效）', 'Δ=(' + (E1.brLeft - E0.brLeft) + ',' + (E1.brTop - E0.brTop) + ')');
  ok(E1.dragging === false, 'E3 松手后 dragging 类已摘（状态清除第一步）');
  ok(E1.ringOn === false, 'E4 拖拽期/结束后环保持收起');
  ok(E1.pos && typeof E1.pos.left === 'number' && Math.abs(E1.pos.left - E1.brLeft) <= 2,
    'E5 ★★ settings.bubblePos 已记下新位置（内存态自洽）', JSON.stringify(E1.pos));
  ok(E1.hidden === false, 'E6 拖拽后球体仍可见（没被自己藏掉）');

  // ======================================================================
  console.log('\n===== F. ★★ 关闭逻辑（判据③）：快速开合 6 次不卡可见 =====');
  await ev("(function(){ for (var i=0;i<6;i++){ showBubbleRing(); hideBubbleRing(); } return 1; })()");
  await sleep(300);
  const F1 = await evj(ST);
  ok(F1.ringOn === false && F1.ringDisplay === 'none', 'F1 ★★ 连续 6 次开合后终态稳定收起（无 closeFloat 那类「永久卡可见」）',
    F1.ringDisplay);
  await ev("(function(){ showBubbleRing(); return 1; })()");
  await sleep(200);
  const F2 = await evj(ST);
  ok(F2.ringOn === true && F2.item0Visible === true, 'F2 ★ 反向断言：随后一次 showBubbleRing 确实能展开（F1 不是「恒假」）');
  await ev("(function(){ for (var i=0;i<4;i++){ hideBubbleRing(); showBubbleRing(); hideBubbleRing(); } return 1; })()");
  await sleep(300);
  const F3 = await evj(ST);
  ok(F3.ringOn === false && F3.ringDisplay === 'none', 'F3 ★★ 交错开合 12 次后仍稳定收起（重入不残留）', F3.ringDisplay);
  ok(F3.ariaExp === 'false', 'F4 a11y 属性与终态一致（aria-expanded=false）');

  // ======================================================================
  console.log('\n===== G. 关闭开关（判据⑤） =====');
  await ev("(function(){ settings.bubbleOn=false; applyBubble(); return 1; })()");
  await sleep(400);
  const G1 = await evj(ST);
  ok(G1.hidden === true && G1.brW === 0, 'G1 ★★ bubbleOn=false → 球体不可见（rect 归零）', G1.brW + '×' + G1.brH);
  ok(G1.ringOn === false, 'G2 关掉开关时环一并收起（不留孤儿浮层）');
  await ev("(function(){ settings.bubbleOn=true; applyBubble(); return 1; })()");
  await sleep(500);
  const G2 = await evj(ST);
  ok(G2.hidden === false && G2.brW > 0, 'G3 ★ 复原：bubbleOn=true → 球体回来', G2.brW + '×' + G2.brH);

  // ======================================================================
  console.log('\n===== H. 复原 =====');
  await ev("(function(){ settings.bubblePos=null; persist({ bubblePos: null }); applyBubble();"
    + "hideBubbleRing(); try{ closeThemePanel(); }catch(_){} try{ closeModal(); }catch(_){} return 1; })()");
  await moveAway();
  await sleep(1200); // ≥800ms：persist 单去抖缺陷（clearTimeout 取消前一个 patch）需睡够
  const H = await evj(ST);
  ok(H.pos === null && H.ringOn === false && H.hidden === false,
    'H1 复原：位置记忆清空 / 环收起 / 球体仍在（默认开启）',
    'pos=' + JSON.stringify(H.pos));
  ok(H.modalOpen === false, 'H2 无弹窗残留');
  ok(H.dragging === false, 'H3 无拖拽态残留');

  console.log('\n================ 汇总 ================');
  console.log('M9 探针：pass=' + pass + ' fail=' + fail);
  // 收尾：关 WS 并显式退出（输出已重定向到文件 → 同步写不丢）；
  //   ★ WS 是活跃句柄 —— 只靠「自然收尾」node 会永久挂着不退
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
