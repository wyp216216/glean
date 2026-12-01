'use strict';
/* ============================================================================
 * _check_v3142_lightbox.js —— v3.14.2「图片灯箱」专项门禁
 *
 * 背景：v3.14.1 兜住「显示不出来」的图；v3.14.2 补另一半——显示出来的图点一下放大看
 *   （竞品：Obsidian Image Toolkit 把「点击图片 → 全屏查看器」做成一等公民，报告 36/37 节）。
 *   拾穗最小集：点图放大 + 图注 + 外链图给「在浏览器打开 / 复制地址」；
 *   只放 mdImgState==='ok' 的图（失败的 v3.14.1 已换占位卡，pending 不抢点击）；
 *   编辑态 Ctrl/⌘+单击才开（与 v3.14.0 链接编辑态同规）；亮色面（遮罩走 --bg 半透明）。
 *
 * 覆盖（带牙断言必须翻红）：
 *   A 静态：区段 / 接线点顺序（img 先于 wikilink）/ 编辑态守卫 / ok 判据 / 零 innerHTML /
 *           零 IPC / 不进 main.js 渲染产物 / CSS（token + color-mix 零字面色值 + zoom-in）
 *   B 行为 vm 真跑：ok 开 / fail 拒 / pending 拒 / 库内图不给钮 / alt 空藏图注 /
 *                   关闭幂等 / 单例复用 / 空白处关 / 点图不关 / Esc 关 / 未挂载 Esc 不吃 /
 *                   无 body 不炸 / 点击总入口三态（阅读开 / 编辑拦 / 编辑 Ctrl 开 / pending 不抢）
 *   C 带牙：ok 判据摘（T1）/ body 挂载摘（T2）/ 点击入口判据摘（T3）/ 编辑守卫摘（T4）/ 空白关闭摘（T5）
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const CSS = read('styles.css');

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
function clickFnSlice(src) {
  const i = src.indexOf('function onMdRootClick');
  const j = src.indexOf('/* V3140_LINK_END */');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
// 点击总入口沙箱（顶层：行为测试与 T3/T4 带牙共用）
// 切片里的 mdLightboxOpen 是函数声明引用（无法外部重绑）→ 在切片文本上打 __lbProbe 补丁计数
const CFs = clickFnSlice(R);
// 入参：点击函数切片源码（null/undefined → 用 pristine 切片）；T3/T4 传变异后的切片
function mkClickSandbox2(sliceSrc) {
  const src0 = (sliceSrc == null) ? CFs : String(sliceSrc);
  if (!src0) return null;
  const src = src0.replace(/mdLightboxOpen\(im\)/g, '__lbProbe(im)');
  if (!/__lbProbe/.test(src)) return null;
  const callsC = { opened: [], files: [], toasts: [], lb: [], prevented: 0, stopped: 0 };
  const bodyC = mkEl('body');
  const sb = {
    console, module: { exports: {} },
    document: { createElement: () => mkEl('div'), createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t) }), body: bodyC },
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    toast: (m) => { callsC.toasts.push(m); },
    resolveWikiTarget: () => null,
    openFile: (f) => { callsC.files.push(f); },
    mdScrollToAnchor: () => { },
    mdLinkKind: () => 'bad',
    mdLinkScheme: () => 'javascript',
    mdOpenInternal: () => false,
    mdOpenLink: (u) => { callsC.opened.push(u); return Promise.resolve(true); },
    // v3.15.4：onMdRootClick 首行多一条 mdTaskClick（阅读态任务方框分流）→ 本门禁只测图/灯箱，桩成恒不接管
    mdTaskClick: () => false,
    window: { api: {} },
  };
  try {
    vm.runInNewContext(
      imgRegion(R) + '\n' + lbRegion(R)
      // __lbProbe 必须在 vm 上下文内定义（Node 侧闭包看不到 vm 变量）
      + '\nvar __mdLightboxOpenImpl = mdLightboxOpen;\n'
      + 'function __lbProbe(img) { callsC.lb.push(img); return __mdLightboxOpenImpl(img); }\n'
      + src + '\nmodule.exports = { onMdRootClick };',
      Object.assign(sb, { callsC: callsC }), { timeout: 5000 });
  } catch (e) { return null; }
  return { api: sb.module.exports, calls: callsC };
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
    const base = { type: t, preventDefault() { }, stopPropagation() { } };
    const e = Object.assign(base, ev || {});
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

// ---------- 沙箱：IMG 区段（v3.14.1 真实现）+ LB 区段（v3.14.2 被测体）同上下文 ----------
function mkSandbox(src, opts) {
  const o = opts || {};
  const reg = imgRegion(src) + '\n' + lbRegion(src);
  if (!lbRegion(src)) return null;
  const calls = { toasts: [], opened: [], appended: [] };
  const body = mkEl('body');
  const sandbox = {
    console: console,
    module: { exports: {} },
    document: {
      createElement: (tag) => mkEl(tag),
      createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t), textContent: String(t) }),
      body: body,
    },
    navigator: { clipboard: { writeText: (t) => { calls.clips = (calls.clips || []); calls.clips.push(String(t)); return Promise.resolve(); } } },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    window: { api: {} },
  };
  const prelude = 'var __opened = [];\n'
    + 'function mdOpenLink(u) { __opened.push(String(u)); return Promise.resolve(true); }\n';
  try {
    vm.runInNewContext(prelude + reg
      + '\nmodule.exports = { mdLightboxParts, mdLightboxOpen, mdLightboxClose, mdImgState, mdImgIsRemote, mdImageCard, mdImageGuard, __opened };',
      sandbox, { timeout: 5000 });
  } catch (e) { if (o.verbose) console.log(e); return null; }
  return { api: sandbox.module.exports, calls, body, sandbox };
}

// ============================== A 静态 ==============================
section('A 静态');
const REG = lbRegion(R);
ok(REG.length > 500, 'A1 LB 区段存在且非空');
ok(R.indexOf('/* V3142_LB_START */') < R.indexOf('/* V3141_IMG_END */') + 4000, 'A2 区段紧随 v3.14.1 图片兜底之后');

// 接线点：img 分支先于 wikilink，且带 ok 判据与编辑态守卫
const CF = clickFnSlice(R);
ok(CF.length > 100, 'A3 onMdRootClick 切片取到');
ok(CF.indexOf("closest('img')") >= 0 && CF.indexOf("closest('img')") < CF.indexOf("closest('a.wikilink')"), 'A4 图片分流先于 wikilink 分流');
ok(/const im = e\.target\.closest\('img'\);\s*\n\s*if \(im && mdImgState\(im\) === 'ok'\)/.test(CF), 'A5 只放 mdImgState===ok 的图');
ok(/if \(editable && !\(e\.ctrlKey \|\| e\.metaKey\)\) return;[\s\S]{0,40}\/\/ 编辑态单击留给光标/.test(CF), 'A6 编辑态 Ctrl/⌘ 才开（带注释锚）');
ok(/e\.preventDefault\(\);\s*\n\s*if \(mdLightboxOpen\(im\)\) return;/.test(CF), 'A7 preventDefault + 灯箱开 + 吞事件');

// 纪律
ok(REG.indexOf('innerHTML') < 0, 'A8 区段零 innerHTML');
ok(/createElement\(/.test(REG) && /textContent =/.test(REG), 'A9 全 DOM API 建（createElement + textContent）');
ok(REG.indexOf('ipcRenderer') < 0 && REG.indexOf('invoke') < 0 && REG.indexOf('ipcMain') < 0, 'A10 区段零 IPC');
ok(REG.indexOf('require(') < 0 && REG.indexOf('window.api') < 0, 'A11 区段零 fs / 零通道依赖');
ok(MAIN.indexOf('md-lightbox') < 0 && MAIN.indexOf('mdLightbox') < 0, 'A12 不进 main.js 渲染产物（导出 HTML/PDF 不受染）');
ok(/mdImgIsRemote\(src\) \? '' : 'none'/.test(REG), 'A13 库内图不给「浏览器打开」钮（与 mdImageCard 同规）');
ok(/img\.complete === true \? 'fail' : 'pending'/.test(REG) || REG.indexOf('mdImgState') >= 0, 'A14 判据复用 v3.14.1 mdImgState（看结果不看事件）');

// CSS
const cssIdx = CSS.indexOf('/* ===== v3.14.2：图片灯箱');
const CSSBLK = cssIdx >= 0 ? CSS.slice(cssIdx) : '';
ok(cssIdx >= 0, 'A15 灯箱 CSS 追加段存在');
ok(/\.md-lightbox \{/.test(CSSBLK) && /\.md-lightbox-stage \{/.test(CSSBLK) && /\.md-lightbox-img \{/.test(CSSBLK), 'A16 灯箱三件套样式在位');
ok(/cursor: zoom-in/.test(CSSBLK), 'A17 zoom-in 光标提示');
ok(/#content:not\(\[contenteditable="true"\]\) img/.test(CSSBLK) && /\.preview-pane img/.test(CSSBLK), 'A18 zoom-in 只给阅读态与预览（编辑态不误导）');
ok(/color-mix\(in srgb, var\(--bg\)/.test(CSSBLK), 'A19 遮罩走主底色半透明（亮色面，不引暗色大底）');
ok(/z-index: 9999/.test(CSSBLK), 'A20 顶层浮层族 z-index');
ok(CSSBLK.indexOf('#') >= 0 ? (CSSBLK.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length === 0 : true, 'A21 追加段零 # 字面色值');
ok((CSSBLK.match(/rgba?\(/g) || []).length === 0, 'A22 追加段零 rgb/rgba 字面');

// ============================== B 行为 vm 真跑 ==============================
section('B 行为 vm 真跑');
const S1 = mkSandbox(R, { verbose: true });
ok(!!S1, 'B0 沙箱装配成功（IMG+LB 同上下文）');
if (S1) {
  const { api, calls, body } = S1;

  // B1 ok 图 → 开，返回 true，挂上 body
  const imgOk = mkImg({ src: 'https://a.example/x.png', alt: '架构图', complete: true, width: 40 });
  ok(api.mdLightboxOpen(imgOk) === true, 'B1 ok 图打开返回 true');
  ok(body.childNodes.length === 1 && body.childNodes[0].id === 'md-lightbox', 'B2 灯箱挂上 body');
  const box1 = body.childNodes[0];
  const pic = box1.childNodes[0].childNodes[0];
  const cap = box1.childNodes[0].childNodes[1];
  ok(pic._attrs['src'] === 'https://a.example/x.png', 'B3 大图 src 复制');
  ok(cap.textContent === '架构图', 'B4 alt 作图注');
  ok(api.__opened.length === 0, 'B5 打开灯箱不触发外链');

  // B6 外链图 ops 可见
  const ops = box1.childNodes[1];
  ok(ops.className === 'md-lightbox-ops' && ops.style.display === '', 'B6 外链图给「在浏览器打开」钮组');

  // B7 换一张库内图 → ops 隐藏
  const imgLocal = mkImg({ src: 'images/pic-2.png', alt: '库内图', complete: true, width: 40 });
  ok(api.mdLightboxOpen(imgLocal) === true, 'B7 库内图也能放大');
  ok(ops.style.display === 'none', 'B8 库内图不给浏览器出口（不给假按钮）');
  ok(body.childNodes.length === 1, 'B9 单例：复用同一节点不重复挂');

  // B10 alt 空藏图注
  const imgNoAlt = mkImg({ src: 'images/pic-3.png', complete: true, width: 40 });
  ok(api.mdLightboxOpen(imgNoAlt) === true, 'B10 无 alt 图打开');
  ok(cap.style.display === 'none', 'B11 无 alt 藏图注');

  // B12 fail / pending 拒
  const imgFail = mkImg({ src: 'https://b.example/y.png', complete: true, width: 0 });
  ok(api.mdLightboxOpen(imgFail) === false, 'B12 fail 图拒开（走 v3.14.1 占位卡出口）');
  const imgPending = mkImg({ src: 'https://c.example/z.png', complete: false, width: 0 });
  ok(api.mdLightboxOpen(imgPending) === false, 'B13 pending 图拒开（不抢点击）');
  ok(api.mdLightboxOpen(null) === false && api.mdLightboxOpen(mkImg({})) === false, 'B14 空参 / 无 src 拒开');

  // B15 关闭幂等
  ok(api.mdLightboxClose() === true, 'B15 开着时关闭返回 true');
  ok(body.childNodes.length === 0, 'B16 关闭后摘下 body');
  ok(api.mdLightboxClose() === false, 'B17 没开着再关返回 false（连按 Esc 不炸）');

  // B18 空白处关 / 点图不关
  api.mdLightboxOpen(imgOk);
  const bx = body.childNodes[0];
  bx.fire('click', { target: bx });                    // 点 overlay 自身
  ok(body.childNodes.length === 0, 'B18 点空白处关闭');
  api.mdLightboxOpen(imgOk);
  const bx2 = body.childNodes[0];
  let closedOnChild = false;
  bx2.fire('click', { target: bx2.childNodes[0] });    // 点在图上
  closedOnChild = body.childNodes.length === 1;
  ok(closedOnChild, 'B19 点在图/按钮上不关');
  api.mdLightboxClose();

  // B20 Esc 关（开着才吃）
  api.mdLightboxOpen(imgOk);
  const bx3 = body.childNodes[0];
  let escEaten = false;
  bx3.fire('keydown', { key: 'Escape', preventDefault() { escEaten = true; } });
  ok(body.childNodes.length === 0 && escEaten, 'B20 Esc 关闭并吃掉事件');
  const parts4 = api.mdLightboxParts();
  const bx4 = parts4.box;
  let escEaten2 = false;
  bx4.fire('keydown', { key: 'Escape', preventDefault() { escEaten2 = true; } });
  ok(!escEaten2 && bx4.parentNode === null, 'B21 未挂载时不吃 Esc（不干扰其它浮层）');

  // B22 无 body 不炸（极端宿主）
  const S2 = mkSandbox(R);
  if (S2) {
    S2.sandbox.document.body = undefined;
    const r = S2.api.mdLightboxOpen(mkImg({ src: 'https://d.example/w.png', complete: true, width: 8 }));
    ok(r === true, 'B22 无 document.body 时打开不炸（返回 true，不挂载）');
  } else ok(false, 'B22 沙箱 2 装配失败');

  // B23 点击总入口（onMdRootClick 真切片 + 真 mdImgState / 真 mdLightboxOpen）
  ok(CFs.length > 100, 'B23 切片就绪');
  const CS = mkClickSandbox2(null);
  ok(!!CS, 'B24 点击沙箱装配成功');
  if (CS) {
    const mkEvt = (img, flags) => {
      const f = flags || {};
      return {
        target: { closest: (sel) => (sel === 'img' ? img : null) },
        preventDefault() { f.pd = true; CS2Prevent(); },
        stopPropagation() { },
        ctrlKey: !!f.ctrl, metaKey: !!f.meta,
      };
    };
    let pdCount = 0;
    function CS2Prevent() { pdCount++; }
    // 阅读态点 ok 图 → 灯箱 + preventDefault
    pdCount = 0;
    const imgOK = mkImg({ src: 'https://e.example/1.png', alt: '图A', complete: true, width: 10 });
    CS.api.onMdRootClick(mkEvt(imgOK, {}), false);
    ok(CS.calls.lb.length === 1 && pdCount === 1, 'B25 阅读态点 ok 图 → 开灯箱 + preventDefault');
    // 编辑态无 Ctrl → 不开
    CS.calls.lb.length = 0; pdCount = 0;
    CS.api.onMdRootClick(mkEvt(mkImg({ src: 'https://e.example/2.png', complete: true, width: 10 }), {}), true);
    ok(CS.calls.lb.length === 0 && pdCount === 0, 'B26 编辑态无 Ctrl → 不开（单击留给光标）');
    // 编辑态 Ctrl → 开
    CS.api.onMdRootClick(mkEvt(mkImg({ src: 'https://e.example/3.png', complete: true, width: 10 }), { ctrl: true }), true);
    ok(CS.calls.lb.length === 1, 'B27 编辑态 Ctrl+单击 → 开');
    // pending 图 → 不抢
    CS.calls.lb.length = 0; pdCount = 0;
    CS.api.onMdRootClick(mkEvt(mkImg({ src: 'https://e.example/4.png', complete: false, width: 0 }), {}), false);
    ok(CS.calls.lb.length === 0 && pdCount === 0, 'B28 pending 图 → 不抢点击');
    // fail 图 → 不开（走占位卡）
    CS.calls.lb.length = 0;
    CS.api.onMdRootClick(mkEvt(mkImg({ src: 'https://e.example/5.png', complete: true, width: 0 }), {}), false);
    ok(CS.calls.lb.length === 0, 'B29 fail 图 → 不开灯箱');
  } else { ok(false, 'B24-29 沙箱装配失败'); }
}

// ============================== C 带牙 ==============================
section('C 带牙（变异必须翻红）');
// T1：ok 判据摘 → pending 图能开（行为翻红）
function t1(mutate) {
  const SB = { make: mkSandbox };
  const src = R;
  const runOne = (s) => {
    const sb = SB.make(s);
    if (!sb) return null;
    const imgP = mkImg({ src: 'https://f.example/p.png', complete: false, width: 0 });
    return sb.api.mdLightboxOpen(imgP);
  };
  const pristineR = runOne(src);
  const mutatedSrc = mutate(src);
  if (mutatedSrc === src) return false;             // 变异没生效 = 假牙
  const mutatedR = runOne(mutatedSrc);
  return pristineR === false && mutatedR === true;
}
ok(t1((s) => s.replace("if (mdImgState(img) !== 'ok') return false;", 'if (false) return false;')),
  'T1 牙：摘 ok 判据 → pending 图从拒开变能开');

// T2：body 挂载摘 → 打开不再挂 body
function t2(mutate) {
  const runOne = (s) => {
    const sb = mkSandbox(s);
    if (!sb) return null;
    sb.api.mdLightboxOpen(mkImg({ src: 'https://g.example/q.png', complete: true, width: 6 }));
    return sb.body.childNodes.length;
  };
  const mutatedSrc = mutate(R);
  if (mutatedSrc === R) return false;
  return runOne(R) === 1 && runOne(mutatedSrc) === 0;
}
ok(t2((s) => s.replace('if (!p.box.parentNode && document.body', 'if (false && document.body')),
  'T2 牙：摘 body 挂载 → 灯箱不再出现在 body');

// T3：点击入口判据摘 → pending 图点击会开灯箱
function t3(mutate) {
  const runOne = (sliceSrc) => {
    const cs = mkClickSandbox2(sliceSrc);
    if (!cs) return null;
    const imgP = mkImg({ src: 'https://h.example/p.png', complete: false, width: 0 });
    const e = { target: { closest: (sel) => (sel === 'img' ? imgP : null) }, preventDefault() { }, stopPropagation() { }, ctrlKey: false, metaKey: false };
    cs.api.onMdRootClick(e, false);
    return cs.calls.lb.length;
  };
  const mutatedSrc = mutate(R);
  if (mutatedSrc === R) return false;              // 变异没生效 = 假牙
  const mutatedSlice = clickFnSlice(mutatedSrc);
  if (!mutatedSlice || mutatedSlice === CFs) return false;
  return runOne(null) === 0 && runOne(mutatedSlice) === 1;
}
ok(t3((s) => s.replace("if (im && mdImgState(im) === 'ok') {", "if (im) {")),
  'T3 牙：摘点击入口 ok 判据 → pending 图也开灯箱');

// T4：编辑态守卫摘 → 编辑态无 Ctrl 也会开
function t4(mutate) {
  const runOne = (sliceSrc) => {
    const cs = mkClickSandbox2(sliceSrc);
    if (!cs) return null;
    const imgOK = mkImg({ src: 'https://i.example/r.png', complete: true, width: 6 });
    const e = { target: { closest: (sel) => (sel === 'img' ? imgOK : null) }, preventDefault() { }, stopPropagation() { }, ctrlKey: false, metaKey: false };
    cs.api.onMdRootClick(e, true);
    return cs.calls.lb.length;
  };
  const mutatedSrc = mutate(R);
  if (mutatedSrc === R) return false;              // 变异没生效 = 假牙
  const mutatedSlice = clickFnSlice(mutatedSrc);
  if (!mutatedSlice || mutatedSlice === CFs) return false;
  return runOne(null) === 0 && runOne(mutatedSlice) === 1;
}
ok(t4((s) => s.replace(
  "if (im && mdImgState(im) === 'ok') {\n    if (editable && !(e.ctrlKey || e.metaKey)) return;",
  "if (im && mdImgState(im) === 'ok') {\n    if (false) return;")),
  'T4 牙：摘编辑态守卫 → 编辑态单击也开灯箱');

// T5：空白关闭摘 → 点空白处不关
function t5(mutate) {
  const runOne = (s) => {
    const sb = mkSandbox(s);
    if (!sb) return null;
    sb.api.mdLightboxOpen(mkImg({ src: 'https://j.example/s.png', complete: true, width: 6 }));
    const bx = sb.body.childNodes[0];
    bx.fire('click', { target: bx });
    return sb.body.childNodes.length;
  };
  const mutatedSrc = mutate(R);
  if (mutatedSrc === R) return false;
  return runOne(R) === 0 && runOne(mutatedSrc) === 1;
}
ok(t5((s) => s.replace('if (e.target === box) { e.preventDefault(); mdLightboxClose(); }',
  'if (false) { e.preventDefault(); mdLightboxClose(); }')),
  'T5 牙：摘空白关闭 → 点空白处不再关灯箱');

// ============================== 汇总 ==============================
console.log('\n========================================');
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (fail > 0) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
