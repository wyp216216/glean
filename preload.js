const { contextBridge, ipcRenderer, webUtils } = require('electron');

// v3.15.0：应用元信息（版本号 / 构建线），供设置 →「关于」页展示。
//   走 contextBridge 常量而非 IPC 通道——不占 ipcMain.handle 计数，双线（Electron/Tauri）同形。
//   ★ 不取 require('electron').app：app 是主进程模块，preload 里是 undefined，
//     调 app.getVersion() 会抛错并让整个 contextBridge 暴露失败（window.api 全挂）。
//   改读包内 package.json（dev 与 asar 同一路径语义，Electron 透明读 asar）；
//   读不到就退成 '—'，绝不让元信息影响 api 暴露。
const GLEAN_META = (function () {
  let version = '—';
  try {
    const fs = require('fs');
    const path = require('path');
    version = String(JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version || '—');
  } catch (_) { /* 读不到不影响主功能 */ }
  return { version: version, line: 'electron' };
})();
contextBridge.exposeInMainWorld('GLEAN_META', GLEAN_META);

contextBridge.exposeInMainWorld('api', {
  // 设置
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  // v3.13.0 随身同步（局域网直连）：配置读写（enabled/port/token；token 只在主进程生成，渲染层不造）
  syncConfigGet: () => ipcRenderer.invoke('sync:config-get'),
  syncConfigSet: (patch) => ipcRenderer.invoke('sync:config-set', patch),

  // 库
  listLibraries: () => ipcRenderer.invoke('library:list'),
  // v3.0 T-02：addLibrary 可选参透传 { create: { parentPath?, name, scene? } }；
  //   零参调用（不传 opts）与升级前完全一致（仍走主进程弹目录选择器路径）。
  addLibrary: (opts) => ipcRenderer.invoke('library:add', opts),
  removeLibrary: (id) => ipcRenderer.invoke('library:remove', id),
  setActiveLibrary: (id) => ipcRenderer.invoke('library:setActive', id),
  renameLibrary: (id, name) => ipcRenderer.invoke('library:rename', id, name),

  // 目录树与列表
  listTree: () => ipcRenderer.invoke('tree:list'),
  listExcerpts: () => ipcRenderer.invoke('excerpts:list'),
  // v3.2 REQ #16（REQ-D01⑥）：入参从裸关键词升级为 { kw, regex }（查询面板口径）；
  //   ★ 方法名与通道名**均未变**（不新增 API_METHODS 条目），旧字符串入参由主进程侧兼容判定，
  //     故 _check_v28.js / _check_v29.js / _probe_v29_view.js 三处闭集清单条目数不受影响。
  searchFulltext: (q) => ipcRenderer.invoke('excerpts:search', q),
  // v3.6 R1：反向链接 —— { libraryId, rel } → { items: [{ from, fromName, snippet, line }] }，
  //   大纲浮层 #toc-panel 底部反链区段消费；主进程侧复用搜索的 mtime 缓存。
  backlinks: (args) => ipcRenderer.invoke('links:backlinks', args),
  // v3.7 F1：全库图谱 —— { libraryId } → { nodes, edges, truncated }，
  //   关系图面板「全库」视图消费；与 backlinks 同一套解析规则与 mtime 缓存。
  linksGraph: (args) => ipcRenderer.invoke('links:graph', args),
  // v3.67.0（需求池 #21 遗留②）：全库断链清单 —— { libraryId } → { count, items, truncated }，
  //   命令面板「断链清单」弹层消费；与 MCP/CLI 同源（links/index.js computeUnresolved），只读零写盘。
  unresolvedLinks: (args) => ipcRenderer.invoke('links:unresolved', args),
  // v3.7 F2：写作产出趋势 —— { libraryId, days } → { ok, code, data: { days, totals, streak } }，
  //   命令面板「写作产出趋势」弹窗消费；文件侧 mtime 口径（G7）。
  writeTrendDaily: (args) => ipcRenderer.invoke('writeTrend:daily', args),
  // v3.32.0：阅读会话指标 —— track 埋点上报 / stats 聚合（命令面板「阅读会话指标」弹窗消费）；
  //   <userData>/sessions/<libId>.jsonl 口径，纯本地零联网。
  sessionTrack: (args) => ipcRenderer.invoke('session:track', args),
  sessionStats: (args) => ipcRenderer.invoke('session:stats', args),
  sessionChallenge: (args) => ipcRenderer.invoke('session:challenge', args),
  sessionChallengeGoal: (args) => ipcRenderer.invoke('session:challengeGoal', args),
  // v3.37.0：跨设备续读 —— 阅读位置落库内 .glean-reading/positions.json（随库 git 同步自然跨设备）；
  //   纯本地零联网，挂载失败渲染层回落 settings.scroll 旧账。
  readingLoad: (args) => ipcRenderer.invoke('reading:load', args),
  readingSave: (args) => ipcRenderer.invoke('reading:save', args),
  // v3.39.0：划线库 —— 全库 ==高亮== 聚合成一张按文档分组的划线总表（只读扫描，纯本地零联网）；
  //   导出为文档走既有 file:write（渲染层拼 md），本模块只读，不新增任何写通道。
  marksList: (args) => ipcRenderer.invoke('marks:list', args),
  // v3.49.0：划线批注 —— 每条划线写一块「我为什么划它」，落 <lib>/.glean-marks/notes.json（随库走）；
  //   空 note = 删除；只写这一个文件，正文一个字都不改。
  marksNoteSet: (args) => ipcRenderer.invoke('marks:noteSet', args),
  // v3.52.0：线索沉淀 —— 把「按线索」视图里的一条线索收藏/改名/取消，落 <lib>/.glean-marks/threads.json
  //   （随库走，与 ledger/notes 同目录）；存身份不存快照，展开时按当前库里还存在的重算。
  marksThreadSet: (args) => ipcRenderer.invoke('marks:threadSet', args),
  // v3.54.0：回看账 —— 漫游把「这次真显示给你看的」批量上报，落 <lib>/.glean-marks/review.json
  //   （随库走，与 ledger/notes/threads 同目录）；只记日期与次数，正文一个字都不改。
  marksReviewSet: (args) => ipcRenderer.invoke('marks:reviewSet', args),
  // v3.6 R3：定时全库备份 —— now 手动备份 / list 各库最近备份时间 / openDir 打开备份文件夹
  backupNow: (args) => ipcRenderer.invoke('backup:now', args),
  backupList: () => ipcRenderer.invoke('backup:list'),
  backupOpenDir: (args) => ipcRenderer.invoke('backup:openDir', args),

  // 模板（v2.12：三层来源由主进程合并并在返回项带 source；createFromTemplate 新增第 5 参 vars
  // —— 模板自定义变量对象；旧 4 参调用不带 vars 时行为与之前完全一致）
  // v3.0 批 6c（REQ-2216）：可选参 kind（'submission' → 投稿目标三层）；不传时与升级前逐字节一致。
  listTemplates: (kind) => ipcRenderer.invoke('templates:list', kind),
  createFromTemplate: (parentRel, name, templateId, ensureDir, vars) =>
    ipcRenderer.invoke('file:createFromTemplate', parentRel, name, templateId, ensureDir, vars),
  // v3.0 批 6c（REQ-2216）：投稿目标的编辑三通道（写 userData/submissions；同名不覆盖的兜底在主进程）
  submissionSave: (args) => ipcRenderer.invoke('templates:submission:save', args),
  submissionDelete: (args) => ipcRenderer.invoke('templates:submission:delete', args),
  submissionOpenDir: () => ipcRenderer.invoke('templates:submission:openDir'),
  // v3.5 #4：自定义模板创建 —— 存 / 删 / 打开模板目录（写 userData/templates；同名不覆盖的兜底在主进程）
  templateSave: (args) => ipcRenderer.invoke('templates:user:save', args),
  templateDelete: (args) => ipcRenderer.invoke('templates:user:delete', args),
  templateOpenDir: () => ipcRenderer.invoke('templates:user:openDir'),

  // 文件操作
  readFile: (rel) => ipcRenderer.invoke('file:read', rel),
  // v2.2 #8 编辑预览：{content, rel} → {ok, html}（主进程 marked 渲染，渲染层零 nodeIntegration）
  //   v2.14 M1 修：转发第 2 参 rel → 预览态相对图按文档目录解析
  previewFile: (content, rel) => ipcRenderer.invoke('file:preview', { content, rel }),
  // v2.2 #7 阅读背景：无参 = 弹选图对话框；传路径 = 读回该背景 dataURL（启动恢复，不弹框）
  pickBackground: (existingPath) => ipcRenderer.invoke('app:pick-background', existingPath),
  // v2.2 #13 顶栏随主题：切主题时下发 {color,symbolColor}（Win10 老版本不支持时主进程静默降级）
  //   V3.6 R5：titleBarOverlay 已退役，本通道保留但渲染层不再消费（老探针兼容）。
  setTitleBarOverlay: (opts) => ipcRenderer.invoke('app:titlebar-overlay', opts),
  // V3.6 R5：自绘红绿灯三钮的窗口控制（titleBarOverlay 退役后控制权回归渲染层）
  winMinimize: () => ipcRenderer.invoke('win:minimize'),
  winMaximizeRestore: () => ipcRenderer.invoke('win:maximize-restore'),
  winClose: () => ipcRenderer.invoke('win:close'),
  // v3.97.1（需求池 #14）：主窗口置顶开关（窗口级，不持久化；返回主进程实测态）
  winSetAlwaysOnTop: (on) => ipcRenderer.invoke('win:set-always-on-top', !!on),
  // 最大化态推送（绿钮图标切换）；返回退订函数
  onWinState: (cb) => {
    const l = (_e, s) => { try { cb(s); } catch (_) {} };
    ipcRenderer.on('win:state', l);
    return () => ipcRenderer.removeListener('win:state', l);
  },
  // v2.18 M9 二期：桌面球（客户端图标）主题联动 —— 把**解析后**的主题 id 下发给主进程转发给球窗
  //   （球窗是独立渲染进程，不继承主窗 body.dataset.theme）。fire-and-forget，无返回值。
  bubbleTheme: (theme) => ipcRenderer.send('desktopBubble:theme', String(theme || '')),
  // ★ 探针/自检专用：请主进程最小化主窗（桌面图标出现的前提态 = 主窗最小化）。
  //   业务流中系统标题栏的最小化按钮直接生效，不经此桥；此桥只在真机探针里造前提态。
  dbMinimizeMain: () => ipcRenderer.invoke('desktopBubble:minimizeMain'),
  // v2.2 #11 沉浸全屏：按钮 / Esc 调 toggle；全屏态变化由主进程事件回推
  toggleFullscreen: () => ipcRenderer.invoke('app:toggle-fullscreen'),
  onFullscreenChanged: (cb) => ipcRenderer.on('app:fullscreen-changed', (_e, v) => cb(!!v)),
  // v3.2 REQ #16（REQ-D01③）：第三参 opts 可选 { expectMtime }（全库替换的写前校验）；
  //   ★ 不传时行为与旧版完全一致（既有 6 处调用零改动），通道名与方法名均不变。
  writeFile: (rel, content, opts) => ipcRenderer.invoke('file:write', rel, content, opts),
  createEntry: (parentRel, name, kind) => ipcRenderer.invoke('file:create', parentRel, name, kind),
  renameEntry: (rel, newName, opts) => ipcRenderer.invoke('file:rename', rel, newName, opts),
  deleteEntry: (rel) => ipcRenderer.invoke('file:delete', rel),
  // v3.68.0（需求池 #21 遗留①）：opts 可选 { probe } / { updateLinks } —— 移动体检与确认后改链；
  //   不给 opts 时行为与移动本身完全一致（零通道新增，invoke 计数不变）。
  moveEntry: (srcRel, destDirRel, opts) => ipcRenderer.invoke('file:move', srcRel, destDirRel, opts),

  // 导出（html 支持传当前正文字体栈文本内联，02 §5 D5；pdf 固定系统字体栈）
  exportHtml: (rel, fontFamily) => ipcRenderer.invoke('export:html', rel, fontFamily),
  exportPdf: (rel) => ipcRenderer.invoke('export:pdf', rel),
  exportMindmap: (payload) => ipcRenderer.invoke('export:mindmap', payload), // v2.5 R5 脑图导出

  // ---------- v3.0 批 4（REQ-2012/2013）：Office 只读导入 + 不可编辑文件外部打开 ----------
  // officeImport：UI 主动导入（弹原生多选，**不设审批** —— 用户显式动作）
  // officeConvert：无对话框版本，供全局拖放（已拿到绝对路径）与 AI 工具复用同一实现
  // officeOpenExternal：PDF 等二进制只读文件交系统默认程序（库内不解析、不进编辑器）
  officeImport: (args) => ipcRenderer.invoke('office:import', args),
  officeConvert: (args) => ipcRenderer.invoke('office:convert', args),
  officeOpenExternal: (args) => ipcRenderer.invoke('office:openExternal', args),
  // v3.0 批 5（REQ-2102~2106）：导出 docx/xlsx + 剪藏读剪贴板 HTML
  officeExport: (args) => ipcRenderer.invoke('office:export', args),
  officeClipboardHtml: () => ipcRenderer.invoke('office:clipboardHtml'),
  // v3.3 REQ #2：库内 office 文档 → md 的只读转换预览（零副作用：不写库、不建索引、不动 mtime）
  officePreview: (args) => ipcRenderer.invoke('office:preview', args),
  // v3.0 批 6a（REQ-2202/2203）：创作内核写侧两桥
  novelCards: (args) => ipcRenderer.invoke('novel:cards', args),
  novelCardMove: (args) => ipcRenderer.invoke('novel:cardMove', args),
  // v3.0 批 6a（REQ-2209）：大纲落成（写侧，已在通道层做 R-05 兜底：存在即跳过）
  novelOutlineBuild: (args) => ipcRenderer.invoke('novel:outlineBuild', args),
  // v3.0 批 6b（REQ-2206）：关系图扫库（只读 `设定/` 子树；图构建是渲染层纯函数）
  novelRelScan: (args) => ipcRenderer.invoke('novel:relScan', args),
  // v3.0 批 7a（REQ-2301）：投稿出包落盘（渲染层算好正文副本 + 文件名 + 投稿信，主进程只写文件）
  //   ★ 产物落在 <库>/投稿/<target>/，该目录在 main.js 的 SKIP_DIRS 里（不进文档列表）。
  //   「打开产物目录」不新开通道：渲染层用既有 workbenchReveal 定位产物文件。
  novelSubmissionPacket: (args) => ipcRenderer.invoke('novel:submissionPacket', args),
  // ---------- v3.1 批次二（REQ #12）：创作工作台卡库（cards/index.js，8 通道）----------
  // 设定卡从「Markdown 里解析」升级为「SQLite 结构化存储」；md 仍是真源，表是投影 + 增量。
  //   ★ 逐条显式暴露、无通用转发 —— 加通道必须同时补门禁的 API_METHODS 闭集（见下方既有约定）。
  //   ★ 三条线：① remove 只删表行不删 md；② importScan 只读、写表由用户确认；③ 删卡连带删关系边。
  cardsList: (args) => ipcRenderer.invoke('cards:list', args),
  cardsGet: (args) => ipcRenderer.invoke('cards:get', args),
  cardsSave: (args) => ipcRenderer.invoke('cards:save', args),
  cardsRemove: (args) => ipcRenderer.invoke('cards:remove', args),
  cardsRelAdd: (args) => ipcRenderer.invoke('cards:relAdd', args),
  cardsRelRemove: (args) => ipcRenderer.invoke('cards:relRemove', args),
  cardsImportScan: (args) => ipcRenderer.invoke('cards:importScan', args),
  cardsLayout: (args) => ipcRenderer.invoke('cards:layout', args),
  // ---------- v3.3 批次二（V3.2 遗留 #15 / B1-1）：任务工作台数据层（tasks/index.js，5 通道）----------
  // 拍板：任务完全独立存 SQLite，不碰 md（md 里的 `- [ ]` 不再承载待办，老 checkbox 不迁移不展示）。
  //   ★ 逐条显式暴露、无通用转发 —— 加通道必须同时补 _check_v28.js / _check_v29.js 两处 API_METHODS
  //     闭集与 _probe_v29_view.js 的同一份清单（三处逐字同步）。
  //   ★ todo:scan / todo:toggle 两条老通道保留不动（它们的出参仍被四处视图消费）。
  tasksList: (args) => ipcRenderer.invoke('tasks:list', args),
  tasksSave: (args) => ipcRenderer.invoke('tasks:save', args),
  tasksRemove: (args) => ipcRenderer.invoke('tasks:remove', args),
  tasksToggle: (args) => ipcRenderer.invoke('tasks:toggle', args),
  // V3.5 #7：延期 ±N 天（主进程算日期，渲染层不重复实现日历）
  tasksDefer: (args) => ipcRenderer.invoke('tasks:defer', args),
  tasksStats: (args) => ipcRenderer.invoke('tasks:stats', args),
  // V3.5 #13：批量操作（done / deferDays / remove 三选一，一个事务）
  tasksBatch: (args) => ipcRenderer.invoke('tasks:batch', args),
  // V3.5 #15：每日简报（逾期 / 今日到期 / 本周新增 + 各前 5 条明细）
  tasksBrief: (args) => ipcRenderer.invoke('tasks:brief', args),
  // V3.5 #12：里程碑（月度目标拆解；进度由主进程 SQL 聚合）
  milestonesList: (args) => ipcRenderer.invoke('milestones:list', args),
  milestonesCreate: (args) => ipcRenderer.invoke('milestones:create', args),
  milestonesUpdate: (args) => ipcRenderer.invoke('milestones:update', args),
  milestonesRemove: (args) => ipcRenderer.invoke('milestones:remove', args),
  // ---------- V3.5.0 #18~#26：摘录片段 + 文集（excerpt-store/index.js，10 通道）----------
  //   ★ 逐条显式暴露、无通用转发 —— 加通道必须同时补 _check_v28.js / _check_v29.js 两处 API_METHODS 闭集。
  excerptsList: (args) => ipcRenderer.invoke('exstore:list', args),
  excerptsCreate: (args) => ipcRenderer.invoke('exstore:create', args),
  excerptsUpdate: (args) => ipcRenderer.invoke('exstore:update', args),
  excerptsRemove: (args) => ipcRenderer.invoke('exstore:remove', args),
  excerptsBatch: (args) => ipcRenderer.invoke('exstore:batch', args),
  excerptsTagRename: (args) => ipcRenderer.invoke('exstore:tagRename', args),
  collectionsList: (args) => ipcRenderer.invoke('collections:list', args),
  collectionsCreate: (args) => ipcRenderer.invoke('collections:create', args),
  collectionsRename: (args) => ipcRenderer.invoke('collections:rename', args),
  collectionsRemove: (args) => ipcRenderer.invoke('collections:remove', args),
  // ---------- v3.0 批 9b-1（REQ-2506/2510）：AI 素材产出目录（storyboard/index.js，3 通道）----------
  // storyboardOutputs：列 <库>/素材/<分镜名>/ 的产出文件（只读，免审批；目录不存在返回空数组不是错误）
  // storyboardEnsureDir：建素材目录 + 目录内自写 .gitignore（写，走审批）
  // storyboardOpenOutput：交系统默认播放器打开某个产出（写，走审批；路径经 safeJoin 收口）
  //   ★ 逐条显式暴露、无通用转发 —— 加通道必须同时补 _check_v28.js / _check_v29.js 两处 API_METHODS 闭集。
  storyboardOutputs: (args) => ipcRenderer.invoke('storyboard:outputs', args),
  storyboardEnsureDir: (args) => ipcRenderer.invoke('storyboard:ensureDir', args),
  storyboardOpenOutput: (args) => ipcRenderer.invoke('storyboard:openOutput', args),
  // ---------- v3.0 批 10（REQ-3001/3002）：场景配置导出 / 导入（scene/index.js，2 通道）----------
  // sceneExport：渲染层把场景表（唯一真源在 renderer.js）下发，主进程只做校验 + 落盘；
  //   **写动作 → 主进程侧经审批闸门**（注册表工具 glean.scene_export），拒绝时不弹保存框。
  // sceneImport：{ source: 'file' | 'cloud', sourceId?, url? }；cloud 走 cloudTrust fail-closed，
  //   云端目录未上线时返回 code='CLOUD_SCENE_UNAVAILABLE'（绝不返回假数据）。
  //   ★ 逐条显式暴露、无通用转发 —— 加通道必须同时补 _check_v28.js / _check_v29.js 两处 API_METHODS 闭集
  //     与 _probe_v29_view.js 的同一份清单。
  sceneExport: (args) => ipcRenderer.invoke('scene:export', args),
  sceneImport: (args) => ipcRenderer.invoke('scene:import', args),
  // ★ Electron ≥32 已移除 File.path（本工程 33）：拖放的绝对路径只能走 webUtils.getPathForFile。
  //   同步返回 string；拿不到（非 File / 沙箱拒绝）返回 ''，调用方按空处理，绝不抛到渲染层。
  getPathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },

  // ---------- v2.8 #4（规范五：待办聚合视图）----------
  // todo:scan 全库扫 checkbox 行（主进程做 IO + mtime 缓存）；todo:toggle 只改 checkbox 状态位
  todoScan: (args) => ipcRenderer.invoke('todo:scan', args),
  todoToggle: (args) => ipcRenderer.invoke('todo:toggle', args),

  // ---------- v2.9 P1（SQLite 索引 + 统计聚合，契约冻结于 docs/v2.9/v2.9 SQLite 落地方案.md §3.6）----------
  // 渲染层不做任何聚合：主进程用 SQL 算完、直接返回 ECharts 能吃到的结构（xAxis + series）。
  // 统一失败口径：{ ok:false, error:'INDEX_UNAVAILABLE' | 'BAD_RANGE' } → 前端画空图 + 提示。
  statsWordsSeries: (args) => ipcRenderer.invoke('stats:words-series', args),   // { libraryId, dim, from, to, docType }
  statsSourceDist: (args) => ipcRenderer.invoke('stats:source-dist', args),     // { libraryId, by, limit }
  statsTodoRate: (args) => ipcRenderer.invoke('stats:todo-rate', args),         // { libraryId, from, to }
  statsOverview: (args) => ipcRenderer.invoke('stats:overview', args),          // { libraryId, type, range }
  // 首次建库/增量索引的进度事件（建窗后台跑，UI 可显示「正在建立文档索引 n/N」）
  onIndexProgress: (cb) => ipcRenderer.on('stats:index-progress', (_e, d) => cb(d)),

  // 外部变更通知
  onExcerptsChanged: (cb) => ipcRenderer.on('excerpts:changed', () => cb()),
  // v2.2 主进程通知（userData 迁移回退等）→ 渲染层 toast
  onAppNotice: (cb) => ipcRenderer.on('app:notice', (_e, msg) => cb(msg)),

  // 渲染层异常回传（写入 diag.log，见 renderer.js 全局错误捕获）
  appendDiag: (kind, detail) => ipcRenderer.invoke('diag:append', kind, detail),

  // ---------- v2.0.0 图床与文档同步（契约冻结于 docs/v2/03 §4.2） ----------
  getSyncConfig: () => ipcRenderer.invoke('sync:config:get'),
  setSyncConfig: (patch) => ipcRenderer.invoke('sync:config:set', patch),
  // v2.1 §10.4：setSyncToken 平台签名 (platform, pat, username?)；v1 兼容 (pat) 单参
  setSyncToken: (a, b, c) => {
    if (typeof a === 'string' && b === undefined) return ipcRenderer.invoke('sync:token:set', a);
    return ipcRenderer.invoke('sync:token:set', { platform: a, pat: b, username: c });
  },
  clearSyncToken: (platform) => ipcRenderer.invoke('sync:token:clear', platform ? { platform } : null),
  setSyncPassword: (username, password) => ipcRenderer.invoke('sync:password:set', { username, password }),
  clearSyncPassword: () => ipcRenderer.invoke('sync:password:clear'),
  testSyncConnection: (target) => ipcRenderer.invoke('sync:test', target),
  syncNow: (args) => ipcRenderer.invoke('sync:now', args),
  getSyncStatus: (args) => ipcRenderer.invoke('sync:status', args),
  getSyncHistory: (args) => ipcRenderer.invoke('sync:history', args),
  resolveConflict: (args) => ipcRenderer.invoke('sync:conflict:resolve', args),
  uploadImage: (args) => ipcRenderer.invoke('image:upload', args),
  uploadImageFromDataUrl: (args) => ipcRenderer.invoke('image:uploadData', args),
  listImageRepo: (args) => ipcRenderer.invoke('image:list', args),

  // ---------- v2.14 M1：库内本地图（assets/；挂 sync/index.js，非 main.js → handle 计数不变） ----------
  // assets:save 主进程生成文件名 + sha256 去重 + safeJoin 限 assets/；assets:import 读库内图字节 → dataURL
  assetsSave: (args) => ipcRenderer.invoke('assets:save', args),
  assetsImport: (args) => ipcRenderer.invoke('assets:import', args),

  // ---------- v2.14 M3：文档版本快照（history/index.js，4 通道；非 main.js → handle 计数不变） ----------
  // history:list 倒序新→旧（≤50）；history:read 取某版文本；history:restore 回滚（回滚前先快照当前，可撤）；
  // history:snapshot 手动对当前磁盘内容打快照。
  historyList: (args) => ipcRenderer.invoke('history:list', args),
  historyRead: (args) => ipcRenderer.invoke('history:read', args),
  historyRestore: (args) => ipcRenderer.invoke('history:restore', args),
  historySnapshot: (args) => ipcRenderer.invoke('history:snapshot', args),

  // ---------- v2.16 M1-a：固定工作台入口区（workbench/index.js，8 通道；非 main.js → handle 计数不变）----------
  // 每类型绑定一个固定绝对路径（不随库切换）；get=状态汇总 / set=绑定 / pick=原生选择器 /
  // browse=浏览目录 / read / write / create=读写该目录内文件 / reveal=右击文档「打开所在文件夹」。
  // IO 全在主进程，渲染层零 fs。
  workbenchGet: (args) => ipcRenderer.invoke('workbench:get', args),
  workbenchSet: (args) => ipcRenderer.invoke('workbench:set', args),
  workbenchPick: (args) => ipcRenderer.invoke('workbench:pick', args),
  workbenchBrowse: (args) => ipcRenderer.invoke('workbench:browse', args),
  workbenchRead: (args) => ipcRenderer.invoke('workbench:read', args),
  workbenchWrite: (args) => ipcRenderer.invoke('workbench:write', args),
  workbenchCreate: (args) => ipcRenderer.invoke('workbench:create', args),
  // v2.19 B6：定位文档（资源管理器选中 / Finder reveal）——只读定位，不改文件。
  workbenchReveal: (args) => ipcRenderer.invoke('workbench:reveal', args),

  // ---------- v2.4（docs/v2/12 需求） ----------
  // F1 日记本：按日期确保存在（无则用模板创建），返回 { ok, rel }
  diaryEnsure: (dateISO, template) => ipcRenderer.invoke('diary:ensure', dateISO, template),
  // F4 CLI `glean open`：主进程转发 --open-rel，渲染层定位打开
  onOpenRel: (cb) => ipcRenderer.on('app:open-rel', (_e, rel) => cb(rel)),
  // v3.5.1：外部「打开单个文件」（资源管理器双击 .md / 右键打开方式 / 把文件拖到 exe 上）
  //   → 主进程转发**绝对路径**；库归属（要不要把父目录加成库）由渲染层裁决。
  onOpenPath: (cb) => ipcRenderer.on('app:open-path', (_e, p) => cb(p)),
  // v2.18 M10（V18-11 多开产品化）：主进程转发 `--focus-library` 唤醒请求 → 渲染层切到该库。
  // ★ 载荷是**库绝对路径**（不是 rel、不是 id）；渲染层负责 path → id 归一后走既有 switchLibrary。
  onFocusLibrary: (cb) => ipcRenderer.on('app:focus-library', (_e, libAbs) => cb(libAbs)),

  // ---------- v2.7（docs/v2/17 需求 R2：编辑器 AI） ----------
  // OpenAI 兼容自定义接入：配置三件套 + 流式对话。请求由主进程代理，key 不进渲染层。
  aiGetConfig: () => ipcRenderer.invoke('ai:config:get'),
  // v2.15 M1：provider 预设表（一键连接下拉；ollama 免 key）
  aiProviders: () => ipcRenderer.invoke('ai:providers'),
  aiSetConfig: (patch) => ipcRenderer.invoke('ai:config:set', patch),
  // v3.84.0：opts 可选（{op:'models'} 拉模型清单走同通道；invoke 计数不变，零新通道）
  aiTest: (opts) => ipcRenderer.invoke('ai:test', opts),
  aiChat: (reqId, messages, opts) => ipcRenderer.invoke('ai:chat', reqId, messages, opts),
  aiAbort: (reqId) => ipcRenderer.invoke('ai:abort', reqId),
  onAiStream: (cb) => ipcRenderer.on('ai:stream', (_e, d) => cb(d)),
  // v3.78.0：RAG 私有知识库问答（rag/ 模块 2 通道 + rag:stream 事件；ipcRenderer.on 不占 handle 计数）
  ragChat: (reqId, payload) => ipcRenderer.invoke('rag:chat', reqId, payload),
  ragAbort: (reqId) => ipcRenderer.invoke('rag:abort', reqId),
  onRagStream: (cb) => ipcRenderer.on('rag:stream', (_e, d) => cb(d)),
  // v2.13 M2.2：工具调用事件（主→渲，独立通道；ipcRenderer.on 不是 ipcMain.handle → main.js 计数不变）
  onAiTool: (cb) => ipcRenderer.on('ai:tool', (_e, d) => cb(d)),
  // v2.13 M2.3a：审批卡回填决议 / 按需取原文（④ §9 / §9.1 桥接表；ipcRenderer.invoke 不是 handle → 计数不变）
  aiToolApprove: (payload) => ipcRenderer.invoke('ai:tool:approve', payload),
  aiToolDetail: (id) => ipcRenderer.invoke('ai:tool:detail', id),
  // v2.18 M5（V18-04）：工具元数据目录（AI 面板「工具元数据卡」/ 审批弹层 / 工具卡三处同源读取）
  aiToolsCatalog: () => ipcRenderer.invoke('ai:tools:catalog'),

  // ---------- v2.10 块 A：glean-ai/ Agent/Skill 库（文件 IO 全在主进程，渲染层零 fs） ----------
  aiAgentsList: () => ipcRenderer.invoke('ai:agents:list'),
  aiAgentsGet: (rel) => ipcRenderer.invoke('ai:agents:get', rel),
  aiAgentsReveal: () => ipcRenderer.invoke('ai:agents:reveal'),
  aiAgentsScaffold: () => ipcRenderer.invoke('ai:agents:scaffold'),
  // v3.0 批 6c（REQ-2212）：设定卡「生成技能」写侧 —— 落 glean-ai/skills/<名>/SKILL.md。
  //   ★ 同名不覆盖的兜底在主进程（exists:true），不靠调用方自觉。
  aiAgentsSkillWrite: (name, text) => ipcRenderer.invoke('ai:agents:skillWrite', name, text),

  // ---------- v2.10 块 C：附件 / 文件引用（读盘只在主进程） ----------
  aiRefsPick: () => ipcRenderer.invoke('ai:refs:pick'),
  aiRefsRead: (payload) => ipcRenderer.invoke('ai:refs:read', payload),

  // ---------- v2.15 M2：自定义 Prompt 模板（prompts/index.js，3 通道；非 main.js → handle 计数不变） ----------
  // list 返回全部；save 无 id=新增、有 id=按 id 更新；delete 按 id 删。
  promptsList: () => ipcRenderer.invoke('prompts:list'),
  promptsSave: (args) => ipcRenderer.invoke('prompts:save', args),
  promptsDelete: (args) => ipcRenderer.invoke('prompts:delete', args),

  // ---------- v2.15 M3：库内 Git 提交/推送（git/index.js，4 通道；非 main.js → handle 计数不变） ----------
  gitStatus: () => ipcRenderer.invoke('git:status'),
  gitCommit: (message) => ipcRenderer.invoke('git:commit', { message }),
  gitPush: () => ipcRenderer.invoke('git:push'),
  gitLog: () => ipcRenderer.invoke('git:log'),

  // ---------- v2.15 M4：多模态 OCR + 文生图（ai-ext/index.js，2 通道；非 main.js → handle 计数不变） ----------
  // aiOcr 入参 { dataUrl } 或 { rel }（库内图）；aiImage 入参 { prompt }，均返回 dataUrl/text（主进程不写盘）。
  aiOcr: (args) => ipcRenderer.invoke('ai:ocr', args),
  aiImage: (args) => ipcRenderer.invoke('ai:image', args),

  // ---------- v2.13 M1.2：MCP 服务端配置（Glean 作为 MCP Server，契约冻结于 ④ §6.3）----------
  aiMcpServerGet: () => ipcRenderer.invoke('ai:mcp:server:get'),
  aiMcpServerSet: (patch) => ipcRenderer.invoke('ai:mcp:server:set', patch),
  aiMcpServerEnsureShim: (args) => ipcRenderer.invoke('ai:mcp:server:ensureShim', args),
  aiMcpServerCopyConfig: (fmt) => ipcRenderer.invoke('ai:mcp:server:copyConfig', fmt),
  // v2.13 M1.4：自检 —— 以子进程拉起被测 MCP server 并握手（返回 steps 数组）
  aiMcpServerProbe: () => ipcRenderer.invoke('ai:mcp:server:probe'),

  // ---------- v2.18 M6（V18-05）/ M7（V18-06）：云端目录（cloud/index.js，8 通道）----------
  // catalog / entry / reset / trust 纯读盘或清缓存；**sync 与 enable 触网或提权**，
  // 二者在主进程内经注册表工具（cloud.sync_catalog / cloud.enable_entry）走既有审批闸门。
  // disable / forget 是**降权**（拍板 D1：安全边界在「引入」而非「移除」）→ 免审。
  cloudCatalog: (kind) => ipcRenderer.invoke('cloud:catalog', kind ? { kind: kind } : {}),
  cloudSync: () => ipcRenderer.invoke('cloud:sync'),
  cloudEntry: (kind, id) => ipcRenderer.invoke('cloud:entry', { kind: kind, id: id }),
  cloudReset: () => ipcRenderer.invoke('cloud:reset'),
  cloudTrust: () => ipcRenderer.invoke('cloud:trust'),
  cloudEnable: (kind, id) => ipcRenderer.invoke('cloud:enable', { kind: kind, id: id }),
  cloudDisable: (kind, id) => ipcRenderer.invoke('cloud:disable', { kind: kind, id: id }),
  cloudForget: () => ipcRenderer.invoke('cloud:forget'),

  // ---------- v2.19 A 批B：轨迹事件流 ⑤ + 会话持久化 ④ + 查询统计 ⑥（ai/index.js，10 通道；非 main.js → handle 计数不变）----------
  // ⑤ 轨迹：list=会话概览/单会话五相事件；export=导出 jsonl/md 文本（只读，无写盘）。
  aiTraceList: (opts) => ipcRenderer.invoke('ai:trace:list', opts),
  aiTraceExport: (opts) => ipcRenderer.invoke('ai:trace:export', opts),
  // ④ 会话：load 侧 list/get；写侧 save（upsert）/delete/clear/migrate（迁移既有 localStorage；幂等、不清源）。
  aiSessionList: (opts) => ipcRenderer.invoke('ai:session:list', opts),
  aiSessionGet: (id) => ipcRenderer.invoke('ai:session:get', id),
  aiSessionSave: (session) => ipcRenderer.invoke('ai:session:save', session),
  aiSessionDelete: (id) => ipcRenderer.invoke('ai:session:delete', id),
  aiSessionMigrate: (legacyList) => ipcRenderer.invoke('ai:session:migrate', legacyList),
  aiSessionClear: () => ipcRenderer.invoke('ai:session:clear'),
  // ⑥ 查询/统计/标题：stats=会话+轨迹汇总；title=LLM 标题（**默认关**，开启会额外消耗 token）。
  aiSessionStats: (opts) => ipcRenderer.invoke('ai:session:stats', opts),
  aiSessionTitle: (opts) => ipcRenderer.invoke('ai:session:title', opts),
});
