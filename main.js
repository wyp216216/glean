// ---------- v2.13 M1.5：无头入口分流（★ 必须发生在接触 Electron 之前）----------
// 根因：Windows 完整 Electron 主进程无 stdin 控制台 → stdio MCP 只能走 ELECTRON_RUN_AS_NODE=1（退化为纯 Node）；
// 而该模式下 require('electron') 不可用（dev 解析到 node_modules/electron 返回字符串 / 打包态直接 throw
// 「Cannot find module 'electron'」）→ 任何 Electron API 调用都会崩。故把 --glean-mcp / --glean-cli 先分流给
// 纯 Node 引导 ai/host-boot.js（全文不 require('electron')），顶层 return，不加载任何 GUI 依赖。
const hostBoot = require('./ai/host-boot');
const HEADLESS_MCP = process.argv.includes('--glean-mcp');
const HEADLESS_CLI = process.argv.includes('--glean-cli');
if (HEADLESS_MCP || HEADLESS_CLI) {
  hostBoot.runHeadless(process.argv.slice(2));
  return; // CJS 模块包装函数内顶层 return 合法：无头早期逃生，绝不触碰下方 Electron 依赖
}

// ★ 批 8d 真机走查补：clipboard 必须在解构里。批 5 给 officeCtx() 加了 `clipboard,`
//   （剪藏读剪贴板 HTML）却没在这里解构它 → 求值 ctx 时 ReferenceError →
//   整个 office/ 模块挂载失败（五条通道全缺，真机导出/导入一次都没成功过）。
//   门禁全用 mock ctx 调 register()，从没执行过 officeCtx() 本身，所以一直是绿的。
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, safeStorage, nativeTheme, Notification, Tray, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http'); // v3.13.0 随身同步（局域网直连服务）

// ---------- v2.9 P1：SQLite 数据层（《v2.9 SQLite 落地方案》§1.7 定案 node-sqlite3-wasm）----------
// 这里只引入两个门面：`node-sqlite3-wasm` 的 require 被压在 db/db.js 内部，
// 因此「DB 未打开」时连 wasm 都不加载 —— 冒烟测试（纯 Node 劫持 require('electron')）不受影响。
// 换引擎（备选 better-sqlite3）只改 db/db.js 一个文件。
const dbLayer = require('./db/db');
const statsAgg = require('./db/stats');

// ---------- v2.12：三层文件式模板引擎（项目级 / 用户级 / 内嵌兜底）----------
// 与 db/ai/sync 同口径：渲染层零 fs，一切模板读盘只在主进程完成；无新增 npm 依赖（手写 front-matter 解析）。
// 本模块只做「解析 + 三层合并 + 渲染」，磁盘写入 / ensureDir / 后缀保留等 IO 语义仍留在下方 handler。
const templatesEngine = require('./templates');

// ---------- v3.0 批 9b-1（REQ-2506）：素材目录判据（唯一真源）----------
// 只取**纯函数**（storyboard/index.js 顶层零 IO 副作用：只 require fs/path/sync-errors），
// 供两处共用同一份「顶层 `素材/` 前缀」判据：
//   ① renderMarkdown 的 image() → 素材下 mp4/webm/mov 渲染成 <video>；
//   ② sync/git-engine.js 的 collectChanges() → 跳过素材目录（那里自己 require）。
// 不允许在此另写一套前缀判定（两份真源必然漂移；`正文/素材.txt` 就是漂移的典型受害者）。
const { isMaterialRel } = require('./storyboard/index');

// ---------- v2.14 M3：文档版本快照（history/ 模块）----------
// 模块级引用：app.whenReady() 里 register 赋值，file:write 里判空后调 autoSnapshot
// （未挂载时保存照常工作）；4 条通道全在 history/index.js 内注册 → main.js handle 计数不变。
let historyMod = null;

// ---------- v3.0 批 4（REQ-2012）：Office 只读导入（office/ 模块）----------
// 模块级引用：app.whenReady() 里 register 赋值；3 条通道全在 office/index.js 内注册 → main.js handle 计数不变。
// AI 工具 office.import_doc 复用 register._importFiles（同一实现，不走第二套解析）。
let officeMod = null;

// ---------- v2.18 M6（V18-05）：云端目录（cloud/ 模块）----------
// 模块级引用：whenReady 里 register 赋值（4 条通道全在 cloud/index.js 内 → main.js handle 计数不变）。
// ★ cloud 与 ai 是**双向依赖**（cloud 需注册表的工具 id 集合做 handlerRef 可解析性校验；
//   ai 需 cloud 的同步实现做 cloud.sync_catalog 的 handler），故两侧都用**惰性取值**
//   （闭包在调用时刻取变量，不在定义时刻）→ 挂载顺序无关紧要。
let cloudMod = null;
let aiMod = null;

// ---------- v3.0 批 10（REQ-3001/3002）：场景配置导出 / 导入（scene/ 模块，2 通道）----------
// 模块级引用：whenReady 里 register 赋值；2 条通道全在 scene/index.js 内 register →
// main.js 的 ipcMain.handle 计数保持 33。ai/index.js 的两个注册表工具经 getApi() 迟到取值回调本模块。
let sceneMod = null;

// ---------- v2.18 M9 二期（V18-10 桌面客户端图标）：最小化时桌面显示应用图标 ----------
// 模块级引用：whenReady 里 createDesktopBubble(...).register(ipcMain) 赋值。
//   ★ 4 条通道（desktopBubble:get/activate/move/minimizeMain）全在模块内 register → main.js handle 计数不变。
//   ★ 球窗是**独立 BrowserWindow**（不是主窗 DOM）→ 必须三处联动：
//     ① 生命周期：主窗 minimized → 创建/显示球窗；restored/show/focus → 关闭球窗
//     ② 关闭：主窗 closed → 球窗一并 close（否则「还有窗口存活」→ app 不退出）
//     ③ 主题：主窗切主题时把解析后的主题**主动推**给球窗（球窗独立进程，不继承 body.dataset.theme）
let desktopBubbleMod = null;

// ---------- v3.78.0：RAG 私有知识库问答（rag/ 模块，2 通道）----------
//   对接《智能客服 Widget 接入文档》：主进程 fetch（无 CORS/无 CSP 顾虑，ai/index.js 先例）+
//   SSE 逐块解析转推 rag:stream。2 条 handle（rag:chat / rag:abort）全在 rag/index.js 内 register →
//   main.js 的 ipcMain.handle 计数保持 38 不变；kbId 按库绑定（settings.ragKbMap），渲染层消费。
let ragMod = null;

// ---------- v3.77.0（用户反馈④）：点 X 缩到后台（托盘常驻），不是直接关闭 ----------
//   ★ 语义：主窗 close 事件一律拦截 → win.hide()；真正退出只走托盘菜单「退出拾穗」（appQuitting 置位放行）
//     或 will-quit 前的显式 app.exit。托盘常驻同时承接「隐藏后如何唤回」：左键/菜单「显示拾穗」→ show+focus。
//   ★ 托盘图标复用 build/png/icon-32.png（与 v3.77.0 亮色新图标同一管线产物，不新增资产）。
//   ★ window-all-closed 不受影响：close 被拦 → 窗口永不真正关闭 → 该事件不触发 → app 不退出。
//   ★ 悬浮球不受影响：球窗由 minimize 事件驱动，hide 不派发 minimize → 缩到后台不出球。
let tray = null;
let appQuitting = false;

// 兼容无 GPU / 远程桌面 / 受限环境，避免 GPU 或渲染进程被杀导致白屏
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('no-sandbox');

// 首次启动时自动登记为「库」的候选目录（摘抄工作区）
const DEFAULT_LIBRARY_DIRS = [
  'D:\\project\\文本摘抄\\outputs',
  'C:\\Users\\71941\\WorkBuddy\\文本摘抄\\outputs',
];

// 便携版：exe 同级的 outputs 文件夹（换机解压即用，无需任何配置）
const PORTABLE_SUBDIRS = ['outputs'];

// ---------- v2.13 M1.2 / M1.5：MCP 服务端设置（④ §6.1）----------
// ★ 单一真源：MCP_KNOWN_TOOLS + normalizeMcpServer 已「搬」到 ai/host-boot.js（无头引导与 GUI 共用同一实现），
//   本文件反向 require 回来使用 —— 禁止再在此另写一份（两份实现必然漂移）。
//   tools/glean-tools.js 的 toolDefs() 仍是唯一工具真源；MCP_KNOWN_TOOLS 只用于配置归一/白名单校验。
const { normalizeMcpServer } = hostBoot;

function portableLibraryDirs() {
  const found = [];
  try {
    const exeDir = path.dirname(app.getPath('exe'));
    for (const name of PORTABLE_SUBDIRS) {
      const dir = path.join(exeDir, name);
      try {
        if (fs.statSync(dir).isDirectory()) found.push(dir);
      } catch {}
    }
  } catch {}
  return found;
}

const MAX_SCAN_DEPTH = 8;
// ★ v3.0 批 7a（REQ-2301）：`投稿` = 投稿出包的**产物目录**（<库>/投稿/<目标>/）。
//   产物是输出物不是素材 —— 扫进文档列表会污染文档池、周报骨架数字与关系图扫库。
//   门禁 _check_v3_submission.js F15 钉住（解析这张 Set，不是 grep 字符串），
//   走查 batch7a「产物不出现在文档列表」端到端再验一次。
const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN', '投稿']);

// 个别篇目若分类不准，可在此按文件名指定类型覆盖自动判断
const TYPE_OVERRIDES = {};

// ---------- 新建文档模板（内嵌兜底层的「内容摘抄类」7 套）----------
// body 里可用占位符：{{title}} 文档标题、{{date}} 日期、{{time}} 时间
// v2.12：本常量现为「三层模板来源」的**内嵌兜底层**之一；AI 文档类模板（Skill/Agent/Prompt/
//        五段式/System Prompt/PRD/调研/README/CHANGELOG 共 8 套）在同层 templates/builtin.js。
//        三层合并与 front-matter 解析见 templates/index.js；库内/用户级模板可同名覆盖这里。
const TEMPLATES = [
  {
    id: 'blank',
    name: '空白文档',
    desc: '只有一个标题，随手写',
    icon: '○',
    type: '', // v2.7 R3：无类型归属，不参与类型归档
    body: '# {{title}}\n\n',
  },
  {
    id: 'excerpt',
    name: '摘抄卡片',
    desc: '书名 / 作者 / 原文 / 感想',
    icon: '❝',
    type: 'note', // v2.7 R3：类型归属（笔记类 → 默认归档 <库>/笔记）
    scene: 'collect', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '**书名：** ',
      '**作者：** ',
      '**摘抄日期：** {{date}}',
      '',
      '---',
      '',
      '## 原文',
      '',
      '> ',
      '',
      '## 我的感想',
      '',
      '',
    ].join('\n'),
  },
  {
    id: 'reading',
    name: '读书笔记',
    desc: '书籍信息 + 核心观点 + 金句 + 行动',
    icon: '📖',
    type: 'note', // v2.7 R3
    scene: 'collect', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '- **书名：** ',
      '- **作者：** ',
      '- **阅读时间：** {{date}}',
      '- **评分：** ★★★★☆',
      '',
      '## 一句话总结',
      '',
      ' ',
      '',
      '## 核心观点',
      '',
      '1. ',
      '2. ',
      '3. ',
      '',
      '## 原文金句',
      '',
      '> ',
      '',
      '## 对我的启发 / 行动计划',
      '',
      '- [ ] ',
      '',
    ].join('\n'),
  },
  {
    id: 'diary',
    name: '日记',
    desc: '日期 + 流水 + 心情 + 明日待办',
    icon: '☀',
    type: 'diary', // v2.7 R3：与「日记」类型工具列同组（默认归档 <库>/日记）
    scene: 'daily', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{date}} {{title}}',
      '',
      '**标签：** 日记',
      '**天气：** ',
      '**心情：** ',
      '',
      '## 今天做了什么',
      '',
      '- ',
      '',
      '## 值得记一笔的事',
      '',
      ' ',
      '',
      '## 明天的待办',
      '',
      '- [ ] ',
      '',
    ].join('\n'),
  },
  {
    id: 'meeting',
    name: '会议记录',
    desc: '时间 / 参与人 / 议题 / 决议 / 待办',
    icon: '👥',
    type: 'meeting', // v2.7 R3：会议/周报类（默认归档 <库>/会议）
    scene: 'conference', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{title}}',
      '',
      '**标签：** 会议周报',
      '| 项目 | 内容 |',
      '| --- | --- |',
      '| 时间 | {{date}} {{time}} |',
      '| 地点 |  |',
      '| 参与人 |  |',
      '| 记录人 |  |',
      '',
      '## 议题',
      '',
      '1. ',
      '',
      '## 讨论要点',
      '',
      '- ',
      '',
      '## 结论与决议',
      '',
      '- ',
      '',
      '## 待办事项',
      '',
      // v2.9 P1/P2：《方案》§3.5「会议模板改动」（用户已拍板选项 A）——待办小节由表格改 checkbox 列表。
      // 原因：表格行不是 checkbox，索引层扫不到 → 会议闭环率分母恒 0、待办视图也收不到会议待办。
      // 上方「时间 / 地点 / 参与人 / 记录人」表格与议题 / 讨论要点 / 结论小节一律不动
      // （doc_people 的「| 参与人 | 张三、李四 |」解析依赖那张表）。
      // 保留一行**真实示例**教格式（`@负责人` / `截止 YYYY-MM-DD` 是 TODO_MENTION_RE / TODO_DUE_RE 的写法），
      // 否则用户不知道这两个约定，doc_people 与 due_date 永远为空；示例行是占位，请改写或删除。
      // v3.0 批 8c（REQ-2401）：本小节的写法与 AI 工具 meeting_extract_actions 的生成格式是**同一口径** ——
      //   门禁 _check_v3_meeting.js A5 做逐字节比对（生成器产出行 === 下面这行示例），A5b 再验这行能被
      //   既有 checkbox 扫描器解析出 dueDate。改这里的写法必须同步 tools/glean-tools.js 的
      //   meetingActionLine，否则门禁立刻红（禁止「改模板让解析器迁就」）。
      '<!-- 格式：- [ ] 事项描述 @负责人 截止 YYYY-MM-DD（下面这行是占位示例） -->',
      '- [ ] 事项描述 @负责人 截止 2026-09-30',
      '- [ ] ',
      '',
    ].join('\n'),
  },
  {
    id: 'tech',
    name: '技术笔记',
    desc: '背景 / 方案 / 代码 / 踩坑 / 参考',
    icon: '⌘',
    type: 'note', // v2.7 R3：与摘抄卡片/读书笔记同组（同组必须打同一个标签才能归到一列）
    scene: 'office', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '**日期：** {{date}}',
      '',
      '## 背景 / 要解决的问题',
      '',
      ' ',
      '',
      '## 方案',
      '',
      ' ',
      '',
      '## 关键代码',
      '',
      '```js',
      '',
      '```',
      '',
      '## 踩坑记录',
      '',
      '- ',
      '',
      '## 参考',
      '',
      '- ',
      '',
    ].join('\n'),
  },
  {
    // v2.8 #4：待办清单模板。
    // v3.4 REQ#8（待办全部用数据库，2026-10-22 若云老师）：md `- [ ]` 不再承载待办
    //   （任务真源 = SQLite tasks 表，0003 迁移；老 checkbox 不迁移、不进任务工作台、不再被徽标统计）。
    //   模板保留（TYPE_DEFS.todo 的 tpl 指针不变），body 改为「任务工作台引导」——
    //   交互收口到任务工作台（＋ 新建任务 / 勾选 / 定时计划 / SWOT 分析），不再预置空 checkbox。
    id: 'todo',
    name: '待办清单',
    desc: '任务统一在「任务工作台」管理，本模板是引导页',
    icon: '☑',
    type: 'todo',
    scene: 'project', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    body: [
      '# {{title}}',
      '',
      '**标签：** 待办事项',
      '',
      '**日期：** {{date}}',
      '',
      '## 任务工作台',
      '',
      '任务已全部迁移到数据库，请在侧栏「待办事项」工作台里管理：',
      '',
      '- **＋ 新建任务**：标题 / 到期日 / 定时提醒 / 优先级 / 重复规则',
      '- **勾选完成**：完成后自动进「已完成」组，并计入完成趋势',
      '- **定时计划**：到点后系统会弹通知提醒',
      '',
      '本页只作引导与备注用，在这里写 `- [ ]` 不会进入任务工作台。',
      '',
      '## 备注',
      '',
      '',
    ].join('\n'),
  },
  {
    // v3.0 批 6a（REQ-2205）：设定卡模板 —— 依据基线 §5.2 原文骨架。
    // ★ 零新机制：走 templates 三层（库内 .glean-templates/ → userData/templates → 内嵌兜底）
    //   + 现有 {{}} 变量 + 批 3 的 scene: write 置顶标记，不新造引擎。
    // ★ 约定靠模板下发，不靠文档教育：用户不用记「要写 ### 关系 段」——骨架里就有。
    // ★ 示例行刻意不带 [[（说明用中文括号）：模板一生成就多出一条未解析虚线边，是"产品帮我挖坑"。
    id: 'setting-card',
    name: '设定卡（角色/势力/地点）',
    desc: '卡头一行 + 外貌 / 性格 / 背景 / 关系 四段骨架',
    icon: '🃏',
    type: 'setting',
    scene: 'write', // v3.0 批 3（H6）：场景模板集标记（与 SCENE_DEFS[].templateSet 同源）
    // 卡片类型由建卡入口下发（新建卡片面板选的那一类），非必填：缺省就留空由用户自己写
    variables: [{ key: 'type', label: '卡片类型' }],
    body: [
      '# {{title}}',
      '',
      '## {{title}}',
      // ★ 批 7b（REQ-2303）：卡头类型必须是**变量** —— 原先硬编码「人物」，
      //   新建卡片面板选「客户」时类型只落进了目录名，卡头仍写「人物」= 13 类白名单在
      //   创建路径上只通一半。形态与 renderer 的 grammarCardText 保持逐字同形（门禁 A13 钉住）。
      // ★ render() 只替换「自动变量 ∪ variables 里声明过的键」—— 不声明就原样留 {{type}}
      //   （批 7b 走查第 1 轮就是这么逮到的：卡头真的写成了 `> 类型：{{type}}`）。
      '> 类型：{{type}} ｜ 别名： ｜ 标签： ｜ 一句话：',
      '',
      '### 外貌',
      '',
      '',
      '### 性格',
      '',
      '',
      '### 背景',
      '',
      '',
      '### 关系',
      '',
      '（在这里逐行写关系，格式：- 双链 关系说明；双链用方括号套两层，示例不写以免生成虚线边）',
      '',
      '',
    ].join('\n'),
  },
];

/* v2.18 M10_MULTI_BEGIN */
// ---------- v2.18 M10（V18-11 多开产品化）：库级互斥登记 + 实例唤起协议 ----------
// 为什么需要它：M10 之前是「全局单实例锁」，一个进程一份 userData 一个库，天然无冲突。
//   开启「允许多实例」后要支持**有条件多开**（不同库可并存），就必须知道「哪个库已被哪个进程占着」，
//   否则两个进程同时索引/写同一个 glean.db → SQLite 并发写 + 索引/同步双跑 + 设置互踩。
// ★ 不做「同库并发」（总表 §4 C 方案）：命中已占用库的实例一律**唤起已有实例并切库**，自己不落库。
//
// 设计（三条真源）：
//   ① 登记文件 userData/instance-locks.json = { "<resolvedLibPath>": { pid, startedAt } }
//      ——**单写点**（m10RegisterOccupied 内的 m10SaveRegistry），读-改-写 + 临时文件原子替换。
//   ② 唤醒信号 userData/focus-<hash>.req ——第二实例写请求文件后退出；已有实例 fs.watch 目录收到即定位。
//      （不用 Electron 的 second-instance：allowMultiInstance 下根本没请求锁，该事件不会触发。）
//   ③ 存活判据 = 进程存活（m10PidAlive）。僵尸 pid 的登记视为空闲，可被接管（含本机 Win 的 EPERM 语义）。
//
// ★ 与逃生闸的关系：--allow-multi-instance / EXCERPT_ALLOW_MULTI=1 命中时**完全跳过**本模块
//   （语义冻结）—— 见下方 gotLock 计算式；本模块只在 allowMultiInstance=true 且非逃生态时介入。
const M10_REG_FILE = 'instance-locks.json';
const M10_FOCUS_PREFIX = 'focus-';
const M10_FOCUS_SUFFIX = '.req';
// 模块级 diag 引用：bootstrap() 内的 diag 就绪后回填（M10 登记函数在 bootstrap 外，需共用同一份日志）。
let diagRef = null;
// 诊断日志绝对路径（bootstrap 内赋值）：diag:append 会把它一并回给渲染层，供「设置 → 诊断日志」展示/打开。
let diagLogPath = '';
// 占用登记：唯一真源（内存视图）。键 = path.resolve 规范化后的库绝对路径。
const M10_OCCUPIED = new Map();
// 本进程占用的库（退出时按此注销；null = 未占用任何库）
let m10SelfLib = null;
let m10Watch = null;

function m10RegistryPath() {
  return path.join(app.getPath('userData'), M10_REG_FILE);
}
// 进程存活判据。★ Windows 下 process.kill(pid,0) 对「存在但无权限」的进程抛 EPERM → 仍视为存活。
function m10PidAlive(pid) {
  const p = Number(pid);
  if (!Number.isInteger(p) || p <= 0) return false;
  try { process.kill(p, 0); return true; }
  catch (err) { return !!(err && err.code === 'EPERM'); }
}
function m10LoadRegistry() {
  M10_OCCUPIED.clear();
  try {
    const raw = JSON.parse(fs.readFileSync(m10RegistryPath(), 'utf-8'));
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        const v = raw[k] || {};
        if (m10PidAlive(v.pid)) M10_OCCUPIED.set(k, { pid: Number(v.pid), startedAt: Number(v.startedAt) || 0 });
      }
    }
  } catch {}
  return M10_OCCUPIED;
}
// ★ 唯一写点：登记表 → 磁盘（读-改-写 + 原子替换，避免半写坏文件）。
function m10SaveRegistry() {
  const fp = m10RegistryPath();
  const out = {};
  for (const [k, v] of M10_OCCUPIED) out[k] = v;
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
    fs.renameSync(tmp, fp); // 原子替换（同目录 rename 在 Win/NTFS 亦原子）
  } catch (err) { if (typeof diagRef === 'function') diagRef('M10 登记写盘失败: ' + (err && err.message)); }
}
// 登记本进程占用的库（幂等）。libAbs 先 path.resolve 规范化（路径比较必先归一）。
function m10RegisterOccupied(libAbs) {
  if (!libAbs) return;
  const key = path.resolve(String(libAbs));
  m10SelfLib = key;
  M10_OCCUPIED.set(key, { pid: process.pid, startedAt: Date.now() });
  m10SaveRegistry();
}
// 注销本进程占用的库（退出/切库时调用）。
function m10UnregisterOccupied() {
  if (!m10SelfLib) return;
  M10_OCCUPIED.delete(m10SelfLib);
  m10SelfLib = null;
  m10SaveRegistry();
}
// 查询库是否被**其它存活进程**占用；返回占用的 pid 或 0（空闲/仅自己）。
function m10QueryOccupied(libAbs) {
  if (!libAbs) return 0;
  const key = path.resolve(String(libAbs));
  const hit = M10_OCCUPIED.get(key);
  if (!hit) return 0;
  if (hit.pid === process.pid) return 0; // 自己占的不算冲突
  return m10PidAlive(hit.pid) ? hit.pid : 0;
}
// 唤醒信号文件名（按库路径 hash，避免路径非法字符 + 一库一文件）。
function m10FocusPath(libAbs) {
  const h = require('crypto').createHash('sha1').update(path.resolve(String(libAbs)), 'utf8').digest('hex').slice(0, 16);
  return path.join(app.getPath('userData'), M10_FOCUS_PREFIX + h + M10_FOCUS_SUFFIX);
}
// 第二实例：请求已有实例聚焦并切到该库，然后自己退出（不落库）。
function m10RequestFocus(libAbs) {
  try {
    fs.mkdirSync(path.dirname(m10FocusPath(libAbs)), { recursive: true });
    fs.writeFileSync(m10FocusPath(libAbs), JSON.stringify({ lib: path.resolve(String(libAbs)), at: Date.now() }));
    return true;
  } catch (err) { if (typeof diagRef === 'function') diagRef('M10 唤醒信号写失败: ' + (err && err.message)); return false; }
}
// 已有实例：守候唤醒信号目录，收到即「聚焦窗口 + 切到该库」。
// ★ 载荷标识另立（--focus-library / focus 文件），**不复用 --open-rel**（避免语义漂移）。
function m10SetupFocusWatcher(onFocus) {
  try {
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    if (m10Watch) { try { m10Watch.close(); } catch {} m10Watch = null; }
    m10Watch = fs.watch(dir, (_ev, name) => {
      const n = String(name || '');
      if (!n.startsWith(M10_FOCUS_PREFIX) || !n.endsWith(M10_FOCUS_SUFFIX)) return;
      const fp = path.join(dir, n);
      let libAbs = null;
      try { libAbs = JSON.parse(fs.readFileSync(fp, 'utf-8')).lib || null; } catch {}
      try { fs.rmSync(fp, { force: true }); } catch {} // 用完即删（信号是一次性的）
      if (libAbs && typeof onFocus === 'function') { try { onFocus(libAbs); } catch (err) { if (typeof diagRef === 'function') diagRef('M10 聚焦回调异常: ' + (err && err.message)); } }
    });
    return true;
  } catch (err) { if (typeof diagRef === 'function') diagRef('M10 唤醒守候挂载失败: ' + (err && err.message)); return false; }
}
/* v2.18 M10_MULTI_END */

// ---------- 单实例锁（避免多实例缓存冲突） ----------
// 【重要】便携版可能被用户解压成多份、或从 U 盘/网盘目录重复启动。
// 若前一个实例（含被强制结束但残留的僵尸进程）仍占着锁，新实例会静默退出——
// 用户看到的就是「双击完全没反应、任务管理器也没有进程」。
// 因此提供两条逃生通道：
//   1) 命令行加 --allow-multi-instance 或设置 EXCERPT_ALLOW_MULTI=1 → 完全跳过锁
//   2) 正常双击时若拿不到锁，先写日志留下痕迹（便于排查），再退出
// ★ v2.18 M10（V18-11）新增第三条路：settings.allowMultiInstance=true 时，
//   拿不到全局锁不再立即退出，而是转交**库级互斥**判定（选到空闲库可放行多开；
//   选到已占用库则唤起已有实例并切库，本实例退出）。逃生闸优先级最高：它命中时
//   根本不进入库级判定（allowMulti → gotLock 恒真 → M10 分支整段跳过）。
// v2.13 M1.5：无头开关（HEADLESS_MCP / HEADLESS_CLI）已上移到文件顶部 —— 在 require('electron') 之前分流，
// 无头进程到不了这里；GUI 模式下二者恒假 → 本处只剩「多实例逃生闸」，行为与旧版完全一致。
// ★ v2.18 M10（V18-11）：新增**受设置约束的多实例**——settings.allowMultiInstance=true 时，
//   拿不到全局锁不再直接退出，而是转交「库级互斥」判定（见 bootstrap 内的 m10Acquire）。
//   为此需在请求锁**之前**读到该键：只读一次 settings.json 取单个字段（不做全量 loadSettings，
//   避免与 bootstrap 内的 loadSettings 重复副作用）；读不到/非法 → false（保守，等价旧行为）。
const allowMulti = process.argv.includes('--allow-multi-instance')
  || process.env.EXCERPT_ALLOW_MULTI === '1';
let allowMultiInstance = false;
if (!allowMulti) {
  try {
    const rawSettings = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf-8'));
    allowMultiInstance = !!(rawSettings && rawSettings.allowMultiInstance === true);
  } catch {}
}
const gotLock = allowMulti ? true : app.requestSingleInstanceLock();

/* V351_OPEN_PATH_BEGIN */
// ===== v3.5.1：从命令行里认出「要打开的那一个文件」 =====
// 场景：资源管理器「右键 → 打开方式 → Glean.exe」、把 .md 拖到 exe 图标上、快捷方式带参数。
//   判据刻意从严：非开关（不以 - 开头）、扩展名在白名单内、**文件真实存在**。
//   不做「任意参数当路径」——exe 后面可能跟着 --glean-mcp 之类开关，误判会让应用去读一个不存在的路径。
//   ★ 只认文本 + PDF：图片 / Office 走库内预览链路，从这里进来会变成「先把父目录加成库再预览」，
//     用户预期不对（双击图片应该开看图软件），故不在白名单。
const OPEN_FILE_EXT_RE = /\.(md|markdown|txt|pdf)$/i;
function pickOpenPathArg(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 1; i < list.length; i++) {
    const a = String(list[i] || '');
    if (!a || a.charAt(0) === '-') continue;      // 开关（--open-rel / --focus-library / --glean-cli …）
    if (!OPEN_FILE_EXT_RE.test(a)) continue;      // 不是我们要接的文件类型
    let abs = '';
    try { abs = path.resolve(a); } catch (_) { continue; }
    try { if (!fs.statSync(abs).isFile()) continue; } catch (_) { continue; }
    return abs;
  }
  return '';
}
/* V351_OPEN_PATH_END */

bootstrap();

function bootstrap() {
  // ---------- 诊断日志（GUI 进程 stdout 不可见，落文件排查） ----------
  const diagLog = path.join(app.getPath('temp'), 'excerpt-reader-diag.log');
  diagLogPath = diagLog; // v3.9.5：提升为模块级，供 diag:append 回传路径
  function diag(msg) {
    try {
      fs.appendFileSync(diagLog, new Date().toISOString() + ' ' + msg + '\n');
    } catch {}
  }
  diag('bootstrap 进入, gotLock=' + gotLock);
  diag('运行时: electron ' + process.versions.electron + ' / chrome ' + process.versions.chrome
    + ' / node ' + process.versions.node + ' / ' + process.platform + ' ' + process.arch);
  diag('路径: exe=' + app.getPath('exe') + ' | userData=' + app.getPath('userData'));
  diagRef = diag; // v2.18 M10：模块级 diag 引用（登记/守候函数在 bootstrap 外，共用同一份日志）
  // ---------- v2.18 M10（V18-11）：库级互斥 + 实例唤起 ----------
  // 场景矩阵：
  //   allowMulti（逃生闸）        → 恒真 gotLock，跳过一切互斥（语义冻结）
  //   allowMultiInstance=false    → 旧行为：拿不到锁即退出
  //   allowMultiInstance=true     → 拿不到锁时转交库级判定：
  //       选到**空闲库** → 放行（m10SelfLib 登记后继续启动）
  //       选到**已占用库** → 写唤醒信号让已有实例聚焦切库，自己退出（不落库，不做同库并发）
  let m10Handoff = false; // true = 已把控制权交回已有实例，本进程须退出
  if (allowMultiInstance && !gotLock) {
    diag('M10 多实例已开启：全局锁被占用 → 转交库级互斥判定');
    // 读取本实例将要打开的库（与 loadSettings 同判据的最简复刻：activeLibraryId → libraries[id].path）
    let wantLib = null;
    try {
      const rawSettings = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'));
      const libs = (rawSettings && Array.isArray(rawSettings.libraries)) ? rawSettings.libraries : [];
      const act = libs.find((l) => l && l.id === (rawSettings && rawSettings.activeLibraryId));
      wantLib = (act && act.path) ? act.path : (libs[0] && libs[0].path) || null;
    } catch {}
    m10LoadRegistry();
    const busyPid = m10QueryOccupied(wantLib);
    if (wantLib && busyPid) {
      diag('M10 目标库已被实例占用 pid=' + busyPid + ' lib=' + path.resolve(String(wantLib))
        + ' → 唤起已有实例并切库，本实例退出');
      m10RequestFocus(wantLib);
      m10Handoff = true;
    } else {
      diag('M10 目标库空闲（lib=' + (wantLib ? path.resolve(String(wantLib)) : 'null')
        + '）→ 放行多开，本实例登记占用后继续启动');
      // 登记推迟到 whenReady（此时窗口/库已就绪，见下方 m10RegisterOccupied 调用点）
    }
  }
  if (!gotLock && !m10Handoff) {
    diag('未获得单实例锁，退出。若有残留实例请到任务管理器结束「Glean.exe」；'
      + '或以 --allow-multi-instance 参数启动可跳过此检查');
    app.quit();
    return;
  }
  if (m10Handoff) {
    diag('M10 已完成唤起交接（focus 信号已写），退出本实例');
    app.quit();
    return;
  }

  // ---------- v2.2 userData 迁移（需求 #3 改名 Glean） ----------
  // productName 改为 Glean 后，Electron 默认 userData 从 Roaming\摘抄集 漂到 Roaming\Glean，
  // 不迁移则设置/库列表/同步凭据全部"丢失"。策略（07 需求 #3 拍板口径 2）：
  //   新目录无数据 && 旧目录有数据 → 整目录搬迁（排除缓存类子目录），成功写标记，失败 setPath 回退旧目录 + app:notice 提示
  let userDataNotice = null; // 窗口就绪后经 app:notice 推给渲染层 toast
  function copyDirTree(src, dest) {
    const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'ShaderCache',
      'Crashes', 'blobs-storage', 'Partitions', 'Service Worker', 'Shared Dictionary',
      // 运行时易变文件：不是用户数据（新实例自建），且旧实例残留句柄会 EBUSY 打断整场迁移
      'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket']);
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      if (SKIP.has(name) || name.startsWith('.glean-')) continue;
      const from = path.join(src, name);
      const to = path.join(dest, name);
      const st = fs.statSync(from);
      if (st.isDirectory()) copyDirTree(from, to);
      else fs.copyFileSync(from, to);
    }
  }
  (function migrateUserData() {
    // v2.9 P1：新增本地库文件 glean.db 作为「有用户数据」的判据（《方案》§5.1）
    // 为什么要加：用户若在「有 db 的机器」上用过 v2.9 再升级重装，旧目录里可能只有 glean.db
    // 而没有 settings.json（手动删过设置 / 极早期就生成了 db）→ 不加这一项，整场迁移会被静默跳过。
    // 两处 hasAny 共用同一个数组（旧目录 + 新目录），一次改到位：新目录只有 db 时也不会重复搬。
    // 副作用的唯一风险是「全新安装被误判为有数据」——只有 legacyDir 存在才可能，而全新安装时
    // 该目录本身不存在，分支在更早的 !hasAny(legacyDir) 之前就退出了（前提：别在启动早期 mkdir 旧目录）。
    const DATA_MARKERS = ['settings.json', 'sync-config.json', 'sync-state.json', 'glean.db'];
    const hasAny = (dir) => DATA_MARKERS.some((n) => fs.existsSync(path.join(dir, n)));
    try {
      const newDir = app.getPath('userData');
      const legacyDir = path.join(path.dirname(newDir), '摘抄集');
      if (fs.existsSync(path.join(newDir, '.glean-migrated'))) return; // 已迁移过
      if (!hasAny(legacyDir)) return; // 旧目录无数据（全新安装），无需迁移
      if (hasAny(newDir)) { diag('userData 迁移跳过：新目录已有数据 newDir=' + newDir); return; }
      try {
        copyDirTree(legacyDir, newDir);
        fs.writeFileSync(path.join(newDir, '.glean-migrated'), new Date().toISOString(), 'utf-8');
        diag('userData 迁移完成：' + legacyDir + ' → ' + newDir + '（旧目录保留作回退保险）');
      } catch (err) {
        // 迁移失败：回退旧目录继续用，数据不丢
        if (typeof app.setPath === 'function') app.setPath('userData', legacyDir);
        userDataNotice = '数据目录搬迁失败，已回退原目录继续使用（' + String(err && err.message).slice(0, 80) + '）';
        diag('userData 迁移失败，已回退: ' + legacyDir + ' ← ' + (err && err.message));
      }
    } catch (err) {
      diag('userData 迁移探测异常（忽略，按现状运行）: ' + (err && err.message));
    }
  })();

  // 主进程未捕获异常兜底：任何启动期异常都要留痕，否则只能看到「没反应」
  process.on('uncaughtException', (err) => {
    diag('主进程未捕获异常: ' + (err && err.stack ? err.stack : String(err)));
  });
  process.on('unhandledRejection', (reason) => {
    diag('主进程未处理的 Promise 拒绝: ' + (reason && reason.stack ? reason.stack : String(reason)));
  });
  app.on('child-process-gone', (_e, details) => {
    diag('子进程异常退出 child-process-gone: ' + JSON.stringify(details));
  });

  let win = null;

  // ---------- 设置持久化 ----------
  function settingsFile() {
    return path.join(app.getPath('userData'), 'settings.json');
  }

  function loadSettings() {
    const defaults = {
      // v3.5.3：默认主题 'auto' → 'zhi'（纸 · 纯白；与 renderer.js SETTINGS_DEFAULTS 同步改，
      //   两处是「同一默认的两个落点」，只改一处会出现平台默认不一致）。'auto' 仍是面板可选项。
      theme: 'zhi', // auto | 具体主题 id（见 renderer.js 的 THEMES）
      fontSize: 16,
      lineHeight: 2,
      mode: 'preview', // preview | edit | markdown（v2.19 B7：二值扩三值；旧值 'read' 经 normalizeMode 归一到 preview）
      // v3.2 REQ #17：默认视图 = 列表（tree | list；老配置里显式的 tree 仍被尊重 ——
      //   渲染层恢复白名单不含 'tree'，故 'tree' 走 fallback 分支保留，不受本次默认值变更影响）
      sidebarView: 'list',
      syntaxHelp: true, // 编辑模式显示语法提示条
      lastTemplate: 'blank', // 上次用过的模板
      libraries: [], // [{ id, name, path }]
      // v3.0 批 10（REQ-3003）：自建场景（每项与 renderer SCENE_DEFS 条目同构 + custom:true）。
      //   主进程只保形状（Array 守卫在下方归一段），逐条白名单归一在渲染层 normalizeUserScenes。
      userScenes: [],
      // v3.9.2（若云老师 #2）：功能存储目录绑定（与 renderer.js SETTINGS_DEFAULTS 同步）——
      //   { [diary|note|meeting|writing]: '' | '@active' | 库id }；Object.assign 兜底即兼容旧配置，无需迁移。
      fnLib: { diary: '', note: '', meeting: '', writing: '' },
      // v3.12.16（BUG-2）：首绑引导「只弹一次」记忆（与 renderer SETTINGS_DEFAULTS 同步）
      fnLibGuide: { diary: false, note: false, meeting: false, writing: false },
      // v3.13.0（随身同步）：局域网直连服务配置（与 renderer SETTINGS_DEFAULTS 同步）。
      //   enabled=false 出厂即关；token='' 首次在「随身同步」页开启时由主进程随机生成。
      sync: { enabled: false, port: 26136, token: '' },
      activeLibraryId: null,
      lastFile: null, // { libraryId, rel }
      // v2.18 T4：最近打开 / 置顶文档（Array<{ libraryId, rel, at }>；最新在前；recentDocs 截断 20）
      recentDocs: [],
      pinnedDocs: [],
      scroll: {}, // { 'libraryId:rel': ratio }
      excerptDir: null, // 兼容旧版本字段
      // ---- v1.5.0 新增（02 §5 D3）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      fontBody: null, // 正文槽：null=跟随主题预设；'serif' | 'kai' | 'ui'
      readerMode: 'scroll', // scroll | paged（滚动位移式翻页）
      columns: 1, // 1 | 2（双栏，阅读区 ≥824px 才可用）
      paperCenter: null, // 纸张卡片化：null=跟随主题预设；true/false 手动覆盖
      contentWidth: null, // 行宽：null=跟随主题预设→v3.7 起回退满幅（出厂即满幅）；640 | 720 | 880 | 'full'
      typewriter: false, // 打字机定位（仅编辑模式生效）
      zen: false, // 无干扰模式
      panelSections: { theme: true, font: true, reader: true, bg: true }, // 外观面板分区折叠状态
      // ---- v2.2.0 新增（06 §14）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      // ★ v3.2 REQ #2：tagSelection（标签跨库记忆）随类型筛选胶囊退役 —— 默认值不再下发；
      //   旧配置里残留的键不会被读取（渲染层已无消费点），也不需要迁移/清理。
      readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, // 阅读背景（§14.2）
      previewOn: false, // 编辑同步预览开关（§14.3）
      fullscreenHintShown: false, // v2.2 #11：首次进入沉浸全屏的一次性提示已弹过？
      officeHintShown: false, // v3.0 批 4（REQ-2012）：Office 导入降级清单「不再提示」一次性位（Object.assign 兜底即兼容旧配置）
      officeExportHintShown: false, // v3.0 批 5（REQ-2102）：导出保真边界告知「不再提示」一次性位（Object.assign 兜底即兼容旧配置）
      clipSaveImages: false, // v3.0 批 5（REQ-2106）预留开关：剪藏保存图片副本（默认关＝仅保留链接；下载+落盘实现排 v3.1）
      // ---- v2.3.0 新增（08 PRD §1）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      reducedMotion: false, // 减弱动效开关（§1 拍板 3：手动开=强制减弱，手动关=跟随系统 prefers-reduced-motion）
      syncDialogTab: 'github', // 同步弹窗记忆 Tab（v2.5 R8：github/gitee/common；旧值渲染层回落）
      // ---- v2.4.0 新增（12 需求）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      sidebarCollapsed: false, // C1 侧边栏收起（v2.16 M3-a 起保留为派生量 = sidebarLevel === 2，名字不许删）
      // ---- v2.16 M3-a 新增（侧栏三级折叠）：0 卡片列 / 1 48px 首字圆标条 / 2 全隐藏 ----
      //   sidebarLevel 是唯一真源；老配置只有布尔 sidebarCollapsed（无此键）→ 渲染层 init() 归一迁移
      //   （true → 2 / false → 0）。Object.assign 兜底即兼容旧配置，无需主进程迁移代码。
      sidebarLevel: 0, // v2.16 M3-a 侧栏三档折叠（0/1/2）
      // ---- V3.6 R1 新增（苹果系视觉改版 §1.1）：列表列宽档位 320 标准 / 384 宽档 ----
      //   渲染层 init 归一（非 384 → 320）+ body[data-sidebar-w] 驱动 CSS --sidebar-w 覆盖；
      //   收起态 margin-left 已变量化 calc(-1 * var(--sidebar-w))，档位切换自动跟随（D-4 裁决）。
      sidebarW: 320,
      // ---- V3.6 R3/R4 新增（苹果系视觉改版 §3/§4）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   previewCleanAuto：预览档自动满幅总开关（v3.77.0 默认改关：预览=顶栏常驻；手动退出只做会话级降级，
      //     不跨启动持久化。用户反馈：预览时顶栏要常驻、悬浮抬头易误触）。
      //   modeLastWritable：Ctrl+E 二值往返记忆的上次可写档（'edit'|'markdown'；渲染层消费点
      //     三元白名单「=== 'markdown' ? … : 'edit'」，磁盘残留非法值安全回落）。
      previewCleanAuto: false,
      modeLastWritable: 'edit',
      // ---- v3.78.0 新增（RAG 私有知识库问答）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   ragApiBase：RAG 后端地址（问答面板 ⚙ 配置一次全局共用）；'' = 未配置（发问时面板提示）。
      //   ragKbMap：{ [libraryId]: kbId } 按库绑定知识库；无绑定 = 查全部启用库（后端语义）。
      ragApiBase: '',
      ragKbMap: {},
      // ---- v2.18 M1 新增（常驻功能标签栏 rail）：当前功能标签 id（首批仅 'docs'）----
      //   与 settings.sidebarLevel 同源持久化；缺失/非法由渲染层归一为 'docs'，旧数据无需迁移。
      sideTab: 'docs',
      topbarCollapsed: false, // C2 顶栏收起
      topbarCompact: true, // v2.5 R1 顶栏次级控件收进「⋯」（默认极简）
      mindmapStyle: 'mono', // v2.5 R6 脑图风格（mono/level/branch/board）
      diaryTemplate: null, // F1 日记模板；null → 渲染层 DEFAULT_DIARY_TPL 兜底
      // ---- v2.7.0 新增（17 需求 R3）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      typePaths: { diary: '日记', note: '笔记', meeting: '会议', todo: '待办' }, // 类型归档路径（相对当前库，用户可在类型工具列右键改）
      // ---- v2.16 新增（M1-a 固定工作台）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      // 固定工作台绑定：每个类型一个固定**绝对路径**（不随当前库切换）；null = 回落「当前库下 typePaths[key] / DEF_PATH[key]」相对目录。
      //   读写由 workbench/ 子模块承接（挂载见下方 whenReady；8 通道全在模块内 register → main.js handle 计数不变）。
      //   ⚠ 分叉点名：ai/host-boot.js:120 另有一份 typePaths defaults（无头 MCP 侧、无 workbenchPaths），与 GUI settings 是两份 defaults，改语义须两处同步。
      workbenchPaths: { diary: null, note: null, meeting: null, todo: null },
      // ---- v2.8.0 新增（规范五）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      todoFilter: 'all', // 待办视图筛选：all | open | done
      todoCollapsedRels: [], // 待办视图折叠态组（按来源文档 rel 记忆，[] = 全展开）
      // ---- v3.3 批次二（V3.2 遗留 #15 / B1-2）：任务工作台三键（Object.assign 兜底即兼容旧配置）----
      //   taskScope 五档与 tasks:list 的 scope 同名（day/week/month/year/all）；
      //   taskState 三档与 tasks:list 的 state 同名（all = 不下发该参数）；
      //   taskAnchor 空串 = 渲染层取「今天」（不在配置里写死日期，跨天/换机器都不会停在旧日子）。
      //   ★ 上面两个旧键（todoFilter / todoCollapsedRels）保留：todoCollapsedRels 仍是折叠态真源，
      //     只是语义从「来源文档 rel」改成「日期桶 key」；todoFilter 已被 taskState 取代但**不删键**
      //     （老配置文件里可能有，删了反而要写迁移）。
      taskScope: 'day',
      taskState: 'all',
      taskAnchor: '',
      // ---- v2.9.0 新增（P4 块 A 粒子预算）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      fxLevel: 'standard', // 粒子强度（off/standard/rich）；reducedMotion 优先级更高（渲染层 fxAllowed 裁决）
      // ---- v2.16 M5-b1 新增（AI 一等栏三态）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   （原 v2.11 的悬浮窗几何 + 贴边停靠两键随 #ai-pane 改一等栏整体退役，旧值直接丢弃）
      aiPaneState: 'expanded', // AI 一等栏态：'expanded'|'rail'|'hidden'（三态单一真源）
      aiPaneW: 380, // AI 一等栏展开态宽（px，钳制 [300,560]）
      // ---- v3.1 批次三 REQ #14② 新增（AI 面板左中右换位）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   位置真源：'right'（默认，现状）| 'left'（插到左侧栏与正文之间）。
      //   ★ 「左侧栏」= 活动栏 + 文档树那一整块合体卡片，换位时它不动，只把 AI 插到它右边。
      //   DOM 载体：body[data-ai-side]；实际换位由 CSS 的 order 完成（见 styles.css 同名段）。
      aiPaneSide: 'right',
      // ---- v2.18 M9 新增（V18-10 悬浮球回归 · 路线 B）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   bubbleOn：悬浮球总开关（默认开，可在「主题/外观」弹窗里关掉）；渲染层 applyBubble() 是唯一消费者。
      bubbleOn: true,
      //   bubblePos：拖动后的位置记忆 = { left, top }（视口坐标，球体左上角）；null = 默认右下角（CSS 兜底）。
      bubblePos: null,
      // ---- v2.18 M9 二期（V18-10 桌面客户端图标）新增：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   desktopBubblePos：桌面图标拖动后的位置记忆 = { left, top }（**屏幕坐标**，图标窗左上角）；
      //     null = 默认右下角（主进程 defaultPos 算）。
      //   ★ 无「开关」键：显示条件 = **仅主窗最小化时**（由 main.js 主窗 minimize/restore 事件驱动，
      //     不走用户设置；原 desktopBubbleOn 随同日早些时候的「动作环」口径一并退役）。
      desktopBubblePos: null,
      // ---- v2.18 M10 新增（V18-11 多开产品化）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      //   allowMultiInstance：多实例总开关（**默认 false = 保守**，不改既有单实例体验）。
      //     false → 与 M9 逐字节等价：requestSingleInstanceLock 拿不到即退出。
      //     true  → 请求锁前先做「库级互斥」检查：选到**已占用库**的实例仍唤起已有实例（不落库、
      //             不做同库并发 —— 总表 §4 C 方案不做）；选到**空闲库**则放行，由此实现「有条件多开」。
      //   ★ 逃生闸（--allow-multi-instance / EXCERPT_ALLOW_MULTI=1）优先级最高：命中则**完全跳过**
      //     锁与库级互斥（语义冻结，见 main.js 单实例锁段）。
      allowMultiInstance: false,
      // ---- v2.13 M1.2 新增（④ §6.1，Glean 作为 MCP 服务端）：Object.assign 浅合并会整体接管该对象 → 合并后单独归一（见下方 normalizeMcpServer） ----
      mcpServer: {
        exposed: true,     // ★ 真·总闸：false → --glean-mcp 无头分支拒绝服务（§6.1.1）
        autoShim: true,    // 启动时是否确保 glean-mcp.cmd shim 存在（false 则不再生成/刷新）
        // v3.86.0：+append_section（需求池 #3 补充候选收尾，Obsidian「指定标题下追加」对位）。
        //   写工具两只（append_diary / append_section）同挂 allowAppend 总闸，默认全放行（fail-open）。
        toolAllow: ['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary', 'append_section'],
        allowAppend: true, // 写入口总闸（false = tools/list 不返回 append_diary / append_section、tools/call 也拒）
      },
    };
    let s = defaults;
    try {
      const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'));
      // v2.16 M3-a：侧栏三档折叠老配置迁移——**必须在此处**做：defaults 已含 sidebarLevel:0，
      //   一旦 Object.assign 就再区分不出「磁盘缺失该键」。磁盘无合法 sidebarLevel、只有布尔
      //   sidebarCollapsed 时映射 true = 2（全隐藏）/ false = 0（卡片列）；随后回填派生量。
      if (raw && raw.sidebarLevel !== 0 && raw.sidebarLevel !== 1 && raw.sidebarLevel !== 2) {
        raw.sidebarLevel = raw.sidebarCollapsed ? 2 : 0;
      }
      if (raw && (raw.sidebarLevel === 0 || raw.sidebarLevel === 1 || raw.sidebarLevel === 2)) {
        raw.sidebarCollapsed = raw.sidebarLevel === 2; // 派生量回填（名字保留：老门禁 /sidebarCollapsed/ 依赖）
      }
      s = Object.assign(defaults, raw);
    } catch {}

    // 旧配置迁移 / 首次启动自动登记候选库
    if (!Array.isArray(s.libraries) || s.libraries.length === 0) {
      s.libraries = [];
      const seeds = [];
      // 便携版目录优先级最高：换机后解压即用
      for (const dir of portableLibraryDirs()) {
        if (!seeds.includes(dir)) seeds.push(dir);
      }
      if (s.excerptDir && fs.existsSync(s.excerptDir) && !seeds.includes(s.excerptDir)) {
        seeds.push(s.excerptDir);
      }
      for (const dir of DEFAULT_LIBRARY_DIRS) {
        if (fs.existsSync(dir) && !seeds.includes(dir)) seeds.push(dir);
      }
      seeds.forEach((dir, i) => {
        s.libraries.push({ id: 'lib-' + (i + 1), name: path.basename(path.dirname(dir)), path: dir });
      });
    }
    if (!s.activeLibraryId || !s.libraries.some((l) => l.id === s.activeLibraryId)) {
      s.activeLibraryId = s.libraries.length ? s.libraries[0].id : null;
    }
    // v2.13 M1.2：mcpServer 归一（浅合并会整体接管该对象，缺字段须逐项补齐，见 normalizeMcpServer）
    s.mcpServer = normalizeMcpServer(s.mcpServer);
    // v2.18 M6（V18-05，R3）：云端条目的「本地信任」状态 —— **与 mcpGrants 并列的独立命名空间**。
    //   阶段一（只读目录）**无写入点**，此处仅预置形状（空对象），避免阶段二接「启用」时再动 settings 归一路径。
    //   ★ 门禁钉住：云端下发的任何字段都不得写进这里 / 更不得写进 mcpGrants。
    if (!s.cloudTrust || typeof s.cloudTrust !== 'object' || Array.isArray(s.cloudTrust)) s.cloudTrust = {};
    // v3.0 T-03（REQ-2003）：场景 override —— 与 cloudTrust 同款形状守卫（只存 diff 的双层对象）。
    //   逐键白名单归一在渲染层 normalizeSceneOverrides（init 内，有变化走 persist 落盘）；主进程只保形状。
    if (!s.sceneOverrides || typeof s.sceneOverrides !== 'object' || Array.isArray(s.sceneOverrides)) s.sceneOverrides = {};
    // v3.0 批 10（REQ-3003）：自建场景 —— 与 cloudTrust / sceneOverrides 同款形状守卫（主进程只保形状）。
    if (!Array.isArray(s.userScenes)) s.userScenes = [];
    return s;
  }

  let settings = loadSettings();

  function saveSettings() {
    try {
      fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
      fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
    } catch (err) {
      diag('设置保存失败: ' + err.message);
    }
  }
  saveSettings();

  // ---------- v2.13 M1.5：无头分支已上移至文件顶部（旧 v2.4 F3/F4 分支为死路径，见文件头注释）----------
  // 无头启动（MCP / CLI）现由 ai/host-boot.js 承接：main.js 顶层分流后即 require('./mcp-server').runMcp / runCli，
  // 不建窗口、不迁移 userData、不注册 GUI IPC。此处 HEADLESS 分支删除后，GUI 模式零行为变化（HEADLESS 在 GUI 恒假）。

  // ---------- v2.2 #13 标题栏 overlay 配色（与 renderer.js THEMES 的 panel/text 一一对应）----------
  // 主进程无法 require 渲染层常量，故此处单点维护一份「theme id → { color, symbol }」映射；
  // 色值抄自 styles.css 各主题变量块的 `--panel`（与顶栏实际底色一致，避免控制钮色带留色差），
  // 符号色抄自 `--text`；渲染层切主题时经 app:titlebar-overlay 覆盖。
  const TITLEBAR_THEME = {
    paper:     { color: '#efece4', symbol: '#3a352c' },
    sepia:     { color: '#ece0c6', symbol: '#43382a' },
    green:     { color: '#dde7d9', symbol: '#30402f' },
    celadon:   { color: '#e0e9ea', symbol: '#2c3d40' },
    dark:      { color: '#292622', symbol: '#d8d2c4' },
    night:     { color: '#252b3d', symbol: '#cdd6ea' },
    ink:       { color: '#191919', symbol: '#e8e8e8' },
    songyan:   { color: '#333E48', symbol: '#D6ECF0' },
    sujuan:    { color: '#F5E4DA', symbol: '#425066' },
    gongqiang: { color: '#46363E', symbol: '#FFFDE8' },
    yuguo:     { color: '#E0EDEB', symbol: '#22403C' },
    dunhuang:  { color: '#4A372A', symbol: '#E8DCC5' },
    songci:    { color: '#C8DAD6', symbol: '#3A3A3A' },
    taoyao:    { color: '#F1DCDC', symbol: '#4A3038' },
    xinghan:   { color: '#232936', symbol: '#D0D8E0' },
    // ---- v2.3 A1 三色中性主题（06 §15.1.1 定稿：color=--panel、symbol=--text，id 与渲染层 THEMES 一致） ----
    mo:        { color: '#161616', symbol: '#EDEDED' }, // 墨 · OLED（panel #161616 / text #EDEDED）
    zhi:       { color: '#F7F7F6', symbol: '#1F1F1F' }, // 纸 · 纯白打印纸（panel #F7F7F6 / text #1F1F1F）
    yan:       { color: '#EBEAE7', symbol: '#262523' }, // 岩 · 柔灰（panel #EBEAE7 / text #262523）
  };
  const TITLEBAR_HEIGHT = 40; // 与顶栏视觉高度对齐（标题栏 overlay 色带高度）
  function titlebarOverlayFor(themeId) {
    let id = themeId;
    // 'auto' 或未知 id → 按系统深浅色回落到 paper / dark（与渲染层 effectiveTheme 同口径）
    if (id === 'auto' || !TITLEBAR_THEME[id]) id = nativeTheme.shouldUseDarkColors ? 'dark' : 'paper';
    return TITLEBAR_THEME[id] || TITLEBAR_THEME.paper;
  }

  // 渲染层未捕获异常回传（renderer.js 的 reportDiag 调用），与 bootstrap 的 diag 同一份日志文件
  ipcMain.handle('diag:append', (_e, kind, detail) => {
    diag('renderer ' + kind + ': ' + detail);
    // v3.9.5：顺路把日志路径带回渲染层，「设置 → 诊断日志」页据此展示/打开（零新增通道）
    return { path: diagLogPath };
  });

  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (_e, patch) => {
    const p = (patch && typeof patch === 'object') ? Object.assign({}, patch) : {};
    // v3.48.0：功能档「读写根」的保留键 —— 只改内存、**绝不落盘**（重启必须回落到活动库，
    //   否则下次启动会莫名其妙把日记写到上次那个库）。库不存在 → 当成清空（不编造路径）。
    if (Object.prototype.hasOwnProperty.call(p, '__readRoot')) {
      const v = typeof p.__readRoot === 'string' ? p.__readRoot : '';
      readRootLibId = (v && findLib(v)) ? v : '';
      delete p.__readRoot;
      // 读写根库也要有索引，否则日记档的统计/条数是空的（索引原先只在切库时排）
      try { if (readRootLibId) scheduleIndex(findLib(readRootLibId)); } catch (_) {}
    }
    Object.assign(settings, p);
    saveSettings();
    return settings;
  });

  // ---------- v3.13.0 随身同步（局域网直连：手机 App ↔ 桌面，零云端、数据不出网段）----------
  //   架构裁决（2026-11-09，若云老师拍板 App + 数据互通，云服务确认框关闭 → 本地实现）：
  //   桌面端内置一个小型 HTTP 服务（0.0.0.0:26136），手机 App 在同一 Wi-Fi 下直连。
  //   数据权威源仍是本地库 —— 手机只「读摘要 / 写收件箱」，不上传整库、不经任何第三方服务器。
  //   鉴权：X-Glean-Token 头必须等于 settings.sync.token（首开开关时随机生成）。
  //   ★ 通道计数：新增 handle 2 条（sync:config-get / sync:config-set），门禁基线 36→38。
  const SYNC_CAPTURE_DIR = '随身收件箱'; // 手机随手记落库的固定子目录（相对当前库根）
  const SYNC_PORT_DEFAULT = 26136;
  let syncSrv = null; // http.Server | null

  function syncNormalize() {
    // 归一 settings.sync（旧配置无此键 / 字段类型漂移都兜底；Object.assign 语义，不迁移直接可用）
    if (!settings.sync || typeof settings.sync !== 'object') settings.sync = {};
    const s = settings.sync;
    if (!(Number.isFinite(s.port) && s.port >= 1024 && s.port <= 65535)) s.port = SYNC_PORT_DEFAULT;
    if (typeof s.enabled !== 'boolean') s.enabled = false;
    if (typeof s.token !== 'string') s.token = '';
    return s;
  }

  function sanitizeCaptureName(t) {
    // 文件名消毒：非法路径字符一律替换，长度截断 60（Windows MAX_PATH 保险）
    const base = String(t || '').trim() || '随手记';
    return base.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 60);
  }

  function syncSnippet(raw, n) {
    // 正文摘要：去 markdown 修饰与空白后截断（给手机列表一行预览用）
    // v3.13.3：front-matter 剥离与 Rust 侧 sync_snippet 同口径——先 trimStart 判 '---' 开头，
    //   找不到闭合 '\n---' 就整段置空（绝不把元数据漏进摘要下发到手机）。
    //   旧正则 /^---\s*[\s\S]*?---\s*/ 要求闭合围栏，未闭合时整个元数据段原样进摘要。
    let src = String(raw || '');
    const t = src.trimStart();
    if (t.startsWith('---')) {
      const pos = t.indexOf('\n---', 3);
      if (pos === -1) {
        src = '';
      } else {
        const after = t.slice(pos + 4);
        src = after.startsWith('\n') ? after.slice(1) : after;
      }
    }
    const text = src
      .replace(/^#.*$/gm, '') // 标题行（标题单独下发）
      .replace(/^>\s*\[!\w+\][^\n]*$/gm, '') // callout 头
      .replace(/[*_`~>#\[\]()!]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.slice(0, n || 80);
  }

  function syncReadRecent(limit) {
    // 最近摘录：按 mtime 倒序取前 N 篇再读元信息（避免整库全读；大库也只烧 80 篇 IO）
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) return { lib: '', items: [] };
    const flat = flatten(scanTree(lib.path, '', 0), [], '')
      .filter((f) => /\.md$/i.test(f.name) && !f.binary)
      .sort((a, b) => (b.mtime || 0) - (a.mtime || 0))
      .slice(0, 80);
    const items = [];
    for (const f of flat) {
      let words = 0;
      let snippet = '';
      try {
        const raw = fs.readFileSync(safeJoin(lib.path, f.rel), 'utf-8');
        words = raw.replace(/\s/g, '').length;
        snippet = syncSnippet(raw, 96);
      } catch {}
      items.push({ rel: f.rel, title: f.title || f.name, date: f.date || '', mtime: f.mtime || 0, words, snippet });
      if (items.length >= (Number.isFinite(limit) ? Math.min(limit, 100) : 50)) break;
    }
    return { lib: lib.name || '', items };
  }

  function syncHandle(req, res, body) {
    const urlPath = String(req.url || '').split('?')[0];
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Glean-Token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    const sendJson = (code, obj) => {
      res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors));
      res.end(JSON.stringify(obj));
    };
    const token = String(req.headers['x-glean-token'] || '');
    if (!settings.sync.token || token !== settings.sync.token) {
      sendJson(401, { ok: 0, error: '配对码不匹配' });
      return;
    }
    try {
      if (req.method === 'GET' && urlPath === '/glean/v1/ping') {
        const lib = activeLib();
        const count = lib && fs.existsSync(lib.path)
          ? flatten(scanTree(lib.path, '', 0), [], '').filter((f) => /\.md$/i.test(f.name)).length : 0;
        sendJson(200, { ok: 1, app: 'glean', lib: lib ? (lib.name || '') : '', count });
      } else if (req.method === 'GET' && urlPath === '/glean/v1/recent') {
        sendJson(200, Object.assign({ ok: 1 }, syncReadRecent(50)));
      } else if (req.method === 'POST' && urlPath === '/glean/v1/capture') {
        let payload = null;
        try { payload = JSON.parse(body.toString('utf-8') || '{}'); } catch { payload = null; }
        const title = payload && typeof payload.title === 'string' ? payload.title : '';
        const content = payload && typeof payload.content === 'string' ? payload.content : '';
        if (!content.trim()) { sendJson(400, { ok: 0, error: '内容为空' }); return; }
        const lib = activeLib();
        if (!lib || !fs.existsSync(lib.path)) { sendJson(409, { ok: 0, error: '当前没有打开的库' }); return; }
        const dir = safeJoin(lib.path, SYNC_CAPTURE_DIR);
        fs.mkdirSync(dir, { recursive: true });
        const d = new Date();
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        let rel = SYNC_CAPTURE_DIR + '/' + sanitizeCaptureName(title) + '-' + hh + mm + '.md';
        let abs = safeJoin(lib.path, rel);
        let k = 1; // 同分钟同名 → 序号后缀，绝不覆盖已有文件
        while (fs.existsSync(abs)) { rel = SYNC_CAPTURE_DIR + '/' + sanitizeCaptureName(title) + '-' + hh + mm + '-' + k + '.md'; abs = safeJoin(lib.path, rel); k++; }
        const md = '# ' + String(title || '随手记').replace(/\r?\n/g, ' ').slice(0, 60) + '\n\n> 来自随身 App · ' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + hh + ':' + mm + '\n\n' + content.trim() + '\n';
        fs.writeFileSync(abs, md, 'utf-8');
        sendJson(200, { ok: 1, rel });
      } else {
        sendJson(404, { ok: 0, error: '未知路径' });
      }
    } catch (err) {
      sendJson(500, { ok: 0, error: '服务内部错误' });
      diag('sync 请求处理异常: ' + (err && err.message));
    }
  }

  function syncApply() {
    const s = syncNormalize();
    const wantOn = !!(s.enabled && s.token);
    if (wantOn && syncSrv && syncSrv.port === s.port) return; // 已在跑且端口未变
    if (syncSrv) { try { syncSrv.close(); } catch {} syncSrv = null; }
    if (!wantOn) return;
    try {
      const srv = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => { chunks.push(c); if (chunks.reduce((n, b) => n + b.length, 0) > 512 * 1024) req.destroy(); }); // 512KB 上限
        req.on('end', () => { try { syncHandle(req, res, Buffer.concat(chunks)); } catch {} });
      });
      srv.on('error', (err) => { diag('sync 服务错误: ' + (err && err.message)); try { srv.close(); } catch {} if (syncSrv === srv) syncSrv = null; });
      srv.listen(s.port, '0.0.0.0');
      srv.port = s.port;
      syncSrv = srv;
      diag('随身同步服务已启动 :' + s.port);
    } catch (err) {
      diag('sync 服务启动失败: ' + (err && err.message));
      syncSrv = null;
    }
  }

  ipcMain.handle('sync:config-get', () => {
    const s = syncNormalize();
    return Object.assign({}, s, { running: !!syncSrv, port: s.port });
  });

  ipcMain.handle('sync:config-set', (_e, patch) => {
    const cur = syncNormalize();
    const next = Object.assign({}, cur, (patch && typeof patch === 'object') ? patch : {});
    if (!(Number.isFinite(next.port) && next.port >= 1024 && next.port <= 65535)) next.port = SYNC_PORT_DEFAULT;
    if (typeof next.enabled !== 'boolean') next.enabled = cur.enabled;
    // 首次开启且无配对码 → 随机生成（16 位 hex；只在此处生成，绝不在渲染层造）
    if (next.enabled && !next.token) next.token = require('crypto').randomBytes(8).toString('hex');
    if (!next.enabled) next.token = next.token || ''; // 关闭保留 token（再开不换码）
    settings.sync = next;
    saveSettings();
    syncApply();
    return Object.assign({}, syncNormalize(), { running: !!syncSrv });
  });

  // ---------- v2.2 #13 标题栏 overlay 随主题 ----------
  // 渲染层切主题时下发 {color,symbolColor}；Win10 老版本无 setTitleBarOverlay → catch 静默降级
  // （系统标题栏保持不变，应用内主题照常切换）。参数校验只取字符串，防注入异常值。
  ipcMain.handle('app:titlebar-overlay', (_e, opts) => {
    try {
      if (win && !win.isDestroyed() && typeof win.setTitleBarOverlay === 'function' && opts) {
        win.setTitleBarOverlay({
          color: String(opts.color || ''),
          symbolColor: String(opts.symbolColor || ''),
          height: TITLEBAR_HEIGHT,
        });
        return true;
      }
    } catch (err) {
      diag('setTitleBarOverlay 失败（已降级为系统标题栏）: ' + (err && err.message));
    }
    return false;
  });

  // ---------- V3.6 R5：自绘红绿灯三钮的窗口控制通道 ----------
  // titleBarOverlay 退役后，最小化/最大化还原/关闭由渲染层 .win-controls 经这三条 IPC 承接。
  // 关闭前的未保存确认在渲染层（guardDirty）先行，主进程只管关。
  ipcMain.handle('win:minimize', () => {
    try { if (win && !win.isDestroyed()) win.minimize(); } catch (err) { diag('win:minimize 失败: ' + (err && err.message)); }
    return true;
  });
  ipcMain.handle('win:maximize-restore', () => {
    try {
      if (win && !win.isDestroyed()) (win.isMaximized() ? win.unmaximize() : win.maximize());
    } catch (err) { diag('win:maximize-restore 失败: ' + (err && err.message)); }
    return true;
  });
  ipcMain.handle('win:close', () => {
    try { if (win && !win.isDestroyed()) win.close(); } catch (err) { diag('win:close 失败: ' + (err && err.message)); }
    return true;
  });

  // ---------- v2.2 #11 沉浸全屏 ----------
  // 盖任务栏的真全屏（与 #10 的 maximize 保留任务栏相区分）；F11 由 createWindow 的 before-input-event 拦截。
  // Esc 退出的「面板优先」判定在渲染层（主进程不知道弹层是否打开），渲染层仅在无面板且全屏态时回调本通道。
  ipcMain.handle('app:toggle-fullscreen', () => {
    try {
      if (win && !win.isDestroyed()) {
        win.setFullScreen(!win.isFullScreen());
        return !!win.isFullScreen();
      }
    } catch (err) {
      diag('setFullScreen 失败: ' + (err && err.message));
    }
    return false;
  });

  // ---------- v2.2 #7 阅读背景（§14.2 / D12）----------
  // 选图 → 复制进 userData/backgrounds/（防原文件移动/删除后失效）→ 返回应用内引用 + dataURL。
  // 传 existingPath 时只读回 dataURL（不弹对话框），供启动时恢复已保存背景。
  // 走 dataURL 而非 file://：CSP 未改（img-src 含 data:），file:// 兜底预案见 06 §14.7 D12。
  const BG_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
  function bgDataUrl(abs) {
    const ext = path.extname(abs).slice(1).toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
      : ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext || 'png');
    return 'data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64');
  }
  ipcMain.handle('app:pick-background', async (_e, existingPath) => {
    try {
      // 分支 A：已有路径 → 只读回（启动恢复）
      if (typeof existingPath === 'string' && existingPath) {
        if (!fs.existsSync(existingPath)) return { ok: false, expired: true };
        return { ok: true, path: existingPath, name: path.basename(existingPath), size: fs.statSync(existingPath).size, dataUrl: bgDataUrl(existingPath), reused: true };
      }
      // 分支 B：弹对话框选图 → 复制进 userData/backgrounds/
      const res = await dialog.showOpenDialog(win, {
        title: '选择阅读背景图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: BG_EXTS }],
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      const src = res.filePaths[0];
      const dir = path.join(app.getPath('userData'), 'backgrounds');
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, 'bg' + path.extname(src).toLowerCase());
      fs.copyFileSync(src, dest);
      return { ok: true, path: dest, name: path.basename(src), size: fs.statSync(dest).size, dataUrl: bgDataUrl(dest) };
    } catch (err) {
      diag('选择阅读背景失败: ' + (err && err.message));
      return { ok: false, error: String(err && err.message) };
    }
  });

  // ---------- 模板（v2.12：三层文件式 + AI 文档模板；解析/合并/渲染见 templates/index.js）----------
  // 三层来源（同名按 id 覆盖，高优先级在前）：
  //   ① 项目级 <库>/.glean-templates 目录下的 md ② 用户级 <userData>/templates 目录下的 md ③ 内嵌兜底（常量）
  const templates = templatesEngine.createTemplates({
    legacyTemplates: TEMPLATES,
    activeLib,
    userDataDir: () => app.getPath('userData'),
    diag,
  });

  // v3.0 批 6c（REQ-2216）：`kind` 是**可选参 + 默认全量** —— 不传时与升级前逐字节一致。
  //   传 'submission' → 投稿目标三层（内嵌 / userData/submissions / 库内 .glean-templates/submissions）。
  ipcMain.handle('templates:list', (_e, kind) => {
    // v2.7 R3：带上 type（diary / note / meeting / ''），渲染层据此做类型归档与模板预选。
    // v2.12：追加 source（builtin/库内/用户级）/ category / variables / degraded（旧字段不变，向后兼容）
    return templates.list(kind);
  });

  // 投稿目标的三条编辑通道（save / delete / openDir）：注册在 templates/index.js 的
  // registerSubmissionIpc 内 —— 不在这里新增顶层句柄（main.js 的句柄计数必须保持 33）。
  templatesEngine.registerSubmissionIpc(ipcMain, { templates, shell });

  // v3.5 #4：自定义模板创建的三条通道（save / delete / openDir）—— 同样注册在 templates/index.js 内，
  //   这里只多一行函数调用，**不新增顶层句柄**（句柄计数保持 33；注释里也别写那个字面量，会被计数门禁数进去）。
  templatesEngine.registerTemplateIpc(ipcMain, { templates, shell });

  // 由模板生成新文档：模板 body 占位符在此替换。
  // 自动变量 {{title}} {{date}} {{time}}；模板自定义变量（front-matter variables 声明）由第 5 参 vars 传入。
  ipcMain.handle('file:createFromTemplate', (_e, parentRel, name, templateId, ensureDir, vars) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(name);
    if (!v.ok) return v;
    const tpl = templates.resolveOne(templateId) || templates.builtinFallback();
    // 仅在渲染层显式传 vars 对象时校验必填变量（旧 4 参调用不带 vars → 不校验，保持向后兼容）
    if (vars && typeof vars === 'object') {
      const missing = templates.missingRequired(tpl, vars);
      if (missing.length) return { ok: false, error: '缺少必填项：' + missing.join('、') };
    }
    try {
      const dirAbs = safeJoin(lib.path, parentRel);
      // v2.7 R3：类型归档路径可能还没建目录。默认仍拒绝不存在的目录（保持既有失败路径语义），
      // 只有渲染层显式传 ensureDir（类型路径场景）时才按需递归创建。
      if (!fs.existsSync(dirAbs)) {
        if (!ensureDir) return { ok: false, error: '目标文件夹不存在' };
        fs.mkdirSync(dirAbs, { recursive: true });
      }
      // v2.10 S7：名字已带 md / markdown / txt 后缀 → 原样保留（只影响用户显式输入，不主动产 txt）
      const fileName = /\.(md|markdown|txt|json)$/i.test(v.name) ? v.name : v.name + '.md';
      const abs = path.join(dirAbs, fileName);
      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const date = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      const time = p2(d.getHours()) + ':' + p2(d.getMinutes());
      const titleText = v.name.replace(/\.(md|markdown|txt)$/i, '');
      const content = templates.render(tpl, { title: titleText, date, time }, vars);
      fs.writeFileSync(abs, content, 'utf-8');
      settings.lastTemplate = tpl.id;
      saveSettings();
      return { ok: true, rel: toRel(lib.path, abs), kind: 'file', templateId: tpl.id };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 库管理 ----------
  function findLib(id) {
    return settings.libraries.find((l) => l.id === id) || null;
  }
  function activeLib() {
    return findLib(settings.activeLibraryId);
  }
  // ===== v3.48.0（若云老师 20261117）：功能档「读写根」—— 数据家固定，但**不切活动库** =====
  //   阶段一把功能目录固化（fnLib），但进档仍靠 switchLibrary 切活动库 → 顶栏库名跳、树重建，
  //   用户原话「一会这个库，一会那个库，太乱」。
  //   这里把两件事拆开：
  //     · 活动库（settings.activeLibraryId）= UI 坐标系（文档树 / 最近 / 搜索 / 索引 / 备份）
  //     · 读写根（readRootLibId，只存内存不落盘）= 文件与摘录读写的落点
  //   进日记/摘书档 → 读写根指向它的固定库，活动库一动不动；离开 → 读写根清空。
  //   ★ 只有「功能自有数据」的通道走 readLib()；文档树（tree:list）、索引、随身同步仍走 activeLib()。
  let readRootLibId = '';
  function readLib() {
    if (readRootLibId) {
      const l = findLib(readRootLibId);
      if (l) return l;       // 库被删/不存在 → 静默回落活动库（不编造路径，也不报错卡死）
    }
    return activeLib();
  }
  // ★ 读写根**不新开通道**，由 settings:set 的保留键 `__readRoot` 下发（见该 handler）：
  //   新开一条会让 38 条通道的基线在 90 道门禁里全部重基线，而它本就是「会话态设置」
  //   （与 settings 同生命周期，启动即重置）—— 复用同一条通道语义更贴。

  // ---------- v3.0 T-02：场景 key 白名单（与 renderer.js SCENE_DEFS 键同源；漂移由 _check_v3_libscene.js 红） ----------
  // ★ v3.12.6（BUG-13/14）：office / project 两场景退役（与 renderer.js SCENE_DEFS 同步收窄）——
  //   老库 settings.scene='office'/'project' 在此白名单下回落 'daily'（sceneDeclared 随之 false），自动迁移。
  const LIB_SCENE_KEYS = ['daily', 'collect', 'conference', 'write'];

  ipcMain.handle('library:list', () => ({
    libraries: settings.libraries.map((l) => ({
      id: l.id,
      name: l.name,
      path: l.path,
      exists: fs.existsSync(l.path),
      // v3.0 T-02（REQ-2002）：库场景投影——缺字段/非法值回落 'daily'（边界 8：老库/外部同步库不报错）。
      //   白名单与 renderer.js SCENE_DEFS 六键同源，门禁 _check_v3_libscene.js 钉两侧逐一同序。
      scene: LIB_SCENE_KEYS.indexOf(l.scene) >= 0 ? l.scene : 'daily',
      // v3.0 批 2 回归修正（D-76）：**是否真·显式声明过场景**——与上面「兜底补值」分开报。
      //   为什么必须分：scene 已把老库缺字段补成 'daily'，渲染层无法从值域区分「用户选过日常记录」
      //   与「老库没这个字段」。若按值域判接管，老库升级后 rail 会静默少「会议周报」一个标签。
      //   ★ 只认原始值是白名单内原值 —— 新增库 create 分支显式写 scene，老库/同步库一律 false。
      sceneDeclared: LIB_SCENE_KEYS.indexOf(l.scene) >= 0,
      single: l.single === true,
      singleFile: l.singleFile || '',
    })),
    activeId: settings.activeLibraryId,
  }));

  // v3.0 T-02：新建库骨架（零新机制，纯 fs 直写；不引模板引擎 / 不触发索引以外的任何链路）
  function writeLibSkeleton(dir) {
    const files = [
      ['作品.md', '# 作品\n\n'],
      ['大纲.md', '# 大纲\n\n'],
      ['设定.md', '# 设定\n\n'],
    ];
    for (const [nm, content] of files) {
      try { fs.writeFileSync(path.join(dir, nm), content, 'utf-8'); } catch (err) { diag('骨架写入失败（忽略）: ' + nm + ' ' + err.message); }
    }
    try { fs.mkdirSync(path.join(dir, '正文'), { recursive: true }); } catch (err) { diag('骨架建目录失败（忽略）: 正文 ' + err.message); }
    try {
      fs.mkdirSync(path.join(dir, 'glean-ai'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'glean-ai', 'README.md'),
        // ★ 文案里禁止出现 "/*" 序列（如 agents/*.md）：jsNC 类注释剥离会把 "/*" 当块注释开头，
        //   一路吞到下一个 "*/"，连 IPC 注册行都会被吞掉 → handle 计数门禁翻红（本批实测踩坑）。
        '# glean-ai\n\n本目录存放 AI 代理与技能（agents 目录的 .md 与 skills/<名>/SKILL.md）。\n', 'utf-8');
    } catch (err) { diag('骨架写入失败（忽略）: glean-ai ' + err.message); }
  }

  ipcMain.handle('library:add', async (_e, opts) => {
    /* V351_LIBPATH_BEGIN */
    // v3.5.1（外部打开单个文件）：把**已存在的目录**登记为库。
    //   与下方 create 分支的关键差别：**不建目录、不写骨架** —— 用户的文件夹不该被我们塞模板进去。
    //   只做三件事：校验目录存在、按 path.resolve 去重、置为活动库 + 入索引。
    if (opts && typeof opts.path === 'string' && opts.path.trim()) {
      const abs = path.resolve(String(opts.path).trim());
      let st = null;
      try { st = fs.statSync(abs); } catch (_) { st = null; }
      if (!st || !st.isDirectory()) return { ok: false, error: '目录不存在：' + abs };
      const dupByPath = settings.libraries.find((l) => path.resolve(l.path) === abs);
      if (dupByPath) {
        settings.activeLibraryId = dupByPath.id;
        saveSettings();
        return { ok: true, activeId: dupByPath.id, reused: true };
      }
      const libByPath = { id: 'lib-' + Date.now(), name: path.basename(abs) || abs, path: abs };
      settings.libraries.push(libByPath);
      settings.activeLibraryId = libByPath.id;
      saveSettings();
      scheduleIndex(libByPath);
      return { ok: true, activeId: libByPath.id, created: false, added: true };
    }
    /* V351_LIBPATH_END */

    /* V3_LIBADD_CREATE_BEGIN */
    // v3.0 T-02（REQ-2002）：可选 create 分支 —— { create: { parentPath?, name, scene? } }。
    //   ★ 零参调用（不传 opts）走下方既有「弹目录选择器」路径，行为逐字节不变
    //     （smoke.test.js / _check_v28.js / _probe_v29_view.js 三处无参调用依赖，门禁 _check_v3_libscene.js A2 段守住）。
    //   parentPath 省略 → 回落「当前活动库同级目录；无活动库则 userData/libraries」（批 1 最小侵入取舍，
    //     渲染层无目录选择通道；批 2 T-04 重做切换器 UI 时如需目录选择再升级）。
    if (opts && opts.create && opts.create.name) {
      const v = validateName(opts.create.name);
      if (!v.ok) return { ok: false, error: v.error };
      const name = v.name;
      const parentPath = (opts.create.parentPath && String(opts.create.parentPath).trim())
        || (activeLib() ? path.dirname(activeLib().path) : path.join(app.getPath('userData'), 'libraries'));
      const target = path.join(parentPath, name);
      const dup = settings.libraries.find((l) => path.resolve(l.path) === path.resolve(target));
      if (dup) {
        settings.activeLibraryId = dup.id;
        saveSettings();
        return { ok: true, activeId: dup.id, reused: true };
      }
      try { fs.mkdirSync(target, { recursive: true }); } catch (err) { return { ok: false, error: '创建目录失败: ' + err.message }; }
      writeLibSkeleton(target);
      const scene = LIB_SCENE_KEYS.indexOf(opts.create.scene) >= 0 ? opts.create.scene : 'daily';
      // ★ v3.0 外壳批次（REQ-S10 / 诊断）：显式声明位必须**写进 settings**，不能只靠「scene 值合法」推断。
      //   原实现在此只写 scene → 重启后 library:list 投影 sceneDeclared 仍为 false → railTabsForRender()
      //   继续返回全量 11 标签 →「新建库选了场景，重启后切场景工具栏还是没变」（#6 的根因之一）。
      //   口径与 library:list 投影逐字一致（见 main.js 上方 sceneDeclared 注释）：
      //     sceneDeclared = true ⇔ scene 是白名单内原值。此处 create 分支恒显式写 scene（缺省 daily 也是
      //     用户在建库表单里可改的显式选项），故恒为 true；仍写成同一条白名单表达式，防将来改动漂移。
      const lib = { id: 'lib-' + Date.now(), name: name, path: target, scene: scene,
        sceneDeclared: LIB_SCENE_KEYS.indexOf(scene) >= 0 };
      settings.libraries.push(lib);
      settings.activeLibraryId = lib.id;
      saveSettings();
      scheduleIndex(lib); // 新库立即入索引（与零参路径同口径）
      return { ok: true, activeId: lib.id, created: true };
    }
    /* V3_LIBADD_CREATE_END */

    // v3.8.2：单文件作用域 —— 库外单文件不再把整文件夹登记为库，只把这一篇登记为单文件库
    if (opts && typeof opts.singleFile === 'string' && opts.singleFile.trim()) {
      const abs = path.resolve(String(opts.singleFile).trim());
      let st = null;
      try { st = fs.statSync(abs); } catch (_) { st = null; }
      if (!st || !st.isFile()) return { ok: false, error: '文件不存在：' + abs };
      const parent = path.dirname(abs);
      const base = path.basename(abs);
      const dup = settings.libraries.find((l) => l.single === true && path.resolve(l.path) === parent && l.singleFile === base);
      if (dup) {
        settings.activeLibraryId = dup.id;
        saveSettings();
        return { ok: true, activeId: dup.id, reused: true };
      }
      const lib = { id: 'lib-' + Date.now(), name: base, path: parent,
        single: true, singleFile: base, scene: 'write', sceneDeclared: true };
      settings.libraries.push(lib);
      settings.activeLibraryId = lib.id;
      saveSettings();
      return { ok: true, activeId: lib.id, created: true };
    }

    const res = await dialog.showOpenDialog(win, {
      title: '选择一个文件夹作为文档库',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const picked = res.filePaths[0];
    const dup = settings.libraries.find((l) => path.resolve(l.path) === path.resolve(picked));
    if (dup) {
      settings.activeLibraryId = dup.id;
      saveSettings();
      return { ok: true, activeId: dup.id, reused: true };
    }
    const lib = { id: 'lib-' + Date.now(), name: path.basename(picked) || picked, path: picked };
    settings.libraries.push(lib);
    settings.activeLibraryId = lib.id;
    saveSettings();
    scheduleIndex(lib); // v2.9 P1：新库立即入索引（后台分批，不阻塞 addLibrary 返回）
    return { ok: true, activeId: lib.id };
  });

  // 仅移除登记，不动磁盘文件
  ipcMain.handle('library:remove', (_e, id) => {
    settings.libraries = settings.libraries.filter((l) => l.id !== id);
    if (settings.activeLibraryId === id) {
      settings.activeLibraryId = settings.libraries.length ? settings.libraries[0].id : null;
    }
    saveSettings();
    // v2.9 P1：DB 里的库投影一并删除（FK 级联清 documents/doc_tags/todos/doc_people）。
    // 失败只记 diag —— 磁盘文件才是真源，索引残留不影响任何功能。
    try {
      if (dbOn()) dbLayer.run('DELETE FROM libraries WHERE id = ?', [id]);
    } catch (err) { diag('移除库时清理索引失败（忽略）: ' + (err && err.message)); }
    return { activeId: settings.activeLibraryId };
  });

  ipcMain.handle('library:setActive', (_e, id) => {
    if (findLib(id)) {
      settings.activeLibraryId = id;
      saveSettings();
      scheduleIndex(activeLib()); // v2.9 P1：切库即对账（mtime+size 双判，通常零解析）
    }
    return { activeId: settings.activeLibraryId };
  });

  ipcMain.handle('library:rename', (_e, id, name) => {
    const lib = findLib(id);
    if (lib && String(name || '').trim()) {
      lib.name = String(name).trim();
      saveSettings();
    }
    return { ok: true };
  });

  // ---------- 路径安全 ----------
  function safeJoin(root, rel) {
    const base = path.resolve(root);
    const full = path.resolve(base, rel || '');
    if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
    return full;
  }
  function toRel(root, abs) {
    return path.relative(root, abs).split(path.sep).join('/');
  }

  // ---------- v2.14 M3：history 模块依赖注入 ctx（register 与 autoSnapshot 共用同一形状）----------
  function historyCtx() {
    return {
      userDataDir: () => app.getPath('userData'),
      activeLib,
      findLib,
      safeJoin,
      toRel,
      diag,
    };
  }

  // ---------- v3.6 R1：links（反向链接）模块依赖注入 ctx ----------
  // 反链只读库内 md（模块内自含扫描与 mtime 缓存），无需 safeJoin/toRel。
  function linksCtx() {
    return {
      activeLib,
      findLib,
      diag,
    };
  }

  // ---------- v3.6 R3：backup（定时全库备份）模块依赖注入 ctx ----------
  // 与 historyCtx 同口径，另注入 settings（backup:list 读库清单）/ shell（打开备份文件夹）/ notice（完成后 toast）。
  function backupCtx() {
    return {
      userDataDir: () => app.getPath('userData'),
      findLib,
      settings,
      shell,
      notice: (text) => {
        try { if (win && !win.isDestroyed()) win.webContents.send('app:notice', { text: String(text || ''), kind: 'info' }); } catch (_) {}
      },
      diag,
    };
  }

  // ---------- v2.16 M1-a：workbench 模块依赖注入 ctx ----------
  // 与 historyCtx 同口径，另注入 settings / saveSettings（workbench:set 需落盘）+ dialog / getWindow（workbench:pick 原生选择器）。
  // v2.19 B6：再注入 shell（workbench:reveal → shell.showItemInFolder；模块内零 require('electron')）。
  // 注意：**不注入 safeJoin** —— 本模块自带 isInside 守卫（safeJoin 的 startsWith 在 Windows 下大小写敏感会误判）。
  function workbenchCtx() {
    return {
      userDataDir: () => app.getPath('userData'),
      activeLib,
      findLib,
      settings,      // 读 workbenchPaths / typePaths / libraries
      saveSettings,  // workbench:set 落盘（同一函数，避免第二套持久化）
      db: dbLayer,   // v3.4 REQ#8：待办徽标计数改 SQLite tasks 表（workbench:get 的 todo 档）
      dialog,        // workbench:pick 原生目录选择器
      shell,         // workbench:reveal 原生「定位文件」（v2.19 B6）
      getWindow: () => win,
      diag,
    };
  }

  // ---------- v3.0 批 4（REQ-2012）：office 模块依赖注入 ctx ----------
  // 与 historyCtx 同口径，另注入 dialog（office:import 原生多选）/ shell（office:openExternal 系统程序）/
  // getWindow（选择器父窗）/ scheduleIndex（导入落盘后立即对账，不新增第二条索引链路）。
  // 模块内零 require('electron') → 无头单测可跑（_check_v3_office.js 直接 require 解析内核）。
  function officeCtx() {
    return {
      userDataDir: () => app.getPath('userData'),
      activeLib,
      findLib,
      safeJoin,
      dialog,
      shell,
      clipboard,     // v3.0 批 5（REQ-2105）：剪藏读剪贴板 HTML（readHTML/readText，只读不写）
      getWindow: () => win,
      scheduleIndex: (lib) => { try { scheduleIndex(lib); } catch (_) { } },
      // v3.0 批 6a 裁决 1：officeOn 的**主进程侧判据**（模块拿到的是函数，不自己摸 settings）
      officeOnOf: (lib) => sceneOfficeOn(lib),
      diag,
    };
  }

  // ---------- v3.0 批 6a 裁决 1：officeOn 主进程侧真源 ----------
  // 语义：「关就是关」。批 5 只在渲染层藏入口，能力仍在（AI 工具路径 / 直接 IPC 都能导入导出）。
  // 三层回退与渲染层同口径：settings.sceneOverrides[libId].officeOn ?? SCENE_OFFICE_ON[lib.scene] ?? false。
  // ★ 这张表必须与 renderer.js SCENE_DEFS[].officeOn **逐场景相等**——
  //   漂移由 _check_v3_office_off.js A3 直接比对两侧源码判定（不允许两张真源各说各话）。
  const SCENE_OFFICE_ON = { daily: false, collect: false, conference: true, write: false }; // v3.12.6：office/project 键随场景退役（lib.scene 白名单已收窄，死键不可达）
  function sceneOfficeOn(lib) {
    if (!lib) return false;
    const m = (settings && settings.sceneOverrides && settings.sceneOverrides[lib.id]) || null;
    if (m && Object.prototype.hasOwnProperty.call(m, 'officeOn') && typeof m.officeOn === 'boolean') return m.officeOn;
    const sc = (typeof lib.scene === 'string' && lib.scene) || 'daily';
    return SCENE_OFFICE_ON[sc] === true;
  }

  // ---------- v3.0 批 9b-1（REQ-2506/2510）：storyboard 模块依赖注入 ctx ----------
  // 与 historyCtx 同口径，只注入本模块真正用到的几个键：
  //   findLib（libId → 库对象）/ safeJoin（库内路径收口，**模块内不许自己拼路径**）/
  //   shell（openOutput → shell.openPath 交系统默认播放器，模块内零 require('electron')）/ diag。
  // ★ 这里**每个自由引用都必须真的有来源**（批 5 事故：officeCtx() 用了 `clipboard` 但 main.js 顶部
  //   解构里没有 → 整个模块挂载失败、5 条通道全缺，而门禁因为自造 mock ctx 一直绿）。
  //   本函数只用顶部已解构的 `shell`（见 main.js 第 18 行）与同作用域的 findLib / safeJoin / diag。
  // ★ v3.0 批 9b-2（REQ-2507）：多注入 gateInvoke —— 「生成提示词」的请求必须经**审批闸门**里的
  //   注册表工具 glean.storyboard_generate（danger 档），与本模块同口径的 cloud 模块用同一注入口径
  //   （cloud/index.js 的 syncViaGate / gateInvoke）。**惰性求值**：storyboard 模块在本段挂载，
  //   ai 模块在其后挂载，写成即时求值会永远拿到 undefined。
  function storyboardCtx() {
    return {
      findLib,
      safeJoin,
      shell,
      diag,
      gateInvoke: (id, args) => (aiMod && typeof aiMod.runToolViaGate === 'function')
        ? aiMod.runToolViaGate(id, args)
        : Promise.resolve({ ok: false, denied: true, error: '审批链路未就绪' }),
    };
  }

  // ---------- v3.0 批 10（REQ-3001/3002）：scene 模块依赖注入 ctx ----------
  // 与 historyCtx 同口径，只注入本模块真正用到的键：
  //   settings / saveSettings（scene:import 要一次性写 settings.userScenes 并落盘）/
  //   dialog（导出保存框 + 导入选择框）/ getWindow（选择器父窗）/
  //   builtinSceneKeys（**不新增第二真源**：直接给既有的 LIB_SCENE_KEYS，它已由
  //   _check_v3_libscene.js 钉住「与 renderer SCENE_DEFS 六键一致」）/ diag /
  //   gateInvoke（两条通道都是写动作，必须经注册表工具审批；惰性求值 → 与挂载顺序无关）。
  // ★ 这里**每个自由引用都必须真的有来源**（批 5 事故：officeCtx() 用了未解构的 clipboard →
  //   模块挂载当场 ReferenceError、五条通道全缺，而门禁因自造 mock ctx 一直绿）。
  //   本函数只用顶部已解构的 dialog、同作用域的 settings / saveSettings / win / LIB_SCENE_KEYS / diag
  //   与模块级 aiMod —— 门禁 _check_v3_platform.js 会把本函数真求值一遍。
  function sceneCtx() {
    return {
      settings,
      saveSettings,
      dialog,
      getWindow: () => win,
      builtinSceneKeys: () => LIB_SCENE_KEYS,
      diag,
      gateInvoke: (id, args) => (aiMod && typeof aiMod.runToolViaGate === 'function')
        ? aiMod.runToolViaGate(id, args)
        : Promise.resolve({ ok: false, denied: true, error: '审批链路未就绪' }),
    };
  }

  // ---------- 摘抄元信息（仅 YYYY-MM-DD_篇名.md 具备） ----------
  function parseFileName(name) {
    const m = /^(\d{4}-\d{2}-\d{2})_(.+)\.md$/.exec(name);
    return m ? { date: m[1], title: m[2] } : null;
  }
  function parseAuthor(raw) {
    const m = /\*\*作者：\*\*\s*(.+)/.exec(raw.slice(0, 600));
    return m ? m[1].trim() : '';
  }
  // v2.2 #2：文档内「**标签：**」行解析（顿号/逗号/分号分隔多值），标签跟着文档走、跨库可用
  function parseTags(raw) {
    const m = /\*\*标签：\*\*\s*(.+)/.exec(raw.slice(0, 600));
    if (!m) return [];
    return m[1].split(/[、,，;；]/).map((t) => t.trim()).filter(Boolean).slice(0, 10);
  }
  function classifyType(author) {
    if (!author) return '';
    if (/[A-Za-z]/.test(author)) return '中外文学经典';
    if (/(奥地利|法国|美国|英国|爱尔兰|黎巴嫩|印度|德国|俄国|俄罗斯|意大利|西班牙|日本|挪威|丹麦|捷克|匈牙利|波兰|阿根廷|哥伦比亚)/.test(author)) {
      return '中外文学经典';
    }
    if (/[(（\[［〔][^()（）\[\]［］〔〕]*(唐|宋|元|明|清|战国|先秦|五代|南北朝|汉|魏|晋)/.test(author)) {
      return '古典诗词文赋';
    }
    if (/(唐宋八大家|北宋|南宋|唐代的|唐代|元代|明末|清末|战国|先秦|五代|南北朝|元曲|《诗经》)/.test(author)) {
      return '古典诗词文赋';
    }
    return '现代散文随笔';
  }

  /**
   * v3.12.2（REQ-3103）：按**存放路径**兜底文档类型。
   * 背景：doc_type 的唯一来源是「**标签：**」行首值；日记模板早期没写这一行，
   *   老日记因此落成作者分类（或空）→ 统计按 docType='diary' 过滤命中 0 行，字数恒为 0。
   * 口径：只做**无标签时**的兜底（标签行永远优先），且只认ensure 出来的固定目录，
   *   不猜用户自建目录（避免把 日记/ 下以外的内容误分类）。
   */
  function pathDocType(rel) {
    const r = String(rel || '').replace(/\\/g, '/');
    if (/(^|\/)日记\//.test(r)) return '日记';
    if (/(^|\/)会议\//.test(r)) return '会议周报';
    return '';
  }

  // ---------- 目录树 ----------
  function scanTree(root, rel, depth) {
    const abs = rel ? path.join(root, rel) : root;
    let entries = [];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return [];
    }
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        dirs.push({
          kind: 'dir',
          name: e.name,
          rel: childRel,
          children: depth < MAX_SCAN_DEPTH ? scanTree(root, childRel, depth + 1) : [],
        });
      } else if (/\.(md|markdown|txt)$/i.test(e.name)) {
        // v3.12.15（REQ-3107 收尾）：birthtimeMs = 「创建时间」唯一数据源；拿不到写 0（未知，绝不编造）。
        let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        const meta = parseFileName(e.name);
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.birthtimeMs || 0,
          date: meta ? meta.date : '',
          // v2.10 D1：txt 不吃摘抄命名约定，标题 = 去后缀基名
          title: meta ? meta.title : e.name.replace(/\.(md|markdown|txt)$/i, ''),
        });
      } else if (/\.pdf$/i.test(e.name)) {
        // v3.0 批 4（REQ-2013）：PDF 只挂载、不解析 —— 二进制内容不进全文索引 / 待办扫描 / 字数统计，
        //   双击交系统默认程序打开（office:openExternal）。列表可见、不可编辑。
        //   ★ 独立分支：原 md|markdown|txt 串逐字不动（避免 PDF 被当正文读成乱码）。
        // v3.12.15（REQ-3107 收尾）：birthtimeMs = 「创建时间」唯一数据源；拿不到写 0（未知，绝不编造）。
        let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.birthtimeMs || 0,
          date: '',
          title: e.name.replace(/\.pdf$/i, ''),
          binary: true,
        });
      } else if (/\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i.test(e.name)) {
        // v3.3 REQ #2：图片纳入库扫描 —— 与 pdf 分支**同构**（独立 else-if、只挂载不解析）：
        //   binary: true 是硬要求（excerpts:list 靠它跳过 utf-8 读取，main.js 上方同一段；
        //   忘标 = 二进制被当正文读成乱码元信息 + 白烧 IO）。预览走渲染层 file:// 直连（铁律③）。
        //   ★ 上方 md 正则与 pdf 分支一个字节不动（_check_v210.js:212、_check_v3_office.js:386/393 逐字钉）。
        // v3.12.15（REQ-3107 收尾）：birthtimeMs = 「创建时间」唯一数据源；拿不到写 0（未知，绝不编造）。
        let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.birthtimeMs || 0,
          date: '',
          title: e.name.replace(/\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i, ''),
          binary: true,
        });
      } else if (/\.(docx|xlsx|pptx|doc|xls|ppt)$/i.test(e.name)) {
        // v3.3 REQ #2：Office 文档纳入库扫描 —— 同样只挂载不解析（转换预览走 office:preview 现算，零缓存零落盘）。
        //   .doc/.xls/.ppt 老格式**不支持转换**，但必须进列表：点击时给「请另存为 .docx/.xlsx/.pptx」
        //   的明确提示（规格 §一 事实 2 的裁决口径：不做老格式，但也不许静默失败）。
        // v3.12.15（REQ-3107 收尾）：birthtimeMs = 「创建时间」唯一数据源；拿不到写 0（未知，绝不编造）。
        let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.birthtimeMs || 0,
          date: '',
          title: e.name.replace(/\.(docx|xlsx|pptx|doc|xls|ppt)$/i, ''),
          binary: true,
        });
      } else if (/\.json$/i.test(e.name)) {
        // v3.70.0：JSON 纳入库扫描 —— 走 txt 同款「可读文本」口径（**不置 binary 位** = 非二进制）：
        //   可打开阅读、可进编辑档保存、进全文搜索/待办扫描/字数统计（与 txt 完全同权，消费点只滤 binary）。
        //   预览走 file:read 的 json 分支（合法 JSON 缩进美化、非法原样透出，绝不因「不是严格 JSON」拒显）。
        //   ★ 上方 md 正则与 pdf 分支一个字节不动（_check_v210.js:212、_check_v3_office.js:386/393 逐字钉）。
        // v3.12.15（REQ-3107 收尾）：birthtimeMs = 「创建时间」唯一数据源；拿不到写 0（未知，绝不编造）。
        let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.birthtimeMs || 0,
          date: '',
          title: e.name.replace(/\.json$/i, ''),
        });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    files.sort((a, b) => {
      if (a.date && b.date) return a.date < b.date ? 1 : -1;
      if (!!a.date !== !!b.date) return a.date ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh');
    });
    return dirs.concat(files);
  }

  function flatten(nodes, out, dirRel) {
    for (const n of nodes) {
      if (n.kind === 'file') out.push(Object.assign({}, n, { dirRel }));
      else flatten(n.children, out, n.rel);
    }
    return out;
  }

  ipcMain.handle('tree:list', () => {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) {
      return { library: lib ? { id: lib.id, name: lib.name, path: lib.path, exists: false } : null, tree: [], flat: [] };
    }
    if (lib.single === true && lib.singleFile) {
      const fabs = path.join(lib.path, lib.singleFile);
      if (fs.existsSync(fabs)) {
        const stat = fs.statSync(fabs);
        const tree = [{ kind: 'file', name: lib.singleFile, rel: lib.singleFile,
          size: stat.size, mtime: stat.mtimeMs, ctime: stat.birthtimeMs || 0,
          date: '', title: lib.singleFile.replace(/\.md$/i, ''), binary: false }];
        return { library: Object.assign({}, lib, { exists: true }), tree, flat: tree };
      }
    }
    setupWatch(lib.path);
    const tree = scanTree(lib.path, '', 0);
    return { library: Object.assign({}, lib, { exists: true }), tree, flat: flatten(tree, [], '') };
  });

  // v3.36.0 封面图廊：从正文抽「封面图」= 第一张**库内相对路径**图片。
  //   口径（与 renderMarkdown 的 isLibRelImg 一致）：非空、不以 / \ # ? 开头、不以 // 开头、
  //   不匹配 scheme（^[a-z][a-z0-9+.-]*:）→ 命中即「库内相对」；http/https/data/file 等带协议的
  //   引用一律不算（外链图不做封面——离线不背外网依赖）。再收窄到图片扩展名白名单。
  //   相对基准 = 文档所在目录（与 renderMarkdown 的 docRel 同口径），返回**库内相对路径**（已并回正斜杠）。
  const COVER_IMG_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
  function parseCoverRel(raw) {
    const head = String(raw || '').slice(0, 20000);
    // markdown 图 ![alt](url)（含带引号标题的形态）与 HTML <img src="url">
    const re = /!\[[^\]]*\]\(([^()\s]+)(?:\s+"[^"]*")?\)|<img[^>]*\ssrc=["']([^"']+)["']/gi;
    let m;
    while ((m = re.exec(head))) {
      const u = String(m[1] || m[2] || '').trim().replace(/^<|>$/g, '');
      if (!u) continue;
      if (/^[\\/#?]/.test(u)) continue;
      if (u.startsWith('//')) continue;
      if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:/.test(u)) continue;
      if (!COVER_IMG_EXT_RE.test(u)) continue;
      return u.replace(/\\/g, '/');
    }
    return '';
  }

  // 列表模式：递归收集当前库全部 md，并附加作者/类型元信息
  // v3.36.0 封面图廊：顺手下发 cover（正文第一张库内相对图，已就地的 raw 零额外 I/O）
  ipcMain.handle('excerpts:list', () => {
    const lib = readLib();
    if (!lib || !fs.existsSync(lib.path)) return { dir: null, items: [] };
    const flat = flatten(scanTree(lib.path, '', 0), [], '');
    const items = flat.map((f) => {
      let author = '';
      let tags = [];
      let book = '';
      let words = 0; // v2.16 M3-a：正文去空白字符数（圆标条 tooltip 三件套之一）
      // v3.36.0 封面图廊：raw 上提一层（封面抽取要在 try 外复用；读失败 raw='' → cover 如实回落 ''）
      let raw = '';
      // v3.0 批 4（REQ-2013）：PDF 等二进制只读文件不读 utf8（读了就是乱码元信息 + 白烧 IO）
      if (!f.binary) {
        try {
          raw = fs.readFileSync(safeJoin(lib.path, f.rel), 'utf-8');
          author = parseAuthor(raw);
          tags = parseTags(raw);
          // v2.9 P2：摘抄视图「按来源书分组」的依据（E4）。与 DB documents.book_title 同口径（同一 parseBookTitle）。
          book = parseBookTitle(raw);
          // v2.16 M3-a：复用这里**已经读到的 raw** 顺带算字数（零额外 I/O）——#rail-dots 的
          //   tooltip 需要「标题 · 日期 · 字数」三件套，渲染层无其它按文档取字数的通道（本稿不新增 IPC）。
          words = raw.replace(/\s/g, '').length;
        } catch {}
      }
      // v3.36.0 封面图廊：正文第一张库内相对图 → 解析成库内相对路径（相对文档所在目录），
      //   并核文件真实存在（不存在如实回落 ''，渲染层画文字卡，不画破图）。
      let cover = '';
      if (!f.binary) {
        const covRel = parseCoverRel(raw);
        if (covRel) {
          const full = f.dirRel ? f.dirRel.replace(/\\/g, '/') + '/' + covRel : covRel;
          try { if (fs.existsSync(path.join(lib.path, full))) cover = full; } catch {}
        }
      }
      return {
        file: f.rel,
        name: f.name,
        dirRel: f.dirRel,
        date: f.date,
        title: f.title,
        binary: !!f.binary, // v3.0 批 4：true = 不可编辑（双击交系统程序），渲染层据此不画编辑入口
        author,
        book, // v2.9 P2 新增（只增不破）：来源书名，缺省 ''
        tags, // v2.2 #2 新增（只增不破）：文档「标签：」行多值
        words, // v2.16 M3-a 新增（只增不破）：正文去空白字符数，供 #rail-dots 的 tooltip
        cover, // v3.36.0 封面图廊新增（只增不破）：库内相对封面图路径，无封面 = ''
        // type 优先级：文档标签行 > 路径兜底（日记/会议固定目录）> 文件名覆盖表 > 作者自动分类
        //   （无作者行 type='' → 渲染层归「未分类」）；v3.12.2 REQ-3103 补路径兜底
        type: tags.length ? tags[0] : (pathDocType(f.rel) || TYPE_OVERRIDES[f.name] || classifyType(author)),
      };
    });
    items.sort((a, b) => {
      if (a.date && b.date) return a.date < b.date ? 1 : -1;
      if (!!a.date !== !!b.date) return a.date ? -1 : 1;
      return a.file.localeCompare(b.file, 'zh');
    });
    return { dir: lib.path, items };
  });

  // ---------- 文件读写 ----------
  let hlBlockCount = 0; // R10 限流计数（每篇 parse 前重置；>80 块回落纯文本）
  let mathCount = 0; // v2.15 批2 KaTeX 计数闸（每篇 parse 前重置；>200 条回落转义文本，防超大文档被公式拖死）
  // v2.15 批2 KaTeX 渲染选项（**模块级共享单一真源**；displayMode 由 renderMath 逐次按行内/块级覆盖）。
  //   ★ 出错不抛异常：坏公式由 KaTeX 输出 .katex-error 节点而非向外抛（配合 renderMath 的逐条兜底）。
  // v3.1（REQ #7 WYSIWYG）：output 改 'htmlAndMathml' —— 阅读视觉不变（mathml 分支不显示），
  //   但 DOM 里多了 <annotation encoding="application/x-tex">TeX 源</annotation>，
  //   WYSIWYG 保存链的 wysiwyg.js 据此把公式摘回 $…$ / $$…$$，否则公式编辑一次就毁一次。
  //   （0.19 实测：output:'html' 分支不含 annotation，摘不回源。）
  const KATEX_OPTS = { throwOnError: false, output: 'htmlAndMathml' };
  // v2.14 M1 修：第 2 参 docRel = 当前文档的库内相对路径（Markdown 相对图按**文档所在目录**解析的基准）。
  //   缺 docRel 时退化为按库根解析（老调用 file:preview 等不炸）。
  function renderMarkdown(raw, docRel) {
    hlBlockCount = 0;
    mathCount = 0;
    try {
      const { marked } = require('marked');
      // v2.5 R10：代码块语法高亮（highlight.js common 48 语言，CJS 主进程直用）。
      // 挂在 renderer.code 一处 → 阅读/预览/导出 HTML/PDF 四链路同时生效；识别失败回落纯文本不报错。
      let hljs = null;
      try { hljs = require('highlight.js/lib/common'); } catch {}
      const escHl = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // v2.14 M1：属性转义 + 库内相对图路径判据 + 相对路径 → file:// URL
      const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // 判据（正向白名单）：非空、不以 / \ # ? 开头、不以 // 开头、不匹配 scheme（^[a-z][a-z0-9+.-]*:）。
      //   → 命中即「库内相对路径」；http/https/data/file/blob/mailto/绝对路径一律不算（原样返回）。
      const isLibRelImg = (s) => {
        if (!s) return false;
        if (/^[\/\\#?]/.test(s)) return false;
        if (s.startsWith('//')) return false;
        if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:/.test(s)) return false;
        return true;
      };
      // 相对路径 → 绝对 file:// URL：库根 + 相对路径，反斜杠转正斜杠，**逐段** encodeURIComponent（保留 / 分隔）
      const toFileUrl = (libPath, rel) => {
        const base = String(libPath).replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
        const segs = String(rel).replace(/\\/g, '/').split('/').filter(Boolean).map(encodeURIComponent);
        return 'file:///' + base + '/' + segs.join('/');
      };
      // ---------- v3.0 批 9b-1（REQ-2506）：素材视频预览 ----------
      // 只在 `素材/` **顶层目录**下的 mp4/webm/mov 走 <video>（判据复用 storyboard 导出的 isMaterialRel，
      //   与 sync/git-engine 的 git 过滤同一份真源；`正文/素材.txt` 这类名字含「素材」的普通文档不受影响）。
      // ★ 为什么可以 file:// 直连、不像图片那样转 dataURL：
      //   真机实测（隔离 --user-data-dir + CDP Runtime.evaluate 读 video 状态，Electron 33 / Windows）：
      //     · 当前 CSP（`default-src 'self'`，无 media-src）下 media 回落 default-src → **已放行** file: 媒体；
      //     · 同目录相对路径与**跨目录绝对 file:// 路径（含中文目录）** 均 readyState=4、error=null、
      //       securitypolicyviolation 0 条；加 `media-src 'self'` 前后结果一致（故不新增 media-src 指令）。
      //   → 直连可行；而 dataURL 对几十 MB 视频会直接爆内存（图片几百 KB 无所谓），这是两者的分界。
      const SB_VIDEO_EXT_RE = /\.(mp4|webm|mov)$/i;
      const sbVideoHtml = (src, relFromRoot, alt, title) => {
        const cap = String(alt || title || '').trim();
        // 播不了的**可见**提示：<div hidden> 由渲染层 enhanceMdVideo() 在 error 事件里显形
        //   （CSP 无 'unsafe-inline' → 一个内联 onerror 都不许写，只能 addEventListener）。
        //   提示里带「用系统播放器打开」按钮：那才是唯一真能看的兜底路径（走 storyboard:openOutput）。
        return '<figure class="md-video" data-md-video="1">'
          + '<video controls preload="metadata" playsinline src="' + escAttr(src) + '"'
          + ' data-md-video-src="' + escAttr(relFromRoot) + '"></video>'
          + (cap ? '<figcaption class="md-video-cap">' + escAttr(cap) + '</figcaption>' : '')
          + '<div class="md-video-fb" hidden>视频播不了：当前内核不支持该编码，或文件正被占用 / 已移动。'
          + '<button type="button" class="md-video-open" data-md-video-src="' + escAttr(relFromRoot) + '">用系统播放器打开</button>'
          + '</div></figure>';
      };
      // v2.15 批2 KaTeX：数学公式（行内 $…$ / 块级 $$…$$）→ 主进程 marked 扩展，产出**已渲染好的 KaTeX HTML**，
      //   故阅读态 / 编辑分屏预览 / 导出 HTML / 导出 PDF 四条链路（共用本 renderMarkdown）同时生效，
      //   且导出物**只需 CSS、不需 JS**。资源：主进程 require('katex')（与 marked / highlight.js 同级，主进程允许 npm 依赖）。
      //   ★ 逐条 try/catch + 出错不抛异常（共享选项 KATEX_OPTS）—— 本函数外层 catch 会把**整篇**退化成 <pre>，
      //     一个坏公式绝不能干掉整篇。
      let katex = null;
      try { katex = require('katex'); } catch {}
      const renderMath = (tex, displayMode) => {
        mathCount++;
        // 性能闸 / 异常回落的**原样**输出需保留 $ 定界符（行内 $…$ / 块级 $$…$$），否则不叫「原样」。
        const delim = displayMode ? '$$' : '$';
        // ★ 性能闸：>200 条后原样输出转义文本（照抄 hljs 的 hlBlockCount>80 先例），防超大文档被公式拖死。
        if (!katex || mathCount > 200) return '<span class="katex-raw">' + escHl(delim + tex + delim) + '</span>';
        try {
          return katex.renderToString(String(tex), Object.assign({}, KATEX_OPTS, { displayMode: !!displayMode }));
        } catch (_) {
          // 逐条兜底：单个公式渲染异常 → 原样输出转义文本，不连累整篇（绝不向 marked 抛）。
          return '<span class="katex-raw">' + escHl(delim + tex + delim) + '</span>';
        }
      };
      // v2.15 批2：两个数学 marked 扩展的工厂。独立成函数便于门禁 _check_v215_katex.js **真跑**
      //   （门禁从源码提取本函数 + 真实 marked/katex 跑 §5 的守卫用例）。renderMath 为唯一外部依赖。
      function katexExtensions(renderMath) {
        return [
          { // 块级数学：$$…$$，可跨行，$$ 独占一段起止；renderer 输出 KaTeX displayMode HTML。
            name: 'katexMathBlock',
            level: 'block',
            // ★ start 的 off-by-one 机制（后来者勿改回 /^\$\$/m）：
            //   marked 调块扩展 start 时传的是 src.slice(1)（node_modules/marked/lib/marked.cjs:1403），
            //   再把返回值 +1 当 src 下标裁段落（:1412 cutSrc = src.substring(0, startIndex + 1)）。
            //   于是「绝对下标 1 处的 $$」在 slice(1) 后落到下标 0，被 ^ 锚点误判为行首 → 段落被提前切断，
            //   伪影：a$$x$$ 产出裸块级公式（假阳性）、a$$x$$b 被静默插入软换行（改写原文）。
            //   start 只需负责「让 $$ 打断段落」，故只匹配**前面有换行**的 $$；$$ 位于 chunk 绝对下标 0
            //   的情形由 block tokenizer 在 while(src) 首位自行兜住（marked.cjs:1293-1304，扩展先于 paragraph
            //   尝试），不需要 start 返回 0。
            start(src) { const m = /\n\$\$/.exec(src); return m ? m.index + 1 : undefined; },
            tokenizer(src) {
              const m = /^\$\$([\s\S]+?)\$\$(?:\n|$)/.exec(src);
              if (m) return { type: 'katexMathBlock', raw: m[0], text: m[1].trim() };
            },
            renderer(token) { return renderMath(token.text, true) + '\n'; },
          },
          { // 行内数学：$…$，必须同一行内闭合。★ 语法守卫三条 —— 开 $ 后不得紧跟空白 / 闭 $ 前不得是空白 /
            //   内容字符类显式排除反引号（0x60），即会吞掉行内代码定界符的 $…$ 一律不渲染（与 codespan 不抢 token）。
            //   \$ 转义由 marked escape 先行处理（输出字面 $）；代码块 / 行内代码内的 $…$ 由 marked 块级 / 行内
            //   分词自然隔离（以上四条均由 _check_v215_katex.js 真跑钉住，不靠推理）。守卫失守仅退化为普通文本。
            name: 'katexMathInline',
            level: 'inline',
            start(src) { const i = src.indexOf('$'); return i < 0 ? undefined : i; },
            tokenizer(src) {
              const m = /^\$(?!\$)(?!\s)([^\n`$]+?)(?<!\s)\$(?!\$)/.exec(src);
              if (m) return { type: 'katexMathInline', raw: m[0], text: m[1] };
            },
            renderer(token) { return renderMath(token.text, false); },
          },
        ];
      }
      // v2.4 F1：[[wiki 链接]] → <a class="wikilink">。自定义 inline token（比正则替换 html 可靠，
      // 代码块/行内代码内不误伤）；跳转由渲染层解析库内文件。
      marked.use({
        extensions: [{
          name: 'wikilink',
          level: 'inline',
          start(src) { const i = src.indexOf('[['); return i < 0 ? undefined : i; },
          tokenizer(src) {
            const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
            if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim() };
          },
          renderer(token) {
            const t = String(token.target || '')
              .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
            return '<a class="wikilink" href="#" data-wikilink="' + t + '">' + t + '</a>';
          },
        },
        // v2.15 批2：在**同一个** marked.use 的 extensions 数组里追加数学两扩展（inline + block）。
        ...katexExtensions(renderMath),
        // v2.16 M4-2：==高亮== → <mark class="md-mark">（GFM 不含，需自定义 inline 扩展）。
        //   三条守卫（由真跑门禁 _check_v216_selbar.js 钉住，不靠推理）：
        //     ① (?=\S) 开 == 后不得紧跟空白 + (?<=\S) 闭 == 前不得是空白 → 不吞 `a == b` 这种普通比较；
        //     ② 内容字符类 [^\n] → 跨行不匹配；
        //     ③ 结尾 (?!==) → 防空 token（`====` 之类）。
        //   行内代码 / 代码块里的 == 由 marked 分词自然隔离（与 katexMathInline 同口径）。
        //   转义只做 & < > 三样（内容进的是文本节点）；不依赖外层 escHl（它在另一个 try 块，未必可达）。
        // v3.44.0 多色高亮：彩色变体 ==!r 文字==（r/g/b/o/p 五色，色标后必须跟一个空格）。
        //   两条守卫（与默认式同源）：色标只认 [rgbop] 五个字母（未知 !x 走默认式、整段当文字，零数据丢失）；
        //   色标后必须有空白（==!r文字== 不算彩色，走默认式整段高亮）。提取端（marks/index.js /
        //   marks_migrate.rs）与这里逐字同口径——「渲染成什么色，划线库就记什么色」。
        { name: 'mdHighlight',
          level: 'inline',
          start(src) { const i = src.indexOf('=='); return i < 0 ? undefined : i; },
          tokenizer(src) {
            const c = /^==(?=\S)!([rgbop]) ([^\n]+?)(?<=\S)==(?!==)/.exec(src);
            if (c) return { type: 'mdHighlight', raw: c[0], text: c[2], color: c[1] };
            const m = /^==(?=\S)([^\n]+?)(?<=\S)==(?!==)/.exec(src);
            if (m) return { type: 'mdHighlight', raw: m[0], text: m[1] };
          },
          renderer(token) {
            const t = String(token.text || '')
              .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            return '<mark class="md-mark' + (token.color ? ' md-mark-' + String(token.color) : '') + '">' + t + '</mark>';
          } }],
        renderer: hljs ? {
          // marked 12 传 token 对象；兼容旧字符串签名
          code(token) {
            const t = typeof token === 'string' ? { text: token, lang: arguments[1] } : (token || {});
            const text = String(t.text || '');
            const lang = String(t.lang || '').trim().split(/\s+/)[0].toLowerCase();
            // v2.13：mermaid 块单独成路 —— 必须**早于** hlBlockCount 上限闸（下一行）与 hljs 高亮
            //   （含下方 highlightAuto 自动语言判定）；否则 >80 字符的 mermaid 源码会被 highlightAuto
            //   猜成别的语言、lang 丢失。任意长度都输出 md-mermaid，交渲染层 enhanceMermaid 做「图/码」切换。
            if (lang === 'mermaid') return '<pre class="md-mermaid"><code class="language-mermaid">' + escHl(text) + '</code></pre>';
            hlBlockCount++;
            if (hlBlockCount > 80) return '<pre><code>' + escHl(text) + '</code></pre>';
            try {
              if (lang && hljs.getLanguage(lang)) {
                return '<pre><code class="hljs language-' + lang + '">' +
                  hljs.highlight(text, { language: lang, ignoreIllegals: true }).value + '</code></pre>';
              }
              if (text.length > 80) {
                const r = hljs.highlightAuto(text);
                if (r.language && r.relevance >= 5) {
                  return '<pre><code class="hljs language-' + r.language + '">' + r.value + '</code></pre>';
                }
              }
            } catch {}
            return '<pre><code>' + escHl(text) + '</code></pre>';
          },
          // v2.14 M1：库内相对图路径 → 绝对 file:// URL（**只在主进程做这一层改写**，渲染层不二次改写）。
          //   基准 = **文档所在目录**（docRel 的 dirname，Markdown 语义）；缺 docRel 时退化=库根。
          //   非库内相对路径（外链/data/绝对）**原样返回**；无 activeLib 或库目录不存在时原样返回、不抛异常。
          //   ★ 越界防护：docDir+raw 经 path.posix.normalize 折叠 ./ 与 ../，若逃出库根（以 .. 起头）
          //      → **原样返回 raw**（不拼 file://），拒绝读库外任意本地图（与 safeJoin 的 PATH_ESCAPE 同口径）。
          image(token) {
            let href, title, alt;
            if (token && typeof token === 'object') { href = token.href; title = token.title; alt = token.text; }
            else { href = arguments[0]; title = arguments[1]; alt = arguments[2]; }
            const raw = String(href == null ? '' : href);
            let src = raw;
            let relFromRoot = ''; // 库根相对路径（仅「库内相对路径且未越界」才有值；`../` 逃出库根时留空）
            if (isLibRelImg(raw)) {
              try {
                // v3.48.0：库内相对图片按「读写根」解析 —— 日记档里写 ![x](素材/a.png) 要指向日记库
                const lib = readLib();
                if (lib && lib.path && fs.existsSync(lib.path)) {
                  const d = docRel ? path.posix.dirname(String(docRel).replace(/\\/g, '/')) : '';
                  relFromRoot = (d && d !== '.') ? d + '/' + raw : raw;
                  relFromRoot = path.posix.normalize(relFromRoot); // 折叠 ./ 与 ../
                  if (!relFromRoot.startsWith('..')) src = toFileUrl(lib.path, relFromRoot);
                  else relFromRoot = ''; // 逃出库根 → 原样返回 raw，且不留库内相对路径（视频分支据此不接管）
                }
              } catch (_) { src = raw; relFromRoot = ''; }
            }
            const t = title == null ? '' : String(title);
            const a = alt == null ? '' : String(alt);
            // v3.0 批 9b-1（REQ-2506）：`素材/` 顶层目录下的视频 → 本地 <video>（图片位就此让开）
            //   判据用**库根相对路径**（不是 raw）：文档在 `分镜/` 子目录里时 md 常写 `../素材/S01/clip.mp4`，
            //   按 raw 判会漏；归一后再判顶层前缀，与 git 过滤口径完全一致。
            if (relFromRoot && isMaterialRel(relFromRoot) && SB_VIDEO_EXT_RE.test(relFromRoot)) {
              return sbVideoHtml(src, relFromRoot, a, t);
            }
            const originalSrc = src === raw ? '' : ' data-md-src="' + escAttr(raw) + '"';
            return '<img src="' + escAttr(src) + '" alt="' + escAttr(a) + '"' + (t ? ' title="' + escAttr(t) + '"' : '') + originalSrc + '>';
          },
        } : undefined,
      });
      return marked.parse(raw, { breaks: false, gfm: true });
    } catch {
      return '<pre>' + raw.replace(/</g, '&lt;') + '</pre>';
    }
  }

  // v2.10 D2：.txt 纯文本渲染 —— HTML 全转义，不解析 Markdown（「# 标题」就显示「# 标题」）
  function escapeHtmlAll(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function txtToHtml(raw) {
    return '<pre class="txt-view">' + escapeHtmlAll(raw) + '</pre>';
  }
  // v3.71.0：JSON 着色 —— 只认已 stringify 过的合法 JSON 文本，单遍字符扫描给四类词元套 span：
  //   键（后随冒号）→ hljs-attr / 字符串值 → hljs-string / 数字 → hljs-number / true|false|null → hljs-literal，
  //   其余（括号逗号冒号与空白）原样转义。★ 只套既有的 hljs 令牌类，配色仍由 styles.css 的
  //   --hl-* 变量决定 —— 亮色组一套默认 + 深色组一处覆盖，18 套主题**零额外适配**，也就不可能漏主题。
  //   ★ 逐词元转义（不是先拼 HTML 再转义）：任何落在词元里的 < > & " 都被转义，注入面与纯文本同款。
  function jsonHighlight(text) {
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const src = String(text);
    const n = src.length;
    let out = '', i = 0, plain = '';
    const flush = () => { if (plain) { out += esc(plain); plain = ''; } };
    const isWS = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r';
    while (i < n) {
      const c = src[i];
      if (c === '"') {
        let j = i + 1;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '"') { j++; break; }
          j++;
        }
        if (j > n) j = n;
        let k = j;
        while (k < n && isWS(src[k])) k++;
        const isKey = src[k] === ':';
        flush();
        // 键与字符串值同形（都是带引号的字面量），只有「后随冒号」这一条区分两类
        out += '<span class="hljs-' + (isKey ? 'attr' : 'string') + '">' + esc(src.slice(i, j)) + '</span>';
        i = j;
        continue;
      }
      if (c === '-' || (c >= '0' && c <= '9')) {
        let j = i + 1;
        while (j < n && /[0-9eE+.\-]/.test(src[j])) j++;
        flush();
        out += '<span class="hljs-number">' + esc(src.slice(i, j)) + '</span>';
        i = j;
        continue;
      }
      if (src.startsWith('true', i) || src.startsWith('false', i) || src.startsWith('null', i)) {
        const w = src.startsWith('false', i) ? 'false' : (src.startsWith('null', i) ? 'null' : 'true');
        flush();
        out += '<span class="hljs-literal">' + w + '</span>';
        i += w.length;
        continue;
      }
      plain += c;
      i++;
    }
    flush();
    return out;
  }

  // v3.70.0：JSON 预览 = 合法 JSON 先 2 空格缩进美化再展示；非法（手写 JSON5 / 带注释 / 截断中）
  //   原样透出 —— 绝不因为「不是严格 JSON」拒绝显示（阅读是第一要务，美化只是锦上添花）。
  //   复用 escapeHtmlAll 全转义 + txt-view 样式（再加 json-view 钩子供后续配色），零新依赖。
  //   v3.71.0：合法分支在美化之后接着着色（非法分支不染——半截文本的词元边界不可信，宁可素显）。
  function jsonToHtml(raw) {
    let text = raw, parsed = false;
    try { text = JSON.stringify(JSON.parse(raw), null, 2); parsed = true; } catch (_) {}
    const body = parsed ? jsonHighlight(text) : escapeHtmlAll(text);
    return '<pre class="txt-view json-view">' + body + '</pre>';
  }

  ipcMain.handle('file:read', (_e, rel) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    let abs;
    try {
      abs = safeJoin(lib.path, rel);
    } catch (err) {
      return { ok: false, error: err.message };
    }
    if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在' };
    const raw = fs.readFileSync(abs, 'utf-8');
    // v2.9 P1：打开次数入 stats_daily（fire-and-forget，DB 不可用时只是一次布尔判断）
    recordDaily(lib, { opened: 1 });
    // v2.10 D2：.txt 走纯文本分支（Markdown 语法不解析）；md 链路不变
    // v3.70.0：.json 走 JSON 分支（合法美化 / 非法原样，全转义）；docKind 三态区分
    const isTxt = /\.txt$/i.test(rel);
    const isJson = /\.json$/i.test(rel);
    return {
      ok: true,
      raw,
      html: isJson ? jsonToHtml(raw) : (isTxt ? txtToHtml(raw) : renderMarkdown(raw, rel)),
      docKind: isJson ? 'json' : (isTxt ? 'txt' : 'md'),
      mtime: fs.statSync(abs).mtimeMs,
      rel,
    };
  });

  // v2.2 #8 编辑预览：入参 {content, rel} → { ok, html }；渲染配置与 file:read 同源（marked breaks:false, gfm:true）
  //   v2.14 M1 修：透传 rel 作 renderMarkdown 第 2 参 → 预览态相对图也按**文档所在目录**解析
  ipcMain.handle('file:preview', (_e, args) => {
    const content = args && typeof args === 'object' ? String(args.content == null ? '' : args.content) : String(args == null ? '' : args);
    const rel = args && typeof args === 'object' ? args.rel : undefined;
    // v3.71.0：JSON 编辑分栏预览也走 jsonToHtml（美化 + 着色），与阅读态**同一真源**——
    //   渲染层只负责把 html 塞进 pane，不复制分词逻辑；md 链路一字不动。
    if (rel && /\.json$/i.test(String(rel))) return { ok: true, html: jsonToHtml(content) };
    return { ok: true, html: renderMarkdown(content, rel) };
  });

  ipcMain.handle('file:write', (_e, rel, content, opts) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      const text = String(content == null ? '' : content);
      // v3.2 REQ #16（REQ-D01③）：可选 expectMtime —— 全库替换的写前校验（与 todo:toggle 的「闸二」同口径）。
      //   调用方带着「查询时读到的 mtime」来写；若磁盘已被别人改过，**拒写**并回传当前 mtime，
      //   渲染层按「该文件已被修改，已跳过」汇总 —— 绝不把陈旧的替换结果盖到新内容上。
      //   ★ 容差 1ms：Windows 上 mtimeMs 是浮点，跨进程读同一文件可能差亚毫秒。
      //   ★ 文件不存在（新建场景）不校验；不传 opts 时行为与旧版**完全一致**（向后兼容硬约束）。
      const expect = opts && Number(opts.expectMtime);
      if (expect > 0) {
        let cur = 0;
        try { cur = fs.statSync(abs).mtimeMs; } catch (_) { cur = 0; }
        if (cur > 0 && Math.abs(cur - expect) > 1) {
          return { ok: false, error: 'MTIME_CHANGED', mtime: cur };
        }
      }
      // v2.9 P1：保存次数 + 净增字数（净增 = 新字数 − DB 里记录的旧字数）。
      // 旧字数取自 DB（不是再读一遍盘）：DB 没有该行时按 0 计 —— 宁可少记一次，
      // 也不能为记账多一次读盘（写路径是最热的路径）。
      let prevWords = null;
      if (dbOn()) {
        try {
          const row = dbLayer.get('SELECT word_count FROM documents WHERE library_id = ? AND rel = ?', [lib.id, rel]);
          prevWords = row ? Number(row.word_count) || 0 : 0;
        } catch (err) { diag('读旧字数失败（按 0 计）: ' + (err && err.message)); }
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      // v2.14 M3：写盘前对「旧内容」打一次自动快照（文件已存在且内容有变才打；best-effort，
      //   任何异常都吞掉，绝不打断保存）。★ 位置卡在 writeFileSync **之前** —— 门禁断言点。
      if (historyMod && typeof historyMod.autoSnapshot === 'function') {
        historyMod.autoSnapshot(historyCtx(), lib, rel, text, abs);
      }
      fs.writeFileSync(abs, text, 'utf-8');
      if (prevWords !== null) recordDaily(lib, { saved: 1, wordsAdded: docWordCount(text) - prevWords });
      scheduleIndex(lib); // v2.9 P1：写盘后立即对账（mtime 变 → 只重解析这一篇）
      return { ok: true, mtime: fs.statSync(abs).mtimeMs };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  function validateName(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '名称不能为空' };
    if (/[\\/:*?"<>|]/.test(n)) return { ok: false, error: '名称不能含 \\ / : * ? " < > |' };
    if (n === '.' || n === '..') return { ok: false, error: '名称不合法' };
    return { ok: true, name: n };
  }

  ipcMain.handle('file:create', (_e, parentRel, name, kind) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(name);
    if (!v.ok) return v;
    try {
      const dirAbs = safeJoin(lib.path, parentRel);
      if (!fs.existsSync(dirAbs)) return { ok: false, error: '目标文件夹不存在' };
      if (kind === 'dir') {
        const abs = path.join(dirAbs, v.name);
        if (fs.existsSync(abs)) return { ok: false, error: '同名文件夹已存在' };
        fs.mkdirSync(abs);
        return { ok: true, rel: toRel(lib.path, abs), kind: 'dir' };
      }
      // v2.10 S7：名字已带 md / markdown / txt 后缀 → 原样保留（免得手打「笔记.txt」产出「笔记.txt.md」双后缀）；
      // 无后缀仍默认补 .md（不主动产 txt，§四-D3）
      const fileName = /\.(md|markdown|txt|json)$/i.test(v.name) ? v.name : v.name + '.md';
      const abs = path.join(dirAbs, fileName);
      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const stamp =
        d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      const titleText = v.name.replace(/\.(md|markdown|txt)$/i, '');
      fs.writeFileSync(abs, '# ' + titleText + '\n\n**创建日期：** ' + stamp + '\n\n---\n\n', 'utf-8');
      return { ok: true, rel: toRel(lib.path, abs), kind: 'file' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- v2.4 F1 日记本：按日期确保存在（无则用模板创建） ----------
  // 存储约定：日记/YYYY/YYYY-MM/YYYY-MM-DD.md —— 普通文件，云同步/图床/导出零成本复用。
  ipcMain.handle('diary:ensure', (_e, dateISO, template) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateISO || ''));
    if (!m) return { ok: false, error: '日期不合法' };
    try {
      const rel = '日记/' + m[1] + '/' + m[1] + '-' + m[2] + '/' + dateISO + '.md';
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const wd = '日一二三四五六'[d.getDay()];
        const content = String(template == null ? '' : template)
          .replace(/\{\{date\}\}/g, dateISO)
          .replace(/\{\{weekday\}\}/g, '周' + wd);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf-8');
      }
      return { ok: true, rel };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // v3.69.0（需求池 #28）：变更（改名 / 目录改名 / 移动）之后，「落在这条链上的 rel」整体换算。
  //   渲染层把关心的 rel 清单（当前打开文档 + 导航栈 + 位置缓存键 + 展开目录）随 opts.rels 传上来，
  //   这里回传**一一对位**的新 rel 数组（不在链上的原样回传，渲染层比较后自然跳过）。
  //   ★ 前缀规则只有一份：links/index.js 的 shiftRels（与搬动体检 shiftRel 同一实现）；
  //     渲染层拿结果做「旧→新」替换，**不自己判前缀**，免得两套规则各说各话。
  //   ★ 零新增 IPC 通道：仍走 file:rename / file:move 的既有 opts，invoke 计数不变。
  function shiftRelsOf(ro, pair) {
    const rels = (ro && Array.isArray(ro.rels)) ? ro.rels.filter((r) => typeof r === 'string' && r) : [];
    if (!rels.length || !pair || !pair.srcRel || !pair.newSrcRel) return [];
    try { return require('./links/index').shiftRels(rels, pair, true); } catch (_) { return []; }
  }

  // v3.73.0（需求池 #33）：改名/搬动之后，<lib>/.glean-marks/ 里四份落盘（账本 / 批注 /
  //   回看账 / 线索收藏）的**划线身份键**跟着新 rel 走。键是 fnv1a32(rel\0quote)，不可逆 →
  //   由 marks 模块扫「搬完后」的正文重算 oldKey/newKey 对位迁移（只迁正文里此刻还在的划线）。
  //   ★ 不改 IPC 返回形状（渲染层不需要知道）；★ 零新增通道；★ 失败只记日志——
  //     文件已经改名成功了，划线迁移坏了不能反过来把改名报成失败。
  //   ★ 备份副本落在 userData/marks-backup/（库目录之外，需求池 #33 红线④）。
  function shiftMarksOf(lib, pair) {
    if (!lib || !lib.path || !pair || !pair.srcRel || !pair.newSrcRel || pair.srcRel === pair.newSrcRel) return null;
    let isDir = false;
    try { isDir = fs.statSync(path.join(lib.path, pair.newSrcRel)).isDirectory(); } catch (_) { return null; }
    try {
      const res = require('./marks/index').mkShiftMarks(lib.path, pair, isDir, {
        backupDir: path.join(app.getPath('userData'), 'marks-backup'),
        diag: diag,
      });
      if (res && res.changed) {
        diag('划线键迁移：' + JSON.stringify({ pair: pair, moved: res.moved, files: res.files, quotes: res.quotes, capped: res.capped, skippedBig: res.skippedBig, backup: res.backup ? path.basename(res.backup) : '' }));
      }
      return res;
    } catch (err) {
      diag('划线键迁移失败（改名/搬动本身已成功，不影响文件）：' + (err && err.message));
      return null;
    }
  }

  ipcMain.handle('file:rename', (_e, rel, newName, opts) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(newName);
    if (!v.ok) return v;
    try {
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: '条目不存在' };
      const isDir = fs.statSync(abs).isDirectory();
      let target = v.name;
      // v2.10 D3：txt 重命名保持 txt（不自动加 .md）；其余非 md 文件仍补 .md（既有口径不变）
      if (!isDir && !/\.(md|markdown|txt|json)$/i.test(target)) target += '.md';
      const destAbs = path.join(path.dirname(abs), target);
      if (fs.existsSync(destAbs) && path.resolve(destAbs) !== path.resolve(abs)) {
        return { ok: false, error: '同名条目已存在' };
      }
      // v3.62.0（需求池 #21）：改名体检 —— 只对 md/markdown 文件、只认名字式 [[旧名]] 引用。
      //   probe=true：只体检不改名（渲染层改名前弹清单用，零副作用）；updateLinks=true：改名后
      //   把名字式引用一并改写——只有渲染层弹窗勾选确认后才带这个标记，主进程绝不静默改用户正文。
      //   两个分支都走 links/index.js 导出纯函数（单一真源，门禁共用）。
      const isMdFile = !isDir && /\.(md|markdown)$/i.test(rel);
      const oldBase = isMdFile ? rel.split('/').pop().replace(/\.(md|markdown)$/i, '') : '';
      const ro = (opts && typeof opts === 'object') ? opts : null;
      // v3.64.0（需求池 #21 遗留①）：改名上下文（旧 rel → 新 rel）——probe 在 renameSync 之前跑，
      //   路径式引用「改名前解析到谁 / 改名后还解析得到吗」要靠它自己推演改名后的世界。
      const renameCtx = isMdFile ? { oldRel: rel, newRel: toRel(lib.path, destAbs) } : null;
      // v3.68.0（需求池 #21 遗留①）：**目录改名**同样会让路径式引用断（子树整体换前缀）。
      //   判据与移动体检同源（findRefsToMove / rewriteRefsToMove）：名字式引用不受影响（文件基名
      //   没变），只有「基名歧义 + 路径式」才会真断 → 走同一套「先问再改」。
      const dirPair = isDir ? { srcRel: String(rel), newSrcRel: toRel(lib.path, destAbs) } : null;
      if (ro && ro.probe) {
        let probe;
        if (isMdFile) probe = require('./links/index').findRefsToRel(lib.path, oldBase, lib.id, renameCtx);
        else if (dirPair) probe = require('./links/index').findRefsToMove(lib.path, dirPair, lib.id, 'probe');
        else probe = { count: 0, refs: [], truncated: false };
        return { ok: true, probe };
      }
      fs.renameSync(abs, destAbs);
      const newRel = toRel(lib.path, destAbs);
      let updated = 0;
      if (ro && ro.updateLinks) {
        if (isMdFile && oldBase) {
          const newBase = target.split('/').pop().replace(/\.(md|markdown)$/i, '');
          updated = require('./links/index').rewriteRefsToRel(lib.path, oldBase, newBase, lib.id, renameCtx).replaced;
        } else if (dirPair) {
          updated = require('./links/index').rewriteRefsToMove(lib.path, dirPair, lib.id).replaced;
        }
      }
      // v3.69.0（需求池 #28）：改名/目录改名后，渲染层「正开着的那篇」rel 要跟着走。
      //   渲染层把需要换算的 rel 清单（当前文档 + 导航栈 + 位置缓存键 + 展开目录）随 opts.rels
      //   传上来，这里用 links/index.js 的 shiftRels（与搬动体检同一份前缀规则）一一换算后回传，
      //   渲染层只按「旧→新」对位替换 —— **不在渲染层重写第二套前缀判定**。
      //   不在链上的 rel 原样回传（渲染层比较后天然跳过），零匹配时返回空数组。
      // v3.73.0（需求池 #33）：划线身份键跟着走（扫搬完后的正文重算对位，失败只记日志）
      shiftMarksOf(lib, isDir ? dirPair : { srcRel: String(rel), newSrcRel: newRel });
      const shifted = shiftRelsOf(ro, isDir ? dirPair : { srcRel: String(rel), newSrcRel: newRel });
      return { ok: true, rel: newRel, updated, shifted };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // 删除进系统回收站，不做不可逆删除
  ipcMain.handle('file:delete', async (_e, rel) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: '条目不存在' };
      // v2.10 §四-11 / §七：仅允许删除文件（不做目录删除）——非文件直接拒绝，不进回收站
      if (!fs.statSync(abs).isFile()) {
        return { ok: false, error: '仅支持删除文件（目录请在文件管理器中处理）' };
      }
      await shell.trashItem(abs);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('file:move', (_e, srcRel, destDirRel, opts) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const srcAbs = safeJoin(lib.path, srcRel);
      const destDirAbs = safeJoin(lib.path, destDirRel || '');
      if (!fs.existsSync(srcAbs)) return { ok: false, error: '源条目不存在' };
      if (!fs.existsSync(destDirAbs)) return { ok: false, error: '目标文件夹不存在' };
      const destAbs = path.join(destDirAbs, path.basename(srcAbs));
      if (path.resolve(destAbs) === path.resolve(srcAbs)) return { ok: true, rel: srcRel, unchanged: true };
      if (fs.existsSync(destAbs)) return { ok: false, error: '目标位置已有同名条目' };
      if (fs.statSync(srcAbs).isDirectory() && destAbs.startsWith(srcAbs + path.sep)) {
        return { ok: false, error: '不能移动到自身子目录' };
      }
      // v3.68.0（需求池 #21 遗留①）：移动体检 —— 与改名同一套问答，只是判据换成「搬家会不会断」。
      //   probe=true：只体检不移动（渲染层搬之前弹清单用，零副作用）；updateLinks=true：搬完把
      //   会断的路径式引用一并改写成新位置——只有渲染层勾选确认后才带这个标记，绝不静默改正文。
      //   两个分支都走 links/index.js 导出纯函数（与改名体检同一模块，门禁共用）。
      const newRel = toRel(lib.path, destAbs);
      const pair = { srcRel: String(srcRel), newSrcRel: newRel };
      const ro = (opts && typeof opts === 'object') ? opts : null;
      if (ro && ro.probe) {
        return { ok: true, probe: require('./links/index').findRefsToMove(lib.path, pair, lib.id, 'probe') };
      }
      fs.renameSync(srcAbs, destAbs);
      let updated = 0;
      if (ro && ro.updateLinks) {
        updated = require('./links/index').rewriteRefsToMove(lib.path, pair, lib.id).replaced;
      }
      // v3.69.0（需求池 #28）：同 file:rename —— 「正开着的子文档」rel 随搬动/目录改名一起漂移
      //   （改之前只处理 currentRel === srcRel 这一种，被搬目录**内部**的文档留着旧 rel → 保存打到
      //   已不存在的旧路径）。换算仍由 links/index.js 的 shiftRels 单点完成。
      // v3.73.0（需求池 #33）：同 file:rename —— 划线身份键随搬动/目录改名一起走
      shiftMarksOf(lib, pair);
      const shifted = shiftRelsOf(ro, pair);
      return { ok: true, rel: newRel, updated, shifted };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 导出 ----------
  // D5（02 §5）：HTML 导出支持渲染层传入用户当前正文字体栈（文本内联，不嵌字体文件）；
  // PDF 走离屏窗口，随包 woff2 不在其加载上下文，固定用系统字体栈（本常量默认值）
  const EXPORT_FONT_FALLBACK = 'Georgia,"Songti SC","SimSun","Microsoft YaHei",serif';
  function sanitizeFontFamily(v) {
    // 只放行 CSS 字体栈合法字符，阻断注入（该值拼进 <style>）；空缺时回落系统栈
    if (v === undefined || v === null) return null;
    const s = String(v).replace(/[<>{};@/\\]/g, '').trim();
    return s || null;
  }
  function exportCss(fontFamily) {
    return EXPORT_CSS.replace(
      /font-family:[^;]+;/,
      'font-family:' + (fontFamily || EXPORT_FONT_FALLBACK) + ';'
    );
  }
  // v2.15 批2 KaTeX：导出 HTML/PDF 自包含 CSS —— **仅当渲染产物含公式**时返回内联 KaTeX CSS
  //   （@font-face 的 fonts/*.woff2 重写为 base64 data: URI —— PDF 走 loadFile + printToPDF，不内联会掉字形），
  //   否则返回 ''（**不含公式的文档导出体积零变化**）。export:html 与 export:pdf 共用此 helper（同源数据多入口同步纪律）。
  //   入参是 renderMarkdown 的产出 HTML —— 以「真实渲染结果含 .katex 节点」为判据，避免 `$5` 之类误判。
  //   只内联 woff2（Electron/Chromium 原生支持），丢弃 woff/ttf 回退 → 体积减半且导出物零外部引用。
  function katexCssForExport(html) {
    if (String(html || '').indexOf('class="katex') < 0) return '';
    try {
      const distDir = path.join(__dirname, 'node_modules', 'katex', 'dist');
      let css = fs.readFileSync(path.join(distDir, 'katex.min.css'), 'utf-8');
      css = css.replace(/src:url\(fonts\/([^)]+?)\.woff2\)[^;}]*/g, (all, name) => {
        try {
          const buf = fs.readFileSync(path.join(distDir, 'fonts', name + '.woff2'));
          return 'src:url(data:font/woff2;base64,' + buf.toString('base64') + ') format("woff2")';
        } catch (_) { return all; }
      });
      return '\n' + css;
    } catch (_) { return ''; }
  }
  const EXPORT_CSS = [
    'body{margin:0;background:#f7f5f0;color:#3a352c;font-family:Georgia,"Songti SC","SimSun","Microsoft YaHei",serif;}',
    'article{max-width:720px;margin:0 auto;padding:56px 48px 96px;}',
    'h1{font-size:26px;margin:0 0 8px;}',
    'h2{font-size:19px;margin:36px 0 14px;padding-bottom:8px;border-bottom:1px solid #ddd8cc;}',
    'p,li{font-size:16px;line-height:2;margin:12px 0;}',
    'blockquote{margin:16px 0;padding:4px 20px;border-left:3px solid #9a6b3f;background:rgba(154,107,63,.06);}',
    'strong{color:#9a6b3f;}',
    'hr{border:none;border-top:1px solid #ddd8cc;margin:32px 0;}',
    'code{background:#efece4;padding:2px 6px;border-radius:4px;font-size:14px;}',
    'table{border-collapse:collapse;}th,td{border:1px solid #ddd8cc;padding:6px 10px;}',
    // v2.5 R10 / v2.12：导出物代码高亮 —— 必须与 styles.css `:root` 的 --hl-* 亮色组**逐值一致**
    //   （导出仅亮色一种，故只对亮色组）。改任一边都要同步另一边，否则应用内与导出产物会出现同源异色；
    //   该一致性由门禁脚本对钉（见 _wcag_cm_v212.js 的导出对钉组，本次修复一并补）。
    'pre{background:#f0eee8;border:1px solid #ddd8cc;border-radius:8px;padding:12px 14px;overflow-x:auto;}',
    'pre code{background:transparent;padding:0;font-size:13px;}',
    '.hljs-keyword,.hljs-literal{color:#a626a4;}',
    '.hljs-string{color:#2F6B33;}',
    '.hljs-comment,.hljs-quote{color:#55595F;}',
    '.hljs-number{color:#8A5200;}',
    '.hljs-title,.hljs-title.function_{color:#2A5DB0;}',
    '.hljs-tag,.hljs-name,.hljs-section{color:#A83226;}',
    '.hljs-attr,.hljs-attribute,.hljs-variable{color:#7A5600;}',
    '.hljs-type,.hljs-built_in,.hljs-title.class_{color:#6E4E00;}',
    // v2.16 M4-2：==高亮== 导出样式。该值必须与 styles.css `:root` 的 --accent-soft 亮色值
    //   **逐值一致**（同 --hl-* 导出对钉纪律）；一致性由 _check_v216_selbar.js 互读两文件比对。
    'mark.md-mark{background:#e7dccb;color:inherit;border-radius:4px;padding:0 2px;}',
  ].join('');

  ipcMain.handle('export:html', async (_e, rel, fontFamily) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      const raw = fs.readFileSync(abs, 'utf-8');
      // v2.10 D3：导出基名兼容 txt，避免导出名带后缀
      const base = path.basename(abs).replace(/\.(md|markdown|txt)$/i, '');
      const res = await dialog.showSaveDialog(win, {
        title: '导出为 HTML',
        defaultPath: base + '.html',
        filters: [{ name: 'HTML', extensions: ['html'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      // D5：传入了用户当前字体栈就用它（离线打开仍像样），否则回落系统字体栈
      const body = renderMarkdown(raw);
      const doc =
        '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>' +
        base +
        '</title>\n<style>' +
        exportCss(sanitizeFontFamily(fontFamily)) +
        katexCssForExport(body) +
        '</style>\n</head>\n<body>\n<article>\n' +
        body +
        '\n</article>\n</body>\n</html>\n';
      fs.writeFileSync(res.filePath, doc, 'utf-8');
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // v2.5 R5：脑图导出（SVG 文本直写；PNG 收 dataURL base64）
  ipcMain.handle('export:mindmap', async (_e, payload) => {
    const p = payload || {};
    try {
      const filters = p.kind === 'png'
        ? [{ name: 'PNG', extensions: ['png'] }]
        : [{ name: 'SVG', extensions: ['svg'] }];
      const res = await dialog.showSaveDialog(win, {
        title: '导出脑图',
        defaultPath: p.defaultName || '脑图.' + (p.kind === 'png' ? 'png' : 'svg'),
        filters,
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      if (p.kind === 'png') {
        fs.writeFileSync(res.filePath, Buffer.from(String(p.base64 || ''), 'base64'));
      } else {
        fs.writeFileSync(res.filePath, String(p.content || ''), 'utf-8');
      }
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('export:pdf', async (_e, rel) => {
    const lib = readLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      const raw = fs.readFileSync(abs, 'utf-8');
      // v2.10 D3：导出基名兼容 txt（与 HTML 导出同口径）
      const base = path.basename(abs).replace(/\.(md|markdown|txt)$/i, '');
      const res = await dialog.showSaveDialog(win, {
        title: '导出为 PDF',
        defaultPath: base + '.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      const body = renderMarkdown(raw);
      const html =
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>' +
        EXPORT_CSS +
        katexCssForExport(body) +
        '</style></head><body><article>' +
        body +
        '</article></body></html>';
      const tmpFile = path.join(app.getPath('temp'), 'excerpt-export-' + Date.now() + '.html');
      fs.writeFileSync(tmpFile, html, 'utf-8');
      const printer = new BrowserWindow({
        show: false,
        webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false },
      });
      await printer.loadFile(tmpFile);
      // v3.57 需求池 #10：generateDocumentOutline 让导出 PDF 自带标题大纲书签（Chromium 111+，
      //   Electron ^33 支持）——按 h1~h6 生成侧栏书签，只加参数、不动版式（printBackground/pageSize 原值保留）
      const data = await printer.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        generateDocumentOutline: true,
      });
      printer.destroy();
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
      fs.writeFileSync(res.filePath, data);
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 全文搜索 ----------
  // v3.2 REQ #16（REQ-D01③④）：查询升级 —— 普通 / 正则双模式，**每文件返回所有命中**（含行号与前后文）。
  //   ★ 入参兼容：裸字符串 = 旧口径（普通模式）；{ kw, regex, flags } = 查询面板新口径。
  //     **渲染层旧调用零改动即可继续工作**（向后兼容是硬约束）。
  //   ★ flags 由渲染层下发（REQ-D01④）：只接受 gimsuy 安全子集，且**强制带 g**（matchAll 需要全局游标）。
  //   ★ 返回结构只增不减：snippet（首个命中摘要，旧字段一字不改）保留，新增
  //     snippets[]（逐命中明细：line 行号 1-based / text 命中原文 / before+after 各 30 字前后文 / index 偏移）、
  //     matchCount（该文件命中总数）、truncated（明细是否被兜底截断）、
  //     mtime（**替换流程的写前校验基准**，与 file:write 的可选 expectMtime 配对使用）。
  //   ★ 非法正则**不吞**：抛 Error('BAD_REGEX: …') 让 invoke 变 rejection，渲染层按前缀出红字提示；
  //     主进程绝不返回半截结果、更不崩（面板层的试构造只是第一道闸，这里才是真闸）。
  //   ★ 长度闸：pattern 上限 200 字符 —— 防「超长正则 + 全库逐文件执行」把主进程拖死（读路径里最热的一条）。
  // ---------- v3.6 R2：全文搜索 mtime 索引缓存 ----------
  // 竞品对标（Obsidian/思源毫秒级搜索）：旧实现每次请求逐文件 readFileSync，上限 60 文件 ——
  //   大库「搜不到 + 搜得慢」是结构性差距。这里按库缓存「路径 → { mtimeMs, raw }」：
  //   每次请求先 stat 全清单（很便宜），mtime 没变的文件直接复用缓存内容，只有变更/新增的才重读，
  //   消失的文件同步出缓存。**搜索语义零变化**：正则扫描、命中结构、行号游标全部保持旧行为
  //   （命中格式是渲染层与门禁的既定契约，不能漂）。文件数上限 60 → 5000（受索引保护后放大覆盖面）。
  // 失效：缓存按 libraryId 隔离（切库换缓存，绝不跨库串内容）；单文件 >2MB 不进缓存
  //   （与版本快照同阈值，防内存膨胀，这类文件退化为实时读取扫描）。
  const SEARCH_CACHE = new Map(); // libId → Map(absPath → { mtimeMs, raw })
  const SEARCH_CACHE_FILE_MAX = 2 * 1024 * 1024;
  ipcMain.handle('excerpts:search', (_e, query) => {
    const lib = readLib();
    const q = (query && typeof query === 'object') ? query : { kw: query };
    const kw = String(q.kw == null ? '' : q.kw).trim();
    const useRe = q.regex === true;
    if (!lib || !kw || !fs.existsSync(lib.path)) return [];
    if (kw.length > 200) throw new Error('BAD_QUERY: 关键词/正则过长（上限 200 字符）');
    // ---------- v3.34.0 相关度检索分支（q.ranked === true）----------
    // 口径：**只换排序与片段来源，不换通道、不换信封**——仍返回命中数组（降级/超时语义与旧路径一致），
    //   只是每项多带 score / matched / termTotal / termHits。旧路径（字面量 / 正则）逐字不动：
    //   全库替换（renderer replaceAllInLib）与剪藏判重探针都挂在旧语义上，混用会写出「查到的和替掉的不是一批」。
    // 正则模式下不走相关度（词项切分与正则语义冲突）：渲染层已互斥，这里再兜一道，忽略 ranked 标记。
    if (q.ranked === true && !useRe) {
      return require('./search/index').ranked(lib.path, { kw, limit: q.limit });
    }
    const cache = (() => {
      let m = SEARCH_CACHE.get(lib.id);
      if (!m) { m = new Map(); SEARCH_CACHE.set(lib.id, m); }
      return m;
    })();
    const extra = String(q.flags == null ? '' : q.flags).replace(/[^gimsuy]/g, '');
    // 未下发 flags 时沿用旧口径 'gi'（旧实现就是忽略大小写，普通搜索语义不能漂）；
    // 下发了就按下发值走（只补 g，matchAll 需要全局游标）。
    const base = q.flags == null ? 'gi' : extra;
    const flags = base.indexOf('g') >= 0 ? base : 'g' + base;
    let re = null;
    try {
      // 普通模式：把字面量转义成等价正则 —— 与旧 indexOf 语义一致（忽略大小写由 i 标记承担），
      // 好处是两种模式共用同一条「逐命中收集」通道，不再维护两套切片逻辑。
      re = new RegExp(useRe ? kw : kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
    } catch (err) {
      throw new Error('BAD_REGEX: ' + ((err && err.message) ? err.message : '正则表达式无效'));
    }
    const MAX_FILES = 5000;    // 命中文件数上限（v3.6 R2：60 → 5000，mtime 索引兜底后不再需要激进截断）
    const MAX_PER_FILE = 200;  // 每文件命中明细上限 —— 口径要「所有命中」，这是防大文件打爆 IPC 的兜底
    const MAX_HITS = 1000;     // 全局命中兜底
    const CTX = 30;            // 前后文字符数
    const out = [];
    let hitTotal = 0;
    const files = flatten(scanTree(lib.path, '', 0), [], '');
    // 先 stat 全清单做缓存增删（本轮见到的保留，消失的剔除），再按需读内容
    const seen = new Set();
    for (const f of files) {
      const abs = safeJoin(lib.path, f.rel);
      try {
        const st = fs.statSync(abs);
        seen.add(abs);
        const hit = cache.get(abs);
        if (hit && hit.mtimeMs === st.mtimeMs) continue; // 未变：缓存保留
        cache.set(abs, { mtimeMs: st.mtimeMs, raw: null }); // 占位：内容在扫描时按需读
      } catch {
        cache.delete(abs); // 文件消失 → 出索引
      }
    }
    for (const k of Array.from(cache.keys())) if (!seen.has(k)) cache.delete(k);
    for (const f of files) {
      if (f.binary) continue; // v3.0 批 4：PDF 不进全文搜索（二进制按 utf8 读只会命中噪声）
      const abs = safeJoin(lib.path, f.rel);
      let raw = '';
      let mtime = 0;
      try {
        const st = fs.statSync(abs);
        mtime = st.mtimeMs;
        const hit = cache.get(abs);
        if (hit && hit.raw != null) {
          raw = hit.raw; // mtime 未变：直接用缓存内容（本轮搜索零读盘）
        } else {
          raw = fs.readFileSync(abs, 'utf-8');
          if (st.size <= SEARCH_CACHE_FILE_MAX) cache.set(abs, { mtimeMs: mtime, raw });
        }
      } catch {
        continue;
      }
      // 行号走「单向推进游标」：matchAll 的 index 单调不减，故全程只扫一遍原文（O(n)）。
      //   ★ 绝不「每命中就 slice 前缀数换行」—— 那是 O(n²)，大文件上搜索会肉眼可见地卡。
      const snippets = [];
      let count = 0;
      let truncated = false;
      let curLine = 1;
      let scanned = 0;
      for (const m of raw.matchAll(re)) {
        if (m.index > scanned) {
          for (let i = scanned; i < m.index; i++) if (raw.charCodeAt(i) === 10) curLine++;
          scanned = m.index;
        }
        count++;
        if (snippets.length < MAX_PER_FILE) {
          const len = m[0].length;
          snippets.push({
            line: curLine,
            index: m.index,
            length: len,
            text: m[0],
            before: raw.slice(Math.max(0, m.index - CTX), m.index).replace(/\s+/g, ' '),
            after: raw.slice(m.index + len, m.index + len + CTX).replace(/\s+/g, ' '),
          });
        } else {
          truncated = true;
        }
        if (count >= 5000) { truncated = true; break; }
      }
      if (!count) continue;
      const first = snippets[0];
      out.push({
        file: f.rel,
        title: f.title,
        date: f.date,
        mtime,
        snippet: (first.before + first.text + first.after).trim(),
        matchCount: count,
        snippets,
        truncated,
      });
      hitTotal += count;
      if (out.length >= MAX_FILES || hitTotal >= MAX_HITS) break;
    }
    return out;
  });

  // ---------- v2.8 #4 待办聚合（规范五 §2/§3）----------
  // 数据口径：扫全库所有 md 的行内 checkbox（不只「待办事项」类型文档）——会议/日记里的待办小节
  // 同样是真待办。逐行正则匹配，主进程做 IO（渲染层零文件访问）。
  // 缓存：按 libraryId 缓存 { rel → { mtime, lines, fileTitle } }，mtime 不变不重扫；
  // 失效：目录监听（onExcerptsChanged 的 changeTimer）只标记「有变动」，下次取数按 mtime 自然重扫，
  //       切库换缓存键。上限 2000 条（超出截断并出参标记）。
  const TODO_LINE_RE = /^\s*[-*]\s+\[( |x|X)\]\s+/;
  const TODO_MAX_ITEMS = 2000;
  // v2.9 P1：从 checkbox 行解析「截止 YYYY-MM-DD」与「@责任人」（《方案》§3.6 字段口径写死）
  const TODO_DUE_RE = /截止\s*(\d{4}-\d{2}-\d{2})/;
  const TODO_MENTION_RE = /@([^\s@，。、,;；]+)/g;
  // v2.9 P1：待办小节标题（含「待办事项 / 待办 / Action / TODO」），用于给 checkbox 打 scope 标
  const TODO_SECTION_HEAD_RE = /^#{1,6}\s*(待办|待办事项|Action|TODO)/i;
  // v3.0 批 7c（REQ-2307/2308）：计划文件的「任务」段标记 —— 与「待办」段是两个语义：
  //   待办 = 会议/日记里的 action item（scope=meeting_todo_section / body）；
  //   任务 = A2 计划层三层结构（里程碑 → **任务** → 交付物）里的任务段（scope=plan_task）。
  //   ★ 同一段扫描器、同一份缓存 —— 禁止为「任务视图 / 报告骨架」另写一套解析（第二真源）。
  const TODO_TASK_SECTION_HEAD_RE = /^#{1,6}\s*(任务|任务清单|Task|Tasks)/i;
  const TODO_HEAD_RE = /^(#{1,6})\s*/;

  /**
   * v2.9 P1 —— checkbox 行扫描「唯一实现」（《方案》§3.6「共用同一段解析」）
   *
   * 抽取消扫的动机：v2.8 的 todo:scan 内联了一段正则；v2.9 起「待办视图」与「索引层」
   * 必须出自同一处，才能保证 todos 全量行与每行的 scope / due_date / @责任人 口径不漂。
   *
   * 与 v2.8 的**行为等价性是硬约束**（_check_v28.js D 段逐条断言）：行号 1-based、
   * text 剥掉 checkbox 前缀、done 由 `[x]/[X]` 判定 —— 三条都不变，只**增**了
   * scope / dueDate 两个字段。
   *
   * @param {string} raw  文档正文
   * @param {object} [opts] { collectPeople }
   * @returns {{ lines:Array<{line,text,done,scope,dueDate}>, people:string[] }}
   */
  function scanCheckboxLines(raw, opts) {
    const o = opts || {};
    const all = String(raw == null ? '' : raw).split('\n');
    const hits = [];
    const people = [];
    const seen = new Set();
    let inSection = false;
    let sectionLevel = 0;
    let inTaskSection = false;
    let taskLevel = 0;
    let fence = false; // 只用于「标题识别」——代码围栏里的 ## 不算标题；
    //                  checkbox 抽取仍与 v2.8 完全一致（不跳围栏），保证行为等价
    for (let i = 0; i < all.length; i++) {
      const ln = all[i];
      if (/^\s*(```|~~~)/.test(ln)) fence = !fence;
      if (!fence) {
        const h = TODO_HEAD_RE.exec(ln);
        if (h) {
          const lv = h[1].length;
          if (TODO_SECTION_HEAD_RE.test(ln)) { inSection = true; sectionLevel = lv; }
          else if (inSection && lv <= sectionLevel) { inSection = false; }
          // 任务段独立记账（可与待办段并存；同级或更高级标题即结束）
          if (TODO_TASK_SECTION_HEAD_RE.test(ln)) { inTaskSection = true; taskLevel = lv; }
          else if (inTaskSection && lv <= taskLevel) { inTaskSection = false; }
          continue;
        }
      }
      const mm = TODO_LINE_RE.exec(ln);
      if (!mm) continue;
      const text = ln.replace(TODO_LINE_RE, '');
      const due = TODO_DUE_RE.exec(text);
      hits.push({
        line: i + 1,
        text,
        done: mm[1].toLowerCase() === 'x',
        // scope 是「标记」不是「过滤条件」：待办视图收录全部 scope，
        // 只有会议闭环率那一处聚合用它过滤（《方案》§3.6「scope 列的使用边界」）
        // 优先级：计划任务段 > 会议待办段 > 正文（一个 checkbox 只属于一个语义层）
        scope: inTaskSection ? 'plan_task' : (inSection ? 'meeting_todo_section' : 'body'),
        dueDate: due ? due[1] : null,
      });
      if (o.collectPeople) {
        TODO_MENTION_RE.lastIndex = 0;
        let m2;
        while ((m2 = TODO_MENTION_RE.exec(text)) !== null) {
          const who = m2[1].trim();
          if (who && !seen.has(who)) { seen.add(who); people.push(who); }
        }
      }
    }
    return { lines: hits, people };
  }

  let todoCacheLibId = null;
  let todoCache = new Map(); // rel → { mtime, lines: [{ line, text, done }], fileTitle }

  function todoCacheFor(lib) {
    if (todoCacheLibId !== lib.id) { todoCacheLibId = lib.id; todoCache = new Map(); }
    return todoCache;
  }
  // 文档标题：首行 # 文本；缺省用文件名去扩展名
  function todoFileTitle(raw, name) {
    const m = /^\s*#\s+(.+)$/m.exec(raw.slice(0, 400));
    return m ? m[1].trim() : String(name || '').replace(/\.(md|markdown)$/i, '');
  }
  function scanTodoFile(abs, name) {
    const raw = fs.readFileSync(abs, 'utf-8');
    // v2.9 P1：改走共享扫描（同一实现，多带 scope/dueDate 两个字段，渲染层可忽略）
    const hits = scanCheckboxLines(raw).lines;
    return { lines: hits, fileTitle: todoFileTitle(raw, name) };
  }
  ipcMain.handle('todo:scan', (_e, args) => {
    const lib = (args && args.libraryId) ? findLib(args.libraryId) : activeLib();
    const t0 = Date.now();
    if (!lib || !fs.existsSync(lib.path)) return { items: [], scannedFiles: 0, durationMs: 0, truncated: false };
    const cache = todoCacheFor(lib);
    const items = [];
    let scanned = 0;
    let truncated = false;
    for (const f of flatten(scanTree(lib.path, '', 0), [], '')) {
      if (f.binary) continue; // v3.0 批 4：PDF 不参与待办扫描（checkbox 语法是 md 的事）
      let abs;
      try { abs = safeJoin(lib.path, f.rel); } catch { continue; }
      let mtime = f.mtime || 0;
      try { if (!mtime) mtime = fs.statSync(abs).mtimeMs; } catch { continue; }
      let entry = cache.get(f.rel);
      if (!entry || entry.mtime !== mtime) {
        try {
          entry = Object.assign({ mtime }, scanTodoFile(abs, f.name));
          cache.set(f.rel, entry);
          scanned++;
        } catch { continue; }
      }
      if (!entry.lines.length) continue;
      for (const it of entry.lines) {
        if (items.length >= TODO_MAX_ITEMS) { truncated = true; break; }
        items.push({
          rel: f.rel, line: it.line, text: it.text, done: it.done,
          // v2.9 P1：出参**只增不破** —— scope / dueDate 供待办视图筛选与会议闭环率展示，
          // v2.8 的渲染层不认识这两个字段（忽略即兼容）。
          scope: it.scope || 'body', dueDate: it.dueDate || null,
          fileTitle: entry.fileTitle, mtime: entry.mtime,
        });
      }
      if (truncated) break;
    }
    return { items, scannedFiles: scanned, durationMs: Date.now() - t0, truncated };
  });
  // 勾选回写：三道闸（规范五 §3）——闸一 行内容重验（±5 行唯一命中，绝不做模糊匹配）；
  // 闸二 mtime 比对（变了仍走闸一重验，文本对上即允许写）；闸三 dirty 由渲染层协调
  // （rel === currentRel 且有未保存改动 → 渲染层先 askConfirm+save 再调本通道）。
  ipcMain.handle('todo:toggle', (_e, args) => {
    const a = args || {};
    const lib = a.libraryId ? findLib(a.libraryId) : activeLib();
    if (!lib) return { ok: false, error: 'IO' };
    let abs;
    try { abs = safeJoin(lib.path, a.rel); } catch { return { ok: false, error: 'IO' }; }
    if (!fs.existsSync(abs)) return { ok: false, error: 'IO' };
    let raw;
    try { raw = fs.readFileSync(abs, 'utf-8'); } catch { return { ok: false, error: 'IO' }; }
    const mtimeBefore = fs.statSync(abs).mtimeMs;
    const lines = String(raw).split('\n');
    const wantDone = !!a.done;
    const stripText = (s) => s.replace(TODO_LINE_RE, '');
    const target0 = Number(a.line) - 1;
    let idx = -1;
    // 闸一（主判）：目标行仍是 checkbox 且正文与条目 text 全等
    if (target0 >= 0 && target0 < lines.length && TODO_LINE_RE.test(lines[target0])
      && stripText(lines[target0]) === String(a.text == null ? '' : a.text)) {
      idx = target0;
    } else {
      // 闸一（漂移补偿）：±5 行窗口内按 text 精确匹配，唯一命中才用
      const lo = Math.max(0, target0 - 5);
      const hi = Math.min(lines.length - 1, target0 + 5);
      const found = [];
      for (let i = lo; i <= hi; i++) {
        if (TODO_LINE_RE.test(lines[i]) && stripText(lines[i]) === String(a.text == null ? '' : a.text)) found.push(i);
      }
      if (found.length === 1) idx = found[0];
      else return { ok: false, error: 'LINE_MOVED', mtime: mtimeBefore };
    }
    // 闸二：mtime 变化只作留痕（闸一已用文本重验兜底，文本对上即允许写）
    const mtimeChanged = !!a.mtime && a.mtime !== mtimeBefore;
    // v2.9 P1：**落盘前的磁盘前值** —— todos_done 净额制的唯一依据。
    // 关键：只能读磁盘（或 DB 前值），绝不能拿渲染层传来的 a.done 当「前值」，
    // 否则前端重试 / 双击 / 程序化重复调用都会重复计数（《方案》§3.5(2) 实现硬约束）。
    const prevDone = /\[[xX]\]/.test(lines[idx]);
    // 只改 checkbox 一处，其余字节不动
    lines[idx] = lines[idx].replace(/\[( |x|X)\]/, wantDone ? '[x]' : '[ ]');
    try {
      fs.writeFileSync(abs, lines.join('\n'), 'utf-8');
    } catch {
      return { ok: false, error: 'IO' };
    }
    const mtimeAfter = fs.statSync(abs).mtimeMs;
    // 缓存按新 mtime 失效（下次 scan 重扫该文件，行号随之刷新）
    const cache = todoCacheFor(lib);
    const prev = cache.get(a.rel);
    if (prev) cache.set(a.rel, Object.assign({}, prev, { mtime: mtimeAfter }));
    // v2.9 P1：DB 侧记账（todos.done 同步 + stats_daily.todos_done 净额）
    // 记账失败**绝不回滚已落盘的勾选**（DB 是加速层，不是必经层 —— 《方案》§4.3）
    let statsDelta = null;
    try {
      statsDelta = recordTodoToggle(lib, a.rel, idx + 1, wantDone, prevDone, stripText(lines[idx]));
    } catch (err) {
      diag('todos_done 记账失败（不影响勾选本身）: ' + (err && err.message));
    }
    return { ok: true, line: idx + 1, mtime: mtimeAfter, mtimeChanged, statsDelta };
  });

  // ==========================================================================================
  // v2.9 P1 —— SQLite 索引层 + 统计通道（《v2.9 SQLite 落地方案》§3 / §4）
  // ==========================================================================================
  // 三条必须记住的设计红线（改这段前先读《方案》）：
  //   ① **DB 是加速层，不是必经层**（§4.3）：任何 DB 异常都降级到「原有磁盘扫描路径」，
  //      绝不冒泡到 IPC handler 外、绝不阻塞文件读写。现有 fs 扫描代码一行不删。
  //   ② **聚合只有一份实现**（§3.6）：本段禁止内联 SQL 做聚合 —— 一律调 db/stats.js。
  //      `stats:overview` 只做编排（type 分发 + 拼 summaries/charts）。
  //   ③ **净额制**（§3.5(2)）：todos_done 按「状态跃迁」计数，前值只认 DB / 磁盘，
  //      绝不认渲染层传来的目标状态。
  // ==========================================================================================

  function dbFilePath() { return path.join(app.getPath('userData'), 'glean.db'); }
  function localDayISO(d) { return dbLayer.localDayISO(d); }
  function dbOn() { return dbLayer.isAvailable(); }
  /** 所有 stats:* 通道的统一降级出口（§3.6「失败返回 { ok:false, error }」） */
  function dbGuard() { return dbOn() ? null : { ok: false, error: 'INDEX_UNAVAILABLE' }; }

  function yieldToLoop() { return new Promise((r) => setImmediate(r)); }

  function sendIndexProgress(payload) {
    try { if (win && !win.isDestroyed()) win.webContents.send('stats:index-progress', payload); } catch {}
  }

  /** 摘抄卡片「**书名：**」行（与 parseAuthor 同区、同口径；缺省 ''） */
  function parseBookTitle(raw) {
    const m = /\*\*书名：\*\*\s*(.+)/.exec(String(raw).slice(0, 600));
    return m ? m[1].trim() : '';
  }

  /**
   * 次数口径：**与渲染层状态栏 updateStatus() 完全一致**（`text.replace(/\s/g,'').length`）。
   * 《方案》§5.3 建议的「CJK 按字 + 非 CJK 分词」与状态栏现有实现不同；§5.3 结尾明确要求
   * 「与渲染层状态栏现有字数统计保持同一口径（否则 DB 统计和状态栏对不上，用户会来问）」，
   * 故取状态栏的实际实现，不用建议口径。
   */
  function docWordCount(raw) { return String(raw).replace(/\s/g, '').length; }

  /** 参会人：主路径=会议模板表格行 `| 参与人 | 张三、李四 |`；兜底=「参与人：…」行（§3.6） */
  function parseMeetingPeople(raw) {
    const head = String(raw || '').slice(0, 4000);
    let m = /^\|\s*参与人\s*\|\s*(.+?)\s*\|\s*$/m.exec(head);
    if (!m) m = /^\*{0,2}(?:参与人|参会人|与会人)\*{0,2}\s*[：:]\s*(.+)$/m.exec(head);
    if (!m) return [];
    return String(m[1]).split(/[、,，;；/\s]+/).map((s) => s.trim()).filter(Boolean);
  }

  function ensureTag(name) {
    const n = String(name || '').trim();
    if (!n) return null;
    const row = dbLayer.get('SELECT id FROM tags WHERE name = ?', [n]);
    if (row) return row.id;
    const r = dbLayer.run('INSERT INTO tags(name) VALUES (?)', [n]);
    return Number(r.lastInsertRowid);
  }

  /** 库行 upsert（libraries 是 settings.libraries 的投影，只为 FK 提供锚点） */
  function upsertLibraryRow(lib) {
    const byId = dbLayer.get('SELECT id FROM libraries WHERE id = ?', [lib.id]);
    if (byId) {
      dbLayer.run('UPDATE libraries SET name = ?, path = ? WHERE id = ?', [lib.name, lib.path, lib.id]);
      return lib.id;
    }
    // 同路径不同 id（重新添加过库）：删旧投影（FK 级联清 documents/doc_tags/todos/doc_people）
    const byPath = dbLayer.get('SELECT id FROM libraries WHERE path = ?', [lib.path]);
    if (byPath && byPath.id !== lib.id) dbLayer.run('DELETE FROM libraries WHERE id = ?', [byPath.id]);
    dbLayer.run('INSERT INTO libraries(id, name, path, added_at_ms, last_scan_ms) VALUES (?,?,?,?,NULL)',
      [lib.id, lib.name, lib.path, Date.now()]);
    return lib.id;
  }

  /**
   * 单篇文档入库（**必须在调用方的事务里跑** —— 每批 50 篇一个事务，
   * 避免 synchronous=FULL 下「每篇一次 fsync」把全量索引拖到几十秒）。
   */
  function indexDocRowInner(lib, f, raw) {
    const parsed = parseFileName(f.name);
    const tags = parseTags(raw);
    const author = parseAuthor(raw);
    const bookTitle = parseBookTitle(raw);
    // v3.12.2 REQ-3103：标签行 > 路径兜底（日记/会议固定目录）> 文件名覆盖表 > 作者分类
    const type = tags.length ? tags[0] : (pathDocType(f.rel) || TYPE_OVERRIDES[f.name] || classifyType(author));
    const scan = scanCheckboxLines(raw, { collectPeople: true });
    const now = Date.now();
    let docId = null;
    const row = dbLayer.get('SELECT id FROM documents WHERE library_id = ? AND rel = ?', [lib.id, f.rel]);
    if (row) {
      docId = row.id;
      dbLayer.run('UPDATE documents SET abs_path=?, dir_rel=?, name=?, title=?, doc_date=?, author=?,'
        + ' book_title=?, doc_type=?, word_count=?, size_bytes=?, mtime_ms=?, indexed_at_ms=? WHERE id=?',
        [safeJoin(lib.path, f.rel), f.dirRel || '', f.name, todoFileTitle(raw, f.name),
          parsed ? parsed.date : null, author, bookTitle, type, docWordCount(raw), f.size || 0, f.mtime || 0, now, docId]);
    } else {
      const r = dbLayer.run('INSERT INTO documents(library_id, rel, abs_path, dir_rel, name, title, doc_date,'
        + ' author, book_title, doc_type, word_count, size_bytes, mtime_ms, content_hash, indexed_at_ms)'
        + ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [lib.id, f.rel, safeJoin(lib.path, f.rel), f.dirRel || '', f.name, todoFileTitle(raw, f.name),
          parsed ? parsed.date : null, author, bookTitle, type, docWordCount(raw), f.size || 0, f.mtime || 0, null, now]);
      docId = Number(r.lastInsertRowid);
    }
    // 明细行整批重建（§4.2：先删该 doc 的 doc_tags/todos/doc_people 再重建，幂等）
    dbLayer.run('DELETE FROM doc_tags WHERE doc_id = ?', [docId]);
    dbLayer.run('DELETE FROM todos WHERE doc_id = ?', [docId]);
    dbLayer.run('DELETE FROM doc_people WHERE doc_id = ?', [docId]);
    for (const t of tags) {
      const tid = ensureTag(t);
      if (tid) dbLayer.run('INSERT OR IGNORE INTO doc_tags(doc_id, tag_id) VALUES (?,?)', [docId, tid]);
    }
    for (const it of scan.lines) {
      dbLayer.run('INSERT INTO todos(doc_id, line_no, text, done, due_date, scope, created_at_ms) VALUES (?,?,?,?,?,?,?)',
        [docId, it.line, it.text, it.done ? 1 : 0, it.dueDate, it.scope, now]);
    }
    // 关系人 = 正式参与人（表格行）+ checkbox 里被 @ 的负责人（同一张表，不区分来源 —— §3.6 定案）
    const seenP = new Set();
    for (const p of parseMeetingPeople(raw).concat(scan.people)) {
      const who = String(p || '').trim();
      if (!who || seenP.has(who)) continue;
      seenP.add(who);
      dbLayer.run('INSERT OR IGNORE INTO doc_people(doc_id, person) VALUES (?,?)', [docId, who]);
    }
  }

  const INDEX_BATCH = 50; // 《方案》§4.1：每批 50 篇 + setImmediate 让出事件循环（同步 API 会阻塞主进程）

  /**
   * 全量/增量索引一个库。
   * 增量靠 **mtime + size 双判**（§4.2）：两者都一致 → 跳过（不做无谓读盘解析）；
   * 否则重新解析 + upsert；磁盘已不存在的 rel → 删行（级联清明细）。
   */
  async function indexLibrary(lib) {
    if (!dbOn()) return { ok: false, error: 'INDEX_UNAVAILABLE' };
    if (!lib || !fs.existsSync(lib.path)) return { ok: false, error: 'NO_LIB' };
    const t0 = Date.now();
    dbLayer.tx(() => { upsertLibraryRow(lib); });

    // v3.12.2（REQ-3103）：类型推导口径变了（新增 pathDocType 路径兜底）——
    //   增量索引用 mtime + size 双判跳过未变文件，老日记的内容没变就永远不会重算，
    //   stale doc_type 会一直留到用户手动改文件。故用 KV 版本号做**一次性强制全量重算**：
    //   版本不一致 → 本轮不看 mtime（解析完写回新版本号），只发生一次。
    const DOC_TYPE_DERIVE_VER = '2';
    let forceAll = false;
    try {
      forceAll = String(dbLayer.getKv('doc_type_derive_v') || '') !== DOC_TYPE_DERIVE_VER;
    } catch (_) { forceAll = false; }

    const files = flatten(scanTree(lib.path, '', 0), [], '');
    const known = new Map();
    for (const r of dbLayer.all('SELECT rel, mtime_ms, size_bytes FROM documents WHERE library_id = ?', [lib.id])) {
      known.set(r.rel, r);
    }
    const seen = new Set();
    let parsed = 0;
    let skipped = 0;
    let failed = 0;
    let batch = [];
    const commitBatch = async () => {
      if (!batch.length) return;
      const b = batch;
      batch = [];
      try {
        dbLayer.tx(() => { for (const it of b) indexDocRowInner(lib, it.f, it.raw); });
        parsed += b.length;
      } catch (err) {
        failed += b.length;
        diag('索引批次写入失败（已整批回滚，下次启动重试）: ' + (err && err.message));
      }
      await yieldToLoop(); // 每批让出事件循环：建窗后界面全程可交互（§1.5 / §4.1）
    };

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.binary) continue; // v3.0 批 4：PDF 不入全文索引（parse 的是 md，二进制进来只会污染 DB）
      seen.add(f.rel);
      const prev = known.get(f.rel);
      let size = f.size || 0;
      let mtime = f.mtime || 0;
      if (!mtime) {
        try { const st = fs.statSync(safeJoin(lib.path, f.rel)); size = st.size; mtime = st.mtimeMs; } catch { failed++; continue; }
      }
      if (!forceAll && prev && Number(prev.mtime_ms) === mtime && Number(prev.size_bytes) === size) { skipped++; }
      else {
        try {
          batch.push({ f: { rel: f.rel, name: f.name, dirRel: f.dirRel, size, mtime }, raw: fs.readFileSync(safeJoin(lib.path, f.rel), 'utf-8') });
        } catch (err) { failed++; diag('读盘失败（跳过） ' + f.rel + ': ' + (err && err.message)); }
      }
      if (batch.length >= INDEX_BATCH) {
        sendIndexProgress({ libraryId: lib.id, phase: 'building', done: i + 1, total: files.length, parsed, skipped, failed });
        await commitBatch();
      }
    }
    await commitBatch();

    // 幽灵行清理：DB 有、磁盘无（§4.2 第 3 步）
    const ghosts = [...known.keys()].filter((rel) => !seen.has(rel));
    if (ghosts.length) {
      try {
        dbLayer.tx(() => { for (const rel of ghosts) dbLayer.run('DELETE FROM documents WHERE library_id = ? AND rel = ?', [lib.id, rel]); });
      } catch (err) { diag('幽灵行清理失败: ' + (err && err.message)); }
    }
    dbLayer.run('UPDATE libraries SET last_scan_ms = ? WHERE id = ?', [Date.now(), lib.id]);
    // v3.12.2（REQ-3103）：全量重算成功跑完才落版本号（中途失败下次继续强制，不会半途「假装已迁移」）
    if (forceAll) { try { dbLayer.setKv('doc_type_derive_v', DOC_TYPE_DERIVE_VER); } catch (_) {} }
    const res = { ok: true, libraryId: lib.id, total: files.length, parsed, skipped, failed, ghosts: ghosts.length, durationMs: Date.now() - t0 };
    diag('索引完成 lib=' + lib.id + ' total=' + res.total + ' parsed=' + parsed + ' skipped=' + skipped
      + ' failed=' + failed + ' ghosts=' + ghosts.length + ' ms=' + res.durationMs);
    sendIndexProgress(Object.assign({ phase: 'done' }, res));
    return res;
  }

  // 索引任务队列：串行执行（同一条 DB 连接，并发没有收益只有风险）
  let indexRunning = false;
  const indexPending = new Map();
  function scheduleIndex(lib) {
    if (!dbOn() || !lib) return;
    indexPending.set(lib.id, lib);
    runIndexQueue();
  }
  async function runIndexQueue() {
    if (indexRunning) return;
    indexRunning = true;
    try {
      while (indexPending.size) {
        const it = indexPending.entries().next().value;
        indexPending.delete(it[0]);
        try { await indexLibrary(it[1]); } catch (err) { diag('索引任务异常（已忽略）: ' + (err && err.stack)); }
      }
    } finally {
      indexRunning = false;
    }
  }

  /**
   * todos_done 净额制记账（《方案》§3.5(2)）——**已落盘的勾选是既成事实，记账失败不回滚它**。
   * @param {boolean} prevDone 落盘前的磁盘前值（唯一依据，与渲染层传参无关）
   */
  function recordTodoToggle(lib, rel, lineNo, newDone, prevDone, text) {
    if (!dbOn()) return null;
    if (!!prevDone === !!newDone) return { delta: 0, noop: true }; // 状态没跃迁 → 不计数
    const delta = newDone ? 1 : -1;
    const day = localDayISO();
    const out = { delta, prev: !!prevDone, next: !!newDone, day };
    try {
      dbLayer.tx(() => {
        const doc = dbLayer.get('SELECT id FROM documents WHERE library_id = ? AND rel = ?', [lib.id, rel]);
        if (doc) {
          let row = dbLayer.get('SELECT id, done FROM todos WHERE doc_id = ? AND line_no = ?', [doc.id, lineNo]);
          if (!row && text) {
            // 行号漂移：按文本唯一命中（与 todo:toggle 闸一同口径）
            const alt = dbLayer.all('SELECT id, done FROM todos WHERE doc_id = ? AND text = ?', [doc.id, String(text)]);
            if (alt.length === 1) row = alt[0];
          }
          if (row) {
            if (Number(row.done) !== (prevDone ? 1 : 0)) out.dbPrevMismatch = Number(row.done); // 索引陈旧，留痕
            dbLayer.run('UPDATE todos SET done = ? WHERE id = ?', [newDone ? 1 : 0, row.id]);
          } else {
            out.dbRowMissing = true;
          }
        } else {
          out.docNotIndexed = true; // 记账照做，索引跟随后续 watch 补
        }
        // 只写「真实库 id」行；不写 library_id IS NULL 的合计行 —— 否则聚合 SUM 会双重计数
        dbLayer.run('INSERT INTO stats_daily(day, library_id, todos_done) VALUES (?,?,?)'
          + ' ON CONFLICT(day, library_id) DO UPDATE SET todos_done = todos_done + excluded.todos_done',
          [day, lib.id, delta]);
      });
    } catch (err) {
      diag('todos_done 记账失败: ' + (err && err.message));
      out.error = String(err && err.message);
    }
    return out;
  }

  /**
   * 时间序列顺手记账（打开/保存次数、保存净增字数）——fire-and-forget。
   * DB 不可用时只花一次布尔判断；任何异常只记 diag，绝不影响文件读写。
   */
  function recordDaily(lib, patch) {
    if (!dbOn() || !lib) return;
    try {
      dbLayer.run('INSERT INTO stats_daily(day, library_id, docs_opened, docs_saved, words_added) VALUES (?,?,?,?,?)'
        + ' ON CONFLICT(day, library_id) DO UPDATE SET'
        + ' docs_opened = docs_opened + excluded.docs_opened,'
        + ' docs_saved  = docs_saved  + excluded.docs_saved,'
        + ' words_added = words_added + excluded.words_added',
        [localDayISO(), lib.id, patch.opened || 0, patch.saved || 0, patch.wordsAdded || 0]);
    } catch (err) { diag('stats_daily 记账失败: ' + (err && err.message)); }
  }

  // ---------------- stats:* 四通道（入参/出参照《方案》§3.6） ----------------
  // 通道公共壳：库解析（不传 libraryId → 用 activeLibraryId 同口径）+ 降级 + 错误收敛
  function statsShell(fn) {
    // v2.9 P1：Electron 的 invoke handler 签名是 (event, ...args)。
    // 早期写成单参 (args) 会把 IpcMainInvokeEvent 当 payload —— 生产环境里
    // 四条 stats 通道的入参会全部丢失（overview 恒为 diary、series 拿不到 dim）。
    return (_e, args) => {
      const a = args || {};
      const un = dbGuard();
      if (un) return un;
      // v3.48.0：默认落点走读写根（日记/摘书档的统计要算它自己的固定库）
      const lib = a.libraryId ? findLib(a.libraryId) : readLib();
      try {
        return fn(lib ? lib.id : null, a, lib);
      } catch (err) {
        if (err && err.code === 'BAD_RANGE') return { ok: false, error: 'BAD_RANGE' };
        diag('stats 通道异常: ' + (err && err.stack));
        return { ok: false, error: 'INDEX_UNAVAILABLE' };
      }
    };
  }

  // 通道 1：字数/篇数时间序列（单图精确取数）
  ipcMain.handle('stats:words-series', statsShell((libId, a) => {
    const r = statsAgg.bucketDocuments(null, libId, { docType: a.docType, dim: a.dim, from: a.from, to: a.to });
    return { ok: true, xAxis: r.xAxis, series: r.series, meta: r.meta };
  }));

  // 通道 2：来源/类型分布（饼图）
  ipcMain.handle('stats:source-dist', statsShell((libId, a) => {
    const r = statsAgg.distribute(null, libId, { by: a.by, limit: a.limit });
    return { ok: true, series: r.series, meta: r.meta };
  }));

  // 通道 3：待办完成率 + 趋势（一通道给全）
  ipcMain.handle('stats:todo-rate', statsShell((libId, a) => {
    const r = statsAgg.todoStats(null, libId, { from: a.from, to: a.to });
    return { ok: true, kpi: r.kpi, xAxis: r.xAxis, series: r.series, meta: r.meta };
  }));

  // 通道 4：总览页「一次取全」（进视图一次铺满；与上面三条并存、不互相替代）
  ipcMain.handle('stats:overview', statsShell((libId, a) => buildOverview(libId, a)));

  const OVERVIEW_DEFAULT_DAYS = { diary: 26 * 7, note: 365, meeting: 12 * 7, todo: 30 };

  /** 总览页编排层：**只做 type 分发 + 拼 {summaries, charts}**，一句 SQL 都不写（§3.6 硬约定） */
  function buildOverview(libId, a) {
    const type = ['diary', 'note', 'meeting', 'todo'].includes(a.type) ? a.type : 'diary';
    const range = statsAgg.resolveRange(a.range && a.range.from, a.range && a.range.to, OVERVIEW_DEFAULT_DAYS[type]);
    if (type === 'note') return overviewNote(libId, range);
    if (type === 'meeting') return overviewMeeting(libId, range);
    if (type === 'todo') return overviewTodo(libId, range);
    return overviewDiary(libId, range);
  }

  // ① 日记：热力图日序列 + 连续记录天数（补《方案》§3.6 的覆盖缺口）
  function overviewDiary(libId, range) {
    const daily = statsAgg.bucketDocuments(null, libId, { docType: 'diary', dim: 'day', from: range.from, to: range.to, single: 'words' });
    const weekly = statsAgg.bucketDocuments(null, libId, { docType: 'diary', dim: 'week', from: range.from, to: range.to, single: 'docs' });
    const sh = statsAgg.streakAndHeatmap(null, libId, { weeks: 26, to: range.to });
    const totals = statsAgg.documentTotals(null, libId, { docType: 'diary', month: range.to.slice(0, 7) });
    // 本周（周一为界）：仍走 bucketDocuments 的同一份实现，不在编排层重算聚合
    const week = statsAgg.bucketDocuments(null, libId, { docType: 'diary', dim: 'day', from: statsAgg.mondayOf(range.to), to: range.to });
    return {
      ok: true,
      type: 'diary',
      summaries: [
        { key: 'weekWords', label: '本周字数', value: week.totals.words, unit: '字' },
        { key: 'weekDocs', label: '本周篇数', value: week.totals.docs, unit: '篇' },
        // V3.5 #34：连续记录带 best（历史最长段）→ 渲染层给「再写 N 天破纪录」激励文案
        //   （判据在主进程数据里，渲染层不猜）；#31 口径统一：streak 与本月篇数/字数同出本函数。
        { key: 'streakDays', label: '连续记录', value: sh.streak.current, unit: '天', best: sh.streak.longest },
        { key: 'monthDocs', label: '本月篇数', value: totals.monthDocs, unit: '篇' },
        // V3.5 #34：本月字数（documentTotals 既有出参，零新查询）
        { key: 'monthWords', label: '本月字数', value: totals.monthWords, unit: '字' },
        { key: 'totalDocs', label: '累计篇数', value: totals.total, unit: '篇' },
      ],
      charts: {
        dailyWords: { xAxis: daily.xAxis, series: daily.series },
        weeklyDocs: { xAxis: weekly.xAxis, series: weekly.series },
        heatmap: sh.heatmap,
      },
      meta: { type: 'diary', range, statsEpochDay: statsEpochDayOf() },
    };
  }
  function statsEpochDayOf() {
    // 数据访问收敛（v2.9 技术债）：编排层不再内联 SQL —— KV 表名 / key 字面量只存在于 db/db.js。
    // 纯读、无副作用；DB 不可用时 dbLayer.getStatsEpochDay() 内部已 return null（降级口径与原先一致，绝不抛）。
    return dbLayer.getStatsEpochDay();
  }

  // ② 摘抄：来源书分布 + 摘抄摘要 4 指标
  function overviewNote(libId, range) {
    const topBooks = statsAgg.distribute(null, libId, { by: 'book', docType: 'note', limit: 10, dropEmpty: true });
    const typePie = statsAgg.distribute(null, libId, { by: 'type', docType: 'note' });
    const monthly = statsAgg.bucketDocuments(null, libId, { docType: 'note', dim: 'month', from: range.from, to: range.to, single: 'words', name: '摘抄量' });
    const ns = statsAgg.noteSummaries(null, libId, { month: range.to.slice(0, 7) });
    return {
      ok: true,
      type: 'note',
      summaries: [
        { key: 'totalDocs', label: '总条数', value: ns.totalDocs, unit: '条' },
        { key: 'bookCount', label: '覆盖书目', value: ns.bookCount, unit: '本' },
        { key: 'monthAdded', label: '本月新增', value: ns.monthAdded, unit: '条' },
        { key: 'noSourceCount', label: '未标来源', value: ns.noSourceCount, unit: '条' },
      ],
      charts: {
        // 横向条形：xAxis 已按值降序（排序在主进程做，前端不排）—— §3.6 ②
        topBooks: { xAxis: topBooks.pairs.map((p) => p.name), series: [{ name: '摘抄数', type: 'bar', data: topBooks.pairs.map((p) => p.value) }] },
        typePie: { series: typePie.series },
        monthlyVolume: { xAxis: monthly.xAxis, series: monthly.series },
      },
      meta: { type: 'note', range, topBooksLimit: topBooks.meta.limit },
    };
  }

  // ③ 会议：周频次 + 闭环率 + 会议内部分类 + 参与人 Top
  function overviewMeeting(libId, range) {
    const ms = statsAgg.meetingStats(null, libId, { from: range.from, to: range.to });
    return {
      ok: true,
      type: 'meeting',
      summaries: [
        { key: 'monthMeetings', label: '本月会议', value: ms.summaries.monthMeetings, unit: '场' },
        { key: 'closureRate', label: '闭环率', value: ms.summaries.closureRate, unit: '' },
        { key: 'openTodos', label: '未闭环待办', value: ms.summaries.openTodos, unit: '条' },
        { key: 'topPerson', label: '最常出现', value: ms.summaries.topPerson, unit: '' },
      ],
      charts: {
        weeklyFrequency: ms.weeklyFrequency,
        closureTrend: ms.closureTrend,
        typeDist: { series: ms.typeDist.series },
        topPeople: ms.topPeople,
      },
      meta: Object.assign({ type: 'meeting', range }, ms.meta),
    };
  }

  // ④ 待办：完成率环 + 日完成趋势 + 按优先级分布
  //   v3.4 REQ#8（待办全部用数据库）：数据源从 todos 表（md `- [ ]` 的索引）整体切换到
  //   tasks 表（任务工作台 SQLite，0003 迁移）——与任务工作台 / rail 徽标计数同一真源。
  //   ★ 聚合全部在 db/stats.js 的 todoTaskStats()（单一真源红线），这里只编排成 overview 出参。
  function overviewTodo(libId, range) {
    const ts = statsAgg.todoTaskStats(null, libId, { days: 30 });
    return {
      ok: true,
      type: 'todo',
      summaries: [
        { key: 'total', label: '任务总数', value: ts.kpi.total, unit: '条' },
        { key: 'rate', label: '完成率', value: ts.kpi.rate, unit: '' },
        { key: 'openCount', label: '未完成', value: ts.kpi.undone, unit: '条' },
        { key: 'overdue', label: '已过期', value: ts.kpi.overdue, unit: '条' },
        { key: 'doneLast30', label: '近 30 天完成', value: ts.kpi.doneLast30, unit: '条' },
        // V3.5 Bug1：口径拆分 —— 「最近截止剩余」独立成卡，hover 给口径说明（ovSumEl 落 title）。
        //   与任务分析里的「窗口剩余天数」（统计窗口的剩余）是两个指标，不得互相顶替。
        {
          key: 'dueLeft', label: '最近截止剩余',
          value: ts.kpi.dueLeft == null ? null : ts.kpi.dueLeft, unit: '天',
          hint: '最近一条未完成任务的到期日（' + (ts.kpi.dueLeftDay || '无') + '）距今天的天数；没有未到期任务时显示 —',
        },
      ],
      charts: {
        rateRing: {
          series: [{ name: '完成率', type: 'pie', radius: ['60%', '80%'], avoidLabelOverlap: true,
            data: [{ name: '已完成', value: ts.kpi.done }, { name: '未完成', value: ts.kpi.undone }] }],
          center: { value: ts.kpi.rate, label: '完成率' },
        },
        dailyTrend: ts.dailyTrend,
        // v3.4 REQ#8：「按来源文档分布」随 md 口径退役（任务不挂文档）→ 按优先级分布
        byPriority: ts.byPriority,
      },
      meta: Object.assign({ type: 'todo', range }, ts.meta),
    };
  }

  /**
   * 启动链路（《方案》§4.1 / §4.2）：窗口照常创建、UI 立刻可用；DB 与索引全部后台异步。
   * 首次建库（userData 下无 glean.db）→ 全量分批索引（每批 50 篇 + setImmediate）；
   * 已有库 → 轻量对账（mtime+size 双判，未变文件不重解析）。
   */
  function initDbIndex() {
    const dbPath = dbFilePath();
    const existed = fs.existsSync(dbPath);
    const d = dbLayer.openDb({ dbPath, diag });
    if (!d) {
      // 降级红线（§4.3）：只提示，不阻塞任何文件读写；文档/阅读/编辑全部照常
      diag('DB 不可用 → 无索引模式运行（文档读写不受影响）');
      try {
        if (win && !win.isDestroyed()) {
          win.webContents.send('app:notice', '索引库不可用，已降级运行；文档读写不受影响，可稍后在设置里重建索引');
        }
      } catch {}
      return;
    }
    const st = dbLayer.getStatus();
    diag('DB 就绪：schemaVersion=' + st.schemaVersion + ' 首次建库=' + !existed
      + ' 库数=' + settings.libraries.length);
    for (const lib of settings.libraries.slice()) scheduleIndex(lib);
    const lib = activeLib();
    if (lib && fs.existsSync(lib.path)) setupWatch(lib.path);
  }


  // ---------- 目录监听：外部新增/修改自动刷新 ----------
  let watcher = null;
  let watchDir = null;
  let changeTimer = null;

  function notifyChange(_evt, name) {
    // v3.37.0：`.glean-` 前缀（如 .glean-reading/positions.json）是应用自留元数据——
    //   滚动续读 500ms 一笔会让索引对账空转，一律不触发刷新。
    if (typeof name === 'string' && String(name).split(/[\\/]/)[0].startsWith('.glean-')) return;
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      // v2.9 P1：索引跟得上外部改动（《方案》§4.2）—— 与渲染层刷新同一节拍。
      // 靠 mtime + size 双判，未变文件不重解析，故这里直接排一次对账是安全的（单文件 < 150ms）。
      scheduleIndex(activeLib());
      if (win && !win.isDestroyed()) win.webContents.send('excerpts:changed');
    }, 900);
  }

  function setupWatch(dir) {
    if (watchDir === dir) return;
    if (watcher) {
      try {
        watcher.close();
      } catch {}
      watcher = null;
      watchDir = null;
    }
    try {
      watcher = fs.watch(dir, { recursive: true }, notifyChange);
      watchDir = dir;
    } catch {
      try {
        watcher = fs.watch(dir, notifyChange);
        watchDir = dir;
      } catch {}
    }
  }

  // ---------- 窗口 ----------
  function createWindow() {
    diag('createWindow 进入');
    // v2.2 #5：图标存在即挂（开发/便携版窗口图标；打包 exe 图标走 build.win.icon）
    const iconPath = path.join(__dirname, 'build', 'icon.ico');
    // v2.2 #13：顶栏随主题——去掉系统标题栏（Web 内容铺满窗口）。
    // V3.6 R5（2026-10-23 苹果系视觉改版）：**titleBarOverlay 退役**——WCO 三钮 CSS 盖不住、
    //   无法动态隐藏（setWindowButtonVisibility 仅 macOS），阅读态沉浸感被破坏。
    //   改为渲染层自绘 macOS 红绿灯三钮（.win-controls），窗口控制走 win:* IPC；
    //   titlebarOverlayFor 与 app:titlebar-overlay 通道保留但不再消费（退役留痕，防老探针断链）。
    win = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      title: 'Glean · 拾穗',
      backgroundColor: '#f7f5f0',
      show: false, // 先不显示，等 ready-to-show 再显示，避免白屏闪烁
      autoHideMenuBar: true, // v2.2 #4：原生菜单栏整行去掉（功能顶栏都有，无功能损失）
      titleBarStyle: 'hidden',
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    try { if (process.platform === 'win32' && typeof win.removeMenu === 'function') win.removeMenu(); } catch {}
    // v2.2 #10：启动即最大化——保留任务栏与窗口控制按钮（非 setFullScreen 真全屏）；
    // 在 ready-to-show 的 show() 之前调用，窗口呈现出来即为最大化状态。包 try/catch 防影响启动链路。
    try { if (typeof win.maximize === 'function') win.maximize(); } catch {}
    // v2.2 #11：F11 拦在最前（before-input-event），切真全屏（盖任务栏）；到不了渲染层故不会与其他键位冲突
    try {
      win.webContents.on('before-input-event', (e, input) => {
        if (input && input.type === 'keyDown' && input.key === 'F11') {
          e.preventDefault();
          win.setFullScreen(!win.isFullScreen());
        }
      });
    } catch {}
    // 全屏态变化推给渲染层（按 F11 / Esc / 按钮走的是同一条 setFullScreen，事件是唯一可信状态源）
    win.on('enter-full-screen', () => { try { win.webContents.send('app:fullscreen-changed', true); } catch {} });
    win.on('leave-full-screen', () => { try { win.webContents.send('app:fullscreen-changed', false); } catch {} });
    // V3.6 R5：最大化态推给渲染层 —— 自绘红绿灯的绿钮据此切图标（⤢ ↔ ⇲）
    win.on('maximize', () => { try { win.webContents.send('win:state', { maximized: true }); } catch {} });
    win.on('unmaximize', () => { try { win.webContents.send('win:state', { maximized: false }); } catch {} });
    diag('BrowserWindow 已构造');

    // 窗口生命周期埋点：这几条是排查「打不开」的关键依据
    win.once('ready-to-show', () => {
      diag('ready-to-show 触发，执行 show()');
      win.show();
      diag('窗口已显示, visible=' + win.isVisible());
    });
    win.webContents.on('did-finish-load', () => diag('页面加载完成 did-finish-load'));
    win.webContents.on('did-fail-load', (_e, code, desc, url) =>
      diag('页面加载失败 did-fail-load: ' + code + ' ' + desc + ' ' + url));
    win.webContents.on('render-process-gone', (_e, details) =>
      diag('渲染进程异常退出 render-process-gone: ' + JSON.stringify(details)));
    win.webContents.on('preload-error', (_e, p, err) =>
      diag('preload 出错: ' + p + ' → ' + (err && err.message)));
    win.webContents.on('console-message', (_e, level, message, line, source) => {
      if (level >= 2) diag('渲染层 console(level=' + level + '): ' + message + ' @' + source + ':' + line);
    });
    win.on('unresponsive', () => diag('窗口无响应 unresponsive'));
    win.on('closed', () => {
      diag('窗口已关闭');
      win = null;
      // v2.18 M9 二期：主窗关闭 → 球窗一并关闭。
      //   ★ 必须联动：球窗是独立 BrowserWindow，若留下则 BrowserWindow.getAllWindows().length > 0
      //     → 'window-all-closed' 不触发 → app 永不退出。
      try { if (desktopBubbleMod) desktopBubbleMod.closeWindow(); } catch (err) { diag('关闭桌面图标失败: ' + (err && err.message)); }
    });
    // ---------- v2.18 M9 二期（V18-10）：主窗最小化态 → 桌面图标显隐（唯一收口）----------
    // ★ 显示条件 = **仅最小化时**（用户 2026-10-15 拍板）：主窗 minimize → 显示图标；
    //   还原/显示/聚焦 → 关闭图标。全部走 syncVisibility() 单一收口（读 win.isMinimized() 判定）。
    // ★ 用 'minimize'（进入最小化）与 'restore'（从最小化还原）两个事件；show/focus 作兜底
    //   （某些平台还原路径不触发 restore）。
    const syncBubble = () => { try { if (desktopBubbleMod) desktopBubbleMod.syncVisibility(); } catch (err) { diag('桌面图标同步失败: ' + (err && err.message)); } };
    win.on('minimize', () => { diag('主窗已最小化 → 显示桌面图标'); syncBubble(); });
    win.on('restore', () => { diag('主窗已还原 → 隐藏桌面图标'); syncBubble(); });
    win.on('show', syncBubble);
    win.on('focus', syncBubble);

    // v3.77.0：点 X ≠ 退出 —— 拦 close 缩到后台（托盘常驻），真正退出只走托盘菜单
    win.on('close', (e) => {
      if (appQuitting) return; // 托盘「退出拾穗」/ before-quit 放行
      e.preventDefault();
      win.hide();
      diag('主窗已隐藏到后台（点 X 缩到托盘，v3.77.0）');
    });

    win.loadFile('index.html').catch((err) => diag('loadFile 抛错: ' + (err && err.message)));

    app.on('second-instance', (_e, argv) => {
      if (win) {
        // v3.77.0：缩到后台（hidden）时第二实例唤起 → show 还窗
        if (win.isHidden()) win.show();
        if (win.isMinimized()) win.restore();
        win.focus();
        // v2.4 F4 CLI open：第二个实例带 --open-rel → 转发给 GUI 定位打开
        const i = (argv || []).indexOf('--open-rel');
        if (i >= 0 && argv[i + 1]) {
          try { win.webContents.send('app:open-rel', String(argv[i + 1])); } catch {}
        }
        // v3.5.1：第二个实例是被「双击某个 .md」拉起来的 → 把绝对路径交给 GUI（库归属由渲染层裁决）
        const openAbs2 = pickOpenPathArg(argv);
        if (openAbs2) {
          try { win.webContents.send('app:open-path', openAbs2); } catch {}
        }
      }
    });

    if (process.env.EXCERPT_DEBUG) {
      win.webContents.on('did-finish-load', () => {
        setTimeout(() => {
          win.webContents
            .executeJavaScript(
              'JSON.stringify({nodes: document.querySelectorAll("#tree .node").length, reading: document.getElementById("content").innerText.length})'
            )
            .then((s) => diag('[debug] DOM: ' + s))
            .catch((err) => diag('[debug] DOM 读取失败: ' + err.message));
        }, 2000);
      });
    }
  }

  // ---------- v2.4 F4：CLI / MCP 入口 shim（写进 exe 同目录，MCP 客户端与命令行直接引用） ----------
  // ELECTRON_RUN_AS_NODE 必须在进程启动前设置，只能靠 cmd shim 承担；portable 目录可写，失败静默。
  // v2.13 M1.2：抽出 mcpShimPath / ensureMcpShim 供 ai:mcp:server:ensureShim 复用（启动行为不变）。
  // v2.13 M1.5 ★ 根因修复：旧内容 `"%~dp0Glean.exe" --glean-mcp` 在 ELECTRON_RUN_AS_NODE=1 下，
  //   参数被当成 Node 选项 → `bad option: --glean-mcp`，app 从未加载（shim 自 v2.4 起是坏的）。
  //   修法：显式传入 app 入口脚本 `resources\app.asar`（Node 视其后的 --glean-mcp 为脚本参数，落进 process.argv）。
  //   入口脚本走 asar 形态（Electron 在 RUN_AS_NODE 下仍保留 asar 的 fs 支持）；app 路径必须在参数前。
  const SHIM_APP_ENTRY = '"%~dp0resources\\app.asar"';
  const MCP_SHIM_CONTENT = '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n' + SHIM_APP_ENTRY + ' --glean-mcp %*\r\n';
  const CLI_SHIM_CONTENT = '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n' + SHIM_APP_ENTRY + ' --glean-cli %*\r\n';
  function mcpShimPath() {
    return path.join(path.dirname(process.execPath), 'glean-mcp.cmd');
  }
  /**
   * 生成 / 刷新 glean-mcp.cmd shim（ai:mcp:server:ensureShim 的落地）。
   * 返回语义（§6.3 + M1.2 裁定 C）：
   *   - 开发态（execPath 以 electron.exe 结尾）→ 不写任何文件（%~dp0Glean.exe 不存在，写出来是坏 shim）
   *   - 已存在且 !force → {ok:true, exists:true, created:false}（不覆盖）
   *   - 不存在或 force → 写入 → {ok:true, exists:true, created:true}
   *   - 写失败 → {ok:false, code:'io', ...}
   */
  function ensureMcpShim(force) {
    const p = mcpShimPath();
    const exists = fs.existsSync(p);
    if (String(process.execPath).endsWith('electron.exe')) {
      return {
        ok: false, code: 'dev-mode', path: p, exists, created: false,
        error: '开发态无打包 exe，无法生成可用的 shim；打包版启动时会自动生成',
      };
    }
    if (exists && !force) return { ok: true, path: p, exists: true, created: false };
    try {
      fs.writeFileSync(p, MCP_SHIM_CONTENT, 'utf-8');
      return { ok: true, path: p, exists: true, created: true };
    } catch (err) {
      return { ok: false, code: 'io', path: p, exists, created: false, error: '写入失败：' + (err && err.message) };
    }
  }
  function createCliShims() {
    try {
      const exeDir = path.dirname(process.execPath);
      if (process.execPath.endsWith('electron.exe')) return; // 开发态不生成
      const shims = [
        ['glean-mcp.cmd', MCP_SHIM_CONTENT],
        // v2.13 M1.5：glean.cmd 同根因（缺入口脚本 + 缺 RUN_AS_NODE）→ 一并修复，否则 CLI 无 stdout。
        ['glean.cmd', CLI_SHIM_CONTENT],
      ];
      for (const [name, content] of shims) {
        const p = path.join(exeDir, name);
        if (!fs.existsSync(p)) fs.writeFileSync(p, content, 'utf-8');
      }
      diag('CLI shim 已就绪（glean.cmd / glean-mcp.cmd）');
    } catch (err) {
      diag('CLI shim 生成失败（不影响 GUI）: ' + err.message);
    }
  }

  app.whenReady().then(() => {
    diag('app ready');
    createWindow();
    syncApply(); // v3.13.0：随身同步服务按配置自启（关=零监听，不开任何端口）
    diag('createWindow 调用返回, 当前窗口数=' + BrowserWindow.getAllWindows().length);
    createCliShims();
    // v2.4 F4：CLI `glean open` → GUI 首启带 --open-rel，加载完成后定位打开
    const openRelIdx = process.argv.indexOf('--open-rel');
    if (openRelIdx >= 0 && process.argv[openRelIdx + 1] && win) {
      const relArg = String(process.argv[openRelIdx + 1]);
      win.webContents.once('did-finish-load', () => {
        try { win.webContents.send('app:open-rel', relArg); } catch {}
      });
    }
    /* V351_BOOT_PATH_BEGIN */
    // v3.5.1：首启就带着「要打开的文件」（双击 .md / 打开方式 / 拖到 exe 上）→ 加载完成后交给渲染层。
    //   放在 did-finish-load 里：渲染层的 settings / 库列表要到首帧之后才就绪。
    const openAbsBoot = pickOpenPathArg(process.argv);
    if (openAbsBoot && win) {
      win.webContents.once('did-finish-load', () => {
        try { win.webContents.send('app:open-path', openAbsBoot); } catch {}
      });
      diag('v3.5.1 启动携带外部文件：' + openAbsBoot);
    }
    /* V351_BOOT_PATH_END */
    const lib = activeLib();
    if (lib && fs.existsSync(lib.path)) setupWatch(lib.path);

    // ---------- v2.18 M10（V18-11）：登记本实例占用 + 守候唤醒信号 ----------
    // 仅当「多实例已开启 且 非逃生态」时介入；否则保持旧行为（全局锁已保证唯一，无需登记）。
    if (allowMultiInstance && !allowMulti) {
      try {
        m10LoadRegistry();
        m10RegisterOccupied(lib && lib.path ? lib.path : dbFilePath());
        diag('M10 已登记库占用 lib=' + (lib && lib.path ? path.resolve(String(lib.path)) : 'dbFilePath fallback'));
        // 已有实例守候唤醒信号：收到 → 聚焦窗口 + 切到请求的库（切库由渲染层既有切库链路承接）
        m10SetupFocusWatcher((libAbs) => {
          diag('M10 收到聚焦请求 lib=' + libAbs);
          try {
            if (win && !win.isDestroyed()) {
              if (win.isMinimized()) win.restore();
              win.focus();
              win.webContents.send('app:focus-library', libAbs); // 另立载荷（不复用 app:open-rel）
            }
          } catch {}
        });
        diag('M10 唤醒守候已挂载（focus-*.req）');
      } catch (err) {
        diag('M10 登记/守候挂载失败（多开能力降级，不影响单实例运行）: ' + (err && err.message));
      }
    }

    // ---------- v2.9 P1：SQLite 索引库（db/ 模块，后台建库 + 分批索引，不阻塞窗口） ----------
    // 启动即用：窗口此时已创建；建库/索引全部异步，每批 50 篇 setImmediate 让出事件循环。
    // 失败只会降级（toast 提示 + 走原有磁盘扫描路径），绝不阻塞任何文件读写（《方案》§4.3）。
    try {
      initDbIndex();
      diag('db 模块已挂载（4 通道 stats:words-series/source-dist/todo-rate/overview）');
    } catch (err) {
      diag('db 模块挂载失败（统计/图表功能不可用，文档读写不受影响）: ' + (err && err.message));
    }

    // ---------- v2.0.0 图床与文档同步（sync/ 模块，§1.3） ----------
    // 挂载在 whenReady 之后：同步组件加载不阻塞窗口创建；
    // 凭据只进主进程内存（safeStorage 加密落盘，明文绝不回渲染层 §3.4）
    try {
      require('./sync/index').register(ipcMain, {
        userDataDir: () => app.getPath('userData'),
        safeStorage,
        activeLib,
        findLib,
        settingsLibraries: () => settings.libraries,
        safeJoin,
        validateName,
        toRel,
        trash: (abs) => shell.trashItem(abs),
        diag,
      });
      // v2.19 顺手修（历史遗留错误首次被机制暴露）：本串自 v2.7.0（9c36cc7）引入时 sync/index.js
      //   已是 14 条 handle，即**引入即错、从未对过**（非 v2.19 回归、非「同样陈旧」）。现 sync 为
      //   16 条（sync:* 11 / image:* 3 / assets:* 2）→ 本次订正为 16 并枚举命名空间（照 cloud :2782 样式）。
      //   同源性由 _check_v219_diag.js 钉住 —— 三处（模块源码 / main.js 本行 / 启动脚本）漏改任一处都翻红。
      diag('sync 模块已挂载（16 通道：sync:* 11 / image:* 3 / assets:* 2）');
    } catch (err) {
      diag('sync 模块挂载失败（同步/图床功能不可用）: ' + (err && err.message));
    }

    // ---------- v2.14 M3：文档版本快照（history/ 模块，4 通道）----------
    // 与 db/sync 同口径：挂载失败只降级（历史版本不可用），绝不阻塞窗口创建与任何文件读写。
    // 4 条通道（history:list/read/restore/snapshot）全在本模块内 register → main.js handle 计数不变。
    try {
      historyMod = require('./history/index').register(ipcMain, historyCtx());
      diag('history 模块已挂载（4 通道）');
    } catch (err) {
      diag('history 模块挂载失败（历史版本不可用）: ' + (err && err.message));
    }

    // ---------- v3.6 R1 + v3.7 F1 + v3.67.0：links（反向链接 + 全库图谱 + 断链清单，3 通道）----------
    // [[wiki]] 双链补全的「进」向：谁引用了我（竞品对标 Obsidian 反链）；
    // v3.7 追加 links:graph（全库图数据，供关系图面板「全库」视图，复用同一套解析与 mtime 缓存）；
    // v3.67.0（需求池 #21 遗留②）追加 links:unresolved（断链清单 GUI 出口，与 MCP/CLI 同一个 computeUnresolved）。
    // 3 条通道（links:backlinks / links:graph / links:unresolved）全在本模块内 register → main.js handle 计数不变。
    // 挂载失败只降级（反链/全库图谱/断链清单不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./links/index').register(ipcMain, linksCtx());
      diag('links 模块已挂载（3 通道：links:backlinks / links:graph / links:unresolved）');
    } catch (err) {
      diag('links 模块挂载失败（反向链接不可用）: ' + (err && err.message));
    }

    // ---------- v3.7 F2：写作产出趋势（writeTrend/ 模块，1 通道）----------
    // 全库「产出随时间」活跃度视图（竞品分析 G7）：文件侧 mtime 口径，不碰 SQLite 落库层。
    // 1 条通道（writeTrend:daily）全在本模块内 register → main.js handle 计数不变。
    // 挂载失败只降级（趋势面板不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./writeTrend/index').register(ipcMain, linksCtx());
      diag('writeTrend 模块已挂载（1 通道：writeTrend:daily）');
    } catch (err) {
      diag('writeTrend 模块挂载失败（写作趋势不可用）: ' + (err && err.message));
    }

    // ---------- v3.32.0：阅读会话指标（sessions/ 模块，2 通道）----------
    // 渲染层 openFile 埋点上报 → 主进程 JSONL 落盘（<userData>/sessions/<libId>.jsonl）。
    // 2 条通道（session:track / session:stats）全在本模块内 register → main.js handle 计数不变。
    // 挂载失败只降级（阅读统计不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./sessions/index').register(ipcMain, historyCtx());
      diag('sessions 模块已挂载（4 通道：session:track / session:stats / session:challenge / session:challengeGoal）');
    } catch (err) {
      diag('sessions 模块挂载失败（阅读统计不可用）: ' + (err && err.message));
    }

    // ---------- v3.37.0：跨设备续读（reading/ 模块，2 通道）----------
    // 阅读位置落库内 <libPath>/.glean-reading/positions.json（`.glean-` 前缀 = 树枚举排除 + 随库走），
    // 随既有 git 同步自然跨设备——零新同步逻辑。2 条通道（reading:load / reading:save）
    // 全在本模块内 register → main.js handle 计数不变。挂载失败只降级（回落 settings.scroll 旧账）。
    try {
      require('./reading/index').register(ipcMain, historyCtx());
      diag('reading 模块已挂载（2 通道：reading:load / reading:save）');
    } catch (err) {
      diag('reading 模块挂载失败（跨设备续读不可用）: ' + (err && err.message));
    }

    // ---------- v3.39.0：划线库（marks/ 模块，3 通道）----------
    // 全库 `==高亮==` 聚合成一张按文档分组的划线总表（对标 Readwise 高亮库 / Cubox 标注透视）。
    // 只读扫描：复用 search/index.js 的 walkDocs（同 SKIP_DIRS / 同后缀集 / 同深度上限），
    //   不另写目录遍历——两处口径漂移会让「检索到的」和「划线库里的」不是一批。
    // 3 条通道（marks:list / v3.49 的 marks:noteSet / v3.52 的 marks:threadSet）在本模块内
    //   register → main.js 的 ipcMain.handle 计数不变。
    // v3.49.0 划线批注只往 <lib>/.glean-marks/notes.json 写；v3.52.0 线索收藏只往
    //   <lib>/.glean-marks/threads.json 写（都随库走），正文一个字都不改。
    // 挂载失败只降级（划线库不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./marks/index').register(ipcMain, historyCtx());
      diag('marks 模块已挂载（3 通道：marks:list / marks:noteSet / marks:threadSet）');
    } catch (err) {
      diag('marks 模块挂载失败（划线库不可用）: ' + (err && err.message));
    }

    // ---------- v3.6 R3：每日定时全库备份（backup/ 模块，3 通道 + 调度）----------
    // 3 条通道（backup:now/list/openDir）全在本模块内 register → main.js handle 计数不变；
    // .start() 启动每日调度（启动 30s 后首查，每 60min 轮询，每库每天至多 1 份，保留 14 份）。
    // 挂载失败只降级（备份不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./backup/index').register(ipcMain, backupCtx()).start();
      diag('backup 模块已挂载（3 通道：backup:now / backup:list / backup:openDir）');
    } catch (err) {
      diag('backup 模块挂载失败（定时备份不可用）: ' + (err && err.message));
    }

    // ---------- v2.16 M1-a：固定工作台入口区（workbench/ 模块，8 通道）----------
    // 每类型绑定一个固定**绝对路径**（不随库切换）+ 浏览/读写；自带 isInside 越界与大小写守卫（不复用 safeJoin）。
    // v2.19 B6 增第 8 条 workbench:reveal（右击文档「打开所在文件夹」）。
    // 8 条通道全在本模块内 register → main.js handle 计数不变。挂载失败只降级（工作台不可用），不阻塞窗口创建与文件读写。
    try {
      require('./workbench/index').register(ipcMain, workbenchCtx());
      diag('workbench 模块已挂载（8 通道）');
    } catch (err) {
      diag('workbench 模块挂载失败（固定工作台不可用）: ' + (err && err.message));
    }

    // ---------- v3.0 批 4（REQ-2012）：Office 只读导入（office/ 模块，3 通道）----------
    // office:import（弹原生选择器，UI 主动导入，**不设审批**）/ office:convert（无对话框，拖放与 AI 工具复用）/
    // office:openExternal（PDF 交系统默认程序）。3 条通道全在模块内 register → main.js handle 计数不变。
    // 挂载失败只降级（Office 导入不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      officeMod = require('./office/index').register(ipcMain, officeCtx());
      // ★ 批 8d 订正：批 5 给 office/index.js 加了 office:export 与 office:clipboardHtml（3 → 5），
      //   串没跟，三批没人发现 —— 因为 _check_v219_diag.js 的 MODS 表里从来没有 office
      //   （novel 当初同一个漏网户，补表才抓住）。现已纳入 MODS，本串与模块活代码计数由 §A 自动对账。
      // ★ v3.3 REQ #2：加 office:preview（库内文档转 md 只读预览，零副作用）→ 5 → 6。
      diag('office 模块已挂载（6 通道：import / convert / openExternal / export / clipboardHtml / preview）');
    } catch (err) {
      diag('office 模块挂载失败（Office 导入不可用）: ' + (err && err.message));
    }

    // ---------- v3.0 批 9b-1（REQ-2506/2510）：AI 素材产出目录（storyboard/ 模块，3 通道）----------
    // outputs（列 <库>/素材/<分镜名>/ 目录，只读，免审批）/ ensureDir（建目录 + 目录内自写 .gitignore，写）/
    // openOutput（shell.openPath 交系统播放器，写）。3 条通道全在模块内 register → main.js handle 计数保持 33。
    // 挂载失败只降级（素材目录与预览不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./storyboard/index').register(ipcMain, storyboardCtx());
      diag('storyboard 模块已挂载（3 通道：outputs / ensureDir / openOutput）');
    } catch (err) {
      diag('storyboard 模块挂载失败（素材产出目录不可用）: ' + (err && err.message));
    }

    // ---------- v3.0 批 6a/7a（REQ-2202/2203/2208/2209/2301）：创作内核写侧（novel/ 模块，5 通道）----------
    // novel:cardMove（升格/并入，写）/ novel:cards（设定册卡清单，只读）/ novel:outlineBuild（大纲落成，写）
    // / novel:relScan（关系图扫库，只读，批 6b）/ 投稿出包落盘（批 7a，见 novel/index.js 头注释第 5 条）。
    // 文本改写留在渲染层纯函数（splitCards / rewriteCardAs / 出包正文与文件名），主进程只做 IO 与守卫：
    //   路径越界 / 目标已存在不覆盖（R-05 同口径）/ 卡名同作品内唯一（重名报错不静默）/
    //   出包产物名必须是单段（不许 / \ ..）+ target 与 fileName 双守卫。
    // 5 条通道全在模块内 register → main.js handle 计数不变（门禁 _check_v3_submission.js F1~F3）。
    // ★ 出包通道**不受 officeOn 门控**：关掉办公能力的人照样要投稿。
    try {
      require('./novel/index').register(ipcMain, {
        activeLib,
        findLib,
        safeJoin,
        scheduleIndex: (lib) => { try { scheduleIndex(lib); } catch (_) { } },
        diag,
      });
      diag('novel 模块已挂载（5 通道：卡清单 / 升格并入 / 大纲落成 / 关系图扫库 / 投稿出包）');
    } catch (err) {
      diag('novel 模块挂载失败（设定卡升格/并入不可用）: ' + (err && err.message));
    }

    // ---------- v3.1 批次二（REQ #12）：创作工作台卡库（cards/ 模块，8 通道）----------
    // cards:list / get / save / remove / relAdd / relRemove / importScan / layout —— 全在模块内 register
    // → **main.js 的 ipcMain.handle 计数保持 33**。
    // ★★ 三条线（与模块头注释同一份）：
    //   ① md 仍是真源：cards 表是投影 + 增量，remove 只删表行**绝不删磁盘 md**；
    //   ② 导入不静默：importScan 只读扫盘，写表由用户确认后逐条走 save(source='import')；
    //   ③ 关系边 FK 到 cards.id，删卡必须连带删边（否则关系图会画出指向虚空的边）。
    // ★ migration 0002_cards.sql 由 db.js 的编号式自动发现执行，无需在此处登记版本号。
    try {
      const cardsMod = require('./cards/index');
      cardsMod.register(ipcMain, {
        activeLib,
        findLib,
        diag,
        db: dbLayer,
        // 设定册卡的解析器真主在渲染层（parseCardHeader / splitCards）；
        // 主进程侧只有「导入扫描」需要知道一篇 md 里有哪几张卡 → 用模块内同口径的最小替身。
        // ★ 两侧一致性由门禁 K 段用同一批 fixture 对表钉住（不一致就红，不允许各说各话）。
        parseCards: cardsMod.parseCardsForImport,
      });
      diag('cards 模块已挂载（8 通道：list / get / save / remove / relAdd / relRemove / importScan / layout）');
    } catch (err) {
      diag('cards 模块挂载失败（创作工作台设定卡不可用）: ' + (err && err.message));
    }

    // ---------- v3.3 批次二（V3.2 遗留 #15 / B1-1）：任务工作台数据层（tasks/ 模块，5 通道）----------
    // 5 条通道（list / save / remove / toggle / stats）全在模块内 register
    // → **main.js 的 ipcMain.handle 计数保持 33**（_check_v33_b1 F 段与 _check_v31_workbench G9 都钉这条）。
    // ★ 拍板：任务完全独立存 SQLite，不碰 md —— 故 todo:scan / todo:toggle 那两条老通道**原样保留**
    //   （它们的出参还被项目工作台 / 任务清单面板 / 会议工作台 / 报告骨架四处消费），
    //   本模块只新增「任务工作台」这个视图的数据源。
    // 挂载失败只降级（任务工作台不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./tasks/index').register(ipcMain, { activeLib, findLib, diag, db: dbLayer,
        // v3.4 REQ#6：任务定时到期提醒的通知出口 —— 系统 Notification（OS 级弹横幅）+ 应用内
        //   app:notice（渲染层既有接线 → toast）。两者任一失败只静默降级，绝不抛回调用方。
        notify: (title, body) => {
          try {
            if (Notification.isSupported()) {
              new Notification({ title: String(title || 'Glean'), body: String(body || '') }).show();
            }
          } catch (_) {}
          // 载荷两种形态并存：裸字符串 = 既有「userData 迁移回退 / 索引降级」等**错误**通知
          //   （渲染层按 error 样式弹）；{ text, kind } = 本版任务提醒（kind:'info' → 普通 toast）。
          //   提醒不是报错，不该占 6 秒红条；也不为此新开 preload 通道（invoke 计数 144 是门禁红线）。
          try { if (win) win.webContents.send('app:notice', { text: String(body || title || ''), kind: 'info' }); } catch (_) {}
        } });
      diag('tasks 模块已挂载（12 通道：list / save / remove / toggle / defer / stats / batch + milestones 4 条 + brief）');
    } catch (err) {
      diag('tasks 模块挂载失败（任务工作台不可用）: ' + (err && err.message));
    }

    // ---------- V3.5.0 #18~#26：摘录片段 + 文集（excerpt-store/ 模块，10 通道）----------
    // 6 条 exstore:* + 4 条 collections:* 全在模块内 register（exstore: 前缀避开 main.js 既有
    //   excerpts:list / excerpts:search 两条 md 形态通道 —— 撞名会让 register 当场抛 second handler）
    // → **main.js 的 ipcMain.handle 计数保持 33**（_check_v33_b1 F 段红线）。
    // 「摘抄笔记」md 文档形态原样保留；本模块只收「划词摘录」（#19）的片段级摘抄。
    // 挂载失败只降级（摘录面板不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      require('./excerpt-store').register(ipcMain, { activeLib, findLib, diag, db: dbLayer });
      diag('excerpt-store 模块已挂载（10 通道：exstore list/create/update/remove/batch/tagRename + collections list/create/rename/remove）');
    } catch (err) {
      diag('excerpt-store 模块挂载失败（摘录面板不可用）: ' + (err && err.message));
    }

    // ---------- v3.0 批 10（REQ-3001/3002）：场景配置导出 / 导入（scene/ 模块，2 通道）----------
    // scene:export（写盘）与 scene:import（读文件 + 写 settings.userScenes）两条通道全在本模块内 register
    // → **main.js 的 ipcMain.handle 计数保持 33**。两条都是写动作，动作本身在注册表工具
    // glean.scene_export / glean.scene_import 的 handler 里（经审批闸门），本模块只转交。
    // 挂载失败只降级（场景导入导出不可用），绝不阻塞窗口创建与任何文件读写。
    try {
      sceneMod = require('./scene/index').register(ipcMain, sceneCtx());
      diag('scene 模块已挂载（2 通道：export / import）');
    } catch (err) {
      diag('scene 模块挂载失败（场景导入导出不可用）: ' + (err && err.message));
    }

    // ---------- v2.15 M2：自定义 Prompt 模板（prompts/ 模块，3 通道）----------
    // 落盘 <userData>/prompts.json；3 条通道全在本模块内 register → main.js handle 计数不变。
    try {
      require('./prompts/index').register(ipcMain, {
        userDataDir: () => app.getPath('userData'),
        diag,
      });
      diag('prompts 模块已挂载（3 通道）');
    } catch (err) {
      diag('prompts 模块挂载失败（自定义 Prompt 不可用）: ' + (err && err.message));
    }

    // ---------- v2.15 M3：库内 Git 提交/推送（git/ 模块，4 通道；复用 sync/git-engine）----------
    try {
      require('./git/index').register(ipcMain, { activeLib, diag });
      diag('git 模块已挂载（4 通道）');
    } catch (err) {
      diag('git 模块挂载失败（Git 提交/推送不可用）: ' + (err && err.message));
    }

    // ---------- v2.15 M4：多模态 OCR + 文生图（ai-ext/ 模块，2 通道）----------
    // 独立读 <userData>/ai-config.json；结果只回 dataUrl（存库由渲染层调既有 assets 保存通道，本模块不写盘）。
    try {
      require('./ai-ext/index').register(ipcMain, {
        userDataDir: () => app.getPath('userData'),
        safeStorage,
        activeLib,
        findLib,
        safeJoin,
        diag,
      });
      diag('ai-ext 模块已挂载（2 通道）');
    } catch (err) {
      diag('ai-ext 模块挂载失败（OCR/文生图不可用）: ' + (err && err.message));
    }

    // ---------- v2.7.0 编辑器 AI（ai/ 模块，17 需求 R2） ----------
    // 与 sync 同口径：ApiKey 只进主进程并 safeStorage 加密落盘，明文绝不回传渲染层。
    // 请求由主进程代理（渲染层不带 key），SSE 流式经 ai:stream 事件回推。
    try {
      aiMod = require('./ai/index').createAi({
        userDataDir: () => app.getPath('userData'),
        safeStorage,
        getWindow: () => win,
        diag,
        activeLib,
        safeJoin,
        dialog,
        settings,        // v2.13 M1.2：MCP 服务端设置读写（ai:mcp:server:*）
        saveSettings,    // v2.13 M1.2：settings 落盘（同一函数，避免第二套持久化）
        ensureMcpShim,   // v2.13 M1.2：glean-mcp.cmd shim 生成（ai:mcp:server:ensureShim）
        mcpShimPath,     // v2.13 M1.2：shim 路径（纯函数，供 ai:mcp:server:get 只读上报）
        // v2.18 M6：cloud.sync_catalog 的 handler 转发（惰性读 cloudMod；cloud 未挂载时该工具照样拒）
        cloudSync: (o) => (cloudMod ? cloudMod.sync(o) : { ok: false, error: 'cloud 模块未挂载' }),
        // v2.18 M7（V18-06 阶段二）：**启用**（提权）的写入转发 —— 惰性读 cloudMod。
        //   ★ 这是提权唯一的写入口，且只能由注册表工具 handler 调用（= 闸门放行之后）。
        cloudGrant: (o) => (cloudMod
          ? cloudMod.setTrust(o && o.kind, o && o.id, true, { version: o && o.version })
          : { ok: false, error: 'cloud 模块未挂载' }),
        // 注：**停用 / 忘掉全部**（降权、免审）不经 ai 模块 —— cloud 模块的
        //   `cloud:disable` / `cloud:forget` 通道在模块内部直接调 disableLocal / clearTrust。
      });
      aiMod.register(ipcMain);
      // v2.19 顺手修（既有遗漏）：A 批B 已把 ai 通道从 16 增到 26（trace:2 + session:8 + clear:1 … 共 10 条），
      //   本行 diag 摘要串当时漏改 → 与 ai/index.js 自身 log（已 26）及 _check_asar270.js 的「逐通道 26」断言不一致。
      //   （_launch_check2180.sh 读的正是本行，会把陈旧值 16 固化进验收，故随 2.19 出包一并订正。）
      diag('ai 模块已挂载（26 通道）');

      // ---------- v2.10 块 A：库内 glean-ai/ Agent/Skill 库（ai/agents.js，只读白名单 + safeJoin） ----------
      require('./ai/agents').createAgents({
        activeLib,
        safeJoin,
        shell,
        diag,
      }).register(ipcMain);
      diag('ai-agents 模块已挂载（5 通道）');
    } catch (err) {
      diag('ai 模块挂载失败（AI 功能不可用）: ' + (err && err.message));
    }

    // ---------- v2.18 M6（V18-05）：专家 / 技能 / 连接器云端目录（阶段一：只读目录）----------
    // 与 db/sync/history/workbench 同口径：**4 条通道全在 cloud/index.js 内 register →
    // main.js 的 ipcMain.handle 计数保持 33**；挂载失败只降级（云端目录不可用），
    // 不阻塞窗口创建与任何文件读写。
    // ★ 拉取走主进程 → **不动 CSP**（渲染层没有任何新域名需要放行）。
    // ★ settings.cloudTrust 与 settings.mcpGrants 是两个独立命名空间（R3）：
    //   阶段一无启用动作 → cloudTrust **只读不写**。
    try {
      cloudMod = require('./cloud/index').createCloud({
        userDataDir: () => app.getPath('userData'),
        activeLib,
        diag,
        settings,
        saveSettings,
        appVersion: app.getVersion(),
        // handlerRef 解析域：ai 模块的生产注册表（惰性取值 → 与挂载顺序无关）
        knownToolIds: () => (aiMod && typeof aiMod.knownToolIds === 'function') ? aiMod.knownToolIds() : [],
        // 联网同步**必须**经审批闸门：转交 ai 模块的经闸门执行器（未就绪则 fail-closed）
        syncViaGate: (id, args) => (aiMod && typeof aiMod.runToolViaGate === 'function')
          ? aiMod.runToolViaGate(id, args)
          : Promise.resolve({ ok: false, denied: true, ms: 0, error: '审批链路未就绪' }),
      });
      cloudMod.register(ipcMain, { diag });
      diag('cloud 模块已挂载（8 通道：catalog / sync / entry / reset / trust / enable / disable / forget）');
    } catch (err) {
      diag('cloud 模块挂载失败（云端目录不可用）: ' + (err && err.message));
    }

    // ---------- v2.18 M9 二期（V18-10）：桌面客户端图标（desktop-bubble/ 模块，4 通道）----------
    // 与 db/sync/ai/cloud 同口径：**3 条通道全在 desktop-bubble/index.js 内 register →
    //   main.js 的 ipcMain.handle 计数不变**；挂载失败只降级（桌面图标不可用），绝不阻塞窗口创建与文件读写。
    // ★ 显示条件 = **仅主窗最小化时**（用户 2026-10-15 拍板）：主窗 minimize → 显示；restore/show/focus → 隐藏。
    try {
      desktopBubbleMod = require('./desktop-bubble/index').createDesktopBubble({
        diag,
        settings,
        saveSettings,
        mainWindow: () => win,
        preloadPath: () => path.join(__dirname, 'desktop-bubble-preload.js'),
      });
      desktopBubbleMod.register(ipcMain);
      diag('desktop-bubble 模块已挂载（5 通道：get / activate / setAlwaysOnTop / move / minimizeMain）');
      // 启动时同步一次（正常启动主窗未最小化 → 空操作；异常恢复场景可纠偏）
      desktopBubbleMod.syncVisibility();
    } catch (err) {
      diag('desktop-bubble 模块挂载失败（桌面图标不可用）: ' + (err && err.message));
    }

    // ---------- v3.78.0：RAG 私有知识库问答挂载（rag/ 模块，2 通道自注册） ----------
    try {
      ragMod = require('./rag/index').createRag({ diag, mainWindow: () => win });
      ragMod.register(ipcMain);
      diag('rag 模块已挂载（2 通道：rag:chat / rag:abort）');
    } catch (err) {
      diag('rag 模块挂载失败（RAG 问答不可用）: ' + (err && err.message));
    }

    // ---------- v3.77.0：托盘常驻（点 X 缩到后台的承接面） ----------
    //   左键点击 / 菜单「显示拾穗」→ show+focus 还窗；「退出拾穗」→ appQuitting 置位后 quit
    //   （放行 close 拦截）。托盘在 win 创建成功后挂载，失败不阻断启动（缩后台语义降级为最小化即可）。
    try {
      const trayIcon = path.join(__dirname, 'build', 'png', 'icon-32.png');
      tray = new Tray(trayIcon);
      tray.setToolTip('拾穗 Glean');
      const showMain = () => {
        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      };
      const trayMenu = Menu.buildFromTemplate([
        { label: '显示拾穗', click: showMain },
        { type: 'separator' },
        { label: '退出拾穗', click: () => { appQuitting = true; app.quit(); } },
      ]);
      tray.setContextMenu(trayMenu);
      tray.on('click', showMain);
      diag('托盘已挂载（点 X 缩到后台，v3.77.0）');
    } catch (err) {
      diag('托盘挂载失败（点 X 仍直接关闭）: ' + (err && err.message));
    }

    // v2.2：userData 迁移回退等通知推给渲染层 toast（渲染层监听 window.api.onAppNotice）
    if (win && userDataNotice) {
      try { win.webContents.send('app:notice', userDataNotice); } catch {}
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    // v3.77.0：close 已被托盘拦截（点 X = hide），本事件在托盘常驻下正常不触发；
    //   兜底保留原语义（真全关了 → 非 darwin 退出）。
    if (process.platform !== 'darwin') app.quit();
  });

  // ---------- v2.18 M10（V18-11）：退出即注销库占用 ----------
  // ★ 必须是 will-quit（before-quit 之后仍可能有异步收尾，且 quit 可被取消）；close 为兜底：
  //   无论正常退出 / 崩溃前一刻，尽量把登记摘掉，避免下周启动误判「库被占用」。
  app.on('before-quit', () => { appQuitting = true; }); // v3.77.0：任何 quit 路径都放行 close 拦截
  app.on('will-quit', () => {
    try { m10UnregisterOccupied(); } catch (err) { diag('M10 注销库占用失败: ' + (err && err.message)); }
    try { if (m10Watch) { m10Watch.close(); m10Watch = null; } } catch {}
    try { if (tray) { tray.destroy(); tray = null; } } catch {} // v3.77.0：退出时摘托盘
  });
}
