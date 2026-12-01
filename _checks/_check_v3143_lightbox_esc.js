'use strict';
/* ============================================================================
 * _check_v3143_lightbox_esc.js —— v3.14.3「灯箱 Esc 真机修复」专项门禁
 *
 * 背景（真机探针 _probe_v3143_real.mjs 逮到，vm 门禁一直是假绿）：
 *   v3.14.2 的 Esc 只挂在灯箱 box 自己身上，而开灯箱时没有任何元素被聚焦，
 *   真机 focus 停在 BODY → keydown 从 BODY 冒泡到 document，永远走不到 box 这个兄弟节点
 *   → 真机上按 Esc 关不掉灯箱（提示语却写着「Esc 或点击空白处关闭」）。
 *   修法：开灯箱时往 document 挂一份**捕获相** Esc，关闭时摘掉；开着才吃、幂等、无 document 时跳过。
 *
 * 覆盖（带牙断言必须翻红）：
 *   A 静态：bind/unbind 存在 / 捕获相 / open 挂 close 摘 / 幂等守卫 / 未挂载不吃 / 零 IPC / 零 innerHTML
 *   B 行为 vm 真跑（document 事件表桩）：开→挂 1 份(capture) / Esc→关且摘干净 /
 *            未开时 Esc 不炸 / 连开两次只 1 份 / × 关闭也摘 / 非 Esc 键不关 / 关后再开重新挂 / 无 addEventListener 时降级
 *   C 带牙：摘 open 的 bind（T1）/ 摘 close 的 unbind（T2）/ 摘幂等守卫（T3）
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

function lbRegion(src) {
  const i = src.indexOf('/* V3142_LB_START */');
  const j = src.indexOf('/* V3142_LB_END */');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
function imgRegion(src) {
  const i = src.indexOf('/* V3141_IMG_START */');
  const j = src.indexOf('/* V3141_IMG_END */');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

// ---------- DOM 桩 ----------
function mkEl(tag) {
  const n = {
    tagName: String(tag || '').toUpperCase(), className: '', textContent: '', nodeType: 1,
    style: {}, dataset: {}, childNodes: [], _attrs: {}, _listeners: {}, parentNode: null, id: '',
  };
  n.setAttribute = (k, v) => { n._attrs[k] = String(v); };
  n.getAttribute = (k) => (k in n._attrs ? String(n._attrs[k]) : null);
  n.appendChild = (c) => { n.childNodes.push(c); c.parentNode = n; return c; };
  n.removeChild = (c) => {
    const i = n.childNodes.indexOf(c);
    if (i >= 0) { n.childNodes.splice(i, 1); c.parentNode = null; return c; }
    throw new Error('not a child');
  };
  n.addEventListener = (t, fn) => { (n._listeners[t] = n._listeners[t] || []).push(fn); };
  n.fire = (t, ev) => {
    const e = Object.assign({ type: t, preventDefault() { }, stopPropagation() { } }, ev || {});
    for (const fn of (n._listeners[t] || []).slice()) fn(e);
  };
  return n;
}
function mkImg(cfg) {
  const c = cfg || {};
  const img = mkEl('img');
  if (c.src != null) img.setAttribute('src', c.src);
  if (c.alt != null) img.setAttribute('alt', c.alt);
  img.complete = c.complete === true;
  img.naturalWidth = Number(c.width || 0);
  return img;
}
// document 桩：维护 keydown 监听表（含 capture 标记），并支持向「焦点在 BODY 的元素」派发按键
function mkDoc(withAdd) {
  const body = mkEl('body');
  const doc = { body, _keys: [], createElement: (t) => mkEl(t), createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t), textContent: String(t) }) };
  if (withAdd !== false) {
    doc.addEventListener = (t, fn, cap) => { if (t === 'keydown') doc._keys.push({ fn, cap: cap === true }); };
    doc.removeEventListener = (t, fn, cap) => {
      if (t !== 'keydown') return;
      const i = doc._keys.findIndex((x) => x.fn === fn && x.cap === (cap === true));
      if (i >= 0) doc._keys.splice(i, 1);
    };
  }
  // 模拟真机：焦点在 BODY，keydown 从 BODY 冒泡 → document 捕获相先拿到
  doc.pressEsc = () => {
    const e = { type: 'keydown', key: 'Escape', prevented: 0, stopped: 0, preventDefault() { this.prevented++; }, stopPropagation() { this.stopped++; } };
    for (const l of doc._keys.slice()) l.fn(e);
    return e;
  };
  doc.pressKey = (k) => {
    const e = { type: 'keydown', key: k, preventDefault() { }, stopPropagation() { } };
    for (const l of doc._keys.slice()) l.fn(e);
    return e;
  };
  return doc;
}

// ---------- 沙箱 ----------
function mkSandbox(src, opts) {
  const o = opts || {};
  const reg = imgRegion(src) + '\n' + lbRegion(src);
  if (!lbRegion(src)) return null;
  const doc = mkDoc(o.withAdd);
  const calls = { toasts: [], opened: [] };
  const sandbox = {
    console,
    module: { exports: {} },
    document: doc,
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    window: { api: {} },
  };
  const prelude = 'function mdOpenLink(u) { return Promise.resolve(true); }\nfunction mdCopyPlain(t) { }\n';
  try {
    vm.runInNewContext(prelude + reg
      + '\nmodule.exports = { mdLightboxOpen, mdLightboxClose, mdLightboxEscBind, mdLightboxEscUnbind };',
      sandbox, { timeout: 5000 });
  } catch (e) { if (o.verbose) console.log('sandbox error:', e && e.message); return null; }
  return { api: sandbox.module.exports, doc, calls };
}
// 一次完整剧本：开 → Esc → 关 → 连开 → × 关 → 关后再开（返回可判定的观测量）
function runScript(src, opts) {
  const S = mkSandbox(src, opts);
  if (!S) return null;
  const { api, doc } = S;
  const img = mkImg({ src: 'https://a.example/x.png', alt: '图注', complete: true, width: 40 });
  const r = { keysAfterOpen: -1, capAfterOpen: false, escClosed: false, keysAfterEsc: -1, keysAfterDouble: -1, keysAfterX: -1, keysAfterReopen: -1, escPrevented: 0, escStopped: 0, nonEscClosed: null, openRet: null };
  r.openRet = api.mdLightboxOpen(img);
  r.keysAfterOpen = doc._keys.length;
  r.capAfterOpen = doc._keys.length > 0 && doc._keys[0].cap === true;
  const e = doc.pressEsc();
  r.escPrevented = e.prevented; r.escStopped = e.stopped;
  r.escClosed = !doc.body.childNodes.length;
  r.keysAfterEsc = doc._keys.length;
  // 关着再按一次 Esc：不应抛、不应挂监听
  doc.pressEsc();
  // 连开两次 → 只该有 1 份
  api.mdLightboxOpen(img); api.mdLightboxOpen(img);
  r.keysAfterDouble = doc._keys.length;
  // 非 Esc 键不关
  doc.pressKey('a');
  r.nonEscClosed = !doc.body.childNodes.length;
  // 点 × 关闭 → 摘干净
  const box = doc.body.childNodes[0];
  if (box) {
    const closeBtn = box.childNodes[box.childNodes.length - 2];   // stage / ops / close / hint → 倒数第二是 ×
    const btn = (closeBtn && closeBtn.className === 'md-lightbox-close') ? closeBtn
      : box.childNodes.find((c) => c.className === 'md-lightbox-close');
    if (btn) btn.fire('click', {});
  }
  r.keysAfterX = doc._keys.length;
  // 关后再开 → 重新挂
  api.mdLightboxOpen(img);
  r.keysAfterReopen = doc._keys.length;
  return r;
}

// ============================== A 静态 ==============================
section('A 静态');
const REG = lbRegion(R);
ok(REG.length > 500, 'A1 LB 区段存在且非空');
ok(/function mdLightboxEscBind\(\)/.test(REG), 'A2 mdLightboxEscBind 已定义');
ok(/function mdLightboxEscUnbind\(\)/.test(REG), 'A3 mdLightboxEscUnbind 已定义');
ok(/document\.addEventListener\('keydown', __mdLbEsc, true\)/.test(REG), 'A4 挂的是 document 级 keydown 且 capture=true（抢在局部 Esc 之前）');
ok(/document\.removeEventListener\('keydown', __mdLbEsc, true\)/.test(REG), 'A5 摘的是同一份（同引用 + 同 capture，否则摘不掉）');
ok(/if \(__mdLbEsc\) return;/.test(REG), 'A6 幂等：已挂过不再挂');
ok(/if \(!p \|\| !p\.box \|\| !p\.box\.parentNode\) return;/.test(REG), 'A7 没开着就不吃 Esc（不干扰查找条等其它浮层）');
ok(/mdLightboxEscBind\(\);/.test(REG), 'A8 open 里调 bind');
ok((REG.match(/mdLightboxEscUnbind\(\);/g) || []).length >= 2, 'A9 close 两处出口（正常关 / 空关）都摘监听');
ok(/if \(p\.box\.parentNode\) mdLightboxEscBind\(\);\s*\n\s*return true;/.test(REG), 'A10 只在真挂上 body 后才挂 Esc；挂不上时保持 v3.14.2 返回语义（true，不炸）');
ok(/typeof document === 'undefined' \|\| !document\.addEventListener/.test(REG), 'A11 无 document（vm/极端环境）降级跳过，不炸');
ok(REG.indexOf('innerHTML') < 0, 'A12 区段零 innerHTML');
ok(REG.indexOf('ipcRenderer') < 0 && REG.indexOf('invoke') < 0 && REG.indexOf('ipcMain') < 0, 'A13 区段零 IPC（纯渲染层）');
ok(REG.indexOf('addEventListener(\'keydown\', __mdLbEsc, true)') >= 0 && (REG.match(/addEventListener\('keydown'/g) || []).length === 2, 'A14 只剩两条 Esc 路径（box 内 + document 捕获），没有第三份');

// ============================== B 行为 vm 真跑 ==============================
section('B 行为 vm 真跑');
const S1 = mkSandbox(R, { verbose: true });
ok(!!S1, 'B0 沙箱装配成功（IMG+LB 同上下文 + document 事件表桩）');
const sc = runScript(R);
ok(!!sc, 'B0b 剧本跑通');
if (sc) {
  ok(sc.openRet === true, 'B1 开灯箱返回 true');
  ok(sc.keysAfterOpen === 1, '★B2 开后 document 上有且只有 1 份 Esc 监听', 'n=' + sc.keysAfterOpen);
  ok(sc.capAfterOpen === true, 'B3 该监听是捕获相');
  ok(sc.escClosed === true, '★B4 ★真机 bug 的修复点：焦点在 BODY 时按 Esc 也能关掉灯箱');
  ok(sc.keysAfterEsc === 0, '★B5 关闭即摘干净（不残留 Esc 监听）', 'n=' + sc.keysAfterEsc);
  ok(sc.escPrevented === 1 && sc.escStopped === 1, 'B6 关闭时吞掉这次 Esc（模态语义，不让下层浮层也跟着关）', 'pd=' + sc.escPrevented + ' sp=' + sc.escStopped);
  ok(sc.keysAfterDouble === 1, 'B7 连开两次只挂 1 份（幂等守卫）', 'n=' + sc.keysAfterDouble);
  ok(sc.nonEscClosed === false, 'B8 非 Esc 键不关灯箱');
  ok(sc.keysAfterX === 0, 'B9 点 × 关闭同样摘干净', 'n=' + sc.keysAfterX);
  ok(sc.keysAfterReopen === 1, 'B10 关后再开能重新挂上（摘了还能再挂）', 'n=' + sc.keysAfterReopen);
}
// 无 document.addEventListener 的环境：open 仍要成功（降级不炸）
const S2 = mkSandbox(R, { withAdd: false });
ok(!!S2, 'B11 无 addEventListener 的 document 也能装配');
if (S2) {
  let ret = null, threw = '';
  try { ret = S2.api.mdLightboxOpen(mkImg({ src: 'https://a.example/y.png', complete: true, width: 4 })); } catch (e) { threw = String(e && e.message || e); }
  ok(ret === true && !threw, 'B12 降级路径：无 addEventListener 时开图仍返回 true、不抛', threw);
  ok(S2.doc.body.childNodes.length === 1, 'B13 降级路径下灯箱照常挂上 body');
}

// ============================== C 带牙 ==============================
section('C 带牙（变异必须翻红）');
function tooth(label, mutate) {
  const mut = mutate(R);
  if (mut === R) { ok(false, label + '（变异未生效，源未改变）'); return; }
  const r = runScript(mut);
  const bad = !r || r.keysAfterOpen !== 1 || r.escClosed !== true || r.keysAfterEsc !== 0 || r.keysAfterDouble !== 1;
  ok(bad, label, r ? ('open=' + r.keysAfterOpen + ' escClosed=' + r.escClosed + ' afterEsc=' + r.keysAfterEsc + ' double=' + r.keysAfterDouble) : 'sandbox=null');
}
tooth('T1 摘掉 open 里的 mdLightboxEscBind（Esc 又关不掉）', (s) => s.split('mdLightboxEscBind();').join('void 0;'));
tooth('T2 摘掉 close 里的 unbind（监听残留 + 关后再开重复挂）', (s) => s.split('mdLightboxEscUnbind();').join('void 0;'));
tooth('T3 摘掉幂等守卫（连开两次挂两份）', (s) => s.replace('function mdLightboxEscBind() {\n  if (__mdLbEsc) return;', 'function mdLightboxEscBind() {\n  /* t3 */'));

console.log('\nRESULT: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
