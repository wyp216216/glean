const el = (id) => document.getElementById(id);

// ===== 元素引用 =====
const libSelect = el('lib-select');
// v2.16 M2-b2b：库完整路径改由 #lib-select 的 title 承载（悬停即见）；原路径行的引用 / 计时器 / 开合函数已废弃。
// v2.16 M6 R4：侧栏内容折叠钮已删（用户拍板「没用」）→ 侧栏折叠机制整套退役（含持久化键），
//   #side-tools（搜索 / 视图 / 分类 / 类型）常显，不再可折叠。
const btnAddLib = el('btn-add-lib');
const btnRemoveLib = el('btn-remove-lib');
const searchEl = el('search');
const fulltextEl = el('fulltext');
const typeChipsEl = el('type-chips');
// v2.19 B1：原 #type-dock（v2.7 R3 类型工具列）已随「类型速记」标签退役；其六件套能力迁至 #type-ops 操作条
//   （typeOpsEl，见 renderTypeOps）+ #side-tools 内的「⚲ 工作台绑定」钮（#btn-type-bind）。
const treeEl = el('tree');
const listEl = el('list');
const todoPaneEl = el('todo-pane'); // v2.8 #4 待办聚合视图面板（与 #tree/#list 同级，不参与工具区折叠）
// v3.0 批 6a（§5.4 / P-5）：两个场景视图面板（与 #tree/#list/#todo-pane 同级，.pane 显隐族）
const outlinePaneEl = el('outline-pane');   // 大纲视图（四态）
const cardwallPaneEl = el('cardwall-pane'); // 卡片墙（数据源 = flatFiles）
// v3.0 批 6b（§5.3 / T-18）：关系图面板（同上，.pane 显隐族）
const relPaneEl = el('rel-pane');           // 关系图（数据源 = 设定/ 子树扫库）
// v3.0 批 7c（REQ-2307/2308）：工作族三面板（同 .pane 显隐族；内容由三个 render 函数填充）
const projectPaneEl = el('project-pane');   // 项目工作台（计划文件 + 报告骨架）
const taskPaneEl = el('task-pane');         // 任务视图（跨计划文件的任务段）
const meetingsPaneEl = el('meetings-pane'); // 会议（工作台）：会议记录 + 行动项汇总
const dirTextEl = el('dir-text');
const btnRandom = el('btn-random');

// v2.16 M4-1a：#btn-prev/#btn-next/#now-title 已迁出顶栏 → 三个常量一并删除
//   （导航/标题职责归 #zen-bar 既有 #zen-prev/#zen-next/#zen-title；模块级 currentTitle 承接标题真源）。
// v2.16 M2-b2：顶栏左区「当前库文档总数」徽标（#npin）；值在 refresh() 里与 #dir-text 同源填。
const npinEl = el('npin');
const btnNewFile = el('btn-new-file');
// v2.3 B8：原「编辑」单钮改为分段滑块（06 §15.4）；v2.19 B7：三段 [编辑, 预览, Markdown]
const modeSegEl = el('mode-seg');
const btnModePreview = el('btn-mode-preview');
const btnModeEdit = el('btn-mode-edit');
const btnModeMarkdown = el('btn-mode-markdown');
const btnSave = el('btn-save');
const btnToc = el('btn-toc');
const btnExport = el('btn-export');
const btnTheme = el('btn-theme');
const btnViewTree = el('btn-view-tree');
const btnViewList = el('btn-view-list');
// v2.9 P2：v2.4 F1 的「日记」独立按钮已从 .view-toggle 删除。
// v2.19 B1：日记入口升为 rail「日记」标签（applySideTab → enterTypeView('diary')）。
// view 值 'diary' 与 renderDiary() 一字未动——只挪入口坐标，能力零损失。故此处不再有 btnViewDiary。
// 同批连带：index.html / _check_asar270.js:77 / _check_v29.js。
// v2.9 P2：#btn-view-todo 已从 .view-toggle 删除。
// v2.19 B1：待办入口升为 rail「待办事项」标签（applySideTab → enterTypeView('todo')）。
// （入口坐标变了，view 值 'todo' 与 #todo-pane 容器完全不变）。故此处不再有 btnViewTodo。

const readerEl = el('reader');
const contentEl = el('content');
const editorEl = el('editor');
const emptyEl = el('empty-state');
// v2.9 P3：类型视图右侧「总览页」容器（ECharts 图表宿主，见 index.html #overview）。
// 状态在此集中声明 → 保证在任何函数（含启动早期的 setMode / openFile / setView）调用前
// 就已初始化，杜绝 TDZ；渲染与生命周期函数见本文件「v2.9 P3 · 总览页」区段。
const overviewEl = el('overview');
let overviewWant = false;   // §E3 边界 1：进入类型视图后，右侧是否交棒给总览页
const ovInstances = {};     // 图 key → ECharts 实例（进视图 init / 让位 dispose，§E8 生命周期）
let overviewData = null;    // 最近一次 stats:overview 取回的数据（§E9 契约）
let overviewType = '';      // 当前已渲染的类型（'' = 未渲染）
let overviewSeq = 0;        // 请求序号，防乱序回填
let overviewLoading = false;
const ovRangeSel = {};      // 图 key → 当前时间档 n（记住用户选择，§E5）
const tocPanelEl = el('toc-panel');
// v2.16 M6 R3：主题面板改「共享大弹窗」承载 → 原独立浮层节点退役。
//   themePanelHost = 弹窗内容宿主（仅弹窗打开期间非空；closeModal 会清空 #modal-body → 引用随面板销毁）。
//   themePanelOpen() = 唯一「面板是否开着」判据（既查引用存在，也查它是否还挂在文档上——
//   别的弹窗占用共享 #modal-box 时宿主会被 detach，此时不得再当面板开着）。
let themePanelHost = null;
function themePanelOpen() { return !!(themePanelHost && themePanelHost.isConnected); }
const insertPanelEl = el('insert-panel');
// v2.16 M4-2：选区浮动工具条容器（编辑态；按钮由 buildSelbar() 动态生成，见文件后段 M4-2 区段）
const selbarEl = el('selbar');
// v2.16 M4-3：/ 斜杠命令菜单容器（编辑态；条目由 buildSlash() 动态生成，见文件后段 M4-3 区段）
const slashEl = el('slash');
// v2.15 第 5 件 / v2.16 M4-4：/img 斜杠指令行内提示（宿主自 #syntax-bar 迁入 AI 面板，见 index.html）
const imgSyntaxHintEl = el('syntax-img-hint');
const ctxMenuEl = el('ctx-menu');
const toastEl = el('toast');
const statusFileEl = el('status-file');
const statusCountEl = el('status-count');
const statusDirtyEl = el('status-dirty');
const statusPageEl = el('status-page');
const statusColsBtn = el('status-cols');
const statusZenBtn = el('status-zen');
const zenHotzoneEl = el('zen-hotzone');
const zenBarEl = el('zen-bar');
const zenTitleEl = el('zen-title');
const zenDirtyEl = el('zen-dirty');

// v2.2 新增元素引用（§14）
const btnPreview = el('btn-preview');
const bgLayerEl = el('bg-layer');
const previewPaneEl = el('preview-pane');
const statusClockEl = el('status-clock');
const calPanelEl = el('cal-panel');
const dateFilterEl = el('date-filter');
// v2.2 追加 #11/#12：状态栏全屏钮、快捷键面板
const statusFullscreenEl = el('status-fullscreen');
const statusShortcutsEl = el('status-shortcuts');
const shortcutPanelEl = el('shortcut-panel');
// v2.13 M1.3：AI 资源面板（Agent / Skill / MCP 三页签）容器 —— index.html 静态节点。
// ★★ 必须**模块顶层**缓存（照 :133 范式）：closeModal() 关闭时会执行
//    el('modal-body').innerHTML = ''，把本节点从文档 detach；此后 getElementById('res-panel')
//    永远返回 null → 第二次打开「技能库」MCP 页签就永久消失（真 bug，非假想）。
//    appendChild 会自动把节点从旧父级搬走，故用同一变量重复 append 是幂等且安全的。
const resPanelEl = el('res-panel');

// ============================================================
// ===== v2.12 编辑器内核：CodeMirror 5（替代 textarea）=====
// 设计要点：editorEl 仍是 #editor 容器 DOM 节点，**对外接口与 textarea 同形**——
//   .value（读写）/ .selectionStart / .selectionEnd / .focus() / .scrollTop /
//   .scrollHeight / .clientHeight / .classList / addEventListener('input'|'scroll'|…)。
// 内部由 CodeMirror 承载；上面这些 textarea 专属属性用 Object.defineProperty 代理到 CM API。
// 这样 renderer.js 全链路（脏标记 / 字数 / 预览同频 / 打字机 / AI 写入 / 图床上传 / 待办回源）
// 与既有门禁断言（editorEl.value / editorEl.clientHeight / dispatchEvent(new Event('input'))）
// 的**口径零变化**；真正改写的是「选区读写」与「插入 / 包裹」这些光标敏感操作（见各函数内的 CM 分支）。
let cm = null;      // CodeMirror 实例；库缺失时为 null（各调用点有回落）
let cmSilent = 0;   // >0 时抑制 change→input 桥：程序化写入不误标脏（等价旧 textarea「赋值不发 input」）
function initCodeMirror() {
  if (!editorEl) return;
  if (typeof window.CodeMirror !== 'function') {
    // 库缺失（lib/codemirror 未随包 / CSP 拦截）→ 明确报错，不静默白屏
    console.error('[v2.12] CodeMirror 未加载：请检查 lib/codemirror/ 与 CSP');
    try { reportDiag('cm-missing', 'window.CodeMirror is not a function'); } catch (_) {}
    return;
  }
  editorEl.innerHTML = '';
  cm = window.CodeMirror(editorEl, {
    value: '',
    mode: { name: 'markdown', htmlMode: true, fencedCodeBlockHighlighting: true },
    // 颜色一律由 styles.css 按主题变量覆盖（CM 自带 .cm-s-default 色被本应用变量覆盖，18 套零额外适配）
    lineNumbers: false,
    lineWrapping: true,
    tabSize: 2,
    indentUnit: 2,
    indentWithTabs: false,
    smartIndent: false,
    autoCloseBrackets: true,
    matchBrackets: true,
    spellcheck: false,
    viewportMargin: 20,
    placeholder: '在此撰写 Markdown…',
    // ★ 键位让渡（本集成最要紧的一处）：把与全局快捷键冲突的 CM 默认绑定解绑。
    //   值 false = 该键明确「不归 CM 处理」，且 CM 只 e_preventDefault、不 stopPropagation，
    //   事件会继续冒泡到 document 级统一分发（renderer.js 的 keydown 监听）。
    //   若不禁用，会「CM 动作 + 全局动作」双触发（例：Ctrl+F 既弹 CM 查找框又开本应用查找条）。
    //   · Ctrl-F / Ctrl-G / Shift-Ctrl-G / Shift-Ctrl-R : 搜索类键位统一归本应用查找条（#cm-find）
    //   · Shift-Ctrl-F : 归「全库搜索」（侧栏）
    //   · Shift-Ctrl-Z : 归无干扰（禅）模式；编辑器重做保留 Ctrl-Y
    //   · Tab : 由本块显式实现，与旧 textarea 行为等价（插两个空格、替换选区、光标随后、不跳焦点）
    //   · Shift-Tab : 解绑，回到浏览器默认「焦点前移」——旧 textarea 未接管 Shift-Tab（键盘可从编辑器
    //     退回工具区），若放任 CM 的 basic 键图把它绑成 indentAuto，会丢掉这条 a11y 逃逸路径。
    extraKeys: {
      'Ctrl-F': false,
      'Shift-Ctrl-F': false,
      'Ctrl-G': false,
      'Shift-Ctrl-G': false,
      'Shift-Ctrl-R': false,
      'Shift-Ctrl-Z': false,
      'Shift-Tab': false,
      Tab: function (c) { c.replaceSelection('  '); },
    },
  });
  // change → input 桥：让既有 input 监听（markDirty / 字数 / 编辑预览 / 脑图对照）继续走同一条路径。
  cm.on('change', () => {
    if (cmSilent) return;
    try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
    if (findOpen) scheduleFindRun(); // 文档变了，查找命中要跟着重算
  });
  // scroll → 容器 scroll 事件桥：既有「编辑器滚动 → 预览同频 / 编辑态滚动记忆」靠它
  cm.on('scroll', () => { try { editorEl.dispatchEvent(new Event('scroll')); } catch (_) {} });
  // v2.16 M4-2：选区浮动工具条跟随（唯一真源 syncSelbar） + v2.16 M4-3：/ 斜杠菜单跟随（唯一真源 syncSlash）；
  //   滚动用 rAF 合并高频事件，不做全隐
  // v3.0 批 6b（REQ-2214）：双链补全跟光标走（与斜杠菜单同源事件，互斥：行首 `/` vs `[[` 内）
  cm.on('cursorActivity', () => { syncSelbar(); syncSlash(); syncWiki(); });
  cm.on('focus', () => { syncSelbar(); });
  cm.on('blur', () => { syncSelbar(); });
  cm.on('scroll', () => {
    if (selbarScrollRaf) return;
    selbarScrollRaf = requestAnimationFrame(() => { selbarScrollRaf = 0; syncSelbar(); syncSlash(); });
  });
  // —— textarea 同形接口（代理到 CM API）——
  Object.defineProperty(editorEl, 'value', {
    configurable: true,
    get() { return cm ? cm.getValue() : ''; },
    set(v) {
      if (!cm) return;
      const text = v == null ? '' : String(v);
      cmSilent++;
      try {
        const si = cm.getScrollInfo();
        const prevTop = si.top;
        const prevCur = cm.getCursor();
        cm.setValue(text);
        // 全文替换后把光标 / 滚动夹回原位（避免图床路径替换、AI 落盘等场景跳回文首）
        const line = Math.min(prevCur.line, cm.lastLine());
        cm.setCursor({ line: line, ch: Math.min(prevCur.ch, cm.getLine(line).length) });
        const maxTop = Math.max(0, cm.getScrollInfo().height - si.clientHeight);
        cm.scrollTo(null, Math.min(prevTop, maxTop));
      } finally { cmSilent--; }
    },
  });
  Object.defineProperty(editorEl, 'selectionStart', {
    configurable: true,
    get() { return cm ? cm.indexFromPos(cm.getCursor('from')) : 0; },
    set(v) {
      if (!cm) return;
      const s = Math.max(0, v | 0);
      const curTo = cm.indexFromPos(cm.getCursor('to'));
      cm.setSelection(cm.posFromIndex(s), cm.posFromIndex(Math.max(s, curTo)));
    },
  });
  Object.defineProperty(editorEl, 'selectionEnd', {
    configurable: true,
    get() { return cm ? cm.indexFromPos(cm.getCursor('to')) : 0; },
    set(v) {
      if (!cm) return;
      const e = Math.max(0, v | 0);
      const curFrom = cm.indexFromPos(cm.getCursor('from'));
      cm.setSelection(cm.posFromIndex(Math.min(e, curFrom)), cm.posFromIndex(e));
    },
  });
  Object.defineProperty(editorEl, 'scrollTop', {
    configurable: true,
    get() { return cm ? cm.getScrollInfo().top : 0; },
    set(v) { if (cm) cm.scrollTo(null, v); },
  });
  Object.defineProperty(editorEl, 'scrollHeight', {
    configurable: true,
    get() { return cm ? cm.getScrollInfo().height : 0; },
  });
  Object.defineProperty(editorEl, 'clientHeight', {
    configurable: true,
    get() { return cm ? cm.getScrollInfo().clientHeight : 0; },
  });
  Object.defineProperty(editorEl, 'focus', {
    configurable: true,
    value: function () { if (cm) cm.focus(); },
  });
  // 布局变化（侧栏 / 顶栏收纳、预览 / 脑图分栏、窗口 resize、模式切换）→ 重新测量。
  // 用 ResizeObserver 一网打尽（CM5 不自带容器 resize 监听），比逐处补调 refresh 更不易漏。
  if (typeof ResizeObserver === 'function') {
    let roTimer = null;
    new ResizeObserver(() => {
      clearTimeout(roTimer);
      roTimer = setTimeout(() => { if (cm) { try { cm.refresh(); } catch (_) {} } }, 60);
    }).observe(editorEl);
  }
}
// 容器由隐藏转可见后必须重测一次（display:none 期间 CM 量不到尺寸）
function cmRefresh() {
  if (!cm) return;
  requestAnimationFrame(() => { if (cm) { try { cm.refresh(); } catch (_) {} } });
}
// 全文中「首次出现」的字面量替换（首匹配语义，等价 String.replace(needle, repl) 单次替换）。
// 用于图床粘贴上传的占位符回填；走 CM 区间替换而非整篇 setValue，保留撤销粒度与光标。
function cmReplaceFirst(needle, repl) {
  if (!cm) return false;
  const text = cm.getValue();
  const i = text.indexOf(needle);
  if (i < 0) return false;
  cmSilent++;
  try { cm.replaceRange(repl, cm.posFromIndex(i), cm.posFromIndex(i + needle.length)); }
  finally { cmSilent--; }
  return true;
}

// ============================================================
// ===== v2.12 文档内查找条（Ctrl+F，编辑态）=====
// 能力对齐行业惯例：命中高亮 / 「n/m」计数 / 区分大小写·全词·正则 / 替换·全部替换。
// 为什么不用 CM 自带 addon？——addon/search/search.js 的 doSearch 只给「输入一行、Enter 跳转」
//   的极简对话框：**没有计数、没有开关、没有替换界面**（其面板由 addon/dialog 的 openDialog 生成，
//   是挂在编辑器上的单行 prompt）。本应用要的是 Ctrl+F 一站式的查找替换条，故自带 DOM。
// 本模块只借用 CM 的装饰/定位 API（markText / posFromIndex / indexFromPos / getRange /
//   replaceRange / scrollIntoView），**匹配本身用原生 RegExp 在整篇文本上跑**，三开关语义完全自控。
// 随包关系：addon 目录下的 search 与 dialog 两组**已从随包中剔除**（本模块未调 getSearchCursor / openDialog，
//   留着只是白占体积 + 给 build.files 白名单与审查起噪）。CM 默认键图 keyMap.pcDefault 里
//   Ctrl-F=find / Ctrl-G / Shift-Ctrl-G / Shift-Ctrl-F / Shift-Ctrl-R 已在 initCodeMirror 的 extraKeys
//   里被显式设 false 解绑 —— 即便未来重新随包 search addon，键位仍统一归本条，不会双触发。
const findBarEl = el('cm-find');
let findOpen = false;
let findMatches = [];      // 命中区间：{ from: Pos, to: Pos, index: 文本下标 }
let findIndex = -1;        // 当前定位命中的下标；无命中为 -1
let findMarks = [];        // 全部命中的 markText 句柄
let findCurMark = null;    // 当前命中的 markText 句柄（单独高亮）
let findDebounce = null;   // 输入防抖句柄
let findOpts = { caseSensitive: false, wholeWord: false, regex: false };
let findInputEl = null;    // 查找词输入框
let findCountEl = null;    // n/m 计数
let findRepInputEl = null; // 替换词输入框
const FIND_MAX = 3000;     // 命中上限保险阀：超长文档（几万命中）不致卡死 UI

function buildFindBar() {
  if (!findBarEl || findBarEl.__built) return;
  findBarEl.__built = true;
  findBarEl.innerHTML = '';
  const row1 = document.createElement('div');
  row1.className = 'cf-row';
  findInputEl = document.createElement('input');
  findInputEl.type = 'text';
  findInputEl.className = 'cf-input';
  findInputEl.placeholder = '在本文档中查找…';
  findInputEl.setAttribute('aria-label', '查找内容');
  findCountEl = document.createElement('span');
  findCountEl.className = 'cf-count';
  findCountEl.textContent = '0/0';
  const mkTog = (label, title) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cf-toggle';
    b.textContent = label;
    b.title = title;
    return b;
  };
  const tCase = mkTog('Aa', '区分大小写');
  const tWord = mkTog('W', '全词匹配');
  const tRe = mkTog('.*', '正则表达式');
  const prev = document.createElement('button');
  prev.type = 'button'; prev.textContent = '▲'; prev.title = '上一个命中（Shift+Enter）';
  const next = document.createElement('button');
  next.type = 'button'; next.textContent = '▼'; next.title = '下一个命中（Enter）';
  const close = document.createElement('button');
  close.type = 'button'; close.textContent = '✕'; close.title = '关闭（Esc）';
  row1.append(findInputEl, findCountEl, tCase, tWord, tRe, prev, next, close);

  const row2 = document.createElement('div');
  row2.className = 'cf-row';
  findRepInputEl = document.createElement('input');
  findRepInputEl.type = 'text';
  findRepInputEl.className = 'cf-input';
  findRepInputEl.placeholder = '替换为…（正则模式支持 $1 反向引用）';
  findRepInputEl.setAttribute('aria-label', '替换内容');
  const repBtn = document.createElement('button');
  repBtn.type = 'button'; repBtn.textContent = '替换';
  const repAllBtn = document.createElement('button');
  repAllBtn.type = 'button'; repAllBtn.textContent = '全部替换';
  row2.append(findRepInputEl, repBtn, repAllBtn);

  findBarEl.append(row1, row2);

  findInputEl.addEventListener('input', () => { findIndex = -1; scheduleFindRun(50); });
  findInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); findStep(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFindBar(); }
  });
  findRepInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); findReplaceCurrent(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFindBar(); }
  });
  tCase.addEventListener('click', () => { findOpts.caseSensitive = !findOpts.caseSensitive; tCase.classList.toggle('active', findOpts.caseSensitive); runFind(true); });
  tWord.addEventListener('click', () => { findOpts.wholeWord = !findOpts.wholeWord; tWord.classList.toggle('active', findOpts.wholeWord); runFind(true); });
  tRe.addEventListener('click', () => { findOpts.regex = !findOpts.regex; tRe.classList.toggle('active', findOpts.regex); runFind(true); });
  prev.addEventListener('click', () => findStep(-1));
  next.addEventListener('click', () => findStep(1));
  close.addEventListener('click', () => closeFindBar());
  repBtn.addEventListener('click', () => findReplaceCurrent());
  repAllBtn.addEventListener('click', () => findReplaceAll());
  // 条内指针事件不外冒：避免被别处「点浮层外即关」的 document 监听误判（按键仍走 document 统一分发）
  findBarEl.addEventListener('mousedown', (e) => e.stopPropagation());
  findBarEl.addEventListener('click', (e) => e.stopPropagation());
}

// 由「查找词 + 三开关」构造全局正则；正则非法返回 null（调用点提示，不抛）
function buildFindRegex(q) {
  let src = q;
  if (!findOpts.regex) src = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // 字面量：转义全部元字符
  if (findOpts.wholeWord) src = '\\b(?:' + src + ')\\b';
  let flags = 'g';
  if (!findOpts.caseSensitive) flags += 'i';
  try { return new RegExp(src, flags); } catch (_) { return null; }
}
// 正则替换词展开：把 $1..$9 换成命中的捕获组（字面量模式则原样返回，不做 $ 展开）
function expandFindRepl(repl, re, text) {
  re.lastIndex = 0;
  const mm = re.exec(text);
  if (!mm) return repl;
  return repl.replace(/\$(\d)/g, (_, k) => (mm[+k] == null ? '' : mm[+k]));
}
function clearFindMarks() {
  for (const m of findMarks) { try { m.clear(); } catch (_) {} }
  findMarks = [];
  if (findCurMark) { try { findCurMark.clear(); } catch (_) {} findCurMark = null; }
}
function updateFindCount() {
  if (!findCountEl) return;
  const total = findMatches.length;
  findCountEl.textContent = total ? ((findIndex + 1) + '/' + total) : '0/0';
}
function applyCurrentMark() {
  if (findCurMark) { try { findCurMark.clear(); } catch (_) {} findCurMark = null; }
  if (!cm || findIndex < 0 || findIndex >= findMatches.length) return;
  const m = findMatches[findIndex];
  findCurMark = cm.markText(m.from, m.to, { className: 'cm-find-hit-current' });
}
function revealCurrent() {
  if (!cm || findIndex < 0 || findIndex >= findMatches.length) return;
  const m = findMatches[findIndex];
  try { cm.scrollIntoView({ from: m.from, to: m.to }, 60); } catch (_) {}
}
// 核心：重算全部命中并定位当前命中
//   keepCurrent=true（切开关时）→ 尽量保留原当前命中位置；false（新输入/换文档）→ 取「光标之后首个」
function runFind(keepCurrent) {
  if (!cm || !findBarEl || !findInputEl) return;
  const q = findInputEl.value;
  const prevFrom = (keepCurrent && findIndex >= 0 && findIndex < findMatches.length)
    ? findMatches[findIndex].index : null;
  clearFindMarks();
  findMatches = [];
  findIndex = -1;
  if (!q) { updateFindCount(); return; }
  const re = buildFindRegex(q);
  if (!re) { findCountEl.textContent = '正则错误'; return; }
  const text = cm.getValue();
  let mt;
  while ((mt = re.exec(text))) {
    findMatches.push({ from: cm.posFromIndex(mt.index), to: cm.posFromIndex(mt.index + mt[0].length), index: mt.index });
    if (mt[0].length === 0) re.lastIndex++; // 空匹配防死循环
    if (findMatches.length >= FIND_MAX) break;
  }
  findMarks = findMatches.map((m) => cm.markText(m.from, m.to, { className: 'cm-find-hit' }));
  if (!findMatches.length) { updateFindCount(); return; }
  let idx;
  if (prevFrom != null) {
    idx = findMatches.findIndex((m) => m.index >= prevFrom);
  } else {
    const curIdx = cm.indexFromPos(cm.getCursor('from'));
    idx = findMatches.findIndex((m) => m.index >= curIdx);
  }
  findIndex = idx < 0 ? 0 : idx;
  applyCurrentMark();
  updateFindCount();
  revealCurrent();
}
function scheduleFindRun(delay) {
  clearTimeout(findDebounce);
  findDebounce = setTimeout(() => runFind(false), delay == null ? 60 : delay);
}
// 上/下一次命中（首尾循环）
function findStep(dir) {
  if (!findMatches.length) { runFind(false); if (!findMatches.length) return; }
  findIndex = (findIndex + dir + findMatches.length) % findMatches.length;
  applyCurrentMark();
  updateFindCount();
  revealCurrent();
}
function openFindBar() {
  if (!cm || !currentRel) return;
  buildFindBar();
  // 预填：编辑器里有选中文本时直接作为查找词（行业惯例）
  const sel = (cm.getSelection() || '').trim();
  if (sel && sel.length <= 200) findInputEl.value = sel;
  // 定位：贴编辑区右上角（沿用本项目浮层 position:fixed + getBoundingClientRect 锚定的惯例）
  findBarEl.classList.remove('hidden');
  playOpen(findBarEl); // §15.2.4 浮层开启动效收口（重挂即重放；关闭动画中再开会被 cancelClose 作废）
  const r = editorEl.getBoundingClientRect();
  const w = findBarEl.offsetWidth || 360;
  findBarEl.style.left = Math.max(10, Math.min(r.right - w - 18, window.innerWidth - w - 10)) + 'px';
  findBarEl.style.top = Math.max(10, r.top + 12) + 'px';
  findOpen = true;
  findInputEl.focus();
  findInputEl.select();
  runFind(false);
}
// refocus !== false 时把焦点收回编辑器（Esc / 点 ✕ 关闭的惯例）；
// 离开编辑态（setMode('preview')）由调用点传 false —— 那时编辑器已不可见，抢焦点会打断阅读。
function closeFindBar(refocus) {
  if (!findBarEl) return;
  const wasOpen = findOpen;
  findOpen = false;
  clearTimeout(findDebounce);
  clearFindMarks();
  findMatches = [];
  findIndex = -1;
  if (findCountEl) findCountEl.textContent = '0/0'; // 重置计数，重开时不留上次的 n/m
  closeFloat(findBarEl); // §15.2.4 浮层关闭动效收口（reduced-motion / 无 AnimationEvent 环境直接隐藏）
  if (wasOpen && refocus !== false) { try { if (cm) cm.focus(); } catch (_) {} }
}
function findReplaceCurrent() {
  if (!cm || !findBarEl || !findInputEl) return;
  if (!wysGuard('替换')) return; // v3.1
  if (!findMatches.length) runFind(false);
  if (!findMatches.length) return;
  const q = findInputEl.value;
  const repl = findRepInputEl.value;
  if (findIndex < 0) findIndex = 0;
  const m = findMatches[findIndex];
  const out = findOpts.regex ? expandFindRepl(repl, buildFindRegex(q), cm.getRange(m.from, m.to)) : repl;
  cmSilent++;
  try { cm.replaceRange(out, m.from, m.to); } finally { cmSilent--; }
  try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) { markDirty(); }
  runFind(false); // 文档已变，重算命中（保留条开着）
}
function findReplaceAll() {
  if (!cm || !findBarEl || !findInputEl) return;
  if (!wysGuard('全部替换')) return; // v3.1
  if (!findMatches.length) runFind(false);
  if (!findMatches.length) { toast('没有可替换的命中'); return; }
  const q = findInputEl.value;
  const repl = findRepInputEl.value;
  const re = findOpts.regex ? buildFindRegex(q) : null;
  const total = findMatches.length;
  cmSilent++;
  try {
    // 从后往前替换：前面的替换不改变后面命中的区间下标
    for (let i = findMatches.length - 1; i >= 0; i--) {
      const m = findMatches[i];
      const out = re ? expandFindRepl(repl, re, cm.getRange(m.from, m.to)) : repl;
      cm.replaceRange(out, m.from, m.to);
    }
  } finally { cmSilent--; }
  try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) { markDirty(); }
  runFind(false);
  toast('已全部替换 ' + total + ' 处');
}

initCodeMirror();


// ===== 全局错误捕获（诊断可见性）=====
// 背景：此前多个功能「点了没反应」都是因为渲染层异常被静默吞掉，用户端零线索。
// 这里兜住未捕获异常与 Promise 拒绝，写到用户数据目录的 diag.log，并给出可见提示（不打断操作）。
let diagReported = Object.create(null);
function reportDiag(kind, detail) {
  const key = kind + '|' + String(detail).slice(0, 120);
  if (diagReported[key]) return; // 同一错误只提示一次，避免刷屏
  diagReported[key] = true;
  try {
    if (window.api && typeof window.api.appendDiag === 'function') {
      window.api.appendDiag(kind, String(detail));
    }
  } catch (_) { /* 诊断通道本身失败不递归 */ }
  try {
    if (typeof toast === 'function') toast('运行异常（' + kind + '），详见 diag.log', true);
  } catch (_) { /* toast 尚未就绪 */ }
}
window.addEventListener('error', (e) => {
  const where = e.filename ? e.filename.split(/[\\/]/).pop() + ':' + e.lineno + ':' + e.colno : 'inline';
  reportDiag('error', (e.message || 'unknown') + ' @ ' + where);
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  reportDiag('unhandledrejection', (r && (r.stack || r.message)) || String(r));
});

// ===== 状态 =====
let settings = { theme: 'auto', fontSize: 16, lineHeight: 2, mode: 'preview', sidebarView: 'tree', syntaxHelp: true, scroll: {},
  // v2.2 渲染层新增（真正的默认值由主进程 loadSettings 兜底下发，此处仅为 init 前的访问安全）
  tagSelection: {},                                             // { [libraryId]: tagId | '' } 标签跨库记忆（§14.5）
  sidebarCollapsed: false, topbarCollapsed: false,              // v2.4 C1/C2 界面收纳
  sidebarLevel: 0,                                              // v2.16 M3-a 侧栏三档折叠（0 卡片列 / 1 48px 圆标条 / 2 全隐藏；sidebarCollapsed 是它的派生量）
  sideTab: 'docs',                                             // v2.19 B1 rail 当前标签（v2.19.1 起 docs/recent/search/diary/note/meeting/todo/ai；白名单归一见 RAIL_TABS.some）
  topbarCompact: true,                                          // v2.5 R1 顶栏次级控件收纳（默认极简）
  mindmapStyle: 'mono',                                         // v2.5 R6 脑图风格
  fxLevel: 'standard',                                          // v2.9 P4-A 粒子强度（off/standard/rich，真默认由主进程兜底）
  diaryTemplate: null,                                          // v2.4 F1 日记模板（null=内置兜底）
  readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, // 阅读背景（§14.2）
  previewOn: false,                                             // 编辑同步预览开关（§14.3）
  fullscreenHintShown: false,                                   // v2.2 #11：首次进全屏提示只弹一次
  officeHintShown: false,                                      // v3.0 批 4（REQ-2012）：Office 导入降级清单「不再提示」一次性位
  officeExportHintShown: false,                                // v3.0 批 5（REQ-2102）：导出保真边界告知「不再提示」一次性位
  clipSaveImages: false,                                       // v3.0 批 5（REQ-2106）预留开关：剪藏时保存图片副本到库内（默认关＝仅保留链接）
  aiPaneState: 'expanded',                                      // v2.16 M5-b1：AI 一等栏三态真源（'expanded'|'rail'|'hidden'）
  aiPaneW: 380,                                                 // v2.16 M5-b1：一等栏展开态宽（px，钳制 [300,560]）
  aiPaneSide: 'right',                                          // v3.1 REQ #14②：AI 面板位置 'right'（默认）| 'left'
  // v2.18 M9（V18-10 悬浮球回归 · 路线 B）：真正的默认值由主进程 loadSettings 兜底下发，此处仅为 init 前的访问安全
  bubbleOn: true,                                               // 悬浮球总开关（默认开；「主题/外观」弹窗里可关）
  bubblePos: null,                                              // 拖动位置记忆 { left, top }（视口坐标）| null = 默认右下角
  // v3.0 T-03（REQ-2003）：场景 override —— 只存 diff 的双层对象 { [libId]: { [维度key]: value } }。
  //   真默认由主进程 loadSettings 形状守卫兜底（照 cloudTrust 范式），此处仅为 init 前的访问安全；
  //   归一（形状 + 逐键白名单）见 normalizeSceneOverrides，写盘只走 persist()。
  sceneOverrides: {},
  // v3.0 批 10（REQ-3003）：自建场景数组（每项与 SCENE_DEFS 同构 + custom:true）。
  //   真默认由主进程 loadSettings 兜底；归一（形状 + 白名单重建）见 normalizeUserScenes，写盘只走 persist()。
  userScenes: [] };
let libraries = [];
let activeLibId = null;
let tree = [];
let flatFiles = [];
let items = [];
let templates = [];
let currentRel = null;
let currentRaw = '';
let dirty = false;
// v2.16 M4-1a：当前文档标题的单一真源（原由顶栏 #now-title 承担）。renderCurrent 写、updateZenBar 落到 #zen-title。
let currentTitle = '';
let mode = 'preview';
let view = 'tree';
let currentType = '';
const expanded = new Set();

const LINE_HEIGHTS = [1.8, 2, 2.4];
const FONT_MIN = 14;
const FONT_MAX = 22;
const TYPE_ORDER = ['现代散文随笔', '古典诗词文赋', '中外文学经典'];
// v2.7 R3：类型工具列定义（17 需求 R3 拍板三类；v2.9 P2 待办升为第四行入口）。
// type 列的取值 = 文档「**标签：**」行的首个标签（main.js parseTags → it.type），必须与
// 主进程 TEMPLATES[].type 以及模板 body 里的标签行三处一致——同组模板统一打同一个标签，
// 否则同类文档会散到不同列里。
//
// ★ v2.9 P2：match[] = 该类型在「已落库 it.type」上的匹配集（键 → 落库值）。
//   口径与主进程 db/stats.js 的 TYPE_KEY_TO_DOC_TYPES **必须一致**：那是统计口径真源，
//   这里只服务侧栏列表筛选。note 必须收编三档作者自动分类——真实摘抄库里大量文档
//   没有「**标签：**」行（如 2026-09-20_荷塘月色.md 只有「**作者：**」行），
//   其 it.type 取的是作者分类；只match '摘抄笔记' 会让摘抄视图在真实库显示 0 条。
//   改这张表必须同步改 db/stats.js 那张，反之亦然（同一张表、两个消费点）。
const TYPE_DEFS = [
  { key: 'diary',   label: '日记',     icon: '☀', tpl: 'diary',   defPath: '日记', match: ['日记'] },
  { key: 'note',    label: '摘抄笔记', icon: '❝', tpl: 'excerpt', defPath: '笔记',
    match: ['摘抄笔记', '现代散文随笔', '古典诗词文赋', '中外文学经典'] },
  { key: 'meeting', label: '会议周报', icon: '👥', tpl: 'meeting', defPath: '会议', match: ['会议周报'] },
  // v2.19 B1：待办随四类一起升为 rail「待办事项」标签（入口从 .view-toggle 第四段 → rail，UI 规范 E1）
  { key: 'todo',    label: '待办事项', icon: '☑', tpl: 'todo',    defPath: '待办', match: ['待办事项'] },
];
function typeDef(key) { return TYPE_DEFS.find((d) => d.key === key) || null; }
function typeDefByLabel(label) { return TYPE_DEFS.find((d) => d.label === label) || null; }
// v2.19 B1：四类内容视图的标签 id（与 TYPE_DEFS[].key 同源，单处定义）——
//   rail 标签族 / applySideTab 八路分发 / setView 档位对齐 / 类型操作条 共用；改动四类范围只改这一处。
const TYPE_TAB_IDS = ['diary', 'note', 'meeting', 'todo'];

// ===== v2.16 M1-b：固定工作台入口区 —— 统一 24×24 线性图标 =====
// 数据取自 docs/设计稿/v2.16 视觉重构（小张）.html:551-554。stroke=currentColor → 色随 .type-ops-row
// 的 color 走，**零字面色值**、天然主题安全。TYPE_DEFS[].icon（emoji）保留不动（其它消费点未知）。
const SVG_NS = 'http://www.w3.org/2000/svg';
const TYPE_ICONS = {
  diary: [
    ['rect', { x: '4', y: '5.5', width: '16', height: '14.5', rx: '2.5' }],
    ['path', { d: 'M4 10h16' }],
    ['path', { d: 'M8.5 3.5v4M15.5 3.5v4' }],
    ['circle', { cx: '12', cy: '15', r: '1.7' }],
  ],
  note: [
    ['path', { d: 'M6.5 4h7l4 4v12h-11z' }],
    ['path', { d: 'M13.5 4v4h4' }],
    ['path', { d: 'M9.5 13h5M9.5 16.5h3' }],
  ],
  meeting: [
    ['circle', { cx: '9.5', cy: '9', r: '2.7' }],
    ['path', { d: 'M4.6 18.2c0-2.7 2.1-4.5 4.9-4.5s4.9 1.8 4.9 4.5' }],
    ['circle', { cx: '16.8', cy: '10.3', r: '2.1' }],
    ['path', { d: 'M14.1 17.9c.3-2 1.5-3.2 3-3.2 1.4 0 2.4 1.1 2.7 3.2' }],
  ],
  todo: [
    ['rect', { x: '4.5', y: '4.5', width: '15', height: '15', rx: '3.2' }],
    ['path', { d: 'M8.4 12.2l2.6 2.7 4.7-5.4' }],
  ],
};
/**
 * 建一枚 24×24 线性图标 DOM（不经 index.html 的 <symbol>/<use>，免得动被钉死的 <head>）。
 * ★ 防御：vm 门禁 stub（_check_v28/v29）只实现 document.createElement，**没有 createElementNS**
 *   → 返回 null，调用方退回 emoji 文本，保证 vm 环境渲染结果与改动前一致（门禁不红）。
 */
function buildTypeIcon(key) {
  const spec = TYPE_ICONS[key];
  if (!spec) return null;
  if (typeof document === 'undefined' || !document || typeof document.createElementNS !== 'function') return null;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ti-ico');
  svg.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', 'currentColor');
  g.setAttribute('stroke-width', '1.6');
  g.setAttribute('stroke-linecap', 'round');
  g.setAttribute('stroke-linejoin', 'round');
  for (const pair of spec) {
    const node = document.createElementNS(SVG_NS, pair[0]);
    for (const k in pair[1]) node.setAttribute(k, pair[1][k]);
    g.appendChild(node);
  }
  svg.appendChild(g);
  return svg;
}
// 固定工作台绑定快照（workbench:get 的 items 按 key 索引）；null = 未取到 → 渲染退回库内计数
let workbenchState = null;

// 归档路径（相对当前库）：用户可在类型工具列右键修改；缺省回落到定义里的 defPath
function typePathOf(key) {
  const m = (settings.typePaths && typeof settings.typePaths === 'object') ? settings.typePaths : {};
  const d = typeDef(key);
  const v = m[key];
  return (typeof v === 'string' && v.trim())
    ? v.trim().replace(/^[\\/]+/, '').replace(/[\\/]+$/, '')
    : (d ? d.defPath : '');
}
function setTypePath(key, p) {
  const m = Object.assign({}, settings.typePaths || {});
  m[key] = p;
  persist({ typePaths: m });
}

// ===== 设置持久化 =====
// v2.19 B8（捎带 A-5）：原实现用**单个 saveTimer** 去抖 →
//   短时间内两次 persist **不同字段**时，clearTimeout 抹掉第一次的定时器，
//   而闭包里的 patch 只带第二次的键 → **前一次写盘被静默丢弃**。
// 修法（合并待写 patch）：pending patch 累积进一个对象，定时器到点一次性写**合并结果**。
//   · 调用点签名不变（persist({...}) 单参对象）→ 既有 40+ 处调用零改。
//   · Object.assign(settings, patch) 仍即时生效（内存态立刻自洽，渲染读得到）。
//   · 落盘时把 Object.assign({}, 累积 patch) 整份交给主进程 merge（主进程 setSettings 本就是 patch 合并语义）。
/* V219_B8_PERSIST_BEGIN */
let pendingSaveTimer = null;
let pendingSavePatch = null;
function persist(patch) {
  Object.assign(settings, patch);
  pendingSavePatch = Object.assign(pendingSavePatch || {}, patch); // 累积待写键（后写覆盖同键，异键互不丢）
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(() => {
    const merged = pendingSavePatch;
    pendingSaveTimer = null;
    pendingSavePatch = null;
    window.api.setSettings(merged);
  }, 400);
}
/* V219_B8_PERSIST_END */

// ===== 主题 =====
// id 与 styles.css 里的 body[data-theme='...'] 一一对应
// sw = 卡片上的双色示意（背景 + 强调色），跟随系统项单独标
const THEMES = [
  // —— 基础配色 group:'basic'（v2.3 D17：18 套统一标注 group，向后兼容兜底归 basic）——
  { id: 'paper', name: '米白', dark: false, group: 'basic', bg: '#f7f5f0', panel: '#efece4', text: '#3a352c', accent: '#9a6b3f' },
  { id: 'sepia', name: '羊皮纸', dark: false, group: 'basic', bg: '#f6ecd8', panel: '#ece0c6', text: '#43382a', accent: '#a3672c' },
  { id: 'green', name: '护眼绿', dark: false, group: 'basic', bg: '#e9f0e6', panel: '#dde7d9', text: '#30402f', accent: '#4a7c59' },
  { id: 'celadon', name: '青瓷', dark: false, group: 'basic', bg: '#eef3f4', panel: '#e0e9ea', text: '#2c3d40', accent: '#2f7d86' },
  { id: 'dark', name: '暖黑', dark: true, group: 'basic', bg: '#1f1d1a', panel: '#292622', text: '#d8d2c4', accent: '#c98f56' },
  { id: 'night', name: '暮蓝', dark: true, group: 'basic', bg: '#1c2130', panel: '#252b3d', text: '#cdd6ea', accent: '#6f9ae0' },
  { id: 'ink', name: '墨黑', dark: true, group: 'basic', bg: '#101010', panel: '#191919', text: '#e8e8e8', accent: '#c9a227' },
  // —— 传统色谱 group:'classic' ——
  { id: 'songyan', name: '松烟入墨', dark: true, group: 'classic', bg: '#2C363F', panel: '#333E48', text: '#D6ECF0', accent: '#FF8560', desc: '玄青底 · 月白字 · 朱砂点睛' },
  { id: 'sujuan', name: '素绢春晓', dark: false, group: 'classic', bg: '#FCEFE8', panel: '#F5E4DA', text: '#425066', accent: '#146A96', desc: '鱼肚白底 · 黛蓝字 · 靛蓝点睛' },
  { id: 'gongqiang', name: '宫墙暮雪', dark: true, group: 'classic', bg: '#3B2E36', panel: '#46363E', text: '#FFFDE8', accent: '#D4A843', desc: '绛紫底 · 象牙白字 · 赤金点睛' },
  { id: 'yuguo', name: '雨过天青', dark: false, group: 'classic', bg: '#EDF4F3', panel: '#E0EDEB', text: '#22403C', accent: '#1F6F68', desc: '浅青底 · 深青字 · 清透极简' },
  { id: 'dunhuang', name: '敦煌飞天', dark: true, group: 'classic', bg: '#3D2B1F', panel: '#4A372A', text: '#E8DCC5', accent: '#E8865C', desc: '赭褐底 · 胡粉字 · 矿物颜料层' },
  { id: 'songci', name: '宋瓷冰裂', dark: false, group: 'classic', bg: '#D6E4E1', panel: '#C8DAD6', text: '#3A3A3A', accent: '#4A5B6A', desc: '粉青底 · 墨灰字 · 低饱和温润' },
  { id: 'taoyao', name: '桃夭灼灼', dark: false, group: 'classic', bg: '#F8E8E8', panel: '#F1DCDC', text: '#4A3038', accent: '#A83A4A', desc: '退红底 · 紫檀字 · 春日明媚' },
  { id: 'xinghan', name: '星汉灿烂', dark: true, group: 'classic', bg: '#1A1E28', panel: '#232936', text: '#D0D8E0', accent: '#D4A843', desc: '玄色底 · 月白字 · 星轨金属感' },
  // —— 中性色 group:'neutral'（06 §15.1.1，色值与 styles.css 变量块一致）——
  { id: 'mo', name: '墨', dark: true, group: 'neutral', bg: '#0A0A0A', panel: '#161616', text: '#EDEDED', accent: '#D8D2C4', dot: '#E8756A', desc: '纯黑 OLED 底 · 月白字 · 墨上落砂（层次靠 panel+line 边框，阴影只兜底浮层）' },
  { id: 'zhi', name: '纸', tag: '纯白', dark: false, group: 'neutral', bg: '#FFFFFF', panel: '#F7F7F6', text: '#1F1F1F', accent: '#44403A', desc: '纯白打印纸底 · 暖墨灰点睛 · 白纸落墨' },
  { id: 'yan', name: '岩', dark: false, group: 'neutral', bg: '#F5F5F4', panel: '#EBEAE7', text: '#262523', accent: '#57534E', desc: '柔灰底 · 深岩字 · 素净低噪（语义色独立调校，见 15.1.2 证据表）' },
];
const THEME_MAP = {};
for (const t of THEMES) THEME_MAP[t.id] = t;

/* V3_SCENE_DEFS_BEGIN */
// ===== v3.0 批 1 T-01（REQ-2001）：六场景常量 SCENE_DEFS（场景平台化地基） =====
// 依据：需求基线 §3.5.4 完整差异矩阵（6 场景 × 12 项）+ 批 1 拍板（P-1 素材收集进首版枚举；
//   P-5 视图域 = tree / list / cardwall / outline，时间线/看板砍掉 → workbenchView 暂存 'list'）。
// 字段 17 项：key/label/family/railOrder/railHidden/defaultTab/typeKeys/cardTypes/newDefault/
//   workbenchView/templateSet/agent/theme/officeOn/exportFormat/searchSort/collapse。
// 命名铁律（基线 §3.9）：family（life/work/create）仅作展示分组字段，不构成嵌套层级——六场景是
//   一张平铺数组，消费方不得按 family 聚合出第二真源；门禁 _check_v3_scene.js 钉平铺结构。
// ★ key 禁用 diary/note/meeting/todo 四值（_check_v29.js 全文件 key 四值计数 ===4 守 TYPE_DEFS 真源；
//   六键 daily/collect/office/project/conference/write，会议场景用 conference 不用 meeting）。
// ★ 全文 key: ' 计数收紧钉 = TYPE_DEFS 4 + 本表 6 = 34（_check_v3_scene.js）。
// workbenchView 值域：tree / list / cardwall（批 6 建）/ outline（批 6 建）——批 1 只存值不消费。
// ★★ theme 字段（★ 不是死字段，别删）：v3.0 外壳批次（REQ-S09）起**界面层不再消费**它 ——
//   用户 2026-10-20 拍板「主题稳、工具变」，切场景绝不再改主题（applyScene / undoSceneSwitch 里的
//   theme 读写与 applyTheme 调用已全部删除，见 V3_S09_NO_THEME / V3_S09_UNDO_NO_THEME 标记区）。
//   ★ 保留原因 = **导入导出契约字段**：scene/index.js 的 SCENE_FIELDS / SCENE_USER_KEYS 都是 17 字段同构，
//     少一个字段会让老用户导出的场景文件导不进来（或被静默截断），round-trip 直接断。
//   ★ 处置规矩：**六条的值原样保留**（paper / zhi / mo），不改不删；将来若要做「主题随场景（可开关）」，
//     只需在消费侧复活，不用做数据迁移。
//   ★ 取值口径（保留说明用）：只从既有 18 套 THEMES 取值，矩阵产品名映射：
//     书卷→paper（米白）/ 清晰→zhi（纸）/ 墨迹→mo（墨）。
// typeKeys/cardTypes/newDefault 中尚未建设的类型键（clip/tag/doc/prd/milestone/task/stakeholder/
//   minutes/action/chapter/character/setting 等）为批 4~6 规划值，批 1 只存不消费。
// ★★ 批 7b（REQ-2303）cardTypes 悬空键清理 —— 消费链是 sceneCardPool() → cardTypeDef(raw)，
//   未注册键一律归 custom，而 sceneCardPool 又按 key 去重 → **整个卡片池塌成一项「其他」**。
//   所以 cardTypes 里每个键都必须是 CARD_TYPES 的真键（门禁 _check_v3_workscene.js B1 钉住）：
//     · task 从 project.cardTypes 移除 —— A2 的「任务」是**文件结构**（里程碑→任务→交付物），
//       不是卡片类型；留在这里它会以 custom 身份把池子拽塌。
//     · meeting 从 conference.cardTypes 移除 —— meeting 已是**文档类型**（typeKeys 里有），
//       同一个名字占「文档类型」和「卡片类型」两个层级只会让用户搞不清自己在建什么。
//     · action 从 conference.cardTypes 移除 —— 等 B2（REQ-2401 行动项）真做任务卡时再加回来，
//       现在加就是一个指向未来的悬空键。
//   ★ CHG-18（7b 验收裁决 1）：conference **不许留空** —— 空不是「没有卡」，而是走
//     sceneCardPool 的 `if (!pool.length)` 回落 CARD_TYPES **全集**，等于把这格 H3 交还全局默认
//     （差异矩阵在这一格上失效）。拍板默认集 = 会议场景最常见的三类：
//     客户（外部参会方）/ 同事（内部参会人）/ 术语（行业黑话）。门禁 B7 钉住「work 三场景非空」。
// collapse：场景初始侧栏折叠位——批 1 未拍板各场景取值，统一 null = 不接管（回落用户当前值），批 2/3 再填。
// ★★ tools 字段（v3.0 外壳批次 REQ-S10 ①）：**场景工具组**，界面层真正消费的维度。
//   为什么加它：REQ-S09 把 theme 摘掉后，切场景只剩 rail 布局一处可见差异；用户点「切换场景」时
//   界面变化太小（「切了跟没切一样」）。tools 把「这个场景启用哪几组能力」显式化：
//     值是工具组 key 数组（'office' 办公 / 'writing' 写作 / 'meeting' 会议 / 'collect' 采集），
//     空数组 = 该场景不启用任何工具组（日常记录就是「什么都不要，只要记录」）。
//   ★ officeOn 的处置：**保留但降为派生值**，由 tools 是否含 'office' 推出（下方 hasTool 单一判据）。
//     这么做的原因 —— officeOn 是 scene/index.js 的 SCENE_FIELDS 契约字段（导入导出 17 字段同构），
//     直接删会让老场景文件导不进来；且 main.js:1194 有一份逐场景相等的 SCENE_OFFICE_ON 母表做门控。
//     派生 = 「一个真源（tools） + 一个兼容投影（officeOn）」，两份值不会漂移（门禁钉逐场景相等）。
//   ★ 消费纪律：新增的工具组能力一律问 hasTool(libId, 'xxx')，**禁止再写 isOfficeEnabled 之外的临时判据**。
const SCENE_TOOL_KEYS = ['office', 'writing', 'meeting', 'collect'];
const SCENE_DEFS = [
  { key: 'daily', label: '日常记录', family: 'life',
    railOrder: ['diary', 'note', 'todo', 'docs', 'search', 'recent', 'ai'],
    railHidden: ['meeting', 'project', 'task', 'meetings'],
    defaultTab: 'diary', typeKeys: ['diary', 'note', 'todo'], cardTypes: [], newDefault: 'diary',
    workbenchView: 'list', templateSet: 'daily', agent: '记录助手', theme: 'paper',
    tools: [], officeOn: false, exportFormat: 'md', searchSort: 'mtime', collapse: null },
  { key: 'collect', label: '素材收集', family: 'life',
    railOrder: ['note', 'docs', 'search', 'recent', 'ai'],
    railHidden: ['diary', 'meeting', 'todo', 'project', 'task', 'meetings'],
    defaultTab: 'note', typeKeys: ['note', 'clip', 'tag'], cardTypes: [], newDefault: 'note',
    workbenchView: 'cardwall', templateSet: 'collect', agent: '采集助手', theme: 'paper',
    tools: ['collect'], officeOn: false, exportFormat: 'md', searchSort: 'mtime', collapse: null },
  { key: 'office', label: '通用办公', family: 'work',
    // ★ 批 7c：办公 = 工作总台 → protocol 三入口（project/task/meetings）都挂，紧跟 todo
    railOrder: ['meeting', 'docs', 'todo', 'project', 'task', 'meetings', 'search', 'recent', 'ai'],
    railHidden: ['diary', 'note'],
    defaultTab: 'meeting', typeKeys: ['meeting', 'doc', 'prd'], cardTypes: ['term', 'client'], newDefault: 'doc',
    workbenchView: 'list', templateSet: 'office', agent: '办公助手', theme: 'zhi',
    tools: ['office', 'meeting'], officeOn: true, exportFormat: 'docx', searchSort: 'mtime', collapse: null },
  { key: 'project', label: '项目管理', family: 'work',
    // ★ 批 7c 收口补丁（主理人裁决，缺口 1 关闭）：项目管理场景**自己挂自己**且放第一位 ——
    //   「切到这个场景，第一眼该看到的就是它的主工作台」；railOrder 只是顺序数组，self-reference 无技术问题。
    //   同步把 project 从 railHidden 摘掉（railHidden 必须恒等于 池 − railOrder，门禁 B3 钉住精确补集）。
    railOrder: ['project', 'todo', 'task', 'docs', 'meeting', 'search', 'recent', 'ai'],
    railHidden: ['diary', 'note', 'meetings'],
    defaultTab: 'todo', typeKeys: ['milestone', 'task', 'stakeholder'], cardTypes: ['project', 'colleague'], newDefault: 'task',
    workbenchView: 'list', templateSet: 'project', agent: '项目助手', theme: 'zhi',
    tools: ['office'], officeOn: true, exportFormat: 'docx', searchSort: 'due', collapse: null },
  { key: 'conference', label: '会议跟踪', family: 'work',
    // ★ 批 7c：会议聚合入口 meetings 与既有 meeting（会议周报）相邻并存（裁决 A：两个 id 两种语义）
    railOrder: ['meeting', 'meetings', 'todo', 'docs', 'search', 'recent', 'ai'],
    railHidden: ['diary', 'note', 'project', 'task'],
    defaultTab: 'meeting', typeKeys: ['minutes', 'action'], cardTypes: ['client', 'colleague', 'term'], newDefault: 'meeting',
    workbenchView: 'list', templateSet: 'conference', agent: '会议助手', theme: 'zhi',
    tools: ['office', 'meeting'], officeOn: true, exportFormat: 'md', searchSort: 'meetingDate', collapse: null },
  { key: 'write', label: '长篇创作', family: 'create',
    railOrder: ['docs', 'note', 'search', 'recent', 'ai'],
    railHidden: ['diary', 'meeting', 'todo', 'project', 'task', 'meetings'],
    defaultTab: 'docs', typeKeys: ['chapter', 'character', 'setting'], cardTypes: ['character', 'faction', 'location', 'item'], newDefault: 'chapter',
    workbenchView: 'outline', templateSet: 'write', agent: '责编', theme: 'mo',
    tools: ['writing'], officeOn: false, exportFormat: 'docx', searchSort: 'chapterOrder', collapse: null },
];
// 场景 key 白名单归一（照 settings.sideTab 的 RAIL_TABS.some 归一范式）：
//   缺失 / 空 / 非法值（含四值撞名）→ 'daily'。边界 8：库缺 scene 字段回落日常记录，不报错。
// ★★ v3.0 批 10（REQ-3003 / D-59）：白名单从「内置 6」扩成「**内置 ∪ 自建**」合并表。
//   合并表**唯一出口** = allSceneDefs()，三个消费方（normalizeSceneKey / normalizeSceneValue /
//   resolveSceneValue）一律经它取表 —— 禁止任何一处再自己拼一次（第二真源必然漂移）。
//   ★ 本区体顶层**不许碰 settings**：_check_v3_scene.js / _check_v3_rail11.js 都用
//     `new Function(区体)` 沙箱跑它，那里没有 settings → 只能函数体内 `typeof` 守卫。
//   ★ 只认 `custom === true` 的条目：内置 6 个恒无此键，所以「来源」在结构上不可伪造。
function customSceneDefs() {
  const out = [];
  const arr = (typeof settings !== 'undefined' && settings && Array.isArray(settings.userScenes))
    ? settings.userScenes : [];
  for (const s of arr) {
    if (s && typeof s === 'object' && !Array.isArray(s) && s.custom === true
      && typeof s.key === 'string' && s.key && typeof s.label === 'string' && s.label) out.push(s);
  }
  return out;
}
function allSceneDefs() { return SCENE_DEFS.concat(customSceneDefs()); }

function normalizeSceneKey(raw) {
  return allSceneDefs().some((s) => s.key === raw) ? raw : 'daily';
}
// 场景维度值白名单归一：取值域 = 六场景该字段出现过的全部值（数组展平去重）。
//   合法返回原值；非法返回 null（调用方视同「该层缺席」，回落下一层）。
//   批 1 供 T-03 的 override 归一使用；批 3 场景差异接线同样走这里，不得另写第二套白名单。
// ★ 批 10：展平源改为 allSceneDefs()（自建场景带来的新值自动纳入值域，仍不是写死清单）。
function normalizeSceneValue(field, raw) {
  const dom = [];
  for (const s of allSceneDefs()) {
    const v = s[field];
    if (Array.isArray(v)) { for (const x of v) if (dom.indexOf(x) < 0) dom.push(x); }
    else if (v !== null && v !== undefined && dom.indexOf(v) < 0) dom.push(v);
  }
  return dom.indexOf(raw) >= 0 ? raw : null;
}
/* V3_SCENE_DEFS_END */

/* V3_SCENE_RESOLVE_BEGIN */
// ===== v3.0 T-03（REQ-2003）：场景值三层回退 —— 单点出口 =====
// 基线 §3.6：最终值 = 用户手改项（overrides） ?? 库级场景默认（SCENE_DEFS[library.scene]）
//   ?? 全局默认（代码内置 = 日常记录）。批 1 只建解析器 + settings 归一，批 3 场景差异接线
//   全部走 resolveSceneValue，**禁止第二套解析**（门禁 _check_v3_scene_fallback.js 钉唯一定义）。
// ★ 写盘纪律：本区零 setTimeout / 零 saveTimer —— settings 落盘只走 persist()（合并去抖，
//   _check_v219_b8.js:69 反向钉守「无第二 saveTimer」）。
// ★ 批 2（T-05）追加：sessionSceneOverride = 会话级临时场景（**不落 settings**）。
//   会话层挂在②层之上（临时切 = 换「库级场景默认值」，override 照旧最高）；声明放本区最前，
//   保证 resolveSceneValue 运行时无 TDZ；门禁沙箱（批 1 的 new Function 注入）里同区声明 → 行为不变。
let sessionSceneOverride = null;
// normalizeSceneOverrides：sceneOverrides 形状守卫（首行判空，防 Number(null)===0 类坑）+
//   逐库逐键白名单校验（normalizeSceneValue），非法键值剔除、空库条目整体删除 → 只存合法 diff。
//   返回 true = 有变化（调用方须 persist 落盘）；false = 已干净（不触发无谓写盘）。
function normalizeSceneOverrides() {
  if (!settings.sceneOverrides || typeof settings.sceneOverrides !== 'object' || Array.isArray(settings.sceneOverrides)) {
    settings.sceneOverrides = {};
    return true;
  }
  let changed = false;
  for (const libId of Object.keys(settings.sceneOverrides)) {
    const m = settings.sceneOverrides[libId];
    if (!m || typeof m !== 'object' || Array.isArray(m)) { delete settings.sceneOverrides[libId]; changed = true; continue; }
    for (const k of Object.keys(m)) {
      if (normalizeSceneValue(k, m[k]) === null) { delete m[k]; changed = true; }
    }
    if (!Object.keys(m).length) { delete settings.sceneOverrides[libId]; changed = true; }
  }
  return changed;
}
// resolveSceneValue(libId, key)：三层回退解析。
//   ① override：settings.sceneOverrides[libId][key]（hasOwnProperty 只认自身键防原型链；值非法视同缺席）
//   ② 库级：SCENE_DEFS[normalizeSceneKey(该库 scene)][key]（库不在册/scene 非法 → 归一 daily）
//   ③ 全局：SCENE_DEFS.daily[key]（代码内置 = 日常记录，基线 §3.6）
//   全部缺席（如 collapse 批 1 统一 null）→ 返回 null，调用方用自己的兜底（不接管）。
function resolveSceneValue(libId, key) {
  const ov = settings.sceneOverrides && settings.sceneOverrides[libId];
  if (ov && Object.prototype.hasOwnProperty.call(ov, key)) {
    const v = normalizeSceneValue(key, ov[key]);
    if (v !== null) return v;
  }
  const lib = libraries.find((l) => l.id === libId) || null;
  // v3.0 批 2（T-05）：会话级临时场景优先于库默认（不落 settings）；typeof 守卫 → 门禁沙箱
  //   注入环境下未声明时等同缺席（批 1 的 _check_v3_scene_fallback.js 沙箱兼容不变）。
  const sceneKey = (typeof sessionSceneOverride === 'string' && sessionSceneOverride) ? sessionSceneOverride : (lib ? lib.scene : null);
  const def = sceneKey ? allSceneDefs().find((s) => s.key === sceneKey) : null; // ② 层：scene 非法/库不在册 → 缺席
  if (def && def[key] !== null && def[key] !== undefined) return def[key];
  const base = SCENE_DEFS.find((s) => s.key === 'daily');
  if (base && base[key] !== null && base[key] !== undefined) return base[key];
  return null;
}
/* V3_SCENE_RESOLVE_END */

/* V3_SCENE_CUSTOM_BEGIN */
// ===== v3.0 批 10（REQ-3003 / D-59）：场景自建 —— settings.userScenes =====
// 形状：数组，每项**与 SCENE_DEFS 条目同构**（同 17 字段）+ `custom: true`。
//   `custom: true` 是唯一的来源标记：内置 6 个恒无此键 → 一切编辑/删除入口按它拒绝
//   （**模块层拒绝，不是 UI 藏按钮**：UI 藏了，脚本/其它入口照样能改内置）。
// key 生成：用户只填 label → 小写、非字母数字转 '-'、限长 24、与已占用 key 去重加后缀。
//   必须拒绝三种：与内置 6 key 撞名 / 撞 rail 标签禁用四值（硬约束 11：diary/note/meeting/todo）/ 空 label。
// ★ 本区零 DOM、零 setTimeout；写盘一律走 persist()（禁第二 saveTimer，_check_v219_b8.js:69 反向钉）。
// ★ 本区禁止出现 `key: '` 字面量（_check_v3_scene.js 用「SCENE 标记区 key: ' 计数 === 6」钉内置表；
//   自建条目一律用赋值式构造：def.key = key）。
const USER_SCENE_MAX = 20;                                          // 自建上限（再多胶囊面板就不可用）
const SCENE_KEY_FORBIDDEN = ['diary', 'note', 'meeting', 'todo'];   // 硬约束 11：rail 标签 id 禁用四值
const SCENE_LABEL_MAX = 12;                                         // 胶囊/面板放得下的长度
// 与 SCENE_DEFS 条目同构的 18 字段（自建条目逐个继承「日常记录」的默认值）
// ★★ 加字段的规矩（v3.0 外壳批次 B-2）：**SCENE_DEFS 增一个字段，本表与 scene/index.js 的
//   SCENE_FIELDS 必须在同一提交里一起补**。漏一个 = 该字段在导出入链路上被静默丢弃
//   （tools 就是这么漏的：建库/建场景时继承到 undefined，导出再导入就少一维）。
const SCENE_USER_KEYS = ['key', 'label', 'family', 'railOrder', 'railHidden', 'defaultTab', 'typeKeys',
  'cardTypes', 'newDefault', 'workbenchView', 'templateSet', 'agent', 'theme', 'tools',
  'officeOn', 'exportFormat', 'searchSort', 'collapse'];

function userSceneList() {
  return (settings && Array.isArray(settings.userScenes)) ? settings.userScenes : [];
}
// label → key 基串（不含去重后缀）；纯 ASCII 归一，中文 label 会落成 'scene' 基串
function sceneKeyBase(label) {
  let s = String(label == null ? '' : label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > 24) s = s.slice(0, 24).replace(/-+$/g, '');
  return s || 'scene';
}
// 建场景：返回 { ok, code, message, key, def }；失败一律**不写** settings（调用方只管 toast）
function createUserScene(label) {
  const raw = (label == null ? '' : String(label)).trim();
  if (!raw) return { ok: false, code: 'SCENE_LABEL_EMPTY', message: '场景名不能为空' };
  if (raw.length > SCENE_LABEL_MAX) {
    return { ok: false, code: 'SCENE_LABEL_TOO_LONG', message: '场景名最多 ' + SCENE_LABEL_MAX + ' 个字' };
  }
  if (allSceneDefs().some((s) => s.label === raw)) {
    return { ok: false, code: 'SCENE_LABEL_DUP', message: '已有同名场景' };
  }
  if (userSceneList().length >= USER_SCENE_MAX) {
    return { ok: false, code: 'SCENE_MAX', message: '自建场景最多 ' + USER_SCENE_MAX + ' 个' };
  }
  const base = sceneKeyBase(raw);
  // ★ 撞内置 key：拒绝（不静默加后缀 —— 用户以为建成了「日常」，其实是个同名的第二真源）
  if (SCENE_DEFS.some((s) => s.key === base)) {
    return { ok: false, code: 'SCENE_KEY_BUILTIN', message: '「' + base + '」是内置场景的 key，请换个名字' };
  }
  if (SCENE_KEY_FORBIDDEN.indexOf(base) >= 0) {
    return { ok: false, code: 'SCENE_KEY_FORBIDDEN', message: '「' + base + '」是保留字（rail 标签 id），请换个名字' };
  }
  const taken = allSceneDefs().map((s) => s.key);
  let key = base; let n = 1;
  while (taken.indexOf(key) >= 0) { n++; key = base + '-' + n; } // 与**自建**重名 → 去重加后缀
  const baseDef = SCENE_DEFS.find((s) => s.key === 'daily');
  const def = {};
  for (const k of SCENE_USER_KEYS) def[k] = Array.isArray(baseDef[k]) ? baseDef[k].slice() : baseDef[k];
  def.key = key;
  def.label = raw;
  def.family = 'custom';   // 面板单列「自建族」；三族（life/work/create）是内置场景的视觉分组
  def.custom = true;
  settings.userScenes = userSceneList().concat([def]);
  persist({ userScenes: settings.userScenes });
  return { ok: true, code: '', message: '', key: key, def: def };
}
// 改场景：只允许改 label（改 key 会切断库引用；其余维度是「场景手改项」override 的事）
function updateUserScene(key, patch) {
  const def = allSceneDefs().find((s) => s.key === key) || null;
  if (!def) return { ok: false, code: 'SCENE_NOT_FOUND', message: '没有这个场景' };
  if (def.custom !== true) return { ok: false, code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可改' };
  const next = (patch && patch.label != null) ? String(patch.label).trim() : '';
  if (!next) return { ok: false, code: 'SCENE_LABEL_EMPTY', message: '场景名不能为空' };
  if (next.length > SCENE_LABEL_MAX) {
    return { ok: false, code: 'SCENE_LABEL_TOO_LONG', message: '场景名最多 ' + SCENE_LABEL_MAX + ' 个字' };
  }
  if (allSceneDefs().some((s) => s.key !== key && s.label === next)) {
    return { ok: false, code: 'SCENE_LABEL_DUP', message: '已有同名场景' };
  }
  for (const s of userSceneList()) if (s && s.key === key) s.label = next;
  persist({ userScenes: userSceneList() });
  return { ok: true, code: '', message: '', key: key };
}
// 删场景（连坐一次做完，不留半态）：
//   ① 删 userScenes 条目 ② 引用它的库 lib.scene **真改写**为 daily 并落盘
//   ③ 清这些库的 settings.sceneOverrides 残留（手改项是相对被删场景表达的，留着就是悬空 diff）
//   ★ ②③ 必须真写盘（persist 带 libraries + sceneOverrides），不是「读的时候糊弄过去」。
function deleteUserScene(key) {
  const def = allSceneDefs().find((s) => s.key === key) || null;
  if (!def) return { ok: false, code: 'SCENE_NOT_FOUND', message: '没有这个场景', relinked: [], cleared: [] };
  if (def.custom !== true) {
    return { ok: false, code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可删', relinked: [], cleared: [] };
  }
  settings.userScenes = userSceneList().filter((s) => !(s && s.key === key));
  const relinked = []; const cleared = [];
  const libs = Array.isArray(libraries) ? libraries : [];
  const nextLibs = libs.map((l) => {
    const scene = normalizeSceneKey(l.scene);
    if (l.scene === key) relinked.push(l.id);
    return { id: l.id, name: l.name, path: l.path, scene: scene };
  });
  for (const libId of relinked) {
    if (settings.sceneOverrides && Object.prototype.hasOwnProperty.call(settings.sceneOverrides, libId)) {
      delete settings.sceneOverrides[libId]; cleared.push(libId);
    }
  }
  persist({ userScenes: settings.userScenes, libraries: nextLibs, sceneOverrides: settings.sceneOverrides });
  for (const l of libs) { const nl = nextLibs.find((x) => x.id === l.id); if (nl) l.scene = nl.scene; }
  if (typeof sessionSceneOverride === 'string' && sessionSceneOverride === key) sessionSceneOverride = null;
  return { ok: true, code: '', message: '', relinked: relinked, cleared: cleared };
}
// 启动归一（形状守卫 + 白名单重建，与 normalizeSceneOverrides 同范式）；返回 true = 有变化（调用方 persist）
function normalizeUserScenes() {
  if (!settings) return false;
  const arr = settings.userScenes;
  if (!Array.isArray(arr)) { settings.userScenes = []; return true; }
  const out = []; let changed = false;
  for (const s of arr) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || s.custom !== true) { changed = true; continue; }
    if (typeof s.key !== 'string' || !s.key) { changed = true; continue; }
    if (typeof s.label !== 'string' || !s.label.trim()) { changed = true; continue; }
    if (SCENE_DEFS.some((b) => b.key === s.key) || SCENE_KEY_FORBIDDEN.indexOf(s.key) >= 0) { changed = true; continue; }
    if (out.some((o) => o.key === s.key)) { changed = true; continue; }
    out.push(s);
  }
  if (out.length > USER_SCENE_MAX) { changed = true; out.length = USER_SCENE_MAX; }
  if (changed) settings.userScenes = out;
  return changed;
}
// 库引用兜底：scene 不在「内置 ∪ 自建」里 → 回落 daily（外部手改 settings 也能自愈）
function relinkOrphanLibScenes() {
  const libs = Array.isArray(libraries) ? libraries : [];
  const valid = allSceneDefs().map((s) => s.key);
  let changed = false;
  const next = libs.map((l) => {
    const scene = valid.indexOf(l.scene) >= 0 ? l.scene : 'daily';
    if (scene !== l.scene) changed = true;
    return { id: l.id, name: l.name, path: l.path, scene: scene };
  });
  if (changed) for (const l of libs) { const nl = next.find((x) => x.id === l.id); if (nl) l.scene = nl.scene; }
  return { changed: changed, libraries: next };
}
/* V3_SCENE_CUSTOM_END */

/* V3_CARD_BEGIN */
// ===== v3.0 批 6a（REQ-2201~2205）：设定卡内核（卡头双形态 / 三层体量 / 类型白名单）=====
// 依据基线 §5.1 原文：三层体量（L0 单册 / L1 分类册 / L2 独立卡）、卡头双形态
//   （册内卡 = 紧贴标题的 `>` 引用块；独立卡 = frontmatter）、层级约定
//   `#` 册名 / `##` 一张卡 / `###` 卡内子段、CARD_TYPES 白名单、引用只写卡名。
// 为什么整块是**渲染层纯函数**：零 fs、零 IPC → 门禁 `new Function` 直接沙箱单测（不起 Electron）。
const CARD_ROOT = '设定';          // 设定册根目录名（L0/L1/L2 全在这棵子树下）
// 册内切片点：**只有 `##` 是卡片边界**。`###` 是卡内子段（外貌/性格/关系…），切了就变三张卡。
const CARD_SPLIT_HEADS = ['## '];
// §5.1 原文 7 类（数组顺序 = 展示顺序，渲染层直接取 label，不另建映射表）
// ★ 批 7b（REQ-2303）工作族 6 类**已加**（原「批 7 预留扩展点」占位结束）：
//   client 客户 / project 项目 / colleague 同事 / supplier 供应商 / term 术语 / contract 合同
//   追加位置 = 既有 6 类之后、custom **之前** —— custom 是兜底（未知类型归它），
//   它一旦不在最后，「兜底」就会被当成普通类型参与去重/回落判断。顺序即契约。
const CARD_TYPES = [
  { key: 'character', label: '人物' },
  { key: 'faction', label: '势力' },
  { key: 'place', label: '地点' },
  { key: 'item', label: '物品' },
  { key: 'system', label: '体系' },
  { key: 'event', label: '事件' },
  { key: 'client', label: '客户' },
  { key: 'project', label: '项目' },
  { key: 'colleague', label: '同事' },
  { key: 'supplier', label: '供应商' },
  { key: 'term', label: '术语' },
  { key: 'contract', label: '合同' },
  // ★ 批 9a（REQ-2501 / 裁决 B9-1）：分镜 —— AI 素材生成的**蓝图卡**（md 真源，不进 glean-ai）。
  //   追加位置同样在 custom **之前**：custom 永远是兜底（未知类型归它），插到它后面就破坏「兜底在最后」。
  { key: 'storyboard', label: '分镜' },
  { key: 'custom', label: '其他' },
];
// 别名表：批 1 的 SCENE_DEFS.write.cardTypes 落的是 'location'（§3.5.4 矩阵中文「地点」的早期英译），
//   §5.1 原文键名是 place。此处做一次归一，避免场景卡片池里出现未注册键。
const CARD_TYPE_ALIAS = { location: 'place' };
const CARD_TYPE_CUSTOM = { key: 'custom', label: '其他' };

// 类型归一：★ R-01 未知类型归 custom 且**原值保留**（写错字不丢信息）；
// ★ R-02 读原值不读兜底值 —— 不用 `map[k] || '其他'` 那种写法（缺 key 会被伪装成「其他」，
//   用户永远看不出自己写错了；这里 raw 永远带回用户原值）。
function cardTypeDef(raw) {
  const v = (raw === null || raw === undefined) ? '' : String(raw).trim();
  const k = CARD_TYPE_ALIAS[v] || v;
  // 同时认 key（character）与 label（人物）—— 引用块形态里人写的是中文，两种都要能归一到同一张卡
  const hit = CARD_TYPES.find((t) => t.key === k || t.label === k);
  if (hit) return { key: hit.key, label: hit.label, raw: v };
  return { key: CARD_TYPE_CUSTOM.key, label: CARD_TYPE_CUSTOM.label, raw: v };
}

// 「a、b, c」→ ['a','b','c']（中文顿号 / 中英逗号 / 分号 / 斜杠都吃，空项丢弃）
function splitCardList(v) {
  return String(v == null ? '' : v).split(/[、,，;；\/]+/).map((x) => x.trim()).filter(Boolean);
}

/**
 * 卡头解析（**一份解析器**吃两种形态）。
 * @param {string} text 一张卡的全文（含标题行；L2 时就是整篇）
 * @returns {{form:'frontmatter'|'quote'|'none', fields:object, body:string}}
 *   fields = { name, type, typeKey, typeLabel, typeRaw, aliases[], tags[], oneLine }
 * ★ 关系不写进卡头（R-03）：卡头只有这五项，关系一律靠正文 `[[双链]]`。
 */
function parseCardHeader(text) {
  const s = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const lines = s.split('\n');
  let form = 'none';
  let fields = { name: '', type: '', aliases: [], tags: [], oneLine: '' };
  let headEnd = 0;
  // ★ 批 9a：卡头**原始键值包**（不解释、不归一、不丢键）。分镜卡要在卡头里带 `场景域 / 角色 / 平台`
  //   三个专属字段，而 fields 只认「卡头五项」（R-03）—— 与其在外面另写一套卡头解析（第二真源），
  //   不如让这唯一一份解析器把它已经读出来的键值包原样交出去。对既有消费方零影响（只多一个键）。
  let headBag = {};

  // ① 独立卡形态：frontmatter
  if (lines.length && lines[0].trim() === '---') {
    let close = -1;
    for (let k = 1; k < lines.length; k++) { if (lines[k].trim() === '---') { close = k; break; } }
    if (close > 0) {
      form = 'frontmatter';
      const fm = {};
      for (let k = 1; k < close; k++) {
        const c = lines[k].indexOf(':');
        if (c < 0) continue;
        fm[lines[k].slice(0, c).trim()] = lines[k].slice(c + 1).trim();
      }
      headBag = fm;
      fields = {
        name: fm.name || '',
        type: fm.type || '',
        aliases: splitCardList(fm.aliases),
        tags: splitCardList(fm.tags),
        oneLine: fm.summary || fm.oneLine || fm['一句话'] || '',
      };
      headEnd = close + 1;
    }
  }

  // ② 册内卡形态：紧贴标题的 `>` 引用块（读不到 frontmatter 才走这里）
  if (form === 'none') {
    let hIdx = -1;
    for (let k = 0; k < lines.length; k++) { if (lines[k].indexOf(CARD_SPLIT_HEADS[0]) === 0) { hIdx = k; break; } }
    let qIdx = -1;
    for (let k = (hIdx < 0 ? 0 : hIdx + 1); k < lines.length; k++) {
      if (lines[k].trim() === '') continue;   // 标题与卡头之间允许空行
      if (lines[k].indexOf('>') === 0) { qIdx = k; }
      break;                                  // 第一个非空行不是 `>` → 这张卡没有卡头
    }
    if (qIdx >= 0) {
      form = 'quote';
      const seg = {};
      for (const part of lines[qIdx].replace(/^>\s?/, '').split('｜')) {
        const c = part.indexOf('：');
        if (c < 0) continue;
        seg[part.slice(0, c).trim()] = part.slice(c + 1).trim();
      }
      headBag = seg;
      const q = (k) => seg[k] || '';
      fields = {
        name: hIdx >= 0 ? lines[hIdx].replace(/^##\s*/, '').trim() : '',
        type: q('类型'),
        aliases: splitCardList(q('别名')),
        tags: splitCardList(q('标签')),
        oneLine: q('一句话'),
      };
      headEnd = qIdx + 1;
    } else {
      // 无卡头：宽容解析（卡名回落标题，正文照旧）—— 温和提示不报错（§5.6 口径）
      fields = { name: hIdx >= 0 ? lines[hIdx].replace(/^##\s*/, '').trim() : '', type: '', aliases: [], tags: [], oneLine: '' };
      headEnd = hIdx >= 0 ? hIdx + 1 : 0;
    }
  }

  // ③ 正文：剥掉卡头；再剥掉残留的 `## 卡名` 标题行（卡名已在 fields.name，正文不该自带元信息）
  let rest = lines.slice(headEnd);
  // ★ bodyOffset（0-based，相对本卡文本）：正文第一行在**原文**里的位置。
  //   关系图要用它把 `[[双链]]` 的行号换算成源文件真实行号（点边跳回原文那一行）。
  //   不记录偏移就只能事后按文本反查首行 —— 遇到重复行会跳错位置，属于静默错。
  let skipped = 0;
  const dropBlank = (arr) => { let i = 0; while (i < arr.length && arr[i].trim() === '') i++; return arr.slice(i); };
  const before1 = rest.length;
  rest = dropBlank(rest);
  skipped += before1 - rest.length;
  if (rest.length && rest[0].indexOf(CARD_SPLIT_HEADS[0]) === 0) {
    const before2 = rest.length;
    rest = dropBlank(rest.slice(1));
    skipped += before2 - rest.length + 1;
  }

  const td = cardTypeDef(fields.type);
  // type 归一成**规范键**（已知类型），未知/空则保原值 → 双形态字段可比对，且不丢用户原话
  const typeCanon = td.key === 'custom' ? (td.raw || '') : td.key;
  return {
    form: form,
    fields: {
      name: fields.name || '',
      type: typeCanon,
      typeKey: td.key,
      typeLabel: td.label,
      typeRaw: td.raw,
      aliases: fields.aliases || [],
      tags: fields.tags || [],
      oneLine: fields.oneLine || '',
    },
    body: rest.join('\n'),
    bodyOffset: headEnd + skipped,
    // 卡头原始键值包（批 9a：分镜卡读 `场景域 / 角色 / 平台`；fields 仍严格只装卡头五项）
    head: headBag,
  };
}

/**
 * 三层体量识别（只看路径，不读盘）。
 * @returns {null|{level:0|1|2, book:string, category:string, name:string, rel:string}}
 */
function classifyCardFile(rel) {
  const r = String(rel == null ? '' : rel).replace(/\\/g, '/');
  const segs = r.split('/').filter(Boolean);
  if (!segs.length) return null;
  const file = segs[segs.length - 1];
  const stem = file.replace(/\.(md|markdown)$/i, '');
  if (segs.length === 1) return stem === CARD_ROOT ? { level: 0, book: CARD_ROOT, category: '', name: '', rel: r } : null;
  if (segs[0] !== CARD_ROOT) return null;
  if (segs.length === 2) return { level: 1, book: CARD_ROOT, category: stem, name: '', rel: r };
  if (segs.length === 3) return { level: 2, book: CARD_ROOT, category: segs[1], name: stem, rel: r };
  return null;
}

/**
 * 把一篇设定文档切成卡（L0/L1 按 `##` 切；L2 整篇一张）。
 * @returns {{level:number, info:object|null, cards:Array<{name,line,fields,body,form}>}}
 */
function splitCards(text, rel) {
  const info = classifyCardFile(rel);
  const s = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const level = info ? info.level : 1;
  if (level === 2) {
    const one = parseCardHeader(s);
    return {
      level: 2, info: info, cards: [{
        name: one.fields.name || (info && info.name) || '',
        line: 1, fields: one.fields, body: one.body, form: one.form,
        bodyLine: (one.bodyOffset || 0) + 1,
      }],
    };
  }
  const lines = s.split('\n');
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (CARD_SPLIT_HEADS.some((h) => lines[i].indexOf(h) === 0)) starts.push(i);
  }
  const cards = [];
  for (let n = 0; n < starts.length; n++) {
    const from = starts[n];
    const to = n + 1 < starts.length ? starts[n + 1] : lines.length;
    const one = parseCardHeader(lines.slice(from, to).join('\n'));
    cards.push({
      name: one.fields.name || lines[from].replace(/^#+\s*/, '').trim(),
      line: from + 1,
      fields: one.fields,
      body: one.body,
      form: one.form,
      // ★ 正文首行的**绝对** 1-based 行号（关系图换算 `[[双链]]` 行号要用；见 parseCardHeader 的 bodyOffset）
      bodyLine: from + (one.bodyOffset || 0) + 1,
    });
  }
  return { level: level, info: info, cards: cards };
}

/**
 * 卡名唯一性（同作品内）。重名**报错不静默** —— 引用只写卡名，重名等于链路指错卡。
 * @returns {Array<{name:string, rels:string[]}>} rels 给出**全部冲突位置**，用户才找得到
 */
function findCardDuplicates(cards) {
  const all = {};
  for (const c of (Array.isArray(cards) ? cards : [])) {
    const name = String((c && c.name) || '').trim();
    if (!name) continue;
    const rel = String((c && c.rel) || '');
    if (!all[name]) all[name] = [];
    if (all[name].indexOf(rel) < 0) all[name].push(rel);
  }
  const m = {};
  for (const name of Object.keys(all)) m[name] = all[name].length > 1;
  const dup = [];
  for (const name of Object.keys(all)) {
    if (m[name]) dup.push({ name: name, rels: all[name] });
  }
  return dup;
}

/**
 * 卡头序列化：把 fields 写回指定形态（升格 / 并入时自动改写卡头用）。
 * ★ 只写「卡头这五项」，关系一律不写（R-03：关系靠正文 [[双链]]）。
 */
function cardHeaderText(fields, form) {
  const f = fields || {};
  const aliases = (f.aliases || []).join('、');
  const tags = (f.tags || []).join('、');
  if (form === 'frontmatter') {
    const lines = ['---'];
    lines.push('name: ' + (f.name || ''));
    // type 写**规范键**（character），不写中文 label —— 两种形态才能解析出同一张卡
    if (f.typeKey && f.typeKey !== 'custom') lines.push('type: ' + f.typeKey);
    else if (f.type) lines.push('type: ' + f.type);
    if (aliases) lines.push('aliases: ' + aliases);
    if (tags) lines.push('tags: ' + tags);
    if (f.oneLine) lines.push('summary: ' + f.oneLine);
    lines.push('---', '');
    return lines.join('\n');
  }
  return '> 类型：' + (f.typeLabel || f.type || '')
    + ' ｜ 别名：' + aliases
    + ' ｜ 标签：' + tags
    + ' ｜ 一句话：' + (f.oneLine || '') + '\n';
}

/**
 * 升格 / 并入的核心：**只改写卡头形态，正文一字不动**。
 * @param {string} text      一张卡的全文（含标题行）
 * @param {'frontmatter'|'quote'} targetForm 目标形态（L2 用 frontmatter，册内卡用 quote）
 * @param {{name?:string}} [opts] 需要改卡名时传（默认沿用原卡名）
 */
function rewriteCardAs(text, targetForm, opts) {
  const o = opts || {};
  const one = parseCardHeader(text);
  const name = String(o.name || one.fields.name || '').trim();
  const fields = Object.assign({}, one.fields, { name: name });
  const head = cardHeaderText(fields, targetForm === 'frontmatter' ? 'frontmatter' : 'quote');
  const body = String(one.body || '').replace(/^\n+/, '');
  if (targetForm === 'frontmatter') return head + '## ' + name + '\n\n' + body;
  return '## ' + name + '\n' + head + '\n' + body;
}
/* V3_CARD_END */
/* V3_STORYBOARD_BEGIN */
// ===== v3.0 批 9a（REQ-2501~2505 / 2508 / 2509）：AI 素材生成「蓝图 + 适配器」纯逻辑层 =====
// 定位：**零 DOM / 零 IPC / 零 fs** 的「解析 + 编译」层 —— 门禁 `new Function` 直接沙箱单测（不起 Electron、
//   不联网、不读盘）。产出物落盘与调用链是批 9b，本区一个字都不碰 IO。
// 主理人裁决（B9-1 ~ B9-5）落成代码的五条：
//   ① 蓝图 = md 分镜卡（`## 卡名` + `>` 卡头 + 四个 `###` 槽位子段）；`### 产出` 段是**清单不是真源**
//      （真源是素材文件本身）→ 只解析成 outputs[]，绝不回写、绝不据此判定素材是否真的存在。
//   ② 适配器 = 注册表 + `slots` 槽位消费声明 —— 插拔的关键。`ignoredSlots` 非空时 warnings 必须有一句人话，
//      那是「这次丢了什么」唯一给人看的来源。
//   ③ 平台技术参数**一律不承诺精确数值**（基线 §5.8 原话：开发前须以官方文档复核）。`params` 只作 UI 声明，
//      编译逻辑里既不读 params、也不出现任何数字 —— 门禁反向钉住（防「逻辑里写死一份、params 里再复制一份」）。
//   ④ 一致性句（D-83）的**内容**只来自设定卡的结构化字段；卡不存在 → 降级为仅角色名 + warnings 明说，
//      **绝不编造**人物特征。
//   ⑤ 风格包走 templates 三层（复用既有 `type` 字段承载 kind 语义，值 = stylepack）。本区只做「按 type 路由 +
//      按适配器 key 取段」的纯函数；把 raw 送进渲染层的通道归批 9b（本批不新开 IPC，handle 保持 33）。
// 依赖纪律：卡头解析**只有一份** —— 复用 V3_CARD 区的 `parseCardHeader` + `splitCardList`，本区不另写第二套。
const SB_SLOT_DEFS = [
  { key: 'shot', label: '镜头', head: '镜头' },
  { key: 'motion', label: '动态', head: '动态' },
  { key: 'sound', label: '声音', head: '声音' },
  { key: 'ending', label: '结尾', head: '结尾' },
];
const SB_SLOT_KEYS = SB_SLOT_DEFS.map((d) => d.key);
const SB_SLOT_LABEL = SB_SLOT_DEFS.reduce((m, d) => { m[d.key] = d.label; return m; }, {});
const SB_OUTPUT_HEAD = '产出';
// 分镜卡头专属字段：引用块形态写中文键、frontmatter 形态写英文键，两种都要认（否则双形态不等价）
const SB_FIELD_ALIAS = {
  '场景域': 'scene', scene: 'scene',
  '角色': 'characters', characters: 'characters',
  '平台': 'platform', platform: 'platform',
};
const SB_SPEC_NOTE = '规格以平台官方文档为准（基线 §5.8：开发前须以官方文档复核；本版不承诺时长 / 分辨率 / 帧率等精确数值）';

// ---------- 小工具（纯字符串，无副作用） ----------
/** 多行槽位内容压成一行（换行 → 「，」），编译产物是给人读的连续文本 */
function sbLine(v) {
  return String(v == null ? '' : v).split('\n').map((x) => x.trim()).filter(Boolean).join('，');
}
/** 标签化拆分：`大仰拍远景 · 背影，缓慢推进` → ['大仰拍远景','背影','缓慢推进'] */
function sbTags(v) {
  return String(v == null ? '' : v).split(/[·、,，;；\/|]+/).map((x) => x.trim()).filter(Boolean);
}
/** 取一个槽位的内容（缺槽位 = 空串，**合法**，不是错误） */
function sbSlot(bp, key) {
  const s = (bp && bp.slots) ? bp.slots[key] : '';
  return String(s == null ? '' : s).trim();
}
/** 把 `### ` 子段切出来：{ sections:{子段名:内容}, order:[子段名…] }（子段名不去重，只按出现顺序） */
function sbSections(body) {
  const lines = String(body == null ? '' : body).replace(/\r\n/g, '\n').split('\n');
  const sections = {};
  const order = [];
  let cur = '';
  for (const ln of lines) {
    const m = /^###\s+(.+?)\s*$/.exec(ln);
    if (m) {
      cur = m[1].trim();
      if (!Object.prototype.hasOwnProperty.call(sections, cur)) { sections[cur] = []; order.push(cur); }
      continue;
    }
    if (cur) sections[cur].push(ln);
  }
  for (const k of Object.keys(sections)) sections[k] = sections[k].join('\n').trim();
  return { sections: sections, order: order };
}
/** `### 产出` 段 → [{done,text,target}]（清单，**不写回**；target = 行内反引号里的路径） */
function sbParseOutputs(text) {
  const out = [];
  for (const raw of String(text == null ? '' : text).split('\n')) {
    const m = /^\s*[-*+]\s+\[([ xX])\]\s*(.+?)\s*$/.exec(raw);
    if (!m) continue;
    const body = m[2];
    const t = /`([^`]+)`/.exec(body);
    out.push({ done: /[xX]/.test(m[1]), text: body, target: t ? t[1].trim() : '' });
  }
  return out;
}
/** `[[玉玄枢]]` / `[[玉玄枢|玉枢]]` / `玉玄枢、沈砚舟` → ['玉玄枢','沈砚舟']（去重保序） */
function sbNames(v) {
  const s = String(v == null ? '' : v);
  const out = [];
  const re = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
  let m = null;
  while ((m = re.exec(s))) {
    const n = m[1].trim();
    if (n && out.indexOf(n) < 0) out.push(n);
  }
  if (out.length) return out;
  for (const one of splitCardList(s)) if (out.indexOf(one) < 0) out.push(one);
  return out;
}
/** 卡头里的分镜专属字段（键名中英双认；未识别键原样忽略，不丢不猜） */
function sbHeadFields(head) {
  const out = { scene: '', platform: '', characters: [] };
  const bag = (head && typeof head === 'object') ? head : {};
  for (const k of Object.keys(bag)) {
    const raw = String(k == null ? '' : k).trim();
    const key = SB_FIELD_ALIAS[raw] || SB_FIELD_ALIAS[raw.toLowerCase()] || '';
    if (!key) continue;
    if (key === 'characters') out.characters = sbNames(bag[k]);
    else out[key] = String(bag[k] == null ? '' : bag[k]).trim();
  }
  return out;
}

/**
 * 分镜卡（蓝图）解析。
 * @param {string} cardText 一张卡的全文（含 `## 卡名` 与卡头；L2 时就是整篇）
 * @returns {{ok:boolean, title:string, fields:object, slots:object, outputs:Array, warnings:Array, form:string}}
 * ★ 卡头走 `parseCardHeader`（一份解析器吃 frontmatter / `>` 两种形态），本函数只补「分镜专属字段 + 四槽位」。
 * ★ 缺某个槽位子段是**合法**的（返回空串）；四个都空才 ok=false（那说明这不是一张分镜卡）。
 */
function storyboardFromCard(cardText) {
  const one = parseCardHeader(cardText);
  const f = (one && one.fields) || {};
  const head = sbHeadFields(one && one.head);
  const sec = sbSections(one && one.body);
  const slots = {};
  for (const d of SB_SLOT_DEFS) slots[d.key] = sec.sections[d.head] || '';
  const filled = SB_SLOT_KEYS.filter((k) => slots[k] !== '');
  const warnings = [];
  if (!filled.length) {
    warnings.push('没有找到任何槽位子段（### 镜头 / ### 动态 / ### 声音 / ### 结尾），这张卡当不了分镜蓝图');
  }
  const typeKey = f.typeKey || 'custom';
  if (typeKey !== 'storyboard') {
    warnings.push('卡头类型是「' + (f.typeLabel || '其他') + '」，不是「分镜」—— 仍按分镜卡解析（宽容，不报错）');
  }
  return {
    ok: filled.length > 0,
    title: String(f.name || '').trim(),
    form: one && one.form ? one.form : 'none',
    fields: {
      type: f.type || '',
      typeKey: typeKey,
      typeLabel: f.typeLabel || '其他',
      scene: head.scene,
      platform: head.platform,
      characters: head.characters,
    },
    slots: slots,
    outputs: sbParseOutputs(sec.sections[SB_OUTPUT_HEAD] || ''),
    warnings: warnings,
  };
}

// ---------- 一致性句（D-83）：内容只来自设定卡结构化字段，缺卡即降级 ----------
/** 从一张设定卡里抽出可用于一致性约束的结构化摘要（类型 + 一句话）；抽不到返回空串 */
function sbCardDigest(card) {
  if (!card || typeof card !== 'object') return '';
  const f = (card.fields && typeof card.fields === 'object') ? card.fields : card;
  const bits = [];
  const tl = String(f.typeLabel || '').trim();
  const ol = String(f.oneLine || f.summary || '').trim();
  if (tl) bits.push(tl);
  if (ol) bits.push(ol);
  return bits.join('｜');
}
/**
 * 拼一致性约束句。
 * @param {object} bp  蓝图（只用 fields.characters）
 * @param {object} ctx { getCard(name) => 设定卡|null }（**注入式**，本区不摸全局卡库）
 * @returns {{lines:string[], warnings:string[]}}
 * ★ 卡存在 → 用卡里的「类型 + 一句话」拼具体约束；卡不存在 / 卡里没可用字段 → 只写角色名 + warnings 明说。
 */
function sbConsistency(bp, ctx) {
  const names = (bp && bp.fields && Array.isArray(bp.fields.characters)) ? bp.fields.characters : [];
  const getCard = (ctx && typeof ctx.getCard === 'function') ? ctx.getCard : null;
  const lines = [];
  const warnings = [];
  for (const nm of names) {
    const name = String(nm == null ? '' : nm).trim();
    if (!name) continue;
    let card = null;
    if (getCard) { try { card = getCard(name); } catch (_) { card = null; } }
    const digest = sbCardDigest(card);
    if (card && digest) {
      lines.push('Keep ' + name + '（' + digest + '）的外貌、服饰与气质 consistent across shots.');
      continue;
    }
    lines.push('Keep ' + name + ' consistent across shots.');
    if (!getCard) warnings.push('未接入设定卡查询，一致性约束「' + name + '」已降级为仅角色名');
    else if (card) warnings.push('设定卡「' + name + '」缺类型 / 一句话字段，一致性约束已降级为仅角色名');
    else warnings.push('找不到设定卡「' + name + '」，一致性约束已降级为仅角色名');
  }
  return { lines: lines, warnings: warnings };
}
/**
 * 一致性约束的统一落地口（5 个适配器共用一份，避免「有的平台拼、有的忘拼」）。
 * @param {Array<string>} parts    产物片段（就地 push）
 * @param {Array<string>} warnings 告警（就地 push）
 * @param {object} bp / ctx        透传给 sbConsistency
 * @param {string} [prefix]        行前缀（叙事型平台用它区分段落，如 'Consistency: '）
 */
function sbApplyConsistency(parts, warnings, bp, ctx, prefix) {
  const c = sbConsistency(bp, ctx);
  for (const w of c.warnings) warnings.push(w);
  for (const l of c.lines) parts.push((prefix || '') + l);
  return parts;
}

// ---------- 风格包（REQ-2508 / D-82 A：走 templates 三层的 raw md） ----------
/**
 * 风格包 md 分段：`## 通用` / `## 负面` / `## <适配器 key>`。
 * @returns {{common:string, negative:string, byKey:object, keys:string[]}}
 */
function sbStyleParse(raw) {
  const text = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
  const map = {};
  const order = [];
  let cur = '';
  for (const ln of text.split('\n')) {
    const m = /^##\s+(.+?)\s*$/.exec(ln);
    if (m) {
      cur = m[1].trim();
      if (!Object.prototype.hasOwnProperty.call(map, cur)) { map[cur] = []; order.push(cur); }
      continue;
    }
    if (cur) map[cur].push(ln);
  }
  const out = { common: '', negative: '', byKey: {}, keys: order };
  for (const k of Object.keys(map)) {
    const v = map[k].join('\n').trim();
    const lk = k.toLowerCase();
    if (lk === '通用' || lk === 'common' || lk === 'base') out.common = v;
    else if (lk === '负面' || lk === 'negative' || lk === 'avoid') out.negative = v;
    else out.byKey[lk] = v;
  }
  return out;
}
/**
 * 按适配器 key 取风格段。没有该平台的专属段 → 只吃通用段（**合法**，不报错不瞎猜）。
 * @returns {{common:string, specific:string, negative:string, hasAny:boolean}}
 */
function sbStylePick(raw, adapterKey) {
  const p = sbStyleParse(raw);
  const key = String(adapterKey == null ? '' : adapterKey).trim().toLowerCase();
  const specific = key ? (p.byKey[key] || '') : '';
  return {
    common: p.common,
    specific: specific,
    negative: p.negative,
    hasAny: !!(p.common || specific || p.negative),
  };
}
/** 从模板列表里挑出风格包（复用 `type` 字段承载 kind 语义，值 = stylepack；普通模板一个不漏地排除） */
function stylePackPick(list) {
  const arr = Array.isArray(list) ? list : [];
  return arr.filter((t) => t && String(t.type == null ? '' : t.type).trim().toLowerCase() === 'stylepack')
    .map((t) => ({ id: String(t.id || ''), name: String(t.name || t.id || ''), desc: String(t.desc || ''), source: String(t.source || 'builtin') }));
}

// ---------- 适配器注册表（REQ-2503 / D-80 / REQ-2509） ----------
// ★ 5 个全做（D-80 原文「先 H3 + Seedance 打样」被 REQ-2509 覆盖：批 9 是最后一个功能批，没有后补窗口）。
// ★ params 只作 UI 声明：`form` 描述编译形态（narrative 叙事简报 / tags 标签倾向），**编译逻辑里不读它**。
// ★ 批 9b-2（REQ-2507 / 主理人裁决 B9-7）：新增 `gen` = **生成方式声明**，本版只有一种取值：
//   `{ mode: 'copy' }` —— 把提示词编出来交给用户复制到平台生成（出口就是提示词，见基线 §5.8.4
//   「适配器 = 编译器」）。`{ mode: 'api' }` 是**给未来留的语义位**：真正接入某平台官方接口时才声明它，
//   在此之前工具侧见到 api 一律 `ok:false / NOT_IMPLEMENTED`，**绝不伪造成功**（理由与三条依据见
//   tools/glean-tools.js 的 V3_GENERATE_TOOL 区注释：没有官方规格 / 不是本项目 provider / 各家异步模型互不兼容）。
const ADAPTERS = [
  {
    key: 'h3',
    label: 'MiniMax H3（海螺 3.0）',
    kinds: ['video'],
    slots: ['shot', 'motion', 'sound', 'ending'],
    params: { form: 'narrative' },
    gen: { mode: 'copy' },
    compile: function sbCompileH3(bp, ctx) {
      const parts = [];
      const warnings = [];
      const subj = sbSubject(bp);
      const shot = sbLine(sbSlot(bp, 'shot'));
      const motion = sbLine(sbSlot(bp, 'motion'));
      const sound = sbLine(sbSlot(bp, 'sound'));
      const ending = sbLine(sbSlot(bp, 'ending'));
      if (subj) parts.push('主体：' + subj + '。');
      if (shot) parts.push('镜头：' + shot + '。');
      if (motion) parts.push('动态：' + motion + '。');
      if (sound) parts.push('声音：' + sound + '。');
      sbApplyConsistency(parts, warnings, bp, ctx, '');
      const st = sbStylePick(ctx && ctx.stylePack, ctx && ctx.adapterKey);
      if (st.common) parts.push('风格：' + sbLine(st.common) + '。');
      if (st.specific) parts.push('本平台要点：' + sbLine(st.specific) + '。');
      if (st.negative) parts.push('负面词：' + sbLine(st.negative) + '。');
      if (ending) parts.push('结尾构图：' + ending + '。');
      return { text: parts.join('\n'), warnings: warnings };
    },
  },
  {
    key: 'sora',
    label: 'Sora 2',
    kinds: ['video'],
    slots: ['shot', 'motion', 'sound', 'ending'],
    params: { form: 'narrative' },
    gen: { mode: 'copy' },
    compile: function sbCompileSora(bp, ctx) {
      const parts = [];
      const warnings = [];
      const subj = sbSubject(bp);
      const shot = sbLine(sbSlot(bp, 'shot'));
      const motion = sbLine(sbSlot(bp, 'motion'));
      const sound = sbLine(sbSlot(bp, 'sound'));
      const ending = sbLine(sbSlot(bp, 'ending'));
      if (shot) parts.push('Shot: ' + shot + '.');
      if (subj) parts.push('Subject: ' + subj + ' (keep the cast design from the setting card).');
      if (motion) parts.push('Action: ' + motion + '.');
      if (sound) parts.push('Audio: ' + sound + '.');
      sbApplyConsistency(parts, warnings, bp, ctx, 'Consistency: ');
      const st = sbStylePick(ctx && ctx.stylePack, ctx && ctx.adapterKey);
      if (st.common) parts.push('Look: ' + sbLine(st.common) + '.');
      if (st.specific) parts.push('Platform notes: ' + sbLine(st.specific) + '.');
      if (st.negative) parts.push('Avoid: ' + sbLine(st.negative) + '.');
      if (ending) parts.push('Final frame: ' + ending + '.');
      return { text: parts.join('\n'), warnings: warnings };
    },
  },
  {
    key: 'seedance',
    label: 'Seedance',
    kinds: ['video'],
    slots: ['shot', 'motion'],
    params: { form: 'tags' },
    gen: { mode: 'copy' },
    compile: function sbCompileSeedance(bp, ctx) {
      const parts = [];
      const warnings = [];
      const shotTags = sbTags(sbSlot(bp, 'shot'));
      const motionTags = sbTags(sbSlot(bp, 'motion'));
      if (shotTags.length) parts.push('镜头：' + shotTags.join('，'));
      if (motionTags.length) parts.push('物理：' + motionTags.join('，'));
      const st = sbStylePick(ctx && ctx.stylePack, ctx && ctx.adapterKey);
      if (st.common) parts.push('风格：' + sbLine(st.common));
      if (st.specific) parts.push('平台：' + sbLine(st.specific));
      if (st.negative) parts.push('避免：' + sbLine(st.negative));
      sbApplyConsistency(parts, warnings, bp, ctx, '');
      parts.push('短标签堆叠，主体形态保持一致');
      return { text: parts.join(' ｜ '), warnings: warnings };
    },
  },
  {
    key: 'kling',
    label: '可灵',
    kinds: ['video'],
    slots: ['shot', 'motion'],
    params: { form: 'tags' },
    gen: { mode: 'copy' },
    compile: function sbCompileKling(bp, ctx) {
      const parts = [];
      const warnings = [];
      const shotTags = sbTags(sbSlot(bp, 'shot'));
      const motionTags = sbTags(sbSlot(bp, 'motion'));
      if (shotTags.length) parts.push('运镜：' + shotTags.join(' > '));
      if (motionTags.length) parts.push('动作：' + motionTags.join('、'));
      const st = sbStylePick(ctx && ctx.stylePack, ctx && ctx.adapterKey);
      if (st.common) parts.push('画面：' + sbLine(st.common));
      if (st.specific) parts.push('要点：' + sbLine(st.specific));
      if (st.negative) parts.push('不要：' + sbLine(st.negative));
      sbApplyConsistency(parts, warnings, bp, ctx, '');
      parts.push('转场平滑，动作连贯自然');
      return { text: parts.join('；'), warnings: warnings };
    },
  },
  {
    key: 'image',
    label: '图像（通用）',
    kinds: ['image'],
    slots: ['shot'],
    params: { form: 'tags' },
    gen: { mode: 'copy' },
    compile: function sbCompileImage(bp, ctx) {
      const parts = [];
      const warnings = [];
      const shot = sbLine(sbSlot(bp, 'shot'));
      if (shot) parts.push('画面：' + shot);
      const st = sbStylePick(ctx && ctx.stylePack, ctx && ctx.adapterKey);
      if (st.common) parts.push('风格：' + sbLine(st.common));
      if (st.specific) parts.push('要点：' + sbLine(st.specific));
      if (st.negative) parts.push('避免：' + sbLine(st.negative));
      sbApplyConsistency(parts, warnings, bp, ctx, '');
      parts.push('静态构图，主体清晰');
      return { text: parts.join('；'), warnings: warnings };
    },
  },
];

/** 主体（角色名清单）：只取蓝图卡头的 `角色：[[X]]`，不猜 */
function sbSubject(bp) {
  const names = (bp && bp.fields && Array.isArray(bp.fields.characters)) ? bp.fields.characters : [];
  return names.map((x) => String(x == null ? '' : x).trim()).filter(Boolean).join('、');
}
function sbAdapterView(a) {
  return {
    key: a.key,
    label: a.label,
    kinds: (a.kinds || []).slice(),
    slots: (a.slots || []).slice(),
    // 批 9b-2：生成方式声明（视图副本，缺省 copy —— 未声明的适配器等价于「只能复制提示词」，
    //   绝不会因为漏写一个字段就被当成「已接入 API」而静默假成功）
    gen: Object.assign({ mode: 'copy' }, a.gen || {}),
    params: Object.assign({ note: SB_SPEC_NOTE }, a.params || {}),
  };
}
function sbFindAdapter(key) {
  const k = String(key == null ? '' : key).trim();
  if (!k) return null;
  for (const a of ADAPTERS) if (a && a.key === k) return a;
  return null;
}
/** 适配器清单（返回**视图副本**：外部改不动注册表） */
function listAdapters() {
  return ADAPTERS.map(sbAdapterView);
}
function sbValidateAdapter(a) {
  if (!a || typeof a !== 'object') return '适配器必须是对象';
  const key = String(a.key == null ? '' : a.key).trim();
  if (!key) return '适配器缺 key';
  if (!String(a.label == null ? '' : a.label).trim()) return '适配器「' + key + '」缺 label';
  if (!Array.isArray(a.slots) || !a.slots.length) return '适配器「' + key + '」缺 slots 槽位消费声明（不许声明「什么都不消费」）';
  const bad = a.slots.filter((s) => SB_SLOT_KEYS.indexOf(s) < 0);
  if (bad.length) return '适配器「' + key + '」声明了未知槽位：' + bad.join('、');
  if (typeof a.compile !== 'function') return '适配器「' + key + '」缺 compile 函数';
  return '';
}
/** 注册（可插拔）：重名**报错不覆盖**（静默覆盖 = 悄悄换掉别人的编译逻辑） */
function registerAdapter(a) {
  const err = sbValidateAdapter(a);
  if (err) return { ok: false, error: err };
  if (sbFindAdapter(a.key)) return { ok: false, error: '适配器 key 已存在：' + a.key + '（未覆盖；要替换请先 unregisterAdapter）' };
  ADAPTERS.push(a);
  return { ok: true, key: a.key };
}
/** 注销（可插拔）：不存在 → 报错，不静默返回成功 */
function unregisterAdapter(key) {
  const k = String(key == null ? '' : key).trim();
  const i = ADAPTERS.findIndex((a) => a && a.key === k);
  if (i < 0) return { ok: false, error: '未注册的适配器：' + k };
  ADAPTERS.splice(i, 1);
  return { ok: true, key: k };
}
/**
 * 槽位消费结算（**唯一一份**，5 个适配器共用 —— 各算一遍就有 5 次漂移机会）。
 * used    = 声明了 × 蓝图里真有内容
 * ignored = 蓝图里有内容 × 本平台没声明（→ 必须给一句人话 warning）
 */
function sbSlotPlan(a, bp) {
  const declared = Array.isArray(a && a.slots) ? a.slots : [];
  const present = SB_SLOT_KEYS.filter((k) => sbSlot(bp, k) !== '');
  const used = declared.filter((k) => present.indexOf(k) >= 0);
  const ignored = present.filter((k) => declared.indexOf(k) < 0);
  const warnings = ignored.map((k) => '该平台不支持' + (SB_SLOT_LABEL[k] || k) + '，本段已丢弃');
  return { used: used, ignored: ignored, warnings: warnings };
}
/**
 * 编译提示词（对外唯一入口）。
 * @param {string} adapterKey 适配器 key（未知 key **报错不静默**）
 * @param {object} blueprint   storyboardFromCard 的结果
 * @param {object} [ctx]       { getCard(name), stylePack(raw md 字符串) }
 * @returns {{ok:boolean, adapter:object|null, text:string, usedSlots:string[], ignoredSlots:string[], warnings:string[], error?:string}}
 * ★ 返回值里 `ignoredSlots` 与 `warnings` **必有**（哪怕为空数组）：那是「这次丢了什么」唯一来源。
 */
function compilePrompt(adapterKey, blueprint, ctx) {
  const key = String(adapterKey == null ? '' : adapterKey).trim();
  const a = sbFindAdapter(key);
  if (!a) {
    return {
      ok: false, adapter: null, text: '', usedSlots: [], ignoredSlots: [],
      warnings: ['未注册的适配器「' + key + '」—— 先在适配器注册表里登记再编译'],
      error: 'unknown-adapter:' + key,
    };
  }
  const bp = (blueprint && typeof blueprint === 'object') ? blueprint : { slots: {}, fields: {} };
  const plan = sbSlotPlan(a, bp);
  const c = Object.assign({}, (ctx && typeof ctx === 'object') ? ctx : {}, { adapterKey: a.key });
  let r = null;
  try {
    r = a.compile(bp, c) || {};
  } catch (e) {
    r = { text: '', warnings: ['适配器「' + a.key + '」编译异常：' + ((e && e.message) || String(e))] };
  }
  const text = String(r.text == null ? '' : r.text).trim();
  const warnings = plan.warnings.concat(Array.isArray(r.warnings) ? r.warnings : []);
  // ★ ok 的判据是「**这张卡有本平台能消费的内容**」，不是「text 非空」：只挂风格段也拼得出字符串，
  //   但那种字符串不含任何分镜信息 —— 当成素材指令用只会生成一张瞎猜的图。所以 used 为空一律 ok=false。
  const ok = !!text && plan.used.length > 0;
  if (!plan.used.length) {
    warnings.push('这张分镜卡没有「' + a.label + '」可用的槽位内容 —— 提示词里只剩风格段，不要当成素材指令用');
  } else if (!text) {
    warnings.push('「' + a.label + '」没编出任何文本（槽位内容为空？）');
  }
  return { ok: ok, adapter: sbAdapterView(a), text: text, usedSlots: plan.used, ignoredSlots: plan.ignored, warnings: warnings };
}
/* V3_STORYBOARD_END */
/* V3_STORYBOARD_IO_BEGIN */
// ===== v3.0 批 9b-1：风格包 raw md 获取（纯函数区的 IO 粘合层）=====
// 背景（批 9a 遗留）：`sbStyleParse` / `sbStylePick` 吃的是风格包 md 的**原文**，
//   而批 9a 只做了纯函数层，从来没拿到过 raw —— 于是「按适配器 key 取段」这条能力一直是空转。
// 裁决（不动 templates/index.js 的载荷）：A9 钉住「零参 list() 缺省载荷逐字节不变」，
//   所以**不给模板条目加 path/rel 字段**，改用库内既有 `file:read` 通道按约定路径读原文。
// 约束与降级：
//   · 只有**库级**风格包（`<库>/.glean-templates/*.md`，source='project'）在库内 → 读得到；
//     用户级（<userData>/templates）与内嵌兜底（仓库 templates/）不在库里 → readFile 读不到。
//     这两档**不静默用空风格**，一律回落到内嵌兜底段并在 note 里点名「未找到风格包 X 的原文」。
//   · 文件名与 id 可能不一致（front-matter 可写 `id:`，id 优先于文件名基名）→ 按 id / name 两个候选
//     依次试，命中即用；都读不到才算降级。绝不猜测正文。
//   · 纯空风格是最坏结果（编译出来的提示词丢了风格约束，用户看不出为什么出图变味），
//     所以 SB_STYLE_FALLBACK 必须自带通用段与负面段，且 note 一定非空。
const SB_STYLE_FALLBACK = [
  '## 通用',
  '电影感画面，自然光为主，浅景深，主体清晰，构图稳定，色彩克制',
  '',
  '## 负面',
  '低清晰度，噪点，面部畸变，多余手指，文字水印，画面闪烁',
].join('\n');
const SB_STYLE_DIR = '.glean-templates';

/** 风格包条目的**候选**库内相对路径（按优先级；非 project 层一律返回空数组 = 不可能读到） */
function sbStylePackRels(tpl) {
  const t = (tpl && typeof tpl === 'object') ? tpl : {};
  if (String(t.source || '') !== 'project') return [];
  const ids = [];
  const push = (v) => {
    const s = String(v == null ? '' : v).trim().replace(/\\/g, '/');
    // 只接受单段名：带 / 就说明不是文件名而是路径，直接不试（避免拼出越界路径）
    if (!s || s.indexOf('/') >= 0 || s === '.' || s === '..') return;
    const rel = SB_STYLE_DIR + '/' + s + '.md';
    if (ids.indexOf(rel) < 0) ids.push(rel);
  };
  push(t.id);
  push(t.name);
  return ids;
}

/**
 * 取风格包原文。
 * @param {object} tpl stylePackPick() 的条目 { id, name, desc, source }
 * @param {object} [api] 注入的桥（缺省 window.api；门禁可传假对象真跑）
 * @returns {Promise<{raw:string, rel:string, degraded:boolean, note:string}>}
 */
async function sbStylePackRaw(tpl, api) {
  const bridge = api || ((typeof window !== 'undefined' && window.api) ? window.api : null);
  const t = (tpl && typeof tpl === 'object') ? tpl : null;
  const label = t ? String(t.name || t.id || '') : '';
  if (!t || !label) {
    return { raw: SB_STYLE_FALLBACK, rel: '', degraded: true, note: '未选择风格包，已用内嵌兜底风格（通用段 + 负面段）' };
  }
  const rels = sbStylePackRels(t);
  if (!rels.length) {
    return {
      raw: SB_STYLE_FALLBACK, rel: '', degraded: true,
      note: '未找到风格包「' + label + '」的原文（' + String(t.source || 'unknown')
        + ' 层不在文档库内，file:read 只读库内文件），已用内嵌兜底风格',
    };
  }
  let lastErr = '';
  for (const rel of rels) {
    if (!bridge || typeof bridge.readFile !== 'function') { lastErr = '当前环境无 readFile 通道'; break; }
    let r = null;
    try { r = await bridge.readFile(rel); } catch (e) { r = { ok: false, error: (e && e.message) || String(e) }; }
    if (r && r.ok && String(r.raw == null ? '' : r.raw).trim()) {
      return { raw: String(r.raw), rel, degraded: false, note: '' };
    }
    lastErr = (r && (r.error || r.message)) || '内容为空';
  }
  return {
    raw: SB_STYLE_FALLBACK, rel: rels[0], degraded: true,
    note: '未找到风格包「' + label + '」的原文（已试 ' + rels.join(' / ') + '，' + (lastErr || '读取失败')
      + '），已用内嵌兜底风格',
  };
}

/** 列表里挑一个风格包并取原文：给后续调用方（分镜编译 UI）一个入口，不必自己拼两步 */
async function sbStylePackLoad(list, api) {
  const packs = stylePackPick(list);
  if (!packs.length) {
    return { tpl: null, raw: SB_STYLE_FALLBACK, rel: '', degraded: true, note: '模板列表里没有 type=stylepack 的风格包，已用内嵌兜底风格' };
  }
  const got = await sbStylePackRaw(packs[0], api);
  return Object.assign({ tpl: packs[0] }, got);
}
/* V3_STORYBOARD_IO_END */
/* V3_CARD_UI_BEGIN */
// ===== v3.0 批 6a（REQ-2202/2203）：升格 / 并入的界面入口 =====
// 设计口径：**不新造选择器** —— 编辑器光标所在的那张卡就是「当前卡」。
//   理由：设定册是一个文件里多张卡，做卡片选择弹窗等于把「文件内定位」再实现一遍；
//   用户本来就是「看着哪张卡点哪张」，光标是最诚实的指针。
/** 光标落在哪张卡上（只有一张卡时直接返回它） */
function cardAtCursor(text, rel) {
  const sp = splitCards(text, rel);
  if (!sp.cards.length) return null;
  if (sp.cards.length === 1) return sp.cards[0];
  const pos = (typeof editorEl !== 'undefined' && editorEl) ? Number(editorEl.selectionStart) || 0 : 0;
  const line = String((typeof editorEl !== 'undefined' && editorEl) ? editorEl.value.slice(0, pos) : '').split('\n').length;
  let hit = sp.cards[0];
  for (const c of sp.cards) { if (c.line <= line) hit = c; }
  return hit;
}
/** 目标路径：并入 → 该类型的分类册；升格 → 该类型目录下的独立卡 */
function cardTargetRel(card, mode) {
  const cat = (card && card.fields && card.fields.typeLabel) ? card.fields.typeLabel : '其他';
  return mode === 'merge' ? (CARD_ROOT + '/' + cat + '.md') : (CARD_ROOT + '/' + cat + '/' + card.name + '.md');
}
/** 按目标形态拼出一张卡的完整文本（卡头改写，正文一字不动） */
function composeCardText(card, form) {
  const fields = Object.assign({}, card.fields, { name: card.name });
  const head = cardHeaderText(fields, form);
  const body = String(card.body || '').replace(/^\n+/, '');
  return form === 'frontmatter' ? (head + '## ' + card.name + '\n\n' + body) : ('## ' + card.name + '\n' + head + '\n' + body);
}
/** 从源文本里摘掉这一张卡（其余卡原样保留） */
function cardSourceWithout(text, rel, card) {
  const sp = splitCards(text, rel);
  const idx = sp.cards.indexOf(card);
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const start = card.line - 1;
  const next = (idx >= 0 && idx + 1 < sp.cards.length) ? sp.cards[idx + 1] : null;
  const end = next ? next.line - 1 : lines.length;
  return lines.slice(0, start).concat(lines.slice(end)).join('\n');
}
/** 升格（进独立卡）/ 并入（回分类册）—— 写侧单点通道是两个 mode 的同一实现 */
async function cardPromoteOrMerge(mode) {
  if (!currentRel || !isWritable()) { toast('先打开一篇设定文档（写入档）', true); return false; }
  if (!classifyCardFile(currentRel)) { toast('当前文档不在设定册目录下', true); return false; }
  let res;
  try { res = await window.api.readFile(currentRel); } catch (e) { toast('读取失败：' + (e && e.message), true); return false; }
  // ★ file:read 的返回体是 { ok, raw, ... }（不是 { data: { content } }）——读错字段会静默拿到空串，
  //   表现为「这篇里还没有设定卡」的假报错。此处按现役契约取 raw。
  if (!res || !res.ok) { toast('读取失败：' + ((res && res.error) || '未知错误'), true); return false; }
  const text = String(res.raw == null ? '' : res.raw);
  const card = cardAtCursor(text, currentRel);
  if (!card) { toast('这篇里还没有设定卡（用「## 卡名」开一张）', true); return false; }
  const level = (classifyCardFile(currentRel) || {}).level;
  if (mode === 'merge' && level !== 2) { toast('只有独立卡（L2）才能并入分类册', true); return false; }
  if (mode === 'promote' && level === 2) { toast('这已经是独立卡了', true); return false; }
  const toRel = cardTargetRel(card, mode);
  let r;
  try {
    r = await window.api.novelCardMove({
      mode: mode,
      fromRel: currentRel,
      toRel: toRel,
      name: card.name,
      content: composeCardText(card, mode === 'merge' ? 'quote' : 'frontmatter'),
      fromContent: mode === 'merge' ? '' : cardSourceWithout(text, currentRel, card),
    });
  } catch (e) { toast('操作失败：' + (e && e.message), true); return false; }
  if (!r || !r.ok) {
    const msg = (r && r.message) || '操作失败';
    toast(msg, true);
    return false;
  }
  await refresh();
  toast((mode === 'merge' ? '已并入 ' : '已升格为 ') + toRel);
  return true;
}
/** 命令面板可见性：写场景 + 当前是设定册文档 */
function cardMoveVisible() {
  return classifyCardFile(currentRel || '') !== null;
}
/* V3_CARD_UI_END */
/* V3_OUTLINE_BEGIN */
// ===== v3.0 批 6a（REQ-2208 / REQ-2209 / 基线 §5.4）：大纲四阶段 —— 解析与落成计划（纯函数区）=====
// ★ 编号口径（批 6a 验收订正）：2208 = 大纲四阶段 + 落成（不覆盖 / 单向）；2209 = 卷章文件规范
//   （第1卷-X / 001-X.md，文件名前缀 = 顺序真源）。2206/2207（关系图 / 边分层）与 2210（写作台）
//   属批 6b 的 T-18 / T-20，本区一行未做。
// 纪律：本区**零 DOM、零 IPC**，全部纯函数（门禁沙箱 new Function 直接实跑）。
//   落盘一律交主进程 novel:outlineBuild（R-07：write 档走写侧模块），此处只算「该建哪些、该写回什么」。
//
// 四个阶段（§5.4 原文）：
//   ① 一坨想法（自由行）→ 本区什么都不管，parseOutline 返回零卷
//   ② 开始分组（`#` `##`）→ 读出标题树
//   ③ 落成 → planOutline 给出 creates / skips / writeBack
//   ④ 填充（有正文了）→ 视图按「章字数」显示完稿态（读索引，不重解析磁盘）
//
// 不引入第二种语法：`#` 卷 / `##` 章 / `###` 小节（**不落成**）。
//   与设定册（`#` 册名 / `##` 一张卡 / `###` 卡内子段）是同一套层级 —— 用户学一次就够。
const OUTLINE_FILE = '大纲.md';
const OUTLINE_MARK = '→';
const OUTLINE_VOL_HEAD = '# ';
const OUTLINE_CHAP_HEAD = '## ';
const OUTLINE_SUB_HEAD = '### ';

/** 去掉行尾落成标记，只留纯标题 */
function stripOutlineMark(line) {
  return String(line == null ? '' : line)
    .replace(/\s*(?:\u2192|->)\s*\[\[[^\]]*\]\]\s*$/, '')
    .trim();
}
/**
 * 取行尾落成标记里的**章文件相对路径**（`→ [[第1卷-少年游/001-楔子]]` → `第1卷-少年游/001-楔子`）；没有返回 null。
 * ★ 语义变更（批 6a 后拍板 D-08x，返回值形态从「文件名 stem」扩为「带卷目录的相对路径」，剥 `.md` 的行为不变）：
 *   双链解析 resolveWikiTarget 是「全路径分支优先 → basename 回落 flatFiles.find 取第一个」，
 *   跨卷重号（第 2 卷也有 `001-楔子`）时旧写法 `[[001-楔子]]` 会**静默跳到第 1 卷的那一章**。
 *   标记带卷目录后，全路径分支就能唯一命中。
 * ★ 老标记（`[[001-楔子]]`，不含 `/`）继续认 —— 兼容分支在 chapterRelOf 的 hasDir。
 */
function outlineMarkOf(line) {
  const m = /(?:\u2192|->)\s*\[\[([^\]]+)\]\]\s*$/.exec(String(line == null ? '' : line).trim());
  if (!m) return null;
  return m[1].trim().replace(/\.md$/i, '');
}
function outlinePad3(n) { return String(Math.max(1, Number(n) || 1)).padStart(3, '0'); }

/**
 * 卷目录名：`第1卷-少年游`（阿拉伯数字，排序稳）。
 * ★ 用户写 `# 第一卷 少年游` 时，编号已在 `第1卷` 里表达过一次 —— 标题里那段「第X卷」要剥掉，
 *   否则目录会变成 `第1卷-第一卷 少年游`（同一个编号说两遍，还带一个空格）。
 */
function volDirName(vol) {
  const raw = String((vol && vol.title) || '').trim();
  const clean = raw.replace(/^第[0-9０-９一二三四五六七八九十百千零两]+卷[\s·・、,，:：\-—]*/, '').trim();
  const n = Number(vol && vol.order) || 1;
  return '第' + n + '卷' + (clean ? '-' + clean : '');
}
/** 章文件名 stem：`001-楔子`（三位零填充）；章文件名加 .md */
function chapterStem(chap) {
  const t = String((chap && chap.title) || '').trim();
  return outlinePad3(chap && chap.order) + (t ? '-' + t : '');
}
function chapterFileName(chap) { return chapterStem(chap) + '.md'; }

// ★ R-08：顺序只能有一个真源 = **文件名前缀**。frontmatter `order` 只做冗余，冲突以文件名为准。
//   无前缀（外部手建的「散章.md」）→ Infinity 排最后，**不猜**它的位置。
function chapterOrderOf(fileName) {
  const m = /^(\d{1,4})[-_.\s]/.exec(String(fileName == null ? '' : String(fileName).split('/').pop()));
  return m ? Number(m[1]) : Infinity;
}

/**
 * 解析大纲文本 → 标题树。
 * @returns {{volumes: Array, loose: Array}}
 *   volumes[i] = { order, title, line, chapters: [{ order, title, line, mark, subheads, body }] }
 *   loose = 无卷归属的 `##`（**不落成**：没有卷就没有目录归属，往库根散落文件是脏的）
 */
function parseOutline(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
  const out = { volumes: [], loose: [] };
  let vol = null;
  let chap = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const no = i + 1;
    if (ln.startsWith(OUTLINE_VOL_HEAD)) {
      vol = { order: out.volumes.length + 1, title: stripOutlineMark(ln.slice(OUTLINE_VOL_HEAD.length)), line: no, chapters: [] };
      out.volumes.push(vol);
      chap = null;
      continue;
    }
    if (ln.startsWith(OUTLINE_CHAP_HEAD)) {
      const bucket = vol ? vol.chapters : out.loose;
      chap = {
        order: bucket.length + 1,
        title: stripOutlineMark(ln.slice(OUTLINE_CHAP_HEAD.length)),
        line: no,
        mark: outlineMarkOf(ln),
        subheads: [],
        body: '',
      };
      bucket.push(chap);
      continue;
    }
    if (ln.startsWith(OUTLINE_SUB_HEAD)) {
      // `###` 只入视图层级，**不落成**（§5.4 明文）
      if (chap) chap.subheads.push({ title: stripOutlineMark(ln.slice(OUTLINE_SUB_HEAD.length)), line: no });
      continue;
    }
    if (chap) chap.body += (chap.body ? '\n' : '') + ln;
  }
  const tidy = (c) => { c.body = String(c.body || '').replace(/^\n+|\n+$/g, ''); };
  for (const v of out.volumes) for (const c of v.chapters) tidy(c);
  for (const c of out.loose) tidy(c);
  return out;
}

/**
 * 章文件相对路径（相对大纲所在目录）—— 三态：
 *   ① 无标记（计划态）→ `卷目录/001-章名.md`
 *   ② 老标记（`[[001-章名]]`，不含 `/`）→ `卷目录/001-章名.md`（**兼容分支**）
 *   ③ 新标记（`[[第1卷-少年游/001-章名]]`，含 `/`）→ 直接用标记，不再拼 dir
 * ★ hasDir 这一支是**兼容件，不能省**：本批已交付的大纲里可能存在老格式标记，
 *   一旦无脑前置 dir，rel 会变成 `第1卷-少年游/第1卷-少年游/001-楔子.md`（双重目录），
 *   于是大纲里的「已落成」全退化成「文件缺失 ⚠」，用户会以为产品把文件弄丢了 ——
 *   这正是四态设计要防的事。
 */
function chapterRelOf(chap, vol) {
  const dir = vol ? volDirName(vol) : '';
  const mark = String((chap && chap.mark) || '');
  if (mark) {
    const hasDir = mark.indexOf('/') >= 0;
    return (hasDir || !dir ? '' : dir + '/') + mark + '.md';
  }
  return (dir ? dir + '/' : '') + chapterStem(chap) + '.md';
}

/**
 * 大纲视图**四态**（§5.4）：
 *   计划（'planned'）：有标题、无落成标记 → 可落成
 *   已落成（'built'）：有标记 + 文件在 → 打开 / 取消
 *   文件缺失（'missing'）⚠：有标记 + 文件不在 → 重建 / 清标记
 *   未列入（'unlisted'）：文件在、大纲没提 → 补写进大纲（由 unlistedInOutline 出清单）
 * ★ 后两态是把「文件被外部改动」接住 —— 少了它们，用户会认为「产品把我东西弄丢了」。
 */
function outlineStateOf(chap, volumes, existingRels) {
  if (!chap || !chap.mark) return 'planned';
  const vol = (volumes || []).find((v) => (v.chapters || []).indexOf(chap) >= 0) || null;
  const rel = chapterRelOf(chap, vol);
  return (existingRels || []).indexOf(rel) >= 0 ? 'built' : 'missing';
}

/** 落成用的章文件内容：`# 章名` + 该章梗概（打开就是一章，不用再手写标题） */
function chapterContentOf(chap) {
  const head = '# ' + String((chap && chap.title) || '').trim() + '\n';
  const body = String((chap && chap.body) || '').replace(/^\n+|\n+$/g, '');
  return body ? head + '\n' + body + '\n' : head;
}

/**
 * ③ 落成计划：读大纲 → 比对磁盘 → 给出三样东西。
 * @param {string} text 大纲全文
 * @param {string[]} existingRels 库内现有 .md 相对路径（来自索引，不另扫盘）
 * @returns {{creates: Array<{rel,content}>, skips: string[], states: Array<{rel,state}>, writeBack: string}}
 *   ★ R-05：已存在即进 skips（**绝不覆盖**），且必须报数 —— 用户得知道「有 N 章早就在了」。
 *   ★ R-06 单向：writeBack 只给标题行加标记，**不回头改正文**（不为同一份东西设两个真源）。
 */
function planOutline(text, existingRels) {
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const o = parseOutline(src);
  const have = {};
  for (const r of (existingRels || [])) have[r] = true;
  const creates = [];
  const skips = [];
  const states = [];
  const lines = src.split('\n');
  for (const vol of o.volumes) {
    for (const chap of vol.chapters) {
      const rel = chapterRelOf(chap, vol);
      const state = outlineStateOf(chap, o.volumes, existingRels);
      states.push({ rel: rel, state: state });
      if (have[rel]) {
        skips.push(rel);
      } else {
        creates.push({ rel: rel, content: chapterContentOf(chap) });
      }
      // 写回：只给「章标题行」行尾补标记；已有标记的不重复追加（幂等键就在标记本身）
      // ★ 标记用 chapterRelOf 去掉 `.md` —— 与落成路径**同源同格式**（带卷目录），
      //   否则生成的 `[[001-楔子]]` 与磁盘 rel 对不上，下次进来全变「文件缺失⚠」。
      const idx = chap.line - 1;
      if (idx >= 0 && idx < lines.length && !chap.mark) {
        const markRel = chapterRelOf(chap, vol).replace(/\.md$/i, '');
        lines[idx] = lines[idx].replace(/\s+$/, '') + ' → [[' + markRel + ']]';
      }
    }
  }
  return { creates: creates, skips: skips, states: states, writeBack: lines.join('\n') };
}

/**
 * ④ 态「未列入」：磁盘上有、大纲里没提的章文件（外部新建的章）。
 * ★ 只认「落在某个卷目录下的、形如章文件的 .md」——大纲自身、设定册、其它笔记都不算，
 *   否则每次落成都弹一堆噪声，用户会学会无视它。
 */
function unlistedInOutline(volumes, existingRels) {
  const known = {};
  const dirs = [];
  for (const vol of (volumes || [])) {
    const dir = volDirName(vol);
    dirs.push(dir + '/');
    for (const c of (vol.chapters || [])) known[chapterRelOf(c, vol)] = true;
  }
  const unlisted = [];
  for (const rel of (existingRels || [])) {
    const r = String(rel == null ? '' : rel);
    if (!/\.md$/i.test(r)) continue;
    if (r === OUTLINE_FILE) continue;
    if (known[r]) continue;
    if (!dirs.some((d) => r.indexOf(d) === 0)) continue;   // 不在任何卷目录下 → 不是大纲的产物
    if (r.slice(r.lastIndexOf('/') + 1).indexOf('-') < 0) continue; // 卷目录下的说明文件（无章号前缀）不算
    // ★ stem 给**带卷目录的相对路径**（`第1卷-少年游/009-外传`），与落成标记同格式 ——
    //   补写进大纲时直接可用，且跨卷重号不会指向错卷；name 只做视图显示。
    const markRel = r.replace(/\.md$/i, '');
    unlisted.push({
      rel: r,
      stem: markRel,
      name: markRel.slice(markRel.lastIndexOf('/') + 1),
      order: chapterOrderOf(r),
    });
  }
  unlisted.sort((a, b) => a.order - b.order);
  return unlisted;
}
/* V3_OUTLINE_END */
/* V3_OUTLINE_UI_BEGIN */
// ===== v3.0 批 6a（§5.4 四态 / P-5 工作台视图）：大纲视图 =====
// 纪律：本区**只读渲染 + 转发写侧通道**。落盘一律 window.api.novelOutlineBuild（R-07）；
//   本区不自己写卷章文件（否则出现第二个写侧真源）。
const OUTLINE_STATE_LABEL = { planned: '计划', built: '已落成', missing: '文件缺失 ⚠', unlisted: '未列入' };

/** 索引里的 .md 相对路径（数据源 = flatFiles，不另扫盘） */
function outlineIndexRels() {
  return (flatFiles || []).map((f) => String((f && f.rel) || '')).filter((r) => /\.md$/i.test(r));
}

/** 读大纲全文（不存在/读失败一律返回空串 —— 空 = 阶段①，不弹错） */
async function readOutlineText() {
  try {
    const r = await window.api.readFile(OUTLINE_FILE);
    return (r && r.ok) ? String(r.raw == null ? '' : r.raw) : '';
  } catch (_) { return ''; }
}

/**
 * ③ 落成（整体、幂等）：算计划 → 交主进程落盘 → 报「建了几章 / 跳过几章」。
 * ★ 单章「落成 / 重建」也走这里：planOutline 只把缺的放进 creates，已有的一律 skip，
 *   所以点一次只补缺的，不会覆盖任何人写过的东西（R-05）。
 */
async function outlineBuildNow() {
  const raw = await readOutlineText();
  if (!raw.trim()) { toast('还没有大纲：先新建「大纲.md」，用 # 卷 / ## 章 分组', true); return; }
  const plan = planOutline(raw, outlineIndexRels());
  if (!plan.creates.length) {
    toast('没有要落成的章（' + plan.skips.length + ' 章早就在了）');
    return;
  }
  let r;
  try {
    r = await window.api.novelOutlineBuild({ outlineRel: OUTLINE_FILE, creates: plan.creates, writeBack: plan.writeBack });
  } catch (e) { toast('落成失败：' + (e && e.message), true); return; }
  if (!r || !r.ok) { toast((r && r.message) || '落成失败', true); return; }
  const made = ((r.data && r.data.created) || []).length;
  const skip = ((r.data && r.data.skipped) || []).length;
  // ★ 报数要含「计划期就跳过的章」（plan.skips）——只报通道层 skipped 的话，用户看到
  //   「已落成 2 章」却不知道自己那 1 章早就存在，会以为少建了（基线 §5.4「计入清单」）。
  const already = plan.skips.length + skip;
  toast('已落成 ' + made + ' 章' + (already ? '，跳过 ' + already + ' 章（已存在，未覆盖）' : ''));
  await refresh();
  renderOutline();
}

/**
 * ④ 态「未列入」的「补写进大纲」：把该章作为一行 `## 名 → [[文件名]]` 追加到所属卷末尾。
 * ★ 补的是**标记**不是正文（R-06 单向：大纲只记「这章存在」，不回写章节内容）。
 */
async function outlineAdopt(rel) {
  const target = String(rel || '');
  if (!target) return;
  const raw = await readOutlineText();
  const tree = parseOutline(raw);
  // ★ 补写与落成**同格式**：标记带卷目录（`第1卷-少年游/009-外传`），否则跨卷重号时双链会跳到错卷。
  const markRel = target.replace(/\.md$/i, '');
  const base = markRel.slice(markRel.lastIndexOf('/') + 1);
  const title = base.replace(/^\d{1,4}[-_.\s]+/, '') || base;
  const vol = (tree.volumes || []).find((v) => target.indexOf(volDirName(v) + '/') === 0) || null;
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const from = vol ? vol.line - 1 : lines.length - 1;
  let end = lines.length;
  for (let i = from + 1; i < lines.length; i++) { if (lines[i].startsWith('# ')) { end = i; break; } }
  let at = end;
  while (at > from + 1 && lines[at - 1].trim() === '') at--;
  lines.splice(at, 0, '', '## ' + title + ' → [[' + markRel + ']]');
  const res = await window.api.writeFile(OUTLINE_FILE, lines.join('\n'));
  if (!res || !res.ok) { toast('补写失败：' + ((res && res.error) || '未知错误'), true); return; }
  toast('已补写进大纲：' + title);
  await refresh();
  renderOutline();
}

/** 大纲视图（四态）——数据源：大纲全文 + flatFiles；零落盘 */
async function renderOutline() {
  if (!outlinePaneEl) return;
  const raw = await readOutlineText();
  const rels = outlineIndexRels();
  const tree = parseOutline(raw);
  const plan = planOutline(raw, rels);
  const unlisted = unlistedInOutline(tree.volumes, rels);
  outlinePaneEl.textContent = '';

  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const bar = mk('div', 'outline-bar');
  const pending = plan.creates.length;
  const done = plan.skips.length;
  bar.appendChild(mk('span', 'outline-tip', raw.trim()
    ? ('共 ' + (done + pending) + ' 章 · 待落成 ' + pending + ' · 已落成 ' + done + (unlisted.length ? ' · 未列入 ' + unlisted.length : ''))
    : '还没有「大纲.md」—— 建一个，用 # 卷 / ## 章 分组'));
  const btnBuild = mk('button', 'outline-act', '落成');
  btnBuild.type = 'button';
  btnBuild.title = '把大纲里的章物化成文件：缺的建，已存在的**一律跳过**（绝不覆盖）';
  btnBuild.disabled = !raw.trim() || pending === 0;
  btnBuild.addEventListener('click', () => { outlineBuildNow(); });
  bar.appendChild(btnBuild);
  outlinePaneEl.appendChild(bar);

  if (!raw.trim()) {
    outlinePaneEl.appendChild(mk('div', 'outline-empty',
      '阶段① 随便写：先在「大纲.md」里落下想法。等到想分组时，用 # 卷 / ## 章 分层，这里就会读出标题树。'));
    return;
  }

  const row = (chap, vol, state) => {
    const r = mk('div', 'outline-row');
    r.appendChild(mk('span', 'st ' + state, OUTLINE_STATE_LABEL[state] || state));
    r.appendChild(mk('span', 'nm', String((chap && chap.title) || '').trim() || '（未命名章）'));
    const rel = chapterRelOf(chap, vol);
    const act = (label, title, fn, disabled) => {
      const b = mk('button', 'outline-act', label);
      b.type = 'button';
      if (title) b.title = title;
      if (disabled) b.disabled = true;
      b.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
      r.appendChild(b);
    };
    if (state === 'built') {
      act('打开', '打开该章正文', () => { openFile(rel); });
    } else if (state === 'planned') {
      act('落成', '物化成文件（已存在的章不会被覆盖）', () => { outlineBuildNow(); });
    } else if (state === 'missing') {
      act('重建', '文件被外部删了：按大纲重建（不动其它章）', () => { outlineBuildNow(); });
    }
    r.addEventListener('click', () => { if (state === 'built') openFile(rel); });
    return r;
  };

  for (const vol of tree.volumes) {
    outlinePaneEl.appendChild(mk('div', 'outline-vol', volDirName(vol)));
    for (const chap of vol.chapters) {
      outlinePaneEl.appendChild(row(chap, vol, outlineStateOf(chap, tree.volumes, rels)));
    }
  }
  if (unlisted.length) {
    outlinePaneEl.appendChild(mk('div', 'outline-vol', '未列入（文件在、大纲没提）'));
    for (const u of unlisted) {
      const r = mk('div', 'outline-row');
      r.appendChild(mk('span', 'st unlisted', OUTLINE_STATE_LABEL.unlisted));
      r.appendChild(mk('span', 'nm', u.name || u.stem));
      const b = mk('button', 'outline-act', '补写');
      b.type = 'button';
      b.title = '把这一章补写进大纲（只补标记，不改正文）';
      b.addEventListener('click', (ev) => { ev.stopPropagation(); outlineAdopt(u.rel); });
      r.appendChild(b);
      const bo = mk('button', 'outline-act', '打开');
      bo.type = 'button';
      bo.addEventListener('click', (ev) => { ev.stopPropagation(); openFile(u.rel); });
      r.appendChild(bo);
      outlinePaneEl.appendChild(r);
    }
  }
}
/* V3_OUTLINE_UI_END */
/* V3_CARDWALL_BEGIN */
// ===== v3.0 批 6a（P-5 / §5.1）：卡片墙（最小实现）=====
// ★ 数据源 = 现有索引 flatFiles（tree:list 的 flat），**不新建索引、不新起扫描**：
//   切视图零 IO 增量；卡片正文按需在打开时读（这里只渲染「类型 + 标题 + 副行」）。
// ★ 筛选口径：设定册目录里有文件 → 只上墙设定册（它的语义就是卡片墙）；
//   一个都没有 → 退回显示全库文档（不给用户空窗，写场景新库也能用）。
function renderCardwall() {
  if (!cardwallPaneEl) return;
  const all = (flatFiles || []).filter((f) => f && /\.md$/i.test(String(f.rel || '')));
  const cards = all.filter((f) => classifyCardFile(String(f.rel || '')) !== null);
  const list = cards.length ? cards : all;
  cardwallPaneEl.textContent = '';

  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const tip = mk('div', 'outline-bar');
  tip.appendChild(mk('span', 'outline-tip', cards.length
    ? ('设定册 ' + cards.length + ' 张卡')
    : ('还没建设定册 —— 先显示全库 ' + all.length + ' 篇文档；在「设定」目录下建卡后这里会自动切到卡片墙')));
  // v3.0 批 6a（REQ-2204 / P-5）：新建卡片入口 —— 类型池来自场景 cardTypes（getSceneCardTypes 消费点）
  const btnNew = mk('button', 'outline-act', '＋ 新建卡');
  btnNew.type = 'button';
  btnNew.title = '新建一张设定卡（类型池跟随当前场景）';
  btnNew.addEventListener('click', () => { openNewCardPanel(); });
  tip.appendChild(btnNew);
  // v3.0 批 6b（REQ-2213 ② / REQ-2215 ⑥）：卡片面板（改类型 / 加关系 / 加一段）与语法体检
  //   ★ 两个入口都只在**用户点了之后**才动文本；语法体检本身只列建议（要动就点头）。
  const btnPanel = mk('button', 'outline-act', '卡片面板');
  btnPanel.type = 'button';
  btnPanel.title = '对光标所在的卡：改类型 / 加关系 / 加一段（不用记 `##` / `###` / `[[]]`）';
  btnPanel.addEventListener('click', () => { openCardGrammarPanel(); });
  tip.appendChild(btnPanel);
  const btnCheck = mk('button', 'outline-act', '语法体检');
  btnCheck.type = 'button';
  btnCheck.title = '扫一遍设定卡：忘写卡头 / 提到卡名没加双链 → 只提议，点了才改';
  btnCheck.addEventListener('click', () => { grammarToleranceCheck(); });
  tip.appendChild(btnCheck);
  cardwallPaneEl.appendChild(tip);

  if (!list.length) {
    cardwallPaneEl.appendChild(mk('div', 'outline-empty', '当前库还没有文档。'));
    return;
  }
  const grid = mk('div', 'cardwall');
  for (const f of list) {
    const rel = String(f.rel || '');
    const level = classifyCardFile(rel);
    const kind = level ? ('设定 L' + level.level) : '文档';
    const cell = mk('div', 'cw');
    cell.tabIndex = 0;
    cell.appendChild(mk('div', 'k', kind));
    cell.appendChild(mk('div', 't', String(f.name || rel).replace(/\.(md|markdown)$/i, '')));
    const sub = String(f.dirRel || '') || String(f.date || '');
    if (sub) cell.appendChild(mk('div', 's', sub));
    const go = () => { openFile(rel); };
    cell.addEventListener('click', go);
    cell.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    grid.appendChild(cell);
  }
  cardwallPaneEl.appendChild(grid);
}
/* V3_CARDWALL_END */
/* V3_REPORT_PURE_BEGIN */
// ===== v3.0 批 7c（REQ-2308 报告骨架）：纯函数区 =====
// 纪律：本区**零 DOM、零 IPC、零 fs**（门禁 _check_v3_report.js A 段沙箱实跑，纯 Node 可跑）。
//   输入一律由调用方给（flat / todoItems / nowMs），本区不读全局、不取时间 —— 否则沙箱跑不动，
//   断言只能退化成「看源码形状」，那是最弱的一种验法。
// ★ 批 8c（REQ-2308 / D-63）：**自然周 / 自然月**口径 —— 不做滚动 7/30 天。
//   故本表**只留 key + label**：`days` 在自然周期下没有真值，留着必然被人当口径读（第二真源）。
const REPORT_RANGES = [
  { key: 'week', label: '本周' },
  { key: 'lastweek', label: '上周' },
  { key: 'month', label: '本月' },
];

// 自然周期起点（毫秒）。week = 本周一 00:00；lastweek = 上周一 00:00；month = 本月 1 号 00:00。
//   ★ 一律**本地时区**构造（getDay / new Date(y, m, d)）：用 getUTCDay / setUTCHours 会在东八区
//     周一凌晨算成「上周一」（那一刻 UTC 还在周日）—— 门禁 A24 专咬这条。
function naturalStart(rangeKey, nowMs) {
  const now = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : Date.now();
  const d = new Date(now);
  const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
  const key = (rangeKey === 'lastweek' || rangeKey === 'month') ? rangeKey : 'week'; // 未知归一 week
  if (key === 'month') return new Date(y, m, 1, 0, 0, 0, 0).getTime();
  const dow = d.getDay(); // 周日 = 0
  const offset = (dow + 6) % 7;  // 距本周一的天数（周日 → 6，周一 → 0）
  if (key === 'lastweek') return new Date(y, m, day - offset - 7, 0, 0, 0, 0).getTime();
  return new Date(y, m, day - offset, 0, 0, 0, 0).getTime();
}

// 区间：半开区间 (from, to]。
//   week / month → to = now（「到此刻为止」，今天刚改的文件必须入榜）；
//   lastweek     → to = **本周一 00:00**（to = now 会把本周改动一起算进「上周」—— 门禁 A30/A31）。
function reportWindow(rangeKey, nowMs) {
  const now = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : Date.now();
  const hit = REPORT_RANGES.find((r) => r.key === rangeKey);
  const def = hit || REPORT_RANGES[0]; // 未知区间归一为 week（不返回 undefined / 不空窗）
  const from = naturalStart(def.key, now);
  const to = def.key === 'lastweek' ? naturalStart('week', now) : now;
  return { key: def.key, label: def.label, from, to };
}

// 空态提示：只在「本周」且 0 条改动时出现 —— 周一 00:00 区间天然为空，直接给全空表等于骗人。
//   block = true → 别生成骨架（给「看上周」出口）；有任务时不挡（骨架有内容可写）。
function reportEmptyHint(rangeKey, fileCount, taskCount) {
  const key = (rangeKey === 'lastweek' || rangeKey === 'month') ? rangeKey : 'week';
  const nFile = (typeof fileCount === 'number' && isFinite(fileCount)) ? fileCount : 0;
  if (key !== 'week' || nFile > 0) return null;
  const nTask = (typeof taskCount === 'number' && isFinite(taskCount)) ? taskCount : 0;
  return {
    block: nTask === 0,
    nextKey: 'lastweek',
    text: '本周还没有改动',
    tip: '自然周从本周一 00:00 起算 —— 刚过周末时这里本来就会是空的。要不要看上周？',
  };
}

// 改动清单：flat（tree:list 的 flat）按 mtime 落在区间内过滤，剔除二进制；最新在前。
//   ★ 不重扫库：只吃入参 flat（D-63 对账的成立前提 = 只从 flat 取，不虚构文件）。
function reportPickFiles(flat, from, to) {
  const out = [];
  for (const f of (Array.isArray(flat) ? flat : [])) {
    if (!f || !f.rel || f.binary) continue;
    if (!(f.mtime > from && f.mtime <= to)) continue;
    out.push({ rel: f.rel, title: f.title || f.name || f.rel, mtime: f.mtime, size: f.size || 0 });
  }
  out.sort((a, b) => (b.mtime - a.mtime) || a.rel.localeCompare(b.rel, 'zh'));
  return out;
}

// 计划任务段：只收 scope = plan_task（主进程 scanCheckboxLines 标注，见批 7c main.js 扩展）。
//   ★ 不混 body 待办与会议待办：日记里的 checkbox 不是「项目任务」。
function reportPickTasks(todoItems) {
  const out = [];
  for (const it of (Array.isArray(todoItems) ? todoItems : [])) {
    if (!it || !it.text) continue;
    const isPlan = (it.scope === 'plan_task');
    if (!isPlan) continue;
    out.push({
      rel: it.rel, text: it.text, done: !!it.done,
      dueDate: it.dueDate || '', fileTitle: it.fileTitle || it.rel,
    });
  }
  // 未完成在前；同组内保持「文件 + 原文顺序」（稳定排序：只比 done，其余不动）
  out.sort((a, b) => (a.done === b.done ? 0 : (a.done ? 1 : -1)));
  return out;
}

function reportFmtDay(ms) {
  const d = new Date(ms);
  const p2 = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

// 骨架文本：只拼、不落盘。每个文件都写成 `行内代码`（可复制 / 可搜索 / 可被 D-63 对账反解）。
function buildReportSkeleton(input) {
  const ri = input || {};
  const files = Array.isArray(ri.files) ? ri.files : [];
  const tasks = Array.isArray(ri.tasks) ? ri.tasks : [];
  const planRels = Array.isArray(ri.planRels) ? ri.planRels : [];
  const rangeLabel = String(ri.rangeLabel || '本周');
  const out = [];
  out.push('# 项目报告（' + rangeLabel + '）');
  out.push('');
  out.push('> 库：' + ri.libraryName + ' ｜ 区间：' + reportFmtDay(ri.from) + ' ~ ' + reportFmtDay(ri.to)
    + ' ｜ 生成于 ' + reportFmtDay(ri.nowMs));
  out.push('> ★ 这是**骨架**：只列事实，结论要你自己写。内容确认后另存，不会自动保存。');
  out.push('');
  out.push('## 一、' + rangeLabel + '改动（' + files.length + ' 个文件）');
  out.push('');
  if (files.length) {
    for (const f of files) {
      const day = f.mtime ? reportFmtDay(f.mtime) : '';
      out.push('- `' + f.rel + '`' + (day ? '（' + day + '）' : ''));
    }
  } else {
    out.push('_（' + rangeLabel + '还没有改动 —— 骨架仍可用于补写人工内容；'
      + '区间按自然周 / 自然月算，不是滚动 30 天）_');
  }
  out.push('');
  const undone = tasks.filter((t) => !t.done).length;
  out.push('## 二、计划任务（未完成 ' + undone + ' / 共 ' + tasks.length + '）');
  out.push('');
  if (tasks.length) {
    for (const t of tasks) {
      out.push('- [' + (t.done ? 'x' : ' ') + '] ' + t.text + ' —— `' + t.rel + '`'
        + (t.dueDate ? '（截止 ' + t.dueDate + '）' : ''));
    }
  } else {
    out.push('_（计划文件里还没有任务段 —— 在计划文档的「## 任务」下写 `- [ ] 条目` 即可）_');
  }
  out.push('');
  out.push('## 三、结论与下一步');
  out.push('');
  out.push('- （待填：这段时间做成了什么 / 卡在哪 / 下周打算）');
  if (planRels.length) {
    out.push('');
    out.push('## 附：本库计划文件（' + planRels.length + '）');
    out.push('');
    for (const rel of planRels) out.push('- `' + rel + '`');
  }
  out.push('');
  return out.join('\n');
}
/* V3_REPORT_PURE_END */
/* V3_REPORT_UI_BEGIN */
// ===== v3.0 批 7c：报告骨架 —— UI 层（数据装配 + 草稿态 + 用户点头才落盘）=====
// ★ 「提示 + 生成」原则：genReportSkeleton 只生成文本并放进编辑器，**零写盘**；
//   落盘只发生在 saveReportDraftAs()（用户按 Ctrl+S 并填了文件名之后）。
let reportDraft = null;              // 非 null = 编辑器里正放着一份**未落盘**的报告骨架
let reportTodoCache = { at: 0, items: [] };
let reportTodoLoading = null;        // 在途拉取（三面板同时进 / 反复切档时合并成一次 IPC）
let reportHintEl = null;             // 空态提示容器（renderProjectPane 每次重建时换新引用）

async function loadReportTodos(force) {
  const now = Date.now();
  if (!force && (now - reportTodoCache.at) < 15000) return reportTodoCache.items;
  let items = [];
  try {
    const r = await window.api.todoScan({ libraryId: activeLibId });
    items = (r && Array.isArray(r.items)) ? r.items : [];
  } catch (_) { items = []; }
  reportTodoCache = { at: now, items: items };
  return items;
}
// ★ 批 7c 走查揪出的缺陷（门禁 _check_v3_report.js F1 咬住）：三面板 render 原本**只读不拉**，
//   而 reportTodoCache 开局是空的 → 首次进「项目 / 任务 / 会议」三档时头部显示
//   「计划文件 0 / 计划任务 0 项 / 行动项 0 项」，要等用户点一次「生成骨架」才被顺带填上。
//   修法：render 前先看缓存是否过期，过期就后台拉一次、拉完**还停在这一档**才重渲
//   （守卫防「拉完把用户已经切走的面板又盖回来」）。
function ensureReportTodos(tabId, rerender) {
  if ((Date.now() - reportTodoCache.at) < 15000) return;   // 新鲜：直接用
  const p = reportTodoLoading || (reportTodoLoading = loadReportTodos(false));
  p.then(() => {
    reportTodoLoading = null;
    if (settings.sideTab === tabId) { try { rerender(); } catch (_) { } }
  }).catch(() => { reportTodoLoading = null; });
}
function reportPlanTaskItems() { return reportTodoCache.items.filter((x) => x && x.scope === 'plan_task'); }
function reportMeetingTaskItems() { return reportTodoCache.items.filter((x) => x && x.scope === 'meeting_todo_section'); }
function reportPlanRels() {
  const seen = [];
  for (const it of reportPlanTaskItems()) if (seen.indexOf(it.rel) < 0) seen.push(it.rel);
  return seen;
}
function reportPaneItem(title, sub, onOpen) {
  const row = document.createElement('div');
  row.className = 'item';
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  const t = document.createElement('div');
  t.className = 't';
  t.textContent = title;
  row.appendChild(t);
  if (sub) {
    const d = document.createElement('div');
    d.className = 'd';
    d.textContent = sub;
    row.appendChild(d);
  }
  const go = () => { try { onOpen(); } catch (_) { } };
  row.addEventListener('click', go);
  row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
  return row;
}

// —— 项目工作台（项目标签）：计划文件 + 报告骨架入口 ——
function renderProjectPane() {
  if (!projectPaneEl) return;
  ensureReportTodos('project', renderProjectPane);   // 首次进入就拉任务段（门禁 F1）
  const flat = Array.isArray(flatFiles) ? flatFiles : [];
  projectPaneEl.textContent = '';
  const bar = document.createElement('div');
  bar.className = 'outline-bar';
  const tip = document.createElement('span');
  tip.className = 'outline-tip';
  tip.textContent = '项目工作台';
  bar.appendChild(tip);
  projectPaneEl.appendChild(bar);

  const card = document.createElement('div');
  card.className = 'rp-card';
  const h = document.createElement('div');
  h.className = 'rp-h';
  h.textContent = '报告骨架';
  card.appendChild(h);
  const row = document.createElement('div');
  row.className = 'rp-row';
  const sel = document.createElement('select');
  sel.className = 'rp-range';
  for (const r of REPORT_RANGES) {
    const o = document.createElement('option');
    o.value = r.key;
    o.textContent = r.label;
    sel.appendChild(o);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'primary rp-gen';
  btn.textContent = '生成骨架';
  btn.addEventListener('click', () => { genReportSkeleton(sel.value); });
  row.appendChild(sel);
  row.appendChild(btn);
  card.appendChild(row);
  const note = document.createElement('div');
  note.className = 'rp-note';
  note.textContent = '区间按自然周 / 自然月算（本周一 00:00 ／ 本月 1 号 00:00 起到此刻），不是滚动 30 天。'
    + '只列事实（改动清单 + 计划任务），生成后进编辑器、不自动保存；确认后按 Ctrl+S 另存。';
  card.appendChild(note);
  // 空态位（周一凌晨「本周」天然是空的 —— 这里给「看上周」的出口，而不是一份全空表）
  reportHintEl = document.createElement('div');
  reportHintEl.className = 'rp-empty';
  reportHintEl.hidden = true;
  card.appendChild(reportHintEl);
  projectPaneEl.appendChild(card);
  // ★ 批 8c：进面板就先把空态算出来（不必等用户点「生成骨架」才知道本周是空的）
  refreshReportHint(sel.value);
  sel.addEventListener('change', () => refreshReportHint(sel.value));

  const plans = reportPlanRels();
  const head = document.createElement('div');
  head.className = 'outline-bar';
  const ht = document.createElement('span');
  ht.className = 'outline-tip';
  ht.textContent = '计划文件 ' + plans.length;
  head.appendChild(ht);
  projectPaneEl.appendChild(head);

  if (!plans.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-tip';
    empty.textContent = '还没有计划文件 —— 用「项目计划」或「迭代计划」模板建一份，任务写在「## 任务」下，这里与报告骨架都会自动带上。';
    projectPaneEl.appendChild(empty);
    return;
  }
  for (const rel of plans) {
    const hit = flat.find((f) => f && f.rel === rel);
    const title = (hit && (hit.title || hit.name)) || rel;
    projectPaneEl.appendChild(reportPaneItem(title, rel, () => openFile(rel)));
  }
}

// —— 任务视图（任务标签）：跨计划文件的任务段 ——
function renderTaskPane() {
  if (!taskPaneEl) return;
  ensureReportTodos('task', renderTaskPane);         // 首次进入就拉任务段（门禁 F1）
  taskPaneEl.textContent = '';
  const planTask = reportPlanTaskItems();
  const bar = document.createElement('div');
  bar.className = 'outline-bar';
  const tip = document.createElement('span');
  tip.className = 'outline-tip';
  const undone = planTask.filter((x) => !x.done).length;
  tip.textContent = '计划任务 ' + planTask.length + ' 项（未完成 ' + undone + '）';
  bar.appendChild(tip);
  taskPaneEl.appendChild(bar);
  if (!planTask.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-tip';
    empty.textContent = '还没有计划任务 —— 在计划文档的「## 任务」下写 `- [ ] 条目`，这里会自动汇总（与报告骨架同源）。';
    taskPaneEl.appendChild(empty);
    return;
  }
  for (const t of planTask) {
    const sub = (t.done ? '已完成' : '未完成') + ' · ' + (t.fileTitle || t.rel)
      + (t.dueDate ? ' · 截止 ' + t.dueDate : '');
    taskPaneEl.appendChild(reportPaneItem((t.done ? '✓ ' : '· ') + t.text, sub, () => openFile(t.rel)));
  }
}

// —— 会议（工作台）：会议记录 + 行动项汇总 ——
function renderMeetingsPane() {
  if (!meetingsPaneEl) return;
  ensureReportTodos('meetings', renderMeetingsPane); // 首次进入就拉任务段（门禁 F1）
  meetingsPaneEl.textContent = '';
  const flat = Array.isArray(flatFiles) ? flatFiles : [];
  const docs = flat.filter((f) => f && !f.binary && /会议/.test(String(f.title || f.name || '')));
  const meetingTaskItems = reportMeetingTaskItems();

  const bar = document.createElement('div');
  bar.className = 'outline-bar';
  const tip = document.createElement('span');
  tip.className = 'outline-tip';
  tip.textContent = '行动项 ' + meetingTaskItems.length + ' 项（未完成 '
    + meetingTaskItems.filter((x) => !x.done).length + '）· 会议记录 ' + docs.length + ' 篇';
  bar.appendChild(tip);
  meetingsPaneEl.appendChild(bar);

  for (const t of meetingTaskItems) {
    const sub = (t.done ? '已完成' : '未完成') + ' · ' + (t.fileTitle || t.rel)
      + (t.dueDate ? ' · 截止 ' + t.dueDate : '');
    meetingsPaneEl.appendChild(reportPaneItem((t.done ? '✓ ' : '· ') + t.text, sub, () => openFile(t.rel)));
  }
  for (const f of docs) {
    const sub = [String(f.dirRel || ''), reportFmtDay(f.mtime || 0)].filter(Boolean).join(' · ');
    meetingsPaneEl.appendChild(reportPaneItem(f.title || f.name || f.rel, sub, () => openFile(f.rel)));
  }
  if (!meetingTaskItems.length && !docs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-tip';
    empty.textContent = '这里还没有会议记录 —— 会议文档里的 check-box 会汇总到这里（与待办视图同源，不额外扫描）。';
    meetingsPaneEl.appendChild(empty);
  }
}

// —— 空态提示（自然周特有）：文案 + 「看上周」一键切档，绝不给全空表 ——
//   进面板 / 切换区间 / 待办缓存刷新后都重算一次（reportEmptyHint 是纯函数，这里只做数据装配）。
function refreshReportHint(rangeKey) {
  try {
    const win = reportWindow(rangeKey, Date.now());
    const files = reportPickFiles(Array.isArray(flatFiles) ? flatFiles : [], win.from, win.to).length;
    const tasks = reportPickTasks(reportTodoCache.items || []).length;
    showReportEmptyHint(reportEmptyHint(win.key, files, tasks));
  } catch (_) {
    showReportEmptyHint(null);
  }
}

function showReportEmptyHint(hint) {
  const box = reportHintEl;
  if (!box) return;
  box.textContent = '';
  if (!hint) { box.hidden = true; return; }
  box.hidden = false;
  const txt = document.createElement('div');
  txt.className = 'rp-empty-txt';
  txt.textContent = hint.text + (hint.tip ? '　' + hint.tip : '');
  box.appendChild(txt);
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'rp-empty-go';
  go.textContent = '看上周';
  go.addEventListener('click', () => { genReportSkeleton(hint.nextKey); });
  box.appendChild(go);
}

// —— 生成骨架：只进编辑器，绝不落盘 ——
async function genReportSkeleton(rangeKey) {
  const win = reportWindow(rangeKey, Date.now());
  const flat = Array.isArray(flatFiles) ? flatFiles : [];
  const todos = await loadReportTodos(true);
  const files = reportPickFiles(flat, win.from, win.to);
  const tasks = reportPickTasks(todos);
  // ★ 自然周空态（门禁 C11）：周一 00:00 起算，刚过周末时「本周」天然 0 条 ——
  //   这时给一份「0 个文件 / 0 项任务」的全空表等于骗人，直接挡在 build 之前，改给「看上周」。
  const hint = reportEmptyHint(win.key, files.length, tasks.length);
  showReportEmptyHint(hint);
  if (hint && hint.block) return;
  const lib = libraries.find((l) => l.id === activeLibId) || null;
  const text = buildReportSkeleton({
    libraryName: (lib && lib.name) || '当前库',
    rangeLabel: win.label, rangeKey: win.key,
    from: win.from, to: win.to, nowMs: Date.now(),
    files: files, tasks: tasks, planRels: reportPlanRels(),
  });
  openReportDraft(text, win.label);
}

// 草稿态：清 currentRel（草稿不属于任何文件 —— 否则 Ctrl+S 会把骨架写进上一份文档！）
function openReportDraft(text, label) {
  reportDraft = String(text == null ? '' : text);
  currentRel = '';
  currentRaw = '';
  dirty = true;
  if (editorEl) editorEl.value = reportDraft;
  try { if (cm && typeof cm.setValue === 'function') cm.setValue(reportDraft); } catch (_) { }
  statusDirtyEl.classList.remove('hidden');
  updateStatus();
  toast('报告骨架已生成（' + String(label || '本周') + '）—— 未保存；确认后按 Ctrl+S 另存');
}

// —— 用户点头才落盘：问名字 → 建文件 → 写入 → 打开 ——
async function saveReportDraftAs() {
  const text = reportDraft;
  if (text == null) return false;
  const suggested = '项目报告-' + reportFmtDay(Date.now());
  const asked = await askText('保存报告骨架', suggested, '骨架将保存为「报告」目录下的 md 文档');
  if (!asked) return false;
  const name = String(asked).replace(/[\\/:*?"<>|]/g, '-').replace(/\.(md|markdown|txt)$/i, '').trim();
  if (!name) { toast('文件名不能为空', true); return false; }
  const dirRel = '报告';
  try { await window.api.createEntry('', dirRel, 'dir'); } catch (_) { /* 已存在即忽略 */ }
  const made = await window.api.createEntry(dirRel, name, 'file');
  if (!made || !made.ok) { toast('保存失败：' + ((made && made.error) || '未知错误'), true); return false; }
  const w = await window.api.writeFile(made.rel, text);
  if (!w || !w.ok) { toast('保存失败：' + ((w && w.error) || '未知错误'), true); return false; }
  reportDraft = null;
  dirty = false;
  await openFile(made.rel);
  toast('已保存 ' + made.rel);
  return true;
}
/* V3_REPORT_UI_END */
/* V3_RELATIONS_BEGIN */
// ===== v3.0 批 6b（REQ-2206 转换链六步 / REQ-2207 边分三层；基线 §5.3）：关系图 —— 纯函数区 =====
// 纪律：本区**零 DOM、零 IPC、零 fs**。输入 = 已切好的卡 [{name, rel, type, line, bodyLine, body}]，
//   输出 = {nodes, links}（就是 echarts graph 的直接入参形态，中间不再转一手）。
//   ★ 建边范围由**调用方**保证（只喂 `设定/` 子树的卡）：本区不判目录 —— 判范围是通道的职责
//     （novel:relScan），纯函数再判一次就是两个真源。
//
// 六步转换（§5.3）：① 扫库 [通道] → ② 按 `##` 切片 [既有 splitCards] → ③ 建节点 → ④ 建边
//   → ⑤ 产出 {nodes, links} [本区] → ⑥ echarts.setOption [V3_RELATIONS_UI]
//
// ★★★ 边分三层（本节核心，不是三种样式）：
//   weak    = 卡片正文**任意位置**的 `[[X]]`       用户什么都不用写
//   strong  = `### 关系` 段里的 `[[X]]`            用户写一个段名
//   labeled = `- [[X]] 一句话`                     用户行内加一句话
//   分层的目的不是好看，是**责任归位**：全篇都算强边 → 随口提一句也成边 → 图变毛球 →
//   用户抱怨「这图没法看」。分层后「图太乱」=「你还没写关系段」，不是产品缺陷。
const REL_LAYERS = ['weak', 'strong', 'labeled'];
const REL_LAYER_LABEL = { weak: '提及', strong: '关系', labeled: '标注' };
// ★ weak 默认不可见 —— 分层的第一层就是「默认不显示」；三层全开写进开关，不是丢掉数据。
const REL_VISIBILITY = { weak: false, strong: true, labeled: true };
// 占位节点的类型键：与 CARD_TYPES 里的 custom 同值（本区零外部依赖，故写常量；
// 门禁 H4 钉住它 === 'custom'，两边漂了就红）。
const REL_PLACEHOLDER_TYPE = 'custom';
const REL_STRONG_TITLE = '关系';
const REL_LINK_RE = /\[\[([^\]\n|]+)\]\]/g;
const REL_LIST_RE = /^\s*[-*+]\s+/;

/**
 * 标题行分类：`###` 是段（唯一能切段的层级）/ `##` 是卡边界 / `#` 是册边界 / `####` 及更深归正文。
 * @returns {null|{level:1|2|3, title:string, isRelation:boolean}}
 */
function relHeadOf(line) {
  const t = String(line == null ? '' : line).trim();
  if (t.indexOf('#### ') === 0) return null;          // 三级就是最深一层，`####` 不切段
  if (t.indexOf('### ') === 0) {
    const ti = t.slice(4).trim();
    // ★ 判据是「段名以『关系』开头」，不是「任何 ###」—— 放宽后三层会塌成两层（门禁 A3 牙钉住）
    return { level: 3, title: ti, isRelation: ti.indexOf(REL_STRONG_TITLE) === 0 };
  }
  if (t.indexOf('## ') === 0) return { level: 2, title: t.slice(3).trim(), isRelation: false };
  if (t.indexOf('# ') === 0) return { level: 1, title: t.slice(2).trim(), isRelation: false };
  return null;
}

/**
 * 正文切段：`###` 切段；遇到 `##`/`#`（卡边界）保守截断。
 * @returns {Array<{title, isRelation, line, lines:Array<{text, line}>}>}  首个 `###` 之前归 title:'' 那一段
 */
function splitCardSections(body, bodyLine) {
  const lines = String(body == null ? '' : body).replace(/\r\n/g, '\n').split('\n');
  const base = Number(bodyLine) || 1;
  const out = [{ title: '', isRelation: false, line: base, lines: [] }];
  for (let i = 0; i < lines.length; i++) {
    const h = relHeadOf(lines[i]);
    if (h && h.level === 3) {
      out.push({ title: h.title, isRelation: h.isRelation, line: base + i, lines: [] });
      continue;
    }
    if (h && h.level <= 2) break;
    out[out.length - 1].lines.push({ text: lines[i], line: base + i });
  }
  return out;
}

/** 双链名归一：去首尾空白与 `.md`（写 `[[甲.md]]` 与 `[[甲]]` 指同一张卡） */
function relTargetOf(raw) {
  return String(raw == null ? '' : raw).trim().replace(/\.md$/i, '');
}

/** 行内双链后面的那句话（labeled 的标签）—— 去掉两侧的标点与空白 */
function relTailOf(text, endIdx) {
  return String(text).slice(endIdx)
    .replace(/^[\s,，。;；:：、]+/, '')
    .replace(/[\s。!！?？~～]+$/, '')
    .trim();
}

/**
 * ④ 建边：正文里的双链 → 三层边（顺序 = 出现顺序；同一行多条各算一条）。
 * 层判定优先级：labeled（列表行 + 有尾随说明）> strong（在关系段内）> weak（其它）。
 * ★ 为什么 labeled 压过 strong：用户写了说明就是想让它显眼，压回 strong 等于那句话白写。
 * @returns {Array<{target, layer, label, line, weight}>}
 */
function linksOfBody(body, bodyLine) {
  const secs = splitCardSections(body, bodyLine);
  const out = [];
  for (const sec of secs) {
    for (const ln of sec.lines) {
      const text = String(ln.text == null ? '' : ln.text);
      if (!text || text.indexOf('[[') < 0) continue;
      const isList = REL_LIST_RE.test(text);
      REL_LINK_RE.lastIndex = 0;
      let m;
      while ((m = REL_LINK_RE.exec(text)) !== null) {
        const target = relTargetOf(m[1]);
        if (!target) continue;
        const tail = relTailOf(text, m.index + m[0].length);
        const labeled = isList && !!tail;
        const layer = labeled ? 'labeled' : (sec.isRelation ? 'strong' : 'weak');
        out.push({
          target: target,
          layer: layer,
          label: labeled ? tail : '',
          line: ln.line,
          weight: layer === 'weak' ? 1 : 2,
        });
      }
    }
  }
  return out;
}

/**
 * ③ + ⑤ 建节点与边。
 * ★ 自环过滤：卡里写自己的名字不该连一条「自己到自己」（图上是个孤零零的环，纯噪声）。
 * ★★ 悬空 target 补**占位节点**（v3.0 批 6b 追加）：echarts 对 links 里引用不存在节点的边
 *   **不报错、不补节点、直接丢弃**（SSR 实测：补/不补占位，SVG 逐字节相同）。后果比「看不见」
 *   更糟 —— 开关把 links 从 4 变 5，图上什么都没多，用户以为开关坏了。
 *   `placeholder: true` 是**契约字段**（渲染层要据此画成「未建卡」，后续「加为关系」也要靠它
 *   区分真卡和提到过），不是可选装饰。
 * @param {Array<{name, rel, type, line, bodyLine, body}>} cards
 * @returns {{nodes:Array<{name, rel, anchorLine, type, placeholder?}>, links:Array<{source, target, layer, label, line, weight}>}}
 */
function buildRelations(cards) {
  const list = Array.isArray(cards) ? cards : [];
  const nodes = [];
  const byName = {};
  for (const c of list) {
    const name = String((c && c.name) || '').trim();
    if (!name) continue;
    const n = {
      name: name,
      rel: String((c && c.rel) || ''),
      anchorLine: Number(c && c.line) || 1,
      type: String((c && c.type) || ''),
    };
    nodes.push(n);
    byName[name] = n;
  }
  const links = [];
  for (const c of list) {
    const name = String((c && c.name) || '').trim();
    if (!name) continue;
    for (const l of linksOfBody(c && c.body, c && c.bodyLine)) {
      if (l.target === name) continue;
      // 只给「links 里出现、nodes 里没有」的 target 补占位；有卡的名字永远走真节点（反向钉）
      if (!byName[l.target]) {
        const ph = {
          name: l.target,
          placeholder: true,
          rel: null,
          anchorLine: null,
          type: REL_PLACEHOLDER_TYPE,
        };
        byName[l.target] = ph;
        nodes.push(ph);
      }
      links.push({ source: name, target: l.target, layer: l.layer, label: l.label, line: l.line, weight: l.weight });
    }
  }
  return { nodes: nodes, links: links };
}

/** 按可见性过滤（渲染层直接用；不在模板里堆 if 链） */
function relVisibleLinks(links, visibility) {
  const vis = visibility || REL_VISIBILITY;
  return (Array.isArray(links) ? links : []).filter((l) => !!vis[String(l && l.layer)]);
}
/* V3_RELATIONS_END */
/* V3_WRITING_BEGIN */
// ===== v3.0 批 6c（REQ-2210 / 2211 / 2212；基线 §5.5 / §5.6 / §5.7）：写作台 —— 纯函数区 =====
// 三层：① 章节侧栏（本章提到的人物 / 地点）② 卡片速查浮层 ③ AI 注入。本区只算「该显示什么」。
//
// ★ ① 的扫描面 = **当前文档正文**，不是全库卡片清单。
//   卡片清单是关系图（T-18）的输入；侧栏的输入是「这一章写了什么」。
//   反过来做的后果不是「多几条」，是侧栏变成一份卡片目录 —— 跟正在写的这一章没关系。
//
// ★★ ② 「正文提到但还没建卡」与 T-18 共用**同一个契约字段** `placeholder: true`
//   （不是「这边叫 missing、那边叫 placeholder」）。正向钉：未建卡必须带；
//   反向钉：真卡绝不许带。缺一条，另一半就能悄悄退化而没人发现。
//
// ★ ③ 不重做 token 预算：预算与超长折叠的唯一实现在 ai/compact.js（请求前统一折叠会话），
//   本区只算「这次注入什么、几张、多少字」——也就是 R-09 那个**常驻**数字。
//   字数走仓里既有的 charLen，不新起计数器（门禁 D9 反向钉）。
//
// 纪律：本区零 DOM、零 IPC、零 fs。输入是文本 + 卡清单，输出是数据；落盘/读盘都在调用方。
const WRITING_SIDEBAR_TYPES = ['character', 'place'];      // 侧栏只收「人物 / 地点」两族
const WRITING_INJECT_HEAD = '=== 本章设定 ===';
const WRITING_SKILL_DIR = 'glean-ai/skills';
// ★★ frontmatter **精确 3 键，一个不多**：ai/agents.js 只认 5 字段、未知字段静默忽略 ——
//   多写不会报错，但会让人以为「写了就生效」。结构化内容一律渲染进正文（门禁 E2/E3 双向钉）。
const WRITING_SKILL_KEYS = ['name', 'description', 'displayName'];
const WRITING_FENCE = '```';

/**
 * 扫**当前文档正文**里的双链（`[[名]]` / `[[名.md]]`）。
 * ★ 复用 V3_RELATIONS 的 REL_LINK_RE 与 relTargetOf —— 判定口径只有一份，两处各写一套必漂。
 * ★ 代码围栏里的 `[[x]]` 是**示例**，不是引用：写在文档里教语法时不该冒出设定项。
 * @returns {Array<{target:string, line:number}>} line = 1-based 正文行号
 */
function writingLinksOfDoc(docText) {
  const lines = String(docText == null ? '' : docText).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i];
    if (String(text).trim().indexOf(WRITING_FENCE) === 0) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (text.indexOf('[') < 0) continue;
    REL_LINK_RE.lastIndex = 0;
    let m;
    while ((m = REL_LINK_RE.exec(text)) !== null) {
      const target = relTargetOf(m[1]);
      if (target) out.push({ target: target, line: i + 1 });
    }
  }
  return out;
}

/**
 * ① 章节侧栏数据：本章提到的人物 / 地点（含「未建卡」占位项）。
 * @param {string} docText 当前文档正文
 * @param {Array<{name,rel,type,line,bodyLine,body,oneLine,aliases,tags}>} cards 全库卡（形态同 relationCardsOf 产出）
 * @returns {{items:Array, placeholders:Array}} items 按**正文首次出现**排序、同名只出一次（mentions 记次数）
 */
function writingChapterCards(docText, cards) {
  const list = Array.isArray(cards) ? cards : [];
  const byName = {};
  for (const c of list) {
    const n = String((c && c.name) || '').trim();
    if (!n) continue;
    if (!byName[n]) byName[n] = c;   // 首见为准；重名由 findCardDuplicates 报错，不在这里再造一套判定
  }
  const index = {};
  const items = [];
  for (const l of writingLinksOfDoc(docText)) {
    const seen = index[l.target];
    if (seen) { seen.mentions += 1; continue; }
    const c = byName[l.target];
    if (!c) {
      // 正文提到、设定册里没有 → 未建卡（类型未知，不瞎猜成「人物」）
      const it = { name: l.target, typeKey: '', typeLabel: '', rel: '', placeholder: true, line: l.line, mentions: 1 };
      index[l.target] = it;
      items.push(it);
      continue;
    }
    const tk = String(c.type || cardTypeDef(c.type).key || '');
    if (WRITING_SIDEBAR_TYPES.indexOf(tk) < 0) {
      // 势力 / 物品 / 体系… 不是这个栏目的读者需求（关系图里照样有它们）
      index[l.target] = { mentions: 1 };
      continue;
    }
    const it = {
      name: l.target, typeKey: tk, typeLabel: cardTypeDef(tk).label,
      rel: String(c.rel || ''), placeholder: false, line: l.line, mentions: 1,
    };
    index[l.target] = it;
    items.push(it);
  }
  return { items: items, placeholders: items.filter((x) => x.placeholder) };
}

/**
 * ② 卡片速查浮层的数据（浮层不是弹窗 —— 不打断正文，鼠标移开即散）。
 * @returns {{name, found, placeholder, typeLabel, oneLine, lines:string[], clipped:boolean}}
 *   found === false → UI 出「未建卡，点一下就建」
 */
function writingPeekOf(itemName, cards, maxLines) {
  const want = String(itemName == null ? '' : itemName).trim();
  const limit = Number(maxLines) > 0 ? Math.floor(Number(maxLines)) : 12;
  const pool = Array.isArray(cards) ? cards : [];
  const c = pool.filter((x) => String((x && x.name) || '').trim() === want)[0] || null;
  if (!c) {
    return { name: want, found: false, placeholder: true, typeLabel: '', oneLine: '', lines: [], clipped: false };
  }
  const all = String(c.body || '').replace(/\r\n/g, '\n').split('\n');
  return {
    name: String(c.name || ''),
    found: true,
    placeholder: false,
    typeLabel: cardTypeDef(c.type || '').label,
    oneLine: String(c.oneLine || ''),
    lines: all.slice(0, limit),
    clipped: all.length > limit,
  };
}

/**
 * ③ AI 注入计划：把本章提到的卡拼成一段设定块（真卡给正文，未建卡标出来）。
 * @returns {{count:number, chars:number, text:string}} count = **真卡**张数（未建卡不算一张卡）
 * ★ 超长不在这里截断：请求前由 ai/compact.js 统一折叠，写作台不复制第二套预算逻辑。
 */
function writingInjectPlan(items, cards) {
  const list = Array.isArray(items) ? items : [];
  const pool = Array.isArray(cards) ? cards : [];
  const byName = {};
  for (const c of pool) {
    const n = String((c && c.name) || '').trim();
    if (n && !byName[n]) byName[n] = c;
  }
  const blocks = [];
  let count = 0;
  for (const it of list) {
    const nm = String((it && it.name) || '').trim();
    if (!nm) continue;
    const c = byName[nm];
    if (!c) {
      blocks.push('【' + nm + '】（未建卡：本章提到了，但设定册里还没有这张卡）');
      continue;
    }
    blocks.push('【' + nm + '】' + cardTypeDef(c.type || '').label + '\n' + String(c.body || '').trim());
    count += 1;
  }
  if (!blocks.length) return { count: 0, chars: 0, text: '' };
  const text = WRITING_INJECT_HEAD + '\n' + blocks.join('\n\n');
  return { count: count, chars: charLen(text), text: text };
}

/**
 * R-09 常驻文案（**硬要求**：一直显示，不是「发完提示一下」）。
 * 关闭态也带数字 —— 关掉不等于看不见「本章本来能注入什么」。
 */
function writingInjectNote(plan, on) {
  const p = plan || { count: 0, chars: 0 };
  const n = Number(p.count) || 0;
  const c = Number(p.chars) || 0;
  if (!on) return '未开启注入 · 本章可注入 ' + n + ' 张卡片（约 ' + c + ' 字）';
  return '本章将注入 ' + n + ' 张卡片（约 ' + c + ' 字）';
}

/** 卡名 → 安全目录名（卡名是人手打的，含 `/\:*?"<>|` 会写到别的目录去） */
function writingSkillName(card) {
  const raw = String((card && card.name) || '').trim();
  const safe = raw.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/^-+|-+$/g, '');
  return safe || 'card';
}

/**
 * REQ-2212：设定卡 → SKILL.md 全文。
 * ★ frontmatter 只留 name / description / displayName（精确 3 键）；
 *   类型 / 别名 / 标签与卡正文一律渲染进**正文** —— 这样同一份文件
 *   ① 被 ai/agents.js 既有扫描直接发现（五字段解析器认得），
 *   ② 导到 WorkBuddy 里也是合法技能包（不依赖 Glean 私有字段）。
 * @returns {{name:string, rel:string, text:string, keys:string[]}}
 */
function writingSkillDoc(card) {
  const c = card || {};
  const name = writingSkillName(c);
  const td = cardTypeDef(c.type || '');
  // description 是技能被 AI 选中的唯一依据（agents 看它决定要不要用这个技能），
  //   所以优先用卡头 oneLine，**其次取正文首行**（剥掉 `##` 标题符），最后才退回「类型：卡名」。
  //   ★ 卡头没写 oneLine 时若直接退回类型名，生成的技能描述就是「人物：张三」——
  //     对 AI 等于没有信息（走查实测第一版就是这样，属真实缺陷不是口味问题）。
  const firstBodyLine = String(c.body || '')
    .split('\n')
    .map((x) => x.trim())
    .filter((x) => x && !/^#{1,6}\s/.test(x))          // 标题行不是「一句话摘要」，跳过
    .map((x) => x.replace(/^[-*+]\s+/, '').replace(/\s+/g, ' ').trim())[0] || '';
  let oneLine = String(c.oneLine || '').replace(/\s+/g, ' ').trim();
  if (!oneLine) oneLine = firstBodyLine ? (td.label + '：' + firstBodyLine) : (td.label + '：' + name);
  oneLine = Array.from(oneLine).slice(0, 80).join('');   // frontmatter 一行装得下，且 E7 钉单行
  const fm = [
    '---',
    'name: ' + name,
    'description: ' + oneLine,
    'displayName: ' + name,
    '---',
    '',
  ];
  const body = ['# ' + name, '', '- 类型：' + td.label];
  const al = Array.isArray(c.aliases) ? c.aliases : [];
  const tg = Array.isArray(c.tags) ? c.tags : [];
  if (al.length) body.push('- 别名：' + al.join('、'));
  if (tg.length) body.push('- 标签：' + tg.join('、'));
  body.push('', String(c.body || '').trim(), '');
  return {
    name: name,
    rel: WRITING_SKILL_DIR + '/' + name + '/SKILL.md',
    text: fm.join('\n') + body.join('\n'),
    keys: WRITING_SKILL_KEYS.slice(),
  };
}
/* V3_WRITING_END */
/* V3_RELATIONS_UI_BEGIN */
// ===== v3.0 批 6b（§5.3 六步之 ⑥）：关系图视图 =====
// 纪律：本区**只读 + 呈现**。扫库走 window.api.novelRelScan（主进程只扫 `设定/` 子树），
//   图构建走上面 V3_RELATIONS 纯函数区；本区不自己解析卡片、不自己读写文件。
const REL_LAYER_ORDER = ['labeled', 'strong', 'weak'];
let relState = { nodes: [], links: [], visibility: { weak: false, strong: true, labeled: true } };
let relChart = null;
let relLoading = false;

/** 扫库 → 切片（既有 splitCards，唯一解析器）→ 卡清单（带 bodyLine，供行号换算） */
function relationCardsOf(sources) {
  const out = [];
  for (const s of (Array.isArray(sources) ? sources : [])) {
    const rel = String((s && s.rel) || '');
    let sc;
    try { sc = splitCards(s && s.text, rel); } catch (_) { continue; }
    for (const c of ((sc && sc.cards) || [])) {
      out.push({
        name: c.name,
        rel: rel,
        type: (c.fields && c.fields.typeKey) || '',
        line: c.line,
        bodyLine: c.bodyLine || ((c.line || 1) + 1),
        body: c.body || '',
      });
    }
  }
  return out;
}

/** 点节点 / 点边 → 跳回源文件那一行（§5.3：边存 line 就是为了这个） */
async function relJumpTo(rel, line) {
  const target = String(rel || '');
  if (!target) return;
  try { if (currentRel !== target) await openFile(target); } catch (_) { return; }
  const ln = Math.max(0, (Number(line) || 1) - 1);
  if (cm) {
    const line2 = Math.min(ln, cm.lastLine());
    cm.setCursor({ line: line2, ch: 0 });
    cm.scrollIntoView({ line: line2, ch: 0 }, 120);
    cm.focus();
  }
}

/** 图数据（不碰 DOM）：卡清单 → {nodes, links} + 当前可见性 */
async function loadRelations() {
  if (relLoading) return relState;
  relLoading = true;
  let sources = [];
  try {
    const r = await window.api.novelRelScan({});
    if (r && r.ok && r.data && Array.isArray(r.data.sources)) sources = r.data.sources;
  } catch (_) { sources = []; }
  relLoading = false;
  const built = buildRelations(relationCardsOf(sources));
  relState = {
    nodes: built.nodes,
    links: built.links,
    visibility: relState.visibility || { weak: false, strong: true, labeled: true },
  };
  return relState;
}

/** 按层着色/描边（label 层最显眼，weak 虚线细线） */
function relLinkStyle(layer) {
  if (layer === 'labeled') return { color: '#f0a020', width: 2.2, opacity: 0.95, type: 'solid' };
  if (layer === 'strong') return { color: '#5b8ff9', width: 1.8, opacity: 0.9, type: 'solid' };
  return { color: '#9aa4b2', width: 1, opacity: 0.55, type: 'dashed' };
}

function relOption() {
  const shown = relVisibleLinks(relState.links, relState.visibility);
  const nodeTypes = [];
  for (const n of relState.nodes) if (n.type && nodeTypes.indexOf(n.type) < 0) nodeTypes.push(n.type);
  return {
    animation: false,
    tooltip: {
      show: true,
      confine: true,
      formatter: (p) => {
        if (!p || p.dataType !== 'node') return '';
        const d = p.data || {};
        if (d.placeholder) return d.name + '（未建卡）\n点一下就能建这张卡';
        return d.name + (Number(d.anchorLine) > 0 ? '　第 ' + d.anchorLine + ' 行' : '');
      },
    },
    series: [{
      type: 'graph',
      layout: 'force',
      roam: true,
      symbolSize: 26,
      force: { repulsion: 220, edgeLength: 90, gravity: 0.08 },
      // ★ name 是节点的唯一键（links 的 source/target 按 name 匹配），rel/anchorLine 挂在 data 上供点击定位
      // ★★ 占位节点（提到但还没建卡）**不许长得像真卡**：空心虚线灰点 + 标签带「（未建卡）」。
      //   否则用户以为卡已经建了 —— 那是另一种误导，比不画更坏。
      data: relState.nodes.map((n) => (n.placeholder
        ? {
          name: n.name,
          placeholder: true,
          symbolSize: 15,
          itemStyle: { color: 'transparent', borderColor: '#9aa4b2', borderWidth: 1.5, borderType: 'dashed' },
          label: { show: true, position: 'right', fontSize: 12, color: '#9aa4b2', formatter: n.name + '（未建卡）' },
        }
        : { name: n.name, rel: n.rel, anchorLine: n.anchorLine })),
      links: shown.map((l) => {
        const st = relLinkStyle(l.layer);
        return {
          source: l.source, target: l.target, value: l.label || '', relLine: l.line, relLayer: l.layer,
          lineStyle: { color: st.color, width: st.width, opacity: st.opacity, type: st.type, curveness: 0.08 },
          label: { show: l.layer === 'labeled', formatter: l.label || '', fontSize: 11 },
        };
      }),
      label: { show: true, position: 'right', fontSize: 12 },
      edgeSymbol: ['none', 'arrow'],
      edgeSymbolSize: 6,
      lineStyle: { color: '#9aa4b2', opacity: 0.6 },
    }],
  };
}

/** 关系图视图（六步之 ⑥） */
async function renderRelations() {
  if (!relPaneEl) return;
  await loadRelations();
  relPaneEl.textContent = '';

  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const bar = mk('div', 'rel-bar');
  const counts = { weak: 0, strong: 0, labeled: 0 };
  for (const l of relState.links) if (counts[l.layer] != null) counts[l.layer]++;
  bar.appendChild(mk('span', 'rel-tip',
    '节点 ' + relState.nodes.length + ' · 边 ' + relState.links.length
    + '（标注 ' + counts.labeled + ' / 关系 ' + counts.strong + ' / 提及 ' + counts.weak + '）'));
  for (const layer of REL_LAYER_ORDER) {
    const b = mk('button', 'rel-act' + (relState.visibility[layer] ? ' on' : ''), REL_LAYER_LABEL[layer]);
    b.type = 'button';
    b.dataset.layer = layer;
    b.title = layer === 'weak'
      ? '正文里随手提到的也画出来（默认关闭：全打开图会变毛球）'
      : (layer === 'strong' ? '关系段里的双链（写一个 ### 关系 段就有）' : '行内写了说明的关系（- [[某人]] 一句话）');
    b.addEventListener('click', () => {
      relState.visibility[layer] = !relState.visibility[layer];
      renderRelations();
    });
    bar.appendChild(b);
  }
  const btnReload = mk('button', 'rel-act', '刷新');
  btnReload.type = 'button';
  btnReload.title = '重新扫库并重算（编辑卡片后用；改名/删除也走这里）';
  btnReload.addEventListener('click', () => { renderRelations(); });
  bar.appendChild(btnReload);
  relPaneEl.appendChild(bar);

  if (!relState.nodes.length) {
    relPaneEl.appendChild(mk('div', 'rel-empty',
      '还没有设定卡。关系图的点就是卡：先建几张人物 / 势力 / 地点卡，在卡里写 [[另一个名字]] 就会被连起来。'));
    return;
  }

  const box = mk('div', 'rel-canvas');
  box.id = 'rel-canvas';
  relPaneEl.appendChild(box);
  const phN = relState.nodes.filter((n) => n && n.placeholder).length;
  relPaneEl.appendChild(mk('div', 'rel-hint',
    '点节点 → 打开那张卡；点边 → 跳到写这条关系的那一行。虚线 = 正文里提到的（可在上方开关里打开）。'
    + (phN ? '　灰色空心点 = 提到过但还没建卡（点它可以直接建）。' : '')));

  try {
    if (relChart) { try { relChart.dispose(); } catch (_) { } relChart = null; }
    relChart = window.echarts.init(box, null, { renderer: 'canvas' });
    relChart.setOption(relOption(), true);
    relChart.on('click', (p) => {
      if (!p) return;
      if (p.dataType === 'node') {
        const it = p.data || {};
        // 占位节点没有源文件可跳 —— 直接落到「新建卡」面板并预填卡名（点一下就把它变成真卡）
        if (it.placeholder) { openNewCardPanel(it.name); return; }
        relJumpTo(it.rel, it.anchorLine);
      } else if (p.dataType === 'edge') {
        const it = p.data || {};
        // 边的 source 是「写这条关系的卡」——跳回那一行才有意义
        const from = relState.nodes.filter((n) => n.name === it.source)[0];
        if (from) relJumpTo(from.rel, it.relLine);
      }
    });
  } catch (e) {
    relPaneEl.appendChild(mk('div', 'rel-empty', '关系图渲染失败：' + ((e && e.message) || e)));
  }
}
/* V3_RELATIONS_UI_END */
/* V3_WRITING_UI_BEGIN */
// ===== v3.0 批 6c（REQ-2210 / 2211 / 2212；基线 §5.5 / §5.6 / §5.7）：写作台视图 =====
// 纪律：本区**只读 + 呈现**。扫库走 window.api.novelRelScan（与关系图同一条通道，不新开第二个），
//   卡片解析走既有 splitCards / relationCardsOf；本区不自己解析卡片、不读写文件、不改正文。
// ★ 三层对应本节三个入口：renderWriting（① 侧栏）/ showCardPeek（② 浮层）/ 注入（③ 由 runAi 读 state）。
// ★★ 未建卡项点了直接建卡并预填卡名 —— 与关系图占位节点**同一个动作、同一个契约**（openNewCardPanel）。
// ★ 本区自己的 DOM 助手：renderer.js 里的 `mk` 是**每个渲染函数各自声明的局部 const**，
//   模块作用域没有 mk（照抄 .rel-* 的写法会在运行时 ReferenceError —— 门禁 F6 静态钉住这条）。
const wmk = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = String(text);
  return n;
};
const writingPaneEl = el('writing-pane');
const cardPeekEl = el('card-peek');
let writingCards = [];                                        // 全库卡（relationCardsOf 产出）
let writingState = { docRel: '', items: [], placeholders: [], plan: { count: 0, chars: 0, text: '' } };
let writingInjectOn = false;                                  // 会话内开关
// ★★ R-10：授权是**会话级**。刻意不落 settings —— 重启必须重新确认，
//   不是「点过一次就永远同意」（把「一次同意」变成「永久同意」是权限设计里最常见的滑坡）。
let writingInjectAuthorized = false;
let writingLoading = false;
let cardPeekFor = '';
let cardPeekTimer = null;

/** 当前文档正文（唯一口径：可写态取编辑器，只读态取 currentRaw —— 与既有 code 同一判据） */
function writingDocTextNow() {
  try {
    const t = isWritable() ? String(editorEl.value == null ? '' : editorEl.value) : String(currentRaw || '');
    return t.replace(/\r\n/g, '\n');
  } catch (_) { return ''; }
}

/** 扫设定册（与关系图共用 novel:relScan；卡片解析仍走既有唯一解析器） */
async function loadWritingCards() {
  if (writingLoading) return writingCards;
  writingLoading = true;
  let sources = [];
  try {
    const r = await window.api.novelRelScan({});
    if (r && r.ok && r.data && Array.isArray(r.data.sources)) sources = r.data.sources;
  } catch (_) { sources = []; }
  writingLoading = false;
  writingCards = relationCardsOf(sources);
  return writingCards;
}

/** 重算侧栏 + 注入计划（正文变了 / 切了文档 / 重扫了卡片都走这里，单一入口） */
function syncWriting() {
  const r = writingChapterCards(writingDocTextNow(), writingCards);
  writingState = {
    docRel: currentRel || '',
    items: r.items,
    placeholders: r.placeholders,
    plan: writingInjectPlan(r.items, writingCards),
  };
  return writingState;
}

/** ① 章节侧栏一行 */
function writingRow(it) {
  const row = wmk('div', 'writing-item' + (it.placeholder ? ' ph' : ''));
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.dataset.name = it.name;
  row.appendChild(wmk('span', 'wi-name', it.name));
  const tag = it.placeholder ? '未建卡' : (it.typeLabel + (it.mentions > 1 ? ' ×' + it.mentions : ''));
  row.appendChild(wmk('span', 'wi-tag' + (it.placeholder ? ' warn' : ''), tag));
  const go = () => {
    // ★★ 未建卡 → 直接建卡并预填卡名（与关系图占位节点同一口径，别在这里另造一条「先创建再改名」的路）
    //   ★ 唯一的差别在**收尾**：关系图建完跳新卡，写作台建完回本章。
    //     依据：写小说的过程里「边写边补设定」会发生几十次，跳走就是几十次断流。
    if (it.placeholder) {
      const backRel = currentRel || '';
      openNewCardPanel(it.name, async () => {
        if (backRel && backRel !== currentRel) { try { await openFile(backRel); } catch (_) { } }
        await loadWritingCards();
        syncWriting();
        renderWriting();
      });
      return;
    }
    if (it.rel && it.rel !== currentRel) openFile(it.rel);
  };
  row.addEventListener('click', go);
  row.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); }
  });
  // ② 悬停速查（浮层，不打断正文）
  row.addEventListener('mouseenter', () => { showCardPeek(it, row); });
  row.addEventListener('mouseleave', () => { hideCardPeek(); });
  if (!it.placeholder) {
    const b = wmk('button', 'wi-act', '生成技能');
    b.type = 'button';
    b.title = '把这张卡写成 glean-ai/skills/<名>/SKILL.md —— AI 面板的技能库里就能勾选注入（同名不覆盖）';
    b.addEventListener('click', (ev) => { ev.stopPropagation(); generateSkillForCard(it); });
    row.appendChild(b);
  }
  return row;
}

/** ① 侧栏整体渲染（唯一调用点 = setView('writing') / 正文变更 / 重扫） */
function renderWriting() {
  if (!writingPaneEl) return;
  if (writingState.docRel !== (currentRel || '')) syncWriting();
  writingPaneEl.textContent = '';

  const bar = wmk('div', 'writing-bar');
  const btnReload = wmk('button', 'writing-act', '刷新');
  btnReload.type = 'button';
  btnReload.title = '重扫设定册并重算本章侧栏（改了卡 / 改了正文都可以点）';
  btnReload.addEventListener('click', async () => { await loadWritingCards(); syncWriting(); renderWriting(); });
  bar.appendChild(btnReload);
  const btnInject = wmk('button', 'writing-act' + (writingInjectOn ? ' on' : ''), writingInjectOn ? '注入已开' : '注入已关');
  btnInject.type = 'button';
  btnInject.id = 'writing-inject-toggle';
  btnInject.title = '把本章提到的设定卡一并发给 AI（R-09：注入量常驻显示；R-10：首次开启需授权，重启重新确认）';
  btnInject.addEventListener('click', () => { toggleWritingInject(); });
  bar.appendChild(btnInject);
  writingPaneEl.appendChild(bar);

  // ★★ R-09 硬要求：注入量**常驻**在这一行，不是发完提示一下
  const note = wmk('div', 'writing-inject-note', writingInjectNote(writingState.plan, writingInjectOn));
  note.id = 'writing-inject-note';
  writingPaneEl.appendChild(note);

  if (!currentRel) {
    writingPaneEl.appendChild(wmk('div', 'writing-empty', '先打开一篇文档 —— 这个侧栏看的是「**这一章**提到了谁」。'));
    return;
  }
  const items = writingState.items || [];
  if (!items.length) {
    writingPaneEl.appendChild(wmk('div', 'writing-empty',
      '本章还没提到任何人物 / 地点。在正文里写 [[名字]] 就会出现在这里；名字还没建卡也不要紧，这里会列出来让你一点就建。'));
    return;
  }
  const group = (title, arr) => {
    if (!arr.length) return;
    writingPaneEl.appendChild(wmk('div', 'writing-group', title + '（' + arr.length + '）'));
    for (const it of arr) writingPaneEl.appendChild(writingRow(it));
  };
  group('人物', items.filter((x) => !x.placeholder && x.typeKey === 'character'));
  group('地点', items.filter((x) => !x.placeholder && x.typeKey === 'place'));
  const ph = items.filter((x) => x.placeholder);
  if (ph.length) {
    writingPaneEl.appendChild(wmk('div', 'writing-group', '未建卡（点一下就能建）'));
    for (const it of ph) writingPaneEl.appendChild(writingRow(it));
  }
  writingPaneEl.appendChild(wmk('div', 'writing-hint',
    '灰色条目 = 正文提到了但还没建卡。点它 = 建卡并预填卡名（不用重打一遍，也就不会打错字连不上）。'
    + '「生成技能」把这个角色写成 SKILL.md，AI 面板里勾上就带着人设说话。'));
}

/** ② 卡片速查浮层（鼠标移开即散；不是弹窗，不抢焦点、不挡正文） */
function renderCardPeek(p) {
  if (!cardPeekEl) return;
  cardPeekEl.textContent = '';
  const head = wmk('div', 'cp-head');
  head.appendChild(wmk('span', 'cp-name', p.name || '（空）'));
  head.appendChild(wmk('span', 'cp-tag', p.placeholder ? '未建卡' : (p.typeLabel || '卡')));
  cardPeekEl.appendChild(head);
  if (p.placeholder) {
    cardPeekEl.appendChild(wmk('div', 'cp-line', '正文提到了这个名字，但设定册里还没有这张卡。点侧栏那一行就能建。'));
    return;
  }
  if (p.oneLine) cardPeekEl.appendChild(wmk('div', 'cp-one', p.oneLine));
  const body = wmk('div', 'cp-body');
  body.textContent = (p.lines || []).join('\n');
  cardPeekEl.appendChild(body);
  if (p.clipped) cardPeekEl.appendChild(wmk('div', 'cp-more', '…点开看全文'));
}

function showCardPeek(it, anchor) {
  if (!cardPeekEl || !it) return;
  clearTimeout(cardPeekTimer);
  cardPeekFor = it.name;
  cardPeekTimer = setTimeout(() => {
    if (cardPeekFor !== it.name) return;
    renderCardPeek(writingPeekOf(cardPeekFor, writingCards, 12));
    const r = anchor.getBoundingClientRect();
    cardPeekEl.classList.remove('hidden');
    const left = Math.min(Math.max(8, r.right + 8), Math.max(8, window.innerWidth - 300));
    const top = Math.min(Math.max(8, r.top), Math.max(8, window.innerHeight - 240));
    cardPeekEl.style.left = Math.round(left) + 'px';
    cardPeekEl.style.top = Math.round(top) + 'px';
  }, 180);
}

function hideCardPeek() {
  clearTimeout(cardPeekTimer);
  cardPeekFor = '';
  if (!cardPeekEl) return;
  cardPeekEl.classList.add('hidden');
  cardPeekEl.textContent = '';
}

/**
 * REQ-2212：设定卡 → 技能（write 档：落盘前必须过一次**显式审批**）。
 * 落盘后必须重扫技能库 —— 否则文件写了、AI 面板里还是旧的，用户以为没成功
 * （门禁只能验文件，这一步的真机效果是走查项）。
 */
async function generateSkillForCard(it) {
  const card = (writingCards || []).filter((c) => String((c && c.name) || '') === String(it && it.name))[0];
  if (!card) { toast('没找到这张卡（可能刚改名或刚被删）', true); return; }
  const doc = writingSkillDoc(card);
  const yes = await askConfirm('生成技能 · ' + doc.name,
    '将写入 glean-ai/skills/' + doc.name + '/SKILL.md（只写这一个文件）。同名技能已存在时不会覆盖，一个字都不动。');
  if (!yes) return;
  let r;
  try { r = await window.api.aiAgentsSkillWrite(doc.name, doc.text); } catch (e) {
    toast('生成失败：' + ((e && e.message) || e), true); return;
  }
  if (!r || !r.ok) {
    if (r && r.exists) { toast('同名技能已存在，未覆盖：' + doc.name + '（要改就去编辑器里改那份 SKILL.md）', true); return; }
    toast('生成失败：' + ((r && r.error) || '未知错误'), true);
    return;
  }
  toast('已生成技能：' + doc.name + '（AI 面板 → 技能库，勾选后注入）');
  await refreshAiSkillLibrary();
  try { await refresh(); } catch (_) { }
}

/** 生成技能之后刷新 AI 面板的技能库（文件写了但面板不刷新 = 用户以为没成功） */
async function refreshAiSkillLibrary() {
  await loadAiAgents();
  if (!resPanelInited) return;                 // 面板还没建过 → 下次打开自然是最新
  const sp = el('res-pane-skill');
  if (!sp) return;
  try { buildAiLibBody(sp); } catch (_) { }
}

/** R-10：首次开启给一次显式授权（会话级）；关闭不需要审批 */
async function toggleWritingInject() {
  if (writingInjectOn) { writingInjectOn = false; renderWriting(); return; }
  if (!writingInjectAuthorized) {
    const yes = await askConfirm('开启「本章设定注入」',
      '开启后，每次 AI 请求都会把本章提到的人物 / 地点设定一并发出。'
      + '这个授权只在本次运行内有效，重启后需要重新确认。');
    if (!yes) return;
    writingInjectAuthorized = true;
  }
  writingInjectOn = true;
  renderWriting();
}

// 正文一变 → 侧栏与 R-09 那个数字跟着变（★ 只在写作台可见时重算，别在别的视图白跑整个重算）。
let writingSyncTimer = null;
function scheduleWritingSync() {
  if (view !== 'writing') return;
  clearTimeout(writingSyncTimer);
  writingSyncTimer = setTimeout(() => { syncWriting(); renderWriting(); }, 260);
}
try { editorEl.addEventListener('input', () => { scheduleWritingSync(); }); } catch (_) { }
/* V3_WRITING_UI_END */
/* V3_STUDIO_BEGIN */
// ===== v3.1 批次二（REQ #12）：创作工作台 =====
// 用户原话：「设定卡…交互不怎么样…使用页面交互，数据存储到 sq 里…点击创作模式的时候，
//   里面有几个固定的页面，设定，然后里面分人物、背景等等，当然也有关系图，再往下就是正文创作」
//
// 【与既有三个视图的分工，先说清，免得后人以为重复建设】
//   · #writing-pane（v3.0 批 6c 写作台）= 「**这一章**提到了谁」的侧栏速查，边写边看；
//   · #rel-pane（v3.0 批 6b 关系图）   = 只读的图谱视图，数据从 md 双链扫出来；
//   · **#studio-pane（本节）**          = 「**整个作品**有哪些设定」的管理台：新建 / 编辑 / 删除 / 连关系。
//   三者共用同一份 cards 数据（本节起为 SQLite 真源），职责不重叠，**不合并**：
//   合并会把「边写边查」压成「跳走管理」——用户抱怨的正是「跳走」。
//
// 【固定分页】SEG 里 6 个设定类页 + 关系图 + 正文创作，顺序固定（用户明确要「固定的页面」）。
//   分页顺序与可用性由 workbench_layout 记住（cards:layout），跨重启保持。
//
// 【md 仍是真源】
//   · 工作台改的是 cards 表的投影，**不静默改写 md**；
//   · 老库里已有的 md 卡走「提示式导入」：顶部出现一条「发现 N 张未入库的设定卡 → 导入」，
//     用户点了才写表（source='import'），不点就一直是提示，永不自动动数据；
//   · 「删除卡」只删表行，**绝不删磁盘 md**（删文件走树右键那条有确认的路）。
/* V3_STUDIO_BEGIN */
const studioPaneEl = el('studio-pane');
const studioTabsEl = el('studio-tabs');
const studioToolbarEl = el('studio-toolbar');
const studioBodyEl = el('studio-body');

// 固定分页定义（★ 单一真源：分页条 / 空态文案 / 新建默认类型都从这里取）
const STUDIO_PAGES = [
  { key: 'character', label: '人物', type: 'character', icon: 'user', hint: '出场的人物：主角、配角、反派' },
  { key: 'faction', label: '势力', type: 'faction', icon: 'flag', hint: '门派、家族、阵营、组织' },
  { key: 'place', label: '地点', type: 'place', icon: 'pin', hint: '城市、建筑、地形、场景' },
  { key: 'item', label: '物品', type: 'item', icon: 'box', hint: '法器、兵器、关键道具' },
  { key: 'system', label: '体系', type: 'system', icon: 'gear', hint: '力量体系、社会制度、规则' },
  { key: 'event', label: '事件', type: 'event', icon: 'clock', hint: '历史大事、关键转折' },
  { key: 'rel', label: '关系图', type: '', icon: 'share', hint: '人物之间的关系网' },
  { key: 'writing', label: '正文创作', type: '', icon: 'file', hint: '进入章节正文的创作' },
];
// 本库工作台态（内存 + workbench_layout 持久化）
let studioState = {
  page: 'character',
  cards: [],            // 当前页的卡
  allCards: [],         // 全库卡（关系图 / 下拉选端点用）
  layout: { pages: '', activePage: 'character', viewMode: 'grid' },
  keyword: '',
  loading: false,
  pendingImport: 0,     // 发现多少张未入库的 md 卡（0 = 不显示提示条）
  loadedLib: '',
};
function studioPageDef(key) {
  return STUDIO_PAGES.find((p) => p.key === key) || STUDIO_PAGES[0];
}
// 按类型池给「新建」按钮的文字（用户在这个分页上点新建，显然是要建这一类的卡）
function studioTypeLabel(t) {
  const d = cardTypeDef(t);
  return (d && d.label) || '其他';
}

/** 拉全库卡 + 当前页卡 + 布局（进视图 / 切页 / 改完数据都走它，单一入口） */
async function loadStudio(opts) {
  if (!studioPaneEl) return;
  const o = opts || {};
  const libId = activeLibId || '';
  if (!libId) { studioState.cards = []; studioState.allCards = []; renderStudio(); return; }
  if (studioState.loading) return;
  studioState.loading = true;
  try {
    // ① 布局（首次进来才拉，避免每次切页都往返）
    if (o.reloadLayout || studioState.loadedLib !== libId) {
      try {
        const lr = await window.api.cardsLayout({ libId: libId });
        if (lr && lr.ok && lr.data && lr.data.layout) {
          studioState.layout = lr.data.layout;
          // 布局里记住的当前页优先（但只在「主动进视图」时用；切页时不覆盖用户刚点的）
          if (o.reloadLayout && lr.data.layout.activePage) studioState.page = lr.data.layout.activePage;
        }
      } catch (_) { }
    }
    // ② 全库卡（关系图 / 选端点要）
    const all = await window.api.cardsList({ libId: libId });
    studioState.allCards = (all && all.ok && all.data && Array.isArray(all.data.cards)) ? all.data.cards : [];
    // ③ 当前页卡（类型页按类型取；关系图 / 正文页不需要）
    const pd = studioPageDef(studioState.page);
    if (pd.type) {
      const r = await window.api.cardsList({ libId: libId, typeKey: pd.type, keyword: studioState.keyword || '' });
      studioState.cards = (r && r.ok && r.data && Array.isArray(r.data.cards)) ? r.data.cards : [];
    } else {
      studioState.cards = studioState.allCards.slice();
    }
    studioState.loadedLib = libId;
    // ④ 背景扫一次「未入库的 md 卡」（只读；失败静默，不打断工作台）
    try {
      const ir = await window.api.cardsImportScan({ libId: libId });
      studioState.pendingImport = (ir && ir.ok && ir.data && ir.data.total) || 0;
    } catch (_) { studioState.pendingImport = 0; }
  } catch (err) {
    reportDiag('studio', (err && err.message) || String(err));
    toast('读取设定卡失败：' + ((err && err.message) || '未知原因'), true);
  } finally {
    studioState.loading = false;
  }
  renderStudio();
}

/** 记一次布局（切页 / 换视图模式）—— 失败不打断，只 diag */
function saveStudioLayout(patch) {
  const libId = activeLibId || '';
  if (!libId) return;
  const next = Object.assign({}, studioState.layout, patch || {});
  studioState.layout = next;
  try {
    window.api.cardsLayout({
      libId: libId,
      pages: next.pages || '',
      activePage: next.activePage || 'character',
      viewMode: next.viewMode || 'grid',
    }).catch(() => { });
  } catch (_) { }
}

// ---------- 渲染 ----------
function studioEl(tag, cls, text) {
  const d = document.createElement(tag);
  if (cls) d.className = cls;
  if (text != null) d.textContent = text;
  return d;
}

/** 顶部固定分页条（唯一真源 = STUDIO_PAGES） */
function renderStudioTabs() {
  if (!studioTabsEl) return;
  studioTabsEl.innerHTML = '';
  for (const p of STUDIO_PAGES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'studio-tab' + (studioState.page === p.key ? ' active' : '');
    b.dataset.page = p.key;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', studioState.page === p.key ? 'true' : 'false');
    b.title = p.hint;
    b.textContent = p.label;
    // 类型页在标签上挂数量（关系图 / 正文页没有「条数」概念，不挂）
    if (p.type) {
      const n = studioState.allCards.filter((c) => c.typeKey === p.type).length;
      if (n) {
        const badge = studioEl('span', 'studio-tab-n', String(n));
        b.appendChild(badge);
      }
    }
    b.addEventListener('click', () => {
      if (studioState.page === p.key) return;
      studioState.page = p.key;
      studioState.keyword = '';
      saveStudioLayout({ activePage: p.key });
      loadStudio({});
    });
    studioTabsEl.appendChild(b);
  }
}

/** 工具条：搜索 / 新建 / 视图模式 /（关系图页：加关系）*/
function renderStudioToolbar() {
  if (!studioToolbarEl) return;
  studioToolbarEl.innerHTML = '';
  const pd = studioPageDef(studioState.page);
  // ① 搜索（只在类型页有意义）
  if (pd.type) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'studio-search';
    inp.id = 'studio-search';
    inp.placeholder = '在「' + pd.label + '」里搜…';
    inp.value = studioState.keyword || '';
    let timer = null;
    inp.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        studioState.keyword = inp.value.trim();
        loadStudio({});
      }, 200);
    });
    studioToolbarEl.appendChild(inp);
  }
  const sp = studioEl('span', 'studio-toolbar-sp');
  studioToolbarEl.appendChild(sp);
  // ② 视图模式（网格 / 列表）
  if (pd.type) {
    for (const m of [{ k: 'grid', t: '卡片' }, { k: 'list', t: '列表' }]) {
      const b = studioEl('button', 'studio-mode' + (studioState.layout.viewMode === m.k ? ' on' : ''), m.t);
      b.type = 'button';
      b.dataset.mode = m.k;
      b.title = m.k === 'grid' ? '按卡片网格看' : '按紧凑列表看';
      b.addEventListener('click', () => {
        studioState.layout.viewMode = m.k;
        saveStudioLayout({ viewMode: m.k });
        renderStudio();
      });
      studioToolbarEl.appendChild(b);
    }
    // ③ 新建
    const add = studioEl('button', 'studio-add', '＋ 新建' + pd.label);
    add.type = 'button';
    add.id = 'studio-add';
    add.title = '新建一张「' + pd.label + '」设定卡';
    add.addEventListener('click', () => openStudioCardEditor(null, pd.type));
    studioToolbarEl.appendChild(add);
  } else if (pd.key === 'rel') {
    const add = studioEl('button', 'studio-add', '＋ 加一条关系');
    add.type = 'button';
    add.id = 'studio-rel-add';
    add.title = '选两张卡，连一条关系（师徒 / 宿敌 / 隶属…）';
    add.addEventListener('click', () => openStudioRelEditor());
    studioToolbarEl.appendChild(add);
  } else if (pd.key === 'writing') {
    const go = studioEl('button', 'studio-add', '去写作台');
    go.type = 'button';
    go.id = 'studio-goto-writing';
    go.title = '写作台按「本章提到谁」列设定，边写边查';
    go.addEventListener('click', () => setView('writing'));
    studioToolbarEl.appendChild(go);
  }
}

/** 导入提示条（只在「发现未入库的 md 卡」时出现；用户不点就永远不动数据）*/
function renderStudioImportBar() {
  if (!studioBodyEl || !studioState.pendingImport) return;
  const bar = studioEl('div', 'studio-import-bar');
  bar.id = 'studio-import-bar';
  const txt = studioEl('span', 'sib-text',
    '发现 ' + studioState.pendingImport + ' 张设定卡还在 Markdown 里、尚未进工作台');
  bar.appendChild(txt);
  const yes = studioEl('button', 'sib-go', '导入到工作台');
  yes.type = 'button';
  yes.title = '把已有的 md 设定卡读进工作台（md 文件不会被改动）';
  yes.addEventListener('click', () => {
    pendingTick(yes, () => doStudioImport(), { doneMs: 900, errText: '导入失败' });
  });
  bar.appendChild(yes);
  const no = studioEl('button', 'sib-no', '先不用');
  no.type = 'button';
  no.title = '这次不导入（md 卡保持原样，随时可以回来导入）';
  no.addEventListener('click', () => { studioState.pendingImport = 0; renderStudio(); });
  bar.appendChild(no);
  studioBodyEl.appendChild(bar);
}

/** 真正导入：逐张走 cards:save(source='import') —— 只写表，不碰 md */
async function doStudioImport() {
  const libId = activeLibId || '';
  if (!libId) throw new Error('没有选中的库');
  const ir = await window.api.cardsImportScan({ libId: libId });
  const groups = (ir && ir.ok && ir.data && Array.isArray(ir.data.groups)) ? ir.data.groups : [];
  if (!groups.length) { studioState.pendingImport = 0; renderStudio(); return 0; }
  let okN = 0, dupN = 0, failN = 0;
  for (const g of groups) {
    try {
      const r = await window.api.cardsSave({
        libId: libId, rel: g.rel, typeKey: g.typeKey, name: g.name,
        aliases: g.aliases, oneLine: g.oneLine, body: g.body, source: 'import',
      });
      if (r && r.ok) okN++;
      else if (/重复/.test(String((r && r.message) || ''))) dupN++;
      else failN++;
    } catch (_) { failN++; }
  }
  studioState.pendingImport = 0;
  await loadStudio({});
  toast('已导入 ' + okN + ' 张设定卡'
    + (dupN ? '（' + dupN + ' 张重名已跳过）' : '')
    + (failN ? '（' + failN + ' 张失败）' : ''));
  return okN;
}

/** 一张卡的卡片 / 行 */
function renderStudioCard(c, mode) {
  const it = studioEl(mode === 'grid' ? 'div' : 'div', 'studio-card' + (mode === 'grid' ? ' grid' : ' row'));
  it.dataset.id = String(c.id);
  it.setAttribute('role', 'button');
  it.tabIndex = 0;
  const head = studioEl('div', 'sc-head');
  const nm = studioEl('div', 'sc-name', c.name);
  head.appendChild(nm);
  const tag = studioEl('span', 'sc-type', studioTypeLabel(c.typeKey));
  head.appendChild(tag);
  it.appendChild(head);
  if (c.oneLine) it.appendChild(studioEl('div', 'sc-line', c.oneLine));
  if (c.aliases && c.aliases.length) {
    it.appendChild(studioEl('div', 'sc-alias', '别名：' + c.aliases.join(' / ')));
  }
  // 关系数（get 里带；列表里没有就跳过 —— 列表不做 N+1 查询）
  if (c.relCount != null) it.appendChild(studioEl('div', 'sc-rel', c.relCount + ' 条关系'));
  const open = () => openStudioCardEditor(c.id, c.typeKey);
  it.addEventListener('click', open);
  it.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
  return it;
}

/** 卡片 / 空态 / 关系图 / 正文页 —— 主体渲染 */
function renderStudioBody() {
  if (!studioBodyEl) return;
  studioBodyEl.innerHTML = '';
  renderStudioImportBar();
  const pd = studioPageDef(studioState.page);

  if (pd.key === 'rel') { renderStudioRelations(); return; }
  if (pd.key === 'writing') { renderStudioWritingPage(); return; }

  if (!activeLibId) {
    studioBodyEl.appendChild(studioEl('div', 'studio-empty', '先在左侧选一个文档库，再进创作工作台。'));
    return;
  }
  if (!studioState.cards.length) {
    const box = studioEl('div', 'studio-empty');
    box.appendChild(studioEl('div', 'se-t', studioState.keyword
      ? '「' + studioState.keyword + '」在「' + pd.label + '」里没有匹配'
      : '还没有「' + pd.label + '」设定卡'));
    box.appendChild(studioEl('div', 'se-d', pd.hint));
    if (!studioState.keyword) {
      const b = studioEl('button', 'studio-add', '＋ 新建第一张' + pd.label);
      b.type = 'button';
      b.addEventListener('click', () => openStudioCardEditor(null, pd.type));
      box.appendChild(b);
    }
    studioBodyEl.appendChild(box);
    return;
  }
  const mode = studioState.layout.viewMode === 'grid' ? 'grid' : 'list';
  const wrap = studioEl('div', 'studio-cards ' + mode);
  for (const c of studioState.cards) wrap.appendChild(renderStudioCard(c, mode));
  studioBodyEl.appendChild(wrap);
}

/** 关系图页：列出所有边（点一条能删）+ 一句「怎么连」 */
function renderStudioRelations() {
  if (!studioBodyEl) return;
  const libId = activeLibId || '';
  if (!libId) { studioBodyEl.appendChild(studioEl('div', 'studio-empty', '先在左侧选一个文档库。')); return; }
  const byId = {};
  for (const c of studioState.allCards) byId[c.id] = c;
  // 边没有 list 通道（关系只挂在单卡 get 上）→ 这里用 allCards 逐张 get 会 N+1。
  //   ★ 取巧但正确的做法：只拉「有卡的那些卡」的关系，用一次 get 汇总成本高 →
  //     本页对 20 张以内的库直接逐张 get（小库是绝大多数情况）；超过 20 张给一句提示，
  //     引导用户从卡片详情里看关系（详情页永远准确）。
  const wrap = studioEl('div', 'studio-rel-list');
  if (studioState.allCards.length > 20) {
    wrap.appendChild(studioEl('div', 'studio-empty',
      '这个库有 ' + studioState.allCards.length + ' 张卡，关系太多不适合在这里平铺。'
      + '打开某张卡的详情，就能看到它连出去 / 连进来的每一条关系。'));
  }
  const tip = studioEl('div', 'studio-rel-tip',
    '一条关系 = 从一张卡连到另一张卡。「师徒」这类单向的连一次就够；'
    + '「互怼」这类对称的，把方向勾成双向即可。');
  wrap.appendChild(tip);
  if (!studioState.allCards.length) {
    wrap.appendChild(studioEl('div', 'studio-empty', '还没有任何设定卡 —— 先去「人物」「地点」等分页建几张，再来连关系。'));
    studioBodyEl.appendChild(wrap);
    return;
  }
  studioBodyEl.appendChild(wrap);
  // 逐张 get 汇总（≤20 张时才做）
  if (studioState.allCards.length > 20) return;
  (async () => {
    const seen = {};
    for (const c of studioState.allCards) {
      let rs = [];
      try {
        const r = await window.api.cardsGet({ libId: libId, id: c.id });
        rs = (r && r.ok && r.data && Array.isArray(r.data.relations)) ? r.data.relations : [];
      } catch (_) { rs = []; }
      for (const rel of rs) {
        if (seen[rel.id]) continue;
        seen[rel.id] = true;
        wrap.appendChild(renderStudioRelRow(rel, byId));
      }
    }
    if (!Object.keys(seen).length) {
      wrap.appendChild(studioEl('div', 'studio-empty', '还没有连过关系。点右上「＋ 加一条关系」开始。'));
    }
  })();
}
function renderStudioRelRow(rel, byId) {
  const row = studioEl('div', 'studio-rel-row');
  row.dataset.id = String(rel.id);
  const a = byId[rel.fromId], b = byId[rel.toId];
  const from = studioEl('span', 'srr-name', (a && a.name) || rel.fromName || '?');
  const arrow = studioEl('span', 'srr-arrow', rel.directed ? ' → ' : ' ↔ ');
  const to = studioEl('span', 'srr-name', (b && b.name) || rel.toName || '?');
  const lab = studioEl('span', 'srr-label', rel.label || '（未命名关系）');
  row.appendChild(from); row.appendChild(lab); row.appendChild(arrow); row.appendChild(to);
  const del = studioEl('button', 'srr-del', '删除');
  del.type = 'button';
  del.title = '删掉这条关系（两张卡本身都还在）';
  del.addEventListener('click', async () => {
    const ok = await askConfirm('删除这条关系？',
      '「' + ((a && a.name) || '?') + ' ' + (rel.label || '') + ' ' + ((b && b.name) || '?') + '」这条关系会被删掉。两张卡本身不受影响。',
      '删除');
    if (!ok) return;
    try {
      const r = await window.api.cardsRelRemove({ libId: activeLibId, id: rel.id });
      if (r && r.ok) { row.remove(); toast('已删除关系'); }
      else toast('删除失败：' + ((r && r.message) || '未知原因'), true);
    } catch (err) { toast('删除失败：' + ((err && err.message) || '未知原因'), true); }
  });
  row.appendChild(del);
  return row;
}

/** 正文创作页：本库章节一览（点一片进编辑器）+ 一句引导 */
function renderStudioWritingPage() {
  const wrap = studioEl('div', 'studio-writing-page');
  wrap.appendChild(studioEl('div', 'swp-tip',
    '设定是「有哪些人、哪些地方」，正文是「他们发生了什么」。这一页列本库的章节，点一片就开始写；'
    + '写作台的侧栏会跟着正文，实时告诉你这一章提到了谁。'));
  const chapters = (typeof flatFiles !== 'undefined' ? flatFiles : [])
    .filter((f) => /\.md$/i.test(String(f.rel || '')) && !/^设定\//.test(String(f.rel || '')));
  if (!chapters.length) {
    wrap.appendChild(studioEl('div', 'studio-empty', '本库还没有正文文件。'));
    const b = studioEl('button', 'studio-add', '＋ 新建一章');
    b.type = 'button';
    b.addEventListener('click', () => { const x = el('btn-new-file'); if (x) x.click(); });
    wrap.appendChild(b);
    studioBodyEl.appendChild(wrap);
    return;
  }
  const list = studioEl('div', 'swp-list');
  for (const f of chapters.slice(0, 200)) {
    const row = studioEl('div', 'swp-row' + (f.rel === currentRel ? ' active' : ''));
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.appendChild(studioEl('span', 'swp-name', f.title || f.rel));
    row.appendChild(studioEl('span', 'swp-rel', f.rel));
    const go = () => openFile(f.rel);
    row.addEventListener('click', go);
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    list.appendChild(row);
  }
  wrap.appendChild(list);
  studioBodyEl.appendChild(wrap);
}

/** 主渲染（唯一入口，所有改动都回到这里） */
function renderStudio() {
  if (!studioPaneEl) return;
  renderStudioTabs();
  renderStudioToolbar();
  renderStudioBody();
}

// ---------- 卡片编辑器（页面交互，不是弹层） ----------
// ★ 用户明确要「使用页面交互」。所以新建 / 编辑卡都不弹窗，而是在工作台里**就地展开一个编辑区**，
//   顶部保留分页条（用户随时能切走），编辑区带「保存 / 取消 / 删除」。
//   这比弹层的好处：不会挡住在另一分页上要找的东西，也不会因为误点遮罩丢掉已填内容。
let studioEditState = null; // { id, typeKey, fields, body, rel } | null

function openStudioCardEditor(id, typeKey) {
  if (!studioBodyEl) return;
  studioEditState = { id: id || 0, typeKey: cardTypeDef(typeKey).key };
  if (id) {
    window.api.cardsGet({ libId: activeLibId, id: id }).then((r) => {
      if (!r || !r.ok || !r.data || !r.data.card) { toast('卡片不存在', true); return; }
      const c = r.data.card;
      studioEditState = { id: c.id, typeKey: c.typeKey, card: c, relations: r.data.relations || [] };
      renderStudioEditor();
    }).catch(() => { toast('读取卡片失败', true); });
  } else {
    renderStudioEditor();
  }
}

function renderStudioEditor() {
  if (!studioBodyEl || !studioEditState) return;
  studioBodyEl.innerHTML = '';
  const st = studioEditState;
  const isNew = !st.id;
  const c = st.card || { typeKey: st.typeKey, name: '', aliases: [], oneLine: '', fields: {}, body: '' };
  const edit = studioEl('div', 'studio-editor');
  edit.id = 'studio-editor';

  const bar = studioEl('div', 'se-bar');
  bar.appendChild(studioEl('span', 'se-title', (isNew ? '新建' : '编辑') + '「' + studioTypeLabel(c.typeKey) + '」'));
  const acts = studioEl('span', 'se-acts');
  const btnSave = studioEl('button', 'se-save', '保存');
  btnSave.type = 'button'; btnSave.id = 'studio-save';
  const btnCancel = studioEl('button', 'se-cancel', '取消');
  btnCancel.type = 'button';
  acts.appendChild(btnCancel);
  acts.appendChild(btnSave);
  if (!isNew) {
    const btnDel = studioEl('button', 'se-del', '删除这张卡');
    btnDel.type = 'button';
    btnDel.title = '只删工作台里的这张卡，磁盘上的 md 文件不会被删';
    btnDel.addEventListener('click', async () => {
      const yes = await askConfirm('从工作台删除「' + (c.name || '') + '」？',
        '只会删掉工作台里的这张卡和它的关系。磁盘上的 Markdown 文件不会被删除。', '删除');
      if (!yes) return;
      try {
        const r = await window.api.cardsRemove({ libId: activeLibId, id: c.id });
        if (r && r.ok) { toast('已从工作台删除（md 文件保留）'); studioEditState = null; await loadStudio({}); }
        else toast('删除失败：' + ((r && r.message) || '未知原因'), true);
      } catch (err) { toast('删除失败：' + ((err && err.message) || '未知原因'), true); }
    });
    acts.appendChild(btnDel);
  }
  bar.appendChild(acts);
  edit.appendChild(bar);

  // 表单字段
  const form = studioEl('div', 'se-form');
  const mkField = (label, node, hint) => {
    const f = studioEl('div', 'se-field');
    f.appendChild(studioEl('label', 'se-label', label));
    f.appendChild(node);
    if (hint) f.appendChild(studioEl('div', 'se-hint', hint));
    form.appendChild(f);
    return node;
  };
  const inpName = document.createElement('input');
  inpName.type = 'text'; inpName.id = 'studio-f-name'; inpName.className = 'se-input';
  inpName.value = c.name || '';
  mkField('卡名', inpName, '同一个库里卡名不能重复（关系图靠名字对上）');

  const inpAlias = document.createElement('input');
  inpAlias.type = 'text'; inpAlias.id = 'studio-f-alias'; inpAlias.className = 'se-input';
  inpAlias.value = (c.aliases || []).join('、');
  mkField('别名', inpAlias, '正文里换个叫法也能认出是这张卡，用顿号隔开');

  const inpLine = document.createElement('input');
  inpLine.type = 'text'; inpLine.id = 'studio-f-line'; inpLine.className = 'se-input';
  inpLine.value = c.oneLine || '';
  mkField('一句话', inpLine, '列表和关系图上显示的短介绍');

  const taBody = document.createElement('textarea');
  taBody.id = 'studio-f-body'; taBody.className = 'se-textarea';
  taBody.rows = 10;
  taBody.value = c.body || '';
  taBody.placeholder = '详细设定：外貌 / 性格 / 经历 / 说话方式…';
  mkField('详细设定', taBody, '支持 Markdown；这段内容会作为卡片的正文');

  // 关系区（只在编辑已有卡时出现）
  if (!isNew && Array.isArray(st.relations) && st.relations.length) {
    const relBox = studioEl('div', 'se-rels');
    relBox.appendChild(studioEl('div', 'se-label', '关系（' + st.relations.length + ' 条）'));
    for (const r of st.relations) {
      const row = studioEl('div', 'se-rel-row');
      const other = r.dir === 'out' ? r.toName : r.fromName;
      const arrow = r.directed ? (r.dir === 'out' ? ' → ' : ' ← ') : ' ↔ ';
      row.appendChild(studioEl('span', 'serr-label', r.label || '（未命名）'));
      row.appendChild(studioEl('span', 'serr-arrow', arrow));
      row.appendChild(studioEl('span', 'serr-other', other || '?'));
      relBox.appendChild(row);
    }
    form.appendChild(relBox);
  }
  edit.appendChild(form);
  studioBodyEl.appendChild(edit);

  // 保存
  btnSave.addEventListener('click', () => {
    pendingTick(btnSave, async () => {
      const name = String(inpName.value || '').trim();
      if (!name) { toast('卡名不能为空', true); throw new Error('卡名不能为空'); }
      const payload = {
        libId: activeLibId,
        id: st.id || undefined,
        typeKey: c.typeKey,
        name: name,
        aliases: inpAlias.value,
        oneLine: inpLine.value,
        body: taBody.value,
        rel: (c && c.rel) || '',
        fields: (c && c.fields) || {},
      };
      const r = await window.api.cardsSave(payload);
      if (!r || !r.ok) throw new Error((r && r.message) || '保存失败');
      studioEditState = null;
      await loadStudio({});
      toast(st.id ? '已保存修改' : '已新建「' + name + '」');
      return r.data;
    }, { errText: '保存失败' });
  });
  btnCancel.addEventListener('click', () => { studioEditState = null; renderStudio(); });
  // 名字输入框里按 Enter 直接保存（表单最短路径）
  inpName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); btnSave.click(); } });
  setTimeout(() => { try { inpName.focus(); inpName.select(); } catch (_) { } }, 0);
}

// ---------- 关系编辑器（同样是页面交互） ----------
function openStudioRelEditor() {
  if (!studioBodyEl) return;
  if (studioState.allCards.length < 2) {
    toast('至少要两张卡才能连关系（先去人物 / 地点建两张）', true);
    return;
  }
  studioBodyEl.innerHTML = '';
  const box = studioEl('div', 'studio-editor');
  // ★ id 与建卡编辑器对齐（两边都叫 studio-editor）：此前只有 .class 没有 id，
  //   于是「编辑区开了没有」这件事在关系页上**无法被判**——先被自己的探针当成 bug 抓到。
  box.id = 'studio-editor';
  const bar = studioEl('div', 'se-bar');
  bar.appendChild(studioEl('span', 'se-title', '加一条关系'));
  const acts = studioEl('span', 'se-acts');
  const btnCancel = studioEl('button', 'se-cancel', '取消');
  const btnSave = studioEl('button', 'se-save', '保存');
  btnSave.type = 'button';
  btnSave.id = 'studio-save'; // ★ 与建卡编辑器同名（关系页保存按钮此前只有 class 没有 id，点不到）
  acts.appendChild(btnCancel); acts.appendChild(btnSave);
  bar.appendChild(acts);
  box.appendChild(bar);
  const form = studioEl('div', 'se-form');
  const mkSel = (label, id) => {
    const s = document.createElement('select');
    s.id = id; s.className = 'se-input';
    for (const c of studioState.allCards) {
      const o = document.createElement('option');
      o.value = String(c.id);
      o.textContent = c.name + '（' + studioTypeLabel(c.typeKey) + '）';
      s.appendChild(o);
    }
    const f = studioEl('div', 'se-field');
    f.appendChild(studioEl('label', 'se-label', label));
    f.appendChild(s);
    form.appendChild(f);
    return s;
  };
  const selFrom = mkSel('从哪张卡', 'studio-rel-from');
  const selTo = mkSel('连到哪张卡', 'studio-rel-to');
  if (studioState.allCards.length > 1) selTo.value = String(studioState.allCards[1].id);
  const inpLabel = document.createElement('input');
  inpLabel.type = 'text'; inpLabel.id = 'studio-rel-label'; inpLabel.className = 'se-input';
  inpLabel.placeholder = '师徒 / 宿敌 / 父子 / 隶属…';
  {
    const f = studioEl('div', 'se-field');
    f.appendChild(studioEl('label', 'se-label', '关系是什么'));
    f.appendChild(inpLabel);
    form.appendChild(f);
  }
  const chkDir = document.createElement('input');
  chkDir.type = 'checkbox'; chkDir.id = 'studio-rel-directed'; chkDir.checked = true;
  {
    const f = studioEl('div', 'se-field se-field-inline');
    const lb = document.createElement('label');
    lb.className = 'se-check';
    lb.appendChild(chkDir);
    lb.appendChild(document.createTextNode(' 单向（A → B）——不勾表示双向'));
    f.appendChild(lb);
    form.appendChild(f);
  }
  box.appendChild(form);
  studioBodyEl.appendChild(box);
  btnCancel.addEventListener('click', () => { renderStudio(); });
  btnSave.addEventListener('click', () => {
    pendingTick(btnSave, async () => {
      const fromId = Number(selFrom.value), toId = Number(selTo.value);
      if (!fromId || !toId) throw new Error('请选择两张卡');
      if (fromId === toId) throw new Error('不能把一张卡连到它自己');
      const r = await window.api.cardsRelAdd({
        libId: activeLibId, fromId: fromId, toId: toId,
        label: inpLabel.value.trim(), directed: chkDir.checked ? 1 : 0,
      });
      if (!r || !r.ok) throw new Error((r && r.message) || '保存失败');
      await loadStudio({});
      toast(r.data && r.data.existed ? '这条关系已经有了' : '已加上关系');
      return r.data;
    }, { errText: '加关系失败' });
  });
  try { inpLabel.focus(); } catch (_) { }
}

/* V3_STUDIO_END */
/* V3_SUBMISSION_BEGIN */
// ===== v3.0 批 6c（REQ-2216 / 2217 / 2218 / 2219；基线 §5.7）：投稿目标 —— 纯函数区 =====
// ★★★ 本节真正的价值点：格式规则是**卡片里的数据**，不是代码里的分支。
//   七类（首行缩进 / 引号 / 省略号 / 章节标题 / 文件格式 / 文件命名 / 字数口径）全部由
//   SUB_RULE_KEYS 这张**数据表**驱动；加一类平台要求 = 改卡片，不改代码。
//   要是一条 `if (kind === 'journal')` 落进来，明天加第六种 kind 就得改代码 —— 设计就废了。
//   门禁 D5 反向钉：实现面里出现任何 `kind === 'journal'` / switch(kind) / case 平台分类 即红。
//
// ★ 平台名一律**不**出现在 .js 里（门禁 D3 从内嵌卡派生清单再全仓扫）。本区只认「字段名」，
//   不认哪家平台 —— 「首行缩进」是通用词，「某某文学」不是。
//
// ★ 四步闭环 ②③④ 全是「提示 + 生成」：本区返回的都是**新对象**，绝不回写作品正文。
const SUB_RESOURCE_KIND = 'submission';
const SUB_STATUS_OK = '在用';
// ★ CHG-17（团队裁决 ②③）：投稿出包**只出这两种**。卡里写了别的（pdf 等）→ 明确拒绝，不静默降级；
//   通道侧也硬拒（双保险）—— 渲染层置灰是体验，通道拒绝是底线。
const SUB_PACKET_FORMATS = ['txt', 'docx'];
const SUB_SECTIONS = ['投稿细则', '导出规则', '投稿信模板'];
const SUB_CARD_KINDS = [
  { key: 'journal', label: '期刊' },
  { key: 'platform', label: '平台' },
  { key: 'wechat', label: '公众号' },
  { key: 'site', label: '站点' },
  { key: 'contest', label: '征文比赛' },
];
// field = 卡片里写的那个字段名（人话）；key = 程序里的稳定键；kind = 值怎么解释
const SUB_RULE_KEYS = [
  { key: 'indent', field: '首行缩进', label: '首行缩进', kind: 'indent' },
  { key: 'quote', field: '引号', label: '引号', kind: 'text' },
  { key: 'ellipsis', field: '省略号', label: '省略号', kind: 'text' },
  { key: 'chapter', field: '章节标题', label: '章节标题格式', kind: 'template' },
  { key: 'format', field: '文件格式', label: '文件格式', kind: 'text' },
  { key: 'fileName', field: '文件命名', label: '文件命名', kind: 'template' },
  { key: 'words', field: '字数', label: '字数口径', kind: 'text' },
];

/** 「a、b, c」→ 数组（与卡片内核 splitCardList 同口径，但本区自持一份以避免跨区依赖） */
function splitSubList(v) {
  const s = String(v == null ? '' : v).replace(/^\[/, '').replace(/\]$/, '');
  return s.split(/[、,，;；\/]+/).map((x) => x.trim()).filter(Boolean);
}

/** body → { '投稿细则': '…', '导出规则': '…', '投稿信模板': '…' } */
function submissionSectionsOf(body) {
  const lines = String(body == null ? '' : body).replace(/\r\n/g, '\n').split('\n');
  const buf = {};
  let cur = '';
  for (const ln of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(ln);
    if (m) { cur = m[1]; if (!buf[cur]) buf[cur] = []; continue; }
    if (cur) buf[cur].push(ln);
  }
  const out = {};
  for (const k of Object.keys(buf)) out[k] = buf[k].join('\n');
  return out;
}

/**
 * ② 规则解析：`- 字段：值` 逐行读。七类之外的一律进 unsupported（**不静默丢弃**）。
 * ★ 宽容的边界：认不出的**不猜**，原样端给用户，清单里标「本产品暂不支持」——
 *   猜错比不做更糟（用户会以为产品已经按那家的要求排好了）。
 */
function submissionRulesOf(sectionText) {
  const lines = String(sectionText == null ? '' : sectionText).replace(/\r\n/g, '\n').split('\n');
  const rules = [];
  const unsupported = [];
  for (const line of lines) {
    const m = /^\s*[-*+]\s+([^：:]{1,24})[：:]\s*(.+)$/.exec(line);
    if (!m) continue;
    const field = m[1].trim();
    const value = m[2].trim();
    if (!field || !value) continue;
    let hit = null;
    for (const def of SUB_RULE_KEYS) {
      if (def.field === field) { hit = def; break; }
    }
    if (hit) rules.push({ key: hit.key, field: field, label: hit.label, kind: hit.kind, value: value });
    else unsupported.push({ field: field, value: value });
  }
  return { rules: rules, unsupported: unsupported };
}

/** 一张投稿卡原文 → 卡对象（frontmatter 卡头 + 三段正文 + 规则表） */
function submissionCardOf(raw) {
  const text = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
  const head = {};
  let body = text;
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (m) {
    for (const line of m[1].split('\n')) {
      const c = line.indexOf(':');
      if (c < 0) continue;
      const k = line.slice(0, c).trim();
      if (!k) continue;
      head[k] = line.slice(c + 1).trim();
    }
    body = m[2];
  }
  const sections = submissionSectionsOf(body);
  const rr = submissionRulesOf(sections[SUB_SECTIONS[1]] || '');
  return {
    name: head.name || '',
    type: head.type || '',
    kind: head.kind || '',
    genres: splitSubList(head.genres),
    wordMin: parseInt(head.wordMin, 10) || 0,
    wordMax: parseInt(head.wordMax, 10) || 0,
    deadline: head.deadline || '',
    status: head.status || '',
    source: head.source || '',
    updated: head.updated || '',
    sections: sections,
    body: body,
    rules: rr.rules,
    unsupported: rr.unsupported,
  };
}

/** 取一条规则（找不到返回 null —— 调用方各自决定兜底，不在这里替用户做主） */
function ruleOf(rules, key) {
  const list = Array.isArray(rules) ? rules : [];
  for (const r of list) if (r && r.key === key) return r;
  return null;
}

/** 字数口径：卡片写了「不含标点」才排除标点与空白；没写就按全字符（不替用户改口径） */
function wordRuleOf(rules) {
  const r = ruleOf(rules, 'words');
  if (!r) return null;
  return { excludePunct: /不含标点|不计标点|不含符号|不计符号/.test(String(r.value || '')), raw: r.value };
}

/** ① 匹配：genres 交集 + status 过滤（status 不是「在用」的一律不出） */
function submissionMatch(cards, genre) {
  const list = Array.isArray(cards) ? cards : [];
  const g = String(genre == null ? '' : genre).trim();
  return list.filter((c) => {
    if (!c) return false;
    if (String(c.status || '').trim() !== SUB_STATUS_OK) return false;
    if (!g) return true;
    const gs = Array.isArray(c.genres) ? c.genres : [];
    return gs.some((x) => String(x).indexOf(g) >= 0 || g.indexOf(String(x)) >= 0);
  });
}

/** ② 校验：字数 vs wordMin / wordMax（只回报，不改正文） */
function submissionCheck(text, card) {
  const c = card || {};
  const raw = String(text == null ? '' : text);
  const wr = wordRuleOf(c.rules);
  const chars = Array.from(raw);
  let words = chars.length;
  if (wr && wr.excludePunct) words = chars.filter((ch) => !/[\s\p{P}]/u.test(ch)).length;
  const min = Number(c.wordMin) || 0;
  const max = Number(c.wordMax) || 0;
  let verdict = 'unknown';
  if (min > 0 && words < min) verdict = 'short';
  else if (max > 0 && words > max) verdict = 'long';
  else if (min > 0 || max > 0) verdict = 'ok';
  return { words: words, min: min, max: max, verdict: verdict, caliber: wr ? wr.raw : '全字符' };
}

/** ③ 清单：规则逐条 + 未支持项显式标注 + （给了变量时）最终文件名 */
function submissionChecklist(card, ctx) {
  const c = card || {};
  const out = [];
  for (const def of SUB_RULE_KEYS) {
    const r = ruleOf(c.rules, def.key);
    out.push({
      key: def.key,
      label: def.label,
      value: r ? r.value : '',
      supported: true,
      note: r ? '' : '卡片没写这一条',
    });
  }
  for (const u of (Array.isArray(c.unsupported) ? c.unsupported : [])) {
    out.push({ key: '', label: u.field, value: u.value, supported: false, note: '本产品暂不支持，请按目标要求人工核对' });
  }
  // ★ 裁决 ②：把**最终文件名**摆进清单 —— 用户看见「走查库-001-楔子.txt」不会有疑问，
  //   看见「走查库-001-楔子-.txt」才会怀疑产品坏了。空占位符收边这件事必须可见。
  if (ctx && ctx.fileName) {
    out.push({ key: 'fileNameFinal', label: '最终文件名', value: ctx.fileName, supported: true, note: '空占位符已收边' });
  }
  return out;
}

/** 首行缩进：只在**副本**上施加（原文一字不动 —— 这是 ④ 出包不碰作品的第一道保证） */
function applyIndent(text, rule) {
  const src = String(text == null ? '' : text);
  if (!rule) return src;
  const m = /^\s*(\d+)/.exec(String(rule.value || ''));
  const n = m ? Math.max(0, parseInt(m[1], 10)) : 0;
  if (!n) return src;
  const pad = '　'.repeat(n);
  return src.split('\n').map((ln) => {
    if (!ln.trim()) return ln;
    if (/^\s*#{1,6}\s/.test(ln)) return ln;          // 标题不缩进
    return pad + ln;
  }).join('\n');
}

/** `{book}-{chapter}` 这类模板：未提供的占位符原样保留（不静默清空） */
function fillSubTemplate(tpl, vars) {
  return String(tpl == null ? '' : tpl).replace(/\{([A-Za-z0-9_\u4e00-\u9fa5]+)\}/g, (m0, k) =>
    (vars && Object.prototype.hasOwnProperty.call(vars, k) && vars[k] != null) ? String(vars[k]) : m0);
}

/**
 * 空占位符收边：`书-章-` → `书-章`。
 * ★ 这不是「加工用户规则」，是**空值的合理渲染** —— `{book}-{chapter}-{author}` 在 author
 *   为空时，合理结果是「书-章」，因为「连续分隔符折叠」是模板变量的通用语义。
 *   （基线未写，team-lead 批 6c 裁决 ② 定为 CHG-16，并要求清单里显示最终文件名让用户看得见。）
 */
function tidyFileName(s) {
  let out = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  out = out.replace(/([-－—_·])\1+/g, '$1');            // 同类分隔符折叠：`a--b` → `a-b`
  out = out.replace(/([-－—_·]) +/g, '$1').replace(/ +([-－—_·])/g, '$1');
  out = out.replace(/^[-－—_· ]+/, '').replace(/[-－—_· ]+$/, '');  // 首尾多余分隔符（空占位符留下的）
  return out;
}

/** 最终文件名（收边后 + 扩展名）。出包与清单共用这一处，避免两处各算一遍算出两个结果。 */
function submissionFileName(card, vars) {
  const c = card || {};
  const v = vars || {};
  const rules = Array.isArray(c.rules) ? c.rules : [];
  const fmt = ruleOf(rules, 'format');
  // ★ CHG-17（团队裁决 ①）：缺「文件格式」规则时默认 **txt**，不是 md ——
  //   md 是本产品库内的原生格式，没有任何投稿平台把它当稿件格式收；缺信息时给最保守的通用格式。
  const ext = String((fmt && fmt.value) || 'txt').replace(/^\./, '').toLowerCase();
  const nm = ruleOf(rules, 'fileName');
  const nameTpl = (nm && nm.value) || ((c.name || '投稿') + '-{chapter}');
  return tidyFileName(fillSubTemplate(nameTpl, v)) + '.' + ext;
}

/**
 * ④ 出包：按卡片规则生成**副本**（正文 / 文件名 / 投稿信）。
 * @returns {{fileName:string, text:string, letter:string, unsupportedFormat:string}}
 *   `unsupportedFormat` 非空 = 这张卡要求的格式本通道做不了（如 pdf），**调用方必须置灰出包按钮**。
 *   ★ 静默把它降级成 txt 是骗人：用户会拿到一个叫 .pdf 的纯文本，投出去对方打不开。
 *     pdf 走既有「导出为 PDF」（export:pdf / printToPDF，要离屏窗口），不在本通道能力内。
 */
function submissionPacket(text, card, vars) {
  const c = card || {};
  const v = vars || {};
  const rules = Array.isArray(c.rules) ? c.rules : [];
  const src = String(text == null ? '' : text);
  const out = applyIndent(src, ruleOf(rules, 'indent'));
  const fileName = submissionFileName(c, v);
  // 扩展名是「这张卡要求什么」的唯一出口（文件名已经过了收边，扩展名从它身上取，不另算一遍）
  const ext = ((/\.([A-Za-z0-9]+)$/.exec(fileName) || [])[1] || '').toLowerCase();
  const unsupportedFormat = SUB_PACKET_FORMATS.indexOf(ext) < 0 ? ext : '';
  const letterTpl = String((c.sections && c.sections[SUB_SECTIONS[2]]) || '').trim();
  const letter = fillSubTemplate(letterTpl, Object.assign({}, v, { words: submissionCheck(src, c).words }));
  return { fileName: fileName, text: out, letter: letter, unsupportedFormat: unsupportedFormat };
}
/* V3_SUBMISSION_END */
/* V3_SUBMISSION_CHECKS_BEGIN */
// ===== v3.0 批 7a（REQ-2302）：清单勾选持久化 —— 纯函数区，零新增通道 =====
// 存储形态（settings.submissionChecks，走既有 settings:get / settings:set）：
//   { "<libId>|<target>|<docRel>": { <ruleKey>: true, _at: <ts>, _doneAt?: <ts> } }
// ★★ 三维键：同一家刊投两篇稿，勾选不能互相串 —— 只拿 target 做键，换一篇稿就复用上一篇的清单。
// ★★ 出包成功**不清空**勾选，只写 _doneAt：用户下次接着核同一份清单，而不是从零再核一遍。
// ★★ 90 天惰性清理：只在**读取时**过滤，不主动写盘 —— 读一份设置不该顺手改用户的设置。
const SUB_CHECKS_TTL_MS = 90 * 24 * 3600 * 1000;

/** 三维键 `libId|target|docRel`（缺任一段也要能拼出稳定键，不许 undefined 进字符串） */
function submissionChecksKey(libId, target, docRel) {
  return [libId, target, docRel].map((x) => (x == null ? '' : String(x))).join('|');
}

/** 浅拷贝一层（每条记录的字段都是原始值，浅拷贝足够；保持纯函数不改入参） */
function submissionChecksClone(map) {
  const out = {};
  const src = (map && typeof map === 'object') ? map : {};
  for (const k of Object.keys(src)) out[k] = Object.assign({}, src[k]);
  return out;
}

/** 取某一条（找不到返回空对象 —— 调用方不用判 undefined） */
function submissionChecksOf(map, key) {
  const m = (map && typeof map === 'object') ? map : {};
  return Object.assign({}, m[key] || {});
}

/** 勾 / 取消一条规则；`_at` 每次刷新（90 天清理的判据是「最近一次动过」） */
function submissionChecksWith(map, key, ruleKey, on, ts) {
  const out = submissionChecksClone(map);
  const cur = Object.assign({}, out[key] || {});
  if (ruleKey) {
    if (on) cur[ruleKey] = true;
    else delete cur[ruleKey];
  }
  cur._at = ts;
  out[key] = cur;
  return out;
}

/** 重置清单 = 删掉这一条三维键（别的文档 / 别的目标一条都不动） */
function submissionChecksDrop(map, key) {
  const out = submissionChecksClone(map);
  delete out[key];
  return out;
}

/** 出包成功：只盖 `_doneAt` 时间戳，**保留全部规则勾选** */
function submissionChecksMarkDone(map, key, ts) {
  const out = submissionChecksClone(map);
  out[key] = Object.assign({}, out[key] || {}, { _doneAt: ts });
  return out;
}

/** 惰性清理：`_at` 超 90 天的条目读时丢弃（返回新对象，不写盘） */
function submissionChecksPrune(map, now) {
  const out = {};
  const t = Number(now) || Date.now();
  const src = (map && typeof map === 'object') ? map : {};
  for (const k of Object.keys(src)) {
    const e = src[k] || {};
    const at = Number(e._at) || 0;
    if (at && (t - at) > SUB_CHECKS_TTL_MS) continue;
    out[k] = Object.assign({}, e);
  }
  return out;
}

/** 「上次已出包（2026-10-16 12:30）」；没出过返回空串（UI 自己决定显示什么） */
function submissionChecksDoneLabel(ts) {
  const t = Number(ts) || 0;
  if (!t) return '';
  const d = new Date(t);
  const p2 = (n) => (n < 10 ? '0' + n : String(n));
  return '上次已出包（' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
    + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + '）';
}
/* V3_SUBMISSION_CHECKS_END */
/* V3_SUBMISSION_UI_BEGIN */
// ===== v3.0 批 6c（REQ-2216~2219）：投稿目标面板 =====
// 纪律：本区只读 + 呈现 + 生成副本。**不写作品正文**（门禁 D9 反向钉）——
//   ② 校验 / ③ 清单 / ④ 出包 全是「告诉你差在哪、给你一份能交的副本」，一个字都不回写文档。
// 面板复用 openModal 的 #modal-body 作宿主（不新建浮层族）；每次动作整块重建，状态只在 subState 里。
const SUB_UI_VERDICT = {
  short: '偏短', ok: '字数合格', long: '偏长', unknown: '卡片没设字数区间',
};
let subCards = [];
let subLoading = false;
let subHostEl = null;
// 变量（书名 / 章节 / 作者）也放这里：动作后整块重建 DOM，输入值不能丢
let subState = { genre: '', picked: '', packet: null, book: null, chapter: null, author: null };

/** 拉投稿目标三层（内嵌 / 用户级 / 库级）→ 渲染层解析成卡对象 */
async function loadSubmissions() {
  if (subLoading) return subCards;
  subLoading = true;
  let items = [];
  try {
    const r = await window.api.listTemplates(SUB_RESOURCE_KIND);
    if (Array.isArray(r)) items = r;
  } catch (_) { items = []; }
  subLoading = false;
  subCards = items.map((t) => {
    const c = submissionCardOf(t.raw || '');
    return Object.assign({}, c, {
      id: t.id,
      source: t.source || '',
      // 卡片自己没写 name 时用文件名兜底（不能显示成空白）
      name: c.name || t.name || t.id || '',
    });
  });
  return subCards;
}

function subKindLabel(key) {
  for (const k of SUB_CARD_KINDS) if (k.key === key) return k.label;
  return '未分类';
}

function subPickOf(id) {
  for (const c of subCards) if (c.id === id) return c;
  return null;
}

/** 重画整块面板（动作后调用，单一渲染入口） */
function renderSubmissionPanel() {
  if (!subHostEl) return;
  subHostEl.textContent = '';
  const mk = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  };

  // ---- 顶栏：题材 + 匹配 + 刷新 / 新建 / 打开目录 ----
  const bar = mk('div', 'sub-bar');
  const genre = document.createElement('input');
  genre.type = 'text';
  genre.id = 'sub-genre';
  genre.className = 'sub-input';
  genre.placeholder = '题材（如 散文 / 小说）';
  genre.value = subState.genre || '';
  genre.addEventListener('input', () => { subState.genre = genre.value; });
  bar.appendChild(genre);

  const btnMatch = mk('button', 'sub-act', '匹配');
  btnMatch.type = 'button';
  btnMatch.title = '按 genres 交集 + status 过滤：这个题材能投哪几家';
  btnMatch.addEventListener('click', () => { renderSubmissionPanel(); });
  bar.appendChild(btnMatch);

  const btnReload = mk('button', 'sub-act', '刷新');
  btnReload.type = 'button';
  btnReload.title = '重扫内嵌 / 用户级 / 库级三层（自己往目录里丢卡后点这里）';
  btnReload.addEventListener('click', async () => { await loadSubmissions(); renderSubmissionPanel(); });
  bar.appendChild(btnReload);

  const btnNew = mk('button', 'sub-act', '新建目标');
  btnNew.type = 'button';
  btnNew.title = '在用户级目录新建一张投稿目标卡（跨库共享）';
  btnNew.addEventListener('click', () => { createSubmissionCard(); });
  bar.appendChild(btnNew);

  const btnDir = mk('button', 'sub-act', '打开目录');
  btnDir.type = 'button';
  btnDir.title = '用你自己的编辑器批量改这些卡';
  btnDir.addEventListener('click', async () => {
    const r = await window.api.submissionOpenDir();
    if (!r || !r.ok) toast('打开目录失败：' + ((r && r.error) || '未知错误'), true);
  });
  bar.appendChild(btnDir);
  subHostEl.appendChild(bar);

  if (!subCards.length) {
    subHostEl.appendChild(mk('div', 'sub-empty',
      '还没有可用的投稿目标。点「新建目标」写一张，或把现成的 .md 丢进用户级目录（跨库共享）。'));
    return;
  }

  // ---- ① 匹配结果 ----
  const matched = submissionMatch(subCards, subState.genre);
  const listWrap = mk('div', 'sub-list');
  listWrap.appendChild(mk('div', 'sub-group',
    subState.genre ? ('「' + subState.genre + '」能投 ' + matched.length + ' 家') : ('全部 ' + subCards.length + ' 家')));
  const shown = subState.genre ? matched : subCards;
  if (!shown.length) {
    listWrap.appendChild(mk('div', 'sub-empty',
      '这个题材没有匹配的在用目标。要么题材填得不一样，要么这几家现在是「暂停」状态。'));
  }
  for (const c of shown) {
    const row = mk('div', 'sub-item' + (subState.picked === c.id ? ' on' : ''));
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.appendChild(mk('span', 'si-name', c.name));
    row.appendChild(mk('span', 'si-tag', subKindLabel(c.kind)));
    row.appendChild(mk('span', 'si-meta',
      (c.wordMin && c.wordMax ? (c.wordMin + '~' + c.wordMax + ' 字') : '未设字数') + ' · ' + (c.status || '未标状态')));
    const go = () => { subState.picked = c.id; subState.packet = null; renderSubmissionPanel(); };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    listWrap.appendChild(row);
  }
  subHostEl.appendChild(listWrap);

  // ---- ②③④ 详情 ----
  const card = subPickOf(subState.picked);
  if (!card) {
    subHostEl.appendChild(mk('div', 'sub-hint', '选一家 → 看字数校验、导出清单、出包预览。这三步都只提示，不改你的正文。'));
    return;
  }

  const box = mk('div', 'sub-detail');
  box.appendChild(mk('div', 'sub-group', card.name + ' · ' + subKindLabel(card.kind)));

  // 出包变量（书名 / 章节 / 作者）—— 默认值来自当前文档与当前库
  const vars = document.createElement('div');
  vars.className = 'sub-vars';
  const mkVar = (id, label, val) => {
    const w = document.createElement('label');
    w.className = 'sub-var';
    w.appendChild(document.createTextNode(label));
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.id = id;
    inp.className = 'sub-input';
    inp.value = val;
    w.appendChild(inp);
    vars.appendChild(w);
    return inp;
  };
  const docStem = String(currentRel || '').replace(/^.*\//, '').replace(/\.(md|markdown)$/i, '');
  const libObj = (libraries || []).filter((l) => l.id === activeLibId)[0];
  const inBook = mkVar('sub-var-book', '书名', subState.book != null ? subState.book : ((libObj && libObj.name) || ''));
  const inChap = mkVar('sub-var-chapter', '章节', subState.chapter != null ? subState.chapter : docStem);
  const inAuthor = mkVar('sub-var-author', '作者', subState.author != null ? subState.author : '');
  inBook.addEventListener('input', () => { subState.book = inBook.value; });
  inChap.addEventListener('input', () => { subState.chapter = inChap.value; });
  inAuthor.addEventListener('input', () => { subState.author = inAuthor.value; });
  box.appendChild(vars);
  const readVars = () => ({
    book: inBook.value.trim(),
    chapter: inChap.value.trim(),
    author: inAuthor.value.trim(),
    date: new Date().toISOString().slice(0, 10),
  });

  // ② 校验
  const docText = writingDocTextNow();
  const chk = submissionCheck(docText, card);
  const chkRow = mk('div', 'sub-check sub-v-' + chk.verdict);
  chkRow.appendChild(mk('span', 'sc-verdict', SUB_UI_VERDICT[chk.verdict] || chk.verdict));
  chkRow.appendChild(mk('span', 'sc-num',
    '本文 ' + chk.words + ' 字（口径：' + chk.caliber + '）· 目标 ' + (chk.min || '—') + '~' + (chk.max || '—') + ' 字'));
  box.appendChild(chkRow);

  // ③ 清单
  box.appendChild(mk('div', 'sub-group', '导出清单'));
  // ★ 裁决 ②：清单里摆**最终文件名**（空占位符收边后的结果）—— 用户看得见才不会怀疑产品坏了。
  //   两处口径同一函数：清单显示的文件名 === 出包产物的文件名（不各算一遍）。
  const fnName = submissionFileName(card, readVars());
  const cl = submissionChecklist(card, { fileName: fnName });
  // ---- T-24（REQ-2302）：勾选状态。键 = 库 × 目标 × 文档，各存一份 ----
  const checkKey = submissionChecksKey(activeLibId, card.name, String(currentRel || ''));
  const checkNow = () => submissionChecksPrune(settings.submissionChecks, Date.now()); // 惰性清理，不写盘
  const saveChecks = (next) => { persist({ submissionChecks: next }); };
  const checkCur = submissionChecksOf(checkNow(), checkKey);
  const clWrap = mk('div', 'sub-checklist');
  let fnValEl = null;
  // 出包状态行：上次已出包（时间）+ 已核对 N 条 + 重置清单
  const doneLine = mk('div', 'sub-done');
  const paintDone = (map) => {
    doneLine.textContent = '';
    const cur = submissionChecksOf(map, checkKey);
    doneLine.appendChild(mk('span', 'sd-label', submissionChecksDoneLabel(cur._doneAt) || '还没出过包'));
    const nOn = Object.keys(cur).filter((k) => k.charAt(0) !== '_' && cur[k] === true).length;
    doneLine.appendChild(mk('span', 'sd-num', nOn ? ('已核对 ' + nOn + ' 条') : ''));
    const btnReset = mk('button', 'sub-act small', '重置清单');
    btnReset.type = 'button';
    btnReset.title = '只清掉「这一篇稿 × 这一家目标」的勾选（别的文档 / 别的目标不受影响）';
    btnReset.addEventListener('click', () => {
      saveChecks(submissionChecksDrop(checkNow(), checkKey));
      renderSubmissionPanel();
    });
    doneLine.appendChild(btnReset);
  };
  for (const it of cl) {
    const line = mk('div', 'sub-cl' + (it.supported ? '' : ' warn'));
    line.dataset.k = it.key || '';
    // ★ 只给「有规则可核对」的行加勾选框：未支持项需要人工核对（打勾是假安心），
    //   最终文件名是展示行（没有可核对的规则）。
    if (it.supported && it.key && it.key !== 'fileNameFinal') {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'cl-check';
      cb.checked = checkCur[it.key] === true;
      cb.title = '勾上 = 这条已核对 / 已处理好（记在本机，按「文档 × 目标」各存一份）';
      if (cb.checked) line.classList.add('done');
      cb.addEventListener('change', () => {
        saveChecks(submissionChecksWith(checkNow(), checkKey, it.key, cb.checked, Date.now()));
        line.classList.toggle('done', cb.checked);
        paintDone(settings.submissionChecks);
      });
      line.appendChild(cb);
    }
    line.appendChild(mk('span', 'cl-label', it.label));
    const valEl = mk('span', 'cl-value', it.value || '—');
    line.appendChild(valEl);
    if (it.key === 'fileNameFinal') fnValEl = valEl;
    if (it.note) line.appendChild(mk('span', 'cl-note', it.note));
    clWrap.appendChild(line);
  }
  clWrap.appendChild(doneLine);
  paintDone(settings.submissionChecks);
  box.appendChild(clWrap);
  // 变量改了只更这一格（不整块重画 —— 重画会把焦点从输入框上踢下来）
  const refreshName = () => {
    if (!fnValEl) return;
    try { fnValEl.textContent = submissionFileName(card, readVars()); } catch (_) { }
  };
  for (const inp of [inBook, inChap, inAuthor]) inp.addEventListener('input', refreshName);

  // ④ 出包：渲染层算内容 → 主进程只落盘（<库>/投稿/<目标>/，不进文档列表）
  // ★ CHG-17：先问一句「这张卡要求的格式本通道做不做得了」—— 做不了就置灰，绝不静默降级。
  const liveBadFmt = submissionPacket(docText, card, readVars()).unsupportedFormat;
  const btnPack = mk('button', 'sub-act primary', '出包并保存到「投稿」目录');
  btnPack.type = 'button';
  btnPack.title = '生成副本并写进文档库的「投稿」目录（不进文档列表；你的正文一个字都不动）';
  if (liveBadFmt) {
    btnPack.disabled = true;
    btnPack.classList.add('off');
    btnPack.textContent = '出包不可用（卡要求 ' + liveBadFmt + '）';
    btnPack.title = '这张卡要求 ' + liveBadFmt + '，投稿出包只支持 txt / docx';
    // ★ 指一条**真能走的路**：pdf 走既有「导出为 PDF」（右键文档 → 导出为 PDF），不是我编的文案
    box.appendChild(mk('div', 'sub-warn',
      '这张卡要求 ' + liveBadFmt + '，而投稿出包只出 txt / docx —— '
      + (liveBadFmt === 'pdf'
        ? '需要 pdf 请先「导出为 PDF」（右键文档 → 导出为 PDF），再手动投稿。'
        : '请先自行转换成 txt / docx，再回来出包。')));
  }
  btnPack.addEventListener('click', async () => {
    if (liveBadFmt) return;   // 置灰之外再挡一道：禁用的按钮不该是唯一防线
    const v = readVars();
    const pkt = submissionPacket(docText, card, v);
    const format = /\.docx$/i.test(pkt.fileName) ? 'docx' : 'txt';
    let r = null;
    try {
      r = await window.api.novelSubmissionPacket({
        libId: activeLibId,
        target: card.name,
        fileName: pkt.fileName,
        format: format,
        text: pkt.text,
        letter: pkt.letter || '',
      });
    } catch (e) { r = { ok: false, message: String((e && e.message) || e) }; }
    if (!r || !r.ok) { toast('出包失败：' + ((r && (r.message || r.error)) || '未知错误'), true); return; }
    subState.packet = Object.assign({}, pkt, { saved: r.data });
    // ★ 出包成功**不清空**勾选，只盖 _doneAt（下次接着核同一份清单）
    saveChecks(submissionChecksMarkDone(checkNow(), checkKey, Date.now()));
    renderSubmissionPanel();
    toast('已出包：' + r.data.dir + '（' + r.data.files.length + ' 个文件）');
  });
  box.appendChild(btnPack);

  if (subState.packet) {
    const pk = subState.packet;
    box.appendChild(mk('div', 'sub-group', '出包预览'));
    box.appendChild(mk('div', 'sub-file', '文件名：' + pk.fileName));
    if (pk.saved && pk.saved.files && pk.saved.files.length) {
      // ★ 目录由主进程回传（pk.saved.dir），渲染层不自己拼 —— 两处各拼一次迟早漂
      const savedRel = pk.saved.dir + '/' + pk.saved.files[0].name;
      box.appendChild(mk('div', 'sub-saved',
        '已保存：' + savedRel + '　（' + pk.saved.files.map((f) => f.name).join(' / ') + '）'));
      const btnOpen = mk('button', 'sub-act', '打开产物目录');
      btnOpen.type = 'button';
      btnOpen.title = '在资源管理器 / Finder 里定位这份产物（复用既有「打开所在文件夹」通道）';
      btnOpen.addEventListener('click', () => { revealInFolder(savedRel); });
      box.appendChild(btnOpen);
    }
    const letter = document.createElement('pre');
    letter.className = 'sub-letter';
    letter.textContent = pk.letter || '（这张卡没写投稿信模板）';
    box.appendChild(letter);
    const btnCopy = mk('button', 'sub-act', '复制投稿信');
    btnCopy.type = 'button';
    btnCopy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pk.letter || '');
        toast('投稿信已复制');
      } catch (_) { toast('复制失败，请手动选中复制', true); }
    });
    box.appendChild(btnCopy);
    const btnText = mk('button', 'sub-act', '复制导出版正文');
    btnText.type = 'button';
    btnText.title = '带首行缩进的副本；你的原文档一个字都没动';
    btnText.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pk.text || '');
        toast('导出版正文已复制（原文未改动）');
      } catch (_) { toast('复制失败，请手动选中复制', true); }
    });
    box.appendChild(btnText);
  }
  box.appendChild(mk('div', 'sub-hint',
    '四步都在这里：匹配 → 字数校验 → 导出清单 → 出包。②③④ 只提示与生成副本，不会改动你的正文。'
    + '　勾选按「文档 × 目标」记在本机（90 天没动过的会自动清掉）。'
    + '　出包产物落在文档库的「投稿」目录里，不进文档列表。'
    + (card.unsupported.length ? '　灰色条目是本产品暂不支持的要求，需要你人工核对。' : '')));
  subHostEl.appendChild(box);
}

/** 新建一张投稿目标卡（用户级目录；同名不覆盖的兜底在主进程） */
async function createSubmissionCard() {
  const name = await askText('新建投稿目标', '', '卡名 = 平台 / 刊物名（保存为 <库外>/submissions/<卡名>.md，跨库共享）');
  if (!name) return;
  const body = [
    '---',
    'name: ' + String(name).trim(),
    'type: 投稿目标',
    'kind: journal',
    'genres: [散文]',
    'wordMin: 1000',
    'wordMax: 5000',
    'deadline: ',
    'status: 在用',
    'source: ',
    'updated: ' + new Date().toISOString().slice(0, 10),
    '---',
    '## 投稿细则',
    '',
    '- 稿酬：',
    '- 联系方式：',
    '',
    '## 导出规则',
    '',
    '- 首行缩进：2全角',
    '- 引号：「」',
    '- 省略号：……',
    '- 章节标题：第{n}章 {title}',
    '- 文件格式：txt',
    '- 文件命名：{book}-{chapter}-{author}',
    '- 字数：不含标点',
    '',
    '## 投稿信模板',
    '',
    '编辑老师您好：',
    '',
    '我是{author}，随信附上《{book}》中的《{chapter}》，共约{words}字。',
    '',
    '{author}',
    '{date}',
    '',
  ].join('\n');
  let r = null;
  try { r = await window.api.submissionSave({ id: String(name).trim(), body: body }); } catch (e) {
    toast('新建失败：' + ((e && e.message) || e), true); return;
  }
  if (!r || !r.ok) { toast('新建失败：' + ((r && r.error) || '未知错误'), true); return; }
  await loadSubmissions();
  subState.picked = String(name).trim();
  renderSubmissionPanel();
  toast('已新建投稿目标：' + name + '（在面板里点「打开目录」可用编辑器细改）');
}

/** 入口：打开投稿目标面板（视图入口在 CMD_ITEMS） */
async function openSubmissionPanel() {
  await loadSubmissions();
  const host = document.createElement('div');
  host.className = 'sub-panel';
  subHostEl = host;
  openModal({
    title: '投稿目标 · 匹配 / 校验 / 清单 / 出包',
    body: host,
    hideOk: true,
    cancelText: '关闭',
    size: 'l',
  });
  renderSubmissionPanel();
}
/* V3_SUBMISSION_UI_END */
/* V3_GRAMMAR_BEGIN */
// ===== v3.0 批 6b（REQ-2213 四条入口 / REQ-2214 双链补全 / REQ-2215 宽容解析；基线 §5.6）=====
// ★ 总纲（基线原文，本区所有函数都服从这一条）：
//   **不要让用户「插入模板」，让产品「生成语法」。** 用户只需说意图，`##` / `> ` / `[[ ]]` 由产品落笔。
//   **语法是产品的实现细节，不是用户的概念。**
// ★ 四条入口写的是**同一份 md** —— 不是「两种数据要同步」，是「同一个东西的两种看法」：
//   ① 新建表单（主路径） ② 卡片面板（改卡头 / 加关系） ③ 斜杠命令 ④ 段内补段
//   四条最终都调用下面同一组生成器，所以产物必然同构（门禁 A 段用同一个 parseCardHeader 验）。
// 纪律：本区零 DOM / 零 IPC / 零 fs（纯文本生成）。写盘一律走既有通道。
const GRAMMAR_CARD_HEAD = '## ';
const GRAMMAR_SECTION_HEAD = '### ';
const GRAMMAR_SECTION_RELATION = '关系';
// 新卡骨架四段（顺序即展示顺序）。`关系` 必须在内：三层边里的 strong 就靠这个段存在。
const GRAMMAR_SECTIONS = ['外貌', '性格', '背景', GRAMMAR_SECTION_RELATION];
const GRAMMAR_UNNAMED = '未命名';

/** ①③ 一张卡的生成文本（卡头 + 模板骨架）—— **唯一**的卡片生成器 */
function grammarCardText(name, typeLabel, oneLine) {
  const nm = String(name == null ? '' : name).trim() || GRAMMAR_UNNAMED;
  const t = String(typeLabel == null ? '' : typeLabel).trim() || CARD_TYPE_CUSTOM.label;
  const one = String(oneLine == null ? '' : oneLine).trim();
  // ★ 卡头**逐项照主进程 `setting-card` 模板的形态**（五项：类型/别名/标签/一句话，全角 `｜` 分隔）。
  //   不这么写就会长出第二套卡头：模板生成的文件一种、语法生成的一种，parseCardHeader 得兼容两种，
  //   早晚有一处漏（门禁 A11 直接钉住「两边键集全等」，不许分叉）。
  const head = '> 类型：' + t + ' ｜ 别名： ｜ 标签： ｜ 一句话：' + one;
  const out = [GRAMMAR_CARD_HEAD + nm, '', head, ''];
  for (const s of GRAMMAR_SECTIONS) out.push(GRAMMAR_SECTION_HEAD + s, '');
  return out.join('\n').replace(/\n+$/, '\n');
}

/**
 * ② 改类型（卡头那一行的值，不是加一行）：有卡头 → 只换「类型：」的值；没卡头 → 在卡名后补一行卡头。
 * ★ 只在用户点了面板才调 —— 「要动就点头」，解析路径（toleranceNotes）永远不会走到这里。
 */
function grammarSetType(cardText, typeLabel) {
  const s = String(cardText == null ? '' : cardText).replace(/\r\n/g, '\n');
  const t = String(typeLabel == null ? '' : typeLabel).trim();
  if (!t) return s;
  const lines = s.split('\n');
  let h = -1;
  for (let i = 0; i < lines.length; i++) { if (lines[i].indexOf(GRAMMAR_CARD_HEAD) === 0) { h = i; break; } }
  let q = -1;
  for (let i = (h < 0 ? 0 : h + 1); i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    if (lines[i].indexOf('>') === 0) q = i;
    break;
  }
  if (q >= 0) {
    if (/类型\s*：/.test(lines[q])) lines[q] = lines[q].replace(/(类型\s*：)([^｜]*)/, (_m, k) => k + t);
    else lines[q] = '> 类型：' + t + ' ｜ ' + lines[q].replace(/^>\s?/, '');
    return lines.join('\n');
  }
  if (h >= 0) {
    // 卡名后补一行卡头（紧贴卡名，不额外插空行；紧跟空行时直接补在第一行空行之前）
    const blankNext = h + 1 < lines.length && lines[h + 1].trim() === '';
    if (blankNext) lines.splice(h + 1, 0, '> 类型：' + t);
    else lines.splice(h + 1, 0, '', '> 类型：' + t);
    return lines.join('\n');
  }
  lines.splice(0, 0, '> 类型：' + t, '');
  return lines.join('\n');
}

/** ① 追加到册末尾（绝不动已有内容；空册自动补册头）—— 用户不需要知道「册」是 `#` */
function grammarAppendCard(bookText, cardText, bookTitle) {
  const base = String(bookText == null ? '' : bookText).replace(/\r\n/g, '\n');
  const card = String(cardText == null ? '' : cardText).replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (!card) return base;
  if (!base.trim()) return '# ' + (String(bookTitle || '').trim() || CARD_ROOT) + '\n\n' + card + '\n';
  return base.replace(/\n+$/, '') + '\n\n' + card + '\n';
}

/** 段在卡文本里的行区间（`### 关系` 段：从段标题到下一个 `###`/`##`/`#` 之前） */
function grammarSectionRange(text, title) {
  const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
  const want = String(title || '').trim();
  let from = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.indexOf(GRAMMAR_SECTION_HEAD) === 0 && t.slice(4).trim() === want) { from = i; break; }
  }
  if (from < 0) return null;
  let to = lines.length;
  for (let i = from + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.indexOf(GRAMMAR_SECTION_HEAD) === 0 || t.indexOf(GRAMMAR_CARD_HEAD) === 0 || t.indexOf('# ') === 0) { to = i; break; }
  }
  return { from: from, to: to, lines: lines };
}

/**
 * ② 「+ 添加关系」：在 `### 关系` 段末尾追加一行 `- [[X]] 说明`（没有该段就先建段）。
 * ★ 只动关系段，不碰其它段、不碰卡头（R-06 单向：改这段不回头改别处）。
 */
function grammarAddRelation(cardText, target, note) {
  const nm = String(target == null ? '' : target).trim().replace(/^\[\[|\]\]$/g, '').replace(/\.md$/i, '');
  if (!nm) return String(cardText == null ? '' : cardText);
  const line = '- [[' + nm + ']]' + (String(note == null ? '' : note).trim() ? ' ' + String(note).trim() : '');
  const r = grammarSectionRange(cardText, GRAMMAR_SECTION_RELATION);
  if (!r) return grammarAddSection(cardText, GRAMMAR_SECTION_RELATION) + line + '\n';
  const lines = r.lines.slice();
  // 段尾插：跳过段尾的空行（插在最后一个非空行之后，保持段内紧凑）
  let at = r.to;
  while (at > r.from + 1 && lines[at - 1].trim() === '') at--;
  lines.splice(at, 0, line);
  return lines.join('\n');
}

/** ④ 「+ 加一段」：只写 `### 段落名`（用户不用记几个 `#`） */
function grammarAddSection(cardText, title) {
  const t = String(title == null ? '' : title).trim();
  if (!t) return String(cardText == null ? '' : cardText);
  const base = String(cardText == null ? '' : cardText).replace(/\r\n/g, '\n').replace(/\n+$/, '');
  return base + '\n\n' + GRAMMAR_SECTION_HEAD + t + '\n';
}

/**
 * ③ 斜杠命令的卡片项：**类型名从 CARD_TYPES 取**，不许在菜单表里抄字面
 *   （菜单表抄字面 = 加一种卡要改两处，早晚漏一处）。
 */
function grammarSlashCardItems() {
  return CARD_TYPES.map((d) => ({
    key: d.key,
    label: d.label,
    alias: '/' + d.label,
    insert: grammarCardText(GRAMMAR_UNNAMED, d.label, ''),
  }));
}

/**
 * ⑤ 双链补全的「当前在补谁」（REQ-2214）：
 *   找光标前最近的 `[[`，中间不能有 `]]` 与换行 → 返回 {from(原文下标), to(光标), query}
 *   ★ 已在完整 `[[…]]` 内（光标后有 `]]`）也返回，但 endClosed=true → 补全时不再补 `]]`（不重复套）。
 */
function wikiQueryAt(text, cursor) {
  const s = String(text == null ? '' : text);
  const cur = Math.max(0, Math.min(Number(cursor) || 0, s.length));
  const before = s.slice(0, cur);
  const open = before.lastIndexOf('[[');
  if (open < 0) return null;
  const seg = before.slice(open + 2);
  // ★ 判据是「单个 `]`」而不是「`]]`」：光标停在闭合括号**中间**（`[[沈砚舟|]`）也算已闭合。
  //   只认 `]]` 的话，光标停在 `]` 与 `]` 之间时会拿出一条 `沈砚舟]` 这样的垃圾 query，
  //   弹窗在用户刚闭合完的瞬间闪一下（满屏乱弹的正是这种）。
  //   卡名里不可能有 `]`（`]]` 就是这套语法的终止符），所以见 `]` 即终止是安全的。
  if (seg.indexOf(']') >= 0 || seg.indexOf('\n') >= 0) return null;
  const after = s.slice(cur);
  const closeIdx = after.indexOf(']]');
  const lineEnd = after.indexOf('\n');
  const endClosed = closeIdx >= 0 && (lineEnd < 0 || closeIdx < lineEnd);
  return { from: open, to: cur, query: seg, endClosed: endClosed };
}

/**
 * ⑤ 候选：前缀匹配优先，其次包含匹配；每项带**类型标签**（`沈砚舟（人物）`），不是裸名字。
 * @param {Array<{name, category}>} entries category = 卡片所在分类（= 类型的中文名来源）
 */
function wikiSuggest(entries, query, limit) {
  const q = String(query == null ? '' : query).trim();
  const caps = Number(limit) > 0 ? Number(limit) : 8;
  const list = (Array.isArray(entries) ? entries : [])
    .map((e) => ({ name: String((e && e.name) || '').trim(), category: String((e && e.category) || '').trim() }))
    .filter((e) => !!e.name);
  const scored = [];
  for (const e of list) {
    const at = e.name.toLowerCase().indexOf(q.toLowerCase());
    if (q && at < 0) continue;
    scored.push({ e: e, rank: q ? (at === 0 ? 0 : 1) : 2, at: at });
  }
  scored.sort((a, b) => (a.rank - b.rank) || (a.at - b.at) || (a.e.name < b.e.name ? -1 : 1));
  return scored.slice(0, caps).map((x) => ({
    name: x.e.name,
    category: x.e.category,
    label: x.e.name + (x.e.category ? '（' + x.e.category + '）' : ''),
    insert: '[[' + x.e.name + ']]',
  }));
}

/**
 * ⑤ 回车补成 `[[沈砚舟]]`（`]]` 自动闭合）：
 *   · 光标后已有 `]]` → 只替换 query，不再补（不重复套）
 *   · 光标不在 `[[…]]` 内（用户直接打「沈」没打方括号）→ 补全点不动，返回 null（交给提示机制）
 */
function wikiApply(text, cursor, name) {
  const s = String(text == null ? '' : text);
  const w = wikiQueryAt(s, cursor);
  if (!w) return null;
  const nm = String(name == null ? '' : name).trim();
  if (!nm) return null;
  const insert = w.endClosed ? nm : nm + ']]';
  // ★ 除了「换好的全文」，还把**替换区间**带出去（from/to/insert）：
  //   UI 只需要 `替换 [from,to) 为 insert`，永远不用知道 `[[` / `]]` 是怎么拼的 ——
  //   拼语法的地方只有这一处，UI 层一个字面都不抄（门禁 B11 钉住）。
  return {
    text: s.slice(0, w.from + 2) + insert + s.slice(w.to),
    cursor: w.from + 2 + insert.length,
    from: w.from + 2,
    to: w.to,
    insert: insert,
  };
}

/**
 * ⑥ 宽容解析（REQ-2215）：「整册只有一级标题 → 就当卡片」；与 `##` 混用 → **只提示不自动改**。
 * @returns {{head:'## '|'# ', mixed:boolean}}  head = 该用哪个当卡片边界
 */
function cardHeadPlan(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
  let h1 = 0, h2 = 0;
  for (const ln of lines) {
    if (ln.indexOf('## ') === 0) h2++;
    else if (ln.indexOf('# ') === 0) h1++;
  }
  if (h2 === 0 && h1 > 0) return { head: '# ', mixed: false };
  return { head: GRAMMAR_CARD_HEAD, mixed: h1 > 0 && h2 > 0 };
}

/**
 * ⑥ 温和提示清单（**只提议，不产出可写内容**）：
 *   · 忘写卡头 → 照常识别（类型归 custom），轻提示
 *   · 写「沈砚舟」没加 `[[]]` → 不自动认作关系，提示「检测到提到『沈砚舟』，加为关系？」→ 用户点头才改
 * ★ 返回项**刻意不带 content 字段**：没有「改成什么」，自动改写这条路在数据形态上就不存在。
 * @param {Array<{name, form, body}>} cards  form 来自 parseCardHeader（'none' = 没卡头）
 * @param {string[]} knownNames 库内已知卡名
 */
function toleranceNotes(cards, knownNames) {
  const notes = [];
  const names = (Array.isArray(knownNames) ? knownNames : []).map((n) => String(n || '').trim()).filter(Boolean);
  for (const c of (Array.isArray(cards) ? cards : [])) {
    const nm = String((c && c.name) || '').trim();
    const body = String((c && c.body) || '');
    if (c && c.form === 'none') notes.push({ kind: 'no-header', name: nm, hint: '这张卡没写卡头，已按「其他」识别；补一行 `> 类型：人物` 就能分类' });
    for (const known of names) {
      if (!known || known === nm) continue;
      if (body.indexOf(known) < 0) continue;
      if (body.indexOf('[[' + known + ']]') >= 0) continue;   // 已经是双链 → 不提示
      notes.push({ kind: 'plain-mention', name: nm, target: known, hint: '检测到提到「' + known + '」，加为关系？' });
    }
  }
  return notes;
}
/* V3_GRAMMAR_END */
/* V3_CARDPOOL_BEGIN */
// ===== v3.0 批 6a（REQ-2204 / P-5）：新建卡片面板 —— 类型池消费点 =====
// ★ getSceneCardTypes(libId) 的**唯一消费点**：写场景给 character/faction/location/item，
//   办公场景给 term/client，采集场景为空（回落 CARD_TYPES 全集）。
//   值经 cardTypeDef 归一 → 批 1 母表里的 `location` 会正确显示成「地点」（place），不会漏成未注册键。
// ★ 落地走既有 `createFromTemplate`（有「同名文件已存在」守卫 + ensureDir 递归建目录），
//   不新开写通道：卡骨架永远只有主进程 `setting-card` 模板一份（避免 UI 侧再抄一遍四段骨架）。

/** 当前场景的卡片类型池（去重后按 CARD_TYPES 顺序；场景为空 → 全集） */
function sceneCardPool() {
  const seen = {};
  const pool = [];
  for (const raw of getSceneCardTypes(activeLibId)) {
    const d = cardTypeDef(raw);
    if (!d || seen[d.key]) continue;
    seen[d.key] = true;
    pool.push(d);
  }
  if (!pool.length) for (const d of CARD_TYPES) if (!seen[d.key]) { seen[d.key] = true; pool.push(d); }
  return pool;
}

/** 新建卡片（类型 + 卡名）——卡名同作品内唯一，重名报错不静默（REQ-2204） */
async function createCardFromPanel(typeKey, name, onCreated) {
  const d = cardTypeDef(typeKey);
  const label = (d && d.label) || '其他';
  const cardName = String(name || '').trim();
  if (!cardName) return;
  // ① 卡名唯一（同作品内）：novel:cards 是只读真源（含 duplicates 冲突位置）
  let dup = [];
  try {
    const r = await window.api.novelCards({});
    dup = ((r && r.ok && r.data && r.data.duplicates) || []).filter((x) => x && x.name === cardName);
  } catch (_) { dup = []; }
  if (dup.length) {
    toast('卡名重复：' + cardName + '（已在 ' + (dup[0].rels || []).join(' / ') + '）', true);
    return;
  }
  // ② 落盘：模板通道自带「同名文件已存在」守卫（R-05 同口径），并自动建类型目录
  let res;
  // ★ 批 7b（REQ-2303）：类型 label 必须**同时**进目录名与卡头 —— 只进目录名会让用户
  //   选「客户」却拿到一张卡头写「人物」的卡（13 类白名单在建卡路径上只通一半）。
  try { res = await window.api.createFromTemplate(CARD_ROOT + '/' + label, cardName, 'setting-card', true, { type: label }); } catch (e) {
    toast('创建失败：' + (e && e.message), true); return;
  }
  if (!res || !res.ok) { toast('创建失败：' + ((res && res.error) || '未知错误'), true); return; }
  toast('已新建卡片：' + cardName);
  await refresh();
  renderCardwall();
  // ★★ 收尾分两种，**只有收尾不同**（建卡动作、去重、落盘、模板守卫全是一份）：
  //   ① 缺省：跳到新卡（关系图场景 —— 图里接着连边，卡就是这一步的产物）
  //   ② 传了 onCreated：交给调用方决定（写作台 —— 边写边补设定，跳走就断流，回原章节继续写）
  //   用回调而不是 isWritingView 之类的开关：调用方自己的收尾自己写，这里不认识「视图」这个概念。
  if (typeof onCreated === 'function') {
    try { await onCreated(res.rel); } catch (_) { /* 收尾失败不该回滚已建好的卡 */ }
    return;
  }
  if (res.rel && res.rel !== currentRel) openFile(res.rel);
}

/** 新建卡片面板（卡名一个输入框 + 类型一个下拉，其余交给模板） */
function openNewCardPanel(presetName, onCreated) {
  const pool = sceneCardPool();
  const body = document.createElement('div');
  const sel = document.createElement('select');
  sel.className = 'outline-act';
  sel.id = 'new-card-type';
  for (const d of pool) {
    const o = document.createElement('option');
    o.value = d.key;
    o.textContent = d.label;
    sel.appendChild(o);
  }
  body.appendChild(sel);
  openModal({
    title: presetName ? ('新建设定卡 · ' + presetName) : '新建设定卡',
    message: '类型池跟随当前场景：' + pool.map((d) => d.label).join(' / ')
      + (presetName ? '。卡名已按关系图里那个未建卡的名字填好，选个类型就行。' : ''),
    input: true,
    // ★ 关系图占位节点点进来时预填卡名（用户不用重打一遍那个名字，也就不会打错字连不上）
    value: String(presetName || ''),
    okText: '创建',
    body: body,
    onOk: () => {
      const nm = el('modal-input').value.trim();
      if (!nm) { toast('卡名不能为空', true); return undefined; }  // undefined = 校验未通过，弹层不关
      const key = sel.value || (pool[0] && pool[0].key) || 'custom';
      // ★ 第 2 参 onCreated：**同一个建卡动作，不同收尾**（见 createCardFromPanel 末尾）。
      //   关系图不传 → 建完跳到新卡；写作台传 → 建完回到正在写的那一章。
      setTimeout(() => { createCardFromPanel(key, nm, onCreated); }, 0);  // 落地异步，弹层先关
      return nm;
    },
  });
}
/* V3_CARDPOOL_END */


// ===== 主题专属排版预设（02 §2.5）=====
// 预设只动「正文字体 + 行宽 + 纸张居中」三个维度；字号/行距永远是用户全局值（F6）。
// 用户在某维度手动设置后即脱离预设（per-维度覆盖，02 §3.2.7），null = 跟随主题。
const THEME_FONT_PRESETS = {
  paper:     { font: 'serif', width: 720, paper: false },
  sepia:     { font: 'serif', width: 720, paper: false },
  green:     { font: 'serif', width: 720, paper: false },
  celadon:   { font: 'serif', width: 720, paper: false },
  dark:      { font: 'ui',    width: 720, paper: false },
  night:     { font: 'ui',    width: 720, paper: false },
  ink:       { font: 'ui',    width: 720, paper: false },
  songyan:   { font: 'kai',   width: 640, paper: true },
  sujuan:    { font: 'kai',   width: 640, paper: true },
  gongqiang: { font: 'kai',   width: 640, paper: true },
  yuguo:     { font: 'serif', width: 640, paper: true },
  dunhuang:  { font: 'kai',   width: 640, paper: true },
  songci:    { font: 'serif', width: 640, paper: true },
  taoyao:    { font: 'kai',   width: 640, paper: true },
  xinghan:   { font: 'kai',   width: 640, paper: true },
};
const FONT_LABELS = { ui: '思源黑体', serif: '思源宋体', kai: '霞鹜文楷' };
const COLS_MIN_WIDTH = 792; // 双栏可用断点：每栏 ≥340px（340×2 + 栏距 48 + 页边 96，02 §3.2.1）
//   v3.0 外壳批次（REQ-S06 §G）：三栏卡片化新增 padding 8×2 + gap 8×3 − 原 gap 0 = 吃掉 32px 中栏宽
//   → 824 − 32 = 792（既保住「每栏 ≥340px」，又不让 1280 窗直接掉双栏）。改此值必同步 _check_v301_shell.js G1。
const CONTENT_WIDTHS = [640, 720, 880, 'full']; // 行宽四档（02 §3.2.6）

// ===== v2.2 #12 快捷键一览（单一数据源）=====
// 面板展示的键位必须与下方 document keydown 实际注册的一致——键位变更时同步改这里（否则会误导用户）。
// 分组顺序：文件 / 视图 / 编辑 / 导航。
const SHORTCUTS = [
  { group: '文件', items: [
    { keys: ['Ctrl', 'S'], label: '保存' },
    { keys: ['Ctrl', 'E'], label: '切换编辑 / 阅读' },
    { keys: ['Ctrl', 'N'], label: '新建文档' },
    { keys: ['Ctrl', 'Shift', 'N'], label: '新建文件夹' },
  ] },
  { group: '视图', items: [
    // v2.16 M2-a：命令面板占全局 Ctrl+K；原「插入链接」迁到 Ctrl+Shift+K（见下方编辑组）
    { keys: ['Ctrl', 'K'], label: '命令面板' },
    { keys: ['Ctrl', '\\'], label: '侧边栏 三档切换' },
    { keys: ['Ctrl', 'Shift', '\\'], label: '顶部工具栏 开/收' },
    // v2.12 键位改向（用户拍板）：Ctrl+Shift+F 由「无干扰模式」改为「全库搜索」；无干扰挪到 Ctrl+Shift+Z
    { keys: ['Ctrl', 'Shift', 'F'], label: '全库搜索' },
    { keys: ['Ctrl', 'Shift', 'Z'], label: '无干扰模式' },
    { keys: ['Ctrl', 'Shift', 'P'], label: '同步预览（编辑模式）' },
    { keys: ['F11'], label: '沉浸全屏' },
    { keys: ['Esc'], label: '关闭面板 / 退出全屏' },
  ] },
  { group: '编辑', items: [
    // v2.12：Ctrl+F 由「搜索文档」改为「文档内查找」（编辑态，CM 查找条）
    { keys: ['Ctrl', 'F'], label: '文档内查找（编辑模式）' },
    { keys: ['Ctrl', 'B'], label: '加粗所选（编辑模式）' },
    // v2.15 第 1 件新增（与下方 document keydown 分支一一对应；改键位须两处同步，见本表头注释）
    { keys: ['Ctrl', 'I'], label: '斜体（编辑模式）' },
    { keys: ['Ctrl', 'Shift', 'K'], label: '链接（编辑模式）' },
    { keys: ['Ctrl', 'Shift', '1…6'], label: '一到六级标题（编辑模式）' },
    { keys: ['Ctrl', 'Shift', '7'], label: '有序列表（编辑模式）' },
    { keys: ['Ctrl', 'Shift', '8'], label: '无序列表（编辑模式）' },
    { keys: ['Ctrl', 'Shift', '9'], label: '引用（编辑模式）' },
    { keys: ['Ctrl', 'Shift', 'C'], label: '代码块（编辑模式）' },
    { keys: ['Ctrl', '/'], label: 'Markdown 语法参考（编辑模式）' },
    { keys: ['Tab'], label: '缩进两格（编辑模式）' },
  ] },
  { group: '导航', items: [
    { keys: ['↑'], label: '上一篇（预览）' },
    { keys: ['↓'], label: '下一篇（预览）' },
  ] },
];

const mqDark = window.matchMedia('(prefers-color-scheme: dark)');

// 把 settings.theme（可能是 'auto'）解析成实际要落到 data-theme 的值
function effectiveTheme() {
  if (settings.theme === 'auto') return mqDark.matches ? 'dark' : 'paper';
  return THEME_MAP[settings.theme] ? settings.theme : 'paper';
}

function currentThemeLabel() {
  if (settings.theme === 'auto') return '跟随系统' + (mqDark.matches ? '（深色）' : '（浅色）');
  return (THEME_MAP[settings.theme] || THEME_MAP.paper).name;
}

function applyTheme() {
  document.body.dataset.theme = effectiveTheme();
  btnTheme.textContent = '◐ ' + currentThemeLabel();
  btnTheme.title = '当前主题：' + currentThemeLabel() + '（点击切换）';
  // 背景图不透明度按主题明暗分档：切主题后重算（超出档位时 clamp 并即时生效，§14.2）
  if (typeof clampBgOpacity === 'function') { clampBgOpacity(); applyBackground(); }
  applyTitleBarOverlay(); // v2.2 #13：顶栏（系统标题栏 overlay）配色随主题
  // v2.9 P3（§E7 图表主题注入）：ECharts 不认 CSS 变量，切主题后必须对已挂载图表逐个 setOption
  // 重新喂色——**不 dispose、不重建**（避免闪白）；总览不可见时不动作（懒重绘）。
  ovRestyle();
}

// v2.2 #13：把当前主题配色下发给主进程 titleBarOverlay（色取 THEMES.panel —— 与顶栏实际底色
// `--panel` 一致，避免控制钮色带与顶栏留色差；符号色取 THEMES.text）。
// 通道缺失（老 preload / 探针）或 Win10 老版本不支持时静默跳过，应用内主题切换不受影响。
function applyTitleBarOverlay() {
  try {
    const t = THEME_MAP[effectiveTheme()] || THEME_MAP.paper;
    if (window.api && typeof window.api.setTitleBarOverlay === 'function') {
      window.api.setTitleBarOverlay({ color: t.panel, symbolColor: t.text });
    }
  } catch (_) { /* 静默降级：系统标题栏不变，主题照常切 */ }
  // v2.18 M9 二期（修订版）：桌面客户端图标主题联动 —— 球窗是**独立渲染进程**，不继承主窗
  //   body.dataset.theme，故主窗每次切主题都把**解析后**的主题 id 推给主进程转发给球窗
  //   （与 titleBarOverlay 同一节流点，都由 applyTheme() 收口 → 不会漏推）。
  //   通道缺失（老 preload / 探针）静默跳过。
  try {
    if (window.api && typeof window.api.bubbleTheme === 'function') {
      window.api.bubbleTheme(effectiveTheme());
    }
  } catch (_) { /* 静默降级：桌面图标主题不更新，功能照常 */ }
}

// ===== v2.3 动效全局：减弱动效闸 + 主题圆形扩散（06 §15.2.0 / §15.2.6）=====
let sysReduceMotion = false; // 系统 prefers-reduced-motion（启动读一次；开关手动开启时覆盖系统值）
let vtTransition = null;     // 进行中的 View Transition（B6：进行中再点 → skipTransition 重扩散）
let reduceQuery = null;
try {
  reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  sysReduceMotion = !!reduceQuery.matches;
  const onReduceChange = () => { sysReduceMotion = !!reduceQuery.matches; applyReducedMotion(); };
  if (typeof reduceQuery.addEventListener === 'function') reduceQuery.addEventListener('change', onReduceChange);
} catch (_) { reduceQuery = null; sysReduceMotion = false; }

function motionReduce() {
  // 手动开=强制减弱；手动关（false）=跟随系统（08 PRD §1 拍板 3 优先级）
  return settings.reducedMotion === true || sysReduceMotion;
}
function motionHintText() {
  return settings.reducedMotion === true
    ? '已手动开启（覆盖系统设置）'
    : (sysReduceMotion ? '跟随系统（系统已开启减弱动效）' : '跟随系统');
}
function applyReducedMotion() {
  if (motionReduce()) document.body.dataset.reducedMotion = 'on';
  else delete document.body.dataset.reducedMotion;
}
function setReducedMotion(on) {
  settings.reducedMotion = !!on;
  persist({ reducedMotion: !!on });
  applyReducedMotion();
  toast(on ? '减弱动效已开启' : '减弱动效已关闭（跟随系统）');
  if (themePanelOpen()) renderThemePanel();
}

function themeCard(t) {
  const card = document.createElement('div');
  card.className = 'theme-card' + (settings.theme === t.id ? ' active' : '');
  const sw = document.createElement('span');
  sw.className = 'sw';
  sw.style.background = t.bg;
  const dot = document.createElement('i');
  dot.style.background = t.dot || t.accent; // v2.3：中性套 sw 角标点可用独立 dot 色（墨=朱砂 #E8756A）
  sw.appendChild(dot);
  card.appendChild(sw);
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = t.name + (t.tag ? '（' + t.tag + '）' : ''); // 「纸」副标注「纯白」（§15.1）
  card.appendChild(nm);
  const ck = document.createElement('span');
  ck.className = 'ck';
  ck.textContent = settings.theme === t.id ? '✓' : '';
  card.appendChild(ck);
  card.title = t.desc
    ? t.name + '（' + (t.dark ? '深色' : '浅色') + '）· ' + t.desc
    : t.name + '（' + (t.dark ? '浅色' : '深色') + '）';
  card.addEventListener('click', (e) => pickTheme(t.id, e));
  return card;
}

// ===== 外观面板（02 §2.6）：主题 / 正文字体 / 阅读 三分区，可折叠，状态存 settings.panelSections =====
function sectionHead(title, key) {
  const ps = Object.assign({ theme: true, font: true, reader: true }, settings.panelSections);
  const collapsed = ps[key] === false;
  const head = document.createElement('div');
  head.className = 'sec-head' + (collapsed ? ' collapsed' : '');
  head.setAttribute('role', 'button');
  head.tabIndex = 0;
  head.setAttribute('aria-expanded', String(!collapsed));
  const label = document.createElement('span');
  label.textContent = title;
  const arrow = document.createElement('span');
  arrow.className = 'sec-arrow';
  arrow.textContent = '▾';
  head.appendChild(label);
  head.appendChild(arrow);
  const body = document.createElement('div');
  body.className = 'sec-body' + (collapsed ? ' collapsed' : '');
  const toggle = () => {
    const nowCollapsed = body.classList.toggle('collapsed');
    head.classList.toggle('collapsed', nowCollapsed);
    head.setAttribute('aria-expanded', String(!nowCollapsed));
    if (!nowCollapsed) {
      // 展开动效 150ms ease-out（02 §3.6），由 sec-open 类触发 opacity/transform 动画
      body.classList.remove('sec-open');
      void body.offsetWidth;
      body.classList.add('sec-open');
    }
    const next = Object.assign({}, ps);
    next[key] = !nowCollapsed;
    settings.panelSections = next;
    persist({ panelSections: next });
  };
  head.addEventListener('click', toggle);
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  });
  head.title = '点击折叠 / 展开该分区';
  return { head, body };
}

// 读取 fonts.css 里定义的字体栈（样张「所见即所得」用，不在 JS 重复维护栈文本）
function fontStackFor(slotKey) {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--font-' + slotKey);
  return v.trim() || 'sans-serif';
}

function fontCard(value) {
  const isFollow = value === null;
  const active = isFollow ? !settings.fontBody : settings.fontBody === value;
  const card = document.createElement('div');
  card.className = 'theme-card font-card' + (active ? ' active' : '');
  const sw = document.createElement('span');
  sw.className = 'sw';
  sw.textContent = '字';
  const sampleKey = isFollow ? resolvedBodyFont() : value;
  sw.style.fontFamily = fontStackFor(sampleKey);
  card.appendChild(sw);
  const meta = document.createElement('span');
  meta.className = 'meta';
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = isFollow ? '跟随主题' : FONT_LABELS[value];
  const ds = document.createElement('span');
  ds.className = 'ds';
  const preset = effectiveFontPreset();
  const themeName = (THEME_MAP[effectiveTheme()] || THEME_MAP.paper).name;
  if (isFollow) {
    // 「跟随主题」态：灰字显示当前主题预设名；自定义后标注（已自定义）（02 §2.6）
    ds.textContent = settings.fontBody
      ? '当前：' + FONT_LABELS[settings.fontBody] + '（已自定义）'
      : themeName + ' · ' + (FONT_LABELS[preset.font] || '');
  } else {
    ds.textContent = value === 'serif' ? '衬线 · 书卷气' : '手书 · 屏幕优化';
  }
  meta.appendChild(nm);
  meta.appendChild(ds);
  card.appendChild(meta);
  const ck = document.createElement('span');
  ck.className = 'ck';
  ck.textContent = active ? '✓' : '';
  card.appendChild(ck);
  card.title = isFollow
    ? '正文与标题字体跟随当前主题预设（界面字体不开放切换）'
    : nm.textContent + '（点击设为正文字体，标题联动）';
  card.addEventListener('click', () => {
    if (isFollow && !settings.fontBody) return;
    settings.fontBody = value; // null = 跟随主题
    persist({ fontBody: value });
    applyFontSlots();
    renderThemePanel();
  });
  return card;
}

function segControl(label, options, current, onPick, disabled, disabledTip) {
  const row = document.createElement('div');
  row.className = 'reader-row';
  const lb = document.createElement('span');
  lb.className = 'lb';
  lb.textContent = label;
  row.appendChild(lb);
  const seg = document.createElement('div');
  seg.className = 'view-toggle'; // 分段按钮组复用 .view-toggle 骨架（02 §3.1）
  for (const opt of options) {
    const b = document.createElement('button');
    b.textContent = opt.label;
    b.classList.toggle('active', opt.value === current);
    if (disabled) {
      b.disabled = true;
      seg.title = disabledTip; // 禁用必须给原因（02 §3.5）
    } else {
      b.addEventListener('click', () => onPick(opt.value));
    }
    seg.appendChild(b);
  }
  row.appendChild(seg);
  return row;
}

function chkControl(label, checked, onToggle, disabled, disabledTip, hint) {
  const row = document.createElement('div');
  row.className = 'reader-row';
  const lab = document.createElement('label');
  lab.className = 'chk';
  if (disabled) lab.title = disabledTip;
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.disabled = disabled;
  cb.addEventListener('change', () => onToggle(cb.checked));
  lab.appendChild(cb);
  lab.appendChild(document.createTextNode(' ' + label));
  row.appendChild(lab);
  if (hint) {
    const h = document.createElement('span');
    h.className = 'reader-note';
    h.style.margin = '0';
    h.textContent = hint;
    row.appendChild(h);
  }
  return row;
}

function resetRow(text, onClick) {
  const row = document.createElement('div');
  row.className = 'reader-row';
  const b = document.createElement('button');
  b.className = 'link-btn';
  b.textContent = text;
  b.addEventListener('click', onClick);
  row.appendChild(b);
  return row;
}

function renderThemePanel() {
  const host = themePanelHost;
  if (!host) return; // v2.16 M6 R3：面板未打开（或已被别的弹窗占用 #modal-box）→ 不渲染
  host.innerHTML = '';

  // ── 分区一：主题（v2.3 A1：按 group 三组渲染，06 §15.1.3）──
  const secTheme = sectionHead('主题 · 共 ' + THEMES.length + ' 套配色', 'theme');
  const GROUPS = [
    { key: 'basic', label: '基础配色' },
    { key: 'classic', label: '传统色谱 · 取自中国传统色' },
    { key: 'neutral', label: '中性色' },
  ];
  // 「跟随系统」卡固定在最前（随系统明暗在米白/暖黑间切换）
  const grid = document.createElement('div');
  grid.className = 'theme-grid';
  const autoCard = document.createElement('div');
  autoCard.className = 'theme-card' + (settings.theme === 'auto' ? ' active' : '');
  autoCard.innerHTML =
    '<span class="sw" style="background:linear-gradient(135deg,#f7f5f0 50%,#1f1d1a 50%)"></span>' +
    '<span class="nm">跟随系统</span>' +
    '<span class="ck">' + (settings.theme === 'auto' ? '✓' : '') + '</span>';
  autoCard.title = '随系统明暗自动在「米白」与「暖黑」之间切换';
  autoCard.addEventListener('click', (e) => pickTheme('auto', e));
  grid.appendChild(autoCard);
  for (const t of THEMES.filter((x) => (x.group || 'basic') === 'basic')) grid.appendChild(themeCard(t));
  secTheme.body.appendChild(grid);
  for (const g of GROUPS.slice(1)) {
    const list = THEMES.filter((x) => (x.group || 'basic') === g.key);
    if (!list.length) continue;
    const sub = document.createElement('div');
    sub.className = 'theme-sub';
    sub.textContent = g.label;
    secTheme.body.appendChild(sub);
    const grid2 = document.createElement('div');
    grid2.className = 'theme-grid';
    for (const t of list) grid2.appendChild(themeCard(t));
    secTheme.body.appendChild(grid2);
  }
  // v2.3 减弱动效开关（08 PRD §1 拍板 3）：与主题开关同区；手动开=强制，手动关=跟随系统
  secTheme.body.appendChild(
    chkControl('减弱动效', motionReduce(), (v) => setReducedMotion(v), false, '', motionHintText())
  );
  // ── v2.18 M9（V18-10）：悬浮球开关（默认开）——右下角常驻快捷球，滑入展开由 CMD_ITEMS 渲染的动作环。
  //    ★ 关掉只是收起球体，不删数据（settings.bubblePos 位置记忆保留，重开即回原位）。
  secTheme.body.appendChild(
    chkControl('悬浮球', !(settings && settings.bubbleOn === false), (v) => {
      settings.bubbleOn = v;
      persist({ bubbleOn: v });
      applyBubble(); // 唯一消费者：本体显隐 + 位置记忆 + AI 栏内缩，一次收口
    }, false, '', '右下角常驻快捷球：滑入展开动作环，拖动可移动位置（动作与 Ctrl+K 命令面板同源）')
  );
  // ── v2.18 M10（V18-11 多开产品化）：允许多实例开关（**默认关**，保守不改既有体验）。
  //    ★ 本开关只影响**下次启动**是否请求单实例锁（运行中已开的实例不受影响）——
  //      故 hint 必须写「下次启动生效」，避免用户以为立即多开。
  //    ★ 语义：开启后，选到**空闲库**的实例放行；选到**已占用库**的仍唤起已有实例并切换过去
  //      （同库并发不做 —— SQLite 并发写 + 索引/同步双跑 + 设置互踩，总表 §4 已裁定）。
  secTheme.body.appendChild(
    chkControl('允许多实例', !!(settings && settings.allowMultiInstance), (v) => {
      settings.allowMultiInstance = v;
      persist({ allowMultiInstance: v });
      renderThemePanel(); // 重绘以刷新 hint（切换后提示语不同）
    }, false, '', settings && settings.allowMultiInstance
      ? '已开启：下次启动时，打开**不同库**可同时运行多个窗口；打开同一个库仍会切回已有窗口（重启生效）'
      : '开启后可在不同库上同时运行多个窗口（重启生效）；同一库仍只允许一个窗口')
  );
  // ── v2.18 M9 二期（V18-10 桌面球）：**无开关**。
  //    ★ 桌面球（客户端图标形态）的显示条件唯一：**主窗最小化时显示，还原/关闭时隐藏**。
  //      由主进程 win.on('minimize'/'restore'/'show'/'focus') 驱动 desktopBubbleMod.syncVisibility()，
  //      无 settings 开关、无渲染层参与（见 desktop-bubble/index.js）。
  //    ★ 与应用内球（settings.bubbleOn，窗口右下角）是两个独立物；桌面球是**独立置顶窗体**。
  // v2.9 P4（块 A §A5）：粒子强度三档（settings.fxLevel）。优先级：减弱动效总闸 > fxLevel——
  //   减弱动效开启时三档置灰并提示「已由减弱动效接管」，但值保留（关掉减弱动效后原档位生效）。
  {
    const LV = [
      { k: 'off', label: '关' },
      { k: 'standard', label: '标准' },
      { k: 'rich', label: '丰富' },
    ];
    const cur = fxLevelOf();
    const row = document.createElement('div');
    row.className = 'reader-row';
    const lab = document.createElement('span');
    lab.textContent = '粒子强度';
    lab.style.cssText = 'font-size:12px;color:var(--text);margin-right:8px;';
    row.appendChild(lab);
    const seg = document.createElement('div');
    seg.className = 'fx-level-seg';
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', '粒子强度');
    const gate = motionReduce();
    for (const it of LV) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (cur === it.k ? ' active' : '');
      b.textContent = it.label;
      b.dataset.level = it.k;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', cur === it.k ? 'true' : 'false');
      if (gate) {
        b.disabled = true;
        b.title = '已由减弱动效接管';
      } else {
        b.title = it.k === 'off' ? '不绘制任何粒子'
          : it.k === 'rich' ? '单场景粒子更密（仍受上限与帧预算约束）'
          : '出厂默认';
        b.addEventListener('click', () => {
          if (fxLevelOf() === it.k) return;
          persist({ fxLevel: it.k });
          renderThemePanel(); // 重绘以刷新选中态与提示
        });
      }
      seg.appendChild(b);
    }
    row.appendChild(seg);
    if (gate) {
      const note = document.createElement('div');
      note.className = 'reader-note';
      note.style.margin = '4px 0 0';
      note.textContent = '已由减弱动效接管（减弱动效优先级高于粒子强度）';
      row.appendChild(note);
    }
    secTheme.body.appendChild(row);
  }
  host.appendChild(secTheme.head);
  host.appendChild(secTheme.body);

  // ── 分区二：正文字体（3 卡；界面字体槽不开放切换）──
  const secFont = sectionHead('正文字体', 'font');
  const fontGrid = document.createElement('div');
  fontGrid.className = 'theme-grid';
  fontGrid.appendChild(fontCard(null));
  fontGrid.appendChild(fontCard('serif'));
  fontGrid.appendChild(fontCard('kai'));
  secFont.body.appendChild(fontGrid);
  const lic = document.createElement('div');
  lic.className = 'reader-note';
  lic.style.margin = '6px 0 0';
  lic.textContent = '字体：思源黑体 / 思源宋体 / 霞鹜文楷（SIL OFL 1.1）';
  lic.title = '许可文本见安装目录 fonts/LICENSE/';
  secFont.body.appendChild(lic);
  if (settings.fontBody) {
    secFont.body.appendChild(resetRow('恢复跟随主题', () => resetThemeTypography('font')));
  }
  host.appendChild(secFont.head);
  host.appendChild(secFont.body);

  // ── 分区三：阅读（02 §3.1 控件选型）──
  const secReader = sectionHead('阅读', 'reader');

  secReader.body.appendChild(
    segControl('阅读模式', [
      { label: '滚动', value: 'scroll' },
      { label: '翻页', value: 'paged' },
    ], settings.readerMode, setReaderMode)
  );

  // 栏数：翻页/窄窗禁用 + tooltip 原因（02 §3.3 统一四件套）
  const colsDisabled = settings.readerMode === 'paged' || !columnsAvailable();
  const colsTip = settings.readerMode === 'paged'
    ? '翻页模式不支持双栏'
    : '阅读区宽度不足（需 ≥824px），无法开启双栏';
  secReader.body.appendChild(
    segControl('栏数', [
      { label: '单栏', value: 1 },
      { label: '双栏', value: 2 },
    ], settings.columns, setColumns, colsDisabled, colsTip)
  );

  // 纸张居中：默认态灰字「跟随主题」；翻页下置灰
  secReader.body.appendChild(
    chkControl('纸张卡片化', resolvedPaper(), (v) => setPaperCenter(v),
      settings.readerMode === 'paged', '翻页模式下始终整页显示',
      settings.paperCenter === null ? '跟随主题' : '')
  );

  // 行宽四档；满幅附灰字注（02 §3.2.6）
  secReader.body.appendChild(
    segControl('行宽', [
      { label: '窄', value: 640 },
      { label: '标准', value: 720 },
      { label: '宽', value: 880 },
      { label: '满幅', value: 'full' },
    ], resolvedContentWidth(), setContentWidth)
  );
  if (resolvedContentWidth() === 'full') {
    const note = document.createElement('div');
    note.className = 'reader-note';
    note.textContent = '「满幅」超宽降低阅读舒适度';
    secReader.body.appendChild(note);
  }

  // 打字机：仅编辑模式（02 §3.2.4）
  secReader.body.appendChild(
    chkControl('打字机定位（仅编辑模式）', settings.typewriter, (v) => setTypewriter(v),
      !isRichEdit(), '仅编辑模式生效')
  );

  // 重置链：自定义态才出现（02 §3.2.7）
  if (settings.contentWidth !== null || settings.paperCenter !== null) {
    secReader.body.appendChild(resetRow('恢复跟随主题', () => resetThemeTypography('reader')));
  }
  host.appendChild(secReader.head);
  host.appendChild(secReader.body);

  // ── 分区四：阅读背景（§14.2）──
  const secBg = sectionHead('阅读背景', 'bg');
  const b = bgSettings();
  const r = bgRange();
  secBg.body.appendChild(chkControl('启用阅读背景', b.enabled, (v) => toggleReadingBg(v)));
  if (b.path && bgDataUrl) {
    const row = document.createElement('div');
    row.className = 'bg-thumb-row';
    const th = document.createElement('span');
    th.className = 'bg-thumb';
    th.style.backgroundImage = 'url("' + bgDataUrl + '")';
    const meta = document.createElement('span');
    meta.className = 'bg-thumb-meta';
    const nm = bgMeta && bgMeta.name ? bgMeta.name : b.path;
    meta.textContent = nm + (bgMeta && bgMeta.size ? ' · ' + Math.max(1, Math.round(bgMeta.size / 1024)) + 'KB' : '');
    meta.title = b.path;
    row.appendChild(th); row.appendChild(meta);
    row.appendChild(linkBtn('更换', pickReadingBg));
    row.appendChild(linkBtn('清除', clearReadingBg));
    secBg.body.appendChild(row);
  } else {
    secBg.body.appendChild(resetRow('选择图片…', pickReadingBg));
  }
  const opacityVal = Math.max(r.min, Math.min(r.max, Math.round(b.opacity)));
  secBg.body.appendChild(rangeRow('不透明度', r.min, r.max, 1, opacityVal, '%', setBgOpacity));
  secBg.body.appendChild(rangeRow('模糊', 0, 20, 2, b.blur, 'px', setBgBlur));
  const bgNote = document.createElement('div');
  bgNote.className = 'reader-note';
  bgNote.style.margin = '6px 0 0';
  bgNote.textContent = '不透明度上限随主题明暗分档（浅色 ' + BG_OPACITY.light.max + '% / 深色 ' + BG_OPACITY.dark.max + '%）';
  secBg.body.appendChild(bgNote);
  host.appendChild(secBg.head);
  host.appendChild(secBg.body);
}

function pickTheme(id, e) {
  // v2.7 R4：迸发起点 = 点击坐标（键盘/程序化触发回落视口中心；下方圆形扩散复用同一组坐标）
  const bx = (e && typeof e.clientX === 'number' && e.clientX) ? e.clientX : window.innerWidth / 2;
  const by = (e && typeof e.clientY === 'number' && e.clientY) ? e.clientY : window.innerHeight / 2;
  // B6 契约（06 §15.2.6）：startViewTransition 回调内同步完成
  // ① data-theme 切换 ② THEME_MAP 预设变量写入 ③ applyTitleBarOverlay —— 三件事都在 applyCore 内同步做。
  const applyCore = () => {
    settings.theme = id;
    applyTheme();
    applyFontSlots();
    applyReading();
  };
  const after = () => {
    renderThemePanel();
    FX.burst(bx, by); // v2.7 R4 主题切换迸发：与 B6 圆形扩散同点起爆（减弱动效时自身短路，不绘制）
  };
  // ④ 减弱动效 / 不支持 View Transitions → skipTransition 语义：直接切色（PRD 拍板 7，try/catch 兜底）
  if (motionReduce() || typeof document.startViewTransition !== 'function') {
    applyCore();
    after();
    persist({ theme: id });
    return;
  }
  // ① 扩散起点 = 点击坐标（键盘/程序化触发回落视口中心），半径 = 到最远角的距离 + 8px 余量
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cx = bx, cy = by; // v2.7 R4：与粒子迸发共用同一组起点坐标
  const r = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy)) + 8;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--vt-x', Math.round(cx) + 'px');
  rootStyle.setProperty('--vt-y', Math.round(cy) + 'px');
  rootStyle.setProperty('--vt-r', Math.round(r) + 'px');
  // ③ 进行中再点：取消旧 transition 后重新扩散（避免两场扩散叠加）
  if (vtTransition) {
    try { vtTransition.skipTransition(); } catch (_) { /* 已结束/环境异常 → 忽略 */ }
    vtTransition = null;
  }
  try {
    vtTransition = document.startViewTransition(applyCore);
  } catch (_) {
    vtTransition = null;
    applyCore(); // 环境不支持 → 直接切色，不报错
  }
  persist({ theme: id });
  after();
}

// v2.16 M6 R3：主题面板统一入口（顶栏「⋯」托盘的「主题」项 / Ctrl+K / 顶栏按钮共用）。
//   形态 = **共享大弹窗**（openModal）承载原面板内容，彻底消掉浮层形态的三类历史根因——
//     ① 定位锚失效（收纳态 btnTheme display:none → 几何 0）：弹窗自带居中/遮罩，不需要锚点；
//     ② 同一次点击穿透到 document 级「点浮层外即关」把刚开的面板关掉（⋯ 代理 / chip 重绘两种触发）；
//     ③ 面板内点 chip → renderThemePanel() 重建卡片 → 被点的 e.target 从文档 detach →
//        document 监听里的 contains(e.target) 翻假 → 面板被自己关掉（用户反馈的「点主题闪退」）。
//   ★ 红线（沿用本项目 openHistoryPanel 的既有约定）：openModal 不可嵌套；closeModal 会清空
//     #modal-body → 面板内 DOM 引用一律**不缓存于模块顶层**，改由 themePanelHost 随开关生灭；
//     弹层定宽（size:'l'）+ 内容区自带 max-height 内部滚动（.theme-wrap）。
function openThemePanel() {
  if (themePanelOpen()) return; // 已开着：不重复 openModal（共享单例弹层不可嵌套）
  tocPanelEl.classList.add('hidden');
  hideInsertPanel();
  const host = document.createElement('div');
  host.className = 'theme-wrap';
  themePanelHost = host;
  renderThemePanel(); // 先把内容灌进宿主，再交给 openModal appendChild（避免首帧空壳）
  openModal({ title: '主题与外观', size: 'l', body: host, hideOk: true, cancelText: '关闭' })
    .then(() => { themePanelHost = null; }); // 弹层结算 → 释放宿主引用（#modal-body 已被清空）
}
function closeThemePanel() {
  if (themePanelOpen()) closeModal(null);
}
btnTheme.addEventListener('click', (e) => {
  e.stopPropagation();
  openThemePanel();
});

mqDark.addEventListener('change', () => {
  if (settings.theme === 'auto') {
    applyTheme();
    if (themePanelOpen()) renderThemePanel();
  }
});

// ===== 字号 / 行距 =====
function applyTypography() {
  document.documentElement.style.setProperty('--reader-fs', settings.fontSize + 'px');
  document.documentElement.style.setProperty('--reader-lh', settings.lineHeight);
}

// ===== 字体槽（02 §2.4：最终值 = 用户手动设置 > 主题预设 > 出厂默认）=====
// 与 --reader-fs 同构：JS 单点计算，inline 写在 html 上，body[data-theme] 不写字体声明。
// 界面字体槽（--font-ui）不开放切换（产品决策），等宽槽固定系统栈。
function effectiveFontPreset() {
  return THEME_FONT_PRESETS[effectiveTheme()] || THEME_FONT_PRESETS.paper;
}
function resolvedBodyFont() {
  if (settings.fontBody === 'serif' || settings.fontBody === 'kai' || settings.fontBody === 'ui') {
    return settings.fontBody;
  }
  return effectiveFontPreset().font;
}
function applyFontSlots() {
  const f = resolvedBodyFont();
  document.documentElement.style.setProperty('--font-body', 'var(--font-' + f + ')');
  // 标题槽跟随正文槽联动（02 §2.2）。正文=思源宋体为静态 Regular（02 §2.1 降级阶梯②），
  // 标题回落界面族保持真实字重；正文=文楷（静态 400）时标题同文楷且不催粗体。
  const head = f === 'serif' ? 'ui' : f;
  document.documentElement.style.setProperty('--font-head', 'var(--font-' + head + ')');
  document.documentElement.style.setProperty('--font-head-weight', f === 'kai' ? '400' : '600');
}

// ===== 阅读形式应用（02 §3）：行宽 / 栏数 / 纸张 / 模式 =====
function resolvedContentWidth() {
  if (CONTENT_WIDTHS.includes(settings.contentWidth)) return settings.contentWidth;
  return effectiveFontPreset().width; // null = 跟随主题预设（出厂解析值 720/640）
}
function applyContentWidth() {
  const w = resolvedContentWidth();
  // 满幅档在消费式 min() 下即 100%-64px（永不溢出）
  document.documentElement.style.setProperty('--content-max', w === 'full' ? '9999px' : w + 'px');
}
function resolvedPaper() {
  if (typeof settings.paperCenter === 'boolean') return settings.paperCenter;
  return !!effectiveFontPreset().paper; // null = 跟随主题（传统色谱默认开）
}
function applyPaper() {
  document.body.dataset.paper = resolvedPaper() ? 'on' : 'off';
}
function columnsAvailable() {
  return readerEl.clientWidth >= COLS_MIN_WIDTH;
}
function applyColumns() {
  const on = settings.columns === 2 && settings.readerMode !== 'paged' && columnsAvailable();
  document.body.dataset.columns = on ? '2' : '1';
  syncStatusButtons();
}
function applyReading() {
  applyContentWidth();
  applyColumns();
  applyPaper();
  updatePageIndicator();
}
function setReaderMode(m) {
  if ((m !== 'scroll' && m !== 'paged') || m === settings.readerMode) return;
  settings.readerMode = m;
  const patch = { readerMode: m };
  if (m === 'paged' && settings.columns === 2) {
    // 互斥（02 §3.3）：切翻页自动关双栏 + toast，禁止静默失败
    settings.columns = 1;
    patch.columns = 1;
    toast('翻页模式不支持双栏，已切回单栏');
  }
  persist(patch);
  applyReading();
  renderThemePanel();
}
function setColumns(n) {
  if (n !== 1 && n !== 2) return;
  if (n === 2) {
    if (settings.readerMode === 'paged') {
      toast('翻页模式不支持双栏', true);
      syncStatusButtons();
      return;
    }
    if (!columnsAvailable()) {
      toast('阅读区宽度不足（需 ≥824px），无法开启双栏');
      syncStatusButtons();
      return;
    }
  }
  settings.columns = n;
  persist({ columns: n });
  applyColumns();
  renderThemePanel();
}
function setContentWidth(w) {
  if (!CONTENT_WIDTHS.includes(w)) return;
  settings.contentWidth = w;
  persist({ contentWidth: w });
  applyContentWidth();
  updatePageIndicator();
  renderThemePanel();
}
function setPaperCenter(v) {
  if (settings.readerMode === 'paged') {
    // 语义转换置灰（02 §3.3）：翻页即整页纸张
    toast('翻页模式下始终整页显示', true);
    return;
  }
  settings.paperCenter = v;
  persist({ paperCenter: v });
  applyPaper();
  renderThemePanel();
  updatePageIndicator();
  toast(v ? '纸张居中已开启' : '纸张居中已关闭');
}
// 阅读形式生效态自检：把当前「维度 → 实际生效值」回报给用户，
// 避免再出现「点了没反应但也不知道为什么」的黑盒体验（02 §7.4 可见性要求）。
function reportReadingState() {
  if (isWritable()) {
    toast('阅读形式仅在预览视图下生效，先切到预览', true);
    return;
  }
  if (!currentRel) {
    toast('先打开一篇文档再调整阅读形式', true);
    return;
  }
  const w = resolvedContentWidth();
  const wLabel = w === 'full' ? '整宽' : w + 'px';
  const parts = [
    '翻页 ' + (settings.readerMode === 'paged' ? '开' : '关'),
    '行宽 ' + wLabel,
    '栏数 ' + (document.body.dataset.columns === '2' ? '双栏' : '单栏'),
  ];
  if (settings.readerMode !== 'paged') parts.push('纸张居中 ' + (resolvedPaper() ? '开' : '关'));
  toast('当前生效：' + parts.join(' · '));
}
function setTypewriter(v) {
  settings.typewriter = v;
  persist({ typewriter: v });
  if (v) toast('打字机定位已开启（仅编辑模式生效）');
}
// 重置链（02 §3.2.7）：per-维度覆盖回归「跟随主题」并立即应用当前主题预设
function resetThemeTypography(scope) {
  const patch = {};
  if (scope === 'font' || scope === 'all') {
    settings.fontBody = null;
    patch.fontBody = null;
  }
  if (scope === 'reader' || scope === 'all') {
    settings.contentWidth = null;
    settings.paperCenter = null;
    patch.contentWidth = null;
    patch.paperCenter = null;
  }
  persist(patch);
  applyFontSlots();
  applyReading();
  toast('已恢复跟随主题');
  renderThemePanel();
}
el('btn-fs-inc').addEventListener('click', () => {
  settings.fontSize = Math.min(FONT_MAX, settings.fontSize + 1);
  applyTypography();
  persist({ fontSize: settings.fontSize });
});
el('btn-fs-dec').addEventListener('click', () => {
  settings.fontSize = Math.max(FONT_MIN, settings.fontSize - 1);
  applyTypography();
  persist({ fontSize: settings.fontSize });
});
el('btn-lh').addEventListener('click', () => {
  const idx = LINE_HEIGHTS.indexOf(settings.lineHeight);
  settings.lineHeight = LINE_HEIGHTS[(idx + 1) % LINE_HEIGHTS.length];
  applyTypography();
  persist({ lineHeight: settings.lineHeight });
});

// ===== 阅读背景（§14.2）=====
// 图片经主进程读为 dataURL（CSP img-src 含 data:，零 CSP 改动；file:// 走 IPC 兜底，D12 预案）
const BG_OPACITY = { light: { min: 5, max: 30 }, dark: { min: 5, max: 15 } }; // 不透明度按主题明暗分档
const BG_OPACITY_DEFAULT = 12;
let bgDataUrl = '';
let bgMeta = null;            // { name, size }
let bgInvalidToasted = false; // 路径失效 toast 每会话只提示一次
let bgHideTimer = null;

function isDarkTheme() {
  const t = THEME_MAP[effectiveTheme()];
  return !!(t && t.dark);
}
function bgRange() {
  return isDarkTheme() ? BG_OPACITY.dark : BG_OPACITY.light;
}
function bgSettings() {
  if (!settings.readingBg || typeof settings.readingBg !== 'object') {
    settings.readingBg = { path: null, enabled: false, opacity: BG_OPACITY_DEFAULT, blur: 0 };
  }
  const b = settings.readingBg;
  if (typeof b.blur !== 'number') b.blur = 0;
  if (typeof b.opacity !== 'number') b.opacity = BG_OPACITY_DEFAULT;
  return b;
}
function persistBg() {
  const b = bgSettings();
  persist({ readingBg: { path: b.path, enabled: b.enabled, opacity: b.opacity, blur: b.blur } });
}
// 切主题超出该档上限时 clamp（§14.2 持久化条）
function clampBgOpacity() {
  const b = bgSettings();
  const r = bgRange();
  const c = Math.max(r.min, Math.min(r.max, Math.round(b.opacity || BG_OPACITY_DEFAULT)));
  if (c !== b.opacity) { b.opacity = c; persistBg(); }
  return c;
}
// 同步渲染：依据 enabled/path/bgDataUrl 落层。不做提示、不写盘（状态变更由调用方负责）。
function applyBackground() {
  const b = bgSettings();
  clearTimeout(bgHideTimer);
  const on = b.enabled && b.path && bgDataUrl;
  if (!on) {
    // 关闭：200ms 淡出后从 DOM 移除（走查 A5：非 opacity 0 常驻）
    bgLayerEl.classList.remove('show');
    bgLayerEl.style.opacity = '0';
    document.body.dataset.bgImage = 'off';
    bgHideTimer = setTimeout(() => {
      if (!(bgSettings().enabled && bgSettings().path && bgDataUrl)) {
        bgLayerEl.classList.add('hidden');
        bgLayerEl.style.backgroundImage = '';
      }
    }, 220);
    return;
  }
  const opacity = clampBgOpacity();
  document.body.dataset.bgImage = 'on';
  bgLayerEl.classList.remove('hidden');
  bgLayerEl.style.backgroundImage = 'url("' + bgDataUrl + '")';
  bgLayerEl.style.filter = b.blur > 0 ? 'blur(' + b.blur + 'px)' : 'none';
  bgLayerEl.style.opacity = String(opacity / 100);
  setTimeout(() => { if (bgSettings().enabled) bgLayerEl.classList.add('show'); }, 20);
}
async function loadBgData() {
  const b = bgSettings();
  if (!b.path) { bgDataUrl = ''; bgMeta = null; return false; }
  try {
    // 传已有路径 = 只读回 dataUrl，不弹对话框（同通道复用）
    const r = await window.api.pickBackground(b.path);
    if (r && r.ok && r.dataUrl) { bgDataUrl = r.dataUrl; bgMeta = { name: r.name, size: r.size }; return true; }
  } catch (_) { /* 兜底见下 */ }
  bgDataUrl = ''; bgMeta = null;
  return false;
}
// 异步编排：载入数据 → 渲染；失效则置空 + 关开关 + toast（静默回纯色）
async function refreshBackground() {
  const b = bgSettings();
  if (b.enabled && b.path) {
    const okData = await loadBgData();
    if (!okData && !bgInvalidToasted) {
      bgInvalidToasted = true;
      b.enabled = false; b.path = null; bgDataUrl = '';
      persistBg();
      toast('背景图片已失效，已恢复纯色', true);
    }
  } else {
    bgDataUrl = ''; bgMeta = null;
  }
  applyBackground();
}
async function pickReadingBg() {
  const r = await window.api.pickBackground();
  if (!r || !r.ok) return; // 用户取消静默
  bgDataUrl = r.dataUrl || '';
  bgMeta = { name: r.name, size: r.size };
  const b = bgSettings();
  b.path = r.path;
  b.enabled = true;
  clampBgOpacity();
  persistBg();
  applyBackground();
  if (themePanelOpen()) renderThemePanel();
}
function toggleReadingBg(v) {
  const b = bgSettings();
  if (v && !b.path) { pickReadingBg(); return; } // 未选图先引导选图
  b.enabled = !!v;
  persistBg();
  applyBackground();
  if (themePanelOpen()) renderThemePanel();
}
function clearReadingBg() {
  const b = bgSettings();
  b.path = null; b.enabled = false;
  bgDataUrl = ''; bgMeta = null; bgInvalidToasted = false;
  persistBg();
  applyBackground();
  if (themePanelOpen()) renderThemePanel();
}
function setBgOpacity(v) {
  const b = bgSettings();
  b.opacity = Math.max(bgRange().min, Math.min(bgRange().max, Math.round(v)));
  persistBg();
  applyBackground();
}
function setBgBlur(v) {
  const b = bgSettings();
  b.blur = Math.max(0, Math.min(20, Math.round(v)));
  persistBg();
  applyBackground();
}
// 滑杆行控件（复用 reader-row 心智；range 走 accent-color 变量）
function rangeRow(label, min, max, step, value, unit, onInput) {
  const row = document.createElement('div');
  row.className = 'bg-slider-row';
  const lb = document.createElement('span');
  lb.className = 'lb';
  lb.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min); input.max = String(max); input.step = String(step); input.value = String(value);
  const val = document.createElement('span');
  val.className = 'val';
  val.textContent = value + unit;
  input.addEventListener('input', () => {
    const v = Number(input.value) || 0;
    val.textContent = v + unit;
    onInput(v);
  });
  row.appendChild(lb); row.appendChild(input); row.appendChild(val);
  return row;
}
function linkBtn(text, onClick) {
  const b = document.createElement('button');
  b.className = 'link-btn';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

// ===== 编辑同步预览（§14.3）=====
const PREVIEW_MIN_WIDTH = 720; // 阅读区 < 720px（约窗宽 < 1040px）自动关预览
let previewTimer = null;
let previewSeq = 0;
let previewWidthToasted = false;
function previewAvailable() {
  return readerEl.clientWidth >= PREVIEW_MIN_WIDTH;
}
function enforcePreviewWidth() {
  if (settings.previewOn && !previewAvailable()) {
    settings.previewOn = false;
    persist({ previewOn: false });
    if (!previewWidthToasted) { previewWidthToasted = true; toast('窗口过窄，预览已暂时关闭'); }
    return true;
  }
  return false;
}
function applyPreview() {
  enforcePreviewWidth();
  const want = isRichEdit() && !!settings.previewOn && previewAvailable();
  document.body.dataset.preview = want ? 'on' : 'off';
  previewPaneEl.classList.toggle('hidden', !want);
  btnPreview.classList.toggle('hidden', !isRichEdit()); // 仅编辑模式显示（与「保存」同规则）
  btnPreview.classList.toggle('active', !!settings.previewOn && isRichEdit());
  btnPreview.title = previewAvailable()
    ? '编辑同步预览（Ctrl+Shift+P）'
    : '窗口过窄，预览不可用（需阅读区 ≥720px）';
  if (want) schedulePreviewRender(100);
  applyMindmapDual(); // v2.5 R7：模式变化联动脑图对照（阅读态自动收起）
  applyAiNarrow();    // v2.16 M5-b1 C3：预览分栏开关改变正文栏宽 → 重判窄窗
}
function schedulePreviewRender(delay) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, delay === undefined ? 300 : delay); // 输入停止 300ms（§14.3 防抖）
}
// ============================================================================
// v2.13 · mermaid 图/码切换（预览态 + 阅读态共用）
//   · 懒加载：首个 mermaid 块才注入本地 lib/mermaid/mermaid.min.js（不进 index.html → 不拖慢启动）。
//     CSP 无 script-src → 回落 default-src 'self'，同源本地路径放行（与 lib/markmap / lib/echarts 同款）。
//   · 幂等：每块以 data-mmd="1" 标记，重复增强（预览重渲 / 切文档）不会重复包裹。
//   · 失败回退：解析/渲染异常 → 停在「码」视图 + 块内灰字提示；**绝不留白块、绝不抛未捕获异常**。
//   · 视图偏好跨重渲保持：预览防抖重渲会整块重建 DOM，故用户选的「图/码」按**源码文本**记忆
//     （mermaidViewPref），重渲后回放；两枚按钮走 mermaidUserSetView 写偏好。见下方 mermaidViewPref 注释。
//   · 主题切换不重渲 mermaid（已渲染 SVG 保持原样）—— 可接受，本轮不做重渲。
//   · 导出 HTML / PDF 链路不增强（保持源码原样），本轮不做。
// ============================================================================
let mermaidLoadPromise = null; // 单例：并发多块共用同一次脚本注入，避免重复 <script>
let mermaidSeq = 0;            // mermaid.render 唯一 id 序号（防 id 冲突）
const MERMAID_LIB_SRC = 'lib/mermaid/mermaid.min.js';
// v2.13 修（真缺陷）：视图偏好 —— 按 mermaid **源码文本**记忆 'code' | 'graph'。
//   预览态每次防抖重渲都执行 `previewPaneEl.innerHTML = html`，把 .md-mermaid-wrap 整块 DOM 重建，
//   data-mmd / .is-code 随之丢失；**视图状态不能靠 DOM 存活**，只能按源码文本记忆、重渲后回放。
//   上限 200 条，超出整表清空（防长会话无界增长）。
const MERMAID_VIEW_PREF_MAX = 200;
const mermaidViewPref = new Map();

function mermaidEnsureLib() {
  if (mermaidLoadPromise) return mermaidLoadPromise;
  mermaidLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = MERMAID_LIB_SRC;
    s.async = true;
    s.onload = () => {
      try {
        const M = window.mermaid || globalThis.mermaid;
        if (!M || typeof M.render !== 'function') throw new Error('mermaid 未挂载');
        if (typeof M.initialize === 'function') {
          // 渲染时机由我们控制：**必须** startOnLoad:false，否则 mermaid 会自行扫描 DOM 抢先渲染。
          //   securityLevel:'strict' —— 收敛 click/链接能力；theme:'neutral' —— 中性底色。
          //   suppressErrorRendering:true —— 关掉 mermaid「把错误图画进 body」的默认行为，
          //   否则解析失败会在文档末尾留一块杂散错误 SVG（我们的回退才是唯一错误 UI）。
          M.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'neutral', suppressErrorRendering: true });
        }
        resolve(M);
      } catch (e) { reject(e); }
    };
    s.onerror = () => reject(new Error('mermaid 脚本加载失败'));
    document.head.appendChild(s);
  });
  return mermaidLoadPromise;
}

// mermaid 会在渲染期间往 body 塞临时节点（#<id> / #d<id>）；成功后自行移除、失败时常残留 → 兜底清理。
function mermaidCleanupTemp(rid) {
  [rid, 'd' + rid].forEach((x) => {
    const n = document.getElementById(x);
    if (n && !n.closest('.md-mermaid-wrap')) { try { n.remove(); } catch (_) {} }
  });
}

function mermaidSetView(wrap, view) {
  const isGraph = view !== 'code';
  wrap.classList.toggle('is-code', !isGraph);
  wrap.dataset.mmdView = isGraph ? 'graph' : 'code'; // 当前视图的唯一可读真源（不必去问 Map）
  const btns = wrap.querySelectorAll('.md-mermaid-btn');
  for (let i = 0; i < btns.length; i++) {
    btns[i].setAttribute('aria-pressed', (btns[i].textContent === (isGraph ? '图' : '码')) ? 'true' : 'false');
  }
}

// 用户**主动**切视图：写偏好（按源码文本）+ 立即应用。两枚按钮必须走它，不许直接调 mermaidSetView
//   ——否则预览重渲后用户的选择被吞掉。
function mermaidUserSetView(wrap, view) {
  const src = wrap.dataset.mmdSrc || '';
  if (src) {
    if (mermaidViewPref.size > MERMAID_VIEW_PREF_MAX) mermaidViewPref.clear();
    mermaidViewPref.set(src, view);
  }
  mermaidSetView(wrap, view);
}

function mermaidRenderBlock(wrap) {
  const pre = wrap.querySelector('pre.md-mermaid');
  const code = pre ? pre.querySelector('code') : null;
  const src = (code || pre) ? (code || pre).textContent : '';
  const graph = wrap.querySelector('.md-mermaid-graph');
  const err = wrap.querySelector('.md-mermaid-err');
  if (!graph || graph.dataset.done === '1') return; // 幂等：已渲染不重渲
  graph.dataset.done = '1';
  const rid = 'mmd' + (++mermaidSeq);
  mermaidEnsureLib()
    .then((M) => Promise.resolve(M.render(rid, src)).then((out) => (out && out.svg) || ''))
    .then((svg) => {
      if (!svg) throw new Error('空 SVG');
      graph.innerHTML = svg;
      if (err) err.hidden = true;
      // ★ 条件式：异步渲染回来时**不得顶掉**用户已选的码视图（旧实现硬编码 'graph'，会吞掉选择）
      if (wrap.dataset.mmdView !== 'code') mermaidSetView(wrap, 'graph');
    })
    .catch((e) => {
      // 失败回退：停在「码」视图 + 灰字错误行（绝不白块 / 绝不抛未捕获）
      graph.dataset.done = '0';
      mermaidSetView(wrap, 'code');
      if (err) { err.hidden = false; err.textContent = '图表渲染失败：' + ((e && e.message) || '未知错误'); }
    })
    .then(() => mermaidCleanupTemp(rid));
}

function mermaidEnhanceBlock(pre) {
  const wrap = document.createElement('div');
  wrap.className = 'md-mermaid-wrap';
  wrap.dataset.mmd = '1';
  pre.dataset.mmd = '1'; // 幂等标记挂在被选中节点上

  const bar = document.createElement('div');
  bar.className = 'md-mermaid-bar';
  const bCode = document.createElement('button');
  bCode.type = 'button';
  bCode.className = 'md-mermaid-btn';
  bCode.textContent = '码';
  bCode.setAttribute('aria-pressed', 'false');
  const bGraph = document.createElement('button');
  bGraph.type = 'button';
  bGraph.className = 'md-mermaid-btn';
  bGraph.textContent = '图';
  bGraph.setAttribute('aria-pressed', 'true');
  bCode.addEventListener('click', () => mermaidUserSetView(wrap, 'code'));
  bGraph.addEventListener('click', () => mermaidUserSetView(wrap, 'graph'));
  bar.appendChild(bCode);
  bar.appendChild(bGraph);

  const graph = document.createElement('div');
  graph.className = 'md-mermaid-graph';
  const err = document.createElement('div');
  err.className = 'md-mermaid-err';
  err.hidden = true;

  // 记下本块源码（视图偏好的键）——预览重渲整块重建后据此回放用户选择
  const srcEl = pre.querySelector('code') || pre;
  wrap.dataset.mmdSrc = String(srcEl.textContent || '').trim();

  // 原位包裹：原 <pre class="md-mermaid">（含 <code class="language-mermaid">）保留为「码」视图
  pre.parentNode.insertBefore(wrap, pre);
  wrap.appendChild(bar);
  wrap.appendChild(graph);
  wrap.appendChild(pre);
  wrap.appendChild(err);

  mermaidSetView(wrap, 'graph'); // 默认视图 = 图
  // 回放：用户此前对**同一段源码**选过「码」→ 重渲后仍停在码视图（否则继续敲字就会被吞回图）
  if (mermaidViewPref.get(wrap.dataset.mmdSrc) === 'code') mermaidSetView(wrap, 'code');
  mermaidRenderBlock(wrap);
}

function enhanceMermaid(root) {
  if (!root || !root.querySelectorAll) return;
  const blocks = root.querySelectorAll('pre.md-mermaid');
  for (let i = 0; i < blocks.length; i++) {
    const pre = blocks[i];
    if (pre.dataset && pre.dataset.mmd === '1') continue; // 幂等
    try { mermaidEnhanceBlock(pre); } catch (_) { /* 增强失败不影响正文其他内容 */ }
  }
}

// ===== v3.0 批 9b-1（REQ-2506）：素材视频预览增强 =====
// 主进程 renderMarkdown 把 `素材/` 顶层目录下的 mp4/webm/mov 直接渲染成
//   <figure class="md-video"><video controls preload="metadata" src="file:///…">…
//   <div class="md-video-fb" hidden>…失败提示 + 用系统播放器打开</div></figure>
// 本函数只做两件纯 DOM 的事（零 fs / 零路径拼接，IO 一律回主进程）：
//   ① video 的 error → 把失败提示**显形**（产品要求：播不了要有可见提示，不是静默黑框）；
//      loadedmetadata / canplay → 收起提示（同一个块被重复增强时幂等）。
//   ② 「用系统播放器打开」→ 既有 storyboard:openOutput 通道（渲染层不自己拼库内路径、
//      不自己起 shell：那会绕过 safeJoin 收口与 host 的审批闸门）。
// ★ CSP 无 'unsafe-inline'：这里一个内联 handler 都没有，全 addEventListener。
/** `素材/S01-山巅月下/clip.mp4` → { entry:'S01-山巅月下', name:'clip.mp4' }；不是素材两段路径 → null */
function sbVideoSplitRel(rel) {
  const segs = String(rel || '').split('/').filter(Boolean);
  if (segs.length < 3) return null;
  if (segs[0] !== '素材') return null;
  return { entry: segs[segs.length - 2], name: segs[segs.length - 1] };
}

function enhanceMdVideo(root) {
  if (!root || !root.querySelectorAll) return;
  const figs = root.querySelectorAll('figure.md-video');
  for (let i = 0; i < figs.length; i++) {
    const fig = figs[i];
    const video = fig.querySelector('video');
    const fb = fig.querySelector('.md-video-fb');
    if (!video || !fb) continue;
    const showFb = () => { try { fb.hidden = false; } catch (_) { } };
    const hideFb = () => { try { fb.hidden = true; } catch (_) { } };
    if (video.dataset && video.dataset.mdVideoBound !== '1') {
      video.dataset.mdVideoBound = '1';
      video.addEventListener('error', showFb);
      video.addEventListener('stalled', showFb);
      video.addEventListener('loadedmetadata', hideFb);
      video.addEventListener('canplay', hideFb);
    }
    // 增强挂载前就已经失败（error 事件早于监听器）：补一次即时判定
    if (video.error) showFb();
    const btn = fig.querySelector('.md-video-open');
    if (btn && btn.dataset && btn.dataset.mdVideoBound !== '1') {
      btn.dataset.mdVideoBound = '1';
      btn.addEventListener('click', async () => {
        const info = sbVideoSplitRel(btn.getAttribute('data-md-video-src'));
        if (!info) { toast('素材路径不合法，无法定位文件', true); return; }
        let r = null;
        try {
          r = await window.api.storyboardOpenOutput({ libId: activeLibId, rel: info.entry, name: info.name });
        } catch (e) { r = { ok: false, message: (e && e.message) || String(e) }; }
        if (!r || !r.ok) toast('打开失败：' + ((r && r.message) || '未知错误'), true);
      });
    }
  }
}

// ===== v3.0 批 9b-2（REQ-2507）：分镜卡「产出」区的「生成提示词」入口 =====
// 形态：`### 产出` 标题下面插一条工具条（适配器下拉 + 生成按钮 + 成本提示一句话）。
// ★ 为什么在渲染层做 DOM 增强，而不是改 main.js 的 renderMarkdown：
//   渲染产物是**四链路共用**（阅读 / 编辑预览 / 导出 HTML / 导出 PDF）。把交互按钮塞进渲染产物会
//   同时污染导出物（导出的 HTML 与 PDF 里会印着一个点了没反应的按钮）。渲染层增强只在有 DOM 的
//   两个视图里生效，导出链路一个字节都不动。
// ★ 分镜名从 DOM 标题取：`### 产出` 属于**最近的前一个 `#`/`##`**（分镜卡里 `##` 是卡边界）。
// ★ 执行走 runPageTool（全页唯一的页面发起工具执行入口）：它临时接管 ai:tool 路由，
//   审批卡的 await 事件才不会被丢弃。**这里不许自己碰 aiToolHandler / 不许自己 aiToolResetRound()**
//   （接管代码只此一处，_check_v213_toolui A3 把复位调用数钉成 4）。
// ★ CSP 无 'unsafe-inline'：全 addEventListener，一个内联 handler 都不写。

/** 扫出预览/阅读区里所有「产出」子段标题 → [{ head, name }]（name = 所属分镜卡名） */
function sbOutputEntries(root) {
  if (!root || !root.querySelectorAll) return [];
  const heads = root.querySelectorAll('h1, h2, h3, h4, h5, h6');
  const out = [];
  let card = '';
  for (let i = 0; i < heads.length; i++) {
    const h = heads[i];
    const text = String(h.textContent || '').trim();
    const lv = Number(String(h.tagName || '').replace(/[^0-9]/g, '')) || 6;
    if (lv <= 2) { card = text; continue; }        // `#` / `##` = 卡边界（卡名）
    if (text === SB_OUTPUT_HEAD && card) out.push({ head: h, name: card });
  }
  return out;
}

/** 生成工具条（适配器下拉 + 按钮 + 成本提示）：一个 `### 产出` 一条 */
function sbGenerateBar(name) {
  const bar = document.createElement('div');
  bar.className = 'sb-gen';
  const sel = document.createElement('select');
  sel.className = 'sb-gen-adapter';
  sel.setAttribute('aria-label', '选择平台适配器');
  for (const a of listAdapters()) {
    const o = document.createElement('option');
    o.value = a.key;
    o.textContent = a.label;
    if (a.gen && a.gen.mode === 'copy') o.textContent += '（复制提示词）';
    sel.appendChild(o);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sb-gen-btn';
  btn.textContent = '生成提示词';
  const hint = document.createElement('span');
  hint.className = 'sb-gen-hint';
  hint.textContent = '会先弹审批卡；本步只编译提示词，不产生费用';
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = '等待审批…';
    const reset = () => { btn.disabled = false; btn.textContent = '生成提示词'; };
    runPageTool(
      () => (window.api && typeof window.api.storyboardEnsureDir === 'function')
        ? window.api.storyboardEnsureDir({ libId: activeLibId, rel: name, adapter: sel.value })
        : Promise.resolve(null),
      (r) => {
        reset();
        if (!r) { toast('生成失败：没有拿到返回（接口未就绪）', true); return; }
        if (r.denied) { toast('已取消生成（未获得授权，未创建目录）'); return; }
        const gen = (r.data && r.data.generate) || null;
        if (!r.ok || !gen) { toast('生成失败：' + ((r && r.message) || '未知原因'), true); return; }
        if (!gen.ok) {
          // 能力边界（裁决 B9-7）照实说：不要伪装成「失败了请重试」，那是另一种撒谎
          if (gen.code === 'NOT_IMPLEMENTED') {
            toast('该平台的 API 接入尚未实现：本版只提供提示词编译（未产生任何费用）', true);
            return;
          }
          toast('生成失败：' + (gen.message || '未知原因'), true);
          return;
        }
        sbShowPrompt(name, gen);
      },
      (err) => { reset(); toast('生成失败：' + ((err && err.message) || err), true); }
    );
  });
  bar.appendChild(sel);
  bar.appendChild(btn);
  bar.appendChild(hint);
  return bar;
}

/** 提示词弹层：可读、可复制、成本与下一步原样呈现（成本说明是 REQ-2507 的验收项，不许在这里删） */
function sbShowPrompt(name, gen) {
  const wrap = document.createElement('div');
  wrap.className = 'sb-prompt';
  const ta = document.createElement('textarea');
  ta.className = 'sb-prompt-text';
  ta.readOnly = true;
  ta.rows = 12;
  ta.spellcheck = false;
  ta.value = String((gen && gen.prompt) || '');
  wrap.appendChild(ta);
  const cost = document.createElement('div');
  cost.className = 'sb-prompt-note';
  cost.textContent = '成本：' + String((gen && gen.costNote) || '（工具未返回成本说明）');
  wrap.appendChild(cost);
  if (gen && gen.next) {
    const nx = document.createElement('div');
    nx.className = 'sb-prompt-note';
    nx.textContent = '下一步：' + String(gen.next);
    wrap.appendChild(nx);
  }
  if (gen && Array.isArray(gen.warnings) && gen.warnings.length) {
    const ul = document.createElement('ul');
    ul.className = 'sb-prompt-warn';
    for (const w of gen.warnings) {
      const li = document.createElement('li');
      li.textContent = String(w);
      ul.appendChild(li);
    }
    wrap.appendChild(ul);
  }
  const bar = document.createElement('div');
  bar.className = 'sb-prompt-bar';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'sb-prompt-copy';
  copy.textContent = '复制提示词';
  copy.addEventListener('click', () => {
    // preload 里只有 officeClipboardHtml（且是**读**），没有写剪贴板通道 → 走选区 + execCommand。
    // 失败就给「手动全选」的明确指引，绝不假装已复制（假的成功比失败更浪费时间）。
    let ok = false;
    try { ta.focus(); ta.select(); ok = document.execCommand('copy'); } catch (_) { ok = false; }
    toast(ok ? '提示词已复制' : '复制失败：请手动全选（Ctrl/⌘ + A）后复制', !ok);
  });
  bar.appendChild(copy);
  wrap.appendChild(bar);
  openModal({ title: '生成提示词 · ' + (name || '分镜'), body: wrap, hideOk: true, cancelText: '关闭', wide: true });
  try { ta.focus(); } catch (_) { }
}

/** 增强入口（幂等）：给每个「产出」标题后插一条工具条 */
function enhanceSbGenerate(root) {
  let entries = [];
  try { entries = sbOutputEntries(root); } catch (_) { entries = []; }
  for (const one of entries) {
    const h = one.head;
    if (h.dataset && h.dataset.sbGenBound === '1') continue;
    if (h.dataset) h.dataset.sbGenBound = '1';
    try { h.parentNode.insertBefore(sbGenerateBar(one.name), h.nextSibling); } catch (_) { /* 结构异常不影响正文 */ }
  }
}

async function renderPreview() {
  if (document.body.dataset.preview !== 'on') return;
  const seq = ++previewSeq;
  const content = editorEl.value || '';
  // v2.10 D2：.txt 编辑双栏预览走纯文本分支（Markdown 语法不解析，与阅读态同口径）
  if (/\.txt$/i.test(currentRel || '')) {
    previewPaneEl.innerHTML = '';
    const pre = document.createElement('pre');
    pre.className = 'txt-view';
    pre.textContent = content;
    previewPaneEl.appendChild(pre);
    return;
  }
  let html = '';
  try {
    // v2.14 M1 修：透传 currentRel → 预览态相对图按文档目录解析（与阅读态同口径）
    const r = await window.api.previewFile(content, currentRel);
    if (r && r.ok) html = r.html || '';
  } catch (_) { html = ''; }
  if (seq !== previewSeq) return; // 渲染在途时新输入合并（取最新内容，不排队）
  const prevScroll = previewPaneEl.scrollTop; // v2.4 r3：重渲染后尽量保位
  previewPaneEl.innerHTML = html;
  // v2.13：mermaid 图/码增强（须在 buildPreviewMap 之前——增强同步完成块结构包裹，映射才拿到稳定块）
  enhanceMermaid(previewPaneEl);
  // v3.0 批 9b-1（REQ-2506）：素材视频的失败提示 / 系统播放器兜底（幂等，可与 mermaid 增强共存）
  enhanceMdVideo(previewPaneEl);
  // v3.0 批 9b-2（REQ-2507）：分镜卡「产出」区的「生成提示词」入口（幂等）
  enhanceSbGenerate(previewPaneEl);
  buildPreviewMap();
  previewSyncLock = 0;
  syncPreviewFromEditor(true); // 渲染后按编辑器位置重新对齐
  if (Math.abs(previewPaneEl.scrollTop - prevScroll) < 4) previewPaneEl.scrollTop = prevScroll;
}

// ===== v2.4 r3 编辑/预览滚动同频 =====
// 映射：预览顶层块 ↔ 源码行，按「归一化文本单调匹配」建锚点表；
// 同步：编辑器/预览滚动 → 相邻锚点线性插值出对侧位置；程序化滚动带 120ms 静默窗防回环。
let previewMap = [];   // [{ line, el }]（line = 源码行号 0 起，el = 预览块元素）
let previewSyncLock = 0;

function previewNorm(s) {
  return String(s).toLowerCase()
    .replace(/[\s#>*`\-|_[\]()!~]/g, '')
    .replace(/[“”"‘’，。；：？！、·…—'/]/g, '');
}
function buildPreviewMap() {
  previewMap = [];
  if (document.body.dataset.preview !== 'on') return;
  const norm = (editorEl.value || '').split('\n').map(previewNorm);
  let ptr = 0;
  for (const el of previewPaneEl.children) {
    const tEl = el.querySelector('li') || el; // 列表取第一项文本
    const key = previewNorm(tEl.textContent || '').slice(0, 30);
    if (!key) continue; // hr 等无文本块跳过
    let found = -1;
    for (let i = ptr; i < norm.length; i++) {
      if (norm[i].length < 3) continue; // 跳过空/过短行（--- 等）
      if (norm[i].includes(key) || (key.length > 6 && key.includes(norm[i].slice(0, 30)))) { found = i; break; }
    }
    if (found < 0) continue;
    ptr = found + 1; // 单调推进：同文本多次出现按顺序匹配
    previewMap.push({ line: found, el });
  }
}
function editorLineHeight() {
  const lh = parseFloat(getComputedStyle(editorEl).lineHeight);
  if (isFinite(lh) && lh > 0) return lh;
  return (parseFloat(getComputedStyle(editorEl).fontSize) || 16) * 1.6;
}
function previewTargetFor(line) {
  if (!previewMap.length) {
    // 无锚点（如纯代码文档）：按比例兜底
    const max = previewPaneEl.scrollHeight - previewPaneEl.clientHeight;
    const linesN = Math.max(1, (editorEl.value || '').split('\n').length - 1);
    return Math.max(0, line / linesN) * Math.max(0, max);
  }
  const tops = previewMap.map((m) => m.el.offsetTop);
  if (line <= previewMap[0].line) return Math.max(0, tops[0] - 12);
  const last = previewMap.length - 1;
  if (line >= previewMap[last].line) {
    const max = previewPaneEl.scrollHeight - previewPaneEl.clientHeight;
    return Math.max(tops[last] - 12, max);
  }
  for (let i = 0; i < last; i++) {
    if (line >= previewMap[i].line && line <= previewMap[i + 1].line) {
      const t = (line - previewMap[i].line) / Math.max(1, previewMap[i + 1].line - previewMap[i].line);
      return tops[i] + t * (tops[i + 1] - tops[i]) - 12;
    }
  }
  return null;
}
function syncPreviewFromEditor(force) {
  if (document.body.dataset.preview !== 'on') return;
  if (!force && Date.now() < previewSyncLock) return;
  const line = editorEl.scrollTop / editorLineHeight();
  const target = previewTargetFor(line);
  if (target == null) return;
  previewSyncLock = Date.now() + 120;
  previewPaneEl.scrollTop = Math.max(0, target);
}
function syncEditorFromPreview() {
  if (document.body.dataset.preview !== 'on') return;
  if (Date.now() < previewSyncLock || !previewMap.length) return;
  const st = previewPaneEl.scrollTop + 12;
  const tops = previewMap.map((m) => m.el.offsetTop);
  const linesN = Math.max(1, (editorEl.value || '').split('\n').length - 1);
  let line = null;
  if (st <= tops[0]) {
    line = tops[0] > 0 ? previewMap[0].line * (st / tops[0]) : 0;
  } else if (st >= tops[tops.length - 1]) {
    const max = previewPaneEl.scrollHeight - previewPaneEl.clientHeight;
    const tail = max > tops[tops.length - 1]
      ? (st - tops[tops.length - 1]) / Math.max(1, max - tops[tops.length - 1]) : 0;
    line = previewMap[previewMap.length - 1].line
      + tail * Math.max(0, linesN - previewMap[previewMap.length - 1].line);
  } else {
    for (let i = 0; i < tops.length - 1; i++) {
      if (st >= tops[i] && st < tops[i + 1]) {
        const t = (st - tops[i]) / Math.max(1, tops[i + 1] - tops[i]);
        line = previewMap[i].line + t * (previewMap[i + 1].line - previewMap[i].line);
        break;
      }
    }
  }
  if (line == null) return;
  previewSyncLock = Date.now() + 120;
  editorEl.scrollTop = line * editorLineHeight();
}
editorEl.addEventListener('scroll', syncPreviewFromEditor);
previewPaneEl.addEventListener('scroll', syncEditorFromPreview);
function togglePreview() {
  if (!previewAvailable()) { toast('窗口过窄，预览不可用（需阅读区 ≥720px）', true); return; }
  settings.previewOn = !settings.previewOn;
  persist({ previewOn: settings.previewOn });
  previewWidthToasted = false;
  if (settings.previewOn && mindmapDualOn) { mindmapDualOn = false; applyMindmapDual(); } // R7：与脑图对照互踢
  applyPreview();
  if (settings.previewOn) schedulePreviewRender(0);
}
btnPreview.addEventListener('click', (e) => {
  e.stopPropagation(); // 防 document 级「点空白关菜单」误触（v1.5.1 教训）
  togglePreview();
});

// ===== 状态栏日历时钟（§14.4）=====
const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
let clockLastKey = '';
function updateClock() {
  const now = new Date();
  const key = todayStr(now) + ' ' + now.getHours() + ':' + now.getMinutes();
  if (key === clockLastKey) return; // 分钟值变化才写 DOM（防无谓重排）
  clockLastKey = key;
  statusClockEl.textContent =
    todayStr(now) + ' 周' + WEEK_CN[now.getDay()] + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());
}
// 日历打点数据：当前激活库 items 的 date 聚合（独立函数，日记本后期可插拔数据源 §14.4/D14）
function getDayCounts() {
  const m = Object.create(null);
  for (const it of items) if (it.date) m[it.date] = (m[it.date] || 0) + 1;
  return m;
}
let calYear = 0, calMonth = 0, calFocusDay = '';
function openCalendar() {
  const now = new Date();
  calYear = now.getFullYear();
  calMonth = now.getMonth();
  calFocusDay = todayStr(now);
  renderCalendar();
  positionCalPanel();
  calPanelEl.classList.remove('hidden');
  playOpen(calPanelEl); // B4：浮层级淡入
  setOrigin(calPanelEl, statusClockEl);
  statusClockEl.classList.add('active');
}
function closeCalendar() {
  closeFloat(calPanelEl, () => { calPanelEl.innerHTML = ''; }); // B4：关闭动效统一收口
  statusClockEl.classList.remove('active');
}
function toggleCalendar() {
  if (calPanelEl.classList.contains('hidden')) openCalendar();
  else closeCalendar();
}
function positionCalPanel() {
  const r = statusClockEl.getBoundingClientRect();
  const w = calPanelEl.offsetWidth || 268;
  const h = calPanelEl.offsetHeight || 320;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  const top = Math.max(8, r.top - h - 8); // 锚定状态栏时钟上方
  calPanelEl.style.left = left + 'px';
  calPanelEl.style.top = top + 'px';
}
function shiftMonth(delta) {
  calMonth += delta;
  if (calMonth < 0) { calMonth = 11; calYear--; }
  else if (calMonth > 11) { calMonth = 0; calYear++; }
  renderCalendar();
}
function moveCalFocus(delta) {
  const cur = new Date(calFocusDay + 'T00:00:00');
  if (isNaN(cur.getTime())) return;
  const nd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + delta);
  calFocusDay = todayStr(nd);
  if (nd.getMonth() !== calMonth) { calMonth = nd.getMonth(); calYear = nd.getFullYear(); }
  renderCalendar();
}
function pickCalendarDay(ds) {
  closeCalendar();
  setDateFilter(ds); // 关面板 + 强制列表视图 + 按日过滤（§14.4 点日期 → 过滤闭环）
  statusClockEl.focus(); // 关闭后焦点归还时钟（04 §六）
}
function renderCalendar() {
  const counts = getDayCounts();
  const today = todayStr();
  const lib = libraries.find((l) => l.id === activeLibId);
  calPanelEl.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'cal-head';
  const prev = document.createElement('button');
  prev.textContent = '‹';
  prev.title = '上一月（PgUp）';
  prev.addEventListener('click', () => shiftMonth(-1));
  const title = document.createElement('span');
  title.className = 'cal-title';
  title.textContent = calYear + ' 年 ' + (calMonth + 1) + ' 月';
  const next = document.createElement('button');
  next.textContent = '›';
  next.title = '下一月（PgDn）';
  next.addEventListener('click', () => shiftMonth(1));
  head.appendChild(prev); head.appendChild(title); head.appendChild(next);
  calPanelEl.appendChild(head);
  const libNote = document.createElement('div');
  libNote.className = 'cal-lib';
  libNote.textContent = '摘抄：' + (lib ? lib.name : '—'); // 打点只反映当前库
  calPanelEl.appendChild(libNote);
  const grid = document.createElement('div');
  grid.className = 'cal-grid';
  for (const w of ['一', '二', '三', '四', '五', '六', '日']) {
    const wd = document.createElement('div');
    wd.className = 'cal-wd';
    wd.textContent = w;
    grid.appendChild(wd);
  }
  // 周一为第一列：getDay() 周日=0 → 偏移 (day+6)%7
  const first = new Date(calYear, calMonth, 1);
  const lead = (first.getDay() + 6) % 7;
  const start = new Date(calYear, calMonth, 1 - lead);
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ds = todayStr(d);
    const inMonth = d.getMonth() === calMonth;
    const cell = document.createElement('button');
    cell.className = 'cal-day'
      + (inMonth ? '' : ' out')
      + (ds === today ? ' today' : '')
      + (counts[ds] ? ' has-dot' : '') // 打点走 CSS ::after，不挂子节点
      + (ds === calFocusDay ? ' focus' : '');
    cell.textContent = String(d.getDate());
    cell.dataset.date = ds;
    cell.title = ds + (counts[ds] ? '（' + counts[ds] + ' 篇）' : '');
    cell.addEventListener('click', () => pickCalendarDay(ds));
    grid.appendChild(cell);
  }
  calPanelEl.appendChild(grid);
  const now = new Date();
  if (calYear !== now.getFullYear() || calMonth !== now.getMonth()) {
    const foot = document.createElement('div');
    foot.className = 'cal-foot';
    const back = document.createElement('button');
    back.textContent = '回到今天';
    back.addEventListener('click', () => { calYear = now.getFullYear(); calMonth = now.getMonth(); calFocusDay = todayStr(); renderCalendar(); });
    foot.appendChild(back);
    calPanelEl.appendChild(foot);
  }
}
statusClockEl.addEventListener('click', (e) => {
  e.stopPropagation(); // 防 document 级「点空白关面板」误关
  toggleCalendar();
});

// ===== v2.2 #11 沉浸全屏 =====
// 全屏态的「唯一可信来源」是主进程事件：F11 在主进程 before-input-event 拦截，按钮与 Esc 走 IPC，
// 三条路径最终都触发 enter-/leave-full-screen → 事件回推，渲染层只做展示与首次提示。
let isFullscreen = false;
function applyFullscreenState(on) {
  isFullscreen = !!on;
  statusFullscreenEl.classList.toggle('active', isFullscreen);
  statusFullscreenEl.title = isFullscreen ? '退出沉浸全屏（F11 / Esc）' : '沉浸全屏（F11）';
  // 首次进全屏一次性提示（settings 记 flag，之后不再打扰）
  if (isFullscreen && !settings.fullscreenHintShown) {
    settings.fullscreenHintShown = true;
    persist({ fullscreenHintShown: true });
    toast('按 F11 或 Esc 退出全屏');
  }
}
function toggleFullscreen() {
  try {
    if (window.api && typeof window.api.toggleFullscreen === 'function') window.api.toggleFullscreen();
  } catch (_) { /* 通道缺失静默 */ }
}
statusFullscreenEl.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleFullscreen();
});
try { if (window.api && typeof window.api.onFullscreenChanged === 'function') window.api.onFullscreenChanged(applyFullscreenState); } catch (_) {}

// ===== v2.2 #12 快捷键面板 =====
// 复用日历面板心智：单一数据源 SHORTCUTS 渲染，关闭三通道（Esc / 点外部 / 再点按钮）。
function openShortcuts() {
  renderShortcutPanel();
  // v2.7 D2：必须先显示再定位——旧顺序在 hidden 态测量，offsetHeight 恒为 0 → 落到 || 360 兜底，
  // 而面板实际高度更大时就从 top 向下溢出视口，盖住正文底部与状态栏（小窗口尤其明显）。
  shortcutPanelEl.classList.remove('hidden');
  positionShortcutPanel();
  playOpen(shortcutPanelEl); // B4：浮层级淡入
  setOrigin(shortcutPanelEl, statusShortcutsEl);
  statusShortcutsEl.classList.add('active');
}
function closeShortcuts() {
  closeFloat(shortcutPanelEl, () => { shortcutPanelEl.innerHTML = ''; }); // B4
  statusShortcutsEl.classList.remove('active');
}
function toggleShortcuts() {
  if (shortcutPanelEl.classList.contains('hidden')) openShortcuts();
  else closeShortcuts();
}
function positionShortcutPanel() {
  const r = statusShortcutsEl.getBoundingClientRect();
  const w = shortcutPanelEl.offsetWidth || 288;
  const maxH = Math.max(160, window.innerHeight - 56); // 状态栏 + 上下边距留白
  const h = Math.min(shortcutPanelEl.offsetHeight || 360, maxH);
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  let top = r.top - h - 8; // 优先贴在按钮上方
  if (top < 8) top = 8;    // 上方空间不足 → 贴顶；超高部分交给 CSS max-height + 内部滚动兜住
  shortcutPanelEl.style.left = left + 'px';
  shortcutPanelEl.style.top = top + 'px';
}
function renderShortcutPanel() {
  shortcutPanelEl.innerHTML = '';
  for (const g of SHORTCUTS) {
    const title = document.createElement('div');
    title.className = 'sc-group-title';
    title.textContent = g.group;
    shortcutPanelEl.appendChild(title);
    for (const it of g.items) {
      const row = document.createElement('div');
      row.className = 'sc-row';
      const label = document.createElement('span');
      label.className = 'sc-label';
      label.textContent = it.label;
      const keys = document.createElement('span');
      keys.className = 'sc-keys';
      for (const k of it.keys) {
        const kb = document.createElement('kbd');
        kb.className = 'kbd';
        kb.textContent = k;
        keys.appendChild(kb);
      }
      row.appendChild(label);
      row.appendChild(keys);
      shortcutPanelEl.appendChild(row);
    }
  }
}
statusShortcutsEl.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleShortcuts();
});

// ===== v2.3 B4 浮层/弹窗动效收口（06 §15.2.4）=====
// 开启：playOpen 重挂动画类（重挂即重放，避免页面加载时空放一次）；弹窗级 slow，浮层级 normal。
// 关闭：closeFloat 统一走 .is-closing（fast 档，修正 #2）；状态/Promise 同步先行，动画只管视觉。
// 环境无 AnimationEvent（探针/老内核）或减弱动效 → 直接隐藏，零等待（探针断言依赖同步可见性）。
// gen 计数：关闭动画进行中再次打开时旧关闭作废，防「新开的浮层被旧关闭藏掉」。
// ★ 自增纪律（v2.19 修）：只有**真发起一次新关闭**的调用（及 cancelClose 的真·新开）才配自增 __closeGen；
//   重入关闭（动画进行中再 closeFloat）**自增前即早返回、不得改 gen**，否则在飞的 finish 因 gen 失配而 return → 遮罩卡留。
function cancelClose(elm) {
  if (!elm) return;
  elm.__closing = false;
  elm.__closeGen = (elm.__closeGen || 0) + 1;
  elm.classList.remove('is-closing');
}
function playOpen(elm, slow) {
  if (!elm) return;
  cancelClose(elm);
  elm.classList.remove('anim-pop', 'anim-pop-slow');
  void elm.offsetWidth; // 强制 reflow 重启动画
  elm.classList.add(slow ? 'anim-pop-slow' : 'anim-pop');
}
/* v2.19_B8F_CLOSEFLOAT_BEGIN */
function closeFloat(elm, onDone, extraEls) {
  if (!elm) return;
  const extras = Array.isArray(extraEls) ? extraEls.filter(Boolean) : [];
  // 已关闭：幂等收尾（清 is-closing / 补 hidden / 清 extras / 调 onDone），**不占新 gen**。
  //   原实现依赖 finish() 跑这段；重排到 gen 自增之前后此处拿不到 finish，故把幂等副作用显式写出（onDone 不可漏）。
  if (elm.classList.contains('hidden')) {
    elm.__closing = false;
    elm.classList.remove('is-closing');
    elm.classList.add('hidden');
    for (const x of extras) x.classList.remove('is-closing');
    if (onDone) onDone();
    return;
  }
  // ★ 重入早返回必须早于 __closeGen 自增：__closeGen 是「接管凭据」，只有真发起一次新关闭的调用才配自增。
  //   重入调用什么都没接管，若先自增会把在飞的 finish 判成「陈旧」（__closeGen !== gen）→ 遮罩永不 .hidden。
  //   （v2.19 修复的既有缺陷：openModal OK 分支 closeModal() + 调用点再 closeModal() 双关闭触发本重入。）
  if (elm.__closing) return;
  const gen = (elm.__closeGen || 0) + 1;
  elm.__closeGen = gen;
  const finish = () => {
    if (elm.__closeGen !== gen) return; // 已被新的打开/关闭接管
    elm.__closing = false;
    elm.classList.remove('is-closing');
    elm.classList.add('hidden');
    for (const x of extras) x.classList.remove('is-closing');
    if (onDone) onDone();
  };
  if (typeof window.AnimationEvent !== 'function' || motionReduce()) { finish(); return; }
  elm.__closing = true;
  elm.classList.add('is-closing');
  for (const x of extras) x.classList.add('is-closing');
  let fired = false;
  const timer = setTimeout(() => { if (fired) return; fired = true; finish(); }, 240);
  elm.addEventListener('animationend', function h() {
    if (fired) return;
    fired = true;
    clearTimeout(timer);
    elm.removeEventListener('animationend', h);
    finish();
  });
}
/* v2.19_B8F_CLOSEFLOAT_END */
// 浮层 transform-origin 四方位（§15.2.4）：按触发钮相对浮层的方位落 origin，使 scale 从触发钮方向展开
// （钮在浮层下方 → origin 取浮层底边 100%，视觉从钮处长出；无法判定 → 50%/50%）。
function setOrigin(elm, trigger) {
  if (!elm || !trigger || typeof trigger.getBoundingClientRect !== 'function') return;
  const tr = trigger.getBoundingClientRect();
  const er = elm.getBoundingClientRect();
  if (!er.width && !er.height) return; // 未布局（探针/首帧）→ 用默认值
  elm.style.setProperty('--origin-y', tr.top > er.top + er.height / 2 ? '100%' : '0%');
  elm.style.setProperty('--origin-x', tr.left < er.left + er.width / 2 ? '0%' : '100%');
}

// ===== 弹层：确认 / 输入 / 自定义内容 =====
let modalResolve = null;
// opts.onOk(value, api) 可自定义确定行为；opts.body 传入自定义 DOM
function openModal({ title, message, input, value, okText, cancelText, wide, body, onOk, hideOk, size }) {
  el('modal-title').textContent = title || '';
  el('modal-message').textContent = message || '';
  const box = el('modal-box');
  // v2.5 §15 登记 2：公共弹窗三档尺寸加大 确认=S(400) / 输入=M(600) / 大内容=L(800)；wide 沿用 560
  box.classList.remove('modal--s', 'modal--m', 'modal--l');
  const tier = size || (wide ? null : (input ? 'm' : 's'));
  if (tier) box.classList.add('modal--' + tier);
  box.classList.toggle('wide', !!wide);
  const bodyEl = el('modal-body');
  bodyEl.innerHTML = '';
  bodyEl.classList.toggle('hidden', !body);
  if (body) bodyEl.appendChild(body);
  const inputEl = el('modal-input');
  inputEl.classList.toggle('hidden', !input);
  inputEl.value = value || '';
  const okBtn = el('modal-ok');
  okBtn.textContent = okText || '确定';
  okBtn.classList.toggle('hidden', !!hideOk);
  el('modal-cancel').textContent = cancelText || '取消';
  el('modal-cancel').classList.toggle('hidden', cancelText === null);
  // B4：遮罩与弹窗本体一并重放开启动画（弹窗级 slow 档）
  const maskEl = el('modal-mask');
  cancelClose(maskEl);
  maskEl.classList.remove('hidden');
  playOpen(el('modal-box'), true);
  if (input) {
    inputEl.focus();
    inputEl.select();
  } else {
    okBtn.focus();
  }
  return new Promise((resolve) => {
    modalResolve = resolve;
    modalOnOk = onOk || null;
  });
}
let modalOnOk = null;
function closeModal(result) {
  modalOnOk = null;
  if (modalResolve) {
    const r = modalResolve;
    modalResolve = null;
    r(result); // Promise 同步返回（B4：动画只管视觉，不阻塞业务链路）
  }
  // B4 关闭动效：遮罩淡出 + 弹窗本体 pop-out；结束后再清空内容与 wide（避免动画中内容闪空）
  closeFloat(el('modal-mask'), () => {
    el('modal-box').classList.remove('wide', 'modal--s', 'modal--m', 'modal--l');
    el('modal-box').classList.remove('anim-pop-slow', 'anim-pop');
    el('modal-body').innerHTML = '';
  }, [el('modal-box')]);
}
el('modal-ok').addEventListener('click', () => {
  if (modalOnOk) {
    const v = modalOnOk();
    if (v === undefined) return; // 自定义校验未通过，保持弹层打开
    closeModal(v);
    return;
  }
  const inputVisible = !el('modal-input').classList.contains('hidden');
  closeModal(inputVisible ? el('modal-input').value : true);
});
el('modal-cancel').addEventListener('click', () => closeModal(null));
el('modal-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el('modal-ok').click();
  }
  if (e.key === 'Escape') closeModal(null);
});
el('modal-mask').addEventListener('click', (e) => {
  if (e.target === el('modal-mask')) closeModal(null);
});
function askText(title, value, message) {
  return openModal({ title, message, input: true, value });
}
function askConfirm(title, message, okText) {
  return openModal({ title, message, input: false, okText });
}

// ===== 新建文档：模板选择器 =====
// 返回 { name, templateId } 或 null；先在弹层里选模板+填标题，再真正建文件
function askNewDoc(defaultName, presetType) {
  // v3.0 批 3（H6/REQ-2010）：模板池按场景模板集置顶 —— scene 标记来自模板 front-matter 的可选键 scene
  //   （templates:list 透传；旧模板无该键 → '' → 原序不动，零回归）。无匹配时 orderTemplatesForScene
  //   原样返回，不隐藏任何模板（不空转）。
  const ordered = orderTemplatesForScene(templates, activeLibId);
  const sceneSet = getSceneTemplateSet(activeLibId);
  // v2.7 R3：从类型工具列进来时预选该类型的首选模板（日记→diary / 摘抄笔记→excerpt / 会议周报→meeting）
  const inType = presetType ? ordered.filter((t) => t.type === presetType) : [];
  const prefTpl = presetType ? ((typeDef(presetType) || {}).tpl || '') : '';
  const preferred = inType.find((t) => t.id === prefTpl) || inType[0];
  let picked = preferred ? preferred.id
    : (settings.lastTemplate && templates.some((t) => t.id === settings.lastTemplate) ? settings.lastTemplate : 'blank');
  if (!templates.length) return Promise.resolve(null);

  const wrap = document.createElement('div');
  const body = document.createElement('div');
  const inputWrap = document.createElement('div');
  inputWrap.style.marginBottom = '12px';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = '输入文档标题（自动保存为 .md）';
  input.value = defaultName || '';
  input.id = 'tpl-name';
  inputWrap.appendChild(input);

  const grid = document.createElement('div');
  grid.className = 'tpl-grid';

  function refreshGrid() {
    grid.innerHTML = '';
    for (const t of ordered) {
      const card = document.createElement('div');
      card.className = 'tpl-card' + (picked === t.id ? ' active' : '');
      // 场景模板集命中 → 视觉标记（置顶由 orderTemplatesForScene 负责，这里只标「本场景」）
      if (sceneSet && t.scene === sceneSet) card.classList.add('tpl-scene');
      const ic = document.createElement('span');
      ic.className = 'ic';
      ic.textContent = t.icon || '·';
      const meta = document.createElement('div');
      meta.className = 'meta';
      const nm = document.createElement('div');
      nm.className = 'nm';
      nm.textContent = t.name;
      const ds = document.createElement('div');
      ds.className = 'ds';
      ds.textContent = t.desc || '';
      meta.appendChild(nm);
      if (sceneSet && t.scene === sceneSet) {
        const tag = document.createElement('div');
        tag.className = 'ds tpl-scene-tag';
        tag.textContent = '本场景模板';
        meta.appendChild(tag);
      }
      meta.appendChild(ds);
      card.appendChild(ic);
      card.appendChild(meta);
      card.addEventListener('click', () => {
        picked = t.id;
        refreshGrid();
        refreshHint(); // v2.7 R3：切模板时同步「将归档到…」提示
      });
      grid.appendChild(card);
    }
  }
  refreshGrid();

  // v2.7 R3：把「模板 → 类型 → 归档路径」的关联显式告诉用户，免得新建完不知道文件落哪了
  const hint = document.createElement('div');
  hint.id = 'tpl-archive-hint';
  hint.style.cssText = 'font-size:11px;color:var(--text-dim);margin:2px 0 0;';
  function refreshHint() {
    const t = templates.find((x) => x.id === picked);
    hint.textContent = (t && t.type)
      ? '将归档到「' + typePathOf(t.type) + '」（与「' + ((typeDef(t.type) || {}).label || '') + '」类型绑定；右键侧栏类型行可改路径）'
      : '保存在当前目录';
  }
  refreshHint();

  body.appendChild(inputWrap);
  body.appendChild(grid);
  body.appendChild(hint);
  wrap.appendChild(body);

  return openModal({
    title: '新建文档',
    message: '选一个模板作为起点，标题可以带路径分隔以外的任意字符。',
    wide: true,
    body: wrap,
    okText: '创建',
    onOk: () => {
      const name = input.value.trim();
      if (!name) {
        toast('请填写文档标题', true);
        input.focus();
        return undefined;
      }
      return { name, templateId: picked };
    },
  }).then((r) => {
    if (!r) return null;
    // 让新建弹层里的输入框复位
    return r;
  });
}

// ===== toast（v2.3 B5：右下堆叠容器，同屏 3 条上限；错误 6s / 常规 3s——JS 计时非动效时长，不受字面量探针约束）=====
const TOAST_MAX = 3;
function removeToast(t) {
  if (t && typeof t.remove === 'function') t.remove(); // Element.remove()：Chromium 130 原生支持，stub 兼容
}
function dismissToast(t, immediate) {
  if (!t || t.__leaving) return;
  clearTimeout(t.__timer);
  if (immediate || typeof window.AnimationEvent !== 'function' || motionReduce()) {
    removeToast(t); // 探针/老内核/减弱动效 → 同步移除（断言依赖确定性）
    return;
  }
  t.__leaving = true;
  t.classList.add('is-leaving');
  let fired = false;
  const timer = setTimeout(() => { if (fired) return; fired = true; removeToast(t); }, 200);
  t.addEventListener('animationend', function h() {
    if (fired) return;
    fired = true;
    clearTimeout(timer);
    t.removeEventListener('animationend', h);
    removeToast(t);
  });
}
function toast(msg, isError) {
  const item = document.createElement('div');
  item.className = 'toast-item' + (isError ? ' error' : '');
  item.textContent = msg;
  toastEl.appendChild(item); // toastEl 即 #toast 堆叠容器
  // 同屏 3 条上限：超出最早一条立即转入淡出（§15.2.5 硬规则）
  const live = Array.prototype.filter.call(toastEl.children, (c) => !c.__leaving);
  if (live.length > TOAST_MAX) dismissToast(live[0]);
  item.__timer = setTimeout(() => dismissToast(item), isError ? 6000 : 3000);
  return item;
}

// ==================================================================
// v3.1 批次二 REQ #9：弱反馈统一件（点哪儿、结果就在哪儿）
//   用户原话：「有些功能，在点击选中后，展现很弱，就比如悬浮球的查询，点击后居然还是去原来的地方去查询」。
//   三条统一规则（PRD §4.2）：
//     ① 就地响应 —— 被点的那个元素自身先有状态（pending → done / error），不许只有远处变化；
//     ② 结果回填 —— 有结果的功能，结果出现在点击处附近，不「跳走去别处」；
//     ③ 静默即缺陷 —— 凡「点了没反应」的路径，一律补一句原因（走既有 toast，不新造组件）。
//   ★ 一律复用既有视觉（按钮 + toast + .is-pending/.is-done/.is-error 三个类），零新组件、零动画延迟。
//   ★ reducedMotion 下由 CSS 兜（样式里对 [data-motion='off'] 一律 animation:none），JS 不做分支。
// ==================================================================
// 置元素状态：走 dataset 记「上一状态」，restore 时能精确还原（不同按钮原本可能带别的类）
const TICK_STATES = ['is-pending', 'is-done', 'is-error'];
function setTick(el, st) {
  if (!el || !el.classList) return;
  for (const c of TICK_STATES) el.classList.remove(c);
  if (st) {
    el.classList.add(st);
    if (st === 'is-pending') {
      el.setAttribute('aria-busy', 'true');
      el.disabled = true;
    } else {
      el.removeAttribute('aria-busy');
      el.disabled = false;
    }
  } else {
    el.removeAttribute('aria-busy');
    el.disabled = false;
  }
}
// pendingTick(el, promiseOrThunk, opts) —— 「置 pending → 等 → 置 done/error」的唯一入口。
//   opts.okText / opts.errText：成功 / 失败时**就地**显示的文字（给没有结果区的按钮用）；
//   opts.doneMs：done/error 态保留多久再还原（默认 1200ms；0 = 不还原，由调用方自己收）；
//   opts.onDone / onError：就地渲染结果的钩子（② 结果回填），抛错不影响状态落定。
//   ★ 返回 promise 且**永不 reject**（调用方不需要再包 try）—— 失败已经变成可见状态，不是静默吞掉。
function pendingTick(target, work, opts) {
  const o = opts || {};
  const node = target || null;
  const label = node ? (node.dataset.tickLabel != null ? node.dataset.tickLabel : (node.textContent || '')) : '';
  if (node && node.dataset) node.dataset.tickLabel = label; // 记一次原文，还原用
  setTick(node, 'is-pending');
  if (o.okText && node) node.textContent = o.okText;
  let p;
  try { p = (typeof work === 'function') ? work() : work; } catch (e) { p = Promise.reject(e); }
  return Promise.resolve(p).then(
    (v) => {
      setTick(node, 'is-done');
      if (o.doneText && node) node.textContent = o.doneText;
      if (typeof o.onDone === 'function') { try { o.onDone(v); } catch (_) {} }
      settleTick(node, label, o.doneMs === undefined ? 1200 : o.doneMs);
      return v;
    },
    (e) => {
      setTick(node, 'is-error');
      const why = (e && (e.message || e.error)) || String(e || '未知原因');
      if (node) node.textContent = o.failText || label;
      // ③ 静默即缺陷：失败一定说话（就地文字 + toast 双份，因为就地文字可能被挤出视口）
      toast((o.errText ? o.errText + '：' : '') + why, true);
      if (typeof o.onError === 'function') { try { o.onError(e); } catch (_) {} }
      settleTick(node, label, o.doneMs === undefined ? 1600 : o.doneMs);
      return undefined;
    }
  );
}
function settleTick(node, label, ms) {
  if (!node) return;
  const fin = () => { setTick(node, null); if (label) node.textContent = label; };
  if (!ms) return; // 调用方自己收（例如结果区还在用这个按钮）
  setTimeout(fin, ms);
}

// v2.6 R13 ⑥：状态栏文字切换 fadeSwap——同值不重播，异值换文案后重放 120ms 淡入；
// 重挂前先摘类 + 强制 reflow，防快速连播时动画卡在半透明（D9 同族教训）。
function fadeSwap(el, text) {
  if (el.textContent === text) return;
  el.textContent = text;
  el.classList.remove('fade-swap');
  void el.offsetWidth;
  el.classList.add('fade-swap');
  el.addEventListener('animationend', function h() {
    el.classList.remove('fade-swap');
    el.removeEventListener('animationend', h);
  });
}

// ===== 库 =====
async function loadLibraries() {
  const res = await window.api.listLibraries();
  libraries = res.libraries || [];
  activeLibId = res.activeId;
  libSelect.innerHTML = '';
  for (const lib of libraries) {
    const opt = document.createElement('option');
    opt.value = lib.id;
    opt.textContent = lib.exists ? lib.name : lib.name + '（路径不存在）';
    libSelect.appendChild(opt);
  }
  if (activeLibId) libSelect.value = activeLibId;
  // v3.0 T-02（REQ-2002）：下拉尾部常驻「新建库…」入口 —— 动态 option（不动 index.html，
  //   _check_v216_topbar.js 的左区结构连续性钉 / _check_v216_m4a.js 的 .tb-sep 计数零翻红）。
  //   '__newlib__' 是哨兵值，change 处理器先拦截再进切库流程；选择后回弹当前库。
  const newLibOpt = document.createElement('option');
  newLibOpt.value = '__newlib__';
  newLibOpt.textContent = '＋ 新建库…';
  libSelect.appendChild(newLibOpt);
  // v2.18 M2：库列表变化（启动 / 加库 / 移库）后同步 rail 顶部库入口首字（#rail-lib，与 #lib-select 同源）。
  //   renderActivityRail 内 `if (!railEl) return` 自守；此处调用时 railEl 已初始化（模块级 const）。
  renderActivityRail();
}

btnAddLib.addEventListener('click', async () => {
  if (!(await guardDirty())) return;
  const res = await window.api.addLibrary();
  if (!res.ok) return;
  activeLibId = res.activeId;
  await loadLibraries();
  currentRel = null;
  expanded.clear();
  await refresh();
  autoExpandRootDirs();
  renderTree();
  // v2.9 P3：切库补开不是「用户主动打开文档」→ 传 keepOverview，类型视图下总览继续接管（§E3 边界 1）
  if (flatFiles.length) await openFile(resolveInitialFile(), true);
  if (res.reused) toast('该文件夹已在库列表中，已切换过去');
  /* V3_S10_NEWLIB_SCENE_GUIDE_CALL_BEGIN */
  // ★ v3.0 外壳批次（REQ-S10 / 用户裁决 Q2「补建库选场景引导」）：
  //   零参建库（本按钮）走的是「弹目录选择器」路径，**主进程不写 scene** → 该库 sceneDeclared=false
  //   → rail 永远全量 11 标签、切场景也不接管（用户会觉得「我建的库怎么不跟场景走」）。
  //   → 建库成功后补一次场景选择（复用既有场景面板，**不新造第二套场景选择 UI**）。
  //   ★ 只在「真新建」时引导：reused（同目录已在列表里）不弹 —— 那是老库，用户的场景设置不该被覆盖。
  //   ★ 取消不阻塞：用户关掉面板就保持未声明态（rail 全量），与升级前老库完全一致，不是错误状态。
  if (!res.reused) guideNewLibraryScene(res.activeId);
  /* V3_S10_NEWLIB_SCENE_GUIDE_CALL_END */
});

btnRemoveLib.addEventListener('click', async () => {
  if (!activeLibId) return;
  const lib = libraries.find((l) => l.id === activeLibId);
  const ok = await askConfirm('移除文档库', '将「' + (lib ? lib.name : '') + '」从列表移除？磁盘文件不受影响。', '移除');
  if (!ok) return;
  const res = await window.api.removeLibrary(activeLibId);
  activeLibId = res.activeId;
  await loadLibraries();
  currentRel = null;
  expanded.clear();
  await refresh();
  // v2.9 P3：移除库后补开不是「用户主动打开文档」→ keepOverview（类型视图下总览继续接管）
  if (flatFiles.length) await openFile(resolveInitialFile(), true);
});

// v2.18 M2：切库**唯一入口**（单一真源）——顶栏 #lib-select 的 change 与 rail 库入口 #rail-lib 共用本函数。
//   行为与 v2.16 M2-b2 前的 #lib-select change 内联体逐条一致（只把内联体搬成具名函数，不新写切库逻辑）。
//   返回 true = 切库已执行；false = 用户在 guardDirty 取消（调用方据此回弹下拉值）。
async function switchLibrary(id) {
  if (!id) return false;
  // v3.0 批 2（REQ-2005 + 边界 4）：未恢复的临时场景 → 先问再切（不静默丢弃；同场景不打扰）
  if (sessionSceneOverride && sessionSceneOverride !== sceneOfLib(id)) {
    const restore = await askConfirm('临时场景未恢复', '临时切到「' + sceneLabelOf(sessionSceneOverride) + '」还没恢复，要先恢复吗？', '恢复并切换');
    if (restore) sessionSceneOverride = null; // 恢复 = 丢弃临时态，回库默认
  }
  if (!(await guardDirty())) return false;
  activeLibId = id;
  // v2.18 M2：切库后回写顶栏 #lib-select.value —— 原先只有 change 事件路径（用户下拉已改 value）无需回写；
  //   但 rail 库入口 #rail-lib 走同一 switchLibrary，若不回写则顶栏显示滞留旧库（两入口状态不一致）。
  //   回写此处即「单一真源」收口：调用方无需各自同步（change 路径下为幂等 no-op）。
  if (libSelect.value !== activeLibId) libSelect.value = activeLibId;
  await window.api.setActiveLibrary(activeLibId);
  // v2.16 M2-b2b：原「切库后自动展开路径行 3s 收」已随 #lib-path 撤下 → 机制删除；
  //   切库后路径的新落点是 #lib-select 的 title（由下方 refresh() 统一刷新，见 3238 附近）。
  currentRel = null;
  expanded.clear();
  clearAiRefs(); // v2.10 C：引用 rel 属于旧库，切库即清（不产生跨库悬空引用）
  loadAiAgents(); // v2.10 A：技能库列表跟着当前库走（验收 7）
  await refresh();
  // v2.16 M1-b：换库补一次工作台重算——现状 refresh() 只经 renderTypeChips 末尾间接刷类型操作条，
  //   未绑定的类型要按「当前库 + 相对目录」回落，路径与计数都必须随库更新，故此处显式补一次。
  renderTypeOps();
  autoExpandRootDirs();
  renderTree();
  // v2.9 P3：切库补开不是「用户主动打开文档」→ 传 keepOverview，类型视图下总览继续接管（§E3 边界 1）
  if (flatFiles.length) await openFile(resolveInitialFile(), true);
  if (recentPaneShown) renderRecentPane(); // v2.18 T4：切库后两区按新 activeLibId 重新过滤显示
  // v3.0 批 2（REQ-2007 / 边界 3）：切库静默跟随新库场景 —— 主路径**不给 toast**（显式动作才反馈）。
  //   单一真源覆盖两入口（#lib-select change / #rail-lib peek 都走 switchLibrary）；临时态不跨库。
  applyScene(effectiveLibSceneKey(), { silent: true });
  return true;
}
/* V3_LIB_NEWLIB_BEGIN */
// ===== v3.0 T-02（REQ-2002）：新建文档库（最小对话框：名称 + 六场景） =====
// 取舍（批 1 最小侵入路径）：渲染层无目录选择通道 → 只收「名称 + 场景」，parentPath 省略由主进程
//   回落「当前活动库同级；无活动库则 userData/libraries」。批 2 T-04 重做切换器 UI 时再议目录选择。
//   场景下拉遍历 SCENE_DEFS（单一真源）；返回值过 normalizeSceneKey（渲染层归一，主进程白名单双端兜底）。
function askNewLibrary() {
  const body = document.createElement('div');
  const lbl = document.createElement('div');
  lbl.textContent = '库场景（决定工作台布局与默认项，之后可改）';
  const sel = document.createElement('select');
  for (const s of SCENE_DEFS) {
    const o = document.createElement('option');
    o.value = s.key;
    o.textContent = s.label;
    sel.appendChild(o);
  }
  body.appendChild(lbl);
  body.appendChild(sel);
  return openModal({
    title: '新建文档库',
    message: '输入库名并选择场景：',
    input: true,
    value: '',
    okText: '创建',
    body: body,
    onOk: () => {
      const name = el('modal-input').value.trim();
      if (!name) { toast('请输入库名', true); return undefined; } // undefined = 校验未过，弹层保持打开
      return { name: name, scene: normalizeSceneKey(sel.value) };
    },
  });
}
/* V3_LIB_NEWLIB_END */

libSelect.addEventListener('change', async () => {
  // v3.0 T-02：「新建库…」哨兵项拦截 —— 不进切库流程，走创建对话框；取消/失败回弹当前库
  if (libSelect.value === '__newlib__') {
    libSelect.value = activeLibId || '';
    if (!(await guardDirty())) return;
    const created = await askNewLibrary();
    if (!created) return;
    const res = await window.api.addLibrary({ create: { name: created.name, scene: created.scene } });
    if (!res || !res.ok) { toast((res && res.error) || '新建库失败', true); return; }
    if (res.reused) { toast('同名目录已在库列表中，已切换过去'); }
    activeLibId = res.activeId;
    await loadLibraries();
    currentRel = null;
    expanded.clear();
    await refresh();
    autoExpandRootDirs();
    renderTree();
    if (flatFiles.length) await openFile(resolveInitialFile(), true);
    if (!res.reused) toast('已新建文档库「' + created.name + '」');
    return;
  }
  const done = await switchLibrary(libSelect.value);
  if (!done) libSelect.value = activeLibId; // 放弃切库（guardDirty 取消）→ 下拉回弹到当前库
});

// ===== 视图切换 =====
// v2.9 P2（UI 规范块 E §E2）：view 由 tree|list|diary 三值扩到六值
//   tree | list | diary | note | meeting | todo
// 面板落点：tree → #tree；list / note / meeting → #list（摘抄·会议复用列表面板，只改过滤口径与
// 分组维度）；diary → #list（既有 renderDiary 本就渲染进 #list）；todo → #todo-pane（v2.8 既有）。
// 沿用既有 setView() + persist({ sidebarView })，不新增状态管理、不新增面板。
function setView(v) {
  const prev = view; // v2.9 P2：类型视图 → 结构视图时要用（见下方「回结构视图清类型过滤」）
  view = v;
  btnViewTree.classList.toggle('active', v === 'tree');
  btnViewList.classList.toggle('active', v === 'list');
  // v2.19 B1：内容类型的「当前档」由 rail 标签承担（renderActivityRail 里 t.id === settings.sideTab 判定），
  // 此处不再有 btnViewDiary——.view-toggle 只剩结构视图两档（tree / list）。
  // ★ #list 是三个视图共用的宿主面板（list / diary / note / meeting）。判据漏掉 diary 会让
  //   日记视图把内容渲染进一个 display:none 的面板里（面板可见性必须与渲染目标一致）。
  const inListPane = v === 'list' || v === 'diary' || v === 'note' || v === 'meeting';
  // note / meeting 是「列表面板 + 类型过滤」的组合，进入时必须把 currentType 对齐到该类型标签：
  //   ① 启动恢复 view='note' 时 tagSelection 里可能记着别的标签 → 不对齐列表会空；
  //   ② 列表过滤 / prev-next 序列 / 统计口径都靠 currentType，一处对齐三处一致。
  //   diary 不在此列（renderDiary 自渲染，不走 matchesFilters）。
  if (v === 'note' || v === 'meeting') {
    const d = typeDef(v);
    if (d && currentType !== d.label) { currentType = d.label; setTagMemory(currentType); }
  }
  // ★ v2.9 P2：从「内容类型视图」回「结构视图」（tree / list）时清掉类型过滤。
  //   结构视图的语义是「换排列（全库）」，类型过滤只属于①类型视图 ②列表视图内的 #type-chips 胶囊。
  //   不清的后果：点完「摘抄笔记」再点「列表」，只看到那 3 条，用户以为文档丢了；
  //   更隐蔽的是 prev / next 序列（sequence() 也走 matchesFilters）被悄悄收窄到一类，Ctrl+↓ 跳不出摘抄。
  //   旧 v2.7 的「列表内按类型筛」语义一条没丢——胶囊仍是它的入口。
  // v2.19 B1：视图 ↔ rail 标签对齐（幂等，只在档位不匹配时落盘）——view 是内容真源，rail 标签是它的「档位投影」：
  //   · 进四类内容视图 → 标签落到该类型标签（属 T1 内容档，面板可见；避免停在 search/recent/ai 档时把内容渲染进隐藏面板）；
  //   · 回结构视图（tree / list）→ 标签落回 docs（结构视图属「文档」标签；否则 applySideTab 的「类型档确保 view=key」会把用户拽回类型视图）。
  if (v === 'tree' || v === 'list') {
    if (TYPE_TAB_IDS.indexOf(settings.sideTab) >= 0) persist({ sideTab: 'docs' });
  } else if (TYPE_TAB_IDS.indexOf(v) >= 0) {
    if (settings.sideTab !== v) persist({ sideTab: v });
  }
  if ((v === 'tree' || v === 'list') && ['diary', 'note', 'meeting', 'todo'].indexOf(prev) >= 0 && currentType) {
    currentType = '';
    setTagMemory('');
  }
  treeEl.classList.toggle('hidden', v !== 'tree');
  listEl.classList.toggle('hidden', !inListPane);
  // 类型筛选胶囊只属于「列表视图」这一档；它与类型操作条（#type-ops）是两套独立语义
  typeChipsEl.classList.toggle('hidden', v !== 'list');
  if (todoPaneEl) todoPaneEl.classList.toggle('hidden', v !== 'todo'); // v2.8 #4
  // v3.0 批 6a（P-5）：两个场景视图面板各自一档（与 #tree/#list/#todo-pane 同级 .pane 显隐族）
  if (outlinePaneEl) outlinePaneEl.classList.toggle('hidden', v !== 'outline');
  if (cardwallPaneEl) cardwallPaneEl.classList.toggle('hidden', v !== 'cardwall');
  if (relPaneEl) relPaneEl.classList.toggle('hidden', v !== 'rel'); // 批 6b 关系图
  if (writingPaneEl) writingPaneEl.classList.toggle('hidden', v !== 'writing'); // 批 6c 写作台
  if (studioPaneEl) studioPaneEl.classList.toggle('hidden', v !== 'studio'); // v3.1 #12 创作工作台
  renderTypeOps(); // v2.19 B1：类型操作条随 view 显隐（view ∈ 四类时显示；承接原 #type-dock 六件套）
  persist({ sidebarView: v });
  applyCollapse(); // v2.9：收起状态下切视图 → 列表条 / 整收形态跟随当前视图重算
  // v2.9 P3（§E3 边界 1 / 边界 4）：进入内容类型视图 → 右侧交棒总览页（overviewWant=true）；
  // 回结构视图（tree / list）→ 交还文档区（false，右侧恢复「上一次打开的文档」，无文档则 #empty-state）。
  // 面板/图表生命周期统一在末尾 updateOverview() 一次收口（不在两处各写一遍显隐）。
  overviewWant = isTypeView(v);
  if (v === 'tree') renderTree();
  else if (v === 'diary') renderDiary();
  else if (v === 'todo') renderTodo(); // v2.8 #4：进视图时全量扫（主进程 mtime 缓存，重扫廉价）
  // v3.0 批 6a（P-5）：两档场景视图的分派（建了函数没人调 = 死代码，此处是唯一调用点）
  else if (v === 'outline') renderOutline();
  else if (v === 'cardwall') renderCardwall();
  else if (v === 'rel') renderRelations();
  // v3.0 批 6c：写作台（进视图先重扫设定册，避免拿陈旧卡清单算侧栏）
  else if (v === 'writing') { loadWritingCards().then(() => { syncWriting(); renderWriting(); }); }
  // v3.1 #12：创作工作台（进视图重载设定卡清单 + 版式偏好；数据真源为 SQLite cards 表）
  else if (v === 'studio') { loadStudio({ reloadLayout: true }); }
  else renderList();
  updateOverview(); // v2.9 P3：统一裁决右侧归属（总览页 ↔ 文档区）
  // v2.11 R-B5：切视图同步刷新 AI 作用域（原先只在开面板 / 编辑操作时刷，切视图后标签陈旧）
  if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();
}
/**
 * v2.19 B1：进入内容类型视图（唯一入口函数）。
 *   v2.18 M3 的「先切回 docs 再 setView」契约**已内化** —— 现由 setView 的「视图 ↔ 标签对齐」承接：
 *   进四类视图时标签自动落到对应类型标签（属 T1 内容档，面板可见），无需在此显式回切。
 *   调用方：rail 类型标签（applySideTab 四路）/ CMD_ITEMS（view-diary/note/meeting/todo）/ 其它程序化入口。
 *   ★ 幂等：若 rail 已停在该类型标签，applySideTab 会再次调用本函数 → setView 直接走（view 已对齐则无副作用）。
 * 待办视图是跨文档聚合（#todo-pane），不按类型过滤 → 不动 currentType（避免污染 prev/next 序列）。
 */
function enterTypeView(key) {
  const d = typeDef(key);
  if (!d) return;
  if (key !== 'todo') { currentType = d.label; setTagMemory(currentType); }
  setView(key);
}
/**
 * v2.9 P2：是否处于「列表面板族」视图。
 * #list 面板在 list / note / meeting 三档下渲染同一套 .item 列表（只差过滤口径），
 * 因此列表指示条 / 日期过滤 / 全文搜索 / prev-next 序列都要认这三档。
 * 单处定义，避免四处各写一遍 === 链（diary 走自渲染，不在此列——与 v2.8 前行为一致）。
 */
function inListPaneView() { return view === 'list' || view === 'note' || view === 'meeting'; }
btnViewTree.addEventListener('click', () => setView('tree'));
btnViewList.addEventListener('click', () => setView('list'));
// v2.19 B1：日记 / 待办入口不再有独立按钮——由 rail「日记」/「待办事项」标签承担
//   （applySideTab 四路 → enterTypeView('diary' / 'todo')）。

// ==================================================================
// v2.9 P3 · 类型视图右侧「总览页」（日记 / 摘抄 / 会议 / 待办）
//
// 规范依据：docs/v2.9/v2.9 UI 规范要点.md 块 E —— §E2（落点 / 启动恢复）、§E3（接管边界五条）、
//   §E4（信息架构）、§E5（图表卡规格）、§E6（每张图类型与口径，共 12 张）、§E7（配色 / 主题注入）、
//   §E8（ECharts 接入规格）。
// 项目工厂已查：无对应能力（既无 ECharts 图表块，也无「类型视图总览页」模板）→ 回退标准体系手工实现。
// 数据契约：main.js buildOverview()（通道 stats:overview）→ { ok, type, summaries[], charts{}, meta }。
//   ★ 图表数据一律取主进程算好的序列（xAxis / series[].data / rows），渲染层只做「呈现 + 范围切片」，
//     绝不重算聚合（§3.6 单一真源）；切片所需的更宽时间窗由本次请求一次性取回。
// ==================================================================

const OV_TYPES = ['diary', 'note', 'meeting', 'todo'];
function isTypeView(v) { return OV_TYPES.indexOf(v) >= 0; }

// 每类 3 张（§E6：日记 3 + 摘抄 3 + 会议 3 + 待办 3 = 12 张）；顺序 = 渲染顺序。
//   kind   → option 组装分支；ranges → 「时间范围档」（§E5：折线 / 柱类给档，切换只重绘该卡）；
//   empty  → §E4 第三种空态（图表卡空数据）文案。
const OV_CHARTS = {
  diary: [
    { key: 'dailyWords', title: '近 30 天每日记录字数', kind: 'area', empty: '这段时间没有记录',
      note: '按日期聚合日记正文字数，无记录日补 0（不连线跳空）',
      ranges: [{ l: '近 7 天', n: 7 }, { l: '近 30 天', n: 30 }], def: 30 },
    { key: 'weeklyDocs', title: '近 12 周每周篇数', kind: 'bar', empty: '这段时间没有记录',
      note: '按 ISO 周聚合日记篇数（Y 轴从 0 起）',
      ranges: [{ l: '近 12 周', n: 12 }, { l: '近 26 周', n: 26 }], def: 12 },
    { key: 'heatmap', title: '连续记录热力图', kind: 'heatmap', empty: '这段时间没有记录',
      note: '近 26 周 × 7 天；色深 = 当日字数（5 档，0 字为底）' },
  ],
  note: [
    { key: 'topBooks', title: '来源书 Top 10', kind: 'hbar', empty: '没有可统计的来源书',
      note: '按摘抄正文「书名：」行聚合条数；未标来源条数见上方摘要卡（不入图）' },
    { key: 'typePie', title: '摘抄类型占比', kind: 'ring', empty: '没有可统计的类型',
      note: '按类型标签聚合；扇区 ≤4 且无 <5% 扇区，故用环形合法' },
    { key: 'monthlyVolume', title: '近 12 月摘抄量', kind: 'line', empty: '这段时间没有摘抄',
      note: '按 YYYY-MM 聚合摘抄条数',
      ranges: [{ l: '近 6 月', n: 6 }, { l: '近 12 月', n: 12 }], def: 12 },
  ],
  meeting: [
    { key: 'weeklyFrequency', title: '近 12 周会议频次', kind: 'bar', empty: '这段时间没有会议',
      note: '按 ISO 周聚合会议文档数（Y 轴从 0 起）',
      ranges: [{ l: '近 12 周', n: 12 }, { l: '近 26 周', n: 26 }], def: 12 },
    { key: 'closureTrend', title: '待办闭环率（按周）', kind: 'closure', empty: '这段时间没有会议',
      note: '会议「待办」小节已完成 ÷ 全部；虚线为目标 80%，无会议周断线（<50% 红 / <80% 黄）',
      ranges: [{ l: '近 12 周', n: 12 }, { l: '近 26 周', n: 26 }], def: 12 },
    { key: 'typeDist', title: '会议类型分布', kind: 'ring', empty: '没有可统计的会议类型',
      note: '按会议文档标签关键词归类（周会 / 项目 / 评审 / 其他）' },
  ],
  todo: [
    { key: 'rateRing', title: '待办完成率', kind: 'ring2', empty: '还没有待办',
      note: '已完成 ÷ 全部待办（收取全部 scope）' },
    { key: 'dailyTrend', title: '近 30 天完成趋势', kind: 'bar', empty: '还没有完成记录',
      note: '按日聚合当天被勾完成的条数（自建库之日起记录）',
      ranges: [{ l: '近 7 天', n: 7 }, { l: '近 30 天', n: 30 }], def: 30 },
    { key: 'bySourceDocOpen', title: '按来源文档分布', kind: 'hbar', empty: '还没有未完成的待办',
      note: '未完成条数 Top 8，标签用文档标题' },
  ],
};
// 取数窗口天数：≥ 该类型最大档位，保证范围切片有料（§E5「用已取回的粗粒度序列在渲染层切片」）
const OV_RANGE_DAYS = { diary: 26 * 7, note: 365, meeting: 26 * 7, todo: 30 };
const OV_EMPTY_TEXT = {
  diary: '还没有日记。点上方「今天」写第一篇。',
  note: '还没有摘抄。在任意文档写「标签：摘抄笔记」就会出现在这里。',
  meeting: '还没有会议记录。点 ＋ 用「会议记录」模板新建一篇。',
  todo: '还没有待办。在文档里写 - [ ] 待办项即可。',
};

// §E3 边界 1/3：接管仅发生在「进入内容类型视图 + 阅读态 + 未主动打开文档 + 非 zen + 非脑图」
function ovTakeover() {
  return !!overviewWant && isTypeView(view) && !isWritable() && !mindmapOpen && !zenActive();
}
function ovVisible() { return !!overviewEl && !overviewEl.classList.contains('hidden'); }
function ovRangeOf(c) { return ovRangeSel[c.key] || c.def || 0; }

// ---- §E7 图表配色注入：ECharts 不认 CSS 变量，必须显式喂色 ----
// ★ 从 document.body 读，不是 document.documentElement —— --bg / --panel / --accent / --chart-* 的
//   主题覆盖都挂在 body[data-theme=…] 上，:root 只留「米白」兜底值；读 documentElement 会在任何
//   非米白主题下拿到错色。这是本轮读码复核发现并纠正的、规范 §E7 文字「documentElement」的偏差。
function ovCss(name) { return (getComputedStyle(document.body).getPropertyValue(name) || '').trim(); }
function ovParseColor(s) {
  s = String(s || '').trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length === 6) h += 'ff';
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), parseInt(h.slice(6, 8), 16)];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    return [p[0] || 0, p[1] || 0, p[2] || 0, p.length > 3 ? p[3] : 1];
  }
  return [0, 0, 0, 1];
}
function ovRgba(s, a) { const c = ovParseColor(s); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a === undefined ? c[3] : a) + ')'; }
// color-mix(in srgb, A X%, B) 等价：sRGB 直插（t = B 占比）
function ovMix(a, b, t) {
  const x = ovParseColor(a); const y = ovParseColor(b);
  const r = (i) => Math.round(x[i] + (y[i] - x[i]) * t);
  return 'rgb(' + r(0) + ',' + r(1) + ',' + r(2) + ')';
}
function ovPalette() {
  const p = {
    c1: ovCss('--chart-1') || '#92663c', c2: ovCss('--chart-2') || '#4f6b78',
    c3: ovCss('--chart-3') || '#7d6a2e', c4: ovCss('--chart-4') || '#9b5b62',
    text: ovCss('--text') || '#3a352c', dim: ovCss('--text-dim') || '#756e61',
    line: ovCss('--line') || '#ddd8cc', panel: ovCss('--panel') || '#efece4',
    accent: ovCss('--accent') || '#92663c', bg: ovCss('--bg') || '#f7f5f0',
    warning: ovCss('--warning') || '#7A5000', danger: ovCss('--danger') || '#b4453a',
  };
  p.cat = [p.c1, p.c2, p.c3, p.c4];
  return p;
}
function ovEllipsis(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; }

// ---- 日期小工具（范围切片 / 取数窗口用；不引第三方库） ----
function ovTodayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function ovAddDays(iso, n) {
  const p = iso.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2] + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function ovAxis(p) {
  return { axisLine: { lineStyle: { color: p.line } }, axisTick: { show: false }, axisLabel: { color: p.dim, fontSize: 10.5 } };
}
function ovSplit(p) { return { show: true, lineStyle: { color: p.line, opacity: 0.6 } }; }
function ovBase(p) {
  const reduce = motionReduce(); // v2.9：reduced-motion → 全局关动画（§E8）
  return {
    animation: !reduce,
    animationDuration: reduce ? 0 : 200,       // --motion-normal（§E8 入场动画压到 200ms）
    animationDurationUpdate: 0,                 // 切范围瞬时更新（§E8：不让数据「跳舞」）
    aria: { enabled: true },                    // §E5 屏幕阅读器
    textStyle: { color: p.text, fontSize: 11 },
    legend: { show: false },
    tooltip: {
      trigger: 'axis', backgroundColor: p.text, borderWidth: 0,
      textStyle: { color: p.bg, fontSize: 11 }, extraCssText: 'border-radius:6px;padding:6px 9px;',
    },
  };
}
// 单图 option 组装（kind 分派）。d = 该图在主进程算好的数据；pal = 主题色；n = 当前时间档位（切片用）
function ovOption(kind, d, pal, n) {
  d = d || {};
  const sl = (arr) => (n && arr && arr.length > n ? arr.slice(arr.length - n) : (arr || []));
  const o = ovBase(pal);
  const series0 = (d.series && d.series[0]) || { name: '', data: [] };

  if (kind === 'area' || kind === 'line' || kind === 'bar' || kind === 'closure') {
    const xs = sl(d.xAxis);
    const data = sl(series0.data);
    o.grid = { left: 6, right: 12, top: 16, bottom: 4, containLabel: true };
    o.xAxis = Object.assign({ type: 'category', data: xs, boundaryGap: kind === 'bar', splitLine: { show: false } }, ovAxis(pal));
    o.yAxis = Object.assign({ type: 'value', min: 0, splitLine: ovSplit(pal) }, ovAxis(pal));
    if (kind === 'bar') {
      o.series = [{ name: series0.name, type: 'bar', data: data, barMaxWidth: 20,
        itemStyle: { color: pal.c1, borderRadius: [3, 3, 0, 0] }, emphasis: { scale: false } }];
    } else if (kind === 'area' || kind === 'line') {
      o.xAxis.boundaryGap = false;
      const ser = { name: series0.name, type: 'line', smooth: true, showSymbol: false, data: data,
        lineStyle: { color: pal.c1, width: 2 }, itemStyle: { color: pal.c1 }, emphasis: { scale: false } };
      if (kind === 'area') ser.areaStyle = { color: ovRgba(pal.c1, 0.16) };
      o.series = [ser];
    } else { // closure：闭环率折线 + 阈值参考线 + 阈值状态点色（§E6）
      o.yAxis.max = 1;
      o.yAxis.axisLabel = Object.assign({}, o.yAxis.axisLabel, { formatter: (v) => Math.round(v * 100) + '%' });
      o.tooltip = Object.assign({}, o.tooltip, {
        formatter: (ps) => {
          const it = ps && ps[0];
          if (!it) return '';
          const v = it.value;
          return it.axisValue + '<br/>' + it.marker + (v === null || v === undefined ? '无会议' : (v * 100).toFixed(0) + '%');
        },
      });
      o.series = [{
        name: series0.name, type: 'line', data: data, connectNulls: false, showSymbol: true, symbolSize: 6,
        lineStyle: { color: pal.c1, width: 2 },
        itemStyle: { color: (q) => (q.value === null || q.value === undefined ? pal.dim : (q.value < 0.5 ? pal.danger : (q.value < 0.8 ? pal.warning : pal.c1))) },
        markLine: { silent: true, symbol: 'none', lineStyle: { color: pal.line, type: 'dashed', width: 1 },
          label: { formatter: '目标 80%', color: pal.dim, fontSize: 10.5, position: 'insideEndTop' }, data: [{ yAxis: 0.8 }] },
        emphasis: { scale: false },
      }];
    }
    return o;
  }

  if (kind === 'hbar') { // 横向条形（§E6 明确不用饼图：来源书 / 文档数通常 >5 类）
    const vals = series0.data || [];
    const pairs = (d.xAxis || []).map((nm, i) => ({ n: nm, v: Number(vals[i]) || 0 })).sort((a, b) => b.v - a.v);
    o.grid = { left: 6, right: 20, top: 6, bottom: 4, containLabel: true };
    o.xAxis = Object.assign({ type: 'value', min: 0, splitLine: ovSplit(pal) }, ovAxis(pal));
    o.yAxis = Object.assign({ type: 'category', inverse: true, data: pairs.map((x) => ovEllipsis(x.n, 12)), splitLine: { show: false } }, ovAxis(pal));
    o.tooltip = Object.assign({}, o.tooltip, { formatter: (ps) => { const q = pairs[ps[0].dataIndex]; return (q ? q.n : '') + '：' + (q ? q.v : 0) + (series0.name ? ' ' + series0.name : ''); } });
    o.series = [{ name: series0.name, type: 'bar', data: pairs.map((x) => x.v), barMaxWidth: 14,
      itemStyle: { color: pal.c1, borderRadius: [0, 3, 3, 0] }, emphasis: { scale: false } }];
    return o;
  }

  if (kind === 'ring' || kind === 'ring2') { // 环形（§E6：扇区 ≤4 且无 <5% 才合法）
    const NEUTRAL = ['未分类', '未标注', '未标来源', '其他', '其它', '无来源'];
    const data = (series0.data || []).map((x, i) => ({
      name: x.name,
      value: x.value,
      itemStyle: { color: kind === 'ring2' ? (i === 0 ? pal.c1 : pal.line) : (NEUTRAL.indexOf(x.name) >= 0 ? pal.dim : pal.cat[i % pal.cat.length]) },
    }));
    o.tooltip = { trigger: 'item', backgroundColor: pal.text, borderWidth: 0, textStyle: { color: pal.bg, fontSize: 11 }, extraCssText: 'border-radius:6px;padding:6px 9px;' };
    o.legend = { show: data.length > 1, orient: 'vertical', right: 2, top: 'middle', itemWidth: 8, itemHeight: 8, itemGap: 7,
      textStyle: { color: pal.dim, fontSize: 11 }, formatter: (nm) => ovEllipsis(nm, 9) };
    o.series = [{ name: series0.name, type: 'pie', radius: kind === 'ring2' ? ['62%', '82%'] : ['42%', '72%'],
      center: kind === 'ring2' ? ['50%', '52%'] : ['36%', '52%'], avoidLabelOverlap: true,
      label: { show: false }, labelLine: { show: false }, emphasis: { scale: false }, data: data }];
    return o;
  }

  if (kind === 'heatmap') { // 连续记录热力图（§E6 / §E7 5 档 sequential ramp）
    const mx = Math.max(1, series0.max || 1);
    const ramp = [10, 28, 48, 72, 100].map((x) => ovMix(pal.accent, pal.bg, 1 - x / 100));
    o.grid = { left: 30, right: 8, top: 8, bottom: 26, containLabel: false };
    o.xAxis = { type: 'category', data: (d.xAxis || []).map((s) => String(s).slice(5)), splitLine: { show: false }, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false } };
    o.yAxis = Object.assign({ type: 'category', data: d.yAxis || [], splitLine: { show: false } }, ovAxis(pal));
    o.tooltip = { trigger: 'item', backgroundColor: pal.text, borderWidth: 0, textStyle: { color: pal.bg, fontSize: 11 }, extraCssText: 'border-radius:6px;padding:6px 9px;',
      formatter: (q) => (d.xAxis && d.xAxis[q.value[0]] ? d.xAxis[q.value[0]] : '') + ' ' + ((d.yAxis && d.yAxis[q.value[1]]) || '') + '：' + q.value[2] + ' 字' };
    o.visualMap = { type: 'piecewise', min: 0, max: mx, splitNumber: 5, calculable: false,
      orient: 'horizontal', left: 'center', bottom: 0, itemWidth: 12, itemHeight: 90,
      textStyle: { color: pal.dim, fontSize: 10 }, inRange: { color: ramp } };
    o.series = [{ name: series0.name, type: 'heatmap', data: series0.data || [],
      itemStyle: { borderColor: pal.panel, borderWidth: 2 }, emphasis: { scale: false } }];
    return o;
  }
  return o;
}

// 空数据判定（§E4 第三种空态）
function ovIsEmpty(kind, d) {
  if (!d) return true;
  const s0 = (d.series && d.series[0]) || null;
  if (kind === 'heatmap') return !((s0 && s0.data) || []).some((x) => x[2] > 0);
  if (kind === 'ring' || kind === 'ring2') return !((s0 && s0.data) || []).some((x) => Number(x.value) > 0);
  if (kind === 'hbar') return !((s0 && s0.data) || []).some((v) => Number(v) > 0);
  if (kind === 'closure') return !((s0 && s0.data) || []).some((v) => v !== null && v !== undefined);
  return !((s0 && s0.data) || []).some((v) => Number(v) > 0);
}

function ovSumEl(s) {
  const wrap = document.createElement('div');
  wrap.className = 'ov-sum';
  const v = document.createElement('div');
  v.className = 'ov-sum-v';
  let val = s.value;
  if (typeof val === 'number') {
    // unit 为空且值 ≤1 → 主进程给的是「率」（闭环率 / 完成率）小数，显示成百分比
    val = (s.unit === '' && val <= 1) ? Math.round(val * 100) + '%' : val.toLocaleString('zh-CN');
  }
  if (val === null || val === undefined || val === '') val = '—';
  v.textContent = String(val);
  if (s.unit) {
    const u = document.createElement('span');
    u.className = 'ov-sum-u';
    u.textContent = s.unit;
    v.appendChild(u);
  }
  const l = document.createElement('div');
  l.className = 'ov-sum-l';
  l.textContent = s.label;
  wrap.appendChild(v);
  wrap.appendChild(l);
  return wrap;
}

function ovCardEl(c) {
  const card = document.createElement('div');
  card.className = 'ov-card';
  card.dataset.key = c.key;
  card.tabIndex = 0; // §E5 键盘可达
  card.setAttribute('aria-label', c.title + '。口径：' + c.note);
  const head = document.createElement('div');
  head.className = 'ov-card-head';
  const ti = document.createElement('div');
  ti.className = 'ov-card-title';
  ti.textContent = c.title;
  head.appendChild(ti);
  const sp = document.createElement('span');
  sp.className = 'flex-sp';
  head.appendChild(sp);
  if (c.ranges && c.ranges.length > 1) {
    const rg = document.createElement('div');
    rg.className = 'ov-card-range';
    const cur = ovRangeOf(c);
    c.ranges.forEach((r) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip' + (r.n === cur ? ' active' : '');
      btn.dataset.n = String(r.n);
      btn.textContent = r.l;
      btn.title = '切换该图时间范围（只重绘本卡）';
      btn.addEventListener('click', (e) => { e.stopPropagation(); ovSetRange(c.key, r.n); });
      rg.appendChild(btn);
    });
    head.appendChild(rg);
  }
  card.appendChild(head);
  const body = document.createElement('div');
  body.className = 'ov-card-body';
  card.appendChild(body);
  const note = document.createElement('div');
  note.className = 'ov-card-note';
  note.textContent = c.note;
  note.title = c.note;
  card.appendChild(note);
  return card;
}

function ovBuildSkeleton(type) {
  if (!overviewEl) return;
  overviewEl.innerHTML = '';
  const sums = document.createElement('div');
  sums.className = 'ov-sums';
  for (let i = 0; i < 4; i++) { // 加载期占位，避免摘要条塌陷
    const s = document.createElement('div');
    s.className = 'ov-sum';
    const v = document.createElement('div');
    v.className = 'ov-sum-v';
    v.textContent = '—';
    const l = document.createElement('div');
    l.className = 'ov-sum-l';
    l.textContent = '加载中';
    s.appendChild(v); s.appendChild(l); sums.appendChild(s);
  }
  overviewEl.appendChild(sums);
  const grid = document.createElement('div');
  grid.className = 'ov-grid';
  (OV_CHARTS[type] || []).forEach((c) => {
    const card = ovCardEl(c);
    const body = card.querySelector('.ov-card-body');
    const sk = document.createElement('div');
    sk.className = 'ov-skel';
    sk.innerHTML = '<i></i><i></i>'; // 两条 --line 底灰条 + 呼吸（§E5 加载态）
    body.appendChild(sk);
    grid.appendChild(card);
  });
  overviewEl.appendChild(grid);
}

function ovDisposeAll() {
  for (const k in ovInstances) { try { ovInstances[k].dispose(); } catch (_) {} delete ovInstances[k]; }
}

// 按 key 找图表卡：用 class 选择器 + dataset 逐卡比对（不用属性选择器——vm/stub 解析不了它）
// （属性选择器在最小 DOM stub / 老引擎上支持不一，且这样只走一条 code path）
function ovCardOf(key) {
  if (!overviewEl) return null;
  const list = overviewEl.querySelectorAll('.ov-card');
  for (let i = 0; i < list.length; i++) if (list[i].dataset && list[i].dataset.key === key) return list[i];
  return null;
}

function ovMount(key, holder, opt) {
  if (!window.echarts) return false;
  try {
    if (ovInstances[key]) ovInstances[key].dispose();
    const inst = window.echarts.init(holder, null, { renderer: 'canvas' });
    inst.setOption(opt, true);
    ovInstances[key] = inst;
    return true;
  } catch (_) { return false; }
}

function ovCardFail(body, type) {
  body.innerHTML = '';
  const f = document.createElement('div');
  f.className = 'ov-card-fail';
  const t = document.createElement('span');
  t.textContent = '统计加载失败';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link-btn';
  b.textContent = '重试';
  b.addEventListener('click', (e) => { e.stopPropagation(); ovRender(type); });
  f.appendChild(t); f.appendChild(b); body.appendChild(f);
}

function ovRenderFail(type) {
  ovDisposeAll();
  if (!overviewEl) return;
  (OV_CHARTS[type] || []).forEach((c) => {
    const card = ovCardOf(c.key);
    if (card) ovCardFail(card.querySelector('.ov-card-body'), type);
  });
}

function ovPaint(type, res) {
  if (!overviewEl) return;
  const sums = overviewEl.querySelector('.ov-sums');
  if (sums) {
    sums.innerHTML = '';
    (res.summaries || []).forEach((s) => sums.appendChild(ovSumEl(s)));
  }
  const charts = OV_CHARTS[type] || [];
  if (!window.echarts) {
    charts.forEach((c) => { const card = ovCardOf(c.key); if (card) ovCardFail(card.querySelector('.ov-card-body'), type); });
    return;
  }
  const pal = ovPalette();
  let anyData = false;
  charts.forEach((c) => {
    const card = ovCardOf(c.key);
    if (!card) return;
    const body = card.querySelector('.ov-card-body');
    const d = res.charts ? res.charts[c.key] : null;
    if (ovIsEmpty(c.kind, d)) {
      body.innerHTML = '';
      const e = document.createElement('div');
      e.className = 'ov-card-empty';
      e.textContent = c.empty;
      body.appendChild(e);
      return;
    }
    anyData = true;
    body.innerHTML = '';
    const holder = document.createElement('div');
    holder.className = 'ov-chart';
    body.appendChild(holder);
    if (c.kind === 'ring2' && d.center) { // 环心大字用 HTML（E8 未引入 GraphicComponent，不走 ECharts 画字）
      const ce = document.createElement('div');
      ce.className = 'ov-ring-center';
      const nEl = document.createElement('div');
      nEl.className = 'n';
      nEl.textContent = Math.round((Number(d.center.value) || 0) * 100) + '%';
      const uEl = document.createElement('div');
      uEl.className = 'u';
      uEl.textContent = d.center.label || '';
      ce.appendChild(nEl); ce.appendChild(uEl); body.appendChild(ce);
    }
    if (!ovMount(c.key, holder, ovOption(c.kind, d, pal, ovRangeOf(c)))) ovCardFail(body, type);
  });
  if (charts.length && !anyData) { // §E4 第一种空态：一条数据都没有 → 整页级文案
    const grid = overviewEl.querySelector('.ov-grid');
    if (grid) {
      grid.innerHTML = '';
      const pe = document.createElement('div');
      pe.className = 'ov-page-empty';
      pe.textContent = OV_EMPTY_TEXT[type] || '暂无数据';
      grid.appendChild(pe);
    }
  }
}

// §E5：时间范围切换「只重绘该卡」——用已取回的粗粒度序列在渲染层切片，不重跑主进程统计
function ovSetRange(key, n) {
  ovRangeSel[key] = n;
  if (!overviewData) return;
  const type = overviewType || view;
  const card = ovCardOf(key);
  if (!card) return;
  Array.prototype.forEach.call(card.querySelectorAll('.ov-card-range .chip'), (ch) => {
    ch.classList.toggle('active', Number(ch.dataset.n) === n);
  });
  const c = (OV_CHARTS[type] || []).filter((x) => x.key === key)[0];
  const holder = card.querySelector('.ov-chart');
  if (!c || !holder || !ovInstances[key]) return;
  try { ovInstances[key].setOption(ovOption(c.kind, overviewData.charts[key], ovPalette(), n), true); } catch (_) {}
}

// §E7：主题切换 → 对已挂载图表逐个 setOption 重新喂色（不 dispose、不重建，避免闪白）
function ovRestyle() {
  if (!ovVisible() || !overviewData || !window.echarts || !overviewType) return;
  const pal = ovPalette();
  (OV_CHARTS[overviewType] || []).forEach((c) => {
    if (!ovInstances[c.key]) return;
    try { ovInstances[c.key].setOption(ovOption(c.kind, overviewData.charts[c.key], pal, ovRangeOf(c)), true); } catch (_) {}
  });
}

// 让位 / 隐藏（§E3 边界 4）：dispose 全部实例，右侧交还文档区
function hideOverview() {
  if (!overviewEl) return;
  if (!overviewEl.classList.contains('hidden')) {
    ovDisposeAll();
    overviewEl.classList.add('hidden');
    overviewEl.innerHTML = '';
  }
  overviewType = '';
  overviewData = null;
  overviewLoading = false;
  if (mindmapOpen || isWritable()) return; // 编辑 / 脑图通道各管各的右侧，不在此插手
  if (currentRel) {
    contentEl.classList.remove('hidden');
    emptyEl.style.display = 'none';
  } else {
    contentEl.classList.add('hidden');
    editorEl.classList.add('hidden');
    emptyEl.style.display = '';
  }
}

async function ovRender(type) {
  if (!overviewEl || !isTypeView(type)) return;
  const seq = ++overviewSeq;
  overviewLoading = true;
  overviewType = type;
  overviewData = null;
  ovBuildSkeleton(type);
  const to = ovTodayISO();
  const days = OV_RANGE_DAYS[type] || 30;
  let res = null;
  try {
    res = await window.api.statsOverview({ type: type, range: { from: ovAddDays(to, -(days - 1)), to: to } });
  } catch (err) {
    res = { ok: false, error: (err && err.message) || 'IPC_FAIL' };
  }
  if (seq !== overviewSeq) return;               // 已被更新的请求取代
  if (!ovVisible() || view !== type) return;     // 期间已让位 / 换了视图 → 丢弃回填
  overviewLoading = false;
  if (!res || !res.ok) { ovRenderFail(type); return; } // §E5 失败态：卡内 --danger + 重试，不弹 toast
  overviewData = res;
  ovPaint(type, res);
}

// 唯一裁决点：总览页 ↔ 文档区 / #empty-state 的归属全在这里收口
function updateOverview() {
  if (!overviewEl) return;
  if (!ovTakeover()) { hideOverview(); return; }
  // ★ 接管右侧必须**同时收起文档区 / #empty-state**：否则「进入类型视图时已有一篇文档打开」
  //   会变成总览与文档两区同显（#content 与 #overview 是 #reader 的兄弟节点，各自管各自显隐）。
  //   与 renderCurrent（阅读分支的 ovTakeover() 判断）互为逆操作，两处都改才闭环。
  overviewEl.classList.remove('hidden');
  contentEl.classList.add('hidden');
  emptyEl.style.display = 'none';
  const type = view;
  // §E8 生命周期：类型切换 = 离开上一个视图 → 先 dispose 旧类型全部实例再重建，
  // 否则旧 3 张图的 canvas / 内部缓存会随「换个视图」越积越多（长挂机内存增长）。
  if (overviewType !== type) ovDisposeAll();
  if (overviewType !== type || (!overviewData && !overviewLoading)) ovRender(type);
}

// §E8 生命周期：窗口 resize → 已挂载图表统一 resize()（沿用既有节流风格 ≥120ms）
// v2.11 R-B8：抽成可复用函数——停靠/拖出/分隔条调宽改变的是 #reader-wrap 容器宽度而非窗口大小，
// window resize 监听挂不住，必须由停靠链路显式调用本函数补触发 ECharts 重排。
let ovResizeTimer = null;
function ovResizeCharts() {
  if (!ovVisible()) return;
  clearTimeout(ovResizeTimer);
  ovResizeTimer = setTimeout(() => {
    for (const k in ovInstances) { try { ovInstances[k].resize(); } catch (_) {} }
  }, 150);
}
window.addEventListener('resize', ovResizeCharts);

// ===== 数据刷新 =====
async function refresh(silent) {
  const treeRes = await window.api.listTree();
  tree = treeRes.tree || [];
  flatFiles = treeRes.flat || [];
  const lib = treeRes.library;
  if (lib) {
    // v2.16 M2-b2b：库完整路径收进库选择器悬停提示（原 #lib-path 常显行已撤下侧栏）
    libSelect.title = '切换文档库 · ' + lib.path;
    dirTextEl.textContent = lib.exists ? flatFiles.length + ' 篇 · ' + lib.name : '路径不存在：' + lib.path;
    // v2.16 M2-b2：#npin 复用同一处已算好的 flatFiles.length（不新造统计口径）
    if (npinEl) npinEl.textContent = String(flatFiles.length);
  } else {
    libSelect.title = '尚未添加文档库：点顶栏「＋库」添加一个文件夹';
    dirTextEl.textContent = '—';
    if (npinEl) npinEl.textContent = '—';
  }
  const listRes = await window.api.listExcerpts();
  items = listRes.items || [];
  renderTypeChips();
  renderTree();
  // v2.9 P2：list / note / meeting / diary 四种视图共用 #list 面板（note、meeting 只差过滤口径）
  if (view === 'list' || view === 'note' || view === 'meeting') renderList(silent); // v2.6 D9：silent=外部变更，不重播交错入场
  if (view === 'diary') renderDiary(); // v2.4 F1：外部变更/新建后日记视图同步
  if (view === 'todo') renderTodo(silent); // v2.8 #4：外部变更/切库后待办视图同步（主进程按 mtime 自然重扫变动文件）
  // v2.9 P3：类型视图下数据源变化（切库 / 外部文件变更 / 新建 / 删除）→ 总览页图表随侧栏同步重取。
  // 只在「已渲染过一次」时动作（overviewData 非空），避免启动时与 setView 的首次取数重复一遍。
  if (ovVisible() && overviewData && isTypeView(view)) ovRender(view);
  renderDocPeek(); // v2.18 M1：数据/视图变化后同步「文档」悬停浮层（覆盖 tree / diary / todo 等不调 renderList 的档）
}

function resolveInitialFile() {
  const last = settings.lastFile;
  if (last && last.libraryId === activeLibId && flatFiles.some((f) => f.rel === last.rel)) return last.rel;
  return flatFiles[0].rel;
}

// ===== 目录树 =====
function currentKw() {
  return (searchEl.value || '').trim().toLowerCase();
}

function nodeMatches(node, kw) {
  if (!kw) return true;
  if (node.kind === 'file') {
    return (node.title || '').toLowerCase().includes(kw) || node.name.toLowerCase().includes(kw);
  }
  return node.children.some((c) => nodeMatches(c, kw));
}

/* V3_S03_EXT_BADGE_BEGIN */
// v3.0 外壳批次（REQ-S03）:树视图的文件类型徽标文案（零 IO：只看文件名后缀）。
//   返回 '' = 不画徽标（保持老库纯 md 目录树的清爽；md 才是主力格式，每行都挂 MD 反而变噪声）。
//   ★ 只读文件（PDF / Office）**恒画**：这类文件在树里与 md 长得一样、但双击行为完全不同（交系统程序），
//     不标出来用户会双击后才明白「为什么改不了」。
//   ★ 与 #list 的 .fmt-badge 同口径取后缀（it.file.split('.').pop().toUpperCase()），不引第二套映射表。
const TREE_BADGE_EXT = { pdf: 'PDF', docx: 'DOCX', xlsx: 'XLSX', pptx: 'PPTX', txt: 'TXT' };
function fileExtBadge(fileName) {
  const nm = String(fileName || '');
  const i = nm.lastIndexOf('.');
  if (i < 0) return '';
  const ext = nm.slice(i + 1).toLowerCase();
  if (ext === 'md' || ext === 'markdown') return ''; // 主力格式不挂徽标（避免每行都是 MD）
  return TREE_BADGE_EXT[ext] || ext.toUpperCase();
}
/* V3_S03_EXT_BADGE_END */

function renderTree() {
  treeEl.innerHTML = '';
  if (!flatFiles.length && !tree.length) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = activeLibId ? '这个库里还没有 markdown 文档，右键可新建' : '点上方「＋库」添加一个文件夹';
    treeEl.appendChild(tip);
    return;
  }
  const kw = currentKw();
  renderNodes(tree, treeEl, 0, kw);
  if (!treeEl.children.length) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '没有匹配的文档';
    treeEl.appendChild(tip);
  }
}

function renderNodes(nodes, container, depth, kw) {
  for (const node of nodes) {
    if (!nodeMatches(node, kw)) continue;
    const row = document.createElement('div');
    row.className = 'node ' + (node.kind === 'dir' ? 'dir' : 'file');
    if (node.kind === 'file' && node.rel === currentRel) row.classList.add('active');
    row.dataset.rel = node.rel;
    row.dataset.kind = node.kind;
    row.style.paddingLeft = 6 + depth * 14 + 'px';

    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.textContent = node.kind === 'dir' ? (expanded.has(node.rel) || kw ? '▾' : '▸') : '·';
    row.appendChild(caret);

    /* V3_S02_DIR_OPEN_BEGIN */
    // v3.0 外壳批次（REQ-S02）：把「文件夹已展开」这个态**写进 DOM**。
    //   缺陷实锤：此前展开态只体现在 caret 字形（▸/▾，10px、--text-dim 灰）上，整行没有任何态样式 ——
    //   而文件行的「选中」有 .active 实底可画。用户点文件夹后唯一反馈是那个 10px 小箭头翻了个面，
    //   体感就是「点了没反应 / 这行不像能被选中」。
    //   ★ 只加属性、不新增 class：CSS 侧用 .node.dir[data-open="1"] 承接（styles.css 同批），
    //     .node / .node.dir / .node.active 三个既有选择器与既有门禁断言全部不受影响。
    //   ★ 搜索态（kw 非空）时子树是强制展开的，不是用户意图 → 仍写 1（视觉与「看得到的内容」一致），
    //     与 caret 的 kw 分支判定保持同一口径，避免「箭头说展开、行说没展开」的自相矛盾。
    if (node.kind === 'dir') row.dataset.open = (expanded.has(node.rel) || kw) ? '1' : '0';
    /* V3_S02_DIR_OPEN_END */

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = node.kind === 'dir' ? node.name : node.date ? node.date + '  ' + node.title : node.title;
    row.appendChild(name);

    /* V3_S03_TYPE_MARK_BEGIN */
    // v3.0 外壳批次（REQ-S03 / 反馈 #10）：「标签类型」层 —— 文件夹与文件一眼可分。
    //   ★ 既有能力核查（先查后造，别新造平行系统）：
    //     · 文件夹侧：caret 已有 ▸/▾ 折叠箭头（1748 上方），缺的是**文件夹图形本身**（全仓无 folder 图标）。
    //     · 文件侧：`#list` 的二进制文件已有 .fmt-badge（styles.css:5549，renderList 里画 ext），
    //       但那套只在列表视图、且只覆盖 PDF；树视图对**所有**文件都没有类型标记 —— 所以 md 与 pdf 在树里
    //       长得一模一样，用户分不清「能编辑的 md」与「双击交系统程序的 pdf」。
    //   ★ 为什么不在主进程给 tree 节点补 type 字段：树视图**没有** it.type 的来源（excerpts:list 才有，
    //     它要读全文；tree:list 刻意不读全文 —— 否则每次重绘目录树都要全库 IO）。用统一后缀徽标
    //     （MD / TXT / PDF）是唯一**零额外 IO** 的类型信号，且与 .fmt-badge 同一套视觉语言（不新造样式族）。
    //   ★ 不动 name.textContent 的既有格式（date + title）：门禁与用户习惯都依赖它，徽标只**追加**在后。
    if (node.kind === 'dir') {
      const di = document.createElement('span');
      di.className = 'dir-mark';
      di.setAttribute('aria-hidden', 'true'); // 纯视觉；语义由 .caret + 行 role/text 承担
      // ★ 用 icons.js 的 folder 图标，不用 emoji（审查建议 S-1）：
      //   ① emoji 由系统字体渲染，Windows / macOS / Linux 三套长相完全不同（同一行里文件夹
      //      字形与 .caret 的 ▸ 也会因字体回退出现基线错位）；线性 SVG 则处处一致。
      //   ② emoji 是彩色的、不吃 currentColor —— `.node.dir.active` 反色时，
      //      文字与 .node-ext 徽标都变 --on-accent，只有那个字形仍是自己的黄褐色（割裂）。
      //      换 SVG（stroke="currentColor"）后反色自然跟随。
      //   ③ icons.js:116 早就有 'folder'，注释明写「后续『打开文件夹』等批次要用」——
      //      本处正是它的第一个消费点，不新造图形。
      //   守卫写法与 19458 / 19818 同范式（typeof 先探，避免 ReferenceError）；未加载则留空。
      di.innerHTML = (typeof iconSvg === 'function') ? iconSvg('folder', 15) : '';
      row.insertBefore(di, caret);
    } else {
      /* V3_S03_FILE_ICON_BEGIN */
      // ★★ 文件行也必须有前置图标（S-1 返工）。原来的错：只有文件夹插 .dir-mark，
      //   文件行仅挂**右侧** .node-ext 徽标，而 fileExtBadge() 对 md/markdown 返回空串
      //   → 最主力的 md 文件整行只有「·」+ 标题，树视图里一个类型标记都没有。
      //   连带后果是**两行文字左对齐差 18px**（.node 是 flex+gap:4，算子元素链）：
      //     文件夹行 6 + caret12 + gap4 + dirMark16 + gap4 = 42
      //     文件行   6 + caret12 + gap4                    = 22
      //   → 于是把文件夹同款容器插在 caret **之前**（同位置、同 class、同尺寸），
      //     两行的前置链变成完全相同的 [dir-mark][caret]，名字起点自然对齐。
      //   ★ 为什么复用 .dir-mark 而不新造 class：它要表达的语义就是「行首类型图形」，
      //     dir/file 只是这张图形换了内容 —— 同一概念用同一套样式，不新造第二套（02 §5.2 精神）。
      //   ★ 形状本身即区分（文件夹图形 vs 单页带折角），不再依赖右侧徽标 —— 兑现 REQ-S03 ①。
      const fi = document.createElement('span');
      fi.className = 'dir-mark';
      fi.setAttribute('aria-hidden', 'true');
      fi.innerHTML = (typeof iconSvg === 'function') ? iconSvg('file', 15) : '';
      row.insertBefore(fi, caret);
      /* V3_S03_FILE_ICON_END */
      const ext = fileExtBadge(node.name);
      if (ext) {
        const b = document.createElement('span');
        b.className = 'node-ext' + (node.binary ? ' ro' : '');
        b.textContent = ext;
        // title 说清「能不能编辑」—— 这与 #list 的 fmt-badge 同口径（只读文件双击交系统程序）
        b.title = node.binary ? '只读文件，双击用系统程序打开' : '可编辑的 Markdown 文档';
        row.appendChild(b);
      }
    }
    /* V3_S03_TYPE_MARK_END */

    if (node.kind === 'file') {
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', node.rel);
        e.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('click', () => openFile(node.rel));
    } else {
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
      row.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        row.classList.remove('drop-target');
        const srcRel = e.dataTransfer.getData('text/plain');
        if (srcRel && srcRel !== node.rel) await moveEntry(srcRel, node.rel);
      });
      row.addEventListener('click', () => {
        if (expanded.has(node.rel)) expanded.delete(node.rel);
        else expanded.add(node.rel);
        renderTree();
      });
    }
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showCtxMenu(e.clientX, e.clientY, { kind: node.kind, rel: node.rel, name: node.name, title: node.title });
    });
    treeEl.appendChild(row);

    if (node.kind === 'dir' && (expanded.has(node.rel) || kw)) {
      renderNodes(node.children, container, depth + 1, kw);
    }
  }
}

function autoExpandRootDirs() {
  if (expanded.size) return;
  for (const n of tree) if (n.kind === 'dir') expanded.add(n.rel);
}

treeEl.addEventListener('dragover', (e) => {
  if (e.target === treeEl) e.preventDefault();
});
treeEl.addEventListener('drop', async (e) => {
  if (e.target !== treeEl) return;
  e.preventDefault();
  const srcRel = e.dataTransfer.getData('text/plain');
  if (srcRel) await moveEntry(srcRel, '');
});

/* V3_OFFICE_UI_BEGIN */
// ===== v3.0 批 4（REQ-2012/2013）：Office 只读导入（UI 主动路径）=====
// 三条设计口径：
//   ① UI 导入**不设审批**（用户显式动作）；AI 工具 office.import_doc 才走既有审批链 —— 两者共用主进程同一实现。
//   ② 全局拖放**只在系统文件拖进来时**接管（dataTransfer.files.length > 0）；库内拖拽走 text/plain，
//      一律放行给既有树/行 handler。且必须 capture：既有 dir 行 drop 里 stopPropagation，冒泡阶段收不到。
//   ③ 降级清单逐条告知（feature / count / where）；「不再提示」= settings.officeHintShown 一次性记忆位。
const OFFICE_EXT_RE = /\.(docx|xlsx|pptx)$/i;

/** 多文件降级项摊平成一维（弹窗按「文件：特性 ×N（位置）」逐条讲） */
function officeDegradeRows(files) {
  const rows = [];
  for (const f of (files || [])) {
    for (const d of (f.degrade || [])) {
      rows.push({ name: f.name || f.docPath || '', feature: d.feature, count: d.count, where: d.where });
    }
  }
  return rows;
}

/** 降级清单弹窗：丢了什么 / 丢了多少 / 在哪丢的 +「不再提示」 */
function showOfficeDegrade(rows) {
  if (!rows || !rows.length || settings.officeHintShown) return Promise.resolve(null);
  const body = document.createElement('div');
  body.className = 'office-degrade';
  const ul = document.createElement('ul');
  ul.className = 'office-degrade-list';
  for (const r of rows) {
    const li = document.createElement('li');
    li.textContent = (r.name ? r.name + '：' : '') + r.feature + ' ×' + r.count + (r.where ? '（' + r.where + '）' : '');
    ul.appendChild(li);
  }
  body.appendChild(ul);
  const tip = document.createElement('p');
  tip.className = 'office-degrade-tip';
  tip.textContent = '以上内容无法转成 Markdown，已跳过；原文件未改动。';
  body.appendChild(tip);
  const label = document.createElement('label');
  label.className = 'office-degrade-hint';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  label.appendChild(cb);
  label.appendChild(document.createTextNode(' 不再提示'));
  body.appendChild(label);
  return openModal({
    title: '导入完成（有内容降级）',
    body,
    wide: true,
    okText: '知道了',
    cancelText: null,
    onOk: () => {
      // 勾了就记一次性位（走 persist 唯一写盘链路，不新增 saveTimer）
      if (cb.checked) persist({ officeHintShown: true });
      return true;
    },
  });
}

/** 导入结果统一收口：刷新 + toast + 降级弹窗（两个入口共用，不各写一套） */
async function afterOfficeImport(res) {
  if (!res || !res.ok) {
    toast('导入失败：' + ((res && (res.message || res.error)) || '未知错误'), true);
    return false;
  }
  const d = (res && res.data) || {};
  if (d.canceled) return false;
  const files = d.files || [];
  if (!files.length) return false;
  await refresh();
  toast('已导入 ' + files.length + ' 份文档（只读转 Markdown，原文件未改动）');
  await showOfficeDegrade(officeDegradeRows(files));
  return true;
}

/** 入口 A：原生多选对话框（UI 主动导入，不审批） */
async function importOfficeByDialog(relDir) {
  if (!window.api || typeof window.api.officeImport !== 'function') { toast('当前版本不支持 Office 导入', true); return false; }
  let res = null;
  try { res = await window.api.officeImport({ relDir: relDir || '' }); } catch (e) { toast('导入失败：' + (e && e.message), true); return false; }
  return afterOfficeImport(res);
}

/** 入口 B：拖放已拿到绝对路径（AI 工具走注册表通道，不经过这里） */
async function importOfficePaths(paths, relDir) {
  const list = (paths || []).filter((p) => typeof p === 'string' && p && OFFICE_EXT_RE.test(p));
  if (!list.length) return false;
  if (!window.api || typeof window.api.officeConvert !== 'function') { toast('当前版本不支持 Office 导入', true); return false; }
  let res = null;
  try { res = await window.api.officeConvert({ filePaths: list, relDir: relDir || '' }); } catch (e) { toast('导入失败：' + (e && e.message), true); return false; }
  return afterOfficeImport(res);
}

/** 全局拖放：只在「系统文件拖进来」时接管（内部拖拽不抢事件） */
function bindOfficeDrop() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const hasFiles = (e) => !!(e && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0);
  const onDragOver = (e) => {
    if (!hasFiles(e)) return; // 库内拖拽（text/plain）一律放行
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const onDrop = (e) => {
    if (!hasFiles(e)) return; // 不抢既有库内移动逻辑
    e.preventDefault();
    e.stopPropagation(); // capture 阶段就拦住：不让树/行 handler 再走一遍 moveEntry
    const files = Array.prototype.slice.call(e.dataTransfer.files || []);
    const paths = [];
    for (const f of files) {
      // Electron ≥32 已移除 File.path（本工程 33）→ 只能走 preload 的 webUtils 桥
      const p = (typeof window.api.getPathForFile === 'function') ? window.api.getPathForFile(f) : ((f && f.path) || '');
      if (typeof p === 'string' && p) paths.push(p);
    }
    if (!paths.length) { toast('没能读取拖入文件的路径', true); return; }
    const hit = paths.filter((p) => OFFICE_EXT_RE.test(p));
    if (!hit.length) { toast('只支持 .docx / .xlsx / .pptx（旧版格式请先另存为新格式）', true); return; }
    // v3.0 批 5（裁决 3）：拖到目录行 → 落该目录；空白处 → 落库根（认 data-rel，不猜）
    const row = (e.target && e.target.closest) ? e.target.closest('[data-rel]') : null;
    const relDir = (row && row.dataset && row.dataset.kind === 'dir') ? row.dataset.rel : '';
    importOfficePaths(hit, relDir);
  };
  window.addEventListener('dragover', onDragOver, { capture: true });
  window.addEventListener('drop', onDrop, { capture: true });
}
bindOfficeDrop();
/* V3_OFFICE_UI_END */

/* V3_OFFICE_EXPORT_BEGIN */
// ===== v3.0 批 5（REQ-2102~2104）：md → docx / xlsx 导出（UI 侧收口）=====
// 三条口径：
//   ① **绝不回写原文件**：一律 `xxx-导出.docx`，已存在则递增（命名与判定都在主进程 exportDoc 单点）。
//   ② **保真边界前置告知**：导出前先把「不会带过去的东西」逐条列清（一次性位 officeExportHintShown）。
//   ③ 默认格式跟场景走（getSceneExportFormat：md / docx），只影响「默认高亮」，**不改动了既有 doExport(html/pdf)**。
const OFFICE_EXPORT_LOSSES = [
  { feature: '页眉页脚 / 页码', why: 'Markdown 没有页面概念' },
  { feature: '目录（TOC 域）', why: '域代码不参与转换，可在 Word 里一键重新生成' },
  { feature: '脚注 / 尾注 / 批注 / 修订痕迹', why: '只在导入时作为降级项告知，导出不重建' },
  { feature: '图片与浮动对象', why: '本地图片不内嵌（避免把二进制塞进 docx，体积不可控）' },
  { feature: '主题 / 字体方案 / 段落分节', why: '使用内置 Heading1~3 + 正文样式' },
  { feature: '代码块高亮', why: '导出为等宽段落（颜色与 token 不保留）' },
  { feature: '引用块样式', why: '导出为左缩进段落，`>` 标记不保留' },
];

/** 场景默认导出格式 → 只认 md / docx（exportFormat 值域外的值一律回落 docx） */
function officeExportDefault(libId) {
  const v = String(getSceneExportFormat(libId) || 'md').toLowerCase();
  return v === 'md' ? 'md' : 'docx';
}

/** 保真边界告知（一次性；勾「不再提示」→ persist officeExportHintShown） */
function showOfficeExportNotice(format) {
  if (settings.officeExportHintShown) return Promise.resolve(true);
  const body = document.createElement('div');
  body.className = 'office-degrade';
  const head = document.createElement('p');
  head.className = 'office-degrade-tip';
  head.textContent = '将导出为 ' + String(format || 'docx').toUpperCase() + '。以下内容不会带过去：';
  body.appendChild(head);
  const ul = document.createElement('ul');
  ul.className = 'office-degrade-list';
  for (const it of OFFICE_EXPORT_LOSSES) {
    const li = document.createElement('li');
    li.textContent = it.feature + ' —— ' + it.why;
    ul.appendChild(li);
  }
  body.appendChild(ul);
  const label = document.createElement('label');
  label.className = 'office-degrade-hint';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  label.appendChild(cb);
  label.appendChild(document.createTextNode(' 不再提示'));
  body.appendChild(label);
  return openModal({
    title: '导出为 Office 文档',
    body,
    wide: true,
    okText: '继续导出',
    cancelText: null,
    onOk: () => {
      if (cb.checked) persist({ officeExportHintShown: true });
      return true;
    },
  });
}

// ===== v3.0 批 8d（REQ-2403 / D-65）：pptx 的保真边界 =====
// ★ 为什么不并进上面那份 OFFICE_EXPORT_LOSSES：两份说的是**不同的东西**。
//   docx 那份讲「哪些页面概念类的东西不会带过去」（页眉页脚/目录/脚注…，与内容无关）；
//   pptx 这份讲「版式与格式层面的取舍」（一页一个 `##`、不套版式、不要动画…）。
//   混在一起会让两边都不准：用户在 pptx 弹窗里看到「脚注不重建」只会困惑。
const OFFICE_EXPORT_LOSSES_PPTX = [
  { feature: '版式与母版', why: '只用「标题 + 正文」两个文本框，不套用母版版式；打开 PowerPoint 后自行调版' },
  { feature: '一节一页，不自动拆页', why: '一节要点再多也只排一页 —— 「一页一个 `##`」的可预期性优先于版面美观' },
  { feature: '动画 / 切换 / 演讲者备注', why: 'Markdown 没有对应结构，导出不生成' },
  { feature: '文本框位置与字号微调', why: '位置与字号按固定比例给，不做逐页排版' },
];

/**
 * pptx 保真边界告知 —— **每次导出都弹**。
 * ★ 与 docx 那份是两套语义：docx 讲「哪些东西不会带过去」（静态），
 *   pptx 这份讲「**本次**内容被改写成什么」（必须带本次计数）。
 *   D-65 原文「降级清单弹窗不是可选项」：一次性位在这里等于主动放弃告知 ——
 *   所以这里**不读 officeExportHintShown**，也不写它。
 * @param {{slides?:number, degrade?:Array<{feature:string,count:number,where:string}>}} info
 */
function showPptxExportNotice(info) {
  const data = info || {};
  const body = document.createElement('div');
  body.className = 'office-degrade';
  const head = document.createElement('p');
  head.className = 'office-degrade-tip';
  head.textContent = '将导出为 PPTX（共 ' + (data.slides || 0) + ' 页）。本次内容按下列方式改写：';
  body.appendChild(head);
  const ul = document.createElement('ul');
  ul.className = 'office-degrade-list';
  for (const it of (data.degrade || [])) {
    const li = document.createElement('li');
    li.className = 'office-degrade-count';
    li.textContent = '本次有 ' + it.count + ' 处' + it.feature + '（' + it.where + '）';
    ul.appendChild(li);
  }
  for (const it of OFFICE_EXPORT_LOSSES_PPTX) {
    const li = document.createElement('li');
    li.textContent = it.feature + ' —— ' + it.why;
    ul.appendChild(li);
  }
  body.appendChild(ul);
  return openModal({
    title: '导出为 PowerPoint',
    body,
    wide: true,
    okText: '继续导出',
    // ★ 批 8d 复核退回：原来这里是 cancelText: null（只有「继续导出」一个按钮）。
    //   但 D-65 说「降级清单不是可选项」指的是**必须展示**，不是**不许退出**。
    //   只留一个按钮 → 用户想反悔只能靠猜「X / ESC 能不能关」；
    //   而 exportOffice 那边若把返回值丢了，X/ESC 关掉还会照导出（更糟）。
    //   可见出口比隐藏出口清楚，所以给一个真的「取消」。
    cancelText: '取消',
  });
}

/** 导出（唯一入口：菜单与命令面板都转调它；不复制逻辑） */
async function exportOffice(rel, format) {
  const target = String(rel || currentRel || '');
  if (!target) { toast('先打开一篇文档再导出', true); return false; }
  if (!window.api || typeof window.api.officeExport !== 'function') { toast('当前版本不支持 Office 导出', true); return false; }
  const fmt = String(format || officeExportDefault(activeLibId));
  if (fmt === 'pptx') {
    // ★ 批 8d（D-65）：pptx 的清单讲的是「**本次**内容被改写成什么」，所以先 dryRun 拿计数再确认，
    //   dryRun 走同一条 office:export（args.dryRun），零新通道，且不写盘。
    const dry = await window.api.officeExport({ rel: target, format: 'pptx', dryRun: true });
    if (!dry || !dry.ok) {
      toast('导出失败：' + ((dry && (dry.message || dry.error)) || '未知错误'), true);
      return false;
    }
    // ★ 必须接住返回值：openModal 取消 / ESC / 点遮罩三条路径都 resolve(null)，
    //   只有「继续导出」才 resolve(true)。返回值一丢，用户关掉弹窗照样导出，
    //   他还以为自己取消了 —— 用户的动作语义被丢弃。
    const go = await showPptxExportNotice(dry.data || {});
    if (!go) return false;
    const r = await window.api.officeExport({ rel: target, format: 'pptx' });
    if (!r || !r.ok) { toast('导出失败：' + ((r && (r.message || r.error)) || '未知错误'), true); return false; }
    const out = r.data || {};
    toast('已导出 ' + (out.rel || '') + '（PPTX，' + (out.slides || 0) + ' 页）');
    return true;
  }
  // ★ 同 pptx 分支：docx 这份从批 5 起就是「await 完不管返回值」，一起修。
  //   注意 showOfficeExportNotice 在 officeExportHintShown 为真时直接 resolve(true)，
  //   所以勾过「不再提示」的用户不受影响，不会平白多一次点击。
  const go = await showOfficeExportNotice(fmt);
  if (!go) return false;
  const r = await window.api.officeExport({ rel: target, format: fmt });
  if (!r || !r.ok) { toast('导出失败：' + ((r && (r.message || r.error)) || '未知错误'), true); return false; }
  const d = r.data || {};
  toast('已导出 ' + (d.rel || '') + '（' + String(d.format || fmt).toUpperCase() + '）');
  if (d.format === 'md') await refresh(); // md 副本进库 → 列表可见
  return true;
}

/** 导出菜单项（含场景默认标记；officeOn=false 时整组不出现） */
function officeExportMenuItems(rel) {
  if (!isOfficeEnabled(activeLibId)) return [];
  const def = officeExportDefault(activeLibId);
  return [
    { format: 'docx', label: '导出为 Word（.docx）' },
    { format: 'xlsx', label: '导出为 Excel（.xlsx）' },
    { format: 'pptx', label: '导出为 PowerPoint（.pptx）' },
    { format: 'md', label: '导出为 Markdown 副本' },
  ].map((it) => ({
    format: it.format,
    label: it.label + (it.format === def ? ' · 默认' : ''),
    run: () => exportOffice(rel, it.format),
  }));
}
/* V3_OFFICE_EXPORT_END */

// ===== 列表模式 =====
// 标签跨库（§14.5）：settings.tagSelection = { [libraryId]: tagId | '' }，'' = 全部
const TAG_NONE = '__none__'; // 「未分类」筛选哨兵（it.type === ''）
function currentTagMemory() {
  const m = settings.tagSelection || {};
  return m[activeLibId] || '';
}
function setTagMemory(tagId) {
  const m = Object.assign({}, settings.tagSelection);
  m[activeLibId] = tagId || '';
  settings.tagSelection = m;
  persist({ tagSelection: m }); // 点击即写（不等切库）
}
// 切库规则：新库存在同名标签 → 自动选中同名；不存在 → 回落「全部」并覆写记忆为 ''（不留幽灵意图）
function syncTagSelection() {
  const m = settings.tagSelection || {};
  // ★ v3.0 批 3（H2/REQ-2008）：区分「用户主动选了全部（键存在且为空）」与「本库从未选过（无键）」。
  //   无键 → 用场景默认类型（typeKeys 里第一个已建类型）；有键且空 → 尊重用户「全部」，不再回弹场景默认。
  //   （若不区分，用户点「全部」后每次渲染都会被场景默认拽回去 —— 交互死锁。）
  const hasKey = Object.prototype.hasOwnProperty.call(m, activeLibId);
  const remembered = currentTagMemory();
  if (!remembered) { currentType = hasKey ? '' : sceneDefaultTypeLabel(); return; }
  // v2.9 P2：存在性判定走类型匹配集——否则「摘抄笔记」的记忆会在只有作者分类档的库里被误清
  const exists = items.some((it) => typeMatches(it, remembered));
  if (exists) currentType = remembered;
  else { currentType = ''; setTagMemory(''); }
}
/**
 * v2.9 P2：类型筛选的匹配集（标签 → 允许的 `it.type` 取值集合）——**唯一实现**。
 * 被 chips 计数 / chips 过滤 / 类型视图过滤 / 记忆校验四处共用，保证
 * 「chip 上显示几条」与「点进去看到几条」永远一致。
 * 非类型标签（库里自有标签如「甲」）退化为精确匹配。
 */
function typeMatchSet(label) {
  const d = typeDefByLabel(label);
  return (d && d.match && d.match.length) ? d.match : [label];
}
function typeMatches(it, label) {
  if (label === TAG_NONE) return !it.type;
  if (!label) return true;
  return typeMatchSet(label).includes(it.type || '');
}
// 顺序：全部（固定第一）→ TYPE_ORDER 命中 → 其余标签按首次出现顺序 → 未分类（固定最后，仅计数>0 渲染）
function orderedTypeKeys(counts) {
  const seen = [];
  for (const it of items) {
    const t = it.type || TAG_NONE;
    if (t !== TAG_NONE && !seen.includes(t)) seen.push(t);
  }
  return TYPE_ORDER.filter((t) => counts[t]).concat(seen.filter((t) => !TYPE_ORDER.includes(t)));
}
function renderTypeChips() {
  syncTagSelection();
  const counts = {};
  let noneCount = 0;
  for (const it of items) {
    if (it.type) counts[it.type] = (counts[it.type] || 0) + 1;
    else noneCount++;
  }
  // v2.9 P2：类型标签（如「摘抄笔记」）的计数按匹配集统计——否则 chip 写 3、点进去看到 8 条
  for (const d of TYPE_DEFS) {
    if (d.match && d.match.length > 1 && d.match.some((l) => counts[l])) {
      counts[d.label] = d.match.reduce((a, l) => a + (counts[l] || 0), 0);
    }
  }
  typeChipsEl.innerHTML = '';
  const defs = [{ key: '', label: '全部', count: items.length }]; // 空库也只保留「全部」
  for (const t of orderedTypeKeys(counts)) defs.push({ key: t, label: t, count: counts[t] });
  if (noneCount > 0) defs.push({ key: TAG_NONE, label: '未分类', count: noneCount });
  for (const d of defs) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (currentType === d.key ? ' active' : '');
    // 标签名 >12 字 ellipsis + title 全量（§14.5 边界）
    const long = d.label.length > 12;
    chip.textContent = (long ? d.label.slice(0, 12) + '…' : d.label) + ' ' + d.count;
    chip.title = long ? d.label + '（' + d.count + '）' : '';
    chip.addEventListener('click', () => {
      // 点已选 chip = 回「全部」（二次点击取消）
      currentType = currentType === d.key ? '' : d.key;
      setTagMemory(currentType);
      renderTypeChips();
      renderList();
    });
    typeChipsEl.appendChild(chip);
  }
  renderTypeOps(); // v2.16 M1-b / v2.19 B1：类型操作条与标签 chip 同步（操作条随 view，胶囊随 currentType，两套语义）
}

// ===== v2.19 B1：类型操作条（#type-ops）—— 承接原 #type-dock 单行六件套 =====
// 落点：`.sidebar-head` 内、#side-tools 之后；**view ∈ {diary,note,meeting,todo}** 时显示（setView 收口）。
// 内容：图标 + 类名 + 计数徽标 + 绑定路径 + ＋新建（该类模板 + 归档到绑定路径）+ 右键改归档路径。
// ★ 与 #type-chips（T1 类型筛选胶囊，仅列表视图可见）**是两套**：操作条回答「我在哪个类型视图 / 它的归档在哪」，
//   胶囊回答「列表里筛了什么类型」。二者刻意不合并。
// ★ 四类「进视图」入口已升为 rail 标签（能力 1 迁出本函数）——故本操作条不再有「点行进视图」，
//   它只承载「当前视图的归档管理」三件事（＋新建 / 右键改路径 / 计数与路径展示）。
/* V219_B1B_OPS_BEGIN */
function renderTypeOps() {
  if (!typeOpsEl) return;
  // v2.19 B1：操作条只在「当前 view 属四类内容视图」时显示（其余档空 + hidden，不占位）。
  const d = TYPE_DEFS.find((x) => x.key === view) || null;
  if (!d) { typeOpsEl.innerHTML = ''; typeOpsEl.classList.add('hidden'); return; }
  typeOpsEl.classList.remove('hidden');
  const counts = {};
  for (const it of items) if (it.type) counts[it.type] = (counts[it.type] || 0) + 1;
  // v2.9 P2：计数按匹配集统计（摘抄 = 摘抄笔记 + 三档作者分类），与视图里看到的条数一致
  const countOf = (dd) => (dd.match && dd.match.length > 1
    ? dd.match.reduce((a, l) => a + (counts[l] || 0), 0)
    : (counts[dd.label] || 0));
  const key = d.key;
  const path = typePathOf(key);
  typeOpsEl.innerHTML = '';
  // v2.19 B1：原 #type-dock 单行六件套（图标 + 类名 + 计数 + 绑定路径 + ＋新建 + 右键改路径）就地承接 ——
  //   只渲染**当前 view** 的那一条（不再是一列四行；四类入口已升为 rail 标签）。
  //   ★ 「⚲ 固定工作台 · 绑定路径 + 绑定」行（能力 5）不在此处 —— 它常驻 #side-tools（#btn-type-bind）。
  const row = document.createElement('div');
  row.className = 'type-ops-row';
  row.dataset.wbKey = key; // 供 refreshWorkbench 就地回写（不重建整条，避免抖动）
  row.title = d.label + ' · 归档到「' + path + '」\n＋ 新建 · 右键改路径';

  const ic = document.createElement('span');
  ic.className = 'ti';
  // v2.16 M1-b：统一 24×24 线性图标（vm stub 无 createElementNS → 退回 emoji，行为不变）
  const ico = buildTypeIcon(key);
  if (ico) ic.appendChild(ico); else ic.textContent = d.icon;
  const nm = document.createElement('span');
  nm.className = 'tn';
  nm.textContent = d.label;
  const ct = document.createElement('span');
  ct.className = 'tc';
  ct.textContent = String(countOf(d));
  const tp = document.createElement('span');
  tp.className = 'tp';
  tp.textContent = path;
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tadd';
  add.textContent = '＋';
  add.title = '新建一篇' + d.label + '（落到「' + path + '」）';
  add.addEventListener('click', (e) => {
    e.stopPropagation();
    newFile('', { typeKey: key });
  });
  // 右键改归档路径（能力 3 真源；原 #type-dock 行的 contextmenu 就地迁来）
  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    editTypePath(key);
  });
  row.appendChild(ic);
  row.appendChild(nm);
  row.appendChild(ct);
  row.appendChild(tp);
  row.appendChild(add);
  typeOpsEl.appendChild(row);
  // v2.16 M1-b：骨架渲染后**非阻塞**拉绑定信息，回来后就地回写 .tc/.tp/title（不重建整条，避免抖动）
  refreshWorkbench();
}
/* V219_B1B_OPS_END */
/**
 * v2.16 M1-b：拉取固定工作台绑定信息（绑定路径 / 是否存在 / 库内归属 / 各口径计数）。
 *   防御：vm 门禁 stub（_check_v28/v29）的 window.api 无 workbenchGet → 直接返回，
 *   workbenchState 保持 null → 渲染退回库内计数，行为与改动前一致；失败静默降级，不抛。
 */
async function refreshWorkbench() {
  if (!window.api || typeof window.api.workbenchGet !== 'function') return;
  let res = null;
  try { res = await window.api.workbenchGet(); } catch (_) { return; }
  if (!res || !res.ok || !Array.isArray(res.items)) return;
  const next = {};
  for (const it of res.items) if (it && it.key) next[it.key] = it;
  workbenchState = next;
  paintWorkbenchInPlace();
}
/**
 * 徽标文本（派单稿 §2 口径）：todo→open / meeting→本周文件数 / note→总数 / diary→今日未写则「未写」。
 * 返回 null = 无数据（调用方退回库内计数）或该类型无数值可示。
 */
function workbenchBadgeOf(key) {
  const it = workbenchState && workbenchState[key];
  if (!it || !it.count) return null;
  const c = it.count;
  if (key === 'todo') return String(c.open || 0);
  if (key === 'meeting') return String(c.week || 0);
  if (key === 'note') return String(c.total || 0);
  if (key === 'diary') return c.today ? '' : '未写';
  return String(c.total || 0);
}
/** 徽标是否「有值」（折叠态据此缩为小圆点）：数字 0 / 空串 → 无值 */
function workbenchBadgeOn(key) {
  const t = workbenchBadgeOf(key);
  return t !== null && t !== '' && t !== '0';
}
/** v2.16 M1-b 修复②：取绝对路径「末 n 段」（不足 n 段则全给）。用于 .tp 显示末两段，
 *  完整绝对路径另放 title —— .tn 已显示类型名，故 .tp 只给末段会冗余、给全路径又被 92px 尾省略切没。 */
function wbTailPath(p, n) {
  const parts = String(p == null ? '' : p).replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
  if (!parts.length) return '';
  return parts.slice(-Math.max(1, n | 0)).join('/');
}
/** 把 workbenchState 就地回写到 #type-ops 操作条（不重建整条 → 不抖动） */
function paintWorkbenchInPlace() {
  if (!typeOpsEl || !workbenchState) return;
  const row = typeOpsEl.querySelector('.type-ops-row');
  if (!row) return;
  const key = (row.dataset && row.dataset.wbKey) ? row.dataset.wbKey : null;
  const d = typeDef(key);
  const it = key ? workbenchState[key] : null;
  if (!d || !it) return;
  const badge = workbenchBadgeOf(key);
  const outRow = !it.fallback && !it.insideLib; // 绑定目录在所有库之外 → warning 态
  // 修复②：已绑定 → .tp 只显示「末两段」（如 outputs/日记），完整绝对路径进 title；未绑定 → 跟库回落文案
  const pathText = it.fallback ? ('跟当前库 · ' + typePathOf(key)) : (wbTailPath(it.path, 2) || it.path || '');
  const ct = row.querySelector('.tc');
  if (ct) {
    ct.textContent = badge === null ? '' : String(badge);
    ct.classList.toggle('wb-has', workbenchBadgeOn(key));
  }
  const tp = row.querySelector('.tp');
  if (tp) {
    tp.textContent = pathText;
    tp.title = (it.path || '') + (outRow ? '\n⚠ 库外目录：不参与索引 / 搜索 / 同步' : '');
    tp.classList.toggle('warn-out', outRow);
  }
  row.title = d.label + ' · 归档到「' + (it.path || pathText) + '」\n＋ 新建 · 右键改路径'
    + (outRow ? '\n⚠ 库外目录：不参与索引 / 搜索 / 同步' : '');
}
// ===== v2.16 M1-b：固定工作台绑定面板（openModal 单弹层内的两视图切换） =====
// ⚠️ 本项目只有一个共享弹层 #modal-box，openModal **不能嵌套** → 「绑定面板 ⇄ 更改路径」
//   做成同一 #modal-body 内的视图切换（一个「‹ 返回」），不开第二个 modal。
// ⚠️ 所有 DOM 引用在打开函数内**局部创建**，不在模块顶层缓存（closeModal 会清空 #modal-body）。
// 失败短码 → 明确文案（派单稿 §3.3：所有分支都要有反馈，不能让按钮点了没反应）
const WB_ERR_TEXT = {
  BAD_PATH: '路径不存在或不是文件夹',
  BAD_KEY: '未知工作台类型',
  BAD_REL: '相对路径非法',
  PATH_ESCAPE: '该路径不在允许范围内',
  FILE_NOT_FOUND: '目录不存在',
  NO_BASE: '未绑定且无当前库',
  LOCAL_IO: '本地读写失败',
};
function workbenchErrText(res) {
  const code = (res && (res.error || res.code)) || '';
  return WB_ERR_TEXT[code] || (res && res.message) || '操作失败';
}
/** 路径比较（仅用于高亮/预选：归一斜杠 + 去尾斜杠 + 大小写折叠） */
function wbSamePath(a, b) {
  const n = (x) => String(x == null ? '' : x).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return !!a && !!b && n(a) === n(b);
}
/** 面板行图标（复用 #type-ops 同一套线性图标；stub 无 createElementNS → 退回 emoji） */
function workbenchIconOf(key) {
  const sp = document.createElement('span');
  sp.className = 'wb-ico';
  const ico = buildTypeIcon(key);
  if (ico) sp.appendChild(ico);
  else sp.textContent = (typeDef(key) || {}).icon || '';
  return sp;
}
/** 面板显示用的路径文案：已绑定 → 绝对路径；未绑定 → 「跟当前库 · <相对目录名>」 */
function workbenchPathText(key) {
  const it = workbenchState && workbenchState[key];
  if (it && !it.fallback) return it.path || '';
  return '跟当前库 · ' + typePathOf(key);
}
/**
 * 打开绑定面板。focusKey 非空时直接进入该类型的「更改路径」视图（右键类型行走这条）。
 * 先 await refreshWorkbench() 拿最新绑定信息再开面板（首次打开时 workbenchState 可能为 null）。
 */
async function openWorkbenchBindPanel(focusKey) {
  await refreshWorkbench(); // stub 无 API → 立即返回，workbenchState 维持原值
  const host = document.createElement('div');
  host.className = 'wb-panel';
  function showList() {
    el('modal-title').textContent = '固定工作台 · 绑定路径';
    renderWorkbenchBindList(host, showList, showPicker);
  }
  function showPicker(key) {
    el('modal-title').textContent = '「' + ((typeDef(key) || {}).label || '') + '」更改绑定路径';
    renderWorkbenchPathPicker(host, key, showList);
  }
  openModal({ title: '固定工作台 · 绑定路径', body: host, hideOk: true, cancelText: '关闭', size: 'm' });
  if (focusKey) showPicker(focusKey); else showList();
}
/** 绑定面板视图：4 行（图标 + 名称 + 绑定路径 +「更改」）+ 底部「恢复默认（跟当前库）」 */
function renderWorkbenchBindList(host, showList, showPicker) {
  host.innerHTML = '';
  const hint = document.createElement('div');
  hint.className = 'wb-hint';
  hint.textContent = '四类入口常驻侧栏（不随库切换 / 不随折叠消失 / 不随列表滚动）。未绑定的类型按「当前库 + 相对目录」回落。';
  host.appendChild(hint);

  for (const d of TYPE_DEFS) {
    const it = workbenchState && workbenchState[d.key];
    const bound = !!(it && !it.fallback);
    const row = document.createElement('div');
    row.className = 'wb-row' + (bound ? ' bound' : '');
    row.appendChild(workbenchIconOf(d.key));
    const nm = document.createElement('div');
    nm.className = 'wb-name';
    nm.textContent = d.label;
    row.appendChild(nm);
    const pt = document.createElement('div');
    let pcls = 'wb-path';
    if (bound && it && it.exists === false) pcls += ' miss';
    else if (bound && it && !it.insideLib) pcls += ' warn-out';
    pt.className = pcls;
    pt.textContent = workbenchPathText(d.key);
    pt.title = (it && it.path) || workbenchPathText(d.key);
    row.appendChild(pt);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wb-btn';
    btn.textContent = '更改';
    btn.title = '为「' + d.label + '」选择绑定目录';
    btn.addEventListener('click', () => showPicker(d.key));
    row.appendChild(btn);
    host.appendChild(row);
  }

  const foot = document.createElement('div');
  foot.className = 'wb-foot';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'wb-btn ghost';
  // 修复①：面板底部作用域 = 四类全部，文案必须与「更改路径」视图的 per-key 版本区分开
  reset.textContent = '恢复全部为「跟当前库」';
  reset.title = '四类（日记 / 摘抄笔记 / 会议周报 / 待办事项）全部解除固定绑定';
  // ⚠️ openModal 不可嵌套 → 此处不能走 askConfirm（会覆盖共享 #modal-box）。
  //   改用**同钮二段式确认**：首击加确认态（写明影响 4 项），再击才真正执行。
  reset.addEventListener('click', () => {
    if (reset.dataset.armed !== '1') {
      reset.dataset.armed = '1';
      reset.classList.add('danger');
      reset.textContent = '确认恢复全部为「跟当前库」（影响 4 项）';
      return;
    }
    resetAllWorkbench(host, showList);
  });
  foot.appendChild(reset);
  host.appendChild(foot);
}
/** 「更改路径」视图：档①库内目录树（workbench:browse）/ 档②任意目录（workbench:pick） */
function renderWorkbenchPathPicker(host, key, showList) {
  host.innerHTML = '';
  const d = typeDef(key) || {};

  // 顶栏：‹ 返回
  const top = document.createElement('div');
  top.className = 'wb-top';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'wb-btn ghost';
  back.textContent = '‹ 返回';
  back.addEventListener('click', () => showList());
  top.appendChild(back);
  const cur = document.createElement('div');
  cur.className = 'wb-hint';
  cur.textContent = '当前：' + workbenchPathText(key);
  cur.title = workbenchPathText(key);
  cur.style.flex = '1';
  cur.style.minWidth = '0';
  cur.style.overflow = 'hidden';
  cur.style.textOverflow = 'ellipsis';
  cur.style.whiteSpace = 'nowrap';
  top.appendChild(cur);
  host.appendChild(top);

  // 档①：从已登记的库中选择（workbenchBrowse 返回整棵子树，一次调用铺平树）
  const sec = document.createElement('div');
  sec.className = 'wb-sec';
  sec.textContent = '① 从已登记的库中选择';
  host.appendChild(sec);
  const treeBox = document.createElement('div');
  treeBox.className = 'wb-tree';
  host.appendChild(treeBox);
  let selectedPath = null;
  let selectedEl = null;
  const pickConfirm = document.createElement('button');
  pickConfirm.type = 'button';
  pickConfirm.className = 'wb-btn';
  pickConfirm.textContent = '绑定到选中目录';
  pickConfirm.disabled = true;
  pickConfirm.addEventListener('click', () => {
    if (selectedPath) applyWorkbenchBind(key, selectedPath, d.label, showList);
  });

  const curBound = (workbenchState && workbenchState[key] && workbenchState[key].path) || '';
  const wantName = d.defPath || '';
  const libs = (libraries || []).filter((l) => l && l.path);
  if (!libs.length) {
    const em = document.createElement('div');
    em.className = 'wb-hint';
    em.textContent = '（暂无已登记的库，请用下方「浏览到本机任意目录…」）';
    treeBox.appendChild(em);
  } else if (!window.api || typeof window.api.workbenchBrowse !== 'function') {
    const em = document.createElement('div');
    em.className = 'wb-hint';
    em.textContent = '（当前环境不支持目录浏览，请用下方「浏览到本机任意目录…」）';
    treeBox.appendChild(em);
  } else {
    const sel = document.createElement('select');
    sel.className = 'wb-select';
    for (const l of libs) {
      const o = document.createElement('option');
      o.value = l.id;
      o.textContent = l.name + (l.exists ? '' : '（路径不存在）');
      sel.appendChild(o);
    }
    if (activeLibId && libs.some((l) => l.id === activeLibId)) sel.value = activeLibId;
    host.insertBefore(sel, treeBox);
    const loadTree = async () => {
      treeBox.innerHTML = '';
      selectedPath = null;
      selectedEl = null;
      pickConfirm.disabled = true;
      const lib = libs.find((l) => l.id === sel.value) || libs[0];
      if (!lib) return;
      if (!lib.exists) {
        const em = document.createElement('div');
        em.className = 'wb-hint';
        em.textContent = '（库路径不存在）';
        treeBox.appendChild(em);
        return;
      }
      let res = null;
      try { res = await window.api.workbenchBrowse({ path: lib.path }); } catch (_) { res = null; }
      if (!res || !res.ok) {
        const em = document.createElement('div');
        em.className = 'wb-hint';
        em.textContent = '读取目录失败：' + workbenchErrText(res);
        treeBox.appendChild(em);
        return;
      }
      const nodes = [{ name: lib.name, path: lib.path, rel: '' }].concat(res.dirs || []);
      for (const n of nodes) {
        const it = document.createElement('button');
        it.type = 'button';
        it.className = 'wb-dir';
        it.textContent = (n.rel ? n.rel : n.name);
        it.title = n.path;
        it.dataset.path = n.path;
        it.addEventListener('click', () => {
          if (selectedEl) selectedEl.classList.remove('sel');
          selectedEl = it;
          selectedPath = n.path;
          it.classList.add('sel');
          pickConfirm.disabled = false;
        });
        // 默认预选：当前绑定目录 ＞ <库>/<defPath> 同名目录
        if (!selectedEl && ((curBound && wbSamePath(n.path, curBound)) || (wantName && n.name === wantName))) {
          selectedEl = it;
          selectedPath = n.path;
          it.classList.add('sel');
          pickConfirm.disabled = false;
        }
        treeBox.appendChild(it);
      }
    };
    sel.addEventListener('change', loadTree);
    loadTree();
  }

  // 档②：浏览到本机任意目录…
  const sec2 = document.createElement('div');
  sec2.className = 'wb-sec';
  sec2.textContent = '② 浏览到本机任意目录';
  host.appendChild(sec2);
  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'wb-btn';
  pickBtn.textContent = '浏览到本机任意目录…';
  pickBtn.addEventListener('click', async () => {
    if (!window.api || typeof window.api.workbenchPick !== 'function') {
      toast('当前环境不支持目录选择', true);
      return;
    }
    pickBtn.disabled = true;
    let res = null;
    try { res = await window.api.workbenchPick({ startPath: curBound || undefined }); } catch (_) { res = null; }
    pickBtn.disabled = false;
    if (!res || !res.ok) { toast('目录选择失败：' + workbenchErrText(res), true); return; }
    if (!res.path) return; // 用户取消 → 不报错（设计稿点名）
    applyWorkbenchBind(key, res.path, d.label, showList);
  });
  host.appendChild(pickBtn);

  // 底部：绑定 / 恢复默认
  const foot = document.createElement('div');
  foot.className = 'wb-foot';
  const resetOne = document.createElement('button');
  resetOne.type = 'button';
  resetOne.className = 'wb-btn ghost';
  // 修复①：本视图作用域 = 仅当前这一类，文案带上类型名与面板底部（四类全部）区分
  resetOne.textContent = '恢复「' + (d.label || '') + '」为「跟当前库」';
  resetOne.title = '解除「' + (d.label || '') + '」的固定绑定，回落「当前库 + 相对目录」';
  resetOne.addEventListener('click', () => applyWorkbenchBind(key, null, d.label, showList));
  foot.appendChild(resetOne);
  foot.appendChild(pickConfirm);
  host.appendChild(foot);
}
/** 落绑定：workbenchSet({key, path})（path=null 表示恢复「跟库」回落）→ 反馈 + 重绘 */
async function applyWorkbenchBind(key, path, label, showList) {
  if (!window.api || typeof window.api.workbenchSet !== 'function') {
    toast('当前环境不支持绑定', true);
    return;
  }
  let res = null;
  try { res = await window.api.workbenchSet({ key, path }); } catch (_) { res = null; }
  if (!res || !res.ok) { toast('绑定失败：' + workbenchErrText(res), true); return; }
  await refreshWorkbench();
  if (path) toast('「' + label + '」已绑定到：' + path);
  else toast('「' + label + '」已恢复为「跟当前库」');
  if (typeof showList === 'function') showList();
}
/** 面板底部「恢复全部为「跟当前库」」：四类全部解除固定绑定（作用域 = 全部 4 项） */
async function resetAllWorkbench(host, showList) {
  if (!window.api || typeof window.api.workbenchSet !== 'function') {
    toast('当前环境不支持绑定', true);
    return;
  }
  let anyFail = false;
  for (const d of TYPE_DEFS) {
    let res = null;
    try { res = await window.api.workbenchSet({ key: d.key, path: null }); } catch (_) { res = null; }
    if (!res || !res.ok) anyFail = true;
  }
  await refreshWorkbench();
  toast(anyFail ? '部分类型恢复失败，请重试' : '四类已恢复为「跟当前库」', anyFail);
  if (typeof showList === 'function') showList();
}
// 类型归档路径配置入口：右键类型行 → 打开「更改路径」面板（v2.16 M1-b：由 askText 改为面板）。
// setTypePath() 保留不动（它仍是 settings.typePaths 的写入口，即「跟库回落」的配置源）。
async function editTypePath(key) {
  const d = typeDef(key);
  if (!d) return;
  await openWorkbenchBindPanel(key);
}
/* V219_B1B_BIND_BEGIN */
// v2.19 B1：「⚲ 工作台绑定」钮 —— 常驻 #side-tools（能力 5 承接；原 #type-dock 顶部「绑定」钮随之退役）。
//   全仓唯一入口 openWorkbenchBindPanel() 由此承接，不复用别的 DOM / 不新造通道。
const btnTypeBindEl = el('btn-type-bind');
if (btnTypeBindEl) {
  btnTypeBindEl.addEventListener('click', (e) => {
    e.stopPropagation(); // 防冒泡到 document 级「点空白关菜单」监听（同 btnExport 教训）
    openWorkbenchBindPanel();
  });
}
/* V219_B1B_BIND_END */

// ===== 日期过滤（§14.4 点日期 → 过滤闭环）=====
let currentDate = ''; // 'YYYY-MM-DD'；'' = 不过滤
function setDateFilter(date) {
  currentDate = date || '';
  renderDateFilter();
  // v2.9 P2：日期过滤对 list / note / meeting 三档都生效（不再一律弹回列表视图）
  if (!inListPaneView()) setView('list');
  else renderList();
}
function renderDateFilter() {
  if (!dateFilterEl) return;
  dateFilterEl.innerHTML = '';
  if (!currentDate) { dateFilterEl.classList.add('hidden'); return; }
  dateFilterEl.classList.remove('hidden');
  const chip = document.createElement('button');
  chip.className = 'chip active';
  chip.textContent = '仅看 ' + currentDate + ' '; // 先写文字再插子节点（textContent setter 会清空 children）
  const x = document.createElement('span');
  x.className = 'x';
  x.textContent = '×';
  chip.appendChild(x);
  chip.title = '清除日期过滤';
  chip.addEventListener('click', () => setDateFilter(''));
  dateFilterEl.appendChild(chip);
}
// 标签 + 日期联合过滤（供 renderList / sequence 共用，保证导航与列表一致）
function matchesFilters(it, kw) {
  if (kw && !(it.title.toLowerCase().includes(kw) || it.file.toLowerCase().includes(kw))) return false;
  // v2.9 P2：类型筛选走 typeMatches（唯一实现，含类型匹配集；TAG_NONE / '' 语义不变）
  if (!typeMatches(it, currentType)) return false;
  if (currentDate && it.date !== currentDate) return false;
  return true;
}

// v2.5 R9：列表交错入场——前 12 项设 --i（delay = i×20ms 封顶），其余不动画
function applyListStagger(animate) {
  const items = listEl.querySelectorAll('.item');
  for (let i = 0; i < items.length; i++) {
    if (i < 12) items[i].style.setProperty('--i', String(i));
    else break;
  }
  listEl.classList.remove('list-enter');
  // v2.6 D9：静默刷新（目录监听等外部变更）不重播交错入场；
  // 重播时挂 600ms 保险移除——杜绝动画被打断后条目停留在 opacity≈0 的「蒙雾」残留
  if (animate === false) return;
  void listEl.offsetWidth; // 重挂即重放
  listEl.classList.add('list-enter');
  // v2.9 P4（块 C §C4 推荐口径）：入场期卡身 transition:none（styles.css 动效区
  //   `.list-enter .item { transition: none }`），「入场动画结束」即摘 .list-enter 开放通道过渡。
  //   摘点绑**末位入场项**的 animationend（delay 最大 ⇒ 它结束即全场结束），比固定时长准；
  //   末位若是 .active（`animation: none`，不派发 animationend）或动画被中断，则由 600ms 兜底。
  const openChannels = () => {
    if (!listEl.classList.contains('list-enter')) return; // 幂等：animationend 与兜底只生效一次
    listEl.classList.remove('list-enter');
    updateListIndicator(true); // v2.7 D1：动画结束后补测兜底（渲染瞬间量到的是中间态）
  };
  const ender = items[Math.min(11, items.length - 1)];
  if (ender) {
    const onEnd = (e) => {
      if (e && e.target !== ender) return; // animationend 会冒泡，只认末位入场项自身
      if (e && e.animationName && e.animationName !== 'list-in') return;
      ender.removeEventListener('animationend', onEnd);
      openChannels();
    };
    ender.addEventListener('animationend', onEnd);
  }
  clearTimeout(applyListStagger._t);
  applyListStagger._t = setTimeout(openChannels, 600);
}
// ===== v2.16 M3-b：组头折叠 / 组内新建 / 悬停「✦ 问 AI」=====
// 会话内组折叠状态（不持久化；派单稿 §3.2「状态记内存即可，不必持久化」）。key = 组 key。
const collapsedGroups = new Set();
// caret 点击：切该组折叠态 → 复用 renderList 收口重渲（.item 显隐 + caret 朝向由 collapsedGroups 统一驱动）
function toggleGroup(gk) {
  if (collapsedGroups.has(gk)) collapsedGroups.delete(gk); else collapsedGroups.add(gk);
  renderList(true); // silent：不重播交错入场动画
}
// 组头「＋」= 复用既有「＋ 新建」入口（#btn-new-file 同一函数），不新写创建逻辑
function newFileInGroup() {
  const b = el('btn-new-file');
  if (b) b.click();
}
// 悬停「✦ 问 AI」= 以该文档为上下文问 AI：复用 v2.10 C 的引用 chips（aiRefs）+ openAiPane，
//   不新造通道、不新增 IPC（aiRefsRead / ai:chat 通道均为既有）
function askAiAboutDoc(it) {
  if (!it || !it.file) return;
  if (!aiReady()) { toast('请先配置 AI（接口地址 / 模型；需鉴权的端点还要 ApiKey）', true); openAiConfig(); return; }
  if (!aiRefs.some((x) => x.kind === 'library' && x.rel === it.file)) {
    aiRefs.push({ kind: 'library', rel: it.file, title: it.title || it.name || it.file });
  }
  renderAiRefsRow();
  openAiPane();
}

function renderList(silent) {
  const kw = currentKw();
  listEl.innerHTML = '';
  // v2.18 M1：#doc-peek 浮层与 #list 同一显示集（items + matchesFilters 口径）→ 列表每次重渲都同步浮层，
  //   保证搜索 / 类型胶囊 / 日期过滤等直接调 renderList 的入口也把浮层一起收口（含下方两条 early return 分支）。
  renderDocPeek();
  if (fulltextEl.checked && kw) {
    renderFulltext(kw, silent);
    return;
  }
  const shown = items.filter((it) => matchesFilters(it, kw));
  if (!shown.length) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = currentDate
      ? currentDate.slice(5) + ' 暂无摘抄' // 空日可点（§14.4）：不禁用，明确告知
      : (kw || currentType ? '没有匹配的文档' : '暂无文档');
    listEl.appendChild(tip);
    return;
  }
  // v2.9 P3（§E4）：侧栏主体「分组维度」按视图分流——
  //   note    → 按「来源书」分组（it.book，主进程 parseBookTitle 口径，与 DB documents.book_title 同源），
  //             无来源书的归「未标来源」组并**沉底**
  //   meeting → 按周次分组（周一为界），组头「第 N 周 · n 场」
  //   list    → 沿用 v2.7「按类型」分组（旧语义一条不丢）
  // ★ 用「先见即建桶」而不是相邻比较：items 本就按日期倒序，类型 / 书目交错分布，
  //   相邻比较会在同一组被隔断时**重复吐组头**（同一类型拆成多个头）。
  const addItem = (it) => {
    const div = document.createElement('div');
    div.className = 'item' + (it.file === currentRel ? ' active' : '');
    // v2.9 P4（块 C §C1 / §C5 的前置）：卡身必须键盘可达 ——
    // §C1 的 :focus-visible 焦点扩大与 §C5 的「2px accent 焦点环」都以「卡身可聚焦」为前提，
    // 卡身是 div 且此前无 tabindex → 两条规则全是死代码（键盘用户根本落不到条目上）。
    // 语义补 role=button（点击即打开文档），tabindex 交给 applyListFocusables() 做 roving
    // （组内只留一个 0，避免几百条各占一个 Tab 位）。
    div.setAttribute('role', 'button');
    div.setAttribute('tabindex', '-1');
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = it.title;
    const d = document.createElement('div');
    d.className = 'd';
    const bits = [];
    if (it.dirRel) bits.push(it.dirRel);
    if (it.author) bits.push(it.author);
    if (it.date) bits.push(it.date);
    // v2.16 M3-b：设计稿元信息行要「日期 · 字数」——M3-a 起 excerpts:list 已顺带下发 words（3b770f7），
    //   补进 bits（有字数才显示；零/缺失不伪造，与悬停浮层 docDotTitle 同口径）
    const w = Number(it.words);
    // v3.0 批 5（裁决 4）：二进制节点不显示字数（0 字是伪信息），改显示格式徽标
    if (!it.binary && w > 0) bits.push(w + ' 字');
    if (it.binary) {
      const ext = String(it.file || '').split('.').pop().toUpperCase() || 'FILE';
      if (bits.length) d.appendChild(document.createTextNode(bits.join(' · ') + ' · '));
      const badge = document.createElement('span');
      badge.className = 'fmt-badge';
      badge.textContent = ext;
      badge.title = '只读文件，双击用系统程序打开';
      d.appendChild(badge);
    } else {
      d.textContent = bits.join(' · ') || it.name;
    }
    div.appendChild(t);
    div.appendChild(d);
    // v2.16 M3-b：悬停右下「✦ 问 AI」（设计稿 .doc-card .askai :159-164）—— 用 <button>（与 .doc-dot 同纪律）；
    //   默认隐藏走 CSS（opacity:0 + pointer-events:none），hover / 当前卡 / :focus-within 浮现；
    //   点击 = 以该文档为上下文问 AI（askAiAboutDoc：复用 aiRefs + openAiPane，不新造通道 / 不加 IPC）
    const ask = document.createElement('button');
    ask.type = 'button';
    ask.className = 'askai';
    ask.textContent = '✦ 问 AI';
    ask.title = '以这篇文档为上下文问 AI';
    ask.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); askAiAboutDoc(it); });
    div.appendChild(ask);
    div.addEventListener('click', () => openFile(it.file));
    div.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showCtxMenu(e.clientX, e.clientY, { kind: 'file', rel: it.file, name: it.name, title: it.title });
    });
    listEl.appendChild(div);
    return div; // v2.16 M3-b：返回节点，供组折叠时挂 .hidden
  };
  const buckets = new Map();
  const order = [];
  for (const it of shown) {
    const g = listGroupOf(it);
    if (!buckets.has(g.key)) { buckets.set(g.key, { label: g.label, sink: !!g.sink, items: [] }); order.push(g.key); }
    buckets.get(g.key).items.push(it);
  }
  const groupKeys = order.filter((k) => !buckets.get(k).sink).concat(order.filter((k) => buckets.get(k).sink));
  for (const gk of groupKeys) {
    const g = buckets.get(gk);
    const header = document.createElement('div');
    // v2.16 M3-b：组头分层（设计稿 .card-group :140-144）——.type-header 保留（_check_v29:1070 依赖
    //   它读组头文本，改名会连带改既有门禁），叠加 .card-group 取其「caret + label + cnt + ＋」观感。
    //   ★ 首段 textContent 仍写 label（门禁 noteHeaders[0].indexOf('《') === 0 / 末组 indexOf('未标来源') === 0
    //     依赖 label 打头）；caret/cnt/add 作为追加子节点，不夺首段。
    header.className = 'type-header card-group';
    header.textContent = g.label;
    const collapsed = collapsedGroups.has(gk);
    const caret = document.createElement('span');
    caret.className = 'caret';
    caret.textContent = collapsed ? '▸' : '▾';
    caret.setAttribute('role', 'button');
    caret.setAttribute('tabindex', '0');
    caret.title = '折叠 / 展开该组';
    caret.addEventListener('click', (e) => { e.stopPropagation(); toggleGroup(gk); });
    header.appendChild(caret);
    const cnt = document.createElement('span');
    cnt.className = 'cnt';
    cnt.textContent = String(g.items.length);
    header.appendChild(cnt);
    const add = document.createElement('span');
    add.className = 'add';
    add.textContent = '＋';
    add.setAttribute('role', 'button');
    add.setAttribute('tabindex', '0');
    add.title = '在该组新建文档';
    add.addEventListener('click', (e) => { e.stopPropagation(); newFileInGroup(); });
    header.appendChild(add);
    listEl.appendChild(header);
    g.items.forEach((it) => { const node = addItem(it); if (collapsed) node.classList.add('hidden'); });
  }
  applyListFocusables(); // v2.9 P4：roving tabindex 复位（组内仅一个 Tab 停靠点）
  applyListStagger(silent !== true); // v2.5 R9 交错入场；v2.6 D9 静默刷新不重播
  updateListIndicator(true); // v2.3 B7：筛选/重渲后直接定位（无过渡，§15.2.7）
}

/**
 * v2.9 P4（块 C §C1/C5 前置）：列表条目键盘可达 —— roving tabindex（组内只留一个 0）。
 * 优先停靠在当前「打开的那条」（.item.active），否则第一条；与待办面板 applyTodoFocusables 同族手法。
 */
function applyListFocusables(focusNode) {
  const nodes = listEl.querySelectorAll('.item');
  let on = null;
  nodes.forEach((n) => { if (n === focusNode) on = n; });
  const target = on || listEl.querySelector('.item.active') || nodes[0];
  nodes.forEach((n) => n.setAttribute('tabindex', n === target ? '0' : '-1'));
}

// v2.9 P4（块 C）：列表条目键盘导航 —— ↑/↓ 移位（roving）+ Enter/Space 激活。
// stopPropagation 与待办面板同因：否则会冒泡到全局 keydown，被当成「上下篇翻文档」。
if (listEl) {
  listEl.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const item = t.closest('.item');
    if (!item) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      item.click(); // 复用既有 click 委托（打开文档），不另写一份打开逻辑
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const all = listEl.querySelectorAll('.item');
      let i = -1;
      all.forEach((n, k) => { if (n === item) i = k; });
      const next = all[Math.min(Math.max(i + (e.key === 'ArrowDown' ? 1 : -1), 0), all.length - 1)];
      if (next && next !== item) { applyListFocusables(next); next.focus(); }
    }
  });
}

// v2.9 P3（§E4）：列表分组键 / 标签。sink=true 的组沉底（如「未标来源」）。
function listGroupOf(it) {
  if (view === 'note') {
    const b = String(it.book || '').trim();
    return b ? { key: 'b:' + b, label: b } : { key: '\u0000nosrc', label: '未标来源', sink: true };
  }
  if (view === 'meeting') {
    const w = isoWeekNo(it.date);
    return w ? { key: 'w:' + w, label: '第 ' + w + ' 周' } : { key: '\u0000nodate', label: '未定周次', sink: true };
  }
  const g = it.type || '其它文档';
  return { key: 't:' + g, label: g };
}
// v2.16 M3-b：组头改「caret + label + cnt + ＋」结构后，计数移入独立 .cnt 子节点，
//   本函数（把计数拼进 label 串）不再被调用；保留定义以防别处/未来复用（无门禁钉其调用点）。
function listGroupHeader(label, count) {
  return view === 'meeting' ? (label + ' · ' + count + ' 场') : (label + '（' + count + '）');
}
// ISO 8601 周序号（周一为界、周四定年）
function isoWeekNo(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return 0;
  const d = new Date(iso + 'T00:00:00');
  const day = (d.getDay() + 6) % 7; // 0 = 周一
  const thu = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day + 3);
  const firstThu = new Date(thu.getFullYear(), 0, 4);
  const fday = (firstThu.getDay() + 6) % 7;
  return 1 + Math.round(((thu - firstThu) / 86400000 - 3 + fday) / 7);
}

// ===== v2.18 M1：「文档」标签悬停浮层（#doc-peek）的圆标列表 =====
// 原 v2.16 M3-a 的 48px 首字圆标条（#rail-dots + renderRailDots）已退役，能力迁至本浮层：
//   鼠标悬停 rail「文档」标签、且面板不可见（态①/态②）时弹出，内含**同一份**文档圆标列表。
// 每个「#list 显示集」内的文档一个 .doc-dot（同一 items + matchesFilters 口径，含搜索 / 类型 / 日期过滤）。
//   · 首字 = 标题首个非空白字符（CJK / 英文 / 数字都取首个字符；空标题回落 •）
//   · .on   = 当前文档（currentRel）
//   · title = 标题 · 日期 · 字数（当前文档末尾追加「（当前）」）
//   · .g    = 分组指示：每组**最后一条**加 <span class="g">▾</span>（分组口径与 renderList 的
//             listGroupOf 同源，组序含 sink 沉底同款）
//   · 点击 → openFile()（与 #list 卡片点击同一条打开路径，不新写打开逻辑）
//   容器 .doc-peek 自身 overflow-y:auto（长列表不撑破浮层）；显隐/定位唯一真源 = openDocPeek / closeDocPeek。
function docDotTitle(it) {
  const bits = [];
  bits.push(String(it.title || it.name || '').trim() || '（无标题）');
  if (it.date) bits.push(it.date);
  const w = Number(it.words); // v2.16 M3-a：主进程 excerpts:list 顺带下发的正文去空白字符数
  if (w > 0) bits.push(w + ' 字');
  let s = bits.join(' · ');
  if (it.file === currentRel) s += '（当前）';
  return s;
}
function renderDocPeek() {
  if (!docPeekEl) return; // index.html 未挂载 / vm stub 缺容器 → 静默（不抛）
  docPeekEl.innerHTML = '';
  const kw = currentKw();
  const shown = items.filter((it) => matchesFilters(it, kw));
  if (!shown.length) return;
  // 分组：先见即建桶 + sink 沉底（与 renderList 完全同款，保证浮层与卡片列组序一致）
  const buckets = new Map();
  const order = [];
  for (const it of shown) {
    const g = listGroupOf(it);
    if (!buckets.has(g.key)) { buckets.set(g.key, { sink: !!g.sink, items: [] }); order.push(g.key); }
    buckets.get(g.key).items.push(it);
  }
  const groupKeys = order.filter((k) => !buckets.get(k).sink).concat(order.filter((k) => buckets.get(k).sink));
  for (const gk of groupKeys) {
    const g = buckets.get(gk);
    for (let i = 0; i < g.items.length; i++) {
      const it = g.items[i];
      // 用 <button> 而非 <div @click>（前端红线：有语义标签就不得用 div 承接点击；
      //   原生 button 自带 Enter/Space 激活 + :focus-visible，视觉由 .doc-dot 重置为 32px 圆）。
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'doc-dot' + (it.file === currentRel ? ' on' : '');
      dot.title = docDotTitle(it);
      const t = String(it.title || it.name || '').trim();
      dot.appendChild(document.createTextNode(t ? Array.from(t)[0] : '•'));
      if (i === g.items.length - 1) { // 每组最后一条 = 组末
        const gm = document.createElement('span');
        gm.className = 'g';
        gm.textContent = '▾';
        dot.appendChild(gm);
      }
      dot.addEventListener('click', () => openFile(it.file));
      /* V219_B6_DOCPEEK_CTX_BEGIN */
      // v2.19 B6：浮层条目补右键（需求 §6.3 点名 —— 此前浮层条目无菜单）——
      //   入参照 #list .item 范式（renderList 的 div contextmenu）一字不差，右键菜单族单一真源 showCtxMenu。
      dot.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        showCtxMenu(e.clientX, e.clientY, { kind: 'file', rel: it.file, name: it.name, title: it.title });
      });
      /* V219_B6_DOCPEEK_CTX_END */
      docPeekEl.appendChild(dot);
    }
  }
}

// ===== v2.3 B7 列表指示条（06 §15.2.7，修正 #8）=====
// 全列表共享一条绝对定位竖条：translateY 过渡（normal 档），height 直接赋值不动画（只动 transform/opacity）。
function updateListIndicator(instant, autoScroll) {
  if (!inListPaneView()) return; // v2.9 P2：note / meeting 复用 #list，指示条同样要生效
  let bar = listEl.querySelector('.list-indicator');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'list-indicator';
    listEl.appendChild(bar);
  }
  const active = listEl.querySelector('.item.active');
  if (!active) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  const place = (noAnim) => {
    // v2.7 D1：改用 offsetTop / offsetHeight（布局值，不受 transform 影响）替代 getBoundingClientRect。
    // 交错入场动画进行中 rect 处于 translateY(8px) 中间态，hover 浮起还会再叠 -2px；竖条一旦按
    // 中间态落位就再无纠正 → 表现为「高亮块与条目文字错位」。#list 是相对定位容器且为 .item 的
    // offsetParent，故 offsetTop 与 rect 差值等价，但免疫一切 transform。
    bar.style.height = active.offsetHeight + 'px'; // height 直接赋值（修正 #8），不参与过渡
    if (noAnim) bar.classList.add('no-anim');
    bar.style.transform = 'translateY(' + Math.round(active.offsetTop) + 'px)';
    if (noAnim) requestAnimationFrame(() => bar.classList.remove('no-anim'));
  };
  // v2.4 D1：autoScroll=false（滚动中调用）时绝不回拉 —— 否则「用户滚动→active 滚出视区→
  // scrollIntoView 拉回→再触发 scroll」死循环，滚动条被选中项钉死。自动滚只在选中/重渲那一刻做。
  const pr = listEl.getBoundingClientRect();
  const r = active.getBoundingClientRect();
  if (autoScroll !== false && (r.top < pr.top || r.top + r.height > pr.top + listEl.clientHeight)) {
    active.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    place(!!instant);
    return;
  }
  place(!!instant);
}
// B2 滚动中清悬停：滚动容器挂 .is-scrolling，120ms 无滚动后移除（§15.2.2）
let listScrollTimer = null;
listEl.addEventListener('scroll', () => {
  listEl.classList.add('is-scrolling');
  updateListIndicator(true, false); // v2.4 D1：滚动中只挪指示条，不回拉（§12-D1）
  clearTimeout(listScrollTimer);
  listScrollTimer = setTimeout(() => listEl.classList.remove('is-scrolling'), 120);
});

async function renderFulltext(kw, silent) {
  const hits = await window.api.searchFulltext(kw);
  listEl.innerHTML = '';
  if (!hits.length) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '正文中没有匹配内容';
    listEl.appendChild(tip);
    return;
  }
  const label = document.createElement('div');
  label.className = 'type-header';
  label.textContent = '正文命中 ' + hits.length + ' 篇';
  listEl.appendChild(label);
  for (const h of hits) {
    const div = document.createElement('div');
    div.className = 'item' + (h.file === currentRel ? ' active' : '');
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = h.title;
    const s = document.createElement('div');
    s.className = 'snippet';
    s.textContent = '…' + h.snippet + '…';
    const d = document.createElement('div');
    d.className = 'd';
    d.textContent = h.file;
    div.appendChild(t);
    div.appendChild(s);
    div.appendChild(d);
    div.addEventListener('click', () => openFile(h.file));
    listEl.appendChild(div);
  }
  applyListStagger(silent !== true); // v2.5 R9；v2.6 D9 静默刷新不重播
  updateListIndicator(true);
}

// ===== 打开 / 渲染 =====
function sequence() {
  // v2.9 P2：类型视图（note / meeting）下 prev/next 跟随该视图的过滤后列表（与列表视图同纪律）
  if (inListPaneView() && !(fulltextEl.checked && currentKw())) {
    const kw = currentKw();
    return items.filter((it) => matchesFilters(it, kw)).map((it) => it.file);
  }
  return flatFiles.map((f) => f.rel);
}

/**
 * 打开文档。
 * @param {string} rel
 * @param {boolean} [keepOverview] v2.9 P3：true 表示这是内部补开（启动恢复 / 切库补开），
 *   不触发「总览让位」——保住 §E2「启动恢复到类型视图时右侧同屏恢复总览页」。
 *   用户主动打开（点条目 / prev-next / 新建 / 随机 / 右键打开…）一律不传，默认让位（§E3 边界 1）。
 */
async function openFile(rel, keepOverview) {
  // v3.0 批 7c（REQ-2308）：打开真实文档 = 离开报告草稿态（否则 Ctrl+S 会把骨架写进该文档）。
  if (reportDraft != null) reportDraft = null;
  // v3.0 批 4（REQ-2013）：PDF 等二进制只读文件 → 交系统默认程序打开，绝不进编辑器/阅读区。
  //   放在唯一收口点：树点击 / 列表点击 / wikilink / 最近文档 / CLI --open-rel 全都经这里。
  if (/\.pdf$/i.test(String(rel || ''))) {
    const r = await window.api.officeOpenExternal({ rel: String(rel) });
    if (!r || !r.ok) toast('打开失败：' + ((r && (r.message || r.error)) || '系统未能打开该文件'), true);
    return;
  }
  // v2.18 M4：待审态拦截切文档（§H4）
  if (inReview() && rel !== currentRel) {
    const s = reviewSession;
    const pending = s.hunks.filter((h) => !s.accepted.has(h.id) && !s.rejected.has(h.id));
    let a = 0, d = 0;
    for (const h of pending) { a += h.add.length; d += h.del.length; }
    const ok = await askConfirm(
      '有 ' + pending.length + ' 处 AI 改动待审',
      '切换文档将放弃这 ' + pending.length + ' 处改动（+' + a + ' / −' + d + '）。继续？',
      '放弃并切换'
    );
    if (!ok) return;
    reviewExit(true); // 放弃待审、恢复原文
  }
  if (rel === currentRel) {
    // 已是当前文档：用户点它 = 想看文档 → 让位（不必重读，但要重裁决面板归属）
    if (!keepOverview) overviewWant = false;
    updateOverview();
    return;
  }
  if (!(await guardDirty())) return; // 取消「放弃未保存改动」→ 状态不变、总览也不动（§E3 边界 2）
  const res = await window.api.readFile(rel);
  if (!res.ok) {
    toast('打开失败：' + res.error, true);
    return;
  }
  currentRel = rel;
  currentRaw = res.raw;
  dirty = false;
  if (!keepOverview) overviewWant = false; // §E3 边界 1：用户主动打开 → 让位
  // renderCurrent 的阅读分支会在**同一个同步块**内「收起总览 + 揭示 #content」，
  // 故这里无需先 updateOverview()（那会把总览与旧文档各显一帧）。
  await renderCurrent();
  persist({ lastFile: { libraryId: activeLibId, rel } }); // §E3 边界 5：只记文档，不因总览写 lastFile
  recordRecentDoc(rel); // v2.18 T4：并列记录「最近打开」（去重 + unshift + 截断 20；与 lastFile 互不影响）
  if (recentPaneShown) renderRecentPane(); // v2.18 T4：面板可见时同步刷新（当前项 .active 高亮跟随）
  renderTree();
  if (inListPaneView()) renderList(); // v2.9 P2：note / meeting 复用 #list，打开文档后 active 高亮要跟上
  renderDocPeek(); // v2.18 M1：当前文档变化 → 浮层 .on 跟随（tree / diary / todo 等非列表档也覆盖）
  updateOverview(); // 统一收口：总览 / 文档区 / #empty-state 归属（keepOverview 时补回接管）
  // v2.11 R-B5：切文档同步刷新 AI 作用域（原先只能等开面板 / 编辑操作时才刷，切文档后标签陈旧）
  if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();
  // v2.19 B8 §5.1：切文档 → 作用域自动跟随 + 出**一条系统气泡**（《标题》· 整篇 N 字），让用户可见「现在问的是哪篇」。
  //   仅在 AI 面板打开时出（面板关着没有气泡落点）；生成中同理保持现状（本轮结果基于切换前文档，慢一拍不影响本轮快照）。
  if (aiPaneEl && aiPaneEl.classList.contains('open')) aiScopeSwitchedBubble(rel);
}

// v2.19 B8 §5.1：切文档作用域跟随气泡（AI 面板可见时）
function aiScopeSwitchedBubble(rel) {
  try {
    const meta = flatFiles.find((f) => f.rel === rel);
    const title = (meta && meta.title) || rel;
    const n = (currentRaw || '').replace(/\s/g, '').length;
    const gen = !!aiBusyReqId ? '（AI 生成中：本轮结果基于切换前的文档）' : '';
    aiAppendBubble('note', '已切换作用域：《' + title + '》· 整篇 ' + n + ' 字' + gen);
  } catch (_) {}
}

let lastDocEnterAt = 0; // v2.3 B3：上次进入文档的时刻（800ms 内连续切换取消动画，跨调用保持）
async function renderCurrent() {
  const meta = flatFiles.find((f) => f.rel === currentRel);
  // v2.16 M4-1a：不再写 DOM（#now-title 已迁出）——标题落模块级 currentTitle，由 updateZenBar() 落到 #zen-title
  currentTitle = meta ? meta.title : (currentRel || '');
  if (!currentRel) { updateMindmapBtn(); return; }
  if (mindmapOpen) closeMindmap(); // v2.4 F2：切换文档/模式时退出脑图，回到正常渲染

  if (isWritable()) {
    if (isWys()) {
      // ---- v3.1（REQ #7）WYSIWYG 档：预览形态 + contenteditable ----
      // ★★★ 若已在该档编辑同一篇：**不重渲**（v3.1 真机走查逮到，两层伤害）
      //   ① 重渲会用磁盘内容整块覆盖 contentEl → 防抖窗口内的击键、光标、选区、滚动全丢；
      //   ② setMode 末尾无条件调 renderCurrent，切档 flush 进去的内容也会被磁盘旧值盖回去。
      //   WYSIWYG 档的 DOM 就是当前内容的呈现，没有"需要刷新"的理由；
      //   真正需要重渲的三种情况（切文档 / 首次进档 / 外部改动）由 wysDomRel 这个标记区分。
      if (contentEl.getAttribute('contenteditable') === 'true' && wysDomRel === currentRel) {
        return; // 现场就是最新的，保持不动（含光标与撤销栈）
      }
      const res = await window.api.readFile(currentRel);
      if (!res.ok) { toast('读取失败：' + res.error, true); return; }
      currentRaw = res.raw;
      editorEl.value = res.raw; // CM 镜像先就位（字数/AI 上下文/保存链读它；此时与 DOM 一致）
      WYSIWYG.exit(contentEl); // 防重入：先剥再灌
      contentEl.innerHTML = res.html;
      enhanceMermaid(contentEl);
      enhanceMdVideo(contentEl);
      enhanceSbGenerate(contentEl);
      WYSIWYG.enter(contentEl);
      wysDomRel = currentRel;    // ★ 标记「contentEl 当前呈现的是哪一篇」——renderCurrent 靠它判「要不要重渲」
      contentEl.classList.remove('hidden');
      contentEl.classList.remove('doc-enter');
      editorEl.classList.add('hidden');
      contentEl.classList.add('wysiwyg-editing');
      emptyEl.style.display = 'none';
      const erRatio2 = settings.scroll['edit:' + activeLibId + ':' + currentRel] || 0;
      requestAnimationFrame(() => {
        if (contentEl.clientHeight <= 0) return;
        const erMax = contentEl.scrollHeight - contentEl.clientHeight;
        if (erMax > 0 && erRatio2 > 0) contentEl.scrollTop = erRatio2 * erMax;
      });
      contentEl.focus();
      if (findOpen) closeFindBar(false); // 文档内查找 v1 只在源码档（CM 坐标系）
    } else {
      // ---- markdown 档：原编辑分支原样（CM 源码）----
    editorEl.value = currentRaw;
    editorEl.classList.remove('hidden');
    cmRefresh();              // v2.12：CM 容器转可见后重测（与下面 rAF 滚动恢复同帧队列）
    contentEl.classList.add('hidden');
    emptyEl.style.display = 'none';
    // v2.8 #3：编辑态滚动位置记忆（与阅读态 F13 同一套 settings.scroll，键名加 edit: 前缀防撞）
    // v2.8 S3 复审修：恢复动作移入 requestAnimationFrame + clientHeight 守卫，与阅读态
    // restoreScroll()（renderer.js:3204）同款口径。原实现同步读 scrollHeight/clientHeight，
    // 启动期窗口 show:false 时 clientHeight 可能为 0 → erMax 失真 → 比例恢复越界。
    const erRatio = settings.scroll['edit:' + activeLibId + ':' + currentRel] || 0;
    requestAnimationFrame(() => {
      if (editorEl.clientHeight <= 0) return; // 未完成布局不出手（守卫生效时保持顶部，绝不越界）
      const erMax = editorEl.scrollHeight - editorEl.clientHeight;
      if (erMax > 0 && erRatio > 0) editorEl.scrollTop = erRatio * erMax;
    });
    editorEl.focus();
    // v2.8 #3：预览区空白——现象：双栏（编辑+预览）态重启后预览区空白、编辑区正常。
    // 根因：启动恢复链路里 applyPreview()（init 早期）先于 openFile() 执行，其调度的
    // renderPreview 读到空 editorEl.value 渲染了一帧空白；而后续文档载入（renderCurrent）
    // 不会触发预览重渲——预览重渲只有 input 事件和 setMode 两条路径，启动恢复都不经过。
    // 修法：文档内容就绪后按当前预览态补一次渲染调度（previewSeq 保证新渲染覆盖旧帧），
    // 顺带修复「编辑态下切换文档预览不同步」的同源问题。
    if (document.body.dataset.preview === 'on') schedulePreviewRender(0);
    if (findOpen) runFind(); // v2.12：切文档后重算查找命中（查找条开着时不残留上一文档的命中）
    } // ---- /markdown 档分支 ----
  } else {
    const res = await window.api.readFile(currentRel);
    contentEl.innerHTML = res.ok ? res.html : '<p>读取失败：' + res.error + '</p>';
    // v2.13：阅读态 mermaid 图/码增强（与预览态同一套 enhanceMermaid；失败回退到码视图）
    if (res.ok) enhanceMermaid(contentEl);
    // v3.0 批 9b-1（REQ-2506）：阅读态素材视频的失败提示 / 系统播放器兜底
    if (res.ok) enhanceMdVideo(contentEl);
    // v3.0 批 9b-2（REQ-2507）：阅读态「产出」区的生成入口（同一套增强，导出链路不受影响）
    if (res.ok) enhanceSbGenerate(contentEl);
    // v2.3 B3：标题/正文级联淡入（§15.2.3）——>1MB 或 800ms 内连续切换时不挂 .doc-enter（取消条件渲染层判断）
    const docTitle = contentEl.querySelector('h1');
    if (docTitle) docTitle.classList.add('doc-title');
    const tooBig = (currentRaw || '').length > 1048576;
    const tooFast = Date.now() - lastDocEnterAt < 800;
    lastDocEnterAt = Date.now();
    if (!tooBig && !tooFast) {
      contentEl.classList.remove('doc-enter');
      void contentEl.offsetWidth; // 重挂类重启动画（连续切换时取消旧动画）
      contentEl.classList.add('doc-enter');
    } else {
      contentEl.classList.remove('doc-enter');
    }
    // v2.9 P3（§E3 边界 1）：揭示文档区与收起总览放在同一同步块内，避免「两区同显一帧」；
    // 若总览仍在接管（类型视图 + 未主动打开文档，如启动恢复），则保持 #content 隐藏。
    if (ovTakeover()) {
      contentEl.classList.add('hidden');
    } else {
      if (overviewEl && !overviewEl.classList.contains('hidden')) hideOverview();
      contentEl.classList.remove('hidden');
    }
    editorEl.classList.add('hidden');
    emptyEl.style.display = 'none';
    buildToc();
    updateMindmapBtn(); // v2.4 F2：md 文档阅读态才亮「脑图」钮
    restoreScroll();
  }
  updateNav();
  updateStatus();
  syncAiDocActions(); // v2.10 B：AI 面板「删除文档」禁用态跟随当前文档
}

function updateStatus() {
  fadeSwap(statusFileEl, currentRel || '—'); // v2.6 R13：文件名切换淡入（同值不重播）
  statusFileEl.title = currentRel || '';
  statusDirtyEl.classList.toggle('hidden', !dirty);
  if (!currentRel) {
    statusCountEl.textContent = '';
    return;
  }
  const text = isWritable() ? editorEl.value : currentRaw;
  const chars = text.replace(/\s/g, '').length;
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  const lines = text.split('\n').length;
  statusCountEl.textContent = chars + ' 字（中文 ' + cjk + '）· ' + lines + ' 行';
  updateZenBar();
}

function updateNav() {
  const seq = sequence();
  const idx = seq.indexOf(currentRel);
  // v2.16 M4-1a：直写 #zen-* 承接方（顶栏 #btn-prev/#btn-next 已迁出，不再写它们）
  const zp = el('zen-prev'), zn = el('zen-next');
  if (zp) zp.disabled = idx <= 0;
  if (zn) zn.disabled = idx === -1 || idx >= seq.length - 1;
  updateZenBar();
}

function step(delta) {
  const seq = sequence();
  if (!seq.length) return;
  const idx = seq.indexOf(currentRel);
  const next = idx === -1 ? (delta > 0 ? 0 : seq.length - 1) : idx + delta;
  if (next >= 0 && next < seq.length) openFile(seq[next]);
}
// v2.16 M4-1a：顶栏 #btn-prev/#btn-next 已迁出 → 其 click 接线删除；承接方 #zen-prev/#zen-next 的
//   click 接线在下方 zen 段（el('zen-prev').addEventListener('click', () => step(-1))）早已存在，未动。
btnRandom.addEventListener('click', () => {
  const seq = sequence();
  if (!seq.length) return;
  openFile(seq[Math.floor(Math.random() * seq.length)]);
});

// ===== 编辑模式 =====
// v2.3 B8（06 §15.4）：分段滑块视觉由 syncModeSeg 呈现；setMode 只管状态与内容（业务零改动）。
// v2.19 B7：三段 [编辑, 预览, Markdown]；active / title 逐段设（段序 = 位序 0/1/2）。
function syncModeSeg(m) {
  if (!modeSegEl) return;
  modeSegEl.dataset.mode = m;
  // v3.0 批 3（D-77）：用户可见文案统一叫「视图」（三档 = 文档视图），函数名/档位 key 一字不动。
  if (btnModeEdit) { btnModeEdit.classList.toggle('active', m === 'edit'); btnModeEdit.title = m === 'edit' ? '当前：编辑视图' : '切换到编辑视图（Ctrl+E）'; }
  if (btnModePreview) { btnModePreview.classList.toggle('active', m === 'preview'); btnModePreview.title = m === 'preview' ? '当前：预览视图' : '切换到预览视图'; }
  if (btnModeMarkdown) { btnModeMarkdown.classList.toggle('active', m === 'markdown'); btnModeMarkdown.title = m === 'markdown' ? '当前：Markdown 视图' : '切换到 Markdown 视图（Ctrl+E 循环）'; }
}
// B8 inFlight 锁：thumb 动画（normal=200ms）期间再触发 → 静默忽略，不弹 toast（§15.4.2）
let modeInFlight = false;
// v2.19 B7（step1）：文档 mode 取值域归一 —— 唯一真源；非法值一律回落 'preview'（现役二值 preview/edit）。
// 两个入口（requestMode / setMode）首行必经此函数，杜绝裸字符串直落状态。
function normalizeMode(v) {
  return v === 'preview' || v === 'edit' || v === 'markdown' ? v : 'preview';
}
// v2.19 B7（step4）：Ctrl+E 三档循环 preview → edit → markdown → preview（裁决 4）。
const MODE_CYCLE = { preview: 'edit', edit: 'markdown', markdown: 'preview' };
// v2.19 B7（step3）：文档模式两个具名谓词 —— 全仓禁裸判据（本文件仅此二处直接比较档位值）。
//   isWritable(m = mode)  可写档（编辑 / Markdown）：能保存、写入正文、有 CM 编辑器。
//     ★ 参数化：入参 m 也走同一真源 —— requestMode 里判「目标档是否可写」时用 isWritable(m)，
//       将来加第四档只改这一处，不会漏掉入参侧（B7 收口 ③）。
//   isRichEdit()  富编辑档（仅编辑）：在可写之上叠全部「编辑增强」（斜杠 / 选区浮条 / 同步预览 /
//                 语法提示 / 打字机 / 脑图对照 / 格式化快捷键）。Markdown 档剥的是编辑增强，不是写入能力。
function isWritable(m = mode) { return m !== 'preview'; }
// v3.1（REQ #7）：edit 档 = WYSIWYG「预览即编辑」（contenteditable 渲染态编辑，wysiwyg.js）；
//   markdown 档 = CodeMirror 源码编辑（原 edit 档的全部能力原样搬到这一档）。
function isWys() { return mode === 'edit'; }
// CM 系编辑增强（斜杠菜单/选区浮条/打字机/文档内查找/格式化快捷键/脑图对照）v1 只在源码档提供。
//   原 isRichEdit() 的调用点全是「CM 光标/选区/行坐标」类操作，WYSIWYG DOM 上不成立 → 统一改判 markdown 档。
function isRichEdit() { return mode === 'markdown'; }
// ★ WYSIWYG 数据安全守卫：源码级写操作（CM 区间替换/全文替换）改的是「防抖镜像」，
//   DOM 不知道 → 下一次 DOM 回写会**静默覆盖**这些改动 = 用户数据丢失。
//   所有源码级写入口第一行必须 wysGuard()，WYSIWYG 档下拦截并指引去 Markdown 档。
//   门禁 _check_v31_wysiwyg.js 逐入口钉住「有守卫」，漏一个即红。
function wysGuard(actionLabel) {
  if (!isWys()) return true;
  toast((actionLabel || '此操作') + '在所见即所得档暂不支持 —— 切到 Markdown 视图（Ctrl+E）后使用', true);
  return false;
}
async function requestMode(m) {
  m = normalizeMode(m);
  if (modeInFlight || m === mode) return;
  if (isWritable(m) && !currentRel) {
    toast('先选一篇文档再切换编辑 / 源码视图');
    return;
  }
  modeInFlight = true;
  try {
    await setMode(m);
  } finally {
    const unlockMs = motionReduce() || typeof window.AnimationEvent !== 'function' ? 0 : 200;
    if (unlockMs) setTimeout(() => { modeInFlight = false; }, unlockMs);
    else modeInFlight = false;
  }
}
async function setMode(m) {
  m = normalizeMode(m);
  // v2.18 M4：待审态只允许在编辑态内结束（§H4：切阅读态拦截）
  if (inReview() && m !== 'edit') {
    toast('请先完成或放弃待审改动', true);
    return;
  }
  if (m !== 'edit' && settings.typewriter) {
    // 退出编辑自动关打字机（02 §3.2.4），回阅读不残留滚动状态
    settings.typewriter = false;
    persist({ typewriter: false });
    toast('已退出编辑，打字机定位已关闭');
  }
  // v3.1：离开 WYSIWYG 档前必须 flush（防抖窗口内最后几键否则丢）+ 剥 contenteditable。
  //   ★ flush 要在 mode 赋值**前**（isWys() 还是旧值时执行回写）。
  if (isWys() && m !== 'edit') {
    flushWys();                          // 先把防抖窗口内的击键落到 CM/currentRaw
    WYSIWYG.exit(contentEl);
    contentEl.classList.remove('wysiwyg-editing');
    wysDomRel = null;                    // 离开编辑档 → DOM 与磁盘内容不再对应，标记作废
  }
  mode = m;
  // v2.9 P3（§E3 边界 3）：进可写档（编辑 / Markdown）即让位（Ctrl+E 与点「编辑」是同一路径）；
  // 回预览档不自动抢回，用户再点类型入口即重新接管——避免「切模式 / 开关预览」把总览反复弹进弹出。
  if (isWritable() && overviewWant) overviewWant = false;
  syncModeSeg(m);
  btnSave.classList.toggle('hidden', !isWritable());
  // v3.1：WYSIWYG 档 CM 容器保持隐藏（编辑的是 contentEl），只有 markdown 档才显示 CM
  editorEl.classList.toggle('hidden', !isWritable() || isWys());
  contentEl.classList.toggle('hidden', isWritable() && !isWys()); // WYSIWYG 档显示渲染容器
  if (isWritable() && !isWys()) cmRefresh(); // v2.12：CM 容器转可见后重测（display:none 期间量不到尺寸）
  else closeFindBar(false);      // v2.12：离开可写档即收起「文档内查找条」（不抢焦点，编辑器已不可见）
  if (!isWritable()) {
    hideInsertPanel();
  }
  persist({ mode: m, syntaxHelp: settings.syntaxHelp });
  updatePageIndicator();
  updateZenBar();
  applyPreview(); // 编辑同步预览：切阅读自动收起，回编辑按记忆恢复（§14.3 生命周期）
  if (themePanelOpen()) renderThemePanel(); // 打字机禁用态随模式刷新
  // B8 内容切换：与滑块并行淡入（§15.4.2 实现取「并行」；fast=120ms 与 Tab 切换同档）
  if (readerEl) {
    readerEl.classList.remove('mode-fade');
    void readerEl.offsetWidth;
    readerEl.classList.add('mode-fade');
  }
  if (currentRel) await renderCurrent();
  updateOverview(); // v2.9 P3：模式切换后统一裁决右侧归属（编辑态 → 总览让位已在上文置位）
  // v2.11 R-B5：切编辑 / 阅读模式同步刷新 AI 作用域（选中文本 ↔ 整篇的判定随 mode 变）
  if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();
  syncReaderChrome(); // v2.16 M4-1b：模式切换收口「阅读态零 chrome」（唯一真源 = mode）
  syncSelbar();       // v2.16 M4-2：模式切换收口选区浮条（非编辑态 / 无选区自然隐藏）
  syncSlash();        // v2.16 M4-3：模式切换收口 / 斜杠菜单（非编辑态自然关闭）
  applyAiNarrow();    // v2.16 M5-b1 C3：模式切换改变「单栏判定量」（#content ↔ #editor）→ 重判窄窗
}
btnModeEdit.addEventListener('click', (e) => { e.stopPropagation(); requestMode('edit'); });
btnModePreview.addEventListener('click', (e) => { e.stopPropagation(); requestMode('preview'); });
btnModeMarkdown.addEventListener('click', (e) => { e.stopPropagation(); requestMode('markdown'); });

editorEl.addEventListener('input', () => {
  markDirty();
  typewriterTick();
  if (isRichEdit() && settings.previewOn) schedulePreviewRender(); // 同步预览防抖 300ms（§14.3）
  scheduleMindmapDualRender(); // v2.5 R7：脑图对照实时刷新（防抖 300ms / 大文档 600ms）
});
editorEl.addEventListener('click', () => {
  typewriterTick();
});
editorEl.addEventListener('keyup', () => {
  typewriterTick();
});

// ==================================================================
// v3.1（REQ #7）WYSIWYG「预览即编辑」接线
//   数据流：contentEl（渲染 DOM，contenteditable）--防抖--> WYSIWYG.toMarkdown
//           --> editorEl.value（=CM doc，唯一真源）--> dispatch input（脏标记/字数/同步预览全链复用）
//   ① editorEl.value 是 defineProperty 代理（renderer.js:189 起），41 处既有读取零改动；
//   ② 源码级写操作在 wysGuard() 拦截（防 DOM 回写覆盖镜像改动 = 数据丢失）；
//   ③ 切档/保存前必须 flushWys()，否则最后 300ms 内的击键丢失；
//   ④ 撤销：contenteditable 原生 DOM undo 栈，与 CM undo 栈互不污染（我们从不改 DOM）。
// ==================================================================
let wysFlushTimer = 0;
// ★ contentEl 当前呈现的是哪一篇（null = 没渲染过 / 已失效）
//   用途：renderCurrent 在 WYSIWYG 档靠它判「要不要重渲」——同篇且已在编辑态就跳过，
//   避免用磁盘内容覆盖用户现场（含光标、选区、撤销栈、防抖窗口内的击键）。
//   ★ 凡「内容来源换成磁盘」的地方（openFile / 保存后 / 外部改动）都要把它置 null 或更新。
let wysDomRel = null;
function wysWriteBack() {
  if (!isWys() || !currentRel) return;
  const md = WYSIWYG.toMarkdown(contentEl);
  if (md == null) {
    // turndown 缺失/转换异常：明确报错，绝不静默（静默 = 用户以为存了其实存的是旧内容）
    toast('所见即所得转换失败（turndown 未加载），本次改动未入保存链', true);
    return;
  }
  if (md === editorEl.value && md === currentRaw) return; // 无变化不折腾
  editorEl.value = md;               // CM 镜像（defineProperty 代理）
  // ★★★ 必须同步 currentRaw（v3.1 真机走查逮到：只写 CM 会被 renderCurrent 盖回去）
  //   renderCurrent 的 markdown 分支首行是 `editorEl.value = currentRaw`，
  //   currentRaw 只在 openFile / save 时更新。切档链路 = flushWys → setMode → renderCurrent，
  //   若这里不更新 currentRaw，刚 flush 进去的最后几键会被**整块覆盖回旧值**（静默丢字）。
  //   防抖路径不重渲，所以它一直是对的 —— 这正是「只有切档才丢」的成因。
  currentRaw = md;
  try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
}
function flushWys() {
  if (wysFlushTimer) { clearTimeout(wysFlushTimer); wysFlushTimer = 0; }
  wysWriteBack();
}
contentEl.addEventListener('input', () => {
  if (!isWys()) return;
  if (wysFlushTimer) clearTimeout(wysFlushTimer);
  wysFlushTimer = setTimeout(() => { wysFlushTimer = 0; wysWriteBack(); }, 300);
});
// WYSIWYG 档格式化快捷键（execCommand 在 Chromium 里仍可用，deprecated 但无替代品）
contentEl.addEventListener('keydown', (e) => {
  if (!isWys()) return;
  const k = (e.key || '').toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'b' || k === 'i')) {
    e.preventDefault();
    try { document.execCommand(k === 'b' ? 'bold' : 'italic'); } catch (_) {}
  }
});
// 粘贴转纯文本：浏览器默认会把外部 HTML 结构连样式灌进 contenteditable → 保存出脏 md
contentEl.addEventListener('paste', (e) => {
  if (!isWys()) return;
  const t = e.clipboardData && e.clipboardData.getData ? String(e.clipboardData.getData('text/plain') || '') : '';
  if (!t) return;
  e.preventDefault();
  try { document.execCommand('insertText', false, t); } catch (_) {}
});

async function save() {
  if (!currentRel) {
    // v3.0 批 7c（REQ-2308）：报告骨架草稿态 —— 用户按 Ctrl+S 就是「我确认了，存吧」。
    //   ★ 不许静默 return false（用户会以为保存了）；走另存（先问名字再落盘）。
    if (reportDraft != null) return await saveReportDraftAs();
    return false;
  }
  // v3.1 REQ #9（静默即缺陷）：预览档按 Ctrl+S 原来**静默 return true** ——
  //   用户以为存了，其实什么都没发生（更糟：return true 让上层当成「已保存」）。
  //   这里改成一句话说明，并按「按了保存键 = 想保存」的意图**顺手切到编辑档**再存。
  if (!isWritable()) {
    setMode('markdown');
    if (!isWritable()) {
      toast('预览档不能保存：切到编辑档（Ctrl+E）再按一次 Ctrl+S', true);
      return false;
    }
    toast('已切到编辑档并保存');
  }
  if (isWys()) flushWys(); // v3.1：WYSIWYG 档先把 DOM 改动落到 md，否则存的是旧内容
  const res = await window.api.writeFile(currentRel, editorEl.value);
  if (!res.ok) {
    toast('保存失败：' + res.error, true);
    return false;
  }
  currentRaw = editorEl.value;
  dirty = false;
  statusDirtyEl.classList.add('hidden');
  updateStatus();
  // v2.5 R9 心跳强调：保存成功 pulse 一次（animationend 移除，可重复触发）
  if (btnSave && !btnSave.classList.contains('hidden')) {
    btnSave.classList.remove('anim-pulse');
    void btnSave.offsetWidth;
    btnSave.classList.add('anim-pulse');
    btnSave.addEventListener('animationend', () => btnSave.classList.remove('anim-pulse'), { once: true });
  }
  FX.sparkle(); // v2.7 R4 保存星屑：编辑区顶部轻微上浮（与上面的心跳脉冲一左一右，不冲突）
  toast('已保存 ' + currentRel);
  refreshSyncBar(); // 未同步改动数变化（§3.1 触发时机：任意文档保存后）
  return true;
}
btnSave.addEventListener('click', save);

async function guardDirty() {
  if (!dirty) return true;
  const choice = await askConfirm('有未保存的修改', '当前文档还有未保存的内容，继续操作将丢失这些修改。', '保存并继续');
  if (choice === null) return false;
  if (choice === true) return await save();
  return true;
}

// ===== 编辑：Markdown 语法提示 =====

// 语法参考：按分组，供「语法参考」弹层 + 「插入」面板共用
const MD_SYNTAX = [
  {
    group: '标题与段落',
    items: [
      { tk: '# 空格', label: '一级标题', insert: '# ', wrapLine: true, demo: '# 标题', memo: '最多 6 级，## 二级、### 三级…；Ctrl+Shift+1…6 快捷键' },
      { tk: '空行', label: '分段', insert: '\n\n', demo: '段落之间空一行', memo: '不空行会被当成同一段' },
      { tk: '---', label: '分隔线', insert: '\n---\n', demo: '---', memo: '三个短横单独一行' },
      { tk: '> 空格', label: '引用块', insert: '> ', wrapLine: true, demo: '> 引用内容', memo: '连续多行各加一个 >；Ctrl+Shift+9 快捷键' },
    ],
  },
  {
    group: '强调',
    items: [
      { tk: '**粗体**', label: '加粗', insert: '**', wrapSel: true, demo: '**重点**', memo: 'Ctrl+B 快捷键' },
      { tk: '*斜体*', label: '斜体', insert: '*', wrapSel: true, demo: '*强调*', memo: 'Ctrl+I 快捷键' },
      { tk: '~~删除~~', label: '删除线', insert: '~~', wrapSel: true, demo: '~~作废~~', memo: '' },
      { tk: '`代码`', label: '行内代码', insert: '`', wrapSel: true, demo: '`npm start`', memo: '反引号在键盘左上角' },
    ],
  },
  {
    group: '列表',
    items: [
      { tk: '- 空格', label: '无序列表', insert: '- ', wrapLine: true, memo: '子项缩进两个空格；Ctrl+Shift+8 快捷键' },
      { tk: '1. 空格', label: '有序列表', insert: '1. ', wrapLine: true, memo: '数字会自动递增；Ctrl+Shift+7 快捷键' },
      { tk: '- [ ]', label: '待办未完成', insert: '- [ ] ', wrapLine: true, memo: '阅读模式渲染成复选框' },
      { tk: '- [x]', label: '待办已完成', insert: '- [x] ', wrapLine: true, memo: '' },
    ],
  },
  {
    group: '链接与图片',
    items: [
      { tk: '[文字](url)', label: '链接', insert: '[', wrapSel: true, tail: '](https://)', memo: '选中文字后点，直接套成链接；Ctrl+Shift+K 快捷键' },
      { tk: '![alt](url)', label: '图片', insert: '![图片描述](', tail: ')', memo: 'url 可以是本地路径或网址' },
    ],
  },
  {
    group: '代码块与表格',
    items: [
      { tk: '```js', label: '代码块', insert: '\n```js\n', tail: '\n```\n', memo: '开头的 ``` 后面可写语言名；Ctrl+Shift+C 快捷键' },
      { tk: '| 表格 |', label: '表格（3 列）', insert: '\n| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| ', tail: ' |  |  |\n', memo: '第二行 --- 是必需的分隔行' },
    ],
  },
];

// v2.16 M4-3：按 label 从 MD_SYNTAX 取条目（斜杠菜单复用「表格 / 图片 / 待办」的 insert/tail，
//   **禁止把字面值抄进菜单表**——双真源会「改一处漏一处」）。找不到返回 null。
function mdSyntaxItem(label) {
  for (const g of MD_SYNTAX) {
    for (const it of (g.items || [])) if (it.label === label) return it;
  }
  return null;
}

// v2.16 M4-4：原「光标上下文语法提示」（LINE_RULES + updateSyntaxHint()）随 #syntax-bar 取消而删除
//   （设计稿 :992 已把它列在取消项，三条替代不含它）。MD_SYNTAX 保留，仍是插入项与语法参考的单一数据源。

// v2.12：插入 / 包裹类操作统一改走 CM 的「区间替换」（不再整篇 setValue）——保住撤销粒度 / 光标 / 滚动。
// 计算部分与旧 textarea 实现逐字等价（行为不变）；cmSilent 抑制 change→input 桥，
// 脏标记由下方显式 markDirty() 单一来源负责（与旧实现「赋值 textarea.value 不发 input」等价）。
// 注：与旧实现一致，插入面板的插入**不触发编辑同步预览刷新**——既有行为，本轮不改（已记入实施记录）。
function insertText(text, opts) {
  if (!cm) return;
  if (!wysGuard('插入文本')) return; // v3.1：源码级写入，WYSIWYG 档拦截（防 DOM 回写覆盖）
  opts = opts || {};
  const value = editorEl.value;
  const start = editorEl.selectionStart;
  const end = editorEl.selectionEnd;
  let repFrom, repTo, repText, selStart, selEnd;

  if (opts.wrapSel) {
    // 用标记包住选中内容
    const selected = value.slice(start, end);
    repFrom = start;
    repTo = end;
    repText = text + selected + (opts.tail || text);
    selStart = start + text.length;
    selEnd = start + text.length + selected.length;
  } else if (opts.wrapLine) {
    // 行首插入，光标留在标记之后
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    repFrom = repTo = lineStart;
    repText = text;
    selStart = selEnd = start + text.length;
  } else if (opts.tail) {
    repFrom = start;
    repTo = end;
    repText = text + (opts.tail || '');
    selStart = selEnd = start + text.length;
  } else {
    repFrom = start;
    repTo = end;
    repText = text;
    selStart = selEnd = start + text.length;
  }

  cmSilent++;
  try {
    cm.replaceRange(repText, cm.posFromIndex(repFrom), cm.posFromIndex(repTo));
    cm.setSelection(cm.posFromIndex(selStart), cm.posFromIndex(selEnd));
  } finally { cmSilent--; }
  cm.focus();
  markDirty();
}

// 「插入」面板
function hideInsertPanel() {
  closeFloat(insertPanelEl, () => { insertPanelEl.innerHTML = ''; }); // B4：关闭动效统一收口
}
function showInsertPanel() {
  insertPanelEl.innerHTML = '';
  for (const g of MD_SYNTAX) {
    const gh = document.createElement('div');
    gh.className = 'ip-group';
    gh.textContent = g.group;
    insertPanelEl.appendChild(gh);
    for (const it of g.items) {
      const row = document.createElement('div');
      row.className = 'ip-item';
      const tk = document.createElement('span');
      tk.className = 'tk';
      tk.textContent = it.tk;
      const lb = document.createElement('span');
      lb.className = 'lb';
      lb.textContent = it.label;
      row.appendChild(tk);
      row.appendChild(lb);
      row.title = it.memo ? it.label + '：' + it.memo : it.label;
      row.addEventListener('click', () => {
        insertText(it.insert, it);
        hideInsertPanel();
      });
      insertPanelEl.appendChild(row);
    }
  }
  insertPanelEl.classList.remove('hidden');
  /* v2.19_B8I_INSERTANCHOR_BEGIN */
  // ★ v2.19 顺手修（v2.16 M4-4 遗留）：原代码锚在 `el('btn-insert')`（「插入 ▾」钮），该钮已在
  //   v2.16 M4-4 摘除（能力改由 Ctrl+K 命令面板「插入」组承接）→ `el('btn-insert')` **恒为 null**：
  //   下一行 `getBoundingClientRect()` 抛 TypeError，`setOrigin(...)` 再抛一次；抛点之后的
  //   「定位 + origin」整段被跳过 —— 面板能显示，但位置/朝向恒为初始值，且**每次调用都抛**。
  //   现**已无 DOM 触发钮可锚**，故按 team-lead 裁定取「可判定的回退锚」（不用兜底空对象——
  //   那会保留一个永远指向不存在节点的假锚，掩盖「触发钮已删」这一事实）：
  //     ① 优先 `document.activeElement`：经命令面板 / 斜杠菜单触发时焦点仍在触发源上，朝向即指向它；
  //     ② 焦点缺失（body / html / 零面积）→ `insertAnchor = null`：跳过 setOrigin（其内部本就有
  //        `!trigger` 早返回，走 CSS 默认 50%/50%），定位退化为视口左上安全区。
  const insertAnchor = (function () {
    const ae = document.activeElement;
    if (!ae || ae === document.body || ae === document.documentElement) return null;
    if (typeof ae.getBoundingClientRect !== 'function') return null;
    const ar = ae.getBoundingClientRect();
    return (ar.width > 0 && ar.height > 0) ? ae : null;
  })();
  const r = insertAnchor ? insertAnchor.getBoundingClientRect() : { left: 12, right: 12, bottom: 44 };
  const maxY = window.innerHeight - insertPanelEl.offsetHeight - 10;
  insertPanelEl.style.left = Math.max(10, Math.min(r.left, window.innerWidth - insertPanelEl.offsetWidth - 10)) + 'px';
  insertPanelEl.style.top = Math.max(10, Math.min(r.bottom + 6, maxY)) + 'px';
  playOpen(insertPanelEl); // B4：浮层级淡入 + origin 对准触发源（无触发源则走 CSS 默认 origin）
  if (insertAnchor) setOrigin(insertPanelEl, insertAnchor);
  /* v2.19_B8I_INSERTANCHOR_END */
}

// v2.16 M4-4：`#btn-insert`（插入 ▾）鼠标入口已删 —— 能力改由 Ctrl+K 命令面板「插入」组承接（见下方 CMD_ITEMS）。
//   `showInsertPanel()` / `#insert-panel` 本体 / `MD_SYNTAX` 保留（本体清理另开单后置），此处只摘触发钮监听。

// ===== v2.16 M2-a：命令面板（Ctrl+K，全局）=====
// 开合范式与 #insert-panel 同族：classList.remove('hidden') + playOpen + closeFloat；
//   ★ **不用 openModal**（共享单例弹层 #modal-box 不可嵌套）。#cmd-palette 自身即遮罩：
//   点 .cmd-box 以外（即遮罩本身）关闭；Esc 并入既有统一收口（见下方 document keydown）。
// 交互骨架照 openAiRefPicker()：搜索框 + 实时过滤（label/别名/分组，不区分大小写）+ 上限 + 空态。
const cmdPaletteEl = el('cmd-palette');
const cmdInputEl = el('cmd-input');
const cmdListEl = el('cmd-list');
const CMD_MAX = 200;   // 列表上限（口径同 openAiRefPicker 的「仅显示前 200 条」）
let cmdShown = [];     // 当前渲染出来的项（供 ↑↓ / Enter 复用，避免重复过滤）
let cmdActiveIdx = 0;  // 当前选中项索引（相对过滤后列表）

// 命令数据源：先把顶栏次级动作全部接进来（M2-b 把顶栏按钮移走后能力不丢）。
// run 一律「判空 → 转调既有按钮/函数」，**不复制业务逻辑**；按钮缺失时静默跳过（不抛）。
const CMD_ITEMS = [
  { id: 'new-file',     group: '文件', label: '新建文档',           hint: 'Ctrl+N',       alias: '新建 文档 new',            run: () => { const b = el('btn-new-file'); if (b) b.click(); } },
  // v3.0 批 4（REQ-2012）：Office 导入入口（与右键菜单同一函数，不复制逻辑）
  { id: 'import-office', group: '文件', label: '导入 Office 文档…', hint: '',             alias: '导入 office docx xlsx pptx word excel 幻灯片', visible: () => isOfficeEnabled(activeLibId), run: () => { importOfficeByDialog(''); } },
  // v3.0 批 5（REQ-2102~2104）：导出入口（三个格式各一条；默认项来自场景 exportFormat）
  { id: 'export-office-docx', group: '文件', label: '导出为 Word（.docx）', hint: '',     alias: '导出 word docx 办公', visible: () => isOfficeEnabled(activeLibId), run: () => { exportOffice(currentRel, 'docx'); } },
  { id: 'export-office-xlsx', group: '文件', label: '导出为 Excel（.xlsx）', hint: '',     alias: '导出 excel xlsx 表格', visible: () => isOfficeEnabled(activeLibId), run: () => { exportOffice(currentRel, 'xlsx'); } },
  { id: 'export-office-md',   group: '文件', label: '导出为 Markdown 副本', hint: '',      alias: '导出 markdown md 副本', visible: () => isOfficeEnabled(activeLibId), run: () => { exportOffice(currentRel, 'md'); } },
  // v3.0 批 5（REQ-2105）：剪藏（无粘贴动作也能用；需要编辑态）
  { id: 'clip-web', group: '文件', label: '剪藏当前剪贴板网页', hint: '',                  alias: '剪藏 clip 网页 粘贴 html 抓取', needEdit: true, run: () => { clipFromClipboard(); } },
  // v3.0 批 6a（REQ-2202/2203）：设定卡升格 / 并入（只对设定册文档可见；光标本就在卡片内）
  { id: 'card-promote', group: '文件', label: '升格为独立卡（L2）', hint: '',              alias: '升格 卡片 L2 独立卡 promote', visible: () => cardMoveVisible(), run: () => { cardPromoteOrMerge('promote'); } },
  { id: 'card-merge',   group: '文件', label: '并入分类册（L1）',   hint: '',              alias: '并入 合并 卡片 L1 分类册 merge', visible: () => cardMoveVisible(), run: () => { cardPromoteOrMerge('merge'); } },
  { id: 'more',         group: '文件', label: '更多操作菜单',       hint: '',             alias: '更多 菜单 more',           run: () => { const b = el('btn-more'); if (b) b.click(); } },
  { id: 'fs-dec',       group: '顶栏', label: '字号减小',           hint: '',             alias: '字号 减小 font',           run: () => { const b = el('btn-fs-dec'); if (b) b.click(); } },
  { id: 'fs-inc',       group: '顶栏', label: '字号增大',           hint: '',             alias: '字号 增大 font',           run: () => { const b = el('btn-fs-inc'); if (b) b.click(); } },
  { id: 'lh',           group: '顶栏', label: '行距',               hint: '',             alias: '行距 行高 line-height',    run: () => { const b = el('btn-lh'); if (b) b.click(); } },
  { id: 'toc',          group: '顶栏', label: '大纲',               hint: '',             alias: '大纲 目录 outline toc',    run: () => { const b = el('btn-toc'); if (b) b.click(); } },
  { id: 'mindmap',      group: '顶栏', label: '脑图预览',           hint: '',             alias: '脑图 思维导图 mindmap',    run: () => { const b = el('btn-mindmap'); if (b) b.click(); } },
  { id: 'export',       group: '顶栏', label: '导出',               hint: '',             alias: '导出 export',              run: () => { const b = el('btn-export'); if (b) b.click(); } },
  { id: 'theme',        group: '顶栏', label: '主题',               hint: '',             alias: '主题 换肤 theme',          run: () => { const b = el('btn-theme'); if (b) b.click(); } },
  { id: 'sidebar',      group: '布局', label: '侧栏 三档切换',       hint: 'Ctrl+\\',      alias: '侧栏 侧边栏 sidebar',      run: () => toggleSidebar() },
  { id: 'topbar-fold',  group: '布局', label: '顶栏功能按钮 收/展', hint: '',             alias: '顶栏 功能按钮 折叠 fold',  run: () => { const b = el('btn-topbar-fold'); if (b) b.click(); } },
  { id: 'mode-preview', group: '视图', label: '预览视图',           hint: '',             alias: '预览 阅读 模式 preview read', run: () => { const b = el('btn-mode-preview'); if (b) b.click(); } },
  { id: 'mode-edit',    group: '视图', label: '编辑视图',           hint: 'Ctrl+E',       alias: '编辑 模式 edit',           run: () => { const b = el('btn-mode-edit'); if (b) b.click(); } },
  { id: 'mode-markdown', group: '视图', label: 'Markdown 视图',     hint: '',             alias: '源码 markdown md 源码模式', run: () => { const b = el('btn-mode-markdown'); if (b) b.click(); } },
  { id: 'view-tree',    group: '视图', label: '目录树视图',         hint: '',             alias: '目录树 树 tree',           run: () => setView('tree') },
  { id: 'view-list',    group: '视图', label: '列表视图',           hint: '',             alias: '列表 list',                run: () => setView('list') },
  { id: 'view-diary',   group: '视图', label: '日记',               hint: '',             alias: '日记 diary',               run: () => enterTypeView('diary') },
  { id: 'view-note',    group: '视图', label: '摘抄笔记',           hint: '',             alias: '摘抄 笔记 note',           run: () => enterTypeView('note') },
  { id: 'view-meeting', group: '视图', label: '会议周报',           hint: '',             alias: '会议 周报 meeting',        run: () => enterTypeView('meeting') },
  { id: 'view-todo',    group: '视图', label: '待办事项',           hint: '',             alias: '待办 任务 todo',           run: () => enterTypeView('todo') },
  // v3.0 批 6b（T-18）：关系图入口。视图没有入口 = 建了没人能打开（与批 6a 的 outline/cardwall 同口径）
  { id: 'view-rel',     group: '视图', label: '关系图',             hint: '',             alias: '关系图 人物关系 图谱 relations graph',  run: () => setView('rel') },
  // v3.0 批 6c（T-20）：写作台入口（同上：视图没有入口 = 建了没人能打开）
  { id: 'view-writing', group: '视图', label: '写作台',             hint: '',             alias: '写作台 本章 侧栏 人物 地点 writing desk',  run: () => setView('writing') },
  // v3.1 #12：创作工作台入口（设定卡管理台：人物/势力/地点/物品/体系/事件 + 关系图 + 正文创作）
  { id: 'view-studio',  group: '视图', label: '创作工作台',         hint: '',             alias: '创作工作台 设定 人物卡 势力 地点 物品 体系 事件 关系 studio workbench',  run: () => setView('studio') },
  // v3.0 批 6c（T-22）：投稿目标面板入口。★ 这是**工具级资源**，不是视图 —— 它不改你的稿件，
  //   只做「匹配 → 校验 → 清单 → 出包」四步提示与副本生成，所以走命令面板弹面板，不进侧栏视图。
  { id: 'submission',   group: '工具', label: '投稿目标 匹配/校验/出包', hint: '',         alias: '投稿 投稿目标 投稿信 出包 期刊 公众号 submission',  run: () => openSubmissionPanel() },
  { id: 'zen',          group: '视图', label: '无干扰模式 开/收',   hint: 'Ctrl+Shift+Z', alias: '无干扰 禅 专注 zen',       run: () => toggleZen() },
  { id: 'ai',           group: 'AI',   label: 'AI 助手面板 开/收',  hint: 'Ctrl+Shift+A', alias: 'AI 助手 面板 ai',          run: () => toggleAiPane() },
  // v2.16 M5-a：#fab 退役后，原悬浮球环形菜单（12 项）中命令面板缺失的 5 项入口在此补齐（能力零丢失）。
  //   ★ 命令面板平铺渲染，数组位置不影响分组显示（每行自带 group 标签）。
  { id: 'save',        group: '文件', label: '保存',         hint: 'Ctrl+S',       alias: '保存 save',                  needEdit: true, run: () => save() },
  { id: 'search',      group: '文件', label: '搜索文档',     hint: 'Ctrl+Shift+F', alias: '搜索 查找 文档 search find',   run: () => gotoSearchTab() },
  // v3.1 批次二 REQ #9：**只有悬浮球环内**用的就地查询项 —— 不跳侧栏，在球旁边开抽屉。
  //   ★ 为什么另起一个 id 而不是改 'search' 的 run：
  //     ① 命令面板里的「搜索文档」跳侧栏是**正确的**（那里本来就是主搜索台，Ctrl+Shift+F 语义也是它）；
  //     ② 悬浮球的痛点是「点了球，视线被拉去左边」。两处意图不同，共用一个 run 必然要二选一。
  //   ★ 单一真源仍然成立：本项只把 run 指向既有函数 bubbleAskOpen()，不复制查询逻辑；
  //     全库正文搜索仍在侧栏（本项底部的二级链接直达）。
  { id: 'bubble-ask',  group: '文件', label: '就地查询',     hint: '',             alias: '就地 查询 悬浮球 抽屉 ask',  run: () => bubbleAskOpen('') },
  { id: 'diary-today', group: '视图', label: '打开今天日记', hint: '',             alias: '今天 日记 today diary',        run: () => diaryEnsure(todayISOStr()) },
  { id: 'random',      group: '视图', label: '随机打开一篇', hint: '',             alias: '随机 random',                  run: () => { const b = el('btn-random'); if (b) b.click(); } },
  { id: 'top',         group: '视图', label: '回到顶部',     hint: '',             alias: '顶部 回到顶部 top scroll',     run: () => readerEl.scrollTo({ top: 0, behavior: 'smooth' }) },
  // v3.0 外壳批次（REQ-S05 / U-14）：云同步与 Git 三件迁入底栏后，禅模式（#statusbar 被隐藏）
  //   下的能力兜底 —— 与既有 CMD_ITEMS 同口径：run 一律转调既有函数，不复制业务逻辑；
  //   不设 needEdit / visible（设了等于换一种方式丢能力），hint 留空（这三条本来就没有快捷键）。
  { id: 'sync-now',      group: '工具', label: '立即同步',           hint: '', alias: '同步 立即同步 云 sync now 上传 备份',   run: () => { onSyncNow(); } },
  { id: 'sync-settings', group: '工具', label: '云同步与图床设置…',   hint: '', alias: '同步 设置 云 图床 账号 sync settings config', run: () => { openSyncSettings(); } },
  { id: 'git',           group: '工具', label: '库内 Git 提交 / 推送', hint: '', alias: 'git 提交 推送 版本 commit push',        run: () => { toggleGitPanel(null); } },
];

// v2.16 M4-4：承接被删的「插入 ▾」——把 MD_SYNTAX 全部项生成为命令面板「插入」分组条目。
//   MD_SYNTAX 是唯一数据源（★ 禁止把 insert / tk 字面值抄进 CMD_ITEMS，防双真源）。
//   needEdit=true：插入属**写入能力** → 非写入档（预览档）不列出；编辑 / Markdown 档都列出
//   （判据 isWritable()，见 cmdMatches()；markdown 剥离的是编辑增强非写入能力，故仍列出）。
function m44InsertItems() {
  const out = [];
  for (const g of MD_SYNTAX) {
    for (const it of (g.items || [])) {
      out.push({
        id: 'ins:' + it.label,
        group: '插入',
        label: it.label,
        hint: it.tk,
        alias: it.label + ' ' + it.tk + ' ' + (g.group || ''),
        needEdit: true,
        run: () => insertText(it.insert, it),
      });
    }
  }
  return out;
}
for (const m44It of m44InsertItems()) CMD_ITEMS.push(m44It);

/** 过滤命令（label + 别名 + 分组，不区分大小写）；空查询返回全集副本 */
function cmdMatches() {
  const q = String(cmdInputEl ? cmdInputEl.value : '').trim().toLowerCase();
  // v2.16 M4-4：插入项只在**写入档**有意义 → 非写入档（预览）不列出（Ctrl+K 是全局的，预览档也能开）。
  const base = isWritable() ? CMD_ITEMS : CMD_ITEMS.filter((it) => !it.needEdit);
  // v3.0 批 5：可见性谓词（officeOn 门控）——在「编辑态过滤」之后统一收口，不另建过滤链
  const vis = base.filter((it) => !it.visible || it.visible());
  if (!q) return vis.slice();
  return vis.filter((it) => {
    const hay = (it.label + ' ' + (it.alias || '') + ' ' + (it.group || '')).toLowerCase();
    return hay.indexOf(q) >= 0;
  });
}

/** 重建列表（过滤 + 上限 + 空态）；选中一律回到第 0 项 */
function renderCmdList() {
  cmdShown = cmdMatches().slice(0, CMD_MAX);
  if (cmdActiveIdx < 0 || cmdActiveIdx >= cmdShown.length) cmdActiveIdx = 0;
  cmdListEl.innerHTML = '';
  if (!cmdShown.length) {
    const e = document.createElement('div');
    e.className = 'cmd-empty';
    e.textContent = '没有匹配的命令';
    cmdListEl.appendChild(e);
    return;
  }
  cmdShown.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'cmd-item' + (i === cmdActiveIdx ? ' active' : '');
    row.setAttribute('role', 'option');
    if (i === cmdActiveIdx) row.setAttribute('aria-selected', 'true');
    const g = document.createElement('span');
    g.className = 'cmd-group';
    g.textContent = it.group || '';
    const lb = document.createElement('span');
    lb.className = 'cmd-label';
    lb.textContent = it.label;
    row.appendChild(g);
    row.appendChild(lb);
    if (it.hint) {
      const h = document.createElement('span');
      h.className = 'cmd-hint';
      h.textContent = it.hint;
      row.appendChild(h);
    }
    row.addEventListener('mouseenter', () => paintCmdActive(i));
    row.addEventListener('click', () => runCmdItem(it));
    cmdListEl.appendChild(row);
  });
}

/** 只改 class / aria（不重建列表）：鼠标 hover 与 ↑↓ 共用同一条路径 */
function paintCmdActive(i) {
  const rows = cmdListEl.children || [];
  if (i < 0 || i >= rows.length) return;
  cmdActiveIdx = i;
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    if (!r.classList || !r.classList.contains('cmd-item')) continue; // 空态节点跳过
    const on = k === i;
    r.classList.toggle('active', on);
    if (on) {
      r.setAttribute('aria-selected', 'true');
      if (typeof r.scrollIntoView === 'function') r.scrollIntoView({ block: 'nearest' }); // 滚动入视
    } else {
      r.removeAttribute('aria-selected');
    }
  }
}

/** ↑↓ 移动选中（末→首、首→末循环） */
function moveCmdActive(delta) {
  const n = cmdShown.length;
  if (!n) return;
  let i = cmdActiveIdx + delta;
  if (i < 0) i = n - 1;
  if (i >= n) i = 0;
  paintCmdActive(i);
}

/** 执行命令：先关面板再跑（跑的是既有按钮/函数的 click 转调） */
function runCmdItem(it) {
  if (!it) return;
  closeCmdPalette();
  try { it.run(); } catch (_) { /* 命令内异常不冒泡（面板已关） */ }
}

function openCmdPalette() {
  if (!cmdPaletteEl) return;
  cancelClose(cmdPaletteEl); // 连按 Ctrl+K / 关动画中重开：作废旧关闭，防被旧关闭藏掉
  cmdActiveIdx = 0;
  if (cmdInputEl) cmdInputEl.value = '';
  renderCmdList();
  cmdPaletteEl.classList.remove('hidden');
  playOpen(cmdPaletteEl); // B4：浮层级淡入（遮罩淡入 + 本体 pop-in）
  if (cmdInputEl && typeof cmdInputEl.focus === 'function') cmdInputEl.focus(); // 打开即聚焦
}

function closeCmdPalette() {
  if (!cmdPaletteEl) return;
  closeFloat(cmdPaletteEl); // B4：关闭动效统一收口
  // 焦点别滞留在隐藏输入框里：从面板内收回 → 交还 document.body
  const ae = document.activeElement;
  if (ae && ae !== document.body && cmdPaletteEl.contains(ae) && typeof ae.blur === 'function') ae.blur();
  if (document.body && typeof document.body.focus === 'function') document.body.focus();
}

function toggleCmdPalette() {
  if (!cmdPaletteEl) return;
  const visible = !cmdPaletteEl.classList.contains('hidden') && !cmdPaletteEl.classList.contains('is-closing');
  if (visible) closeCmdPalette();
  else openCmdPalette();
}

// 面板内键位：↑↓ 选择 / Enter 执行 / Tab 不逃逸。Esc **不在此消费** → 冒泡到 document 统一收口。
if (cmdInputEl) cmdInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); moveCmdActive(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); moveCmdActive(-1); return; }
  if (e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return; } // 焦点不逃出面板
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    if (cmdShown[cmdActiveIdx]) runCmdItem(cmdShown[cmdActiveIdx]);
    return;
  }
});
if (cmdInputEl) cmdInputEl.addEventListener('input', () => { cmdActiveIdx = 0; renderCmdList(); });
// 点遮罩（.cmd-box 以外）关闭：事件目标恰为 #cmd-palette 本体
if (cmdPaletteEl) cmdPaletteEl.addEventListener('click', (e) => { if (e.target === cmdPaletteEl) closeCmdPalette(); });

// v2.16 M2-b1：顶栏中区命令入口（#cmd-trigger，仿输入框的 button）→ 直接复用 openCmdPalette()（不复制逻辑）
const cmdTriggerEl = el('cmd-trigger');
if (cmdTriggerEl) cmdTriggerEl.addEventListener('click', () => openCmdPalette());

// 语法参考弹层
function showSyntaxHelp() {
  const box = document.createElement('div');
  for (const g of MD_SYNTAX) {
    const gh = document.createElement('div');
    gh.className = 'ip-group';
    gh.textContent = g.group;
    box.appendChild(gh);
    for (const it of g.items) {
      const row = document.createElement('div');
      row.className = 'ip-item';
      const tk = document.createElement('span');
      tk.className = 'tk';
      tk.textContent = it.tk;
      const lb = document.createElement('span');
      lb.className = 'lb';
      lb.innerHTML =
        '<b>' + it.label + '</b>' +
        (it.demo ? '　<code>' + it.demo.replace(/</g, '&lt;') + '</code>' : '') +
        (it.memo ? '　<span style="color:var(--text-dim)">' + it.memo + '</span>' : '');
      row.appendChild(tk);
      row.appendChild(lb);
      row.title = '点击插入';
      row.addEventListener('click', () => {
        closeModal(null);
        insertText(it.insert, it);
      });
      box.appendChild(row);
    }
  }
  openModal({
    title: 'Markdown 语法参考',
    message: '点任意一行可直接插入到当前光标处。',
    // v2.7 R5：改走大档 L（800px / max-width 90vw / body 70vh）——原先的 wide 只有 560px，
    // 比 v2.5 定稿的大档还窄 240px。wide 被同步设置面板共用，这里只换调用点，不动 wide 本体。
    size: 'l',
    body: box,
    okText: '知道了',
    cancelText: null,
  });
}

// v2.16 M4-4：`#btn-syntax-help` / `#btn-syntax-close` 随 #syntax-bar 一并取消（鼠标入口丢）；
//   `showSyntaxHelp()` 函数与 `Ctrl+/` 保留（⑥⑦⑧ 三处门禁钉的就是这个函数本身，不动）。

// ==================================================================
// v2.7 R2 编辑器 AI（OpenAI 兼容自定义接入）
// 口径（docs/v2/17 §六）：
//   ① 凭据走主进程 safeStorage 加密（ai/ 模块），渲染层只拿 hasKey + keyTail，明文永不回传
//   ② 请求由主进程代理（渲染层不带 key），SSE 流式经 ai:stream 事件回推
//   ③ AI 结果先出 diff 预览，三键（替换选区 / 插入到光标 / 丢弃）才落盘——绝不直接覆盖文稿
// ==================================================================
const aiPaneEl = el('ai-pane');
const aiLogEl = el('ai-log');
const aiInputEl = el('ai-input');
const aiModelEl = el('ai-model');
const aiScopeEl = el('ai-scope');
const aiSendBtn = el('ai-send');
const aiStopBtn = el('ai-stop');
// v2.9 P4-B：面板头部「生成中…」标签（原顶栏常驻 AI 入口 #btn-ai-topbar 已随 v2.19 B-批1 B4 退役）
const aiBusyTagEl = el('ai-busy-tag');

const AI_ACTIONS = {
  continue: '请接着下面这段内容继续写下去，保持同样的风格、语气与 Markdown 结构：',
  rewrite: '请改写下面这段内容：保留原意与事实，语言更顺畅自然，Markdown 结构保持不变：',
  summarize: '请用简洁的要点总结下面这段内容（保持 Markdown 列表格式）：',
  translate: '请把下面这段内容翻译成中文；如果它已经是中文，则翻译成英文。只输出译文：',
};
const AI_ACTION_LABEL = { continue: '续写', rewrite: '改写', summarize: '总结', translate: '翻译' };
// v2.17：无联网能力纪律（用户反馈「让它查新闻，它把我写的文本当结果插进文档」的根因之一：
//   模型只拿到文档原文上下文、又没有任何联网说明，于是把原文原样复述当答案）
const AI_NO_NET = '你没有联网能力，不能查询新闻 / 天气 / 股价 / 赛事等实时信息：'
  + '遇到这类要求，直接说明你无法联网获取，绝不编造，也绝不把用户文档的原文当成结果返回；'
  + '如果用户只是想把这类信息记进文档，就给出待填写的结构并注明需要用户自己补充。';
// v2.17：开了「联网查资料」开关时的口径 —— 这时模型手里确实有 net.hot_news / net.fetch_url，
//   必须鼓励它先取真实数据（并保留「取不到就说取不到」的纪律），否则又会退回凭记忆编造。
const AI_NO_NET_ONLINE = '你已开启联网工具（读取热搜榜 / 抓取网页）：用户要新闻、热搜、实时信息或你给出的链接时，'
  + '必须先调用工具取回真实数据，再据实整理；工具返回什么就写什么，取不到就明说取不到，绝不凭记忆编造。';
const AI_SYSTEM = '你是 Markdown 文档编辑助手。' + AI_NO_NET
  + '直接输出处理后的 Markdown 正文，不要解释、不要客套、不要包裹代码围栏。';
const AI_SYSTEM_NET = '你是 Markdown 文档编辑助手。' + AI_NO_NET_ONLINE
  + '直接输出处理后的 Markdown 正文，不要解释、不要客套、不要包裹代码围栏。';
// v3.1 批次二 REQ #11：分段输出约定（可选，非强制）
//   ★ 为什么是「可选」：绝大多数模型不会主动用这套标签，逼它用会污染正文产出质量。
//     所以只把约定**告诉**模型（想写就写），渲染侧 aiSplitSegments 对无标签输出**完全兼容**（单段 body）。
//   ★ 纪律：正文之外的段（思考 / 说明）**默认不写进文档** —— 用户抱怨的正是「思考过程跑进正文」。
const AI_SEG_PROTOCOL = '\n\n【分段约定 · 可选】如果你的回复里包含「推理过程」或「补充说明」，'
  + '请分别用 <think>...</think> 与 <note>...</note> 包起来，真正要写进文档的正文放在 <body>...</body> 里。'
  + '不写这些标签也可以 —— 那就默认整份回复都是正文。正文里不要出现这些标签本身。';

let aiCfg = { provider: '', keyRequired: false, baseUrl: '', model: '', hasKey: false, keyTail: '' };
let aiBusyReqId = '';    // 当前进行中的请求 id（'' = 空闲）
// v2.8 S2 复审修：被「用户主动中止」的 reqId（关面板 / 点停止）。中止会产生 code 1007
// （'已中止生成'），若照常渲染 error 气泡，会在「关掉面板再打开」时残留红条。
// 记录 reqId 后，runAi 的收尾对该次中止改走中性态（不写红条）。reqId 全局唯一，
// 不会与新请求撞号，故无需清理。
let aiAbortedReqId = '';
let aiSeq = 0;
let aiStreamHandler = null;
// v2.13 M2.3b：AI 工具事件（ai:tool）的模块级单变量 handler —— 与 aiStreamHandler 同款范式。
// ★ 事件由 ipcRenderer.on('ai:tool') 常驻转发（见下方注册块），本变量只在**请求存活期**由 runAi 赋值、
//   收尾置 null：避免旧请求的手柄继续响应同通道事件（reqId 亦二次过滤，双保险）。
let aiToolHandler = null;

// v2.15 第 2 件：AI 会话历史（**运行期纯内存工作集**——`aiHistory` 只记最终文本，
//   不记 tool_calls/工具轨迹，否则重放历史会把工具调用一起重放）。
//   ★ v2.19 A 批B：`aiHistory` 仍为纯内存工作集，但会话收尾时 mirror 到主进程 store（见下方 CHATLOG 区 / aiChatLogPersist）。
//   上限 20 轮（= 40 条：每轮 user + assistant），超出从最早丢（剪枝后再拼 messages）。
const AI_HISTORY_MAX_ROUNDS = 20;
const AI_HISTORY_MAX_MSGS = AI_HISTORY_MAX_ROUNDS * 2;
let aiHistory = [];
function aiHistoryClear() { aiHistory = []; }
// 纯函数：AI 结果与原文是否「实质无差异」（v2.17；供 aiAppendDiff 与门禁直跑）
function aiDiffIsSame(before, after) {
  return String(before == null ? '' : before).trim() === String(after == null ? '' : after).trim();
}

// ==================================================================
// v2.17：AI 会话历史本地留存 + 回看（用户反馈「历史 AI 聊天记录没有看的地方」）
//   ★ 契约变更（第 3 改）：v2.15「纯内存」→ v2.17「落 localStorage」→ v2.19 A 批B「**主进程落盘**
//     （真源 = ai:session:*，渲染层零 fs）；迁移既有 localStorage 后**不清源**（保留旧数据作可回退兜底，见 aiChatLogMigrateOnce）。
//   ★ 纯逻辑区（无 IO / 无 DOM / 无 window）—— 门禁 _check_v217_aiux.js 按标记抽取后 new Function 直跑，
//     故区内只留**纯变换**（归一 / 合并 / 截断 / 取新）、不得增删标记行、不得引用 DOM/window/IO。
/* v2.17_CHATLOG_BEGIN */
const AI_CHAT_LOG_KEY = 'glean-ai-chat-log-v1'; // 迁移源键（④：主进程 migrateLegacy 读它）
const AI_CHAT_LOG_MAX = 30;          // 最多留 30 个会话（超出丢最旧）
let aiChatSession = null;            // 当前会话记录 { id, t0, t1, doc, msgs: [] }（纯内存态）
// 归一：过滤非法会话（入参可为数组或 JSON 文本）；纯函数（零 IO）
function aiChatLogLoad(list) {
  let arr = list;
  if (typeof arr === 'string') { try { arr = JSON.parse(arr); } catch (_) { arr = []; } }
  return Array.isArray(arr) ? arr.filter((s) => s && typeof s === 'object' && Array.isArray(s.msgs)) : [];
}
// 归一 + 截断到上限，返回新数组；纯函数（零 IO）
function aiChatLogSave(list) {
  return aiChatLogLoad(list).slice(0, AI_CHAT_LOG_MAX);
}
// upsert：把 session 并入 list（同 id 取新），返回新数组；纯函数
function aiChatLogMerge(list, session) {
  if (!session || !session.id) return aiChatLogSave(list);
  return aiChatLogSave([session].concat(aiChatLogLoad(list).filter((s) => s.id !== session.id)));
}
// 构造/续写当前会话（纯内存，零 IO）；空历史 → 原样返回（不建记录）
function aiChatLogTouch(history, docRel, maxMsgs) {
  if (!history || !history.length) return aiChatSession || undefined;
  const now = Date.now();
  if (!aiChatSession) {
    // id 加随机后缀：纯 Date.now() 在同一毫秒内建两个会话会撞号（门禁实跑抓到）
    aiChatSession = { id: 's' + now + '-' + Math.random().toString(36).slice(2, 7), t0: now, t1: now, doc: docRel || '', msgs: [] };
  }
  aiChatSession.t1 = now;
  aiChatSession.doc = aiChatSession.doc || docRel || '';
  aiChatSession.msgs = history.slice(-maxMsgs).map((m) => ({ role: m.role, content: m.content }));
  return aiChatSession;
}
function aiChatLogNewSession() { aiChatSession = null; }
// 按 id 删除，返回新数组；纯函数
function aiChatLogDelete(list, id) { return aiChatLogSave(list).filter((s) => s.id !== id); }
// 清空：返回空数组；纯函数（破坏性清空走区外单通道 ai:session:clear）
function aiChatLogClearAll() { return []; }
/* v2.17_CHATLOG_END */

// v2.19 A 批B：会话历史**真源 = 主进程**（ai:session:*）。以下为**区外 async 薄封装**（含 IO）。
//   失败一律静默（.catch 吞掉 + 不 toast），沿用 v2.17「配额满静默不落盘」口径。
let aiChatLogMigrated = false;       // ④ 迁移只跑一次（幂等：主进程同 id 取新，重复无害）
function aiChatLogRemoteList(opts) {
  if (!window.api || typeof window.api.aiSessionList !== 'function') return Promise.resolve([]);
  return window.api.aiSessionList(opts || {}).then((r) => (r && r.sessions) || []).catch(() => []);
}
function aiChatLogPersist(session) {           // fire-and-forget：热路径**不 await**（见 runAi）
  if (!session || !session.id || !window.api || typeof window.api.aiSessionSave !== 'function') return;
  try { const p = window.api.aiSessionSave(session); if (p && p.catch) p.catch(() => {}); } catch (_) { /* 静默降级 */ }
}
function aiChatLogDrop(id) {
  if (!window.api || typeof window.api.aiSessionDelete !== 'function') return Promise.resolve();
  return Promise.resolve(window.api.aiSessionDelete(id)).catch(() => {});
}
function aiChatLogWipe() {
  if (!window.api || typeof window.api.aiSessionClear !== 'function') return Promise.resolve();
  return Promise.resolve(window.api.aiSessionClear()).catch(() => {});
}
// ④：把既有 localStorage v1 数据迁入主进程（首次一次；幂等；**不清源** —— 迁移失败 / 版本回退的兜底，配额极小）
function aiChatLogMigrateOnce() {
  if (aiChatLogMigrated) return Promise.resolve();
  aiChatLogMigrated = true;
  if (!window.api || typeof window.api.aiSessionMigrate !== 'function') return Promise.resolve();
  let legacy = [];
  try { legacy = aiChatLogLoad(localStorage.getItem(AI_CHAT_LOG_KEY)); } catch (_) { legacy = []; }
  if (!legacy.length) return Promise.resolve();
  return Promise.resolve(window.api.aiSessionMigrate(legacy)).catch(() => {});
}

// v2.15 M1：消费后端 keyRequired —— 本地免 key 端点（如 Ollama）无 hasKey 也应视为就绪，
//   否则用户配好本地模型仍永远显示「未配置」，P3-1 等于白做。keyRequired 缺省（老主进程）→ 仍要求 hasKey。
function aiReady() { return !!((!aiCfg.keyRequired || aiCfg.hasKey) && aiCfg.baseUrl && aiCfg.model); }
// v2.17：直接写入开关（settings.aiDirectWrite；默认关 = 仍走变更预览确认）
function aiDirectWriteOn() { return settings.aiDirectWrite === true; }
// v2.17：联网查资料开关（settings.aiNetTools；默认关）
function aiNetToolsOn() { return settings.aiNetTools === true; }
// 下发给主进程的工具清单（只在开关打开时下发；id 见 ai/index.js 的注册名）
const AI_CHAT_TOOL_IDS = [
  'glean.list_docs', 'glean.search_notes', 'glean.read_note', 'glean.recent_notes', 'glean.list_diary',
  'net.hot_news', 'net.fetch_url',
];
// 关着 → 返回 undefined：ai:chat 第 3 参缺省 → 主进程 normalizeRunOpts 关工具 → 与 v2.16 逐字节等价
function aiChatOpts() {
  return aiNetToolsOn() ? { enableTools: true, tools: AI_CHAT_TOOL_IDS.slice() } : undefined;
}

// 作用域：编辑模式且有选区 → 选中文本；否则整篇。
// v2.9 P4-B 作用域降级：待办视图 → 当前清单文本（**只读**，结果只给复制不给写入）；
// 无打开文档 → 通用问答（空上下文，结果只读）；readonly=true 时 aiAppendDiff 不出写入按钮。
function aiScope() {
  if (view === 'todo') {
    const lines = (todoItems || []).map((it) => (it.done ? '- [x] ' : '- [ ] ') + (it.text || ''));
    return { text: lines.join('\n'), selected: false, readonly: true, label: '待办清单（只读）' };
  }
  if (!currentRel) return { text: '', selected: false, readonly: true, label: '通用问答' };
  const raw = (isWritable() ? editorEl.value : currentRaw) || '';
  if (isWritable() && typeof editorEl.selectionStart === 'number'
    && editorEl.selectionEnd > editorEl.selectionStart) {
    return { text: raw.slice(editorEl.selectionStart, editorEl.selectionEnd), selected: true, readonly: false };
  }
  return { text: raw, selected: false, readonly: false };
}
function renderAiScope() {
  if (!aiScopeEl) return;
  const s = aiScope();
  const where = s.readonly
    ? (s.text ? s.label : '通用问答（无文档上下文）')
    : (s.selected ? '选中文本' : (isWritable() ? '整篇（未选中）' : '整篇'));
  // v2.19 B8 §5.3：只读作用域加 🔒 标识（纯文案，零风险；只读 = 结果只给复制不给写入）
  aiScopeEl.textContent = '作用域：' + (s.readonly ? '🔒 ' : '') + where + ' · ' + s.text.length + ' 字';
}
function renderAiModel() {
  if (!aiModelEl) return;
  // v2.15 M1：是否就绪改按 aiReady()（免 key 端点无 hasKey 也算就绪），否则 Ollama 会误显「未配置」
  aiModelEl.textContent = aiCfg.model || (aiReady() ? '未设模型' : '未配置');
  aiModelEl.title = aiCfg.baseUrl
    ? (aiCfg.baseUrl + (aiCfg.model ? ' · ' + aiCfg.model : '') + (aiCfg.hasKey ? ' · Key 尾号 ' + aiCfg.keyTail : ''))
    : '点右侧 ⚙ 配置接口地址 / 模型 / ApiKey';
}
async function loadAiConfig() {
  try {
    const c = await window.api.aiGetConfig();
    if (c) aiCfg = Object.assign(aiCfg, c);
  } catch (_) { /* 老版本主进程无此通道 → 保持未配置态 */ }
  renderAiModel();
  syncAiEntry(); // v2.9 P4-B：配置载入后刷新顶栏角标
}

// ==================================================================
// v2.15 M1：AI 服务商预设（下拉数据源 = 主进程 ai:providers；渲染层**不硬编码**预设表，避免两处真源）
//   面板打开时拉取；失败（后端未挂载 / 通道异常）→ 给可读提示且**不阻塞**其余输入框。
// ==================================================================
let aiProviders = [];      // [{ id, label, baseUrl, keyRequired, modelHint }]
let aiProvidersErr = '';   // 非空 = 上次拉取失败的可读原因
async function loadAiProviders() {
  try {
    const r = await window.api.aiProviders();
    if (Array.isArray(r)) {
      aiProviders = r.filter((p) => p && typeof p.id === 'string');
      aiProvidersErr = '';
    } else {
      aiProviders = [];
      aiProvidersErr = '主进程未返回服务商列表';
    }
  } catch (e) {
    aiProviders = [];
    aiProvidersErr = '读取服务商预设失败：' + ((e && e.message) || String(e));
  }
  return aiProviders;
}
/* v2.15_M1_PURE_BEGIN */
// —— 点选服务商预设时的联动决策（纯函数，无外部依赖；门禁按标记抽取 new Function 单测）——
//   铁律 8：自动填充**只作用于空值，绝不覆盖用户手填**。
//   · baseUrl 为空 → 'write'（写入预设真值）
//   · baseUrl 恰等于某预设真值（= 未手改）→ 'replace'（直接换成新预设真值）
//   · baseUrl 为用户自填（非任一预设真值）→ 'keep'（不动）+ 提供内联「改为推荐值」
//   · 模型名**永不写真值**，只给 placeholder（模型是强用户相关选择，写真值逼用户手删）
function v215PresetDecision(providers, curBaseUrl, pickedId) {
  const list = Array.isArray(providers) ? providers : [];
  const picked = list.find((p) => p && p.id === pickedId) || null;
  if (!picked) return { ok: false, error: '未找到该服务商预设' };
  const strip = function (s) { return String(s == null ? '' : s).trim().replace(/\/+$/, ''); };
  const cur = strip(curBaseUrl);
  const nextBase = String(picked.baseUrl == null ? '' : picked.baseUrl);
  const isPresetValue = cur !== '' && list.some(function (p) {
    const b = strip(p && p.baseUrl);
    return b !== '' && b === cur;
  });
  const action = cur === '' ? 'write' : (isPresetValue ? 'replace' : 'keep');
  return {
    ok: true,
    action: action,
    baseUrlValue: action === 'keep' ? String(curBaseUrl == null ? '' : curBaseUrl) : nextBase,
    recommended: nextBase,
    modelPlaceholder: String(picked.modelHint == null ? '' : picked.modelHint),
    keyRequired: picked.keyRequired !== false,
  };
}
/* v2.15_M1_PURE_END */
function aiLogEmpty() {
  aiLogEl.innerHTML = '';
  const tip = document.createElement('div');
  tip.className = 'ai-empty';
  tip.textContent = aiReady()
    ? '选一段文字后点「续写 / 改写 / 总结 / 翻译」，或直接在下面输入指令。\nAI 结果会先给出变更预览，确认后才写入文档。'
    : '还没配置 AI。点右上角 ⚙ 填入接口地址（baseURL）、模型名与 ApiKey——支持 OpenAI / DeepSeek / Kimi / 本地 Ollama 等一切 OpenAI 兼容端点。';
  aiLogEl.appendChild(tip);
}
function aiAppendBubble(cls, text) {
  if (aiLogEl.querySelector('.ai-empty')) aiLogEl.innerHTML = '';
  const d = document.createElement('div');
  d.className = 'ai-msg ' + cls;
  d.textContent = text || '';
  aiLogEl.appendChild(d);
  aiLogEl.scrollTop = aiLogEl.scrollHeight;
  return d;
}
function setAiBusy(on) {
  if (aiSendBtn) aiSendBtn.classList.toggle('hidden', on);
  if (aiStopBtn) aiStopBtn.classList.toggle('hidden', !on);
  // v2.9 P4-B：生成中联动——面板头部「生成中…」标签（原顶栏钮呼吸、环项光圈均已退役移除）
  if (aiPaneEl) aiPaneEl.classList.toggle('generating', on);
  if (aiBusyTagEl) aiBusyTagEl.classList.toggle('hidden', !on);
  syncAiEntry();
}
// v2.9 P4-B：AI 入口状态同步——未配置 → 入口挂角标换提示语。
//   v2.19 B-批1 B4：顶栏钮 #btn-ai-topbar 已退役，本函数暂无可同步的可见入口
//   （未配置提示已由 AI 面板折叠态 rail #ai-rail-ai / 命令面板 'ai' 项的首句引导承接）。
//   ★ 保留空函数体 + 两处调用点（:setAiBusy / 配置保存后），避免删函数牵动调用链；
//     未来若新增带「未配置角标」的 AI 入口，在此处补同步逻辑即可（单一收口）。
function syncAiEntry() { /* v2.19 B4：顶栏钮退役后暂无角标载体（保留收口） */ }
function openAiPane() {
  // v2.16 M5-b1 修复：本函数是业务入口（askAiAboutDoc / /img / 右键 AI / 选区浮条）的收口
  //   （v2.19 B-批1 B4：原「顶栏未配置分支」入口随 #btn-ai-topbar 退役，未配置引导改走 rail/命令面板）；
  //   处于 rail/hidden 时必须把三态真源一并拉回 expanded —— 否则 .open 变了但
  // body[data-ai-state] 未变、面板仍不可见（.open 自 M5-b1 起已无任何 CSS 效果）。
  // 调用点一律保持 openAiPane() 不动（_check_v216_doccard D6 牙锚）。
  // ★ aiPaneStateApplying 守卫：setAiPaneState('rail'/'hidden') 内部也回调本函数，
  //   那种情形下 rail 是**刻意的折叠态**，不得被拉回 expanded（否则 #ai-collapse 失灵，_check_v28）。
  // 递归安全：setAiPaneState('expanded') 会回调本函数，二次进入时 aiPaneStateOf() 已是 expanded → 不递归。
  if (!aiPaneStateApplying && aiPaneStateOf() !== 'expanded') setAiPaneState('expanded');
  if (aiPaneEl.classList.contains('open')) return;
  aiPaneEl.classList.add('open');
  if (!aiLogEl.childElementCount) aiLogEmpty();
  renderAiScope();
  renderAiModel();
  if (aiReady()) setTimeout(() => { try { aiInputEl.focus(); } catch {} }, 60);
}
// v2.8 #2：关闭面板时一并中止进行中的流式请求——现象：面板开着时点 × 关闭，浮层状态残留
// （「停止」钮仍挂着、气泡停在「生成中…」）。根因：closeAiPane 只摘 .open 类，不管在途请求。
// 修法：关闭时对在途 reqId 发 aiAbort，runAi 的 finally 会复位 aiBusyReqId / 按钮态。
// v2.8 S2 复审修：中止前记 aiAbortedReqId —— 主动关闭属「静默收尾」，runAi 不再把
// code 1007 渲染成 red 气泡（否则重开面板时残留红条，违反「浮层状态清干净」验收）。
function closeAiPane() {
  aiPaneEl.classList.remove('open');
  clearAiRefs(); // v2.10 C：关闭面板清空引用列表（不跨会话泄漏，验收 15）
  if (aiBusyReqId) {
    const id = aiBusyReqId;
    aiAbortedReqId = id;
    try { window.api.aiAbort(id); } catch (_) {}
  }
}
function toggleAiPane() {
  // v2.16 M5-b1：三态语义 —— expanded / rail 都算「已开」，再次触发即全隐藏（设计规范 §1.3 T1–T5）。
  // v2.19 B-批1 B4：顶栏 ✦ AI 入口退役，现役三重承接 = 折叠态 rail #ai-rail-ai / Ctrl+Shift+A / 命令面板 'ai' 项，同走本函数。
  if (aiPaneStateOf() === 'hidden') setAiPaneState('expanded');
  else setAiPaneState('hidden');
}

// ==================================================================
// v2.16 M5-b1：AI 一等栏三态（'expanded' | 'rail' | 'hidden'）
// 用户拍板「按设计稿：三态一等栏」——原 v2.11 R-B4a/R-B8 的 position:fixed 800×600 浮层 +
// 吸左/吸右停靠 + 自由落位 + 右下角缩放手把整套退役，改为 body flex 的第三栏（#ai-pane）。
// 单一真源：settings.aiPaneState；DOM 载体：body[data-ai-state]；#ai-pane 在非 hidden 态携带
// .open 镜像类（保住 renderer 三处 aiPaneEl.classList.contains('open') 运行时守卫零改）。
// 设计规范：docs/v2.16/v2.16 M5-b AI 一等栏设计规范（小张）.md §1 / §6。
// ==================================================================
const AI_STATE_SET = ['expanded', 'rail', 'hidden']; // 三态取值闭集
// v2.16 M5-b1 修复：setAiPaneState 内部会调 openAiPane()（rail/hidden 都要经此挂 .open + 初始化），
// 置位后 openAiPane 不再把「刻意的 rail 折叠」误拉回 expanded（否则 #ai-collapse › 失效）。
let aiPaneStateApplying = false;
/** 读三态真源；缺省 / 非法值一律回落 'expanded'（旧浮层几何两键直接丢弃，不迁移）。 */
function aiPaneStateOf() {
  const s = settings && settings.aiPaneState;
  return AI_STATE_SET.indexOf(s) >= 0 ? s : 'expanded';
}
/** 把三态真源落到 DOM：body[data-ai-state] + #ai-pane 的 .open 镜像 + hidden 态 aria-hidden。 */
function paintAiPaneState() {
  const st = aiPaneStateOf();
  if (document && document.body && document.body.setAttribute) document.body.setAttribute('data-ai-state', st);
  if (aiPaneEl) {
    aiPaneEl.classList.toggle('open', st !== 'hidden');
    if (aiPaneEl.setAttribute) aiPaneEl.setAttribute('aria-hidden', st === 'hidden' ? 'true' : 'false');
  }
}
/** 设三态真源 → 落 DOM → 落盘。.open 副作用链复用 openAiPane()/closeAiPane() 原子操作
 *  （hidden → closeAiPane：摘 .open + clearAiRefs + 中止在途；非 hidden → openAiPane：挂 .open + 初始化）。 */
function setAiPaneState(state) {
  const st = AI_STATE_SET.indexOf(state) >= 0 ? state : 'expanded';
  if (settings) settings.aiPaneState = st;
  // 置位守卫：下面 openAiPane() 不得把刻意的 rail/hidden 折叠拉回 expanded（见 openAiPane 注释）
  // try/finally：openAiPane 内 aiLogEmpty()/renderAiScope()/renderAiModel() 任一步抛异常时，
  //   守卫都必须在 finally 里复位 —— 否则会永久卡 true，把后续所有 setAiPaneState 静默劫持成「不拉回」。
  const prevApplying = aiPaneStateApplying;
  aiPaneStateApplying = true;
  try {
    if (st === 'hidden') closeAiPane();
    else openAiPane();
  } finally { aiPaneStateApplying = prevApplying; }
  paintAiPaneState();
  applyAiNarrow(); // v2.16 M5-b1 修复：切态后重判窄窗 —— hidden 态应摘掉 body.ai-narrow（防状态残留）
  persist({ aiPaneState: st });
}
/** 启动恢复：把 settings.aiPaneState 落到 DOM（缺省回落 'expanded'）。 */
function applyAiPaneState() {
  paintAiPaneState();
}

// ==================================================================
// v3.1 批次三 REQ #14②：AI 面板左中右换位（用户原话「灵活拖拽换位置，按左中右切换」）
//
// 语义（已拍板）：**左侧栏（活动栏 + 文档树）是一体的，恒在最左**。换位只把 AI 面板
//   在「左侧栏右边 / 正文右边」之间搬，左侧栏本身不动。
//
// 实现：**纯 CSS order**，DOM 一个节点都不搬。
//   #shell-row 是 flex 行，四个子项是 .activity-rail / #sidebar / #reader-wrap / #ai-pane；
//   order 默认 0，同序按 DOM 顺序排 → 现状天然就是「活动栏 | 文档树 | 正文 | AI」。
//   左侧位只需把 #ai-pane 的 order 调到 reader-wrap 之前 —— 但同 order 0 时它仍排在 DOM 末位，
//   所以给左侧位一个 **负 order**（-1）把 AI 提到最前，再靠「侧栏三件套各自 order=0」让它落在
//   活动栏/文档树之后？不行 —— order -1 会跑到活动栏前面。正确做法：给正文一个更大的 order。
//   ★ 定案：右侧位 = 全 0（DOM 序，零改动）；左侧位 = #ai-pane{order:1} + #reader-wrap{order:2}，
//     侧栏两件保持 0 → 结果「活动栏(0) | 文档树(0) | AI(1) | 正文(2)」，正是要的。
//
// ★ 不搬 DOM 的理由：搬节点会让 #reader / #editor / CM 实例的祖先链变化（CM 对 detach 极敏感，
//   v2.16 起 #reader-wrap 一直是三栏中段），也会打乱既有 focus 顺序与所有按 children 下标写的门禁。
//   order 换位零副作用，滚动位置 / 选区 / CM 实例全部原位不动。
// ==================================================================
const AI_SIDE_SET = ['right', 'left'];
/** 读位置真源；缺省 / 非法一律回落 'right'（= 现状，零回归）。 */
function aiPaneSideOf() {
  const s = settings && settings.aiPaneSide;
  return AI_SIDE_SET.indexOf(s) >= 0 ? s : 'right';
}
/** 把位置真源落到 DOM：body[data-ai-side]。实际换位全由 CSS order 完成。 */
function paintAiPaneSide() {
  const side = aiPaneSideOf();
  if (document && document.body && document.body.setAttribute) document.body.setAttribute('data-ai-side', side);
  // 分隔条贴在 AI 面板的哪一边：右侧位贴左缘（现状），左侧位贴右缘 —— 由 CSS 换边，JS 不做。
  if (aiPaneEl && aiPaneEl.setAttribute) {
    aiPaneEl.setAttribute('data-side', side);
  }
}
/** 换位（唯一写入口）：落真源 → 落 DOM → 落盘。返回换后的位置。 */
function setAiPaneSide(side) {
  const s = AI_SIDE_SET.indexOf(side) >= 0 ? side : 'right';
  if (settings) settings.aiPaneSide = s;
  paintAiPaneSide();
  persist({ aiPaneSide: s });
  ovResizeCharts(); // 栏位换了 → 正文容器宽变了，图表要重排（与拖宽同口径）
  return s;
}
/** 启动恢复：把 settings.aiPaneSide 落到 DOM（缺省回落 'right' = 现状，零回归）。
 *  与 applyAiPaneState() / applyAiPaneW() 并列，在启动链同一处调用。 */
function applyAiPaneSide() {
  paintAiPaneSide();
}

// ==================================================================
// v2.16 M5-b1 C3(a)：左缘分隔条拖宽（展开态 300–560，设计规范 §6.3）
//   · 跟手期只写 #ai-pane 内联 --aiw（不落盘、挂 .ai-dragging 禁过渡）
//   · 松手才钳制到 [AI_W_MIN, AI_W_MAX] 并 persist({ aiPaneW })
//   · 宽度走**内联 --aiw**（而非内联 width）：CSS 的三态选择器（rail / hidden / ai-narrow）
//     仍能在 width 属性上胜出，rail 态不会被内联宽压死。
// ==================================================================
const AI_W_MIN = 300;   // 与 :root --aiw-min 同源（超窄挡住）
const AI_W_MAX = 560;   // 与 :root --aiw-max 同源（超宽挡住）
const AI_W_DEFAULT = 380; // 与 :root --aiw 同源
/** 展开态宽度夹取（纯函数）：非法入参回落默认 380。 */
function clampAiPaneW(w) {
  const n = (typeof w === 'number' && isFinite(w)) ? w : AI_W_DEFAULT;
  return Math.min(AI_W_MAX, Math.max(AI_W_MIN, Math.round(n)));
}
/** 把宽度写成 #ai-pane 的内联 --aiw（跟手写入，不落盘）。返回夹取后的值。 */
function paintAiPaneW(w) {
  const v = clampAiPaneW(w);
  if (aiPaneEl && aiPaneEl.style && aiPaneEl.style.setProperty) aiPaneEl.style.setProperty('--aiw', v + 'px');
  return v;
}
/** 启动恢复：读 settings.aiPaneW（缺省 380）→ 夹取 → 写内联 --aiw。 */
function applyAiPaneW() {
  const saved = settings && settings.aiPaneW;
  paintAiPaneW(typeof saved === 'number' ? saved : AI_W_DEFAULT);
}
let aiDividerDrag = null; // 拖宽会话：{ startX, startW, last, side, past, flipped } | null（空闲 = null）
// ★ REQ #14②：拖过分隔条所在栏的一半宽度（夹在 [40, 200]）→ 判定为「要换边」。
//   为什么不直接判「拖到窗口另一边」：那样要么永远够不着，要么一碰就翻；用「相对该栏一半宽」
//   既随手、又和面板实际宽度挂钩（窄面板不会被要求拖很远，宽面板不会轻轻一碰就翻）。
const AI_FLIP_MIN = 40;
const AI_FLIP_MAX = 200;
function aiFlipThreshold() {
  const w = aiPaneEl ? (aiPaneEl.getBoundingClientRect().width || 0) : 0;
  const half = w ? w / 2 : 190;
  return Math.max(AI_FLIP_MIN, Math.min(AI_FLIP_MAX, Math.round(half)));
}
function onAiDividerDown(e) {
  if (!e) return;
  const w0 = clampAiPaneW(settings && settings.aiPaneW);
  const side = aiPaneSideOf();
  aiDividerDrag = { startX: e.clientX || 0, startW: w0, last: w0, side: side, past: 0, flipped: false };
  if (aiPaneEl) aiPaneEl.classList.add('ai-dragging');
  try { if (e.target && e.target.setPointerCapture && e.pointerId != null) e.target.setPointerCapture(e.pointerId); } catch (_) {}
  if (e.preventDefault) e.preventDefault();
}
function onAiDividerMove(e) {
  if (!aiDividerDrag || !e) return;
  const dx = (e.clientX || 0) - aiDividerDrag.startX;
  const side = aiDividerDrag.side;
  // 分隔条贴在 AI 面板的**朝正文那一侧**：右侧位贴左缘（向左拖 → 面板变宽），左侧位贴右缘（向右拖 → 变宽）。
  const grow = (side === 'left') ? dx : -dx;
  aiDividerDrag.past = grow;
  // 朝「反方向」拖过阈值 = 想换到另一边（此时不再改宽，避免换边前把宽度拖成怪值）
  const flipDir = (side === 'left') ? -dx : dx;
  if (!aiDividerDrag.flipped && flipDir >= aiFlipThreshold()) {
    aiDividerDrag.flipped = true;
    // 立刻换边 + 重锚起点，让用户松手后能继续拖宽（手感连贯，不是「松手才发现翻了」）
    setAiPaneSide(side === 'left' ? 'right' : 'left');
    aiDividerDrag.side = aiPaneSideOf();
    aiDividerDrag.startX = e.clientX || 0;
    aiDividerDrag.startW = clampAiPaneW(settings && settings.aiPaneW);
    aiDividerDrag.last = aiDividerDrag.startW;
    toast('AI 面板已移到' + (aiDividerDrag.side === 'left' ? '左侧' : '右侧'));
    if (e.preventDefault) e.preventDefault();
    return;
  }
  if (aiDividerDrag.flipped) { if (e.preventDefault) e.preventDefault(); return; }
  aiDividerDrag.last = paintAiPaneW(aiDividerDrag.startW + grow);
  if (e.preventDefault) e.preventDefault();
}
function onAiDividerUp() {
  if (!aiDividerDrag) return;
  const w = clampAiPaneW(aiDividerDrag.last);
  aiDividerDrag = null;
  if (aiPaneEl) aiPaneEl.classList.remove('ai-dragging');
  if (settings) settings.aiPaneW = w;
  persist({ aiPaneW: w }); // 松手才落盘（拖动期不逐帧写 settings）
  ovResizeCharts();        // 栏宽已定 → 补触发图表重排（容器宽变了 window resize 挂不住）
}

// ==================================================================
// v2.16 M5-b1 C3(b)：窄窗保护（设计规范 §7）
//   判定量 = #reader 内单个可见正文栏 clientWidth：阅读态 #content；编辑态（含预览分栏）#editor。
//   <480 降级 / ≥512 恢复（回滞 32px）；只挂/摘 body.ai-narrow（表现等同 rail）。
//   ★ 降级只改表现，**绝不写 settings.aiPaneState**（用户意图不被自动策略覆写）；rail/hidden 不参与。
// ==================================================================
const AI_NARROW_DOWN = 480; // 单栏 <480 → 降级
const AI_NARROW_UP = 512;   // 单栏 ≥512 → 恢复（回滞 32px）
/** 量「单个可见正文栏」宽（编辑态取 #editor，阅读态取 #content）。 */
function aiNarrowWidth() {
  const node = isWritable() ? editorEl : contentEl;
  return (node && node.clientWidth) || 0;
}
/** 判定用宽度：把「当前单栏宽」折算回**展开态**再比阈值。
 *  why：#ai-pane 是 body flex 兄弟，降级会把 AI 栏收到 48px → 反过来把正文撑宽（+Δ）。
 *  若直接按当前值判，会在 [降级→变宽→够宽→恢复→变窄→又降级] 自反馈抖动（每次 resize 事件翻一次）。
 *  折算：单栏占比 ratio = 单栏宽 / reader 宽；展开态 reader 宽 = 当前 reader 宽 - (展开态栏宽 - 当前栏宽)。
 *  与设计规范 §7.4 表逐行一致（1440 预览分栏展开→398 降级；降级后 564 仍判 398<512 → 保持）。 */
function aiNarrowEvalWidth() {
  const colW = aiNarrowWidth();
  if (!document.body.classList.contains('ai-narrow')) return colW; // 已是展开态几何，直接就是判定值
  const wrapW = (readerEl && readerEl.clientWidth) || 0;
  if (!(wrapW > 0)) return colW;
  const expandedW = clampAiPaneW(settings && settings.aiPaneW);
  const curW = (aiPaneEl && aiPaneEl.clientWidth) || 0;
  const delta = Math.max(0, expandedW - curW); // 回到展开态会从 reader 再吃掉这么多
  return Math.max(0, (wrapW - delta) * (colW / wrapW));
}
/** 窄窗降级/恢复：只改 body.ai-narrow 表现，不动三态真源。 */
function applyAiNarrow() {
  if (!document || !document.body || !document.body.classList) return;
  const on = document.body.classList.contains('ai-narrow');
  if (aiPaneStateOf() !== 'expanded') { // rail / hidden 不参与保护（已是最省宽 / 不可见）
    if (on) { document.body.classList.remove('ai-narrow'); ovResizeCharts(); }
    return;
  }
  const w = aiNarrowEvalWidth();
  if (!(w > 0)) return; // 量不到（隐藏 / 未布局）→ 不动，避免误降级
  const next = on ? (w < AI_NARROW_UP) : (w < AI_NARROW_DOWN); // 回滞
  if (next !== on) {
    document.body.classList.toggle('ai-narrow', next);
    ovResizeCharts(); // 正文可用宽度变了 → 补触发图表重排
  }
}

// 行级 LCS diff（够用即止）：单侧 > 400 行退化为「整段替换」视图，避免 O(n·m) 卡顿
function lineDiff(a, b) {
  const A = String(a == null ? '' : a).split('\n');
  const B = String(b == null ? '' : b).split('\n');
  if (A.length > 400 || B.length > 400) {
    return A.map((s) => ({ t: 'del', s })).concat(B.map((s) => ({ t: 'add', s })));
  }
  const n = A.length, m = B.length;
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push({ t: 'same', s: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: 'del', s: A[i] }); i++; }
    else { out.push({ t: 'add', s: B[j] }); j++; }
  }
  while (i < n) out.push({ t: 'del', s: A[i++] });
  while (j < m) out.push({ t: 'add', s: B[j++] });
  return out;
}
// ==================================================================
// v2.18 M4：diffHunks() 纯函数区 —— §H1 hunk 聚合规则
//   输入 = lineDiff() 的输出（{t:'same'|'add'|'del', s} 序列）；
//   输出 = hunk 列表，每个 hunk = { id, kind, add[], del[], startLine, endLine }
//   规则（v2.12 UI 规范要点 §H1 定稿）：
//     · 连续的非 same 行（del/add 交替）聚合为一个 hunk；
//     · 相邻两 hunk 之间 same 行 ≤ HUNK_MERGE_GAP(=2) → 合并为一个 hunk；
//     · same 行 > HUNK_MERGE_GAP → 拆成两个 hunk；
//     · hunk 同时含 del 与 add → kind='change'；仅 add → 'add'；仅 del → 'del'。
//   ★ 纯逻辑区（无 DOM 依赖）—— 门禁 _check_v218_review.js 按标记抽取后 new Function 直跑，
//     故区内不得增删标记行、不得引用 DOM / cm / editorEl。
/* v2.18_M4_HUNK_BEGIN */
const HUNK_MERGE_GAP = 2;
function diffHunks(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const hunks = [];
  let id = 0;
  let i = 0;
  let lineNo = 0; // 行号（从 0 起，按 lineDiff 输出行递增）
  // 第一遍：找所有「非 same 连续段」的原始 hunk（不合并）
  const raw = [];
  while (i < rows.length) {
    if (rows[i].t === 'same') { i++; lineNo++; continue; }
    // 进入一个非 same 段
    const startLine = lineNo;
    const add = [], del = [];
    while (i < rows.length && rows[i].t !== 'same') {
      if (rows[i].t === 'add') add.push(rows[i].s);
      else if (rows[i].t === 'del') del.push(rows[i].s);
      i++; lineNo++;
    }
    const endLine = lineNo - 1;
    const kind = (add.length > 0 && del.length > 0) ? 'change'
      : (add.length > 0) ? 'add'
      : 'del';
    raw.push({ startLine, endLine, add, del, kind });
  }
  // 第二遍：按 HUNK_MERGE_GAP 合并相邻 raw hunk
  for (const r of raw) {
    const last = hunks[hunks.length - 1];
    if (last) {
      const gap = r.startLine - last.endLine - 1; // 中间隔的 same 行数
      if (gap <= HUNK_MERGE_GAP) {
        // 合并：把间隔的 same 行并入（作为既不改也不删的上下文，但不进 add/del）
        last.add = last.add.concat(r.add);
        last.del = last.del.concat(r.del);
        last.endLine = r.endLine;
        // 合并后 kind 重算
        last.kind = (last.add.length > 0 && last.del.length > 0) ? 'change'
          : (last.add.length > 0) ? 'add' : 'del';
        continue;
      }
    }
    hunks.push({ id: id++, startLine: r.startLine, endLine: r.endLine, add: r.add.slice(), del: r.del.slice(), kind: r.kind });
  }
  return hunks;
}
/* v2.18_M4_HUNK_END */
// 落盘：编辑器内容改写后补发一次 input 事件，
// 让既有监听（脏标记 / 字数 / 编辑预览同步）全部走同一条路径，不另开分支
// v2.12：内核换成 CodeMirror —— 三个分支各走对应的 cm 区间替换（保留撤销粒度），
// 末尾「补发 input」一字不动（门禁锚点，也是脏标记 / 预览的统一入口）。
function aiWriteEditor(text, how, wasSelected) {
  if (!cm) return;
  if (!wysGuard('AI 写入文档')) return; // v3.1：AI 写入改源码镜像，WYSIWYG 档拦截（去 Markdown 档用）
  const val = editorEl.value;
  cmSilent++; // 抑制 CM 自身的 change→input 桥，统一由下方显式 dispatch 触发（避免同一次写入触发两次）
  try {
    if (how === 'replace' && !wasSelected) {
      cm.setValue(text);
      cm.setSelection(cm.posFromIndex(text.length), cm.posFromIndex(text.length));
    } else if (how === 'replace') {
      const s0 = editorEl.selectionStart, e0 = editorEl.selectionEnd;
      cm.replaceRange(text, cm.posFromIndex(s0), cm.posFromIndex(e0));
      cm.setSelection(cm.posFromIndex(s0), cm.posFromIndex(s0 + text.length));
    } else {
      const pos = typeof editorEl.selectionEnd === 'number' ? editorEl.selectionEnd : val.length;
      cm.replaceRange(text, cm.posFromIndex(pos), cm.posFromIndex(pos));
      cm.setSelection(cm.posFromIndex(pos + text.length), cm.posFromIndex(pos + text.length));
    }
  } finally { cmSilent--; }
  editorEl.focus();
  try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) { markDirty(); }
  renderAiScope();
  toast('已' + (how === 'replace' ? '替换' : '插入') + ' AI 结果');
}
// ==================================================================
// v3.1 批次二 REQ #8 + REQ #11：AI 结果分段 + 全部通过 / 全部放弃
//   #8 需求原文：AI 改完文档要能「全部通过」或「全部放弃」，不要一处一处点。
//   #11 需求原文：AI 的思考过程不要写进正文；结果要能挑着写。
//   ★ 分段契约（纯函数 aiSplitSegments，区内零 DOM / 零 IO，门禁可 new Function 直跑）：
//     模型若按约定的 XML 标签返回，就拆成 正文 / 思考 / 说明 三类；
//     模型没给标签（绝大多数情况）→ **降级为单段「正文」**，整段可写，不退化成「什么都不给」。
//       —— 降级是「分段信息缺失」，不是「结果丢了一半」：未识别到标签时不猜、不臆造分段。
//   ★ 安全口径：**只有「正文」类默认勾选**；思考 / 说明默认不勾 → 思考过程不会静默进文档。
//   ★ 全部通过 = 把勾选段按顺序拼成一份文本，**一次** aiWriteEditor（合并原「替换」语义，选区场景照样替换选区）。
//   ★ 全部放弃 = 只关卡片，**不碰文档**：不 markDirty、不 dispatch input、不产生 undo 条目。
//   —— 本卡片的「放弃」是**丢弃一次待审结果**，不是撤销一次已发生的编辑，故绝不能触脏标记
//      （否则用户会看到「文档被改了」的红点却什么都没改，且保存时写出与打开时逐字节相同的文件）。
// ==================================================================
/* v3.1_AI_SEG_BEGIN */
const AI_SEG_KINDS = ['body', 'think', 'note'];
const AI_SEG_LABEL = { body: '正文', think: '思考', note: '说明' };
const AI_SEG_HINT = {
  body: '会写进文档',
  think: 'AI 的推理过程，默认不写',
  note: '附带的解释 / 建议，默认不写',
};
// 拆段：入参 = 模型返回的原始文本；返回 [{ kind, text, title }]（永远非空数组）
//   ① 无任何约定的段标签 → 单段 body（降级，不猜）
//   ② 有标签 → 按标签切；标签外的零散文字若去空白后非空，并入最近的 body 段（不丢内容）
//   ③ 标签对不闭合（模型写了一半）→ 该标签残留当普通文字处理，仍不丢
function aiSplitSegments(raw) {
  const src = String(raw == null ? '' : raw);
  const re = /<(body|think|note)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    const loose = src.slice(last, m.index);
    if (loose.trim()) {
      const prev = out[out.length - 1];
      if (prev && prev.kind === 'body') prev.text += loose;
      else if (prev) prev.text += loose;
      else out.push({ kind: 'body', text: loose, title: '' });
    }
    out.push({ kind: String(m[1]).toLowerCase(), text: m[2], title: '' });
    last = m.index + m[0].length;
  }
  const tail = src.slice(last);
  if (tail.trim()) {
    const prev = out[out.length - 1];
    if (prev) prev.text += tail;
    else out.push({ kind: 'body', text: tail, title: '' });
  }
  // 清掉每段首尾的空行（写进文档时不该带着标签产生的空行）
  for (const s of out) s.text = s.text.replace(/^\n+/, '').replace(/\n+$/, '');
  const kept = out.filter((s) => s.text.trim() !== '' || s.kind === 'body');
  if (!kept.length) return [{ kind: 'body', text: '', title: '' }];
  // 只出现一种段时不必分段（UI 更干净）；思考/说明单独出现也保段（用户要能看见「这只是说明」）
  return kept;
}
// 拼接：按勾选集合把段拼成最终文本（顺序 = 模型给的顺序，不重排）
function aiJoinSegments(segs, checked) {
  const list = Array.isArray(segs) ? segs : [];
  const pick = list.filter((s, i) => (checked && typeof checked.has === 'function' ? checked.has(i) : true));
  if (!pick.length) return '';
  return pick.map((s) => s.text).join('\n\n');
}
// 默认勾选集合：只有 body 类；若一份结果里**没有** body（全是思考 / 说明），
//   则退回「全勾」——否则默认一个都不勾，用户点「全部通过」写空，等于静默丢结果。
function aiDefaultChecked(segs) {
  const set = new Set();
  const list = Array.isArray(segs) ? segs : [];
  const hasBody = list.some((s) => s.kind === 'body');
  list.forEach((s, i) => { if (!hasBody || s.kind === 'body') set.add(i); });
  return set;
}
/* v3.1_AI_SEG_END */

function aiAppendDiff(before, after, scope) {
  // v2.9 P4-B：只读作用域（待办清单 / 通用问答）——结果只给复制，不出写入按钮
  const ro = !!(scope && scope.readonly);
  // v2.17：与原文逐字相同（模型把原文复述回来）→ 不出任何写入钮，否则「点了插入 = 又把原文插一遍」
  const same = aiDiffIsSame(before, after);
  // v3.1 #11：整份结果按约定标签拆段（无标签则单段 body，降级不退化）
  const segs = aiSplitSegments(after);
  const checked = aiDefaultChecked(segs);
  const rows = same ? [] : lineDiff(before, after);
  const adds = rows.filter((r) => r.t === 'add').length;
  const dels = rows.filter((r) => r.t === 'del').length;
  const card = document.createElement('div');
  card.className = 'ai-diff';
  const head = document.createElement('div');
  head.className = 'ai-diff-head';
  head.textContent = ro
    ? 'AI 结果（只读）· 可复制，不提供写入操作'
    : (same
      ? 'AI 未产生新内容 · 与原文完全相同（不提供写入）'
      : '变更预览 · +' + adds + ' 行 / −' + dels + ' 行（确认后再写入）');
  const body = document.createElement('div');
  body.className = 'ai-diff-body';
  if (same) {
    const note = document.createElement('div');
    note.className = 'dl same';
    note.textContent = '（返回内容与原文逐字相同，未列差异）';
    body.appendChild(note);
  }
  for (const r of rows) {
    const dl = document.createElement('div');
    dl.className = 'dl ' + r.t;
    dl.textContent = (r.t === 'add' ? '+ ' : r.t === 'del' ? '− ' : '  ') + r.s;
    body.appendChild(dl);
  }
  card.appendChild(head);
  card.appendChild(body);
  // ---- #11 分段勾选区：只在「可写入且确有差异」时出现（只读 / 无差异不给假开关）----
  if (!ro && !same && segs.length > 0) {
    const segBox = document.createElement('div');
    segBox.className = 'ai-segs';
    const segHead = document.createElement('div');
    segHead.className = 'ai-segs-head';
    segHead.textContent = '写入范围 · 勾选的部分会写进文档（共 ' + segs.length + ' 段）';
    segBox.appendChild(segHead);
    segs.forEach((s, i) => {
      const row = document.createElement('label');
      row.className = 'ai-seg ai-seg-' + s.kind + (checked.has(i) ? ' on' : '');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked.has(i);
      cb.addEventListener('change', () => {
        if (cb.checked) checked.add(i); else checked.delete(i);
        row.classList.toggle('on', cb.checked);
        syncActs();
      });
      const tag = document.createElement('span');
      tag.className = 'ai-seg-tag';
      tag.textContent = AI_SEG_LABEL[s.kind] || s.kind;
      tag.title = AI_SEG_HINT[s.kind] || '';
      const txt = document.createElement('span');
      txt.className = 'ai-seg-text';
      const one = s.text.replace(/\s+/g, ' ').trim();
      txt.textContent = one.length > 60 ? one.slice(0, 60) + '…' : one || '（空）';
      row.appendChild(cb);
      row.appendChild(tag);
      row.appendChild(txt);
      segBox.appendChild(row);
    });
    card.appendChild(segBox);
  }
  const acts = document.createElement('div');
  acts.className = 'ai-diff-actions';
  const mk = (label, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    acts.appendChild(b);
    return b;
  };
  const canWrite = () => {
    if (!isWritable()) {
      // v2.17：阅读态不再直接拒绝（用户反馈「为啥不能直接在 md 文档里改」）→ 自动切编辑态再写
      setMode('edit');
      if (!isWritable()) { toast('请先打开一篇文档再写入', true); return false; }
    }
    return true;
  };
  let btnPass = null;
  const syncActs = () => {
    if (!btnPass) return;
    const n = checked.size;
    btnPass.textContent = n === segs.length ? (n > 1 ? '全部通过（' + n + ' 段）' : '全部通过') : '写入勾选的 ' + n + ' 段';
    btnPass.disabled = n === 0;
    btnPass.title = n === 0
      ? '至少勾一段才能写入；想整份丢掉请点「全部放弃」'
      : '把勾选的 ' + n + ' 段写进文档';
  };
  if (ro || same) {
    mk('复制结果', '复制 AI 结果到剪贴板', async () => {
      try { await navigator.clipboard.writeText(after); toast('已复制'); }
      catch (_) { toast('复制失败', true); }
    });
  } else if (segs.length > 1) {
    // 多段：主钮 = 全部通过 / 写入勾选段（一个动作走完，不再逼用户逐段点）
    btnPass = mk('全部通过', '', () => {
      const text = aiJoinSegments(segs, checked);
      if (!text) { toast('没有勾选任何内容', true); return; }
      if (!canWrite()) return;
      aiWriteEditor(text, 'replace', scope.selected);
      card.remove();
      aiAppendBubble('note', '已写入 ' + checked.size + ' 段（' + (scope.selected ? '替换选区' : '替换全文')
        + '）；未勾选的 ' + (segs.length - checked.size) + ' 段没有写进文档');
    });
    mk('插入到光标', '在光标处插入勾选内容，原内容保留', () => {
      const text = aiJoinSegments(segs, checked);
      if (!text) { toast('没有勾选任何内容', true); return; }
      if (!canWrite()) return;
      aiWriteEditor(text, 'insert', false);
      card.remove();
    });
  } else {
    // 单段（绝大多数情况）：保持原两个动作，语义不变
    mk(scope.selected ? '替换选区' : '替换全文', '用 AI 结果替换原文', () => {
      if (canWrite()) { aiWriteEditor(after, 'replace', scope.selected); card.remove(); }
    });
    mk('插入到光标', '在光标处插入 AI 结果，原内容保留', () => {
      if (canWrite()) { aiWriteEditor(after, 'insert', false); card.remove(); }
    });
  }
  // ★ #8：全部放弃 —— 只关卡片，**不碰文档**（不 markDirty / 不 dispatch input / 不产生 undo）
  mk('全部放弃', '丢弃这次 AI 结果，文档一个字都不改', () => { card.remove(); });
  // 多段时按钮顺序：全部通过 / 插入 / 全部放弃 —— 主次分明
  card.appendChild(acts);
  syncActs();
  aiLogEl.appendChild(card);
  aiLogEl.scrollTop = aiLogEl.scrollHeight;
}
// ==================================================================
// v2.18 M4：AI 变更内联审阅态（V18-02）
//   设计真源：docs/v2.12/v2.12 UI 规范要点.md 块 D（视觉）+ 块 H §H1–§H5（交互细则）
//   核心口径（§H2 定稿）：确认为「记入集合」，全部决完一次性提交；待审期真实文档全程不变。
//   状态机：[纯编辑态] → reviewEnter → [待审态] → 逐块 reviewDecide / 批量 reviewCommit* → reviewCommit → [纯编辑态]
//   ★ 不落盘、不持久化（§H4 否决静默保留路线）；切文档拦截 = 不让未决状态跨文档悬挂。
// ==================================================================
let reviewBarEl = el('review-bar'); // v2.18 M4
// 待审会话（模块级单例，不落盘）
let reviewSession = null; // { before, after, scope, hunks, accepted:Set, rejected:Set, prevScroll, prevCursor, docBefore, selStart, selEnd }
let reviewWidgets = [];   // v2.18 M4：行级裁决 widget 句柄（CM addLineWidget 返回值），重挂前/退出时须 clear

// 判定是否处于待审态（拦截点统一入口）
function inReview() { return !!reviewSession; }

// 进入待审态：AI 返回有差异、非直写、非只读 → 走内联审阅而非聊天流卡片
function reviewEnter(before, after, scope) {
  if (aiDiffIsSame(before, after)) return false; // 无差异不进待审
  if (!scope || scope.readonly) return false;    // 只读作用域不进待审
  if (!wysGuard('AI 修改审阅')) return false; // v3.1：审阅应用走 CM 源码，WYSIWYG 档拦截
  // 确保 CM 可用
  if (!cm) return false;
  // 若已在待审态，先收尾上一个会话（防御性，理论上 runAi 不会重叠）
  if (reviewSession) reviewExit(false);
  const rows = lineDiff(before, after);
  const hunks = diffHunks(rows);
  if (hunks.length === 0) return false;
  // 记录进入前的滚动 / 光标位置（退出时还原）
  const prevScroll = cm.getScrollInfo();
  const prevCursor = cm.getCursor();
  // ★ 真阳性缺陷修（探针 H 段抓到）：选区作用域（scope.selected）下，
  //   `before` 只是**选区文本**，不是整篇。而 applyReviewVirtualView 会把虚拟视图
  //   写进 CM 整篇 → 原整篇内容与选区位置全丢；提交时 aiWriteEditor('replace', true)
  //   依赖「当前文档=整篇原文 + 当前选区=原选区」→ 不记录就会替换错范围（实测输出 "XXXX"）。
  //   故必须额外记录整篇原文 docBefore + 选区 index。
  const docBefore = cm.getValue();
  const selStart = cm.indexFromPos(cm.getCursor('from'));
  const selEnd = cm.indexFromPos(cm.getCursor('to'));
  reviewSession = {
    before, after, scope,
    hunks,
    accepted: new Set(),
    rejected: new Set(),
    prevScroll, prevCursor,
    docBefore, selStart, selEnd,
  };
  // 切 CM 到待审态：开行号 + 只读 + gutter
  setReviewMode(true);
  // §H5：自动收起到互斥视图（脑图 / 对照 / 预览 / zen）
  reviewEnterViews();
  // 渲染虚拟视图（before + after 的合并序列，带 diff 标记）
  applyReviewVirtualView();
  // 渲染审阅条
  renderReviewBar();
  return true;
}

// §H5 视图互斥：待审期禁用的入口（**置灰不隐藏** —— 隐藏会让用户以为功能没了）+ 进待审时自动收起的视图
const REVIEW_GRAY_IDS = ['btn-mindmap', 'btn-preview', 'status-mmdual', 'status-zen'];
const REVIEW_GRAY_TIP = 'AI 改稿待审中，请先完成或放弃待审改动';
const reviewGrayMemo = {}; // id -> { disabled, title }
function setReviewGrays(on) {
  for (const id of REVIEW_GRAY_IDS) {
    const bx = el(id);
    if (!bx) continue;
    if (on) {
      reviewGrayMemo[id] = { disabled: !!bx.disabled, title: bx.title };
      bx.disabled = true;
      bx.title = REVIEW_GRAY_TIP;
    } else if (reviewGrayMemo[id]) {
      bx.disabled = !!reviewGrayMemo[id].disabled;
      bx.title = reviewGrayMemo[id].title;
      delete reviewGrayMemo[id];
    }
  }
}
// 进待审：自动收起到与审阅互斥的视图（§H5「硬规则：任何改变当前文档内容视图的入口必须先结束待审」）
//   ★ 退出待审**不自动恢复**（§H5：回纯编辑态最可预期，避免「切回来看到脑图，不知道发生了什么」）
function reviewEnterViews() {
  try { if (typeof zenActive === 'function' && zenActive()) exitZen(); } catch (_) {}
  try { if (mindmapOpen) closeMindmap(); } catch (_) {}
  try { if (typeof mindmapDualOn !== 'undefined' && mindmapDualOn) setMindmapDual(false); } catch (_) {}
  try {
    if (settings.previewOn) { settings.previewOn = false; persist({ previewOn: false }); applyPreview(); }
  } catch (_) {}
}

// 切 CM 审阅模式（开/关 行号 + 只读 + gutter + 视图入口置灰）
function setReviewMode(on) {
  if (!cm) return;
  cm.setOption('readOnly', on);
  cm.setOption('lineNumbers', on);
  setReviewGrays(on); // §H5：待审期脑图 / 预览 / 对照 / zen 入口置灰
  if (on) {
    // ★ 块 G 列序硬约定：折叠列 14px | 行号列 | diff 标记列 | 正文
    //   折叠列本批不启用（列 V2），但位置预留 → 新 gutter 必须进新列
    cm.setOption('gutters', ['CodeMirror-linenumbers', 'CodeMirror-diffgutter']);
  } else {
    // 退出：恢复初始 gutters（无 diff 列）
    cm.setOption('gutters', []);
  }
}

// 渲染虚拟视图：把 before+after 的合并序列显示在 CM 里（带 diff 行标记 + hunk 行级裁决按钮）
function applyReviewVirtualView() {
  if (!reviewSession || !cm) return;
  const s = reviewSession;
  const rows = lineDiff(s.before, s.after);
  const hunks = s.hunks;
  // 虚拟视图文本 = same + add 行（del 行不显示在正文里，只在 diff 标记里体现）
  const lines = [];
  for (const r of rows) {
    if (r.t === 'same' || r.t === 'add') lines.push(r.s);
  }
  // 用 cmSilent 抑制 change→input 桥（虚拟视图不是用户编辑，不该标脏）
  clearReviewWidgets(); // ★ 先清上一轮挂的行级 widget（避免重挂叠加）
  cmSilent++;
  try {
    cm.setValue(lines.join('\n'));
    cm.clearGutter('CodeMirror-diffgutter');
    // rows 索引 → 虚拟视图行号（del 行不显示，记 -1）
    const rows2view = [];
    {
      let cl = 0;
      for (let k = 0; k < rows.length; k++) {
        if (rows[k].t === 'same' || rows[k].t === 'add') { rows2view.push(cl); cl++; }
        else rows2view.push(-1);
      }
    }
    // ★ 每个 hunk 的 widget 锚点 = 其**首个可见行**（same/add）的虚拟视图行号。
    //   纯 del hunk 自身无可见行 → 退到其后第一个可见行；再无 → 退到最后一个可见行。
    const viewLineCount = lines.length;
    const anchors = hunks.map((h) => {
      let anchor = -1;
      for (let k = h.startLine; k <= h.endLine && k < rows2view.length; k++) {
        if (rows2view[k] >= 0) { anchor = rows2view[k]; break; }
      }
      if (anchor < 0) {
        for (let k = h.endLine + 1; k < rows2view.length; k++) {
          if (rows2view[k] >= 0) { anchor = rows2view[k]; break; }
        }
      }
      if (anchor < 0) anchor = Math.max(0, viewLineCount - 1);
      return { h, anchor };
    });
    // 行级标记（底纹 + gutter marker）
    let cmLine = 0;
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (r.t === 'same' || r.t === 'add') {
        if (r.t === 'add') {
          cm.addLineClass(cmLine, 'background', 'rv-add-line');
          const marker = document.createElement('span');
          marker.className = 'rv-diff-marker rv-add';
          marker.textContent = '+';
          cm.setGutterMarker(cmLine, 'CodeMirror-diffgutter', marker);
        } else {
          const marker = document.createElement('span');
          marker.className = 'rv-diff-marker';
          marker.textContent = ' ';
          cm.setGutterMarker(cmLine, 'CodeMirror-diffgutter', marker);
        }
        cmLine++;
      }
    }
    // ★ 逐块裁决 UI（§H2）：在**未决** hunk 的锚点行挂「✓ 确认 / ✗ 放弃」行 widget
    //   已决 hunk 不挂（§H2「已决块不再有 diff 底纹/边条/符号」）
    for (const it of anchors) {
      const h = it.h;
      if (s.accepted.has(h.id) || s.rejected.has(h.id)) continue;
      const w = cm.addLineWidget(it.anchor, mkHunkWidget(h), { coverGutter: false, noHScroll: true });
      if (w && typeof w.clear === 'function') reviewWidgets.push(w);
    }
  } finally { cmSilent--; }
}

// hunk 行级裁决小组件（✓ 确认 / ✗ 放弃）
function mkHunkWidget(h) {
  const wrap = document.createElement('span');
  wrap.className = 'rv-hunk-acts';
  const mk = (label, cls, title, accept) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rv-hunk-btn ' + cls;
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation(); // 防冒泡（与 .askai / .pinbtn 同口径）
      reviewDecide(h.id, accept);
    });
    return b;
  };
  const kindCn = h.kind === 'add' ? '新增' : h.kind === 'del' ? '删除' : '修改';
  wrap.appendChild(mk('\u2713 确认', 'rv-yes', '确认此块（' + kindCn + '：+' + h.add.length + ' / \u2212' + h.del.length + '）', true));
  wrap.appendChild(mk('\u2717 放弃', 'rv-no', '放弃此块（' + kindCn + '：+' + h.add.length + ' / \u2212' + h.del.length + '）', false));
  return wrap;
}

// 清理所有行级 widget
function clearReviewWidgets() {
  for (const w of reviewWidgets) { try { w.clear(); } catch (_) {} }
  reviewWidgets = [];
}

// 渲染审阅条
function renderReviewBar() {
  if (!reviewBarEl) return;
  if (!reviewSession) { reviewBarEl.classList.add('hidden'); reviewBarEl.innerHTML = ''; return; }
  const s = reviewSession;
  const decided = s.accepted.size + s.rejected.size;
  const pending = s.hunks.length - decided;
  // §H3 数字口径：n = 待决 hunk 数 / a = 待决 hunk 内 add 行 / d = del 行
  let addLines = 0, delLines = 0;
  for (const h of s.hunks) {
    if (!s.accepted.has(h.id) && !s.rejected.has(h.id)) {
      addLines += h.add.length;
      delLines += h.del.length;
    }
  }
  reviewBarEl.classList.remove('hidden');
  reviewBarEl.innerHTML = '';
  const count = document.createElement('span');
  count.className = 'rv-count';
  count.textContent = '逐条审阅 ' + (decided + (pending > 0 ? 1 : 0)) + '/' + s.hunks.length
    + ' · 待决 ' + pending + ' 处（+' + addLines + ' 行 / −' + delLines + ' 行）';
  count.title = '行号为待审预览的连续行号，非磁盘文档行号';
  const acts = document.createElement('span');
  acts.className = 'rv-acts';
  const mk = (label, cls, fn, tip) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    if (tip) b.title = tip;
    b.disabled = pending === 0 && cls !== 'rv-btn-cancel';
    b.addEventListener('click', fn);
    acts.appendChild(b);
    return b;
  };
  // ★ v3.1 REQ #8：措辞对齐需求原文（「全部通过 / 全部放弃」），语序「放弃在前、通过在右」不动
  //   —— 危险动作仍在左，符合块 H §H3 的既有约定。
  mk('全部放弃', 'rv-btn-abort',
    () => reviewCommitRejectAll(),
    '一处都不写进文档，文档保持原样（不标脏、不产生撤销记录）');
  mk('全部通过', 'rv-btn-pass',
    () => reviewCommitAcceptAll(),
    '把下面所有改动一次性写进文档');
  reviewBarEl.appendChild(count);
  reviewBarEl.appendChild(acts);
}

// 逐块裁决：记入集合，不写盘（§H2）
function reviewDecide(hunkId, accept) {
  if (!reviewSession) return;
  const s = reviewSession;
  const h = s.hunks.find((x) => x.id === hunkId);
  if (!h) return;
  if (accept) { s.accepted.add(hunkId); s.rejected.delete(hunkId); }
  else { s.rejected.add(hunkId); s.accepted.delete(hunkId); }
  // 重建虚拟视图（已决块按终态参与排版）
  applyReviewVirtualView();
  renderReviewBar();
  // 全部决完 → 自动提交
  if (s.accepted.size + s.rejected.size === s.hunks.length) {
    reviewCommit();
  }
}

// 全部通过：二次确认弹层（§H3）
// v3.1 REQ #8：确认文案对齐「一次性写进文档」，且不再提示「逐块确认」——
//   需求原话是「不要一处一处点」，弹层要给的是「这一步之后就完了」的确定感。
function reviewCommitAcceptAll() {
  if (!reviewSession) return;
  const s = reviewSession;
  const total = s.hunks.length;
  const pending = s.hunks.filter((h) => !s.accepted.has(h.id) && !s.rejected.has(h.id));
  // 已全部决完 / 只剩已决块 → 直接提交，不再弹层（避免「确认完还要再确认一次」）
  if (pending.length === 0) { reviewCommit(); return; }
  let a = 0, d = 0;
  for (const h of pending) { a += h.add.length; d += h.del.length; }
  askConfirm(
    '全部通过？',
    '将应用 ' + pending.length + ' 处改动（共 ' + total + ' 处），+ ' + a + ' 行 / − ' + d + ' 行。'
      + '一次写入文档后即退出审阅。',
    '全部通过'
  ).then((ok) => { if (ok) { for (const h of s.hunks) s.accepted.add(h.id); reviewCommit(); } });
}

// 全部放弃：二次确认弹层（§H3）
// ★★ v3.1 REQ #8 核心口径：**真放弃 = 文档一个字节都不变**。
//   实现要点（三条缺一即「假放弃」）：
//     ① 只把虚拟视图换回原文（cm.setValue 走 cmSilent 抑制 change→input 桥）；
//     ② **不 markDirty** —— 待审期文档本来就没被改过，标脏等于谎报「有未保存修改」；
//     ③ **不 dispatch input** —— 否则字数 / 预览 / 脏标记全被牵连重算。
//   验证口径：放弃后 `currentRaw` 与进入前逐字节相同、`dirty === false`、CM 撤销栈里没有新条目。
function reviewCommitRejectAll() {
  if (!reviewSession) return;
  const s = reviewSession;
  const pending = s.hunks.filter((h) => !s.accepted.has(h.id) && !s.rejected.has(h.id));
  if (pending.length === 0) { reviewExit(true); return; }
  let a = 0;
  for (const h of pending) { a += h.add.length; }
  askConfirm(
    '全部放弃？',
    '将丢弃 ' + pending.length + ' 处改动（+ ' + a + ' 行不会被写入）。'
      + '文档保持原样，不会标记为已修改。',
    '全部放弃'
  ).then((ok) => {
    if (!ok) return;
    for (const h of s.hunks) s.rejected.add(h.id);
    const n = s.hunks.length;
    reviewExit(true);
    aiAppendBubble('note', '已全部放弃：' + n + ' 处改动都没有写入，文档保持原样。');
  });
}

// 一次性提交：生成终稿 → aiWriteEditor（§H2）
function reviewCommit() {
  if (!reviewSession) return;
  const s = reviewSession;
  // 终稿 = accepted 的 add 应用 / rejected 保持原文
  // 按 lineDiff 逐行重建：same → 保留；del → 若对应 hunk accepted 则丢弃、rejected 则保留；add → 若 accepted 则写入、rejected 则丢弃
  const rows = lineDiff(s.before, s.after);
  const out = [];
  // 建行号→hunk 映射（用 lineDiff 输出的行序）
  let hunkIdx = 0;
  const hunks = diffHunks(rows);
  let lineNo = 0;
  for (const r of rows) {
    if (r.t === 'same') { out.push(r.s); lineNo++; }
    else {
      // 找当前行所属 hunk
      while (hunkIdx < hunks.length && hunks[hunkIdx].endLine < lineNo) hunkIdx++;
      const h = hunks[hunkIdx];
      const accepted = h && s.accepted.has(h.id);
      if (r.t === 'del') {
        if (!accepted) out.push(r.s); // rejected → 保留原文
        lineNo++;
      } else if (r.t === 'add') {
        if (accepted) out.push(r.s); // accepted → 写入
        lineNo++;
      }
    }
  }
  const finalText = out.join('\n');
  const wasSelected = !!(s.scope && s.scope.selected);
  // ★ 真阳性缺陷修（探针 H 段）：提交前把 CM 恢复到**整篇原文**（docBefore，非选区文本 before），
  //   并把选区还原到进入前的位置 —— aiWriteEditor('replace', true) 依赖「当前文档=整篇原文」。
  cmSilent++;
  try {
    cm.setValue(s.docBefore);
    if (wasSelected) {
      cm.setSelection(cm.posFromIndex(s.selStart), cm.posFromIndex(s.selEnd));
    }
  } catch (_) {} finally { cmSilent--; }
  // 退出待审态（先退，再写——写走 aiWriteEditor 会触发 input → markDirty → 保存链路）
  reviewExit(false);
  // 走既有写入函数（不新开写入口径；门禁锚 dispatchEvent('input') 保留）
  if (s.scope) {
    aiWriteEditor(finalText, 'replace', wasSelected);
  }
}

// 退出待审态
function reviewExit(restoreDoc) {
  if (!reviewSession) return;
  const s = reviewSession;
  // 先清会话引用（即使后续恢复出错也不卡在待审态）
  reviewSession = null;
  // 恢复 CM 纯编辑态
  try { setReviewMode(false); } catch (_) {}
  // 清行级裁决 widget（退出/重挂前必须清，否则残留在编辑器里）
  clearReviewWidgets();
  // 恢复原文（若放弃 / 未提交）—— ★ 恢复**整篇** docBefore（选区场景下 before 只是选区文本）
  if (restoreDoc) {
    cmSilent++;
    try {
      cm.setValue(s.docBefore != null ? s.docBefore : s.before);
      cm.scrollTo(s.prevScroll.left || 0, s.prevScroll.top || 0);
      cm.setCursor(s.prevCursor);
    } catch (_) {} finally { cmSilent--; }
  }
  // 隐藏审阅条
  if (reviewBarEl) reviewBarEl.classList.add('hidden');
}
// ==================================================================
// v2.17：历史会话弹层（复用共享大弹窗；列表 → 查看全文 / 继续此会话 / 删除）
//   数据源 = **主进程** ai:session:*（见上方 v2.17_CHATLOG 区 + 区外 async 薄封装 aiChatLogRemoteList）；
//   本弹层只读列举，写盘/清空都在主进程（渲染层零 fs）。
function aiHistTime(ts) {
  try {
    return new Date(ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch (_) { return ''; }
}
function aiHistPreview(sess) {
  const first = (sess.msgs || []).find((m) => m.role === 'user');
  const one = String(first ? (first.content || '') : '').replace(/\s+/g, ' ').trim();
  return one.length > 90 ? one.slice(0, 90) + '…' : one;
}
function openAiChatHistory() {
  aiChatLogMigrateOnce();   // ④ 幂等：确保「既有 localStorage → 主进程」迁移先于首次列举（已迁则不动作）
  const wrap = document.createElement('div');
  wrap.className = 'ai-hist';
  async function render() {
    wrap.innerHTML = '';
    const list = await aiChatLogRemoteList();   // v2.19 A 批B：真源 = 主进程（async）
    if (!list.length) {
      const e = document.createElement('div');
      e.className = 'ai-hist-empty';
      e.textContent = '还没有历史会话。每次对话都会自动留档（最多 30 个），可在这里回看全文或接着继续。';
      wrap.appendChild(e);
      return;
    }
    const bar = document.createElement('div');
    bar.className = 'ai-hist-bar';
    const clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'link-btn';
    clr.textContent = '清空全部历史';
    clr.addEventListener('click', async () => { await aiChatLogWipe(); toast('已清空历史会话'); render(); });
    bar.appendChild(clr);
    wrap.appendChild(bar);
    list.forEach((sess) => {
      const item = document.createElement('div');
      item.className = 'ai-hist-item';
      const head = document.createElement('div');
      head.className = 'ai-hist-head';
      const tm = document.createElement('span');
      tm.className = 'ai-hist-time';
      tm.textContent = aiHistTime(sess.t1 || sess.t0);
      const dc = document.createElement('span');
      dc.className = 'ai-hist-doc';
      dc.textContent = sess.doc || '（未绑定文档）';
      const ct = document.createElement('span');
      ct.className = 'ai-hist-count';
      ct.textContent = (sess.msgs || []).length + ' 条';
      head.appendChild(tm);
      head.appendChild(dc);
      head.appendChild(ct);
      const pv = document.createElement('div');
      pv.className = 'ai-hist-prev';
      pv.textContent = aiHistPreview(sess) || '（无用户消息）';
      const acts = document.createElement('div');
      acts.className = 'ai-hist-acts';
      const body = document.createElement('div');
      body.className = 'ai-hist-body hidden';
      const mkBtn = (label, title, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'link-btn';
        b.textContent = label;
        b.title = title || '';
        b.addEventListener('click', fn);
        acts.appendChild(b);
      };
      mkBtn('查看全文', '展开这段会话的全部消息', () => {
        const open = !body.classList.contains('hidden');
        if (open) { body.classList.add('hidden'); return; }
        body.innerHTML = '';
        (sess.msgs || []).forEach((m) => {
          const d = document.createElement('div');
          d.className = 'ai-hist-msg ' + (m.role === 'user' ? 'user' : 'assistant');
          d.textContent = (m.role === 'user' ? '你：' : 'AI：') + (m.content || '');
          body.appendChild(d);
        });
        body.classList.remove('hidden');
      });
      mkBtn('继续此会话', '把这段历史载入当前会话，后续提问接着它继续', async () => {
        // v2.19 B8 §5.2：会话**绑定文档**与当前打开文档不一致 → 先确认（避免把 A 的文脉接到 B 上）。
        //   会话 doc 为空（未绑定）或与 currentRel 相同 → 不打扰，直接继续。
        if (sess.doc && currentRel && sess.doc !== currentRel) {
          const okGo = await askConfirm(
            '会话与当前文档不一致',
            '该会话绑定《' + sess.doc + '》，当前打开《' + currentRel + '》，继续吗？',
            '继续'
          );
          if (!okGo) return;
        }
        const msgs = (sess.msgs || []).slice(-AI_HISTORY_MAX_MSGS).map((m) => ({ role: m.role, content: m.content }));
        aiHistory = msgs;
        aiChatSession = { id: sess.id, t0: sess.t0, t1: sess.t1, doc: sess.doc || '', msgs: msgs.map((m) => ({ role: m.role, content: m.content })) };
        aiLogEmpty();
        aiAppendBubble('note', '已载入历史会话（' + msgs.length + ' 条 · ' + aiHistTime(sess.t1 || sess.t0) + '）。后续提问会接着这段继续。');
        closeModal();
        toast('已载入历史会话');
      });
      mkBtn('删除', '仅删除这条历史记录，不影响文档内容', async () => { await aiChatLogDrop(sess.id); render(); toast('已删除该条历史'); });
      item.appendChild(head);
      item.appendChild(pv);
      item.appendChild(acts);
      item.appendChild(body);
      wrap.appendChild(item);
    });
  }
  render();
  openModal({ title: 'AI 历史会话', body: wrap, hideOk: true, cancelText: '关闭', size: 'l' });
}
// ==================================================================
// v2.13 M2.3b：AI 工具调用卡片（UI 规范块 B）+ 工具执行审批弹层（块 C）
//   权威：docs/v2.13/v2.13 UI 规范要点.md §B0–B6 / §C0–C8；配套裁定 docs/v2.13/v2.13 需求梳理与方案.md §8.2 #9/#10、§8.3 K2/K3/K4/K6
//   硬约束：
//     · 五态一律由后端 (phase, ok) 派生（§B2 写死唯一真源），前端不另立枚举
//     · 参数永不截断；截断只作用于「结果」（§B4 / 铁律 7）
//     · 审批弹层 = **独立层**（#approve-mask + .modal.approve）——**绝不复用 openModal/closeModal**
//       （本应用只有一个共享 #modal-box；复用会 modal-body.innerHTML='' 把在开的面板 detach）
//     · 零硬编码色值（全走既有令牌）；零新增 ipcMain.handle / ipcRenderer
//   ------------------------------------------------------------------
//   ★ 纯逻辑区（无任何 DOM / 模块全局依赖）—— 门禁 _check_v213_toolui.js 按标记文本抽取后
//     以 new Function 单测，故此处**不得引用外部变量**，也不得增删标记行。
/* v2.13_M2.3b_PURE_BEGIN */
// —— 五态派生（§B2：唯一真源，写死）——
function aiToolState(phase, ok) {
  if (phase === 'call') return 'call';
  if (phase === 'await') return 'await';
  if (phase === 'result') return (ok === true) ? 'ok' : 'fail';
  if (phase === 'denied') return 'denied';   // 归「失败」显示族，但文案 / 图标区分（§B2 子行）
  if (phase === 'aborted') return 'aborted';
  return 'fail';
}
// 显示态三通道之「文 + 形」（色由 CSS [data-state] 承担，第二 / 三通道为左条与图标）
const AI_TOOL_STATE_META = {
  call:    { label: '调用中…',    icon: '⟳' },
  await:   { label: '等待审批',   icon: '⏸' },
  ok:      { label: '已完成',     icon: '✓' },
  fail:    { label: '失败',       icon: '✕' },
  denied:  { label: '已被你拒绝', icon: '🚫' },
  aborted: { label: '已中断',     icon: '⊘' },
};
// 失败 / 等待审批 / 被拒绝 → 强制展开（§B3「默认展开（失败 / 等待审批态强制展开）」）
function aiToolForcedExpand(state) {
  return state === 'fail' || state === 'denied' || state === 'await';
}
// —— wire 解析（命名规则同 tools/registry.js §4.2：mcp__<server>__<tool> / <ns>__<tool>）——
function aiToolWireParts(wire) {
  const w = String(wire == null ? '' : wire);
  if (w.indexOf('mcp__') === 0) {
    const p = w.split('__');
    const server = p[1] || '';
    const tool = p.slice(2).join('__') || w;
    return { name: tool, source: 'mcp', server: server, sourceText: 'MCP · ' + (server || '未知 server') };
  }
  const i = w.indexOf('__');
  const t = (i >= 0) ? w.slice(i + 2) : w;
  return { name: t, source: 'builtin', server: '', sourceText: t ? ('本地 · ' + t) : '' };
}
// —— 结果截断（§B4；裁定 §8.2 #9：默认 6 行）——
const AI_TOOL_RESULT_LINES = 6;
const AI_TOOL_RESULT_MAXCHARS = 600;
const AI_TOOL_HUGE_LINES = 1000;
const AI_TOOL_HUGE_CHARS = 65536;
const AI_TOOL_HUGE_SHOW = 200;
function aiToolLineCount(text) { return String(text == null ? '' : text).split('\n').length; }
function aiToolNeedsTruncate(text) {
  const s = String(text == null ? '' : text);
  return aiToolLineCount(s) > AI_TOOL_RESULT_LINES || s.length > AI_TOOL_RESULT_MAXCHARS;
}
function aiToolIsHuge(text) {
  const s = String(text == null ? '' : text);
  return aiToolLineCount(s) > AI_TOOL_HUGE_LINES || s.length > AI_TOOL_HUGE_CHARS;
}
function aiToolTruncatedText(text) {
  const s = String(text == null ? '' : text);
  const n = aiToolIsHuge(s) ? AI_TOOL_HUGE_SHOW : AI_TOOL_RESULT_LINES;
  return s.split('\n').slice(0, n).join('\n');
}
// —— 值格式化（mono 展示；对象 / 数组缩进）——
function aiToolFmtValue(v) {
  if (v === null) return 'null';
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try { return JSON.stringify(v, null, 2); } catch (_) { return String(v); }
}
// —— 敏感键 / 高危键（与后端 §7.7 SENSITIVE_KEY_RE 同族；高危键见 §C5）——
const AI_TOOL_SENSITIVE_KEY_RE = /(token|secret|password|passwd|authorization|cookie|credential|apikey)|(^|[-_])key($|[-_])/i;
function aiToolIsSensitiveKey(k) { return AI_TOOL_SENSITIVE_KEY_RE.test(String(k)); }
const AI_TOOL_HOT_KEY_RE = /(^|[-_])(path|paths|file|files|cmd|command|url|endpoint|target|dest|dir)($|[-_])/i;
function aiToolIsHotKey(k) { return AI_TOOL_HOT_KEY_RE.test(String(k)); }
function aiToolMaskValue(v) {
  const s = String(v == null ? '' : v);
  return (s.length <= 4) ? '••••' : ('••••' + s.slice(-4));
}
// —— 影响摘要（§C3：N 必须真实；取不到 → null → 展示「未知数量」，不编 0 / 1）——
function aiToolImpactFiles(args) {
  if (!args || typeof args !== 'object') return null;
  if (Array.isArray(args.paths)) return args.paths.length;
  if (Array.isArray(args.files)) return args.files.length;
  if (typeof args.path === 'string' && args.path) return 1;
  if (typeof args.file === 'string' && args.file) return 1;
  return null;
}
function aiToolImpactText(args) {
  const n = aiToolImpactFiles(args);
  return (n === null) ? '未知数量' : String(n);
}
function aiToolDomainOf(args) {
  if (!args || typeof args !== 'object') return '';
  const raw = args.url || args.endpoint || args.host || '';
  if (typeof raw !== 'string' || !raw) return '';
  try { return new URL(raw).host || raw; } catch (_) { return raw; }
}
// —— 风险级 → UI 展示（§C3：后端 4 级 read/write/network/danger；未知 / 缺级兜底 danger 最严）——
const AI_TOOL_RISK_LEVELS = ['read', 'write', 'network', 'danger'];
function aiToolRiskLevel(sideEffect) {
  return (AI_TOOL_RISK_LEVELS.indexOf(sideEffect) >= 0) ? sideEffect : 'danger';
}
// —— v3.0 批 9c：按**工具 id** 的 danger 徽标覆盖表（只登记确证「文案说错档」的工具，不预置其他条目）——
// 为什么需要：danger 档的**通用**徽标（见下面 aiToolRiskMeta 的兜底）说的是「可能删除文件或执行系统命令」，
//   而 glean.storyboard_generate 只编译文本：不删文件、不执行命令、也不调平台（调用链本版未实现）。
//   让用户看到「可能删除文件」有两处坏处：① 用户被吓住不敢用；② 以后真出现删文件工具时，这句话已经贬值。
// 纪律三条：
//   ① **通用兜底一个字节都不许动** —— _check_v213_toolui.js D8 与 _probe_v213_toolui.js 逐字钉着它；
//   ② 取文案时**先查本表、再走通用兜底**（未命中必须原样返回通用文案，不许「差不多」）；
//   ③ 本表只登记下面这一条，**不许顺手替别的工具编文案**（别的工具先把 summary 说清再说）。
const TOOL_RISK_BADGE_OVERRIDE = {
  'glean.storyboard_generate': '计费操作 · 会联网，可能产生费用',
};
/** 覆盖表查询：命中返回该工具自己的徽标文案，未命中返回 ''（= 走通用兜底，绝不返回一个猜的文案） */
function aiToolBadgeOverride(toolId) {
  const k = String(toolId == null ? '' : toolId).trim();
  if (!k) return '';
  return Object.prototype.hasOwnProperty.call(TOOL_RISK_BADGE_OVERRIDE, k)
    ? TOOL_RISK_BADGE_OVERRIDE[k] : '';
}
/**
 * 风险级 → UI 展示（§C3：后端 4 级 read/write/network/danger；未知 / 缺级兜底 danger 最严）。
 * @param {string} sideEffect 档位
 * @param {object} args       参数（影响数 / 外发域名从这里取）
 * @param {string} [toolId]   工具 id（如 'glean.storyboard_generate'）——**只用于查覆盖表**；
 *   缺省或未命中 → 通用文案，与 v2.13 逐字一致（既有两参调用点行为零变化）。
 */
function aiToolRiskMeta(sideEffect, args, toolId) {
  const lv = aiToolRiskLevel(sideEffect);
  const nTxt = aiToolImpactText(args);
  if (lv === 'read') {
    return { level: 'read', tone: 'read', icon: '👁', badge: '只读操作 · 不会修改任何文件', impact: '' };
  }
  if (lv === 'write') {
    // v2.18 M7：write 档首次出现「不碰文件」的工具（cloud.enable_entry 只写本地设置）。
    //   旧实现一律套「将修改 未知数量 个文件」→ 对这类工具是**谎报**
    //   （与 v2.17 network 档同一族的谎报，同法处理：取不到文件影响数时
    //    不再假称改文件，而是如实说「会写入本地数据」）。
    const n = aiToolImpactFiles(args);
    if (n === null || n <= 0) {
      return {
        level: 'write', tone: 'warn', icon: '⚠',
        badge: '写入操作 · 会写入本地数据（范围见下方参数）',
        impact: '会写入本地数据（范围见下方参数）',
      };
    }
    return { level: 'write', tone: 'warn', icon: '⚠', badge: '写入操作 · 将修改 ' + nTxt + ' 个文件', impact: '将修改 ' + nTxt + ' 个文件' };
  }
  if (lv === 'network') {
    // v2.17：network 档此前一律按「写入 + 联网」措辞 → 对**纯联网**工具（net.hot_news /
    //   net.fetch_url，不碰任何文件）会谎报「写入操作 · 将修改 未知数量 个文件」。
    //   改为：只有参数里真有文件影响数时才提文件；纯联网明说「不修改本地文件」。
    const dom = aiToolDomainOf(args);
    const n = aiToolImpactFiles(args);
    const writes = (n !== null && n > 0);
    const head = writes ? ('写入操作 · 将修改 ' + nTxt + ' 个文件 · 会联网') : '联网读取 · 会发出网络请求，不修改本地文件';
    return {
      level: 'network', tone: 'warn', icon: '⚠🌐',
      badge: head + (dom ? ('（外发至 ' + dom + '）') : ''),
      impact: (writes ? ('将修改 ' + nTxt + ' 个文件 · ') : '') + '外发至 ' + (dom || '未知域名'),
    };
  }
  const override = aiToolBadgeOverride(toolId);
  return {
    level: 'danger', tone: 'danger', icon: '⛔',
    badge: override || '危险操作 · 可能删除文件或执行系统命令',
    impact: '高危：命令 / 目标路径 / 外发域名见下方参数',
  };
}
// —— 审批超时（§C4 / K6：120s，与后端 APPROVAL_TIMEOUT_MS 同值）——
const AI_APPROVAL_TIMEOUT_MS = 120000;
function aiToolCountdownText(sec) { return '将在 ' + sec + 's 后自动拒绝 ⏱'; }
// —— 审批 decision 四值闭集（§C2 / K4；danger 级只给 deny / once）——
const AI_TOOL_DECISIONS = ['once', 'session', 'always', 'deny'];
function aiToolDecisionsFor(level) {
  return (aiToolRiskLevel(level) === 'danger') ? ['deny', 'once'] : ['deny', 'session', 'always', 'once'];
}
// —— v2.14 M1：库内相对路径互转（以「文档所在目录」为基准，Markdown 相对图语义）——
//   入参 docRel = 当前文档库内相对路径（如 'notes/a.md'）；targetLibRel = 目标文件库内相对路径
//   （如 'assets/x.png'）。返回「从文档目录到目标」的相对路径（以 / 分段求公共前缀，其余用 .. 回退）。
//   纯函数：零外部依赖，供门禁用 new Function 抽取做真值单测。
function relFromDoc(docRel, targetLibRel) {
  const seg = (p) => String(p == null ? '' : p).replace(/\\/g, '/').split('/').filter((x) => x && x !== '.');
  const docSegs = seg(docRel);
  docSegs.pop(); // 去掉文件名，剩「文档目录」段
  const tSegs = seg(targetLibRel);
  let i = 0;
  while (i < docSegs.length && i < tSegs.length && docSegs[i] === tSegs[i]) i++;
  const up = new Array(docSegs.length - i).fill('..');
  const out = up.concat(tSegs.slice(i));
  return out.length ? out.join('/') : '.';
}
/* v2.13_M2.3b_PURE_END */
// ==========================================================================
// v2.18 M5（V18-03 / V18-04）：纯逻辑区（耗时格式化 / 元数据索引 / 档位归一）
//   ★ 与 v2.13 纯逻辑区同款纪律：**不得引用外部变量**（门禁以 new Function 抽取后单跑），
//     也不得增删标记行。DOM / 缓存状态一律放标记区之外。
/* v2.18_M5_PURE_BEGIN */
// 耗时格式化：< 1s → NNNms；≥ 1s → N.Ns（一位小数）。非法值（null / 空串 / 负 / NaN）→ 占位 —
//   ★ 必须先判 null / ''：Number(null) === 0，否则「未结算」会被当成「0ms」显示出去
function aiToolFmtMs(ms) {
  if (ms == null || ms === '') return '—';
  const n = Number(ms);
  if (!isFinite(n) || n < 0) return '—';
  if (n < 1000) return Math.round(n) + 'ms';
  return (Math.round(n / 100) / 10) + 's';
}
// 元数据索引：按 wire 与按 id 双向下标（catalog 一次性下发后建一次）
//   ★ list 只收**合法条目**（null / 非对象剔除）——渲染侧直接迭代，不必各自防御
function aiToolMetaIndex(list) {
  const byWire = {}, byId = {}, clean = [];
  const arr = Array.isArray(list) ? list : [];
  for (const t of arr) {
    if (!t || typeof t !== 'object') continue;
    clean.push(t);
    if (typeof t.wire === 'string' && t.wire) byWire[t.wire] = t;
    if (typeof t.id === 'string' && t.id) byId[t.id] = t;
  }
  return { byWire: byWire, byId: byId, list: clean };
}
// 展示名：元数据 displayName → title → 裸名（取不到不报错，fail-soft）
function aiToolDisplayName(meta, fallbackName) {
  if (meta && typeof meta.displayName === 'string' && meta.displayName) return meta.displayName;
  if (meta && typeof meta.title === 'string' && meta.title) return meta.title;
  return String(fallbackName == null ? '' : fallbackName);
}
// 档位补齐：事件载荷（await 的 policy.sideEffect）优先 → 元数据表兜底 → 都取不到返回 ''
//   ★ 绝不猜 'read'：read 工具有「免审批 / 会话内已授权」两路不发 await，缺失是常态而非零风险
function aiToolSideEffectOf(policySe, meta) {
  if (typeof policySe === 'string' && policySe) return policySe;
  if (meta && typeof meta.sideEffect === 'string' && meta.sideEffect) return meta.sideEffect;
  return '';
}
// 档位中文短标签（未知档 → 空，不硬凑）
function aiToolSideEffectLabel(se) {
  if (se === 'read') return '只读';
  if (se === 'write') return '写入';
  if (se === 'network') return '联网';
  if (se === 'danger') return '危险';
  return '';
}
/* v2.18_M5_PURE_END */
//   ------------------------------------------------------------------
//   运行时状态（模块级单变量；不跨请求泄漏）
let aiToolGroups = null;     // turn -> { wrap, head, label, toggle, body, count }
let aiToolCards = null;      // id   -> card 对象（唯一真源）
let aiToolAnchor = null;     // 本次助手气泡（工具组插入锚点；§B1「插在对应 AI 回复的位置」）
let approveMaskEl = null;    // 审批层（懒建并**模块级缓存**——同 resPanelEl 教训：detach 后 getElementById 会 null）
let approveState = null;     // 当前审批态；null = 无在途审批
let approveInertedEls = null; // 背景 inert 记录（§C6）

function aiToolResetRound() {
  aiToolGroups = new Map();
  aiToolCards = new Map();
}
function aiToolEndRound() {
  aiToolHandler = null;
  aiToolAnchor = null;
  if (approveState) approveClose();
}
function aiToolScroll() { if (aiLogEl) aiLogEl.scrollTop = aiLogEl.scrollHeight; }

// ==========================================================================
// v2.18 M5（V18-04）：工具元数据（displayName / summary / examples / sideEffect / version / origin）
//   单一真源 = 主进程 tools/registry.js 的 catalog()，经 ai:tools:catalog 一次性下发；
//   审批弹层 / AI 工具卡 / 「工具元数据卡」弹窗**三处共用本表**（总表 §5 判据②「与审批弹层同源」）。
/* v2.18_M5_META_BEGIN */
let aiToolMeta = aiToolMetaIndex([]);   // 元数据索引（快照；不挂钩技能库刷新，避免与弹层单例族交互）
let aiToolMetaLoaded = false;
async function aiToolMetaEnsure() {
  if (aiToolMetaLoaded) return aiToolMeta;
  aiToolMetaLoaded = true;   // 先置位：失败也不反复重试（否则每张卡都打一次 IPC）
  try {
    const r = (window.api && typeof window.api.aiToolsCatalog === 'function')
      ? await window.api.aiToolsCatalog() : null;
    if (r && r.ok && Array.isArray(r.tools)) aiToolMeta = aiToolMetaIndex(r.tools);
  } catch (_) { /* 取不到元数据 → 各处回退裸 wire 名，不阻断主流程 */ }
  return aiToolMeta;
}
// 反查：先 wire（事件里给的就是 wire）→ 再 id → 最后按「本地 · <名>」补 glean./net. 前缀
function aiToolMetaLookup(wireOrId, parts) {
  const w = String(wireOrId == null ? '' : wireOrId);
  if (w && aiToolMeta.byWire[w]) return aiToolMeta.byWire[w];
  if (w && aiToolMeta.byId[w]) return aiToolMeta.byId[w];
  if (parts && parts.source === 'builtin' && parts.name) {
    const m = aiToolMeta.byId['glean.' + parts.name] || aiToolMeta.byId['net.' + parts.name];
    if (m) return m;
  }
  return null;
}
function mkToolMetaKV(label, val) {
  const row = document.createElement('span');
  row.className = 'tool-meta-kv';
  const k = document.createElement('span');
  k.className = 'tool-meta-k';
  k.textContent = label;
  const v = document.createElement('span');
  v.className = 'tool-meta-v';
  v.textContent = String(val == null ? '' : val);
  row.appendChild(k);
  row.appendChild(v);
  return row;
}
// 「工具元数据卡」弹窗：逐工具一张卡（名称 / 用途 / 示例问法 / 档位 / 来源 / 版本）
//   ★ 复用共享大弹窗 openModal（零新增弹层机制，与「AI 历史会话」同款范式）
function openAiToolCards() {
  const wrap = document.createElement('div');
  wrap.className = 'tool-meta-wrap';
  function paint(idx) {
    wrap.innerHTML = '';
    if (!idx || !idx.list.length) {
      const e = document.createElement('div');
      e.className = 'tool-meta-empty';
      e.textContent = '未取到工具元数据（AI 工具注册表尚未就绪，或本次未能加载）。';
      wrap.appendChild(e);
      return;
    }
    for (const t of idx.list) {
      const card = document.createElement('div');
      card.className = 'tool-meta-card';
      const head = document.createElement('div');
      head.className = 'tool-meta-head';
      const nm = document.createElement('span');
      nm.className = 'tool-meta-name';
      nm.textContent = aiToolDisplayName(t, t.wire);
      const seLabel = aiToolSideEffectLabel(t.sideEffect);
      const se = document.createElement('span');
      se.className = 'tool-meta-se';
      se.dataset.se = t.sideEffect || '';
      se.textContent = seLabel || '档位未知';
      head.appendChild(nm);
      head.appendChild(se);
      card.appendChild(head);
      const sum = document.createElement('div');
      sum.className = 'tool-meta-summary';
      sum.textContent = t.summary || '（未提供用途说明）';
      card.appendChild(sum);
      if (Array.isArray(t.examples) && t.examples.length) {
        const ex = document.createElement('div');
        ex.className = 'tool-meta-examples';
        const lb = document.createElement('span');
        lb.className = 'tool-meta-k';
        lb.textContent = '示例问法';
        ex.appendChild(lb);
        for (const s of t.examples) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'tool-meta-eg';
          b.textContent = s;
          b.title = '填入 AI 输入框：' + s;
          b.addEventListener('click', () => {
            closeModal();
            openAiPane();
            if (aiInputEl) { aiInputEl.value = s; aiInputEl.focus(); updateImgSyntaxHint(); }
          });
          ex.appendChild(b);
        }
        card.appendChild(ex);
      }
      const foot = document.createElement('div');
      foot.className = 'tool-meta-foot';
      foot.appendChild(mkToolMetaKV('来源', t.origin || t.source || '未知'));
      foot.appendChild(mkToolMetaKV('版本', t.version || '—'));
      foot.appendChild(mkToolMetaKV('标识', t.id || t.wire || '—'));
      card.appendChild(foot);
      wrap.appendChild(card);
    }
  }
  paint(aiToolMeta);   // 先出缓存（二次打开瞬时可见），再异步补全
  openModal({ title: '工具元数据 · AI 可调用的工具', body: wrap, hideOk: true, cancelText: '关闭', wide: true });
  aiToolMetaEnsure().then(paint);
}
/* v2.18_M5_META_END */

// ==========================================================================
// v2.18 M5（V18-09）：AI 专属工具栏「做壳」—— 展开态右缘活动栏的入口清单（**单一常量**）。
//   ★ 每条 run 一律**复用既有函数**；本批**不迁移** #ai-agent-row 顶排按钮（迁移随二期），
//     两处入口先并存 —— 待二期删顶排后，本表即成为 AI 功能的唯一入口面。
/* v2.18_M5_ACTS_BEGIN */
const AI_ACT_ITEMS = [
  { id: 'qa', icon: '\uD83D\uDCAC', label: '文档问答', run: () => { setAiPaneState('expanded'); if (aiInputEl) aiInputEl.focus(); } },
  { id: 'quick', icon: '\u26A1', label: '快捷指令', run: () => { const b = aiQuickBtn(); if (b) b.focus(); toast('可直接点：续写 / 改写 / 总结 / 翻译'); } },
  { id: 'lib', icon: '\uD83D\uDCDA', label: '技能库', run: () => openAiLibManager() },
  { id: 'refs', icon: '\uD83D\uDCCE', label: '引用文件', run: () => openAiRefPicker() },
  { id: 'newdoc', icon: '\uD83D\uDCC4', label: '新建文档', run: () => runAiNewDoc() },
  { id: 'deldoc', icon: '\uD83D\uDDD1', label: '删除文档', run: () => runAiDeleteDoc() },
  { id: 'tools', icon: '\uD83D\uDD27', label: '工具元数据', run: () => openAiToolCards() },
  { id: 'cloud', icon: '\u2601', label: '云端目录', run: () => openCloudCatalog() },
];
function aiQuickBtn() {
  const q = document.getElementById('ai-quick');
  return q ? q.querySelector('button[data-act]') : null;
}
function renderAiActs() {
  const box = document.getElementById('ai-acts');
  if (!box) return;
  box.innerHTML = '';
  for (const it of AI_ACT_ITEMS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ai-act';
    b.dataset.act = it.id;
    // v2.18 M11（V18-09 二期）：每条挂稳定 id `ai-act-<id>`（供 syncAiDocActions / 探针 getElementById 直取；
    //   VM document stub 未实现 querySelector）。
    b.id = 'ai-act-' + it.id;
    b.textContent = it.icon;
    b.title = it.label;
    b.setAttribute('aria-label', it.label);
    b.addEventListener('click', (e) => { e.stopPropagation(); try { it.run(); } catch (_) {} });
    // v2.18 M11（V18-09 二期）：删除文档条目沿用「无当前文档 → 禁用」语义（原顶排 #ai-del-doc 的 disabled 态）。
    if (it.id === 'deldoc' && !currentRel) b.disabled = true;
    box.appendChild(b);
  }
}
/* v2.18_M5_ACTS_END */

// ==========================================================================
// v2.18 M6（V18-05）：专家 / 技能 / 连接器「云端目录」（阶段一：只读目录）。
//   与 M5 的工具元数据卡同款范式：共享大弹窗 openModal + 卡片 + KV 行，零新增弹层机制。
//   ★ 阶段一**只读展示**：本地没有「启用 / 信任」动作 → 渲染层零授权写入（R3）。
//   ★ 唯一的联网动作是「同步」：cloud:sync → 主进程注册表工具 cloud.sync_catalog
//     → 既有审批闸门（network 档不免审，每次默认弹审批卡）。
/* v2.18_M6_CLOUD_BEGIN */
const CLOUD_KINDS = [
  { id: 'expert', label: '专家', icon: '\uD83E\uDDD1', empty: '还没有云端专家。点上方「同步」拉取，或直接用内置基线。' },
  { id: 'skill', label: '技能', icon: '\uD83E\uDDF0', empty: '还没有云端技能。点上方「同步」拉取，或直接用内置基线。' },
  { id: 'connector', label: '连接器', icon: '\uD83D\uDD0C', empty: '还没有云端连接器。点上方「同步」拉取，或直接用内置基线。' },
];
// ★★ 来源词表要覆盖**两套词汇**（M8 真机探针抓到的 M6 遗留缺陷）：
//   · **catalog 级**（`cloud:catalog` 的 `source` 字段）：`builtin` / `cache`
//   · **条目级**（`resolveKind` 给每个条目打的 `source`）：`builtin` / `cloud` / `lib`
//   M6 只写了 `cloud`，于是**有云端缓存时**顶部来源行走 `CLOUD_SOURCE_LABEL['cache']`
//   → undefined → 兜底成「内置基线」→ **谎报来源**（用户看到「内置基线」其实用的是云端缓存）。
//   两套词汇在这里合流成一张表，缺 key 就是谎报，故门禁 F4b-9 把四个键一起钉住。
const CLOUD_SOURCE_LABEL = { builtin: '内置基线', cache: '云端缓存', cloud: '云端缓存', lib: '库内定义' };

let cloudCatalogCache = null;   // 最近一次 cloud:catalog 结果（弹窗内重绘不再打 IPC）
let cloudSyncing = false;

function cloudFmtTime(ms) {
  const n = Number(ms);
  if (ms == null || ms === '' || !isFinite(n) || n <= 0) return '尚未同步';
  try { return new Date(n).toLocaleString('zh-CN', { hour12: false }); } catch (_) { return '尚未同步'; }
}

function cloudEntryRow(e, kind, onTrust) {
  const k = kind || e.kind || '';
  const trusted = cloudTrusted(k, e.id);
  const card = document.createElement('div');
  card.className = 'cloud-card' + (e.invalid ? ' invalid' : '') + (trusted ? ' on' : '');
  card.dataset.id = e.id || '';
  const head = document.createElement('div');
  head.className = 'cloud-head';
  const nm = document.createElement('span');
  nm.className = 'cloud-name';
  nm.textContent = e.displayName || e.id;
  head.appendChild(nm);
  if (e.sideEffect) {
    const se = document.createElement('span');
    se.className = 'tool-meta-se';
    se.dataset.se = e.sideEffect;
    se.textContent = aiToolSideEffectLabel(e.sideEffect) || '档位未知';
    head.appendChild(se);
  }
  if (e.transport) {
    const tp = document.createElement('span');
    tp.className = 'cloud-tag';
    tp.textContent = e.transport;
    head.appendChild(tp);
  }
  card.appendChild(head);
  if (e.summary) {
    const s = document.createElement('div');
    s.className = 'cloud-summary';
    s.textContent = e.summary;
    card.appendChild(s);
  }
  const foot = document.createElement('div');
  foot.className = 'tool-meta-foot';
  foot.appendChild(mkToolMetaKV('来源', CLOUD_SOURCE_LABEL[e.source] || '未知'));
  foot.appendChild(mkToolMetaKV('版本', e.version || '\u2014'));
  foot.appendChild(mkToolMetaKV('标识', e.id || '\u2014'));
  if (e.handlerRef) foot.appendChild(mkToolMetaKV('实现', e.handlerRef));
  if (e.minAppVersion) foot.appendChild(mkToolMetaKV('要求版本', e.minAppVersion));
  card.appendChild(foot);
  // v2.18 M7（V18-06）：启用 / 停用（本地信任层）。
  //   ★ 启用 = 走注册表工具 cloud.enable_entry → **必弹审批卡**（提权）；
  //   ★ 停用 = 降权，**免审**（拍板 D1：安全边界在「引入」而非「移除」）。
  //     二者的不对称是有意的，不是漏做。
  if (k && e.id && !e.invalid) {
    const tr = document.createElement('div');
    tr.className = 'cloud-trust';
    const btn = document.createElement('button');
    btn.type = 'button';
    // 就地刷新（不整段重绘）：避免列表闪烁，也避免重绑事件
    const sync = () => {
      const nowOn = cloudTrusted(k, e.id);
      if (nowOn) card.classList.add('on'); else card.classList.remove('on');
      btn.className = 'cloud-toggle' + (nowOn ? ' on' : '');
      btn.textContent = nowOn ? '停用' : '启用';
      btn.title = nowOn
        ? '取消本地启用（界面上不再需要审批卡）'
        : '标记为本地已启用 —— 需要在审批卡上点「允许」';
      if (typeof onTrust === 'function') onTrust();
    };
    btn.addEventListener('click', () => {
      if (cloudTrusted(k, e.id)) cloudDisableEntry(k, e.id, btn, sync);
      else cloudEnableEntry(k, e.id, btn, sync);
    });
    sync();
    tr.appendChild(btn);
    card.appendChild(tr);
  }
  if (e.invalid) {
    const w = document.createElement('div');
    w.className = 'cloud-invalid';
    w.textContent = '不可用：' + e.invalid;
    card.appendChild(w);
  }
  return card;
}

// 「云端目录」弹窗：顶部工具条（同步 / 上次同步 / 来源）+ 三分区（专家 / 技能 / 连接器）
function openCloudCatalog() {
  const wrap = document.createElement('div');
  wrap.className = 'cloud-wrap';
  const bar = document.createElement('div');
  bar.className = 'cloud-bar';
  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'cloud-sync';
  syncBtn.textContent = '同步';
  syncBtn.title = '从云端拉取目录（会联网，需要你在审批卡上点「允许」）';
  const status = document.createElement('span');
  status.className = 'cloud-status';
  const srcEl = document.createElement('span');
  srcEl.className = 'cloud-src';
  // v2.18 M7（拍板 D3）：已启用计数 + 「忘掉全部信任」撤销入口。
  //   落在云端目录弹窗顶部（比塞进设置页更贴近语境）；撤销是**降权**，免审批卡。
  const trustEl = document.createElement('span');
  trustEl.className = 'cloud-trust-count';
  const forgetBtn = document.createElement('button');
  forgetBtn.type = 'button';
  forgetBtn.className = 'cloud-forget';
  forgetBtn.textContent = '忘掉全部信任';
  forgetBtn.title = '撤销全部「已启用」记录（降权，不弹审批卡）';
  /* M8_RESET_BEGIN */
  // v2.18 M8：回退内置基线（UI 入口；删除动作复用 M6 的唯一删除点 reset()）
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'cloud-reset';
  resetBtn.textContent = '回退内置基线';
  resetBtn.title = '清空本地云端缓存，回到随包的内置基线（不可撤销）';
  /* M8_RESET_END */
  bar.appendChild(syncBtn);
  bar.appendChild(status);
  bar.appendChild(srcEl);
  bar.appendChild(trustEl);
  bar.appendChild(forgetBtn);
  bar.appendChild(resetBtn);
  wrap.appendChild(bar);
  // M8：内联确认条容器（回退前二次确认；不占用弹层，避免与外层 modal 打架）
  const resetBox = document.createElement('div');
  resetBox.className = 'cloud-reset-box';
  wrap.appendChild(resetBox);

  function paintTrust() {
    const n = cloudTrustCount();
    trustEl.textContent = '已启用 ' + n + ' 项';
    if (n > 0) forgetBtn.classList.remove('hidden'); else forgetBtn.classList.add('hidden');
  }

  /* M8_RESET_UI_BEGIN */
  /* v2.18 M8：回退内置基线（L8：不新增第二条删除路径，只补 UI 入口） */
  /**
   * 回退按钮只在「确实有云端缓存」时出现 —— 已经是内置基线就没有可回退的东西，
   * 显示一个点了没事发生的按钮比不显示更糟。
   */
  function paintReset() {
    const r = cloudCatalogCache;
    const hasCache = !!(r && r.ok && Number(r.syncedAt) > 0);
    resetBtn.classList.toggle('hidden', !hasCache);
  }

  /** 真正执行回退：只调 cloud:reset（主进程 → M6 的 reset() 唯一删除点），渲染层不碰任何删除逻辑。 */
  function doCloudReset() {
    resetBtn.disabled = true;
    status.textContent = '正在回退…';
    const p = (window.api && typeof window.api.cloudReset === 'function')
      ? window.api.cloudReset() : Promise.resolve(null);
    Promise.resolve(p).then((r) => {
      resetBtn.disabled = false;
      if (!r || r.ok !== true) {
        status.textContent = '回退失败：' + ((r && r.error) || '未知原因');
        return;
      }
      toast('已回退内置基线（清理 ' + (Number(r.removed) || 0) + ' 个缓存文件）');
      return load();
    }).catch((err) => {
      resetBtn.disabled = false;
      status.textContent = '回退失败：' + ((err && err.message) || err);
    });
  }

  /**
   * 二次确认（拍板 D4）：回退不可逆 —— 删的是本地云端缓存，清掉只能重新同步。
   * ★ 复用本仓既有的「面板内联确认条」范式（`.ai-inline-confirm` + `.link-btn`，
   *   默认焦点落「取消」，承 v2.13 deny-by-default）。
   * ★ 这里**不用** openModal：本弹窗本身就是一个 modal，再叠一层会把外层弹窗顶掉
   *   （`modalResolve` 是单例）→ 用户视角就是「确认框一出来，云端目录没了」。
   */
  function askCloudReset() {
    const cbar = document.createElement('div');
    cbar.className = 'ai-inline-confirm';
    cbar.id = 'cloud-reset-confirm';
    const t = document.createElement('span');
    t.className = 'confirm-text';
    t.textContent = '回退会清空本地云端缓存、恢复到随包的内置基线，且不可撤销。确定回退？';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'link-btn danger';
    okBtn.textContent = '确认回退';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'link-btn';
    cancel.textContent = '取消';
    okBtn.addEventListener('click', () => { cbar.remove(); doCloudReset(); });
    cancel.addEventListener('click', () => { cbar.remove(); });
    cbar.appendChild(t);
    cbar.appendChild(okBtn);
    cbar.appendChild(cancel);
    resetBox.appendChild(cbar);
    setTimeout(() => { try { cancel.focus(); } catch (_) { /* 元素可能已卸载；焦点失败不阻断确认条逻辑 */ } }, 0);
  }

  resetBtn.addEventListener('click', () => {
    if (resetBox.querySelector('.ai-inline-confirm')) return;   // 防重复叠加
    askCloudReset();
  });
  /* M8_RESET_UI_END */

  const listBox = document.createElement('div');
  listBox.className = 'cloud-list';
  wrap.appendChild(listBox);

  function paint() {
    const r = cloudCatalogCache;
    const byKind = (r && r.ok && r.byKind) ? r.byKind : {};
    listBox.innerHTML = '';
    for (const k of CLOUD_KINDS) {
      const sec = document.createElement('section');
      sec.className = 'cloud-sec';
      sec.dataset.kind = k.id;
      const h = document.createElement('div');
      h.className = 'cloud-sec-head';
      const list = Array.isArray(byKind[k.id]) ? byKind[k.id] : [];
      h.textContent = k.icon + ' ' + k.label + '（' + list.length + '）';
      sec.appendChild(h);
      if (!list.length) {
        const e = document.createElement('div');
        e.className = 'cloud-empty';
        e.textContent = k.empty;
        sec.appendChild(e);
      } else {
        for (const it of list) sec.appendChild(cloudEntryRow(it, k.id, paintTrust));
      }
      listBox.appendChild(sec);
    }
    if (r && !r.ok && r.error) status.textContent = '读取失败：' + r.error;
    // v2.18 M8：状态行追加签名状态（「已签名 · ed25519」/「未签名」）—— 口径见 cloudSigLabel()
    else status.textContent = '上次同步：' + cloudFmtTime(r && r.syncedAt) + cloudSigLabel(r);
    srcEl.textContent = '来源：' + (CLOUD_SOURCE_LABEL[r && r.source] || '内置基线') + ((r && r.stale) ? ' · 已过期' : '');
    paintTrust();
    paintReset();
  }

  function load() {
    // v2.18 M7：目录与信任快照**并行**取，两者都到齐后再画
    //   （否则会先画成「未启用」再跳一下）
    const cat = (window.api && typeof window.api.cloudCatalog === 'function')
      ? window.api.cloudCatalog() : Promise.resolve(null);
    return Promise.all([
      cloudLoadTrust(),
      Promise.resolve(cat).then((r) => r).catch(() => null),
    ]).then((pair) => {
      cloudTrustCache = pair[0] || null;
      cloudCatalogCache = pair[1];
      paint();
    }).catch(() => { paint(); });
  }

  // v2.18 M7：接管逻辑**抽到通用 runPageTool**（见下方 M7 段）—— sync 与「启用」共用，
  //   于是「页面发起工具执行」全页只有**一处**接管代码（本轮索引复位调用全仓计数保持 3）。
  syncBtn.addEventListener('click', () => {
    if (cloudSyncing) return;
    cloudSyncing = true;
    syncBtn.disabled = true;
    syncBtn.textContent = '同步中…';
    status.textContent = '等待你在审批卡上确认…';
    runPageTool(
      () => (window.api && typeof window.api.cloudSync === 'function')
        ? window.api.cloudSync() : Promise.resolve(null),
      (r) => {
        cloudSyncing = false;
        syncBtn.disabled = false;
        syncBtn.textContent = '同步';
        if (r && r.denied) { status.textContent = '已取消同步（未联网）'; return; }
        if (!r || r.ok !== true) { status.textContent = '同步失败：' + ((r && r.error) || '未知原因'); paint(); return; }
        toast('云端目录已同步');
        return load();
      },
      (err) => {
        cloudSyncing = false;
        syncBtn.disabled = false;
        syncBtn.textContent = '同步';
        status.textContent = '同步失败：' + ((err && err.message) || err);
      }
    );
  });

  forgetBtn.addEventListener('click', () => { cloudForgetAll(forgetBtn, paintTrust); });

  paint();
  openModal({ title: '云端目录 · 专家 / 技能 / 连接器', body: wrap, hideOk: true, cancelText: '关闭', wide: true });
  load();
}
/* v2.18_M6_CLOUD_END */

/* v2.18_M7_CLOUD_BEGIN */
// v2.18 M7（V18-06 阶段二）：云端条目的**本地信任层**（启用 / 停用 / 忘掉全部）。
//
//   ★ 三层不对称是**有意**的，不是漏做：
//     · 启用（提权）= 注册表工具 `cloud.enable_entry`（write 档）→ **必弹审批卡**
//     · 停用 / 忘掉全部（降权）= 免审通道 → **不弹卡**（拍板 D1：安全边界在「引入」而非「移除」；
//       用户被锁死比多点一次更糟）
//   ★ 本段**不含**任何信任状态的写入逻辑 —— 写入只在主进程
//     （cloud/index.js 的唯一写入点 + 审批闸门之后的工具 handler）。

let cloudTrustCache = null;   // 最近一次 cloud:trust 快照（重绘不再打 IPC）
let cloudTrustBusy = false;   // 防重复点击

/** 某条目当前是否已被本地启用（读快照，纯渲染用）。 */
function cloudTrusted(kind, id) {
  const t = cloudTrustCache;
  if (!t || !kind || !id) return false;
  const m = t[kind];
  if (!m || typeof m !== 'object') return false;
  const e = m[id];
  return !!(e && e.on === true);
}

/** 已启用条目总数（跨 kind 汇总）。 */
function cloudTrustCount() {
  const t = cloudTrustCache;
  if (!t) return 0;
  let n = 0;
  for (const k of CLOUD_KINDS) {
    const m = t[k.id];
    if (m && typeof m === 'object') {
      for (const id of Object.keys(m)) { if (m[id] && m[id].on === true) n++; }
    }
  }
  return n;
}

/**
 * ★ 全页**唯一**的「页面发起工具执行」入口（同步 / 启用共用）。
 *   页面发起不经 chat 轮：常驻转发此刻没有 handler（`aiToolHandler` 为 null），
 *   本轮工具索引也没初始化 → 审批卡的 `await` 事件会被**整条丢弃**
 *   （M6 真机探针实测踩到，见 v2.18 M6 交付包 §3.1 缺陷 1）。
 *   这里临时接管：初始化本轮索引 + 装上路由；结束后**原样复位**
 *   （只在原为 null 时接管，避免与正在进行的 chat 轮抢路由）。
 *   ★ 抽成通用函数的意义：接管代码全页只此一处 —— 每新增一个「页面动作」
 *     不再复制一份接管逻辑（也保住 `_check_v213_toolui.js` A3 的计数 = 3）。
 */
function runPageTool(invoke, after, fail) {
  const prevHandler = aiToolHandler;
  const tookOver = (prevHandler === null);
  if (tookOver) {
    aiToolResetRound();
    aiToolAnchor = null;
    aiToolHandler = (d) => handleAiToolEvent(d);
  }
  const release = () => { if (tookOver) aiToolHandler = null; };
  const p = (typeof invoke === 'function') ? invoke() : Promise.resolve(null);
  return Promise.resolve(p)
    .then((r) => { release(); if (typeof after === 'function') after(r); return r; })
    .catch((err) => { release(); if (typeof fail === 'function') fail(err); return null; });
}

/** 取信任快照（失败不抛，返回 null → 界面按「全部未启用」渲染）。 */
function cloudLoadTrust() {
  const p = (window.api && typeof window.api.cloudTrust === 'function')
    ? window.api.cloudTrust() : Promise.resolve(null);
  return Promise.resolve(p)
    .then((t) => { cloudTrustCache = t || null; return cloudTrustCache; })
    .catch(() => { cloudTrustCache = null; return null; });
}

/** 启用条目 —— **经审批闸门**（提权必弹卡）。 */
function cloudEnableEntry(kind, id, btn, done) {
  if (cloudTrustBusy) return;
  cloudTrustBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = '等待授权…'; }
  runPageTool(
    () => (window.api && typeof window.api.cloudEnable === 'function')
      ? window.api.cloudEnable(kind, id) : Promise.resolve(null),
    (r) => {
      cloudTrustBusy = false;
      if (btn) btn.disabled = false;
      if (r && r.denied) { toast('已取消启用'); if (done) done(); return; }
      if (!r || r.ok !== true) { toast('启用失败：' + ((r && r.error) || '未知原因')); if (done) done(); return; }
      cloudTrustCache = r.trust || null;
      toast('已启用');
      if (done) done();
    },
    () => {
      cloudTrustBusy = false;
      if (btn) btn.disabled = false;
      toast('启用失败');
      if (done) done();
    }
  );
}

/** 停用条目 —— **降权免审**（拍板 D1）。 */
function cloudDisableEntry(kind, id, btn, done) {
  if (cloudTrustBusy) return;
  cloudTrustBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = '处理中…'; }
  const p = (window.api && typeof window.api.cloudDisable === 'function')
    ? window.api.cloudDisable(kind, id) : Promise.resolve(null);
  Promise.resolve(p).then((r) => {
    cloudTrustBusy = false;
    if (btn) btn.disabled = false;
    if (!r || r.ok !== true) { toast('停用失败：' + ((r && r.error) || '未知原因')); if (done) done(); return; }
    cloudTrustCache = r.trust || null;
    toast('已停用');
    if (done) done();
  }).catch(() => { cloudTrustBusy = false; if (btn) btn.disabled = false; if (done) done(); });
}

/** 忘掉全部信任 —— 降权免审（撤销入口，拍板 D3）。 */
function cloudForgetAll(btn, done) {
  if (cloudTrustBusy) return;
  cloudTrustBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = '处理中…'; }
  const p = (window.api && typeof window.api.cloudForget === 'function')
    ? window.api.cloudForget() : Promise.resolve(null);
  Promise.resolve(p).then((r) => {
    cloudTrustBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = '忘掉全部信任'; }
    if (!r || r.ok !== true) { toast('撤销失败：' + ((r && r.error) || '未知原因')); if (done) done(); return; }
    cloudTrustCache = r.trust || null;
    toast('已撤销 ' + (r.removed || 0) + ' 项云端信任');
    if (done) done();
  }).catch(() => {
    cloudTrustBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = '忘掉全部信任'; }
    if (done) done();
  });
}
/* v2.18_M7_CLOUD_END */

/* v2.18_M8_CLOUD_BEGIN */
// v2.18 M8（V18-07 阶段三）：签名与回退。
//   ★ 渲染层**零验签**：签名与内容真验全在主进程（cloud/verify.js + cloud/index.js 的
//     两道闸门）。这里只把主进程算好的**结论**（catalog 的 signed / sigStatus / sigAlg）
//     翻译成一句人话，绝不在渲染层重算摘要或验签（那等于把可信根搬到渲染层）。
//   ★ 「回退内置基线」的 UI 在上方 openCloudCatalog 内（M8_RESET_* 标记区）；
//     删除动作本身仍只有一处 —— 主进程 M6 的 reset()。

/** 签名状态文案：` · 已签名 · ed25519` / ` · 未签名` / ''（没同步过就什么都不加）。 */
function cloudSigLabel(r) {
  if (!r || r.ok !== true) return '';
  if (r.signed === true) return ' · 已签名 · ' + (r.sigAlg || 'ed25519');
  return Number(r.syncedAt) > 0 ? ' · 未签名' : '';
}
/* v2.18_M8_CLOUD_END */

// ---------- 组容器（§B5：一次回合一组，纵向按调用顺序堆叠） ----------
function aiToolGroupFor(turn) {
  const key = String(turn == null ? 1 : turn);
  if (aiToolGroups.has(key)) return aiToolGroups.get(key);
  const wrap = document.createElement('div');
  wrap.className = 'ai-tool-group';
  wrap.dataset.turn = key;
  const head = document.createElement('div');
  head.className = 'ai-tool-group-head';
  const label = document.createElement('span');
  label.className = 'ai-tool-group-label';
  // v2.18 M5（V18-03）：本轮总耗时（独立 span —— 组头文案被 v2.13 门禁逐字锚钉，不得改写）
  const time = document.createElement('span');
  time.className = 'ai-tool-group-time';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'ai-tool-group-toggle';
  toggle.textContent = '全部展开';
  toggle.addEventListener('click', () => aiToolGroupToggleAll(wrap));
  head.appendChild(label);
  head.appendChild(time);
  head.appendChild(toggle);
  const body = document.createElement('div');
  body.className = 'ai-tool-group-body';
  wrap.appendChild(head);
  wrap.appendChild(body);
  const g = { wrap: wrap, head: head, label: label, time: time, toggle: toggle, body: body, count: 0, turn: key };
  aiToolGroups.set(key, g);
  const empty = aiLogEl.querySelector('.ai-empty');
  if (empty) empty.remove();
  // 锚定在本次助手气泡**之前**（工具调用发生在一次助手回复内）；无锚点则追加
  if (aiToolAnchor && aiToolAnchor.parentNode === aiLogEl) aiLogEl.insertBefore(wrap, aiToolAnchor);
  else aiLogEl.appendChild(wrap);
  return g;
}
function aiToolGroupRefresh(g) {
  g.count = g.body.childElementCount;
  g.label.textContent = '本轮调用了 ' + g.count + ' 个工具';
  g.toggle.classList.toggle('hidden', g.count < 2);
  if (g.time) {
    const t = aiToolGroupElapsed(g);
    g.time.textContent = t;
    g.time.classList.toggle('hidden', !t);
  }
}
// v2.18 M5（V18-03）：本轮总耗时 = 组内卡片 [min(t0), max(t1)]；仍有在途卡 → 不结算（「进行中」）
function aiToolGroupElapsed(g) {
  if (!aiToolCards || !g) return '';
  let min = null, max = null, pending = false;
  aiToolCards.forEach((c) => {
    if (!c || String(c.turn == null ? 1 : c.turn) !== String(g.turn)) return;
    if (c.t0 == null) return;
    if (min === null || c.t0 < min) min = c.t0;
    if (c.t1 == null) { pending = true; return; }
    if (max === null || c.t1 > max) max = c.t1;
  });
  if (min === null) return '';
  if (pending || max === null) return '进行中';
  return aiToolFmtMs(max - min);
}
function aiToolGroupToggleAll(wrap) {
  const cards = Array.prototype.slice.call(wrap.querySelectorAll('.ai-tool'));
  const anyCollapsed = cards.some((c) => c.classList.contains('is-collapsed'));
  cards.forEach((c) => {
    const collapsed = !anyCollapsed;
    c.classList.toggle('is-collapsed', collapsed);
    const body = c.querySelector('.ai-tool-body');
    if (body) body.classList.toggle('hidden', collapsed);
    const h = c.querySelector('.ai-tool-head');
    if (h) h.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  });
  const btn = wrap.querySelector('.ai-tool-group-toggle');
  if (btn) btn.textContent = anyCollapsed ? '全部收起' : '全部展开';
}
// ---------- 卡片 ----------
function aiToolCreateCard(d) {
  const parts = aiToolWireParts(d.name);
  const group = aiToolGroupFor(d.turn);
  const card = {
    id: d.id,
    name: d.name,
    parts: parts,
    args: (d.args && typeof d.args === 'object') ? d.args : {},
    state: 'call',
    ok: null,
    summary: null,
    error: null,
    reason: null,
    expanded: false,   // 结果区「展开全文」
    collapsed: false,  // 整卡折叠
    turn: (d.turn === undefined ? 1 : d.turn),   // v2.18 M5：归属轮次（组头总耗时按轮聚合）
    t0: Date.now(),    // v2.18 M5（V18-03）：call 相到达时刻（耗时起点）
    t1: null,          // v2.18 M5：终态到达时刻；null = 未结算（不编 0）
    sideEffect: '',    // v2.18 M5：档位（await 载荷或元数据表补齐；取不到留空，不猜）
  };
  card.refs = aiToolCardEl(card);
  card.group = group;   // v2.18 M5：回指所属组（终态时刷新组头总耗时）
  group.body.appendChild(card.refs.wrap);
  aiToolCards.set(card.id, card);
  aiToolGroupRefresh(group);
  aiToolPaint(card);
  aiToolScroll();
  return card;
}
function aiToolCardEl(card) {
  const wrap = document.createElement('div');
  wrap.className = 'ai-tool';
  wrap.dataset.state = 'call';
  wrap.setAttribute('role', 'group');
  const head = document.createElement('div');
  head.className = 'ai-tool-head';
  head.tabIndex = 0;
  head.setAttribute('role', 'button');
  head.setAttribute('aria-expanded', 'true');
  const ico = document.createElement('span');
  ico.className = 'ai-tool-ico';
  ico.setAttribute('aria-hidden', 'true');
  const nm = document.createElement('span');
  nm.className = 'ai-tool-name';
  // v2.18 M5（V18-03）：档位徽标 + 耗时（只读片段；档位缺失时整段隐藏）
  const se = document.createElement('span');
  se.className = 'ai-tool-se hidden';
  const ms = document.createElement('span');
  ms.className = 'ai-tool-ms';
  const st = document.createElement('span');
  st.className = 'ai-tool-state';
  const stIco = document.createElement('span');
  stIco.className = 'ai-tool-state-ico';
  stIco.setAttribute('aria-hidden', 'true');
  const stTxt = document.createElement('span');
  stTxt.className = 'ai-tool-state-txt';
  st.appendChild(stIco);
  st.appendChild(stTxt);
  head.appendChild(ico);
  head.appendChild(nm);
  head.appendChild(se);
  head.appendChild(ms);
  head.appendChild(st);
  const body = document.createElement('div');
  body.className = 'ai-tool-body';
  body.id = 'ai-tool-body-' + String(card.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  head.setAttribute('aria-controls', body.id);
  const src = document.createElement('div');
  src.className = 'ai-tool-src hidden';
  const pTitle = document.createElement('div');
  pTitle.className = 'ai-tool-sec-title';
  pTitle.textContent = '参数';
  const pBox = document.createElement('div');
  pBox.className = 'ai-tool-args';
  const rTitle = document.createElement('div');
  rTitle.className = 'ai-tool-sec-title';
  rTitle.textContent = '结果';
  const rBox = document.createElement('div');
  rBox.className = 'ai-tool-result';
  body.appendChild(src);
  body.appendChild(pTitle);
  body.appendChild(pBox);
  body.appendChild(rTitle);
  body.appendChild(rBox);
  wrap.appendChild(head);
  wrap.appendChild(body);
  head.addEventListener('click', () => aiToolToggleCollapse(card));
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); aiToolToggleCollapse(card); }
  });
  return { wrap: wrap, head: head, ico: ico, nm: nm, se: se, ms: ms, stIco: stIco, stTxt: stTxt, body: body, src: src, pTitle: pTitle, pBox: pBox, rTitle: rTitle, rBox: rBox };
}
function aiToolToggleCollapse(card) {
  if (aiToolForcedExpand(card.state)) return;   // 失败 / 等待审批 / 被拒绝 强制展开（§B3）
  card.collapsed = !card.collapsed;
  aiToolPaint(card);
}
function aiToolMsText(card) {
  if (!card || card.t0 == null) return '—';
  if (card.t1 == null) return '—';   // 未终态：不显示「已耗时」（避免读数跳动误导）
  return aiToolFmtMs(card.t1 - card.t0);
}
function aiToolPaint(card) {
  const r = card.refs;
  const meta = AI_TOOL_STATE_META[card.state] || AI_TOOL_STATE_META.fail;
  r.wrap.dataset.state = card.state;
  r.ico.textContent = '⚙';
  // v2.18 M5（V18-04）：名称走元数据 displayName（同源），取不到回退裸 wire 名
  const tmeta = aiToolMetaLookup(card.name, card.parts);
  r.nm.textContent = aiToolDisplayName(tmeta, card.parts.name || card.name || '未知工具');
  r.nm.title = (tmeta && tmeta.summary) ? tmeta.summary : (card.name || '');
  r.stIco.textContent = meta.icon;
  r.stTxt.textContent = meta.label;
  // v2.18 M5（V18-03）：耗时 + 档位（两个只读片段；档位取不到则整段隐藏，不显示「未知」）
  if (r.ms) r.ms.textContent = aiToolMsText(card);
  if (r.se) {
    const se = aiToolSideEffectOf(card.sideEffect, tmeta);
    const seLabel = aiToolSideEffectLabel(se);
    if (seLabel) {
      r.se.textContent = seLabel;
      r.se.dataset.se = se;
      r.se.classList.remove('hidden');
      r.se.title = '工具影响档位：' + seLabel;
    } else {
      r.se.textContent = '';
      r.se.removeAttribute('data-se');
      r.se.classList.add('hidden');
    }
  }
  if (card.parts.sourceText) {
    r.src.textContent = card.parts.sourceText;
    r.src.classList.remove('hidden');
  } else {
    r.src.textContent = '';
    r.src.classList.add('hidden');
  }
  // 参数区：**永不截断**（§B4 / 铁律 7）
  r.pBox.innerHTML = '';
  const keys = card.args ? Object.keys(card.args) : [];
  if (!keys.length) {
    const ph = document.createElement('div');
    ph.className = 'ai-tool-kv is-empty';
    ph.textContent = '（无参数）';
    r.pBox.appendChild(ph);
  } else {
    for (const k of keys) {
      const kv = document.createElement('div');
      kv.className = 'ai-tool-kv';
      const ks = document.createElement('span');
      ks.className = 'k';
      ks.textContent = k + ': ';
      const vs = document.createElement('span');
      vs.className = 'v';
      vs.textContent = aiToolFmtValue(card.args[k]);
      kv.appendChild(ks);
      kv.appendChild(vs);
      r.pBox.appendChild(kv);
    }
  }
  const forced = aiToolForcedExpand(card.state);
  if (forced) card.collapsed = false;
  r.wrap.classList.toggle('is-collapsed', !!card.collapsed);
  r.body.classList.toggle('hidden', !!card.collapsed);
  r.head.setAttribute('aria-expanded', card.collapsed ? 'false' : 'true');
  r.head.setAttribute('aria-disabled', forced ? 'true' : 'false');
  aiToolPaintResult(card);
}
function aiToolPaintResult(card) {
  const r = card.refs;
  // 非终态（call / await）不渲染结果区
  if (card.state === 'call' || card.state === 'await') {
    r.rTitle.classList.add('hidden');
    r.rBox.classList.add('hidden');
    r.rBox.classList.remove('is-clipped', 'is-expanded', 'is-empty');
    r.rBox.innerHTML = '';
    return;
  }
  let text = '';
  let empty = false;
  if (card.state === 'ok') {
    text = (card.summary == null) ? '' : String(card.summary);
    if (!text) { text = '（该工具未返回文本结果）'; empty = true; }
  } else if (card.state === 'fail') {
    text = card.error ? String(card.error) : '未知错误';
  } else if (card.state === 'denied') {
    text = '已拒绝执行' + (card.reason ? ('：' + card.reason) : '');
  } else if (card.state === 'aborted') {
    text = card.reason ? String(card.reason) : '已中断';
  }
  const clipped = aiToolNeedsTruncate(text);
  const huge = aiToolIsHuge(text);
  r.rTitle.classList.remove('hidden');
  r.rBox.classList.remove('hidden');
  r.rBox.classList.toggle('is-empty', empty);
  r.rBox.classList.toggle('is-clipped', clipped && !card.expanded);
  r.rBox.classList.toggle('is-expanded', !!(clipped && card.expanded));
  r.rBox.innerHTML = '';
  const body = document.createElement('div');
  body.className = 'ai-tool-result-text';
  body.textContent = (clipped && !card.expanded) ? aiToolTruncatedText(text) : text;
  r.rBox.appendChild(body);
  if (clipped) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'ai-tool-more';
    more.textContent = card.expanded ? '收起 ▴' : '展开 ▾';
    more.addEventListener('click', () => { card.expanded = !card.expanded; aiToolPaintResult(card); aiToolScroll(); });
    r.rBox.appendChild(more);
  }
  if (huge) {
    const nw = document.createElement('button');
    nw.type = 'button';
    nw.className = 'ai-tool-more';
    nw.textContent = '在新窗口查看完整结果';
    nw.addEventListener('click', () => aiToolShowFullText(card.parts.name || card.name, text));
    r.rBox.appendChild(nw);
  }
}
function aiToolShowFullText(name, text) {
  const pre = document.createElement('pre');
  pre.className = 'ai-tool-full';
  pre.textContent = text;
  openModal({ title: '工具结果全文 · ' + name, wide: true, body: pre, hideOk: true, cancelText: '关闭' });
}
function aiToolUpdateCard(card, d) {
  if (d.phase === 'await') {
    card.state = aiToolState('await');
    if (d.args && typeof d.args === 'object') card.args = d.args;
    // v2.18 M5（V18-03）：档位取事件契约既有字段 policy.sideEffect（await 是唯一带档位的相）
    if (d.policy && typeof d.policy === 'object') {
      const se = aiToolSideEffectOf(d.policy.sideEffect, null);
      if (se) card.sideEffect = se;
    }
  } else if (d.phase === 'result') {
    card.state = aiToolState('result', d.ok);
    card.ok = (d.ok === true);
    card.summary = (d.summary === undefined) ? null : d.summary;
    card.error = d.error;
    card.t1 = Date.now();   // v2.18 M5：耗时终点（成功与失败都结算）
  } else if (d.phase === 'denied') {
    card.state = aiToolState('denied');
    card.reason = d.reason;
    card.t1 = Date.now();   // v2.18 M5：被拒也是一次完整往返，同样结算耗时
  }
  aiToolPaint(card);
  if (card.group) aiToolGroupRefresh(card.group);   // v2.18 M5：终态后刷新组头总耗时
  aiToolScroll();
}
function aiToolAbortRound(reason) {
  if (approveState) approveClose();
  if (aiToolCards) {
    aiToolCards.forEach((card) => {
      if (card.state === 'call' || card.state === 'await') {
        card.state = aiToolState('aborted');
        card.reason = reason || '';
        card.t1 = Date.now();   // v2.18 M5：中断同样结算（否则组头永久卡「进行中」）
        aiToolPaint(card);
        if (card.group) aiToolGroupRefresh(card.group);
      }
    });
  }
  aiToolScroll();
}
// 事件总入口（由 runAi 赋值的 aiToolHandler 路由；见下方 ipcRenderer.on('ai:tool') 注册块）
function handleAiToolEvent(d) {
  if (!aiToolGroups || !aiToolCards) return;   // 本轮索引未就绪（未在请求存活期）→ 忽略
  const phase = d && d.phase;
  if (phase === 'aborted') { aiToolAbortRound(d.reason); return; }   // 轮级事件（无 id）→ 收束本轮所有未终态卡
  const id = d && d.id;
  if (!id) return;
  if (phase === 'call') { aiToolCreateCard(d); return; }
  const card = aiToolCards ? aiToolCards.get(id) : null;
  if (!card) return;   // 未见 call（异常序 / 跨请求事件）→ 不造半张卡
  if (phase === 'await') {
    if (approveState) approveClose();
    aiToolUpdateCard(card, d);
    approveOpen(card, d);
    return;
  }
  if (phase === 'denied') {
    if (approveState && approveState.id === id) approveClose();
    // §C4：超时同样落到 denied —— 以「拒绝原因含『超时』」识别并给一次 toast（单一出口，防双 toast）
    if (d && typeof d.reason === 'string' && d.reason.indexOf('超时') >= 0) toast('审批超时，已按拒绝处理', true);
    aiToolUpdateCard(card, d);
    return;
  }
  if (phase === 'result') { aiToolUpdateCard(card, d); return; }
}

// ---------- 审批弹层（块 C）----------
// 独立层：复用 .modal-mask 外壳类 + 新 id #approve-mask；**不动** openModal/closeModal。
function approveLayer() {
  if (approveMaskEl && approveMaskEl.isConnected) return approveMaskEl;
  let m = document.getElementById('approve-mask');
  if (!m) {
    m = document.createElement('div');
    m.id = 'approve-mask';
    m.className = 'modal-mask hidden';
    m.setAttribute('aria-hidden', 'true');
    const box = document.createElement('div');
    box.id = 'approve-box';
    box.className = 'modal approve';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'approve-title');
    // §C1：describedby 精确指向「风险徽标 + 工具名/来源/影响」两段（不含参数区，免朗读过长）
    box.setAttribute('aria-describedby', 'approve-risk approve-desc');
    m.appendChild(box);
    // §C1：点遮罩**不关闭**（审批必须显式选择）—— 此处**刻意不绑** click。
    m.addEventListener('keydown', approveKeydown);
    document.body.appendChild(m);
  }
  approveMaskEl = m;
  return m;
}
function approveKeydown(e) {
  if (!approveState) return;
  // §C6：Esc = 拒绝（安全默认），**不是**关闭即放行；语义在本层独占
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); approveAct('deny'); return; }
  // §C6：Tab 循环、不逃逸到背景（**恒定接管**：自行算下一位，不依赖原生 Tab——
  //   背景已 inert，原生 Tab 到边界会跳到浏览器 chrome，故边界与中段一并自算，行为确定）
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    e.stopPropagation();
    const box = approveState.box;
    const f = Array.prototype.slice.call(box.querySelectorAll('button:not([disabled])')).filter((x) => x.tabIndex !== -1);
    if (!f.length) return;
    const cur = document.activeElement;
    let i = f.indexOf(cur);
    if (i < 0) i = e.shiftKey ? 0 : -1;   // 焦点不在层内：正向从首、反向从尾
    const next = e.shiftKey ? ((i <= 0) ? f.length - 1 : i - 1) : ((i + 1) % f.length);
    f[next].focus();
    return;
  }
  // §C6：本层独占键盘（弹层打开时不让全局快捷键穿透）
  e.stopPropagation();
}
function approveMetaRow(label, val) {
  const row = document.createElement('div');
  row.className = 'approve-meta-row';
  const l = document.createElement('span');
  l.className = 'approve-meta-k';
  l.textContent = label;
  const v = document.createElement('span');
  v.className = 'approve-meta-v';
  v.textContent = val;
  row.appendChild(l);
  row.appendChild(v);
  return row;
}
function approveBtn(decision, label, cls) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.decision = decision;
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', () => approveAct(decision));
  return b;
}
function approveArgRow(st, k) {
  const row = document.createElement('div');
  row.className = 'approve-kv';
  const hot = aiToolIsHotKey(k);
  if (st.danger && hot) row.classList.add('is-hot');
  const ks = document.createElement('span');
  ks.className = 'k';
  ks.textContent = k + ':';
  const vs = document.createElement('span');
  vs.className = 'v';
  const raw = st.args ? st.args[k] : '';
  const shown = (st.showRaw && aiToolIsSensitiveKey(k)) ? aiToolMaskValue(raw) : aiToolFmtValue(raw);
  row.appendChild(ks);
  row.appendChild(vs);
  // §C5：路径 / 命令 / URL 等敏感键**全展示不截断**；其它值 >200 字符 → 3 行截断 + 层内 [展开全文 ▾]
  if (hot) {
    vs.textContent = shown;
    vs.classList.add('is-hot');
    return row;
  }
  const lines = shown.split('\n');
  let clipped = false;
  let short = shown;
  if (lines.length > 3 || shown.length > 200) {
    short = lines.slice(0, 3).join('\n').slice(0, 600);
    clipped = true;
  }
  vs.textContent = short;
  if (clipped) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'approve-more';
    more.textContent = '展开全文 ▾';
    more.addEventListener('click', () => {
      const open = row.dataset.open === '1';
      row.dataset.open = open ? '0' : '1';
      vs.textContent = open ? short : shown;
      more.textContent = open ? '展开全文 ▾' : '收起 ▴';
    });
    row.appendChild(more);
  }
  return row;
}
function approveRender() {
  const st = approveState;
  if (!st) return;
  const box = st.box;
  box.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'modal-title';
  title.id = 'approve-title';
  title.textContent = st.phase2 ? '确认「总是允许」' : '工具执行审批';
  box.appendChild(title);

  const desc = document.createElement('div');
  desc.className = 'approve-desc';
  desc.id = 'approve-desc';

  if (!st.phase2) {
    const risk = document.createElement('div');
    risk.className = 'approve-risk tone-' + st.risk.tone;
    risk.id = 'approve-risk';
    const ri = document.createElement('span');
    ri.className = 'approve-risk-ico';
    ri.setAttribute('aria-hidden', 'true');
    ri.textContent = st.risk.icon;
    const rt = document.createElement('span');
    rt.className = 'approve-risk-txt';
    rt.textContent = st.risk.badge;
    risk.appendChild(ri);
    risk.appendChild(rt);
    box.appendChild(risk);

    const meta = document.createElement('div');
    meta.className = 'approve-meta';
    // v2.18 M5（V18-04）：工具名 / 用途 与「工具元数据卡」同源（同一份 catalog 快照）
    const tmeta = aiToolMetaLookup(st.name, st.parts);
    meta.appendChild(approveMetaRow('工具', aiToolDisplayName(tmeta, st.parts.name || st.name)));
    meta.appendChild(approveMetaRow('用途', (tmeta && tmeta.summary) ? tmeta.summary : '（未提供用途说明）'));
    meta.appendChild(approveMetaRow('来源', st.parts.sourceText || '未知来源'));
    if (st.risk.impact) meta.appendChild(approveMetaRow('影响', st.risk.impact));
    desc.appendChild(meta);
    box.appendChild(desc);

    const secTitle = document.createElement('div');
    secTitle.className = 'approve-sec-title';
    const stLabel = document.createElement('span');
    stLabel.textContent = '参数';
    secTitle.appendChild(stLabel);
    if (st.redacted) {
      const db = document.createElement('button');
      db.type = 'button';
      db.className = 'approve-more';
      db.textContent = st.showRaw ? '隐藏原文' : '查看原文';
      db.addEventListener('click', () => approveToggleRaw(st));
      secTitle.appendChild(db);
    }
    box.appendChild(secTitle);

    const argsBox = document.createElement('div');
    argsBox.className = 'approve-args';
    argsBox.id = 'approve-args';
    const keys = st.args ? Object.keys(st.args) : [];
    if (!keys.length) {
      const e = document.createElement('div');
      e.className = 'approve-kv is-empty';
      e.textContent = '（无参数）';
      argsBox.appendChild(e);
    } else {
      for (const k of keys) argsBox.appendChild(approveArgRow(st, k));
    }
    box.appendChild(argsBox);

    if (st.danger) {
      const note = document.createElement('div');
      note.className = 'approve-note';
      note.textContent = '危险级操作不支持「记住」，每次都需要你确认。';
      box.appendChild(note);
    }

    const count = document.createElement('div');
    count.className = 'approve-count';
    count.id = 'approve-count';
    count.textContent = aiToolCountdownText(st.remain);
    box.appendChild(count);

    const actions = document.createElement('div');
    actions.className = 'approve-actions is-main';
    actions.appendChild(approveBtn('deny', '拒绝', 'btn-danger-text'));
    if (!st.danger) {
      actions.appendChild(approveBtn('session', '本次会话允许', ''));
      actions.appendChild(approveBtn('always', '总是允许此工具', ''));
    }
    actions.appendChild(approveBtn('once', '允许一次', 'primary'));
    box.appendChild(actions);
  } else {
    const p = document.createElement('div');
    p.className = 'approve-confirm';
    const where = (st.parts.source === 'mcp') ? (st.parts.server || 'MCP') : 'Glean';
    p.textContent = '之后 ' + (st.parts.name || st.name) + '（' + where
      + '）的调用将不再询问，直接执行。可在『AI 资源管理 → MCP → 审批策略』撤销。';
    desc.appendChild(p);
    box.appendChild(desc);
    const actions = document.createElement('div');
    actions.className = 'approve-actions';
    actions.appendChild(approveBtn('cancel', '取消', 'primary'));
    actions.appendChild(approveBtn('always-ok', '记入并允许', 'btn-danger-text'));
    box.appendChild(actions);
  }
}
function approveFocus(decision) {
  if (!approveState) return;
  const b = approveState.box.querySelector('[data-decision="' + decision + '"]');
  if (b) { try { b.focus(); } catch (_) {} }
}
async function approveToggleRaw(st) {
  if (!approveState || approveState.id !== st.id) return;
  if (st.showRaw) { st.showRaw = false; approveRender(); approveFocus('deny'); return; }
  try {
    const r = await window.api.aiToolDetail(st.id);
    if (!r || r.ok === false) { toast('取原文失败：' + ((r && r.error) || '未知错误'), true); return; }
    if (!approveState || approveState.id !== st.id) return;
    st.args = (r.argsRaw && typeof r.argsRaw === 'object') ? r.argsRaw : st.args;
    st.showRaw = true;
    approveRender();
    approveFocus('deny');
  } catch (e) {
    toast('取原文失败：' + ((e && e.message) || e), true);
  }
}
function approveInert(on) {
  try {
    if (on) {
      if (approveInertedEls) return;
      approveInertedEls = [];
      const kids = Array.prototype.slice.call(document.body.children);
      for (const ch of kids) {
        if (ch === approveMaskEl) continue;
        if (!('inert' in ch)) continue;
        if (ch.inert) continue;
        ch.inert = true;
        approveInertedEls.push(ch);
      }
    } else if (approveInertedEls) {
      for (const ch of approveInertedEls) { try { ch.inert = false; } catch (_) {} }
      approveInertedEls = null;
    }
  } catch (_) { approveInertedEls = null; }
}
function approveTimerStart() {
  if (!approveState) return;
  if (approveState.timer) clearInterval(approveState.timer);
  approveState.timer = setInterval(() => {
    if (!approveState) return;
    approveState.remain = Math.max(0, approveState.remain - 1);
    const c = approveState.box.querySelector('#approve-count');
    if (c) c.textContent = aiToolCountdownText(approveState.remain);
    // §C4：倒计时归零 → 关层（真正的拒绝由后端 120s fail-closed 给出并回发 denied）
    if (approveState.remain <= 0) approveClose();
  }, 1000);
}
function approveOpen(card, d) {
  approveLayer();
  const box = approveMaskEl.querySelector('#approve-box');
  const policy = (d && d.policy) || {};
  const args = (d && d.args && typeof d.args === 'object') ? d.args : (card.args || {});
  // v3.0 批 9c：把**工具 id** 一并交给风险展示 —— 覆盖表按 id 登记（wire 名在事件里，id 在元数据表里）。
  //   ★ 取不到元数据（catalog 尚未落地 / 条目缺失）→ toolId 为空 → 走通用兜底，绝不按 wire 名反猜 id。
  const tmeta = aiToolMetaLookup(card.name, card.parts);
  const toolId = (tmeta && typeof tmeta.id === 'string') ? tmeta.id : '';
  const risk = aiToolRiskMeta(policy.sideEffect, args, toolId);
  approveState = {
    id: card.id,
    card: card,
    box: box,
    name: card.name,
    parts: card.parts,
    args: args,
    showRaw: false,
    redacted: !!(d && d.argsRedacted),
    risk: risk,
    danger: (risk.level === 'danger'),
    remain: Math.round(AI_APPROVAL_TIMEOUT_MS / 1000),
    timer: null,
    phase2: false,
    invoker: (card.refs && card.refs.head) || aiSendBtn || null,
  };
  approveRender();
  approveInert(true);
  approveMaskEl.setAttribute('aria-hidden', 'false');
  approveMaskEl.classList.remove('hidden');
  cancelClose(approveMaskEl);
  playOpen(box, true);
  approveFocus('deny');   // §C2：默认焦点 = [拒绝]（安全默认）
  approveTimerStart();
}
function approveClose() {
  if (!approveState) return;
  const st = approveState;
  approveState = null;
  if (st.timer) clearInterval(st.timer);
  approveInert(false);
  const layer = approveMaskEl;
  if (layer) {
    closeFloat(layer, () => {
      layer.setAttribute('aria-hidden', 'true');
      st.box.classList.remove('anim-pop', 'anim-pop-slow');
    }, [st.box]);
  }
  // §C6：焦点归还触发元素（工具卡头行 / #ai-send）
  if (st.invoker && typeof st.invoker.focus === 'function') { try { st.invoker.focus(); } catch (_) {} }
}
function approveSend(id, decision) {
  try {
    if (!window.api || typeof window.api.aiToolApprove !== 'function') return;
    const r = window.api.aiToolApprove({ id: id, decision: decision });
    if (r && typeof r.then === 'function') {
      r.then((res) => {
        // 幂等失败（如「无在途审批」：已超时 / 已决议）不报错——那是正常竞态，不是功能故障
        if (res && res.ok === false && String(res.error || '').indexOf('无在途审批') < 0) {
          toast('审批回填失败：' + (res.error || '未知错误'), true);
        }
      }, () => {});
    }
  } catch (_) {}
}
function approveAct(decision) {
  if (!approveState) return;
  if (decision === 'cancel') { approveState.phase2 = false; approveRender(); approveFocus('deny'); return; }
  // §C7：always 需**原位二次确认**（不新开弹窗，§C1「≤2 层」）
  if (decision === 'always') { approveState.phase2 = true; approveRender(); approveFocus('cancel'); return; }
  const id = approveState.id;
  const d = (decision === 'always-ok') ? 'always' : decision;
  approveSend(id, d);
  approveClose();
}

async function runAi(kind, cmd) {
  if (aiBusyReqId) { toast('AI 正在生成，请等它结束或点「停止」', true); return; }
  if (!aiReady()) { toast('请先配置 AI（接口地址 / 模型；需鉴权的端点还要 ApiKey）', true); openAiConfig(); return; }
  const s = aiScope();
  // v2.19 B8-a：**守卫降级而非硬拦** —— 文档作用域文本为空（0 字）时不再 toast 拦截，
  //   而是转「通用问答」口径发送（system 换通用问答提示语、user 不带文档正文），并出提示气泡。
  //   根因（真机探针四发定谳）：**文档作用域文本为空**时（编辑态 CM 空 / 阅读态 raw 空 / 磁盘上确是空文档）
  //   旧守卫 `!s.text.trim() && !(s.readonly && !s.text)` 会硬拦并 toast「当前没有可处理的文本」。
  //   ★ 注意：`view === 'todo'` **不在**被拦之列 —— todo 分支返回 readonly:true，旧守卫第二项
  //     `!(s.readonly && !s.text)` 为 false 使整个条件短路（探针④ + 谓词矩阵双证）。
  //     探针②曾把「todo 作用域恒空」这条 aiScope() **语义**断言误当症状定谳，已推翻，勿再沿用。
  //   （旧式对「待办 / 通用问答」等只读空文本**从未拦截**——非「原本允许」的恩赐，而是第二合取项短路放行。）
  const scopeEmpty = !s.text.trim();
  const generalQA = s.readonly && !s.text ? true : (scopeEmpty && !s.readonly); // 只读空 = 原通用问答；文档作用域空 = 降级为通用问答
  if (scopeEmpty && !s.readonly) aiAppendBubble('note', '当前文档为空，本轮按通用问答处理。');
  // v2.19 B8-c：**意图分流** —— kind 非空 = 来自 AI_ACTIONS 快捷钮 / 右键 AI / 斜杠命令的「编辑动作」；
  //   kind 为空 = 自由输入框。直写（免确认落盘）**只对编辑动作生效**：自由输入即使「直接写入」开着也强制走审阅态，
  //   否则 AI 的反问 / 道歉 / 清单 / 闲聊等非修改意图的回复会整篇替换落盘（缺陷 B8-c）。
  //   判据说明：AI_ACTIONS 四项（续写/改写/总结/翻译）全部产出替换正文，kind 非空 ↔ 「编辑意图」当前代码库等价且闭合。
  //   ⚠ 维护须知：`kind 非空 ↔ 编辑意图` 这条等价关系**依赖 AI_ACTIONS 全部成员都是编辑类动作**。
  //     若未来给 AI_ACTIONS 增加第 5 个 action，请先复核它是否仍产出「替换正文的编辑动作」：
  //       · 是编辑类 → 维持现判据，无需改动；
  //       · 非编辑类（如「解释」「问答」等只读生成）→ 该等价关系失效，本判据必须改为按 action 白名单判定，
  //         否则该动作的回复会被误当编辑结果直写落盘（重蹈 B8-c）。
  //   同时复核 `runAi(kind, cmd)` 的 kind 非空调用点是否出现非编辑类混入（当前恰三处：AI_ACTIONS 快捷钮 / 右键 AI / 斜杠命令，全为编辑类）。
  const editIntent = !!kind;
  // 只读作用域（待办清单 / 通用问答）不给写入路径，标注进 user 气泡
  const label = (s.readonly && s.label) || (kind && AI_ACTION_LABEL[kind]) || '自定义指令';
  aiAppendBubble('user', label + ' · ' + (s.readonly ? '只读 · ' : (s.selected ? '选中 ' : '整篇 ')) + s.text.length + ' 字'
    + (cmd ? '\n' + cmd : ''));
  const bubble = aiAppendBubble('assistant pending', '生成中…');
  aiBusyReqId = 'ai' + (++aiSeq);
  const myReqId = aiBusyReqId; // v2.8 S2：finally 会清空 aiBusyReqId，收尾判定要先留住本次 id
  setAiBusy(true);
  // v2.9 P4（块 A §A2）：生成开始 → 内向聚拢，锚在输入框中心（吸聚感指向「要处理的东西」）
  try {
    const ir = aiInputEl ? aiInputEl.getBoundingClientRect() : null;
    if (ir && ir.height) FX.aiIn(ir.left + ir.width / 2, ir.top + ir.height / 2);
  } catch (_) {}
  let acc = '';
  aiStreamHandler = (d) => {
    if (!d || d.reqId !== aiBusyReqId) return;
    // v2.19 出包前修（修 2 · 重试重复推流）：主进程在重试前会发 reset 信号 → 收到即清空本条累积，
    //   避免「已推的增量在重试时被再推一遍」（重复文字 + 重复计费）。
    if (d.reset === true) { acc = ''; bubble.textContent = ''; return; }
    acc += d.delta || '';
    bubble.textContent = acc;
    aiLogEl.scrollTop = aiLogEl.scrollHeight;
  };
  // v2.13 M2.3b：本轮工具卡路由（清索引但**保留**消息流里上一轮的卡）+ 组插入锚点 = 本次助手气泡
  aiToolResetRound();
  aiToolAnchor = bubble;
  aiToolHandler = (d) => { if (!d || d.reqId !== aiBusyReqId) return; handleAiToolEvent(d); };
  const instr = (kind && AI_ACTIONS[kind]) || (cmd || '请处理下面的内容：');
  // v2.9 P4-B：通用问答（空上下文）不带文档正文，系统提示语换为问答口径；其余沿用文档助手口径
  // v2.19 B8-a：判据由 `s.readonly && !s.text` 升级为 generalQA —— 文档作用域降级（scopeEmpty && !readonly）
  //   同样走问答口径（user 文本不带文档正文，见下方 userText）。
  // v2.10 块 A/C：选中专家 → system 换专家人设（四种作用域下选择器都可用）；
  //   引用文档拼进本次请求（单文件 8K 字主进程截断、总量 24K 字渲染层截断）；ai:chat 契约不变（纯文本）。
  let sys = generalQA
    ? ('你是通用问答助手，直接回答用户的问题，不要客套、不要包裹代码围栏。' + (aiNetToolsOn() ? AI_NO_NET_ONLINE : AI_NO_NET))
    : (aiNetToolsOn() ? AI_SYSTEM_NET : AI_SYSTEM);
  // v3.1 #11：只在**编辑意图**下告知分段约定（通用问答没有「写进文档」这回事，不需要）
  if (!generalQA && editIntent) sys += AI_SEG_PROTOCOL;
  let userText = (s.text && !generalQA) ? (instr + '\n\n---\n\n' + s.text) : instr;
  const v210notes = [];
  const agentSys = await buildAiAgentContent(v210notes);
  if (agentSys) sys = agentSys;
  const refText = await buildAiRefsContent(v210notes);
  if (refText) userText = refText + '\n\n---\n\n' + userText;
  // v3.0 批 6c（REQ-2211 / R-09 / R-10）：写作台「本章设定注入」。
  //   ★ 只在**用户开过开关且本次运行已授权**时注入（R-10：授权会话级，重启重新确认）。
  //   ★ 计划由 syncWriting 现算（正文可能刚改过），不读面板上那份缓存文本。
  //   ★ 超长不在这里截断 —— 请求前的折叠统一在 ai/compact.js（写作台不复制第二套预算）。
  if (writingInjectOn && writingInjectAuthorized) {
    try { syncWriting(); } catch (_) { /* 设定读失败不该阻断写作请求 */ }
    const wp = writingState.plan || null;
    if (wp && wp.text) {
      userText = wp.text + '\n\n---\n\n' + userText;
      v210notes.push('已注入本章设定：' + wp.count + ' 张卡片（约 ' + wp.chars + ' 字）');
    }
  }
  if (v210notes.length) aiAppendBubble('note', '提示：\n' + v210notes.join('\n'));
  // v2.15 第 2 件：带完整会话历史（先剪枝到最近 ≤20 轮，再拼：system → 历史 → 本轮 user）。
  //   历史只含最终文本（user 的最终 prompt + assistant 的最终回复），不含工具轨迹。
  aiHistory = v215HistoryPrune(aiHistory, AI_HISTORY_MAX_MSGS);
  const messages = [
    { role: 'system', content: sys },
    ...aiHistory.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userText },
  ];
  try {
    // v2.17：第 3 参 = 工具开关（「联网查资料」开着才下发；关着传 undefined → 与旧行为逐字节等价）
    const res = await window.api.aiChat(aiBusyReqId, messages, aiChatOpts());
    aiStreamHandler = null;
    if (!res || !res.ok) {
      // v2.8 S2：主动中止（关面板 / 点停止 → code 1007「已中止生成」）静默收尾为中性气泡，
      // 不写 red 条 —— 否则用户「关掉再打开」会看到上一次中止的残留红字。
      if (myReqId === aiAbortedReqId || (res && res.code === 1007)) {
        bubble.className = 'ai-msg assistant';
        bubble.textContent = '（已停止生成）';
        return;
      }
      bubble.className = 'ai-msg error';
      bubble.textContent = (res && res.error) || '请求失败';
      return;
    }
    const text = res.text || acc;
    bubble.className = 'ai-msg assistant';
    bubble.textContent = text || '（AI 返回了空内容）';
    if (text) {
      // v2.15 第 2 件：**成功才累积**历史（失败 / 中止不进历史）；只记最终文本
      aiHistory.push({ role: 'user', content: userText });
      aiHistory.push({ role: 'assistant', content: text });
      aiHistory = v215HistoryPrune(aiHistory, AI_HISTORY_MAX_MSGS);
      // v2.19 A 批B：构造/续写会话（内存同步）+ 异步落主进程（**不 await** —— 热路径不阻塞上屏；失败静默）
      aiChatLogPersist(aiChatLogTouch(aiHistory, currentRel, AI_HISTORY_MAX_MSGS));
      // v2.17：开启「直接写入」且非只读作用域 → 免确认直接落文档（与原文无差异时仍出卡片，不出写入钮）
      // v2.18 M4：非直写 + 非只读 + 有差异 → 走内联审阅态（reviewEnter），不再只出聊天流卡片；
      //   只读作用域 / 无差异仍走 aiAppendDiff（本批不退役 .ai-diff 卡片）
      // v2.19 B8-c：直写**仅当编辑动作**（editIntent = kind 非空）—— 自由输入即使开关开也强制走审阅。
      if (!s.readonly && editIntent && aiDirectWriteOn() && !aiDiffIsSame(s.text, text)) {
        aiWriteEditor(text, 'replace', s.selected);
        aiAppendBubble('note', '已按「直接写入」落文档（编辑指令 · 替换全文）' + (s.selected ? '：替换选区' : ''));
      } else if (!s.readonly && !aiDiffIsSame(s.text, text) && reviewEnter(s.text, text, s)) {
        // v2.18 M4：进入内联审阅态（文档内逐块裁决）
        aiAppendBubble('note', 'AI 变更已进入内联审阅态 · 在文档上方逐块确认 / 放弃'
          + (!editIntent && aiDirectWriteOn() ? '（自由输入不走直写，已进入审阅）' : ''));
      } else {
        aiAppendDiff(s.text, text, s);
      }
      // v2.9 P4（块 A §A2）：结果落定 → 从气泡顶边上浮；**只在成功路径**（失败/中止不给庆祝性粒子）
      try {
        const br = bubble.getBoundingClientRect();
        if (br && br.height) FX.aiOut(br.left + br.width / 2, br.top);
      } catch (_) {}
    }
  } catch (err) {
    // v2.8 S2：中止也可能以 reject 形式到达 —— 同样中性收尾
    if (myReqId === aiAbortedReqId) {
      bubble.className = 'ai-msg assistant';
      bubble.textContent = '（已停止生成）';
      return;
    }
    bubble.className = 'ai-msg error';
    bubble.textContent = '请求异常：' + ((err && err.message) || String(err));
  } finally {
    aiStreamHandler = null;
    aiToolEndRound(); // v2.13 M2.3b：清工具 handler / 锚点，并关掉可能在途的审批层（收尾不留浮层）
    aiBusyReqId = '';
    setAiBusy(false);
  }
}
function aiField(label, inputEl, hint) {
  const d = document.createElement('div');
  d.style.cssText = 'margin-bottom:12px;';
  const l = document.createElement('div');
  l.textContent = label;
  l.style.cssText = 'font-size:11px;color:var(--text-dim);margin-bottom:4px;';
  inputEl.style.cssText = 'width:100%;box-sizing:border-box;';
  d.appendChild(l);
  d.appendChild(inputEl);
  // v2.15 M1：把 label / hint 挂到 input 上，供「服务商预设」联动（Ollama 可选态 / 错误态）就改
  inputEl.__labelEl = l;
  if (hint) {
    const h = document.createElement('div');
    h.className = 'ai-field-hint';
    h.textContent = hint;
    d.appendChild(h);
    inputEl.__hintEl = h;
  }
  return d;
}
async function openAiConfig() {
  await loadAiConfig();
  const providers = await loadAiProviders(); // 失败 → [] + aiProvidersErr（下方给可读提示，不阻塞其余字段）

  const wrap = document.createElement('div');
  const iBase = document.createElement('input');
  iBase.type = 'text';
  iBase.value = aiCfg.baseUrl || '';
  iBase.placeholder = 'https://api.deepseek.com';
  const iModel = document.createElement('input');
  iModel.type = 'text';
  iModel.value = aiCfg.model || '';
  iModel.placeholder = 'deepseek-chat';
  const iKey = document.createElement('input');
  iKey.type = 'password';
  iKey.placeholder = aiCfg.hasKey ? ('已配置（尾号 ' + aiCfg.keyTail + '），留空则保持不变') : 'sk-…';
  const fBase = aiField('接口地址 baseURL', iBase, '填到 /v1 或直接填完整地址都行，会自动补 /v1/chat/completions');
  const fModel = aiField('模型名', iModel, '例：deepseek-chat / gpt-4o-mini / qwen2.5:7b（本地 Ollama）');
  const fKey = aiField('ApiKey', iKey, '加密存本机（Windows DPAPI），不明文落盘、不回显、不回传界面');

  // ---- v2.15 M1：服务商预设下拉（置顶；数据源 = ai:providers，渲染层不硬编码预设表）----
  const selWrap = document.createElement('div');
  selWrap.style.cssText = 'margin-bottom:12px;';
  const selLabel = document.createElement('div');
  selLabel.textContent = '服务商预设';
  selLabel.style.cssText = 'font-size:11px;color:var(--text-dim);margin-bottom:4px;';
  const sel = document.createElement('select');
  sel.id = 'ai-provider-sel';
  sel.title = '选一个预设自动填好接口地址（只填空值，不覆盖你手填的内容）';
  const selHint = document.createElement('div');
  selHint.className = 'ai-field-hint';
  selWrap.appendChild(selLabel);
  selWrap.appendChild(sel);
  selWrap.appendChild(selHint);
  if (!providers.length) {
    sel.disabled = true;
    selHint.className = 'ai-field-hint is-error';
    selHint.textContent = (aiProvidersErr || '未获取到服务商列表') + '，请手动填写下面的接口地址与模型名';
  } else {
    providers.forEach(function (p) {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.label || p.id;
      sel.appendChild(o);
    });
  }

  // ---- 面板内联确认条（零 openModal；默认焦点落「取消」，承 v2.13 deny-by-default）----
  function inlineConfirm(text, okText, okDanger, onOk) {
    const bar = document.createElement('div');
    bar.className = 'ai-inline-confirm';
    const t = document.createElement('span');
    t.className = 'confirm-text';
    t.textContent = text;
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'link-btn' + (okDanger ? ' danger' : '');
    okBtn.textContent = okText;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'link-btn';
    cancel.textContent = '取消';
    okBtn.addEventListener('click', function () { onOk(); bar.remove(); });
    cancel.addEventListener('click', function () { bar.remove(); });
    bar.appendChild(t);
    bar.appendChild(okBtn);
    bar.appendChild(cancel);
    setTimeout(function () { try { cancel.focus(); } catch (_) { /* 元素可能已卸载；焦点失败不阻断确认条逻辑 */ } }, 0); // 默认焦点 = 取消
    return bar;
  }

  // ---- ApiKey 三通道可选态（Ollama 免 key：明示可留空，**不置灰、不禁用**）----
  function renderKeyAffordance(keyRequired) {
    if (iKey.__labelEl) iKey.__labelEl.textContent = keyRequired ? 'ApiKey' : 'ApiKey（可选）';
    if (keyRequired) {
      iKey.placeholder = aiCfg.hasKey ? ('已配置（尾号 ' + aiCfg.keyTail + '），留空则保持不变') : 'sk-…';
      if (iKey.__hintEl) {
        iKey.__hintEl.className = 'ai-field-hint';
        iKey.__hintEl.textContent = '加密存本机（Windows DPAPI），不明文落盘、不回显、不回传界面';
      }
    } else {
      iKey.placeholder = '本地 Ollama 通常无需 Key，可留空';
      if (iKey.__hintEl) {
        iKey.__hintEl.className = 'ai-field-hint';
        iKey.__hintEl.textContent = '本地端点（localhost）一般不需要 Key；若你用了带鉴权的反代，也可照常填写';
      }
    }
  }

  // ---- 点选预设：只填空值、不覆盖（铁律 8）；模型名只换 placeholder，永不写真值 ----
  function applyProvider(id) {
    const dec = v215PresetDecision(providers, iBase.value, id);
    if (!dec.ok) {
      selHint.className = 'ai-field-hint is-error';
      selHint.textContent = dec.error;
      return;
    }
    if (dec.action === 'write' || dec.action === 'replace') {
      iBase.value = dec.baseUrlValue;
      selHint.className = 'ai-field-hint';
      selHint.textContent = '';
    } else {
      // keep：绝不覆盖用户手填值，只给内联「改为推荐值」
      selHint.className = 'ai-field-hint';
      selHint.textContent = '已自定义地址，未随预设覆盖　';
      if (dec.recommended) {
        const act = document.createElement('button');
        act.type = 'button';
        act.className = 'link-btn';
        act.textContent = '改为推荐值（' + dec.recommended + '）';
        act.addEventListener('click', function () {
          iBase.value = dec.recommended;
          selHint.className = 'ai-field-hint';
          selHint.textContent = '';
          syncClear();
        });
        selHint.appendChild(act);
      }
    }
    iModel.placeholder = dec.modelPlaceholder || 'deepseek-chat';
    renderKeyAffordance(dec.keyRequired);
    syncClear();
  }
  sel.addEventListener('change', function () { applyProvider(sel.value); });

  // ---- 初始回显：命中预设则高亮，未命中 → 自定义（只设 placeholder / 可选态，不触发覆盖提示）----
  function pickInitialProviderId() {
    if (aiCfg.provider && providers.some(function (p) { return p.id === aiCfg.provider; })) return aiCfg.provider;
    const b = String(iBase.value || '').trim().replace(/\/+$/, '');
    const hit = b === '' ? null : providers.find(function (p) {
      return p.baseUrl && String(p.baseUrl).replace(/\/+$/, '') === b;
    });
    if (hit) return hit.id;
    if (providers.some(function (p) { return p.id === 'custom'; })) return 'custom';
    return providers.length ? providers[0].id : '';
  }

  // ---- 「清空地址」内联入口 + 内联确认（§A6；破坏性动作零 openModal）----
  const clearRow = document.createElement('div');
  clearRow.className = 'ai-field-hint';
  const clearLink = document.createElement('button');
  clearLink.type = 'button';
  clearLink.className = 'link-btn';
  clearLink.textContent = '清空地址';
  clearLink.addEventListener('click', function () {
    if (!iBase.value.trim()) return;
    clearRow.appendChild(inlineConfirm('将清空已填的接口地址，确定？', '清空', false, function () {
      iBase.value = '';
      selHint.className = 'ai-field-hint';
      selHint.textContent = '';
      syncClear();
    }));
  });
  clearRow.appendChild(clearLink);
  function syncClear() { clearRow.style.display = iBase.value.trim() ? '' : 'none'; }
  iBase.addEventListener('input', syncClear);

  wrap.appendChild(selWrap);
  wrap.appendChild(fBase);
  wrap.appendChild(clearRow);
  wrap.appendChild(fModel);
  wrap.appendChild(fKey);

  if (providers.length) {
    sel.value = pickInitialProviderId();
    const ip = providers.find(function (p) { return p.id === sel.value; });
    if (ip) {
      iModel.placeholder = ip.modelHint || iModel.placeholder;
      renderKeyAffordance(ip.keyRequired !== false);
    }
  } else {
    renderKeyAffordance(aiCfg.keyRequired !== false);
  }
  syncClear();

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:10px;margin-top:4px;';
  const btnTest = document.createElement('button');
  btnTest.type = 'button';
  btnTest.textContent = '测试连接';
  const tip = document.createElement('span');
  tip.style.cssText = 'font-size:11px;color:var(--text-dim);';
  row.appendChild(btnTest);
  row.appendChild(tip);
  wrap.appendChild(row);

  // 保存失败时把错误落到对应输入框（形 + 文，零弹层；§A5 错误态）
  function markFieldError(errText) {
    const t = String(errText || '');
    iBase.style.borderColor = '';
    iKey.style.borderColor = '';
    if (/ApiKey|Key|鉴权|密钥|加密/i.test(t)) iKey.style.borderColor = 'var(--danger)';
    else if (/地址|baseURL|接口/i.test(t)) iBase.style.borderColor = 'var(--danger)';
    else iKey.style.borderColor = 'var(--danger)';
  }
  iBase.addEventListener('input', function () { iBase.style.borderColor = ''; });
  iKey.addEventListener('input', function () { iKey.style.borderColor = ''; });

  const saveNow = async () => {
    const patch = { provider: sel.value, baseUrl: iBase.value.trim(), model: iModel.value.trim() };
    if (iKey.value.trim()) patch.apiKey = iKey.value.trim();
    const r = await window.api.aiSetConfig(patch);
    if (r && r.ok) { aiCfg = Object.assign(aiCfg, r.config); renderAiModel(); }
    else markFieldError(r && r.error);
    return r;
  };
  btnTest.addEventListener('click', async () => {
    tip.style.color = 'var(--text-dim)';
    tip.textContent = '保存中…';
    const s = await saveNow();
    if (!s || !s.ok) {
      tip.style.color = 'var(--danger)';
      tip.textContent = (s && s.error) || '保存失败';
      return;
    }
    tip.textContent = '测试中…';
    const r = await window.api.aiTest();
    if (r && r.ok) { tip.style.color = 'var(--accent)'; tip.textContent = '连接正常（模型：' + r.model + '）'; }
    else { tip.style.color = 'var(--danger)'; tip.textContent = (r && r.error) || '测试失败'; }
  });

  openModal({
    title: 'AI 设置',
    message: '支持一切 OpenAI 兼容端点：选一个服务商预设，或手动填 baseURL + 模型名 + ApiKey（本地模型免 Key）。',
    size: 'l',
    body: wrap,
    okText: '保存',
    onOk: async () => {
      const r = await saveNow();
      if (!r || !r.ok) { toast((r && r.error) || '保存失败', true); return false; }
      aiLogEmpty();
      syncAiEntry(); // v2.9 P4-B：配置齐备后摘掉顶栏「未配置」角标
      toast('AI 设置已保存');
      return true;
    },
  });
}
try {
  if (window.api && typeof window.api.onAiStream === 'function') {
    window.api.onAiStream((d) => { if (aiStreamHandler) aiStreamHandler(d); });
  }
} catch (_) {}
// v2.13 M2.3b：ai:tool 事件注册（主→渲独立通道；ipcRenderer.on 不计入 main.js 的 ipcMain.handle 数）
//   与 ai:stream 同款：常驻转发到模块级 aiToolHandler，实际归属由 runAi / runAiNewDoc 在请求存活期赋值。
try {
  if (window.api && typeof window.api.onAiTool === 'function') {
    window.api.onAiTool((d) => { if (aiToolHandler) aiToolHandler(d); });
  }
} catch (_) {}
// v2.16 M4-4：`#btn-ai`（条内 AI 钮）已随 #syntax-bar 取消 —— 等价入口为 Ctrl+Shift+A（toggleAiPane）。
// v2.19 B-批1 B4：顶栏常驻 AI 入口 #btn-ai-topbar 及其「未配置 → 开面板并弹配置区」的引导分支已退役；
//   AI 入口改由 AI 面板折叠态 rail #ai-rail-ai（展开 AI 栏）+ Ctrl+Shift+A + 命令面板 'ai' 项三重承接。
// v2.16 M5-b1：头部第三钮 ×（#ai-close）退役 → 「折叠成图标条」（设计规范 §3.1/§3.2）。
//   全隐藏入口 = #ai-rail-ai / Ctrl+Shift+A / 命令面板 'ai' 项，头部不再放 ×。
el('ai-collapse').addEventListener('click', () => setAiPaneState('rail'));
// v2.16 M5-b1：48px 图标条（rail 态）入口——主图标 / 展开钮回 expanded；
//   💬 / ⚡ 先回 expanded（对应页签选择属 M5-b2 四页签，本批不做）。
{
  const railAi = el('ai-rail-ai');
  if (railAi) railAi.addEventListener('click', () => setAiPaneState('expanded'));
  const railExpand = el('ai-expand');
  if (railExpand) railExpand.addEventListener('click', () => setAiPaneState('expanded'));
  const railQa = el('ai-rail-qa');
  if (railQa) railQa.addEventListener('click', () => setAiPaneState('expanded'));
  const railQuick = el('ai-rail-quick');
  if (railQuick) railQuick.addEventListener('click', () => setAiPaneState('expanded'));
}
// v2.18 M5（V18-09）：AI 专属工具栏「做壳」—— 展开态右缘活动栏渲染（入口清单见 AI_ACT_ITEMS）
renderAiActs();
// v2.18 M5（V18-04）：工具元数据预热（一次 IPC）；失败静默（各处回退裸 wire 名）
aiToolMetaEnsure();
// v2.16 M5-b1 C3：左缘分隔条拖宽 + 窄窗保护触发链
//   · pointerdown/move/up 挂 window（指针移出分隔条不丢手势；drag 会话状态短路空闲期）
//   · resize 触发窄窗重判（applyAiNarrow 自身在「实际变化」时才补触发图表重排）
{
  const divider = el('ai-dock-divider');
  if (divider) {
    divider.addEventListener('pointerdown', onAiDividerDown);
    window.addEventListener('pointermove', onAiDividerMove);
    window.addEventListener('pointerup', onAiDividerUp);
    window.addEventListener('pointercancel', onAiDividerUp);
  }
  window.addEventListener('resize', applyAiNarrow);
}
el('ai-cfg').addEventListener('click', (e) => { e.stopPropagation(); openAiConfig(); });
// v2.15 第 2 件：新会话 —— 清空内存会话历史 + 清空日志区（回到空态提示），不动文档
// v2.17：先把当前会话结档（本轮起已逐轮落本地历史，此处只切新会话），历史仍可在「⟲ 历史会话」回看
el('ai-new-chat').addEventListener('click', (e) => {
  e.stopPropagation();
  aiChatLogNewSession();
  aiHistoryClear();
  aiLogEmpty();
  toast('已开启新会话');
});
// v2.17：历史会话回看（列表 → 查看全文 / 继续此会话 / 删除；最多 30 个）
const aiHistoryBtnEl = el('ai-history');
if (aiHistoryBtnEl) aiHistoryBtnEl.addEventListener('click', (e) => { e.stopPropagation(); openAiChatHistory(); });
// v2.17：直接写入开关（默认关；勾选即持久化到 settings.aiDirectWrite）
const aiDirectCb = el('ai-direct-write');
if (aiDirectCb) {
  aiDirectCb.checked = aiDirectWriteOn();
  aiDirectCb.addEventListener('change', () => {
    persist({ aiDirectWrite: aiDirectCb.checked === true });
    // v2.18 M4：语义升级 —— 关（默认）= 文档内审阅态（逐块确认/放弃）；开 = 跳过审阅直接落盘（仍留快照可回滚）
    toast(aiDirectCb.checked
      ? '已开启「直接写入」：AI 结果跳过审阅直接落盘（写盘前自动留快照，可在版本历史回滚）'
      : '已关闭「直接写入」：AI 结果进入文档内审阅态（逐块确认 / 放弃后再写入）');
  });
}
// v2.17：联网查资料开关（默认关；开启后每轮对话下发热搜 / 抓网页工具，联网动作仍需逐次审批）
const aiNetCb = el('ai-net-tools');
if (aiNetCb) {
  aiNetCb.checked = aiNetToolsOn();
  aiNetCb.addEventListener('change', () => {
    persist({ aiNetTools: aiNetCb.checked === true });
    toast(aiNetCb.checked
      ? '已开启「联网查资料」：AI 可调用热搜 / 抓网页工具（每次联网会先让你确认）'
      : '已关闭「联网查资料」：AI 回到纯文档编辑');
  });
}
el('ai-quick').addEventListener('click', (e) => {
  const b = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
  if (!b) return;
  runAi(b.dataset.act, '');
});
if (aiSendBtn) aiSendBtn.addEventListener('click', () => {
  const raw = aiInputEl.value.trim();
  if (!raw) { toast('先输入指令', true); aiInputEl.focus(); return; }
  // v2.15 第 5 件：`/img 画面描述` 斜杠指令 → 不走普通对话，直接走文生图（块 G）
  const g = v215ParseImgCmd(raw);
  if (g.isImg) {
    if (!g.prompt) { toast('在 /img 后面写一句画面描述，例：/img 一只戴帽子的猫', true); aiInputEl.focus(); return; }
    aiInputEl.value = '';
    updateImgSyntaxHint();
    runAiGenImage(g.prompt);
    return;
  }
  aiInputEl.value = '';
  updateImgSyntaxHint();
  runAi('', raw);
});
if (aiStopBtn) aiStopBtn.addEventListener('click', async () => {
  if (!aiBusyReqId) return;
  // v2.8 S2：点「停止」同属用户主动中止 —— 与关面板同一收尾口径（记 reqId → 中性态不进红条）
  aiAbortedReqId = aiBusyReqId;
  try { await window.api.aiAbort(aiBusyReqId); } catch (_) {}
});
if (aiInputEl) aiInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (aiSendBtn) aiSendBtn.click(); }
});
editorEl.addEventListener('keyup', () => { if (aiPaneEl.classList.contains('open')) renderAiScope(); });
editorEl.addEventListener('mouseup', () => { if (aiPaneEl.classList.contains('open')) renderAiScope(); });

// ==================================================================
// v2.15 M2：「我的指令」自定义 Prompt 模板（数据源 prompts:list / save / delete）
//   UI 纪律（照 UI 规范块 B）：全部**就地展开、零弹层**；危险确认走面板内联确认条（.ai-inline-confirm）；
//   非空输入框**不被覆盖**（替换 / 追加 / 取消，默认焦点取消）；名称 ≤30 / 正文 ≤2000 / 上限 50 前端也校验。
// ==================================================================
let aiPrompts = [];
const AI_PROMPT_NAME_MAX = 30;
const AI_PROMPT_TEXT_MAX = 2000;
const AI_PROMPT_MAX = 50;
/* v2.15_M2_PURE_BEGIN */
// 前端校验（与后端 prompts/index.js 同口径；count = 新增时的现有条数，改名传 0 不触发上限）
function v215PromptGuard(name, text, count) {
  const n = String(name == null ? '' : name).trim();
  const t = String(text == null ? '' : text);
  if (!n) return { ok: false, error: '名称不能为空' };
  if (n.length > 30) return { ok: false, error: '名称最多 30 个字' };
  if (!t.trim()) return { ok: false, error: '内容不能为空' };
  if (t.length > 2000) return { ok: false, error: '正文超 2000 字，请精简' };
  if (Number(count) >= 50) return { ok: false, error: '已达上限 50 条，请先删除一条' };
  return { ok: true, name: n, text: t };
}
// 选择指令时的落点：输入框非空 → 走内联确认条；空 → 直接填入
function v215InsertDecision(curInput) {
  return String(curInput == null ? '' : curInput).trim() ? 'confirm' : 'fill';
}
/* v2.15_M2_PURE_END */

const aiPromptSel = el('ai-my-prompt-sel');
const aiPromptMgrEl = el('ai-prompt-mgr');
const aiPromptSaveBtn = el('ai-prompt-save');
const aiPromptSaveForm = el('ai-prompt-save-form');
const aiPromptManageBtn = el('ai-prompt-manage');

async function loadPrompts() {
  try {
    const r = await window.api.promptsList();
    if (r && r.ok && Array.isArray(r.prompts)) aiPrompts = r.prompts;
    else if (r && r.ok === false) { aiPrompts = []; toast('读取指令失败：' + (r.error || '未知错误'), true); }
    else aiPrompts = [];
  } catch (e) {
    aiPrompts = [];
    toast('读取指令失败：' + ((e && e.message) || String(e)), true);
  }
  renderPromptSelect();
  if (aiPromptMgrEl && !aiPromptMgrEl.classList.contains('hidden')) renderPromptMgr();
  return aiPrompts;
}
function syncPromptSaveBtn() {
  if (!aiPromptSaveBtn) return;
  const full = aiPrompts.length >= AI_PROMPT_MAX;
  const empty = !(aiInputEl && aiInputEl.value.trim());
  aiPromptSaveBtn.disabled = full || empty;
  aiPromptSaveBtn.title = full ? '最多 50 条，请先删除一条' : (empty ? '先在输入框写点内容' : '把当前输入框内容存为指令');
}
function renderPromptSelect() {
  if (!aiPromptSel) return;
  aiPromptSel.innerHTML = '';
  if (!aiPrompts.length) {
    const o = document.createElement('option');
    o.textContent = '（暂无指令）';
    o.disabled = true;
    o.selected = true;
    aiPromptSel.appendChild(o);
    aiPromptSel.disabled = true;
  } else {
    aiPromptSel.disabled = false;
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = '选择一条指令…';
    aiPromptSel.appendChild(ph);
    aiPrompts.forEach((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      aiPromptSel.appendChild(o);
    });
    aiPromptSel.value = '';
  }
  syncPromptSaveBtn();
}
function removePromptInsertBar() {
  const b = document.getElementById('ai-prompt-insert-bar');
  if (b) b.remove();
}
function placePromptInsertBar(bar) {
  const row = el('ai-prompt-row');
  if (row && row.parentNode) row.parentNode.insertBefore(bar, row.nextSibling);
  else if (aiPromptSaveForm && aiPromptSaveForm.parentNode) aiPromptSaveForm.parentNode.appendChild(bar);
}
function insertPromptText(text) {
  if (!aiInputEl) return;
  aiInputEl.value = text;
  try { aiInputEl.selectionStart = aiInputEl.selectionEnd = aiInputEl.value.length; } catch (_) { /* textarea 定位失败不阻断 */ }
  aiInputEl.focus();
  syncPromptSaveBtn();
}
// 非空输入框 → 内联确认条（替换 / 追加 / 取消），默认焦点取消（零覆盖、零弹层）
function showPromptInsertConfirm(text) {
  removePromptInsertBar();
  const bar = document.createElement('div');
  bar.className = 'ai-inline-confirm';
  bar.id = 'ai-prompt-insert-bar';
  const t = document.createElement('span');
  t.className = 'confirm-text';
  t.textContent = '输入框已有内容';
  const bRep = document.createElement('button');
  bRep.type = 'button'; bRep.className = 'link-btn'; bRep.textContent = '替换';
  const bApp = document.createElement('button');
  bApp.type = 'button'; bApp.className = 'link-btn'; bApp.textContent = '追加到末尾';
  const bCan = document.createElement('button');
  bCan.type = 'button'; bCan.className = 'link-btn'; bCan.textContent = '取消';
  bRep.addEventListener('click', function () { insertPromptText(text); removePromptInsertBar(); });
  bApp.addEventListener('click', function () {
    if (aiInputEl) { aiInputEl.value = (aiInputEl.value || '') + '\n' + text; aiInputEl.focus(); syncPromptSaveBtn(); }
    removePromptInsertBar();
  });
  bCan.addEventListener('click', removePromptInsertBar);
  bar.appendChild(t); bar.appendChild(bRep); bar.appendChild(bApp); bar.appendChild(bCan);
  placePromptInsertBar(bar);
  setTimeout(function () { try { bCan.focus(); } catch (_) { /* 焦点失败不阻断 */ } }, 0);
}
function applyPromptPick(text) {
  if (v215InsertDecision(aiInputEl ? aiInputEl.value : '') === 'fill') { insertPromptText(text); return; }
  showPromptInsertConfirm(text);
}
function closePromptSaveForm() {
  if (!aiPromptSaveForm) return;
  aiPromptSaveForm.classList.add('hidden');
  aiPromptSaveForm.innerHTML = '';
  aiPromptSaveForm.__refresh = null;
}
async function savePrompt(input) {
  try {
    const r = await window.api.promptsSave(input);
    if (!r || !r.ok) { toast('保存失败：' + ((r && r.error) || '未知错误'), true); return; }
    if (Array.isArray(r.prompts)) aiPrompts = r.prompts; else await loadPrompts();
    renderPromptSelect();
    if (aiPromptMgrEl && !aiPromptMgrEl.classList.contains('hidden')) renderPromptMgr();
    closePromptSaveForm();
    toast('已保存指令「' + ((r.prompt && r.prompt.name) || input.name) + '」');
  } catch (e) {
    toast('保存失败：' + ((e && e.message) || String(e)), true);
  }
}
// 保存入口：[＋ 存为指令] → 就地展开（零弹层）
function openPromptSaveForm() {
  if (!aiPromptSaveForm) return;
  if (!aiInputEl || !aiInputEl.value.trim()) { toast('先在输入框写点内容', true); return; }
  if (aiPrompts.length >= AI_PROMPT_MAX) { toast('最多 50 条，请先删除一条', true); return; }
  aiPromptSaveForm.innerHTML = '';
  aiPromptSaveForm.classList.remove('hidden');

  const row1 = document.createElement('div'); row1.className = 'ai-p-form-row';
  const name = document.createElement('input');
  name.type = 'text'; name.maxLength = AI_PROMPT_NAME_MAX; name.placeholder = '指令名称（≤30 字）';
  const cnt = document.createElement('span'); cnt.className = 'ai-prompt-count';
  row1.appendChild(name); row1.appendChild(cnt);

  const row2 = document.createElement('div'); row2.className = 'ai-p-form-row';
  const bodyCnt = document.createElement('span'); bodyCnt.className = 'ai-prompt-count';
  row2.appendChild(bodyCnt);

  const row3 = document.createElement('div'); row3.className = 'ai-p-form-row';
  const okBtn = document.createElement('button');
  okBtn.type = 'button'; okBtn.className = 'primary'; okBtn.textContent = '保存';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button'; cancelBtn.className = 'link-btn'; cancelBtn.textContent = '取消';
  row3.appendChild(okBtn); row3.appendChild(cancelBtn);

  aiPromptSaveForm.appendChild(row1);
  aiPromptSaveForm.appendChild(row2);
  aiPromptSaveForm.appendChild(row3);

  const refresh = function () {
    const text = aiInputEl ? (aiInputEl.value || '') : '';
    cnt.textContent = name.value.length + '/' + AI_PROMPT_NAME_MAX;
    cnt.className = 'ai-prompt-count' + (name.value.length >= AI_PROMPT_NAME_MAX ? ' is-warn' : '');
    bodyCnt.textContent = '正文取自输入框 · ' + text.length + '/' + AI_PROMPT_TEXT_MAX;
    bodyCnt.className = 'ai-prompt-count' + (text.length > AI_PROMPT_TEXT_MAX ? ' is-error' : '');
    const g = v215PromptGuard(name.value, text, aiPrompts.length);
    okBtn.disabled = !g.ok;
    okBtn.title = g.ok ? '' : g.error;
  };
  aiPromptSaveForm.__refresh = refresh;
  name.addEventListener('input', refresh);
  cancelBtn.addEventListener('click', closePromptSaveForm);
  okBtn.addEventListener('click', async function () {
    const text = aiInputEl ? (aiInputEl.value || '') : '';
    const g = v215PromptGuard(name.value, text, aiPrompts.length);
    if (!g.ok) { toast(g.error, true); return; }
    await savePrompt({ name: g.name, text: g.text });
  });
  refresh();
  name.focus();
}
// 管理区（不是弹层）：行内改名 / 删除（删除走内联确认）
function renderPromptMgr() {
  if (!aiPromptMgrEl) return;
  aiPromptMgrEl.innerHTML = '';
  if (!aiPrompts.length) {
    const e = document.createElement('div');
    e.className = 'ai-prompt-empty';
    e.textContent = '还没有保存的指令。在输入框写好常用提示词，点「＋ 存为指令」即可。';
    aiPromptMgrEl.appendChild(e);
    return;
  }
  aiPrompts.forEach(function (p) {
    const wrap = document.createElement('div');
    const item = document.createElement('div');
    item.className = 'ai-prompt-item';
    const nm = document.createElement('span');
    nm.className = 'ai-prompt-name';
    nm.textContent = p.name;
    nm.title = p.name;
    const renameBtn = document.createElement('button');
    renameBtn.type = 'button'; renameBtn.className = 'link-btn'; renameBtn.textContent = '改名';
    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'link-btn danger'; delBtn.textContent = '删除';
    item.appendChild(nm); item.appendChild(renameBtn); item.appendChild(delBtn);
    wrap.appendChild(item);
    renameBtn.addEventListener('click', function () { inlineRename(item, p); });
    delBtn.addEventListener('click', function () { inlineDelete(wrap, p); });
    aiPromptMgrEl.appendChild(wrap);
  });
}
function inlineRename(item, p) {
  item.innerHTML = '';
  const inp = document.createElement('input');
  inp.type = 'text'; inp.maxLength = AI_PROMPT_NAME_MAX; inp.value = p.name;
  const cnt = document.createElement('span'); cnt.className = 'ai-prompt-count';
  const okB = document.createElement('button');
  okB.type = 'button'; okB.className = 'link-btn'; okB.textContent = '确定';
  const canB = document.createElement('button');
  canB.type = 'button'; canB.className = 'link-btn'; canB.textContent = '取消';
  item.appendChild(inp); item.appendChild(cnt); item.appendChild(okB); item.appendChild(canB);
  const refresh = function () {
    cnt.textContent = inp.value.length + '/' + AI_PROMPT_NAME_MAX;
    const g = v215PromptGuard(inp.value, p.text, 0);
    okB.disabled = !g.ok;
    okB.title = g.ok ? '' : g.error;
  };
  inp.addEventListener('input', refresh);
  inp.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); okB.click(); }
    else if (e.key === 'Escape') { e.preventDefault(); canB.click(); }
  });
  okB.addEventListener('click', async function () {
    const g = v215PromptGuard(inp.value, p.text, 0);
    if (!g.ok) { toast(g.error, true); return; }
    await savePrompt({ id: p.id, name: g.name, text: p.text });
  });
  canB.addEventListener('click', renderPromptMgr);
  refresh();
  inp.focus();
}
function inlineDelete(wrap, p) {
  const exist = wrap.querySelector('.ai-inline-confirm');
  if (exist) exist.remove();
  const bar = document.createElement('div');
  bar.className = 'ai-inline-confirm';
  const t = document.createElement('span');
  t.className = 'confirm-text';
  t.textContent = '删除指令「' + p.name + '」？不可恢复。';
  const okB = document.createElement('button');
  okB.type = 'button'; okB.className = 'link-btn danger'; okB.textContent = '删除';
  const canB = document.createElement('button');
  canB.type = 'button'; canB.className = 'link-btn'; canB.textContent = '取消';
  okB.addEventListener('click', async function () {
    try {
      const r = await window.api.promptsDelete({ id: p.id });
      if (!r || !r.ok) { toast('删除失败：' + ((r && r.error) || '未知错误'), true); return; }
      if (Array.isArray(r.prompts)) aiPrompts = r.prompts; else await loadPrompts();
      renderPromptSelect();
      renderPromptMgr();
      toast('已删除指令「' + p.name + '」');
    } catch (e) {
      toast('删除失败：' + ((e && e.message) || String(e)), true);
    }
  });
  canB.addEventListener('click', function () { bar.remove(); });
  bar.appendChild(t); bar.appendChild(okB); bar.appendChild(canB);
  wrap.appendChild(bar);
  setTimeout(function () { try { canB.focus(); } catch (_) { /* 焦点失败不阻断 */ } }, 0);
}
function togglePromptMgr() {
  if (!aiPromptMgrEl) return;
  const nowHidden = aiPromptMgrEl.classList.toggle('hidden');
  if (!nowHidden) loadPrompts();
}
if (aiPromptSel) aiPromptSel.addEventListener('change', function () {
  const id = aiPromptSel.value;
  if (!id) return;
  const p = aiPrompts.find(function (x) { return x && x.id === id; });
  if (p) applyPromptPick(p.text);
  aiPromptSel.value = '';
});
if (aiPromptSaveBtn) aiPromptSaveBtn.addEventListener('click', openPromptSaveForm);
if (aiPromptManageBtn) aiPromptManageBtn.addEventListener('click', togglePromptMgr);
if (aiInputEl) aiInputEl.addEventListener('input', function () {
  syncPromptSaveBtn();
  updateImgSyntaxHint(); // v2.15 第 5 件：`/img` 行内提示跟随输入框内容（块 G2）
  if (aiPromptSaveForm && typeof aiPromptSaveForm.__refresh === 'function') aiPromptSaveForm.__refresh();
});
if (window.api && typeof window.api.promptsList === 'function') loadPrompts(); // 启动拉一次；失败不崩


// ==================================================================
// v2.15 M4：OCR 图片识别 + 文生图 `/img`（数据源 ai:ocr / ai:image；UI 规范块 G）
//   ① 图片右键「识别文字」：落在 AI 分组（.ctx-group-label）内、与图床项同组，不顶掉图床；
//   ② `/img 画面描述` 在 AI 输入框发送 → **不走普通对话**，生成配图 → 存库内 assets → 插入 ![](相对路径)；
//   ③ 未配置 = 灰置 + 可执行引导（块 G3「缺什么 + 去哪配 + 配什么」），绝不静默隐藏（铁律 10）。
//   纪律：渲染层零 fs / 不新增 IPC / 不新造浮层（复用 AI 面板 #syntax-img-hint 与既有右键菜单）。
// ==================================================================
/* v2.15_M4_PURE_BEGIN */
// `/img` 前缀解析：命中 → { isImg:true, prompt }（prompt 为前缀后的全部文字，可含空格/换行）；
//   否则 → { isImg:false, prompt:'' }。纯逻辑：供门禁 new Function 抽取真跑。
function v215ParseImgCmd(text) {
  const t = String(text == null ? '' : text).trim();
  const m = /^\/img(?:[ \t]+([\s\S]*))?$/i.exec(t);
  if (!m) return { isImg: false, prompt: '' };
  return { isImg: true, prompt: (m[1] || '').trim() };
}
// 「文档相对路径」→「库内相对路径」：ai:ocr 的 rel 以**库根**为基准，而正文里存的是文档相对路径。
//   docRel 例 'notes/a.md'，srcRel 例 '../assets/x.png' → 'assets/x.png'。'.' / '..' 段归一，
//   越出库根的多余 '..' 直接丢弃（不产生 '../' 前缀，与后端 safeJoin 的越界拒绝口径一致）。
function v215LibRelFromDoc(docRel, srcRel) {
  const seg = (p) => String(p == null ? '' : p).replace(/\\/g, '/').split('/').filter((x) => x && x !== '.');
  const dir = seg(docRel);
  dir.pop(); // 去掉文件名，留「文档目录」段
  const parts = dir.concat(seg(srcRel));
  const out = [];
  for (const p of parts) {
    if (p === '..') { if (out.length) out.pop(); }
    else out.push(p);
  }
  return out.join('/');
}
/* v2.15_M4_PURE_END */

// 后端 ai:ocr / ai:image 的失败体是 { ok:false, code, error }（不是 sync 的 message 字段），单独取文案
function aiErrText(res) {
  if (!res) return '未知错误';
  return String(res.error || res.message || '未知错误');
}
// 统一落点：编辑态 → 复用既有插入链路 insertText（光标处插入，保留撤销粒度）；
//   非编辑态无法定位光标 → 复制到剪贴板并给编辑模式引导（结果不丢，块 G3 的可执行文案）。
function insertMarkdownOrCopy(md, what) {
  if (isWritable() && cm) { insertText(md); return true; }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(md).then(
        function () { toast(what + '已复制到剪贴板（进入编辑视图 Ctrl+E 后可粘贴）'); },
        function () { toast('请先进入编辑视图（Ctrl+E）再插入' + what, true); }
      );
    } else {
      toast('请先进入编辑视图（Ctrl+E）再插入' + what, true);
    }
  } catch (_) { /* 剪贴板 API 不可用（老内核）：降级为编辑模式引导，不阻断主流程 */ toast('请先进入编辑视图（Ctrl+E）再插入' + what, true); }
  return false;
}

// 文生图 `/img`：生成 → 存库内 assets（主进程不写盘，落盘复用既有 assets:save）→ 插入 ![](相对路径)
let aiImgBusy = false;
async function runAiGenImage(prompt) {
  const p = String(prompt == null ? '' : prompt).trim();
  if (!p) { toast('在 /img 后面写一句画面描述，例：/img 一只戴帽子的猫', true); if (aiInputEl) aiInputEl.focus(); return; }
  if (aiImgBusy) { toast('正在生成配图，请稍候…', true); return; }
  if (!aiReady()) {
    toast('未配置图像生成端点：请先在 AI 设置里填接口地址 / 模型，并换成支持 images 端点的服务（如 OpenAI gpt-image-1）', true);
    openAiConfig();
    return;
  }
  if (!activeLibId) { toast('请先在左侧选择一个文档库', true); return; }
  openAiPane();
  aiImgBusy = true;
  const bubble = aiAppendBubble('assistant pending', '正在生成配图：' + p + ' …');
  try {
    const r = await window.api.aiImage({ prompt: p });
    if (!r || !r.ok) {
      bubble.className = 'ai-msg assistant';
      bubble.textContent = '文生图失败：' + aiErrText(r) + '\n（可在 AI 设置里换成支持 images 端点的服务）';
      return;
    }
    const origName = 'ai-img-' + Date.now() + '.png';
    const s = await window.api.assetsSave({ libraryId: activeLibId, dataUrl: r.dataUrl, origName: origName });
    if (!s || !s.ok || !s.data || !s.data.rel) {
      bubble.className = 'ai-msg assistant';
      bubble.textContent = '配图已生成，但保存到库内 assets 失败：' + aiErrText(s);
      return;
    }
    const rel = relFromDoc(currentRel, s.data.rel);
    const md = '![' + p.slice(0, 40) + '](' + rel + ')';
    const inserted = insertMarkdownOrCopy(md, '配图语法 ');
    bubble.className = 'ai-msg assistant';
    bubble.textContent = '已生成配图并存入库内：' + rel + (inserted ? '（已插入到光标处）' : '');
    if (inserted) toast(s.data.dedup ? '配图已在库内 assets（复用同一图片）' : '配图已保存到库内 assets');
  } catch (e) {
    bubble.className = 'ai-msg assistant';
    bubble.textContent = '文生图出错：' + ((e && e.message) || String(e));
  } finally {
    aiImgBusy = false;
  }
}

// 图片 OCR：识别文字 → 插入光标处。rel 走**库内相对路径**（派单稿口径：ai:ocr 以 {libraryId, rel} 为准）；
//   剪贴板新粘的图尚无库内路径时可传 dataUrl（本菜单场景恒有路径，dataUrl 作兜底）。
async function ocrInlineImage(libRel, dataUrl) {
  if (!aiReady()) {
    toast('需在 AI 设置填入支持视觉的模型（如 gpt-4o / claude）', true);
    openAiConfig();
    return;
  }
  if (!libRel && !dataUrl) { toast('未定位到图片路径，可重新粘贴后再试', true); return; }
  toast('识别中…');
  try {
    const args = dataUrl ? { dataUrl: dataUrl } : { libraryId: activeLibId, rel: libRel };
    const r = await window.api.aiOcr(args);
    if (!r || !r.ok) {
      // 后端已把「模型不支持视觉」等转成中文（ai-ext/index.js describeOcrHttpError）
      toast(aiErrText(r), true);
      openAiConfig(); // 块 G3：失败引导直达设置
      return;
    }
    const text = String(r.text == null ? '' : r.text);
    if (!text.trim()) { toast('未识别到文字', true); return; }
    if (insertMarkdownOrCopy(text, '识别文字 ')) toast('已插入识别到的文字');
  } catch (e) {
    toast('识别失败：' + ((e && e.message) || String(e)), true);
  }
}

// `/img` 行内提示（块 G2）：v2.16 M4-4 起宿主 = AI 面板 #ai-input 上方（原 #syntax-bar 已删）；
//   命令词走 code 口径；未配置整条转灰 + 保留「去 AI 设置」可点。
//   TODO(v2.16 M5)：随 #ai-pane 改 flex 一等栏，本条随之迁入对应页签。
function updateImgSyntaxHint() {
  if (!imgSyntaxHintEl) return;
  const g = v215ParseImgCmd(aiInputEl ? (aiInputEl.value || '') : '');
  if (!g.isImg) { imgSyntaxHintEl.classList.add('hidden'); imgSyntaxHintEl.innerHTML = ''; return; }
  const ready = aiReady();
  imgSyntaxHintEl.classList.toggle('is-warn', !ready);
  imgSyntaxHintEl.classList.remove('hidden');
  imgSyntaxHintEl.innerHTML = '';
  const code = document.createElement('code');
  code.textContent = '/img';
  const txt = document.createElement('span');
  txt.className = 'img-hint-text';
  txt.textContent = ready ? '生成配图：描述你要的画面，Enter 生成' : '未配置图像生成端点';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'link-btn';
  btn.textContent = '去 AI 设置';
  btn.addEventListener('click', (e) => { e.preventDefault(); openAiConfig(); });
  imgSyntaxHintEl.appendChild(code);
  imgSyntaxHintEl.appendChild(txt);
  imgSyntaxHintEl.appendChild(btn);
}


// ==================================================================
// v2.10 四块（A Agent/Skill 库 · B AI 建/删文档 · C 引用注入 · D txt 纯文本）
// 口径（docs/v2.10/v2.10 需求梳理与验收标准.md）：
//   ① UI 只长在 AI 面板内部 + 技能库弹窗 + 确认卡；不动侧栏 / 顶栏 / 悬浮球
//   ② 渲染层零 fs：一切读盘走 IPC（aiAgentsGet / aiRefsRead）
//   ③ ai:chat 契约不变：专家 / 技能 / 引用全部拼成纯文本进 messages
//   ④ 上限各自独立：references 一次 12K 字 / 引用单文件 8K 字（主进程截断）/ 引用总量 24K 字
//   ⑤ 引用列表只存内存：关面板即清空；专家选择持久化 settings.aiAgent
// ==================================================================
const AI_REF_TOTAL_MAX = 24576;      // C3：引用注入总量上限（字）
const AI_AGENT_REF_BUDGET = 12288;   // A4：单次请求 references 注入预算（字）
let aiAgents = [];                   // ai:agents:list → agents[]
let aiSkills = [];                   // ai:agents:list → skills[]
let aiLibExists = false;
let aiAgentSel = (typeof settings.aiAgent === 'string' && settings.aiAgent) || ''; // 持久化选择
let aiMountedSkills = new Set();     // 已挂载 SKILL.md 的 skill rel（会话内）
let aiMountedRefs = new Set();       // 已勾选注入的 reference rel（会话内）
let aiRefs = [];                     // C：引用 chips [{kind:'library',rel,title}|{kind:'local',path,name}]
const charLen = (s) => Array.from(String(s == null ? '' : s)).length;

function clearAiRefs() {
  aiRefs = [];
  renderAiRefsRow();
}
// B：AI 面板「删除文档」禁用态——无当前文档时禁用（验收 8：不出现「点了没反应」）
// v2.18 M11（V18-09 二期）：删除文档入口已从顶排迁入 #ai-acts（AI_ACT_ITEMS 渲染）。
//   禁用态改由 renderAiActs 重建时落的 #ai-act-deldoc（稳定 id）表达；此处按 currentRel 同步它。
//   ★ 只走 getElementById（不用 querySelector）—— v28/v29/v210 的 VM document stub 未实现 querySelector。
function syncAiDocActions() {
  // 顶排旧按钮已删（v2.18 M11）；若其它版本残留则兼容处理
  const legacy = document.getElementById('ai-del-doc');
  if (legacy) legacy.disabled = !currentRel;
  // 活动栏内的删除条目：无当前文档 → 置 disabled（renderAiActs 重建时也读同一标志）
  const act = document.getElementById('ai-act-deldoc');
  if (act) act.disabled = !currentRel;
}

// ---------- 块 A：专家选择器 ----------
async function loadAiAgents() {
  if (!(window.api && typeof window.api.aiAgentsList === 'function')) return;
  try {
    const r = await window.api.aiAgentsList();
    if (r && r.ok) {
      aiLibExists = !!r.exists;
      aiAgents = r.agents || [];
      aiSkills = r.skills || [];
    }
  } catch (_) { /* 老版本主进程无此通道 → 静默保持空列表 */ }
  renderAiAgentSel();
}
function renderAiAgentSel() {
  const sel = document.getElementById('ai-agent-sel');
  if (!sel) return;
  sel.innerHTML = '';
  const opt0 = document.createElement('option');
  opt0.value = '';
  opt0.textContent = '通用助手';
  sel.appendChild(opt0);
  for (const a of aiAgents) {
    const o = document.createElement('option');
    o.value = a.rel;
    let label = a.title || a.name;
    if (a.hostTools && a.hostTools.length) label += '（含不支持的工具指令）';
    if (a.broken || a.frontmatterOk === false) label += '（frontmatter 无法解析）';
    o.textContent = label;
    sel.appendChild(o);
  }
  const hit = aiAgents.some((a) => a.rel === aiAgentSel);
  if (!hit) {
    // 切库后旧专家 rel 失效 → 回通用助手
    if (aiAgentSel) { aiAgentSel = ''; persist({ aiAgent: '' }); }
    // v3.0 批 6a（P-5）：getSceneAgent 的**唯一消费点** —— 场景默认专家（写场景 = 责编）。
    //   ★ 只在「用户没选过」时生效，且只落内存不写 settings：这是「跟随场景的默认」，
    //     用户一旦自己选专家，aiAgentSel 命中 → 上面 hit 分支直接跳过，绝不抢用户的选择。
    const want = String(getSceneAgent(activeLibId) || '').trim();
    if (want) {
      const m = aiAgents.find((a) => String(a.title || '').trim() === want || String(a.name || '').trim() === want);
      if (m) aiAgentSel = m.rel;
    }
  }
  sel.value = aiAgentSel || '';
}
// A4：组装专家 system —— 人设正文全量 + 挂载 SKILL.md 全量 + 勾选 references（预算内注入，超限截断并提示）
async function buildAiAgentContent(notes) {
  if (!aiAgentSel) return null;
  const ag = aiAgents.find((a) => a.rel === aiAgentSel);
  if (!ag) return null;
  let sys = '你现在扮演以下专家，严格按这位专家的人设、语气与工作方式回答用户：\n\n';
  const r = await window.api.aiAgentsGet(ag.rel);
  if (!r || !r.ok) {
    notes.push('专家「' + (ag.title || ag.name) + '」正文读取失败：' + ((r && r.error) || '未知错误') + '，本次使用通用助手');
    return null;
  }
  sys += r.body;
  if (ag.hostTools && ag.hostTools.length) {
    notes.push('专家含 Glean 不支持的工具指令（' + ag.hostTools.join('、') + '），这些指令不会被执行（原文件未改动）');
  }
  let budget = AI_AGENT_REF_BUDGET;
  for (const sk of aiSkills) {
    if (!ag.skills || ag.skills.indexOf(sk.name) < 0) continue;
    if (!aiMountedSkills.has(sk.rel)) continue;
    const sr = await window.api.aiAgentsGet(sk.rel);
    if (sr && sr.ok) sys += '\n\n=== 技能：' + (sk.title || sk.name) + ' ===\n' + sr.body;
    for (const ref of sk.references || []) {
      if (!aiMountedRefs.has(ref.rel)) continue; // 默认不勾，勾选后才进本次请求
      const rr = await window.api.aiAgentsGet(ref.rel);
      if (!rr || !rr.ok) { notes.push('参考资料「' + ref.name + '」读取失败，已跳过'); continue; }
      const len = charLen(rr.body);
      if (budget <= 0) { notes.push('参考资料注入已达一次上限（' + AI_AGENT_REF_BUDGET + ' 字），「' + ref.name + '」未注入'); continue; }
      if (len > budget) {
        sys += '\n\n=== 参考：' + ref.name + '（已截断） ===\n' + Array.from(rr.body).slice(0, budget).join('');
        notes.push('参考资料「' + ref.name + '」超出本次注入预算，已截断到 ' + budget + ' 字');
        budget = 0;
      } else {
        sys += '\n\n=== 参考：' + ref.name + ' ===\n' + rr.body;
        budget -= len;
      }
    }
  }
  return sys;
}

// ---------- 块 C：引用读盘与注入 ----------
async function buildAiRefsContent(notes) {
  if (!aiRefs.length) return null;
  const rels = aiRefs.filter((x) => x.kind === 'library').map((x) => x.rel);
  const paths = aiRefs.filter((x) => x.kind === 'local').map((x) => x.path);
  const r = await window.api.aiRefsRead({ rels, paths });
  if (!r || !r.ok) {
    notes.push('引用文档读取失败：' + ((r && r.error) || '未知错误') + '，本次未注入引用');
    return null;
  }
  const parts = [];
  let total = 0;
  let omitted = 0;
  for (const d of r.docs) {
    const label = d.rel || d.path || '（未知）';
    if (d.error) { notes.push('引用「' + label + '」读取失败：' + d.error); continue; }
    if (total >= AI_REF_TOTAL_MAX) { omitted += 1; continue; }
    let text = d.text || '';
    if (d.truncated) notes.push('引用「' + label + '」超单文件 8K 字上限，已截断');
    const remain = AI_REF_TOTAL_MAX - total;
    if (charLen(text) > remain) {
      text = Array.from(text).slice(0, remain).join('');
      notes.push('引用「' + label + '」超出总量 24K 字上限，已截断');
    }
    parts.push('【引用文档：' + label + '】\n' + text);
    total += charLen(text);
  }
  if (omitted) notes.push('引用总量超 24K 字，已省略 ' + omitted + ' 篇');
  if (!parts.length) return null;
  return '以下是用户引用的文档内容，回答时请参考：\n\n' + parts.join('\n\n');
}

// ---------- 块 A：技能库管理弹窗（列表 + 挂载勾选 + 双击编辑 + 刷新/打开目录/创建骨架） ----------
function aiLibItemHead(title, badges) {
  const head = document.createElement('div');
  head.className = 'li-head';
  const t = document.createElement('span');
  t.className = 'li-title';
  t.textContent = title;
  head.appendChild(t);
  for (const b of badges || []) {
    const s = document.createElement('span');
    s.className = 'ai-lib-badge' + (b.broken ? ' broken' : '');
    s.textContent = b.text;
    s.title = b.title || b.text;
    head.appendChild(s);
  }
  return head;
}
function buildAiLibBody(box) {
  box.innerHTML = '';
  const tip = document.createElement('div');
  tip.className = 'ai-lib-tip';
  tip.textContent = '双击专家 / 技能条目会用编辑器打开（可改可存，无需重启）；勾选技能与参考资料后，下次对话即注入。参考资料默认不注入。';
  box.appendChild(tip);

  const bar = document.createElement('div');
  bar.className = 'ai-lib-toolbar';
  const status = document.createElement('span');
  status.className = 'ai-lib-status';
  const mkBtn = (label, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    bar.appendChild(b);
    return b;
  };
  if (!aiLibExists) {
    status.textContent = '当前库还没有 glean-ai/ 技能库目录。';
    mkBtn('创建技能库', '在库根目录生成 glean-ai/（agents/ + skills/ + README）', async () => {
      const r = await window.api.aiAgentsScaffold();
      if (!r || !r.ok) { toast('创建失败：' + ((r && r.error) || '未知错误'), true); return; }
      toast('技能库骨架已生成（glean-ai/）');
      await loadAiAgents();
      buildAiLibBody(box);
    });
  } else {
    status.textContent = '技能库：glean-ai/（' + aiAgents.length + ' 位专家 · ' + aiSkills.length + ' 项技能）';
    mkBtn('刷新', '重新扫描 glean-ai/（元信息即时更新）', async () => {
      await loadAiAgents();
      buildAiLibBody(box);
      toast('技能库已刷新');
    });
    mkBtn('打开目录', '在资源管理器打开 glean-ai/', async () => {
      const r = await window.api.aiAgentsReveal();
      if (!r || !r.ok) toast((r && r.error) || '打开失败', true);
    });
  }
  bar.appendChild(status);
  box.appendChild(bar);

  if (aiLibExists) {
    // 专家组
    // ★ 路径里的「斜杠紧接星号」写成 \u002f* —— 源码不出现该两字序列，
    //   否则会被本仓库的 stripJs 注释剥离正则（把斜杠紧接星号当作块注释起点）误吞后续大段代码。
    //   textContent 渲染结果与直写斜杠完全一致，用户可见文本零变化。
    const g1 = document.createElement('div');
    g1.className = 'ai-lib-group';
    g1.textContent = '专家（agents\u002f*.md）';
    box.appendChild(g1);
    if (!aiAgents.length) {
      const e = document.createElement('div');
      e.className = 'ai-lib-empty';
      e.textContent = '还没有专家。把 WorkBuddy 专家包的 agents\u002f*.md 放进 glean-ai/agents/ 即可。';
      box.appendChild(e);
    }
    for (const a of aiAgents) {
      const item = document.createElement('div');
      item.className = 'ai-lib-item';
      item.dataset.rel = a.rel;
      const badges = [];
      if (a.broken || a.frontmatterOk === false) {
        badges.push({ text: 'frontmatter 无法解析 · 整篇当正文', broken: true });
      }
      if (a.hostTools && a.hostTools.length) {
        badges.push({ text: '含 Glean 不支持的工具指令：' + a.hostTools.join('、'), title: '原文件不会改动；相关指令在 Glean 中不会执行' });
      }
      if (a.maxTurns) badges.push({ text: 'maxTurns: ' + a.maxTurns, title: '本轮仅展示，不强制执行' });
      item.appendChild(aiLibItemHead(a.title + (a.skills && a.skills.length ? ' · 技能 ' + a.skills.join('/') : ''), badges));
      if (a.description) {
        const d = document.createElement('div');
        d.className = 'li-desc';
        d.textContent = a.description;
        item.appendChild(d);
      }
      const use = document.createElement('label');
      use.className = 'ai-lib-chk';
      const useChk = document.createElement('input');
      useChk.type = 'radio';
      useChk.name = 'ai-lib-use';
      useChk.checked = aiAgentSel === a.rel;
      useChk.addEventListener('change', () => {
        aiAgentSel = useChk.checked ? a.rel : '';
        persist({ aiAgent: aiAgentSel });
        renderAiAgentSel();
        toast(aiAgentSel ? '已选用专家「' + a.title + '」' : '已切回通用助手');
      });
      use.appendChild(useChk);
      use.appendChild(document.createTextNode('设为当前专家'));
      item.appendChild(use);
      item.title = '双击用编辑器打开 ' + a.rel;
      item.addEventListener('dblclick', () => {
        closeModal(null);
        openFile('glean-ai/' + a.rel); // glean-ai/ 在库内，编辑器链路可改可存
      });
      box.appendChild(item);
    }
    // 技能组
    const g2 = document.createElement('div');
    g2.className = 'ai-lib-group';
    g2.textContent = '技能（skills/）';
    box.appendChild(g2);
    if (!aiSkills.length) {
      const e = document.createElement('div');
      e.className = 'ai-lib-empty';
      e.textContent = '还没有技能。每个技能 = glean-ai/skills/<名>/SKILL.md（可选 references/ 参考资料）。';
      box.appendChild(e);
    }
    for (const sk of aiSkills) {
      const item = document.createElement('div');
      item.className = 'ai-lib-item';
      item.dataset.rel = sk.rel;
      const badges = [];
      if (sk.broken) badges.push({ text: '缺少 SKILL.md', broken: true });
      item.appendChild(aiLibItemHead(sk.title || sk.name, badges));
      if (sk.description) {
        const d = document.createElement('div');
        d.className = 'li-desc';
        d.textContent = sk.description;
        item.appendChild(d);
      }
      const refs = sk.references || [];
      if (!sk.broken || refs.length) {
        const wrapChk = document.createElement('div');
        wrapChk.className = 'li-refs';
        if (!sk.broken) {
          const lb = document.createElement('label');
          lb.className = 'ai-lib-chk';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = aiMountedSkills.has(sk.rel);
          chk.addEventListener('change', () => {
            if (chk.checked) aiMountedSkills.add(sk.rel); else aiMountedSkills.delete(sk.rel);
          });
          lb.appendChild(chk);
          lb.appendChild(document.createTextNode('注入 SKILL.md（全量，仅当前专家声明该技能时生效）'));
          wrapChk.appendChild(lb);
        }
        for (const rf of refs) {
          const lb2 = document.createElement('label');
          lb2.className = 'ai-lib-chk';
          const c2 = document.createElement('input');
          c2.type = 'checkbox';
          c2.checked = aiMountedRefs.has(rf.rel);
          c2.addEventListener('change', () => {
            if (c2.checked) aiMountedRefs.add(rf.rel); else aiMountedRefs.delete(rf.rel);
          });
          lb2.appendChild(c2);
          const nm = document.createElement('span');
          nm.className = 'ref-name';
          nm.textContent = '参考：' + rf.name;
          lb2.appendChild(nm);
          wrapChk.appendChild(lb2);
        }
        if (wrapChk.childElementCount) item.appendChild(wrapChk);
      }
      item.title = '双击用编辑器打开 ' + sk.rel;
      item.addEventListener('dblclick', () => {
        closeModal(null);
        openFile('glean-ai/' + sk.rel);
      });
      box.appendChild(item);
    }
  }
}
// ==================================================================
// v2.13 M1.3 · AI 资源面板：三页签容器（Agent / Skill / MCP）
// 契约：docs/v2.13/v2.13 主进程方案（tool use 与 MCP）.md §6.3；UI 规范要点 §D1 / §D5
// 纪律：① 渲染层零 fs（一切 IO 走 window.api.* IPC）
//       ② 不新增 IPC 通道（main.js 有 ipcMain.handle 计数门禁 === 33）
//       ③ DOM 只用既有 id/class；不加第三方库；不新增硬编码色值
//       ④ MCP 页签**单一真源**：一切状态由 aiMcpServerGet/Set 返回的 view 派生，
//          渲染层不维护本地状态副本（写后就地重渲染）
// ==================================================================
let resActiveTab = 'skill';   // 当前激活页签（默认 Skill：保持「点技能库看到的原样」）
let resPanelInited = false;   // 事件只绑一次（节点常驻文档，detach/reattach 不丢监听）
let mcpLastView = null;       // 最近一次 renderMcpPane 的 view（供 [复制 shim] 取全路径）

// 切页签：三 pane 的 hidden + 三 tab 的 aria-selected / tabindex（roving）同步；
// 切到 MCP 时拉最新配置再渲染，避免显示陈旧值。
async function activateResTab(name) {
  const order = ['agent', 'skill', 'mcp'];
  if (order.indexOf(name) < 0) return;
  resActiveTab = name;
  for (const k of order) {
    const tab = el('res-tab-' + k);
    const pane = el('res-pane-' + k);
    const on = k === name;
    if (tab) {
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      tab.classList.toggle('active', on);   // 兼容既有 .active 视觉钩子（UI 侧亦可用 [aria-selected]）
    }
    if (pane) pane.classList.toggle('hidden', !on);
  }
  if (name === 'mcp') await loadMcpPane();
}

// 拉取 MCP 配置并渲染（切到 MCP 页签时调用）
async function loadMcpPane() {
  try {
    const r = await window.api.aiMcpServerGet();
    if (!r || r.ok === false) { toast('读取 MCP 配置失败：' + ((r && r.error) || '未知错误'), true); return; }
    renderMcpPane(r);
  } catch (e) {
    toast('读取 MCP 配置失败：' + ((e && e.message) || e), true);
  }
}

// toolAllow 当前勾选集（写回用）。空数组 = 用户主动全关，**合法状态**，原样提交。
function mcpCheckedTools() {
  return Array.from(document.querySelectorAll('input[data-mcp-tool]'))
    .filter((i) => i.checked)
    .map((i) => i.dataset.mcpTool);
}

// 写回：成功后一律以返回的 config 重渲染；失败给可见提示，不静默吞。
async function mcpSet(patch) {
  try {
    const r = await window.api.aiMcpServerSet(patch);
    if (!r || r.ok === false) { toast('保存 MCP 配置失败：' + ((r && r.error) || '未知错误'), true); return; }
    renderMcpPane(r.config);
  } catch (e) {
    toast('保存 MCP 配置失败：' + ((e && e.message) || e), true);
  }
}

// MCP 页签渲染：一切由 view 派生（单一真源）
function renderMcpPane(view) {
  if (!view) return;
  mcpLastView = view;

  // ① exposed 总闸
  const exposedBtn = el('mcp-exposed');
  if (exposedBtn) {
    const exposed = !!view.exposed;
    exposedBtn.setAttribute('aria-checked', exposed ? 'true' : 'false');
    const onHint = el('mcp-exposed-on');
    const offHint = el('mcp-exposed-off');
    if (onHint) onHint.classList.toggle('hidden', !exposed);
    if (offHint) offHint.classList.toggle('hidden', exposed);
    exposedBtn.setAttribute('aria-describedby', exposed ? 'mcp-exposed-on' : 'mcp-exposed-off');
  }

  // ② autoShim
  const shimBtn = el('mcp-auto-shim');
  if (shimBtn) shimBtn.setAttribute('aria-checked', view.autoShim ? 'true' : 'false');

  // ③ toolAllow → 每个工具 checkbox（6 行静态、顺序已定，只做勾选同步）
  const allow = Array.isArray(view.toolAllow) ? view.toolAllow : [];
  document.querySelectorAll('input[data-mcp-tool]').forEach((inp) => {
    inp.checked = allow.indexOf(inp.dataset.mcpTool) >= 0;
  });

  // ④ allowAppend 独立总闸
  // 由后端 ai:mcp:server:get 直接回传（e120063 已落地该字段，不再是过渡桥接）。
  // 用 !== false 而非 !!：与后端 fail-open 同口径 —— 字段缺失时行为是「允许」而非「禁止」，不误伤写入口。
  const allowAppend = view.allowAppend !== false;
  const apBtn = el('mcp-allow-append');
  if (apBtn) apBtn.setAttribute('aria-checked', allowAppend ? 'true' : 'false');
  // .is-gated 只做视觉降权；toolAllow 与 allowAppend 是两个独立维度 → **不 disabled** 该 checkbox
  const apInput = document.querySelector('input[data-mcp-tool="append_diary"]');
  const apRow = apInput ? apInput.closest('.mcp-tool-row') : null;
  if (apRow) apRow.classList.toggle('is-gated', !allowAppend);

  // ⑤ libraryBinding（name / path / bound===false 时 warning）
  const lb = view.libraryBinding || {};
  const nameEl = el('mcp-lib-name');
  const pathEl = el('mcp-lib-path');
  if (nameEl) nameEl.textContent = lb.name ? String(lb.name) : '—';
  if (pathEl) pathEl.textContent = lb.path ? String(lb.path) : '—';
  const warnEl = el('mcp-lib-warning');
  if (warnEl) {
    if (lb.bound === false && lb.warning) {
      warnEl.textContent = String(lb.warning);
      warnEl.classList.remove('hidden');
    } else {
      warnEl.textContent = '';
      warnEl.classList.add('hidden');
    }
  }

  // ⑥ shim 路径：文本填 basename，title 填全路径；未生成时给**可见**状态（文本后缀 + 弱化色）
  const shim = view.shim || {};
  const shimPathEl = el('mcp-shim-path');
  if (shimPathEl) {
    const full = shim.path ? String(shim.path) : '';
    const base = full ? full.split(/[\\/]/).pop() : 'glean-mcp.cmd';
    const notReady = shim.ready === false;
    shimPathEl.textContent = notReady ? (base + '（未生成）') : base;
    shimPathEl.title = full || base;
    shimPathEl.style.color = notReady ? 'var(--text-dim)' : '';   // 颜色走变量（零新增硬编码色值）
  }
}

// 统一复制到剪贴板（失败给可见提示）
async function mcpCopyText(text, label) {
  if (!text) { toast('没有可复制的内容', true); return; }
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制' + (label || ''));
  } catch (_) {
    toast('复制失败，请手动复制：' + text, true);
  }
}

// [生成配置]：面板内**就地**展开「两格式二选一」。
// ★ 不用 openModal：本应用只有一个共享弹层 DOM（#modal-box），openModal 会
//   modal-body.innerHTML='' + appendChild → 再次调用会清空当前 modal body、把资源面板 detach，
//   且无法嵌套。故用面板内联选择行（不动 index.html / 不加 CSS），两格式都能取到 copyConfig 分支。
function toggleMcpGenConfig() {
  const pane = el('res-pane-mcp');
  if (!pane) return;
  const genBtn = el('mcp-gen-config');
  // 收起选择行 + 把焦点还给入口按钮（焦点落在被移除节点上会掉回 <body>，键盘用户丢失位置）
  const closeRow = () => {
    const r = pane.querySelector('#mcp-gen-row');
    if (r) r.remove();
    if (genBtn) genBtn.focus();
  };
  const existing = pane.querySelector('#mcp-gen-row');
  if (existing) { closeRow(); return; }   // 再点收起
  const row = document.createElement('div');
  row.id = 'mcp-gen-row';
  row.className = 'ai-lib-toolbar';
  const tip = document.createElement('span');
  tip.className = 'ai-lib-status';
  tip.textContent = '选择配置格式：';
  row.appendChild(tip);
  const mk = (label, fmt) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', async () => {
      try {
        const r = await window.api.aiMcpServerCopyConfig(fmt);
        if (!r || r.ok === false) { toast('生成配置失败：' + ((r && r.error) || '未知错误'), true); return; }
        await mcpCopyText(r.text, '配置片段（' + label + '）');
      } catch (e) {
        toast('生成配置失败：' + ((e && e.message) || e), true);
      }
      closeRow();   // 复制后自动收起 + 还焦点
    });
    row.appendChild(b);
  };
  mk('Claude Desktop', 'claudeDesktop');
  mk('通用 JSON', 'generic');
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.addEventListener('click', closeRow);
  row.appendChild(cancel);
  // Esc 收起 + 还焦点（全局 Esc 不关弹窗，无需 stopPropagation）
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeRow();
  });
  const toolbar = pane.querySelector('.ai-lib-toolbar');   // 第一个 = [生成配置][自检] 行
  if (toolbar && toolbar.parentNode) toolbar.parentNode.insertBefore(row, toolbar.nextSibling);
  else pane.appendChild(row);
  // 展开后把焦点送到第一个格式按钮（键盘可达）
  const firstBtn = row.querySelector('button');
  if (firstBtn) firstBtn.focus();
}

// ---------- v2.13 M1.4：[自检] —— 拉起被测 MCP server（子进程）并握手，逐步展示结果 ----------
// 纪律：渲染层零 fs / 零第三方库 / 只用既有 class 与 CSS 变量（不新增硬编码色值）。
// 步骤名 → 中文标签（未知名回落原名）
const MCP_PROBE_STEP_LABEL = { spawn: '启动子进程', initialize: '握手 initialize', 'tools/list': '枚举工具 tools/list', total: '总超时' };
function mcpProbeLabel(name) { return MCP_PROBE_STEP_LABEL[name] || String(name); }

// 就地挂载结果容器：先移除旧的（防累积残留），插到「⑦ 操作」行（第一个 .ai-lib-toolbar）之后
function mountMcpProbeOut() {
  const pane = el('res-pane-mcp');
  if (!pane) return null;
  const old = pane.querySelector('#mcp-probe-out');
  if (old) old.remove();
  const box = document.createElement('div');
  box.id = 'mcp-probe-out';
  box.className = 'ai-lib-tip';   // 复用既有 class，零新增样式
  const bar = pane.querySelector('.ai-lib-toolbar');
  if (bar && bar.parentNode) bar.parentNode.insertBefore(box, bar.nextSibling);
  else pane.appendChild(box);
  return box;
}

// 渲染结果：一行汇总 + 每步一行（步骤名 / ok→fail / 耗时 ms / detail）；颜色走既有令牌
function renderMcpProbeOut(box, r) {
  if (!box) return;
  box.innerHTML = '';
  if (!r) { box.textContent = '自检失败：无返回'; box.style.color = 'var(--danger)'; return; }
  const head = document.createElement('div');
  head.className = 'ai-lib-status';
  head.style.fontWeight = '600';
  head.style.color = r.ok ? 'var(--accent)' : 'var(--danger)';
  head.textContent = r.ok
    ? '✓ 自检通过：' + ((r.tools && r.tools.length) ? ('发现 ' + r.tools.length + ' 个工具') : '握手成功')
    : '✗ 自检失败：' + (r.error || '未知错误');
  box.appendChild(head);
  (r.steps || []).forEach((s) => {
    const row = document.createElement('div');
    row.className = 'ai-lib-status';
    row.style.color = s.ok ? 'var(--accent)' : 'var(--danger)';
    row.textContent = (s.ok ? '✓ ' : '✗ ') + mcpProbeLabel(s.name)
      + (s.ms != null ? '　' + s.ms + 'ms' : '')
      + (s.detail ? '　' + s.detail : '');
    box.appendChild(row);
  });
  if (r.protocolVersion) {
    const pv = document.createElement('div');
    pv.className = 'ai-lib-status';
    pv.style.color = 'var(--text-dim)';
    pv.textContent = '协议版本：' + r.protocolVersion;
    box.appendChild(pv);
  }
}

// 点击 [自检]：进行中禁用按钮 + 文案变化（防重复点击）；失败必可见，不静默
async function runMcpProbe() {
  const btn = el('mcp-probe');
  if (!btn || btn.disabled) return;
  let box = mountMcpProbeOut();
  if (!box) return;
  box.textContent = '自检中…（正在以子进程拉起被测 MCP 服务）';
  box.style.color = 'var(--text-dim)';
  btn.disabled = true;
  const prevText = btn.textContent;
  btn.textContent = '自检中…';
  let r = null;
  try { r = await window.api.aiMcpServerProbe(); }
  catch (e) { r = { ok: false, error: (e && e.message) || String(e), steps: [] }; }
  finally { btn.disabled = false; btn.textContent = prevText; }
  box = el('mcp-probe-out') || mountMcpProbeOut();
  renderMcpProbeOut(box, r);
}

// 一次性初始化：页签点击 / 键盘 + MCP 控件事件（节点常驻文档 → 只绑一次即可）
function initResPanel() {
  if (resPanelInited) return;
  if (!resPanelEl) return;
  resPanelInited = true;

  // 页签点击
  for (const k of ['agent', 'skill', 'mcp']) {
    const tab = el('res-tab-' + k);
    if (tab) tab.addEventListener('click', () => { activateResTab(k); });
  }
  // 页签键盘：← →（循环）/ Home / End —— 移动焦点并激活（绑在页签条容器上）
  const tabsBar = resPanelEl.querySelector('.res-tabs');
  if (tabsBar) {
    tabsBar.addEventListener('keydown', (e) => {
      const order = ['agent', 'skill', 'mcp'];
      const idx = order.indexOf(resActiveTab);
      let next = null;
      if (e.key === 'ArrowRight') next = order[(idx + 1) % order.length];
      else if (e.key === 'ArrowLeft') next = order[(idx - 1 + order.length) % order.length];
      else if (e.key === 'Home') next = order[0];
      else if (e.key === 'End') next = order[order.length - 1];
      else return;
      e.preventDefault();
      activateResTab(next).then(() => { const t = el('res-tab-' + next); if (t) t.focus(); });
    });
  }

  // 三个开关：点击 → 取反当前 aria-checked 后写回
  const bindSwitch = (id, key) => {
    const b = el(id);
    if (!b) return;
    b.addEventListener('click', () => {
      const cur = b.getAttribute('aria-checked') === 'true';
      mcpSet({ [key]: !cur });
    });
  };
  bindSwitch('mcp-exposed', 'exposed');
  bindSwitch('mcp-auto-shim', 'autoShim');
  bindSwitch('mcp-allow-append', 'allowAppend');

  // 工具勾选：收集当前所有 checked → toolAllow（空数组合法，不兜底回全选）
  document.querySelectorAll('input[data-mcp-tool]').forEach((inp) => {
    inp.addEventListener('change', () => { mcpSet({ toolAllow: mcpCheckedTools() }); });
  });

  // 复制 shim 路径
  const copyBtn = el('mcp-copy-shim');
  if (copyBtn) copyBtn.addEventListener('click', () => {
    const p = (mcpLastView && mcpLastView.shim && mcpLastView.shim.path) || '';
    mcpCopyText(p, 'shim 路径');
  });

  // 生成配置（两格式二选一）
  const genBtn = el('mcp-gen-config');
  if (genBtn) genBtn.addEventListener('click', toggleMcpGenConfig);

  // v2.13 M1.4：接线 [自检] —— 去掉 disabled、绑 click
  const probeBtn = el('mcp-probe');
  if (probeBtn) {
    probeBtn.disabled = false;
    // 硬约束 6：index.html 里 #mcp-probe 被 .tip-hold 包裹，外层 title 写「依赖待建通道…本轮未开放」。
    // index.html 不改 → 接线后即假话：用 JS 摘掉外层陈旧 title/data-tip，并给按钮换上接线后的真实说明。
    const hold = probeBtn.closest ? probeBtn.closest('.tip-hold') : null;
    if (hold && hold !== probeBtn) { hold.removeAttribute('title'); hold.removeAttribute('data-tip'); }
    probeBtn.title = '自检：以子进程拉起 Glean 的 MCP 服务并握手（initialize + tools/list）';
    probeBtn.addEventListener('click', runMcpProbe);
  }
}

// v2.18 M11（V18-09 二期 · T6）：把 #res-panel 容器挂进 rail 侧栏的「AI 资源」面板（只挂一次）。
//   ★ 容器迁移（非克隆）：同一 #res-panel DOM 移入 #ai-res-pane；不再经 openModal，
//     从而不受 closeModal 抽空（治 v2.13 M2.3b 那类「共享单例 modal」问题的根）。
//   ★ 幂等：已在 #ai-res-pane 内则不重复 append（重复 appendChild 会移位/触发重排）。
function ensureAiResPanel() {
  if (!aiResPaneEl) return null;
  if (!resPanelEl) return null;
  if (resPanelEl.parentElement !== aiResPaneEl) {
    aiResPaneEl.appendChild(resPanelEl); // appendChild 对已在文档中的节点即「移动」，不会克隆
  }
  resPanelEl.classList.remove('hidden');
  resPanelEl.removeAttribute('hidden');
  return resPanelEl;
}

async function openAiLibManager() {
  await loadAiAgents();
  if (!resPanelEl || !aiResPaneEl) {
    // 结构未就绪（index.html 缺 #res-panel / #ai-res-pane）→ 明确报错，不静默白屏
    toast('AI 资源面板结构缺失（#res-panel / #ai-res-pane 未就绪）', true);
    return;
  }
  // v2.18 M11（T6）：切到 rail「AI」标签（其内容面板即本面板）——五路互斥由 applySideTab 收口。
  if (settings.sideTab !== 'ai' || sidebarLevelOf() !== 0) {
    persist({ sideTab: 'ai', sidebarLevel: 0, sidebarCollapsed: false });
    applyCollapse();
  }
  initResPanel();
  ensureAiResPanel();       // ① 把容器移进 rail 侧栏面板并去 hidden
  const skillPane = el('res-pane-skill');
  if (skillPane) buildAiLibBody(skillPane);   // 行为零变化：内容原样进 Skill 页签
  // 初始页签跟随 index.html 的 aria-selected（单一真源是 DOM，不硬编码 ——
  // 日后 UI 侧改默认值只需改 HTML，无需再动 renderer.js）
  const tabOrder = ['agent', 'skill', 'mcp'];
  const initialTab = tabOrder.find((k) => {
    const t = el('res-tab-' + k);
    return t && t.getAttribute('aria-selected') === 'true';
  }) || 'skill';
  activateResTab(initialTab);
}

// ---------- 块 C：引用 chips 行 + 引用选择弹窗 ----------
function renderAiRefsRow() {
  const row = document.getElementById('ai-refs-row');
  if (!row) return;
  row.innerHTML = '';
  if (!aiRefs.length) {
    row.classList.add('hidden');
    return;
  }
  row.classList.remove('hidden');
  aiRefs.forEach((r, i) => {
    const chip = document.createElement('span');
    chip.className = 'ai-ref-chip';
    const nm = document.createElement('span');
    nm.className = 'chip-name';
    nm.textContent = (r.kind === 'library' ? '📄 ' : '💻 ') + (r.title || r.name || r.rel || r.path);
    chip.appendChild(nm);
    chip.title = r.kind === 'library' ? '库内引用：' + r.rel : '本地引用：' + r.path;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'chip-x';
    x.textContent = '×';
    x.title = '移除该引用';
    x.addEventListener('click', () => { aiRefs.splice(i, 1); renderAiRefsRow(); });
    chip.appendChild(x);
    row.appendChild(chip);
  });
  const clr = document.createElement('button');
  clr.type = 'button';
  clr.className = 'ai-refs-clear';
  clr.textContent = '清空';
  clr.title = '移除全部引用';
  clr.addEventListener('click', clearAiRefs);
  row.appendChild(clr);
}
function openAiRefPicker() {
  const mds = flatFiles.filter((f) => /\.(md|markdown)$/i.test(f.rel));
  let picked = new Set(aiRefs.filter((x) => x.kind === 'library').map((x) => x.rel));
  const box = document.createElement('div');
  const kw = document.createElement('input');
  kw.type = 'text';
  kw.placeholder = '搜索库内文档（标题 / 路径）…';
  kw.style.cssText = 'width:100%;box-sizing:border-box;margin-bottom:8px;';
  box.appendChild(kw);
  const list = document.createElement('div');
  list.style.cssText = 'max-height:260px;overflow-y:auto;border:1px solid var(--line);border-radius:8px;padding:4px 6px;';
  box.appendChild(list);
  const localBtn = document.createElement('button');
  localBtn.type = 'button';
  localBtn.textContent = '选择本地 md 文件…';
  localBtn.title = '从系统对话框选择本地 Markdown 文件（可多选）';
  localBtn.style.cssText = 'margin-top:8px;font-size:12px;padding:4px 10px;';
  box.appendChild(localBtn);
  function renderList() {
    const q = kw.value.trim().toLowerCase();
    list.innerHTML = '';
    const hits = mds.filter((f) => !q || f.rel.toLowerCase().includes(q) || (f.title || '').toLowerCase().includes(q));
    if (!hits.length) {
      const e = document.createElement('div');
      e.style.cssText = 'font-size:11.5px;color:var(--text-dim);padding:8px 4px;';
      e.textContent = q ? '没有匹配的库内文档' : '当前库还没有 md 文档';
      list.appendChild(e);
      return;
    }
    for (const f of hits.slice(0, 200)) {
      const lb = document.createElement('label');
      lb.className = 'ai-lib-chk';
      lb.style.cssText = 'padding:3px 2px;';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = picked.has(f.rel);
      chk.addEventListener('change', () => { if (chk.checked) picked.add(f.rel); else picked.delete(f.rel); });
      lb.appendChild(chk);
      const nm = document.createElement('span');
      nm.textContent = f.title + '（' + f.rel + '）';
      lb.appendChild(nm);
      list.appendChild(lb);
    }
    if (hits.length > 200) {
      const e = document.createElement('div');
      e.style.cssText = 'font-size:10.5px;color:var(--text-dim);padding:4px 2px;';
      e.textContent = '仅显示前 200 条，请用搜索缩小范围';
      list.appendChild(e);
    }
  }
  kw.addEventListener('input', renderList);
  renderList();
  localBtn.addEventListener('click', async () => {
    const r = await window.api.aiRefsPick();
    if (r && r.ok && Array.isArray(r.paths)) {
      for (const p of r.paths) {
        const name = p.split(/[\\/]/).pop();
        if (!aiRefs.some((x) => x.kind === 'local' && x.path === p)) {
          aiRefs.push({ kind: 'local', path: p, name });
        }
      }
      renderAiRefsRow();
      toast('已加入 ' + r.paths.length + ' 个本地引用');
    }
  });
  openModal({
    title: '引用文件',
    message: '勾选库内 md 文档（可搜索、多选），或选择本地 md。引用内容只进本次对话，不写入设置。',
    size: 'm',
    body: box,
    okText: '确定',
    onOk: () => {
      for (const rel of picked) {
        if (!aiRefs.some((x) => x.kind === 'library' && x.rel === rel)) {
          const f = flatFiles.find((y) => y.rel === rel);
          aiRefs.push({ kind: 'library', rel, title: f ? f.title : rel });
        }
      }
      aiRefs = aiRefs.filter((x) => x.kind === 'local' || picked.has(x.rel));
      renderAiRefsRow();
      return true;
    },
  });
}

// ---------- 块 B：AI 新建文档（确认卡门控）与删除当前文档 ----------
function sanitizeDocName(topic) {
  let n = String(topic || '').split('\n')[0].trim().replace(/^#+\s*/, '');
  n = n.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').slice(0, 40).trim();
  return n || 'AI 文档';
}
function uniqueRel(rel) {
  const exists = new Set(flatFiles.map((f) => f.rel));
  if (!exists.has(rel)) return rel;
  const m = /^(.*?)(\.(md|markdown|txt))$/i.exec(rel);
  const base = m ? m[1] : rel;
  const ext = m ? m[2] : '';
  for (let i = 2; i < 100; i++) {
    const c = base + '-' + i + ext;
    if (!exists.has(c)) return c;
  }
  return base + '-' + Date.now() + ext;
}
function aiAppendNewDocCard(topic, text, card) {
  const box = document.createElement('div');
  box.className = 'ai-diff';
  const head = document.createElement('div');
  head.className = 'ai-diff-head';
  head.textContent = '新建文档预览 ·「' + sanitizeDocName(topic) + '」· 确认前不会写入磁盘';
  const body = document.createElement('div');
  body.className = 'ai-doc-body';
  body.textContent = text;
  const acts = document.createElement('div');
  acts.className = 'ai-diff-actions';
  const mk = (label, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', fn);
    acts.appendChild(b);
  };
  mk('新建并写入', '在库根目录创建新文档、自动打开并选中', async () => {
    const rel = uniqueRel(sanitizeDocName(topic) + '.md');
    const r = await window.api.writeFile(rel, text);
    if (!r || !r.ok) { toast('新建失败：' + ((r && r.error) || '未知错误'), true); return; }
    box.remove();
    await refresh();
    await openFile(rel);
    toast('已新建 ' + rel + '（库根目录）');
  });
  mk('丢弃', '不创建任何文件', () => { box.remove(); });
  box.appendChild(head);
  box.appendChild(body);
  box.appendChild(acts);
  aiLogEl.appendChild(box);
  aiLogEl.scrollTop = aiLogEl.scrollHeight;
}
async function runAiNewDoc() {
  if (aiBusyReqId) { toast('AI 正在生成，请等它结束或点「停止」', true); return; }
  if (!aiReady()) { toast('请先配置 AI（接口地址 / 模型；需鉴权的端点还要 ApiKey）', true); openAiConfig(); return; }
  const topic = aiInputEl.value.trim();
  if (!topic) { toast('先在输入框写下新文档的主题或要求', true); aiInputEl.focus(); return; }
  aiInputEl.value = '';
  aiAppendBubble('user', '新建文档 · ' + topic);
  const bubble = aiAppendBubble('assistant pending', '生成中…');
  aiBusyReqId = 'ai' + (++aiSeq);
  setAiBusy(true);
  let acc = '';
  aiStreamHandler = (d) => {
    if (!d || d.reqId !== aiBusyReqId) return;
    // v2.19 出包前修（修 2 · 重试重复推流）：主进程在重试前会发 reset 信号 → 收到即清空本条累积，
    //   避免「已推的增量在重试时被再推一遍」（重复文字 + 重复计费）。
    if (d.reset === true) { acc = ''; bubble.textContent = ''; return; }
    acc += d.delta || '';
    bubble.textContent = acc;
    aiLogEl.scrollTop = aiLogEl.scrollHeight;
  };
  // v2.13 M2.3b：新建文档流程同走 ai:chat（同通道、同工具开关）——工具卡与审批一并接线
  aiToolResetRound();
  aiToolAnchor = bubble;
  aiToolHandler = (d) => { if (!d || d.reqId !== aiBusyReqId) return; handleAiToolEvent(d); };
  const messages = [
    { role: 'system', content: '你是 Markdown 写作助手。为用户的主题写一篇结构完整的 Markdown 文档正文（可含标题、小节与列表），直接输出正文，不要解释、不要客套、不要包裹代码围栏。' },
    { role: 'user', content: '请围绕以下主题 / 要求写一篇 Markdown 文档：\n\n' + topic },
  ];
  try {
    // v2.17：第 3 参 = 工具开关（「联网查资料」开着才下发；关着传 undefined → 与旧行为逐字节等价）
    const res = await window.api.aiChat(aiBusyReqId, messages, aiChatOpts());
    aiStreamHandler = null;
    if (!res || !res.ok) {
      if (aiBusyReqId === aiAbortedReqId || (res && res.code === 1007)) {
        bubble.className = 'ai-msg assistant';
        bubble.textContent = '（已停止生成）';
        return;
      }
      bubble.className = 'ai-msg error';
      bubble.textContent = (res && res.error) || '请求失败';
      return;
    }
    const text = res.text || acc;
    bubble.className = 'ai-msg assistant';
    bubble.textContent = text ? ('（正文已生成 ' + charLen(text) + ' 字，见下方预览卡）') : '（AI 返回了空内容）';
    if (text) aiAppendNewDocCard(topic, text);
  } catch (err) {
    bubble.className = 'ai-msg error';
    bubble.textContent = '请求异常：' + ((err && err.message) || String(err));
  } finally {
    aiStreamHandler = null;
    aiToolEndRound(); // v2.13 M2.3b：同上（新建文档流程同样收尾审批层 / 工具 handler）
    aiBusyReqId = '';
    setAiBusy(false);
  }
}
async function runAiDeleteDoc() {
  if (!currentRel) { toast('当前没有打开的文档', true); return; }
  // v2.10 S4 / UI 规范 §4.2：删除确认改走 .ai-diff 删除卡（显文件名 + 回收站说明 + 焦点落「取消」）；
  // 未保存改动的兜底在卡的「移入回收站」里调 guardDirty（验收 11：不静默丢改动）
  await aiAppendDeleteCard(currentRel);
}

// ---------- v2.10 事件绑定与初始化 ----------
// v2.18 M11（V18-09 二期）：顶排 4 个动作按钮（技能库 / 引用文件 / 新建文档 / 删除文档）已迁入
//   #ai-acts 活动栏（AI_ACT_ITEMS 单一真源，逐 id 同名 run()）→ 此处不再绑定顶排旧 id
//   （否则 el('ai-lib-btn') 取不到 → 空引用抛错）。四动作的绑定现在**唯一**在 renderAiActs。
el('ai-agent-sel').addEventListener('change', (e) => {
  aiAgentSel = e.target.value || '';
  persist({ aiAgent: aiAgentSel });
  toast(aiAgentSel ? '已切换专家（下次对话生效）' : '已切回通用助手');
});
loadAiAgents(); // 启动即扫（无 glean-ai/ 时不报错不弹窗）

function markDirty() {
  dirty = true;
  statusDirtyEl.classList.remove('hidden');
  updateStatus();
}

// ===== 大纲（H1-H3）=====
function buildToc() {
  const heads = [...contentEl.querySelectorAll('h1, h2, h3')];
  if (heads.length < 2) {
    btnToc.classList.add('hidden');
    tocPanelEl.classList.add('hidden');
    return;
  }
  btnToc.classList.remove('hidden');
  tocPanelEl.innerHTML = '';
  heads.forEach((h, i) => {
    h.id = h.id || 'sec-' + i;
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'lv-' + h.tagName.toLowerCase();
    a.textContent = h.textContent;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      h.scrollIntoView({ behavior: 'smooth', block: 'start' });
      tocPanelEl.classList.add('hidden');
    });
    tocPanelEl.appendChild(a);
  });
}
btnToc.addEventListener('click', () => {
  tocPanelEl.classList.toggle('hidden');
  const r = btnToc.getBoundingClientRect();
  tocPanelEl.style.top = r.bottom + 6 + 'px';
  tocPanelEl.style.right = Math.max(12, window.innerWidth - r.right) + 'px';
});

// ===== 滚动进度（F13）+ 翻页状态指示 =====
let scrollTimer = null;
readerEl.addEventListener('scroll', () => {
  if (!currentRel) return;
  updatePageIndicator();
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    const max = readerEl.scrollHeight - readerEl.clientHeight;
    const ratio = max > 0 ? readerEl.scrollTop / max : 0;
    settings.scroll[activeLibId + ':' + currentRel] = Math.round(ratio * 1000) / 1000;
    persist({ scroll: settings.scroll });
  }, 500);
});
function restoreScroll() {
  // ratio × maxScroll：滚动/翻页两模式通用（F13 同一字段，02 §3.2.5）
  const ratio = settings.scroll[activeLibId + ':' + currentRel] || 0;
  requestAnimationFrame(() => {
    const max = readerEl.scrollHeight - readerEl.clientHeight;
    readerEl.scrollTop = max > 0 ? ratio * max : 0;
  });
}
// v2.8 #3：编辑态滚动记忆——编辑模式下滚的是 #editor（absolute 铺满 #reader）而非 #reader，
// 阅读态的滚动记忆在编辑态恒为 0；双栏预览的同步以编辑器滚动为源，编辑器不回位预览就回不到位。
let editScrollTimer = null;
editorEl.addEventListener('scroll', () => {
  if (!currentRel) return;
  clearTimeout(editScrollTimer);
  editScrollTimer = setTimeout(() => {
    const max = editorEl.scrollHeight - editorEl.clientHeight;
    const ratio = max > 0 ? editorEl.scrollTop / max : 0;
    settings.scroll['edit:' + activeLibId + ':' + currentRel] = Math.round(ratio * 1000) / 1000;
    persist({ scroll: settings.scroll });
  }, 500); // 与阅读态滚动记忆同款 500ms 防抖
});

// ===== 翻页模式（02 §3.2.5 定稿：滚动位移式）=====
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function lineHeightPx() {
  const sample = contentEl.querySelector('p') || contentEl;
  const v = parseFloat(getComputedStyle(sample).lineHeight);
  if (v > 0) return v;
  return (settings.fontSize || 16) * (settings.lineHeight || 2);
}
function pageStep() {
  // 步长 = 视口高 × 90%，对齐行高整数倍避免切半行
  const lh = lineHeightPx();
  return Math.max(lh, Math.round((readerEl.clientHeight * 0.9) / lh) * lh);
}
let pageAnim = null;
function pageTurn(dir) {
  const max = readerEl.scrollHeight - readerEl.clientHeight;
  if (max <= 0) return;
  const target = Math.max(0, Math.min(max, readerEl.scrollTop + dir * pageStep()));
  cancelAnimationFrame(pageAnim);
  if (prefersReducedMotion()) {
    readerEl.scrollTop = target;
    return;
  }
  // 连续按键取消前一动画直接重跳（02 §3.2.5）；动效 200ms ease-in-out
  const from = readerEl.scrollTop;
  const dist = target - from;
  if (dist === 0) return;
  const dur = 200;
  const t0 = performance.now();
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    readerEl.scrollTop = from + dist * ease(p);
    if (p < 1) pageAnim = requestAnimationFrame(tick);
  };
  pageAnim = requestAnimationFrame(tick);
}
function updatePageIndicator() {
  if (settings.readerMode !== 'paged' || !isWritable() || !currentRel) {
    statusPageEl.classList.add('hidden');
    return;
  }
  const max = readerEl.scrollHeight - readerEl.clientHeight;
  const step = pageStep();
  const total = Math.max(1, Math.ceil(max / step));
  const cur = Math.min(total, Math.round(readerEl.scrollTop / step) + 1);
  // 长文档 M>999 显示 999+ 防状态栏溢出（02 §3.5）
  statusPageEl.textContent = '翻页 · 第 ' + cur + ' / ' + (total > 999 ? '999+' : total) + ' 屏';
  statusPageEl.classList.remove('hidden');
}

// ===== 打字机定位（02 §3.2.4；v2.12 起跑在 CodeMirror 上 —— 位置/滚动全部经 editorEl 代理接口）=====
let twPausedUntil = 0;
let twAnim = null;
editorEl.addEventListener('wheel', () => {
  // 用户滚轮抢占后 2s 暂停补偿（02 §3.2.4）
  twPausedUntil = Date.now() + 2000;
}, { passive: true });
function tweenScroll(elm, target, dur) {
  if (prefersReducedMotion()) {
    elm.scrollTop = target;
    return;
  }
  const from = elm.scrollTop;
  const dist = target - from;
  if (!dist) return;
  const t0 = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3); // ease-out
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    elm.scrollTop = from + dist * ease(p);
    if (p < 1) twAnim = requestAnimationFrame(tick);
  };
  twAnim = requestAnimationFrame(tick);
}
function typewriterTick() {
  if (!(settings.typewriter && isRichEdit())) return;
  if (Date.now() < twPausedUntil) return;
  const lh = parseFloat(getComputedStyle(editorEl).lineHeight) || 27;
  const line = editorEl.value.slice(0, editorEl.selectionStart).split('\n').length - 1;
  const target = Math.max(0, line * lh - editorEl.clientHeight * 0.4); // 锚定视口 40% 高
  if (Math.abs(editorEl.scrollTop - target) > lh * 0.5) {
    // 偏差 >0.5 行才补偿（防每键抖动），120ms ease-out
    cancelAnimationFrame(twAnim);
    tweenScroll(editorEl, target, 120);
  }
}

// ===== 无干扰模式（02 §3.2.3）=====
let zenHideTimer = null;
// v2.16 M4-1b：阅读态零 chrome（与 zen 共用 #zen-hotzone / #zen-bar，但独立态、**不写 settings.zen**）
function readerClean() { return !isWritable(); }

function syncReaderChrome() {
  const on = readerClean();
  document.body.classList.toggle('reader-clean', on);
  // 热区：阅读态或 zen 态任一成立即显示（避免两者互相覆盖）
  if (zenHotzoneEl) zenHotzoneEl.classList.toggle('hidden', !(on || zenActive()));
  // 离开阅读态且非 zen：收起浮现条 + 幽灵品牌复位
  if (!on && !zenActive() && zenBarEl) { zenBarEl.classList.remove('show'); document.body.classList.remove('reader-peek'); }
  // zen 态下由 zen 逻辑独管，避免与 enterZen/exitZen 抢
}
function zenActive() {
  return document.body.dataset.zen === 'on';
}
function enterZen(silent) {
  document.body.dataset.zen = 'on';
  settings.zen = true;
  persist({ zen: true });
  closeThemePanel(); // v2.16 M6 R3：进禅模式先收主题弹窗（浮层形态退役，语义不变）
  tocPanelEl.classList.add('hidden');
  hideInsertPanel();
  hideCtxMenu();
  zenHotzoneEl.classList.remove('hidden');
  syncStatusButtons();
  updateOverview(); // v2.9 P3（§E3 边界 3）：zen 下不渲染总览（updateOverview 内含 zenActive() 判据）
  syncSelbar();     // v2.16 M4-2：进 zen 即收选区浮条（按 mode/zen 自然隐藏）
  syncSlash();      // v2.16 M4-3：进 zen 即关 / 斜杠菜单
  if (!silent) toast('无干扰模式 · 按 Esc 或移鼠标到顶部退出');
}
function exitZen() {
  delete document.body.dataset.zen;
  settings.zen = false;
  persist({ zen: false });
  zenBarEl.classList.remove('show');
  zenBarEl.classList.add('hidden');
  // v2.16 M4-1b：不直接关热区——阅读态零 chrome 下热区仍须保留（改由 syncReaderChrome 按态裁决）
  document.body.classList.remove('reader-peek');
  syncReaderChrome();
  clearTimeout(zenHideTimer);
  syncStatusButtons();
  updateOverview(); // v2.9 P3：退出 zen → 重新裁决（类型视图下总览恢复）
}
function toggleZen() {
  if (zenActive()) exitZen();
  else enterZen(false);
}
function showZenBar() {
  // v2.16 M4-1b：阅读态零 chrome 放宽守卫——阅读态（readerClean）也允许浮现条
  if (!zenActive() && !readerClean()) return;
  clearTimeout(zenHideTimer);
  updateZenBar();
  zenBarEl.classList.remove('hidden');
  requestAnimationFrame(() => requestAnimationFrame(() => zenBarEl.classList.add('show')));
  document.body.classList.add('reader-peek'); // 幽灵品牌让位（浮现条接管品牌，避免重影）
}
function scheduleZenHide() {
  // 移开 800ms 收回（02 §3.2.3），收回动效 200ms 由 CSS transition 承担
  clearTimeout(zenHideTimer);
  zenHideTimer = setTimeout(() => {
    zenBarEl.classList.remove('show');
    document.body.classList.remove('reader-peek'); // v2.16 M4-1b：收回时幽灵品牌复位
  }, 800);
}
zenHotzoneEl.addEventListener('mouseenter', showZenBar);
zenHotzoneEl.addEventListener('mouseleave', scheduleZenHide);
zenBarEl.addEventListener('mouseenter', () => clearTimeout(zenHideTimer));
zenBarEl.addEventListener('mouseleave', scheduleZenHide);
el('zen-save').addEventListener('click', () => save());
el('zen-prev').addEventListener('click', () => step(-1));
el('zen-next').addEventListener('click', () => step(1));
// v2.16 M4-1b1：阅读态零 chrome 下顶栏不可鼠标点达 → 浮现条的「编辑」出口。
//   ★ 必走既有 requestMode('edit')（带 modeInFlight 锁），不得直调 setMode（绕过会破坏模式切换互斥）。
el('zen-edit').addEventListener('click', () => requestMode('edit'));
el('zen-exit').addEventListener('click', exitZen);
statusZenBtn.addEventListener('click', toggleZen);
statusColsBtn.addEventListener('click', () => setColumns(settings.columns === 2 ? 1 : 2));
function updateZenBar() {
  // v2.16 M4-1a：标题真源 = 模块级 currentTitle（#now-title 已迁出）；#zen-prev/#zen-next 的禁用态改由
  //   updateNav() 直写，此处不再镜像读已删除的 btnPrev/btnNext（否则本函数静默失效、状态不更新）
  zenTitleEl.textContent = currentTitle || '拾穗';
  zenDirtyEl.classList.toggle('hidden', !dirty);
  el('zen-save').classList.toggle('hidden', !isWritable());
  // v2.16 M4-1b：阅读态零 chrome 下 #zen-exit（zen 专用语义）隐藏；zen 态仍显示（退出零 chrome = 切编辑态）
  const ex = el('zen-exit');
  if (ex) ex.classList.toggle('hidden', readerClean() && !zenActive());
  // v2.16 M4-1b1：#zen-edit 恰相反——仅在「阅读态零 chrome」显示（顶栏已收起，此处是切回编辑态的唯一鼠标出口）；
  //   zen 态下它是多余出口（zen 有自己的退出语义），故隐藏。
  const ze = el('zen-edit');
  if (ze) ze.classList.toggle('hidden', !(readerClean() && !zenActive()));
}
function syncStatusButtons() {
  // 状态栏栏数钮：禁用态必有 tooltip 原因（02 §3.3 统一四件套）
  statusColsBtn.textContent = settings.columns === 2 ? 'Ⅱ' : 'Ⅰ';
  statusColsBtn.classList.toggle('active', settings.columns === 2);
  const colsOk = settings.readerMode !== 'paged' && columnsAvailable();
  statusColsBtn.disabled = !colsOk;
  statusColsBtn.title = settings.readerMode === 'paged'
    ? '翻页模式不支持双栏'
    : !columnsAvailable()
      ? '阅读区宽度不足（需 ≥824px），无法开启双栏'
      : settings.columns === 2 ? '切换为单栏' : '切换为双栏';
  statusZenBtn.classList.toggle('active', zenActive());
  statusZenBtn.title = zenActive()
    ? '退出无干扰模式（Esc / Ctrl+Shift+Z）'
    : '无干扰模式（Ctrl+Shift+Z）';
}

// ===== 窄窗自动降级（02 §3.2.1）：低于断点回单栏 + toast，拉宽后不自动恢复 =====
window.addEventListener('resize', () => {
  if (settings.columns === 2 && settings.readerMode !== 'paged' && !columnsAvailable()) {
    settings.columns = 1;
    persist({ columns: 1 });
    applyColumns();
    toast('窗口变窄，已自动切回单栏');
    if (themePanelOpen()) renderThemePanel();
    return;
  }
  syncStatusButtons();
  updatePageIndicator();
});

// v2.2 窄窗：预览自动关（§14.3，拉宽不自动恢复）+ 日历/快捷键浮层跟随重定位
window.addEventListener('resize', () => {
  enforcePreviewWidth();
  applyPreview();
  if (!calPanelEl.classList.contains('hidden')) positionCalPanel();
  if (!shortcutPanelEl.classList.contains('hidden')) positionShortcutPanel();
});

// ===== 文件操作 =====
function parentDirOf(rel) {
  const i = rel.lastIndexOf('/');
  return i === -1 ? '' : rel.slice(0, i);
}

async function newFile(parentRel, opts) {
  if (!templates.length) {
    try {
      templates = (await window.api.listTemplates()) || [];
    } catch {}
  }
  // v3.0 批 3（H4/REQ-2009）：新建默认类型 —— 显式 typeKey 优先，缺省取场景 newDefault。
  //   未建类型键（doc/task/chapter…）照原值下发：askNewDoc 里 typeDef 找不到 → 自动回落 lastTemplate，
  //   不会造出假的模板预选（不造假筛选）。
  const typeKey = (opts && opts.typeKey) || getSceneNewDefault(activeLibId) || '';
  const picked = await askNewDoc('', typeKey);
  if (!picked) return;
  const tpl = templates.find((t) => t.id === picked.templateId);
  // v2.7 R3：模板有类型归属、且未指定目录 → 自动归档到该类型的配置路径；
  // 目录可能还没建，交主进程按需递归创建（ensureDir 仅在类型路径场景为 true，
  // 其余场景保持「目录不存在即拒绝」的既有语义）。
  let parent = parentRel || '';
  let ensureDir = false;
  if (!parent && tpl && tpl.type) { parent = typePathOf(tpl.type); ensureDir = true; }
  const res = await window.api.createFromTemplate(parent, picked.name, picked.templateId, ensureDir);
  if (!res.ok) {
    toast('新建失败：' + res.error, true);
    return;
  }
  if (parent) expanded.add(parent);
  await refresh();
  await openFile(res.rel);
  toast('已创建 ' + res.rel + '（模板：' + (tpl ? tpl.name : '空白') + '）');
  // v2.9 P4（块 A §A2）：新建成功 → 碎纸飘落，起点=新建入口（＋ 钮）中心；取不到就落编辑区顶缘
  try {
    const src = el('btn-new-file');
    const r = src && !src.classList.contains('hidden') ? src.getBoundingClientRect() : null;
    FX.paperFall(
      r ? r.left + r.width / 2 : window.innerWidth / 2,
      r ? r.top + r.height / 2 : 96
    );
  } catch (_) {}
}

async function newFolder(parentRel) {
  const name = await askText('新建文件夹', '', '输入文件夹名称');
  if (name === null || !name.trim()) return;
  const res = await window.api.createEntry(parentRel || '', name, 'dir');
  if (!res.ok) {
    toast('新建失败：' + res.error, true);
    return;
  }
  expanded.add(res.rel);
  await refresh();
  toast('已创建文件夹 ' + res.rel);
}

async function renameEntry(rel, currentName) {
  const name = await askText('重命名', currentName, '输入新名称');
  if (name === null || !name.trim() || name === currentName) return;
  const res = await window.api.renameEntry(rel, name);
  if (!res.ok) {
    toast('重命名失败：' + res.error, true);
    return;
  }
  if (currentRel === rel) {
    currentRel = res.rel;
    persist({ lastFile: { libraryId: activeLibId, rel: res.rel } });
  }
  await refresh();
  toast('已重命名为 ' + res.rel);
}

async function deleteEntry(rel) {
  // 右键菜单入口：通用二次确认（AI 面板入口走 §4.2 的 .ai-diff 删除卡，见 aiAppendDeleteCard）
  // 提示只显纯文件名（验收 10：显示文件名），不把库内相对路径摊给用户
  const ok = await askConfirm('删除到回收站', '将「' + rel.split('/').pop() + '」移入系统回收站？可随时从回收站还原。', '移入回收站');
  if (!ok) return;
  await performDelete(rel);
}

// v2.10 S4：删除「执行体」独立出来——右键菜单与 AI 删除卡共用同一执行体，避免两套删除实现走岔
async function performDelete(rel) {
  // v2.6 R13 ④：先播移出动画（fast 120ms，出场 ease-in），动画完再走 IPC；
  // 找不到对应行（过滤态/日记视图）或动画被减弱动效闸关掉时兜底 200ms 放行。
  const esc = (window.CSS && CSS.escape) ? CSS.escape(rel) : rel.replace(/"/g, '\\"');
  const row = document.querySelector('[data-rel="' + esc + '"]');
  if (row) {
    const fxRect = row.getBoundingClientRect(); // v2.7 R4：先量尺寸，动画收尾瞬间按此位置碎裂
    row.classList.add('is-leaving');
    await new Promise((resolve) => {
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        FX.shatter(fxRect); // v2.7 R4 删除碎裂：条目散成粒子飘落（强化「入回收站」语义）
        row.classList.remove('is-leaving');
        resolve();
      };
      row.addEventListener('animationend', fin, { once: true });
      setTimeout(fin, 200);
    });
  }
  const res = await window.api.deleteEntry(rel);
  if (!res.ok) {
    toast('删除失败：' + res.error, true);
    return;
  }
  const wasCurrent = currentRel === rel || (currentRel && currentRel.startsWith(rel + '/'));
  if (wasCurrent) {
    currentRel = null;
    currentRaw = '';
    dirty = false;
    contentEl.classList.add('hidden');
    editorEl.classList.add('hidden');
    emptyEl.style.display = '';
    currentTitle = '';
    updateNav(); // v2.16 M4-1a：无当前文档 → #zen-prev/#zen-next 双双禁用 + #zen-title 回落「拾穗」
    statusFileEl.textContent = '—';
    statusCountEl.textContent = '';
    btnToc.classList.add('hidden');
    updateMindmapBtn(); // v2.4 F2：无文档时脑图钮一并隐藏
    syncAiDocActions(); // v2.10 B：删除后「删除文档」钮立即转禁用态
  }
  await refresh();
  toast('已移入回收站：' + rel.split('/').pop());
}

// v2.10 S4 / UI 规范 §4.2：AI 面板的删除确认卡——复用 .ai-diff 三段骨架（头行/body/按钮行），
// 头行 --danger（头行即警示位）、文件名加粗、说明行「移入回收站可恢复」、
// 危险钮复用 .btn-danger-text（不填充实底红）、卡出现时焦点落「取消」（危险操作默认键＝安全键）。
async function aiAppendDeleteCard(rel) {
  const name = rel.split('/').pop();
  const card = document.createElement('div');
  card.className = 'ai-diff ai-del-card';
  const head = document.createElement('div');
  head.className = 'ai-diff-head ai-del-head';
  head.textContent = '删除当前文档';
  const body = document.createElement('div');
  body.className = 'ai-diff-body ai-del-body';
  const nm = document.createElement('div');
  nm.className = 'ai-del-name';
  nm.textContent = name; // 验收 10：必须显文件名（不显库内相对路径）
  const tip = document.createElement('div');
  tip.className = 'ai-del-tip';
  tip.textContent = '文件将移入系统回收站，可恢复。';
  body.appendChild(nm);
  body.appendChild(tip);
  if (dirty) {
    // 验收 11：有未保存改动不静默丢——卡内先告知，点「移入回收站」时再走 guardDirty 兜底
    const warn = document.createElement('div');
    warn.className = 'ai-del-warn';
    warn.textContent = '有未保存改动，删除前请先保存或放弃。';
    body.appendChild(warn);
  }
  const acts = document.createElement('div');
  acts.className = 'ai-diff-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.title = '不删除，收起此卡';
  cancel.addEventListener('click', () => card.remove());
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'btn-danger-text';
  del.textContent = '移入回收站';
  del.title = '将此文件移入系统回收站（可恢复）';
  del.addEventListener('click', async () => {
    // 卡内已给出提示，但卡出现后用户可能又改了字 → 落盘前再兜一次，绝不静默丢改动
    if (dirty && !(await guardDirty())) return;
    card.remove();
    await performDelete(rel);
  });
  acts.appendChild(cancel);
  acts.appendChild(del);
  card.appendChild(head);
  card.appendChild(body);
  card.appendChild(acts);
  aiLogEl.appendChild(card);
  aiLogEl.scrollTop = aiLogEl.scrollHeight;
  cancel.focus(); // §4.2：焦点落安全键（Esc 语义＝取消）
}

async function moveEntry(srcRel, destDirRel) {
  if (!srcRel || srcRel === destDirRel) return;
  if (destDirRel && (destDirRel === srcRel || destDirRel.startsWith(srcRel + '/'))) {
    toast('不能移动到自身内部', true);
    return;
  }
  const res = await window.api.moveEntry(srcRel, destDirRel);
  if (!res.ok) {
    toast('移动失败：' + res.error, true);
    return;
  }
  if (res.unchanged) return;
  if (currentRel === srcRel) currentRel = res.rel;
  if (destDirRel) expanded.add(destDirRel);
  await refresh();
  toast('已移动到 ' + (destDirRel || '库根目录'));
}

// D5 导出字体跟随：HTML 导出把用户当前正文槽字体栈写成文本内联（离线打开仍像样）；
// PDF 走离屏窗口，随包 woff2 不在其加载上下文，维持系统字体栈（main.js EXPORT_CSS 默认值）
function currentExportFontStack() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--font-body');
  return (v || '').trim();
}

async function doExport(kind, rel) {
  if (!rel) {
    toast('先选一篇文档', true);
    return;
  }
  const fn = kind === 'pdf' ? window.api.exportPdf : window.api.exportHtml;
  const res = kind === 'pdf' ? await fn(rel) : await fn(rel, currentExportFontStack());
  if (!res.ok) {
    if (!res.canceled) toast('导出失败：' + res.error, true);
    return;
  }
  toast('已导出到 ' + res.path);
}

btnExport.addEventListener('click', (e) => {
  // 必须阻止冒泡：同一 click 会继续冒到 document 级「点空白关菜单」监听，
  // 而此刻菜单刚显示、e.target 又不在菜单内 → 菜单弹出即被立刻关闭（导出看起来"没反应"）。
  e.stopPropagation();
  const r = btnExport.getBoundingClientRect();
  showCtxMenu(r.left - 60, r.bottom + 4, { kind: 'export', rel: currentRel });
});

// ===== v2.19 B6：右击文档「打开所在文件夹」 =====
//   只做「定位」——请求主进程 workbench:reveal（Windows = 资源管理器选中该文件；macOS = Finder reveal），
//   不打开、不改写文件。★ 传「库内相对路径」rel：主进程以 activeLib 为根 + isInside/insideAnyRoot 守卫解析。
//   失败：明确 toast（不静默），与导出/删除等其它 ctx 项的反馈口径一致。
//   ★ v3.0 外壳批次（REQ-S01）：同一函数**兼收目录** —— rel 指向目录时主进程走 openPath 分支把它打开成窗口。
//     渲染层**不判 kind**：是否目录由主进程 statSync 定夺（唯一真源），渲染层只负责把 rel 递过去 + 报错。
//     这样文件夹右键项与文件右键项共用一条调用链，不存在「第二套打开逻辑」。
//   ★ 失败文案对目录要说得像目录（「打开文件夹位置失败」而不是「打开所在文件夹失败」），故接受 opts.label。
async function revealInFolder(rel, opts) {
  if (!rel) return;
  const isDirItem = !!(opts && opts.isDir);
  const failPrefix = isDirItem ? '打开文件夹位置失败：' : '打开所在文件夹失败：';
  if (!window.api || typeof window.api.workbenchReveal !== 'function') {
    toast('当前环境不支持' + (isDirItem ? '「打开文件夹位置」' : '「打开所在文件夹」'), true);
    return;
  }
  let res = null;
  try { res = await window.api.workbenchReveal({ rel }); } catch (_) { res = null; }
  if (!res || !res.ok) {
    toast(failPrefix + ((res && (res.message || res.error)) || '未知错误'), true);
  }
}

// ===== 右键菜单 =====
function hideCtxMenu() {
  closeFloat(ctxMenuEl, () => { ctxMenuEl.innerHTML = ''; }); // B4：关闭动效统一收口
}
// v3.1 REQ #9（静默即缺陷）：菜单项点击后**必须**有可感知结果。
//   旧式 `hideCtxMenu(); await handler();` —— handler 里若有守卫 `if (!xxx) return;`，
//   用户看到的就是「菜单消失了，什么都没变」。这里统一兜两层：
//     ① handler 抛错 → toast 说原因（原来异常直接冒到 unhandled rejection）；
//     ② handler 明确 `return false` → 视为「它知道这次做不了，但自己也说明了」，
//        只在**同时没吐过任何 toast** 时补一句兜底（不制造重复提示）。
//   ★ 「有没有吐过 toast」的判据 = 本次 handler 前后 toast 容器子节点数变化（轻量、无侵入）。
function ctxRunGuarded(label, handler) {
  const before = toastEl ? toastEl.children.length : 0;
  let r;
  try { r = handler(); } catch (err) {
    toast('「' + label + '」失败：' + ((err && err.message) || String(err)), true);
    return;
  }
  Promise.resolve(r).then((v) => {
    if (v === false) {
      const after = toastEl ? toastEl.children.length : 0;
      if (after <= before) toast('「' + label + '」当前不可用（换个状态或选中内容再试）', true);
    }
  }, (err) => {
    toast('「' + label + '」失败：' + ((err && err.message) || String(err)), true);
  });
}
function addCtxItem(label, handler, danger) {
  const item = document.createElement('div');
  item.className = 'ctx-item' + (danger ? ' danger' : '');
  item.textContent = label;
  item.addEventListener('click', async () => {
    hideCtxMenu();
    ctxRunGuarded(label, handler);
  });
  ctxMenuEl.appendChild(item);
}
// v2.15 第 3 件：分组标题（不可点，纯视觉分组）
function addCtxGroupLabel(text) {
  const lab = document.createElement('div');
  lab.className = 'ctx-group-label';
  lab.textContent = text;
  ctxMenuEl.appendChild(lab);
}
// v2.15 第 5 件：可灰置但保留「可点引导」的菜单项（块 G3：未配置 = 灰置不隐藏 + 点击给去处）
function addCtxItemSoft(label, handler, disabled) {
  const item = document.createElement('div');
  item.className = 'ctx-item' + (disabled ? ' is-disabled' : '');
  if (disabled) { item.setAttribute('aria-disabled', 'true'); item.title = label; }
  item.textContent = label;
  item.addEventListener('click', async () => {
    hideCtxMenu();
    ctxRunGuarded(label, handler);
  });
  ctxMenuEl.appendChild(item);
}
// 图片右键「识别文字」项（块 G1：落在 AI 分组内；G3：未配置则灰置 + 可执行引导，不静默隐藏）
//   入参 docSrc = 正文里那条 `![](...)` 的原始 src（**文档相对路径**）；此处换算成 ai:ocr 要的**库内相对路径**。
function addCtxOcrItem(docSrc) {
  const libRel = currentRel ? v215LibRelFromDoc(currentRel, docSrc) : docSrc;
  if (aiReady()) {
    addCtxItem('识别文字', () => ocrInlineImage(libRel));
  } else {
    addCtxItemSoft('识别文字（需配置支持看图的模型）', async () => {
      toast('需在 AI 设置填入支持视觉的模型（如 gpt-4o / claude）', true);
      openAiConfig(); // 直达设置；保留可点以便读屏读到原因（aria-disabled 而非 disabled）
    }, true);
  }
}
function showCtxMenu(x, y, node) {
  ctxMenuEl.innerHTML = '';
  if (node.kind === 'editor-ai') {
    // v3.0 批 8b（REQ-2403 前半）：表格网格编辑入口 —— 光标不在表内时由 openTablePanel 自己提示
    addCtxGroupLabel('表格');
    addCtxItem('编辑表格…', () => openTablePanel());
    // v2.15 第 3 件：AI 快捷指令组（仅编辑态 + 有文档、且光标不在行内本地图语法上时走这里）
    //   act 键复用 AI_ACTIONS（continue/rewrite/summarize/translate），不新造指令串
    addCtxGroupLabel('AI 快捷指令');
    addCtxItem('AI：续写', () => runCtxAi('continue'));
    addCtxItem('AI：改写', () => runCtxAi('rewrite'));
    addCtxItem('AI：总结', () => runCtxAi('summarize'));
    addCtxItem('AI：翻译', () => runCtxAi('translate'));
  } else if (node.kind === 'export') {
    addCtxItem('导出为 HTML', () => doExport('html', node.rel));
    addCtxItem('导出为 PDF', () => doExport('pdf', node.rel));
  } else if (node.kind === 'sync-image') {
    // v2.14 M1：**默认路径** = 存进库内 assets（本地图为主）；放第一条
    addCtxItem('保存到库内 assets', () => saveToAssets(node.path));
    // v2.15 第 5 件：图片组之后**恒接** AI 分组（块 G1/D8）——故用 afterImgBed 统一收尾，
    //   图床各守卫分支不得再 early-return 跳过 AI 分组（否则未配图床时「识别文字」被静默隐藏，违反铁律 10）。
    const afterImgBed = () => {
      addCtxGroupLabel('AI');
      addCtxOcrItem(node.path);
    };
    // 图床上传（§5.1 + v2.1 §13.2）：平台感知守卫——Gitee 槽仅认令牌（账密/SSH 不适用 REST）
    const st = lastSyncStatus;
    const configured = st && st.configured && imageCredsReady();
    if (!configured) {
      addCtxItem('上传到图床（' + imagePlatformLabel() + ' 凭据未配置）', async () => {
        toast(imagePlatformLabel() + ' 图床凭据未配置', true);
        openSyncSettings();
      });
      afterImgBed();
      return finishCtxMenu(x, y);
    }
    if (uploadingRels.has(node.path)) {
      addCtxItem('上传中…', () => {});
      afterImgBed();
      return finishCtxMenu(x, y);
    }
    if (st.rateRemaining === 0) {
      addCtxItem('上传到图床（余量已用完，' + fmtResetTime(st.rateResetAt) + ' 重置）', () => {
        toast('API 余量已用完，' + fmtResetTime(st.rateResetAt) + ' 重置', true);
      });
      afterImgBed();
      return finishCtxMenu(x, y);
    }
    addCtxItem('上传此图到图床', () => uploadAndReplace(node.path));
    afterImgBed();
  } else if (node.kind === 'dir') {
    // v2.10 M2②（§四-11 / §七）：目录不给删除入口——本轮只允许删文件，不做目录删除
    addCtxItem('新建文档', () => newFile(node.rel));
    addCtxItem('新建文件夹', () => newFolder(node.rel));
    // v3.0 批 4（REQ-2012）：在目录上导入 → 产物落该目录（relDir 由 importFiles 拼进 relPath）
    // v3.0 批 5（REQ-2101）：入口按场景开关门控 —— officeOn=false 时整组不出现（不灰显，直接不生成）
    if (isOfficeEnabled(activeLibId)) {
      addCtxItem('导入 Office 文档…', () => importOfficeByDialog(node.rel));
    }
    /* V3_S01_DIRCTX_REVEAL_BEGIN */
    // v3.0 外壳批次（REQ-S01 / 反馈 #1）：文件夹右键补「打开文件夹位置」。
    //   ★ 位置：紧贴「新建…」组之后、重命名之前 —— 与文件分支的「打开所在文件夹」位置契约对称
    //     （文件分支是「打开」之后紧跟定位项；两端都是「先内容动作、再系统位置动作、最后改名」）。
    //   ★ 文案用「打开文件夹位置」而不是照抄文件分支的「打开所在文件夹」：文件的语义是「去父目录里定位我」，
    //     文件夹的语义是「把这个文件夹本身打开」——两个不同动作给同名文案，用户会以为行为一样。
    //   ★ 同一条调用链：revealInFolder(node.rel, { isDir:true })，不新写打开逻辑、不新增 IPC。
    addCtxItem('打开文件夹位置', () => revealInFolder(node.rel, { isDir: true }));
    /* V3_S01_DIRCTX_REVEAL_END */
    addCtxItem('重命名', () => renameEntry(node.rel, node.name));
  } else if (node.rel) {
    addCtxItem('打开', () => openFile(node.rel));
    /* V219_B6_DOCCTX_REVEAL_BEGIN */
    // v2.19 B6：文档右键「打开所在文件夹」（需求 §6.3）——紧随「打开」，两个「打开」语义相邻便于定位。
    addCtxItem('打开所在文件夹', () => revealInFolder(node.rel));
    /* V219_B6_DOCCTX_REVEAL_END */
    addCtxItem('重命名', () => renameEntry(node.rel, node.name));
    // v2.14 M3：文档版本快照入口（在「重命名」之后、「导出为 HTML」之前）
    addCtxItem('历史版本…', () => openHistoryPanel(node.rel));
    // v3.0 批 8b（REQ-2402）：两版对比 —— 与「历史版本…」并存（回滚与对比是两个动作，不互相替代）
    addCtxItem('版本对比…', () => openDiffPanel(node.rel));
    // v3.0 批 8c（REQ-2401）：会议纪要「抽取行动项...」—— 与上面两个同区（都是对单篇文档的批量动作）
    addCtxItem('抽取行动项…', () => runMeetingExtract(node.rel));
    addCtxItem('导出为 HTML', () => doExport('html', node.rel));
    addCtxItem('导出为 PDF', () => doExport('pdf', node.rel));
    // v3.0 批 5（REQ-2102~2104）：导出为 Office —— 与上面 html/pdf（另存/打印）是**两套**，不硬映射
    const officeExp = officeExportMenuItems(node.rel);
    if (officeExp.length) {
      addCtxGroupLabel('导出为 Office');
      for (const it of officeExp) addCtxItem(it.label, it.run);
    }
    addCtxItem('删除（移入回收站）', () => deleteEntry(node.rel), true);
  } else {
    addCtxItem('新建文档', () => newFile(''));
    addCtxItem('新建文件夹', () => newFolder(''));
    // v3.0 批 4（REQ-2012）：库根空白处导入 → 落库根；批 5 起按 officeOn 门控
    if (isOfficeEnabled(activeLibId)) addCtxItem('导入 Office 文档…', () => importOfficeByDialog(''));
  }
  ctxMenuEl.classList.remove('hidden');
  const maxX = window.innerWidth - ctxMenuEl.offsetWidth - 8;
  const maxY = window.innerHeight - ctxMenuEl.offsetHeight - 8;
  ctxMenuEl.style.left = Math.max(8, Math.min(x, maxX)) + 'px';
  ctxMenuEl.style.top = Math.max(8, Math.min(y, maxY)) + 'px';
  playOpen(ctxMenuEl); // B4：菜单缩放淡入（鼠标触发，origin 用默认 50%/50%）
}
// sync-image 分支提前 return 用这个收尾（定位 + 显示）
function finishCtxMenu(x, y) {
  ctxMenuEl.classList.remove('hidden');
  const maxX = window.innerWidth - ctxMenuEl.offsetWidth - 8;
  const maxY = window.innerHeight - ctxMenuEl.offsetHeight - 8;
  ctxMenuEl.style.left = Math.max(8, Math.min(x, maxX)) + 'px';
  ctxMenuEl.style.top = Math.max(8, Math.min(y, maxY)) + 'px';
  playOpen(ctxMenuEl);
}

treeEl.addEventListener('contextmenu', (e) => {
  if (e.target !== treeEl) return;
  e.preventDefault();
  showCtxMenu(e.clientX, e.clientY, { kind: 'root', rel: '' });
});
listEl.addEventListener('contextmenu', (e) => {
  if (e.target !== listEl) return;
  e.preventDefault();
  showCtxMenu(e.clientX, e.clientY, { kind: 'root', rel: '' });
});
document.addEventListener('click', (e) => {
  if (!ctxMenuEl.classList.contains('hidden') && !ctxMenuEl.contains(e.target)) hideCtxMenu();
  if (!tocPanelEl.classList.contains('hidden') && !tocPanelEl.contains(e.target) && e.target !== btnToc) {
    tocPanelEl.classList.add('hidden');
  }
  if (!insertPanelEl.classList.contains('hidden') && !insertPanelEl.contains(e.target) && e.target !== el('btn-insert')) {
    hideInsertPanel();
  }
  if (!calPanelEl.classList.contains('hidden') && !calPanelEl.contains(e.target) && e.target !== statusClockEl) {
    closeCalendar(); // 日历关闭三通道之一：点击面板外（§14.4）
  }
  if (!shortcutPanelEl.classList.contains('hidden') && !shortcutPanelEl.contains(e.target) && e.target !== statusShortcutsEl) {
    closeShortcuts(); // v2.2 #12 快捷键面板：点击外部关闭
  }
  if (!slashEl.classList.contains('hidden') && !slashEl.contains(e.target)) {
    closeSlash(); // v2.16 M4-3：/ 斜杠菜单点击外部关闭
  }
});

// ===== 搜索 =====
let searchTimer = null;
searchEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const delay = fulltextEl.checked ? 350 : 0;
  searchTimer = setTimeout(() => {
    if (view === 'tree') renderTree();
    else renderList();
  }, delay);
});
fulltextEl.addEventListener('change', () => {
  if (fulltextEl.checked && view === 'tree') setView('list');
  else if (inListPaneView()) renderList(); // v2.9 P2：note / meeting 档下切「搜正文」同样即时重渲
});

btnNewFile.addEventListener('click', (e) => {
  // 同 btnExport：不阻止冒泡则菜单弹出即被 document 级监听关掉（新建看起来"没反应"）。
  e.stopPropagation();
  // #6 缺陷根因修复：原实现把菜单硬编码在 (innerWidth-220, 60)，与按钮实际位置脱钩，
  // 窗口尺寸/顶栏布局一变菜单就「跑偏」。改为锚定按钮矩形（与 btnExport 同款算法），
  // showCtxMenu 内部再做「不越界」clamp，任何窗口尺寸下菜单都紧贴按钮下方。
  const r = btnNewFile.getBoundingClientRect();
  const parent = currentRel ? parentDirOf(currentRel) : '';
  if (parent) showCtxMenu(r.left, r.bottom + 4, { kind: 'dir', rel: parent, name: parent });
  else showCtxMenu(r.left, r.bottom + 4, { kind: 'root', rel: '' });
});

// ===== 快捷键 =====
document.addEventListener('keydown', async (e) => {
  const active = document.activeElement || {};
  const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
  const mod = e.ctrlKey || e.metaKey;
  // v2.13 M2.3b §C6：审批弹层打开时**独占键盘**——Esc = 拒绝（安全默认），其余键不触发全局快捷键。
  //   正常路径由 #approve-mask 的 approveKeydown 先消费并 stopPropagation；此处是「焦点意外逃离弹层」
  //   时的兜底防线，保证 Esc 语义永不退化成「关闭即放行」。
  if (approveState) {
    if (e.key === 'Escape') { e.preventDefault(); approveAct('deny'); }
    return;
  }
  if (e.key === 'Escape') {
    // 优先级：面板/弹层 > 无干扰 > 沉浸全屏（v2.2 #11/#12 协调）——有弹层先关弹层，绝不被全屏退出抢先。
    if (findOpen) { closeFindBar(); return; } // v2.12：文档内查找条最优先关（Esc 从条上收回焦点到编辑器）
    if (moreOpen) { closeMoreMenu(); return; } // v2.5 R1
    if (!shortcutPanelEl.classList.contains('hidden')) {
      closeShortcuts(); // v2.2 #12 快捷键面板 Esc = 关闭
      statusShortcutsEl.focus(); // 焦点归还触发钮
      return;
    }
    if (!calPanelEl.classList.contains('hidden')) {
      closeCalendar(); // 日历 Esc = 关闭（§14.4）
      statusClockEl.focus(); // 焦点归还时钟
      return;
    }
    if (zenActive()) {
      exitZen(); // 无干扰模式下 Esc 优先退出无干扰（02 §3.4）
      return;
    }
    if (mindmapOpen) {
      closeMindmap(); // v2.4 F2：脑图预览 Esc 返回阅读
      return;
    }
    if (mindmapDualOn) { setMindmapDual(false); return; } // v2.5 R7：对照 Esc 收起
    // 其它浮层是否开着：开着则只关它们（现有行为不变），不误退全屏
    const hadPanel = !ctxMenuEl.classList.contains('hidden')
      || !tocPanelEl.classList.contains('hidden')
      || !insertPanelEl.classList.contains('hidden')
      || !cmdPaletteEl.classList.contains('hidden') // v2.16 M2-a：命令面板并入统一收口
      || !slashEl.classList.contains('hidden')      // v2.16 M4-3：/ 斜杠菜单（主动弹出面板，与 #selbar 的「附属态」语义不同）
      || !el('modal-mask').classList.contains('hidden'); // v2.16 M6 R3：主题面板已并入共享弹层（#modal-mask 一并覆盖）
    hideCtxMenu();
    tocPanelEl.classList.add('hidden');
    closeThemePanel();
    hideInsertPanel();
    closeCmdPalette(); // v2.16 M2-a：Esc 关命令面板（焦点从输入框收回 body）
    closeSlash();      // v2.16 M4-3：Esc 关 / 斜杠菜单
    // v2.8 S1 复审修：本分支必须排在「先关浮层」之后。原实现把它插在浮层清理之前，
    // 于是待办视图开着主题面板/大纲/插入面板时按 Esc → 视图跳回 list 而浮层不关，
    // 违反上文自述优先级「有弹层先关弹层」。有关闭动作发生过就不再抢后续 Esc 语义。
    if (hadPanel) return;
    if (view === 'todo' && todoPaneEl && !todoPaneEl.classList.contains('hidden')) {
      setView('list'); // v2.8 #4：待办视图 Esc 固定回列表视图（规范五 §6；面板内 Esc 由面板自身 keydown 先消费）
      return;
    }
    if (isFullscreen) toggleFullscreen(); // v2.2 #11：无弹层且全屏态才退全屏
    return;
  }
  // v2.16 M2-a：Ctrl+K = 全局命令面板（★ 不限 mode，阅读/编辑均可用；焦点在输入框内也可用）。
  //   原「插入链接」已迁到 Ctrl+Shift+K（见下方 isRichEdit() 分支）。
  //   ★ 本分支必须落在文件后段那条 `inInput || mod` 早退守卫**之前**，
  //     否则「输入框内按 / 带修饰键」会被守卫吞掉（命令面板要求全局可用）。
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    toggleCmdPalette();
    return;
  }
  // 日历面板键盘导航（§14.4，面板打开时）：←→ 切日、PgUp/PgDn 切月、Enter 选择
  if (!calPanelEl.classList.contains('hidden')) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveCalFocus(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); moveCalFocus(1); return; }
    if (e.key === 'PageUp') { e.preventDefault(); shiftMonth(-1); return; }
    if (e.key === 'PageDown') { e.preventDefault(); shiftMonth(1); return; }
    if (e.key === 'Enter') { e.preventDefault(); pickCalendarDay(calFocusDay); return; }
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'p') {
    // 编辑同步预览开关（§14.3）；仅编辑模式有意义
    e.preventDefault();
    if (isRichEdit()) togglePreview();
    else toast('先进入编辑模式再开启预览');
    return;
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
    // v2.12 键位改向（用户拍板）：Ctrl+Shift+F = **全库搜索**。
    // v2.18 M2：全库搜索**面板化** → 改指向「切到 search 标签 + 聚焦搜索面板输入框」（gotoSearchTab）。
    //   原「聚焦 T1 的 #search」是 M1 前行为；迁移项见清单 §3.1 新增④（#search 的 DOM/id 一字未动）。
    // 原「无干扰（禅）模式」挪到 Ctrl+Shift+Z（见下一分支）。必须先于无 shift 的 Ctrl+F 判断。
    e.preventDefault();
    gotoSearchTab();
    return;
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'z') {
    // v2.12 键位改向：无干扰（禅）模式（原 Ctrl+Shift+F）。两模式通用（02 §3.4）。
    // 编辑态下 CM 的 Shift-Ctrl-Z(redo) 已在 initCodeMirror 的 extraKeys 解绑（重做仍可用 Ctrl-Y）。
    e.preventDefault();
    toggleZen();
    return;
  }
  if (mod && e.key === '\\') {
    // v2.4 C1/C2：Ctrl+\ 侧边栏、Ctrl+Shift+\ 顶栏（收纳开关）；v2.16 M3-a：侧栏改三档循环
    e.preventDefault();
    if (e.shiftKey) toggleTopbar();
    else toggleSidebar();
    return;
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'a') {
    // v2.9 P4-B：AI 面板开合（须先于无 shift 的 Ctrl+A 全选分支；与顶栏钮同一 toggleAiPane）
    e.preventDefault();
    toggleAiPane();
    return;
  }
  if (mod && e.key.toLowerCase() === 's') {
    e.preventDefault();
    await save();
    return;
  }
  if (mod && e.key.toLowerCase() === 'e') {
    e.preventDefault();
    if (!currentRel) toast('先选一篇文档再编辑');
    else await requestMode(MODE_CYCLE[mode] || 'edit'); // v2.19 B7：三档循环 preview→edit→markdown→preview（裁决 4；与点击同路径 §15.4.2）
    return;
  }
  if (mod && e.key.toLowerCase() === 'f') {
    // v2.12 键位改向（用户拍板）：Ctrl+F = **文档内查找**（CM 查找条 #cm-find）。全库搜索已挪到 Ctrl+Shift+F。
    // 阅读态按 §C1 **自动切编辑态**：用户按 Ctrl+F 就是要找东西，让他再按一次 Ctrl+E 是多余的；
    // 阅读态 → 编辑态不写盘（只是把 currentRaw 填进编辑器），无数据丢失风险。
    // 切完立刻开查找条 + toast 说明；焦点落在查找输入框（键盘可达性，不停留在编辑器里）。
    e.preventDefault();
    if (!currentRel) { toast('先选一篇文档再查找'); return; }
    if (!isWritable()) {
      await requestMode('edit');
      if (!isWritable()) return; // 切模式被取消 / 正在切换中（modeInFlight）→ 不硬开
      toast('已切到编辑模式并打开文档内查找');
    }
    openFindBar(); // openFindBar 内部 findInputEl.focus()+select() → 焦点落在查找框
    return;
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    await newFolder(currentRel ? parentDirOf(currentRel) : '');
    return;
  }
  if (mod && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    await newFile(currentRel ? parentDirOf(currentRel) : '');
    return;
  }
  if (mod && e.key.toLowerCase() === 'b' && isRichEdit()) {
    e.preventDefault();
    wrapSelection('**');
    return;
  }
  // ===== v2.15 第 1 件：编辑格式化快捷键补齐（全部与 Ctrl+B 同口径：仅 mode==='edit' + preventDefault）=====
  //   ★ 数字键：Shift 会改变 e.key（Shift+1 → '!'），Ctrl+Shift+数字 一律按物理键位 e.code 判定。
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'i' && isRichEdit()) {
    e.preventDefault();
    v215ToggleWrap('*'); // 斜体（toggle）
    return;
  }
  if (mod && e.shiftKey && e.key.toLowerCase() === 'k' && isRichEdit()) {
    e.preventDefault();
    v215InsertLink(); // v2.16 M2-a：插入链接由 Ctrl+K 迁到 Ctrl+Shift+K（Ctrl+K 让给命令面板）
    return;
  }
  if (mod && e.shiftKey && !e.altKey && isRichEdit()) {
    const dm = /^Digit([1-9])$/.exec(e.code || '');
    const dn = dm ? Number(dm[1]) : 0;
    if (dn >= 1 && dn <= 6) { e.preventDefault(); v215BlockTransform('heading', dn); return; } // 一~六级标题
    if (dn === 7) { e.preventDefault(); v215BlockTransform('ordered'); return; } // 有序列表
    if (dn === 8) { e.preventDefault(); v215BlockTransform('bullet'); return; } // 无序列表
    if (dn === 9) { e.preventDefault(); v215BlockTransform('quote'); return; } // 引用
    if (e.key.toLowerCase() === 'c') { e.preventDefault(); v215ToggleCodeFence(); return; } // 代码块
  }
  if (e.key === '/' && mod && isRichEdit()) {
    e.preventDefault();
    showSyntaxHelp();
    return;
  }
  // v2.12：编辑态 Tab 缩进改由 CodeMirror 承担（initCodeMirror 的 extraKeys.Tab → replaceSelection('  ')），
  // 与旧 textarea 行为等价（插入两个空格、替换选区、光标随后、不跳焦点），且走 CM 撤销栈。
  // 旧分支判据 `document.activeElement === editorEl` 在 CM 下恒假（焦点落在 CM 内部 textarea），
  // 故此处不再重复处理，避免与 extraKeys 双写。
  // v2.16 M4-1b：阅读态零 chrome —— Alt 唤出悬停浮现条（顶栏收起时无内联入口，Alt 是键盘可达兜底）。
  //   仅「阅读态 + 非 zen + 无任何修饰键」时接管；Mod 组合键分支均在本处之前判定，不干扰既有 Alt 组合。
  if (e.key === 'Alt' && readerClean() && !zenActive() && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
    e.preventDefault();
    showZenBar();
    scheduleZenHide();
    return;
  }
  if (inInput || mod) return;
  // 翻页模式键位表（02 §3.4）：仅在阅读态生效，编辑态（编辑器聚焦）↑↓ 始终光标移动
  if (!isWritable() && settings.readerMode === 'paged') {
    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      pageTurn(1);
    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      pageTurn(-1);
    } else if (e.key === ' ') {
      e.preventDefault();
      pageTurn(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1); // ←→ 承接上下篇语义
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      readerEl.scrollTop = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      readerEl.scrollTop = readerEl.scrollHeight;
    }
    return;
  }
  // 滚动模式：现状不变（↑↓ 上下篇，PgUp/PgDn/Space 浏览器默认）
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    step(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    step(-1);
  }
});

function wrapSelection(token) {
  // v2.12：改走 CM 区间替换（撤销粒度 / 光标正确）；dirty 三件套保持原样（原实现未补发 input 事件）
  if (!cm) return;
  const start = editorEl.selectionStart;
  const end = editorEl.selectionEnd;
  const selected = editorEl.value.slice(start, end);
  cmSilent++;
  try {
    cm.replaceRange(token + selected + token, cm.posFromIndex(start), cm.posFromIndex(end));
    cm.setSelection(cm.posFromIndex(start + token.length), cm.posFromIndex(end + token.length));
  } finally { cmSilent--; }
  dirty = true;
  statusDirtyEl.classList.remove('hidden');
  updateStatus();
}

// ==================================================================
// v2.15 第 1 件：编辑格式化快捷键（Ctrl+I 斜体 / Ctrl+Shift+K 链接 / Ctrl+Shift+1..6 标题 /
//   Ctrl+Shift+7 有序 / 8 无序 / 9 引用 / Ctrl+Shift+C 代码块）—— v2.16 M2-a：链接键位由 Ctrl+K 改为 Ctrl+Shift+K
//   与 Ctrl+B 同口径：**仅 mode==='edit' 生效**、一律 preventDefault、落盘走 CM 区间替换
//   （保住撤销粒度 / 光标 / 滚动，cmSilent 抑制 change→input 桥，脏标记显式 markDirty）。
//   ★ 数字键坑：按住 Shift 会改变 e.key（Shift+1 → '!'、Shift+7 → '&'），故 Ctrl+Shift+数字
//     一律按**物理键位** e.code（Digit1..Digit9）判定，否则永远匹配不到。
// ==================================================================
/* v2.15_PURE_BEGIN */
// —— 行级变换（纯函数，无外部依赖；门禁按标记抽取后 new Function 单测）——
// 标题：同层 → 取消（回到纯文本）；异层 → 替换层数；无标题 → 加 N 个 # + 一个空格
function v215HeadingLine(line, level) {
  const m = /^(#{1,6})\s+(.*)$/.exec(line);
  if (m && m[1].length === level) return m[2];
  if (m) return '#'.repeat(level) + ' ' + m[2];
  return '#'.repeat(level) + ' ' + line;
}
// 有序列表：统一加 '1. '（渲染器自动递增）；已有编号则 toggle 去掉
function v215OrderedLine(line) {
  return /^\d+\.\s+/.test(line) ? line.replace(/^\d+\.\s+/, '') : '1. ' + line;
}
// 无序列表：加 '- '；已有则 toggle 去掉
function v215BulletLine(line) {
  return /^-\s+/.test(line) ? line.replace(/^-\s+/, '') : '- ' + line;
}
// 引用：加 '> '；已有则 toggle 去掉（不叠加成 '> > '）
function v215QuoteLine(line) {
  return /^>\s?/.test(line) ? line.replace(/^>\s?/, '') : '> ' + line;
}
// 整块按行变换（多行选区逐行处理，不是只处理首行）
function v215TransformBlock(block, kind, level) {
  const fn = kind === 'heading' ? function (l) { return v215HeadingLine(l, level); }
    : kind === 'ordered' ? v215OrderedLine
      : kind === 'bullet' ? v215BulletLine
        : v215QuoteLine;
  return block.split('\n').map(fn).join('\n');
}
// 光标所在段落 = 连续非空行；光标落在空行或空文本 → 返回 {from:0,to:0}（调用方据此判「无段落」）
function v215ParagraphRange(text, pos) {
  const lines = String(text || '').split('\n');
  if (typeof pos !== 'number' || pos < 0 || !lines.length) return { from: 0, to: 0 };
  let li = 0, off = 0;
  while (li < lines.length - 1 && pos > off + lines[li].length) { off += lines[li].length + 1; li++; }
  const blank = function (s) { return !String(s).trim(); };
  if (blank(lines[li])) return { from: 0, to: 0 };
  let a = li, b = li;
  while (a > 0 && !blank(lines[a - 1])) a--;
  while (b < lines.length - 1 && !blank(lines[b + 1])) b++;
  let from = 0;
  for (let i = 0; i < a; i++) from += lines[i].length + 1;
  let to = from;
  for (let i = a; i <= b; i++) { to += lines[i].length; if (i < b) to += 1; }
  return { from: from, to: to };
}
// 会话历史剪枝：只保留最近 maxMsgs 条（超出从最早丢）
function v215HistoryPrune(hist, maxMsgs) {
  if (!Array.isArray(hist)) return [];
  return hist.length > maxMsgs ? hist.slice(hist.length - maxMsgs) : hist;
}
// v2.15 第 3 件：右键 AI 的作用域区间 —— 有非空选区 → 选区原样；无选区 → 光标所在段落。
//   （空行 / 空文本时 v215ParagraphRange 返回 {from:0,to:0}，即 from==to，调用方据此判「无段落」）
function v215CtxAiRange(text, selFrom, selTo) {
  if (typeof selFrom === 'number' && typeof selTo === 'number' && selTo > selFrom) {
    return { from: selFrom, to: selTo, selected: true };
  }
  const pr = v215ParagraphRange(text, selFrom);
  return { from: pr.from, to: pr.to, selected: false };
}
/* v2.15_PURE_END */

// 统一落盘口（与 wrapSelection / insertText 同款）
function v215ApplyEdit(repFrom, repTo, repText, selFrom, selTo) {
  if (!cm) return;
  cmSilent++;
  try {
    cm.replaceRange(repText, cm.posFromIndex(repFrom), cm.posFromIndex(repTo));
    if (typeof selFrom === 'number') cm.setSelection(cm.posFromIndex(selFrom), cm.posFromIndex(selTo));
  } finally { cmSilent--; }
  dirty = true;
  statusDirtyEl.classList.remove('hidden');
  updateStatus();
  cm.focus();
}

// Ctrl+I：斜体 toggle（选区两侧正好是 token → 拆掉；否则包上）
function v215ToggleWrap(token) {
  if (!cm) return;
  if (!wysGuard('格式化')) return; // v3.1
  const value = editorEl.value;
  const s = editorEl.selectionStart, e = editorEl.selectionEnd, t = token.length;
  if (value.slice(s - t, s) === token && value.slice(e, e + t) === token) {
    v215ApplyEdit(s - t, e + t, value.slice(s, e), s - t, e - t);
    return;
  }
  v215ApplyEdit(s, e, token + value.slice(s, e) + token, s + t, e + t);
}

// Ctrl+Shift+1..6 / 7 / 8 / 9：按行前缀 toggle（选区覆盖的每一行；无选区则光标所在行）
function v215BlockTransform(kind, level) {
  if (!cm) return;
  if (!wysGuard('格式化')) return; // v3.1
  const value = editorEl.value;
  const s0 = editorEl.selectionStart, e0 = editorEl.selectionEnd;
  const from = value.lastIndexOf('\n', s0 - 1) + 1;
  let to = value.indexOf('\n', e0);
  if (to === -1) to = value.length;
  const block = value.slice(from, to);
  const out = v215TransformBlock(block, kind, level);
  if (out === block) { cm.focus(); return; }
  let sNew = s0, eNew = e0;
  if (s0 === e0) {
    // 无选区：光标按「行首前缀长度差」平移（与 insertText 的 wrapLine 口径一致：加前缀后落在前缀之后）
    const lines = block.split('\n');
    const outLines = out.split('\n');
    let li = 0, off = 0;
    while (li < lines.length - 1 && (s0 - from) > off + lines[li].length) { off += lines[li].length + 1; li++; }
    const col0 = (s0 - from) - off;
    const shift = outLines[li].length - lines[li].length;
    const colNew = Math.max(0, Math.min(col0 + shift, outLines[li].length));
    let newOff = 0;
    for (let i = 0; i < li; i++) newOff += outLines[i].length + 1;
    sNew = eNew = from + newOff + colNew;
  } else {
    sNew = from; eNew = from + out.length;
  }
  v215ApplyEdit(from, to, out, sNew, eNew);
}

// Ctrl+Shift+K：链接。有选区 → [选中文字](url) 且把 url 选中待替换；无选区 → [](url) 且光标落在 [] 内
//   （v2.16 M2-a 键位迁移：原 Ctrl+K 改为 Ctrl+Shift+K，Ctrl+K 让给命令面板）
function v215InsertLink() {
  if (!cm) return;
  if (!wysGuard('插入链接')) return; // v3.1
  const value = editorEl.value;
  const s = editorEl.selectionStart, e = editorEl.selectionEnd;
  const sel = value.slice(s, e);
  if (sel) {
    const u0 = s + 1 + sel.length + 2; // '[' + sel + '](' → url 起点
    v215ApplyEdit(s, e, '[' + sel + '](url)', u0, u0 + 3);
  } else {
    v215ApplyEdit(s, e, '[](url)', s + 1, s + 1);
  }
}

// Ctrl+Shift+C：代码块围栏。有选区 → 前后各一行围栏包裹；无选区 → 插入成对围栏且光标落中间
function v215ToggleCodeFence() {
  if (!cm) return;
  const value = editorEl.value;
  const s = editorEl.selectionStart, e = editorEl.selectionEnd;
  const sel = value.slice(s, e);
  if (sel) {
    const text = '```\n' + sel + '\n```';
    v215ApplyEdit(s, e, text, s, s + text.length);
  } else {
    v215ApplyEdit(s, e, '```\n\n```', s + 4, s + 4);
  }
}

// v2.16 M4-3：斜杠菜单「数学公式」落点——插入块级公式围栏，光标落在两条 $$ 之间的空行
function v216InsertMathBlock() {
  if (!cm) return;
  const s = editorEl.selectionStart, e = editorEl.selectionEnd;
  const t = '$$\n\n$$';
  v215ApplyEdit(s, e, t, s + 3, s + 3); // s+3 = '$$' + '\n' 之后，正好在两条换行之间的空行上
}

// ==================================================================
// v2.15 第 3 件：右键菜单「AI 快捷指令」组（仅 mode==='edit' 且已打开文档时出现）
//   作用域与面板内快捷按钮同口径：有非空选区 → 选区；无选区 → 取**光标所在段落**
//   （不整篇——右键是「就地处理这一段」的意图）。复用 aiScope()/runAi()/落盘 diff 链，不另开旁路。
// ==================================================================
async function runCtxAi(act) {
  if (!isWritable() || !currentRel) { toast('请先在编辑态打开一篇文档', true); return; }
  if (!cm) return;
  const r = v215CtxAiRange(editorEl.value || '', editorEl.selectionStart, editorEl.selectionEnd);
  if (r.to <= r.from) { toast('光标所在处没有可处理的段落', true); return; }
  // 无选区 → 把「光标段落」摆成选区，让 aiScope() 走「选中文本」分支（结果 diff 只动这一段）
  if (!r.selected) cm.setSelection(cm.posFromIndex(r.from), cm.posFromIndex(r.to));
  openAiPane(); // 结果（气泡 + 应用 diff）长在面板里，右键入口也要把面板亮出来
  await runAi(act, '');
}

// ==================================================================
// v2.16 M4-2：选区浮动工具条（编辑态，9 动作）
//   目的：为 M4-4「删 #syntax-bar」补替代品（M4-4 已完成，#syntax-bar 已删）。
//   9 动作**全部复用既有 v215 编辑函数**，不另造写回口；显示 / 隐藏 / 定位**唯一真源 = syncSelbar()**。
//   定位：position:fixed + cm.charCoords(pos,'window')（#reader 是 overflow-y:auto 滚动容器，
//     编辑态实际滚动发生在 CM 内层 .CodeMirror-scroll，absolute 锚点会漂）。
// ==================================================================
// 动作数据表（照 showInsertPanel() 的「数据驱动 + 动态生成」范式：省 HTML，且便于门禁从 JS 侧钉）
const SELBAR_ACTIONS = [
  { act: 'ai', label: '✦ 问 AI', title: '对此选区下达 AI 指令', cls: 'ai',
    run: () => { openAiPane(); try { aiInputEl.focus(); } catch (_) {} } },
  { sep: true },
  { act: 'bold', html: '<b>B</b>', title: '加粗', run: () => v215ToggleWrap('**') },
  { act: 'italic', html: '<i>I</i>', title: '斜体', run: () => v215ToggleWrap('*') },
  { act: 'strike', html: '<s>S</s>', title: '删除线', run: () => v215ToggleWrap('~~') },
  { act: 'code', html: '&lt;/&gt;', title: '行内代码', run: () => v215ToggleWrap('`') },
  { act: 'mark', label: 'H', title: '高亮', run: () => v215ToggleWrap('==') },
  { act: 'quote', label: '❝', title: '引用', run: () => v215BlockTransform('quote') },
  { act: 'link', label: '🔗', title: '链接', run: () => v215InsertLink() },
  { act: 'translate', label: '译', title: '翻译此选区', run: () => runCtxAi('translate') },
];
let selbarScrollRaf = 0;

function buildSelbar() {
  if (!selbarEl || selbarEl.childElementCount) return;
  // R4 ★★：**容器上委托一次 mousedown，无条件 preventDefault**——点按钮会把焦点从 CM 抢走 →
  //   选区塌陷 → editorEl.selectionStart/End 归零 → 所有格式化动作静默落空。preventDefault 保住
  //   焦点与选区（click 仍会正常派发）。这是本批最关键的实现细节，门禁与真机探针都钉住它。
  selbarEl.addEventListener('mousedown', (e) => { e.preventDefault(); });
  for (const it of SELBAR_ACTIONS) {
    if (it.sep) {
      const s = document.createElement('span');
      s.className = 'vsep';
      selbarEl.appendChild(s);
      continue;
    }
    const b = document.createElement('button');
    if (it.cls) b.className = it.cls;
    b.title = it.title;
    b.setAttribute('data-act', it.act);
    if (it.html) b.innerHTML = it.html; else b.textContent = it.label;
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); runSelbarAction(it.run); });
    selbarEl.appendChild(b);
  }
}

// 动作执行后调一次 syncSelbar（toggle 会把光标留在选区，浮条应就地更新）
function runSelbarAction(fn) {
  try { if (typeof fn === 'function') fn(); } finally { syncSelbar(); }
}

// 选区信息：非空且不只空白 / 换行才成立；返回 CM 位置对象 {from,to}
function selbarSelection() {
  if (!cm) return null;
  const sel = cm.getSelection();
  if (!sel || !sel.trim()) return null; // 空 / 纯空白 / 纯换行 → 不算选区
  return { from: cm.getCursor('from'), to: cm.getCursor('to') };
}

function selbarFocused() {
  return !!cm && (cm.hasFocus() || !!(editorEl && editorEl.contains(document.activeElement)));
}

function selbarShown() { return !!selbarEl && !selbarEl.classList.contains('hidden'); }

// 定位：横向居中于选区中点并 clamp 到 [8, innerWidth - barW - 8]；纵向优先上方，放不下则改下方
function positionSelbar(info) {
  const barW = selbarEl.offsetWidth || 240;
  const barH = selbarEl.offsetHeight || 30;
  const a = cm.charCoords(info.from, 'window');
  const b = cm.charCoords(info.to, 'window');
  const midX = (Math.min(a.left, b.right) + Math.max(a.left, b.right)) / 2;
  const left = Math.max(8, Math.min(midX - barW / 2, window.innerWidth - barW - 8));
  let top = a.top - barH - 8;
  if (top < 8) top = b.bottom + 8;
  selbarEl.style.left = Math.round(left) + 'px';
  selbarEl.style.top = Math.round(top) + 'px';
}

// ★ 显示 / 隐藏 / 定位唯一真源（同步执行：CM cursorActivity 已是事件粒度，避免 setTimeout 叠）
function syncSelbar() {
  if (!selbarEl) return;
  const info = selbarSelection();
  const show = isRichEdit() && !!info && !zenActive() && selbarFocused();
  if (!show) { selbarEl.classList.add('hidden'); return; }
  selbarEl.classList.remove('hidden'); // 先转可见才能量到 offsetWidth / offsetHeight
  positionSelbar(info);
}

function hideSelbar() {
  if (selbarScrollRaf) { cancelAnimationFrame(selbarScrollRaf); selbarScrollRaf = 0; }
  if (selbarEl) selbarEl.classList.add('hidden');
}

buildSelbar();
// 窗口失焦：隐藏（选区附属态，失焦即收）
window.addEventListener('blur', hideSelbar);
// v2.18 M4：关窗保护（§H4）—— 待审态下关窗拦截
window.addEventListener('beforeunload', (e) => {
  if (inReview()) {
    e.preventDefault();
    e.returnValue = '有 AI 改动待审，确定要离开吗？';
    return e.returnValue;
  }
});

// ==================================================================
// v2.16 M4-3：/ 斜杠命令菜单（行首独占触发，6 动作，捕获阶段接管键盘）
//   目的：为 M4-4「删 #syntax-bar」补齐另一半替代品（M4-4 已完成，已删）。
//   触发（R1，行首独占）：编辑态下当前行行首到光标以 '/' 起、query 无空白、光标右侧行内无余文。
//   键盘（R2）：在 #editor 上装**捕获阶段** keydown。CM5 把键绑在 #editor 的**后代**隐藏 textarea 上
//     → 捕获阶段必然先于 CM；CM 只对已处理键 preventDefault、**不 stopPropagation**。
//   ★ Esc 必须 stopPropagation —— 否则冒泡到全局 Esc 收口（hadPanel 那段）会连带关掉别的浮层。
// ==================================================================
const SLASH_W = 300;

// v2.16 M4-3b：「让 AI 续写」的段落锚点。斜杠菜单默认第 0 条，用户常在文末新起一行撞它；
//   此时光标落在空行 → v215ParagraphRange 返回 {from:0,to:0} → runCtxAi 弹「没有可处理的段落」（无用 toast）。
//   处置：**不改纯函数**（v215ParagraphRange 一字不动，反向钉由门禁守住），只在调用前把光标挪到
//   「上一非空行的行尾」，让「段落锚点」落到用户真正想续写的那一段。返回 true=已挪、false=未动。
function v216ContinueAnchor() {
  if (!cm) return false;
  const v = editorEl.value;
  const s = editorEl.selectionStart;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', ls);
  if (le === -1) le = v.length;
  if (v.slice(ls, le).trim() !== '') return false;   // 光标行非空 → 不动
  let i = ls - 1;                                    // 上一行的行尾（即 '\n' 的下标）
  while (i >= 0) {
    // ★ i===0 时必须显式取 ps=0：规范把 lastIndexOf(…, 负) 钳到 0，若 v[0]==='\n' 则返回 0
    //   → ps 恒为 1 → i 卡在 0 造成**死循环**（真机 P12c 的 "\n\n" 实测挂起 20s，已修）。
    const ps = i > 0 ? v.lastIndexOf('\n', i - 1) + 1 : 0;
    if (v.slice(ps, i).trim() !== '') {
      cm.setSelection(cm.posFromIndex(i), cm.posFromIndex(i));
      cm.focus();
      return true;
    }
    i = ps - 1;
  }
  return false;
}

const SLASH_ITEMS = [
  { icon: '✦', label: '让 AI 续写', hint: 'Tab', run: () => { v216ContinueAnchor(); runCtxAi('continue'); } },
  // 表格 insert 以 '\n' 开头（本意「接在已有文字后另起一行」）；行首 /query 删掉后该行已空 →
  //   会多留一个空行，故此处剥掉一个前导 '\n'（R3）。字面值一律经 mdSyntaxItem 取，禁止抄进菜单表。
  { icon: '▦', label: '表格', hint: '/table',
    run: () => { const it = mdSyntaxItem('表格（3 列）'); if (it) insertText(it.insert.replace(/^\n/, ''), it); } },
  { icon: '{ }', label: '代码块', hint: '/code', run: () => v215ToggleCodeFence() },
  { icon: '🖼', label: '图片', hint: '/img',
    run: () => { const it = mdSyntaxItem('图片'); if (it) insertText(it.insert, it); } },
  { icon: '✓', label: '待办', hint: '/todo',
    run: () => { const it = mdSyntaxItem('待办未完成'); if (it) insertText(it.insert, it); } },
  { icon: '∑', label: '数学公式', hint: '/math', run: () => v216InsertMathBlock() },
];
/* V3_GRAMMAR_UI_BEGIN */
// ===== v3.0 批 6b（REQ-2213 ②③④ / REQ-2214 ⑤ / REQ-2215 ⑥）：零语法入口 —— UI 接线 =====
// ★ 本区**只接线**：所有文本一律由 V3_GRAMMAR 区生成，这里既不拼 `##` 也不拼 `[[`。
//   （四处 `[[` 的语义全在纯函数区，UI 只负责把 from/to/insert 交给 cm 替换 —— 拼语法的地方只有一个。）
// ★ 纪律（与门禁 D 段同口径）：**没有任何路径会在用户没点头时改文件** ——
//   ①②③④ 都是点了按钮 / 按了回车才落笔；⑤ 只弹候选（回车才写）；⑥ 只弹提示（点了「加为关系」才写）。

// ★ ③ 斜杠卡片入口：类型名与骨架**全部**来自 grammarSlashCardItems()（源头是 CARD_TYPES）。
//   菜单表里一个字面都不抄 —— 加一种卡只改母表一处，这里自动多一条。
//   用户永远不用知道「卡片要打两个 `#`」：他说「我要一张人物卡」，`##` 由产品落笔。
for (const gi of grammarSlashCardItems()) {
  SLASH_ITEMS.push({
    icon: '◆',
    label: gi.label,
    hint: gi.alias,
    run: () => insertCardSkeleton(gi),
  });
}

/** 文档全文（优先 editorEl.value —— 与 insertText / slashDetect 取同一份，CM 只作兜底） */
function grammarDocText() {
  const v = String(editorEl.value == null ? '' : editorEl.value);
  if (v) return v.replace(/\r\n/g, '\n');
  return (cm && cm.getValue) ? String(cm.getValue()).replace(/\r\n/g, '\n') : '';
}

/** 光标偏移（越界一律夹到 [0, len]，不给后面留负数下标） */
function grammarCursorPos(len) {
  const n = Number(editorEl.selectionStart);
  return Math.max(0, Math.min(isFinite(n) ? n : 0, len));
}

/**
 * 光标所在卡的 [from, to) 字符区间 —— ②④ 的局部替换靠它（只换这一张卡，撤销也只回这一步）。
 * ★ 册内卡按行号切；L2（整篇就是一张卡）取全文。行号 → 偏移用逐行累加，不猜。
 */
function grammarCardAtCursor() {
  const text = grammarDocText();
  const pos = grammarCursorPos(text.length);
  const sp = splitCards(text, currentRel || '');
  const cards = (sp && sp.cards) || [];
  if (!cards.length) return { text: text, from: 0, to: text.length, card: null };
  if (sp.level === 2) return { text: text, from: 0, to: text.length, card: cards[0] };
  const lines = text.split('\n');
  const off = (i) => { let o = 0; for (let k = 0; k < i && k < lines.length; k++) o += lines[k].length + 1; return o; };
  for (let n = 0; n < cards.length; n++) {
    const from = off(cards[n].line - 1);
    const to = (n + 1 < cards.length) ? off(cards[n + 1].line - 1) : text.length;
    if (pos >= from && pos <= to) return { text: text, from: from, to: to, card: cards[n] };
  }
  return { text: text, from: 0, to: text.length, card: cards[0] };
}

/** ③ 斜杠插入骨架：插在当前行另起一段，光标选中「未命名」——直接打字就替换，不用先删 */
function insertCardSkeleton(gi) {
  if (!cm || !gi || !isRichEdit()) return;
  const value = grammarDocText();
  const start = grammarCursorPos(value.length);
  const end = Math.max(start, Math.min(Number(editorEl.selectionEnd) || start, value.length));
  const pre = value.slice(0, start);
  // 另起一段：行中插入补两个换行，行首插入补一个，段首不补（别在文档顶上凭空多出空行）
  const sep = pre === '' ? '' : (/\n\n$/.test(pre) ? '' : (/\n$/.test(pre) ? '\n' : '\n\n'));
  const block = sep + String(gi.insert || '');
  const at = block.indexOf(GRAMMAR_UNNAMED);
  const selFrom = start + (at >= 0 ? at : block.length);
  const selTo = at >= 0 ? selFrom + GRAMMAR_UNNAMED.length : selFrom;
  v215ApplyEdit(start, end, block, selFrom, selTo);
  toast('已插入「' + gi.label + '」卡骨架 —— 直接打字就替换掉「未命名」');
}

/** ② 卡片面板：改类型 / 加关系 / 加一段 —— 三件事都只改这张卡，留空的不动 */
function openCardGrammarPanel() {
  if (!cm) return;
  if (!isRichEdit()) { toast('切到编辑视图再用卡片面板'); return; }
  const range = grammarCardAtCursor();
  const cardName = (range.card && range.card.name) || '(当前文档)';
  const curLabel = String((range.card && range.card.fields && range.card.fields.typeLabel) || '');

  const body = document.createElement('div');
  const row = (labelText, node) => {
    const d = document.createElement('label');
    d.className = 'gr-row';
    const s = document.createElement('span');
    s.className = 'gr-k';
    s.textContent = labelText;
    d.appendChild(s);
    d.appendChild(node);
    body.appendChild(d);
  };
  const inp = (id, ph) => {
    const n = document.createElement('input');
    n.id = id; n.className = 'gr-in'; n.type = 'text'; n.placeholder = ph;
    return n;
  };
  const sel = document.createElement('select');
  sel.id = 'gr-type';
  sel.className = 'gr-in';
  for (const d of CARD_TYPES) {
    const o = document.createElement('option');
    o.value = d.label;
    o.textContent = d.label;
    sel.appendChild(o);
  }
  if (curLabel && CARD_TYPES.some((d) => d.label === curLabel)) sel.value = curLabel;
  row('类型（改卡头那一行）', sel);
  const rel = inp('gr-rel', '关系对象卡名，如 林清越');
  row('加关系', rel);
  const note = inp('gr-note', '关系说明（可空），如 师门同袍');
  row('关系说明', note);
  const sec = inp('gr-sec', '新段落名，如 口癖');
  row('加一段', sec);

  openModal({
    title: '卡片面板 · ' + cardName,
    message: '换类型只改卡头那一行；加关系写进「### 关系」段（带说明的会显示成带标签的实线）；加一段只追加标题。留空的不动。',
    body: body,
    okText: '应用到这张卡',
    size: 'm',
    onOk: () => {
      let slice = range.text.slice(range.from, range.to);
      const before = slice;
      const tl = String(sel.value || '').trim();
      if (tl && tl !== curLabel) slice = grammarSetType(slice, tl);
      const rt = String(rel.value || '').trim();
      if (rt) slice = grammarAddRelation(slice, rt, String(note.value || '').trim());
      const st = String(sec.value || '').trim();
      if (st) slice = grammarAddSection(slice, st);
      if (slice === before) { toast('没有要改的内容'); return undefined; }
      v215ApplyEdit(range.from, range.to, slice, range.from, range.from);
      toast('已改这张卡：' + cardName);
      return cardName;
    },
  });
}

/* ---------------- ⑤ 双链补全（打「沈」→「沈砚舟（人物）」→ 回车 → `[[沈砚舟]]`） ---------------- */
let wikiPopEl = null, wikiOpen = false, wikiIdx = 0, wikiList = [], wikiRaf = 0;
let wikiCache = { at: 0, list: [] };
const WIKI_LIMIT = 8;

/** 候选源 = 现有目录索引里的设定卡（卡名 + 目录名当类型标签）—— 不新起扫描、不新开通道 */
function wikiEntries() {
  const now = Date.now();
  if (wikiCache.at && now - wikiCache.at < 4000) return wikiCache.list;
  const out = [];
  for (const f of (flatFiles || [])) {
    const relp = String((f && f.rel) || '');
    if (!classifyCardFile(relp)) continue;
    const seg = relp.split('/');
    const base = seg[seg.length - 1] || '';
    out.push({
      name: String((f && f.name) || base).replace(/\.(md|markdown)$/i, ''),
      category: seg.length >= 2 ? seg[seg.length - 2] : '',   // 目录名就是中文类型名（设定/人物/…）
    });
  }
  wikiCache = { at: now, list: out };
  return out;
}

function wikiPop() {
  if (wikiPopEl && document.body.contains(wikiPopEl)) return wikiPopEl;
  wikiPopEl = document.createElement('div');
  wikiPopEl.id = 'wiki-pop';
  wikiPopEl.className = 'hidden';
  document.body.appendChild(wikiPopEl);
  return wikiPopEl;
}

function closeWiki() {
  wikiOpen = false; wikiList = []; wikiIdx = 0;
  if (wikiPopEl) wikiPopEl.classList.add('hidden');
}

function positionWiki() {
  if (!cm || !wikiPopEl) return;
  const c = cm.charCoords(cm.getCursor(), 'window');
  const w = wikiPopEl.offsetWidth || 260;
  const h = wikiPopEl.offsetHeight || 220;
  const left = Math.max(8, Math.min(c.left, window.innerWidth - w - 8));
  const top = Math.max(8, Math.min(c.bottom + 6, window.innerHeight - h - 8));
  wikiPopEl.style.left = Math.round(left) + 'px';
  wikiPopEl.style.top = Math.round(top) + 'px';
}

function renderWiki() {
  const p = wikiPop();
  p.textContent = '';
  const sh = document.createElement('div');
  sh.className = 'wh';
  sh.textContent = '补全 · ↑↓ 选 · 回车插入 · Esc 关';
  p.appendChild(sh);
  for (let i = 0; i < wikiList.length; i++) {
    const it = wikiList[i];
    const row = document.createElement('div');
    row.className = 'wi' + (i === wikiIdx ? ' on' : '');
    const nm = document.createElement('span');
    nm.className = 'wn';
    nm.textContent = it.name;
    row.appendChild(nm);
    if (it.category) {
      const tg = document.createElement('span');
      tg.className = 'wt';
      tg.textContent = '（' + it.category + '）';
      row.appendChild(tg);
    }
    // mousedown 而不是 click：click 之前 textarea 会先失焦，光标位置就丢了
    row.addEventListener('mousedown', (ev) => { ev.preventDefault(); wikiIdx = i; wikiAccept(); });
    p.appendChild(row);
  }
}

function syncWiki() {
  if (wikiRaf) return;
  wikiRaf = requestAnimationFrame(() => { wikiRaf = 0; syncWikiNow(); });
}

function syncWikiNow() {
  if (!isRichEdit() || !cm || zenActive()) { closeWiki(); return; }
  const text = grammarDocText();
  const info = wikiQueryAt(text, grammarCursorPos(text.length));
  if (!info) { closeWiki(); return; }
  const list = wikiSuggest(wikiEntries(), info.query, WIKI_LIMIT);
  if (!list.length) { closeWiki(); return; }   // 没有候选就整体收起（不留一个空壳在闪）
  if (!wikiOpen) wikiIdx = 0;
  if (wikiIdx >= list.length) wikiIdx = 0;
  wikiList = list;
  wikiOpen = true;
  const p = wikiPop();
  p.classList.remove('hidden');   // 先可见才能量到宽高再定位
  renderWiki();
  positionWiki();
}

function wikiMove(d) {
  if (!wikiList.length) return;
  wikiIdx = (wikiIdx + d + wikiList.length) % wikiList.length;
  renderWiki();
  positionWiki();
}

/** 回车 / 点击：交给 wikiApply 算出「换哪一段、换成什么」，本处不拼 `[[` */
function wikiAccept() {
  if (!wikiOpen || !wikiList.length) return;
  const it = wikiList[wikiIdx];
  const text = grammarDocText();
  const res = wikiApply(text, grammarCursorPos(text.length), it.name);
  closeWiki();
  if (!res) return;
  v215ApplyEdit(res.from, res.to, res.insert, res.cursor, res.cursor);
}

editorEl.addEventListener('keydown', (e) => {
  if (!wikiOpen) return;
  if (e.isComposing) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); wikiMove(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); wikiMove(-1); return; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); wikiAccept(); return; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeWiki(); return; }
}, true);
window.addEventListener('blur', closeWiki);

/* ---------------- ⑥ 宽容解析：只提示，不擅自改 ---------------- */
/**
 * 语法体检：扫 `设定/` 全部卡，列出「忘写卡头」「写了名字没加 `[[]]`」两类提示。
 * ★ 提示项**不带要改成的文本**（门禁 D3）：只有 hint 人话 + 两个动作按钮 ——
 *   「打开这张卡」永远可用；「加为关系」是**用户点了才写**（要动就点头）。
 */
async function grammarToleranceCheck() {
  let sources = [];
  try {
    const r = await window.api.novelRelScan({});
    sources = ((r && r.ok && r.data && r.data.sources) || []);
  } catch (_) { sources = []; }
  if (!sources.length) { toast('「设定」目录下还没有卡'); return; }
  const cards = [];
  for (const s of sources) {
    const sp = splitCards(String(s.text || ''), String(s.rel || ''));
    for (const c of (sp.cards || [])) {
      cards.push({ name: c.name, form: c.form, body: c.body, rel: String(s.rel || '') });
    }
  }
  const known = cards.map((c) => c.name).filter(Boolean);
  const notes = toleranceNotes(cards, known);

  const body = document.createElement('div');
  const head = document.createElement('div');
  head.className = 'gr-note-head';
  head.textContent = notes.length
    ? ('发现 ' + notes.length + ' 条可以补的地方 —— 都是**建议**，点了才改：')
    : '没发现问题：卡头都在、提到的卡名也都加了双链。';
  body.appendChild(head);
  for (const n of notes) {
    const row = document.createElement('div');
    row.className = 'gr-note';
    const tx = document.createElement('div');
    tx.className = 'gr-note-t';
    tx.textContent = n.hint;
    row.appendChild(tx);
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'outline-act';
    open.textContent = '打开这张卡';
    open.addEventListener('click', () => {
      const card = cards.filter((c) => c.name === n.name)[0];
      if (card) openFile(card.rel);
    });
    row.appendChild(open);
    if (n.kind === 'plain-mention' && n.target) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'outline-act';
      add.textContent = '加为关系';
      add.addEventListener('click', () => { addRelationFromNote(n); });
      row.appendChild(add);
    }
    body.appendChild(row);
  }
  openModal({ title: '语法体检', message: '用户是在用的过程中被教会语法的 —— 这里只提议，改不改你说了算。',
    body: body, okText: '知道了', hideOk: false, size: 'm' });
}

/** ⑥ 的「一键加」：用户点了才写 —— 正在编辑同一篇时不动盘，改成跳到编辑器里让他自己加 */
async function addRelationFromNote(n) {
  const card = (n && n.name) ? n.name : '';
  const target = (n && n.target) ? n.target : '';
  if (!card || !target) return;
  let sources = [];
  try {
    const r = await window.api.novelRelScan({});
    sources = ((r && r.ok && r.data && r.data.sources) || []);
  } catch (_) { sources = []; }
  let hit = null;
  for (const s of sources) {
    const sp = splitCards(String(s.text || ''), String(s.rel || ''));
    const idx = (sp.cards || []).findIndex((c) => c.name === card);
    if (idx >= 0) { hit = { rel: String(s.rel || ''), text: String(s.text || ''), idx: idx }; break; }
  }
  if (!hit) return;
  if (hit.rel === currentRel && dirty) { toast('这张卡正在编辑，先在编辑器里加吧', true); return; }
  const sp = splitCards(hit.text, hit.rel);
  const lines = hit.text.split('\n');
  const cards = sp.cards || [];
  const fromLine = cards[hit.idx].line - 1;
  const toLine = (hit.idx + 1 < cards.length) ? cards[hit.idx + 1].line - 1 : lines.length;
  const before = lines.slice(fromLine, toLine).join('\n');
  const after = grammarAddRelation(before, target, '');
  if (after === before) return;
  const next = lines.slice(0, fromLine).concat(after.split('\n'), lines.slice(toLine)).join('\n');
  let w;
  try { w = await window.api.writeFile(hit.rel, next); } catch (e) { toast('写入失败：' + (e && e.message), true); return; }
  if (!w || !w.ok) { toast('写入失败：' + ((w && w.error) || '未知错误'), true); return; }
  toast('已加为关系：' + card + ' → ' + target);
  await refresh();
}
/* V3_GRAMMAR_UI_END */
let slashOpen = false, slashFrom = 0, slashIdx = 0, slashQuery = '', slashRaf = 0;

function buildSlash() {
  if (!slashEl || slashEl.childElementCount) return;
  const sh = document.createElement('div');
  sh.className = 'sh';
  sh.textContent = '插入 · 输入筛选';
  slashEl.appendChild(sh);
  for (const it of SLASH_ITEMS) {
    const row = document.createElement('div');
    row.className = 'si';
    const ic = document.createElement('span');
    ic.className = 'sic';
    ic.textContent = it.icon;
    const lb = document.createElement('span');
    lb.className = 'sl-label';
    lb.textContent = it.label;
    const h = document.createElement('span');
    h.className = 'hint';
    h.textContent = it.hint;
    row.appendChild(ic); row.appendChild(lb); row.appendChild(h);
    slashEl.appendChild(row);
  }
}

// query = 行首 '/' 之后到光标的片段；空 query → 6 条全显。
// ★ 匹配口径（R5）：对 label 与「斜杠别名 hint（以 / 开头者，去前导 /）」做忽略大小写 substring。
//   注意：`Tab` 是**按键提示**（非搜索关键词），不参与匹配——否则 `/ta` 会同时命中「让 AI 续写(Tab)」
//   与「表格(table)」，与 R10 P3「/ta 只剩表格」的验收冲突。此口径已回报 team-lead 知悉。
function slashFiltered(q) {
  const query = String(q == null ? slashQuery : q).toLowerCase();
  if (!query) return SLASH_ITEMS.slice();
  return SLASH_ITEMS.filter((it) => {
    if (it.label.toLowerCase().indexOf(query) >= 0) return true;
    const alias = it.hint.charAt(0) === '/' ? it.hint.slice(1).toLowerCase() : '';
    return !!alias && alias.indexOf(query) >= 0;
  });
}

function renderSlash(list) {
  const rows = slashEl.querySelectorAll('.si');
  for (let i = 0; i < SLASH_ITEMS.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const at = list.indexOf(SLASH_ITEMS[i]);
    row.classList.toggle('hidden', at < 0);
    row.classList.toggle('on', at === slashIdx);
  }
}

function positionSlash() {
  if (!cm || !slashEl) return;
  const c = cm.charCoords(cm.getCursor(), 'window');
  const w = slashEl.offsetWidth || SLASH_W;
  const h = slashEl.offsetHeight || 200;
  const left = Math.max(8, Math.min(c.left, window.innerWidth - w - 8));
  const top = Math.max(8, Math.min(c.bottom + 6, window.innerHeight - h - 8));
  slashEl.style.left = Math.round(left) + 'px';
  slashEl.style.top = Math.round(top) + 'px';
}

// 触发判据（R1 行首独占）：返回 {from, cursor, query} 或 null
function slashDetect() {
  if (!isRichEdit() || !cm || zenActive()) return null;
  if (editorEl.selectionEnd !== editorEl.selectionStart) return null; // 选区非空 → 关
  const value = editorEl.value;
  const cursor = editorEl.selectionStart;
  const lineStart = value.lastIndexOf('\n', cursor - 1) + 1;
  if (cursor - lineStart < 1) return null;                     // 行首无 '/'
  if (value.charAt(lineStart) !== '/') return null;            // 行首必须是 '/'
  const lineEnd = value.indexOf('\n', cursor);
  if (value.slice(cursor, lineEnd === -1 ? value.length : lineEnd) !== '') return null; // 光标右侧行内有余文 → 关
  const query = value.slice(lineStart + 1, cursor);
  if (/\s/.test(query)) return null;                           // query 含空白 → 关
  return { from: lineStart, cursor: cursor, query: query };
}

function closeSlash() {
  slashOpen = false; slashQuery = '';
  if (slashEl) slashEl.classList.add('hidden');
}

// 显示 / 过滤唯一真源（rAF 合并高频 input / cursorActivity）
function syncSlash() {
  if (!slashEl) return;
  if (slashRaf) return;
  slashRaf = requestAnimationFrame(() => { slashRaf = 0; syncSlashNow(); });
}
function syncSlashNow() {
  if (!slashEl) return;
  const info = slashDetect();
  if (!info) { closeSlash(); return; }
  buildSlash();
  if (!slashOpen || info.query !== slashQuery) slashIdx = 0; // 新开 / query 变化 → 高亮回第 0 条
  slashQuery = info.query;
  slashFrom = info.from;
  slashOpen = true;
  const list = slashFiltered(info.query);
  if (!list.length) { closeSlash(); return; }                // 无命中 → 菜单整体关闭（本批裁定）
  if (slashIdx >= list.length) slashIdx = 0;
  slashEl.classList.remove('hidden');                        // 先转可见才能量到 offsetHeight
  renderSlash(list);
  positionSlash();
  // 与 #insert-panel 互斥（照 openThemePanel 逐点显式调用先例）——不去动 #selbar（选区非空 vs query 空，天然互斥）
  if (insertPanelEl && !insertPanelEl.classList.contains('hidden')) hideInsertPanel();
}

function slashMove(d) {
  const list = slashFiltered();
  if (!list.length) return;
  slashIdx = (slashIdx + d + list.length) % list.length;
  renderSlash(list);
}

function slashAccept() {
  if (!slashOpen) return;
  const list = slashFiltered();
  const it = list[slashIdx];
  const cursor = editorEl.selectionStart;
  const from = slashFrom;
  closeSlash();
  if (!it) return;
  // ★ 撤销原子性：删 '/query' 与动作插入合进一次 cm.operation()（CM5 history 会并成一步撤销）
  cm.operation(() => {
    v215ApplyEdit(from, cursor, '', from, from);
    it.run();
  });
}

buildSlash();

// ★ R2：捕获阶段接管键盘（仅菜单打开时生效）
editorEl.addEventListener('keydown', (e) => {
  if (!slashOpen) return;
  if (e.isComposing) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); slashMove(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); slashMove(-1); return; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); slashAccept(); return; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSlash(); return; }
}, true);
// 输入重算（input 由 CM change 桥接；cursorActivity / scroll 另在 initCodeMirror 挂）
editorEl.addEventListener('input', () => { syncSlash(); syncWiki(); });
window.addEventListener('blur', closeSlash);

// ===== 外部变更 =====
let refreshing = false;
async function onExternalChange() {
  if (refreshing) return;
  refreshing = true;
  try {
    const keep = currentRel;
    await refresh(true); // v2.6 D9：外部变更静默刷新，不重播列表交错入场
    if (!keep) return;
    if (!flatFiles.some((f) => f.rel === keep)) return;
    if (dirty) return; // 正在编辑时不覆盖内容
    const res = await window.api.readFile(keep);
    if (res.ok && res.raw !== currentRaw) {
      currentRaw = res.raw;
      await renderCurrent();
      toast('检测到外部修改，已刷新');
    }
  } finally {
    refreshing = false;
  }
}
window.api.onExcerptsChanged(onExternalChange);

// ============================================================
// ===== 图床与文档同步（v2.0.0，规格 docs/v2/06，契约 docs/v2/03 §4.2）
// 渲染层只发指令只收结果：token 永不出主进程，网络全走 IPC 中转
// ============================================================

// 错误码 → 提示语尾巴（06 §7 映射表）。message 本体来自后端（已脱敏），此处只补「怎么办」。
const SYNC_ERR_TAIL = {
  // v2.5 R8 §15.3.3：指路词对齐三 Tab 新页名（GitHub / Gitee / 通用），旧「凭据/图床/同步/高级」已不存在
  1002: '请到「GitHub」或「Gitee」页配置仓库地址',
  1004: '', 1005: '请到「GitHub」页重新粘贴令牌', 1006: '',
  2001: '请到「通用」页检查网络或代理设置', 2002: '', 2003: '请到「通用」页检查代理地址',
  3001: '请到「GitHub」页重新粘贴 PAT', 3002: '请确认已勾选该仓库且 Contents 为 Read and write', 3003: '',
  4001: '请检查用户名/仓库名拼写与可见性', 4002: '请检查分支名（默认 main）',
  4004: '', 4005: '请稍后再同步', 5002: '',
  // v2.1 §13.5：SSH 通道错误（gitcli.classifyCliError）
  1007: '请安装 git，或改用令牌方式',
  3004: '请确认 ssh-agent 已加载密钥且已信任该主机（可运行 ssh -T git@github.com / git@gitee.com 自测）',
  9001: '详见 diag.log',
};
function syncErrText(res) {
  if (!res) return '同步出现问题';
  const tail = SYNC_ERR_TAIL[res.code];
  return res.message + (tail ? '（' + tail + '）' : '');
}

// ===== 同步状态条（§3）=====
const syncBarEl = el('sync-bar');
const syncInfoEl = el('sync-info');
const syncIconEl = el('sync-icon');
const syncTextEl = el('sync-text');
const btnSyncNow = el('btn-sync-now');

let syncBusy = false;          // 前端镜像 inFlight（按钮 spinner / 防重入）
let lastSyncStatus = null;     // getSyncStatus 缓存
let syncCfgCache = null;       // getSyncConfig 缓存（v2.1：图床平台感知守卫用）
// v2.14 M1：pasteHintShown 已移除——粘贴不再依赖「图床是否配置」，默认直接存库内 assets

// ==================================================================
// v2.15 M3：库内 Git 提交 / 推送面板（数据源 git:status / commit / push / log）
//   非弹层浮层；提交 / 推送成功后刷新状态区 + 历史区；isRepo===false 给「会自动初始化」说明（非错误态）。
// ==================================================================
/* v2.15_M3_PURE_BEGIN */
// 改动计数：changes.{added,modified,deleted} 后端口径是**数组**，此处归一为计数
function v215GitCounts(changes) {
  const c = changes || {};
  const n = function (a) { return Array.isArray(a) ? a.length : 0; };
  const added = n(c.added), modified = n(c.modified), deleted = n(c.deleted);
  return { added: added, modified: modified, deleted: deleted, total: added + modified + deleted };
}
// 提交闸门：无改动 → 灰置；提交信息为空 → 灰置
function v215CommitGate(counts, message) {
  const total = counts && counts.total ? counts.total : 0;
  if (!total) return { ok: false, reason: '没有需要提交的改动' };
  if (!String(message == null ? '' : message).trim()) return { ok: false, reason: '请填写提交信息' };
  return { ok: true };
}
/* v2.15_M3_PURE_END */

let gitStatusCache = null;   // 最近一次 gitStatus 结果
let gitCommits = [];         // 最近一次 gitLog 结果
let gitMsgDraft = '';        // 提交信息草稿（重渲染不丢）
let gitBusy = false;
let gitPanelMsg = '';        // 面板内提示文案
let gitPanelMsgKind = '';    // '' | 'ok' | 'err'

function gitShortDate(s) {
  const t = String(s == null ? '' : s);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  return m ? (m[1] + '-' + m[2] + '-' + m[3]) : t.slice(0, 10);
}
function closeGitPanel() {
  const p = el('git-panel');
  if (p) p.classList.add('hidden');
}
function toggleGitPanel(anchor) {
  const p = el('git-panel');
  if (!p) return;
  if (!p.classList.contains('hidden')) { closeGitPanel(); return; }
  p.classList.remove('hidden');
  renderGitPanel();
  const r = anchor ? anchor.getBoundingClientRect() : null;
  // v3.0 外壳批次（REQ-S05）：锚点由顶栏改到底栏后，原 `r.bottom + 6` 会被 Math.min 拉到窗口中部
  //   （面板悬在半空、离按钮一整屏）→ 改为「下方放得下就向下、放不下就向上」。
  //   ★ r.width || r.height 是必要判别：getBoundingClientRect() 对 display:none 元素返回全 0 矩形，
  //     只判 r 真值会把浮层定位到左上角 (8,8)。
  const PW = p.offsetWidth || 340;
  if (r && (r.width || r.height)) {
    const below = r.bottom + 6;
    const above = r.top - p.offsetHeight - 6;
    p.style.left = Math.max(8, Math.min(r.left, window.innerWidth - PW - 8)) + 'px';
    p.style.top = (below + p.offsetHeight <= window.innerHeight - 8) ? below + 'px' : Math.max(8, above) + 'px';
  } else {
    // 无锚点（命令面板 'git' 项 / 锚点不可见）：右下角贴边 + 垂直偏上，避免落在 (0,0)
    p.style.left = (window.innerWidth - PW - 24) + 'px';
    p.style.top = Math.max(24, (window.innerHeight - p.offsetHeight) / 2 - 40) + 'px';
  }
  refreshGit();
}
async function refreshGit() {
  try {
    const st = await window.api.gitStatus();
    if (st && st.ok) {
      gitStatusCache = st;
    } else {
      gitStatusCache = null;
      gitPanelMsg = '读取状态失败：' + ((st && st.error) || '未知错误');
      gitPanelMsgKind = 'err';
    }
  } catch (e) {
    gitStatusCache = null;
    gitPanelMsg = '读取状态失败：' + ((e && e.message) || String(e));
    gitPanelMsgKind = 'err';
  }
  try {
    const lg = await window.api.gitLog();
    gitCommits = (lg && lg.ok && Array.isArray(lg.commits)) ? lg.commits : [];
  } catch (e) {
    gitCommits = [];
  }
  renderGitPanel();
}
function gitLine(label, value) {
  const l = document.createElement('div');
  l.className = 'git-line';
  const k = document.createElement('span');
  k.className = 'git-k';
  k.textContent = label;
  l.appendChild(k);
  l.appendChild(document.createTextNode(value));
  return l;
}
function renderGitPanel() {
  const p = el('git-panel');
  if (!p) return;
  p.innerHTML = '';
  const st = gitStatusCache;
  const counts = v215GitCounts(st ? st.changes : null);

  // ---- 状态区 ----
  const sec1 = document.createElement('div'); sec1.className = 'git-sec';
  const t1 = document.createElement('div'); t1.className = 'git-sec-title'; t1.textContent = '状态';
  sec1.appendChild(t1);
  if (!st) {
    const l = document.createElement('div'); l.className = 'git-line';
    const n = document.createElement('span'); n.className = 'git-note';
    n.textContent = gitPanelMsg || '读取状态失败';
    l.appendChild(n);
    sec1.appendChild(l);
  } else if (!st.isRepo) {
    const l = document.createElement('div'); l.className = 'git-line';
    const n = document.createElement('span'); n.className = 'git-note';
    n.textContent = '当前库还不是 Git 仓库，提交时会自动初始化（本地库，无远端）。';
    l.appendChild(n);
    sec1.appendChild(l);
  } else {
    sec1.appendChild(gitLine('分支：', st.branch || '（未检出）'));
    const l2 = document.createElement('div'); l2.className = 'git-line';
    const k2 = document.createElement('span'); k2.className = 'git-k'; k2.textContent = '改动：';
    l2.appendChild(k2);
    ['+' + counts.added, '~' + counts.modified, '-' + counts.deleted].forEach(function (s, i) {
      if (i) l2.appendChild(document.createTextNode(' '));
      const c = document.createElement('span'); c.className = 'git-count'; c.textContent = s;
      l2.appendChild(c);
    });
    sec1.appendChild(l2);
    sec1.appendChild(gitLine('领先 / 落后 origin：', (st.ahead || 0) + ' / ' + (st.behind || 0)));
  }
  p.appendChild(sec1);

  // ---- 提交区 ----
  const sec2 = document.createElement('div'); sec2.className = 'git-sec';
  const t2 = document.createElement('div'); t2.className = 'git-sec-title'; t2.textContent = '提交';
  sec2.appendChild(t2);
  const fld = document.createElement('div'); fld.className = 'git-field';
  const msg = document.createElement('input');
  msg.type = 'text'; msg.id = 'git-msg'; msg.placeholder = '提交信息，例：更新读书笔记'; msg.value = gitMsgDraft;
  const cbtn = document.createElement('button');
  cbtn.type = 'button'; cbtn.id = 'git-commit'; cbtn.textContent = '提交';
  const gate = v215CommitGate(counts, gitMsgDraft);
  cbtn.disabled = gitBusy || !gate.ok;
  cbtn.title = gate.ok ? '' : gate.reason;
  msg.addEventListener('input', function () {
    gitMsgDraft = msg.value;
    const g = v215CommitGate(counts, msg.value);
    cbtn.disabled = gitBusy || !g.ok;
    cbtn.title = g.ok ? '' : g.reason;
  });
  cbtn.addEventListener('click', async function () {
    if (gitBusy) return;
    gitBusy = true;
    gitPanelMsg = '提交中…'; gitPanelMsgKind = '';
    renderGitPanel();
    try {
      const r = await window.api.gitCommit(gitMsgDraft.trim());
      if (r && r.ok) { gitPanelMsg = '已提交 ' + (r.sha7 || ''); gitPanelMsgKind = 'ok'; gitMsgDraft = ''; }
      else { gitPanelMsg = '提交失败：' + ((r && r.error) || '未知错误'); gitPanelMsgKind = 'err'; }
    } catch (e) { gitPanelMsg = '提交失败：' + ((e && e.message) || String(e)); gitPanelMsgKind = 'err'; }
    gitBusy = false;
    await refreshGit();
  });
  fld.appendChild(msg); fld.appendChild(cbtn);
  sec2.appendChild(fld);
  p.appendChild(sec2);

  // ---- 推送区 ----
  const sec3 = document.createElement('div'); sec3.className = 'git-sec';
  const t3 = document.createElement('div'); t3.className = 'git-sec-title'; t3.textContent = '推送';
  const prow = document.createElement('div'); prow.className = 'git-btn-row';
  const pbtn = document.createElement('button');
  pbtn.type = 'button'; pbtn.id = 'git-push'; pbtn.textContent = '推送';
  pbtn.disabled = gitBusy;
  pbtn.title = (st && st.isRepo) ? '推送到 origin' : '还不是 Git 仓库，先提交';
  pbtn.addEventListener('click', async function () {
    if (gitBusy) return;
    gitBusy = true;
    gitPanelMsg = '推送中…'; gitPanelMsgKind = '';
    renderGitPanel();
    try {
      const r = await window.api.gitPush();
      if (r && r.ok) { gitPanelMsg = '已推送到 ' + (r.branch || ''); gitPanelMsgKind = 'ok'; }
      else { gitPanelMsg = '推送失败：' + ((r && r.error) || '未知错误'); gitPanelMsgKind = 'err'; }
    } catch (e) { gitPanelMsg = '推送失败：' + ((e && e.message) || String(e)); gitPanelMsgKind = 'err'; }
    gitBusy = false;
    await refreshGit();
  });
  prow.appendChild(pbtn);
  sec3.appendChild(t3); sec3.appendChild(prow);
  p.appendChild(sec3);

  if (gitPanelMsg) {
    const m = document.createElement('div');
    m.className = 'git-msg' + (gitPanelMsgKind === 'ok' ? ' is-ok' : (gitPanelMsgKind === 'err' ? ' is-err' : ''));
    m.textContent = gitPanelMsg;
    p.appendChild(m);
  }

  // ---- 历史区（只读，最近 20 条）----
  const sec4 = document.createElement('div'); sec4.className = 'git-sec';
  const t4 = document.createElement('div'); t4.className = 'git-sec-title'; t4.textContent = '最近提交';
  sec4.appendChild(t4);
  if (!gitCommits.length) {
    const e0 = document.createElement('div'); e0.className = 'git-empty'; e0.textContent = '暂无提交记录';
    sec4.appendChild(e0);
  } else {
    gitCommits.slice(0, 20).forEach(function (c) {
      const row = document.createElement('div'); row.className = 'git-log-item';
      const sha = document.createElement('span'); sha.className = 'git-sha'; sha.textContent = c.sha7 || '';
      const sub = document.createElement('span'); sub.className = 'git-subject';
      sub.textContent = c.subject || ''; sub.title = c.subject || '';
      const dt = document.createElement('span'); dt.className = 'git-date'; dt.textContent = gitShortDate(c.date);
      row.appendChild(sha); row.appendChild(sub); row.appendChild(dt);
      sec4.appendChild(row);
    });
  }
  p.appendChild(sec4);
}
const btnGit = el('btn-git');
if (btnGit) btnGit.addEventListener('click', function (e) { e.stopPropagation(); toggleGitPanel(btnGit); });
document.addEventListener('click', function (e) {
  const p = el('git-panel');
  if (!p || p.classList.contains('hidden') || p.contains(e.target)) return;
  if (btnGit && (e.target === btnGit || btnGit.contains(e.target))) return;
  closeGitPanel();
});
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeGitPanel(); });

// v2.1 §13.2：图床槽平台感知（账密/SSH 都不适用于 REST 上传，仅令牌可用）
function imageCredsReady() {
  const cfg = syncCfgCache;
  if (!cfg || !cfg.imageRepo || !cfg.imageRepo.enabled || !cfg.imageRepo.owner || !cfg.imageRepo.repo) return false;
  const p = cfg.imageRepo.platform || 'github';
  const a = (cfg.auth && cfg.auth[p]) || {};
  return !!a.hasToken;
}
function imagePlatformLabel() {
  const p = syncCfgCache && syncCfgCache.imageRepo ? (syncCfgCache.imageRepo.platform || 'github') : 'github';
  return p === 'gitee' ? 'Gitee' : 'GitHub';
}

function fmtSyncTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const sameYear = d.getFullYear() === now.getFullYear();
  return (sameYear ? '' : d.getFullYear() + '-') + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function fmtResetTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function setSyncBarRunning(on) {
  syncBarEl.classList.toggle('sync-running', !!on);
  btnSyncNow.innerHTML = on ? '<span class="spin"></span>' : '⟳';
  btnSyncNow.disabled = !!on;
  btnSyncNow.title = on ? '同步中…' : '立即同步';
}

async function refreshSyncBar() {
  try {
    // v2.1：顺带刷新配置缓存（图床平台感知守卫依赖，双请求并行不加延迟）
    const [res, cfgRes] = await Promise.all([
      window.api.getSyncStatus({ libraryId: activeLibId }),
      window.api.getSyncConfig(),
    ]);
    if (cfgRes.ok) syncCfgCache = cfgRes.data;
    if (!res.ok) return;
    lastSyncStatus = res.data;
    renderSyncBar();
  } catch (_) { /* 状态条静默，不打断主流程 */ }
}

function renderSyncBar() {
  const s = lastSyncStatus;
  if (syncBusy) return; // 进行中态由 setSyncBarRunning 接管
  syncIconEl.textContent = '☁';
  if (!s || !s.configured || (!s.hasToken && !s.bound)) {
    syncInfoEl.classList.remove('disabled');
    syncTextEl.innerHTML = '云同步未配置';
    syncInfoEl.title = '点击打开同步与图床设置';
    return;
  }
  // 冲突待处理优先级最高（§3.2 态 6：数据安全，accent 非错误）
  if (s.conflictsPending > 0) {
    syncTextEl.innerHTML = '<span class="num">' + s.conflictsPending + ' 个冲突待处理</span>';
    syncInfoEl.title = '点击处理同步冲突';
    return;
  }
  if (s.lastError && s.lastError.code) {
    syncTextEl.innerHTML = '<span class="err">⚠ 同步失败</span>';
    syncInfoEl.title = '上次同步失败：' + (s.lastError.message || '') + '。点击打开设置';
    return;
  }
  const t = s.lastSyncedAt ? fmtSyncTime(s.lastSyncedAt) : '从未同步';
  const dirtyPart = s.dirtyCount > 0
    ? ' · <span class="num">' + s.dirtyCount + ' 处未同步</span>' : '';
  syncTextEl.innerHTML = '上次同步 ' + t + dirtyPart;
  syncInfoEl.title = (s.dirtyCount > 0 ? s.dirtyCount + ' 处改动待同步。' : '') + '点击打开同步与图床设置';
}

// ===== 「立即同步」五态（§3.3）=====
async function onSyncNow() {
  if (syncBusy) return;
  const s = lastSyncStatus;
  if (!s || !s.configured || (!s.hasToken && !s.bound)) {
    openSyncSettings();
    return;
  }
  if (s.conflictsPending > 0) {
    // 先处理后同步（§3.4：防 .conflict 副本滚雪球）
    await openConflictPanel(null);
    return;
  }
  // 编辑态保护（§3.4：渲染层职责，主进程不管编辑态）
  if (dirty && currentRel) {
    const go = await askSyncWithDirty();
    if (!go) return;
  }
  await doSyncNow();
}

// dirty 三按钮弹窗：「先保存并同步」/「仍然同步」/「取消」（§3.4）
function askSyncWithDirty() {
  const meta = flatFiles.find((f) => f.rel === currentRel);
  const name = meta ? meta.title : currentRel;
  const wrap = document.createElement('div');
  const msg = document.createElement('div');
  msg.className = 'conflict-hint';
  msg.textContent = '编辑中的《' + name + '》未保存，同步拉取可能覆盖它。建议先保存或稍后同步。';
  const row = document.createElement('div');
  row.className = 'modal-actions';
  const btnCancel = document.createElement('button');
  btnCancel.textContent = '取消';
  btnCancel.addEventListener('click', () => closeModal(null));
  const btnForce = document.createElement('button');
  btnForce.textContent = '仍然同步';
  btnForce.addEventListener('click', () => closeModal('force'));
  const btnSaveSync = document.createElement('button');
  btnSaveSync.className = 'primary';
  btnSaveSync.textContent = '先保存并同步';
  btnSaveSync.addEventListener('click', () => closeModal('save'));
  row.appendChild(btnCancel);
  row.appendChild(btnForce);
  row.appendChild(btnSaveSync);
  wrap.appendChild(msg);
  wrap.appendChild(row);
  return openModal({
    title: '同步前确认', wide: false, body: wrap, hideOk: true, cancelText: null,
  }).then((r) => {
    if (r === 'save') return save().then(() => true);
    if (r === 'force') return true;
    return false; // null（Esc / 点遮罩 / 取消）
  });
}

async function doSyncNow(strategy) {
  syncBusy = true;
  setSyncBarRunning(true);
  syncTextEl.innerHTML = '同步中…';
  try {
    const res = await window.api.syncNow({ libraryId: activeLibId, strategy: strategy || null });
    if (res.ok && res.code === 0) {
      const d = res.data || {};
      toast('同步完成：推送 ' + (d.pushed || 0) + ' · 拉取 ' + (d.pulled || 0) + ' · 删除 ' + (d.deleted || 0));
      // v2.9 P4（块 A §A2）：同步成功 → 流光掠行，y 取同步条中线（与成功 toast 同帧）
      //   v3.0 外壳批次：同步条已迁底栏 → y 落在窗口底部，观感由「顶栏下方掠光」变「底栏掠光」（预期变化，非缺陷）
      try {
        const sb = syncBarEl ? syncBarEl.getBoundingClientRect() : null;
        if (sb && sb.height) FX.streak(sb.top + sb.height / 2);
      } catch (_) {}
    } else if (res.ok && res.code === 6003) {
      toast('已是最新，无变更');
      try {
        const sb2 = syncBarEl ? syncBarEl.getBoundingClientRect() : null;
        if (sb2 && sb2.height) FX.streak(sb2.top + sb2.height / 2);
      } catch (_) {}
    } else if (res.ok && res.code === 6001) {
      const d = res.data || {};
      const list = d.conflicts || [];
      toast('同步完成，' + list.length + ' 个冲突待处理', true);
      await openConflictPanel(list);
    } else if (!res.ok && res.code === 6005) {
      // 首次同步本地远端均有内容：策略选择（§4.4，两卡无预选）
      syncBusy = false;
      setSyncBarRunning(false);
      const pick = await askFirstSyncStrategy();
      if (pick) return await doSyncNow(pick);
      return; // 取消 = 不执行任何同步
    } else {
      toast(syncErrText(res), true);
    }
  } catch (e) {
    toast('同步出现问题：' + (e && e.message ? e.message : '未知异常'), true);
  } finally {
    syncBusy = false;
    setSyncBarRunning(false);
    await refreshSyncBar();
    // 同步可能拉取/删除了文件，刷新侧栏与当前文档
    try { await onExternalChange(); } catch (_) {}
  }
}

// 6005 首次同步策略：远端优先 / 本地优先，均无预选（重大意图显式选择，§4.4）
function askFirstSyncStrategy() {
  let picked = null;
  const wrap = document.createElement('div');
  const msg = document.createElement('div');
  msg.className = 'conflict-hint';
  msg.textContent = '本地库与远端仓库都有内容，且是第一次同步。请选择以哪边为准（另一边不会丢失）：';
  const row = document.createElement('div');
  row.className = 'sync-strategy';
  const cards = [
    { id: 'theirs', name: '远端优先', desc: '拉取远端内容；同名冲突文件自动生成冲突副本保护' },
    { id: 'ours', name: '本地优先', desc: '推送本地内容；远端旧内容在仓库中打 tag 备份' },
  ];
  for (const c of cards) {
    const card = document.createElement('div');
    card.className = 's-card';
    card.innerHTML = '<div class="s-name">' + c.name + '</div>' + c.desc;
    card.addEventListener('click', () => {
      picked = c.id;
      row.querySelectorAll('.s-card').forEach((x) => x.classList.remove('active'));
      card.classList.add('active');
    });
    row.appendChild(card);
  }
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const btnCancel = document.createElement('button');
  btnCancel.textContent = '取消';
  btnCancel.addEventListener('click', () => closeModal(null));
  const btnGo = document.createElement('button');
  btnGo.className = 'primary';
  btnGo.textContent = '开始同步';
  btnGo.addEventListener('click', () => {
    if (!picked) { toast('请先选择同步方向', true); return undefined; }
    closeModal(picked);
  });
  actions.appendChild(btnCancel);
  actions.appendChild(btnGo);
  wrap.appendChild(msg);
  wrap.appendChild(row);
  wrap.appendChild(actions);
  return openModal({ title: '首次同步', wide: false, body: wrap, hideOk: true, cancelText: null })
    .then((r) => (r === 'theirs' || r === 'ours') ? r : null);
}

// ===== 同步与图床设置面板（§2）：modal.wide，失焦即存 =====
function syncField(labelText, inputAttrs, validateFn) {
  const wrap = document.createElement('div');
  wrap.className = 'sync-field';
  const label = document.createElement('label');
  label.textContent = labelText;
  const input = document.createElement('input');
  input.type = inputAttrs.type || 'text';
  if (inputAttrs.id) input.id = inputAttrs.id; // v2.3 A2：稳定 id 供跨 Tab 指路 focusField
  if (inputAttrs.placeholder) input.placeholder = inputAttrs.placeholder;
  if (inputAttrs.value !== undefined) input.value = inputAttrs.value || '';
  const err = document.createElement('div');
  err.className = 'field-err';
  err.classList.add('hidden');
  wrap.appendChild(label);
  wrap.appendChild(input);
  wrap.appendChild(err);
  return { wrap, input, err, validateFn };
}

function openSyncSettings() {
  if (syncBusy) { toast('同步进行中，请稍候', true); return; }
  const wrap = document.createElement('div');
  wrap.className = 'sync-settings'; // D5：骨架定高，切 Tab 弹窗尺寸不跳
  let cfg = null;
  let readOnly = false;
  const savers = []; // 失焦即存登记表 [{collect, validate}]

  const hint = document.createElement('div');
  hint.className = 'conflict-hint';
  hint.textContent = '载入中…';
  wrap.appendChild(hint);

  const modal = openModal({
    title: '同步与图床设置', wide: true, body: wrap, okText: '关闭', cancelText: null,
  });

  (async () => {
    // v2.1 §13.4：SSH 检测随面板打开时的 sync:status 一并返回（本地 spawn --version，毫秒级）
    const [res, stRes] = await Promise.all([
      window.api.getSyncConfig(),
      window.api.getSyncStatus({ libraryId: activeLibId }),
    ]);
    if (!res.ok) {
      hint.textContent = '配置载入失败：' + syncErrText(res);
      return;
    }
    cfg = res.data;
    readOnly = !!cfg.readOnly;
    syncCfgCache = cfg;
    // hasGitCli 三态：true=可用（带版本号）/false=null=按未检测到保守降级（§13.4）
    const cliState = stRes.ok
      ? { hasGitCli: stRes.data.hasGitCli === true, gitCliVersion: stRes.data.gitCliVersion || '' }
      : { hasGitCli: false, gitCliVersion: '' };
    wrap.innerHTML = '';
    if (hint.parentNode) hint.remove();

    // 配置版本更高 → 全面板只读黄条（§2.3）
    if (readOnly) {
      const ro = document.createElement('div');
      ro.className = 'sync-readonly-bar anim-tada'; // v2.5 R9 摇头拒绝
      ro.addEventListener('animationend', () => ro.classList.remove('anim-tada'), { once: true });
      ro.textContent = '配置由新版应用创建，当前为只读。请升级拾穗';
      wrap.appendChild(ro);
    }

    // ---- v2.5 R8：Tab 按平台重组（GitHub / Gitee / 通用），图床与绑定设置在平台页内平铺 ----
    const TABS = [
      { key: 'github', label: 'GitHub' },
      { key: 'gitee', label: 'Gitee' },
      { key: 'common', label: '通用' },
    ];
    const VALID_TABS = TABS.map((t) => t.key);
    const panes = {};
    const tabBtns = {};
    const tabDots = {};
    const tabBar = document.createElement('div');
    tabBar.className = 'sync-tabs';
    wrap.appendChild(tabBar);
    let currentTab = null;
    for (const t of TABS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sync-tab';
      b.dataset.tab = t.key;
      b.textContent = t.label;
      const dot = document.createElement('i');
      dot.className = 'tab-dot';
      b.appendChild(dot);
      b.addEventListener('click', () => switchTab(t.key));
      tabBtns[t.key] = b;
      tabDots[t.key] = dot;
      tabBar.appendChild(b);
    }
    const tabIndicator = document.createElement('div');
    tabIndicator.className = 'tab-indicator';
    tabBar.appendChild(tabIndicator);
    for (const t of TABS) {
      const pane = document.createElement('div');
      pane.className = 'sync-tabpane';
      pane.hidden = true;
      pane.dataset.pane = t.key;
      panes[t.key] = pane;
      wrap.appendChild(pane);
    }

    // 角标（§15.3.2，修正 #6：两态即全部——accent=就绪 / warning=未配置·告警；渲染层纯计算零新 IPC）
    function tabReadiness() {
      const auth = (cfg && cfg.auth) || {};
      const ir = (cfg && cfg.imageRepo) || {};
      const gh = auth.github || {};
      const ge = auth.gitee || {};
      const binds = Object.keys((cfg && cfg.syncBindings) || {})
        .map((k) => cfg.syncBindings[k]).filter(Boolean);
      return {
        // v2.5 R8：按平台就绪（凭据有效字段非空；通用页恒就绪）
        github: !!(gh.hasToken),
        gitee: !!(ge.hasToken || ge.hasPassword),
        common: true,
      };
    }
    function renderTabBadges() {
      const ready = tabReadiness();
      for (const t of TABS) {
        if (tabDots[t.key]) tabDots[t.key].classList.toggle('ok', !!ready[t.key]);
      }
    }
    // Tab 指示条（§15.3.1：复用 B7 模式——translateX 过渡 + width 直接赋值）
    function positionTabIndicator(noAnim) {
      const b = tabBtns[currentTab];
      if (!b) return;
      if (noAnim) tabIndicator.classList.add('no-anim');
      tabIndicator.style.width = (b.offsetWidth || 0) + 'px';
      tabIndicator.style.transform = 'translateX(' + (b.offsetLeft || 0) + 'px)';
      if (noAnim) requestAnimationFrame(() => tabIndicator.classList.remove('no-anim'));
    }
    function focusField(id) {
      if (!id) return;
      const f = wrap.querySelector('#' + id);
      if (f && typeof f.focus === 'function') f.focus();
    }
    // 切 Tab（§15.3.4）：先触发当前 pane 失焦保存（不丢未失焦输入）→ 换页 → 120ms 单向淡入（修正 #4）
    function switchTab(key, focusId, instant) {
      if (!panes[key]) key = 'github'; // 非法/旧配置值回落 github
      if (key === currentTab) { positionTabIndicator(!!instant); if (focusId) focusField(focusId); return; }
      flushSavers();
      currentTab = key;
      for (const t of TABS) {
        tabBtns[t.key].classList.toggle('active', t.key === key);
        panes[t.key].hidden = t.key !== key;
      }
      const pane = panes[key];
      if (!instant && !motionReduce()) {
        pane.classList.remove('sync-tabpane');
        void pane.offsetWidth;
        pane.classList.add('sync-tabpane');
      }
      positionTabIndicator(!!instant);
      renderTabBadges();
      if (!instant) persist({ syncDialogTab: key }); // 记忆停留 Tab
      if (focusId) focusField(focusId);
    }
    // 跨 Tab 指路（§15.3.3）：<a> 语义按钮 role=link，点击切 Tab + focus 目标输入框。
    // 不用 href=javascript:（CSP default-src 'self' 会拦），键盘 Enter/Space 可触发。
    // v2.5 R8：页名改三页（GitHub / Gitee / 通用）；1002 目标页随当前绑定平台走，值可为函数（延迟求值）。
    const ERR_ROUTE = {
      1002: () => {
        const p = (binding && binding.platform) || 'github';
        return {
          tab: p,
          focus: 'sync-bind-owner',
          text: '前往「' + (p === 'gitee' ? 'Gitee' : 'GitHub') + '」页配置仓库',
        };
      },
      1005: { tab: 'github', focus: 'sync-gh-token', text: '前往「GitHub」页重新粘贴令牌' },
      2001: { tab: 'common', focus: 'sync-proxy', text: '前往「通用」页设置代理' },
      2003: { tab: 'common', focus: 'sync-proxy', text: '前往「通用」页检查代理地址' },
    };
    function appendErrRoute(container, code) {
      const raw = ERR_ROUTE[code];
      const r = typeof raw === 'function' ? raw() : raw;
      if (!r || !container) return;
      container.appendChild(document.createTextNode(' '));
      const a = document.createElement('a');
      a.className = 'hint-link';
      a.setAttribute('role', 'link');
      a.tabIndex = 0;
      a.textContent = r.text;
      const go = () => switchTab(r.tab, r.focus);
      a.addEventListener('click', go);
      a.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); }
      });
      container.appendChild(a);
    }

    // ---- 首次配置引导卡（§6 + v2.1 §13.6：双平台路线并列，单平台配齐即消失）----
    const lib = libraries.find((l) => l.id === activeLibId);
    const binding = cfg.syncBindings && activeLibId ? cfg.syncBindings[activeLibId] : null;
    // 凭据就绪判定（§13.6 消失条件：图床槽与当前库绑定各自「所选平台凭据就绪」，混搭单配即算完成）
    function credAvailable(platform) {
      const a = (cfg.auth && cfg.auth[platform]) || {};
      return !!a.hasToken;
    }
    function bindingCredReady(b) {
      if (!b) return false;
      const p = b.platform || 'github';
      if (b.authMode === 'ssh') return cliState.hasGitCli === true;
      if (p === 'gitee' && cfg.auth && cfg.auth.gitee && cfg.auth.gitee.hasPassword) return true;
      return credAvailable(p);
    }
    const imgCfgOk = !!(cfg.imageRepo && cfg.imageRepo.enabled && cfg.imageRepo.owner && cfg.imageRepo.repo);
    const bindCfgOk = !!(binding && binding.owner && binding.repo);
    // v2.3 §15.3.1：引导卡收敛到凭据 Tab 空态——三区凭据字段全空才显示（消失条件比 v2.1 收窄）
    const authAll = cfg.auth || {};
    const credsAllEmpty = !(authAll.github && authAll.github.hasToken)
      && !(authAll.gitee && (authAll.gitee.hasToken || authAll.gitee.hasPassword));
    if (credsAllEmpty && !readOnly) {
      const g = document.createElement('div');
      g.className = 'sync-guide';
      const gTitle = document.createElement('div');
      gTitle.className = 'g-title';
      gTitle.textContent = '首次配置（约 5 分钟）';
      const gTabs = document.createElement('div');
      gTabs.className = 'g-tabs';
      const gBody = document.createElement('div');
      const GUIDE_STEPS = {
        github: '① 在 GitHub 建两个仓库：图床（Public）+ 笔记同步（Private）<br>'
          + '② 生成 fine-grained PAT：仅勾这两个仓库，Contents 给 Read and write<br>'
          + '③ 回到这里粘贴令牌并测试连接　',
        gitee: '① 在 Gitee 建两个仓库：图床（Public）+ 笔记同步（Private，免费私有仓库）<br>'
          + '② 生成私人令牌：Gitee → 设置 → 安全设置 → 私人令牌 → 勾选 projects 与 user_info<br>'
          + '③ 回到这里粘贴令牌并测试连接　',
      };
      function renderGuideSteps(platform) {
        gBody.innerHTML = GUIDE_STEPS[platform]
          + '<span class="g-link">查看完整指引</span>';
        gBody.querySelector('.g-link').addEventListener('click', () => { showSyncGuideFull(); });
      }
      const tabs = { github: null, gitee: null };
      Object.keys(tabs).forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'conflict-opt';
        b.textContent = p === 'gitee' ? 'Gitee' : 'GitHub';
        if (p === 'gitee') {
          // 「国内更快」小徽标（§13.6：不打扰老用户，给新用户路径暗示）
          const badge = document.createElement('span');
          badge.className = 'g-badge';
          badge.textContent = '国内更快';
          b.appendChild(badge);
        }
        b.addEventListener('click', () => {
          tabs.github.classList.toggle('active', p === 'github');
          tabs.gitee.classList.toggle('active', p === 'gitee');
          renderGuideSteps(p);
        });
        tabs[p] = b;
        gTabs.appendChild(b);
      });
      tabs.github.classList.add('active'); // 默认 GitHub（既有用户基线）
      renderGuideSteps('github');
      g.appendChild(gTitle);
      g.appendChild(gTabs);
      g.appendChild(gBody);
      panes.common.appendChild(g); // v2.5 R8：引导卡归通用页（双平台路线并列）
    }

    // ---- 分区小标题（复用 theme-sub 视觉；id 供凭据缺失黄条滚动定位 §13.2）----
    // v2.3 A2：sub 落到指定 Tab pane（缺省落当前 wrap 顶层）
    function sub(text, anchorId, paneKey) {
      const d = document.createElement('div');
      d.className = 'sync-sub';
      d.textContent = text;
      if (anchorId) d.id = anchorId;
      // v2.5 R8：无 paneKey 则返回不挂载（由调用方装入平台 section 容器）
      if (paneKey && panes[paneKey]) panes[paneKey].appendChild(d);
      return d;
    }
    function disableAll() {
      // Tab 切换钮保持可用（只读态仍允许查看各 Tab，字段本身只读）
      wrap.querySelectorAll('input, button').forEach((x) => {
        if (!x.classList.contains('sync-tab')) x.disabled = true;
      });
    }

    // ---- 凭据区（v2.1 §13.1：单区 → 双平台顺序分组，非 Tab）----
    // 密码显隐切换（与 PAT 同款交互）
    function addPwToggle(f) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pw-toggle';
      btn.textContent = '👁';
      btn.title = '显示/隐藏';
      btn.addEventListener('click', () => {
        const show = f.input.type === 'password';
        f.input.type = show ? 'text' : 'password';
        btn.textContent = show ? '🙈' : '👁';
      });
      f.wrap.appendChild(btn);
    }

    // SSH 三态状态行（§13.4）：ssh 态「应用不保存任何密钥」安全承诺固定出现
    function sshStatusLine() {
      const line = document.createElement('div');
      line.className = 'sync-ssh-line';
      if (cliState.hasGitCli) {
        line.innerHTML = '<span class="ssh-ok">✓</span> 检测到 git ' + (cliState.gitCliVersion || '')
          + ' · 在同步仓库选 SSH 认证即使用系统 SSH 凭据（~/.ssh），应用不保存任何密钥';
      } else {
        line.textContent = '未检测到 git，SSH 同步需要安装 git；或改用令牌方式';
      }
      return line;
    }

    // 单平台令牌区（platform='github'|'gitee'，结构与 §2.2 失焦即存心智一致）
    function renderTokenZone(platform, zone) {
      zone.innerHTML = '';
      const a = (cfg.auth && cfg.auth[platform]) || {};
      const platLabel = platform === 'gitee' ? 'Gitee' : 'GitHub';
      if (a.hasToken) {
        const line = document.createElement('div');
        line.className = 'sync-saved-line';
        line.textContent = '已保存 · 尾号 ' + (a.tokenTail || '????')
          + (a.username ? ' · 用户 ' + a.username : '');
        const btnClear = document.createElement('button');
        btnClear.className = 'btn-danger-text';
        btnClear.textContent = '清除令牌';
        btnClear.addEventListener('click', async () => {
          const okc = await askConfirm('清除' + platLabel + '令牌', '清除后需重新粘贴令牌才能同步。确认清除？', '清除');
          if (!okc) return;
          const r = await window.api.clearSyncToken(platform);
          if (r.ok) {
            cfg.auth[platform] = { hasToken: false, tokenTail: null, username: '' };
            renderTokenZone(platform, zone);
            toast('令牌已清除');
            refreshSyncBar();
            renderTabBadges();
          } else {
            toast(syncErrText(r), true);
          }
        });
        zone.appendChild(line);
        zone.appendChild(btnClear);
      } else {
        const fUser = syncField('用户名（可选）', { value: a.username || '', placeholder: 'user', id: 'sync-' + (platform === 'gitee' ? 'ge' : 'gh') + '-user' });
        const fPat = syncField(platLabel + (platform === 'gitee' ? ' 私人令牌' : ' PAT'), {
          type: 'password',
          id: 'sync-' + (platform === 'gitee' ? 'ge' : 'gh') + '-token',
          placeholder: platform === 'gitee' ? '粘贴 Gitee 私人令牌' : '粘贴以 github_pat_ 开头的令牌',
        });
        addPwToggle(fPat);
        const btnSave = document.createElement('button');
        btnSave.className = 'primary';
        btnSave.textContent = '保存令牌';
        btnSave.addEventListener('click', async () => {
          const pat = fPat.input.value.trim();
          if (!pat) { toast('请先粘贴令牌', true); return; }
          if (pat.length < 20) { toast('令牌长度异常，请完整复制', true); return; }
          const username = fUser.input.value.trim();
          // v2.1 §10.4：平台签名 (platform, pat, username)，用户名随令牌一并加密保存
          const r = await window.api.setSyncToken(platform, pat, username);
          if (r.ok) {
            cfg.auth[platform] = { hasToken: true, tokenTail: r.data.tokenTail, username: r.data.username || username };
            renderTokenZone(platform, zone);
            toast(platLabel + ' 令牌已保存（尾号 ' + r.data.tokenTail + '）');
            refreshSyncBar();
            renderTabBadges();
          } else {
            toast(syncErrText(r), true);
          }
        });
        const row = document.createElement('div');
        row.className = 'sync-row';
        row.appendChild(fUser.wrap);
        row.appendChild(fPat.wrap);
        row.appendChild(btnSave);
        zone.appendChild(row);
        const tip = document.createElement('div');
        tip.className = 'field-hint';
        tip.textContent = '令牌仅保存在本机加密存储，不会上传到任何地方';
        zone.appendChild(tip);
      }
      zone.appendChild(sshStatusLine());
    }

    sub('GitHub 凭据', 'cred-github', 'github');
    const ghNote = document.createElement('div');
    ghNote.className = 'sync-cred-note';
    ghNote.textContent = 'GitHub 已停用密码验证，仅支持令牌 / SSH';
    panes.github.appendChild(ghNote);
    const ghZone = document.createElement('div');
    panes.github.appendChild(ghZone);
    renderTokenZone('github', ghZone);

    sub('Gitee 凭据', 'cred-gitee', 'gitee');
    const gtZone = document.createElement('div');
    panes.gitee.appendChild(gtZone);
    renderTokenZone('gitee', gtZone);

    // Gitee 账号密码块（§13.1：账密只管 git 同步、令牌才管图床——双现场之一，另一处在图床槽黄条）
    const pwZone = document.createElement('div');
    panes.gitee.appendChild(pwZone);
    function renderPasswordZone() {
      pwZone.innerHTML = '';
      const a = (cfg.auth && cfg.auth.gitee) || {};
      const head = document.createElement('div');
      head.className = 'sync-cred-note';
      head.textContent = 'Gitee 账号密码仅用于 git 同步；图床上传需 Gitee 私人令牌';
      pwZone.appendChild(head);
      if (a.hasPassword) {
        const line = document.createElement('div');
        line.className = 'sync-saved-line';
        line.textContent = '已保存 · 尾号 ' + (a.passwordTail || '????')
          + (a.username ? ' · 用户 ' + a.username : '');
        const btnClear = document.createElement('button');
        btnClear.className = 'btn-danger-text';
        btnClear.textContent = '清除密码';
        btnClear.addEventListener('click', async () => {
          const okc = await askConfirm('清除 Gitee 密码', '清除后 SSH/令牌不受影响，密码同步需重新保存。确认清除？', '清除');
          if (!okc) return;
          const r = await window.api.clearSyncPassword();
          if (r.ok) {
            cfg.auth.gitee.hasPassword = false;
            cfg.auth.gitee.passwordTail = null;
            renderPasswordZone();
            toast('密码已清除');
            refreshSyncBar();
            renderTabBadges();
          } else {
            toast(syncErrText(r), true);
          }
        });
        pwZone.appendChild(line);
        pwZone.appendChild(btnClear);
      } else {
        if (!a.hasToken) {
          const pre = document.createElement('div');
          pre.className = 'field-hint';
          pre.textContent = '保存密码前需先粘贴 Gitee 私人令牌（连接测试与图床功能依赖令牌）';
          pwZone.appendChild(pre);
        }
        const fPwUser = syncField('用户名', { value: a.username || '', placeholder: 'Gitee 用户名或邮箱', id: 'sync-ge-pw-user' });
        const fPw = syncField('密码', { type: 'password', placeholder: 'Gitee 登录密码', id: 'sync-ge-pw' });
        addPwToggle(fPw);
        const btnSave = document.createElement('button');
        btnSave.className = 'primary';
        btnSave.textContent = '保存密码';
        btnSave.addEventListener('click', async () => {
          const username = fPwUser.input.value.trim();
          const password = fPw.input.value;
          if (!username) { toast('请输入用户名', true); return; }
          if (!password) { toast('请输入密码', true); return; }
          const r = await window.api.setSyncPassword(username, password);
          if (r.ok) {
            cfg.auth.gitee.hasPassword = true;
            cfg.auth.gitee.passwordTail = r.data.passwordTail;
            cfg.auth.gitee.username = username;
            fPw.input.value = '';
            renderPasswordZone();
            toast('凭据已保存');
            refreshSyncBar();
            renderTabBadges();
          } else {
            toast(syncErrText(r), true);
          }
        });
        const row = document.createElement('div');
        row.className = 'sync-row';
        row.appendChild(fPwUser.wrap);
        row.appendChild(fPw.wrap);
        row.appendChild(btnSave);
        pwZone.appendChild(row);
        const tip = document.createElement('div');
        tip.className = 'field-hint';
        tip.textContent = '密码仅保存在本机加密存储；建议优先使用私人令牌';
        pwZone.appendChild(tip);
      }
    }
    renderPasswordZone();

    // ---- 图床仓库（全局）----
    // ---- v2.5 R8：图床区装入平台 section（跟随图床槽平台重挂载到 GitHub/Gitee 页）----
    const imgSection = document.createElement('div');
    imgSection.appendChild(sub('图床仓库（全局，公开仓库）', 'slot-image'));
    const ir = cfg.imageRepo || {};
    const imgZone = document.createElement('div');
    imgSection.appendChild(imgZone);

    // 槽平台选择（§13.2：每槽独立平台，两枚小钮）+ 凭据缺失黄条（点击滚动定位凭据区）
    const imgPlatRow = document.createElement('div');
    imgPlatRow.className = 'sync-plat-row';
    imgZone.appendChild(imgPlatRow);
    const imgWarn = document.createElement('div');
    imgZone.appendChild(imgWarn);
    function renderImgPlat() {
      imgPlatRow.innerHTML = '';
      const p = ir.platform || 'github';
      const label = document.createElement('span');
      label.textContent = '平台';
      imgPlatRow.appendChild(label);
      ['github', 'gitee'].forEach((pl) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'conflict-opt' + (p === pl ? ' active' : '');
        b.textContent = pl === 'gitee' ? 'Gitee' : 'GitHub';
        b.addEventListener('click', async () => {
          if (readOnly || p === pl) return;
          const r = await window.api.setSyncConfig({ imageRepo: { platform: pl } });
          if (!r.ok) { toast(syncErrText(r), true); return; }
          cfg = r.data;
          syncCfgCache = cfg;
          Object.assign(ir, cfg.imageRepo || {});
          renderImgPlat();
          renderImgWarn();
          reHomeSections(); // R8：图床槽平台变化 → 图床区搬到对应平台页
          refreshSyncBar();
        });
        imgPlatRow.appendChild(b);
      });
      const hint = document.createElement('span');
      hint.className = 'plat-hint';
      hint.textContent = ir.enabled && ir.owner ? '' : 'Gitee 图床国内访问更快，可图床选 Gitee、同步选 GitHub';
      imgPlatRow.appendChild(hint);
    }
    function renderImgWarn() {
      imgWarn.innerHTML = '';
      const p = ir.platform || 'github';
      const platLabel = p === 'gitee' ? 'Gitee' : 'GitHub';
      const needWarn = ir.enabled && ir.owner && ir.repo && !credAvailable(p);
      if (!needWarn) return;
      // 特化文案（§13.2：账密只管 git、令牌才管图床）双现场之一，另一处在 Gitee 凭据区
      const text = p === 'gitee'
        ? 'Gitee 图床需私人令牌（账号密码仅用于 git 同步），请到「Gitee」页粘贴令牌'
        : platLabel + ' 凭据未配置，请到「' + platLabel + '」页完成配置';
      const bar = document.createElement('div');
      bar.className = 'sync-warn-bar';
      bar.textContent = '⚠ ' + text;
      bar.title = '点击前往' + platLabel + '页';
      bar.addEventListener('click', () => {
        switchTab(p, 'cred-' + p); // v2.5 R8：跨 Tab 指路按平台落到对应页（§15.3.3）
      });
      imgWarn.appendChild(bar);
    }
    renderImgPlat();
    renderImgWarn();
    const enWrap = document.createElement('div');
    enWrap.className = 'sync-field';
    const enLabel = document.createElement('label');
    enLabel.style.display = 'flex';
    enLabel.style.alignItems = 'center';
    enLabel.style.gap = '6px';
    const enChk = document.createElement('input');
    enChk.type = 'checkbox';
    enChk.id = 'sync-img-enabled';
    enChk.checked = !!ir.enabled;
    enLabel.appendChild(enChk);
    enLabel.appendChild(document.createTextNode(' 启用图床'));
    enWrap.appendChild(enLabel);
    imgZone.appendChild(enWrap);
    const fImgOwner = syncField('用户名', { value: ir.owner, placeholder: 'owner', id: 'sync-img-owner' });
    const fImgRepo = syncField('仓库名', { value: ir.repo, placeholder: 'repo（如 images）', id: 'sync-img-repo' });
    const rowImg1 = document.createElement('div');
    rowImg1.className = 'sync-row';
    rowImg1.appendChild(fImgOwner.wrap);
    rowImg1.appendChild(fImgRepo.wrap);
    imgZone.appendChild(rowImg1);
    const fImgBranch = syncField('分支', { value: ir.branch || 'main', placeholder: 'main', id: 'sync-img-branch' });
    const fImgPrefix = syncField('路径前缀', { value: ir.pathPrefix, placeholder: 'img', id: 'sync-img-prefix' });
    const rowImg2 = document.createElement('div');
    rowImg2.className = 'sync-row';
    rowImg2.appendChild(fImgBranch.wrap);
    rowImg2.appendChild(fImgPrefix.wrap);
    imgZone.appendChild(rowImg2);
    const fImgDomain = syncField('自定义域名（可选，https:// 开头）', { value: ir.customDomain || ir.cdnPrefix, placeholder: 'https://cdn.example.com', id: 'sync-img-domain' });
    imgZone.appendChild(fImgDomain.wrap);
    const btnBrowse = document.createElement('button');
    btnBrowse.textContent = '浏览图床 →';
    btnBrowse.style.marginTop = '8px';
    btnBrowse.addEventListener('click', () => { closeModal(true); openImageBrowser(); });
    imgZone.appendChild(btnBrowse);

    // ---- v2.5 R8：同步区装入平台 section（跟随绑定平台重挂载）----
    const syncSection = document.createElement('div');
    syncSection.appendChild(sub('文档同步仓库（按库绑定，私有仓库）', 'slot-sync'));
    const syncZone = document.createElement('div');
    syncSection.appendChild(syncZone);
    const libLine = document.createElement('div');
    libLine.className = 'sync-saved-line';
    libLine.textContent = '当前库：' + (lib ? lib.name : '（未选择库）');
    syncZone.appendChild(libLine);

    // 槽平台 + 认证方式（v2.1 §13.1/§13.2：后端契约存于 binding.platform / binding.authMode）
    const bindPlatRow = document.createElement('div');
    bindPlatRow.className = 'sync-plat-row';
    syncZone.appendChild(bindPlatRow);
    const bindModeRow = document.createElement('div');
    bindModeRow.className = 'sync-plat-row';
    syncZone.appendChild(bindModeRow);
    const bindModeNote = document.createElement('div');
    bindModeNote.className = 'sync-mode-note';
    syncZone.appendChild(bindModeNote);
    const bindWarn = document.createElement('div');
    syncZone.appendChild(bindWarn);

    function curBinding() {
      return (cfg.syncBindings && cfg.syncBindings[activeLibId]) || {};
    }
    async function saveBinding(extra) {
      const owner = fSyncOwner.input.value.trim();
      const repo = fSyncRepo.input.value.trim();
      const branch = fSyncBranch.input.value.trim() || 'main';
      if (!owner || !repo) { toast('请先填写用户名与仓库名', true); return false; }
      const patch = { syncBindings: { [activeLibId]: Object.assign({ owner, repo, branch }, extra) } };
      const r = await window.api.setSyncConfig(patch);
      if (!r.ok) { toast(syncErrText(r), true); return false; }
      cfg = r.data;
      syncCfgCache = cfg;
      refreshSyncBar();
      renderTabBadges();
      return true;
    }
    function renderBindPlat() {
      bindPlatRow.innerHTML = '';
      const b = curBinding();
      const p = b.platform || 'github';
      const label = document.createElement('span');
      label.textContent = '平台';
      bindPlatRow.appendChild(label);
      ['github', 'gitee'].forEach((pl) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'conflict-opt' + (p === pl ? ' active' : '');
        btn.textContent = pl === 'gitee' ? 'Gitee' : 'GitHub';
        btn.addEventListener('click', async () => {
          // 实时读绑定（不依赖渲染时快照）：authMode 可能在本行渲染后被切换
          const bNow = curBinding();
          const pNow = bNow.platform || 'github';
          if (readOnly || pNow === pl) return;
          // 认证矩阵防线（§10.2）：平台切到 github 时 password 模式非法，同 patch 重置为 token
          const extra = { platform: pl };
          if (pl === 'github' && bNow.authMode === 'password') extra.authMode = 'token';
          if (await saveBinding(extra)) {
            renderBindPlat();
            renderBindMode();
            renderBindWarn();
            reHomeSections(); // R8：绑定平台变化 → 同步区搬到对应平台页
          }
        });
        bindPlatRow.appendChild(btn);
      });
    }
    function renderBindMode() {
      bindModeRow.innerHTML = '';
      const b = curBinding();
      const p = b.platform || 'github';
      const mode = b.authMode || 'token';
      const label = document.createElement('span');
      label.textContent = '认证方式';
      bindModeRow.appendChild(label);
      const modes = [['token', '令牌']];
      if (p === 'gitee') modes.push(['password', '账号密码']); // GitHub 无账密：不渲染（§13.1）
      modes.push(['ssh', 'SSH']);
      modes.forEach(([m, txt]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'conflict-opt' + (mode === m ? ' active' : '');
        btn.textContent = txt;
        if (m === 'ssh' && !cliState.hasGitCli) {
          btn.disabled = true;
          btn.title = '未检测到 git，SSH 同步需要安装 git；或改用令牌方式';
        }
        btn.addEventListener('click', async () => {
          const bNow = curBinding();
          const modeNow = bNow.authMode || 'token';
          if (readOnly || modeNow === m) return;
          if (await saveBinding({ authMode: m })) {
            renderBindPlat(); // 平台钮闭包需随新绑定刷新（password↔github 防线依赖）
            renderBindMode();
            renderBindWarn();
          }
        });
        bindModeRow.appendChild(btn);
      });
      // 禁用必须给原因（04 §一）+ password 态「账密只管 git」双现场之二（§13.2）
      bindModeNote.textContent = (!cliState.hasGitCli && mode !== 'ssh')
        ? '未检测到 git，SSH 同步需要安装 git；或改用令牌方式'
        : (mode === 'password' ? '账号密码仅用于 git 同步；图床上传需 Gitee 私人令牌' : '');
    }
    function renderBindWarn() {
      bindWarn.innerHTML = '';
      const b = curBinding();
      if (!b.owner || !b.repo) return;
      if (bindingCredReady(b)) return;
      const p = b.platform || 'github';
      const platLabel = p === 'gitee' ? 'Gitee' : 'GitHub';
      const bar = document.createElement('div');
      bar.className = 'sync-warn-bar';
      bar.textContent = '⚠ ' + platLabel + ' 凭据未配置，请到「' + platLabel + '」页完成配置';
      bar.title = '点击前往' + platLabel + '页';
      bar.addEventListener('click', () => {
        switchTab(p, 'cred-' + p); // v2.5 R8：跨 Tab 指路按平台落到对应页（§15.3.3）
      });
      bindWarn.appendChild(bar);
    }
    renderBindPlat();
    renderBindMode();
    renderBindWarn();

    const fSyncOwner = syncField('用户名', { value: binding ? binding.owner : '', placeholder: 'owner', id: 'sync-bind-owner' });
    const fSyncRepo = syncField('仓库名', { value: binding ? binding.repo : '', placeholder: 'repo（如 notes）', id: 'sync-bind-repo' });
    const fSyncBranch = syncField('分支', { value: binding ? binding.branch : 'main', placeholder: 'main', id: 'sync-bind-branch' });
    const rowSync = document.createElement('div');
    rowSync.className = 'sync-row';
    rowSync.appendChild(fSyncOwner.wrap);
    rowSync.appendChild(fSyncRepo.wrap);
    rowSync.appendChild(fSyncBranch.wrap);
    syncZone.appendChild(rowSync);
    // 其他库绑定摘要（只读）
    const others = libraries.filter((l) => l.id !== activeLibId);
    if (others.length) {
      const sum = document.createElement('div');
      sum.className = 'sync-bind-summary';
      sum.textContent = '其他库：' + others.map((l) => {
        const b = cfg.syncBindings && cfg.syncBindings[l.id];
        return l.name + (b ? ' → ' + b.repo + ' ✓' : ' 未绑定');
      }).join('，') + '（切换到对应库后可配置）';
      syncZone.appendChild(sum);
    }

    // ---- 网络（通用页）----
    sub('网络', null, 'common');
    const fProxy = syncField('代理地址（空 = 跟随系统）', { value: cfg.proxy, placeholder: '如 http://127.0.0.1:7890', id: 'sync-proxy' });
    panes.common.appendChild(fProxy.wrap);

    // ---- 失焦即存（§2.2：patch 防抖，与 persist 同心智）----
    // v2.3 A2 §15.3.4：切 Tab 前先 flush——浏览器 change/blur 在 pane 隐藏时可能不触发，
    // 用「值未变则跳过」的 lastVal 快照做无副作用兜底保存
    const REPO_RE = /^[A-Za-z\d](?:[A-Za-z\d._-]*)$/;
    const USER_RE = /^[A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?$/;
    function wireSave(field, opts) {
      const entry = {
        field,
        collect: opts.collect,
        validate: opts.validate,
        lastVal: field.input.value.trim(),
        handler: null,
      };
      savers.push(entry);
      entry.handler = async () => {
        if (readOnly) return;
        const v = field.input.value.trim();
        entry.lastVal = v;
        if (field.err) { field.err.classList.add('hidden'); field.input.classList.remove('invalid'); }
        if (opts.validate) {
          const bad = opts.validate(v);
          if (bad) {
            if (field.err) { field.err.textContent = bad; field.err.classList.remove('hidden'); }
            field.input.classList.add('invalid');
            return;
          }
        }
        const patch = opts.collect(v);
        if (!patch) return;
        const r = await window.api.setSyncConfig(patch);
        if (!r.ok) {
          toast(syncErrText(r), true);
          if (r.code === 1001 && field.err) { field.err.textContent = r.message; field.err.classList.remove('hidden'); field.input.classList.add('invalid'); }
          return;
        }
        cfg = r.data;
        if (opts.after) opts.after();
        renderTabBadges();
      };
      field.input.addEventListener('change', entry.handler);
      field.input.addEventListener('blur', entry.handler);
    }
    function flushSavers() {
      for (const s of savers) {
        if (s.handler && s.field.input.value.trim() !== s.lastVal) s.handler();
      }
    }
    wireSave(fImgOwner, {
      validate: (v) => (v && !USER_RE.test(v) ? '用户名格式不正确' : ''),
      collect: (v) => ({ imageRepo: { owner: v } }),
    });
    wireSave(fImgRepo, {
      validate: (v) => (v && (v === '.' || v === '..' || !REPO_RE.test(v)) ? '仓库名不能含 .. 等特殊字符' : ''),
      collect: (v) => ({ imageRepo: { repo: v } }),
    });
    wireSave(fImgBranch, {
      validate: (v) => (v && /[\s~^:\\]|(^|\/)\.\.($|\/)/.test(v) ? '分支名不能含空格、.. 等字符' : ''),
      collect: (v) => ({ imageRepo: { branch: v } }),
    });
    wireSave(fImgPrefix, {
      validate: (v) => (v && (v.split('/').some((seg) => seg === '..') ? '路径前缀不能含 .. 段' : '')),
      collect: (v) => ({ imageRepo: { pathPrefix: v.replace(/^\/+|\/+$/g, '') } }),
    });
    wireSave(fImgDomain, {
      validate: (v) => (v && !/^https:\/\//.test(v) ? '必须是 https:// 开头' : ''),
      collect: (v) => ({ imageRepo: { customDomain: v, cdnPrefix: v } }),
    });
    function wireBinding(field, key) {
      wireSave(field, {
        validate: key === 'owner'
          ? (v) => (v && !USER_RE.test(v) ? '用户名格式不正确' : '')
          : (v) => (v && (v === '.' || v === '..' || !REPO_RE.test(v)) ? '仓库名不能含 .. 等特殊字符' : (key === 'branch' && v && /[\s~^:\\]/.test(v) ? '分支名不合法' : '')),
        collect: (v) => {
          // 四字段联动：凑齐 owner+repo → 写绑定（保留已存 platform/authMode）；清空 repo → 解绑
          const owner = fSyncOwner.input.value.trim();
          const repo = fSyncRepo.input.value.trim();
          const branch = fSyncBranch.input.value.trim() || 'main';
          if (!owner || !repo) return { syncBindings: { [activeLibId]: null } };
          const cur = curBinding();
          return { syncBindings: { [activeLibId]: {
            owner, repo, branch,
            platform: cur.platform || 'github',
            authMode: cur.authMode || 'token',
          } } };
        },
        after: () => { refreshSyncBar(); renderBindWarn(); renderBindMode(); },
      });
    }
    wireBinding(fSyncOwner, 'owner');
    wireBinding(fSyncRepo, 'repo');
    wireBinding(fSyncBranch, 'branch');
    wireSave(fProxy, {
      validate: (v) => (v && !/^https?:\/\/[\w.:-]+$/.test(v) ? '格式：http(s)://host:port' : ''),
      collect: (v) => ({ proxy: v }),
    });
    enChk.addEventListener('change', async () => {
      if (readOnly) { enChk.checked = !enChk.checked; return; }
      const r = await window.api.setSyncConfig({ imageRepo: { enabled: enChk.checked } });
      if (!r.ok) { toast(syncErrText(r), true); enChk.checked = !enChk.checked; return; }
      cfg = r.data;
      refreshSyncBar();
      renderTabBadges();
    });

    // ---- 连接测试（面板唯一 primary；随同步区走平台页）----
    const btnTest = document.createElement('button');
    btnTest.className = 'primary';
    btnTest.textContent = '测试连接';
    const testResult = document.createElement('div');
    testResult.className = 'sync-test-result';
    syncSection.appendChild(sub('连接测试', null));
    syncSection.appendChild(btnTest);
    syncSection.appendChild(testResult);
    btnTest.addEventListener('click', async () => {
      btnTest.disabled = true;
      btnTest.textContent = '测试中…';
      testResult.innerHTML = '';
      try {
        const r = await window.api.testSyncConnection('both');
        if (!r.ok) {
          testResult.innerHTML = '<span class="t-fail">✗ ' + syncErrText(r) + '</span>';
          appendErrRoute(testResult, r.code); // v2.3 A2：跨 Tab 指路（§15.3.3）
        } else {
          const results = (r.data && r.data.results) || {};
          // 平台文字徽标（§13.3：文字冗余不依赖图标）；rateRemaining 可能为 null（Gitee 无 x-ratelimit 头）
          const badge = (p) => '<span class="plat-badge">' + (p === 'gitee' ? 'Gitee' : 'GitHub') + '</span>';
          const line = (name, x) => {
            if (!x) return '';
            const pf = ' ' + badge(x.platform || 'github');
            if (x.ok) {
              const rr = (x.rateRemaining !== undefined && x.rateRemaining !== null)
                ? ' · 本小时余量 ' + x.rateRemaining + ' 次' : '';
              return '<div><span class="t-ok">✓ ' + name + '</span>' + pf + rr + '</div>';
            }
            if (x.code === 5001) {
              return '<div class="t-rate">⚠ API 余量已用完' + (x.rateResetAt ? '，' + fmtResetTime(x.rateResetAt) + ' 重置' : '') + '</div>';
            }
            return '<div><span class="t-fail">✗ ' + name + '</span>' + pf + '：<span class="t-fail">' + syncErrText(x) + '</span></div>';
          };
          testResult.innerHTML = line('图床', results.image) + line('同步', results.sync);
          const img = results.image;
          if (img && img.rateRemaining !== undefined && img.rateRemaining !== null) {
            if (img.rateRemaining === 0) btnTest.disabled = true;
            else if (img.rateRemaining < 100) {
              const lim = document.createElement('div');
              lim.className = 'sync-limit';
              lim.textContent = '本小时 API 余量 ' + img.rateRemaining + ' 次' + (img.rateResetAt ? '，' + fmtResetTime(img.rateResetAt) + ' 重置' : '');
              testResult.parentNode.insertBefore(lim, testResult);
            }
          }
        }
      } finally {
        btnTest.disabled = false;
        btnTest.textContent = '测试连接';
      }
    });

    // ---- 同步记录（默认折叠；随同步区走平台页）----
    const hist = document.createElement('details');
    hist.innerHTML = '<summary style="cursor:pointer;font-size:12px;color:var(--text-dim)">展开</summary>';
    const histBody = document.createElement('div');
    histBody.className = 'sync-history';
    histBody.textContent = '载入中…';
    hist.appendChild(histBody);
    hist.addEventListener('toggle', async () => {
      if (!hist.open || histBody.dataset.loaded) return;
      const r = await window.api.getSyncHistory({ limit: 20 });
      histBody.dataset.loaded = '1';
      if (!r.ok) { histBody.textContent = syncErrText(r); return; }
      const list = r.data || [];
      histBody.innerHTML = list.length
        ? list.map((h) => '<div><span class="sha">' + String(h.sha || '').slice(0, 7) + '</span>　'
          + fmtSyncTime(h.date) + '　' + (h.message || '') + '</div>').join('')
        : '暂无同步记录（首次同步后这里会显示提交历史）';
    });
    syncSection.appendChild(sub('同步记录', null));
    syncSection.appendChild(hist);

    // v2.5 R8：图床区/同步区按当前平台重挂载到对应平台页（初始与切换时各调一次）
    function reHomeSections() {
      const ip = (cfg.imageRepo && cfg.imageRepo.platform) || 'github';
      const bp = (binding && binding.platform) || 'github';
      (ip === 'gitee' ? panes.gitee : panes.github).appendChild(imgSection);
      (bp === 'gitee' ? panes.gitee : panes.github).appendChild(syncSection);
    }
    reHomeSections();

    if (readOnly) disableAll();

    // 初始落位（§15.3.1：记忆停留 Tab；非法值回落 github；instant 避免开窗叠加动画）
    switchTab(VALID_TABS.indexOf(settings.syncDialogTab) >= 0 ? settings.syncDialogTab : 'github', null, true);
  })().catch((e) => {
    hint.textContent = '配置载入失败：' + (e && e.message ? e.message : '未知异常');
  });

  return modal;
}

// 完整指引（§6：应用内呈现 7.2 四步文字，不离开应用）
function showSyncGuideFull() {
  const wrap = document.createElement('div');
  const body = document.createElement('div');
  body.style.cssText = 'font-size:12.5px;line-height:2;color:var(--text);';
  body.innerHTML =
    '<b>第一步：在 GitHub 建两个仓库</b><br>'
    + '1. 图床仓库：New repository → 命名（如 images）→ 可见性选 <b>Public</b>（公开，图片才能通过链接访问）→ 勾选 Add a README → Create<br>'
    + '2. 笔记同步仓库：New repository → 命名（如 notes）→ 可见性选 <b>Private</b>（私有）→ Create<br><br>'
    + '<b>第二步：生成访问令牌（PAT）</b><br>'
    + '1. github.com → 右上角头像 → Settings → 左侧最底 Developer settings<br>'
    + '2. Personal access tokens → Fine-grained tokens → Generate new token<br>'
    + '3. Repository access 选「Only select repositories」，把上面两个仓库都勾上<br>'
    + '4. Permissions → Repository permissions → Contents 选「Read and write」<br>'
    + '5. Generate token → 复制以 github_pat_ 开头的令牌（只显示这一次）<br><br>'
    + '<b>第三步：回到拾穗</b><br>'
    + '粘贴令牌 → 保存；分别填写图床与同步仓库的用户名/仓库名；点「测试连接」两项都变 ✓<br><br>'
    + '<b>第四步：同步</b><br>'
    + '点侧栏底部「⟳」立即同步；换电脑装好拾穗后重复第一步~第三步，点同步即可拉回全部笔记。<br><br>'
    + '<b>用 Gitee（国内访问更快，可选）</b><br>'
    + '1. 在设置里把图床/同步仓库的平台切换为 Gitee（两边可混搭）<br>'
    + '2. Gitee → 设置 → 安全设置 → 私人令牌 → 勾选 projects 与 user_info → 生成令牌<br>'
    + '3. 回到「Gitee 凭据」粘贴令牌；同步仓库也可选「账号密码」或「SSH」认证（SSH 需系统已安装 git）<br>'
    + '4. 注意：账号密码仅用于 git 同步，图床上传仍需私人令牌。<br><br>'
    + '常见问题：401/权限不足 = 检查令牌勾选与 Contents 权限；连不上 = 设置里填代理地址。';
  wrap.appendChild(body);
  openModal({ title: '图床与同步 · 完整指引', wide: true, body: wrap, okText: '我知道了', cancelText: null });
}

// ===== 冲突处理面板（§4）=====
async function openConflictPanel(conflicts) {
  // conflicts 为 null 时：从冲突副本现状拉（重启后补处理场景，只有 rel 可从磁盘枚举——
  // 简化为提示用户重新同步生成清单；正常路径 sync:now 会带回完整 conflicts）
  if (!conflicts || !conflicts.length) {
    toast('检测到冲突副本。重新点一次「立即同步」会生成可处理的冲突清单', true);
    return;
  }
  const choices = new Map(); // rel -> {choice, copyRel}
  const failLines = new Map(); // rel -> 失败提示行元素
  const wrap = document.createElement('div');
  const hint = document.createElement('div');
  hint.className = 'conflict-hint';
  hint.textContent = '你的文件没有被覆盖。冲突双方都已保存，逐个选择保留哪一份即可。';
  wrap.appendChild(hint);

  for (const c of conflicts) {
    const isModDel = c.type === 'delete-modify' || c.type === 'modify-delete';
    const card = document.createElement('div');
    card.className = 'conflict-card';
    const head = document.createElement('div');
    head.className = 'c-head';
    const name = document.createElement('span');
    name.className = 'c-name';
    name.textContent = c.rel;
    name.title = c.rel;
    const type = document.createElement('span');
    type.className = 'c-type';
    type.textContent = isModDel ? '（一方已删除）' : '（内容冲突）';
    head.appendChild(name);
    head.appendChild(type);
    card.appendChild(head);

    const desc = document.createElement('div');
    desc.className = 'c-desc';
    desc.textContent = c.type === 'delete-modify' ? '本地已删除 · 远端有修改'
      : c.type === 'modify-delete' ? '本地有修改 · 远端已删除'
      : '本地与远端修改了同一区域';
    card.appendChild(desc);

    if (c.preview) {
      const pre = document.createElement('div');
      pre.className = 'c-preview';
      pre.textContent = '远端版预览：' + c.preview;
      pre.title = '点击展开 / 收起';
      pre.addEventListener('click', () => pre.classList.toggle('expanded'));
      card.appendChild(pre);
    }

    const opts = document.createElement('div');
    opts.className = 'c-opts';
    const OPTS = isModDel
      ? [['both', '两者都要'], ['local', '保留删除'], ['remote', '恢复本地']]
      : [['both', '两者都要'], ['local', '用本地'], ['remote', '用远端']];
    // 默认预选「两者都要」——与后端静默默认一致，误确认也不丢数据（§4.3）
    choices.set(c.rel, { choice: 'both', copyRel: c.copyRel });
    const note = document.createElement('div');
    note.className = 'c-both-note';
    note.style.display = 'none';
    for (const [val, label] of OPTS) {
      const b = document.createElement('button');
      b.className = 'conflict-opt' + (val === 'both' ? ' active' : '');
      b.textContent = label;
      b.addEventListener('click', () => {
        choices.get(c.rel).choice = val;
        opts.querySelectorAll('.conflict-opt').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        note.style.display = val === 'both' ? 'block' : 'none';
      });
      opts.appendChild(b);
    }
    card.appendChild(opts);
    note.textContent = '远端版将另存为 ' + c.rel.replace(/\.md$/i, '') + '.theirs-时间戳.md（或 .restored-）';
    card.appendChild(note);
    const failLine = document.createElement('div');
    failLine.className = 'c-fail-reason';
    failLine.classList.add('hidden');
    card.appendChild(failLine);
    failLines.set(c.rel, failLine);
    wrap.appendChild(card);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const btnLater = document.createElement('button');
  btnLater.textContent = '稍后处理';
  btnLater.addEventListener('click', () => closeModal(null));
  const btnOk = document.createElement('button');
  btnOk.className = 'primary';
  btnOk.textContent = '确认处理 ' + conflicts.length + ' 项';
  btnOk.addEventListener('click', async () => {
    btnOk.disabled = true;
    btnOk.textContent = '处理中…';
    const failed = await resolveAllConflicts(conflicts, choices, failLines);
    if (failed) {
      btnOk.disabled = false;
      btnOk.textContent = '确认处理 ' + conflicts.length + ' 项';
      toast(failed + ' 项处理失败，详见各卡片提示', true);
      await refreshSyncBar();
      return;
    }
    closeModal(true);
    toast('冲突处理完成');
    await refreshSyncBar();
    try { await onExternalChange(); } catch (_) {}
  });
  actions.appendChild(btnLater);
  actions.appendChild(btnOk);
  wrap.appendChild(actions);

  // Esc / 点遮罩 = 稍后处理（closeModal(null)），数据在副本里安全（§4.3）
  await openModal({
    title: '同步冲突 · ' + conflicts.length + ' 个文件',
    wide: true, body: wrap, hideOk: true, cancelText: null,
  });
}

// 冲突面板确认动作：逐个调 resolveConflict，失败写到对应卡片的提示行
async function resolveAllConflicts(conflicts, choices, failLines) {
  let failed = 0;
  for (const c of conflicts) {
    const ch = choices.get(c.rel);
    if (!ch) continue;
    const r = await window.api.resolveConflict({ rel: c.rel, choice: ch.choice, libraryId: activeLibId });
    if (!r.ok) {
      failed++;
      const line = failLines && failLines.get(c.rel);
      if (line) { line.textContent = syncErrText(r); line.classList.remove('hidden'); }
    }
  }
  return failed;
}

// ===== 图床：右键上传 / 粘贴上传 / 浏览（§5）=====
const uploadingRels = new Set(); // 防同图重复上传（§5.1 菜单置灰）

function isLocalImgPath(p) {
  if (!p) return false;
  const t = p.trim();
  if (/^(https?:|data:|mailto:|#)/i.test(t)) return false;
  return /\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i.test(t);
}
function stripFileUrl(src) {
  try {
    if (src.startsWith('file://')) return decodeURIComponent(src.replace(/^file:\/\/[^/]*/, ''));
  } catch (_) {}
  return src;
}

// 编辑态：光标所在行的图片路径（§5.1 入口 1）
function editorLineImgAtCursor() {
  if (!isWritable()) return null;
  const pos = editorEl.selectionStart;
  const before = editorEl.value.slice(0, pos);
  const lineStart = before.lastIndexOf('\n') + 1;
  const lineEnd = editorEl.value.indexOf('\n', pos);
  const line = editorEl.value.slice(lineStart, lineEnd === -1 ? undefined : lineEnd);
  const re = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
  let m, found = null;
  while ((m = re.exec(line))) {
    if (isLocalImgPath(m[2])) found = { path: m[2], alt: m[1] };
  }
  return found;
}

async function uploadAndReplace(oldPath) {
  if (!wysGuard('图床上传回填')) return; // v3.1：URL 回填走源码替换
  if (uploadingRels.has(oldPath)) { toast('正在上传该图片…', true); return; }
  uploadingRels.add(oldPath);
  toast('正在上传 ' + oldPath.split('/').pop() + '…');
  try {
    const r = await window.api.uploadImage({ rel: oldPath, libraryId: activeLibId });
    if (!r.ok) { toast(syncErrText(r), true); return; }
    const needle = '](' + oldPath + ')';
    const replaced = '](' + r.data.url + ')';
    if (isWritable()) {
      if (editorEl.value.includes(needle)) {
        editorEl.value = editorEl.value.split(needle).join(replaced);
        markDirty();
      }
    } else if (currentRaw.includes(needle)) {
      currentRaw = currentRaw.split(needle).join(replaced);
      // 阅读态：正文重渲染（§5.1 图片节点原地刷新）
      const res = await window.api.readFile(currentRel);
      if (res.ok) { await window.api.writeFile(currentRel, currentRaw); currentRaw = currentRaw; }
      await renderCurrent();
    }
    toast('已上传并替换为外链');
  } finally {
    uploadingRels.delete(oldPath);
  }
}

// v2.14 M1：把**库内本地图**规范化进 assets/（主进程生成规范文件名 + sha256 去重），并替换文中路径。
//   与 uploadAndReplace 同款「替换语义」，但目标是本地路径而非外链。读盘只在主进程（assets:import）。
async function saveToAssets(oldPath) {
  if (!activeLibId) { toast('请先在左侧选择一个文档库', true); return; }
  if (!wysGuard('图片规范到 assets')) return; // v3.1：路径回填走源码替换
  const base = String(oldPath).split(/[\\/]/).pop();
  toast('正在保存 ' + base + ' 到库内 assets…');
  try {
    const imp = await window.api.assetsImport({ libraryId: activeLibId, rel: oldPath });
    if (!imp.ok || !imp.data || !imp.data.dataUrl) { toast(syncErrText(imp), true); return; }
    const r = await window.api.assetsSave({ libraryId: activeLibId, dataUrl: imp.data.dataUrl });
    if (!r.ok || !r.data || !r.data.rel) { toast(syncErrText(r), true); return; }
    const oldRel = imp.data.rel;   // 主进程归一后的库内相对路径（文中待替换路径的真源）
    // v2.14 M1 修：新路径以**文档目录**为基准；匹配时兼容旧的「库根基准」写法（两种都试）
    const newRel = relFromDoc(currentRel, r.data.rel);
    const needles = [];
    const nDoc = relFromDoc(currentRel, oldRel);
    if (nDoc && needles.indexOf(nDoc) < 0) needles.push(nDoc);
    if (oldRel && needles.indexOf(oldRel) < 0) needles.push(oldRel);
    const applyTo = (text) => {
      for (let i = 0; i < needles.length; i++) {
        const k = '](' + needles[i] + ')';
        if (text.includes(k)) return text.split(k).join('](' + newRel + ')');
      }
      return null;
    };
    let done = false;
    if (isWritable()) {
      const out = applyTo(editorEl.value || '');
      if (out != null) { editorEl.value = out; markDirty(); done = true; }
    } else {
      const out = applyTo(currentRaw || '');
      if (out != null) {
        currentRaw = out;
        const res = await window.api.readFile(currentRel);
        if (res.ok) await window.api.writeFile(currentRel, currentRaw);
        await renderCurrent();
        done = true;
      }
    }
    toast(r.data.dedup ? '已在库内 assets（复用同一图片）' : '已保存到库内 assets');
    if (!done) toast('（正文中未定位到原路径，未自动替换）', true);
  } catch (_) {
    toast('保存到库内 assets 失败', true);
  }
}

// 编辑态右键：行内含本地图片语法才出现菜单项（保持菜单干净 §5.1）
// v2.15 第 3 件：光标不在图语法上时，编辑态 + 已打开文档 → 给「AI 快捷指令」组（不干扰阅读态系统菜单）
editorEl.addEventListener('contextmenu', (e) => {
  hideSelbar(); // v2.16 M4-2：右键菜单与 #selbar 同 z-index:30，先藏浮条免叠（R7）
  const img = editorLineImgAtCursor();
  if (img) {
    e.preventDefault();
    showCtxMenu(e.clientX, e.clientY, { kind: 'sync-image', path: img.path });
    return;
  }
  if (isWritable() && currentRel) {
    e.preventDefault();
    showCtxMenu(e.clientX, e.clientY, { kind: 'editor-ai', rel: currentRel });
  }
  // 其余情况不拦截：保留系统右键菜单
});

// 阅读态右键：img 且 src 指向库内文件（§5.1 入口 2）
contentEl.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (!t || t.tagName !== 'IMG') return;
  const src = stripFileUrl(t.getAttribute('src') || '');
  if (!isLocalImgPath(src)) return;
  e.preventDefault();
  showCtxMenu(e.clientX, e.clientY, { kind: 'sync-image', path: src });
});

/* V3_CLIP_BEGIN */
// ===== v3.0 批 5（REQ-2105/2106）：网页剪藏（HTML → Markdown）=====
// 口径（D-64 已拍板）：
//   ① **默认只保留图片链接**（不下载、不落盘、不撑库）；`data:` 内联图直接丢弃。
//   ② 原文快照一律不存；文末只留一行来源（标题 · URL · 剪藏日期）。
//   ③ 纯文本粘贴**不拦**（交给编辑器默认行为，md 语法照旧），只拦「真的有 HTML 结构」的粘贴。
const CLIP_TITLE_MAX = 60;

function clipUnescape(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/gi, '&');
}

/** 一张 HTML 表 → md 表（首行当表头；单元格内 | 转义） */
function clipTableToMd(tbl) {
  const rows = [];
  for (const tr of (String(tbl || '').match(/<tr[\s\S]*?<\/tr>/gi) || [])) {
    const cells = (tr.match(/<t[hd](\s[^>]*)?>([\s\S]*?)<\/t[hd]>/gi) || [])
      .map((c) => clipUnescape(c.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'));
    if (cells.length) rows.push(cells);
  }
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const pad = (r) => { const a = r.slice(); while (a.length < w) a.push(''); return a; };
  const out = ['| ' + pad(rows[0]).join(' | ') + ' |', '|' + new Array(w).fill(' --- ').join('|') + '|'];
  for (let i = 1; i < rows.length; i++) out.push('| ' + pad(rows[i]).join(' | ') + ' |');
  return out.join('\n');
}

/** HTML → Markdown（表格/代码块先摘出，再走块级与行内替换，最后剥剩余标签） */
function htmlToMd(html) {
  let s = String(html == null ? '' : html);
  // ★ 整段 <head> 先摘掉：剪贴板里可能带 <head>（命令面板走系统剪贴板读整页），
  //   不摘则 <title> 的文字会漏进正文首行（标签被剥、文字留下）。
  s = s.replace(/<head(\s[^>]*)?>[\s\S]*?<\/head>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, '');

  // 产出物先寄存：内部结构不该被通用标签剥离破坏（表格 / 围栏代码）
  const keep = [];
  const stash = (md) => { keep.push(md); return '\n\u0000K' + (keep.length - 1) + '\u0000\n'; };
  s = s.replace(/<table[\s\S]*?<\/table>/gi, (m) => stash(clipTableToMd(m)));
  s = s.replace(/<pre[\s\S]*?<\/pre>/gi, (m) => {
    const inner = m.replace(/^<pre[^>]*>/i, '').replace(/<\/pre>$/i, '').replace(/<[^>]+>/g, '');
    return stash('```\n' + clipUnescape(inner).replace(/^\n+|\n+$/g, '') + '\n```');
  });
  // 有序列表先单独编号：<li> 的通用映射只产出「- 」，会把「第几步」的顺序语义丢掉。
  // 只处理 <ol> 内的 <li>，行内标签留给后面的行内替换（粗斜/链接照旧生效）。
  s = s.replace(/<ol(\s[^>]*)?>([\s\S]*?)<\/ol>/gi, (m, attr, inner) => {
    const lis = inner.match(/<li(\s[^>]*)?>[\s\S]*?<\/li>/gi) || [];
    if (!lis.length) return inner;
    const out = lis.map((li, n) => (n + 1) + '. ' + li.replace(/^<li(\s[^>]*)?>/i, '').replace(/<\/li>$/i, '').trim());
    return '\n\n' + out.join('\n') + '\n\n';
  });

  // 块级 → 空行分段（段间一律空行；列表项之间的空行在收口处再压掉，
  // 否则「标题 + 段落」会粘成一行，渲染器认不出段落）
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|section|article|header|footer|h[1-6]|li|blockquote|tr|ul|ol|figure|figcaption|dd|dt)>/gi, '\n\n');
  s = s.replace(/<(h[1-6])(\s[^>]*)?>/gi, (m, tag) => '\n\n' + new Array(Math.min(3, Number(tag[1])) + 1).join('#') + ' ');
  s = s.replace(/<li(\s[^>]*)?>/gi, '\n- ');
  s = s.replace(/<blockquote(\s[^>]*)?>/gi, '\n\n> ');
  s = s.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  // 行内
  s = s.replace(/<(strong|b)(\s[^>]*)?>/gi, '**').replace(/<\/(strong|b)>/gi, '**');
  s = s.replace(/<(em|i)(\s[^>]*)?>/gi, '*').replace(/<\/(em|i)>/gi, '*');
  s = s.replace(/<code(\s[^>]*)?>/gi, '`').replace(/<\/code>/gi, '`');
  s = s.replace(/<a\s[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const t = clipUnescape(inner.replace(/<[^>]+>/g, '')).trim();
    return t ? '[' + t + '](' + href + ')' : String(href || '');
  });
  // ★ 图片只留链接：data: 内联图（= 会被落盘的那种）直接丢弃，绝不下载
  s = s.replace(/<img\s[^>]*>/gi, (m) => {
    const src = (m.match(/\bsrc=["']([^"']*)["']/i) || ['', ''])[1];
    if (!src || /^data:/i.test(src)) return '';
    const alt = (m.match(/\balt=["']([^"']*)["']/i) || ['', ''])[1];
    return '![' + clipUnescape(alt) + '](' + src + ')';
  });

  s = s.replace(/<[^>]+>/g, '');
  s = clipUnescape(s);
  s = s.replace(/\u0000K(\d+)\u0000/g, (m, i) => '\n' + keep[Number(i)] + '\n');
  // 收口：行内空白压紧 + 空行折叠（代码与表格已寄存在 keep，不受这里影响）
  s = s.replace(/[ \t]+\n/g, '\n').split('\n').map((l) => l.trim()).join('\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  // 列表项之间不留空行：`- 甲\n\n- 乙` 是「松散列表」（各级渲染器会给项包 <p>，
  // 与本编辑器里的观感不一致）；紧凑化不改 md 语义，剪藏产物更干净。
  // ★ 只在**同一种列表**之间压：无序接有序必须留空行，否则两个列表会被读成一个。
  const clipRows = s.split('\n');
  const listKind = (l) => (/^\s*\d+\. /.test(l) ? 'o' : (/^\s*[-*+] /.test(l) ? 'u' : ''));
  const tight = [];
  for (let i = 0; i < clipRows.length; i++) {
    const prev = listKind(tight[tight.length - 1] || '');
    if (clipRows[i] === '' && prev && prev === listKind(clipRows[i + 1] || '')) continue;
    tight.push(clipRows[i]);
  }
  return tight.join('\n').trim();
}

/** 来源三元组：标题（title/h1/正文首行） · URL（og:url/base/正文末尾链接） */
function clipSourceOf(html, text) {
  const h = String(html || '');
  let title = (h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ['', ''])[1];
  title = clipUnescape(title.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  if (!title) title = clipUnescape(((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || ['', ''])[1]).replace(/<[^>]+>/g, '')).trim();
  let url = (h.match(/<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i) || ['', ''])[1]
    || (h.match(/<base[^>]+href=["']([^"']+)["']/i) || ['', ''])[1];
  if (!url) {
    const m = String(text || '').match(/(https?:\/\/[^\s"'）)】]+)\s*$/);
    if (m) url = m[1];
  }
  return { title: String(title || '').slice(0, CLIP_TITLE_MAX), url: String(url || '') };
}

function clipToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** 正文 + 一行来源（快照不存，只留来源） */
function clipMdWithSource(md, src) {
  const s = src || {};
  const who = [s.title, s.url].filter(Boolean).join(' · ') || '剪贴板';
  return String(md == null ? '' : md).replace(/\s+$/, '') + '\n\n> 来源：' + who + '（剪藏于 ' + clipToday() + '）\n';
}

/** 在光标处插入文本（走 CM，保留撤销粒度；不触发 input 桥，脏标记显式打） */
function insertAtCursor(text) {
  const t = String(text == null ? '' : text);
  if (!t) return;
  const from = editorEl.selectionStart;
  const to = editorEl.selectionEnd;
  cmSilent++;
  try {
    cm.replaceRange(t, cm.posFromIndex(from), cm.posFromIndex(to));
    const caret = from + t.length;
    cm.setSelection(cm.posFromIndex(caret), cm.posFromIndex(caret));
  } finally { cmSilent--; }
  markDirty();
}

/** 命令面板入口：读剪贴板 → 转 md → 插到光标处（没有粘贴动作也能用） */
async function clipFromClipboard() {
  if (!isWritable()) { toast('先切到编辑模式，再剪藏', true); return false; }
  if (!window.api || typeof window.api.officeClipboardHtml !== 'function') { toast('当前版本不支持剪藏', true); return false; }
  const r = await window.api.officeClipboardHtml();
  if (!r || !r.ok) { toast('读取剪贴板失败：' + ((r && (r.message || r.error)) || '未知错误'), true); return false; }
  const d = r.data || {};
  const hasHtml = /<[a-z][\s\S]*>/i.test(String(d.html || ''));
  const md = hasHtml ? htmlToMd(d.html) : String(d.text || '').trim();
  if (!md) { toast('剪贴板里没有可剪藏的网页内容', true); return false; }
  insertAtCursor(clipMdWithSource(md, clipSourceOf(d.html, d.text)));
  toast(hasHtml ? '已剪藏网页片段（图片仅保留链接）' : '已插入剪贴板文本');
  return true;
}
/* V3_CLIP_END */

// 粘贴图片（v2.14 M1）：默认存进库内 assets 目录（本地图为主，图床降级为右键显式上传）；
//   占位符原位替换；失败清占位符 + 明确 toast（不静默），图片数据不丢（仍在剪贴板）。
editorEl.addEventListener('paste', async (e) => {
  // v3.1 REQ #9（静默即缺陷）：预览档往编辑器粘贴图片，原来**完全无反应**（图片数据白丢）。
  const hasImg0 = !!(e.clipboardData && Array.prototype.some
    ? Array.prototype.some.call(e.clipboardData.items || [], (it) => it.type && it.type.indexOf('image/') === 0)
    : false);
  if (!isWritable()) {
    if (hasImg0) toast('预览档不能插图：切到编辑档（Ctrl+E）再粘贴', true);
    return;
  }
  // v3.1 REQ #9：WYSIWYG 档（v3.1 新增档位）粘贴走 DOM 管线，不能让 CM 那条静默吞掉
  if (isWys()) {
    toast('所见即所得档暂不支持直接粘贴图片：切到 Markdown 档（源码）再粘贴', true);
    return;
  }
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  let imgFile = null;
  for (const it of items) {
    if (it.type && it.type.startsWith('image/')) { imgFile = it.getAsFile(); break; }
  }
  if (!imgFile) {
    // v3.0 批 5（REQ-2105）：网页粘贴 → HTML 剪藏。图片优先（上面已分流），此处只处理「有 HTML 结构」的粘贴；
    //   纯文本（含 md 语法）一律放行给编辑器默认行为，不抢。
    const rawHtml = (e.clipboardData && e.clipboardData.getData) ? String(e.clipboardData.getData('text/html') || '') : '';
    if (!/<[a-z][\s\S]*>/i.test(rawHtml)) return;
    const md = htmlToMd(rawHtml);
    if (!md) return;
    e.preventDefault();
    const plain = (e.clipboardData.getData ? String(e.clipboardData.getData('text/plain') || '') : '');
    insertAtCursor(clipMdWithSource(md, clipSourceOf(rawHtml, plain)));
    toast('已剪藏网页片段（图片仅保留链接）');
    return;
  }
  e.preventDefault();
  if (!activeLibId) { toast('请先在左侧选择一个文档库，再粘贴图片', true); return; }
  const placeholder = '![保存中…]()';
  // v2.12：占位符原位插入 / 回填都走 CM（保留撤销粒度；cmSilent 抑制 input 桥，脏标记显式调用）
  const pFrom = editorEl.selectionStart;
  const pTo = editorEl.selectionEnd;
  cmSilent++;
  try {
    cm.replaceRange(placeholder, cm.posFromIndex(pFrom), cm.posFromIndex(pTo));
    cm.setSelection(cm.posFromIndex(pFrom + placeholder.length), cm.posFromIndex(pFrom + placeholder.length));
  } finally { cmSilent--; }
  markDirty();
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = reject;
      fr.readAsDataURL(imgFile);
    });
    const r = await window.api.assetsSave({ libraryId: activeLibId, dataUrl, origName: imgFile.name || '' });
    if (!r.ok || !r.data || !r.data.rel) {
      cmReplaceFirst(placeholder, '');
      markDirty();
      toast(syncErrText(r) + '；图片数据仍在剪贴板，可重试', true);
      return;
    }
    // v2.14 M1 修：回填「以文档目录为基准」的相对路径 → 子目录文档里粘贴的图不再裂
    cmReplaceFirst(placeholder, '![](' + relFromDoc(currentRel, r.data.rel) + ')');
    markDirty();
    toast(r.data.dedup ? '已在库内 assets 中（复用同一图片）' : '已保存到库内 assets');
  } catch (err) {
    cmReplaceFirst(placeholder, '');
    markDirty();
    toast('图片保存失败，数据仍在剪贴板，可重试', true);
  }
});

// ===== 图床浏览（§5.4）=====
async function openImageBrowser(page) {
  page = page || 1;
  const wrap = document.createElement('div');
  const listZone = document.createElement('div');
  listZone.className = 'img-list';
  listZone.textContent = '载入中…';
  wrap.appendChild(listZone);
  openModal({
    title: '图床文件', wide: true, body: wrap, okText: '关闭', cancelText: null,
  });
  const r = await window.api.listImageRepo({ page });
  listZone.innerHTML = '';
  if (!r.ok) {
    if (r.code === 1002) {
      listZone.innerHTML = '<div class="img-empty">图床还没配置<br>在「同步设置」里填好图床仓库再回来</div>';
    } else {
      const err = document.createElement('div');
      err.className = 'img-empty';
      err.textContent = syncErrText(r);
      const retry = document.createElement('button');
      retry.textContent = '重试';
      retry.style.marginTop = '8px';
      retry.addEventListener('click', () => { closeModal(true); openImageBrowser(page); });
      err.appendChild(document.createElement('br'));
      err.appendChild(retry);
      listZone.appendChild(err);
    }
    return;
  }
  const data = r.data || {};
  const items = data.items || [];
  // 限流黄条（§5.3）
  const st = lastSyncStatus;
  if (st && st.rateRemaining !== undefined && st.rateRemaining < 100) {
    const lim = document.createElement('div');
    lim.className = 'sync-limit';
    lim.textContent = st.rateRemaining === 0
      ? 'API 余量已用完，' + fmtResetTime(st.rateResetAt) + ' 后重置'
      : '本小时 API 余量 ' + st.rateRemaining + ' 次，' + fmtResetTime(st.rateResetAt) + ' 重置';
    wrap.insertBefore(lim, listZone);
  }
  if (!items.length) {
    listZone.innerHTML = '<div class="img-empty">图床还是空的<br>编辑器里右键本地图片试试「上传到图床」</div>';
    return;
  }
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'img-row';
    const p = document.createElement('span');
    p.className = 'i-path';
    p.textContent = it.path || it.name;
    p.title = it.path || it.name || '';
    const sz = document.createElement('span');
    sz.className = 'i-size';
    sz.textContent = it.size !== undefined ? Math.max(1, Math.round(it.size / 1024)) + ' KB' : '';
    const cp = document.createElement('button');
    cp.className = 'i-copy';
    cp.textContent = '复制链接';
    if (st && st.rateRemaining === 0) { cp.disabled = true; cp.title = 'API 余量已用完'; }
    cp.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(it.downloadUrl || it.url || '');
        toast('已复制');
      } catch (_) {
        toast('复制失败，请手动复制：' + (it.downloadUrl || it.url || ''), true);
      }
    });
    row.appendChild(p);
    row.appendChild(sz);
    row.appendChild(cp);
    listZone.appendChild(row);
  }
  // 分页
  const pager = document.createElement('div');
  pager.className = 'img-pager';
  const btnPrevPage = document.createElement('button');
  btnPrevPage.textContent = '上一页';
  btnPrevPage.disabled = page <= 1;
  const pageLabel = document.createElement('span');
  pageLabel.textContent = '第 ' + page + ' 页';
  const btnNextPage = document.createElement('button');
  btnNextPage.textContent = '下一页';
  btnNextPage.disabled = items.length < 30; // per_page=30（github-rest 默认）
  btnPrevPage.addEventListener('click', () => { closeModal(true); openImageBrowser(page - 1); });
  btnNextPage.addEventListener('click', () => { closeModal(true); openImageBrowser(page + 1); });
  pager.appendChild(btnPrevPage);
  pager.appendChild(pageLabel);
  pager.appendChild(btnNextPage);
  listZone.appendChild(pager);
}

// ===== 事件接线 =====
syncInfoEl.addEventListener('click', () => {
  if (syncBusy) return; // 进行中不重复开面板（§3.2 态 4）
  if (lastSyncStatus && lastSyncStatus.conflictsPending > 0) { openConflictPanel(null); return; }
  openSyncSettings();
});
btnSyncNow.addEventListener('click', (e) => {
  // 阻止冒泡：防 document 级「点空白关菜单」监听误关（v1.5.1 教训）
  e.stopPropagation();
  onSyncNow();
});

// ==================================================================
// v2.4 C1–C3 界面收纳：侧边栏 / 顶栏收起 + 边缘热区
//   （旧 #fab 悬浮球于 v2.16 M5-a 退役；v2.18 M9 起悬浮球以 #bubble 形态回归 —— 命名不复用 fab 词干，
//     旧族反向钉继续成立，见本文件 M9 段）
// ==================================================================
const sidebarHotEl = el('sidebar-hotzone');
const topbarHotEl = el('topbar-hotzone');

// v2.16 M3-a：侧栏折叠档位（0 卡片列 / 1 48px 圆标条 / 2 全隐藏）—— settings.sidebarLevel 是唯一真源，
//   settings.sidebarCollapsed 保留为**派生量**（= level === 2；名字不许删：老门禁 _check_asar* 的
//   /sidebarCollapsed/ 与 _check_v211 的逐字行依赖它）。init() 已归一迁移，这里再兜一层，防未归一路径。
function sidebarLevelOf() {
  const lv = settings.sidebarLevel;
  return (lv === 0 || lv === 1 || lv === 2) ? lv : (settings.sidebarCollapsed ? 2 : 0);
}
function applyCollapse() {
  // v2.16 M3-a：两级 → 三级折叠。
  // v2.18 M1：三级**语义升级**——档位值（sidebarLevel 0/1/2）不变，1 档由「面板自身收成 48px 圆标条」
  //   改为「**面板整体隐藏**（body.sidebar-rail → #sidebar display:none，让出 264px），48px 由常驻
  //   rail（#shell-row 首子项 #activity-rail）承担」；2 档 = 全隐藏（body.sidebar-collapsed，语义与现状一致：
  //   margin-left:-264px + #sidebar-hotzone 热区不动）。
  //   ★ sidebar-listbar 已被圆标条取代（v2.16）；圆标条本身于 v2.18 M1 退役，能力迁「文档」标签悬停浮层。
  const level = sidebarLevelOf();
  document.body.classList.toggle('sidebar-rail', level === 1);
  document.body.classList.toggle('sidebar-collapsed', level === 2);
  document.body.classList.toggle('topbar-collapsed', !!settings.topbarCollapsed);
  document.body.classList.remove('sidebar-peek', 'topbar-peek');
  // v2.18 M1：档位切换时收起「文档」悬停浮层（防浮层跨档残留可见）
  closeDocPeek();
  // v2.18 M2：档位切换时一并收起 rail 库入口浮层（防跨档残留；与 #doc-peek 同口径）
  closeLibPeek();
  // v2.16 M5-b1：原「左停靠 inset 归 0 + 补触发 ECharts 重排」随停靠态退役删除；
  //   新几何下 AI 栏是 body flex 兄弟，栏宽变化点的 ovResizeCharts() 补触发见拖宽/窄窗逻辑（M5-b1 C3）。
  renderDocPeek(); // v2.18 M1：形态切换时按需重算浮层圆标（.on 跟随 currentRel / 显示集）
  renderActivityRail(); // v2.18 M1：形态切换时同步 rail 标签选中态（settings.sideTab）
  applySideTab(); // v2.19 B1：按 settings.sideTab 八路互斥显隐功能面板（docs/四类内容标签 属 T1 内容；search/recent/ai 各一档）
}
// v2.18 M1：rail 容器 + 「文档」标签悬停浮层容器（原 v2.16 M3-a 的 #rail-dots / #btn-sb-restore 已退役）
const railEl = el('activity-rail');
const docPeekEl = el('doc-peek');
// v2.18 M2：T2 全库搜索面板容器（与 #tree/#list/#todo-pane 同级，见 index.html 语义分工注释）。
//   显隐唯一真源 = applySideTab()（按 settings.sideTab 互斥，非叠加）。
const searchPaneEl = el('search-pane');
let searchPaneShown = false; // 进入搜索档的边沿判定（仅在 T1→T2 切换时重渲结果，避免每次 applyCollapse 重跑）
// v2.19 B1：原 v2.18 M3「T3 类型速记」面板容器（#type-pane）已随标签退役 —— 四类内容视图属 T1 内容，
//   由 view 驱动（#tree/#list/#todo-pane），不再有独立包容器；八路互斥见 applySideTab。
// v2.19 B1：类型操作条容器（`.sidebar-head` 内、#side-tools 之后）—— view ∈ 四类时显示，内容由 renderTypeOps 填充。
const typeOpsEl = el('type-ops');
// v2.18 T4：T4「最近」面板容器（与 #tree/#list/#todo-pane/#search-pane 同级，见 index.html v2.18 T4 注释）。
//   显隐唯一真源 = applySideTab()（按 settings.sideTab 互斥；内容由 renderRecentPane 填充）。
const recentPaneEl = el('recent-pane');
let recentPaneShown = false; // 进入 recent 档的边沿判定（仅在 T1→T4 切换时重渲，避免每次 applyCollapse 重跑）
// v2.18 M11（V18-09 二期 · T6）：「AI 资源」面板容器（与 #tree/#list/#todo-pane/#search-pane/
//   #recent-pane 同级，见 index.html v2.18 M11 注释）。承接原挂 #modal-body 的 #res-panel。
//   显隐唯一真源 = applySideTab()（按 settings.sideTab 五路互斥）。
const aiResPaneEl = el('ai-res-pane');
// v3.0 批 7c（REQ-2307）：工作族三档的边沿判定（同 search / recent / ai 范式 —— 每次 applySideTab
//   都重渲会白烧 IO 并抢焦点；只在「进入该档」的边沿渲一次）。容器常量在上方统一区声明。
let projectPaneShown = false;
let taskPaneShown = false;
let meetingsPaneShown = false;
// v2.18 M2：rail 顶部库切换入口的库列表浮层（#rail-lib 点击弹出；与 #doc-peek 同族）
const libPeekEl = el('rail-lib-peek');
// v2.18 M2：rail 键盘激活的**显式来源标志**（R1 焦点还原）——onRailKeydown 的 Enter/Space 分支置 true，
//   renderActivityRail() 收尾消费并清零。★ 不用「重建前 activeElement 是否在 rail 内」判来源：
//   鼠标点 #rail-lib 时 activeElement 同样在 rail 内，分不出键盘/鼠标（会把鼠标流程误判为键盘 → 焦点被拽走）。
let railKbdRestoreFocus = false;

// ===== v2.19 B1：常驻功能标签栏（rail）标签渲染与交互 =====
// rail 恒为 #shell-row 首子项（48px，见 styles.css --rail / .activity-rail）；
// 点击标签 = 右侧面板整体切到该面板（态③）；再点已选中标签 = 面板收起（态①，仅剩 rail）。
// 8 标签：docs / recent / search / diary / note / meeting / todo / ai
//   （v2.19.1：#6 把 recent 自末段提到 docs 正下方 —— 「最近」与「文档」同属按时间找文档，相邻才顺手）
//   （T1「文档」+ T2「搜索」+ 四类内容视图 + T4「最近」+ T6「AI 资源」；v2.18 M3 的 T3「类型速记」已退役）。
// 白名单归一（init 的 RAIL_TABS.some 判定）自动纳入新增项，无需改。
// ★ v2.19.1：**视觉真源改为 icon 字段（icons.js 的内联 SVG）** —— 八标签统一同一套图标
//   （用户反馈：「这些icon有的辨识度不是很高啊」；原先是用 Unicode 符号拼凑：▤ ⌕ ☀ ❝ ☰ ☑ ↻ ⚙，
//   不同字体里字形/粗细/基线各不相同，一眼就不是一套）。
//   glyph 字段**保留不删**，承担两件事：① 既有门禁按 `{ id: 'x', glyph:` 定位 RAIL_TABS 各项
//   （删了会整片翻红，且那套锚是「顺序精确」判据的一部分）；② 无 icons.js 的环境（老包 / vm stub）
//   由渲染点回退成 glyph 纯文本，静默降级不崩。
//   ★ icon 取值域必须落在 icons.js 图标集内（_check_v2191_icons.js D5 逐值核对，防「映射到幽灵名」）。
/* V219_B1B_RAILTABS_BEGIN */
const RAIL_TABS = [
  { id: 'docs', glyph: '\u25A4', icon: 'docs', title: '文档（点击展开 / 收起侧栏）' },
  // v2.19.1（#6）：「最近」自第 7 位提到「文档」正下方 —— 二者同为「按时间找文档」的入口，相邻才顺手。
  //   ★ glyph 字段位置不变（仍是对象第二字段）：本仓 5 处既有门禁/探针按「id 后紧跟 glyph」的形态定位。
  //   ★ icon 由 'clock' 改 'history'：裸时钟与「待办」的 check-clock / check-box 在 20px 下难以分辨，
  //     history（断环 + 逆时针回环箭头 + 指针）语义直指「回溯最近」。
  { id: 'recent', glyph: '\u21BB', icon: 'history', title: '最近（点击展开 / 收起侧栏）' },
  { id: 'search', glyph: '\u2315', icon: 'search', title: '全库搜索（点击展开 / 收起侧栏）' },
  // v2.19 B1（四类内容视图与文档标签解绑）：原 v2.18 M3 的 T3「类型速记」标签 + #type-pane 中间面板退役，
  //   四类内容视图升为**直选标签**（点标签即进对应视图，不再「先点标签再点行」）。
  { id: 'diary', glyph: '\u2600', icon: 'sun', title: '日记（点击展开 / 收起侧栏）' },
  { id: 'note', glyph: '\u275D', icon: 'quote', title: '摘抄笔记（点击展开 / 收起侧栏）' },
  { id: 'meeting', glyph: '\u2630', icon: 'calendar', title: '会议周报（点击展开 / 收起侧栏）' },
  { id: 'todo', glyph: '\u2611', icon: 'check-box', title: '待办事项（点击展开 / 收起侧栏）' },
  // ★ 批 7c（REQ-2307）工作族三标签：紧跟 todo、ai 收尾（顺序即契约，_check_v3_rail11.js A2 钉住）。
  //   ★ 为什么 meetings 不复用既有 meeting（裁决 A）：meeting 是「四类内容视图」之一的文档类型
  //     （会议周报），而这里是**工作族聚合入口**（会议记录 + 行动项汇总）。两种语义挤一个 id，
  //     门禁与用户都分不清 —— 故另立 meetings，title 里带「工作台」字样自证身份。
  { id: 'project', glyph: '\u25A3', icon: 'progress', title: '项目（项目工作台：计划层 + 报告骨架；点击展开 / 收起侧栏）' },
  { id: 'task', glyph: '\u2691', icon: 'check-list', title: '任务（跨计划文件的任务清单；点击展开 / 收起侧栏）' },
  { id: 'meetings', glyph: '\u2637', icon: 'calendar-stack', title: '会议（工作台）（会议记录 + 行动项汇总；点击展开 / 收起侧栏）' },
  // v2.18 M11（V18-09 二期 · T6）：AI 资源（Skill / MCP）从 #modal-body 迁入 rail 侧栏。
  //   ★ glyph \u2699（⚙ 齿轮）与顶排 #ai-cfg 的 ⚙ 同族但**不同元素**（此处是 rail 标签，标题明确「AI 资源」）。
  { id: 'ai', glyph: '\u2699', icon: 'spark', title: 'AI 资源（AI 技能库 / MCP 连接器；点击展开 / 收起侧栏）' },
];
/* V219_B1B_RAILTABS_END */
/* V3_SCENE_SWITCH_BEGIN */
// ===== v3.0 批 2（REQ-2004~2007）：场景切换交互（胶囊 / 面板 / 临时态 / 六拍 / 切库跟随）=====
// ★ 池子纪律（批 7c 更新）：RAIL_TABS **11 项**（原 8 项 + 工作族 project/task/meetings）；
//   场景只决定「渲染哪些 + 什么顺序」，
//   隐藏 = 渲染时过滤（railTabsForRender），绝不删数组项、绝不重赋值。
// ★ 分层：纯函数（sceneRailTabIds / sceneSwitchTarget / sceneRailPreviewLine / sceneRailDiffSummary）
//   与副作用（applyScene / buildScenePill / openScenePanel）分离 —— 纯函数可直接沙箱实跑（门禁 I 段）。
const RAIL_SHORT_LABELS = { docs: '文档', recent: '最近', search: '搜索', diary: '日记', note: '摘抄', meeting: '会议', todo: '待办', project: '项目', task: '任务', meetings: '会议台', ai: 'AI' };
// 场景胶囊短名（48px rail 内放不下全名；面板仍用 SCENE_DEFS 全名）
const SCENE_SHORT_LABELS = { daily: '日常', collect: '素材', office: '办公', project: '项目', conference: '会议', write: '创作' };
// 六拍第 6 拍：撤销窗口 5s（远超 toast 默认 3s，故 toastAction 会撤原计时重挂）
const UNDO_WINDOW_MS = 5000;
// 族分组仅视觉（D-52：禁造数据层级）——三族顺序固定，族内顺序 = SCENE_DEFS 声明序
const SCENE_FAMILIES = [
  { key: 'life', label: '生活' },
  { key: 'work', label: '工作' },
  { key: 'create', label: '创作' },
];
// v3.0 批 10（REQ-3002）：云端场景目录的状态标注 —— **只描述事实，不猜、不画饼**。
//   本版服务端未上线；上线时只改这一处文案（主进程侧同时把 CLOUD_SCENE_CATALOG_URL 从 null 换成地址）。
const SCENE_CLOUD_STATE = { note: '尚未上线（本版只支持本地文件导入/导出）' };

function sceneLabelOf(key) {
  const d = allSceneDefs().find((s) => s.key === normalizeSceneKey(key));
  return d ? d.label : '日常记录';
}
function sceneShortLabelOf(key) {
  return SCENE_SHORT_LABELS[normalizeSceneKey(key)] || sceneLabelOf(key);
}
function sceneOfLib(libId) {
  const lib = libraries.find((l) => l.id === libId) || null;
  return normalizeSceneKey(lib ? lib.scene : null);
}

// —— 纯函数层（无副作用）——
function sceneRailTabIds(sceneKey) {
  const def = allSceneDefs().find((s) => s.key === normalizeSceneKey(sceneKey));
  if (!def) return RAIL_TABS.map((t) => t.id); // scene 非法 → 原序全量（不空 rail）
  const hidden = Array.isArray(def.railHidden) ? def.railHidden : [];
  return def.railOrder.filter((id) => hidden.indexOf(id) < 0);
}
function sceneSwitchTarget(sceneKey) {
  const tabIds = sceneRailTabIds(sceneKey);
  const def = allSceneDefs().find((s) => s.key === normalizeSceneKey(sceneKey));
  const cur = (settings && typeof settings.sideTab === 'string') ? settings.sideTab : '';
  let sideTab = tabIds.indexOf(cur) >= 0 ? cur : ''; // 当前标签仍可见 → 保留（不强制跳回）
  if (!sideTab) sideTab = (def && tabIds.indexOf(def.defaultTab) >= 0) ? def.defaultTab : (tabIds[0] || 'docs');
  return { tabIds: tabIds, sideTab: sideTab };
}
function sceneRailPreviewLine(sceneKey) {
  const ids = sceneRailTabIds(sceneKey);
  return 'rail：' + ids.map((id) => RAIL_SHORT_LABELS[id] || id).join(' · ');
}
function sceneRailDiffSummary(fromIds, toIds) {
  const added = toIds.filter((id) => fromIds.indexOf(id) < 0).map((id) => '「' + (RAIL_SHORT_LABELS[id] || id) + '」');
  const removed = fromIds.filter((id) => toIds.indexOf(id) < 0).map((id) => '「' + (RAIL_SHORT_LABELS[id] || id) + '」');
  if (added.length) return '多了' + added.join('、');
  if (removed.length) return '少了' + removed.join('、');
  if (fromIds.join(',') !== toIds.join(',')) return '顺序变了';
  return '布局已更新';
}
/* V3_S10_TOOL_DIFF_BEGIN */
// ===== v3.0 外壳批次（REQ-S10 ③）：toast 带工具组 diff =====
//   为什么要它：REQ-S09 摘掉主题后，「切场景」的可见反馈只剩 rail 一句「多了/少了 X」。
//   当两个场景 rail 恰好一样（如 collect 与 write 渲染集都是 文档·摘抄·搜索·最近·AI）时，
//   diff 退化成「布局已更新」—— 用户完全不知道到底换了什么。工具组差异是这时唯一说得清的东西。
//   ★ 口径：只报「开关」不报「全量」，且只报变化项；没变化返回空串（由调用方决定要不要提）。
const SCENE_TOOL_LABELS = { office: '办公', writing: '写作', meeting: '会议', collect: '采集' };
function sceneToolsDiffSummary(fromTools, toTools) {
  const from = Array.isArray(fromTools) ? fromTools : [];
  const to = Array.isArray(toTools) ? toTools : [];
  const added = to.filter((k) => from.indexOf(k) < 0).map((k) => '「' + (SCENE_TOOL_LABELS[k] || k) + '」');
  const removed = from.filter((k) => to.indexOf(k) < 0).map((k) => '「' + (SCENE_TOOL_LABELS[k] || k) + '」');
  const parts = [];
  if (added.length) parts.push('启用' + added.join('、'));
  if (removed.length) parts.push('收起' + removed.join('、'));
  return parts.join(' · ');
}
// 场景 → 工具组数组（纯查表，不读 settings —— 供 applyScene 在「切换前后」各取一次做 diff）
function sceneToolsOf(sceneKey) {
  const def = allSceneDefs().find((s) => s.key === normalizeSceneKey(sceneKey));
  const arr = (def && Array.isArray(def.tools)) ? def.tools : [];
  return arr.filter((k) => SCENE_TOOL_KEYS.indexOf(k) >= 0);
}
/* V3_S10_TOOL_DIFF_END */
function effectiveLibSceneKey() {
  if (typeof sessionSceneOverride === 'string' && sessionSceneOverride) return sessionSceneOverride;
  return sceneOfLib(activeLibId);
}
/* V3_S10_RAIL_HOME_BEGIN */
// ===== v3.0 外壳批次（REQ-S10 ②）：rail 上给「当前场景主入口」加默认标记 =====
//   ★ 要解决的问题（与 REQ-S09 同源）：切场景后主题不动了，rail 只是重排一下 —— 用户看不出
//     「这个场景的主入口在哪」。主入口 = SCENE_DEFS[scene].defaultTab（切场景时自动选中的那个标签）。
//   ★ 实现纪律（门禁硬约束）：**绝不新增 .rail-tab 元素** —— _check_v3_rail11.js A2 按
//     `document.querySelectorAll('.rail-tab').length === 11` 计数，多一个元素整片翻红。
//     故本标记一律走「在既有标签按钮上挂 data 属性 + class」，零新元素。
//   ★ 语义与选中态区分：.on 是「当前正在看的标签」（用户可能手点走了），home 标记是「场景主入口」
//     （跟着场景走，不跟用户点击走）。两者可以落在同一按钮上（刚切场景时），也可以分开。
function sceneHomeTab(sceneKey) {
  const def = allSceneDefs().find((s) => s.key === normalizeSceneKey(sceneKey));
  if (!def || typeof def.defaultTab !== 'string') return '';
  // 主入口必须真在渲染集里 —— 否则标记会指向一个被隐藏的标签（用户看不到标记，等于没标记）
  const ids = sceneRailTabIds(sceneKey);
  return ids.indexOf(def.defaultTab) >= 0 ? def.defaultTab : '';
}
/* V3_S10_RAIL_HOME_END */
function railTabsForRender() {
  const lib = libraries.find((l) => l.id === activeLibId) || null;
  // ★ v3.0 批 2 迁移策略（D-76 修正后口径）：只有库**真·显式声明过场景**（主进程投影的 sceneDeclared）
  //   才按场景过滤 rail；无库 / 老库缺 scene（边界 8：值层仍回落日常记录，由 resolveSceneValue 承接
  //   主题等）→ 全量 8 标签不接管，避免「升级即静默少标签」。用户「设为这个库的默认」或新建库
  //   （显式选场景）后即进入场景体系。
  //   ★ 临时切（sessionSceneOverride）始终生效：用户显式动作，不必等库声明。
  const hasSession = typeof sessionSceneOverride === 'string' && !!sessionSceneOverride;
  // ★ D-76 真机回归修正：判据从「lib.scene 是否合法」改为「主进程下发的 sceneDeclared」。
  //   原判据失效原因：library:list 投影已把老库缺 scene 补成 'daily' → lib.scene 恒为合法六值之一
  //   → declared 恒真 → 老库升级即静默少「会议周报」标签（vm 门禁 fixture 无 scene 字段才侥幸全绿）。
  const declared = !!(lib && lib.sceneDeclared === true);
  if (!hasSession && !declared) return RAIL_TABS;
  const ids = sceneRailTabIds(effectiveLibSceneKey());
  const out = [];
  for (const id of ids) { const t = RAIL_TABS.find((x) => x.id === id); if (t) out.push(t); }
  return out.length ? out : RAIL_TABS;
}

// —— toastAction：复用两参 toast，附动作按钮 + 可配窗口（严禁改 toast 两参签名）——
function toastAction(msg, opts) {
  const o = opts || {};
  const item = toast(msg);
  clearTimeout(item.__timer); // 撤销窗口 5s > 默认 3s：先撤原计时再重挂
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-act';
  btn.textContent = o.label || '撤销';
  btn.addEventListener('click', () => {
    dismissToast(item, true);
    if (typeof o.onAct === 'function') o.onAct();
  });
  item.appendChild(btn);
  item.__timer = setTimeout(() => dismissToast(item), o.ms || UNDO_WINDOW_MS);
  return item;
}

// —— 切换引擎（六拍）：读 resolveSceneValue 单点出口，只落「场景可见差异」——
//   ① H1 rail 顺序/默认选中/隐藏（railTabsForRender + sceneSwitchTarget）
//   ② 折叠态（collapse 维度，批 1 全 null 即不接管）
//   ③ v3.0 外壳批次（REQ-S09）：**主题不再参与** —— 切场景绝不动 settings.theme，也绝不因切场景调 applyTheme()。
//      口径来源：用户 2026-10-20 拍板「主题稳、工具变」；本批起主题只由用户手动（#btn-theme）改。
function applyScene(sceneKey, opts) {
  const o = opts || {};
  const prevIds = sceneRailTabIds(effectiveLibSceneKey());
  /* V3_S10_TOOL_DIFF_SNAP_BEGIN */
  // ★ REQ-S10 ③：工具组也要在切换**前**取一次 —— 否则拿到的是切换后的值，diff 恒为空。
  //   注意取的是「当前有效场景」的工具组（含会话临时态），与 prevIds 同口径。
  const prevTools = sceneToolsOf(effectiveLibSceneKey());
  /* V3_S10_TOOL_DIFF_SNAP_END */
  const prevSnap = {
    sideTab: settings.sideTab,
    sidebarLevel: settings.sidebarLevel,
    session: (typeof sessionSceneOverride === 'string' ? sessionSceneOverride : null),
  };
  // 第 2 拍：写会话层（temp 才写；常规切 = 跟随库默认）
  sessionSceneOverride = o.temp ? normalizeSceneKey(sceneKey) : null;
  const target = sceneSwitchTarget(sceneKey);
  const patch = {};
  if (settings.sideTab !== target.sideTab) patch.sideTab = target.sideTab;
  /* V3_S09_NO_THEME_BEGIN */
  // ★ v3.0 外壳批次（REQ-S09）：原此处两行是
  //     const theme = resolveSceneValue(activeLibId, 'theme');
  //     if (theme && settings.theme !== theme) patch.theme = theme;
  //   已删除 —— 切场景不再写 settings.theme、不再 persist('theme')、不再因切场景调 applyTheme()。
  //   ★ 为什么连 applyTheme() 一起删：它的唯一作用是把 settings.theme 刷到 DOM。既然 theme 不可能被本函数
  //     改动，再调一次就是无副作用的空转（且会让读代码的人以为「这里还在管主题」，与本条口径相反）。
  //     主题的手动切换走 openThemePanel → 自己的 persist + applyTheme，与本函数无关。
  /* V3_S09_NO_THEME_END */
  // ★ 批 3 修正：批 2 这里读 col.sidebarLevel 是死代码（collapse 字段本身是 0/1/2 或 null，不是对象），
  //   折叠态统一由下方 applySceneCollapse 收口（null 不接管 / 有值才应用）。
  Object.assign(settings, patch);
  if (Object.keys(patch).length) persist(patch);
  // 第 3 拍：应用（折叠/rail/面板整链重算；不动任何数据文件、不动主题）
  applyCollapse();
  // v3.0 批 3（T-08 H5 / T-09 collapse）：工作台视图与折叠态的场景接管 —— 老库不接管（sceneTakesOver）。
  //   放在 applyCollapse 之后：applyCollapse 已重算 rail/sideTab，这里只补「视图档位」一层。
  applySceneWorkbenchView(activeLibId);
  applySceneCollapse(activeLibId);
  // 第 4 拍：轻量淡入 ~200ms（无骨架屏 —— 数据没重载，骨架屏反而像在加载）
  document.body.classList.add('scene-switch-fade');
  setTimeout(() => document.body.classList.remove('scene-switch-fade'), 200);
  // 第 5/6 拍：反馈 + 撤销（静默路径不弹）
  if (!o.silent) {
    const nextIds = sceneRailTabIds(effectiveLibSceneKey());
    const railDiff = sceneRailDiffSummary(prevIds, nextIds);
    /* V3_S10_TOOL_DIFF_TOAST_BEGIN */
    // ★ REQ-S10 ③：rail diff 与工具组 diff 拼在同一条 toast 里（**不弹第二条** —— 一次切换一个反馈，
    //   弹两条会互相盖掉，且用户要读两遍才知道发生了什么）。
    //   拼接规矩：工具组只有真变化时才出现（空串不占位、不留「工具组：」这种空标签）。
    const toolDiff = sceneToolsDiffSummary(prevTools, sceneToolsOf(effectiveLibSceneKey()));
    const sceneDiffLine = 'rail ' + railDiff + (toolDiff ? ' · 工具组 ' + toolDiff : '');
    /* V3_S10_TOOL_DIFF_TOAST_END */
    toastAction('已切到「' + sceneLabelOf(sceneKey) + '」：' + sceneDiffLine + ' · 你的文档一篇没动', {
      label: '撤销',
      ms: UNDO_WINDOW_MS,
      onAct: () => undoSceneSwitch(prevSnap),
    });
  }
}
function undoSceneSwitch(snap) {
  if (!snap) return;
  sessionSceneOverride = snap.session || null;
  settings.sideTab = snap.sideTab;
  settings.sidebarLevel = snap.sidebarLevel;
  /* V3_S09_UNDO_NO_THEME_BEGIN */
  // ★ v3.0 外壳批次（REQ-S09）：原此处是
  //     settings.theme = snap.theme;
  //     persist({ sideTab, theme: snap.theme, sidebarLevel, sidebarCollapsed });
  //     applyTheme();
  //   三处 theme 相关已全部删除。**这是本条最容易漏的地方**：只删 applyScene 的写入、不删这里的话，
  //   撤销会把主题「恢复」成切场景前的值 —— 用户明明没切过主题，撤个销主题却变了。
  //   ★ 注意：settings.theme 本身不动、也不 persist —— 撤销只回滚「场景带来的差异」（sideTab / 折叠态 / 会话层）。
  /* V3_S09_UNDO_NO_THEME_END */
  persist({ sideTab: snap.sideTab, sidebarLevel: snap.sidebarLevel, sidebarCollapsed: snap.sidebarLevel === 2 });
  applyCollapse();
}

// —— 胶囊（rail 顶部）：场景短名 + 临时态标记（虚线边框 + 内嵌「↺」恢复钮）——
function scenePillState() {
  const libScene = sceneOfLib(activeLibId);
  const scene = effectiveLibSceneKey();
  const temp = !!(typeof sessionSceneOverride === 'string' && sessionSceneOverride && sessionSceneOverride !== libScene);
  return { libScene: libScene, scene: scene, temp: temp };
}
function buildScenePill() {
  const st = scenePillState();
  const wrap = document.createElement('div');
  wrap.id = 'scene-pill';
  wrap.className = 'scene-pill' + (st.temp ? ' is-temp' : '');
  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'scene-pill-btn';
  main.title = '切换场景（当前：' + sceneLabelOf(st.scene) + (st.temp ? ' · 临时' : '') + '）';
  main.setAttribute('aria-label', main.title);
  main.setAttribute('aria-haspopup', 'true');
  main.textContent = sceneShortLabelOf(st.scene);
  main.addEventListener('click', (e) => { e.stopPropagation(); openScenePanel(main); });
  wrap.appendChild(main);
  if (st.temp) {
    // v3.0 外壳批次 REQ-S07：退役「临时」文字 tag（9px 字号违规 + 与胶囊字挤在 40px 竖排），
    //   临时态语义由 .is-temp 的虚线边框独占承载；「恢复」改为与胶囊同尺寸的图标钮（↺）。
    //   ★ 不留空壳 —— 门禁与探针已同步改判（_check_v3_scene_switch.js / _probe_final300_scene.js）。
    // 恢复 = 清会话覆盖 → 回库默认。独立 <button>（button 不可嵌套 button，胶囊本体是容器 div）
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'scene-pill-restore';
    back.textContent = '↺';
    back.title = '恢复库默认场景「' + sceneLabelOf(st.libScene) + '」';
    // ↺ 是纯符号字形，无 aria-label 读屏会读成「无名称按钮」→ 复用 title 文案
    back.setAttribute('aria-label', back.title);
    back.addEventListener('click', (e) => { e.stopPropagation(); restoreScene(); });
    wrap.appendChild(back);
  }
  return wrap;
}
function restoreScene() {
  sessionSceneOverride = null;
  // 恢复是显式动作：胶囊即时回到「跟随库」实线态即反馈，不再弹六拍 toast
  applyScene(effectiveLibSceneKey(), { silent: true });
}
function openScenePanel(anchor) {
  const st = scenePillState();
  const body = document.createElement('div');
  body.className = 'scene-panel';
  for (const fam of SCENE_FAMILIES) {
    const group = document.createElement('div');
    group.className = 'scene-group';
    const head = document.createElement('div');
    head.className = 'scene-group-title';
    head.textContent = fam.label + '族';
    group.appendChild(head);
    for (const s of SCENE_DEFS) {
      if (s.family !== fam.key) continue;
      const itemWrap = document.createElement('div');
      itemWrap.className = 'scene-item-wrap';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'scene-item' + (s.key === st.scene ? ' on' : '');
      row.dataset.scene = s.key;
      const mark = document.createElement('span');
      mark.className = 'scene-item-mark';
      mark.textContent = s.key === st.scene ? '●' : '○';
      const name = document.createElement('span');
      name.className = 'scene-item-name';
      name.textContent = s.label;
      row.appendChild(mark);
      row.appendChild(name);
      // 悬停差异预览（D-69）：rail 一行、隐藏项不列 —— 切之前就能预期界面会变成什么样
      const preview = document.createElement('div');
      preview.className = 'scene-item-preview hidden';
      preview.textContent = sceneRailPreviewLine(s.key);
      row.addEventListener('mouseenter', () => preview.classList.remove('hidden'));
      row.addEventListener('mouseleave', () => preview.classList.add('hidden'));
      row.addEventListener('click', () => {
        closeModal(true);
        applyScene(s.key, { temp: true }); // 面板内选择 = 临时切（T-05）；「设为默认」才写库
      });
      itemWrap.appendChild(row);
      itemWrap.appendChild(preview);
      group.appendChild(itemWrap);
    }
    body.appendChild(group);
  }
  // v3.0 批 10（REQ-3003）：自建场景单列一组 —— **不进 SCENE_FAMILIES**（三族是内置场景的视觉分组，
  //   自建场景不构成第四个数据层级）。为空时只显示一句提示，不渲染空白组。
  //   ★ 结构纪律：row 是 button，编辑/删除是**兄弟节点**里的独立 button —— button 里不许再嵌 button。
  const custom = customSceneDefs();
  const cGroup = document.createElement('div');
  cGroup.className = 'scene-group scene-group-custom';
  const cHead = document.createElement('div');
  cHead.className = 'scene-group-title';
  cHead.textContent = custom.length ? '自建族' : '自建族（还没有自建场景）';
  cGroup.appendChild(cHead);
  for (const s of custom) {
    const itemWrap = document.createElement('div');
    itemWrap.className = 'scene-item-wrap';
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'scene-item scene-item-user' + (s.key === st.scene ? ' on' : '');
    row.dataset.scene = s.key;
    const mark = document.createElement('span');
    mark.className = 'scene-item-mark';
    mark.textContent = s.key === st.scene ? '●' : '○';
    const name = document.createElement('span');
    name.className = 'scene-item-name';
    name.textContent = s.label;
    row.appendChild(mark);
    row.appendChild(name);
    row.addEventListener('click', () => {
      closeModal(true);
      applyScene(s.key, { temp: true }); // 与内置同口径：面板内选择 = 临时切
    });
    const ops = document.createElement('div');
    ops.className = 'scene-item-ops';
    const btnEdit = document.createElement('button');
    btnEdit.type = 'button';
    btnEdit.className = 'scene-item-edit';
    btnEdit.textContent = '编辑';
    btnEdit.title = '重命名这个自建场景';
    btnEdit.addEventListener('click', (e) => {
      e.stopPropagation();
      closeModal(true);
      openModal({ title: '重命名场景', message: '只改显示名（key 不变，库引用不会断）', input: true, value: s.label, okText: '保存' })
        .then((v) => {
          if (v == null) return;
          const r = updateUserScene(s.key, { label: v });
          toast(r.ok ? '已重命名' : r.message, !r.ok);
          if (r.ok) { applyScene(effectiveLibSceneKey(), { silent: true }); renderActivityRail(); }
        });
    });
    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'scene-item-del';
    btnDel.textContent = '删除';
    btnDel.title = '删除这个自建场景（用它的库会回到「日常记录」）';
    btnDel.addEventListener('click', (e) => {
      e.stopPropagation();
      closeModal(true);
      openModal({
        title: '删除场景',
        message: '「' + s.label + '」将被删除；正在使用它的库会回到「日常记录」。你的文档一篇没动。',
        okText: '删除',
      }).then((v) => {
        if (!v) return;
        const r = deleteUserScene(s.key);
        if (!r.ok) { toast(r.message, true); return; }
        toast('已删除「' + s.label + '」'
          + (r.relinked.length ? '，' + r.relinked.length + ' 个库回到「日常记录」' : ''));
        applyScene(effectiveLibSceneKey(), { silent: true });
        renderActivityRail();
      });
    });
    ops.appendChild(btnEdit);
    ops.appendChild(btnDel);
    const preview = document.createElement('div');
    preview.className = 'scene-item-preview hidden';
    preview.textContent = sceneRailPreviewLine(s.key);
    row.addEventListener('mouseenter', () => preview.classList.remove('hidden'));
    row.addEventListener('mouseleave', () => preview.classList.add('hidden'));
    itemWrap.appendChild(row);
    itemWrap.appendChild(ops);
    itemWrap.appendChild(preview);
    cGroup.appendChild(itemWrap);
  }
  body.appendChild(cGroup);
  // 底部「设为这个库的默认」（D-74）：写 library.scene 持久 + 清会话临时态
  const setDefault = document.createElement('button');
  setDefault.type = 'button';
  setDefault.className = 'scene-set-default';
  setDefault.textContent = '设为这个库的默认';
  setDefault.addEventListener('click', () => { closeModal(true); setSceneAsLibraryDefault(st.scene); });
  body.appendChild(setDefault);
  // T-10（REQ-2011）恢复预设：删该库全部维度 override → 自动回落矩阵值（不动库级 scene 选择）。
  //   ★ 恢复后立即 applyScene(silent)：让 rail/主题/视图当场回到矩阵口径，不留「值变了界面没变」。
  const resetPresets = document.createElement('button');
  resetPresets.type = 'button';
  resetPresets.className = 'scene-reset-presets';
  resetPresets.textContent = '恢复预设';
  resetPresets.title = '删除本库全部场景手改项，回落到场景默认值';
  resetPresets.addEventListener('click', () => {
    closeModal(true);
    restoreScenePresets(activeLibId);
    applyScene(effectiveLibSceneKey(), { silent: true });
  });
  body.appendChild(resetPresets);
  // v3.0 批 10（REQ-3003）：新建自建场景 —— 只让用户填 label（key 由 label 归一，见 createUserScene）。
  const newScene = document.createElement('button');
  newScene.type = 'button';
  newScene.className = 'scene-new-scene';
  newScene.textContent = '新建场景';
  newScene.title = '自建一个场景（布局默认沿用「日常记录」，之后可在这个面板里切过去）';
  newScene.addEventListener('click', () => {
    closeModal(true);
    openModal({
      title: '新建场景',
      message: '给场景起个名字；布局默认沿用「日常记录」，之后可在这个面板里切过去',
      input: true, okText: '创建',
    }).then((v) => {
      if (v == null) return;
      const r = createUserScene(v);
      if (!r.ok) { toast(r.message, true); return; }
      toast('已新建场景「' + r.def.label + '」');
      applyScene(r.key, { temp: true }); // 建完当场切过去：用户能立刻看到它长什么样
    });
  });
  body.appendChild(newScene);
  // v3.0 批 10（REQ-3001/3002）：导出 / 导入入口。两条都是**写动作** → 主进程侧经审批闸门，
  //   被拒绝时不会弹保存/选择对话框（先闸门、后落盘）。
  const btnExport = document.createElement('button');
  btnExport.type = 'button';
  btnExport.className = 'scene-export';
  btnExport.textContent = '导出配置';
  btnExport.title = '把自建场景导出成一个 JSON 文件（会先弹审批卡）';
  btnExport.addEventListener('click', () => { closeModal(true); runSceneExport(); });
  body.appendChild(btnExport);
  const btnImport = document.createElement('button');
  btnImport.type = 'button';
  btnImport.className = 'scene-import';
  btnImport.textContent = '从文件导入';
  btnImport.title = '从 JSON 文件导入自建场景（整份校验通过才写；会先弹审批卡）';
  btnImport.addEventListener('click', () => { closeModal(true); runSceneImport('file'); });
  body.appendChild(btnImport);
  // v3.0 批 10（REQ-3002）：云端来源的导入入口 —— **来源如实标注**（不藏、不假装已经能用）。
  //   本版云端场景目录服务端未上线：点击会拿到 code='CLOUD_SCENE_UNAVAILABLE'，
  //   UI 照实说「尚未上线」，绝不显示任何伪造的云端场景。
  const cloudNote = document.createElement('div');
  cloudNote.className = 'scene-cloud-note';
  cloudNote.textContent = '云端来源：' + (SCENE_CLOUD_STATE.note || '未配置');
  body.appendChild(cloudNote);
  const btnImportCloud = document.createElement('button');
  btnImportCloud.type = 'button';
  btnImportCloud.className = 'scene-import-cloud';
  btnImportCloud.textContent = '从云端导入';
  btnImportCloud.title = '云端场景目录（受 settings.cloudTrust 约束：未受信任的来源一律不下发）';
  btnImportCloud.addEventListener('click', () => {
    closeModal(true);
    runSceneImport('cloud', { sourceId: 'glean_scene_catalog' });
  });
  body.appendChild(btnImportCloud);
  openModal({ title: '切换场景', message: '选择场景：布局与默认项会变，你的文档一篇没动。', body: body, hideOk: true, cancelText: '关闭' });
}
// —— v3.0 批 10（REQ-3001）：场景配置导出 ——
//   scenes 由渲染层下发（场景表唯一真源在 renderer.js；主进程不持第二份）。
//   默认只导自建场景：内置场景的当前取值是「代码常量」，导回去再导入会被「撞内置 key 整份拒绝」挡下，
//   所以「导出内置当前取值」只在用户显式要求时用（本版 UI 不提供该入口，`keys` 留给 CLI/后续版本）。
async function runSceneExport() {
  let res = null;
  try {
    res = await window.api.sceneExport({ scenes: customSceneDefs(), source: 'file' });
  } catch (e) { toast('导出失败：' + ((e && e.message) || e), true); return; }
  if (!res || !res.ok) {
    toast((res && res.message) || '导出失败', true);
    return;
  }
  toast('已导出 ' + res.data.count + ' 条场景配置');
}
// —— v3.0 批 10（REQ-3001/3002）：场景配置导入 ——
//   ★ 成功路径**一次性**用主进程返回的 userScenes 覆盖内存态（主进程已完成全量校验 + 落盘），
//     渲染层不再二次 persist（否则两处写同一键，谁覆盖谁说不清）。
async function runSceneImport(source, extra) {
  const args = Object.assign({ source: source === 'cloud' ? 'cloud' : 'file' }, extra || {});
  let res = null;
  try { res = await window.api.sceneImport(args); }
  catch (e) { toast('导入失败：' + ((e && e.message) || e), true); return; }
  if (!res || !res.ok) {
    // 云端两条专门话术：未信任 / 尚未上线（都不许说成「导入失败」这种含糊话）
    const code = res && res.code;
    if (code === 'CLOUD_UNTRUSTED') { toast('来源未受信任，已拒绝下发云端场景', true); return; }
    if (code === 'CLOUD_SCENE_UNAVAILABLE') { toast('云端场景目录尚未上线（本版只支持本地文件导入/导出）', true); return; }
    toast((res && res.message) || '导入失败', true);
    return;
  }
  const data = res.data || {};
  settings.userScenes = Array.isArray(data.userScenes) ? data.userScenes : settings.userScenes;
  const orphan = relinkOrphanLibScenes();
  if (orphan.changed) persist({ libraries: orphan.libraries });
  toast('已导入 ' + (data.added || 0) + ' 条场景配置'
    + (data.source === 'cloud' && data.sourceUrl ? '（来源：' + data.sourceUrl + '）' : ''));
  applyScene(effectiveLibSceneKey(), { silent: true });
  renderActivityRail();
}
// 「设为这个库的默认」= 写 library.scene（settings.libraries 双端真源）+ 清会话临时态。
//   ★ 不清 settings.sceneOverrides[libId]：override 是用户手改项，场景动作碰不到它（§3.6 不静默覆盖）。
function setSceneAsLibraryDefault(sceneKey) {
  const lib = libraries.find((l) => l.id === activeLibId) || null;
  if (!lib) return;
  lib.scene = normalizeSceneKey(sceneKey);
  // ★ D-76：本地对象同步置声明位 —— 否则「设为默认」当场不接管 rail（要等下次 library:list），
  //   与主进程投影口径一致（写盘后 settings.libraries 有合法 scene → 重启投影亦为 true）。
  lib.sceneDeclared = true;
  sessionSceneOverride = null;
  persist({ libraries: libraries.map((l) => ({ id: l.id, name: l.name, path: l.path, scene: normalizeSceneKey(l.scene) })) });
  if (typeof renderActivityRail === 'function') renderActivityRail(); // 胶囊回到「跟随库」实线态
  toast('已把「' + sceneLabelOf(lib.scene) + '」设为该库默认场景'); // 显式动作给反馈（主路径才静默）
}
/* V3_S10_NEWLIB_SCENE_GUIDE_BEGIN */
// ===== v3.0 外壳批次（REQ-S10 / 用户裁决 Q2）：零参建库后的「选场景」引导 =====
// 覆盖的缺口：零参建库（rail「＋库」按钮 / 顶栏「＋ 新建库…」以外的路径）主进程只写
//   { id, name, path }，**连 scene 都不写** → 投影 sceneDeclared=false → rail 永远全量、切场景不接管。
//   用户建完库一脸问号：「我新建的库怎么跟别人的不一样？」
//
// 设计纪律（三条，都是被 PRD 与门禁逼出来的）：
//   ① **不新造第二套场景选择 UI** —— 复用 openScenePanel 的视觉与交互语言（同 .scene-item 行、
//      同三族分组、同悬停 rail 预览）。差异只有底部动作：这里是「用这个场景」而非「设为默认」。
//   ② **取消不阻塞** —— 用户不想选就关掉，库保持未声明态（rail 全量 11 标签），
//      与升级前的老库行为逐字一致，不是错误状态、不弹二次确认、不再打扰。
//   ③ **只写 scene + 走既有 persist({ libraries })** —— 不新增 IPC 通道
//      （主进程 ipcMain.handle 计数 33 是硬门禁，一条都不许加）。
//
// ★ 为什么不做成「建库对话框里带场景下拉」（那条路 askNewLibrary 已有）：
//   零参路径弹的**就是系统目录选择器**（用户已选定文件夹），此时再弹一个「输入库名 + 选场景」
//   的模态框会打断「我刚选好文件夹」的心流。建完再问一句「这个库主要用来做什么」更自然。
function guideNewLibraryScene(libId) {
  const lib = libraries.find((l) => l.id === libId) || null;
  if (!lib) return;
  // 已声明过场景的库（理论上不会走到这里，防御性判断）→ 不重复打扰
  if (lib.sceneDeclared === true) return;
  const body = document.createElement('div');
  body.className = 'scene-panel scene-panel-guide';
  const hint = document.createElement('div');
  hint.className = 'scene-group-title';
  hint.textContent = '这个库主要用来做什么？（决定侧栏布局；以后可改，也可以先跳过）';
  body.appendChild(hint);
  // 逐族渲染（与 openScenePanel 同构：同三族、同 .scene-item 结构、同悬停预览）
  // ★ 用赋值式而非对象字面量 `{ key: '' }` —— _check_v3_scene.js A 段有一条「全文 key: '
  //   计数 === 78」的收紧钉（场景/TYPE_DEFS/槽位表等各表逐项累加，改数就要同步台账）。
  //   本引导不需要一个「表项」形状的临时对象，用普通变量承接选中 key 更直白，也不动那个计数。
  let pickedKey = '';
  let defaultRow = null;
  for (const fam of SCENE_FAMILIES) {
    const group = document.createElement('div');
    group.className = 'scene-group';
    const head = document.createElement('div');
    head.className = 'scene-group-title';
    head.textContent = fam.label + '族';
    group.appendChild(head);
    for (const s of SCENE_DEFS) {
      if (s.family !== fam.key) continue;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'scene-item';
      row.dataset.scene = s.key;
      const mark = document.createElement('span');
      mark.className = 'scene-item-mark';
      mark.textContent = '○';
      const name = document.createElement('span');
      name.className = 'scene-item-name';
      name.textContent = s.label;
      row.appendChild(mark);
      row.appendChild(name);
      const preview = document.createElement('div');
      preview.className = 'scene-item-preview hidden';
      preview.textContent = sceneRailPreviewLine(s.key);
      row.addEventListener('mouseenter', () => preview.classList.remove('hidden'));
      row.addEventListener('mouseleave', () => preview.classList.add('hidden'));
      row.addEventListener('click', () => {
        // 单选：清掉上一个的 ●，本行置 ●（与 openScenePanel 的视觉口径一致）
        for (const r of body.querySelectorAll('.scene-item')) {
          r.classList.remove('on');
          const m = r.querySelector('.scene-item-mark');
          if (m) m.textContent = '○';
        }
        row.classList.add('on');
        mark.textContent = '●';
        pickedKey = s.key;
      });
      const wrap = document.createElement('div');
      wrap.className = 'scene-item-wrap';
      wrap.appendChild(row);
      wrap.appendChild(preview);
      group.appendChild(wrap);
      if (!defaultRow) defaultRow = row; // 默认预选第一个（daily），用户不点也能直接「用这个」
    }
    body.appendChild(group);
  }
  if (defaultRow) {
    const firstMark = defaultRow.querySelector('.scene-item-mark');
    defaultRow.classList.add('on');
    if (firstMark) firstMark.textContent = '●';
    pickedKey = 'daily';
  }
  openModal({
    title: '给「' + (lib.name || '新库') + '」选个场景',
    body: body,
    okText: '用这个场景',
    cancelText: '跳过',
    onOk: () => {
      const key = normalizeSceneKey(pickedKey);
      // ★ 写库对象 + 声明位：与 main.js library:list 投影口径逐字一致
      //   （sceneDeclared = scene 是白名单内原值）。走既有 persist({ libraries }) 通道。
      lib.scene = key;
      lib.sceneDeclared = true;
      sessionSceneOverride = null; // 引导选定 = 库默认，不残留会话临时态
      persist({
        libraries: libraries.map((l) => ({
          id: l.id, name: l.name, path: l.path,
          scene: normalizeSceneKey(l.scene),
          // ★ 声明位必须一起 persist：只写 scene 的话本地对象是 true、重启后主进程投影会按
          //   「settings.libraries 里有合法 scene」重算 —— 恰好也为 true，但显式写上更直白，
          //   且防止将来投影口径改成「只认显式字段」时这里静默失配。
          sceneDeclared: l.sceneDeclared === true,
        })),
      });
      applyScene(key, { silent: true }); // 静默跟随新场景（不会给第二条 toast 抢戏）
      if (typeof renderActivityRail === 'function') renderActivityRail();
      toast('已把「' + sceneLabelOf(key) + '」设为该库场景');
      return true;
    },
    // ★ 取消/跳过 = 什么都不做：openModal 取消时走 closeModal(false)，不执行 onOk
    //   → 库保持未声明态（rail 全量 11 标签），与老库行为逐字一致。
    //   不弹「以后可以再设」、不写任何 settings（用户没表达意图，不替他做决定）。
  });
}
/* V3_S10_NEWLIB_SCENE_GUIDE_END */
/* V3_SCENE_SWITCH_END */
/* V3_SCENE_DIFF_BEGIN */
// ===== v3.0 批 3（REQ-2008~2011）：场景差异消费层 —— 九维取值出口 + 恢复预设 + 接管判据 =====
// 纪律：本区只做「取值与纯映射」，一切取值经 resolveSceneValue（禁第二套场景解析，门禁 A 段钉）。
//   · 界面层接管判据统一走 sceneTakesOver()（D-76 裁决：判声明用 sceneDeclared、判取值用 scene）
//   · 未建能力的维度一律安全回落，不造假（cardwall/outline 视图批 6、due 类排序批 6、卡片池批 6）
// v3.0 批 6a：cardwall / outline 两档真建（renderCardwall / renderOutline）→ 不再回落 list。
//   ★ 回落机制本身保留：表里没有 / 值未注册时仍由 getSceneWorkbenchView 的 `|| 'list'` 兜底
//   （场景 workbenchView 将来加新值而视图没跟上时，宁可给列表也不能白屏）。
const SCENE_VIEW_FALLBACK = { tree: 'tree', list: 'list', cardwall: 'cardwall', outline: 'outline' };
// 已建搜索排序键（其余 due / meetingDate / chapterOrder 批 6 建 → 回落 mtime）
const SCENE_SEARCH_SORT_OK = ['mtime'];

// 数组型维度的归一：override 层按 normalizeSceneValue 的「标量值域」存单值（如 typeKeys:'chapter'），
// 场景层是数组 —— 两种形态统一成数组（否则单值 override 会被 Array.isArray 判掉变成「无值」）。
function asSceneList(v) { return Array.isArray(v) ? v : (v === null || v === undefined || v === '' ? [] : [v]); }
function getSceneTypeKeys(libId) { return asSceneList(resolveSceneValue(libId, 'typeKeys')); }
function getSceneCardTypes(libId) { return asSceneList(resolveSceneValue(libId, 'cardTypes')); }
function getSceneNewDefault(libId) { return resolveSceneValue(libId, 'newDefault') || ''; }
function getSceneWorkbenchView(libId) { return SCENE_VIEW_FALLBACK[resolveSceneValue(libId, 'workbenchView')] || 'list'; }
function getSceneTemplateSet(libId) { return resolveSceneValue(libId, 'templateSet') || ''; }
function getSceneAgent(libId) { return resolveSceneValue(libId, 'agent') || ''; }
// ★★ REQ-S10 ①：工具组取值出口（唯一判据）——
//   getSceneTools(libId) 走 resolveSceneValue 三层回退（override ?? 库级场景 ?? 全局 daily），
//   返回值一律裁成 SCENE_TOOL_KEYS 内的合法 key（脏值不炸、不静默生效半个工具）。
//   hasTool(libId, toolKey) = 唯一谓词；officeOn 降为它的投影（isOfficeEnabled = hasTool('office')）。
function getSceneTools(libId) {
  const raw = resolveSceneValue(libId, 'tools');
  const arr = Array.isArray(raw) ? raw : (raw === null || raw === undefined ? [] : [raw]);
  const out = [];
  for (const t of arr) if (SCENE_TOOL_KEYS.indexOf(t) >= 0 && out.indexOf(t) < 0) out.push(t);
  return out;
}
function hasTool(libId, toolKey) { return getSceneTools(libId).indexOf(toolKey) >= 0; }
// ★ officeOn 的兼容投影：**必须**由 tools 推出，不能各自读值（否则 tools 与 officeOn 会漂移）。
//   main.js:1194 的 SCENE_OFFICE_ON 母表是同一口径的主进程侧副本（门禁钉住逐场景相等）。
function isOfficeEnabled(libId) { return hasTool(libId, 'office'); }
function getSceneExportFormat(libId) { return resolveSceneValue(libId, 'exportFormat') || 'md'; }
function getSceneSearchSort(libId) {
  const v = resolveSceneValue(libId, 'searchSort');
  return SCENE_SEARCH_SORT_OK.indexOf(v) >= 0 ? v : 'mtime';
}
// 界面层接管判据（唯一定义）：只认主进程投影的 sceneDeclared（老库/外部同步库不接管）
function sceneTakesOver(libId) {
  const id = libId || (typeof activeLibId === 'string' ? activeLibId : '');
  const lib = libraries.find((l) => l.id === id) || null;
  return !!(lib && lib.sceneDeclared === true);
}
// H2：场景默认类型筛选（返回 label，与 currentType 口径一致；未建类型键自动跳过不造假）
function sceneDefaultTypeLabel(libId) {
  if (!sceneTakesOver(libId)) return '';
  const keys = getSceneTypeKeys(libId);
  for (const k of keys) {
    const d = TYPE_DEFS.find((t) => t.key === k);
    if (d) return d.label;
  }
  return '';
}
// H6：同场景模板置顶（无匹配则原序不动 —— 不空转、不隐藏任何模板）
function orderTemplatesForScene(list, libId) {
  const arr = Array.isArray(list) ? list : [];
  const set = getSceneTemplateSet(libId);
  if (!set || !sceneTakesOver(libId)) return arr.slice();
  const hit = [];
  const rest = [];
  for (const t of arr) { if (t && t.scene === set) hit.push(t); else rest.push(t); }
  return hit.concat(rest);
}
// searchSort：只对「已建排序键」动手（mtime 降序），其余保持原序（不造假排序）
function sortSearchHitsForScene(hits, libId) {
  const arr = Array.isArray(hits) ? hits.slice() : [];
  if (getSceneSearchSort(libId) !== 'mtime') return arr;
  return arr.sort((a, b) => (Number(b && b.mtime) || 0) - (Number(a && a.mtime) || 0));
}
// T-09 collapse：null = 不接管（六场景现役全 null）；有值才应用（与 sidebarLevel 同值域 0/1/2）
//   ★ 第二入参 explicitValue 仅用于「机制验证」与批 6 母表填值后的显式下发；常规调用只传 libId。
//     加它的原因：六场景 collapse 现役全为 null → normalizeSceneValue 的值域为空集 → override 存不进
//     任何 collapse 值，若不给显式入口，这条机制将永不可测（门禁 F 段要证「有值时应用」）。
function applySceneCollapse(libId, explicitValue) {
  const v = (explicitValue === undefined) ? resolveSceneValue(libId, 'collapse') : explicitValue;
  if (v === null || v === undefined) return;
  if (typeof applyCollapse !== 'function') return;
  if (typeof settings.sidebarLevel === 'number' && settings.sidebarLevel === v) return;
  settings.sidebarLevel = v;
  persist({ sidebarLevel: v, sidebarCollapsed: v === 2 });
  applyCollapse();
}
// H5：切场景/切库后应用场景视图（老库不接管；与当前一致则不重复渲染、不动滚动）
//   v3.0 批 6a：cardwall / outline 两档真建后，这里是**唯一消费点** —— 取值即切视图（真接线，
//   不是只留一个取值函数）。取值两遍：一遍做幂等判、一遍真下发（纯查表，零成本）。
function applySceneWorkbenchView(libId) {
  if (!sceneTakesOver(libId)) return;
  if (typeof setView !== 'function') return;
  if (typeof view === 'string' && view === getSceneWorkbenchView(libId)) return;
  setView(getSceneWorkbenchView(libId));
}
// T-10 恢复预设：逐键删（keys 省略 = 该库全部维度），删后自动回落矩阵值。
//   ★ 只删目标库、只删 override；库级 scene 与全局默认不动（恢复≠重置场景选择）。
function restoreScenePresets(libId, keys) {
  const id = libId || (typeof activeLibId === 'string' ? activeLibId : '');
  const m = settings.sceneOverrides && settings.sceneOverrides[id];
  const say = (msg) => { if (typeof toast === 'function') toast(msg); };
  if (!m || typeof m !== 'object') { say('该库没有场景手改项'); return 0; }
  let n = 0;
  if (Array.isArray(keys) && keys.length) {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(m, k)) {
        delete m[k];
        n++;
      }
    }
  } else {
    for (const k of Object.keys(m)) {
      delete m[k];
      n++;
    }
  }
  if (!Object.keys(m).length) delete settings.sceneOverrides[id];
  if (n) {
    persist({ sceneOverrides: settings.sceneOverrides });
    say('已恢复 ' + n + ' 项场景预设');
  } else {
    say('没有可恢复的维度');
  }
  return n;
}
/* V3_SCENE_DIFF_END */
function renderActivityRail() {
  if (!railEl) return; // index.html 未挂载 / vm stub 缺容器 → 静默（不抛）
  const active = (typeof settings.sideTab === 'string' && settings.sideTab) ? settings.sideTab : 'docs';
  railEl.innerHTML = '';
  // v3.0 批 2（REQ-2004）：场景胶囊 = rail 最顶部（先于库入口与标签循环；位置硬约束同 #rail-lib：只在 #activity-rail 内）
  const scenePill = buildScenePill();
  railEl.appendChild(scenePill);
  // v2.18 M2：rail 顶部「库切换」入口（拍板 #5「放」）——标签之上（场景胶囊之下）。
  //   ★ 位置硬约束：只能放 #activity-rail 内 —— rail 既不在 #topbar 也不在 #sidebar 的 DOM 切片里，
  //     故 _check_v216_topbar.js 的 1f2（左区连续性）/ 1f3（#lib-select 不在侧栏）天然安全（清单 §3.2）。
  //   ★ 新 id #rail-lib（绝不复用 id="lib-select"：重复 id = HTML 非法 + 污染 getElementById 语义）；
  //     ★ 新 class .rail-lib（不复用 .rail-tab：避免污染「标签数」语义与该类断言面，清单 §3.1 E6）。
  //   ★ 只复用「数据源（libraries / activeLibId）与切库行为（switchLibrary 单一真源）」，不复用 #lib-select 的 DOM。
  const libBtn = document.createElement('button');
  libBtn.type = 'button';
  libBtn.id = 'rail-lib';
  libBtn.className = 'rail-lib';
  libBtn.title = '切换文档库';
  libBtn.setAttribute('aria-label', '切换文档库');
  libBtn.setAttribute('aria-haspopup', 'true');
  const curLib = libraries.find((l) => l.id === activeLibId);
  libBtn.appendChild(document.createTextNode(curLib && curLib.name ? Array.from(curLib.name)[0] : '\u2261'));
  libBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleLibPeek(libBtn); });
  railEl.appendChild(libBtn);
  /* V3_S10_RAIL_HOME_RENDER_BEGIN */
  // ★ REQ-S10 ②：先算出「当前场景主入口」一次（循环内不再重复查表），再逐标签只挂属性/类。
  //   ★ 元素数不变：只给既有 <button class="rail-tab"> 加 dataset.home / class is-scene-home，
  //     不 createElement 第二个节点（_check_v3_rail11.js A2 按 .rail-tab 计数 === 11）。
  const homeTabId = sceneHomeTab(effectiveLibSceneKey());
  /* V3_S10_RAIL_HOME_RENDER_END */
  for (const t of railTabsForRender()) {
    // 用 <button> 而非 <div@click>（前端红线：有语义标签就不得用 div 承接点击）
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rail-tab' + (t.id === active ? ' on' : '');
    b.dataset.tab = t.id;
    b.title = t.title;
    b.setAttribute('aria-label', t.title);
    /* V3_S10_RAIL_HOME_MARK_BEGIN */
    // ★ 场景主入口标记（REQ-S10 ②）：挂 data-home="1" 供 CSS 画小圆点，title / aria-label 追加一句说明
    //   （纯视觉标记对读屏用户无意义，必须说出来）。
    //   ★ 必须放在 title / aria-label 赋值**之后** —— 放前面会被后面的赋值覆盖掉，标记就白挂了。
    //   ★ 只在「真有主入口且该入口在渲染集内」时挂 —— homeTabId 为空（老库/场景非法）时零标记，
    //     不硬凑一个「大概算主入口」的标签（那比没有更误导）。
    if (t.id === homeTabId) {
      b.dataset.home = '1';
      b.classList.add('is-scene-home');
      b.title = t.title + '｜本场景主入口';
      b.setAttribute('aria-label', b.title);
    }
    /* V3_S10_RAIL_HOME_MARK_END */
    // v2.18 M2：roving tabindex —— 选中项 tabindex=0（Tab 键落点），其余 -1（用 ↑/↓ 在标签间移动焦点）。
    //   焦点移动不改变选中（焦点≠选中）；只有 Enter/Space/点击才切选中（见 onRailKeydown / onRailTabClick）。
    b.tabIndex = (t.id === active) ? 0 : -1;
    // v2.19.1：标签图形 = icons.js 的内联 SVG（八标签同一套图标 → 视觉同族、辨识度）
    //   ★ typeof 守卫 + glyph 回退：icons.js 未加载（老包 / 门禁 vm stub）时静默降级成原 Unicode 文本，
    //     绝不抛 ReferenceError —— 抛了整条 renderActivityRail 中断，rail 会只剩库入口一个按钮。
    //   ★ 图形的可访问性一律由 title / aria-label 承担（两者仍原样取自 t.title）。
    b.innerHTML = (typeof iconSvg === 'function') ? iconSvg(t.icon || 'dot') : String(t.glyph || '');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      // v2.18 M2（R2）：**不再做键盘去重**。键盘 Enter/Space 已由 onRailKeydown 处理并 preventDefault
      //   —— 于 <button> 上 keydown 的 preventDefault 会抑制默认动作（Enter/Space 的原生 click），
      //   故原生 click 不会二次触发；原 150ms 时间窗去重是多虑，且会**吞掉紧随其后的真实鼠标点击**。
      /* V3_S04_DOCPEEK_CLICK_HOOK_BEGIN */
      // v3.0 外壳批次（REQ-S04 / 反馈 #4）：点「文档」标签除了切面板，还要把同款浮层**点出来**。
      //   顺序很关键：先 toggleDocPeekByClick 再 onRailTabClick。
      //   为什么：onRailTabClick → applyCollapse → renderActivityRail 会 innerHTML='' **重建标签按钮**
      //     （旧按钮节点被丢弃），拿到新的 getBoundingClientRect 做定位才准；而 applyCollapse 内部
      //     会调 renderDocPeek() 重算内容 —— 两者互不冲突（一个改内容、一个改显隐+定位）。
      //   ★ 只对 docs 标签生效：其它标签没有对应浮层，不能拿这个浮层去顶替（那是「一套浮层多语义」，比没有更糟）。
      if (t.id === 'docs') toggleDocPeekByClick(b);
      /* V3_S04_DOCPEEK_CLICK_HOOK_END */
      onRailTabClick(t.id);
    });
    if (t.id === 'docs') {
      // v2.18 M1：悬停「文档」标签弹浮层（承接原圆标条能力）。复用 wirePeek 同族
      //   （mouseenter / mouseleave + panelEl.contains(e.relatedTarget) 子树判定）——不新增浮层族，
      //   也刻意避开 closeFloat 的既有重入缺陷；仅面板不可见（态①/态②）时弹，见 openDocPeek 守卫。
      b.addEventListener('mouseenter', () => openDocPeek(b));
      b.addEventListener('mouseleave', (e) => {
        if (e.relatedTarget && docPeekEl && docPeekEl.contains(e.relatedTarget)) return;
        closeDocPeek();
      });
    }
    railEl.appendChild(b);
  }
  // v2.18 M2（R1 焦点还原）：仅当**本次重建由键盘激活触发**（显式来源标志）才把焦点还原到选中标签。
  //   —— innerHTML='' 会摧毁原焦点节点：键盘用户 Enter/Space 激活后若不还原，焦点掉到 body，键盘流即断。
  //   ★ 鼠标点击 / 切库触发的重建**不**还原（标志为 false），避免把焦点从用户当前位置拽走。
  if (railKbdRestoreFocus) {
    railKbdRestoreFocus = false;
    const sel = railEl.querySelector('.rail-tab[data-tab="' + active + '"]');
    if (sel) sel.focus();
  }
}
function openDocPeek(tabBtn) {
  if (!docPeekEl || zenActive()) return;
  if (sidebarLevelOf() === 0) return; // 态③ 面板里已是同一份列表 → 不弹（避免重复）
  renderDocPeek();
  if (!docPeekEl.children.length) return; // 无文档 → 不弹空框
  const r = tabBtn.getBoundingClientRect();
  docPeekEl.style.left = Math.round(r.right + 6) + 'px';
  docPeekEl.style.top = Math.round(r.top) + 'px';
  docPeekEl.classList.remove('hidden');
}
function closeDocPeek() { if (docPeekEl) docPeekEl.classList.add('hidden'); }
if (docPeekEl) docPeekEl.addEventListener('mouseleave', closeDocPeek); // 子树判定：移出浮层即收

/* V3_S04_DOCPEEK_CLICK_BEGIN */
// ===== v3.0 外壳批次（REQ-S04 / 反馈 #4）：rail「文档」标签**点击**也弹出同款浮层 =====
//   ★ 已有能力核查结论（先核后造）：
//     浮层本体 `#doc-peek`（index.html:141）+ 内容渲染 `renderDocPeek()` + 定位/显隐 `openDocPeek/closeDocPeek`
//     已经**全部就位**，且 renderDocPeek 与 #list 共用同一显示集（items + matchesFilters）与同一条 openFile 打开路径。
//     缺的只有一个触发通道：现在只有 mouseenter → openDocPeek，**没有 click 路径**。
//     → 所以本需求 = 「给既有浮层补一条点击触发」，**不是**新造第二套浮层（PRD 明令禁止另造）。
//   ★ 为什么不复用 openDocPeek 而另写 openDocPeekByClick：
//     openDocPeek 里有一条 `if (sidebarLevelOf() === 0) return;` —— 那是**悬停**语义专属的守卫
//     （态③ 面板里已经显示同一份列表，悬停再弹一个纯属重复）。但**点击**是用户显式动作：
//       面板已开时点标签 = 用户要求「把这个列表以浮层形式给我看 / 收起」，不该被静默吞掉。
//     故点击路径用独立入口，定位（右缘+6 / 顶缘）与渲染（renderDocPeek）**复用同一实现**，只跳过态③守卫。
//   ★ 显隐真源纪律：`#doc-peek` 的显隐**只由** openDocPeekByClick / closeDocPeek 改。
//     刻意不碰 closeFloat —— 注释里明确记录它既有「重入 + gen 校验 → 元素永久卡可见」缺陷，
//     #doc-peek / #rail-lib-peek 两族都靠「直接切 .hidden class」绕开它，本通道沿用同一条绕行路线。
//   ★ 收起回路三通道（覆盖用户所有「想关掉」的直觉）：
//     ① 再点一次标签 → 收起（toggle，与 #rail-lib 的 toggleLibPeek 同款交互模型）
//     ② 鼠标移出浮层 → 既有 docPeekEl mouseleave 已收（本段零改动，天然生效）
//     ③ 点浮层里的某个文档 → openFile() 打开该文档，随后浮层不再有意义 → 见 dot click 后的收口
//   ★ 与悬停共存：点击打开后鼠标往往还在标签上，随后 mouseleave(标签) 会 closeDocPeek ——
//     这是**想要的**（鼠标离开标签区就该收），不额外加"点击锁定"状态机：
//     加锁定就要再管「什么时候解锁」，是给自己造第二套显隐真源。
//   ★ 为什么不需要新增 Esc 分支：主 keydown 的 Esc 收口里没有 #doc-peek，但也不需要有 ——
//     浮层从不抢焦点（打开时不 focus，条目是 <button> 但用户点完要么跳走要么移开鼠标），
//     而 Esc 语义约定是「关掉有焦点的浮层」，本浮层不进入该集合。加一条反而会与
//     「Esc 先关 findBar → 再关 more → …」的既有优先级表打架（新条目插哪一档都得重新拍板）。
let docPeekClickOpened = false; // 仅用于「这次是不是点击打开的」→ 决定再点一次该不该收；不参与显隐判定
function openDocPeekByClick(tabBtn) {
  if (!docPeekEl || zenActive()) return;
  renderDocPeek(); // 复用同一渲染（显示集/.on/首字/组末标记/右键菜单全部一致）
  if (!docPeekEl.children.length) return; // 无文档 → 不弹空框（与悬停路径同口径）
  const r = tabBtn.getBoundingClientRect();
  docPeekEl.style.left = Math.round(r.right + 6) + 'px';
  docPeekEl.style.top = Math.round(r.top) + 'px';
  docPeekEl.classList.remove('hidden');
  docPeekClickOpened = true;
}
function toggleDocPeekByClick(tabBtn) {
  if (!docPeekEl) return;
  // 以 .hidden 为唯一判据（不引入第二状态位）；docPeekClickOpened 只用来判「这次该不该收」
  if (docPeekClickOpened && !docPeekEl.classList.contains('hidden')) { closeDocPeek(); return; }
  openDocPeekByClick(tabBtn);
}
/* V3_S04_DOCPEEK_CLICK_END */

// ===== v2.18 M2：rail 顶部「库切换」入口 + 库列表浮层（#rail-lib / #rail-lib-peek）=====
//   行为等价于 #lib-select 的切库效果（走 switchLibrary 单一真源，不新写切库逻辑）；
//   形态：显示当前库首字/图标 → 点击弹出库列表（浮层复用 #doc-peek 同族：position:fixed + z-index:30，
//   刻意避开 closeFloat 的既有重入缺陷；不新增浮层族）。
function toggleLibPeek(anchor) {
  if (!libPeekEl) return;
  if (!libPeekEl.classList.contains('hidden')) { closeLibPeek(); return; } // 再点 → 收起
  openLibPeek(anchor);
}
function openLibPeek(anchor) {
  if (!libPeekEl || zenActive()) return;
  renderLibPeek();
  if (!libPeekEl.children.length) return; // 无库 → 不弹空框
  const r = anchor.getBoundingClientRect();
  libPeekEl.style.left = Math.round(r.right + 6) + 'px';
  libPeekEl.style.top = Math.round(r.top) + 'px';
  libPeekEl.classList.remove('hidden');
}
function closeLibPeek() { if (libPeekEl) libPeekEl.classList.add('hidden'); }
if (libPeekEl) libPeekEl.addEventListener('mouseleave', closeLibPeek); // 子树判定：移出浮层即收
function renderLibPeek() {
  if (!libPeekEl) return;
  libPeekEl.innerHTML = '';
  for (const lib of libraries) {
    const b = document.createElement('button'); // 语义 <button>（非 div@click，红线 02 §5.6）
    b.type = 'button';
    b.className = 'lib-peek-item' + (lib.id === activeLibId ? ' on' : '');
    b.textContent = lib.exists ? lib.name : lib.name + '（路径不存在）';
    b.title = lib.name;
    b.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      closeLibPeek();
      if (lib.id === activeLibId) return; // 已是当前库 → 无操作（防误触 guardDirty 弹窗）
      // ★ 已知且正当的不对称（M2 遗留项，勿当缺陷误改；提案微批裁定）：
      //   switchLibrary 返回 boolean（guardDirty 取消切库时为 false）。姊妹路径 #lib-select change
      //   （renderer.js L2573）据返回值校验并回弹下拉：`if (!done) libSelect.value = activeLibId;`；
      //   本 rail 路径**不校验返回值**，而靠下一行 renderActivityRail() 从 activeLibId 重算首字 ——
      //   取消切库时 activeLibId 未变 → rail 自动重绘回正确库首字，**自纠正**，故此处无需回弹。
      //   （真正「同形」需另包 try/catch 并弹 toast，属新增用户可见反馈 = 功能范围，不在 M2 结构批次内。）
      await switchLibrary(lib.id); // 单一真源：走既有切库入口函数
      renderActivityRail(); // 切库后刷新 rail 库入口首字（与顶栏 #lib-select 状态一致）
    });
    libPeekEl.appendChild(b);
  }
}

// ==================================================================
// v2.18 M9（V18-10 悬浮球回归 · 路线 B）：应用内悬浮球（#bubble）
//   ★★ 单一真源：环内动作**不是第二套动作表** —— BUBBLE_CAPS 只列现役 CMD_ITEMS 的 id，
//      label / run / hint 一律运行期从 CMD_ITEMS 解析（与 Ctrl+K 命令面板同源，零复制）。
//   ★★ 关闭逻辑自持、**刻意不走 closeFloat**：showBubbleRing / hideBubbleRing 是唯一显隐真源，
//      **同步**改 classList，无 __closing / __closeGen / is-closing 状态机 ——
//      规避 closeFloat 已知「重入 + gen 校验 → 元素永久卡可见」缺陷（同 #doc-peek / #rail-lib-peek 口径）。
//   ★ 位置真源 settings.bubblePos（null = 默认右下角 22/26）；拖拽**结束才** persist 一次。
//   ★ 本体显隐 = applyBubble()（settings.bubbleOn，默认 true）；zen 由 styles.css 的 body[data-zen='on'] 兜。
//   ★ 命名全程 `bubble*`，不复用 `fab` 词干（旧族退役的多处反向钉继续成立）。
// ==================================================================
/* v2.18 M9_BUBBLE_BEGIN */
const bubbleEl = el('bubble');
const bubbleBallEl = el('bubble-ball');
const bubbleRingEl = el('bubble-ring');

/* v2.18 M9_BUBBLE_CAPS_BEGIN */
// 悬浮球动作环的**内容清单**：只列 CMD_ITEMS 的 id（★ 不写 label / 不写 run —— 单一真源）。
//   needEdit 项（如 save）随 isWritable() 出现：**编辑档与 Markdown 档都在，仅预览档隐藏**
//   —— ★ markdown 剥离的是**编辑增强**（围栏/slash/所见即所得），不是**写入能力**（保存 / 插入源码仍可用）。
//   故与命令面板同口径用 isWritable() 而非 isRichEdit()（v2.19 B7 裁定 ③/⑥）。
//   v3.1 批次二 REQ #9：'search' → 'bubble-ask'（就地查询）。
//     ★ 用户明确点名：「悬浮球的查询，点击后居然还是去原来的地方去查询」。
//       环内这个位置换成就地抽屉；命令面板里的「搜索文档」仍是 gotoSearchTab（那里跳侧栏是对的）。
const BUBBLE_CAPS = ['bubble-ask', 'save', 'diary-today', 'random', 'theme', 'top'];
/* v2.18 M9_BUBBLE_CAPS_END */

/* v2.19.1：环内**图标名**映射（纯展示层）。
   ★ 只做 id → 图标名，**不承载任何动作数据**：label / title / aria-label / run 仍全部取自
     CMD_ITEMS（单一真源契约不动）—— 故此处**禁止**出现 label / run / hint 字段，
     也禁止往 CMD_ITEMS 里加 icon 字段（那会把展示细节污染进行为表，命令面板会跟着变）。
   ★ 缺项兜底 'dot'：映射漏项时 ring 仍可点、可读（aria-label 在），只是图形降级为小圆环。 */
const BUBBLE_ICONS = { 'bubble-ask': 'search', save: 'save', 'diary-today': 'sun', random: 'shuffle', theme: 'palette', top: 'arrow-up' };

// id → CMD_ITEMS 项解析（★ 全部字段取自 CMD_ITEMS，本文件不复制 label / run）
function bubbleItems() {
  const out = [];
  for (const id of BUBBLE_CAPS) {
    const it = CMD_ITEMS.find((x) => x.id === id);
    if (!it) continue;                  // id 打错 → 静默跳过（门禁逐 id 钉住，不允许出现）
    if (it.needEdit && !isWritable()) continue;
    out.push(it);
  }
  return out;
}
function bubbleRingOn() { return !!(bubbleEl && bubbleEl.classList.contains('ring-on')); }

// ★ 指针坐标真源（声明**必须**在下方 hideBubbleRing / scheduleBubbleHide / onBubbleMove 之前 —— 三者都读它）：
//   bubblePtr     = 最后一次 pointermove 的视口坐标
//   bubbleHidePtr = 上一次**显式收起**时的指针坐标（用来识别「指针根本没动」的伪 mouseenter）
let bubblePtr = null;
let bubbleHidePtr = null;

// v2.19 B-批1 B2：读「最小不重叠角距」（度）——真源是 styles.css 的 .bubble-ring `--bubble-step-min`
//   （与 --r 同处，维持「几何常量只在 CSS」的既有契约）。读不到时兜底 29.92°（=2·asin((38·1.25/2)/92)）。
function readBubbleStepMin() {
  try {
    if (bubbleRingEl && typeof getComputedStyle === 'function') {
      const v = getComputedStyle(bubbleRingEl).getPropertyValue('--bubble-step-min');
      const n = parseFloat(v);
      if (isFinite(n) && n > 0) return n;
    }
  } catch (_) { /* 读失败走兜底 */ }
  return 29.92;
}
// v2.19 环几何修正：半径与条目半宽的真源**同样在 CSS**（扇心夹取要读入；JS 不写死，同 readBubbleStepMin 口径）。
//   半径 = .bubble-item 的 --r；条目半宽 = .bubble-ring 的 --bubble-item-half。
function readBubbleRadiusPx() {
  try {
    const it = bubbleRingEl && bubbleRingEl.querySelector('.bubble-item');
    const v = it && typeof getComputedStyle === 'function'
      ? parseFloat(getComputedStyle(it).getPropertyValue('--r')) : NaN;
    if (isFinite(v) && v > 0) return v;
  } catch (_) { /* 读失败走兜底 */ }
  return 92;
}
function readBubbleItemHalfPx() {
  try {
    if (bubbleRingEl && typeof getComputedStyle === 'function') {
      const v = parseFloat(getComputedStyle(bubbleRingEl).getPropertyValue('--bubble-item-half'));
      if (isFinite(v) && v > 0) return v;
    }
  } catch (_) { /* 读失败走兜底 */ }
  return 19;
}
// ★ 扇心角视口夹取（v2.19 环几何修正 · B2 单元2「扇向自适应」的自然延伸）：
//   目标：整扇（每条目 38×38 盒）都留在视口内、每边留 FAN_SAFE px 安全边；**半径 / step / span 一律不动**，
//   只把「球心 → 视口中心」这个理想扇心夹进可行区间。
//   推导（度；CSS 坐标系 0°=+x、顺时针）：条目角 θ 的中心 = C + R·(cosθ, sinθ)，盒半宽 half ⇒
//     需 cosθ ∈ [(m−cx)/R, (vw−m−cx)/R]、sinθ ∈ [(m−cy)/R, (vh−m−cy)/R]，其中 m = half + FAN_SAFE。
//   每条不等式在圆上是一段「违规弧」（圆心固定在 0°/90°/180°/270°）：
//     cosθ > Xhi → 0° 附近 ±acos(Xhi)            cosθ < Xlo → 180° 附近 ±(180° − acos(Xlo))
//     sinθ > Yhi → 90° 附近 ±(90° − asin(Yhi))   sinθ < Ylo → 270° 附近 ±(90° + asin(Ylo))
//   可行角集 = 圆上这些违规弧的补集（若干「空隙」）。扇宽 W = step·(n−1) 必须整段落进某个空隙：
//   空隙 [g0,g1] 宽 ≥ W 时扇心可取 [g0+W/2, g1−W/2]；在所有可行段里取**离理想扇心最近**的一点。
//   ★ 无解（所有空隙都比 W 窄：窗口极小，或球离两边都近，或 N 增大使 W > 180°）⇒ **原样返回 rawAxis**
//     —— 行为与旧版完全一致（不崩、不缩半径、不改 step）。该兜底是**被断言覆盖的明确分支**：
//     返回值 status='infeasible'，由 dataset.fanFit 暴露给探针，而不是「没走夹取所以没夹」。
//   ★ 注意：N 增长到 span > 180° 时会静默退回原扇心，届时须重新设计扇宽策略（探针已钉）。
const FAN_SAFE = 4; // 距视口边的安全余量（px）。纯策略余量，不是几何真源。
function clampBubbleFanAxis(rawAxis, step, n, R, half) {
  const vw = (typeof window !== 'undefined' && window.innerWidth) || 0;
  const vh = (typeof window !== 'undefined' && window.innerHeight) || 0;
  const W = step * (n - 1); // 扇宽（度）
  const miss = { axis: rawAxis, status: 'infeasible' };
  if (!(vw > 0) || !(vh > 0) || !(R > 0) || !(half >= 0) || n < 2 || !(W > 0)) {
    return { axis: rawAxis, status: 'ok' }; // 单条 / 退化输入：无需夹取
  }
  let bcx = 0, bcy = 0;
  try {
    const r = bubbleEl.getBoundingClientRect();
    if (!(r.width > 0)) return miss;
    bcx = r.left + r.width / 2; bcy = r.top + r.height / 2;
  } catch (_) { return miss; }
  const m = half + FAN_SAFE;
  const Xlo = (m - bcx) / R, Xhi = (vw - m - bcx) / R;
  const Ylo = (m - bcy) / R, Yhi = (vh - m - bcy) / R;
  const DEG = 180 / Math.PI;
  const arcs = []; // 违规弧，[a,b]（度，已展开成不跨 0 的段）
  const add = (c, hw) => {
    if (!(hw > 0)) return;
    if (hw >= 180) { arcs.push({ a: 0, b: 360 }); return; } // 整圆违规 → 必然无解
    let a = c - hw, b = c + hw;
    a = ((a % 360) + 360) % 360; b = ((b % 360) + 360) % 360;
    if (a < b) arcs.push({ a: a, b: b });
    else { arcs.push({ a: a, b: 360 }); arcs.push({ a: 0, b: b }); } // 跨 0° → 拆两段
  };
  if (Xhi < 1) add(0, Xhi <= -1 ? 180 : Math.acos(Xhi) * DEG);
  if (Xlo > -1) add(180, Xlo >= 1 ? 180 : 180 - Math.acos(Xlo) * DEG);
  if (Yhi < 1) add(90, Yhi <= -1 ? 180 : 90 - Math.asin(Yhi) * DEG);
  if (Ylo > -1) add(270, Ylo >= 1 ? 180 : 90 + Math.asin(Ylo) * DEG);
  arcs.sort((p, q) => p.a - q.a);
  const merged = [];
  for (const s of arcs) {
    const last = merged[merged.length - 1];
    if (last && s.a <= last.b + 1e-9) { if (s.b > last.b) last.b = s.b; }
    else merged.push({ a: s.a, b: s.b });
  }
  const gaps = [];
  if (merged.length === 0) gaps.push({ a: 0, b: 360 });
  else {
    for (let i = 0; i < merged.length; i++) {
      const g0 = merged[i].b;
      const g1 = (i === merged.length - 1) ? merged[0].a + 360 : merged[i + 1].a;
      if (g1 - g0 > 1e-9) gaps.push({ a: g0, b: g1 });
    }
  }
  let best = null, bestD = Infinity;
  for (const g of gaps) {
    if (g.b - g.a < W - 1e-9) continue;
    const lo = g.a + W / 2, hi = g.b - W / 2;
    let x = rawAxis;
    while (x < g.a) x += 360;
    while (x > g.b) x -= 360;
    const c = Math.min(hi, Math.max(lo, x));
    let d = Math.abs(c - rawAxis) % 360; if (d > 180) d = 360 - d;
    if (d < bestD) { bestD = d; best = c; }
  }
  if (best === null) return miss; // ★ 无解兜底：原样返回（见上）
  const axis = ((best % 360) + 360) % 360;
  return { axis: axis, status: bestD > 1e-6 ? 'clamped' : 'ok' };
}
// v2.19 B-批1 B2 单元2：轴心角 = 球心 → 视口中心的方向（度；CSS transform 坐标系，0°=+x、顺时针增）。
//   球在右下角 → dx<0、dy<0 → atan2 ≈ 225°（朝左上，与旧固定轴一致）；球在左上 → ≈45°（朝右下）。
//   ★ 退化保护：球心恰在视口中心时 atan2(0,0)=0，此时回退到 225°（保持旧「朝左上」语义，不抖）。
function bubbleAxisAngle() {
  const FALLBACK = 225;
  try {
    if (!bubbleEl || typeof bubbleEl.getBoundingClientRect !== 'function') return FALLBACK;
    const r = bubbleEl.getBoundingClientRect();
    if (!(r.width > 0)) return FALLBACK;
    const bcx = r.left + r.width / 2, bcy = r.top + r.height / 2;
    const vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    if (!(vw > 0) || !(vh > 0)) return FALLBACK;
    const dx = vw / 2 - bcx, dy = vh / 2 - bcy;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return FALLBACK; // 球在正中 → 不判向
    return Math.atan2(dy, dx) * 180 / Math.PI;
  } catch (_) { return FALLBACK; }
}
function renderBubbleRing() {
  if (!bubbleRingEl) return;
  bubbleRingEl.innerHTML = '';
  const list = bubbleItems();
  /* V219_B1_B2_GEO_BEGIN */
  // v2.19 B-批1 B2：扇形几何（单元1 = 最小修复）。
  //   旧式 `step = 90/(N-1)`（固定 90° 扫角）在 6 项时角距仅 18° → 半径 92 上相邻中心弦距
  //   仅 ≈28.8px（收紧前 132 时 ≈41.3px），与条目直径 38px 相比净隙更小乃至重叠（叠 box-shadow 视觉即「贴死/压住」）。
  //   新式 = 取「180° 均分角」与「最小不重叠角距」中的**较大者**（step = max(minStep, 180/(N-1))）：
  //     · 180° 均分：N≤9（含现役 5/6 项）时 180/(N-1) ≥ minStep → 取均分角，扇张角恰 180°、密度舒适。
  //     · minStep：由条目直径 D、留 1.25 余量、半径 R 反解 —— 2·asin((D·1.25/2)/R)，R=92 时 ≈29.92°；
  //       当 N≥10（理论，BUBBLE_CAPS 现为 6）均分角 < minStep 时取 minStep 兜底 → 张角 >180° 仍不重叠。
  //   ★ 为何取 max 而非常数 minStep：直接固定 minStep 会让 N=5 张角仅 82.9°、远端离球心过近；
  //     取 max = N≤9 视觉匀称（张角 180°），N 大时自动收紧防重叠。
  //   ★ 单源纪律：半径/尺寸真源仍在 styles.css（--r + 条目宽高）。JS **不写死 132/38**——
  //     最小角距改由 CSS 变量 `--bubble-step-min`（写在 .bubble-ring，与 --r 同处）读入，
  //     保证「几何常量只在 CSS」这条既有注释契约继续成立（JS 只写 --a）。
  //   扇向（单元2 = 方位自适应）：轴心角不再恒定 225°，而是「球心指向视口中心」的方向 ——
  //     球在右下 → 轴 ≈225°（朝左上）＝旧行为；球在左上 → 轴 ≈45°（朝右下）；球在上 → 轴朝下；等。
  //     起点 = 轴心 − span/2（span=step·(N-1)），使扇形以轴心对称铺开、始终朝屏幕内侧。
  const minStep = readBubbleStepMin(); // 从 CSS 变量 --bubble-step-min 读（缺省兜底 29.92°）
  const span = 180;                    // 均分预算角（度）
  const step = list.length > 1 ? Math.max(minStep, span / (list.length - 1)) : 0;
  const rawAxis = bubbleAxisAngle();   // 理想扇心：球心 → 视口中心（度，CSS 坐标系 0°=+x、顺时针）
  // ★ v2.19 环几何修正：整扇必须留在视口内 → 把扇心夹进可行区间（step / span / 半径一律不动；
  //   推导与「无解兜底」见 clampBubbleFanAxis 上方注释）。夹取状态落 dataset 供探针锚定。
  const fit = clampBubbleFanAxis(rawAxis, step, list.length, readBubbleRadiusPx(), readBubbleItemHalfPx());
  const fanA = fit.axis;
  const startA = fanA - (step * (list.length - 1)) / 2; // 半圆以（夹取后的）扇心居中
  bubbleRingEl.dataset.fanAxis = String(fanA);
  bubbleRingEl.dataset.fanFit = fit.status;
  /* V219_B1_B2_GEO_END */
  list.forEach((it, i) => {
    const b = document.createElement('button'); // 语义 <button>（有语义标签就不用 div 承接点击）
    b.type = 'button';
    b.className = 'bubble-item';
    b.dataset.cmd = it.id;
    // ★ v2.19.1：条目正文由「中文 label」改为**内联 SVG 图标**（用户反馈：38×38 小圆里塞
    //   「打开今天日记」这类 label，文字严重溢出按钮）。图形只负责辨认，语义仍由 title /
    //   aria-label 承担（两者依旧取 CMD_ITEMS 的 label，单一真源不动）。
    //   ★ iconSvg 未加载（老包 / 门禁 vm stub 里没有 icons.js）必须**静默降级**为空心按钮，
    //     不许抛 ReferenceError —— 抛了整条 renderBubbleRing 会中断，环直接不出来。
    b.innerHTML = (typeof iconSvg === 'function') ? iconSvg(BUBBLE_ICONS[it.id] || 'dot') : '';
    b.title = it.label + (it.hint ? '（' + it.hint + '）' : '');
    b.setAttribute('aria-label', it.label);
    b.style.setProperty('--a', (startA + i * step) + 'deg');
    b.style.setProperty('--i', String(i));
    b.addEventListener('click', (e) => {
      if (e && e.stopPropagation) e.stopPropagation(); // ★ 环内点击不冒泡到「环外点击收环」的 document 监听
      // ★★ 顺序是**硬契约**：**先执行动作，再收环**。
      //   反了会静默失效 —— hideBubbleRing 里 renderBubbleRing 会把条目整批重建（或 detach），
      //   动作里的 `el('btn-theme').click()` 产出的 click 事件就**不被派发**（target 不在文档树里）
      //   → 点了没反应（真机探针 D4 实测：trace 里只剩 hideBubbleRing，动作那一段整段消失）。
      //   ★ 收环放最后还有一个好处：动作自己开弹窗/切面板时，环已经可以让位。
      //   顺带记下「这条监听器属于哪个元素」，供收环前的自检锚点使用。
      if (bubbleEl && b.isConnected === false) { hideBubbleRing(); return; } // 已被重建 → 本次点击作废
      try { it.run(); } catch (err) { reportDiag('bubble', err && err.message); }
      hideBubbleRing();                // ★ 收环放最后（见上）
    });
    bubbleRingEl.appendChild(b);
  });
}
// ★★ 显隐唯一真源（两个函数；同步落终态，不进 closeFloat 状态机）
function showBubbleRing() {
  if (!bubbleEl || zenActive()) return;
  if (!bubbleItems().length) return;  // 无可执行动作 → 不展开空环
  // ★★ **已展开就不重建**。反例（真机探针实测）：mouseenter 会随指针在球/环上的移动反复触发，
  //   若每次都 renderBubbleRing()（innerHTML = '' 全量重建），就会在用户正要点击时把条目**换掉**
  //   → 点击落在旧节点、监听器挂在新节点 → 「点了没反应」（D4 红）。
  //   重建只在「未展开 → 展开」这一次发生（动作清单随 mode 变化由 hide 后再 show 覆盖）。
  if (!bubbleEl.classList.contains('ring-on')) {
    renderBubbleRing();
    bubbleEl.classList.add('ring-on');
  }
  if (bubbleBallEl) bubbleBallEl.setAttribute('aria-expanded', 'true');
}
function hideBubbleRing() {
  if (!bubbleEl) return;
  if (bubbleHideTimer) { clearTimeout(bubbleHideTimer); bubbleHideTimer = 0; }
  bubbleEl.classList.remove('ring-on'); // ★ 「状态清除第一步」：先落终态，再做收尾
  if (bubbleBallEl) bubbleBallEl.setAttribute('aria-expanded', 'false');
  bubbleHidePtr = bubblePtr ? { x: bubblePtr.x, y: bubblePtr.y } : null; // ★ 伪 enter 判别的基准
}
function toggleBubbleRing() { if (bubbleRingOn()) hideBubbleRing(); else showBubbleRing(); }

/* ==================================================================
 * v3.1 批次二 REQ #9：悬浮球「就地查询」抽屉
 *   ★ 需求原文：「悬浮球的查询，点击后居然还是去原来的地方去查询，这样体验不好」。
 *   旧行为（缺陷）：CMD_ITEMS 的 'search' → gotoSearchTab() → 展开左侧栏 + 切到搜索页 + 聚焦输入框。
 *     用户的**点击处**（右下的球）什么也没发生，视线被迫横跨整个窗口 → 「展现很弱」。
 *   新行为（本段）：
 *     ① 就地响应：点「查询」→ 球旁边**就地**展开一个输入框（球体自身进 pending 态，环收起）；
 *     ② 结果回填：查询结果就出现在这个抽屉里，点结果直接打开文档；**不跳侧栏**；
 *     ③ 想深看的人有出口：抽屉底部一个二级链接「在侧栏搜索全部文档」→ 仍然走原 gotoSearchTab。
 *   ★ 口径：doc-scope 与侧栏名搜索同源（flatFiles 标题 / 路径，纯内存、零 IO、即时）；
 *     关键词为空或光标在文档内时，额外给一条「在本篇正文中查找」的就地命中（复用 CM 的搜索能力）。
 *   ★ 不做远程 / 不做全文索引调用 —— 全库正文搜索（费时的那条）留给侧栏二级入口，
 *     避免一个右下角小组件把主进程全文索引拉起来（那是「结果等三秒」的新毛病）。
 * ================================================================== */
const bubbleAskEl = el('bubble-ask');
const bubbleAskInput = el('bubble-ask-input');
const bubbleAskOut = el('bubble-ask-out');
const bubbleAskGo = el('bubble-ask-go');
const bubbleAskClose = el('bubble-ask-close');
const bubbleAskElsewhere = el('bubble-ask-elsewhere');

function bubbleAskOn() { return !!(bubbleAskEl && !bubbleAskEl.classList.contains('hidden')); }
function bubbleAskOutClear() { if (bubbleAskOut) bubbleAskOut.innerHTML = ''; }
function bubbleAskNote(text, cls) {
  if (!bubbleAskOut) return null;
  const d = document.createElement('div');
  d.className = 'ba-note' + (cls ? ' ' + cls : '');
  d.textContent = text;
  bubbleAskOut.appendChild(d);
  bubbleAskOut.scrollTop = bubbleAskOut.scrollHeight;
  return d;
}
// 抽屉贴在球的哪一侧：球心在视口左半 / 上半 → 翻到右下方（否则盖出视口）
function positionBubbleAsk() {
  if (!bubbleAskEl || !bubbleEl) return;
  let flip = false;
  try {
    const r = bubbleEl.getBoundingClientRect();
    const vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    // 球心靠左 且 抽屉宽 268 + 球径 52 > 左侧剩余空间 → 翻右；球靠上同理翻下
    flip = (r.left + r.width / 2 < 300) || (r.top + r.height / 2 < 240);
    // 兜底：即便翻过去也放不下（窗口极窄）→ 直接居中夹在视口内（不让它出界）
    if (vw > 0 && vw < 360) flip = false;
  } catch (_) { flip = false; }
  bubbleAskEl.classList.toggle('flip', flip);
}
function bubbleAskOpen(seed) {
  if (!bubbleAskEl) return;
  hideBubbleRing();                 // 环收起，抽屉顶替它的位置
  bubbleAskEl.classList.remove('hidden');
  positionBubbleAsk();
  if (bubbleAskInput) {
    bubbleAskInput.value = String(seed || '');
    bubbleAskInput.focus();
    bubbleAskInput.select();
  }
  if (!String(seed || '').trim()) {
    bubbleAskOutClear();
    bubbleAskNote('输入关键词，就在这儿查（不出这个抽屉）');
  } else {
    bubbleAskRun();
  }
  if (bubbleBallEl) bubbleBallEl.setAttribute('aria-expanded', 'true');
}
function bubbleAskCloseFn() {
  if (!bubbleAskEl) return;
  bubbleAskEl.classList.add('hidden');
  bubbleAskEl.classList.remove('flip');
  if (bubbleAskInput) bubbleAskInput.value = '';
  bubbleAskOutClear();
  if (bubbleAskGo) setTick(bubbleAskGo, null);
  if (bubbleAskElsewhere) bubbleAskElsewhere.classList.add('hidden');
  if (bubbleBallEl) bubbleBallEl.setAttribute('aria-expanded', 'false');
}
// 渲染一条就地命中（点击 → 打开文档；抽屉自己关掉，因为用户已经到目的地了）
function bubbleAskHit(title, sub, onOpen) {
  const d = document.createElement('div');
  d.className = 'ba-hit';
  d.setAttribute('role', 'button');
  d.setAttribute('tabindex', '0');
  const t = document.createElement('div');
  t.className = 't';
  t.textContent = title;
  d.appendChild(t);
  if (sub) {
    const s = document.createElement('div');
    s.className = 's';
    s.textContent = sub;
    d.appendChild(s);
  }
  const go = () => { try { onOpen(); } catch (err) { reportDiag('bubble-ask', err && err.message); } bubbleAskCloseFn(); };
  d.addEventListener('click', go);
  d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  bubbleAskOut.appendChild(d);
  return d;
}
// 主查询：纯内存匹配 flatFiles（标题 / 路径），与侧栏名搜索同一真源、同一口径
function bubbleAskRun() {
  const kw = String((bubbleAskInput && bubbleAskInput.value) || '').trim();
  bubbleAskOutClear();
  if (bubbleAskElsewhere) bubbleAskElsewhere.classList.add('hidden');
  if (!kw) { bubbleAskNote('输入关键词，就在这儿查（不出这个抽屉）'); return; }
  // ① 文档名 / 路径命中（与侧栏 renderSearchPane 同口径：title / rel 小写包含）
  const k = kw.toLowerCase();
  const hits = flatFiles.filter((f) => String(f.title || '').toLowerCase().indexOf(k) >= 0
    || String(f.rel || '').toLowerCase().indexOf(k) >= 0)
    .map((f) => ({ file: f.rel, title: f.title }));
  // ② 本篇正文命中（只在编辑/预览都可用时给，走 CM 现算、零 IO）
  let bodyHitLine = -1;
  try {
    const body = String((currentRaw || '') + '');
    if (body) {
      const i = body.toLowerCase().indexOf(k);
      if (i >= 0) {
        bodyHitLine = body.slice(0, i).split('\n').length;
      }
    }
  } catch (_) { bodyHitLine = -1; }

  if (bodyHitLine > 0) {
    const ctx = (() => {
      try {
        const lines = String(currentRaw || '').split('\n');
        const s = String(lines[bodyHitLine - 1] || '').trim();
        return s.length > 70 ? s.slice(0, 70) + '…' : s;
      } catch (_) { return ''; }
    })();
    bubbleAskHit('本篇 · 第 ' + bodyHitLine + ' 行', ctx, () => jumpToLine(bodyHitLine));
  }
  if (!hits.length) {
    if (bodyHitLine > 0) return; // 本篇已命中，不必再报「全库没找到」
    bubbleAskNote('没有匹配的文档。要搜正文请用下方「在侧栏搜索全部文档」。');
    if (bubbleAskElsewhere) bubbleAskElsewhere.classList.remove('hidden');
    return;
  }
  const label = document.createElement('div');
  label.className = 'ba-note';
  label.textContent = '文档 ' + hits.length + ' 篇';
  bubbleAskOut.appendChild(label);
  for (const h of hits.slice(0, 20)) {
    bubbleAskHit(h.title || h.file, h.file, () => openFile(h.file));
  }
  if (hits.length > 20) bubbleAskNote('还有 ' + (hits.length - 20) + ' 篇，用下方「在侧栏搜索全部文档」。');
  if (bubbleAskElsewhere) bubbleAskElsewhere.classList.remove('hidden');
  if (bubbleAskOut) bubbleAskOut.scrollTop = 0;
}
// 跳本篇某一行（预览档先切编辑档，否则没有光标可落）
function jumpToLine(line) {
  if (!line || line < 1) return;
  try {
    if (!cm) { toast('当前文档不在可定位状态', true); return; }
    if (!isWritable()) setMode('markdown');
    const pos = { line: line - 1, ch: 0 };
    cm.setCursor(pos);
    cm.scrollIntoView(pos, 80);
    cm.focus();
  } catch (err) { toast('定位失败：' + ((err && err.message) || '未知原因'), true); }
}
// 接线（一次性）：输入回车查询 / 去抖 / 关闭 / Esc / 二级出口
if (bubbleAskEl) {
  let askTimer = null;
  if (bubbleAskInput) {
    bubbleAskInput.addEventListener('input', () => {
      clearTimeout(askTimer);
      askTimer = setTimeout(bubbleAskRun, 180); // 纯内存匹配，去抖短（不做 350ms 的全文口径）
    });
    bubbleAskInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); clearTimeout(askTimer); bubbleAskRun(); }
      else if (e.key === 'Escape') { e.preventDefault(); bubbleAskCloseFn(); }
      e.stopPropagation(); // 不让 Esc / 方向键漏到全局快捷键
    });
  }
  if (bubbleAskGo) {
    bubbleAskGo.addEventListener('click', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      // ① 就地状态：按钮自己先进 pending，再落 done / error（不是只让远处结果区变）
      pendingTick(bubbleAskGo, () => { bubbleAskRun(); }, {
        doneMs: 700,
        errText: '查询失败',
      });
    });
  }
  if (bubbleAskClose) {
    bubbleAskClose.addEventListener('click', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      bubbleAskCloseFn();
    });
  }
  if (bubbleAskElsewhere) {
    bubbleAskElsewhere.addEventListener('click', (e) => {
      if (e && e.stopPropagation) e.stopPropagation();
      // ③ 二级出口：把关键词带过去，用户不用重打一遍
      const kw = String((bubbleAskInput && bubbleAskInput.value) || '').trim();
      bubbleAskCloseFn();
      gotoSearchTab();
      if (kw) {
        const inp = searchPaneEl ? searchPaneEl.querySelector('.search-pane-input') : null;
        if (inp) { inp.value = kw; inp.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      toast('已切到侧栏搜索（可搜全库正文）');
    });
  }
}
// 点抽屉外面的空白 → 收起（与动作环同一口径：document 捕获阶段判 target 归属）
document.addEventListener('click', (e) => {
  if (!bubbleAskOn()) return;
  const t = e && e.target;
  if (bubbleAskEl && t && bubbleAskEl.contains(t)) return;
  if (bubbleEl && t && bubbleEl.contains(t)) return;
  bubbleAskCloseFn();
}, true);
// 窗口尺寸变化 → 重新判方位（球没动，抽屉可能翻了）
window.addEventListener('resize', () => { if (bubbleAskOn()) positionBubbleAsk(); });

/* v2.18 M9_BUBBLE_HIDE_BEGIN */
// 收环判据（宽限窗 + 指针位置复核）。★ 真机探针抓到的两个缺陷都落在这段：
//   ① 空白带：条目由 transform 摆到半径 92 处 → 球与条目之间有一段**空白**。鼠标从球移向条目时
//      会短暂扫过空白，命中链里没有 #bubble → #bubble 的 mouseleave 触发；若一离开就收环，
//      **条目永远点不到**。故 mouseleave 不直接收环，只排一个宽限计时。
//   ② 伪 mouseleave：隐藏窗口 / 合成环境下会派发「指针其实没动」的 mouseleave
//      （实测：鼠标静置球心 1.15s 后收到一次，而 elementFromPoint 始终返回球体）→
//      若按「有 leave 就收」处理，环会**凭空消失**。
//   故宽限窗到点后**复核指针位置**：最后一次已知指针仍在「球 ∪ 环」的实测作用域内 → 视为抖动，不收。
//   ★ 不用 :hover 复核（它与 mouseleave 同步，分辨不出伪影）；一律走几何实测。
//   ★ 这不是 closeFloat 那类状态机：单个 timer + clearTimeout，且 hideBubbleRing 收尾先清 timer。
const BUBBLE_HIDE_GRACE = 350; // ms，宽限窗（> 常见鼠标移速下穿越球与条目之间空白带所需）
let bubbleHideTimer = 0;
function cancelBubbleHide() {
  if (bubbleHideTimer) { clearTimeout(bubbleHideTimer); bubbleHideTimer = 0; }
}
// 指针是否仍在「球体 ∪ 动作环」的实测作用域内。
//   ★ 球心与半径**全部从 DOM 实测**（球心 → 各条目中心距离 + 条目自身半径），
//     不把环半径落成 JS 常量 —— 几何真源仍然只在 styles.css 的 --r。
function bubbleInScope() {
  if (!bubbleEl || !bubblePtr) return false;
  const br = bubbleEl.getBoundingClientRect();
  if (!(br.width > 0)) return false;
  const cx = br.left + br.width / 2, cy = br.top + br.height / 2;
  let limit = br.width / 2 + 8; // 球体自身 + 容差
  if (bubbleRingEl) {
    const its = bubbleRingEl.querySelectorAll('.bubble-item');
    for (let i = 0; i < its.length; i++) {
      const r = its[i].getBoundingClientRect();
      if (!(r.width > 0)) continue;
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) + Math.max(r.width, r.height) / 2;
      if (d > limit) limit = d;
    }
  }
  return Math.hypot(bubblePtr.x - cx, bubblePtr.y - cy) <= limit;
}
function scheduleBubbleHide() {
  cancelBubbleHide();
  bubbleHideTimer = setTimeout(() => {
    bubbleHideTimer = 0;
    if (bubbleInScope()) return; // ★ 到点复核：指针其实还在球/环作用域内 → 是伪 leave，不收
    hideBubbleRing();
  }, BUBBLE_HIDE_GRACE);
}
/* v2.18 M9_BUBBLE_HIDE_END */

/* v2.18 M9_BUBBLE_POS_BEGIN */
// 位置真源 settings.bubblePos = { left, top }（视口坐标，球体左上角）| null（默认右下角，CSS 兜底）
// v2.19.1 #10：正文阅读列可见区（#reader 与视口求交；取不到 → null = 不设限）
function bubbleReaderVisibleRect() {
  const rd = document.getElementById('reader');
  if (!rd || typeof rd.getBoundingClientRect !== 'function') return null;
  const r = rd.getBoundingClientRect();
  if (!r || r.width <= 0 || r.height <= 0) return null;
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  const right = Math.min(window.innerWidth || 0, r.right);
  const bottom = Math.min(window.innerHeight || 0, r.bottom);
  return (right > left && bottom > top) ? { left: left, top: top, right: right, bottom: bottom } : null;
}
// v2.19.1 #10：落点是否压住正文阅读列（球体盒 vs 阅读列可见区求交）——
//   背景见用户反馈「半透明水印压住内容」：bubblePos 是**绝对视口坐标**且只在拖拽时钳制，
//   窗口最大化/换屏后球会停在正文正中（球体待机 opacity .5 + 呼吸光晕 → 被当成水印遮挡）。
function bubbleOverReader(left, top) {
  const rr = bubbleReaderVisibleRect();
  if (!rr) return false;
  const w = bubbleEl.offsetWidth || 40;
  const h = bubbleEl.offsetHeight || 40;
  return (left < rr.right && (left + w) > rr.left && top < rr.bottom && (top + h) > rr.top);
}
function applyBubblePos() {
  if (!bubbleEl) return;
  const p = settings && settings.bubblePos;
  const ok = !!(p && typeof p.left === 'number' && isFinite(p.left) && typeof p.top === 'number' && isFinite(p.top));
  if (!ok) { bubbleEl.style.removeProperty('left'); bubbleEl.style.removeProperty('top'); return; }
  // v2.19.1 #10：① 保存位先钳回视口（旧值可能来自更小的窗口/另一块屏，钳制口径与拖拽一致 4..dim-44）；
  //   ② 钳完仍压正文阅读列 → 让位默认右下角（只清内联 left/top 走 CSS 兜底，**不覆盖 settings.bubblePos**：
  //      窗口变回不压正文的尺寸时球自动回原位；用户显式拖放仍以 onBubbleUp 落盘为准）。
  const left = Math.min(Math.max(4, Math.round(p.left)), Math.max(4, (window.innerWidth || 0) - 44));
  const top = Math.min(Math.max(4, Math.round(p.top)), Math.max(4, (window.innerHeight || 0) - 44));
  if (bubbleOverReader(left, top)) { bubbleEl.style.removeProperty('left'); bubbleEl.style.removeProperty('top'); return; }
  bubbleEl.style.left = left + 'px';
  bubbleEl.style.top = top + 'px';
}
// AI 一等栏展开时它占据右下角 → 球体按**实测栏宽**右移（ResizeObserver 驱动，零侵入既有函数）
function syncBubbleInset() {
  if (!bubbleEl) return;
  let inset = 22;
  try {
    if (aiPaneEl && typeof aiPaneEl.getBoundingClientRect === 'function') {
      const r = aiPaneEl.getBoundingClientRect();
      if (r && r.width > 0) inset = Math.round(r.width) + 22;
    }
  } catch (_) { inset = 22; }
  bubbleEl.style.setProperty('--bubble-inset', inset + 'px');
}
/* v2.18 M9_BUBBLE_POS_END */

/* v2.18 M9_BUBBLE_DRAG_BEGIN */
let bubbleDrag = null;             // 拖拽会话 { dx, dy, moved } | null（空闲 = null）
let bubbleSuppressClick = false;   // 拖完抑制紧随的 click（否则拖完又开环）
function onBubbleDown(e) {
  bubbleSuppressClick = false;     // 每次按下先复位抑制标志（防它被永久遗留）
  if (!bubbleEl || !e || e.button !== 0) return;
  const r = bubbleEl.getBoundingClientRect();
  bubbleDrag = { dx: (e.clientX || 0) - r.left, dy: (e.clientY || 0) - r.top, moved: false };
}
function onBubbleMove(e) {
  if (!e) return;
  // ★ 指针坐标真源：无论拖不拖，都记下最后位置（收环复核 / 伪 enter 判别都读它）
  bubblePtr = { x: e.clientX, y: e.clientY };
  if (!bubbleEl) return;
  if (!bubbleDrag) {
    // ★ 收环由「指针真实移动」驱动 —— pointermove 只在指针真动时到来，天然免疫
    //   「指针静置却收到伪 mouseleave」那类合成侧伪影（实测：静置 1.2s 后收到一次 leave）。
    if (bubbleRingOn()) {
      if (bubbleInScope()) cancelBubbleHide(); else scheduleBubbleHide();
    }
    return;
  }
  const nx = (e.clientX || 0) - bubbleDrag.dx;
  const ny = (e.clientY || 0) - bubbleDrag.dy;
  if (!bubbleDrag.moved) {
    const r = bubbleEl.getBoundingClientRect();
    if (Math.abs(nx - r.left) < 4 && Math.abs(ny - r.top) < 4) return; // ≤4px 抖动仍算点击
    bubbleDrag.moved = true;
    bubbleEl.classList.add('dragging');
    hideBubbleRing();              // 拖拽期收环（环不跟着球飞）
  }
  const maxX = Math.max(4, (window.innerWidth || 0) - 44);
  const maxY = Math.max(4, (window.innerHeight || 0) - 44);
  bubbleEl.style.left = Math.round(Math.min(maxX, Math.max(4, nx))) + 'px';
  bubbleEl.style.top = Math.round(Math.min(maxY, Math.max(4, ny))) + 'px';
  if (e.preventDefault) e.preventDefault();
}
function onBubbleUp() {
  // ★ 「状态清除第一步」：先把会话态清空，再谈落盘（任一步抛异常也不把拖拽态永久卡住）
  const sess = bubbleDrag;
  bubbleDrag = null;
  if (!bubbleEl) return;
  bubbleEl.classList.remove('dragging');
  if (!sess || !sess.moved) return; // 未真正拖动 → 交给 click 走开合
  const r = bubbleEl.getBoundingClientRect();
  const pos = { left: Math.round(r.left), top: Math.round(r.top) };
  settings.bubblePos = pos;
  persist({ bubblePos: pos });      // 拖拽结束才写盘一次（拖动期不逐帧写 settings）
  bubbleSuppressClick = true;
}
/* v2.18 M9_BUBBLE_DRAG_END */

function onBubbleClick(e) {
  if (e && e.stopPropagation) e.stopPropagation();
  if (bubbleSuppressClick) { bubbleSuppressClick = false; return; }
  toggleBubbleRing();
}
// 本体显隐（settings.bubbleOn，默认开）；zen 由 styles.css 的 body[data-zen='on'] 兜底隐藏
function applyBubble() {
  if (!bubbleEl) return;
  const on = !(settings && settings.bubbleOn === false);
  bubbleEl.classList.toggle('hidden', !on);
  if (!on) { hideBubbleRing(); return; }
  applyBubblePos();
  syncBubbleInset();
}
if (bubbleBallEl) {
  bubbleBallEl.addEventListener('click', onBubbleClick);
  // 滑入展开 —— 两道守卫（两者都会让环「在不该出现时出现」）：
  //   ① 拖拽中不展开：拖动时球跟手，指针在球内外的命中链会抖动 → 环被重新弹出来；
  //   ② 伪 enter 不展开：收起瞬间与当前的指针坐标**完全相同** = 指针根本没动
  //      （隐藏窗口 / 合成环境的 hover 抖动会反复派发伪 enter/leave）→ 环会「自己冒出来」。
  bubbleBallEl.addEventListener('mouseenter', () => {
    cancelBubbleHide();
    if (bubbleDrag) return;
    if (bubbleHidePtr && bubblePtr && bubblePtr.x === bubbleHidePtr.x && bubblePtr.y === bubbleHidePtr.y) return;
    showBubbleRing();
  });
  bubbleBallEl.addEventListener('pointerdown', onBubbleDown);
}
if (bubbleEl) {
  // 移出「球 + 环」→ 排宽限计时收环（**不直接收**：球与条目之间有空白带，直接收会让条目点不到）
  bubbleEl.addEventListener('mouseleave', scheduleBubbleHide);
  // 重新进入「球或环」子树 → 取消宽限（从空白扫到条目上时靠这条把环留住）
  bubbleEl.addEventListener('mouseenter', cancelBubbleHide);
  bubbleEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && bubbleRingOn()) {
      e.preventDefault();
      hideBubbleRing();
      if (bubbleBallEl) bubbleBallEl.focus();
    }
  });
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pointermove', onBubbleMove);
  window.addEventListener('pointerup', onBubbleUp);
  window.addEventListener('blur', onBubbleUp);
  // v2.19.1 #10：窗口尺寸/分屏变化 → 保存位重钳 + 压正文检测（球不许因窗口变化漂到正文上，
  //   这是 #10「水印压住内容」的根因路径：bubblePos 绝对坐标 + 无 resize 重钉）
  window.addEventListener('resize', () => { if (bubbleEl && !bubbleEl.classList.contains('hidden')) applyBubblePos(); });
}
document.addEventListener('click', (e) => {
  if (!bubbleRingOn() || !bubbleEl || !e) return;
  if (bubbleEl.contains(e.target)) return;
  hideBubbleRing();
});
// AI 一等栏宽度/显隐变化 → 球体内缩量跟随（观测 #ai-pane，零侵入既有函数）
if (typeof ResizeObserver === 'function' && aiPaneEl) {
  // v2.19.1 #10：AI 栏宽度变化会同步改 #reader 宽度 → 落位重估（压正文检测随实现搬家，不许删）
  try { new ResizeObserver(() => { syncBubbleInset(); applyBubblePos(); }).observe(aiPaneEl); } catch (_) { /* 观测失败不致命 */ }
}
/* v2.18 M9_BUBBLE_END */
// ===== v2.18 M2：rail 容器键盘可达性（#activity-rail 的 role="toolbar"，垂直 → ↑/↓ 模型）=====
//   ★ 方向键口径（清单 §4.3，纠正 M1 的「←/→」写法）：容器 aria-orientation="vertical"，
//     按 ARIA Authoring Practices，**垂直 toolbar 用 ↑/↓**（←/→ 是水平 toolbar 的规矩）。
//   模型：roving tabindex（选中项 tabindex=0 / 其余 -1，见 renderActivityRail）；Home/End 跳首尾；
//     Enter/Space 激活；**焦点移动与 .on 选中态分离**（↑/↓ 只移焦，不改选中）。
//   ★ #rail-lib 不参与本 tab 循环（它是工具入口，不是标签）；它仍是原生 <button>，可经 Tab 键单独抵达。
function onRailKeydown(e) {
  if (!railEl) return;
  const tabs = Array.prototype.slice.call(railEl.querySelectorAll('.rail-tab'));
  if (!tabs.length) return;
  const cur = document.activeElement;
  const i0 = tabs.indexOf(cur);
  const inRail = i0 >= 0; // 焦点是否已在某个标签上
  const iSel = Math.max(0, tabs.findIndex((b) => b.tabIndex === 0)); // 选中项（tabindex=0）下标
  const i = inRail ? i0 : iSel; // 焦点不在 rail → 以选中项为起点
  switch (e.key) {
    // v2.18 M2（P2 落点修正）：焦点不在 rail 时，↓ 与 ↑ **都直接落到选中项**（首键先把焦点带进 rail）。
    //   旧写法 ↓ 落「选中项+1」/ ↑ 落「选中项−1」，首键就多走一格（↑ 还会绕到末项）——两方向都要落选中项。
    case 'ArrowDown': e.preventDefault(); e.stopPropagation(); tabs[inRail ? (i + 1) % tabs.length : i].focus(); return;
    case 'ArrowUp': e.preventDefault(); e.stopPropagation(); tabs[inRail ? (i - 1 + tabs.length) % tabs.length : i].focus(); return;
    case 'Home': e.preventDefault(); e.stopPropagation(); tabs[0].focus(); return;
    case 'End': e.preventDefault(); e.stopPropagation(); tabs[tabs.length - 1].focus(); return;
    case 'Enter':
    case ' ':
      // 仅当焦点在某个标签上时才激活（焦点≠选中：激活才改选中）
      if (!inRail) return;
      e.preventDefault(); e.stopPropagation();
      // v2.18 M2（R1）：置**显式来源标志**，供 renderActivityRail() 收尾消费 → 把焦点还原到新选中标签。
      railKbdRestoreFocus = true;
      onRailTabClick(cur.dataset.tab);
      return;
    default: return;
  }
}
if (railEl) railEl.addEventListener('keydown', onRailKeydown);

function onRailTabClick(id) {
  // 点当前标签且面板可见（态③）→ 收起面板（态①）；否则 → 选中该标签并确保面板可见（态③）。
  // 唯一真源仍是 settings.sidebarLevel（sidebarCollapsed 派生量同步双写）。
  if (settings.sideTab === id && sidebarLevelOf() === 0) {
    persist({ sidebarLevel: 1, sidebarCollapsed: false });
  } else {
    persist({ sideTab: id, sidebarLevel: 0, sidebarCollapsed: false });
  }
  applyCollapse();
}

function toggleSidebar() {
  // v2.16 M3-a：三档循环 0 → 1 → 2 → 0（取代原「开/收」两态）。
  //   三档循环的两个入口 = #tb-sidebar-toggle 与 Ctrl+\（v2.18 M1：#btn-sb-restore » 钮已退役）。
  const next = (sidebarLevelOf() + 1) % 3;
  persist({ sidebarLevel: next, sidebarCollapsed: next === 2 });
  applyCollapse();
}
// v2.18 M1：#btn-sb-restore » 恢复钮已退役（原「图标条态 » 钮」在新模型下失效）——其「恢复完整侧栏」
//   能力改由「3 个持久入口（rail 选中标签 / Ctrl+\ / 顶栏 ☰）+ 1 个热区临时预览（#sidebar-hotzone 悬停
//   peek，只加 body.sidebar-peek、不持久改 sidebarLevel）」承接（逐条可测，见丢能力清单）。
// v2.16 M2-b2：顶栏左区常驻「侧栏 三档切换」钮（设计稿 .tb-ic「☰」）——复用 toggleSidebar()，不复制逻辑。
//   与 rail 选中标签同为回入口（单一真源：settings.sidebarLevel → applyCollapse → body class）。
const tbSidebarToggleEl = el('tb-sidebar-toggle');
if (tbSidebarToggleEl) tbSidebarToggleEl.addEventListener('click', (e) => { e.stopPropagation(); toggleSidebar(); });
function toggleTopbar() {
  persist({ topbarCollapsed: !settings.topbarCollapsed });
  applyCollapse();
}
// peek：悬停热区临时展开，滑入面板后离开面板才收（relatedTarget 在面板内则保留）
function wirePeek(hotEl, panelEl, cls) {
  if (!hotEl || !panelEl) return;
  hotEl.addEventListener('mouseenter', () => { if (zenActive()) return; document.body.classList.add(cls); });
  hotEl.addEventListener('mouseleave', (e) => {
    if (e.relatedTarget && panelEl.contains(e.relatedTarget)) return;
    document.body.classList.remove(cls);
  });
  panelEl.addEventListener('mouseleave', () => document.body.classList.remove(cls));
}
wirePeek(sidebarHotEl, el('sidebar'), 'sidebar-peek');
wirePeek(topbarHotEl, el('topbar'), 'topbar-peek');

// ===== v2.19 B1：功能面板按 settings.sideTab **八路**互斥显隐 =====
// 任一时刻至多一个功能面板可见（提案 §R3 L5）——互斥而非叠加。八路 = 8 个标签：
//   docs                : T1 内容（.sidebar-head 内 #side-tools/#type-ops + #tree/#list/#todo-pane）可见（无 body class）；
//   search              : #search-pane 可见，T1 内容隐藏（body.side-tab-search，见 styles.css v2.18 M2 段）；
//   diary/note/meeting/todo : **属 T1 内容档**（与 docs 同显隐，无 body class），各自**预置 view = key**（内部走 enterTypeView）；
//   recent              : #recent-pane 可见，T1 内容隐藏（body.side-tab-recent，见 T4 段）；
//   ai                  : #ai-res-pane 可见，T1 内容隐藏（body.side-tab-ai，见 M11 段）。
// 唯一真源 = settings.sideTab（applyCollapse / onRailTabClick 收口调用本函数）。
// ★ 只切显隐，不改各面板的 .hidden 记忆（setView 留的 #tree/#list/#todo-pane 态原样保留）→
//   切回 T1「原样恢复、无叠加/无丢失」（M2 验收判据）。
// ★ 三档 body class **都显式 toggle**（toggle(cls,false) 即显式移除）→ 切档零残留
//   （清单 §6 风险 7：只加不清会让多套规则同时命中）。
// ★ v2.18 M3 的 `types` 档（#type-pane）已整族退役 —— 不再有 side-tab-types class。
function applySideTab() {
  const isSearch = settings.sideTab === 'search';
  const isRecent = settings.sideTab === 'recent';
  // v2.18 M11（V18-09 二期 · T6）：第五路 ai（AI 资源面板）。
  const isAi = settings.sideTab === 'ai';
  // v3.0 批 7c（REQ-2307）：工作族三档（project / task / meetings）——
  //   ★ 三档都**不是内容类型**（不走 enterTypeView，不污染 currentType），各显各的面板。
  const isProject = settings.sideTab === 'project';
  const isTask = settings.sideTab === 'task';
  const isMeetings = settings.sideTab === 'meetings';
  document.body.classList.toggle('side-tab-search', isSearch);
  document.body.classList.toggle('side-tab-recent', isRecent);
  document.body.classList.toggle('side-tab-ai', isAi);
  document.body.classList.toggle('side-tab-project', isProject);
  document.body.classList.toggle('side-tab-task', isTask);
  document.body.classList.toggle('side-tab-meetings', isMeetings);
  if (searchPaneEl) searchPaneEl.classList.toggle('hidden', !isSearch);
  if (recentPaneEl) recentPaneEl.classList.toggle('hidden', !isRecent);
  if (aiResPaneEl) aiResPaneEl.classList.toggle('hidden', !isAi);
  if (projectPaneEl) projectPaneEl.classList.toggle('hidden', !isProject);
  if (taskPaneEl) taskPaneEl.classList.toggle('hidden', !isTask);
  if (meetingsPaneEl) meetingsPaneEl.classList.toggle('hidden', !isMeetings);
  // 仅在「进入搜索档」的边沿重渲结果（切库 / 数据变化后重新进入时取新数据；切回 T1 不重跑）
  if (isSearch && !searchPaneShown) renderSearchPane();
  searchPaneShown = isSearch;
  // v2.18 T4：同款边沿守卫 —— 进入 recent 档时重渲（最近/置顶可能已变化；切回 T1 不重跑）
  if (isRecent && !recentPaneShown) renderRecentPane();
  recentPaneShown = isRecent;
  // v2.18 M11（T6）：同款边沿守卫 —— 进入 ai 档时确保资源面板内容已注入（首次进入时仅 skill 页签按需建）。
  if (isAi && aiResPaneEl && !aiResPaneEl.querySelector('#res-panel')) ensureAiResPanel();
  // v3.0 批 7c（REQ-2307）：工作族三档同款边沿守卫（进入才渲一次；切回不重跑）
  if (isProject && !projectPaneShown) renderProjectPane();
  projectPaneShown = isProject;
  if (isTask && !taskPaneShown) renderTaskPane();
  taskPaneShown = isTask;
  if (isMeetings && !meetingsPaneShown) renderMeetingsPane();
  meetingsPaneShown = isMeetings;
  /* V219_B1B_SIDETAB_BEGIN */
  // 八路分发（档位副作用）——面板显隐已在上方按三档 body class 收口，此处只做「切档时该做的事」：
  //   四类内容标签（3–6 路）走 enterTypeView（唯一入口）预置 view = key；其余路无额外副作用。
  //   ★ 幂等：view 已对齐时不重复 setView（防 setView↔applyCollapse 递归）。
  switch (settings.sideTab) {
    case 'docs': // 1 文档：T1 内容，无副作用
      break;
    case 'search': // 2 全库搜索：上方 isSearch 已收口
      break;
    case 'diary': // 3 日记
    case 'note': // 4 摘抄笔记
    case 'meeting': // 5 会议周报
    case 'todo': // 6 待办事项
      if (view !== settings.sideTab) enterTypeView(settings.sideTab);
      break;
    case 'recent': // 7 最近：上方 isRecent 已收口
      break;
    case 'ai': // 8 AI 资源：上方 isAi 已收口
      break;
    // ★ 批 7c（REQ-2307）工作族三档：面板显隐与边沿渲染已在上方收口，
    //   这里**不许**走 enterTypeView（它们不是内容类型，会把 currentType 改成不存在的类型）。
    case 'project': // 9 项目工作台（计划文件 + 报告骨架）
      break;
    case 'task': // 10 任务视图（跨计划文件任务段）
      break;
    case 'meetings': // 11 会议（工作台）：会议记录 + 行动项汇总
      break;
    default:
      break;
  }
  /* V219_B1B_SIDETAB_END */
}

// v2.18 M2：Ctrl+Shift+F / CMD_ITEMS.search 的统一落点——切到「搜索」标签 + 聚焦搜索面板输入框。
//   ★ 命令 id 不改（_check_asar270.js fabCaps 含 'search'），只改行为指向（迁移项，清单 §3.1 新增④）。
//   ★ 不碰 T1 的 #search（_probe_v216_cmdpalette.js:150-152 的焦点锚，DOM 位置/id 均不动）。
function gotoSearchTab() {
  if (settings.sideTab !== 'search' || sidebarLevelOf() !== 0) {
    persist({ sideTab: 'search', sidebarLevel: 0, sidebarCollapsed: false });
    applyCollapse();
  }
  const inp = searchPaneEl ? searchPaneEl.querySelector('.search-pane-input') : null;
  if (inp) { inp.focus(); inp.select(); }
}

// ===== v2.18 T4：T4「最近」面板渲染 + 最近/置顶数据维护 =====
// 数据模型（双端默认，见 main.js defaults）：settings.recentDocs / settings.pinnedDocs =
//   Array<{ libraryId, rel, at }>；最新在前（unshift）；去重键 = libraryId + '\u0000' + rel；
//   recentDocs 截断 20（存储侧全局截断），pinnedDocs 不限。
// ★ 显示过滤：两区都只显示 libraryId === activeLibId 的条目（带 libraryId 是硬要求）。
// ★ 置顶项**仍出现在最近区**（置顶 = 额外快捷入口，非去重/迁移）—— 两区故意重复，非缺陷。
const RECENT_MAX = 20;
// 归一化为数组（旧配置可能缺键 / 非数组；不改写磁盘，仅内存兜底）
function recentList(key) {
  const v = settings[key];
  return Array.isArray(v) ? v : [];
}
// 记录一次「最近打开」——去重 + unshift + 截断 20，同帧落盘。
//   ★ 现状沿用：openFile 对「已是当前文档」提前 return → 该路径不记录（清单 §1.3 明确不改其语义）。
function recordRecentDoc(rel) {
  if (!rel) return;
  const key = activeLibId + '\u0000' + rel;
  const next = recentList('recentDocs').filter((e) => e && (e.libraryId + '\u0000' + e.rel) !== key);
  next.unshift({ libraryId: activeLibId, rel, at: Date.now() });
  if (next.length > RECENT_MAX) next.length = RECENT_MAX;
  persist({ recentDocs: next });
}
// 置顶 / 取消置顶（面板内 .pinbtn 点击调用）。返回置顶后的状态（true=已置顶）。
function togglePin(rel) {
  if (!rel) return false;
  const key = activeLibId + '\u0000' + rel;
  const cur = recentList('pinnedDocs');
  const hit = cur.some((e) => e && (e.libraryId + '\u0000' + e.rel) === key);
  const next = hit ? cur.filter((e) => e && (e.libraryId + '\u0000' + e.rel) !== key)
    : [{ libraryId: activeLibId, rel, at: Date.now() }, ...cur];
  persist({ pinnedDocs: next });
  return !hit;
}
// 单张卡片（复用 .item 族：.t 标题 / .d 组名 · 日期 · 字数；.pinbtn 悬浮层照 .askai 范式）。
//   it = 列表条目（flatFiles 元素，含 file/title/name/date/words 等），pinned = 是否已置顶。
function recentCard(it, pinned) {
  const div = document.createElement('div');
  div.className = 'item' + (it.file === currentRel ? ' active' : '');
  div.setAttribute('role', 'button');
  div.setAttribute('tabindex', '0');
  const t = document.createElement('div');
  t.className = 't';
  t.textContent = it.title || it.name;
  const d = document.createElement('div');
  d.className = 'd';
  const g = listGroupOf(it); // 组名与 #list 分组**同源口径**
  const bits = [g.label];
  if (it.date) bits.push(it.date);
  const w = Number(it.words);
  if (w > 0) bits.push(w + ' 字'); // 零/缺失不伪造（与 addItem / docDotTitle 同口径）
  d.textContent = bits.join(' · ');
  div.appendChild(t);
  div.appendChild(d);
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'pinbtn' + (pinned ? ' on' : '');
  pin.textContent = pinned ? '\uD83D\uDCCC' : '\uD83D\uDCCC';
  pin.title = pinned ? '取消置顶' : '置顶到最近面板顶部';
  pin.setAttribute('aria-label', pin.title);
  pin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
  pin.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation(); // 必须：否则冒泡触发卡片 openFile（清单 §6 风险 4）
    togglePin(it.file);
    renderRecentPane();
    toast(pinned ? '已取消置顶' : '已置顶');
  });
  div.appendChild(pin);
  div.addEventListener('click', () => openFile(it.file));
  return div;
}
// 渲染两分组卡片列：上「置顶」/ 下「最近」。两区均按 activeLibId 过滤。
function renderRecentPane() {
  if (!recentPaneEl) return;
  recentPaneEl.innerHTML = '';
  // ★ 数据源 = 全局 items（excerpts:list，含 file/title/date/words/type/book 全字段，与 #list **同源**）。
  //   **不可**用 flatFiles（tree:list 只有 rel 无 file/type/words —— 首版拿它当源，it.file 全 undefined
  //   → byRel 全落同一 key → 三张卡渲染成同一文档 + 置顶判据恒真，真机探针实测踩到）。
  const byRel = new Map();
  for (const it of items) byRel.set(it.file, it);
  const pick = (arr) => arr.filter((e) => e && e.libraryId === activeLibId && byRel.has(e.rel))
    .map((e) => byRel.get(e.rel));
  const pinnedItems = pick(recentList('pinnedDocs'));
  const recentItems = pick(recentList('recentDocs'));
  // ★ 置顶判据 = 「该 rel 是否在 pinnedDocs 列表内」（按 rel 判，**不可**用对象身份 `p.file === it.file` ——
  //   pick() 返回的 is 同一批 flatFiles 元素，自比恒真 → 全部卡片误判为已置顶，实测踩到）。
  const pinnedRels = new Set(recentList('pinnedDocs')
    .filter((e) => e && e.libraryId === activeLibId).map((e) => e.rel));
  const mkGroup = (label, items, emptyTip) => {
    const g = document.createElement('div');
    g.className = 'recent-group';
    const h = document.createElement('div');
    h.className = 'recent-group-head';
    h.textContent = label;
    g.appendChild(h);
    if (!items.length) {
      const tip = document.createElement('div');
      tip.className = 'empty-tip';
      tip.textContent = emptyTip;
      g.appendChild(tip);
    } else {
      // 置顶项**仍出现在最近区** → 最近区卡片按 pinnedRels 判，已置顶的显示 .on（两区故意重复）
      for (const it of items) g.appendChild(recentCard(it, pinnedRels.has(it.file)));
    }
    recentPaneEl.appendChild(g);
  };
  // 上区「置顶」：为空时**渲染组头 + 引导提示**（清单 §1.4 二选一，本批选「渲染组头 + 提示」——
  //   保证用户知道该区存在与如何置顶）。
  mkGroup('置顶', pinnedItems, '在卡片上悬停点 📌 置顶');
  // 下区「最近」：为空时提示（复用既有 .empty-tip）。
  mkGroup('最近', recentItems, '还没有最近打开的文档');
}

// ===== v2.18 M2：T2 全库搜索面板渲染 =====
let searchPaneTimer = null;
let searchPaneReq = 0; // 正文搜索竞态序号（仅最后一次请求可写结果，防旧响应覆盖新）
function renderSearchPane() {
  if (!searchPaneEl) return;
  const inp = searchPaneEl.querySelector('.search-pane-input');
  const ftEl = searchPaneEl.querySelector('.search-pane-ft');
  const out = searchPaneEl.querySelector('.search-pane-results');
  if (!inp || !out) return;
  const kw = String(inp.value || '').trim();
  out.innerHTML = '';
  if (!kw) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = '输入关键词，在全库文档中搜索';
    out.appendChild(tip);
    return;
  }
  if (ftEl && ftEl.checked) { searchPaneBody(kw, out); return; } // 全库正文搜索（复用 excerpts:search 单源）
  // 文档名 / 路径搜索（轻量、即时；全库范围 = 当前库 flatFiles）
  const k = kw.toLowerCase();
  const hits = flatFiles.filter((f) => String(f.title || '').toLowerCase().indexOf(k) >= 0
    || String(f.rel || '').toLowerCase().indexOf(k) >= 0)
    .map((f) => ({ file: f.rel, title: f.title, snippet: '', mtime: f.mtime || 0 }));
  // v3.0 批 3（软差异 searchSort）：场景默认排序 —— 只对已建键（mtime）动手，其余保持原序（不造假）
  renderSearchHits(out, sortSearchHitsForScene(hits, activeLibId), 'name');
}
async function searchPaneBody(kw, out) {
  const token = ++searchPaneReq;
  let hits = [];
  try { hits = (await window.api.searchFulltext(kw)) || []; } catch (_) { hits = []; }
  if (token !== searchPaneReq) return; // 竞态守卫：已被更新的请求取代 → 丢弃本次
  if (!out || !out.isConnected) return; // 面板已卸载/已切档 → 不写
  renderSearchHits(out, hits, 'body');
}
function renderSearchHits(out, hits, kind) {
  out.innerHTML = '';
  if (!hits.length) {
    const tip = document.createElement('div');
    tip.className = 'empty-tip';
    tip.textContent = kind === 'body' ? '正文中没有匹配内容' : '没有匹配的文档';
    out.appendChild(tip);
    return;
  }
  const label = document.createElement('div');
  label.className = 'type-header';
  label.textContent = (kind === 'body' ? '正文命中 ' : '文档名命中 ') + hits.length + ' 篇';
  out.appendChild(label);
  for (const h of hits) {
    const div = document.createElement('div');
    div.className = 'item' + (h.file === currentRel ? ' active' : '');
    // 语义补 role=button（点击即打开文档）——红线 02 §5.6「有语义标签就不得用 div 承接点击」
    div.setAttribute('role', 'button');
    div.setAttribute('tabindex', '0');
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = h.title || h.file;
    div.appendChild(t);
    if (h.snippet) {
      const s = document.createElement('div');
      s.className = 'snippet';
      s.textContent = '…' + h.snippet + '…';
      div.appendChild(s);
    }
    const d = document.createElement('div');
    d.className = 'd';
    d.textContent = h.file; // 路径（可跳转的定位信息）
    div.appendChild(d);
    div.addEventListener('click', () => openFile(h.file)); // 复用既有打开路径（与 #list 卡片 / 浮层圆标同源）
    out.appendChild(div);
  }
}
// 面板输入 / 搜正文开关接线（唯一真源 = renderSearchPane；正文搜索走 350ms 去抖，同 T1 #search 口径）
if (searchPaneEl) {
  const inp = searchPaneEl.querySelector('.search-pane-input');
  const ftEl = searchPaneEl.querySelector('.search-pane-ft');
  if (inp) {
    inp.addEventListener('input', () => {
      clearTimeout(searchPaneTimer);
      searchPaneTimer = setTimeout(renderSearchPane, (ftEl && ftEl.checked) ? 350 : 0);
    });
  }
  if (ftEl) ftEl.addEventListener('change', () => { searchPaneReq++; renderSearchPane(); });
}

// ---------- v2.5 R1：顶栏次级控件收进「⋯」更多菜单 ----------
const btnMore = el('btn-more');
const moreMenuEl = el('more-menu');
const TOPBAR_SECONDARY = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];
let moreOpen = false;
function applyTopbarCompact() {
  const compact = !!settings.topbarCompact;
  TOPBAR_SECONDARY.forEach((id) => {
    const b = el(id);
    if (b) b.classList.toggle('compact-hide', compact);
  });
  // v2.16 M2-b1：次级按钮已归入 #topbar-tray；托盘可见性由**同一开关**（settings.topbarCompact）驱动，
  //   避免「托盘展开了但子钮仍被 .compact-hide !important 藏住」的语义打架 —— 单一真源，启动/切换都自洽。
  //   （#btn-topbar-fold 仍走 toggleTopbarCompact()，行为不变：翻转设置 → 本函数一次收口托盘 + compact-hide + 图标）
  const tray = el('topbar-tray');
  if (tray) tray.classList.toggle('hidden', compact);
  // v2.6 R12：布局开关移交常驻折叠钮（btn-topbar-fold），「⋯」全态可见只管功能项；
  // body 类驱动折叠图标翻转，收回入口不再依赖「⋯」菜单（旧版全显时把 btn-more 藏了 = 回不去）
  document.body.classList.toggle('topbar-secondary-folded', compact);
  const foldBtn = el('btn-topbar-fold');
  if (foldBtn) foldBtn.title = compact ? '展开功能按钮' : '收起功能按钮';
  if (!compact) closeMoreMenu();
}
function toggleTopbarCompact() {
  persist({ topbarCompact: !settings.topbarCompact });
  applyTopbarCompact();
}
// 菜单项镜像源按钮状态（disabled/hidden/active），动作直接走源按钮 click（原 handler 零复制）
function buildMoreMenu() {
  if (!moreMenuEl) return;
  moreMenuEl.innerHTML = '';
  TOPBAR_SECONDARY.forEach((id) => {
    const src = el(id);
    if (!src) return;
    const gone = src.classList.contains('hidden') || src.disabled;
    const item = document.createElement('div');
    item.className = 'ctx-item more-item' + (gone ? ' more-gone' : '') + (src.classList.contains('active') ? ' active' : '');
    item.textContent = (src.title || id).replace(/（.*?）/, '');
    if (!gone) {
      // v2.16 M6 R3 根因修复：本项点击后代理 src.click()，但**同一次点击事件**还会继续冒泡到
      //   document 级的「点浮层外即关」统一收口（下方 document click）。此时 e.target = 本项
      //   （既不在目标浮层内、也不是该浮层的触发钮）→ 目标浮层（如目录树）刚被代理打开，
      //   就被同一次点击同帧关掉，表现为「点 ⋯ 里的项闪一下就退」。
      //   故代理前先 stopPropagation()：把这次点击的语义完全交给 src 自身 handler（handler 零复制）。
      item.addEventListener('click', (e) => { e.stopPropagation(); closeMoreMenu(); src.click(); });
    }
    moreMenuEl.appendChild(item);
  });
  // v2.6 R12：切换项移除——布局开关由常驻折叠钮（btn-topbar-fold）承担，「⋯」只管功能项
}
const btnTopbarFold = el('btn-topbar-fold');
if (btnTopbarFold) btnTopbarFold.addEventListener('click', () => toggleTopbarCompact());
function openMoreMenu() {
  if (!moreMenuEl) return;
  buildMoreMenu();
  moreMenuEl.classList.remove('hidden');
  moreOpen = true;
}
function closeMoreMenu() {
  if (!moreMenuEl) return;
  moreMenuEl.classList.add('hidden');
  moreOpen = false;
}
if (btnMore) {
  btnMore.addEventListener('click', (e) => { e.stopPropagation(); moreOpen ? closeMoreMenu() : openMoreMenu(); });
}
document.addEventListener('click', (e) => {
  if (moreOpen && moreMenuEl && !moreMenuEl.contains(e.target) && e.target !== btnMore) closeMoreMenu();
});

// ==================================================================
// v2.7 R4 粒子动效引擎（全屏单 canvas + 对象池）
// 原则（延续 R13 六原则 + 性能预算）：
//   ① 单层全屏 canvas，pointer-events:none，z-index 15（压在浮层之下、内容之上）
//   ② 同屏 ≤ FX_MAX 粒（池化复用，满了丢最老的）；rAF 只在有活粒子时运行，清空即自动停，不常驻空转
//   ③ 颜色每次从主题 Token 现取（--accent / --accent-soft / --text-dim），18 套主题自动适配
//   ④ reduced-motion 总闸开启 → 一票否决，全部不绘制（fxAllowed()）
//   ⑤ 悬浮球「待机呼吸」走纯 CSS（styles.css 动效区），不占 JS 帧
// 四场景：主题切换迸发 / 保存星屑 / 菜单展开拖尾 / 删除碎裂
// ==================================================================
const fxLayerEl = el('fx-layer');
const FX_MAX = 200;
let fxCtx = null;
let fxRaf = 0;
let fxLast = 0;
let fxParticles = [];

if (fxLayerEl && typeof fxLayerEl.getContext === 'function') {
  try { fxCtx = fxLayerEl.getContext('2d'); } catch (_) { fxCtx = null; }
}
// v2.9 P4（块 A §A5）：粒子强度三档 —— off 档让 fxAllowed() 恒 false，全场景不绘制。
// 优先级：减弱动效总闸 > fxLevel（减弱动效开启时档位在设置面板置灰，见 renderThemePanel）。
function fxLevelOf() {
  const v = settings && settings.fxLevel;
  return (v === 'off' || v === 'rich') ? v : 'standard';
}
function fxAllowed() { return !!fxCtx && !motionReduce() && fxLevelOf() !== 'off'; }
function fxToken(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  } catch (_) { return fallback; }
}
function fxResize() {
  if (!fxCtx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // 上限 2x，避免 4K 屏粒子层过大
  const w = window.innerWidth, h = window.innerHeight;
  fxLayerEl.width = Math.max(1, Math.floor(w * dpr));
  fxLayerEl.height = Math.max(1, Math.floor(h * dpr));
  fxLayerEl.style.width = w + 'px';
  fxLayerEl.style.height = h + 'px';
  fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fxResize();
window.addEventListener('resize', fxResize);

function fxSpawn(x, y, o) {
  const opt = o || {};
  const ang = (opt.angle != null) ? opt.angle : Math.random() * Math.PI * 2;
  const spd = (opt.speed != null) ? opt.speed : (0.6 + Math.random() * 1.8);
  if (fxParticles.length >= FX_MAX) fxParticles.shift(); // 池满 → 丢最老，硬保证不超预算
  fxParticles.push({
    x, y,
    vx: Math.cos(ang) * spd,
    vy: Math.sin(ang) * spd,
    life: (opt.life != null) ? opt.life : 700,
    age: 0,
    size: (opt.size != null) ? opt.size : (1.5 + Math.random() * 2.2),
    color: opt.color || fxToken('--accent', '#9a6b3f'),
    grav: (opt.grav != null) ? opt.grav : 0.012,
    drag: (opt.drag != null) ? opt.drag : 0.985,
    square: !!opt.square,
    // v2.9 P4（块 A §A3）：流光 streak —— 本轮唯一新增品种，沿速度方向画 3–6px 短线
    streak: !!opt.streak,
  });
}
// ---------- v2.9 P4（块 A §A4）：性能预算 / 软上限 / 精简档 / 挂后台暂停 ----------
const FX_SOFT_CAP = 120;        // 同屏软上限，达到后新场景 ×50% 采样
const FX_SCENE_MAX = 32;        // 单次场景上限（主题迸发 46 → 32，§A4）
const FX_SCENE_MAX_LITE = 16;   // 精简档单场景
const FX_POOL_LITE = 60;        // 精简档同屏
let fxFrameAvg = 16.7;          // 60 帧滚动均值
let fxSlowRun = 0;              // 连续慢帧计数
let fxDegraded = false;         // 精简档：同屏 60 / 单场景 16 / 禁 trail 与 streak
let fxPaused = false;           // 挂后台：rAF 停，粒子保留、age 不推进
// 场景取样（§A4）：单场景上限 + rich ×1.5（仍受上限约束）+ 软上限/预算达标 ×50% 采样
function fxSceneCount(want) {
  const lv = fxLevelOf();
  const cap = fxDegraded ? FX_SCENE_MAX_LITE : FX_SCENE_MAX;
  let n = Math.min(want, cap);
  if (lv === 'rich') n = Math.min(Math.round(want * 1.5), cap);
  else if (fxDegraded || fxParticles.length >= FX_SOFT_CAP || fxFrameAvg > 16.7) n = Math.ceil(n / 2);
  return Math.max(0, n);
}
function fxTick(ts) {
  if (!fxCtx) { fxRaf = 0; return; }
  if (fxPaused) { fxRaf = 0; return; }  // §A4：暂停期间不得 self-requeue（age 不推进）
  const dt = Math.min(48, (ts - fxLast) || 16);
  fxLast = ts;
  const w = window.innerWidth, h = window.innerHeight;
  fxCtx.clearRect(0, 0, w, h);
  const next = [];
  for (const p of fxParticles) {
    p.age += dt;
    if (p.age >= p.life) continue;
    p.vy += p.grav * dt;
    p.vx *= p.drag;
    p.vy *= p.drag;
    p.x += p.vx * dt * 0.06;
    p.y += p.vy * dt * 0.06;
    const t = p.age / p.life;
    const alpha = t < 0.15 ? (t / 0.15) : (1 - (t - 0.15) / 0.85);
    fxCtx.globalAlpha = Math.max(0, Math.min(1, alpha));
    const s = Math.max(0.4, p.size * (1 - t * 0.5));
    if (p.streak) {
      // v2.9 P4（块 A §A3）：流光——短线沿速度方向（长 3–6px、线宽 1.4–2.2px）
      const m = Math.hypot(p.vx, p.vy) || 1;
      const len = Math.max(3, Math.min(6, m * 2.2));
      fxCtx.strokeStyle = p.color;
      fxCtx.lineWidth = Math.max(1.4, Math.min(2.2, p.size));
      fxCtx.beginPath();
      fxCtx.moveTo(p.x, p.y);
      fxCtx.lineTo(p.x - (p.vx / m) * len, p.y - (p.vy / m) * len);
      fxCtx.stroke();
    } else {
      fxCtx.fillStyle = p.color;
      if (p.square) fxCtx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
      else { fxCtx.beginPath(); fxCtx.arc(p.x, p.y, s, 0, Math.PI * 2); fxCtx.fill(); }
    }
    next.push(p);
  }
  fxCtx.globalAlpha = 1;
  fxParticles = next;
  // 帧预算（§A4）：60 帧滚动均值 > 16.7ms → 新场景 spawn 减半；> 22ms 且连续 3 帧 → 精简档
  fxFrameAvg = fxFrameAvg * (59 / 60) + dt / 60;
  if (dt > 22) fxSlowRun++; else fxSlowRun = 0;
  if (!fxDegraded && fxSlowRun >= 3) fxDegraded = true;
  const poolCap = fxDegraded ? FX_POOL_LITE : FX_MAX;
  if (fxParticles.length > poolCap) fxParticles.splice(0, fxParticles.length - poolCap);
  if (fxParticles.length) fxRaf = requestAnimationFrame(fxTick);
  else { fxCtx.clearRect(0, 0, w, h); fxRaf = 0; } // 画完就停，不留常驻帧
}
// 挂后台（§A4）：暂停 rAF；回前台**先清空粒子再恢复**——否则 dt 跳跃会让所有粒子一次性爆到终点
function fxPause() {
  fxPaused = true;
  if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = 0; }
}
function fxResume() {
  if (!fxPaused) return;
  fxPaused = false;
  fxParticles.length = 0;
  try { if (fxCtx) fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight); } catch (_) {}
}
document.addEventListener('visibilitychange', () => { if (document.hidden) fxPause(); else fxResume(); });
window.addEventListener('blur', fxPause);
window.addEventListener('focus', fxResume);
function fxRun() {
  if (!fxAllowed()) return;
  if (!fxRaf) { fxLast = performance.now(); fxRaf = requestAnimationFrame(fxTick); }
}

const FX = {
  // ① 主题切换迸发：从点击处炸开一圈主题色粒子，随 B6 圆形扩散一同消散
  burst(x, y) {
    if (!fxAllowed()) return;
    const c = fxToken('--accent', '#9a6b3f');
    const soft = fxToken('--accent-soft', c);
    const n = fxSceneCount(46); // v2.9 P4（块 A §A4）：主题迸发 46 → 单场景上限 32（含采样收敛）
    for (let i = 0; i < n; i++) {
      fxSpawn(x, y, {
        angle: (i / n) * Math.PI * 2 + Math.random() * 0.22,
        speed: 1.4 + Math.random() * 2.6,
        life: 620 + Math.random() * 380,
        size: 1.6 + Math.random() * 2.4,
        color: (i % 3 === 0) ? soft : c,
        grav: 0.018,
      });
    }
    fxRun();
  },
  // ② 保存星屑：编辑区顶部轻微上浮（负重力 = 向上飘）
  sparkle() {
    if (!fxAllowed()) return;
    let rect = { left: 40, top: 96, width: window.innerWidth - 80, height: 1 };
    try {
      if (editorEl && !editorEl.classList.contains('hidden')) rect = editorEl.getBoundingClientRect();
    } catch (_) {}
    const n = 22;
    for (let i = 0; i < n; i++) {
      fxSpawn(
        rect.left + rect.width * (0.15 + Math.random() * 0.7),
        rect.top + 6 + Math.random() * 12,
        {
          angle: -Math.PI / 2 + (Math.random() - 0.5) * 0.8,
          speed: 0.5 + Math.random() * 1.2,
          life: 900 + Math.random() * 600,
          size: 1.2 + Math.random() * 1.8,
          color: (i % 4 === 0) ? fxToken('--text-dim', '#888') : fxToken('--accent', '#9a6b3f'),
          grav: -0.006, // 向上
          drag: 0.99,
        }
      );
    }
    fxRun();
  },
  // ③ 菜单展开拖尾：沿环逐项洒出，与 12 项弹出节奏（14ms/项）同步
  trail(cx, cy) {
    if (!fxAllowed()) return;
    const R = 96, n = 12;
    for (let i = 0; i < n; i++) {
      setTimeout(() => {
        if (!fxAllowed()) return;
        const ang = (i / n) * Math.PI * 2;
        const x = cx - Math.sin(ang) * R;
        const y = cy - Math.cos(ang) * R;
        for (let k = 0; k < 3; k++) {
          fxSpawn(x, y, {
            speed: 0.3 + Math.random() * 0.8,
            life: 420 + Math.random() * 260,
            size: 1.1 + Math.random() * 1.4,
            color: fxToken('--accent', '#9a6b3f'),
            grav: -0.004,
          });
        }
        fxRun();
      }, i * 14);
    }
  },
  // ④ 删除碎裂：条目移出动画收尾时碎成粒子飘落
  shatter(rect) {
    if (!fxAllowed() || !rect) return;
    const n = 26;
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height);
    for (let i = 0; i < n; i++) {
      fxSpawn(rect.left + Math.random() * w, rect.top + Math.random() * h, {
        angle: Math.PI / 2 + (Math.random() - 0.5) * 2.2,
        speed: 0.4 + Math.random() * 1.1,
        life: 520 + Math.random() * 420,
        size: 1.4 + Math.random() * 2,
        color: fxToken('--text-dim', '#888'),
        grav: 0.03,
        square: true,
      });
    }
  },
  // ⑤ v2.9 P4（块 A §A2）：待办勾选完成——星屑**内收**（「完成」是收束，不是爆炸；回写成功后才调用）
  checkIn(x, y) {
    if (!fxAllowed()) return;
    const n = fxSceneCount(6);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 18 + Math.random() * 8;                       // 起点在勾选框外接圆 18–26px 环上
      fxSpawn(x + Math.cos(ang) * r, y + Math.sin(ang) * r, {
        angle: ang + Math.PI,                                  // 向心
        speed: 0.6 + Math.random() * 0.6,                      // 0.6–1.2
        life: 380 + Math.random() * 140,                       // 380–520ms
        size: 1.2 + Math.random() * 0.8,                       // 1.2–2.0
        color: fxToken('--accent', '#9a6b3f'),
        grav: 0, drag: 0.97,
      });
    }
    fxRun();
  },
  // ⑥ v2.9 P4（块 A §A2）：新建文档成功——碎纸飘落（与「已创建 …」toast 同帧；失败不给）
  paperFall(x, y) {
    if (!fxAllowed()) return;
    const n = fxSceneCount(10);
    for (let i = 0; i < n; i++) {
      fxSpawn(x, y, {
        angle: -Math.PI / 2 + (Math.random() - 0.5) * 2.0,     // 初角 -π/2±1.0：先上抛再落
        speed: 1.0 + Math.random(),                            // 1.0–2.0
        life: 500 + Math.random() * 400,                       // 500–900ms
        size: 1.4 + Math.random() * 1.6,                       // 1.4–3.0
        color: fxToken('--text-dim', '#888'),
        grav: 0.028, square: true,
      });
    }
    fxRun();
  },
  // ⑦ v2.9 P4（块 A §A2）：同步成功——流光掠行（与既有 .anim-pulse 心跳、成功 toast 同帧）
  streak(y) {
    if (!fxAllowed() || fxDegraded) return;                    // 精简档禁 streak（§A4）
    const n = fxSceneCount(14);
    const x0 = window.innerWidth * (0.2 + Math.random() * 0.8); // 同步条（v3.0 起在底栏）左侧 20%–100% 水平采样
    for (let i = 0; i < n; i++) {
      fxSpawn(x0 + (Math.random() - 0.5) * 40, y + (Math.random() - 0.5) * 12, {
        angle: 0,                                              // 向右
        speed: 2.2 + Math.random() * 1.2,                      // 2.2–3.4
        life: 420 + Math.random() * 220,                       // 420–640ms
        size: 1.4 + Math.random() * 0.8,                       // 线宽 1.4–2.2
        color: fxToken('--accent', '#9a6b3f'),
        grav: 0, drag: 0.995, streak: true,
      });
    }
    fxRun();
  },
  // ⑧ v2.9 P4（块 A §A2）：AI 生成开始——内向聚拢（吸聚感，比勾选更快更密）
  aiIn(x, y) {
    if (!fxAllowed()) return;
    const n = fxSceneCount(8);
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 26 + Math.random() * 18;
      fxSpawn(x + Math.cos(ang) * r, y + Math.sin(ang) * r, {
        angle: ang + Math.PI,
        speed: 0.8 + Math.random() * 0.6,                      // 0.8–1.4
        life: 320 + Math.random() * 140,                       // 320–460ms
        size: 1.2 + Math.random(),                             // 1.2–2.2
        color: fxToken('--accent', '#9a6b3f'),
        grav: 0, drag: 0.97,
      });
    }
    fxRun();
  },
  // ⑨ v2.9 P4（块 A §A2）：AI 生成结束——从结果气泡顶边上浮（结果落定、气泡写出完成时）
  aiOut(x, y) {
    if (!fxAllowed()) return;
    const n = fxSceneCount(6);
    for (let i = 0; i < n; i++) {
      fxSpawn(x + (Math.random() - 0.5) * 120, y, {
        angle: -Math.PI / 2 + (Math.random() - 0.5) * 0.6,
        speed: 0.4 + Math.random() * 0.8,
        life: 600 + Math.random() * 300,                       // 600–900ms
        size: 1.2 + Math.random() * 1.6,
        color: (i % 2 === 0) ? fxToken('--accent', '#9a6b3f') : fxToken('--text-dim', '#888'),
        grav: -0.006, drag: 0.99,
      });
    }
    fxRun();
  },
};

// ==================================================================
// v2.4 F2 脑图预览：md 结构 → markmap（本地库，单色 accent 树）
// ==================================================================
const mindmapEl = el('mindmap');
const mindmapSvg = el('mindmap-svg');
const btnMindmap = el('btn-mindmap');
let mindmapOpen = false;
let mmInstance = null;
let mmTransformer = null;

function mindmapAvailable() {
  return !!(typeof window !== 'undefined' && window.markmap && window.markmap.Markmap
    && window.markmap.Transformer && window.d3);
}
function updateMindmapBtn() {
  if (!btnMindmap) return;
  const isMd = /\.(md|markdown)$/i.test(currentRel || '');
  const usable = mindmapOpen || (isMd && !!(currentRaw && currentRaw.trim()) && !isWritable());
  btnMindmap.classList.toggle('hidden', !usable);
  btnMindmap.classList.toggle('active', mindmapOpen);
}
function mindmapColor() {
  const c = getComputedStyle(document.body).getPropertyValue('--accent').trim();
  return c || '#8a8a8a';
}
function mindmapTok(name) {
  const c = getComputedStyle(document.body).getPropertyValue(name).trim();
  return c || '#8a8a8a';
}
// v2.5 R6：四套风格（全部从主题 Token 派生，零硬编码色值；setOptions+setData 运行时切换）
const MINDMAP_STYLES = {
  mono: { label: '极简单色', opts: () => ({ color: mindmapColor, colorFreezeLevel: 3, spacingVertical: 8 }) },
  level: { label: '层级渐进', opts: () => {
    const ramp = [mindmapTok('--accent'), mindmapTok('--text'), mindmapTok('--text-dim')];
    return { color: (n) => ramp[Math.min(n && n.state && n.state.depth || 0, ramp.length - 1)], colorFreezeLevel: 0, spacingVertical: 8 };
  } },
  branch: { label: '分支着色', opts: () => {
    const palette = ['--accent', '--hl-function', '--hl-string', '--hl-number', '--hl-type', '--hl-tag'].map(mindmapTok);
    const idx = new Map(); let seq = 0;
    return { color: (n) => {
      const d = n && n.state && n.state.depth || 0;
      if (d === 0) return palette[0];
      const key = n.state.key != null ? n.state.key : String(n.state.id);
      if (!idx.has(key)) idx.set(key, seq++);
      return palette[idx.get(key) % palette.length];
    }, colorFreezeLevel: 1, spacingVertical: 8 };
  } },
  board: { label: '黑板手绘', opts: () => ({ color: () => mindmapTok('--text-dim'), colorFreezeLevel: 3, spacingVertical: 16, spacingHorizontal: 64, paddingX: 24, lineWidth: () => 1 }) },
};
function mindmapStyleId() { return MINDMAP_STYLES[settings.mindmapStyle] ? settings.mindmapStyle : 'mono'; }
// D10：markmap-view 期望 options.lineWidth 是函数（布局 spacing 回调会调用它）。
// 数字/数组只在 Markmap.create 的 deriveOptions 路径被转换；setOptions 是浅合并、不转换，
// 数字会直达布局代码抛 "lineWidth is not a function" 且残留不消失 → 进 opts 前一律归一化。
function sanitizeMindmapOpts(o) {
  if (o && o.lineWidth != null && typeof o.lineWidth !== 'function') delete o.lineWidth;
  return o;
}
function applyMindmapStyle(id) {
  if (!MINDMAP_STYLES[id] || !mmInstance) return;
  settings.mindmapStyle = id;
  persist({ mindmapStyle: id });
  if (lastMindmapRoot) {
    const o = Object.assign({ autoFit: true, duration: 250 }, MINDMAP_STYLES[id].opts());
    // D10 自愈：旧版本可能已把实例 options.lineWidth 污染成数字（浅合并残留），切风格时强制归位
    if (mmInstance.options && typeof mmInstance.options.lineWidth !== 'function') {
      o.lineWidth = () => 2; // markmap-view 默认曲线的基准宽
    }
    mmInstance.setOptions(sanitizeMindmapOpts(o));
    mmInstance.setData(lastMindmapRoot);
    mmInstance.fit();
  }
  const sel = el('mindmap-style');
  if (sel) sel.value = id;
}
let lastMindmapRoot = null; // R6：当前渲染树缓存（风格切换复用）
function mindmapOptions() {
  return sanitizeMindmapOpts(Object.assign({ autoFit: true, duration: 250 }, MINDMAP_STYLES[mindmapStyleId()].opts()));
}
// 统一渲染入口：全屏与对照两态共用（源文本 → transform → setData）
function renderMindmapFrom(src) {
  if (!mmTransformer) {
    // 空插件集：脑图只吃标题+列表结构。katex/prism 内置插件会在运行时从 CDN 拉脚本，
    // CSP（default-src 'self'）必拦 → 与其等它报错，不如一开始就不用（代码块降级纯文本节点）
    mmTransformer = new window.markmap.Transformer([]);
  }
  const { root } = mmTransformer.transform(src);
  lastMindmapRoot = root;
  if (!mmInstance) {
    mmInstance = window.markmap.Markmap.create(mindmapSvg, mindmapOptions(), root);
  } else {
    mmInstance.setOptions(mindmapOptions());
    mmInstance.setData(root);
    mmInstance.fit();
  }
}
function openMindmap() {
  if (!currentRaw || !currentRel) return;
  if (!mindmapAvailable()) { toast('脑图组件未加载（lib/markmap）', true); return; }
  try {
    if (mindmapDualOn) setMindmapDual(false); // R7：全屏与对照互斥
    renderMindmapFrom(currentRaw);
    mindmapEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    emptyEl.style.display = 'none';
    mindmapOpen = true;
    updateOverview(); // v2.9 P3（§E3 边界 3）：脑图态与总览互斥（脑图占右侧）
  } catch (err) {
    toast('脑图生成失败：' + (err && err.message), true);
    mindmapEl.classList.add('hidden');
    contentEl.classList.remove('hidden');
  }
  updateMindmapBtn();
}
function closeMindmap() {
  mindmapOpen = false;
  if (mindmapEl) mindmapEl.classList.add('hidden');
  if (!isWritable() && currentRel) contentEl.classList.remove('hidden');
  updateOverview(); // v2.9 P3：退出脑图 → 重新裁决（若总览应接管则收回右侧）
  updateMindmapBtn();
}
function toggleMindmap() { mindmapOpen ? closeMindmap() : openMindmap(); }
if (btnMindmap) btnMindmap.addEventListener('click', toggleMindmap);

// ---- v2.5 R7：脑图对照模式（编辑态右栏 50%，与预览互踢；机制同 body[data-preview]）----
let mindmapDualOn = false;
let mindmapDualTimer = null;
let mindmapDualSeq = 0;
function mindmapDualWant() { return isRichEdit() && mindmapDualOn && !!currentRel && mindmapAvailable(); }
function applyMindmapDual() {
  const want = mindmapDualWant();
  document.body.dataset.mindmapDual = want ? 'on' : 'off';
  // 对照态由本函数接管 #mindmap 显隐；全屏态（mindmapOpen）不受影响
  if (!mindmapOpen) mindmapEl.classList.toggle('hidden', !want);
  const sw = el('status-mmdual');
  if (sw) sw.classList.toggle('active', mindmapDualOn);
  if (want) scheduleMindmapDualRender(0);
}
function scheduleMindmapDualRender(delay) {
  if (document.body.dataset.mindmapDual !== 'on') return;
  clearTimeout(mindmapDualTimer);
  const big = (editorEl.value || '').length > 200 * 1024; // R7 边界：超 200KB 防抖加长
  mindmapDualTimer = setTimeout(async () => {
    if (!mindmapAvailable() || !mindmapDualWant()) return;
    const seq = ++mindmapDualSeq;
    const src = editorEl.value || '';
    try {
      if (!mmTransformer) mmTransformer = new window.markmap.Transformer([]);
      const { root } = mmTransformer.transform(src);
      if (seq !== mindmapDualSeq) return; // 竞态丢弃
      lastMindmapRoot = root;
      mmInstance.setOptions(mindmapOptions());
      mmInstance.setData(root);
      mmInstance.fit();
    } catch {}
  }, delay === undefined ? (big ? 600 : 300) : delay);
}
function setMindmapDual(on) {
  mindmapDualOn = on;
  if (on && settings.previewOn) { settings.previewOn = false; persist({ previewOn: false }); applyPreview(); } // 与预览互踢
  applyMindmapDual();
}
// 工具条事件（R5 导出 + R6 风格）
const mindmapStyleSel = el('mindmap-style');
if (mindmapStyleSel) {
  mindmapStyleSel.value = mindmapStyleId();
  mindmapStyleSel.addEventListener('change', () => applyMindmapStyle(mindmapStyleSel.value));
}
async function exportMindmap(format) {
  if (!lastMindmapRoot || !mindmapSvg) { toast('先打开脑图再导出', true); return; }
  try {
    const clone = mindmapSvg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const box = mindmapSvg.getBoundingClientRect();
    const w = Math.max(1, Math.ceil(box.width)), h = Math.max(1, Math.ceil(box.height));
    clone.setAttribute('width', w); clone.setAttribute('height', h);
    // R5 关键：铺当前主题背景（不铺 → PNG 透明底，深色主题发出去看不清）
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%'); bg.setAttribute('height', '100%');
    bg.setAttribute('fill', mindmapTok('--bg'));
    clone.insertBefore(bg, clone.firstChild);
    const xml = new XMLSerializer().serializeToString(clone);
    const base = (currentRel || '脑图').replace(/\.(md|markdown)$/i, '').split('/').pop();
    if (format === 'svg') {
      const r = await window.api.exportMindmap({ defaultName: base + '-脑图.svg', kind: 'svg', content: xml });
      r && r.ok ? toast('已导出 ' + (r.path || 'SVG')) : (!r || !r.canceled) && toast((r && r.error) || '导出失败', true);
      return;
    }
    // PNG：svg → img → canvas 2x
    const img = new Image();
    img.onload = async () => {
      const cv = document.createElement('canvas');
      cv.width = w * 2; cv.height = h * 2;
      const ctx = cv.getContext('2d');
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = cv.toDataURL('image/png');
      const r = await window.api.exportMindmap({ defaultName: base + '-脑图.png', kind: 'png', base64: dataUrl.split(',')[1] || '' });
      r && r.ok ? toast('已导出 ' + (r.path || 'PNG')) : (!r || !r.canceled) && toast((r && r.error) || '导出失败', true);
    };
    img.onerror = () => toast('PNG 渲染失败', true);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  } catch (err) {
    toast('导出失败：' + (err && err.message), true);
  }
}
const btnMmPng = el('mindmap-export-png');
const btnMmSvg = el('mindmap-export-svg');
if (btnMmPng) btnMmPng.addEventListener('click', () => exportMindmap('png'));
if (btnMmSvg) btnMmSvg.addEventListener('click', () => exportMindmap('svg'));
const statusMmDual = el('status-mmdual');
if (statusMmDual) statusMmDual.addEventListener('click', () => {
  if (!isRichEdit()) { toast('切到编辑模式（Ctrl+E）后可用脑图对照'); return; }
  setMindmapDual(!mindmapDualOn);
});

// ==================================================================
// v2.4 F1 日记本：日 / 月 / 年 三级视图 + 一键新建 + 模板
// 存储约定：库内 日记/YYYY/YYYY-MM/YYYY-MM-DD.md（普通 md，同步/图床/导出零成本复用）
// ==================================================================
const DIARY_RE = /^日记\/(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$/;
const DEFAULT_DIARY_TPL = '# {{date}} {{weekday}}\n\n## 今日\n\n## 摘录\n\n## 相关\n';
let diaryNav = { level: 'day', year: null, month: null }; // day=某月逐日 / month=某年逐月 / year=全部年份

function diaryList() {
  const list = [];
  for (const f of flatFiles) {
    if (!f || !f.rel) continue;
    const rel = String(f.rel).replace(/\\/g, '/');
    const m = DIARY_RE.exec(rel);
    if (m) list.push({ rel, date: m[3], year: m[1], month: m[2], mtime: f.mtime || 0 });
  }
  return list.sort((a, b) => (a.date < b.date ? 1 : -1));
}
function diaryWeekday(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return '周' + '日一二三四五六'[d.getDay()];
}

// v2.16 M5-a：本函数原定义在 FAB 段内（随 #fab 退役一并迁出）——Cmd+K「打开今天日记」项继续使用。
// v2.5 R3：6 项扩 12 项环绕一圈（360° 均布）；新增动作全部复用现有 handler
const todayISOStr = () => {
  const t = new Date(), p = (n) => String(n).padStart(2, '0');
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate());
};
function diaryEnsure(dateISO) {
  const tpl = settings.diaryTemplate || DEFAULT_DIARY_TPL;
  return window.api.diaryEnsure(dateISO, tpl).then(async (r) => {
    if (!r || !r.ok) { toast((r && r.error) || '创建失败', true); return; }
    await refresh();
    if (view !== 'diary') setView('diary');
    else renderDiary();
    await openFile(r.rel);
  }).catch((err) => toast('日记创建失败：' + (err && err.message), true));
}
function editDiaryTemplate() {
  const wrap = document.createElement('div');
  const ta = document.createElement('textarea');
  ta.className = 'diary-tpl-input';
  ta.value = settings.diaryTemplate || DEFAULT_DIARY_TPL;
  ta.rows = 10;
  wrap.appendChild(ta);
  openModal({
    title: '日记模板',
    message: '占位符：{{date}} = 日期，{{weekday}} = 星期。新日记按此模板创建。',
    body: wrap,
    size: 'l',
    onOk: () => { persist({ diaryTemplate: ta.value }); return true; },
  });
}
function renderDiary() {
  if (view !== 'diary') return;
  listEl.innerHTML = '';
  const all = diaryList();
  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const todayISO = today.getFullYear() + '-' + p2(today.getMonth() + 1) + '-' + p2(today.getDate());
  const curYM = today.getFullYear() + '-' + p2(today.getMonth() + 1);

  // ---- 头部：层级切换 + 今天 + 模板 ----
  const head = document.createElement('div');
  head.className = 'diary-head';
  const tabs = document.createElement('div');
  tabs.className = 'diary-tabs';
  [['year', '年'], ['month', '月'], ['day', '日']].forEach(([lv, label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('active', diaryNav.level === lv);
    b.addEventListener('click', () => { diaryNav.level = lv; renderDiary(); });
    tabs.appendChild(b);
  });
  head.appendChild(tabs);
  const btnToday = document.createElement('button');
  btnToday.textContent = '今天';
  btnToday.title = '打开或新建今天的日记（' + todayISO + '）';
  btnToday.addEventListener('click', () => diaryEnsure(todayISO));
  head.appendChild(btnToday);
  const btnTpl = document.createElement('button');
  btnTpl.textContent = '模板';
  btnTpl.title = '自定义新日记的初始内容';
  btnTpl.addEventListener('click', editDiaryTemplate);
  head.appendChild(btnTpl);
  listEl.appendChild(head);

  // ---- 三级视图 ----
  const mkGroup = (label) => {
    const g = document.createElement('div');
    g.className = 'diary-group';
    g.textContent = label;
    listEl.appendChild(g);
  };
  const mkItem = (main, sub, onClick, cls) => {
    const d = document.createElement('div');
    d.className = 'diary-item' + (cls ? ' ' + cls : '');
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = main;
    d.appendChild(t);
    if (sub) {
      const s = document.createElement('div');
      s.className = 'd';
      s.textContent = sub;
      d.appendChild(s);
    }
    d.addEventListener('click', onClick);
    listEl.appendChild(d);
  };

  if (diaryNav.level === 'year') {
    const byYear = {};
    all.forEach((e) => { byYear[e.year] = (byYear[e.year] || 0) + 1; });
    const years = Object.keys(byYear).sort().reverse();
    if (!years.length) {
      const tip = document.createElement('div');
      tip.className = 'empty-tip';
      tip.textContent = '还没有日记。点「今天」写下第一篇；日记会存到库内 日记/ 年/月/日 目录。';
      listEl.appendChild(tip);
    }
    years.forEach((y) => {
      mkItem(y + ' 年', byYear[y] + ' 篇', () => { diaryNav.year = y; diaryNav.level = 'month'; renderDiary(); });
    });
  } else if (diaryNav.level === 'month') {
    const year = diaryNav.year || String(today.getFullYear());
    mkGroup(year + ' 年 · 12 个月（点月份看逐日）');
    for (let m = 1; m <= 12; m++) {
      const ym = year + '-' + p2(m);
      const n = all.filter((e) => e.month === ym).length;
      const label = m + ' 月' + (ym === curYM ? '（本月）' : '');
      mkItem(label, n ? n + ' 篇' : '无', () => { diaryNav.month = ym; diaryNav.level = 'day'; renderDiary(); }, n ? '' : 'dim');
    }
  } else {
    const month = diaryNav.month || curYM;
    mkGroup(month.replace('-', ' 年 ') + ' 月（点日期打开）');
    const items = all.filter((e) => e.month === month);
    if (!items.length) {
      const tip = document.createElement('div');
      tip.className = 'empty-tip';
      tip.textContent = '本月还没有日记。';
      listEl.appendChild(tip);
    }
    items.forEach((e) => {
      const title = (flatFiles.find((f) => String(f.rel).replace(/\\/g, '/') === e.rel) || {}).title || e.date;
      mkItem(e.date.slice(5) + ' ' + diaryWeekday(e.date), title, () => openFile(e.rel));
    });
  }
}

// ==================================================================
// v2.8 #4 待办事项独立视图（规范五）
// 现象：全库 `- [ ]` 待办散落在会议 / 日记 / 清单各处，没有聚合入口。
// 根因：视图状态机只有 tree/list/diary 三档，缺跨文档聚合的第四档。
// 修法：新增第四档视图 view='todo'（#todo-pane 与 #tree/#list 同级，阅读区不接管）。
//   数据口径取「② 跨全库扫 checkbox 行」——主进程 todo:scan（按 libraryId + mtime 缓存）；
//   本视图只管「看与勾」：勾选只回写状态位（todo:toggle，三道写闸），
//   不改文字、不删行；内容改动一律回源文档打开（openTodoSource）。
// ==================================================================
let todoItems = [];      // 当前内存条目（渲染与回写共用）
let todoScanSeq = 0;     // 异步渲染序号（竞态保护：过期扫描结果丢弃）
let todoScanTipTimer = null;

function todoFilterValue() {
  const f = settings.todoFilter;
  return f === 'open' || f === 'done' ? f : 'all';
}

// 进视图全量扫：>100ms 出「正在扫描…」一行（量级小，不做骨架屏）；主进程 mtime 缓存让重扫近乎零成本
async function renderTodo(silent) {
  if (view !== 'todo') return;
  if (!window.api || typeof window.api.todoScan !== 'function') return; // 无通道环境静默降级（探针）
  const seq = ++todoScanSeq;
  clearTimeout(todoScanTipTimer);
  todoScanTipTimer = setTimeout(() => { if (seq === todoScanSeq && view === 'todo') showTodoScanning(); }, 100);
  let res;
  try {
    res = await window.api.todoScan({ libraryId: activeLibId });
  } catch (e) {
    clearTimeout(todoScanTipTimer);
    if (seq !== todoScanSeq) return;
    todoPaneEl.innerHTML = '';
    todoPaneEl.appendChild(todoTip('待办扫描失败：' + (e && e.message ? e.message : e)));
    return;
  }
  clearTimeout(todoScanTipTimer);
  if (seq !== todoScanSeq) return; // 已被更新的渲染取代
  todoItems = (res && res.items) || [];
  paintTodo(silent === true, res);
}

function showTodoScanning() {
  todoPaneEl.innerHTML = '';
  todoPaneEl.appendChild(todoTip('正在扫描全库待办…', 'todo-hint'));
}

function todoTip(text, cls) {
  const tip = document.createElement('div');
  tip.className = 'empty-tip' + (cls ? ' ' + cls : '');
  tip.textContent = text;
  return tip;
}

function paintTodo(silent, res) {
  if (view !== 'todo') return;
  todoPaneEl.innerHTML = '';
  const filter = todoFilterValue();
  const collapsed = new Set(Array.isArray(settings.todoCollapsedRels) ? settings.todoCollapsedRels : []);

  const totalOpen = todoItems.filter((it) => !it.done).length;
  const totalDone = todoItems.length - totalOpen;

  // ---- 顶部筛选行（sticky）+ 计数（aria-live 播报） ----
  const bar = document.createElement('div');
  bar.className = 'todo-bar';
  const chips = document.createElement('div');
  chips.className = 'todo-chips';
  [['all', '全部'], ['open', '待完成'], ['done', '已完成']].forEach(([key, label]) => {
    const b = document.createElement('button');
    b.className = 'chip' + (filter === key ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      if (todoFilterValue() === key) return;
      settings.todoFilter = key;
      persist({ todoFilter: key });
      paintTodo(true, res); // 只切筛选：用内存条目重绘，不重扫
    });
    chips.appendChild(b);
  });
  bar.appendChild(chips);
  const count = document.createElement('span');
  count.className = 'todo-count';
  count.setAttribute('aria-live', 'polite');
  count.textContent = totalOpen + ' 未完成 · ' + totalDone + ' 已完成';
  bar.appendChild(count);
  todoPaneEl.appendChild(bar);

  if (res && res.truncated) todoPaneEl.appendChild(todoTip('条目过多，仅显示前 ' + todoItems.length + ' 条', 'todo-hint'));

  // ---- 全量分组（计数 / 组间排序用全量，显示按筛选裁剪） ----
  const groups = new Map();
  for (const it of todoItems) {
    let g = groups.get(it.rel);
    if (!g) { g = { rel: it.rel, fileTitle: it.fileTitle, items: [], openCount: 0 }; groups.set(it.rel, g); }
    g.items.push(it);
    if (!it.done) g.openCount++;
  }
  const shownGroups = [];
  for (const g of groups.values()) {
    const disp = g.items.filter((it) => filter === 'all' || (filter === 'open' ? !it.done : it.done));
    if (!disp.length) continue;
    disp.sort((a, b) => (a.done === b.done ? a.line - b.line : (a.done ? 1 : -1))); // 组内：未完成在前 + 行号升序
    shownGroups.push({ g, disp });
  }
  if (!shownGroups.length) {
    if (!todoItems.length) todoPaneEl.appendChild(todoTip('还没有待办。在任意文档里写一行 - [ ] 要做的事，就会出现在这里。'));
    else if (filter === 'open') todoPaneEl.appendChild(todoTip('全部完成，今天很清爽 ☀'));
    else if (filter === 'done') todoPaneEl.appendChild(todoTip('还没有已完成的待办。'));
    else todoPaneEl.appendChild(todoTip('没有待办。'));
    applyTodoFocusables();
    return;
  }
  // 组间：未完成数降序，全完成的组沉底
  shownGroups.sort((a, b) => {
    const af = a.g.openCount === 0 ? 1 : 0;
    const bf = b.g.openCount === 0 ? 1 : 0;
    if (af !== bf) return af - bf;
    if (b.g.openCount !== a.g.openCount) return b.g.openCount - a.g.openCount;
    return String(a.g.fileTitle || a.g.rel).localeCompare(String(b.g.fileTitle || b.g.rel), 'zh');
  });

  const list = document.createElement('div');
  list.className = 'todo-list';
  list.setAttribute('role', 'list');
  for (const { g, disp } of shownGroups) list.appendChild(todoGroupEl(g, disp, collapsed));
  todoPaneEl.appendChild(list);
  applyTodoFocusables();
  applyTodoStagger(silent);
}

function todoGroupEl(g, disp, collapsed) {
  const wrap = document.createElement('div');
  wrap.className = 'todo-group';
  const isCollapsed = collapsed.has(g.rel);

  const head = document.createElement('div');
  head.className = 'todo-group-head todo-focusable';
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '-1');
  head.setAttribute('aria-expanded', String(!isCollapsed));
  head.dataset.rel = g.rel;
  const arrow = document.createElement('span');
  arrow.className = 'sec-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = isCollapsed ? '▸' : '▾';
  head.appendChild(arrow);
  const title = document.createElement('span');
  title.className = 'todo-group-title';
  title.textContent = g.fileTitle || g.rel;
  title.title = g.rel;
  head.appendChild(title);
  const badge = document.createElement('span');
  badge.className = 'todo-group-badge';
  badge.textContent = g.openCount ? String(g.openCount) : '✓';
  head.appendChild(badge);
  head.addEventListener('click', (e) => { e.stopPropagation(); toggleTodoGroup(g.rel); });
  wrap.appendChild(head);

  if (!isCollapsed) {
    const body = document.createElement('div');
    body.className = 'todo-group-body';
    body.setAttribute('role', 'list');
    for (const it of disp) body.appendChild(todoItemEl(it));
    wrap.appendChild(body);
  }
  return wrap;
}

function todoItemEl(it) {
  const row = document.createElement('div');
  row.className = 'todo-item todo-focusable' + (it.done ? ' done' : '');
  row.setAttribute('role', 'checkbox');
  row.setAttribute('aria-checked', it.done ? 'true' : 'false');
  row.setAttribute('aria-label', it.text || '待办事项');
  row.setAttribute('tabindex', '-1');
  row.dataset.rel = it.rel;
  row.dataset.line = String(it.line);
  row.dataset.text = it.text == null ? '' : String(it.text);
  row.dataset.mtime = String(it.mtime || 0);

  // 勾选框：自绘 18×18 + 外层 3px 内边距凑 ≥24px 点击热区（规范五 §4）
  const check = document.createElement('span');
  check.className = 'todo-check';
  const box = document.createElement('span');
  box.className = 'todo-box';
  box.setAttribute('aria-hidden', 'true');
  box.textContent = it.done ? '✓' : '';
  check.appendChild(box);
  row.appendChild(check);

  const txt = document.createElement('span');
  txt.className = 'todo-text';
  txt.textContent = it.text || '(空待办)';
  row.appendChild(txt);

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'todo-open tadd';
  open.title = '打开源文档并定位到该行';
  open.setAttribute('aria-label', '打开源文档');
  open.textContent = '↗';
  open.addEventListener('click', (e) => { e.stopPropagation(); openTodoSource(it.rel, it.line); });
  row.appendChild(open);

  // 行本体点击 = 打开源文档；点勾选框 = 勾选（规范五 §3/§4）；↗ 已自带 stopPropagation
  row.addEventListener('click', (e) => {
    const t = e.target;
    if (t && t.closest && t.closest('.todo-open')) return;
    if (t && t.closest && t.closest('.todo-check')) { toggleTodoItem(row); return; }
    openTodoSource(it.rel, it.line);
  });
  return row;
}

function applyTodoStagger(silent) {
  const items = todoPaneEl.querySelectorAll('.todo-item');
  for (let i = 0; i < items.length; i++) {
    if (i < 12) items[i].style.setProperty('--i', String(i));
    else break;
  }
  todoPaneEl.classList.remove('list-enter');
  if (silent === true) return;
  void todoPaneEl.offsetWidth;
  todoPaneEl.classList.add('list-enter');
  // v2.9 P4（块 C §C4 推荐口径）：与 applyListStagger 同款——末位入场项 animationend
  //   即开放通道过渡（`.list-enter .todo-item` 由 styles.css 统一关过渡），600ms 仅兜底。
  const openChannels = () => {
    if (!todoPaneEl.classList.contains('list-enter')) return;
    todoPaneEl.classList.remove('list-enter');
  };
  const ender = items[Math.min(11, items.length - 1)];
  if (ender) {
    const onEnd = (e) => {
      if (e && e.target !== ender) return;
      if (e && e.animationName && e.animationName !== 'list-in') return;
      ender.removeEventListener('animationend', onEnd);
      openChannels();
    };
    ender.addEventListener('animationend', onEnd);
  }
  clearTimeout(applyTodoStagger._t);
  applyTodoStagger._t = setTimeout(openChannels, 600);
}

// roving tabindex：面板内只留一个 tabindex=0，↑/↓ 在组头与条目间移动
function applyTodoFocusables(focusNode) {
  const nodes = todoPaneEl.querySelectorAll('.todo-focusable');
  let on = null;
  nodes.forEach((n) => { if (n === focusNode) on = n; });
  nodes.forEach((n) => n.setAttribute('tabindex', n === (on || nodes[0]) ? '0' : '-1'));
  return nodes;
}

function moveTodoFocus(dir) {
  const nodes = todoPaneEl.querySelectorAll('.todo-focusable');
  if (!nodes.length) return;
  let i = -1;
  for (let k = 0; k < nodes.length; k++) if (nodes[k] === document.activeElement) { i = k; break; }
  let ni = i < 0 ? (dir > 0 ? 0 : nodes.length - 1) : i + dir;
  ni = Math.max(0, Math.min(nodes.length - 1, ni));
  nodes.forEach((n, k) => n.setAttribute('tabindex', k === ni ? '0' : '-1'));
  if (nodes[ni].focus) nodes[ni].focus();
}

function toggleTodoGroup(rel) {
  if (!rel) return;
  const set = new Set(Array.isArray(settings.todoCollapsedRels) ? settings.todoCollapsedRels : []);
  if (set.has(rel)) set.delete(rel); else set.add(rel);
  settings.todoCollapsedRels = Array.from(set);
  persist({ todoCollapsedRels: settings.todoCollapsedRels });
  paintTodo(true, null); // 折叠只重绘内存条目，不重扫
}

// 面板级键盘：Esc 回列表 / ↑↓ roving / Space·Enter 勾选或折叠；
// stopPropagation 防止冒泡到全局 keydown（否则 ↑↓ 会被当成上下篇翻文档、Space 触发翻页）
if (todoPaneEl) {
  todoPaneEl.addEventListener('keydown', (e) => {
    if (view !== 'todo') return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setView('list'); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); moveTodoFocus(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key === ' ' || e.key === 'Enter') {
      const item = t.closest('.todo-item');
      if (item) { e.preventDefault(); e.stopPropagation(); toggleTodoItem(item); return; }
      const head = t.closest('.todo-group-head');
      if (head) { e.preventDefault(); e.stopPropagation(); toggleTodoGroup(head.dataset.rel); }
    }
  });
}

function setTodoItemVisual(el, done) {
  el.setAttribute('aria-checked', done ? 'true' : 'false');
  el.classList.toggle('done', done);
  const box = el.querySelector('.todo-box');
  if (box) box.textContent = done ? '✓' : '';
}

/**
 * v2.9 P4（块 C §C1 / §C2）：勾选微动效 —— 弹跳**只挂勾选框元素**（.todo-check），不挂卡身。
 *   §C2 互斥规则：卡身 transform 已被块 C 的双通道变量（--card-ty / --card-sc）占死，
 *   animation 会整段覆盖 transform —— 挂上去会把悬停位移 / 焦点缩放顶掉。
 *   勾选框是独立元素、不在卡身 transform 通道上，两者互不干扰。
 * 手法沿用旧悬浮球那套「remove → 强制回流 → add → animationend 摘类 {once:true}」，同类可重放。
 * 减弱动效：全局闸把 animation-duration 压成 0s → 弹跳自动取消（0s 动画仍会派发 animationend，
 *   摘类不漏），勾选框终态与条目行 0.55 降权照常瞬时生效（§C5「去掉动、保住变」）。
 */
function bounceTodoCheck(el) {
  const check = el && el.querySelector ? el.querySelector('.todo-check') : null;
  if (!check || !check.classList) return;
  check.classList.remove('anim-bounce');
  void check.offsetWidth; // 强制回流，保证连续勾选时同类重挂能重放动画
  check.classList.add('anim-bounce');
  check.addEventListener('animationend', () => check.classList.remove('anim-bounce'), { once: true });
}

// 勾选回写：闸三（dirty 协调）→ 乐观更新 → todo:toggle（主进程闸一/闸二）→ 失败回滚
async function toggleTodoItem(el) {
  if (!el) return;
  const rel = el.dataset.rel;
  const line = Number(el.dataset.line);
  const text = el.dataset.text == null ? '' : el.dataset.text;
  const mtime = Number(el.dataset.mtime) || 0;
  const nextDone = el.getAttribute('aria-checked') !== 'true';

  // 闸三：rel === currentRel 且有未保存改动 → 不静默写、也不直接拒；askConfirm + save（规范五 §3）
  if (rel === currentRel && dirty) {
    const choice = await askConfirm('有未保存的修改', '勾选需要改动这篇文档，先保存编辑器里的内容？', '保存并勾选');
    if (choice === null) return; // 取消：回写不生效，视觉回弹（此处尚未乐观更新）
    const saved = await save();
    if (!saved) return;          // 保存失败：不回写
  }

  setTodoItemVisual(el, nextDone); // 乐观更新（就地切 .done 类，不重绘面板 → opacity 过渡可原地播）
  bounceTodoCheck(el);             // v2.9 P4（块 C §C1）：勾选框弹跳（勾选框自身，不挂卡身）

  let res;
  try {
    res = await window.api.todoToggle({ libraryId: activeLibId, rel, line, text, done: nextDone, mtime });
  } catch (e2) {
    res = { ok: false, error: String(e2 && e2.message ? e2.message : e2) };
  }
  if (!res || !res.ok) {
    setTodoItemVisual(el, !nextDone); // 失败回滚
    if (res && res.error === 'LINE_MOVED') {
      toast('文件已变动，待办列表已刷新');
      renderTodo(true); // 重扫该库（主进程已按 mtime 失效漂移文件缓存）
    } else {
      toast('勾选失败：' + ((res && res.error) || 'IO'), true);
    }
    return;
  }

  // v2.9 P4（块 A §A2）：勾选**完成**（取消勾选不给）且回写成功 → 星屑内收；失败路径上方已 return
  if (nextDone) {
    try {
      const r = el.getBoundingClientRect();
      FX.checkIn(r.left + r.width / 2, r.top + r.height / 2);
    } catch (_) {}
  }

  // 成功：同步内存（含主进程漂移补偿后的真实行号）
  const realLine = res.line || line;
  const rec = todoItems.find((it) => it.rel === rel && Number(it.line) === line && it.text === text);
  if (rec) { rec.done = nextDone; rec.line = realLine; rec.mtime = res.mtime || mtime; }

  // rel === currentRel：回写成功后重载该文档保持显示一致（滚动位置保留，参照 v2.8 #3 手法）
  if (rel === currentRel && window.api && typeof window.api.readFile === 'function') {
    const max = readerEl.scrollHeight - readerEl.clientHeight;
    const ratio = max > 0 ? readerEl.scrollTop / max : 0;
    const rr = await window.api.readFile(currentRel);
    if (rr && rr.ok) {
      currentRaw = rr.raw;
      if (ratio > 0) settings.scroll[activeLibId + ':' + currentRel] = Math.round(ratio * 1000) / 1000;
      await renderCurrent();
    }
  }
  // 重绘：按排序规则刷新（未完成在前 / 组间重排），焦点跟随原条目
  paintTodo(true, null);
  let target = null;
  todoPaneEl.querySelectorAll('.todo-item').forEach((n) => {
    if (!target && n.dataset.rel === rel && Number(n.dataset.line) === realLine) target = n;
  });
  applyTodoFocusables(target);
  if (target && target.focus) target.focus();
}

// 条目本体点击 / ↗：打开源文档并按行号占全文比例滚动到该行（规范五 §3）
async function openTodoSource(rel, line) {
  if (!rel) return;
  if (rel === currentRel) { applyTodoScroll(rel, line); return; }
  await openFile(rel);
  if (currentRel === rel) applyTodoScroll(rel, line);
}

function applyTodoScroll(rel, line) {
  if (currentRel !== rel) return;
  const total = (currentRaw || '').split('\n').length || 1;
  const ratio = Math.max(0, Math.min(1, (Number(line) - 1) / total));
  const target = isWritable() ? editorEl : readerEl;
  requestAnimationFrame(() => {
    const max = target.scrollHeight - target.clientHeight;
    if (max > 0) target.scrollTop = ratio * max;
    const key = (isWritable() ? 'edit:' : '') + activeLibId + ':' + rel;
    settings.scroll[key] = Math.round(ratio * 1000) / 1000;
    persist({ scroll: settings.scroll });
  });
}

// ---- wiki 链接：[[目标]] 点击跳转（主进程 marked 扩展渲染，此处解析库内文件） ----
function resolveWikiTarget(t) {
  const key = String(t || '').trim().replace(/\\/g, '/').replace(/\.(md|markdown)$/i, '');
  if (!key) return null;
  let f = flatFiles.find((x) => x.rel && String(x.rel).replace(/\\/g, '/').replace(/\.(md|markdown)$/i, '') === key);
  if (f) return f.rel;
  const base = key.split('/').pop();
  f = flatFiles.find((x) => x.rel && String(x.rel).replace(/\\/g, '/').split('/').pop().replace(/\.(md|markdown)$/i, '') === base);
  return f ? f.rel : null;
}
if (contentEl) {
  contentEl.addEventListener('click', (e) => {
    if (!e.target || !e.target.closest) return;
    const a = e.target.closest('a.wikilink');
    if (!a) return;
    e.preventDefault();
    const hit = resolveWikiTarget(a.getAttribute('data-wikilink'));
    if (hit) openFile(hit);
    else toast('未找到「' + a.getAttribute('data-wikilink') + '」对应的文档');
  });
}

// ---- v2.4 F4 CLI `glean open`：主进程转发 --open-rel → 定位打开 ----
if (window.api && window.api.onOpenRel) {
  window.api.onOpenRel((rel) => {
    if (rel && typeof openFile === 'function') openFile(rel);
  });
}

// ---- v2.18 M10（V18-11 多开产品化）：已有实例收到 `--focus-library` 唤醒 → 切到该库 ----
// 语义：第二实例打开的是**已被本实例占用的库** → 本实例聚焦 + 切到该库；第二实例自己退出。
// ★ 载荷是库绝对路径 → 需 path → id 归一（path.resolve 后与 settings.libraries[].path 比对）。
// ★ 路径比较先归一化（既有纪律）；找不到匹配库（已被移出列表）→ 静默忽略，只聚焦不切库。
if (window.api && window.api.onFocusLibrary) {
  window.api.onFocusLibrary((libAbs) => {
    if (!libAbs || !Array.isArray(settings.libraries)) return;
    let want = null;
    try { want = String(libAbs).replace(/[\\/]+$/, '').toLowerCase(); } catch { want = String(libAbs); }
    const hit = settings.libraries.find((l) => {
      if (!l || !l.path) return false;
      let p = '';
      try { p = String(l.path).replace(/[\\/]+$/, '').toLowerCase(); } catch { p = String(l.path); }
      return p === want;
    });
    if (hit && hit.id !== activeLibId && typeof switchLibrary === 'function') {
      switchLibrary(hit.id).catch(() => {});
    }
  });
}

// ---- v2.18 M9 二期（V18-10 桌面球）：**主窗不参与** ----
// ★ 桌面球（客户端图标）唯一动作 = 还原主窗，由球窗直接走 IPC（desktopBubble:activate）→ 主进程执行，
//   不经主窗渲染层。旧「球窗发 id → 主窗 CMD_ITEMS 解析执行」的动作环链路已整族退役（用户口径变更）。

// ===== 自定义 tooltip（v2.4 D2）=====
// 接管全应用原生 title 气泡：系统气泡贴边弹出、遮挡按钮、不随主题。
// 做法：hover 延迟 400ms 后摘掉 title（防系统气泡）→ 渲染 .tooltip；
// 离开/滚动/点击时还原 title 并隐藏。定位永不遮挡触发钮（下→上→左右翻转）。
const tipEl = el('tooltip');
if (tipEl) {
  const TIP_DELAY = 400;
  const TIP_GAP = 6, TIP_MARGIN = 8;
  let tipTimer = null;
  let tipTarget = null;

  function tipPlace() {
    if (!tipTarget) return;
    const r = tipTarget.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    tipEl.style.left = '0px'; tipEl.style.top = '0px'; // 归零后再量，避免上一帧位置影响测量
    const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    let left, top;
    const below = r.bottom + TIP_GAP + th <= vh - TIP_MARGIN;
    const above = r.top - TIP_GAP - th >= TIP_MARGIN;
    if (below || above) {
      top = below ? r.bottom + TIP_GAP : r.top - TIP_GAP - th;
      left = r.left + r.width / 2 - tw / 2;
    } else {
      // 上下都放不下：右侧优先，再翻左侧；垂直方向贴着触发钮顶对齐并夹进视口
      left = r.right + TIP_GAP;
      if (left + tw > vw - TIP_MARGIN) left = r.left - TIP_GAP - tw;
      top = Math.min(Math.max(r.top, TIP_MARGIN), Math.max(TIP_MARGIN, vh - TIP_MARGIN - th));
    }
    left = Math.min(Math.max(left, TIP_MARGIN), Math.max(TIP_MARGIN, vw - tw - TIP_MARGIN));
    tipEl.style.left = Math.round(left) + 'px';
    tipEl.style.top = Math.round(top) + 'px';
  }

  function tipShow(target) {
    const txt = (target.getAttribute('data-tip') || target.getAttribute('title') || '').trim();
    if (!txt) return;
    // 摘掉原生 title：系统气泡从根上不再出现；离开时在 tipHide 还原
    if (target.getAttribute('title') !== null) {
      target.dataset.tipBak = target.getAttribute('title');
      target.removeAttribute('title');
    }
    tipTarget = target;
    tipEl.textContent = txt;
    tipEl.hidden = false;
    tipEl.classList.remove('show');
    tipPlace();
    requestAnimationFrame(() => { if (tipTarget === target) tipEl.classList.add('show'); });
  }

  function tipHide() {
    clearTimeout(tipTimer);
    tipEl.classList.remove('show');
    tipEl.hidden = true;
    if (tipTarget) {
      if (tipTarget.dataset && tipTarget.dataset.tipBak !== undefined) {
        tipTarget.setAttribute('title', tipTarget.dataset.tipBak);
        delete tipTarget.dataset.tipBak;
      }
      tipTarget = null;
    }
  }

  function tipSchedule(target) {
    clearTimeout(tipTimer);
    tipHide();
    tipTimer = setTimeout(() => tipShow(target), TIP_DELAY);
  }

  document.addEventListener('mouseover', (e) => {
    if (!e.target || !e.target.closest) return;
    const t = e.target.closest('[title], [data-tip]');
    if (!t || t === tipTarget || t.disabled) return;
    tipSchedule(t);
  });
  document.addEventListener('mouseout', (e) => {
    if (!tipTarget || !e.target || !e.target.closest) return;
    if (!e.target.closest('[title], [data-tip]')) return;
    // 移入同钮内部（子元素间移动）不隐藏
    if (e.relatedTarget && tipTarget.contains(e.relatedTarget)) return;
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('[title], [data-tip]') === tipTarget) return;
    tipHide();
  });
  document.addEventListener('focusin', (e) => {
    if (!e.target || !e.target.closest) return;
    const t = e.target.closest('[title], [data-tip]');
    if (t && !t.disabled) tipSchedule(t); // 键盘导航也能看到提示（无障碍）
  });
  document.addEventListener('focusout', () => { if (tipTarget) tipHide(); });
  // 滚动/点击/窗口尺寸变化：立刻收起（capture 捕获所有容器的滚动）
  document.addEventListener('scroll', tipHide, true);
  document.addEventListener('mousedown', tipHide, true);
  window.addEventListener('resize', tipHide);
  window.addEventListener('blur', tipHide);
}

// ==================================================================
// v2.14 M3：文档版本快照 —— 历史版本面板
//   入口：树 / 列表右键「历史版本…」（普通文档分支，见 showCtxMenu）
//   契约（主进程 history/index.js，4 通道，统一 { ok, code, message, data }）：
//     history:list     { libraryId, rel }        → { rel, items:[{ id, ts, bytes }] } 倒序（新→旧，≤50）
//     history:read     { libraryId, rel, id }    → { id, text, bytes, words }
//     history:restore  { libraryId, rel, id }    → 先快照「当前磁盘内容」再写回该版本（回滚可撤）
//     history:snapshot { libraryId, rel }        → 手动对当前磁盘内容打快照
//   ★ 硬约束（本项目踩过的坑）：
//     · 本应用**只有一个共享 #modal-box**，openModal **无法嵌套**；closeModal 会清空
//       #modal-body（renderer.js:2294）→ 本面板所有 DOM 引用**一律在 openHistoryPanel()
//       内局部创建**，**不得在模块顶层缓存**（否则重开面板时引用指向已 detach 的旧节点）。
//     · 回滚二次确认 = **面板内联确认条**，**禁用 openModal 二次确认**（会拆掉本面板）。
//     · #modal-box **无 height/max-height**（styles.css:3091-3093 三档只有 width）→
//       面板自带 min-height + 内部滚动（.hist-wrap），不把弹层撑爆。
//     · diff 复用既有 lineDiff()（renderer.js:4818）+ .ai-diff-body 行样式，零新依赖、零新 ipc。
// ==================================================================

// 版本时间本地化：10-09 08:56:12（月-日 时:分:秒）
function histFmtTime(ts) {
  const d = new Date(Number(ts) || 0);
  if (!ts || isNaN(d.getTime())) return '—';
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' '
    + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
// 版本大小：KB（保留 1 位小数；<1KB 也按 KB 显示，与需求「大小 KB」一致）
function histFmtKB(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  return (n / 1024).toFixed(1) + ' KB';
}

// 打开历史版本面板（rel = 库内相对路径）。async 但**不 await openModal**（那会阻塞到对话框关闭）。
async function openHistoryPanel(rel) {
  if (!activeLibId) { toast('请先在左侧选择一个文档库', true); return; }
  const target = String(rel || '');
  if (!target) { toast('无法定位该文档', true); return; }
  const fileName = target.split('/').pop() || target;

  // ---- 面板骨架：全部局部创建（禁顶层缓存，见上方硬约束）----
  const wrap = document.createElement('div');
  wrap.className = 'hist-wrap';

  const head = document.createElement('div');
  head.className = 'hist-head';
  const note = document.createElement('div');
  note.className = 'hist-note';
  note.textContent = '自动快照：每次保存前存一份旧内容，每篇最多保留 50 份';
  const dirtyChip = document.createElement('span');
  dirtyChip.className = 'hist-dirty hidden';
  dirtyChip.textContent = '含未保存修改';
  const snapBtn = document.createElement('button');
  snapBtn.type = 'button';
  snapBtn.className = 'hist-snap';
  snapBtn.textContent = '手动打快照';
  head.appendChild(note);
  head.appendChild(dirtyChip);
  head.appendChild(snapBtn);

  const listBox = document.createElement('div');
  listBox.className = 'hist-list';

  const mainEl = document.createElement('div');
  mainEl.className = 'hist-main';
  const diffHeadEl = document.createElement('div');
  diffHeadEl.className = 'hist-diff-head';
  diffHeadEl.textContent = '选择左侧任一版本查看差异';
  const diffEl = document.createElement('div');
  diffEl.className = 'ai-diff-body hist-diff'; // 复用 .ai-diff-body 的行样式（.dl/.add/.del/.same）
  mainEl.appendChild(diffHeadEl);
  mainEl.appendChild(diffEl);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'hist-actions';
  const rollbackBtn = document.createElement('button');
  rollbackBtn.type = 'button';
  rollbackBtn.className = 'hist-rollback btn-danger-text hidden'; // 危险色：走既有 .btn-danger-text（--danger）
  rollbackBtn.textContent = '回滚到此版本';
  actionsEl.appendChild(rollbackBtn);

  // 内联确认条（替代「二次 openModal」——单弹层不可嵌套）
  const confirmEl = document.createElement('div');
  confirmEl.className = 'hist-confirm hidden';
  const confirmText = document.createElement('span');
  confirmText.className = 'hist-confirm-text';
  const confirmYes = document.createElement('button');
  confirmYes.type = 'button';
  confirmYes.className = 'primary';
  confirmYes.textContent = '确认回滚';
  const confirmNo = document.createElement('button');
  confirmNo.type = 'button';
  confirmNo.textContent = '取消';
  confirmEl.appendChild(confirmText);
  confirmEl.appendChild(confirmYes);
  confirmEl.appendChild(confirmNo);

  wrap.appendChild(head);
  wrap.appendChild(listBox);
  wrap.appendChild(mainEl);
  wrap.appendChild(actionsEl);
  wrap.appendChild(confirmEl);

  // ---- 局部状态（闭包内，随面板销毁）----
  const st = { items: [], selId: null, curText: '', curUnsaved: false, busy: false };

  // 「当前」侧文本：编辑态且正打开该文档 → 用编辑器内容（含未保存改动）；否则读盘
  async function readCurrent() {
    if (currentRel === target && isWritable()) {
      st.curText = String(editorEl.value == null ? '' : editorEl.value);
      st.curUnsaved = !!dirty;
    } else {
      let raw = '';
      if (typeof window.api.readFile === 'function') {
        const r = await window.api.readFile(target);
        if (r && r.ok) raw = String(r.raw == null ? '' : r.raw);
      }
      st.curText = raw;
      st.curUnsaved = false;
    }
    dirtyChip.classList.toggle('hidden', !st.curUnsaved);
  }

  function renderEmpty() {
    listBox.innerHTML = '';
    const em = document.createElement('div');
    em.className = 'hist-empty';
    em.textContent = '暂无历史版本（保存修改后会自动生成）';
    listBox.appendChild(em);
  }

  function renderList() {
    listBox.innerHTML = '';
    if (!st.items.length) { renderEmpty(); return; }
    st.items.forEach((it, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hist-item' + (it.id === st.selId ? ' is-active' : '');
      if (it.id === st.selId) btn.setAttribute('aria-current', 'true');
      const top = document.createElement('div');
      top.className = 'hist-item-top';
      const tm = document.createElement('span');
      tm.className = 'hist-item-time';
      tm.textContent = histFmtTime(it.ts);
      top.appendChild(tm);
      if (i === 0) { // 倒序 → 第一条 = 最新
        const bd = document.createElement('span');
        bd.className = 'hist-item-badge';
        bd.textContent = '最新';
        top.appendChild(bd);
      }
      const meta = document.createElement('div');
      meta.className = 'hist-item-meta';
      meta.textContent = histFmtKB(it.bytes);
      btn.appendChild(top);
      btn.appendChild(meta);
      btn.addEventListener('click', () => { selectVersion(it.id); });
      listBox.appendChild(btn);
    });
  }

  function syncFooter() {
    confirmEl.classList.add('hidden');
    const has = !!st.selId && st.items.some((x) => x.id === st.selId);
    actionsEl.classList.toggle('hidden', !has);
    rollbackBtn.classList.toggle('hidden', !has);
  }

  // 渲染 diff：lineDiff(当前, 该版本) → del=当前独有、add=该版本独有
  async function renderDiff() {
    const it = st.items.find((x) => x.id === st.selId);
    if (!it) {
      diffHeadEl.textContent = '选择左侧任一版本查看差异';
      diffEl.innerHTML = '';
      return;
    }
    if (typeof window.api.historyRead !== 'function') {
      diffHeadEl.textContent = '历史版本功能尚未就绪';
      diffEl.innerHTML = '';
      return;
    }
    const r = await window.api.historyRead({ libraryId: activeLibId, rel: target, id: it.id });
    if (!r || !r.ok || !r.data) {
      diffHeadEl.textContent = '读取该版本失败' + (r && r.message ? '：' + r.message : '');
      diffEl.innerHTML = '';
      return;
    }
    const verText = String(r.data.text == null ? '' : r.data.text);
    diffHeadEl.textContent = '对比方向：当前 → ' + histFmtTime(it.ts)
      + '（回滚目标）　·　− 当前独有（回滚后消失）　+ 该版本独有（回滚后恢复）';
    const rows = lineDiff(st.curText, verText); // 复用既有行级 LCS diff
    diffEl.innerHTML = '';
    for (const row of rows) {
      const dl = document.createElement('div');
      dl.className = 'dl ' + row.t;
      dl.textContent = (row.t === 'add' ? '+ ' : row.t === 'del' ? '− ' : '  ') + row.s;
      diffEl.appendChild(dl);
    }
  }

  async function selectVersion(id) {
    st.selId = id;
    renderList();
    await renderDiff();
    syncFooter();
  }

  async function refreshList() {
    if (typeof window.api.historyList !== 'function') {
      st.items = [];
      st.selId = null;
      renderList();
      await renderDiff();
      syncFooter();
      return;
    }
    const r = await window.api.historyList({ libraryId: activeLibId, rel: target });
    st.items = (r && r.ok && r.data && Array.isArray(r.data.items)) ? r.data.items.slice() : [];
    if (!st.items.some((x) => x.id === st.selId)) st.selId = st.items.length ? st.items[0].id : null;
    renderList();
    await renderDiff();
    syncFooter();
  }

  snapBtn.addEventListener('click', async () => {
    if (st.busy) return;
    st.busy = true;
    snapBtn.disabled = true;
    try {
      if (typeof window.api.historySnapshot !== 'function') { toast('历史版本功能尚未就绪', true); return; }
      const r = await window.api.historySnapshot({ libraryId: activeLibId, rel: target });
      if (!r || !r.ok) { toast((r && r.message) || '创建快照失败', true); return; }
      toast('已创建快照');
      await readCurrent();
      await refreshList();
    } finally {
      st.busy = false;
      snapBtn.disabled = false;
    }
  });

  rollbackBtn.addEventListener('click', () => {
    const it = st.items.find((x) => x.id === st.selId);
    if (!it) return;
    confirmText.textContent = '确认回滚到 ' + histFmtTime(it.ts)
      + '？回滚前会先把当前内容也存一份快照，可再撤回。';
    actionsEl.classList.add('hidden');
    confirmEl.classList.remove('hidden');
  });

  confirmNo.addEventListener('click', () => {
    confirmEl.classList.add('hidden');
    actionsEl.classList.remove('hidden');
  });

  confirmYes.addEventListener('click', async () => {
    const it = st.items.find((x) => x.id === st.selId);
    if (!it || st.busy) return;
    st.busy = true;
    confirmYes.disabled = true;
    try {
      if (typeof window.api.historyRestore !== 'function') { toast('历史版本功能尚未就绪', true); return; }
      const r = await window.api.historyRestore({ libraryId: activeLibId, rel: target, id: it.id });
      if (!r || !r.ok) { toast((r && r.message) || '回滚失败', true); return; }
      // 刷新文档视图：若回滚的正是当前文档，openFile 会因 rel 相同而短路（不重读）→ 先归位再走标准链路
      if (currentRel === target) { currentRel = null; dirty = false; }
      await openFile(target);
      toast('已回滚到 ' + histFmtTime(it.ts));
      await readCurrent();
      await refreshList();
    } finally {
      st.busy = false;
      confirmYes.disabled = false;
    }
  });

  // 打开弹层（**不 await**：await 会一直等到对话框关闭，后面的加载永不执行）
  openModal({ title: '历史版本 · ' + fileName, size: 'l', body: wrap, hideOk: true });
  await readCurrent();
  await refreshList();
}

/* V3_DIFF_BEGIN */
// ==================================================================
// v3.0 批 8b（REQ-2402 / D-67）：两版对比 —— 行级 LCS + 行内字符级 LCS
//   D-67 拍板口径：
//     ① 先做**行级** LCS 找改动行（复用既有 lineDiff()，禁第二套行级实现、禁引 jsdiff）
//     ② 对每个「改动行对」再做**字符级** LCS 高亮；**中文按字符切（码点级），不按词切**
//     ③ 纯新增 / 纯删除行整行单色；改动行两侧各自行内双色
//   本区**零 DOM / 零 IPC / 零 fs / 零 require**（门禁 _check_v3_diff.js 抽取后 new Function 直跑）。
//   ★ 依赖注入式复用：lineDiff 是本文件模块作用域的函数声明（函数提升），区内直接调用 ——
//     这不是「第二套 LCS」，而是把行级真源共享给对齐层（门禁 A22 钉「全仓只有一份 lineDiff」）。
//   不做：三方合并、词级切分、语法高亮（D-67 明确排除）。
// ==================================================================
const V3_DIFF_MAX_CHARS = 2000; // 单行字符级 LCS 上限（超限退化整行替换，不赌 O(n·m) 卡死 UI）

// 相邻同类片段合并：DOM 节点数 = 片段数（不合并会「一个字一个 span」，几万字直接拖死渲染）
function mergeParts(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    const last = out[out.length - 1];
    if (last && last.t === p.t) last.s += p.s;
    else out.push({ t: p.t, s: p.s });
  }
  return out;
}

// 字符级 LCS：按**码点**切（Array.from —— 代理对不被劈开，中文一字一元素 = 「按字符不按词」）
//   返回 { parts:[{ t:'same'|'del'|'add', s }], degraded }；del = 仅 A 有，add = 仅 B 有
function diffChars(a, b) {
  const A = Array.from(String(a == null ? '' : a));
  const B = Array.from(String(b == null ? '' : b));
  if (A.length > V3_DIFF_MAX_CHARS || B.length > V3_DIFF_MAX_CHARS) {
    // 超长行：不赌性能，整行替换（degraded 由 UI 提示「该行过长，按整行替换显示」）
    return { parts: [{ t: 'del', s: A.join('') }, { t: 'add', s: B.join('') }], degraded: true };
  }
  const n = A.length, m = B.length;
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const raw = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { raw.push({ t: 'same', s: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { raw.push({ t: 'del', s: A[i] }); i++; }
    else { raw.push({ t: 'add', s: B[j] }); j++; }
  }
  while (i < n) raw.push({ t: 'del', s: A[i++] });
  while (j < m) raw.push({ t: 'add', s: B[j++] });
  return { parts: mergeParts(raw), degraded: false };
}

// 行级结果 → 两侧对齐行。row 形状：
//   same { kind, aNo, bNo, aText, bText, parts:null }
//   mod  { kind, aNo, bNo, aText, bText, parts, degraded }   ← 两侧都有、行内有字符级高亮
//   del  { kind, aNo, bNo:null, aText, bText:'' }            ← 只 A 有
//   add  { kind, aNo:null, bNo, aText:'', bText }
// 行号口径：两侧**各自**从 1 起计（mod 行两侧各占一个号；缺失侧为 null —— 不许假装对齐）
function pairDiffRows(rows) {
  const src = Array.isArray(rows) ? rows : [];
  const out = [];
  let aNo = 0, bNo = 0;
  let k = 0;
  while (k < src.length) {
    const cur = src[k] || { t: 'same', s: '' };
    if (cur.t === 'same') {
      aNo += 1; bNo += 1;
      const s0 = String(cur.s == null ? '' : cur.s);
      out.push({ kind: 'same', aNo: aNo, bNo: bNo, aText: s0, bText: s0, parts: null, degraded: false });
      k++;
      continue;
    }
    // 改动段：连续 del / add 先收齐，再按序配对成「改动行」，余下的才是纯增 / 纯删
    const dels = [], adds = [];
    while (k < src.length && src[k] && src[k].t !== 'same') {
      if (src[k].t === 'del') dels.push(String(src[k].s == null ? '' : src[k].s));
      else adds.push(String(src[k].s == null ? '' : src[k].s));
      k++;
    }
    const pairN = Math.min(dels.length, adds.length);
    for (let x = 0; x < pairN; x++) {
      aNo++; bNo++;
      const ch = diffChars(dels[x], adds[x]);
      out.push({ kind: 'mod', aNo: aNo, bNo: bNo, aText: dels[x], bText: adds[x], parts: ch.parts, degraded: ch.degraded });
    }
    for (let x = pairN; x < dels.length; x++) {
      aNo++;
      out.push({ kind: 'del', aNo: aNo, bNo: null, aText: dels[x], bText: '', parts: null, degraded: false });
    }
    for (let x = pairN; x < adds.length; x++) {
      bNo++;
      out.push({ kind: 'add', aNo: null, bNo: bNo, aText: '', bText: adds[x], parts: null, degraded: false });
    }
  }
  return out;
}

// 文本 → 对齐行（唯一入口：行级 LCS 走既有 lineDiff，不在这里重写一遍）
function diffTextAligned(aText, bText) {
  return pairDiffRows(lineDiff(aText, bText));
}

// 统计（表头文案用；degraded > 0 时 UI 要提示「部分超长行按整行替换显示」）
function diffStatOf(rows) {
  const st = { same: 0, mod: 0, add: 0, del: 0, degraded: 0 };
  const list = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < list.length; i++) {
    const r = list[i];
    if (r && Object.prototype.hasOwnProperty.call(st, r.kind)) st[r.kind] += 1;
    if (r && r.degraded) st.degraded += 1;
  }
  return st;
}
/* V3_DIFF_END */

/* V3_TABLE_BEGIN */
// ==================================================================
// v3.0 批 8b（REQ-2403 前半 / D-66）：md 表格 ↔ 网格（简单网格编辑的纯函数层）
//   口径：
//     ① 表格起始行判定与导出侧 office/mdblocks.TBL_START / isTableSep **同形**：行首（可前置空白）
//        为 `|`，且第二行必须是 `| --- |` 分隔行 —— 不满足就当普通段落（宁可少认，不猜）。
//     ② 单元格内 `\|` 是转义（与 mdblocks.splitRow 同一规则；反斜杠本身不转义）。
//     ③ 网格一律矩形（渲染前按最大列数补空串）；**只处理一张表**（D-66 单表口径，多表不合并）。
//     ④ 与 xlsx 的关系（UI 文案已写明）：md → xlsx 每表一个工作表；xlsx → md 只取第一个工作表。
//   本区零 DOM / 零 IPC / 零 fs：门禁 _check_v3_table.js 抽取后 new Function 直跑。
//   不做（D-66 排除）：公式、单元格样式、合并单元格、多 sheet 切换。
// ==================================================================
const TBL_SEP_CELL = ' --- ';

// 单元格 → md 片段：换行压成空格（否则一行数据变两行、表格散架）+ 管道符转义（否则多裂一列）
function tblEscCell(v) {
  return String(v == null ? '' : v).replace(/\r?\n/g, ' ').trim().replace(/\|/g, '\\|');
}

// md 行 → 单元格数组（按未转义 `|` 切，去掉首尾空段，`\|` 还原成 |）
function tblSplitRow(line) {
  const s = String(line == null ? '' : line).trim();
  const body = s.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') { cur += '|'; i++; continue; }
    if (ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

// 单元格数组 → md 行
function tblJoinRow(cells) {
  const list = (Array.isArray(cells) ? cells : []).map((c) => tblEscCell(c));
  return '| ' + list.join(' | ') + ' |';
}

// 分隔行判定（与 office/mdblocks.isTableSep 同规则，两处必须同形）
function tblIsSep(line) {
  const s = String(line == null ? '' : line);
  return /^\s*\|?[\s:-]*-[\s:-]*\|/.test(s) && /^\s*\|?[\s:|-]+\|?\s*$/.test(s);
}

// 网格归一为矩形（空网格 → 1×1，保证渲染结果永远是合法表格）
function tblNorm(rows) {
  const src = (Array.isArray(rows) && rows.length) ? rows : [['']];
  let w = 1;
  for (let i = 0; i < src.length; i++) {
    const n = Array.isArray(src[i]) ? src[i].length : 1;
    if (n > w) w = n;
  }
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const a = Array.isArray(src[i]) ? src[i].slice() : [src[i]];
    while (a.length < w) a.push('');
    const line = [];
    for (let j = 0; j < a.length; j++) line.push(String(a[j] == null ? '' : a[j]));
    out.push(line);
  }
  return out;
}

// 网格 → md 表格文本（第 0 行当表头，分隔行由渲染时生成，不进数据）
function tblRender(rows) {
  const g = tblNorm(rows);
  const w = (g[0] || []).length || 1;
  const out = [tblJoinRow(g[0] || [''])];
  const sep = [];
  for (let i = 0; i < w; i++) sep.push(TBL_SEP_CELL);
  out.push('|' + sep.join('|') + '|');
  for (let i = 1; i < g.length; i++) out.push(tblJoinRow(g[i]));
  return out.join('\n');
}

// 全文里所有表格块（rows 已归一为矩形）
function tblFindAll(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    if (/^\s*\|/.test(lines[i]) && i + 1 < lines.length && tblIsSep(lines[i + 1])) {
      const start = i;
      const rows = [tblSplitRow(lines[i])];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(tblSplitRow(lines[i])); i++; }
      out.push({ start: start, end: i - 1, rows: tblNorm(rows) });
      continue;
    }
    i++;
  }
  return out;
}

// 光标所在的那一张表（**只给一张**：D-66 不合并多表；不在表内 → ok:false，不跨表猜）
function tblFindAt(text, lineIdx) {
  const all = tblFindAll(text);
  const ln = Number(lineIdx);
  for (let i = 0; i < all.length; i++) {
    const b = all[i];
    if (ln >= b.start && ln <= b.end) return { ok: true, start: b.start, end: b.end, rows: b.rows };
  }
  return { ok: false, reason: 'none', start: -1, end: -1, rows: [] };
}

// 用新网格替换 [start, end] 行区间；**只动这几行**，其余行逐字不变；保留原文换行符（CRLF 不被洗成 LF）
function tblReplaceInText(text, start, end, rows) {
  const src = String(text == null ? '' : text);
  const eol = /\r\n/.test(src) ? '\r\n' : '\n';
  const lines = src.split(/\r?\n/);
  const block = tblRender(rows).split('\n');
  const s = Math.max(0, Math.min(Number(start) || 0, lines.length));
  const e = Math.max(s, Math.min(Number(end) || 0, lines.length - 1));
  return lines.slice(0, s).concat(block, lines.slice(e + 1)).join(eol);
}

// ---- 网格编辑（全部返回新网格，绝不改入参：面板取消时原表格必须原样）----
function tblSetCell(rows, r, c, v) {
  const g = tblNorm(rows);
  const ri = Number(r), ci = Number(c);
  if (g[ri] && ci >= 0 && ci < g[ri].length) g[ri][ci] = String(v == null ? '' : v);
  return g;
}
function tblInsertRow(rows, at) {
  const g = tblNorm(rows);
  const w = (g[0] || []).length || 1;
  const n = Number.isFinite(Number(at)) ? Number(at) : 1;
  const i = Math.max(1, Math.min(n, g.length)); // 表头恒在第 0 行：插入位置不得越过它
  const blank = [];
  for (let k = 0; k < w; k++) blank.push('');
  g.splice(i, 0, blank);
  return g;
}
function tblDelRow(rows, at) {
  const g = tblNorm(rows);
  if (g.length <= 1) return g; // 只剩表头时不再删（0 行表不是表格）
  const n = Number.isFinite(Number(at)) ? Number(at) : 1;
  g.splice(Math.max(1, Math.min(n, g.length - 1)), 1);
  return g;
}
function tblInsertCol(rows, at) {
  const g = tblNorm(rows);
  const w = (g[0] || []).length || 1;
  const n = Number.isFinite(Number(at)) ? Number(at) : w;
  const i = Math.max(0, Math.min(n, w));
  for (let k = 0; k < g.length; k++) g[k].splice(i, 0, '');
  return g;
}
function tblDelCol(rows, at) {
  const g = tblNorm(rows);
  const w = (g[0] || []).length || 1;
  if (w <= 1) return g; // 至少留一列
  const n = Number.isFinite(Number(at)) ? Number(at) : w - 1;
  const i = Math.max(0, Math.min(n, w - 1));
  for (let k = 0; k < g.length; k++) g[k].splice(i, 1);
  return g;
}
/* V3_TABLE_END */

/* V3_DIFF_UI_BEGIN */
// ==================================================================
// v3.0 批 8b（REQ-2402）：版本对比面板 —— 选两版 → 并排 diff
//   入口：文档右键「版本对比…」（showCtxMenu 的 node.rel 分支）
//   ★ 与历史版本面板同源的硬约束（踩过的坑，别重犯）：
//     · 本应用只有**一个共享 #modal-box**，openModal 无法嵌套；closeModal 会清空 #modal-body
//       → 面板所有 DOM 引用一律在 openDiffPanel() 内局部创建，**不得在模块顶层缓存**
//     · 版本列表复用既有 history:list（倒序 ≤50），读文本复用 history:read
//       → **零新 IPC**，main.js 的 handle 计数保持 33
//   ★ 对比方向：A = 旧版（左），B = 新版（右）；行内高亮 del 画在 A 侧、add 画在 B 侧
// ==================================================================
async function openDiffPanel(rel) {
  if (!activeLibId) { toast('请先在左侧选择一个文档库', true); return; }
  const target = String(rel || '');
  if (!target) { toast('无法定位该文档', true); return; }
  if (typeof window.api.historyList !== 'function') { toast('历史版本功能尚未就绪', true); return; }
  const fileName = target.split('/').pop() || target;
  const CUR = '__cur__'; // 「当前内容」选项值（含未保存改动）

  const wrap = document.createElement('div');
  wrap.className = 'v3diff-wrap';

  const head = document.createElement('div');
  head.className = 'v3diff-head';

  function mkSide(caption) {
    const box = document.createElement('label');
    box.className = 'v3diff-side';
    const cap = document.createElement('span');
    cap.className = 'v3diff-cap';
    cap.textContent = caption;
    const sel = document.createElement('select');
    sel.className = 'v3diff-sel';
    box.appendChild(cap);
    box.appendChild(sel);
    head.appendChild(box);
    return sel;
  }
  const selA = mkSide('旧版 A');
  const selB = mkSide('新版 B');

  const statEl = document.createElement('div');
  statEl.className = 'v3diff-stat';
  const body = document.createElement('div');
  body.className = 'v3diff-body';
  const note = document.createElement('div');
  note.className = 'v3diff-note';
  note.textContent = '对比口径：行级 LCS 找改动行，改动行再做行内字符级高亮（中文按字符切）；'
    + '删除只画在左栏、新增只画在右栏；两侧行号各自独立';

  wrap.appendChild(head);
  wrap.appendChild(statEl);
  wrap.appendChild(body);
  wrap.appendChild(note);

  const st = { items: [], aId: CUR, bId: CUR, aText: '', bText: '' };

  // 单侧取文本：「当前内容」＝编辑器现值（含未保存改动）或读盘；其余＝history:read
  async function readSide(id) {
    if (id === CUR) {
      if (currentRel === target && isWritable() && !editorEl.classList.contains('hidden')) {
        return String(editorEl.value == null ? '' : editorEl.value);
      }
      if (typeof window.api.readFile !== 'function') return '';
      const r = await window.api.readFile(target);
      return (r && r.ok) ? String(r.raw == null ? '' : r.raw) : '';
    }
    const rv = await window.api.historyRead({ libraryId: activeLibId, rel: target, id: id });
    return (rv && rv.ok && rv.data) ? String(rv.data.text == null ? '' : rv.data.text) : '';
  }

  function fillSelect(sel, cur) {
    sel.innerHTML = '';
    const o0 = document.createElement('option');
    o0.value = CUR;
    o0.textContent = '当前内容';
    sel.appendChild(o0);
    st.items.forEach((it) => {
      const o = document.createElement('option');
      o.value = it.id;
      o.textContent = histFmtTime(it.ts) + ' · ' + histFmtKB(it.bytes);
      sel.appendChild(o);
    });
    sel.value = cur;
    if (!sel.value) sel.value = CUR; // 目标版本已不存在（被裁剪）→ 回落「当前内容」，不留空选
  }

  function addPart(parent, text, cls) {
    if (!text) return;
    const sp = document.createElement('span');
    sp.className = 'v3diff-part ' + cls;
    sp.textContent = text;
    parent.appendChild(sp);
  }

  function renderRows() {
    const rows = diffTextAligned(st.aText, st.bText);
    const stt = diffStatOf(rows);
    statEl.textContent = '改动 ' + stt.mod + ' 行 · 新增 ' + stt.add + ' 行 · 删除 ' + stt.del
      + ' 行 · 相同 ' + stt.same + ' 行'
      + (stt.degraded ? '　·　' + stt.degraded + ' 行过长，按整行替换显示' : '');
    body.innerHTML = '';
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'v3diff-row is-' + row.kind;
      const noA = document.createElement('span');
      noA.className = 'v3diff-no';
      noA.textContent = row.aNo == null ? '' : String(row.aNo);
      const cellA = document.createElement('span');
      cellA.className = 'v3diff-cell v3diff-a';
      const noB = document.createElement('span');
      noB.className = 'v3diff-no';
      noB.textContent = row.bNo == null ? '' : String(row.bNo);
      const cellB = document.createElement('span');
      cellB.className = 'v3diff-cell v3diff-b';
      if (row.kind === 'mod') {
        // 行内字符级：A 侧只画 same/del，B 侧只画 same/add（对侧片段不重复画）
        for (const p of (row.parts || [])) {
          if (p.t !== 'add') addPart(cellA, p.s, p.t === 'del' ? 'del' : 'same');
          if (p.t !== 'del') addPart(cellB, p.s, p.t === 'add' ? 'add' : 'same');
        }
      } else {
        cellA.textContent = row.aText;
        cellB.textContent = row.bText;
      }
      line.appendChild(noA);
      line.appendChild(cellA);
      line.appendChild(noB);
      line.appendChild(cellB);
      body.appendChild(line);
    }
  }

  async function load() {
    st.aText = await readSide(st.aId);
    st.bText = await readSide(st.bId);
    renderRows();
  }

  function onPick() {
    st.aId = selA.value;
    st.bId = selB.value;
    load();
  }
  selA.addEventListener('change', onPick);
  selB.addEventListener('change', onPick);

  // 打开弹层（**不 await**：await 会一直等到对话框关闭，后面的加载永不执行）
  openModal({ title: '版本对比 · ' + fileName, size: 'l', body: wrap, hideOk: true });

  const r = await window.api.historyList({ libraryId: activeLibId, rel: target });
  st.items = (r && r.ok && r.data && Array.isArray(r.data.items)) ? r.data.items.slice() : [];
  // 默认方向：A = 最新快照（一次保存前的样子），B = 当前内容 —— 即「这次改了什么」
  st.aId = st.items.length ? st.items[0].id : CUR;
  st.bId = CUR;
  fillSelect(selA, st.aId);
  fillSelect(selB, st.bId);
  await load();
}
/* V3_DIFF_UI_END */

/* V3_TABLE_UI_BEGIN */
// ==================================================================
// v3.0 批 8b（REQ-2403 前半 / D-66）：表格网格编辑面板
//   入口：编辑态右键「编辑表格…」（光标须在表格内），见 showCtxMenu 的 editor-ai 分支
//   能力边界（D-66 拍板）：改值 / 增删行 / 增删列 / 写回正文；
//     **不做**公式解析、单元格样式、合并单元格、多 sheet 切换。
//   与 xlsx 的关系（面板里明写，门禁 D5 钉住）：
//     md → xlsx 每张表一个工作表；xlsx → md 只取**第一个工作表**（多表不合并，但导入时进降级清单告知）。
//   ★ 写回→落盘：本面板只改正文 + markDirty()，绝不直接写盘（不新开桥，落盘仍走既有 save()）
// ==================================================================
async function openTablePanel() {
  if (!isWritable()) { toast('阅读态不能编辑表格，切到编辑态再试', true); return; }
  if (!wysGuard('表格编辑')) return; // v3.1：表格写回走源码，WYSIWYG 档拦截
  if (!currentRel) { toast('请先打开一篇文档', true); return; }
  const text = String(editorEl.value == null ? '' : editorEl.value);
  const line = cm ? cm.getCursor().line : 0;
  const hit = tblFindAt(text, line);
  if (!hit.ok) {
    toast('光标不在表格内（表格需以 | 开头，且第二行是 | --- | 分隔行）', true);
    return;
  }
  const st = { rows: tblNorm(hit.rows), r: 1, c: 0, start: hit.start, end: hit.end };

  const wrap = document.createElement('div');
  wrap.className = 'tbl-wrap';

  const bar = document.createElement('div');
  bar.className = 'tbl-bar';
  const gridBox = document.createElement('div');
  gridBox.className = 'tbl-grid-box';
  const note = document.createElement('div');
  note.className = 'tbl-note';
  note.textContent = '只改光标所在的那一张表：改值直接输入，增删行列按当前单元格定位；'
    + '点「写入正文」后按 Ctrl+S 保存。与 xlsx：导出时每张表一个工作表；导入 xlsx 时仅处理第一个工作表'
    + '（多表不合并；公式 / 单元格样式 / 合并单元格不在编辑范围内）';

  function mkBtn(label, title, fn, primary) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tbl-btn' + (primary ? ' primary' : '');
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('click', fn);
    bar.appendChild(b);
    return b;
  }

  function cellInput(r, c) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'tbl-cell';
    inp.value = st.rows[r][c];
    inp.setAttribute('aria-label', '第 ' + (r + 1) + ' 行第 ' + (c + 1) + ' 列');
    inp.addEventListener('focus', () => { st.r = r; st.c = c; });
    // 输入只更新内存网格，不重建 DOM（重建会丢焦点与光标位置）
    inp.addEventListener('input', () => { st.rows = tblSetCell(st.rows, r, c, inp.value); });
    return inp;
  }

  // 结构性变更（增删行列）才重建网格；重建后把焦点还给原坐标（夹到合法范围）
  function renderGrid() {
    st.rows = tblNorm(st.rows);
    const table = document.createElement('table');
    table.className = 'tbl-grid';
    const thead = document.createElement('thead');
    const trh = document.createElement('tr');
    for (let c = 0; c < st.rows[0].length; c++) {
      const th = document.createElement('th');
      th.appendChild(cellInput(0, c)); // 第 0 行 = 表头
      trh.appendChild(th);
    }
    thead.appendChild(trh);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    for (let r = 1; r < st.rows.length; r++) {
      const tr = document.createElement('tr');
      for (let c = 0; c < st.rows[r].length; c++) {
        const td = document.createElement('td');
        td.appendChild(cellInput(r, c));
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    gridBox.innerHTML = '';
    gridBox.appendChild(table);
    st.r = Math.max(0, Math.min(st.r, st.rows.length - 1));
    st.c = Math.max(0, Math.min(st.c, st.rows[0].length - 1));
    const back = gridBox.querySelectorAll('.tbl-cell')[st.r * st.rows[0].length + st.c];
    if (back && typeof back.focus === 'function') back.focus();
  }

  mkBtn('＋行', '在当前位置下方插入一行（表头之上不可插）', () => {
    st.rows = tblInsertRow(st.rows, st.r < 1 ? 1 : st.r + 1);
    renderGrid();
  });
  mkBtn('−行', '删除当前行（表头不可删）', () => {
    st.rows = tblDelRow(st.rows, st.r < 1 ? 1 : st.r);
    renderGrid();
  });
  mkBtn('＋列', '在当前位置右侧插入一列', () => {
    st.rows = tblInsertCol(st.rows, st.c + 1);
    renderGrid();
  });
  mkBtn('−列', '删除当前列（至少留一列）', () => {
    st.rows = tblDelCol(st.rows, st.c);
    renderGrid();
  });
  mkBtn('写入正文', '把网格写回文档（再按 Ctrl+S 保存）', () => {
    const next = tblReplaceInText(String(editorEl.value == null ? '' : editorEl.value), st.start, st.end, st.rows);
    editorEl.value = next; // 代理到 CodeMirror；cmSilent 抑制 change→input 桥（程序化写入）
    markDirty();           // ★ 必须显式标脏，否则用户以为改了、状态栏也不亮「未保存」
    closeModal(true);
    toast('表格已写入正文，按 Ctrl+S 保存');
  }, true);

  wrap.appendChild(bar);
  wrap.appendChild(gridBox);
  wrap.appendChild(note);

  openModal({ title: '编辑表格 · ' + (currentRel.split('/').pop() || ''), size: 'l', body: wrap, hideOk: true });
  renderGrid();
}
/* V3_TABLE_UI_END */

// ===== 启动 =====
(async function init() {
  settings = await window.api.getSettings();
  // v2.19 A 批B（④）：把既有 localStorage v1 会话历史迁入主进程（首次一次；幂等；不清源）。
  //   起早不阻塞：迁移失败/无数据都静默（.catch 已吞），不影响启动。
  aiChatLogMigrateOnce();
  // v2.19 B8-b：两 AI 开关的勾选框在**顶层脚本**按 settings 字面默认值渲染（此时 settings.aiDirectWrite /
  //   aiNetTools 均不在 :537 字面默认里 → undefined → 勾选框按「关」渲染），而磁盘真配置在此处才异步加载。
  //   加载后若不回写，磁盘 aiDirectWrite:true / aiNetTools:true 的用户重启后「显示未勾、实际开」。
  //   故在 settings 就绪后**立即重同步**两勾选框（aiDirectCb / aiNetCb 是模块级 const，init 在其后执行 → 可访问）。
  if (aiDirectCb) aiDirectCb.checked = aiDirectWriteOn();
  if (aiNetCb) aiNetCb.checked = aiNetToolsOn();
  if (settings.syntaxHelp === undefined) settings.syntaxHelp = true;
  // v2.16 M3-a：侧栏三档折叠状态归一（老配置迁移）——老用户磁盘上只有布尔 sidebarCollapsed、没有
  //   sidebarLevel。首次读到 sidebarLevel 缺失/非法时映射：sidebarCollapsed true → 2（全隐藏）、
  //   false → 0（卡片列）；再把派生量 sidebarCollapsed 回填为 (level === 2)。
  //   ★ sidebarCollapsed 这个名字必须保留（老门禁 _check_asar* 的 /sidebarCollapsed/ 依赖 main.js，
  //     渲染层这行派生赋值保证内存态自洽；真正写盘由 toggleSidebar 的 persist 落两键）。
  if (settings.sidebarLevel !== 0 && settings.sidebarLevel !== 1 && settings.sidebarLevel !== 2) {
    settings.sidebarLevel = settings.sidebarCollapsed ? 2 : 0;
  }
  settings.sidebarCollapsed = settings.sidebarLevel === 2;
  // v2.18 M1：rail 当前功能标签归一（缺失/空/非空非法值 → 'docs'）——白名单取自 RAIL_TABS（本文件 rail 段，
  //   模块级 const，init() 在其后执行故已初始化）；M2 新增 tab 后自动纳入，无需改此处。旧数据无需迁移。
  if (!RAIL_TABS.some((t) => t.id === settings.sideTab)) settings.sideTab = 'docs';
  // v3.0 T-03：场景 override 归一（形状守卫 + 逐键白名单，只存合法 diff）——有变化才写盘。
  //   ★ 写盘必须走 persist()（合并去抖，禁第二 saveTimer，_check_v219_b8.js:69 反向钉）。
  if (normalizeSceneOverrides()) persist({ sceneOverrides: settings.sceneOverrides });
  // v3.0 批 10（REQ-3003）：自建场景归一 + 库引用兜底（场景被外部删掉 / 手改 settings 时库回落 daily）。
  //   两处归一都有变化才一起落盘（persist 合并去抖，仍是唯一写盘通道）。
  {
    const usChanged = normalizeUserScenes();
    const orphan = relinkOrphanLibScenes();
    if (usChanged || orphan.changed) persist({ userScenes: settings.userScenes, libraries: orphan.libraries });
  }
  // v2.2 主进程通知（userData 迁移回退等）→ toast
  try { window.api.onAppNotice((msg) => toast(msg, true)); } catch (_) {}
  applyTheme();
  applyTypography();
  applyFontSlots();
  applyReading();
  // 兼容旧数据：非编辑模式不应残留打字机开关（静默归一，不弹 toast）
  mode = normalizeMode(settings.mode);
  if (!isRichEdit() && settings.typewriter) {
    settings.typewriter = false;
    persist({ typewriter: false });
  }
  syncModeSeg(mode); // v2.3 B8：分段滑块落位（重开无动画，§15.4.2）
  btnSave.classList.toggle('hidden', !isWritable());
  editorEl.classList.toggle('hidden', !isWritable());
  syncReaderChrome(); // v2.16 M4-1b：启动即按 mode 落「阅读态零 chrome」初态
  syncSelbar();       // v2.16 M4-2：启动即落选区浮条初态（默认隐藏）
  applyReducedMotion(); // v2.3：减弱动效闸（手动开=强制，手动关=跟随系统，启动读一次系统值）
  applyPreview(); // v2.2 #8：按记忆恢复编辑同步预览（窗宽允许时；阅读态隐藏）
  syncStatusButtons();
  // v2.2 #9：状态栏日历时钟（30s 轮询，分钟变化才写 DOM）
  updateClock();
  setInterval(updateClock, 30000);
  // 无干扰状态恢复（启动静默进入，不弹 toast）
  if (settings.zen) enterZen(true);
  // v2.4 C1–C3：收纳状态恢复（旧 #fab 初始化已随 v2.16 M5-a 退役移除）
  applyCollapse();
  // v2.18 M9（V18-10）：悬浮球初始化 —— 本体显隐（settings.bubbleOn，默认开）+ 位置记忆 + AI 栏内缩
  applyBubble();
  applyTopbarCompact(); // v2.5 R1：顶栏次级控件收纳恢复
  // v2.16 M5-b1：AI 一等栏三态恢复（settings.aiPaneState；缺省回落 'expanded'）
  applyAiPaneState();
  // v2.16 M5-b1 C3：展开宽恢复（settings.aiPaneW）+ 窄窗保护首判
  applyAiPaneW();
  applyAiNarrow();
  // v3.1 批次三 REQ #14②：AI 面板位置恢复（settings.aiPaneSide；缺省回落 'right'）
  applyAiPaneSide();

  try {
    templates = (await window.api.listTemplates()) || [];
  } catch {
    templates = [];
  }

  await loadLibraries();
  // v3.0 批 6a：八值视图全部可恢复（tree / list / diary / note / meeting / todo / outline / cardwall）
  // v3.0 批 6a：八值视图全部可恢复（tree / list / diary / note / meeting / todo / outline / cardwall）
  view = ['list', 'diary', 'note', 'meeting', 'todo', 'outline', 'cardwall', 'rel', 'writing', 'studio'].includes(settings.sidebarView) ? settings.sidebarView : 'tree'; // v2.4 F1 日记可恢复；v2.8 #4 待办可恢复；v2.9 P2 摘抄 / 会议可恢复；批 6a 大纲 / 卡片墙、批 6b 关系图、批 6c 写作台、v3.1 #12 创作工作台可恢复
  setView(view);

  await refresh();
  renderDateFilter(); // v2.2 #9：日期过滤 chip 状态恢复
  refreshSyncBar(); // 云同步状态条（§3.1 触发时机：应用启动）
  loadAiConfig(); // v2.7 R2：AI 配置（不 await，不拖首屏；打开对话框时会再拉一次）
  refreshBackground(); // v2.2 #7：阅读背景（异步载入图片数据后落层）
  autoExpandRootDirs();
  renderTree();
  // v2.9 P3（§E2 启动恢复）：恢复到类型视图时，右侧同屏恢复该类型总览页 → 补开初始文档传
  // keepOverview，不触发「总览让位」；随后由 updateOverview() 统一收口。
  if (flatFiles.length) await openFile(resolveInitialFile(), true);
  else if (!activeLibId) {
    // v2.16 M2-b2b：空态提示从路径行搬到库选择器 title（同一文案，去处改为「顶栏＋库」）
    libSelect.title = '还没有文档库：点顶栏「＋库」选择一个文件夹开始';
  }
  // 双栏断点复核：启动时阅读区不足 824px 则静默降级（不弹 toast），拉宽后不自动恢复
  if (settings.columns === 2 && !columnsAvailable()) {
    settings.columns = 1;
    persist({ columns: 1 });
    applyColumns();
  }
  // v2.6 R13 ⑤：启动首帧进场——整窗 300ms 淡入一次；reduced-motion 全局闸自动覆盖为 0s
  document.body.classList.add('boot-enter');
  document.body.addEventListener('animationend', function h(e) {
    if (e.target === document.body && e.animationName === 'boot-in') {
      document.body.classList.remove('boot-enter');
      document.body.removeEventListener('animationend', h);
    }
  });
})();

/* V3_MEETING_UI_BEGIN */
// ==================================================================
// v3.0 批 8c（REQ-2401）：会议纪要「抽取行动项」入口
//   入口：文档右键「抽取行动项…」（showCtxMenu 的 node.rel 分支，紧随「版本对比…」）
//
// ★ 链路（零新 IPC，main.js 的 handle 计数保持 33）：
//   渲染层 → 既有 ai:chat 桥（下发 glean.meeting_extract_actions）→ 模型读正文抽 items
//   → 审批卡点头（sideEffect=write，走既有审批链）→ 主进程工具只往「## 待办」小节末尾追加
//   → 这里刷新待办视图（会议行动项汇总 / 待办视图跟着变）
//
// ★ 行动项**不做卡片**：落地形态是 todos 表的行（scope=meeting_todo_section），
//   故这里不碰 CARD_TYPES / conference.cardTypes（D1/D2 反向钉咬住）。
//
// ★ 这里只负责「发起 + 收尾」：格式与追加逻辑的唯一真源在
//   tools/glean-tools.js 的 V3_MEETING 区（主进程执行，渲染层不复制第二套写法）。
// ==================================================================
const MEET_EXTRACT_TOOL = 'glean.meeting_extract_actions';

// ---- 注入接缝（走查用）：ai:chat 调用的**单点收口** ----
// ★ 为什么需要它：contextBridge 暴露的 window.api 是**深冻结**对象，页面侧给它赋新值
//   是静默 no-op（`window.api.aiChat = stub` 不报错、也不生效 —— 批 8c 走查实测踩到）。
//   这里留一层薄包装：真机行为逐字节不变，探针替换 AI_SEAMS.chat 就能记录 opts / 回假结果，
//   不必真花钱打一次模型。
const AI_SEAMS = {
  chat: function (reqId, messages, opts) { return window.api.aiChat(reqId, messages, opts); },
};

// ---- 文档类型预判（**渲染层短路用**，与主进程 meetingIsMinutes 同一组签名）----
// ★ 为什么两处都有：渲染层必须在**花 token 之前**就拒掉非会议纪要（走查 B7 钉「零 ai:chat」），
//   而主进程侧必须自己再判一次（MCP / CLI 也能直接调工具，不能信调用方）。
//   → 为此门禁 A9 钉「同一批夹具上两边判定逐例一致」、A10/A11 钉「签名正则与本句判定依据
//     在两侧**逐字节相同**」；任何一边改了另一边没改，门禁立刻红。
const MEET_MIN_TITLE_RE = /^\s*#\s+\S/m;
const MEET_MIN_PEOPLE_RE = /\|\s*参与人\s*\|/;
const MEET_MIN_LABEL_RE = /\*\*标签：\*\*\s*会议/;
const MEET_MIN_TOPIC_RE = /^#{1,6}\s*议题\s*$/m;
const MEET_MIN_CONCL_RE = /^#{1,6}\s*(结论与决议|结论|决议)\s*$/m;
const MEET_MIN_CRITERIA = '判定依据：需至少满足一项 —— ①「| 参与人 | 姓名 |」表格行；'
  + '②「**标签：** 会议…」标签行；③ 同时有「## 议题」与「## 结论与决议」小节。';

function meetingLooksLikeMinutes(raw) {
  const head = String(raw == null ? '' : raw).slice(0, 1200);
  if (!MEET_MIN_TITLE_RE.test(head)) return false;
  if (MEET_MIN_PEOPLE_RE.test(head)) return true;
  if (MEET_MIN_LABEL_RE.test(head)) return true;
  return MEET_MIN_TOPIC_RE.test(head) && MEET_MIN_CONCL_RE.test(head);
}

// ---- 交模型正文的截断（**截断必须告知**）----
// ★ 为什么渲染层也要有一份：请求由渲染层发（正文随 user 消息带上，不给模型开 read_note），
//   本地就得有这份算法；与 tools/glean-tools.js 的 V3_MEETING 区是**同一份**算法
//   （门禁 F3 拿同一批夹具逐字段同判，任一侧改了截断口径即红）。
// ★ 不许静默降级：一份长纪要的后段行动项被截掉，用户却以为「都抽过了」，这才是真正的坏。
const MEET_PROMPT_LIMIT = 12000;

function meetingPromptBody(raw, limit) {
  const src = String(raw == null ? '' : raw);
  const n = (typeof limit === 'number' && isFinite(limit) && limit > 0)
    ? Math.floor(limit) : MEET_PROMPT_LIMIT;
  const totalChars = src.length;
  if (totalChars <= n) return { text: src, truncated: false, totalChars: totalChars, limit: n };
  return { text: src.slice(0, n), truncated: true, totalChars: totalChars, limit: n };
}

async function runMeetingExtract(rel) {
  const target = String(rel || '').trim();
  if (!target) { toast('无法定位该文档', true); return; }
  // ① 先读正文 + 判类型：非会议纪要**当场拒绝**，一个 token 都不花（不进 ai:chat，走查 B7）
  //   ★ 顺序有意放在「AI 是否配置」之前 —— 「这份文档不是会议纪要」是文档自己的属性，
  //     跟 AI 配没配无关；先拒它，用户不必为了看一句「不是会议纪要」去填 Key。
  let raw = '';
  try {
    const r = await window.api.readFile(target);
    if (!r || r.ok !== true) { toast('读取失败：' + ((r && r.error) || target), true); return; }
    raw = String(r.raw == null ? '' : r.raw);
  } catch (e) {
    toast('读取失败：' + ((e && e.message) || target), true);
    return;
  }
  if (!meetingLooksLikeMinutes(raw)) {
    toast('拒绝：' + target + ' 不像会议纪要。' + MEET_MIN_CRITERIA, true);
    return;
  }
  if (!aiReady()) {
    openAiPane();
    toast('AI 未配置 —— 先在 AI 面板填 baseURL / 模型 / API Key', true);
    return;
  }
  // ② dirty 闸（与勾选回写「闸三」**同一口径**：不静默写、也不直接拒；askConfirm + save）。
  //   ★ 工具这一步会**真写盘**。若放行后只提示「你先保存」，用户一保存就把缓冲区整个覆盖磁盘
  //     —— AI 刚写的行动项**静默消失**，用户还会以为抽取失败。所以必须先把磁盘和缓冲区对齐，
  //     再发请求：这样工具写进磁盘的内容谁也覆盖不掉。
  if (currentRel === target && dirty) {
    const choice = await askConfirm('文档有未保存改动',
      '抽取行动项会写入磁盘。先保存当前改动？（不保存的话，本次写入可能被你的改动覆盖）',
      '保存并继续');
    if (choice === null) {
      toast('已取消：请先保存或放弃当前改动再抽取', true);
      return;
    }
    const saved = await save();
    if (!saved) {
      toast('保存失败，已取消抽取', true);
      return;
    }
  }
  openAiPane();
  aiToolResetRound();
  const bubble = aiAppendBubble('assistant pending', '抽取行动项…');
  aiBusyReqId = 'ai' + (++aiSeq);
  const myReqId = aiBusyReqId;   // finally 会清空 aiBusyReqId，收尾判定要先留住本次 id
  setAiBusy(true);
  let acc = '';
  aiStreamHandler = (d) => {
    if (!d || d.reqId !== aiBusyReqId) return;
    acc += d.delta || '';
    bubble.textContent = acc || '抽取行动项…';
    if (aiLogEl) aiLogEl.scrollTop = aiLogEl.scrollHeight;
  };
  aiToolAnchor = bubble;
  aiToolHandler = (d) => { if (!d || d.reqId !== aiBusyReqId) return; handleAiToolEvent(d); };

  const sys = '你是会议纪要解析器。只做两件事：从正文抽出**可执行**的行动项，然后调用工具 '
    + MEET_EXTRACT_TOOL + ' 把它们写进文档的「待办」小节。'
    + '不要输出正文、不要解释、不要客套、不要包裹代码围栏。'
    + '事项只从「结论与决议 / 讨论要点」里取，每条写成一个短祈使句；'
    + '能看出负责人就填 owner（只填人名，不要带 @），能看出日期就填 due（YYYY-MM-DD），看不出就留空。'
    + '一条都抽不出时**不要调用工具**，直接回复「没抽到行动项」。';
  // ★ 正文由渲染层随请求带上（不用给模型再开 read_note）—— 下发工具保持**恰好一只**
  //   （走查 B8 钉「tools 数组只有 glean.meeting_extract_actions，不多不少」）。
  // ★ 超长必须告知：截断写进 user 消息（让模型知道「后面还有」）+ toast 一次（让人知道）。
  const body = meetingPromptBody(raw, MEET_PROMPT_LIMIT);
  const user = '文档相对路径：' + target + '\n\n---\n\n' + body.text
    + (body.truncated
      ? '\n\n（正文已截断：本次只含前 ' + body.limit + ' 字，原文共 ' + body.totalChars
        + ' 字；缺的部分请自行打开文档核对。）'
      : '')
    + '\n\n---\n\n请从上面的纪要正文抽出行动项，然后调用工具写入（rel 用上面那个路径，items 用你抽到的数组）。';
  if (body.truncated) {
    toast('文档较长（' + body.totalChars + ' 字），本次只把前 ' + body.limit + ' 字交给 AI', true);
  }

  try {
    const res = await AI_SEAMS.chat(myReqId,
      [{ role: 'system', content: sys }, { role: 'user', content: user }],
      { enableTools: true, tools: [MEET_EXTRACT_TOOL] });
    aiStreamHandler = null;
    aiToolHandler = null;
    if (!res || !res.ok) {
      bubble.className = 'ai-msg error';
      bubble.textContent = (res && res.error) || '抽取失败';
      return;
    }
    bubble.className = 'ai-msg assistant';
    bubble.textContent = res.text || acc || '（模型没有给出说明；看上面的工具卡）';
    // 工具真写过盘 → 清缓存重拉，会议面板 / 待办视图立刻反映新行动项
    reportTodoCache = { at: 0, items: [] };
    await loadReportTodos(true);
    if (settings.sideTab === 'meetings') { try { renderMeetingsPane(); } catch (_) {} }
    if (settings.sideTab === 'todo') { try { await renderTodo(true); } catch (_) {} }
    // 当前打开的正是该文档 → 重读，避免旧缓冲区一保存就把工具写入的内容吃回去
    if (currentRel === target) {
      if (dirty) {
        // 兜底（上面的 dirty 闸已保证走到这里时通常 dirty=false，理论到不了）。
        // ★ 文案必须指向**真实后果**：这时磁盘已被工具改过，用户再保存就是覆盖掉本次写入。
        toast('磁盘已更新；你的编辑器还有未保存改动，保存会覆盖本次写入', true);
      } else {
        await openFile(target);
      }
    } else {
      toast('行动项已写入「## 待办」小节');
    }
  } catch (e) {
    aiStreamHandler = null;
    aiToolHandler = null;
    bubble.className = 'ai-msg error';
    bubble.textContent = '抽取失败：' + ((e && e.message) || String(e));
  } finally {
    aiStreamHandler = null;
    try { aiToolEndRound(); } catch (_) {}   // 清 handler/锚点 + 关在途审批层（与 runAi 同款收尾）
    if (aiBusyReqId === myReqId) aiBusyReqId = '';
    setAiBusy(false);
  }
}
/* V3_MEETING_UI_END */
