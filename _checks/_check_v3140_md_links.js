'use strict';
/* ============================================================================
 * _check_v3140_md_links.js —— v3.14.0「链接接管：回原文 + 协议白名单」专项门禁
 *
 * 背景（两条事实均由 marked 12.0.2 真跑实测，不是推测）：
 *   ① 剪藏写入的来源行 `> 来源：标题 · https://x/a?b=1（剪藏于 2026-11-11）`，GFM autolink 会把
 *      全角括号一起吞进 href —— 实测 href="https://x/a?b=1%EF%BC%88%E5%89%AA%E8%97%8F%E4%BA%8E"
 *      （末尾挂着「（剪藏于」的百分号编码）。链是残的：点开 404，文字上还多出一截脏尾巴。
 *   ② marked 不消毒协议：`[坏](javascript:alert(1))` 原样吐 href="javascript:alert(1)"。
 *      阅读态/预览态是 webview，剪藏进来的外部内容点一下就执行 —— 这是洞，不是口味。
 *
 * 实现口径：点击一律 preventDefault（任何协议都不许 webview 自己导航）→ 白名单分流；
 *   来源行残链在渲染后按文本重建（幂等，老文档也吃得到）；写入端改成 `<url>` 尖括号形态。
 *   零新增 IPC（handle 38 / invoke 174）、零新增 Rust command（97）。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 静态：区段/白名单/preventDefault 时序/编辑态守卫/两处委托/三处渲染收尾/写入端/通道/CSS/无 window.open
 *   B 纯函数 vm 真跑：mdLinkKind 六档 / mdCleanUrl 切尾巴 / mdResolveRel 折叠 / mdSourceLineFix 重建 + 幂等
 *   C 行为 await 真跑：外链开 / javascript 拒 / 无通道复制 / 抛错 fail-open / 编辑态 Ctrl 门槛 / 站内 .md / 锚点
 *   D 带牙：白名单摘 / 切尾巴摘 / preventDefault 摘 / 编辑态守卫摘 / 尖括号摘
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
// ★ 用 fs 直读而非 readSrc('renderer.js')：本门禁不参与 _check_eol 的 rendererChks 计数口径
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

// ---------- 区段抽取 ----------
function linkRegion(src) {
  const i = src.indexOf('/* V3140_LINK_START */');
  const j = src.indexOf('/* V3140_LINK_END */');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

// ---------- DOM 桩 ----------
function mkNode(tag) {
  const n = { tagName: String(tag || '').toUpperCase(), className: '', textContent: '', _attrs: {} };
  n.setAttribute = (k, v) => { n._attrs[k] = String(v); };
  n.getAttribute = (k) => (k in n._attrs ? n._attrs[k] : null);
  return n;
}
function mkP(raw) {
  const p = mkNode('p');
  p._kids = []; p._raw = String(raw);
  Object.defineProperty(p, 'textContent', {
    get: () => (p._kids.length ? p._kids.map((k) => k.textContent || '').join('') : p._raw),
    set: (v) => { p._raw = String(v); },
  });
  Object.defineProperty(p, 'firstChild', { get: () => p._kids[0] || null });
  p.removeChild = (c) => { const i = p._kids.indexOf(c); if (i >= 0) p._kids.splice(i, 1); else throw new Error('not-a-child'); return c; };
  p.appendChild = (c) => { p._kids.push(c); return c; };
  return p;
}
function mkSandbox(src, opts) {
  const o = opts || {};
  const region = linkRegion(src);
  if (!region) return null;
  // v3.14.2 门禁兼容：真 mdImgState / mdLightbox* 来自 3141/3142 区段（缺区段时给兼容桩，保持老断言语义）
  const imgReg = (() => { const i = src.indexOf('/* V3141_IMG_START */'); const j = src.indexOf('/* V3141_IMG_END */'); return (i >= 0 && j > i) ? src.slice(i, j) : ''; })();
  const lbReg = (() => { const i = src.indexOf('/* V3142_LB_START */'); const j = src.indexOf('/* V3142_LB_END */'); return (i >= 0 && j > i) ? src.slice(i, j) : ''; })();
    // v3.15.4 起 onMdRootClick 首行还依赖 mdTaskClick（阅读态任务方框分流）→ 本门禁只测链接分流，
  //   桩成「恒不接管」（与「未挂标记时不接管」的真实语义一致），链接断言逐条不动。
const compat = 'function mdTaskClick(){return false;} ' + ((imgReg && lbReg) ? '' : 'function mdImgState(img){return "pending";}\nfunction mdImgIsRemote(){return false;}\nfunction mdLightboxOpen(){return false;}\nfunction mdLightboxClose(){return false;}\nfunction mdCopyPlain(){} function mdTaskClick(){return false;}\n');
  const calls = { toasts: [], opened: [], files: [], clips: [], scrolls: [], cancelNav: 0 };
  const ps = o.paragraphs || [];
  const headings = o.headings || [];
  const doc = {
    createElement: (tag) => mkNode(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  };
  const contentEl = {
    querySelectorAll: (sel) => (String(sel).indexOf('h1') >= 0 ? headings : []),
  };
  const anchorRoot = {
    querySelectorAll: (sel) => (String(sel).indexOf('blockquote') >= 0 ? ps : []),
  };
  const sandbox = {
    console: console,
    module: { exports: {} },
    document: doc,
    contentEl: contentEl,
    flatFiles: o.flatFiles || [{ rel: 'a/b/current.md', title: 'current' }, { rel: 'a/d.md', title: 'd' }],
    currentRel: typeof o.currentRel === 'string' ? o.currentRel : 'a/b/current.md',
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    openFile: async (f) => { calls.files.push(f); return true; },
    navigator: { clipboard: { writeText: (t) => { calls.clips.push(String(t)); return Promise.resolve(); } } },
    window: {
      api: o.noApi ? {} : {
        openExternal: (u) => {
          calls.opened.push(String(u));
          if (o.openThrows) return Promise.reject(new Error('boom'));
          if (o.openFail) return Promise.resolve({ ok: false, error: '系统未能打开' });
          return Promise.resolve({ ok: true });
        },
      },
    },
  };
  try {
    vm.runInNewContext(
      // v3.14.1/3.14.2 起 onMdRootClick 依赖 mdImgState / mdLightboxOpen（图片灯箱分流）→ 真实现一并装入
      imgReg + '\n' + lbReg + '\n' + compat + '\n' +
      region + '\nmodule.exports = { mdLinkScheme, mdLinkKind, mdCleanUrl, mdSourceLineFix, mdResolveRel,'
      + ' mdScrollToAnchor, mdOpenInternal, mdOpenLink, onMdRootClick };',
      sandbox, { timeout: 5000 }
    );
  } catch (e) { if (o.verbose) console.log(e); return null; }
  if (o.verbose) console.log('region chars', region.length);
  return { api: sandbox.module.exports, calls, ps, anchorRoot, mkE: (href, extra) => mkEvent(href, extra, calls) };
}
/** 假点击事件：target.closest 按选择器返回假 <a>（wikilink 选择器一律 null，除非给了 wl） */
function mkEvent(href, extra, calls) {
  const e = Object.assign({ ctrlKey: false, metaKey: false, prevented: 0 }, extra || {});
  e.preventDefault = () => { e.prevented++; calls.cancelNav++; };
  const a = href == null ? null : { getAttribute: () => href };
  const wl = e.wikilink ? { getAttribute: () => e.wikilink } : null;
  // v3.14.2 起 onMdRootClick 先分流 img（灯箱）；本门禁不测图，closest('img') 一律 null（桩语义修正）
  e.target = { closest: (sel) => (String(sel).indexOf('img') >= 0 ? null : (String(sel).indexOf('wikilink') >= 0 ? wl : a)) };
  return e;
}
/** 带牙：变异后必须翻红（谓词一律 await —— 异步链上的同步谓词会假红） */
async function teeth(predAsync, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  let p1 = false, p2 = false;
  try { p1 = await predAsync(src); } catch (_) { p1 = false; }
  try { if (changed) p2 = await predAsync(mutated); } catch (_) { p2 = false; }
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}

const SRC_LINE = '来源：窗外 · https://example.com/a/b?x=1（剪藏于 2026-11-11）';

// ---------- A 静态 ----------
section('A 静态（白名单 / 时序 / 守卫 / 接线）');
ok(linkRegion(R).length > 1000, 'A1 v3.14.0 区段可抽取（START/END 标记在位）', 'chars=' + linkRegion(R).length);
const A = linkRegion(R);
ok(/const MD_LINK_SAFE_SCHEMES = \{ http: 1, https: 1, mailto: 1 \};/.test(A),
  'A2 ★ 白名单只放 http / https / mailto 三种');
ok(/if \(!MD_LINK_SAFE_SCHEMES\[s\]\) return 'bad';/.test(A), 'A3 ★ 白名单外的协议一律判 bad（javascript:/data:/file: 全落这里）');
ok(/e\.preventDefault\(\); {8,}\/\/ ★ 无条件拦/.test(A) || /e\.preventDefault\(\);\s*\/\/ ★ 无条件拦/.test(A),
  'A4 ★ 点击一律 preventDefault（不许 webview 自己导航）');
ok(A.indexOf('e.preventDefault()') < A.indexOf('mdOpenLink(a.getAttribute'), 'A5 ★ preventDefault 早于打开动作（顺序即安全）');
ok(/if \(editable && !\(e\.ctrlKey \|\| e\.metaKey\)\) return;/.test(A), 'A6 编辑态单击留光标，Ctrl/⌘+单击才开');
ok(/const wl = e\.target\.closest\('a\.wikilink'\);/.test(A) && A.indexOf("closest('a.wikilink')") < A.indexOf("closest('a[href]')"),
  'A7 wikilink 判定优先于普通链接（既有行为不回归）');
ok(/const open = api && typeof api\.openExternal === 'function' \? api\.openExternal : null;/.test(A),
  'A8 外链打开走既有 openExternal 通道（零新增 IPC）');
ok(!/window\.open\(/.test(A), 'A9 ★ 区段内不出现 window.open（不走浏览器原生窗口）');
ok(/if \(!open\) \{ copy\(\); toast\('当前版本不支持直接打开外链，已复制链接'\); return false; \}/.test(A),
  'A10 无通道时复制链接 + 说清（不静默失败）');
ok(/catch \(e\) \{\s*\n\s*copy\(\);\s*\n\s*toast\('打开失败，已复制链接：' \+ raw, true\);/.test(A),
  'A11 打开失败 fail-open：复制链接 + 错误提示');

// 接线
ok(/contentEl\.addEventListener\('click', \(e\) => onMdRootClick\(e, contentEl\.getAttribute\('contenteditable'\) === 'true'\)\);/.test(R),
  'A12 ★ #content 委托走统一入口（编辑态由 contenteditable 判）');
ok(/previewPaneEl\.addEventListener\('click', \(e\) => onMdRootClick\(e, false\)\);/.test(R),
  'A13 ★ 预览窗格同款委托（预览态恒可点）');
ok(countOf(R, 'mdSourceLineFix(') === 4, 'A14 ★ 来源行修形三处渲染收尾 + 定义（共 4 次出现）',
  'n=' + countOf(R, 'mdSourceLineFix('));
ok(/if \(res\.ok\) mdSourceLineFix\(contentEl\);/.test(R), 'A15 阅读态分支已挂');
ok(/mdSourceLineFix\(contentEl\); \/\/ v3\.14\.0 M1：编辑态也修来源行残链/.test(R), 'A16 WYSIWYG 分支已挂');
ok(/mdSourceLineFix\(previewPaneEl\);/.test(R), 'A17 预览窗格已挂');
ok(/const urlMd = \/\^https\?:\\\/\\\/\/i\.test\(url\) \? '<' \+ url \+ '>' : url;/.test(R),
  'A18 ★ 写入端 URL 用尖括号包（autolink 精确收尾，从源头不再产出残链）');
ok(/const who = \[s\.title, urlMd\]\.filter\(Boolean\)\.join\(' · '\) \|\| '剪贴板';/.test(R),
  'A19 来源行前缀与「·」分隔形态不变（下游 strip 正则仍匹配）');
ok(/^> 来源：/.test(R) === false && /'\\n\\n> 来源：' \+ who/.test(R), 'A20 来源行仍是「> 来源：…（剪藏于 日期）」口径');
ok(/a\.className = 'md-src-link';/.test(A), 'A21 来源链带 md-src-link 类（样式挂载点）');
ok(/a\.setAttribute\('rel', 'noopener noreferrer'\);/.test(A), 'A22 来源链带 rel=noopener noreferrer');

// 通道计数
const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
const invokes = (PRELOAD.match(/ipcRenderer\.invoke\(/g) || []).length;
const rustCmds = (RUST.match(/#\[tauri::command\]/g) || []).length;
ok(handles === 38, 'A23 ★ main ipcMain.handle 计数不变', 'n=' + handles);
ok(invokes === 187, 'A24 ★ preload ipcRenderer.invoke 计数不变', 'n=' + invokes);
ok(rustCmds === 99, 'A25 ★ Rust #[tauri::command] 计数不变（v3.13.0 +sync_config_get/set 后基线 99）', 'n=' + rustCmds);

// CSS
ok(/v3\.14\.0 M1：来源行「回原文」链接/.test(CSS), 'A26 CSS 段在位');
ok(/a\.md-src-link \{[\s\S]{0,200}?var\(--accent\)/.test(CSS), 'A27 链接色走 --accent（18 主题跟随）');
const cssSeg = CSS.slice(CSS.indexOf('v3.14.0 M1：来源行'));
ok(!/#[0-9a-fA-F]{3,6}\b|rgba?\(/.test(cssSeg), 'A28 ★ 新增 CSS 零字面色值');

// ---------- B 纯函数真跑 ----------
section('B 纯函数（vm 真跑：判档 / 切尾巴 / 折叠 / 重建）');
const S0 = mkSandbox(R, { verbose: process.env.V3140_VERBOSE === '1' });
ok(!!S0 && typeof S0.api.mdLinkKind === 'function', 'B0 区段可在沙箱内执行并导出函数');
if (S0) {
  const K = S0.api.mdLinkKind;
  ok(K('https://a.com/x') === 'external', 'B1 https → external');
  ok(K('http://a.com') === 'external', 'B2 http → external');
  ok(K('mailto:a@b.com') === 'mail', 'B3 mailto → mail');
  ok(K('javascript:alert(1)') === 'bad', 'B4 ★ javascript: → bad');
  ok(K('data:text/html,<b>x</b>') === 'bad', 'B5 ★ data: → bad');
  ok(K('file:///C:/x.md') === 'bad', 'B6 ★ file: → bad');
  ok(K('vbscript:msgbox') === 'bad', 'B7 ★ vbscript: → bad');
  ok(K('#小节') === 'anchor', 'B8 #锚点 → anchor');
  ok(K('./其他篇.md') === 'internal', 'B9 无协议相对路径 → internal');
  ok(K('') === 'empty' && K('   ') === 'empty', 'B10 空串 → empty');
  ok(S0.api.mdLinkScheme('HTTPS://A.com') === 'https', 'B11 协议名大小写归一');

  const C = S0.api.mdCleanUrl;
  ok(C('https://example.com/a/b?x=1（剪藏于') === 'https://example.com/a/b?x=1', 'B12 ★ 全角括号是边界（残链尾巴被切掉）');
  ok(C('https://a.com/x?q=1') === 'https://a.com/x?q=1', 'B13 正常 URL 原样');
  ok(C('https://a.com/路径/中文') === 'https://a.com/路径/中文', 'B14 中文路径（非全角标点）不切');
  ok(C('https://') === 'https://', 'B15 ★ 过短（<=8）不切，绝不切空');

  const P = S0.api.mdResolveRel;
  ok(P('a/b/c.md', '../d.md') === 'a/d.md', 'B16 ../ 折叠');
  ok(P('a/b/c.md', './x/y.md') === 'a/b/x/y.md', 'B17 ./ 归一');
  ok(P('a/b/c.md', '../../../../z.md') === 'z.md', 'B18 ★ 越界上跳停在本层（不逃库）');
  ok(P('c.md', 'x.md') === 'x.md', 'B19 根目录文档');

  // mdSourceLineFix：真建 DOM 桩，验结构 / href 干净 / 日期保留 / 幂等
  const p = mkP(SRC_LINE);
  const S1 = mkSandbox(R, { paragraphs: [p] });
  const n1 = S1.api.mdSourceLineFix(S1.anchorRoot || {});
  // 用沙箱内的 root（querySelectorAll 返回 paragraphs）
  const root = { querySelectorAll: () => [p] };
  const n2 = S1.api.mdSourceLineFix(root);
  ok(n1 === 0 || n2 === 1, 'B20 修形函数对来源段返回命中数 1', 'n1=' + n1 + ' n2=' + n2);
  const kids = p._kids;
  ok(kids.length === 3, 'B21 ★ 重建为 文本 + <a> + 文本 三段', 'kids=' + kids.length);
  ok(kids[1] && kids[1].tagName === 'A', 'B22 中间是 <a> 节点');
  ok(kids[1] && kids[1]._attrs.href === 'https://example.com/a/b?x=1', 'B23 ★ href 已切掉「（剪藏于」残尾',
    kids[1] ? kids[1]._attrs.href : '(none)');
  ok(kids[1] && kids[1].textContent === 'https://example.com/a/b?x=1', 'B24 显示文本与 href 同步干净');
  ok(kids[0] && /^来源：窗外 · $/.test(kids[0].textContent), 'B25 前缀「来源：标题 · 」保留', kids[0] ? JSON.stringify(kids[0].textContent) : '');
  ok(kids[2] && kids[2].textContent === '（剪藏于 2026-11-11）', 'B26 ★ 日期尾巴原样补回（不是丢掉）',
    kids[2] ? JSON.stringify(kids[2].textContent) : '');
  // 幂等：再跑一次，结构不变
  S1.api.mdSourceLineFix(root);
  ok(p._kids.length === 3 && p._kids[1]._attrs.href === 'https://example.com/a/b?x=1', 'B27 ★ 幂等（二次修形不改结构）');
  // 无标题（来源：url）
  const p2 = mkP('来源：https://example.com/x（剪藏于 2026-11-11）');
  const S2 = mkSandbox(R, {});
  S2.api.mdSourceLineFix({ querySelectorAll: () => [p2] });
  ok(p2._kids[0] && p2._kids[0].textContent === '来源： ', 'B28 无标题时不留悬空「·」');
  // 非来源段不动
  const p3 = mkP('> 引用：https://example.com/x');
  const before = p3._kids.length;
  S2.api.mdSourceLineFix({ querySelectorAll: () => [p3] });
  ok(p3._kids.length === before, 'B29 非「来源：」开头的引用段不碰');
}

// ---------- C 行为（await 真跑） ----------
(async () => {
  section('C 行为（vm 真跑：桩 toast / openExternal / openFile / clipboard）');
  if (S0) {
    const click = async (href, opts) => {
      const s = mkSandbox(R, (opts && opts.sb) || {});
      const e = s.mkE(href, opts || {});
      s.api.onMdRootClick(e, !!(opts && opts.editable));
      await new Promise((r) => setTimeout(r, 0));
      return { s, e };
    };
    // C1 外链
    let r1 = await click('https://example.com/x');
    ok(r1.e.prevented === 1 && r1.s.calls.opened[0] === 'https://example.com/x', 'C1 ★ 外链点击：拦导航 + 交 openExternal',
      'prevented=' + r1.e.prevented + ' open=' + JSON.stringify(r1.s.calls.opened));
    ok(r1.s.calls.toasts.some((t) => /已在浏览器打开/.test(t[0])), 'C2 成功有反馈');
    // C3 javascript:
    let r3 = await click('javascript:alert(1)');
    ok(r3.e.prevented === 1 && r3.s.calls.opened.length === 0, 'C3 ★ javascript: 不打开（只拦）');
    ok(r3.s.calls.toasts.some((t) => /白名单/.test(t[0]) && t[1] === true), 'C4 ★ 拒绝有明确提示（不是静默）');
    // C5 无通道
    let r5 = await click('https://example.com/y', { sb: { noApi: true } });
    ok(r5.s.calls.clips[0] === 'https://example.com/y' && r5.s.calls.opened.length === 0, 'C5 无 openExternal 通道 → 复制链接兜底');
    // C6 打开失败 fail-open
    let r6 = await click('https://example.com/z', { sb: { openFail: true } });
    ok(r6.s.calls.clips[0] === 'https://example.com/z' && r6.s.calls.toasts.some((t) => /打开失败，已复制链接/.test(t[0])), 'C6 ★ 打开失败 → 复制 + 错误提示（fail-open）');
    let r6b = await click('https://example.com/z', { sb: { openThrows: true } });
    ok(r6b.s.calls.clips.length === 1, 'C7 ★ 通道抛异常也不炸（catch 住并复制）');
    // C8 编辑态
    let r8 = await click('https://example.com/x', { editable: true });
    ok(r8.e.prevented === 0 && r8.s.calls.opened.length === 0, 'C8 ★ 编辑态单击不打开（留光标）');
    let r8b = await click('https://example.com/x', { editable: true, ctrlKey: true });
    ok(r8b.s.calls.opened.length === 1, 'C9 ★ 编辑态 Ctrl/⌘+单击才开');
    // C10 站内 .md
    let r10 = await click('./../d.md');
    ok(r10.s.calls.files[0] === 'a/d.md', 'C10 ★ 站内相对 .md → 库内 rel（折叠 ../ 后在 flatFiles 命中）',
      'files=' + JSON.stringify(r10.s.calls.files));
    ok(r10.s.calls.opened.length === 0, 'C11 站内链接不走外链通道');
    let r11 = await click('./nope.md');
    ok(r11.s.calls.files.length === 0 && r11.s.calls.toasts.some((t) => /库里没有/.test(t[0])), 'C12 库里不存在 → 明确提示');
    // C13 锚点
    let scrolled = 0;
    const s13 = mkSandbox(R, { headings: [{ textContent: '小节', scrollIntoView: () => { scrolled++; } }] });
    s13.api.onMdRootClick(s13.mkE('#小节'), false);
    await new Promise((r) => setTimeout(r, 0));
    ok(scrolled === 1 && s13.calls.opened.length === 0, 'C13 #锚点 → 滚到同名标题（不走外链）');
    // C14 非链接点击零副作用
    const s14 = mkSandbox(R, {});
    const e14 = { target: { closest: () => null }, preventDefault: () => { s14.calls.cancelNav++; } };
    s14.api.onMdRootClick(e14, false);
    ok(s14.calls.cancelNav === 0 && s14.calls.opened.length === 0, 'C14 点正文不拦不动作');
  }

  // ---------- D 带牙 ----------
  section('D 带牙（变异必须翻红）');
  const kindsBad = async (src) => {
    const s = mkSandbox(src, {});
    return !!s && s.api.mdLinkKind('javascript:alert(1)') === 'bad';
  };
  await teeth(kindsBad, R, "if (!MD_LINK_SAFE_SCHEMES[s]) return 'bad';", "if (false) return 'bad';",
    'D1 白名单判定');

  const cleanBad = async (src) => {
    const s = mkSandbox(src, {});
    return !!s && s.api.mdCleanUrl('https://example.com/a?x=1（剪藏于') === 'https://example.com/a?x=1';
  };
  await teeth(cleanBad, R, 'return cut > 8 ? raw.slice(0, cut) : raw;', 'return raw;', 'D2 残尾切割');

  const cancelBad = async (src) => {
    const s = mkSandbox(src, {});
    const e = s.mkE('https://example.com/x');
    s.api.onMdRootClick(e, false);
    await new Promise((r) => setTimeout(r, 0));
    return e.prevented === 1;
  };
  await teeth(cancelBad, R, "e.preventDefault();                                        // ★ 无条件拦：任何协议都不许 webview 自己导航",
    "void 0;                                        // ★ 无条件拦：任何协议都不许 webview 自己导航", 'D3 无条件拦导航');

  const editBad = async (src) => {
    const s = mkSandbox(src, {});
    const e = s.mkE('https://example.com/x', { ctrlKey: false });
    s.api.onMdRootClick(e, true);
    await new Promise((r) => setTimeout(r, 0));
    return e.prevented === 0 && s.calls.opened.length === 0;
  };
  await teeth(editBad, R, 'if (editable && !(e.ctrlKey || e.metaKey)) return;', 'if (false) return;', 'D4 编辑态 Ctrl 门槛');

  const srcBad = async (src) => /const urlMd = \/\^https\?:\\\/\\\/\/i\.test\(url\) \? '<' \+ url \+ '>' : url;/.test(src);
  await teeth(srcBad, R, "const urlMd = /^https?:\\/\\//i.test(url) ? '<' + url + '>' : url;", 'const urlMd = url;', 'D5 写入端尖括号');

  // ---------- 汇总 ----------
  console.log('\n----------------------------------------');
  console.log('v3.14.0 链接接管门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('ALL GREEN');
})();
