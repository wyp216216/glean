/* ============================================================================
 * _check_v3870_hist_pair_diff.js —— v3.87.0 专项门禁：历史面板「版本互比」（需求池 #50 方案 1）
 *
 * 背景：#50 原登记「版本历史差异对比」——但现场核实 v2.14 M3（50311ec）起历史面板右栏
 *   就是「当前内容 → 选中版本」的 lineDiff 视图（条目现状描述只 grep 了 history/backup 模块，
 *   漏了渲染层面板）。真缺口收窄为：任意两版互比（看不了「上一版 vs 上上版改了什么」）。
 *
 * 口径（本门禁钉住）：
 *   · 起点 = 任一版本（列表项「起点」小钮，再点取消）；终点 = 所选版本；取消后回落 v2.14 原口径。
 *   · 同版本守卫：起点与终点同一版本 → 不比（整屏 same 是假象），提示换终点/取消互比。
 *   · 方向：lineDiff(起点版, 终点版) —— − 起点独有、+ 终点独有（换序即牙咬）。
 *   · 起点版本被滚动删除（每篇 ≤50）→ 回落默认「当前内容」口径，不残留悬空 baseId。
 *   · 起点钮 stopPropagation：点钮不改终点（选终点只走 item 本体点击）。
 *   · 回滚钮语义不变：始终作用于终点所选版本（互比模式下头部文案明示）。
 *   · 只读零写盘、零新通道（history:* 恒 4）、零新依赖、styles.css 只追加既有令牌。
 *
 * 覆盖：
 *   §1 静态接线（区段/守卫/回落/stopPropagation/默认口径保留/样式令牌/通道面不动）
 *   §2 ★ vm 真跑渲染层区段（真实 lineDiff + DOM stub + 事件冒泡 + async flush）：
 *       默认模式 / 互比模式 / 方向与行内容 / 同版本守卫 / 再点取消 / 起点失效回落 / 起点读取失败
 *   §3 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 全在内存（historyRead 假接口回文本），零写盘；
 *       收尾显式 process.exit。
 *       ★ 时序教训（首跑 13 红的根因）：fire() 只等同步 handler 返回，renderDiff 是 async——
 *       每次 fire 后必须 flush 多轮 macrotask，否则 head/diff 停在旧文案，断言假绿假红两开花。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pristine, mutated) {
  teeth++;
  const a = pristine && !mutated;
  ok(a, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + !!pristine + ' mutated=' + !!mutated);
}

const rd = readSrc('renderer.js');
const css = readSrc('styles.css');
const pre = readSrc('preload.js');
const histjs = readSrc('history/index.js');

// ---------- 区段抽取 ----------
const B = '/* V3870_HIST_DIFF_BEGIN */';
const E = '/* V3870_HIST_DIFF_END */';
const region = (() => {
  const i = rd.indexOf(B);
  const j = rd.indexOf(E);
  return (i >= 0 && j > i) ? rd.slice(i + B.length, j) : '';
})();
// 真源 lineDiff（单一实现，vm 直用，不重写 LCS）
const lineDiffSrc = (() => {
  const m = /function lineDiff\(a, b\) \{[\s\S]*?\n\}\n/.exec(rd);
  return m ? m[0] : '';
})();

// ---------- DOM stub（带父子链与事件冒泡：起点钮必须 stopPropagation 才不触发终点选择） ----------
function mkEl(tag) {
  const el = {
    tagName: tag, children: [], listeners: {}, attrs: {}, parent: null,
    textContent: '', title: '', type: '', className: '', disabled: false, _innerHTML: '',
    style: { cssText: '' },
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    fire(t) {
      const ev = { stopped: false, stopPropagation() { this.stopped = true; } };
      const fns = (this.listeners[t] || []).map((fn) => fn(ev));
      if (!ev.stopped && this.parent) this.parent.fire(t);
      return Promise.all(fns);
    },
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return this._innerHTML; },
    set(v) { this._innerHTML = v; if (v === '') this.children = []; },
  });
  const cls = () => new Set(String(el.className).split(/\s+/).filter(Boolean));
  el.classList = {
    add(...cs) { const s = cls(); cs.forEach((c) => s.add(c)); el.className = [...s].join(' '); },
    remove(...cs) { const s = cls(); cs.forEach((c) => s.delete(c)); el.className = [...s].join(' '); },
    toggle(c, force) { const s = cls(); const on = force === undefined ? !s.has(c) : !!force; if (on) s.add(c); else s.delete(c); el.className = [...s].join(' '); },
    contains(c) { return cls().has(c); },
  };
  return el;
}

// async renderDiff 要等 macrotask 才落 DOM；fire 后必 flush（教训见文件头）
async function flushDeep() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}
async function click(el) {
  await el.fire('click');
  await flushDeep();
}

// ---------- vm 运行环境 ----------
function makeEnv(mutSrc) {
  const log = [];
  const state = { readFailFor: {} };           // id → { ok:false, message } 模拟读取失败
  const texts = {                              // 快照文本 fixture（互比方向可区分：v1 含 z、v3 含 end）
    v1: 'a\nb\nz',
    v2: 'a\nb\nc',
    v3: 'a\nx\nc\nend',
  };
  const curText = 'a\nb\nc';
  const items = [                              // history:list 倒序（新→旧）
    { id: 'v3', ts: 3000, bytes: 30 }, { id: 'v2', ts: 2000, bytes: 20 }, { id: 'v1', ts: 1000, bytes: 10 },
  ];
  let listOverride = null;                     // 模拟滚动删除后的清单
  const api = {
    historyList: (args) => {
      log.push(['list', args]);
      const its = listOverride || items;
      return Promise.resolve({ ok: true, code: '', message: '', data: { rel: args.rel, items: its } });
    },
    historyRead: (args) => {
      log.push(['read', args.id]);
      if (state.readFailFor[args.id]) return Promise.resolve(state.readFailFor[args.id]);
      return Promise.resolve({ ok: true, code: '', message: '', data: { id: args.id, text: texts[args.id] } });
    },
    historyRestore: (args) => { log.push(['restore', args]); return Promise.resolve({ ok: true, data: {} }); },
    historySnapshot: (args) => { log.push(['snap', args]); return Promise.resolve({ ok: true, data: { id: 'vx' } }); },
    readFile: () => Promise.resolve({ ok: true, raw: curText }),
  };
  const sandbox = {
    console,
    document: { createElement: mkEl },
    activeLibId: 'lib1',
    currentRel: 'doc.md',
    dirty: false,
    isWritable: () => false,
    editorEl: { value: curText },
    openFile: () => { log.push(['openFile']); return Promise.resolve(); },
    toast: (msg, bad) => { log.push(['toast', msg, !!bad]); },
    openModal: (opt) => { log.push(['modal', opt]); return Promise.resolve(null); },
    window: { api },
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(lineDiffSrc + '\n' + (mutSrc || region) + '\n;globalThis.__hist = { openHistoryPanel };', ctx, { timeout: 5000 });
  return {
    log, state, texts, items,
    setList(v) { listOverride = v; },
    async open() { await sandbox.__hist.openHistoryPanel('doc.md'); await flushDeep(); },
    getPanel() {
      const m = log.find((x) => x[0] === 'modal');
      if (!m) return null;
      const wrap = m[1].body;
      return { wrap, list: wrap.children[1], head: wrap.children[2].children[0], diff: wrap.children[2].children[1] };
    },
  };
}
// 起点/终点钮：item.children[0]（top）里 textContent==='起点' 的 button
function baseBtnOf(item) {
  const top = item.children[0];
  return top.children.filter((c) => c.tagName === 'button' && c.textContent === '起点')[0];
}
const rowsOf = (p) => JSON.stringify(p.diff.children.map((c) => c.textContent));

async function main() {
  section('§1 静态接线');
  {
    ok(region.length > 3000, '渲染层 V3870 哨兵区段存在（vm 真跑的唯一来源）', 'len=' + region.length);
    ok(lineDiffSrc.includes('Uint16Array') && lineDiffSrc.includes('return out;'),
      '真源 lineDiff 抽取成功（vm 直用，不重写 LCS）', 'len=' + lineDiffSrc.length);
    ok(/const st = \{ items: \[\], selId: null, baseId: null, curText: '', curUnsaved: false, busy: false \};/.test(region),
      'st 含 baseId（起点状态随面板销毁，不落盘）');
    ok(region.includes('起点与终点是同一版本：请另选终点，或再点一次「起点」钮取消互比'),
      '★ 同版本守卫：起点=终点 → 不比（整屏 same 是假象），明示换终点/取消互比');
    ok(region.includes('版本互比：') && region.includes('回滚仍针对终点所选版本'),
      '互比头部文案：方向（起点 → 终点）+ 语义（−起点独有/+终点独有）+ 回滚仍作用终点');
    ok(region.includes('对比方向：当前 → ') && region.includes('（回滚目标）'),
      '默认口径逐字保留（v2.14 M3 原文案不退役）');
    ok(/ev\.stopPropagation\(\); toggleBase\(it\.id\);/.test(region),
      '★ 起点钮 stopPropagation：点钮不改终点（终点只走 item 本体点击）');
    ok(/if \(st\.baseId && !st\.items\.some\(\(x\) => x\.id === st\.baseId\)\) st\.baseId = null;/.test(region),
      '★ 起点版本被滚动删除 → baseId 回落 null（不残留悬空起点）');
    ok(/lineDiff\(baseText, verText\)/.test(region), '互比方向 = lineDiff(起点版, 终点版)（真源单一实现）');
    ok(!/require\s*\(|readdirSync|writeFileSync|readFileSync/.test(region),
      '区段零 IO 零 require（只读面板，一切取数走 window.api）');
    ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(region),
      '区段零字面色值（18 套主题全走令牌）');
    ok(css.includes('v3.87.0 历史面板：版本互比起点钮') && css.includes('.hist-item .hist-item-base')
      && css.includes('.hist-item .hist-item-base.is-on'),
      'styles.css 追加段存在（默认/hover/选中三态，选择器带 .hist-item 前缀压全局 button 权重）');
    const cssAdd = css.slice(css.indexOf('v3.87.0 历史面板'));
    ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(cssAdd) && cssAdd.includes('var(--accent)')
      && cssAdd.includes('var(--on-accent)') && cssAdd.includes('var(--line)') && cssAdd.includes('var(--text-dim)'),
      '追加段零裸色值，只用 --line/--accent/--on-accent/--text-dim 既有令牌');
    ok((pre.match(/history(List|Read|Restore|Snapshot): \(/g) || []).length === 4,
      'preload history 面恒 4（零新通道）');
    ok((histjs.match(/ipcMain\.handle\('history:/g) || []).length === 4,
      'history 模块通道恒 4（零新通道，通道在模块内 register，main.js 不直接挂）');
    ok(rd.includes('v3.87.0（需求池 #50 方案 1）') && css.includes('需求池 #50 方案 1'),
      '口径注释双处同源（renderer + styles，将来改一处先撞见这段话）');
  }

  section('§2 vm 真跑渲染层区段');
  {
    // ① 默认模式（v2.14 原口径）：selId 自动 = 最新 v3；diff = 当前内容 → v3
    const g1 = makeEnv();
    await g1.open();
    const p1 = g1.getPanel();
    ok(!!p1, '面板打开，骨架完整');
    ok(p1.list.children.length === 3, '列表渲染 3 版（history:list 倒序新→旧）');
    const top0 = p1.list.children[0].children[0];
    ok(top0.children.some((c) => c.textContent === '最新'), '第一项（最新）带「最新」badge');
    ok(baseBtnOf(p1.list.children[0]).attrs['aria-pressed'] === 'false', '起点钮初始未按下（aria-pressed=false）');
    ok(p1.head.textContent.includes('对比方向：当前 →'), '默认模式头部 = 「对比方向：当前 → …」（原口径）');
    ok(JSON.stringify(g1.log.filter((x) => x[0] === 'read').map((x) => x[1])) === JSON.stringify(['v3']),
      '默认模式只读一次（终点 v3，不读起点）');
    ok(rowsOf(p1) === JSON.stringify(['  a', '− b', '+ x', '  c', '+ end']),
      '默认模式行内容 = lineDiff(当前内容, v3)：− b / + x / + end', rowsOf(p1));

    // ② 互比模式：起点 = v1（最旧），终点 = 默认 v3 → lineDiff(v1, v3)
    const g2 = makeEnv();
    await g2.open();
    const p2 = g2.getPanel();
    const itemV1 = p2.list.children[2]; // 倒序第 3 条 = v1
    await click(baseBtnOf(itemV1));
    ok(baseBtnOf(p2.list.children[2]).attrs['aria-pressed'] === 'true',
      '点起点钮 → aria-pressed=true（可发现、可键盘操作）');
    ok(p2.head.textContent.includes('版本互比：'), '互比模式头部出现「版本互比：」', p2.head.textContent.slice(0, 44));
    ok(JSON.stringify(g2.log.filter((x) => x[0] === 'read').map((x) => x[1])) === JSON.stringify(['v3', 'v1', 'v3']),
      '互比读取顺序：先起点后终点（两次 historyRead，不读当前内容）');
    ok(rowsOf(p2) === JSON.stringify(['  a', '− b', '− z', '+ x', '+ c', '+ end']),
      '★ 互比方向 = lineDiff(起点版, 终点版)：− 起点独有 b、z / + 终点独有 x、c、end', rowsOf(p2));
    ok(p2.head.textContent.includes('回滚仍针对终点所选版本'), '互比模式下回滚语义明示（仍作用终点）');

    // ③ 事件冒泡：点起点钮不改终点（stopPropagation）；点 item 本体仍换终点 → 同版本守卫
    const g3 = makeEnv();
    await g3.open();
    const p3 = g3.getPanel();
    await click(baseBtnOf(p3.list.children[2]));
    ok(p3.head.textContent.includes('版本互比：') && p3.list.children.length === 3,
      '点起点钮未触发终点切换（stopPropagation 截断冒泡，终点仍默认 v3）');
    await click(p3.list.children[2]); // item 本体点击 = 选终点（也是起点那条）
    ok(p3.head.textContent.includes('起点与终点是同一版本'),
      '★ 点起点所在项本体 = 终点也选它 → 同版本守卫文案（不比，整屏 same 是假象）', p3.head.textContent.slice(0, 44));

    // ④ 再点一次起点钮 → 取消互比，回落默认口径
    const g4 = makeEnv();
    await g4.open();
    const p4 = g4.getPanel();
    const itemIdx = 2;
    await click(baseBtnOf(p4.list.children[itemIdx]));  // 设起点（renderList 重建 DOM）
    await click(baseBtnOf(p4.list.children[itemIdx]));  // 对新 DOM 再点取消
    ok(baseBtnOf(p4.list.children[itemIdx]).attrs['aria-pressed'] === 'false', '再点起点钮 → 取消（aria-pressed=false）');
    ok(p4.head.textContent.includes('对比方向：当前 →'), '取消互比 → 回落 v2.14 默认口径（原文案）');

    // ⑤ 起点版本被滚动删除 → 手动打快照触发 refreshList → baseId 回落 null
    const g5 = makeEnv();
    await g5.open();
    const p5 = g5.getPanel();
    await click(baseBtnOf(p5.list.children[2]));        // 起点 = v1
    ok(p5.head.textContent.includes('版本互比：'), '前置：互比已生效');
    g5.setList([{ id: 'v3', ts: 3000, bytes: 30 }, { id: 'v2', ts: 2000, bytes: 20 }]); // v1 被滚动删除
    const snapBtn5 = p5.wrap.children[0].children.filter((c) => c.tagName === 'button')[0];
    await click(snapBtn5);                              // 快照成功 → readCurrent + refreshList
    ok(p5.head.textContent.includes('对比方向：当前 →'),
      '★ 起点版本被滚动删除 → refreshList 回落默认口径（不残留悬空 baseId）');
    ok(baseBtnOf(p5.list.children[0]).attrs['aria-pressed'] === 'false', '回落 后起点钮全部复位');

    // ⑥ 起点读取失败 → 如实报错（不静默、不出空 diff）
    const g6 = makeEnv();
    await g6.open();
    const p6 = g6.getPanel();
    g6.state.readFailFor.v1 = { ok: false, code: 'E', message: '快照文件丢失' };
    await click(baseBtnOf(p6.list.children[2]));
    ok(p6.head.textContent.includes('读取起点版本失败：快照文件丢失'),
      '★ 起点读取失败 → 头部如实报错（不静默吞掉）', p6.head.textContent);

    // ⑦ 默认回归：手动打快照 → refreshList 重拉（v2.14 原链路未被互比改动破坏）
    const g7 = makeEnv();
    await g7.open();
    const p7 = g7.getPanel();
    const snapBtn7 = p7.wrap.children[0].children.filter((c) => c.tagName === 'button')[0];
    await click(snapBtn7);
    ok(g7.log.some((x) => x[0] === 'snap'), '手动打快照链路仍在（history:snapshot 真调）');
    ok(g7.log.filter((x) => x[0] === 'list').length === 2, '打快照后 refreshList 重拉（v2.14 原链路不破）');
  }

  section('§3 ★ hasTeeth（变异 → 必须 FAIL）');
  {
    const runScenario = async (mutSrc, fn) => {
      const g = makeEnv(mutSrc);
      await g.open();
      await fn(g);
      return g;
    };

    // T1 删同版本守卫 → 起点=终点时照比（head 不再是守卫文案）
    {
      const p1 = (await runScenario(region, async (g) => {
        await click(baseBtnOf(g.getPanel().list.children[0])); // 起点 = v3 = 默认终点
      })).getPanel();
      const p2 = (await runScenario(region
        .replace("    if (baseIt && baseIt.id === it.id) {", "    if (false && baseIt && baseIt.id === it.id) {")
        .replace('起点与终点是同一版本：请另选终点，或再点一次「起点」钮取消互比', '版本互比：'),
        async (g) => {
          await click(baseBtnOf(g.getPanel().list.children[0]));
        })).getPanel();
      hasTeeth('同版本守卫真跑（删守卫 → 起点=终点也照比）',
        p1.head.textContent.includes('起点与终点是同一版本'),
        p2.head.textContent.includes('起点与终点是同一版本'));
    }

    // T2 互比方向换序 → −/+ 反转
    {
      const r1 = rowsOf((await runScenario(region, async (g) => {
        await click(baseBtnOf(g.getPanel().list.children[2]));
      })).getPanel());
      const r2 = rowsOf((await runScenario(region.replace('lineDiff(baseText, verText)', 'lineDiff(verText, baseText)'),
        async (g) => {
          await click(baseBtnOf(g.getPanel().list.children[2]));
        })).getPanel());
      hasTeeth('互比方向真跑（lineDiff 换成 (终点, 起点) → 方向反转）',
        r1 === JSON.stringify(['  a', '− b', '− z', '+ x', '+ c', '+ end']),
        r2 === JSON.stringify(['  a', '− b', '− z', '+ x', '+ c', '+ end']));
    }

    // T3 删起点钮 stopPropagation → 冒泡到 item 本体把终点也换了（起点钮同步设 baseId，
    //   selectVersion 的 renderList 同步把 selId 换成 v1 → is-active 落点改变；head 因 async
    //   交错不可靠，用列表选中态判定）
    {
      const activeOnV1 = async (src) => {
        const g = await (async () => {
          const gg = makeEnv(src);
          await gg.open();
          await click(baseBtnOf(gg.getPanel().list.children[2]));
          return gg;
        })();
        return g.getPanel().list.children[2].className.includes('is-active');
      };
      hasTeeth('stopPropagation 真跑（删掉 → 点起点钮冒泡连终点一起换）',
        await activeOnV1(region) === false,
        await activeOnV1(region.replace('ev.stopPropagation(); toggleBase(it.id);', 'toggleBase(it.id);')) === false);
    }

    // T4 toggleBase 永不取消 → 再点起点钮回不到默认口径
    {
      const h1 = (await runScenario(region, async (g) => {
        const p = g.getPanel();
        await click(baseBtnOf(p.list.children[2]));
        await click(baseBtnOf(p.list.children[2]));
      })).getPanel().head.textContent;
      const h2 = (await runScenario(region.replace('st.baseId = (st.baseId === id) ? null : id;', 'st.baseId = id;'),
        async (g) => {
          const p = g.getPanel();
          await click(baseBtnOf(p.list.children[2]));
          await click(baseBtnOf(p.list.children[2]));
        })).getPanel().head.textContent;
      hasTeeth('取消互比真跑（toggleBase 恒设值 → 再点不取消）',
        h1.includes('对比方向：当前 →'), h2.includes('对比方向：当前 →'));
    }

    // T5 起点读取失败静默吞 → 头部不再报错（变异体删掉守卫分支后 rb.data 崩溃 → 崩溃也算 FAIL）
    {
      const safe = async (fn) => { try { return await fn(); } catch (_) { return null; } };
      const h1 = await safe(async () => (await runScenario(region, async (g) => {
        g.state.readFailFor.v1 = { ok: false, code: 'E', message: '快照文件丢失' };
        await click(baseBtnOf(g.getPanel().list.children[2]));
      })).getPanel().head.textContent) || '';
      const h2 = await safe(async () => (await runScenario(region.replace("    if (wantBase && (!rb || !rb.ok || !rb.data)) {", "    if (false) {"),
        async (g) => {
          g.state.readFailFor.v1 = { ok: false, code: 'E', message: '快照文件丢失' };
          await click(baseBtnOf(g.getPanel().list.children[2]));
        })).getPanel().head.textContent) || '';
      hasTeeth('起点读取失败真跑（删报错分支 → 静默吞掉甚至崩溃）',
        h1.includes('读取起点版本失败'), h2.includes('读取起点版本失败'));
    }
  }
}

main().catch((e) => {
  fail++;
  fails.push('主流程异常：' + ((e && e.message) || e));
  console.log('  \u2717 主流程异常：' + ((e && e.stack) || e));
}).then(() => {
  console.log('\n============================================');
  console.log('v3.87.0 历史面板版本互比门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 组）');
  if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
  process.exit(fail === 0 ? 0 : 1);
});
