/* _probe_v22.js —— renderer.js v2.2 渲染层行为级探针（node:vm + DOM stub）
   手法沿用 _probe_sync.js：style 必须有 setProperty、dispatchEvent 模拟冒泡、
   window.api stub 覆盖全部调用点、异步弹层走「发起不等待 → sleep 断言 → 程序化确认」。
   覆盖：① 标签跨库记忆/回落 ② 日历聚合与按日过滤 ③ 预览防抖接线 ④ 背景滑杆分档上限
        ⑤ #6 新建下拉框锚定按钮（根因回归防线）。 */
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

// ---------- DOM stub ----------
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
  const m = listeners.get(el);
  if (!m.has(ev)) m.set(ev, []);
  m.get(ev).push(fn);
}
function fire(el, ev, evt) {
  const m = listeners.get(el);
  if (!m || !m.has(ev)) return;
  evt = evt || {};
  evt.stopPropagation = evt.stopPropagation || (() => { evt.__stopped = true; });
  evt.preventDefault = evt.preventDefault || (() => {});
  evt.target = evt.target || el;
  for (const fn of m.get(ev)) fn(evt);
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
    appendChild(c) { el.children.push(c); c.parentNode = el; return c; },
    insertBefore(c) { el.children.push(c); c.parentNode = el; return c; },
    remove() {},
    querySelectorAll(sel) {
      if (sel.startsWith('#')) {
        const want = sel.slice(1); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.id === want) out.push(c); walk(c); } })(el);
        return out;
      }
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      if (!cls) return [];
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
      const re = /class="([^"]+)"/g; let m;
      while ((m = re.exec(v))) { const c = makeEl('div'); c.classList.add(...m[1].split(/\s+/)); c._fromHtml = true; el.children.push(c); }
    },
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }; },
    scrollIntoView() {},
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
for (const m of API_METHODS) {
  apiStub[m] = (...args) => {
    apiCalls.push({ name: m, args });
    return Promise.resolve(script ? script(m, args) : { ok: true, data: {} });
  };
}
const DEFAULT_SETTINGS = {
  // ★ 故意保留旧值 'read'：模拟老用户磁盘 settings，覆盖 normalizeMode 向后兼容（v2.19 lit-sweep B 类，勿改）
  theme: 'paper', fontSize: 16, lineHeight: 2, mode: 'read', sidebarView: 'tree', syntaxHelp: true, scroll: {},
  tagSelection: {}, readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, previewOn: false,
  panelSections: { theme: true, font: true, reader: true, bg: true },
};
apiStub.getSettings = () => { apiCalls.push({ name: 'getSettings' }); return Promise.resolve(Object.assign({}, DEFAULT_SETTINGS)); };
apiStub.setSettings = (patch) => { apiCalls.push({ name: 'setSettings', args: [patch] }); return Promise.resolve(patch); };
let LIB_ACTIVE = 'lib-1';
apiStub.listLibraries = () => {
  apiCalls.push({ name: 'listLibraries' });
  return Promise.resolve({
    libraries: [
      { id: 'lib-1', name: '库一', path: 'D:/a', exists: true },
      { id: 'lib-2', name: '库二', path: 'D:/b', exists: true },
    ],
    activeId: LIB_ACTIVE,
  });
};
apiStub.listTree = () => Promise.resolve({ tree: [], flat: [], library: { id: LIB_ACTIVE, name: '库一', path: 'D:/a', exists: true } });
let EX_ITEMS = [];
apiStub.listExcerpts = () => Promise.resolve({ items: EX_ITEMS });
apiStub.listTemplates = () => Promise.resolve([]);
apiStub.onExcerptsChanged = () => {};
apiStub.onAppNotice = () => {};
let fsCb = null; // v2.2 #11：捕获主进程全屏态回推回调，模拟 enter/leave-full-screen
apiStub.onFullscreenChanged = (cb) => { apiCalls.push({ name: 'onFullscreenChanged' }); fsCb = cb; };

// ---------- 全局环境 ----------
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
  },
  window: {
    addEventListener(ev, fn) { addListener('window', ev, fn); },
    removeEventListener() {},
    innerWidth: 1400, innerHeight: 900,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    api: apiStub,
  },
  localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
};
sandbox.window.document = sandbox.document;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

// 阅读区宽度（预览可用性判定）：>=720 视为宽窗
elById('reader').clientWidth = 900;
elById('ctx-menu').offsetWidth = 180;
elById('ctx-menu').offsetHeight = 100;
elById('btn-new-file').getBoundingClientRect = () => ({ left: 1000, top: 20, right: 1040, bottom: 40, width: 40, height: 20 });
// 还原 index.html 的初始 hidden（探针元素默认无类）：Esc 优先级判定会读这些浮层的可见性
['modal-mask', 'toc-panel', 'insert-panel', 'ctx-menu', 'cal-panel', 'shortcut-panel', 'toast']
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
function chipTexts() { return elById('type-chips').children.map((c) => c._text); }
function findChip(prefix) { return elById('type-chips').children.find((c) => c._text && c._text.indexOf(prefix) === 0); }

(async () => {
  await sleep(40); // 等 init 跑完

  // ================= #6 新建下拉框锚定按钮（根因回归） =================
  console.log('\n--- #6 新建下拉框锚定按钮（根因） ---');
  const ctxMenu = elById('ctx-menu');
  ctxMenu.style.left = '';
  ctxMenu.style.top = '';
  fire(elById('btn-new-file'), 'click', {});
  await sleep(5);
  ok(ctxMenu.classList.contains('hidden') === false, '点击「新建」弹出下拉菜单');
  ok(ctxMenu.style.left === '1000px', '菜单 left 锚定按钮矩形（1000px），非硬编码 innerWidth-220=1180px', 'left=' + ctxMenu.style.left);
  ok(ctxMenu.style.top === '44px', '菜单 top 锚定按钮下方（bottom+4=44px）', 'top=' + ctxMenu.style.top);
  ctxMenu.classList.add('hidden'); // 收尾关闭

  // ================= #2 标签跨库 / 未分类 / 记忆 =================
  console.log('\n--- #2 标签跨库 ---');
  const mk = (type, i) => ({ file: 'f' + i + '.md', name: 'f' + i + '.md', title: 'F' + i, date: '2026-09-18', author: '', tags: type ? [type] : [], type });
  LIB_ACTIVE = 'lib-1';
  await F('loadLibraries')();
  EX_ITEMS = [mk('甲', 1), mk('甲', 2), mk('乙', 3), mk('', 4), mk('', 5)];
  await F('refresh')();
  await sleep(10);
  const texts = chipTexts();
  ok(texts.length === 4, 'chips 数量 = 全部 + 甲 + 乙 + 未分类 = 4', JSON.stringify(texts));
  ok(texts[0] === '全部 5', '「全部」固定第一且计数正确', texts[0]);
  ok(texts[1] === '甲 2' && texts[2] === '乙 1', '中间按出现顺序渲染各标签计数', texts[1] + ' / ' + texts[2]);
  ok(texts[3] === '未分类 2', '「未分类」固定最后（type===\'\' 计数）', texts[3]);

  // 点「乙」→ 记忆写入 + 过滤
  findChip('乙').click();
  await sleep(450);
  ok(findChip('乙') && findChip('乙').classList.contains('active'), '点击「乙」后该 chip active');
  const persisted = apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].tagSelection).map((c) => c.args[0].tagSelection);
  ok(persisted.some((m) => m['lib-1'] === '乙'), '标签选择持久化到 settings.tagSelection[lib-1]=乙（点击即写）', JSON.stringify(persisted.slice(-1)));
  ok(elById('list').querySelectorAll('.item').length === 1, '列表按选中标签过滤（type=乙 仅 1 篇）', 'items=' + elById('list').querySelectorAll('.item').length);

  // 点已选 chip → 回「全部」
  findChip('乙').click();
  await sleep(20);
  ok(findChip('全部').classList.contains('active'), '二次点击已选 chip → 回「全部」');

  // 同名标签跨库自动选中：切到 lib-2（已记忆为「甲」）→ 存在则自动选中
  LIB_ACTIVE = 'lib-2';
  await F('loadLibraries')();
  EX_ITEMS = [mk('甲', 11), mk('丙', 12)];
  await F('refresh')();
  await sleep(10);
  findChip('甲').click(); // 在 lib-2 记忆「甲」
  await sleep(450);
  await F('refresh')();
  await sleep(10);
  ok(findChip('甲') && findChip('甲').classList.contains('active'), '同名标签跨库自动选中（lib-2 记忆「甲」且存在 → 保留）');

  // 异名回落 + 记忆覆写为 ''
  EX_ITEMS = [mk('丙', 13)]; // 「甲」消失
  const before = apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].tagSelection).length;
  await F('refresh')();
  await sleep(450);
  ok(findChip('全部').classList.contains('active'), '记忆标签在库中不存在 → 回落「全部」');
  const after = apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].tagSelection);
  ok(after.length > before && String(after[after.length - 1].args[0].tagSelection['lib-2']) === '', '回落时覆写记忆为 \'\'（不留幽灵意图）', JSON.stringify(after[after.length - 1].args[0].tagSelection));

  // 未分类可筛选
  LIB_ACTIVE = 'lib-1';
  await F('loadLibraries')();
  EX_ITEMS = [mk('甲', 1), mk('', 2), mk('', 3)];
  await F('refresh')();
  await sleep(10);
  findChip('未分类').click();
  await sleep(20);
  ok(findChip('未分类').classList.contains('active'), '「未分类」chip 可点击筛选（非禁用态）');

  // ================= #9 日历聚合 + 按日过滤 =================
  console.log('\n--- #9 日历聚合与按日过滤 ---');
  const today = F('todayStr')();
  EX_ITEMS = [
    { file: 'a.md', name: 'a.md', title: 'A', date: today, tags: [], type: '甲' },
    { file: 'b.md', name: 'b.md', title: 'B', date: today, tags: [], type: '甲' },
    { file: 'c.md', name: 'c.md', title: 'C', date: '2026-09-18', tags: [], type: '' },
  ];
  await F('refresh')();
  await sleep(10);
  const counts = F('getDayCounts')();
  ok(counts[today] === 2, 'getDayCounts 按 date 聚合当前库（今日 2 篇）', JSON.stringify(counts));
  ok(counts['2026-09-18'] === 1, 'getDayCounts 含其它日期计数');

  F('openCalendar')();
  await sleep(5);
  const calPanel = elById('cal-panel');
  ok(calPanel.classList.contains('hidden') === false, 'openCalendar 显示日历面板');
  ok(calPanel.querySelectorAll('.cal-day.today').length === 1, '今日格 accent 高亮（.today）');
  ok(calPanel.querySelectorAll('.cal-day.has-dot').length >= 1, '有摘抄的日期打点（.has-dot）', 'dots=' + calPanel.querySelectorAll('.cal-day.has-dot').length);
  ok(calPanel.querySelectorAll('.cal-day.out').length >= 1, '非本月日期置灰（.out）');
  ok(calPanel.querySelectorAll('.cal-wd').length === 7, '周头 7 列（一~日）');

  // 点日期 → 过滤闭环
  F('pickCalendarDay')('2026-09-18');
  await sleep(20);
  ok(calPanel.classList.contains('hidden') === true, '点日期后面板关闭');
  const df = elById('date-filter');
  ok(df.classList.contains('hidden') === false, '列表顶部出现日期过滤 chip');
  ok(df.children.length === 1 && df.children[0]._text.indexOf('2026-09-18') >= 0, '过滤 chip 文案「仅看 2026-09-18 ×」', df.children[0] && df.children[0]._text);
  ok(elById('btn-view-list').classList.contains('active'), '强制切到列表视图');

  // 清除过滤
  fire(df.children[0], 'click', {});
  await sleep(10);
  ok(elById('date-filter').classList.contains('hidden') === true, '点击 chip → 清除日期过滤');

  // ================= #7 背景滑杆分档上限 =================
  console.log('\n--- #7 阅读背景分档上限 ---');
  ok(F('bgRange')().max === 30, '浅色主题不透明度上限 30%');
  F('setBgOpacity')(99);
  ok(F('bgSettings')().opacity === 30, '浅色档 setBgOpacity(99) → clamp 到 30', String(F('bgSettings')().opacity));
  F('pickTheme')('dark');
  await sleep(10);
  ok(F('bgRange')().max === 15, '深色主题不透明度上限 15%');
  F('setBgOpacity')(99);
  ok(F('bgSettings')().opacity === 15, '深色档 setBgOpacity(99) → clamp 到 15', String(F('bgSettings')().opacity));
  F('setBgBlur')(99);
  ok(F('bgSettings')().blur === 20, '模糊滑杆上限 20px（step 2）', String(F('bgSettings')().blur));
  F('pickTheme')('paper');

  // ================= #8 预览防抖接线 =================
  console.log('\n--- #8 编辑同步预览 ---');
  await F('setMode')('edit');
  await sleep(10);
  ok(elById('btn-preview').classList.contains('hidden') === false, '编辑模式下「预览」按钮显示');
  let previewCalls = [];
  script = (name, args) => {
    if (name === 'previewFile') { previewCalls.push(args[0]); return { ok: true, html: '<h1>PREVIEW</h1>' }; }
    return { ok: true, data: {} };
  };
  elById('editor').value = '# 标题\n\n正文';
  F('togglePreview')();
  await sleep(30);
  ok(sandbox.document.body.dataset.preview === 'on', '开启预览 → body[data-preview=on]');
  ok(elById('preview-pane').classList.contains('hidden') === false, '预览栏显示');
  ok(elById('preview-pane').innerHTML.indexOf('PREVIEW') >= 0, '预览栏渲染 previewFile 返回的 html');
  // 防抖：连续 3 次输入只触发 1 次渲染
  previewCalls = [];
  fire(elById('editor'), 'input', {});
  fire(elById('editor'), 'input', {});
  fire(elById('editor'), 'input', {});
  await sleep(60);
  ok(previewCalls.length === 0, '300ms 防抖窗口内不触发渲染（3 次输入合并）', 'calls=' + previewCalls.length);
  await sleep(350);
  ok(previewCalls.length === 1, '输入停止 300ms 后仅触发 1 次 previewFile', 'calls=' + previewCalls.length);
  // 切回阅读 → 预览收起（记忆保留）
  await F('setMode')('preview');
  await sleep(10);
  ok(sandbox.document.body.dataset.preview === 'off', '切回阅读模式预览自动收起');
  ok(elById('btn-preview').classList.contains('hidden') === true, '阅读态预览按钮隐藏（与「保存」同规则）');
  script = null;

  // ================= #13 顶栏随主题（titleBarOverlay） =================
  console.log('\n--- #13 顶栏随主题 ---');
  const src = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
  const themesBlock = (src.match(/const THEMES = \[([\s\S]*?)\n\];/) || [])[1] || '';
  const idCount = (themesBlock.match(/\bid:\s*'/g) || []).length;
  const textCount = (themesBlock.match(/\btext:\s*'#[0-9a-fA-F]{3,8}'/g) || []).length;
  const panelCount = (themesBlock.match(/\bpanel:\s*'#[0-9a-fA-F]{3,8}'/g) || []).length;
  ok(idCount >= 15 && textCount === idCount, 'THEMES 每套主题均补 text 字段', textCount + '/' + idCount);
  ok(panelCount === idCount, 'THEMES 每套主题均补 panel 字段（overlay 取 --panel 色）', panelCount + '/' + idCount);
  apiCalls.length = 0;
  F('pickTheme')('night');
  await sleep(10);
  let tbCalls = apiCalls.filter((c) => c.name === 'setTitleBarOverlay');
  ok(tbCalls.length >= 1, 'pickTheme 触发 setTitleBarOverlay 下发');
  ok(tbCalls.length && tbCalls[tbCalls.length - 1].args[0].color === '#252b3d'
    && tbCalls[tbCalls.length - 1].args[0].symbolColor === '#cdd6ea',
    'overlay 配色 = night 主题 panel/text', JSON.stringify(tbCalls.length ? tbCalls[tbCalls.length - 1].args[0] : null));
  F('pickTheme')('paper');
  await sleep(10);

  // ================= #12 快捷键面板 =================
  console.log('\n--- #12 快捷键面板 ---');
  ok(/const SHORTCUTS\s*=\s*\[/.test(src), 'SHORTCUTS 单一数据源常量存在');
  F('openShortcuts')();
  await sleep(5);
  const scPanel = elById('shortcut-panel');
  ok(scPanel.classList.contains('hidden') === false, 'openShortcuts 显示快捷键面板');
  ok(scPanel.querySelectorAll('.sc-group-title').length === 4, '按 4 个分组渲染（文件/视图/编辑/导航）', 'groups=' + scPanel.querySelectorAll('.sc-group-title').length);
  ok(scPanel.querySelectorAll('.kbd').length >= 10, '每个键位渲染为 .kbd 键帽', 'kbd=' + scPanel.querySelectorAll('.kbd').length);
  // 关闭通道 1：再点按钮
  fire(elById('status-shortcuts'), 'click', {});
  await sleep(5);
  ok(scPanel.classList.contains('hidden') === true, '再次点击按钮关闭面板');
  // 关闭通道 2：Esc
  F('openShortcuts')();
  await sleep(5);
  fire('document', 'keydown', { key: 'Escape' });
  await sleep(5);
  ok(scPanel.classList.contains('hidden') === true, 'Esc 关闭快捷键面板');

  // ================= #11 沉浸全屏 =================
  console.log('\n--- #11 沉浸全屏 ---');
  ok(typeof fsCb === 'function', 'renderer 注册了 onFullscreenChanged 监听');
  apiCalls.length = 0;
  fire(elById('status-fullscreen'), 'click', {});
  await sleep(5);
  ok(apiCalls.filter((c) => c.name === 'toggleFullscreen').length === 1, '点击全屏按钮调 IPC toggleFullscreen');
  // 主进程回推全屏态 → 按钮 active + 首次一次性 toast
  apiCalls.length = 0;
  fsCb(true);
  await sleep(5);
  ok(elById('status-fullscreen').classList.contains('active') === true, '进入全屏 → 按钮 active');
  // v2.3 B5：toast 改堆叠容器，最新提示为 .toast-item 最后一个子节点
  const lastToastText = () => {
    const items = elById('toast').querySelectorAll('.toast-item');
    return items.length ? items[items.length - 1]._text : '';
  };
  ok(lastToastText().indexOf('F11') >= 0 && lastToastText().indexOf('Esc') >= 0,
    '首次提示文案含 F11 / Esc 退出说明', lastToastText());
  await sleep(470); // persist 防抖 400ms 后才写 settings
  ok(apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].fullscreenHintShown === true).length === 1,
    '首次进全屏写 settings.fullscreenHintShown=true（一次性提示 flag）');
  // 二次进全屏不再提示
  apiCalls.length = 0;
  fsCb(false); fsCb(true);
  await sleep(5);
  ok(apiCalls.filter((c) => c.name === 'setSettings' && c.args[0] && c.args[0].fullscreenHintShown).length === 0,
    '二次进全屏不再弹一次性提示');
  // Esc 优先级：无面板 + 全屏 → 退出全屏
  apiCalls.length = 0;
  fire('document', 'keydown', { key: 'Escape' });
  await sleep(5);
  ok(apiCalls.filter((c) => c.name === 'toggleFullscreen').length === 1, '无面板且全屏时 Esc → 调 IPC 退出全屏');
  // Esc 优先级：有面板（日历）先关面板，不退全屏
  F('openCalendar')();
  await sleep(5);
  apiCalls.length = 0;
  fire('document', 'keydown', { key: 'Escape' });
  await sleep(5);
  ok(elById('cal-panel').classList.contains('hidden') === true, '有面板时 Esc 先关面板');
  ok(apiCalls.filter((c) => c.name === 'toggleFullscreen').length === 0, '有面板时 Esc 不退全屏（面板优先）');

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
