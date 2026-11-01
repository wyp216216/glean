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

  // preload 方法名 -> tauri command 名（与 src-tauri/src/commands.rs / lib.rs 一一对应）
  var REAL = {
    // 设置 / 诊断
    getSettings: 'settings_get',
    setSettings: 'settings_set',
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
    cardsLayout: 'cards_layout'
  };

  // 已知未迁移模块前缀（这些通道还不存在于 Rust 侧）
  var PENDING_PREFIX = [
    'aiGet', 'aiProviders', 'aiSet', 'aiTest', 'aiChat', 'aiAbort', 'aiTool', 'aiTools',
    'aiAgents', 'aiRefs', 'aiOcr', 'aiImage', 'aiMcp', 'aiSession', 'aiTrace',
    'git', 'cloud', 'sync', 'getSync', 'setSync', 'clearSync', 'testSync', 'uploadImage',
    'scene', 'assets'
  ];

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

  function fallback(method) {
    if (/^(list|get|tree|search|read|query|fetch|status|log|catalog|entry|history|workbench|novel|cards|tasks|excerpts|collections|milestones|storyboard|scene|office|prompts|assets|aiAgents|aiRefs|aiOcr|aiImage|aiMcp|git|cloud|sync)/i.test(method)) {
      return Promise.resolve([]);
    }
    if (/^(count|stats|size|len|total|words|brief|defer|batch|scan|toggle|list|get|ensure|open|reveal|pick|browse|create|write|save|remove|delete|update|import|convert|preview|packet|outputs|ensureDir|export|config|token|password|trust|enable|disable|forget|reset|migrate|clear|resolve|upload|copy|probe|abort|detail|approve|catalog)/i.test(method)) {
      // 对象型通道（config / settings / status 等）返回 {}，其余 null
      if (/Config|Settings|Status|State|Progress|Notice|Theme|Catalog|Entry|Detail|Result|Info/i.test(method)) {
        return Promise.resolve({});
      }
      return Promise.resolve(null);
    }
    return Promise.resolve(null);
  }

  function handler() {
    return {
      get: function (_t, prop) {
        var name = String(prop);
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
        return function () {
          var args = Array.prototype.slice.call(arguments);
          var cmd = REAL[name];
          if (cmd && invoke) {
            return invoke(cmd, { args: args }).catch(function (e) {
              console.warn('[bridge] command failed:', cmd, e);
              return fallback(name);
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
