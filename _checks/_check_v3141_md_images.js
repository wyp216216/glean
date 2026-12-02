'use strict';
/* ============================================================================
 * _check_v3141_md_images.js —— v3.14.1「外链图片兜底」专项门禁
 *
 * 背景（本跑实测，_probe_img_csp/ + 无头 Chrome + CDP 读 naturalWidth）：
 *   剪藏只留图片 URL 不下载（与 Obsidian Web Clipper 同一取舍），而两端 CSP 都是最小放行：
 *     Electron img-src 'self' data: *.githubusercontent.com gitee.com；Tauri 'self' data: blob: asset.localhost
 *   → 白名单外的图一律被拦。更要命的是 **CSP 拦下的 <img> 既不派发 load 也不派发 error**，
 *     元素上只留 complete=true / naturalWidth=0。所以判据必须看「结果」，不能只监听「事件」。
 *
 * 实现口径：mdImageGuard(root) 在渲染收尾扫图 → mdImgState 三态判定 → 失败换占位卡
 *   （alt 当图注 + 来源域名 + 在浏览器打开 / 复制地址）；外链图预置 lazy + async + no-referrer；
 *   幂等；纯渲染层，零新增 IPC，不改 main.js 渲染产物（导出 HTML/PDF 一个字节不动）。
 *
 * 覆盖（带牙断言必须翻红）：
 *   A 静态：区段 / 判据 / 幂等 / 双听 / 预置属性 / 三处挂载 / 不进渲染产物 / 通道 / CSS
 *   B 纯函数 vm 真跑：mdImgHost 五档 / mdImgIsRemote 六档 / mdImgState 三态
 *   C 行为 vm 真跑：失败建卡 / 卡片内容与两钮 / 幂等 / ok 不建卡 / pending 双听 / load 后复查 /
 *                  本地缺失图不给钮 / 预置属性 / 无 dataset 不炸 / 空 src 跳过 / 包装段替换 / 段内有文字不整段换
 *   D 带牙：判据摘 / 幂等摘 / 双听摘 / 整段替换摘 / 按钮摘
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const PRELOAD = read('preload.js');
const RUST = read('tauri-poc/src-tauri/src/commands.rs');
const CSS = read('styles.css');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const countOf = (src, needle) => src.split(needle).length - 1;

function imgRegion(src) {
  const i = src.indexOf('/* V3141_IMG_START */');
  const j = src.indexOf('/* V3141_IMG_END */');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

// ---------- DOM 桩 ----------
function mkEl(tag) {
  const n = {
    tagName: String(tag || '').toUpperCase(), className: '', textContent: '', nodeType: 1,
    style: {}, dataset: {}, childNodes: [], _attrs: {}, _listeners: {},
  };
  n.setAttribute = (k, v) => { n._attrs[k] = String(v); };
  n.getAttribute = (k) => (k in n._attrs ? n._attrs[k] : null);
  n.appendChild = (c) => { n.childNodes.push(c); c.parentNode = n; return c; };
  n.insertBefore = (c, ref) => {
    const i = ref ? n.childNodes.indexOf(ref) : -1;
    if (i >= 0) n.childNodes.splice(i, 0, c); else n.childNodes.push(c);
    c.parentNode = n; return c;
  };
  n.addEventListener = (t, fn) => { (n._listeners[t] = n._listeners[t] || []).push(fn); };
  n.removeEventListener = (t, fn) => {
    const a = n._listeners[t] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
  };
  n.fire = (t) => {
    for (const fn of (n._listeners[t] || []).slice()) {
      fn({ type: t, preventDefault() { }, stopPropagation() { } });
    }
  };
  return n;
}
function findAll(n, cls, out) {
  const acc = out || [];
  if (!n) return acc;
  if (n.className === cls) acc.push(n);
  for (const c of (n.childNodes || [])) findAll(c, cls, acc);
  return acc;
}
function mkSandbox(src, opts) {
  const o = opts || {};
  const region = imgRegion(src);
  if (!region) return null;
  const calls = { toasts: [], clips: [], opened: [] };
  const sandbox = {
    console: console,
    module: { exports: {} },
    document: {
      createElement: (tag) => mkEl(tag),
      createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t), textContent: String(t) }),
    },
    navigator: { clipboard: { writeText: (t) => { calls.clips.push(String(t)); return Promise.resolve(); } } },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    window: { api: {} },
  };
  const prelude = 'var __opened = [];\n'
    + 'function mdOpenLink(u) { __opened.push(String(u)); return Promise.resolve(true); }\n';
  try {
    vm.runInNewContext(
      prelude + region + '\nmodule.exports = { mdImgHost, mdImgIsRemote, mdImgState, mdImageCard, mdImageGuard,'
      + ' mdCopyPlain, __opened };',
      sandbox, { timeout: 5000 }
    );
  } catch (e) { if (o.verbose) console.log(e); return null; }
  return { api: sandbox.module.exports, calls };
}
/** 造一张图（可配 complete / naturalWidth / src / alt），挂进 <p> 再挂进容器 */
function mkImg(cfg) {
  const c = cfg || {};
  const container = mkEl('div');
  const p = mkEl('p');
  const img = mkEl('img');
  if (c.src != null) img.setAttribute('src', c.src);
  if (c.alt != null) img.setAttribute('alt', c.alt);
  img.complete = c.complete === true;
  img.naturalWidth = Number(c.width || 0);
  if (c.noDataset) img.dataset = undefined;
  if (c.pText) p.appendChild({ nodeType: 3, nodeValue: String(c.pText), textContent: String(c.pText) });
  p.appendChild(img);
  container.appendChild(p);
  const root = { querySelectorAll: (s) => (String(s).indexOf('img') >= 0 ? [img] : []) };
  return { container, p, img, root };
}
async function teeth(predAsync, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  let p1 = false, p2 = false;
  try { p1 = await predAsync(src); } catch (_) { p1 = false; }
  try { if (changed) p2 = await predAsync(mutated); } catch (_) { p2 = false; }
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
const REMOTE = 'https://cdn.example.com/posts/a/b.png';

// ---------- A 静态 ----------
section('A 静态（判据 / 幂等 / 双听 / 接线 / 边界）');
const A = imgRegion(R);
ok(A.length > 1500, 'A1 v3.14.1 区段可抽取（START/END 标记在位）', 'chars=' + A.length);
ok(/if \(Number\(img\.naturalWidth \|\| 0\) > 0\) return 'ok';/.test(A),
  'A2 ★ 判据看 naturalWidth（有像素 = 成功，不依赖事件）');
ok(/return img\.complete === true \? 'fail' : 'pending';/.test(A),
  'A3 ★ complete=true 且零像素判失败（CSP 拦截的唯一可观测形态）');
ok(/if \(d && d\.mdImgGuard === '1'\) continue;/.test(A), 'A4 幂等：同一张图只接一次（mdImgGuard 标记）');
ok(/if \(d && d\.mdImgCard === '1'\) return null;/.test(A), 'A5 幂等：同一张图只加一张卡（mdImgCard 标记）');
ok(/img\.addEventListener\('load'/.test(A) && /img\.addEventListener\('error'/.test(A),
  'A6 ★ 双听：load（复查零像素）与 error（404/防盗链）都挂');
ok(/if \(mdImgState\(img\) === 'fail' && mdImageCard\(img\)\) made\+\+;/.test(A),
  'A7 load 事件里复查判据（有的宿主 load 了仍零像素）');
ok(/img\.setAttribute\('loading', 'lazy'\);/.test(A) && /img\.setAttribute\('decoding', 'async'\);/.test(A)
  && /img\.setAttribute\('referrerpolicy', 'no-referrer'\);/.test(A),
  'A8 ★ 外链图预置 lazy / async / no-referrer（防盗链 403 的常见成因）');
ok(!/innerHTML/.test(A), 'A9 ★ 区段内零 innerHTML（alt 来自用户文件，绝不拼 HTML）');
ok(!/\bon[a-z]+\s*=\s*['"]/.test(A), 'A10 零内联 handler（CSP 无 unsafe-inline）');
ok(/if \(remote\) \{\s*\n\s*const ops = document\.createElement\('div'\);/.test(A),
  'A11 只有外链才给「打开 / 复制」两钮（库内缺失给钮等于骗人）');
ok(/e\.stopPropagation\(\); {6,}\/\/ 不惊动外层点击委托/.test(A) || /e\.stopPropagation\(\);\s*\/\/ 不惊动外层点击委托/.test(A),
  'A12 按钮 stopPropagation（不惊动 v3.14.0 的 a[href] 委托）');
ok(/Promise\.resolve\(mdOpenLink\(src\)\)/.test(A), 'A13 「在浏览器打开」复用统一出口 mdOpenLink（白名单 + fail-open）');
ok(/mdCopyPlain\(src\);/.test(A) && /toast\('已复制图片地址'\)/.test(A), 'A14 复制地址后明确 toast');

ok(countOf(R, 'mdImageGuard(') === 4, 'A15 ★ 三处渲染收尾 + 定义 = 4 次出现', 'n=' + countOf(R, 'mdImageGuard('));
ok(/if \(res\.ok\) mdImageGuard\(contentEl\);/.test(R), 'A16 阅读态分支已挂');
ok(/mdImageGuard\(contentEl\); {4}\/\/ v3\.14\.1：编辑态同样兜底/.test(R), 'A17 WYSIWYG 分支已挂');
ok(/mdImageGuard\(previewPaneEl\);/.test(R), 'A18 预览窗格已挂');
ok(MAIN.indexOf('md-img-fb') < 0, 'A19 ★ main.js（渲染产物）不含占位卡类名 —— 导出 HTML/PDF 不被污染');
ok(MAIN.indexOf('mdImageCard') < 0, 'A20 ★ main.js 不含占位卡函数');

const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
const invokes = (PRELOAD.match(/ipcRenderer\.invoke\(/g) || []).length;
const rustCmds = (RUST.match(/#\[tauri::command\]/g) || []).length;
ok(handles === 38, 'A21 ★ main ipcMain.handle 计数不变', 'n=' + handles);
ok(invokes === 188, 'A22 ★ preload ipcRenderer.invoke 计数不变', 'n=' + invokes);
ok(rustCmds === 99, 'A23 ★ Rust #[tauri::command] 计数不变', 'n=' + rustCmds);
ok(!/window\.open\(/.test(A), 'A24 区段内不出现 window.open');

const cssSeg = CSS.slice(CSS.indexOf('v3.14.1：外链图片兜底卡'));
ok(cssSeg.length > 400, 'A25 CSS 段在位', 'chars=' + cssSeg.length);
ok(!/#[0-9a-fA-F]{3,6}\b|rgba?\(/.test(cssSeg), 'A26 ★ 新增 CSS 零字面色值（18 主题跟随）');
ok(/var\(--quote-bg\)/.test(cssSeg) && /var\(--line\)/.test(cssSeg) && /var\(--text-dim\)/.test(cssSeg),
  'A27 卡片底色/描边/副文字全走变量');
ok(/border: 1px dashed var\(--line\)/.test(cssSeg), 'A28 虚线框（外部资源语义，实线留给库内卡片）');
ok(/\.md-img-fb-btn:focus-visible/.test(cssSeg), 'A29 按钮有 focus-visible 焦点环');

// ---------- B 纯函数 ----------
section('B 纯函数（vm 真跑：host / remote / 三态）');
const S = mkSandbox(R, { verbose: process.env.V3141_VERBOSE === '1' });
ok(!!S && typeof S.api.mdImgState === 'function', 'B0 区段可在沙箱内执行并导出函数');
if (S) {
  const H = S.api.mdImgHost;
  ok(H('https://CDN.Example.com/a/b.png') === 'cdn.example.com', 'B1 host 归一为小写');
  ok(H('http://127.0.0.1:8080/a.png') === '127.0.0.1:8080', 'B2 端口保留');
  ok(H('https://a.com/x?q=1#h') === 'a.com', 'B3 查询串/锚点不进 host');
  ok(H('./assets/a.png') === '', 'B4 相对路径无 host');
  ok(H('data:image/png;base64,AA') === '', 'B5 data: 无 host');
  ok(H('') === '' && H(null) === '', 'B6 空值安全');

  const IsR = S.api.mdImgIsRemote;
  ok(IsR('https://a.com/x') === true && IsR('http://a.com/x') === true, 'B7 http/https 判外链');
  ok(IsR('data:image/png;base64,AA') === false, 'B8 data: 不算外链（内联，已在内存）');
  ok(IsR('blob:http://x/y') === false, 'B9 blob: 不算外链');
  ok(IsR('file:///C:/a.png') === false, 'B10 file: 不算外链');
  ok(IsR('./assets/a.png') === false && IsR('assets/a.png') === false, 'B11 相对路径算库内');

  const St = S.api.mdImgState;
  ok(St({ naturalWidth: 120, complete: true }) === 'ok', 'B12 有像素 → ok');
  ok(St({ naturalWidth: 0, complete: true }) === 'fail', 'B13 ★ 零像素 + complete → fail（CSP 拦的形态）');
  ok(St({ naturalWidth: 0, complete: false }) === 'pending', 'B14 零像素 + 未完成 → pending');
  ok(St(null) === 'pending', 'B15 null 安全');
}

// ---------- C 行为真跑 ----------
section('C 行为（vm 真跑：建卡 / 内容 / 幂等 / 三态 / 边界）');
if (S) {
  // C1 失败 → 立即建卡（CSP 拦的形态：complete=true, width=0）
  const a = mkImg({ src: REMOTE, alt: '图 1 采集链路', complete: true, width: 0 });
  const made1 = S.api.mdImageGuard(a.root);
  const boxes1 = findAll(a.container, 'md-img-fb');
  ok(made1 === 1 && boxes1.length === 1, 'C1 ★ 零像素 + complete → 建 1 张占位卡', 'made=' + made1);
  const box = boxes1[0] || mkEl('div');
  const titles = findAll(box, 'md-img-fb-title');
  ok(titles.length === 1 && titles[0].textContent === '图 1 采集链路',
    'C2 ★ alt 当图注显示（破图时它是这张图仅存的信息）', titles.length ? String(titles[0].textContent) : '-');
  const metas = findAll(box, 'md-img-fb-meta');
  ok(metas.length === 1 && /cdn\.example\.com/.test(metas[0].textContent),
    'C3 卡上写明来源域名', metas.length ? String(metas[0].textContent) : '-');
  ok(metas.length === 1 && /不随剪藏保存/.test(metas[0].textContent), 'C4 卡上说清「图没进库」的原因');
  const btns = findAll(box, 'md-img-fb-btn');
  ok(btns.length === 2, 'C5 外链图给两个动作（打开 / 复制）', 'n=' + btns.length);
  ok(a.p.style.display === 'none' || a.img.style.display === 'none', 'C6 原图被隐藏（不显示破图图标）');
  ok(a.container.childNodes.indexOf(box) > a.container.childNodes.indexOf(a.p),
    'C7 ★ 独立成段的图整段换掉（卡在 <p> 之后，div 不落在 p 里）');
  // 点「在浏览器打开」
  const beforeOpen = S.api.__opened.length;
  if (btns[0]) btns[0].fire('click');
  ok(S.api.__opened.length === beforeOpen + 1 && S.api.__opened[beforeOpen] === REMOTE,
    'C8 「在浏览器打开」把原图 URL 交给统一出口');
  // 点「复制图片地址」
  const beforeClip = S.calls.clips.length;
  if (btns[1]) btns[1].fire('click');
  ok(S.calls.clips.length === beforeClip + 1 && S.calls.clips[beforeClip] === REMOTE,
    'C9 「复制图片地址」进剪贴板');
  ok(S.calls.toasts.some((t) => /已复制图片地址/.test(t[0])), 'C10 复制后有 toast（不静默）');
  // 幂等：再扫一遍不加卡
  const made2 = S.api.mdImageGuard(a.root);
  ok(made2 === 0 && findAll(a.container, 'md-img-fb').length === 1, 'C11 ★ 幂等：重复增强不叠卡', 'made=' + made2);
  ok(S.api.mdImageCard(a.img) === null, 'C12 重复建卡直接返回 null（dataset 标记挡住）');

  // C13 ok 不建卡
  const b = mkImg({ src: REMOTE, complete: true, width: 320 });
  ok(S.api.mdImageGuard(b.root) === 0 && findAll(b.container, 'md-img-fb').length === 0,
    'C13 有像素 → 不建卡（能显示的图一律不动）');
  ok(b.img.getAttribute('loading') === 'lazy' && b.img.getAttribute('referrerpolicy') === 'no-referrer',
    'C14 外链图预置 lazy / no-referrer');

  // C15 本地图不预置 lazy
  const lc = mkImg({ src: './assets/x.png', complete: true, width: 10 });
  S.api.mdImageGuard(lc.root);
  ok(lc.img.getAttribute('loading') === null, 'C15 库内相对路径图不预置外链属性');

  // C16 pending → 双听；error 后建卡
  const c = mkImg({ src: REMOTE, complete: false, width: 0 });
  const madeC = S.api.mdImageGuard(c.root);
  ok(madeC === 0, 'C16 还在加载 → 先不建卡（不抢跑）');
  ok((c.img._listeners.error || []).length === 1 && (c.img._listeners.load || []).length === 1,
    'C17 ★ 两个事件都挂上了（只听 error 会漏掉 CSP 那一半）');
  c.img.fire('error');
  ok(findAll(c.container, 'md-img-fb').length === 1, 'C18 error 后补建卡');

  // C19 load 了但仍零像素 → 复查后建卡
  const d = mkImg({ src: REMOTE, complete: false, width: 0 });
  S.api.mdImageGuard(d.root);
  d.img.complete = true; d.img.naturalWidth = 0;
  d.img.fire('load');
  ok(findAll(d.container, 'md-img-fb').length === 1, 'C19 ★ load 后复查零像素 → 建卡（不假定 load 就等于成功）');

  // C20 load 且真的有像素 → 不建卡
  const e2 = mkImg({ src: REMOTE, complete: false, width: 0 });
  S.api.mdImageGuard(e2.root);
  e2.img.complete = true; e2.img.naturalWidth = 64;
  e2.img.fire('load');
  ok(findAll(e2.container, 'md-img-fb').length === 0, 'C20 load 后有像素 → 不建卡');

  // C21 库内缺失图：建卡但无按钮
  const f = mkImg({ src: './assets/gone.png', complete: true, width: 0 });
  S.api.mdImageGuard(f.root);
  const fb = findAll(f.container, 'md-img-fb');
  ok(fb.length === 1, 'C21 库内图缺失也建卡（不是只有外链才兜底）');
  ok(findAll(fb[0] || mkEl('div'), 'md-img-fb-btn').length === 0, 'C22 ★ 库内缺失不给「浏览器打开」（打不开就是打不开）');
  const fm = findAll(fb[0] || mkEl('div'), 'md-img-fb-meta');
  ok(fm.length === 1 && /库内图片文件缺失/.test(fm[0].textContent), 'C23 库内缺失的文案说得清是「文件没了」');

  // C24 无 dataset 不炸（老内核 / 手写 DOM）
  const g = mkImg({ src: REMOTE, complete: true, width: 0, noDataset: true });
  let threw = false, madeG = -1;
  try { madeG = S.api.mdImageGuard(g.root); } catch (_) { threw = true; }
  ok(!threw && madeG === 1, 'C24 img 无 dataset 也不炸（守卫而非假定）', 'made=' + madeG);

  // C25 空 src 跳过
  const h = mkImg({ alt: '无名', complete: true, width: 0 });
  ok(S.api.mdImageGuard(h.root) === 0, 'C25 没有 src 的图跳过（不瞎兜底）');

  // C26 根为空 / 形态不对 → 返回 0
  ok(S.api.mdImageGuard(null) === 0 && S.api.mdImageGuard({}) === 0, 'C26 根为空或无 querySelectorAll → 安全返回 0');

  // C27 <p> 里还有别的文字 → 不整段替换，只在图前插卡
  const k = mkImg({ src: REMOTE, alt: '行内图', complete: true, width: 0, pText: '前面还有一句话' });
  S.api.mdImageGuard(k.root);
  ok(k.p.style.display !== 'none' && findAll(k.p, 'md-img-fb').length === 1,
    'C27 ★ 段里还有文字 → 只在图前插卡，不隐藏整段（不吞正文）');
}

// ---------- D 带牙 ----------
(async () => {
section('D 带牙（变异必须翻红）');
const predFail = async (src) => {
  const s = mkSandbox(src);
  if (!s) return false;
  const x = mkImg({ src: REMOTE, alt: 'a', complete: true, width: 0 });
  return s.api.mdImageGuard(x.root) === 1 && findAll(x.container, 'md-img-fb').length === 1;
};
await teeth(predFail, R, "return img.complete === true ? 'fail' : 'pending';", "return 'pending';",
  'D1 判据摘（complete 不再判失败）');
const predCardIdem = async (src) => {
  const s = mkSandbox(src);
  if (!s) return false;
  const x = mkImg({ src: REMOTE, complete: true, width: 0 });
  const b1 = s.api.mdImageCard(x.img);
  const b2 = s.api.mdImageCard(x.img);
  return !!b1 && b2 === null && findAll(x.container, 'md-img-fb').length === 1;
};
// ★ 为什么牙钉在 mdImageCard 而不是 mdImageGuard 的标记上：
//   mdImageGuard 的标记只是「省一次判定」，摘掉它仍有 mdImageCard 的标记兜着 → 摘了也无可见差异，
//   测出来会是假绿。真正决定「会不会叠卡」的是 mdImageCard 的 dataset.mdImgCard（可观测）。
await teeth(predCardIdem, R, "if (d && d.mdImgCard === '1') return null;", "if (false) return null;",
  'D2 建卡幂等摘（同一张图叠出第二张卡）');

const predError = async (src) => {
  const s = mkSandbox(src);
  if (!s) return false;
  const x = mkImg({ src: REMOTE, complete: false, width: 0 });
  s.api.mdImageGuard(x.root);
  if ((x.img._listeners.error || []).length !== 1) return false;
  x.img.fire('error');
  return findAll(x.container, 'md-img-fb').length === 1;
};
await teeth(predError, R, "img.addEventListener('error', () => { if (mdImageCard(img)) made++; });", '',
  'D3 双听摘（只听 load，error 那半全漏）');

const predWrap = async (src) => {
  const s = mkSandbox(src);
  if (!s) return false;
  const x = mkImg({ src: REMOTE, complete: true, width: 0 });
  s.api.mdImageGuard(x.root);
  return x.p.style.display === 'none'
    && x.container.childNodes.indexOf(findAll(x.container, 'md-img-fb')[0]) > x.container.childNodes.indexOf(x.p);
};
await teeth(predWrap, R, 'if (only) wrapP = p;', 'if (false) wrapP = p;',
  'D4 整段替换摘（div 落进 <p>）');

const predBtn = async (src) => {
  const s = mkSandbox(src);
  if (!s) return false;
  const x = mkImg({ src: REMOTE, complete: true, width: 0 });
  s.api.mdImageGuard(x.root);
  const bx = findAll(x.container, 'md-img-fb')[0];
  return !!bx && findAll(bx, 'md-img-fb-btn').length === 2;
};
await teeth(predBtn, R, '  if (remote) {\n    const ops', '  if (false) {\n    const ops',
  'D5 按钮摘（外链图没有出口）');

// ---------- 汇总 ----------
console.log('\n==========================================');
console.log((fail === 0 ? 'ALL GREEN' : 'FAILED') + '  ' + pass + ' pass / ' + fail + ' fail');
if (fail) { console.log('failures:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
})();
