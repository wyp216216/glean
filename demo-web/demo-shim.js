/*
 * demo-shim.js —— Glean 静态演示版桩层（demo-web/）
 *
 * 作用：在 renderer.js 执行前铺好 window.api，让纯浏览器里的渲染层原样跑通。
 *   · 数据全部假（内存态，刷新即重置；新建/编辑/删除改内存对象）
 *   · Electron 专属能力（window 控制 / 系统框 / 通知 / 打印 / shell / 自动更新）全部哑化
 *   · 主应用文件（renderer.js / styles.css / index.html / preload.js / main.js）一律未改，
 *     本文件 + 复制资产放在 demo-web/ 下加工
 *
 * 桥面对齐（不猜形态，按 renderer 消费口径逐桥核对）：
 *   裸形态返回：getSettings / listLibraries / listTree / listExcerpts
 *   信封形态 {ok,code,message,data}：collectionsList / milestonesList / tasksList 等 management 桥
 *   信封且取 .raw：readFile；取 .html：previewFile；取 .rel：diaryEnsure
 */
(function () {
  'use strict';

  // ===== 假文件系统 =====
  const FILES = [
    {
      rel: '摘抄/晨间随笔.md', title: '晨间随笔', author: '林深', date: '2026-10-23', type: 'list', book: '晨间随笔集',
      words: 380,
      body:
`# 晨间随笔

今天比平时早起了二十分钟。窗外的光还带着一点青，城市像是刚醒。

> 写作这件事，难的从来不是下笔，而是允许自己写得很烂。

## 几个念头

- 把「每天都要写」换成「每天都要打开文档」
- 先有**一坨乱麻**，才有后面的线头
- 不必急着收敛，发散也是产出

## 小目标

1. 本周读完《人类简史》第三章
2. 把人物设定卡补到 12 张`
    },
    {
      rel: '摘抄/论专注.md', title: '论专注', author: '林深', date: '2026-10-18', type: 'list', book: '专注力修炼',
      words: 520,
      body:
`# 论专注

专注不是「不碰手机」，而是**清楚此刻唯一重要的事是什么**。

常见的三个误区：

1. 用「忙碌」代替「进展」
2. 把多任务当成效率
3. 用工具切换回避真正的难处

> 真正的深度工作，往往安静得不像在努力。`
    },
    {
      rel: '摘抄/读书摘录·人类简史.md', title: '读书摘录·人类简史', author: '林深', date: '2026-10-12', type: 'list', book: '人类简史',
      words: 640,
      body:
`# 读书摘录 · 人类简史

## 认知革命

智人之所以统治地球，靠的不是肌肉，而是**大规模灵活协作**的能力。

- 虚构故事让我们信任陌生人
- 货币、宗教、国家都是「想象的现实」

## 摘录

> 我们以为驯化了小麦，其实是小麦驯化了我们。

这句话每次读都觉得被戳了一下。`
    },
    {
      rel: '摘抄/会议记录·产品评审.md', title: '会议记录·产品评审', author: '产品组', date: '2026-10-15', type: 'meeting',
      words: 410,
      body:
`# 会议记录 · 产品评审

时间：2026-10-15　参与：林深、阿May、老陈

## 议题

1. V3.6 视觉改版是否进入评审
2. 列表原子化后的信息密度

## 结论

- 视觉方向通过，进入实现
- 列表主行 15px / 次行 12px 作为基准档

## 待办

- [ ] 出包前补真机探针
- [ ] 走查移动端触控目标`
    },
    {
      rel: '摘抄/周会纪要.md', title: '周会纪要', author: '团队', date: '2026-10-08', type: 'meeting',
      words: 300,
      body:
`# 周会纪要

## 本周进展

- 列表大气化落地
- 18 套主题令牌补齐

## 下周计划

- 满幅阅读默认态
- Ctrl+E 二值往返`
    },
    {
      rel: '笔记/创作大纲.md', title: '创作大纲', author: '林深', date: '2026-10-20', type: 'note',
      words: 720,
      body:
`# 创作大纲

## 主线

一座城，两种时间：地面的人按秒过，地下的人按年过。

## 人物

- 林深：桥梁工程师，负责连接上下城的轨道
- 苏晚：地下档案管理员，守着被遗忘的名字

## 分卷

1. 轨道
2. 名字
3. 潮汐`
    },
    {
      rel: '笔记/人物设定·林深.md', title: '人物设定·林深', author: '林深', date: '2026-10-19', type: 'note',
      words: 480,
      body:
`# 人物设定 · 林深

- 年龄：34
- 职业：桥梁工程师
- 关键词：克制、慢热、信守承诺

## 动机

父亲死在一次塌方里，他发誓要造一条不会塌的轨道。

## 关系

- 与苏晚：从误会到托付`
    },
    {
      rel: '会议/2026-10-20-立项会.md', title: '2026-10-20 立项会', author: '团队', date: '2026-10-20', type: 'meeting',
      words: 260,
      body:
`# 2026-10-20 立项会

确定本季度核心：把「写作体验」做成产品的脸面。`
    },
    {
      rel: '日记/2026/2026-10/2026-10-23.md', title: '2026-10-23 日记', author: '林深', date: '2026-10-23', type: 'diary',
      words: 210,
      body:
`# 2026-10-23

今天把《轨道》第一章写了开头。

> 他想起父亲说的话：桥不是给人走的，是给信任走的。

写得很慢，但很稳。`
    },
    {
      rel: '日记/2026/2026-10/2026-10-22.md', title: '2026-10-22 日记', author: '林深', date: '2026-10-22', type: 'diary',
      words: 180,
      body:
`# 2026-10-22

雨天。在档案室翻到一张没有名字的旧照片。`
    },
    {
      rel: '日记/2026/2026-09/2026-09-30.md', title: '2026-09-30 日记', author: '林深', date: '2026-09-30', type: 'diary',
      words: 230,
      body:
`# 2026-09-30

月底。把上半年的日记重新读了一遍，像在读别人。`
    }
  ];

  const DOCS = {};
  const FILE_SET = [];
  for (const f of FILES) { DOCS[f.rel] = f.body; FILE_SET.push(Object.assign({}, f)); }

  function lastPart(rel) { const a = rel.split('/'); return a[a.length - 1]; }

  function buildTree(files) {
    const root = [];
    for (const f of files) {
      const parts = f.rel.split('/');
      let cur = root;
      let acc = '';
      for (let i = 0; i < parts.length; i++) {
        const name = parts[i];
        acc = acc ? acc + '/' + name : name;
        const isFile = i === parts.length - 1;
        let node = cur.find((n) => n.name === name);
        if (!node) {
          node = { name: name, rel: acc, kind: isFile ? 'file' : 'dir', children: [] };
          cur.push(node);
        }
        if (!isFile) cur = node.children;
      }
    }
    return root;
  }

  function shortName(name) { return name.replace(/\.md$/, ''); }

  // 类型标签映射：FILE_SET 内部用语义键（list/note/meeting/diary）存，但列表分组（listGroupOf 直接用 it.type 作组名）
  //   与类型视图筛选（matchesFilters → typeMatches，currentType 是中文标签）都要**中文类型标签**。
  //   · list → 摘抄笔记（对应 rail「摘抄笔记」标签，TYPE_DEFS.match 含「摘抄笔记」）
  //   · meeting → 会议周报、diary → 日记、note → 笔记（笔记不进类型标签页，只在文档列表成组）
  const TYPE_LABEL = { list: '摘抄笔记', note: '笔记', meeting: '会议周报', diary: '日记' };
  function typeLabelOf(raw) {
    const t = raw || 'list';
    return TYPE_LABEL[t] || t; // 已是中文标签的原样返回
  }
  function buildItems(files) {
    return files.map((f) => {
      const parts = f.rel.split('/');
      const dirRel = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      return {
        file: f.rel,
        name: shortName(f.title || lastPart(f.rel)),
        title: f.title || shortName(lastPart(f.rel)),
        author: f.author || '',
        date: f.date || '',
        dirRel: dirRel,
        book: f.book || '',
        words: f.words || 0,
        binary: false,
        type: typeLabelOf(f.type)
      };
    });
  }

  let TREE = buildTree(FILE_SET);
  let FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 }));
  let ITEMS = buildItems(FILE_SET);

  // ===== 任务 / 里程碑 / 文集 =====
  let TASKS = [
    { id: 1, title: '把《轨道》第一章收敛到 3000 字', dueDate: '2026-10-25', priority: 2, state: 'open', sourceDocId: null },
    { id: 2, title: '补人物设定卡到 12 张', dueDate: '2026-10-28', priority: 1, state: 'open', sourceDocId: null },
    { id: 3, title: '评审移动端触控目标 44px', dueDate: '2026-10-24', priority: 3, state: 'open', sourceDocId: null },
    { id: 4, title: '导出 V3.6 设计说明 PDF', dueDate: '2026-10-30', priority: 1, state: 'done', sourceDocId: null },
    { id: 5, title: '走查 18 套主题对比度', dueDate: '2026-11-02', priority: 2, state: 'open', sourceDocId: null }
  ];
  let MILESTONES = [
    { id: 1, title: 'V3.6 视觉改版收口', dueDate: '2026-10-31', progress: 0.7 },
    { id: 2, title: '《轨道》第一卷完稿', dueDate: '2026-12-15', progress: 0.2 }
  ];
  let COLLECTIONS = [
    { id: 1, name: '人物', count: 2 },
    { id: 2, name: '读书', count: 1 }
  ];

  // ===== 极简 markdown → html（演示够用）=====
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function inlineMd(s) {
    let t = esc(s);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    return t;
  }
  function md2html(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inCode = false, listBuf = [];
    const flushList = () => { if (listBuf.length) { out.push('<ul>' + listBuf.map((x) => '<li>' + inlineMd(x) + '</li>').join('') + '</ul>'); listBuf = []; } };
    for (const raw of lines) {
      const line = raw;
      if (/^```/.test(line)) { flushList(); inCode = !inCode; out.push(inCode ? '<pre class="md-code">' : '</pre>'); continue; }
      if (inCode) { out.push(esc(line)); continue; }
      if (/^> /.test(line)) { flushList(); out.push('<blockquote>' + inlineMd(line.replace(/^> /, '')) + '</blockquote>'); continue; }
      const h = /^(#{1,6}) (.*)$/.exec(line);
      if (h) { flushList(); const lvl = h[1].length; out.push('<h' + lvl + '>' + inlineMd(h[2]) + '</h' + lvl + '>'); continue; }
      if (/^-{3,}$/.test(line)) { flushList(); out.push('<hr/>'); continue; }
      if (/^- (.*)$/.test(line)) { listBuf.push(/^- (.*)$/.exec(line)[1]); continue; }
      if (/^\d+\. (.*)$/.test(line)) { listBuf.push(/^\d+\. (.*)$/.exec(line)[1]); continue; }
      if (line.trim() === '') { flushList(); continue; }
      flushList();
      out.push('<p>' + inlineMd(line) + '</p>');
    }
    flushList();
    if (inCode) out.push('</pre>');
    return out.join('\n');
  }

  // ===== 完整 settings（renderer 会整体覆盖 settings 变量，必须给全）=====
  const SETTINGS = {
    theme: 'auto', fontSize: 16, lineHeight: 2, mode: 'preview', sidebarView: 'list', syntaxHelp: true, scroll: {},
    previewCleanAuto: true, modeLastWritable: 'edit',
    sidebarCollapsed: false, topbarCollapsed: false,
    sidebarLevel: 0, sideTab: 'docs', topbarCompact: true,
    mindmapStyle: 'mono', fxLevel: 'standard', diaryTemplate: null,
    readingBg: { path: null, enabled: false, opacity: 12, blur: 0 },
    previewOn: false, fullscreenHintShown: false, officeHintShown: false,
    officeExportHintShown: false, clipSaveImages: false,
    aiPaneState: 'expanded', aiPaneW: 380, aiPaneSide: 'right',
    bubbleOn: true, bubblePos: null,
    sceneOverrides: {}, userScenes: []
  };

  const LIBRARIES = [{ id: 'demo-lib', name: 'Glean 演示库', path: 'D:/demo/glean-demo', exists: true }];

  const okEnv = (data) => ({ ok: true, code: 'OK', message: '', data: data === undefined ? null : data });

  // ===== 显式桥（有特定形态，必须精确）=====
  // 注意：Electron 里所有 invoke 桥一律返回 Promise（ipcRenderer.invoke 异步）；renderer 对部分桥用 .then 而非 await。
  // 故此处数据桥必须返回 Promise。事件订阅桥（on*/off*）例外：需同步返回退订函数，不能包成 Promise。
  const rawHandlers = {
    getSettings: () => Object.assign({}, SETTINGS),
    setSettings: (patch) => { try { Object.assign(SETTINGS, patch || {}); } catch (_) {} return okEnv(null); },
    listLibraries: () => ({ libraries: LIBRARIES, activeId: 'demo-lib' }),
    setActiveLibrary: () => okEnv(null),
    addLibrary: () => okEnv(null),
    removeLibrary: () => okEnv(null),
    renameLibrary: () => okEnv(null),
    listTree: () => ({ tree: TREE, flat: FLAT, library: { name: 'Glean 演示库', path: 'D:/demo/glean-demo', exists: true } }),
    listExcerpts: () => ({ items: ITEMS }),
    excerptsList: (args) => okEnv({ items: ITEMS }),
    excerptsCreate: (args) => {
      if (args && args.rel && !DOCS[args.rel]) {
        DOCS[args.rel] = args.content || '# ' + args.title + '\n\n';
        FILE_SET.push({ rel: args.rel, title: args.title || lastPart(args.rel), author: '林深', date: '2026-10-23', type: args.type || 'list', words: 0, body: DOCS[args.rel] });
        TREE = buildTree(FILE_SET); FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 })); ITEMS = buildItems(FILE_SET);
      }
      return okEnv({ id: args && args.rel });
    },
    excerptsUpdate: (args) => okEnv(null),
    excerptsRemove: (args) => okEnv(null),
    excerptsBatch: (args) => okEnv(null),
    excerptsTagRename: (args) => okEnv(null),
    collectionsList: () => okEnv({ items: COLLECTIONS }),
    collectionsCreate: (args) => { if (args && args.name) COLLECTIONS.push({ id: COLLECTIONS.length + 1, name: args.name, count: 0 }); return okEnv({ id: COLLECTIONS.length }); },
    collectionsRename: (args) => okEnv(null),
    collectionsRemove: (args) => okEnv(null),
    // 注意：阅读态分支（!isWritable）直接取 res.html 作 innerHTML；编辑态取 res.raw。
    // 故 readFile 必须同时下发 raw（Markdown 源）与 html（渲染后预览），二者缺一都会露「undefined」。
    readFile: (rel) => {
      const raw = DOCS[rel] != null ? DOCS[rel] : '';
      return { ok: true, raw: raw, html: md2html(raw) };
    },
    previewFile: (content, rel) => ({ ok: true, html: md2html(content) }),
    writeFile: (rel, content) => { DOCS[rel] = content || ''; if (!FILE_SET.some((f) => f.rel === rel)) { FILE_SET.push({ rel: rel, title: lastPart(rel), author: '', date: '', type: 'list', words: 0, body: content || '' }); TREE = buildTree(FILE_SET); FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 })); ITEMS = buildItems(FILE_SET); } return okEnv(null); },
    createEntry: (parentRel, name, kind) => { const rel = (parentRel ? parentRel + '/' : '') + name + (kind === 'dir' ? '' : '.md'); DOCS[rel] = kind === 'dir' ? '' : '# ' + name + '\n\n'; if (!FILE_SET.some((f) => f.rel === rel)) { FILE_SET.push({ rel: rel, title: name, author: '', date: '', type: 'list', words: 0, body: DOCS[rel] }); TREE = buildTree(FILE_SET); FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 })); ITEMS = buildItems(FILE_SET); } return okEnv({ rel: rel }); },
    renameEntry: () => okEnv(null),
    deleteEntry: (rel) => { delete DOCS[rel]; const i = FILE_SET.findIndex((f) => f.rel === rel); if (i >= 0) FILE_SET.splice(i, 1); TREE = buildTree(FILE_SET); FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 })); ITEMS = buildItems(FILE_SET); return okEnv(null); },
    moveEntry: () => okEnv(null),
    diaryEnsure: (dateISO) => {
      const parts = String(dateISO).split('-');
      const rel = '日记/' + parts[0] + '/' + parts[0] + '-' + parts[1] + '/' + dateISO + '.md';
      if (DOCS[rel] == null) {
        DOCS[rel] = '# ' + dateISO + '\n\n';
        FILE_SET.push({ rel: rel, title: dateISO + ' 日记', author: '林深', date: dateISO, type: 'diary', words: 0, body: DOCS[rel] });
        TREE = buildTree(FILE_SET); FLAT = FILE_SET.map((f) => ({ rel: f.rel, name: lastPart(f.rel), type: f.type || 'list', mtime: 1760000000 })); ITEMS = buildItems(FILE_SET);
      }
      return okEnv({ rel: rel });
    },
    tasksList: (args) => {
      const open = TASKS.filter((t) => t.state !== 'done').length;
      const done = TASKS.length - open;
      return okEnv({ items: TASKS, sources: [{ id: 'rel', label: '本文档' }], counts: { open: open, done: done } });
    },
    tasksSave: (args) => { if (args && args.task) TASKS.push(Object.assign({ id: TASKS.length + 1, state: 'open' }, args.task)); return okEnv({ n: 1 }); },
    tasksRemove: (args) => { if (args && args.id != null) TASKS = TASKS.filter((t) => t.id !== args.id); return okEnv({ n: 1 }); },
    tasksToggle: (args) => { const t = TASKS.find((x) => x.id === (args && args.id)); if (t) t.state = t.state === 'done' ? 'open' : 'done'; return okEnv({ id: args && args.id, state: t ? t.state : 'open' }); },
    tasksDefer: () => okEnv({ n: 1 }),
    tasksStats: () => okEnv({ open: TASKS.filter((t) => t.state !== 'done').length, done: TASKS.filter((t) => t.state === 'done').length }),
    tasksBatch: (args) => { let n = 0; if (args && Array.isArray(args.ids)) { for (const id of args.ids) { const t = TASKS.find((x) => x.id === id); if (!t) continue; if (args.done) t.state = 'done'; if (args.remove) TASKS = TASKS.filter((x) => x.id !== id); if (args.deferDays) {} n++; } } return okEnv({ n: n }); },
    tasksBrief: () => {
      const today = '2026-10-23';
      const overdue = TASKS.filter((t) => t.state !== 'done' && t.dueDate < today);
      const dueToday = TASKS.filter((t) => t.state !== 'done' && t.dueDate === today);
      const weekNew = TASKS.slice(-2);
      return okEnv({
        overdue: overdue.length, overdueList: overdue,
        dueToday: dueToday.length, dueTodayList: dueToday,
        weekNew: weekNew.length, weekNewList: weekNew
      });
    },
    milestonesList: () => okEnv({ items: MILESTONES }),
    milestonesCreate: (args) => { if (args) MILESTONES.push(Object.assign({ id: MILESTONES.length + 1, progress: 0 }, args)); return okEnv({ id: MILESTONES.length }); },
    milestonesUpdate: (args) => okEnv(null),
    milestonesRemove: (args) => okEnv(null),
    statsOverview: (args) => {
      // 日记统计卡（renderDiary 消费 res.summaries：streakDays / monthDocs / monthWords / weekWords）
      if (args && args.type === 'diary') {
        const diaries = FILE_SET.filter((f) => f.type === 'diary' || /^日记\//.test(f.rel));
        const inOct = diaries.filter((f) => /2026-10/.test(f.rel));
        const sum = (arr) => arr.reduce((s, f) => s + (Number(f.words) || 0), 0);
        return {
          ok: true,
          summaries: [
            { key: 'streakDays', value: 2, best: 2 },
            { key: 'monthDocs', value: inOct.length },
            { key: 'monthWords', value: sum(inOct) },
            { key: 'weekWords', value: sum(diaries) }
          ],
          charts: {}
        };
      }
      return { ok: true, summaries: [], charts: {} };
    },
    statsWordsSeries: () => okEnv({ dates: [], values: [] }),
    statsSourceDist: () => okEnv({ items: [] }),
    statsTodoRate: () => okEnv({ labels: [], values: [] }),
    onAppNotice: () => () => {},
    onFullscreenChanged: () => () => {},
    onWinState: () => () => {},
    onExcerptsChanged: () => () => {},
    onAiStream: () => () => {},
    onAiTool: () => () => {},
    onOpenRel: () => () => {},
    onFocusLibrary: () => () => {},
    onIndexProgress: () => () => {},
    winMinimize: () => okEnv(null),
    winMaximizeRestore: () => okEnv(null),
    winClose: () => okEnv(null),
    toggleFullscreen: () => okEnv(null),
    bubbleTheme: () => { /* fire-and-forget，演示版静默 */ },
    appendDiag: () => okEnv(null)
  };

  // ===== 把数据桥包成 Promise（对齐 ipcRenderer.invoke 永远异步）；on*/off* 退订函数保持同步 =====
  const handlers = {};
  for (const k of Object.keys(rawHandlers)) {
    const fn = rawHandlers[k];
    if (/^(on|off)/i.test(k)) {
      handlers[k] = fn; // 事件订阅：同步返回退订函数
    } else {
      handlers[k] = function () { return Promise.resolve(fn.apply(null, arguments)); };
    }
  }

  // ===== Proxy 兜底：未特判的桥一律返回良性信封（或事件桥返回 no-op 退订）=====
  window.api = new Proxy(handlers, {
    get(target, prop) {
      if (prop in target) return target[prop];
      const name = String(prop);
      if (/^(on|off)/i.test(name)) return () => () => {};
      return async function () { return { ok: true, code: 'OK', message: '', data: null }; };
    }
  });

  // 演示版提示：右上角三钮点了没反应（Electron 能力已哑化），可在此隐藏更干净 —— 留作可选。
  // 默认保留三钮（演示「苹果系视觉」外观），点按静默。
})();
