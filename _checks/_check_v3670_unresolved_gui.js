/* ============================================================================
 * _check_v3670_unresolved_gui.js —— v3.67.0 专项门禁：断链清单 GUI 入口（需求池 #21 遗留②）
 *
 * 背景：v3.63.0 断链清单只给了 agent 出口（MCP unresolved_links / CLI glean unresolved），GUI 侧
 *   一直是黑洞——用户看不见自己库里断了哪些双链。v3.67.0 补上用户出口：模块内新增
 *   `links:unresolved` 通道（main.js 的 38 计数不变）+ 命令面板「断链清单」弹层 + 行点击跳到出处行。
 *
 * 口径（本门禁钉住）：
 *   · 三出口同源：GUI 通道 / MCP / CLI 都调 computeUnresolved，**不许第二套判定**（通道里自写扫描
 *     或另造输出即视为分裂，T1 牙咬）。
 *   · 只读：零写盘（fixture 全树 md5 前后一致）。
 *   · 未选库 / 库被删 → 回空清单，不抛（渲染层据此走空态 toast）。
 *   · GUI 侧零本地重算：渲染层段内不得出现 fs / readdir / 链接正则（只允许 window.api 取数）。
 *   · 上限：清单只列前 50 条，余量与 200 截断如实说明。
 *   · 行点击顺序：closeModal → relJumpTo → jumpToLine（预览档由 jumpToLine 自己切源码档）。
 *
 * 覆盖：
 *   §1 单一真源与接线（通道/守卫/三通道清单同源/preload 名/命令面板项/渲染层段口径）
 *   §2 ★ 真跑通道（fake ipcMain）：与 computeUnresolved 直调逐字段一致 · 未选库不抛 · 零写盘
 *   §3 ★ vm 真跑渲染层段：零断链空态 / 3 条全列 / 120 条只列 50 + 余量说明 / 截断说明 / 行点击顺序
 *   §4 ★ hasTeeth 4 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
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
let libPathClean = ''; // §2 fixture（收尾清理用；main 之外的 then 里读）
let teeth = 0;
async function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = await pred(pristine); } catch (_) { a = false; }
  try { b = await pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mod = readSrc('links/index.js');
const pre = readSrc('preload.js');
const rd = readSrc('renderer.js');

// 渲染层段（哨兵围起来的唯一实现；vm 真跑与静态断言共用）
const GUI_BEGIN = '/* V3670_UNRESOLVED_GUI_BEGIN */';
const GUI_END = '/* V3670_UNRESOLVED_GUI_END */';
const guiSrc = (() => {
  const i = rd.indexOf(GUI_BEGIN);
  const j = rd.indexOf(GUI_END);
  return (i >= 0 && j > i) ? rd.slice(i + GUI_BEGIN.length, j) : '';
})();

// ---------- fixture ----------
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3670-'));
  fs.writeFileSync(path.join(tmp, 'a.md'), [
    '# A',
    '',
    '正文里的 [[b]] 是通的。',
    '断的 [[没有这篇]] 在这里。',
    '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '# B\n', 'utf8');
  return tmp;
}
function md5Tree(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    out[name] = st.isDirectory() ? '(dir)' : crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex');
  }
  return out;
}
// 极简 DOM stub（只覆盖 buildUnresolvedBody 用到的 API）
function domStub() {
  const mk = (tag) => ({
    tagName: tag, children: [], style: { cssText: '' }, listeners: {}, textContent: '', title: '', type: '',
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    fire(t) { return Promise.all((this.listeners[t] || []).map((fn) => fn())); },
  });
  return { createElement: mk };
}
// 在 vm 里跑渲染层段；state.res 供假接口回值，state.throw 模拟接口故障
function runGui(region) {
  const log = [];
  const state = { res: null, throw: false };
  const sandbox = {
    console,
    document: domStub(),
    activeLibId: 'lib1',
    window: {
      api: {
        unresolvedLinks: (args) => {
          log.push(['api', args]);
          if (state.throw) throw new Error('boom');
          return state.res;
        },
      },
    },
    toast: (msg, bad) => { log.push(['toast', msg, !!bad]); },
    openModal: (opt) => { log.push(['modal', opt]); return Promise.resolve(null); },
    closeModal: (r) => { log.push(['close', r]); },
    relJumpTo: (rel, line) => { log.push(['relJump', rel, line]); return Promise.resolve(); },
    jumpToLine: (line) => { log.push(['jump', line]); },
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(region + '\n;globalThis.__gui = { buildUnresolvedBody, openUnresolvedLinks };', ctx, { timeout: 5000 });
  return { api: sandbox.__gui, log, state };
}
const mkItems = (n) => {
  const out = [];
  for (let i = 1; i <= n; i++) out.push({ from: 'dir/a' + i + '.md', fromName: 'a' + i, target: '缺' + i, line: i });
  return out;
};

async function main() {
  section('§1 单一真源与接线');
  {
    ok(guiSrc.length > 300, '渲染层 V3670 哨兵区段存在（vm 真跑的唯一来源）', 'len=' + guiSrc.length);
    ok(/ipcMain\.handle\('links:unresolved', \(_e, args\) => \{/.test(mod), 'links:unresolved 通道已挂（模块内 register）');
    ok(/if \(!lib \|\| !lib\.path\) return \{ count: 0, items: \[\], truncated: false \};/.test(mod),
      '★ 未选库 / 库被删 → 空清单早退（不抛，渲染层走空态）');
    ok(/return computeUnresolved\(lib\.path, lib\.id\);/.test(mod),
      '★ 通道转发 computeUnresolved（与 MCP/CLI 同一份判定，不另写一套）');
    const chBody = (/ipcMain\.handle\('links:unresolved'[\s\S]*?\n  \}\);/.exec(mod) || [''])[0];
    ok(chBody.length > 0 && !/LINK_TARGET_RE|readdirSync|eachLinkMatch/.test(chBody),
      '通道体内零扫描逻辑（分裂成第二套判定会被这句咬住）');
    ok(/diag\('links 模块已挂载（3 通道：links:backlinks \/ links:graph \/ links:unresolved）'\)/.test(mod)
      && /return \{ channels: \['links:backlinks', 'links:graph', 'links:unresolved'\] \};/.test(mod),
      'diag 串与 channels 清单同源（都是 3 通道，扩容不是退役）');
    ok(/unresolvedLinks: \(args\) => ipcRenderer\.invoke\('links:unresolved', args\)/.test(pre),
      'preload 以 unresolvedLinks 暴露（通道名与主进程逐字一致）');
    ok(/\{ id: 'unresolved-links', group: '视图', label: '断链清单 · 全库失效双链'/.test(rd)
      && /run: \(\) => openUnresolvedLinks\(\)/.test(rd),
      '命令面板「断链清单」项存在且 run 转调 openUnresolvedLinks（不复制逻辑）');
    ok(/window\.api\.unresolvedLinks\(\{ libraryId: activeLibId \}\)/.test(guiSrc),
      '★ 渲染层取数只走 window.api（lib id 显式传，跟随活动库切库）');
    ok(/if \(!res\.count\) \{ toast\('全库没有断链'\); return; \}/.test(guiSrc),
      '零断链 → toast 一句，不弹空壳');
    ok(/cancelText: '关闭'/.test(guiSrc) && /hideOk: true/.test(guiSrc),
      '弹层语义：只留「关闭」（清单是只读视图，不该有「确定」诱导动作）');
    ok(/const UNRESOLVED_SHOW_MAX = 50;/.test(guiSrc), '清单一次最多列 50 条（与改名体检同口径）');
    const iRel = guiSrc.indexOf('await relJumpTo(it.from, it.line)');
    const iJump = guiSrc.indexOf('jumpToLine(it.line)', iRel >= 0 ? iRel : 0);
    ok(iRel >= 0 && iJump > iRel,
      '★ 行点击：先 relJumpTo 打开并落行（复用关系图点边那套），再 jumpToLine 兜预览档换档');
    const iClose = guiSrc.indexOf('closeModal(null)');
    ok(iClose >= 0 && iClose < iRel, '点行先关弹层再打开文档（弹层残留会盖住正文）');
    ok(!/require\s*\(|readdirSync|LINK_TARGET_RE|resolveLinkTarget/.test(guiSrc),
      '渲染层段零 IO 零正则（一切判定在主进程，GUI 只展示）');
    ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(guiSrc),
      '段内零字面色值（只准用 --line / --panel / --text / --text-dim 令牌）');
    ok(/v3\.67\.0（需求池 #21 遗留②）/.test(mod) && /v3\.67\.0（需求池 #21 遗留②）/.test(pre)
      && /v3\.67\.0（需求池 #21 遗留②）/.test(rd),
      '三处口径注释同源（将来改一处先撞见这段话）');
  }

  section('§2 真跑通道（fake ipcMain，与 computeUnresolved 逐字段一致）');
  let libPath = '';
  try { libPath = makeLib(); libPathClean = libPath; } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
  if (libPath) {
    const before = md5Tree(libPath);
    const links = require(path.join(__dirname, '..', 'links/index.js'));
    const handles = {};
    let diagMsg = '';
    links.register({ handle: (ch, fn) => { handles[ch] = fn; } }, {
      findLib: (id) => (id ? { id, path: libPath } : null),
      activeLib: () => ({ id: 'v3670', path: libPath }),
      diag: (m) => { diagMsg = m; },
    });
    ok(!!handles['links:unresolved'], 'fake ipcMain 真挂到 links:unresolved');
    ok(/3 通道/.test(diagMsg), 'diag 实跑串带「3 通道」', diagMsg);
    const viaIpc = handles['links:unresolved'](null, { libraryId: 'v3670' });
    const direct = links.computeUnresolved(libPath, 'v3670');
    ok(JSON.stringify(viaIpc) === JSON.stringify(direct),
      '★ 通道输出与 computeUnresolved 直调逐字段一致（三出口同源的硬证据）', 'count=' + viaIpc.count);
    ok(viaIpc.count === 1 && viaIpc.items[0].from === 'a.md' && viaIpc.items[0].line === 4
      && viaIpc.items[0].target === '没有这篇', 'fixture 断链恰 1 处（行号 4 / 目标原文）',
      JSON.stringify(viaIpc.items.map((x) => x.from + ':' + x.line + ':' + x.target)));
    // 未选库 / 库被删 → 空清单不抛
    let emptyRes = null, threw = '';
    try {
      const h2 = {};
      links.register({ handle: (ch, fn) => { h2[ch] = fn; } }, { findLib: () => null, activeLib: () => null, diag: () => {} });
      emptyRes = h2['links:unresolved'](null, {});
    } catch (e) { threw = (e && e.message) || 'err'; }
    ok(!threw && emptyRes && emptyRes.count === 0 && Array.isArray(emptyRes.items),
      '未选库 → { count: 0, items: [] } 且不抛（渲染层据此走空态）', threw || JSON.stringify(emptyRes));
    const after = md5Tree(libPath);
    ok(JSON.stringify(before) === JSON.stringify(after), '★ 零写盘：fixture 全树 md5 前后逐位一致');
  }

  section('§3 vm 真跑渲染层段（空态 / 全列 / 50 上限 / 截断 / 行点击 / 故障）');
  {
    // ① 零断链
    const g1 = runGui(guiSrc);
    g1.state.res = { count: 0, items: [], truncated: false };
    await g1.api.openUnresolvedLinks();
    ok(!g1.log.some((x) => x[0] === 'modal'), '空态：count=0 不弹弹层');
    ok(g1.log.some((x) => x[0] === 'toast' && /全库没有断链/.test(x[1])), '空态：toast「全库没有断链」');
    ok(g1.log.some((x) => x[0] === 'api' && x[1] && x[1].libraryId === 'lib1'), '取数带 libraryId（跟随活动库）');

    // ② 3 条全列 + 行点击顺序
    const g2 = runGui(guiSrc);
    g2.state.res = { count: 3, items: mkItems(3), truncated: false };
    await g2.api.openUnresolvedLinks();
    const modal2 = g2.log.find((x) => x[0] === 'modal');
    ok(!!modal2, '3 条：弹层被打开');
    if (modal2) {
      ok(/全库共 3 处/.test(modal2[1].message), '弹层文案带总数', modal2[1].message);
      const listEl = modal2[1].body.children[0];
      ok(listEl.children.length === 3, '清单渲染 3 行', 'rows=' + listEl.children.length);
      const r0 = listEl.children[0];
      ok(/a1 · 第 1 行/.test(r0.children[0].textContent) && r0.children[1].textContent === '[[缺1]]',
        '行文案 = 出处 · 行号 + [[目标]]', r0.children[0].textContent + r0.children[1].textContent);
      ok(r0.tagName === 'button' && /cursor:pointer/.test(r0.style.cssText),
        '行是 button（可聚焦、键盘可达）且鼠标手型');
      await listEl.children[1].fire('click');
      const seq = g2.log.filter((x) => ['close', 'relJump', 'jump'].indexOf(x[0]) >= 0).map((x) => x[0]);
      ok(JSON.stringify(seq) === JSON.stringify(['close', 'relJump', 'jump']),
        '★ 行点击顺序：closeModal → relJumpTo → jumpToLine', JSON.stringify(seq));
      const rj = g2.log.find((x) => x[0] === 'relJump');
      ok(!!rj && rj[1] === 'dir/a2.md' && rj[2] === 2, '跳到被点那条的出处文件与行号',
        rj ? rj[1] + ':' + rj[2] : 'missing');
    }

    // ③ 120 条 → 只列 50 + 余量说明
    const g3 = runGui(guiSrc);
    g3.state.res = { count: 120, items: mkItems(120), truncated: false };
    await g3.api.openUnresolvedLinks();
    const modal3 = g3.log.find((x) => x[0] === 'modal');
    const list3 = modal3 && modal3[1].body.children[0];
    const rows3 = list3 ? list3.children.filter((c) => c.tagName === 'button').length : -1;
    ok(rows3 === 50, '★ 120 条只渲染 50 行（防弹层卡死）', 'rows=' + rows3);
    const more3 = list3 && list3.children.find((c) => /还有 70 处未列出/.test(c.textContent || ''));
    ok(!!more3, '余量如实说明（还有 70 处未列出），不假装全列', more3 ? more3.textContent : 'missing');

    // ④ 200 截断 → 截断说明
    const g4 = runGui(guiSrc);
    g4.state.res = { count: 200, items: mkItems(200), truncated: true };
    await g4.api.openUnresolvedLinks();
    const modal4 = g4.log.find((x) => x[0] === 'modal');
    const list4 = modal4 && modal4[1].body.children[0];
    const cap4 = list4 && list4.children.find((c) => /扫描已截断/.test(c.textContent || ''));
    ok(!!cap4, 'truncated=true → 截断说明出现（先修前面这些再开一次）', cap4 ? cap4.textContent : 'missing');

    // ⑤ 接口故障 → 报错 toast，不弹空壳
    const g5 = runGui(guiSrc);
    g5.state.throw = true;
    await g5.api.openUnresolvedLinks();
    ok(!g5.log.some((x) => x[0] === 'modal') && g5.log.some((x) => x[0] === 'toast' && /读取失败/.test(x[1])),
      '接口故障 → 如实报错 toast（不静默、不弹空壳）');
  }

  section('§4 ★ hasTeeth（变异 → 必须 FAIL）');
  {
    // 变异体统一走「唯一临时文件名 + 删 require 缓存」，防假牙（v3590 教训）
    const loadMut = (src, tag) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3670mut-'));
      const f = path.join(dir, 'links-mut-' + tag + '.js');
      fs.writeFileSync(f, src, 'utf8');
      try { delete require.cache[f]; return require(f); } finally { /* 进程即退，不清理 */ }
    };
    const chanParity = (src, tag) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3670p-'));
      try {
        fs.writeFileSync(path.join(d, 'x.md'), '断 [[不存在]]\n', 'utf8');
        const L = loadMut(src, tag);
        const h = {};
        L.register({ handle: (ch, fn) => { h[ch] = fn; } },
          { findLib: (id) => ({ id: id || 'p', path: d }), activeLib: () => ({ id: 'p', path: d }), diag: () => {} });
        const viaIpc = h['links:unresolved'](null, { libraryId: 'p' });
        const direct = L.computeUnresolved(d, 'p');
        return JSON.stringify(viaIpc) === JSON.stringify(direct) && viaIpc.count === 1;
      } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
    };

    // T1 通道里另写一套输出 → 与直调不一致
    await hasTeeth('通道转发真跑（换成第二套实现 → 与 computeUnresolved 输出不一致）',
      (src) => chanParity(src, 't1'),
      mod,
      mod.replace('return computeUnresolved(lib.path, lib.id);',
        'return { count: 0, items: [], truncated: false }; // 变异：另写一套'));

    // T2 未选库守卫被删 → 空 ctx 下 lib.path 抛
    await hasTeeth('未选库守卫真跑（删守卫 → 空 ctx 抛异常）',
      (src) => {
        const L = loadMut(src, 't2');
        const h = {};
        L.register({ handle: (ch, fn) => { h[ch] = fn; } }, { findLib: () => null, activeLib: () => null, diag: () => {} });
        try {
          const r = h['links:unresolved'](null, {});
          return r && r.count === 0 && Array.isArray(r.items);
        } catch (_) { return false; }
      },
      mod,
      mod.replace('if (!lib || !lib.path) return { count: 0, items: [], truncated: false };',
        'if (false) return {}; // 变异：删守卫'));

    // T3 行点击不关弹层 → 顺序断言失败
    await hasTeeth('行点击顺序真跑（去掉 closeModal → 弹层残留盖住正文）',
      async (src) => {
        const g = runGui(src);
        g.state.res = { count: 2, items: mkItems(2), truncated: false };
        await g.api.openUnresolvedLinks();
        const m = g.log.find((x) => x[0] === 'modal');
        const listEl = m && m[1].body.children[0];
        if (listEl && listEl.children[0]) await listEl.children[0].fire('click');
        const seq = g.log.filter((x) => ['close', 'relJump', 'jump'].indexOf(x[0]) >= 0).map((x) => x[0]);
        return JSON.stringify(seq) === JSON.stringify(['close', 'relJump', 'jump']);
      },
      guiSrc,
      guiSrc.replace('      closeModal(null);\n      await relJumpTo', '      await relJumpTo'));

    // T4 空态删掉 → count=0 也弹空壳弹层
    await hasTeeth('空态真跑（删 count 早退 → 零断链也弹空壳）',
      async (src) => {
        const g = runGui(src);
        g.state.res = { count: 0, items: [], truncated: false };
        await g.api.openUnresolvedLinks();
        return !g.log.some((x) => x[0] === 'modal') && g.log.some((x) => x[0] === 'toast');
      },
      guiSrc,
      guiSrc.replace("  if (!res.count) { toast('全库没有断链'); return; }", '  // 变异：删空态早退'));
  }
}

main().catch((e) => {
  fail++;
  fails.push('主流程异常：' + ((e && e.message) || e));
  console.log('  \u2717 主流程异常：' + ((e && e.stack) || e));
}).then(() => {
  if (libPathClean) { try { fs.rmSync(libPathClean, { recursive: true, force: true }); } catch (_) {} }
  console.log('\n============================================');
  console.log('v3.67.0 断链清单 GUI 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 组）');
  if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
  process.exit(fail === 0 ? 0 : 1);
});
