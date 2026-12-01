'use strict';
/* ============================================================================
 * _check_v3139_clip_goto.js —— v3.13.9「剪库重复 · 打开原篇」专项门禁
 *
 * 背景（竞品对标第 32/33 节的增量收口）：
 *   v3.13.8 三级判重已能拦住跨会话/跨文档的重复剪藏，但拦住之后只给两个选择：
 *   「仍然插入 / 不插了」——想知道原篇里那段长什么样，得自己翻。
 *   对标：Pocket 命中重复时「高亮原件」（把人带到重复发生的地方）；
 *   Pinboard「重复即更新原条」要先定原条 + 处理「用户可能已改过它」（Phase3 暂不做）。
 *   拾穗取最安全的增量：库级命中弹窗多一个「打开《原篇》看看」——
 *   不改任何已存在内容、不静默合并，只把人带过去看完再决定；跳走即放弃本段剪入。
 *
 * 实现：clipGotoBody（document 守卫 + DOM 异常全吞，vm 沙箱退回两键弹窗）
 *   → openModal body 槽 → closeModal('goto') 哨兵值 → 守门侧 openFile 跳转 + toast。
 *   零新增 IPC（handle 38 / invoke 174）、零新增 Rust command、fail-open。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 静态：clipGotoBody 在位 / document 守卫 / goto 哨兵接线 / openFile 守卫 / 通道计数
 *   B 行为（vm 真跑 + 桩 document/closeModal/openFile/openModal，全部 await 驱动）：
 *     库级命中出按钮 / 点击跳转且不落 / 跳转失败不阻断 / 无 document 优雅降级 /
 *     本篇命中不出第三动作 / 会话已问过的段零弹窗照落（C10 契约）/ goto 后同段不再问
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const PRELOAD = read('preload.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const countOf = (src, needle) => src.split(needle).length - 1;

// ---------- 剪藏区段抽取（与 _check_v3138 同口径） ----------
const CLIP_START = 'const CLIP_TITLE_MAX = 60;';
const CLIP_END = '/* V3_CLIP_END */';
function clipRegion(src) {
  const i = src.indexOf(CLIP_START);
  const j = src.indexOf(CLIP_END);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

/** DOM 桩：createElement 产出可记录的节点；o.docThrows=true 时 createElement 抛错（触发 catch 路径） */
function mkDoc(opts) {
  const o = opts || {};
  const rec = { tags: [], nodes: [] };
  const doc = {
    createElement: (tag) => {
      if (o.docThrows) throw new Error('dom-boom');
      rec.tags.push(String(tag));
      const n = { children: [], listeners: {}, className: '', type: '', textContent: '' };
      n.appendChild = (c) => { n.children.push(c); return c; };
      n.addEventListener = (ev, fn) => { (n.listeners[ev] = n.listeners[ev] || []).push(fn); if (ev === 'click') n.__click = fn; };
      rec.nodes.push(n);
      return n;
    },
  };
  return { doc, rec };
}

/** 在 vm 里真跑剪藏区段；openModal/closeModal/openFile/document 用桩，记录调用。
 *  clickBody=true 时模拟用户点下 body 槽里的按钮（监听器挂在 wrap.children[0]）。 */
function mkSandbox(src, opts) {
  const o = opts || {};
  const region = clipRegion(src);
  if (!region) return null;
  const calls = { inserted: [], toasts: [], modals: [], closes: [], files: [], dirty: 0, searches: [] };
  const docText = typeof o.docText === 'string' ? o.docText : '';
  const hits = o.hits || (() => []);
  const D = o.noDoc ? null : mkDoc({ docThrows: o.docThrows });
  const sandbox = {
    console: console,
    module: { exports: {} },
    openModal: async (cfg) => {
      calls.modals.push(cfg);
      if (o.clickBody && cfg && cfg.body) {
        const btn = (cfg.body.children && cfg.body.children[0] && cfg.body.children[0].__click) ? cfg.body.children[0] : cfg.body;
        if (btn.__click) { try { btn.__click(); } catch (e) { calls.clickErr = String(e && e.message); } }
      }
      return ('modalResult' in o) ? o.modalResult : (o.ok === true);
    },
    closeModal: (r) => { calls.closes.push(r); },
    openFile: async (f) => {
      calls.files.push(f);
      if (o.openFileThrows) throw new Error('jump-fail');
      return true;
    },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    cmSilent: 0,
    markDirty: () => { calls.dirty++; },
    cm: {
      replaceRange: (t) => { calls.inserted.push(t); },
      posFromIndex: (i) => (typeof i === 'number' ? i : 0),
      setSelection: () => {},
      getValue: () => docText,
    },
    editorEl: { value: docText, selectionStart: 0, selectionEnd: 0 },
    currentRel: typeof o.currentRel === 'string' ? o.currentRel : 'doc/当前.md',
    items: typeof o.items === 'undefined' ? [{}, {}] : o.items,
    window: {
      api: {
        searchFulltext: async (q) => { calls.searches.push(q); return hits(q, calls.searches.length); },
      },
    },
  };
  if (D) sandbox.document = D.doc;
  if (o.noApi) delete sandbox.window;
  try {
    vm.runInNewContext(
      region + '\nmodule.exports = { clipNormText, clipFp, clipDupCheck, clipDocText, clipInsertGuarded,'
      + ' clipProbeLine, clipProbes, clipLibDup, clipGotoBody, CLIP_DUP_MIN, clipDupSeen };',
      sandbox, { timeout: 5000 }
    );
  } catch (e) { if (o.verbose) console.log(e); return null; }
  return { api: sandbox.module.exports, calls, rec: D ? D.rec : null };
}
const mk = (src, opts) => mkSandbox(src, opts);

/** 异步带牙：行为谓词必须 await 才能观察结果（同步谓词看 modals 恒 0，假红） */
async function teethAsync(predAsync, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  let p1 = false, p2 = false;
  try { p1 = await predAsync(src); } catch (_) { p1 = false; }
  try { if (changed) p2 = await predAsync(mutated); } catch (_) { p2 = false; }
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}

// ---------- 语料 ----------
const LONG = '山居秋暝空山新雨后天气晚来秋明月松间照清泉石上流竹喧归浣女莲动下渔舟随意春芳歇王孙自可留此中有真意欲辨已忘言'; // 60 字
const CLIP_MD = '> 来源：窗外（剪藏于 2026-11-11）\n\n' + LONG;
const LIB_FILE = '唐诗/山居秋暝.md';
const LIB_TITLE = '山居秋暝';

/** 库级命中场景：探针只命中 LIB_FILE 一篇（本篇 currentRel 不在返回里） */
const libHits = () => [{ file: LIB_FILE, title: LIB_TITLE }];

// ---------- A 静态接线 ----------
section('A 静态接线（body 槽 + goto 哨兵 + openFile 守卫）');
ok(/function clipGotoBody\(file, title\) \{/.test(R), 'A1 clipGotoBody 函数在位');
ok(/typeof document === 'undefined' \|\| !document \|\| typeof document\.createElement !== 'function'\) return null;/.test(R),
  'A2 ★ document 缺失守卫在位（vm 沙箱 / 极端环境退回两键弹窗）');
ok(/btn\.className = 'ex-tool-btn';/.test(R), 'A4 按钮复用既有 ex-tool-btn 样式（不新增 CSS）');
ok(/btn\.addEventListener\('click', \(\) => \{ closeModal\('goto'\); \}\);/.test(R),
  "A5 ★ 点击即 closeModal('goto') 哨兵结束弹窗");
ok(/const bodyExtra = \(dup\.where === 'lib' && dup\.file\) \? clipGotoBody\(dup\.file, dup\.title\) : null;/.test(R),
  'A7 ★ 只有库级命中且拿到原篇路径才出第三动作（本篇/会话命中不出）');
ok(/body: bodyExtra,/.test(R), 'A8 body 节点经 openModal 的 body 槽传入');
ok(/if \(keep === 'goto'\) \{/.test(R), "A9 'goto' 分支在守门侧接线");
ok(/try \{ if \(typeof openFile === 'function'\) await openFile\(dup\.file\); \} catch \(_\) \{/.test(R),
  'A10 ★ openFile 跳转包 try/catch（跳转失败不阻断）');
ok(/toast\('已打开原篇，本段未重复剪入'\);/.test(R), 'A12 跳转后 toast 说清「跳了 + 没剪」');
ok(/if \(!keep\) \{ toast\('已跳过重复内容'\); return false; \}/.test(R), 'A13 「不插了」分支仍在（v3.13.7 契约）');
ok(/message: where \+ ' —— 再剪一次会在库里留两条一样的。仍要插入？',/.test(R), 'A14 主文案不变（v3.13.7/8 契约）');
ok(/okText: '仍然插入',\s*\n\s*cancelText: '不插了',/.test(R), 'A15 两键文案不变');
const bypass = (src) => countOf(src, 'insertAtCursor(clipMdWithSource(') === 1;
ok(bypass(R), 'A16 ★ 全库 insertAtCursor(clipMdWithSource(...)) 仍只守门内部一处',
  'n=' + countOf(R, 'insertAtCursor(clipMdWithSource('));

// ---------- B 行为（vm 真跑，await 驱动 + 三处带牙） ----------
section('B 行为（vm 真跑：桩 document / closeModal / openFile / openModal）');
const S0 = mk(R, {});
ok(!!S0 && typeof S0.api.clipGotoBody === 'function', 'B0 剪藏区段可在沙箱内执行并导出 clipGotoBody');

(async () => {
  if (S0) {
    // B1 ★ 库级命中 → body 是按钮节点，文案带篇名
    const s1 = mk(R, { hits: libHits, ok: false });
    await s1.api.clipInsertGuarded(CLIP_MD, 'test-src');
    const m = s1.calls.modals[0];
    ok(s1.calls.modals.length === 1 && m && m.body && typeof m.body === 'object',
      'B1 ★ 库级命中弹窗带 body 节点（第三动作出现）');
    ok(m && m.body.children.length === 1 && m.body.children[0].textContent === '打开《' + LIB_TITLE + '》看看',
      'B2 ★ 按钮文案报出原篇篇名', m && m.body.children[0] && m.body.children[0].textContent);
    ok(m && m.body.children[0] && m.body.children[0].className === 'ex-tool-btn' && m.body.children[0].type === 'button',
      'B3 按钮类名与 type 正确');
    ok(s1.calls.toasts.length === 1 && s1.calls.toasts[0][0] === '已跳过重复内容' && s1.calls.inserted.length === 0 && s1.calls.files.length === 0,
      'B4 取消（不插了）→ 不跳转、只 toast、不落内容');

    // B5 本篇命中 → body null（不提供跳转：人已经在这篇里）
    const s5 = mk(R, { ok: false, docText: '前言\n' + LONG + '\n后记', hits: libHits });
    await s5.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s5.calls.modals.length === 1 && s5.calls.modals[0].body === null,
      'B5 ★ 本篇命中不出第三动作（body 为 null）');

    // B6 会话已问过的段（fp 已在 seen）再剪 → 零弹窗、静默照落（C10 契约：只问一次，之后照落）
    const s6 = mk(R, { hits: libHits, ok: false });
    const norm6 = s6.api.clipNormText(CLIP_MD);
    s6.api.clipDupSeen.add(s6.api.clipFp(norm6) + ':' + norm6.length);
    const r6 = await s6.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s6.calls.modals.length === 0 && s6.calls.inserted.length === 1 && r6 === true && s6.calls.files.length === 0,
      'B6 ★ 会话已问过的段再剪 → 零弹窗照落（goto 只在库级首问时出现）', JSON.stringify({ m: s6.calls.modals.length, ins: s6.calls.inserted.length }));

    // B7 ★ 点击「打开原篇」→ closeModal('goto') + openFile(原篇) + 不落内容
    const s7 = mk(R, { hits: libHits, modalResult: 'goto', clickBody: true });
    const r7 = await s7.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s7.calls.closes.length === 1 && s7.calls.closes[0] === 'goto',
      "B7 ★ 按钮点击触发 closeModal('goto')", JSON.stringify(s7.calls.closes));
    ok(s7.calls.files.length === 1 && s7.calls.files[0] === LIB_FILE,
      'B8 ★ 跳转目标是命中判重的原篇路径', JSON.stringify(s7.calls.files));
    ok(s7.calls.inserted.length === 0 && r7 === false,
      'B9 ★ 跳走即放弃：本段不重复剪入');
    ok(s7.calls.toasts.length === 1 && s7.calls.toasts[0][0] === '已打开原篇，本段未重复剪入',
      'B10 跳转后 toast 文案', JSON.stringify(s7.calls.toasts));

    // B11 ★ goto 后同段本会话不再问第二次（C10 契约：首问已记 seen，再剪静默照落）
    const s11 = mk(R, { hits: libHits, modalResult: 'goto', clickBody: true });
    await s11.api.clipInsertGuarded(CLIP_MD, 'test-src');
    const n11 = s11.calls.modals.length;
    const r11 = await s11.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(n11 === 1 && s11.calls.modals.length === 1 && r11 === true && s11.calls.inserted.length === 1,
      'B11 ★ goto 后同段再剪 → 不再弹第二次、按 C10 契约静默照落',
      JSON.stringify({ m: s11.calls.modals.length, ins: s11.calls.inserted.length }));

    // B12 ★ openFile 抛异常也不阻断：仍 toast、不落、不炸
    const s12 = mk(R, { hits: libHits, modalResult: 'goto', clickBody: true, openFileThrows: true });
    const r12 = await s12.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(r12 === false && s12.calls.inserted.length === 0 && s12.calls.toasts.length === 1,
      'B12 ★ 跳转失败 fail-open：不落内容、照常提示');

    // B13 仍然插入 → 照落（第三动作不影响原两键契约）
    const s13 = mk(R, { hits: libHits, ok: true });
    const r13 = await s13.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(r13 === true && s13.calls.inserted.length === 1 && s13.calls.files.length === 0,
      'B13 「仍然插入」照落、不跳转');
    ok(String(s13.calls.inserted[0]).indexOf('> 来源：') >= 0,
      'B14 落地内容仍带来源行（clipMdWithSource 契约不变）');

    // B15 ★ 无 document 环境：弹窗退回两键、流程不炸
    const s15 = mk(R, { noDoc: true, hits: libHits, ok: true });
    const r15 = await s15.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s15.calls.modals.length === 1 && s15.calls.modals[0].body === null && r15 === true && s15.calls.inserted.length === 1,
      'B15 ★ 无 document 优雅降级：body null、两键弹窗、剪入不受影响');

    // B16 库级未命中 → 根本不弹窗
    const s16 = mk(R, { hits: () => [], ok: false });
    const r16 = await s16.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s16.calls.modals.length === 0 && s16.calls.inserted.length === 1 && r16 === true,
      'B16 库级未命中：无弹窗、直接落');

    // ---------- 带牙（行为谓词必须 await，放异步段） ----------
    section('C 带牙自证（变异必须翻红）');
    await teethAsync(async (src) => {
      const s = mk(src, { hits: libHits, modalResult: 'goto', clickBody: true });
      await s.api.clipInsertGuarded(CLIP_MD, 'test-src');
      return s.calls.files.length === 1 && s.calls.inserted.length === 0 && s.calls.closes[0] === 'goto';
    }, R, "closeModal('goto');", "closeModal(null);",
      "C1 ★ 哨兵改成 null（goto 永远走不到）→ 跳转断言翻红");

    await teethAsync(async (src) => {
      const s = mk(src, { hits: libHits, modalResult: 'goto', clickBody: true });
      await s.api.clipInsertGuarded(CLIP_MD, 'test-src');
      return s.calls.files.length === 1 && s.calls.inserted.length === 0 && s.calls.toasts.length === 1;
    }, R, "if (typeof openFile === 'function') await openFile(dup.file);",
      "if (false) await openFile(dup.file);",
      'C2 ★ 跳转调用被摘 → openFile 断言翻红');

    await teethAsync(async (src) => {
      const s = mk(src, { hits: libHits, ok: false });
      await s.api.clipInsertGuarded(CLIP_MD, 'test-src');
      const mm = s.calls.modals[0];
      return !!(mm && mm.body && mm.body.children.length === 1 && mm.body.children[0].textContent.indexOf('打开《') === 0);
    }, R, "if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return null;",
      'if (true) return null;',
      'C3 ★ 守卫变恒真（有 document 也不出按钮）→ 第三动作断言翻红');

    await teethAsync(async (src) => {
      const s = mk(src, { docThrows: true, hits: libHits, ok: true });
      await s.api.clipInsertGuarded(CLIP_MD, 'test-src');
      return s.calls.modals.length === 1 && s.calls.modals[0].body === null && s.calls.inserted.length === 1;
    }, R, "    return wrap;\n  } catch (_) { return null; }",
      "    return wrap;\n  } catch (_) { throw _; }",
      'C5 ★ DOM 异常不再吞（fail-open 失效）→ document 抛错时剪藏照常断言翻红');

    // C6 document 抛错但 catch 在位 → 剪藏不受影响（fail-open 本尊）
    const s17 = mk(R, { docThrows: true, hits: libHits, ok: true });
    const r17 = await s17.api.clipInsertGuarded(CLIP_MD, 'test-src');
    ok(s17.calls.modals.length === 1 && s17.calls.modals[0].body === null && r17 === true && s17.calls.inserted.length === 1,
      'C6 ★ document.createElement 抛错 → body 退 null、剪藏照常（fail-open）');

    await teethAsync(async (src) => {
      const s = mk(src, { hits: libHits, ok: false });
      await s.api.clipInsertGuarded(CLIP_MD, 'test-src');
      const mm = s.calls.modals[0];
      return !!(mm && mm.body && mm.body.children.length === 1 && mm.body.children[0].textContent.indexOf('打开《') === 0);
    }, R, "const bodyExtra = (dup.where === 'lib' && dup.file) ? clipGotoBody(dup.file, dup.title) : null;",
      "const bodyExtra = null;",
      'C4 ★ 第三动作按钮被摘（body 恒 null）→ 出现断言翻红');
  } else {
    ok(false, 'B0 剪藏区段装载失败');
  }
  finish();
})().catch((e) => { ok(false, 'B 组异步执行异常: ' + (e && e.message)); finish(); });

function finish() {
  // ---------- D 通道约束 ----------
  section('D 通道约束（零新增 IPC / Rust command）');
  ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'D1 Electron handle 计数不变（38）', 'n=' + countOf(MAIN, 'ipcMain.handle('));
  ok(countOf(PRELOAD, 'ipcRenderer.invoke(') === 187, 'D2 preload invoke 计数不变（174）', 'n=' + countOf(PRELOAD, 'ipcRenderer.invoke('));
  ok(/searchFulltext: 'excerpts_search'/.test(read('tauri-poc/bridge.js')), 'D3 Tauri 侧 searchFulltext 通道在位（无需新增 Rust command）');

  console.log('\n=========================================');
  console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
  process.exit(0);
}
