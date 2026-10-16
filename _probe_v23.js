/* _probe_v23.js —— renderer.js/styles.css v2.3 渲染层探针（node:vm + DOM stub）
   手法沿用 _probe_v22.js。断言口径以 docs/v2/06-UI规范-图床与同步.md §15 为准（D18）：
   ① 18 套主题变量齐 + group 分组 ② A2 四 Tab（id=account/image/sync/advanced）字段零遗漏/
      角标两态/跨 Tab 指路/Tab 记忆/切 Tab 失焦保存 ③ A3 --font-ui 生效层
   ④ 动效区字面量零容忍扫描 ⑤ B1-B8 行为契约（VT 取消重扩散/inFlight 静默/落条/reduced-motion 闸）。
   环境注意：sandbox 注入 AnimationEvent（走异步动效分支）；startViewTransition/matchMedia 为可观测 stub。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));

// ---------- Part A：静态扫描（styles.css / renderer.js / index.html 源码） ----------
console.log('\n--- A. 静态扫描：动效区字面量零容忍（§15.2.0） ---');
const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const beginMark = 'v2.3 动效区 begin';
const endMark = 'v2.3 动效区 end';
const bi = css.indexOf(beginMark), ei = css.indexOf(endMark);
ok(bi >= 0 && ei > bi, 'styles.css 存在 v2.3 动效区 begin/end 标记');
const zone = bi >= 0 ? css.slice(bi, ei) : '';

// 时长/缓动/裸色值字面量扫描（V3 沈核强化：豁免精确到单条，不做「区内任意即豁免」）
// ① 0s 豁免 = reduced-motion 全局闸整行（精确匹配后从扫描区剔除，并断言其 0s 计数=2）
const gateRe = /body\[data-reduced-motion\]\s*\*\s*\{\s*transition-duration:\s*0s !important;\s*animation-duration:\s*0s !important;\s*\}/;
const gate = zone.match(gateRe);
ok(!!gate, 'reduced-motion 全局闸选择器与 0s !important 存在');
ok(!!gate && (gate[0].match(/\b0s\b/g) || []).length === 2,
  '全局闸 0s 计数 = 2（豁免精确锚定该行，其余位置的 0s 均判违规）');
// ② v2.3.1 M1：on-accent 前景已变量化，动效区内 #fff 裸色值归零（原先例不再需要）
const toastOnAccent = zone.match(/#toast \.toast-item \{[^}]*color:\s*var\(--on-accent\);/);
ok(!!toastOnAccent, '#toast .toast-item 前景走 var(--on-accent)（on-accent 变量化，非裸 #fff）');
const fffCount = (zone.match(/#fff\b/gi) || []).length;
ok(fffCount === 0, '动效区 #fff 总计数 = 0（裸色值零容忍，on-accent 已全变量化）', 'count=' + fffCount);
// 剔除 0s 全局闸豁免后做全量扫描（#fff 豁免已随 M1 变量化取消）
const zoneScan = gate ? zone.replace(gateRe, '') : zone;
const declRe = /(?:transition|animation)[a-z-]*\s*:\s*([^;]+);/g;
let badDecls = [];
let m;
while ((m = declRe.exec(zoneScan))) {
  // 先剔除 var(...) 引用再查字面量（--ease-out 等变量名含 ease 字样，不能裸查）
  const v = m[1].replace(/var\([^)]*\)/g, '');
  if (/(?:\d+(?:\.\d+)?)m?s\b/.test(v)) badDecls.push(m[1].trim());
  if (/\bease(?:-in|-out)?\b|\blinear\b|cubic-bezier\(/.test(v)) badDecls.push(m[1].trim());
}
ok(badDecls.length === 0, '动效区 transition/animation 声明零字面量时长与缓动（全走 var）',
  badDecls.length ? '违规: ' + badDecls.slice(0, 3).join(' | ') : '');
let badColors = [];
for (const mm of zoneScan.matchAll(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/g)) badColors.push(mm[0].toLowerCase());
ok(badColors.length === 0, '动效区零裸色值（on-accent 全变量化，无任何裸色值）',
  badColors.length ? '违规: ' + badColors.slice(0, 3).join(' | ') : '');
ok(/--motion-fast:\s*120ms/.test(zone) && /--motion-press:\s*60ms/.test(zone)
  && /--motion-normal:\s*200ms/.test(zone) && /--motion-slow:\s*300ms/.test(zone)
  && /--motion-theme:\s*400ms/.test(zone),
  '五档动效时长变量定义（fast120/press60/normal200/slow300/theme400，§15.2.0 修正 #1）');
ok(/--ease-out:\s*cubic-bezier/.test(zone) && /--ease-inout:\s*cubic-bezier/.test(zone),
  '两条缓动变量定义');

console.log('\n--- A2. 静态扫描：三主题与 --font-ui（§15.1 / §15.2.0） ---');
for (const id of ['mo', 'zhi', 'yan']) {
  const bm = css.match(new RegExp("body\\[data-theme='" + id + "'\\]\\s*\\{([\\s\\S]*?)\\n\\}"));
  const vars = bm ? [...bm[1].matchAll(/--([a-z-]+):/g)].map((x) => x[1]) : [];
  const need = ['bg', 'panel', 'line', 'text', 'text-dim', 'accent', 'accent-soft',
    'danger', 'quote-bg', 'danger-bg', 'shadow'];
  const missing = need.filter((k) => !vars.includes(k));
  ok(bm && missing.length === 0, `body[data-theme='${id}'] 11+ 变量齐备`,
    missing.length ? '缺: ' + missing.join(',') : vars.length + ' 项');
  const bmW = bm ? bm[1].match(/--warning(-bg)?:/g) || [] : [];
  ok(bmW.length >= 2, `body[data-theme='${id}'] 含 --warning/--warning-bg 对`);
}
// v2.3.1 M1 根治：按主题点名的 button.primary 单点例外已删除，收敛为 --on-accent 统一法则
ok(!/body\[data-theme='[a-z]+'\]\s*button\.primary\s*\{/.test(css),
  '墨主题 primary 单点例外已删除（无按主题点名的 button.primary 字色覆盖）');
ok(/body\[data-theme='mo'\]\s*\{[\s\S]*?--on-accent:\s*#0A0A0A/.test(css),
  '墨主题块内定义 --on-accent: #0A0A0A（浅 accent 深字，替代原单点例外）');
ok(/--font-ui:\s*"Microsoft YaHei",\s*"PingFang SC",\s*"Noto Sans SC",\s*sans-serif/.test(css),
  '--font-ui = 雅黑优先三族栈（A3）');
ok(/--font-head-fallback:\s*"Source Han Sans CN VF"/.test(css),
  '--font-head-fallback 保留思源黑体（正文标题不被 A3 波及）');
ok((css.match(/var\(--font-head,\s*var\(--font-head-fallback,\s*var\(--font-ui\)\)\)/g) || []).length >= 2,
  '正文标题两处 fallback 链（#content 与 .preview-pane 的 h1-h3）');

console.log('\n--- A3. 静态扫描：THEMES group 分组与新三套（§15.1.3 / D17） ---');
const rjs = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const tm = rjs.match(/const THEMES = \[([\s\S]*?)\n\];/);
ok(!!tm, 'renderer.js THEMES 数组可解析');
const themeObjs = tm ? [...tm[1].matchAll(/\{[^{}]*id:\s*'([^']+)'[^{}]*\}/g)].map((x) => x[0]) : [];
const themeIds = themeObjs.map((s) => (s.match(/id:\s*'([^']+)'/) || [])[1]);
ok(themeIds.length === 18, 'THEMES 共 18 套', themeIds.join(','));
ok(themeObjs.every((s) => /group:\s*'(basic|classic|neutral)'/.test(s)), '18 套全部带 group 字段');
const gc = { basic: 0, classic: 0, neutral: 0 };
for (const s of themeObjs) gc[(s.match(/group:\s*'(\w+)'/) || [])[1]]++;
ok(gc.basic === 7 && gc.classic === 8 && gc.neutral === 3, '分组计数 basic7/classic8/neutral3',
  JSON.stringify(gc));
const moS = themeObjs.find((s) => /id:\s*'mo'/.test(s)) || '';
const zhiS = themeObjs.find((s) => /id:\s*'zhi'/.test(s)) || '';
const yanS = themeObjs.find((s) => /id:\s*'yan'/.test(s)) || '';
ok(/group:\s*'neutral'/.test(moS) && /#E8756A/.test(moS), '墨：neutral 组 + 朱砂 dot #E8756A');
ok(/tag:\s*'纯白'/.test(zhiS), '纸：副标注 tag 纯白');
// V4（沈核强化）：panel/text 取值逐字段相等校验（非「含 panel 字样」子串存在性），
// 规范期望值 = 06 §15.1.1 三主题定稿；并双源核对 styles.css 三主题块（防 THEMES 与 CSS 漂移）
const SPEC_PANEL_TEXT = {
  mo:  { panel: '#161616', text: '#EDEDED' },
  zhi: { panel: '#F7F7F6', text: '#1F1F1F' },
  yan: { panel: '#EBEAE7', text: '#262523' },
};
for (const [tid, exp, src] of [['mo', SPEC_PANEL_TEXT.mo, moS], ['zhi', SPEC_PANEL_TEXT.zhi, zhiS], ['yan', SPEC_PANEL_TEXT.yan, yanS]]) {
  const gp = (src.match(/panel:\s*'([#0-9A-Fa-f]+)'/) || [])[1];
  const gt = (src.match(/text:\s*'([#0-9A-Fa-f]+)'/) || [])[1];
  ok(gp === exp.panel && gt === exp.text,
    `${tid} THEMES panel/text = §15.1.1 规范值`, `${gp || '?'} / ${gt || '?'}`);
  const cb = css.match(new RegExp("body\\[data-theme='" + tid + "'\\]\\s*\\{([\\s\\S]*?)\\n\\}"));
  const cp = cb ? (cb[1].match(/--panel:\s*(#[0-9A-Fa-f]+)/) || [])[1] : '';
  const ct = cb ? (cb[1].match(/--text:\s*(#[0-9A-Fa-f]+)/) || [])[1] : '';
  ok(cp === exp.panel && ct === exp.text,
    `${tid} styles.css --panel/--text 与规范一致（THEMES↔CSS 不漂移）`, `${cp || '?'} / ${ct || '?'}`);
}
ok(!/traditional/.test(tm[1]), '旧 traditional 标志已移除（group 取代）');

console.log('\n--- A4. 静态扫描：index.html 结构（B8 分段控件 / B5 toast 容器） ---');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
ok(/<div id="mode-seg" class="mode-seg" data-mode="preview"/.test(html), '#mode-seg 分段控件存在（初始 preview）');
ok(/id="btn-mode-preview"/.test(html) && /id="btn-mode-edit"/.test(html) && /id="btn-mode-markdown"/.test(html) && /class="mode-thumb"/.test(html),
  '三枚 mode-opt（编辑 / 预览 / Markdown）与 mode-thumb 存在'); // v2.19 B7：read→preview 改名 + 新增 markdown 档
ok(!/id="btn-mode"/.test(html), '旧 btn-mode 单按钮已移除');
ok(/<div id="toast" class="toast-stack"><\/div>/.test(html), '#toast 为 toast-stack 堆叠容器（无 hidden 初始态）');

console.log('\n--- A5. 静态扫描：B1-B8/A2 关键选择器 ---');
const has = (re, label) => ok(re.test(zone), label);
has(/button:hover:where\(:not\(\.primary\)\):where\(:not\(\.active\)\):where\(:not\(:disabled\)\)/, 'B1 hover 叠加 :not(.primary)/:not(.active) 守卫（:where 归零特异度，S1）');
ok(/\.cal-day:hover:not\(\.today\)\s*\{\s*background:\s*var\(--accent-soft\);\s*\}/.test(css),
  'S1 延伸：日历 hover 排除 .today（today 保持 accent 底，on-accent 前景不落 accent-soft）');
has(/button:active:not\(:disabled\)\s*\{\s*transform:\s*scale\(0\.97\)/, 'B1 按压 scale(0.97)');
has(/\.item::after[\s\S]*?box-shadow:[\s\S]*?opacity:\s*0/, 'B2 阴影烘焙 ::after（动画走 opacity）');
// v2.9 P4 块 C 在清悬停规则里追加了通道归零（--card-ty / --card-sc），transform 不再紧跟 `{`：
// 正则放宽到「块内出现 transform: none」（旧写法钉死开头 → 否则必假失败）。
has(/\.is-scrolling \.item\s*\{[^}]*transform:\s*none/, 'B2 滚动中清悬停（含 P4 通道归零）');
has(/\.doc-enter > \.doc-title[\s\S]*?\.doc-enter > \*:not\(\.doc-title\)/, 'B3 标题先起/正文延迟级联');
has(/\.modal-mask\.is-closing\s*\{\s*animation:\s*mask-out/, 'B4 遮罩关闭 mask-out');
has(/transform-origin:\s*var\(--origin-x,\s*50%\)\s*var\(--origin-y,\s*100%\)/, 'B4 transform-origin 变量化');
has(/#toast \.toast-item\.error\s*\{\s*background:\s*var\(--danger\)/, 'B5 错误条 danger 底');
has(/#toast \.toast-item\.is-leaving\s*\{\s*animation:\s*toast-out/, 'B5 is-leaving 淡出');
has(/::view-transition-old\(root\)\s*\{\s*animation:\s*none;\s*\}/, 'B6 旧快照 animation:none');
has(/clip-path:\s*circle\(0px at var\(--vt-x, 50%\)\s+var\(--vt-y, 50%\)\)/, 'B6 圆形扩散 from 契约');
has(/\.list-indicator\.no-anim\s*\{\s*transition:\s*none;\s*\}/, 'B7 no-anim 无过渡定位');
has(/\.mode-seg\[data-mode='preview'\]\s*\.mode-thumb\s*\{\s*transform:\s*translateX\(calc\(100% \+ 2px\)\)/,
  'B8/B7 thumb translateX(calc(100% + 2px))（只动 transform；v2.19 B7 三段位序 preview=中位）');
has(/\.mode-seg\[data-mode='markdown'\]\s*\.mode-thumb\s*\{\s*transform:\s*translateX\(calc\(200% \+ 4px\)\)/,
  'v2.19 B7 thumb 第三位 markdown translateX(calc(200% + 4px))');
has(/\.mode-seg \.mode-thumb[\s\S]*?background:\s*var\(--bg\);/, 'B8 thumb 用 var(--bg)（修正 #7）');
has(/\.sync-tab \.tab-dot\s*\{[\s\S]*?background:\s*var\(--warning\)/, 'A2 角标默认 warning 态');
has(/\.sync-tab \.tab-dot\.ok\s*\{\s*background:\s*var\(--accent\);\s*\}/, 'A2 角标 ok 态 accent');
has(/\.tab-indicator\.no-anim\s*\{\s*transition:\s*none;\s*\}/, 'A2 指示条复用 no-anim 模式');
has(/\.sync-tabpane\[hidden\]\s*\{\s*display:\s*none;\s*\}/, 'A2 pane 隐藏用 [hidden]');
has(/@keyframes tab-in\s*\{\s*from\s*\{\s*opacity:\s*0;\s*\}\s*\}/, 'A2 Tab 切换 120ms 单向淡入（修正 #4）');
has(/\.hint-link\s*\{/, 'A2 跨 Tab 指路 .hint-link');

// ---------- Part B：行为级（node:vm + DOM stub） ----------
console.log('\n--- B. 行为级探针（vm 环境） ---');
function makeStyle() {
  return {
    props: {},
    setProperty(k, v) { this.props[k] = v; },
    getPropertyValue(k) { return this.props[k] || ''; },
    removeProperty(k) { delete this.props[k]; },
  };
}
const listeners = new Map();
function addListener(el, ev, fn) {
  if (!listeners.has(el)) listeners.set(el, new Map());
  const mm = listeners.get(el);
  if (!mm.has(ev)) mm.set(ev, []);
  mm.get(ev).push(fn);
}
function fire(el, ev, evt) {
  const mm = listeners.get(el);
  if (!mm || !mm.has(ev)) return;
  evt = evt || {};
  evt.stopPropagation = evt.stopPropagation || (() => { evt.__stopped = true; });
  evt.preventDefault = evt.preventDefault || (() => {});
  evt.target = evt.target || el;
  for (const fn of mm.get(ev)) fn(evt);
}
function makeEl(tag) {
  tag = tag || 'div';
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    dataset: {},
    style: makeStyle(),
    get className() { return [...this.classList._s].join(' '); },
    set className(v) { this.classList._s = new Set(String(v).split(/\s+/).filter(Boolean)); },
    classList: {
      _s: new Set(),
      add(...cs) { cs.forEach((c) => this._s.add(c)); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    _text: '', _html: '',
    appendChild(c) {
      el.__removeChild = el.__removeChild || ((x) => {
        const i = el.children.indexOf(x);
        if (i >= 0) el.children.splice(i, 1);
      });
      el.children.push(c); c.parentNode = el; return c;
    },
    insertBefore(c) { el.children.push(c); c.parentNode = el; return c; },
    remove() { if (el.parentNode && el.parentNode.__removeChild) el.parentNode.__removeChild(el); },
    querySelectorAll(sel) {
      if (sel.startsWith('#')) {
        const want = sel.slice(1); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.id === want) out.push(c); walk(c); } })(el);
        return out;
      }
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      if (/^[a-z][a-z0-9]*$/i.test(sel)) { // 标签选择器（B3：h1.doc-title 断言需要）
        const want = sel.toUpperCase(); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.tagName === want) out.push(c); walk(c); } })(el);
        return out;
      }
      if (!cls) {
        // v2.6 D8：单属性选择器支持（[data-act="x"] / [data-rel="y"]），FAB 环形落位断言需要
        const am = sel.match(/^\[data-([a-z-]+)="([^"]*)"\]$/i);
        if (am) {
          const key = am[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          const out = [];
          (function walk(n) { for (const c of n.children || []) { if (c.dataset && String(c.dataset[key]) === am[2]) out.push(c); walk(c); } })(el);
          return out;
        }
        return [];
      }
      const need = cls.split('.');
      const out = [];
      (function walk(n) { for (const c of n.children || []) { if (c.classList && need.every((k) => c.classList.contains(k))) out.push(c); walk(c); } })(el);
      return out;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    addEventListener(ev, fn) { addListener(el, ev, fn); },
    removeEventListener() {},
    focus() { el.__focused = true; },
    select() {},
    click() { fire(el, 'click', {}); },
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); this.children = []; },
    get innerHTML() { return this._html; },
    set innerHTML(v) {
      this._html = String(v);
      this.children = [];
      // 为带 class 的标签生成占位子节点（含标签名，B3 h1 断言需要）
      const re = /<([a-z][a-z0-9]*)([^>]*)>/g; let mm;
      while ((mm = re.exec(v))) {
        const c = makeEl(mm[1]);
        const cm = /class="([^"]+)"/.exec(mm[2]);
        if (cm) c.classList.add(...cm[1].split(/\s+/));
        c._fromHtml = true;
        el.children.push(c);
      }
    },
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }; },
    scrollIntoView() { el.__scrolled = true; },
    setAttribute() {}, getAttribute() { return null; },
    disabled: false, value: '', checked: false, open: false, title: '', tabIndex: 0,
  };
  return el;
}
const ids = {};
function elById(id) {
  if (!ids[id]) { ids[id] = makeEl('div'); ids[id].id = id; }
  return ids[id];
}

// ---------- window.api stub ----------
const apiCalls = [];
let script = null;
const apiStub = {};
const API_METHODS = ['getSettings', 'setSettings', 'listLibraries', 'addLibrary', 'removeLibrary', 'setActiveLibrary', 'renameLibrary', 'listTree', 'listExcerpts', 'searchFulltext', 'listTemplates', 'createFromTemplate', 'readFile', 'previewFile', 'pickBackground', 'writeFile', 'createEntry', 'renameEntry', 'deleteEntry', 'moveEntry', 'exportHtml', 'exportPdf', 'onExcerptsChanged', 'onAppNotice', 'appendDiag', 'setTitleBarOverlay', 'toggleFullscreen', 'onFullscreenChanged', 'getSyncConfig', 'setSyncConfig', 'setSyncToken', 'clearSyncToken', 'setSyncPassword', 'clearSyncPassword', 'testSyncConnection', 'syncNow', 'getSyncStatus', 'getSyncHistory', 'resolveConflict', 'uploadImage', 'uploadImageFromDataUrl', 'listImageRepo'];
for (const mm of API_METHODS) {
  apiStub[mm] = (...args) => {
    apiCalls.push({ name: mm, args });
    return Promise.resolve(script ? script(mm, args) : { ok: true, data: {} });
  };
}
const DEFAULT_SETTINGS = {
  // ★ 故意用**旧值** 'read'：模拟老用户磁盘上的 settings.json。renderer 启动走
  //   `mode = normalizeMode(settings.mode)` → 'preview'，故 B0 断言 `dataset.mode === 'preview'`
  //   就是 normalizeMode 向后兼容的**真覆盖**（v2.19 B7）。**请勿「顺手统一」改成 'preview'**，改了等于删掉这条迁移测试。
  theme: 'paper', fontSize: 16, lineHeight: 2, mode: 'read', sidebarView: 'tree', syntaxHelp: true, scroll: {},
  tagSelection: {}, readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, previewOn: false,
  panelSections: { theme: true, font: true, reader: true, bg: true },
  // v2.3 D16：主进程默认值（渲染层探针同步注入）
  reducedMotion: false, syncDialogTab: 'account',
};
let SETTINGS_OVERRIDE = {};
apiStub.getSettings = () => { apiCalls.push({ name: 'getSettings' }); return Promise.resolve(Object.assign({}, DEFAULT_SETTINGS, SETTINGS_OVERRIDE)); };
apiStub.setSettings = (patch) => { apiCalls.push({ name: 'setSettings', args: [patch] }); return Promise.resolve(patch); };
apiStub.listLibraries = () => {
  apiCalls.push({ name: 'listLibraries' });
  return Promise.resolve({
    libraries: [{ id: 'lib-1', name: '库一', path: 'D:/a', exists: true }],
    activeId: 'lib-1',
  });
};
apiStub.listTree = () => Promise.resolve({ tree: [], flat: [], library: { id: 'lib-1', name: '库一', path: 'D:/a', exists: true } });
let EX_ITEMS = [
  { file: 'a.md', name: 'a.md', title: '文档A', type: '甲', date: '2026-09-20' },
  { file: 'b.md', name: 'b.md', title: '文档B', type: '甲', date: '2026-09-20' },
];
apiStub.listExcerpts = () => Promise.resolve({ items: EX_ITEMS });
apiStub.listTemplates = () => Promise.resolve([]);
apiStub.onExcerptsChanged = () => {};
apiStub.onAppNotice = () => {};
apiStub.readFile = (rel) => Promise.resolve({ ok: true, raw: '# 标题\n\n正文段落', html: '<h1>标题</h1><p class="doc-body">正文段落</p>' });
apiStub.setTitleBarOverlay = (args) => { apiCalls.push({ name: 'setTitleBarOverlay', args: [args] }); return Promise.resolve({ ok: true }); };

// ---------- 可观测 stub：matchMedia / startViewTransition ----------
let REDUCE_SYS = false; // 系统 prefers-reduced-motion 模拟值
const MM_LISTENERS = []; // prefers-reduced-motion 的 change 监听器（C 段触发）
const VT = { calls: 0, skips: 0, lastCb: null };

const sandbox = {
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  process,
  navigator: { clipboard: { writeText: async () => {} } },
  FileReader: class { readAsDataURL() {} },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  document: {
    documentElement: makeEl('html'),
    getElementById: elById,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ text: t }),
    addEventListener(ev, fn) { addListener('document', ev, fn); },
    removeEventListener() {},
    body: makeEl('body'),
    activeElement: null,
    startViewTransition(cb) { VT.calls++; VT.lastCb = cb; cb(); return { skipTransition() { VT.skips++; } }; },
  },
  window: {
    addEventListener(ev, fn) { addListener('window', ev, fn); },
    removeEventListener() {},
    innerWidth: 1400, innerHeight: 900,
    matchMedia: () => ({ get matches() { return REDUCE_SYS; }, addEventListener(ev, fn) { if (ev === 'change') MM_LISTENERS.push(fn); }, removeEventListener() {}, addListener() {}, removeListener() {} }),
    api: apiStub,
    AnimationEvent: function AnimationEvent() {},
  },
  localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
};
sandbox.window.document = sandbox.document;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

elById('reader').clientWidth = 900;
elById('ctx-menu').offsetWidth = 180;
elById('ctx-menu').offsetHeight = 100;
['modal-mask', 'toc-panel', 'insert-panel', 'ctx-menu', 'cal-panel', 'shortcut-panel']
  .forEach((id) => elById(id).classList.add('hidden'));

const code = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
try {
  vm.runInContext(code, sandbox, { filename: 'renderer.js' });
  ok(true, 'renderer.js 在 vm 环境完整加载');
} catch (e) {
  ok(false, 'renderer.js 加载失败: ' + e.message);
  process.exit(1);
}

const F = (name) => sandbox[name];

(async () => {
  await sleep(40); // 等 init 跑完

  // ================= B0：初始态 =================
  console.log('\n--- B0 初始态（reduced-motion 闸默认关 / 分段控件初始 preview） ---');
  ok(F('motionReduce')() === false, 'motionReduce()=false（手动关=跟随系统，系统未开）');
  ok(sandbox.document.body.dataset.reducedMotion === undefined, 'body 无 data-reduced-motion');
  ok(elById('mode-seg').dataset.mode === 'preview' && elById('btn-mode-preview').classList.contains('active'),
    '分段控件初始 preview + 预览钮 active'); // v2.19 B7：默认档 read→preview
  ok(elById('btn-mode-edit').classList.contains('active') === false, '编辑钮非 active');
  ok(elById('btn-mode-markdown').classList.contains('active') === false, 'Markdown 钮非 active'); // v2.19 B7：新档默认非 active

  // ================= B8：分段滑块 inFlight =================
  console.log('\n--- B8 分段滑块（§15.4） ---');
  // 无文档 → requestMode('edit') toast 提示不静默
  apiCalls.length = 0;
  await F('requestMode')('edit');
  const t1 = elById('toast').querySelectorAll('.toast-item');
  ok(t1.length >= 1 && (t1[t1.length - 1]._text || '').indexOf('先选一篇文档') >= 0,
    '无文档进编辑 → toast 提示（不静默）', t1.length ? t1[t1.length - 1]._text : '');
  ok(elById('mode-seg').dataset.mode === 'preview', '无文档模式不变'); // v2.19 B7：read→preview
  // 打开一篇文档
  await F('openFile')('a.md');
  await sleep(10);
  // inFlight：AnimationEvent 已注入 → 解锁走 200ms；期间再请求 → 静默忽略
  const p1 = F('requestMode')('edit');
  const p2 = F('requestMode')('preview'); // 在第一次动画窗口内 → 被忽略
  await p1; await p2;
  ok(elById('mode-seg').dataset.mode === 'edit', 'inFlight 期间的第二次请求被静默忽略（仍为 edit）');
  ok(elById('btn-mode-edit').classList.contains('active') && elById('btn-mode-preview').classList.contains('active') === false,
    '编辑钮 active / 预览钮非 active');
  await sleep(250); // 等 200ms 解锁
  await F('requestMode')('preview');
  ok(elById('mode-seg').dataset.mode === 'preview', '解锁后可正常切回 preview'); // v2.19 B7：read→preview
  // v2.19 B7：新增 Markdown 档可达（requestMode('markdown') → data-mode=markdown + 钮 active）
  await sleep(250); // 等上一次切换 200ms inFlight 解锁，否则 markdown 请求被静默忽略
  await F('requestMode')('markdown');
  ok(elById('mode-seg').dataset.mode === 'markdown' && elById('btn-mode-markdown').classList.contains('active'),
    'v2.19 B7：Markdown 档可达（data-mode=markdown + Markdown 钮 active）');
  await sleep(250);
  await F('requestMode')('preview');
  ok(elById('mode-seg').dataset.mode === 'preview', 'v2.19 B7：可从 Markdown 档切回 preview');
  ok(elById('mode-seg').dataset.mode !== undefined && elById('btn-mode-edit').title.indexOf('Ctrl+E') >= 0,
    '编辑钮 title 含 Ctrl+E（快捷键同路径提示）');

  // ================= B6：主题圆形扩散（§15.2.6） =================
  console.log('\n--- B6 主题圆形扩散 ---');
  apiCalls.length = 0;
  VT.calls = 0; VT.skips = 0;
  F('pickTheme')('night', { clientX: 100, clientY: 80 });
  await sleep(5);
  ok(VT.calls === 1, 'pickTheme 调 startViewTransition 一次');
  ok(typeof VT.lastCb === 'function', 'VT 回调已执行（stub 同步）');
  ok(sandbox.document.documentElement.style.getPropertyValue('--vt-x') === '100px'
    && sandbox.document.documentElement.style.getPropertyValue('--vt-y') === '80px',
    '扩散起点 = 点击坐标（100,80）',
    JSON.stringify([sandbox.document.documentElement.style.getPropertyValue('--vt-x'), sandbox.document.documentElement.style.getPropertyValue('--vt-y')]));
  ok(/px$/.test(sandbox.document.documentElement.style.getPropertyValue('--vt-r') || ''), '--vt-r 已写（hypot+8px 余量）',
    sandbox.document.documentElement.style.getPropertyValue('--vt-r'));
  ok(sandbox.document.body.dataset.theme === 'night', 'VT 回调内 data-theme 已同步切换（applyTheme → body）');
  const tbo = apiCalls.find((c) => c.name === 'setTitleBarOverlay');
  ok(!!tbo, 'applyCore 内 applyTitleBarOverlay 已下发（顶栏随主题）');
  // 进行中再点 → skipTransition 重扩散
  const skipsBefore = VT.skips;
  F('pickTheme')('paper', { clientX: 30, clientY: 40 });
  await sleep(5);
  ok(VT.skips === skipsBefore + 1, '进行中再点 → 旧 transition.skipTransition() 后重新扩散');
  ok(VT.calls === 2, '第二场扩散发起');
  ok(sandbox.document.body.dataset.theme === 'paper', '第二场扩散回调内 data-theme 已切');

  // ================= B4：弹窗缩放淡入与关闭收口（§15.2.4） =================
  console.log('\n--- B4 弹窗开/关动画收口 ---');
  const modalPromise = F('openModal')({ title: '测试', message: '正文', okText: '确定' });
  await sleep(5);
  ok(elById('modal-mask').classList.contains('hidden') === false, 'openModal → 遮罩显示');
  ok(elById('modal-box').classList.contains('anim-pop-slow'), '弹窗本体挂 anim-pop-slow（slow 档）');
  const cmr = F('closeModal')(true);
  await sleep(5);
  ok(elById('modal-mask').classList.contains('is-closing') === true, 'closeModal → 遮罩挂 is-closing');
  ok(elById('modal-box').classList.contains('is-closing') === true, '弹窗本体同时走 is-closing pop-out');
  await sleep(300); // 240ms 兜底后 onDone
  await cmr;
  ok(elById('modal-mask').classList.contains('hidden') === true, '动画收尾后遮罩隐藏');
  ok(elById('modal-box').classList.contains('anim-pop-slow') === false
    && elById('modal-body').children.length === 0, '收尾清 anim 类与 body 内容');

  // ================= B5：toast 堆叠（§15.2.5） =================
  console.log('\n--- B5 toast 右下堆叠 ---');
  elById('toast').children.length = 0; // 清掉前面用例的残留
  F('toast')('第一条');
  F('toast')('第二条错误', true);
  F('toast')('第三条');
  F('toast')('第四条'); // 超出 3 条上限 → 最早一条立即 is-leaving
  const stack = elById('toast').querySelectorAll('.toast-item');
  ok(stack.length === 4, '4 条 toast 均已入列（is-leaving 尚在移除动画中）', 'len=' + stack.length);
  const leaving = elById('toast').children.filter((c) => c.classList.contains('is-leaving'));
  ok(leaving.length === 1 && leaving[0]._text === '第一条', '超出上限 → 最早一条转入 is-leaving');
  const errItem = stack.find((c) => c._text === '第二条错误');
  ok(errItem && errItem.classList.contains('error'), '错误条目带 .error 类（danger 底）');
  await sleep(260); // 200ms 兜底
  const stack2 = elById('toast').querySelectorAll('.toast-item');
  ok(stack2.length === 3 && !stack2.some((c) => c._text === '第一条'), '淡出完成后同屏 3 条', 'len=' + stack2.length);

  // ================= B7：列表指示条（§15.2.7） =================
  console.log('\n--- B7 列表指示条 ---');
  fire(elById('btn-view-list'), 'click', {}); // view 需为 list（卡片视图不落条）
  await sleep(5);
  elById('list').children.length = 0;
  F('renderList')();
  await sleep(5);
  const bar = elById('list').querySelector('.list-indicator');
  ok(!!bar, 'renderList 后 .list-indicator 已懒建');
  ok(elById('list').children.some((c) => c.classList.contains('item')), '列表有 .item 条目（B2 悬停对象）');
  // 滚动 → is-scrolling 挂上，120ms 后移除
  fire(elById('list'), 'scroll', {});
  ok(elById('list').classList.contains('is-scrolling') === true, 'scroll 事件 → 容器挂 .is-scrolling');
  await sleep(160);
  ok(elById('list').classList.contains('is-scrolling') === false, '120ms 无滚动后 .is-scrolling 移除');
  ok(typeof bar.style.transform === 'string' && bar.style.transform.indexOf('translateY') >= 0,
    '指示条 translateY 定位（transform 过渡）', bar.style.transform);
  ok(typeof bar.style.height === 'string' && /px$/.test(bar.style.height), 'height 直接赋值（不动画）', bar.style.height);

  // ================= B3：打开文档级联（§15.2.3） =================
  console.log('\n--- B3 打开文档级联 ---');
  const contentEl = elById('content');
  await F('openFile')('b.md'); // 新文件（距上次进入 >800ms，前面用例累计 sleep）→ 挂动画
  await sleep(10);
  ok(contentEl.classList.contains('doc-enter') === true, '正常打开文档 → content 挂 .doc-enter');
  const h1 = contentEl.querySelector('h1');
  ok(h1 && h1.classList.contains('doc-title') === true, '标题 h1 挂 .doc-title（级联目标）');
  await F('openFile')('a.md'); // 800ms 内连续切换 → 取消动画
  await sleep(10);
  ok(contentEl.classList.contains('doc-enter') === false, '800ms 内连续切换 → 不挂 .doc-enter（取消条件）');
  ok(contentEl.querySelectorAll('h1').length === 1, '新文档标题渲染');

  // ================= A2：同步弹窗四 Tab（§15.3） =================
  console.log('\n--- A2 同步弹窗四 Tab ---');
  const SYNC_CFG_EMPTY = {
    version: 2,
    imageRepo: { enabled: false, platform: 'github', owner: '', repo: '', branch: '', pathPrefix: '', customDomain: '', cdnPrefix: '' },
    syncBindings: {},
    proxy: '',
    auth: {
      github: { hasToken: false, tokenTail: null, username: '' },
      gitee: { hasToken: false, tokenTail: null, username: '', hasPassword: false, passwordTail: null },
    },
  };
  let SYNC_CFG = null;
  let TEST_RESULT = { ok: true, data: { results: {} } };
  apiStub.getSyncConfig = () => Promise.resolve({ ok: true, data: JSON.parse(JSON.stringify(SYNC_CFG)) });
  apiStub.getSyncStatus = () => Promise.resolve({ ok: true, data: { hasGitCli: true, gitCliVersion: '2.43.1', hasRemote: false, branch: null, ahead: 0, behind: 0 } });
  apiStub.getSyncHistory = () => Promise.resolve({ ok: true, data: [] });
  apiStub.testSyncConnection = () => Promise.resolve(TEST_RESULT);
  apiStub.setSyncConfig = () => { apiCalls.push({ name: 'setSyncConfig' }); return Promise.resolve({ ok: true, data: JSON.parse(JSON.stringify(SYNC_CFG)) }); };

  const openSync = async () => { F('openSyncSettings')(); await sleep(40); return elById('modal-body'); };

  // 场景 1：凭据全空（引导卡空态）+ 角标全 warning
  SYNC_CFG = SYNC_CFG_EMPTY;
  SETTINGS_OVERRIDE = { syncDialogTab: 'github' };
  let body = await openSync();
  const tabBtns = body.querySelectorAll('.sync-tab');
  ok(tabBtns.length === 3, 'Tab 栏 3 钮');
  ok(tabBtns.map((b) => b.dataset.tab).join(',') === 'github,gitee,common',
    'Tab id 对照：github/gitee/common（v2.5 R8）');
  const panes = body.querySelectorAll('.sync-tabpane');
  ok(panes.length === 3, '三 pane 存在');
  ok(panes[0].hidden === false && panes[1].hidden === true && panes[2].hidden === true,
    '默认落 github（settings.syncDialogTab 记忆）');
  ok(tabBtns[0].classList.contains('active') === true, 'github Tab active');
  // 字段零遗漏（16 个稳定 id 全部在 dialog DOM）
  const FIELD_IDS = ['sync-gh-user', 'sync-gh-token', 'sync-ge-user', 'sync-ge-token',
    'sync-ge-pw-user', 'sync-ge-pw', 'sync-img-owner', 'sync-img-repo', 'sync-img-branch',
    'sync-img-prefix', 'sync-img-domain', 'sync-img-enabled', 'sync-bind-owner',
    'sync-bind-repo', 'sync-bind-branch', 'sync-proxy'];
  const missingIds = FIELD_IDS.filter((id) => !body.querySelector('#' + id));
  ok(missingIds.length === 0, '16 个字段 id 全部存在（字段零遗漏迁移）',
    missingIds.length ? '缺: ' + missingIds.join(',') : '');
  // V2（沈核强化）：字段零遗漏改为「与 v2.2 基线快照集合比对」——上面 16 id 清单是新代码自定义的
  // 同义反复，无法证伪字段丢失。基线 = build-tmp/stage220/renderer.js，以 `= syncField(` 左值
  // 变量名为语义键（两版命名一致），checkbox 字段另以 enChk 入集。
  const baseRjs = fs.readFileSync(path.join(__dirname, 'build-tmp/stage220/renderer.js'), 'utf8');
  const fieldVars = (src) => {
    const s = new Set();
    for (const mm of src.matchAll(/=\s*syncField\(/g)) {
      const before = src.slice(Math.max(0, mm.index - 80), mm.index);
      const nm = (before.match(/const\s+(\w+)\s*$/) || [])[1];
      if (nm) s.add(nm);
    }
    if (/\benChk\b/.test(src)) s.add('enChk');
    return s;
  };
  const baseFields = fieldVars(baseRjs);
  const newFields = fieldVars(rjs);
  const onlyBase = [...baseFields].filter((x) => !newFields.has(x));
  const onlyNew = [...newFields].filter((x) => !baseFields.has(x));
  ok(baseFields.size >= 14 && onlyBase.length === 0 && onlyNew.length === 0,
    'V2 字段集合与 v2.2 基线 syncField 变量集相等（真正证伪字段丢失）',
    (onlyBase.length || onlyNew.length)
      ? '仅基线: ' + onlyBase.join(',') + ' / 仅新版: ' + onlyNew.join(',')
      : baseFields.size + ' 个字段（含 enChk）');
  // V2b：新实现每个 syncField 调用点都带稳定 id（跨 Tab 指路 focusField 的依赖）
  const noIdFields = [];
  for (const mm of rjs.matchAll(/const\s+(\w+)\s*=\s*syncField\(([\s\S]*?)\);/g)) {
    if (!/id:\s*'/.test(mm[2])) noIdFields.push(mm[1]);
  }
  ok(noIdFields.length === 0, 'V2b 新实现全部 syncField 调用点带稳定 id',
    noIdFields.length ? '无 id: ' + noIdFields.join(',') : '');
  // 引导卡收敛凭据 Tab 空态
  ok(body.querySelectorAll('.sync-guide').length === 1, '凭据全空 → 引导卡出现在凭据 pane');
  // 角标：GitHub/Gitee 未配 → warning；通用页恒 ok（§15.3.2，v2.5 R8 三页）
  const dots1 = body.querySelectorAll('.tab-dot');
  ok(dots1.length === 3 && !dots1[0].classList.contains('ok') && !dots1[1].classList.contains('ok')
    && dots1[2].classList.contains('ok'),
    '凭据全未配置 → GitHub/Gitee 三角标 warning + 通用页恒 ok');
  // 指路词为新页名（静态渲染层文案；v2.5 R8 三页后旧「凭据/图床/同步/高级」不得残留）
  ok(rjs.indexOf('请到「GitHub」或「Gitee」页配置仓库地址') >= 0
    && rjs.indexOf('请到「GitHub」页重新粘贴令牌') >= 0
    && rjs.indexOf('请到「通用」页检查代理地址') >= 0,
    'SYNC_ERR_TAIL 指路词改三 Tab 新页名（1002/1005/2003）');
  ok(rjs.indexOf('「凭据」') < 0 && rjs.indexOf('「高级」') < 0 && rjs.indexOf('「同步」页') < 0,
    '旧页名（凭据/高级/同步）在渲染层源码中零残留');
  closeVia(elById('modal-cancel'));
  function closeVia(btn) { fire(btn, 'click', {}); }
  await sleep(300);

  // 场景 2：配置齐备 → 角标 ok；切 Tab 记忆 + 失焦保存
  SYNC_CFG = JSON.parse(JSON.stringify(SYNC_CFG_EMPTY));
  SYNC_CFG.auth.github.hasToken = true;
  SYNC_CFG.auth.gitee.hasToken = true;
  SYNC_CFG.imageRepo = { enabled: true, platform: 'github', owner: 'me', repo: 'images', branch: 'main', pathPrefix: 'img', customDomain: '', cdnPrefix: '' };
  SYNC_CFG.syncBindings = { 'lib-1': { platform: 'github', authMode: 'token', owner: 'me', repo: 'notes', branch: 'main' } };
  SETTINGS_OVERRIDE = { syncDialogTab: 'github' };
  body = await openSync();
  const dots2 = body.querySelectorAll('.tab-dot');
  ok(dots2[0].classList.contains('ok') && dots2[1].classList.contains('ok') && dots2[2].classList.contains('ok'),
    'GitHub/Gitee 凭据就绪 → 双平台三角标 ok（通用页恒 ok）', JSON.stringify(dots2.map((d) => d.classList.contains('ok'))));
  // 切 Tab：点击「Gitee」→ pane 切换 + persist 记忆
  apiCalls.length = 0;
  const imgTab = body.querySelectorAll('.sync-tab').find((b) => b.dataset.tab === 'gitee');
  fire(imgTab, 'click', {});
  await sleep(5);
  const panes2 = body.querySelectorAll('.sync-tabpane');
  ok(panes2[1].hidden === false && panes2[0].hidden === true, '点击 Gitee Tab → gitee pane 显示 / github 隐藏');
  // 切 Tab 前失焦保存：在图床 repo 输入值（未 blur）→ 切走 → flushSavers 兜底保存
  const repoInput = body.querySelector('#sync-img-repo');
  repoInput.value = 'newimg';
  const syncTabBtn = body.querySelectorAll('.sync-tab').find((b) => b.dataset.tab === 'common');
  fire(syncTabBtn, 'click', {});
  await sleep(20);
  ok(apiCalls.some((c) => c.name === 'setSyncConfig'), '切 Tab 前 flushSavers 兜底触发失焦保存');
  await sleep(470); // persist 防抖 400ms
  const tabMem = apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].syncDialogTab === 'common');
  ok(tabMem.length >= 1, '切 Tab 写 settings.syncDialogTab=common（记忆停留）');
  closeVia(elById('modal-cancel'));
  await sleep(300);

  // 场景 3：Tab 记忆直达 —— 渲染层 settings 为权威（openSyncSettings 不重读 getSettings），
  // 故记忆值经 persist 写入内存后重开验证（与下方「非法值回落」同一手法）
  F('persist')({ syncDialogTab: 'gitee' });
  body = await openSync();
  const panes3 = body.querySelectorAll('.sync-tabpane');
  ok(panes3[1].hidden === false && panes3[0].hidden === true, '重开面板 → 直达记忆 Tab（gitee）');
  // 非法记忆值回落 github：persist 写非法值（进 renderer 内存 settings），重开回落
  closeVia(elById('modal-cancel'));
  await sleep(300);
  F('persist')({ syncDialogTab: 'bogus' });
  body = await openSync();
  const panes4 = body.querySelectorAll('.sync-tabpane');
  ok(panes4[0].hidden === false, '非法记忆值 → 回落 github');
  closeVia(elById('modal-cancel'));
  await sleep(300);

  // 场景 4：跨 Tab 指路（§15.3.3）——连接测试 1002 → 「前往「Gitee」页」→ 切 Tab + focus
  // v2.5 R8：1002 目标页随当前绑定平台动态取值（此处绑定平台=gitee，起点停在 github 页以体现跨页）
  SYNC_CFG.syncBindings['lib-1'].platform = 'gitee';
  SETTINGS_OVERRIDE = { syncDialogTab: 'github' };
  body = await openSync();
  TEST_RESULT = { ok: false, code: 1002, message: '同步仓库未配置' };
  const testBtn = (function findBtn(root, text) {
    const out = [];
    (function walk(n) { for (const c of n.children || []) { if (c.tagName === 'BUTTON' && c._text === text) out.push(c); walk(c); } })(root);
    return out;
  })(body, '测试连接')[0];
  ok(!!testBtn, '「测试连接」按钮存在（平台页内）');
  fire(testBtn, 'click', {});
  await sleep(10);
  const hint = body.querySelectorAll('.hint-link');
  ok(hint.length >= 1 && hint[0]._text.indexOf('Gitee') >= 0,
    '测试失败（1002）→ 出现跨 Tab 指路链接（按绑定平台指向 Gitee）', hint[0] && hint[0]._text);
  fire(hint[0], 'click', {});
  await sleep(5);
  const panes5 = body.querySelectorAll('.sync-tabpane');
  ok(panes5[1].hidden === false && panes5[0].hidden === true, '点指路链接 → 跨页切到 Gitee pane');
  ok(body.querySelector('#sync-bind-owner') && body.querySelector('#sync-bind-owner').__focused === true,
    '指路链接 → focus 目标输入框（#sync-bind-owner）');
  closeVia(elById('modal-cancel'));
  await sleep(300);

  // ================= reduced-motion 闸（08 §1 拍板 3 优先级） =================
  console.log('\n--- C. reduced-motion 闸 ---');
  // 手动开 = 强制（覆盖系统）
  apiCalls.length = 0;
  F('setReducedMotion')(true);
  await sleep(470); // persist 防抖 400ms
  ok(F('motionReduce')() === true, '手动开启 → motionReduce()=true');
  ok(sandbox.document.body.dataset.reducedMotion === 'on', 'body[data-reduced-motion] 写入（全闸生效）');
  ok(apiCalls.some((c) => c.name === 'setSettings' && c.args[0] && c.args[0].reducedMotion === true),
    '手动开关持久化 settings.reducedMotion=true');
  ok(/已手动开启/.test(F('motionHintText')()), '开关提示文案「已手动开启（覆盖系统设置）」');
  // 手动开时 B6 直接切色（不调 VT）
  const vtBefore = VT.calls;
  F('pickTheme')('night', null);
  await sleep(5);
  ok(VT.calls === vtBefore, '减弱动效开启 → pickTheme 不调 startViewTransition（直接切色）');
  ok(sandbox.document.body.dataset.theme === 'night', '直接切色仍生效');
  // 手动关 = 跟随系统（系统未开 → 闸关）
  F('setReducedMotion')(false);
  await sleep(10);
  ok(F('motionReduce')() === false && sandbox.document.body.dataset.reducedMotion === undefined,
    '手动关 + 系统未开 → 闸关（dataset 移除）');
  // 系统开 → 跟随（经 matchMedia change 监听器更新模块内 sysReduceMotion）
  REDUCE_SYS = true;
  MM_LISTENERS.forEach((fn) => fn());
  await sleep(10);
  ok(F('motionReduce')() === true && sandbox.document.body.dataset.reducedMotion === 'on',
    '手动关 + 系统开 → 跟随系统（闸开）');
  ok(/跟随系统/.test(F('motionHintText')()) && /系统已开启/.test(F('motionHintText')()),
    '提示文案「跟随系统（系统已开启减弱动效）」');
  REDUCE_SYS = false;
  MM_LISTENERS.forEach((fn) => fn());
  await sleep(10);
  ok(sandbox.document.body.dataset.reducedMotion === undefined, '系统回退 → 闸随系统关闭');

  // ================= v2.6 D8 环形坐标系：已随 v2.16 M5-a #fab 退役移除 =================
  console.log('\n--- v2.6 D8 FAB 环形坐标：已随 #fab 退役移除（反向钉见 _check_v27.js） ---');

  // ================= 汇总 =================
  console.log('\n' + '='.repeat(60));
  console.log(`断言：${pass} 通过 / ${fail} 失败`);
  if (fail) { console.log('\n失败明细：'); for (const f of fails) console.log('  - ' + f); }
  console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('探针异常：', e);
  process.exit(1);
});
