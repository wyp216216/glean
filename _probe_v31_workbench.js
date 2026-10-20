/* ============================================================================
 * _probe_v31_workbench.js —— v3.1 REQ #12「创作工作台」CDP 真机走查
 *
 * 验的是「用户点开创作工作台 → 真能建卡 → 真能连关系 → 关掉重开还在 → 删卡不动 md」，
 * 不是「代码看起来对不对」。全部走真实点击 / 真实输入事件，不直调模块级函数
 * （renderStudio / loadStudio 在 renderer.js 里是函数声明，CDP 直调拿不到闭包变量）。
 *
 * 七段（每段都配「反例不许发生」）：
 *   0  入口：命令面板里有「创作工作台」；点它之后 #studio-pane 可见、其它 pane 全隐
 *   1  骨架：八个固定分页齐全、顺序固定；当前页高亮唯一
 *   2  ★ 提示式导入：库里有 2 张 md 设定卡 → 顶部出现「发现 N 张」→ 点「先不导入」后消失，
 *      且**整个库 md5 一个字节都没变**（只读铁律的真机侧证）
 *   3  ★ 真建卡：点「＋ 新建人物」→ 填名字 → 保存 → 列表里出现 → 磁盘上**没有**新增任何 md
 *   4  ★ 真连关系：加一条关系 → 关系图页出现该行 → 自连被拒（有 toast）
 *   5  ★ 删卡不动 md：删掉刚建的卡 → 卡没了、关系也没了、**md 一个字节没变**
 *   6  持久化：切走再切回，卡还在（数据在 SQLite，不是内存）
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返 'none'）。
 * 读文本一律读 DOM，不读模块变量。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_studio.sh（PORT 9481）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9481);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);
const sleep = kit.sleep;

/* ---------- DOM 快照：只读，零模块变量 ---------- */
const SNAP = `(() => {
  const r = (el) => { if (!el) return { miss: 1 }; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
  const pane = document.getElementById('studio-pane');
  const tabs = Array.from(document.querySelectorAll('#studio-tabs .studio-tab'));
  const cards = Array.from(document.querySelectorAll('#studio-body .studio-card'));
  const rels = Array.from(document.querySelectorAll('#studio-body .studio-rel-row'));
  const imp = document.getElementById('studio-import-bar');
  return {
    paneRect: r(pane),
    paneHidden: pane ? pane.classList.contains('hidden') : null,
    tabLabels: tabs.map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()),
    // ★ active 页取 dataset.page 而不是 textContent：标签里挂了数量徽章（「人物3」），
    //   textContent 会连数字一起返回，后面按 label 比对就永远对不上（探针自伤，非实现缺陷）。
    tabActive: tabs.filter(n => n.classList.contains('active')).map(n => n.dataset.page || (n.textContent || '').trim()),
    cards: cards.map(n => (n.querySelector('.sc-name') ? n.querySelector('.sc-name').textContent.trim() : '')),
    rels: rels.map(n => (n.textContent || '').replace(/\\s+/g, ' ').trim()),
    importBar: imp ? { rect: r(imp), text: (imp.textContent || '').replace(/\\s+/g, ' ').trim() } : null,
    editor: !!document.getElementById('studio-editor'),
    otherPanes: ['tree', 'list', 'todo-pane', 'outline-pane', 'cardwall-pane', 'rel-pane', 'writing-pane']
      .map(id => { const e = document.getElementById(id); return { id: id, vis: e ? !e.classList.contains('hidden') : false }; }),
    toasts: Array.from(document.querySelectorAll('.toast-item')).map(n => (n.textContent || '')),
  };
})()`;

const CLICK = (sel) => `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return { miss: 1, sel: ${JSON.stringify(sel)} };
  e.click();
  return { clicked: 1 };
})()`;

// ★ pred 三种口径（探针自带，别指望调用方记）：
//   'exact'  —— textContent.trim() 全等（分页标签挂数量徽章时不能用）
//   'head'   —— 去掉末尾数字后全等（「人物3」→「人物」，分页标签用这个）
//   'contains'（默认）—— 包含
const CLICK_TEXT = (sel, txt, pred) => `(() => {
  const P = ${JSON.stringify(pred || 'contains')};
  const norm = (n) => (n.textContent || '').replace(/\\s+/g, ' ').trim();
  const ns = Array.from(document.querySelectorAll(${JSON.stringify(sel)}));
  const T = ${JSON.stringify(txt)};
  const e = ns.find((n) => {
    const t = norm(n);
    if (P === 'exact') return t === T;
    if (P === 'head') return t.replace(/\\s*\\d+$/, '') === T;
    return t.indexOf(T) >= 0;
  });
  if (!e) return { miss: 1, sel: ${JSON.stringify(sel)}, txt: T, pred: P, have: ns.map(norm) };
  e.click();
  return { clicked: 1, matched: norm(e) };
})()`;

const TYPE = (sel, val) => `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return { miss: 1, sel: ${JSON.stringify(sel)} };
  e.focus();
  e.value = ${JSON.stringify(val)};
  e.dispatchEvent(new Event('input', { bubbles: true }));
  e.dispatchEvent(new Event('change', { bubbles: true }));
  return { typed: 1, v: e.value };
})()`;

async function main() {
  const conn = await kit.connect({ port: PORT });
  const ev = conn.ev;
  const snap = async () => JSON.parse(await ev('JSON.stringify(' + SNAP + ')') || '{}');
  const click = async (sel) => await ev(CLICK(sel));
  const clickText = async (sel, txt, pred) => await ev(CLICK_TEXT(sel, txt, pred));
  const type = async (sel, v) => await ev(TYPE(sel, v));
  // 分页一律按「去掉末尾数字后全等」点，否则「人物」会先命中「人物 · 出场的人物…」之外的长串
  const tab = async (label) => await clickText('#studio-tabs .studio-tab', label, 'head');
  // 轮询等一个条件成立（CDP 下 rAF 可能被节流，fixed sleep 不可靠）
  //   ★ 传进来的必须是「函数体」而不是表达式：CDP 里 `eval('...')` 只对表达式补返回值，
  //     对语句块不补 → 直接 `(() => { ...; return x; })()` 求值结果恒 undefined，
  //     轮询永远不命中（本轮 4d–4f 全红的直接原因之一）。这里显式包成表达式。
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
  // 等某个按钮「可再次点击」（pendingTick 期间 setTick 会置 disabled，连点第二下无效）
  const waitClickable = async (sel) => waitFor(
    'const e = document.querySelector(' + JSON.stringify(sel) + '); return !!(e && !e.disabled);', 3000);

  const base = L.snapshot();

  // ---------------- 0. 入口 ----------------
  console.log('\n--- 0. 入口（命令面板 → 创作工作台）---');
  const inCmd = await ev(`(() => {
    const b = document.getElementById('cmd-trigger');
    return { hasBtn: !!b };
  })()`);
  ok(!!inCmd && inCmd.hasBtn, '0a 顶栏有命令面板入口（#cmd-trigger）', J(inCmd));
  // 直接走命令面板：Ctrl+K 的按键在 CDP 里不可靠 → 点按钮
  await click('#cmd-trigger');
  const cmdOpen = await kit.sleep(400).then(() => ev(`(() => {
    const c = document.getElementById('cmd-palette');
    return c ? { vis: !c.classList.contains('hidden'), text: (c.textContent||'').slice(0,60) } : { miss: 1 };
  })()`));
  ok(!!cmdOpen && cmdOpen.vis, '0b 命令面板已打开（#cmd-palette）', J(cmdOpen));
  const hasItem = await ev(`(() => {
    const c = document.getElementById('cmd-palette');
    if (!c) return { miss: 1 };
    const items = Array.from(c.querySelectorAll('.cmd-item'));
    return { found: items.some(n => (n.textContent || '').indexOf('创作工作台') >= 0), n: items.length };
  })()`);
  ok(!!hasItem && hasItem.found, '0c ★ 命令面板里有「创作工作台」入口', J(hasItem));
  if (hasItem && hasItem.found) await clickText('#cmd-list .cmd-item', '创作工作台');
  await sleep(900);

  let s = await snap();
  ok(!!s.paneRect && s.paneRect.w > 100 && s.paneRect.h > 100 && s.paneHidden === false,
    '0d ★ 工作台面板可见且有实际尺寸', 'rect=' + J(s.paneRect) + ' hidden=' + s.paneHidden);
  const othersVis = (s.otherPanes || []).filter((p) => p.vis).map((p) => p.id);
  ok(othersVis.length === 0, '0e ★ 其余面板互斥全隐（不叠着显示）', othersVis.join(',') || '(none)');

  // ---------------- 1. 骨架 ----------------
  console.log('\n--- 1. 骨架：八个固定分页 ---');
  const LABELS = ['人物', '势力', '地点', '物品', '体系', '事件', '关系图', '正文创作'];
  const lab = (s.tabLabels || []).map((x) => x.replace(/\s*\d+$/, '').trim());
  ok((s.tabLabels || []).length === 8, '1a 分页数 = 8', 'n=' + (s.tabLabels || []).length + ' ' + J(s.tabLabels));
  const orderOk = LABELS.every((x, i) => (lab[i] || '').indexOf(x) >= 0);
  ok(orderOk, '1b ★ 分页顺序固定（人物/势力/地点/物品/体系/事件/关系图/正文创作）', J(lab));
  ok((s.tabActive || []).length === 1, '1c 当前页高亮唯一', J(s.tabActive));
  ok((s.tabActive || [])[0] === 'character', '1d 初始停在「人物」页', J(s.tabActive));

  // ---------------- 2. 提示式导入（只读铁律） ----------------
  console.log('\n--- 2. 提示式导入（不点就不动数据）---');
  ok(!!s.importBar && s.importBar.rect && s.importBar.rect.w > 50,
    '2a ★ 顶部出现「发现 N 张未入库」提示条', s.importBar ? s.importBar.text.slice(0, 60) : '(无)');
  const nMatch = s.importBar ? /发现 (\d+) 张/.exec(s.importBar.text) : null;
  ok(!!nMatch, '2b 提示条写明发现几张', nMatch ? 'N=' + nMatch[1] : (s.importBar ? s.importBar.text : ''));

  // ★ 反例：点「先不导入」 → 提示条消失，且整库 md5 零变化
  const mid = L.snapshot();
  const d0 = L.diff(base, mid);
  ok(d0.added.length === 0 && d0.changed.length === 0 && d0.removed.length === 0,
    '2c ★ 打开工作台本身不改库一个字节', J(d0));
  const skip = await click('#studio-import-bar .sib-no');
  ok(!!skip && !skip.miss, '2d 提示条有「先不导入」按钮', J(skip));
  await sleep(500);
  s = await snap();
  ok(!s.importBar, '2e ★ 点「先不导入」后提示条消失', s.importBar ? s.importBar.text : '(已消失)');
  const after = L.snapshot();
  const d1 = L.diff(base, after);
  ok(d1.added.length === 0 && d1.changed.length === 0,
    '2f ★★ 不导入 = 库一个字节没动（md 仍是真源，不被静默改写）', J(d1));

  // ---------------- 3. 真建卡 ----------------
  console.log('\n--- 3. 真建一张人物卡 ---');
  // 先确保在人物页
  await tab('人物');
  await sleep(300);
  const addBtn = await click('#studio-add');
  ok(!!addBtn && !addBtn.miss, '3a 有「＋ 新建人物」按钮', J(addBtn));
  await sleep(400);
  s = await snap();
  ok(s.editor === true, '3b ★ 编辑区就地展开（不弹窗、不跳走）', 'editor=' + s.editor);
  const typed = await type('#studio-f-name', '走查·沈砚');
  ok(!!typed && typed.v === '走查·沈砚', '3c 名字输入框可输入', J(typed));
  await type('#studio-f-line', '三代铸剑世家，手有旧疤');
  const saveRes = await click('#studio-save');
  ok(!!saveRes && !saveRes.miss, '3d 有「保存」按钮', J(saveRes));
  await sleep(1200);
  s = await snap();
  ok((s.cards || []).some((x) => x.indexOf('走查·沈砚') >= 0),
    '3e ★★ 保存后列表里出现这张卡（真写进表了）', J(s.cards));
  ok(s.editor === false, '3f 保存后编辑区收起（回到列表）', 'editor=' + s.editor);
  const afterCard = L.snapshot();
  const d2 = L.diff(base, afterCard);
  ok(d2.added.length === 0,
    '3g ★★ 建卡不在磁盘上生成 md（表是投影，不反向写文件）', J(d2.added));

  // ---------------- 4. 真连关系 ----------------
  console.log('\n--- 4. 真连一条关系 ---');
  // 再建一张地点卡，才有两端可连
  await tab('地点');
  await sleep(300);
  await click('#studio-add');
  await sleep(400);
  await type('#studio-f-name', '走查·青锋崖');
  await click('#studio-save');
  await sleep(1200);
  s = await snap();
  ok((s.cards || []).some((x) => x.indexOf('走查·青锋崖') >= 0), '4a 第二张卡（地点）已建', J(s.cards));

  await tab('关系图');
  await sleep(400);
  const relAdd = await click('#studio-rel-add');
  ok(!!relAdd && !relAdd.miss, '4b 关系图页有「＋ 加一条关系」', J(relAdd));
  await sleep(400);

  // ★ 自连必须被拒（先试自连，再试正常连接 —— 顺序很重要，否则「已经连上了」会掩盖自连判定）
  const optVals = await ev(`(() => {
    const a = document.getElementById('studio-rel-from'), b = document.getElementById('studio-rel-to');
    if (!a || !b) return { miss: 1 };
    return { from: a.value, to: b.value, n: a.options.length };
  })()`);
  ok(!!optVals && optVals.n >= 2, '4c 两张卡都在下拉里可选', J(optVals));
  if (optVals && optVals.n >= 2) {
    const ids = await ev(`(() => {
      const a = document.getElementById('studio-rel-from');
      return Array.from(a.options).map(o => ({ v: o.value, t: o.textContent.trim() }));
    })()`);
    const person = (ids || []).find((o) => o.t.indexOf('走查·沈砚') >= 0);
    const place = (ids || []).find((o) => o.t.indexOf('走查·青锋崖') >= 0);
    if (person && place) {
      /* ---- 4d 先试自连：必须被拒且有明确提示 ---- */
      await ev(`(() => {
        const a = document.getElementById('studio-rel-from');
        const b = document.getElementById('studio-rel-to');
        a.value = ${JSON.stringify(person.v)}; b.value = ${JSON.stringify(person.v)};
        a.dispatchEvent(new Event('change',{bubbles:true})); b.dispatchEvent(new Event('change',{bubbles:true}));
        return 1;
      })()`);
      // ★ 判据是「旧 toast 全消失后，出现自连那条拒绝」——只比条数会被上一轮残留的「已新建…」骗绿
      await ev(`(() => { const t = document.getElementById('toast'); if (t) t.innerHTML = ''; return 1; })()`);
      await waitClickable('#studio-save');
      await click('#studio-save');
      // ★ 轮询找文本，不做固定 sleep（toast 3s 自动消失，固定 sleep 900ms 撞在边界上会假红）
      const selfToast = await waitFor(function () {
        const t = Array.from(document.querySelectorAll('.toast-item')).map((n) => n.textContent || '');
        return t.find((x) => /不能把一张卡连到它自己/.test(x)) || null;
      }, 3500);
      s = await snap();
      ok(!!selfToast, '4d ★ 自连被拒且有明确提示（不是静默失败）', J(s.toasts));
      // 自连失败后编辑区必须还在（不许把用户输入连同错误一起吞掉）
      ok(s.editor === true, '4d2 自连被拒后编辑区仍在（错误不吃掉已填内容）', 'editor=' + s.editor);

      /* ---- 4e/4f 正常连接 ---- */
      await waitClickable('#studio-save');
      await ev(`(() => {
        const a = document.getElementById('studio-rel-from');
        const b = document.getElementById('studio-rel-to');
        a.value = ${JSON.stringify(person.v)}; b.value = ${JSON.stringify(place.v)};
        a.dispatchEvent(new Event('change',{bubbles:true})); b.dispatchEvent(new Event('change',{bubbles:true}));
        return 1;
      })()`);
      await type('#studio-rel-label', '常去');
      await click('#studio-save');
      // ★ 关系图页是「逐张 get 汇总」的异步渲染 → 必须轮询等行出现，固定 sleep 会撞在渲染中间
      const rowText = await waitFor(function () {
        const ns = Array.from(document.querySelectorAll('#studio-body .studio-rel-row'));
        if (!ns.length) return null;
        return ns.map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()).join(' || ');
      }, 6000);
      s = await snap();
      ok(!!rowText && rowText.indexOf('走查·沈砚') >= 0 && rowText.indexOf('走查·青锋崖') >= 0,
        '4e ★★ 关系真写进去了（关系图页出现这一行）', J(s.rels));
      ok(!!rowText && rowText.indexOf('常去') >= 0, '4f 关系标签保存住了', J(s.rels));
      // 单向勾着 → 箭头是 →
      ok(!!rowText && rowText.indexOf('→') >= 0, '4f2 勾了单向 → 渲染成 A → B（不是 ↔）', String(rowText));
      ok(s.editor === false, '4f3 保存成功后编辑区收起（回到关系列表）', 'editor=' + s.editor);
    } else {
      ok(false, '4c2 下拉里能找到两张走查卡', 'person=' + J(person) + ' place=' + J(place));
    }
  }
  const afterRel = L.snapshot();
  const d3 = L.diff(base, afterRel);
  ok(d3.added.length === 0, '4g ★ 连关系同样不在磁盘上生成文件', J(d3.added));

  // ---------------- 5. 删卡不动 md ----------------
  console.log('\n--- 5. 删卡：只删表行，不删 md ---');
  await tab('人物');
  await sleep(400);
  await clickText('#studio-body .studio-card .sc-name', '走查·沈砚', 'exact');
  await sleep(500);
  s = await snap();
  ok(s.editor === true, '5a 点卡片打开就地编辑区', 'editor=' + s.editor);
  const delBtn = await click('#studio-editor .se-del');
  ok(!!delBtn && !delBtn.miss, '5b 编辑区有「删除这张卡」', J(delBtn));
  // ★ 弹窗结构（openModal）：文案在 #modal-message，主按钮是 #modal-ok，取消是 #modal-cancel；
  //   #modal-body 只放「可选的自定义内容」，确认类弹窗里它是空的（且带 .hidden）。
  //   此前探针按 #modal-body 找按钮 → 恒判「无确认框」→ 删卡从未执行，5d 靠空列表假绿。
  await sleep(500);
  const conf = await ev(`(() => {
    const mask = document.getElementById('modal-mask');
    const box = document.getElementById('modal-box');
    const okBtn = document.getElementById('modal-ok');
    if (!mask || !box || !okBtn) return { miss: 1 };
    const b = box.getBoundingClientRect();
    return {
      vis: !mask.classList.contains('hidden') && b.width > 0,
      text: ((document.getElementById('modal-title') || {}).textContent || '')
        + ' ｜ ' + ((document.getElementById('modal-message') || {}).textContent || ''),
      okText: (okBtn.textContent || '').trim(),
      okHidden: okBtn.classList.contains('hidden'),
    };
  })()`);
  ok(!!conf && conf.vis && !conf.okHidden, '5b2 ★ 删卡有二次确认弹窗（且主按钮可见）', J(conf));
  if (conf && conf.vis) {
    ok(/Markdown 文件不会被删除/.test(conf.text), '5c ★ 删除确认里明说 md 不会被删除', (conf.text || '').slice(0, 90));
    await click('#modal-ok');
    // 等弹窗真的关掉，再等列表重渲（loadStudio 会整块重画）
    await waitFor('return !document.getElementById("modal-mask") || document.getElementById("modal-mask").classList.contains("hidden");', 3000);
    await waitFor('const ns = Array.from(document.querySelectorAll("#studio-body .studio-card .sc-name")); return ns.length === 0 || !ns.some((n) => (n.textContent || "").indexOf("走查·沈砚") >= 0);', 5000);
    await sleep(200);
  }
  s = await snap();
  const gone = !(s.cards || []).some((x) => x.indexOf('走查·沈砚') >= 0);
  ok(gone, '5d ★★ 卡从列表里消失了', J(s.cards));
  // 关系应连带删掉
  // ★ 关系图页是「逐张 get 汇总」的异步渲染 —— 删卡后行可能还没被移除就被读到。
  //   判据必须是「轮询到该行真的消失」，不是「sleep 完看一眼」。
  await tab('关系图');
  const stillThere = await waitFor(function () {
    const ns = Array.from(document.querySelectorAll('#studio-body .studio-rel-row'));
    const bad = ns.filter((n) => (n.textContent || '').indexOf('走查·沈砚') >= 0);
    // 轮询到「没有指向已删卡的边」→ 返回 true；还有 → 返回 false 继续等
    return bad.length === 0;
  }, 6000);
  s = await snap();
  const relGone = !!stillThere && !(s.rels || []).some((x) => x.indexOf('走查·沈砚') >= 0);
  ok(relGone, '5e ★ 删卡连带删掉它的关系（不留指向虚空的边）', J(s.rels));

  const finalSnap = L.snapshot();
  const d4 = L.diff(base, finalSnap);
  ok(d4.changed.length === 0 && d4.removed.length === 0 && d4.added.length === 0,
    '5f ★★★ 整轮走查下来，磁盘上的 md 一个字节都没变（删卡绝不删文件）', J(d4));

  // ---------------- 6. 持久化 ----------------
  console.log('\n--- 6. 持久化（切走再切回，数据还在）---');
  await tab('地点');
  await sleep(500);
  s = await snap();
  ok((s.cards || []).some((x) => x.indexOf('走查·青锋崖') >= 0), '6a 地点卡仍在', J(s.cards));
  // 切到树视图再切回
  await ev(`(() => { if (typeof setView === 'function') { setView('tree'); return 1; } return 0; })()`);
  await sleep(600);
  const backOk = await ev(`(() => {
    const p = document.getElementById('studio-pane');
    return { hidden: p ? p.classList.contains('hidden') : null };
  })()`);
  ok(!!backOk && backOk.hidden === true, '6b 切走后工作台隐藏', J(backOk));
  await ev(`(() => { if (typeof setView === 'function') { setView('studio'); return 1; } return 0; })()`);
  await sleep(1400);
  s = await snap();
  ok(s.paneHidden === false, '6c 切回工作台可见', 'hidden=' + s.paneHidden);
  ok((s.cards || []).some((x) => x.indexOf('走查·青锋崖') >= 0),
    '6d ★★ 切走再切回，卡还在（数据在 SQLite，不是内存）', J(s.cards));

  const r = T.done(conn);
  return r;
}

main().then((r) => {
  if (r && r.fail === 0) console.log('\n结果：STUDIO ALL PASS');
  else console.log('\n结果：STUDIO HAS FAILURES');
  process.exit(r && r.fail ? 1 : 0);
}).catch((e) => {
  console.error('\n★ 探针异常：' + (e && e.stack || e));
  process.exit(2);
});
