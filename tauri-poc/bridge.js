/*
 * Tauri 桥接层：用 window.__TAURI__.core.invoke 复刻 Electron preload 的 window.api 表面。
 * 这是「前端零改动迁移」的关键杠杆——renderer.js 仍调用 window.api.xxx(...)。
 *
 * 迁移状态（与 commands.rs 同步）：
 *   · REAL        —— 已落地真实 Rust command 的 preload 方法 -> tauri command 名。
 *   · 渲染类（file:read / file:preview / export:html / export:pdf）
 *                  架构上 Markdown 渲染（marked/katex/highlight）已下沉前端 WebView；
 *                  此处仅回原文 raw，html 留空，前端需自行渲染（见 README「架构决策」）。
 *   · export:mindmap 走 exportSaveBytes（前端产出 svg/png 后存档）。
 *   · 其余 140 个模块 API（AI / git / cloud / sync / history / workbench / novel / cards /
 *                  tasks / exstore / collections / milestones / storyboard / scene / office /
 *                  prompts / ai-ext / assets / image / mcp）尚未迁移，走 fallback 优雅降级：
 *                  返回安全默认值（列表→[]，计数→0，其余→null 或 {}），并在控制台告警，
 *                  保证未迁移功能不会让真实 renderer 硬崩。
 */
(function () {
  if (window.api) return; // 避免重复定义
  var TAURI = window.__TAURI__;
  var invoke = TAURI && TAURI.core ? TAURI.core.invoke : null;

  // v3.15.0：应用元信息（设置 →「关于」页展示）。版本号是**构建期占位**，由 copy-frontend.js
  //   从根 package.json 读出后替换（单真源）；line 标构建线。与 Electron 侧 preload 的
  //   contextBridge GLEAN_META 同形（渲染层零分叉）。
  window.GLEAN_META = { version: '__GLEAN_VERSION__', line: 'tauri' };

  // v3.8.3 P1-1 GUI：精选文库一键导入 —— Tauri 侧清单（与 samples/ 文件名逐字一致；均为公版古典名篇，规避版权）
  var SAMPLE_NAMES = ['蒹葭', '山居秋暝', '春江花月夜', '念奴娇过洞庭', '前赤壁赋', '饮酒其五', '岳阳楼记', '爱莲说'];
  // Tauri 侧纯前端实现：复用既有 readFile / writeFile 通道（Rust 已实装），零新增 Rust command。
  //   ① 先 readFile 判存在 → 已存在则跳过（幂等，绝不覆盖用户已改写内容）；
  //   ② fetch 内置 samples（前端随包，frontend/samples，CSP connect-src 'self' 允许同源 fetch）；
  //   ③ writeFile 写进当前库（safe_join 越库防护）。
  function importSamplesClient() {
    var copied = [], skipped = [], failed = [];
    return SAMPLE_NAMES.reduce(function (chain, n) {
      return chain.then(function () {
        return window.api.readFile(n + '.md').then(function (ex) {
          if (ex && ex.ok) { skipped.push(n + '(已存在)'); return; }
          return fetch('samples/' + encodeURIComponent(n) + '.md').then(function (r) {
            if (!r.ok) { skipped.push(n + '(缺失)'); return; }
            return r.text().then(function (text) {
              return window.api.writeFile(n + '.md', text).then(function (res) {
                if (res && res.ok) copied.push(n);
                else if (res && res.error === 'MTIME_CHANGED') skipped.push(n + '(冲突)');
                else skipped.push(n + '(跳过)');
              });
            });
          });
        }).catch(function () { failed.push(n); });
      });
    }, Promise.resolve()).then(function () {
      return { ok: true, copied: copied, skipped: skipped, failed: failed, total: SAMPLE_NAMES.length, requested: 'all' };
    });
  }

  // v3.15.0：AI 服务商预设镜像（真源 = ai/index.js PROVIDERS，Electron 侧）。
  //   五家与真源逐字段一致（id/label/baseUrl/keyRequired/modelHint），门禁 _check_v3150 钉同步：
  //   任一字段与真源漂移即门禁红。语义照抄真源：ollama 为本地端点免 key，默认 custom。
  var BUILTIN_PROVIDERS = [
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com', keyRequired: true, modelHint: 'gpt-4o-mini' },
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyRequired: true, modelHint: 'deepseek-chat' },
    { id: 'moonshot', label: 'Kimi（Moonshot）', baseUrl: 'https://api.moonshot.cn', keyRequired: true, modelHint: 'moonshot-v1-8k' },
    { id: 'ollama', label: 'Ollama（本地）', baseUrl: 'http://localhost:11434/v1', keyRequired: false, modelHint: 'qwen2.5:7b' },
    { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', keyRequired: true, modelHint: 'deepseek-chat' },
  ];

  // preload 方法名 -> tauri command 名（与 src-tauri/src/commands.rs / lib.rs 一一对应）
  var REAL = {
    // 设置 / 诊断
    getSettings: 'settings_get',
    setSettings: 'settings_set',
    // v3.13.0 随身同步（局域网直连）
    syncConfigGet: 'sync_config_get',
    syncConfigSet: 'sync_config_set',
    appendDiag: 'diag_append',
    // 窗口控制 / 全屏 / 标题栏 overlay
    winMinimize: 'win_minimize',
    winMaximizeRestore: 'win_maximize_restore',
    winClose: 'win_close',
    toggleFullscreen: 'app_toggle_fullscreen',
    setTitleBarOverlay: 'app_titlebar_overlay',
    // 库管理
    listLibraries: 'library_list',
    addLibrary: 'library_add',
    removeLibrary: 'library_remove',
    setActiveLibrary: 'library_set_active',
    renameLibrary: 'library_rename',
    // 目录树 / 摘录列表 / 搜索 / 待办（纯文件 IO）
    listTree: 'tree_list',
    listExcerpts: 'excerpts_list',
    searchFulltext: 'excerpts_search',
    todoScan: 'todo_scan',
    todoToggle: 'todo_toggle',
    // 文件读写 / 创建 / 重命名 / 删除 / 移动
    readFile: 'file_read',
    previewFile: 'file_preview',
    writeFile: 'file_write',
    createEntry: 'file_create',
    renameEntry: 'file_rename',
    deleteEntry: 'file_delete',
    moveEntry: 'file_move',
    // 日记 / 阅读背景
    diaryEnsure: 'diary_ensure',
    pickBackground: 'app_pick_background',
    // 模板（骨架版）
    listTemplates: 'templates_list',
    createFromTemplate: 'file_create_from_template',
    // 导出存档（前端渲染后调用）
    exportSaveText: 'export_save_text',
    exportSaveBytes: 'export_save_bytes',
    // 打开 / 目录选择
    openPath: 'open_path',
    openExternal: 'open_external',
    pickDirectory: 'pick_directory',
    // 统计聚合（feature real-db 下实装）
    statsWordsSeries: 'stats_words_series',
    statsSourceDist: 'stats_source_dist',
    statsTodoRate: 'stats_todo_rate',
    statsOverview: 'stats_overview',
    // 文档版本快照（纯文件 IO，替代 history:*）
    historyList: 'history_list',
    historyRead: 'history_read',
    historyRestore: 'history_restore',
    historySnapshot: 'history_snapshot',
    // 固定工作台 8 通道（纯文件 IO；todo 档回落 md checkbox 扫描，无 SQLite）
    workbenchGet: 'workbench_get',
    workbenchSet: 'workbench_set',
    workbenchPick: 'workbench_pick',
    workbenchBrowse: 'workbench_browse',
    workbenchRead: 'workbench_read',
    workbenchWrite: 'workbench_write',
    workbenchCreate: 'workbench_create',
    workbenchReveal: 'workbench_reveal',
    // 自定义 Prompt 模板（prompts.json，3 通道）
    promptsList: 'prompts_list',
    promptsSave: 'prompts_save',
    promptsDelete: 'prompts_delete',
    // AI 素材产出目录（3 通道；带 adapter 时 fail-closed 返回 NOT_CONFIGURED）
    storyboardOutputs: 'storyboard_outputs',
    storyboardEnsureDir: 'storyboard_ensure_dir',
    storyboardOpenOutput: 'storyboard_open_output',
    // Office 只读导入 + md 导出（6 通道；剪贴板通道降级恒返回「剪贴板不可用」）
    officeImport: 'office_import',
    officeConvert: 'office_convert',
    officeOpenExternal: 'office_open_external',
    officeExport: 'office_export',
    officePreview: 'office_preview',
    officeClipboardHtml: 'office_clipboard_html',
    // 创作内核写侧（5 通道：设定卡升格/并入、卡清单、大纲落成、关系图扫库、投稿出包）
    novelCards: 'novel_cards',
    novelCardMove: 'novel_card_move',
    novelOutlineBuild: 'novel_outline_build',
    novelRelScan: 'novel_rel_scan',
    novelSubmissionPacket: 'novel_submission_packet',
    // 任务工作台数据层（SQLite → JSON 数据层；tasks 8 + milestones 4）
    tasksList: 'tasks_list',
    tasksSave: 'tasks_save',
    tasksRemove: 'tasks_remove',
    tasksToggle: 'tasks_toggle',
    tasksDefer: 'tasks_defer',
    tasksBatch: 'tasks_batch',
    tasksStats: 'tasks_stats',
    tasksBrief: 'tasks_brief',
    milestonesList: 'milestones_list',
    milestonesCreate: 'milestones_create',
    milestonesUpdate: 'milestones_update',
    milestonesRemove: 'milestones_remove',
    // 摘录库（exstore 6 + collections 4）
    excerptsList: 'exstore_list',
    excerptsCreate: 'exstore_create',
    excerptsUpdate: 'exstore_update',
    excerptsRemove: 'exstore_remove',
    excerptsBatch: 'exstore_batch',
    excerptsTagRename: 'exstore_tag_rename',
    collectionsList: 'collections_list',
    collectionsCreate: 'collections_create',
    collectionsRename: 'collections_rename',
    collectionsRemove: 'collections_remove',
    // 设定卡库（cards 8；importScan 解析器同规则平移）
    cardsList: 'cards_list',
    cardsGet: 'cards_get',
    cardsSave: 'cards_save',
    cardsRemove: 'cards_remove',
    cardsRelAdd: 'cards_rel_add',
    cardsRelRemove: 'cards_rel_remove',
    cardsImportScan: 'cards_import_scan',
    cardsLayout: 'cards_layout',
    // v3.16.0 AI 核心 + 专家/技能迁移（与 src-tauri/src/ai_migrate.rs 一一对应）：
    //   config/test/chat/abort + agents 5 通道。key 走 DPAPI（Rust 侧持有，不进渲染层）；
    //   流式对话经 tauri 事件 "ai:stream" 推 delta（onAiStream 下方转发）。
    aiGetConfig: 'ai_config_get',
    aiSetConfig: 'ai_config_set',
    aiTest: 'ai_test',
    aiChat: 'ai_chat',
    aiAbort: 'ai_abort',
    aiAgentsList: 'ai_agents_list',
    aiAgentsGet: 'ai_agents_get',
    aiAgentsReveal: 'ai_agents_reveal',
    aiAgentsScaffold: 'ai_agents_scaffold',
    aiAgentsSkillWrite: 'ai_agents_skill_write',
    // v3.19.0 第三批起手：AI 工具元数据目录（问题清单 U-04）
    //   声明来自 ai/tools-catalog.json（由 _extract_tools_catalog.js 从 Electron
    //   真实注册表导出，Rust include_str 同一文件），只出声明不出 handler。
    aiToolsCatalog: 'ai_tools_catalog',
    // v3.22.0 审批链路（tools_approval.rs）：approve / detail 两通道迁出 PENDING。
    //   await 相位由 Rust 闸门发 ai:tool 事件，渲染层审批弹层（块 C）复用；
    //   decision 四值闭集 once/session/always/deny，Rust 侧非法值拒绝。
    aiToolApprove: 'ai_tool_approve',
    aiToolDetail: 'ai_tool_detail',
    // v3.17.0 第二批迁移（与 src-tauri/src/ai_migrate2.rs 一一对应）：
    //   会话 8 + 轨迹 2（ai-sessions.json / ai-traces/*.jsonl，损坏留档语义同 Electron）
    //   + git 4（spawn 系统 git，提交信息清洗防注入，错误过 redactSecrets）
    //   + 引用 2（pick 系统弹窗锁 md；read safeJoin + 8192 字截断标记）
    //   + 多模态 2（OCR / 文生图；请求全在 Rust 侧，key 不进渲染层）
    aiSessionList: 'ai_session_list',
    aiSessionGet: 'ai_session_get',
    aiSessionSave: 'ai_session_save',
    aiSessionDelete: 'ai_session_delete',
    aiSessionMigrate: 'ai_session_migrate',
    aiSessionClear: 'ai_session_clear',
    aiSessionStats: 'ai_session_stats',
    aiSessionTitle: 'ai_session_title',
    aiTraceList: 'ai_trace_list',
    aiTraceExport: 'ai_trace_export',
    gitStatus: 'git_status',
    gitCommit: 'git_commit',
    gitPush: 'git_push',
    gitLog: 'git_log',
    aiRefsPick: 'ai_refs_pick',
    aiRefsRead: 'ai_refs_read',
    aiOcr: 'ai_ocr',
    aiImage: 'ai_image',
    // v3.24.0 第四批·上（assets_migrate.rs）：库内本地图 2 通道
    //   v3.17.0 已迁 aiImage（画得出来），落库那一跳 assetsSave 却是 PENDING →
    //   「文生图 → 存库 → 插入」断在最后一步；粘贴图 / 库内老图规范化同断。
    assetsSave: 'assets_save',
    assetsImport: 'assets_import',
    // v3.25.0 第四批·中（cloud_migrate.rs）：云端目录本地 6 通道
    //   catalog/entry 三层解析（内置基线 + 云端缓存 + 库内覆盖）/ reset 清缓存 /
    //   trust 快照 / disable 停用（免审降权）/ forget 撤销全部。
    //   ★ sync（联网拉取 + ed25519 验签 + 审批闸）与 enable（提权必经审批卡）
    //     **不在本批** —— 仍走 PENDING_PREFIX 'cloud' 前缀的人话信封，绝不假装能用。
    cloudCatalog: 'cloud_catalog',
    cloudEntry: 'cloud_entry',
    cloudReset: 'cloud_reset',
    cloudTrust: 'cloud_trust',
    cloudDisable: 'cloud_disable',
    cloudForget: 'cloud_forget',
    // v3.26.0 第四批·下（cloud_migrate.rs）：sync + enable 迁出 PENDING
    //   cloudSync（联网拉取 + ed25519 验签 + 审批闸，fail-closed）/ cloudEnable（提权写信任，必弹审批卡）。
    //   事件形状与页面发起（runToolViaGate）同构：call → await → denied/result，turn 恒 0，
    //   渲染层审批弹层（块 C）与工具卡时间线零改动复用。
    cloudSync: 'cloud_sync',
    cloudEnable: 'cloud_enable',
    // v3.27.0 第五批·上（sync_migrate.rs）：同步配置面 + 凭据保险箱 6 通道
    //   config get/set（v1→v2 迁移 / version>2 只读保护 / 白名单补丁 auth 拒）+
    //   token set/clear + Gitee 账密 set/clear（DPAPI 加密落盘，明文绝不回传渲染层）。
    //   命名 gitsync_ 前缀：sync_config_get/set 已被 v3.13.0 局域网随身同步占用。
    getSyncConfig: 'gitsync_config_get',
    setSyncConfig: 'gitsync_config_set',
    setSyncToken: 'gitsync_token_set',
    clearSyncToken: 'gitsync_token_clear',
    setSyncPassword: 'gitsync_password_set',
    clearSyncPassword: 'gitsync_password_clear',
    // v3.28.0 第五批·下（sync_engine.rs）：sync 引擎收口——sync 家族 11/11
    //   testSyncConnection（REST 连通性，github/gitee 双适配 + 限流头缓存）/
    //   syncNow（§5.1 状态机 + 4005 重试一轮 + 6001 冲突副本 + inFlight 互斥）/
    //   getSyncStatus（dirty/conflicts/rate/cli/auth 展示性状态）/ getSyncHistory /
    //   resolveConflict（冲突三选；缺席则 6001 状态不可操作——「入口断」跨端变体）。
    //   ★ 架构拍板：Rust 侧统一系统 git CLI + 环境变量凭据注入（credential helper 片段
    //     不含密文；remote URL 恒净、凭据不进 .git/config）；token/password 模式同需系统 git。
    testSyncConnection: 'gitsync_test',
    syncNow: 'gitsync_now',
    getSyncStatus: 'gitsync_status',
    getSyncHistory: 'gitsync_history',
    resolveConflict: 'gitsync_conflict_resolve',
    // v3.29.0 第六批·上（sync_engine.rs）：图床 3 通道——uploadImage 2 + listImageRepo 1
    //   imageupload_file（image:upload 库内 rel 上传，safe_join 限库内）/
    //   imageupload_data（image:uploadData 剪贴板 dataUrl，白名单 9 subtype）/
    //   imagelist（image:list 图床目录列表，404 → 空列表）。
    //   写侧（PUT/POST）绝不自动重试；20MB 上限；文件名主进程生成（stamp+sanitize）。
    uploadImage: 'imageupload_file',
    uploadImageFromDataUrl: 'imageupload_data',
    listImageRepo: 'imagelist',
    // v3.30.0 第六批·下·上（scene_migrate.rs）：scene 2 通道
    //   sceneExport / sceneImport 都是**写动作** → 必过审批闸（glean.scene_export /
    //   glean.scene_import；session/always/审批卡 120s fail-closed 全链复用 cloud_migrate）。
    //   拒绝 → SCENE_DENIED 零副作用（连对话框都不弹）；
    //   导入先全量校验（撞内置 key 整份拒绝）再一次性写 settings.userScenes；
    //   导出文档 19 字段手写序列化（serde 默认 Map 是字典序，字段序会漂移）；
    //   云端分支 fail-closed（CLOUD_UNTRUSTED / CLOUD_SCENE_UNAVAILABLE，绝不伪造云端数据）。
    sceneExport: 'scene_export',
    sceneImport: 'scene_import',
    // v3.31.0 迁移收官（ai_mcp_migrate.rs）：aiMcp 5 通道
    //   get（§6.2 视图）/ set（白名单 4 字段）/ ensureShim（glean-mcp.cmd，force 才覆盖）/
    //   copyConfig（只回文本不写剪贴板）/ probe（子进程 --glean-mcp 真实 stdio 握手）。
    //   无头服务本体在 mcp_server.rs（--glean-mcp 分流在 lib.rs），外部 MCP 客户端与
    //   自检同一入口；对外工具 7 只（Electron 8，storyboard_generate 不谎报可调用）。
    aiMcpServerGet: 'ai_mcp_server_get',
    aiMcpServerSet: 'ai_mcp_server_set',
    aiMcpServerEnsureShim: 'ai_mcp_server_ensure_shim',
    aiMcpServerCopyConfig: 'ai_mcp_server_copy_config',
    aiMcpServerProbe: 'ai_mcp_server_probe',
    // v3.32.0 阅读会话指标（sessions_migrate.rs）：track 埋点落盘 / stats 聚合
    //   语义逐字对齐 Electron sessions/index.js（<userData>/sessions/<libId>.jsonl，纯本地零联网）。
    sessionTrack: 'session_track',
    sessionStats: 'session_stats',
    // v3.33.0 年度阅读挑战（sessions_migrate.rs）：challenge 当年聚合派生 / challengeGoal 目标落盘
    //   徽章与进度全部现算（不落盘历史），双端同语义（Electron sessions/index.js）。
    sessionChallenge: 'session_challenge',
    sessionChallengeGoal: 'session_challenge_goal',
    // v3.37.0：跨设备续读（阅读位置落库内 .glean-reading/positions.json）
    readingLoad: 'reading_load',
    readingSave: 'reading_save',
    // v3.39.0：划线库（全库 ==高亮== 聚合，只读扫描；Rust marks_migrate.rs 逐条对齐）
    marksList: 'marks_list',
    // v3.49.0：划线批注（只写库内 .glean-marks/notes.json，正文不改）
    marksNoteSet: 'marks_note_set',
    // v3.52.0：线索沉淀（收藏/改名/取消，只写库内 .glean-marks/threads.json）
    marksThreadSet: 'marks_thread_set',
    // v3.54.0：回看账（漫游把这次真看过的批量上报，只写库内 .glean-marks/review.json）
    marksReviewSet: 'marks_review_set'
  };

  // 已知未迁移模块前缀（这些通道还不存在于 Rust 侧）
  //   v3.22.0：aiToolApprove / aiToolDetail 已迁（审批链路 + append_diary 落地）→ 清单清空；
  //   v3.24.0：assets（assetsSave/assetsImport）已迁（assets_migrate.rs）→ 出清单。
  //   v3.25.0：cloud 本地 6 通道已迁（cloud_migrate.rs）。
  //   v3.26.0：cloud 8 通道全量迁完（sync/enable 过审批闸落地）→ 'cloud' 前缀出清单。
  //   v3.27.0：同步配置面 + 凭据保险箱 6 通道已迁（sync_migrate.rs）。
  //   v3.28.0：sync 引擎收口（test/now/status/history/conflict:resolve）已迁（sync_engine.rs）
  //     → PENDING_PREFIX 摘 'syncNow'/'getSyncStatus'/'getSyncHistory'/'testSync'。
  //   v3.29.0：图床 3 通道已迁（uploadImage/uploadImageFromDataUrl/listImageRepo）→ 摘 'uploadImage'。
  //   v3.30.0：scene 2 通道已迁（sceneExport/sceneImport 过审批闸落地）→ 摘 'scene'。
  //   v3.31.0：aiMcp 5 通道已迁（ai_mcp_migrate.rs + mcp_server.rs 无头服务）→ 摘 'aiMcp'。
  //   ★ 迁移主线收官：PENDING_PREFIX 清空 = 渲染层可见的全部降级通道清零（全量收口）。
  //     fallback 里的各前缀分支保留为死路防线（REAL 表意外失配时仍给人话信封，不伪造数据）。
  var PENDING_PREFIX = [];

  function isPending(method) {
    for (var i = 0; i < PENDING_PREFIX.length; i++) {
      if (method.indexOf(PENDING_PREFIX[i]) === 0) return true;
    }
    return false;
  }

  // 渲染计算下沉前端：file:read / file:preview 仅回原文，前端用自带 marked/katex 渲染。
  // export:html / export:pdf 需前端渲染后调 exportSaveText；export:mindmap 调 exportSaveBytes。
  function renderPending(method) {
    if (method === 'exportHtml' || method === 'exportPdf') {
      return Promise.resolve({ ok: false, pending: true, reason: 'FRONTEND_RENDER' });
    }
    if (method === 'exportMindmap') {
      return Promise.resolve({ ok: false, pending: true, reason: 'USE_EXPORT_SAVE_BYTES' });
    }
    return null;
  }

  // v3.15.0 诚实化：未迁移通道不再伪造 {} / []。此前 getSyncConfig 调用失败被 catch 吞掉后
  //   回落 fallback 返回 []，渲染层 syncErrText([]) 读 .message → undefined，用户看到
  //   「配置载入失败：undefined」；aiProviders 回 null →「主进程未返回服务商列表」；
  //   aiAgentsScaffold 回 [] →「创建失败：未知错误」——全是没人话的假数据症状。
  //   修法分两层：① invoke 失败时把真实错误上浮（不再吞进 fallback）；
  //             ② 对象型通道的兜底从 {} 改为 { ok:false, error:人话, pending:true }。
  //   列表型维持 []：渲染层大量「直 map」消费点，包信封会砸到它们（见头注降级契约）。
  var PENDING_ERR = '该功能模块尚未迁移到 Tauri 版（桌面完整版可用）';
  function fallback(method) {
    // v3.26.0：cloudSync / cloudEnable 已迁 REAL，本分支成为死路保留（防 REAL 表意外失配时
    //   仍给对象信封而非 []）。v3.25.0 教训：动作型对象通道必须前置对象信封，不被列表型截胡。
    if (method === 'cloudSync' || method === 'cloudEnable') {
      return Promise.resolve({ ok: false, code: 'TAURI_PENDING', error: PENDING_ERR, message: PENDING_ERR, pending: true });
    }
    // v3.15.3：对象型判断必须在列表型**之前** —— getSyncConfig / getSyncStatus 这类名字
    //   以 get 开头，若先走「列表型前缀」分支会拿到 []，渲染层 syncErrText([]) 只能显示
    //   兜底文案「同步出现问题」而丢失 PENDING_ERR 人话（真机探针 S3 实测复现）。
    if (/Config|Settings|Status|State|Progress|Notice|Theme|Catalog|Entry|Detail|Result|Info/i.test(method)) {
      return Promise.resolve({ ok: false, code: 'TAURI_PENDING', error: PENDING_ERR, message: PENDING_ERR, pending: true });
    }
    if (/^(list|get|tree|search|read|query|fetch|status|log|catalog|entry|history|workbench|novel|cards|tasks|excerpts|collections|milestones|storyboard|scene|office|prompts|assets|aiAgents|aiRefs|aiOcr|aiImage|aiMcp|git|cloud|sync)/i.test(method)) {
      return Promise.resolve([]);
    }
    if (/^(count|stats|size|len|total|words|brief|defer|batch|scan|toggle|list|get|ensure|open|reveal|pick|browse|create|write|save|remove|delete|update|import|convert|preview|packet|outputs|ensureDir|export|config|token|password|trust|enable|disable|forget|reset|migrate|clear|resolve|upload|copy|probe|abort|detail|approve|catalog)/i.test(method)) {
      return Promise.resolve(null);
    }
    return Promise.resolve(null);
  }

  function handler() {
    return {
      get: function (_t, prop) {
        var name = String(prop);
        // v3.9.4：自有属性优先（target 上已有的注入/覆盖一律直达）——此前 get 陷阱永远返回
        //   生成的 invoke 包装，连探针给 window.api 注入的 spy 都被无视（v3.9.4 真机诊断轮实锤：
        //   spy 赋值 typeof=function 但调用仍打到真 Rust workbench_pick，原生对话框阻塞页面）。
        //   语义修正对 Electron 侧零影响（那边是 preload 直暴露对象，本就无此层）。
        var own = _t[prop];
        if (own !== undefined) return own;
        // v3.8：双击 .md 打开（Tauri 侧唯一入口）。Electron 侧由 preload 的 onOpenPath 提供，此处仅 Tauri。
        //   实现：① 监听主进程 single-instance 回调 emit 的 "open-md"（已运行实例双击新文件，前端必已就绪）；
        //        ② 首启时前端就绪后主动 take_pending_open() 拉取（setup 阶段前端可能未 ready，事件会丢，靠拉取兜底）。
        if (name === 'onOpenPath') {
          return function (cb) {
            if (!cb || typeof cb !== 'function') return;
            if (TAURI && TAURI.event && typeof TAURI.event.listen === 'function') {
              TAURI.event.listen('open-md', function (e) {
                var p = e && e.payload;
                if (p) cb(p);
              });
              if (invoke) {
                invoke('take_pending_open', { args: [] }).then(function (p) {
                  if (p) cb(p);
                }).catch(function () {});
              }
            }
          };
        }
        // v3.8.3 P1-1 GUI：精选文库一键导入（Tauri 侧唯一入口，纯前端 fetch + 既有 writeFile 通道）
        if (name === 'importSample') {
          return function () { return importSamplesClient(); };
        }
        // v3.15.0：AI 服务商预设（若云老师 2026-11-11：下拉是空的，「这个可以内置吗」——内置）。
        //   Tauri 版 ai 模块整体尚未迁移（PENDING），但预设表是纯常量、无 IO，直接随桥内置：
        //   渲染层「一键连接」下拉有内容可填，接口地址/模型名/ApiKey 输入链路全部可用
        //   （真对话仍等 ai 模块迁移，配置会随 settings_get/set 持久化，迁移后即插即用）。
        //   ★ 真源仍是 ai/index.js PROVIDERS（Electron 侧），此处镜像由门禁 _check_v3150 逐字段钉同步。
        if (name === 'aiProviders') {
          return function () { return Promise.resolve(BUILTIN_PROVIDERS.map(function (p) {
            return { id: p.id, label: p.label, baseUrl: p.baseUrl, keyRequired: p.keyRequired, modelHint: p.modelHint };
          })); };
        }
        // v3.16.0：AI 流式回调（Rust ai_chat 逐块 emit "ai:stream"）与工具事件（未迁移，留空转发）。
        //   与 Electron preload onAiStream/onAiTool 同形：渲染层注册回调，载荷透传。
        if (name === 'onAiStream' || name === 'onAiTool') {
          return function (cb) {
            if (!cb || typeof cb !== 'function') return;
            if (TAURI && TAURI.event && typeof TAURI.event.listen === 'function') {
              TAURI.event.listen(name === 'onAiStream' ? 'ai:stream' : 'ai:tool', function (e) {
                cb(e && e.payload);
              });
            }
          };
        }
        return function () {
          var args = Array.prototype.slice.call(arguments);
          var cmd = REAL[name];
          if (cmd && invoke) {
            return invoke(cmd, { args: args }).catch(function (e) {
              console.warn('[bridge] command failed:', cmd, e);
              // v3.15.0：真实错误上浮（此前吞掉后回落 fallback 的 []，渲染层读 .message 变 undefined）
              // v3.15.3：message/code 与 error 同文（信封对齐，消费方读哪个字段都拿到人话）
              var msg = '调用失败：' + ((e && (e.message || String(e))) || '未知异常');
              return { ok: false, code: 'TAURI_INVOKE_FAIL', error: msg, message: msg, pending: true };
            });
          }
          var rp = renderPending(name);
          if (rp) return rp;
          if (isPending(name)) {
            console.warn('[bridge] PENDING (not yet migrated to Rust):', name);
            return fallback(name);
          }
          return fallback(name);
        };
      }
    };
  }

  window.api = new Proxy({}, handler());
  console.log('[bridge] Tauri window.api shim installed (Tauri=' + (!!invoke) + ', real=' + Object.keys(REAL).length + ')');
})();
