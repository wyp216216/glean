mod ai_migrate;
mod ai_migrate2;
// v3.31.0 迁移收官：aiMcp 5 通道（ai:mcp:server:get/set/ensureShim/copyConfig/probe）
mod ai_mcp_migrate;
// v3.31.0 无头 MCP server（--glean-mcp stdio 服务；probe 与外部客户端同一入口）
mod mcp_server;
// v3.32.0：阅读会话指标两通道（session:track / session:stats，纯本地 JSONL）
mod sessions_migrate;
// v3.34.0：相关度检索引擎（excerpts_search 的 ranked 分支委托它；不注册新命令、不开新通道）
mod search_ranked;
// v3.37.0：跨设备续读两通道（reading:load / reading:save，位置落库内 .glean-reading/positions.json）
mod reading_migrate;
// v3.39.0：划线库一通道（marks:list，全库 ==高亮== 聚合，只读扫描）
mod marks_migrate;
// v3.24.0 第四批·上：库内本地图两通道（assets:save / assets:import）
mod assets_migrate;
// v3.25.0 第四批·中：云端目录本地 6 通道（catalog/entry/reset/trust/disable/forget）
mod cloud_migrate;
mod commands;
// v3.30.0 第六批·下·上：scene 2 通道（scene:export / scene:import，写动作走审批闸）
mod scene_migrate;
// v3.27.0 第五批·上：同步配置面 + 凭据保险箱 6 通道（config/token/password）
mod sync_migrate;
// v3.28.0 第五批·下：sync 引擎收口（test/now/status/history/conflict:resolve）
mod sync_engine;
mod tools_approval;
mod tools_loop;
mod tools_migrate;

use std::sync::Mutex;
#[cfg(desktop)]
use tauri::Emitter;
#[cfg(desktop)]
use tauri::Manager;
// v3.13.1：single-instance 是桌面专属能力（移动端没有「第二个实例」概念，插件本体也不为
//   Android/iOS 编译），因此导入与注册都只在 desktop 下生效。
#[cfg(desktop)]
use tauri_plugin_single_instance::init as single_instance_init;

// v3.8：双击 .md 打开 —— 首启 argv / 已运行实例 argv 解析出的「待打开文件」暂存于此，
//   前端就绪后 take_pending_open() 拉取（首启场景：setup 阶段 emit 可能丢，靠拉取兜底）；
//   已运行实例场景由 single-instance 回调 emit("open-md") 即时推给前端（前端必已就绪）。
struct AppState {
    pending_open: Mutex<Option<String>>,
}

// 从 argv 里挑出第一个 .md/.markdown/.txt 路径（跳过 exe 自身——它不以这些后缀结尾）。
fn parse_open_arg<I: Iterator<Item = String>>(mut args: I) -> Option<String> {
    args.find(|a| {
        let l = a.to_lowercase();
        l.ends_with(".md") || l.ends_with(".markdown") || l.ends_with(".txt")
    })
}

#[tauri::command]
fn take_pending_open(state: tauri::State<AppState>) -> Option<String> {
    state.pending_open.lock().unwrap().take()
}

// v3.13.2：移动端入口宏。Android 的 Kotlin 侧 WryActivity.onCreate 会调
//   com.ruoyun.glean.poc.Rust.onCreate(...)（JNI external 方法），对应的
//   Java_<pkg>_Rust_onCreate 等符号**由这个属性宏生成**。缺了它，.so 里一个
//   JNI 导出都没有，启动时就是 java.lang.UnsatisfiedLinkError 直接闪退。
//   桌面端 cfg(mobile) 为假，宏不展开，行为零变化。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // v3.9.6：Rust panic 钩子 —— panic 现场写进 %TEMP%/excerpt-reader-diag.log。
    //   GUI 子系统（windows_subsystem="windows"）没有控制台，panic=abort 原本什么都不留，
    //   只有事件查看器里一条 0xC0000409；客户机再崩，打开日志文件就能看到 panic 消息与代码位置。
    //   注意：钩子里绝不能再 panic（写文件全部吞错），且进程随后 fail-fast 是预期行为。
    std::panic::set_hook(Box::new(|info| {
        use std::io::Write as _;
        let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "unknown panic payload".to_string()
        };
        let loc = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "<unknown>".to_string());
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let line = format!(
            "=== PANIC unix_ts={} / {} ===\n{}\n（进程将退出；更多线索看 Windows 事件查看器 → 应用程序日志）\n",
            ts, loc, msg
        );
        let p = std::env::temp_dir().join("excerpt-reader-diag.log");
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&p) {
            let _ = f.write_all(line.as_bytes());
        }
    }));
    // 首启携带的外部文件（双击 .md / 打开方式 / 拖到 exe 上）：先暂存，前端 ready 后拉取。
    let boot_pending = parse_open_arg(std::env::args());
    // v3.31.0 无头 MCP server：--glean-mcp 分流（对齐 Electron main.js HEADLESS_MCP 顶层分流）。
    //   无头实例 ① 不注册 single-instance（可与 GUI 并存，不抢单实例锁——Electron 同语义）
    //   ② 不建窗口（context.config_mut().app.windows.clear()）
    //   ③ build 后不进事件循环，主线程直接跑 stdin 循环，EOF 即退（退出码 0）。
    #[cfg(desktop)]
    let headless = std::env::args().any(|a| a == "--glean-mcp");
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState { pending_open: Mutex::new(boot_pending) });
    #[cfg(desktop)]
    let builder = if headless {
        builder
    } else {
        builder.plugin(single_instance_init(|app, argv, _cwd| {
            // 后续实例（应用已运行，用户又双击/拖入一个 .md）被拦截 → 转发给已运行实例。
            if let Some(p) = parse_open_arg(argv.into_iter()) {
                let state = app.state::<AppState>();
                *state.pending_open.lock().unwrap() = Some(p.clone());
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.emit("open-md", p.clone());
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        }))
    };
    let mut context = tauri::generate_context!();
    #[cfg(desktop)]
    if headless {
        // 无头：配置里的 main 窗口不建（setup 钩子按 config.windows.create 逐个创建）
        context.config_mut().app.windows.clear();
    }
    let app = builder
        .invoke_handler(tauri::generate_handler![
            // 设置 / 诊断
            commands::settings_get,
            commands::settings_set,
            commands::sync_config_get,
            commands::sync_config_set,
            commands::diag_append,
            // 窗口控制 / 全屏 / 标题栏 overlay
            commands::win_minimize,
            commands::win_maximize_restore,
            commands::win_close,
            commands::app_toggle_fullscreen,
            commands::app_titlebar_overlay,
            // 库管理
            commands::library_list,
            commands::library_add,
            commands::library_remove,
            commands::library_set_active,
            commands::library_rename,
            // 目录树 / 摘录列表 / 搜索 / 待办（纯文件 IO，不依赖 DB）
            commands::tree_list,
            commands::excerpts_list,
            commands::excerpts_search,
            commands::todo_scan,
            commands::todo_toggle,
            // 文件读写 / 创建 / 重命名 / 删除 / 移动
            commands::file_read,
            commands::file_preview,
            commands::file_write,
            commands::file_create,
            commands::file_rename,
            commands::file_delete,
            commands::file_move,
            // 日记 / 阅读背景
            commands::diary_ensure,
            commands::app_pick_background,
            // 模板（骨架版）
            commands::templates_list,
            commands::file_create_from_template,
            // 导出存档（渲染计算下沉前端，Rust 只存档）
            commands::export_save_text,
            commands::export_save_bytes,
            // 打开 / 目录选择
            commands::open_path,
            commands::open_external,
            commands::pick_directory,
            // 统计聚合（纯 Rust 派生索引）
            commands::stats_words_series,
            commands::stats_source_dist,
            commands::stats_todo_rate,
            commands::stats_overview,
            // 文档版本快照（纯文件 IO，零外部依赖；替代 history:*）
            commands::history_list,
            commands::history_read,
            commands::history_restore,
            commands::history_snapshot,
            // 固定工作台（8 通道，纯文件 IO；替代 workbench:*）
            commands::workbench_get,
            commands::workbench_set,
            commands::workbench_pick,
            commands::workbench_browse,
            commands::workbench_read,
            commands::workbench_write,
            commands::workbench_create,
            commands::workbench_reveal,
            // 自定义 Prompt 模板（3 通道，prompts.json）
            commands::prompts_list,
            commands::prompts_save,
            commands::prompts_delete,
            // AI 素材产出目录（3 通道，纯文件 IO；带 adapter 时 fail-closed）
            commands::storyboard_outputs,
            commands::storyboard_ensure_dir,
            commands::storyboard_open_output,
            // Office 只读导入 + md 导出（6 通道；OOXML 读写纯 Rust，zip 读 inflate / 写 store）
            commands::office_import,
            commands::office_convert,
            commands::office_open_external,
            commands::office_export,
            commands::office_preview,
            commands::office_clipboard_html,
            // 创作内核写侧（5 通道；设定卡升格/并入、大纲落成、关系图扫库、投稿出包）
            commands::novel_card_move,
            commands::novel_cards,
            commands::novel_outline_build,
            commands::novel_rel_scan,
            commands::novel_submission_packet,
            // SQLite 三件 → JSON 数据层（tasks/milestones 12 + exstore/collections 10 + cards 8）
            commands::tasks_list,
            commands::tasks_save,
            commands::tasks_remove,
            commands::tasks_toggle,
            commands::tasks_defer,
            commands::tasks_batch,
            commands::tasks_stats,
            commands::tasks_brief,
            commands::milestones_list,
            commands::milestones_create,
            commands::milestones_update,
            commands::milestones_remove,
            commands::exstore_list,
            commands::exstore_create,
            commands::exstore_update,
            commands::exstore_remove,
            commands::exstore_batch,
            commands::exstore_tag_rename,
            commands::collections_list,
            commands::collections_create,
            commands::collections_rename,
            commands::collections_remove,
            commands::cards_list,
            commands::cards_get,
            commands::cards_save,
            commands::cards_remove,
            commands::cards_rel_add,
            commands::cards_rel_remove,
            commands::cards_import_scan,
            commands::cards_layout,
            // v3.16.0 AI 核心 + 专家/技能迁移（10 通道；key 走 DPAPI，请求全在 Rust 侧）
            ai_migrate::ai_config_get,
            ai_migrate::ai_config_set,
            ai_migrate::ai_test,
            ai_migrate::ai_chat,
            ai_migrate::ai_abort,
            ai_migrate::ai_agents_list,
            ai_migrate::ai_agents_get,
            ai_migrate::ai_agents_reveal,
            ai_migrate::ai_agents_scaffold,
            ai_migrate::ai_agents_skill_write,
            // v3.17.0 第二批（ai_migrate2.rs）：会话 8 + 轨迹 2 + git 4 + 引用 2 + 多模态 2
            ai_migrate2::ai_session_list,
            ai_migrate2::ai_session_get,
            ai_migrate2::ai_session_save,
            ai_migrate2::ai_session_delete,
            ai_migrate2::ai_session_migrate,
            ai_migrate2::ai_session_clear,
            ai_migrate2::ai_session_stats,
            ai_migrate2::ai_session_title,
            ai_migrate2::ai_trace_list,
            ai_migrate2::ai_trace_export,
            ai_migrate2::git_status,
            ai_migrate2::git_commit,
            ai_migrate2::git_push,
            ai_migrate2::git_log,
            ai_migrate2::ai_refs_pick,
            ai_migrate2::ai_refs_read,
            ai_migrate2::ai_ocr,
            ai_migrate2::ai_image,
            // v3.19.0 第三批起手（tools_migrate.rs）：AI 工具元数据目录（问题清单 U-04）
            tools_migrate::ai_tools_catalog,
            // v3.22.0 审批链路（tools_approval.rs）：approve / detail 两通道
            tools_approval::ai_tool_approve,
            tools_approval::ai_tool_detail,
            // v3.24.0 第四批·上（assets_migrate.rs）：库内本地图 2 通道
            //   assets:save 粘贴图/AI 文生图落库（sha256 去重）/ assets:import 库内图读成 dataURL
            assets_migrate::assets_save,
            assets_migrate::assets_import,
            // v3.25.0 第四批·中（cloud_migrate.rs）：云端目录本地 6 通道
            //   catalog/entry 三层解析（内置+缓存+库内）/ reset 清缓存 / trust 快照 /
            //   disable 停用（免审降权）/ forget 撤销全部。
            // v3.26.0 第四批·下（cloud_migrate.rs）：sync（联网+ed25519 验签+审批闸）
            //   / enable（提权审批）—— 两通道必经审批闸门，fail-closed 绝不直连。
            cloud_migrate::cloud_catalog,
            cloud_migrate::cloud_entry,
            cloud_migrate::cloud_reset,
            cloud_migrate::cloud_trust,
            cloud_migrate::cloud_disable,
            cloud_migrate::cloud_forget,
            cloud_migrate::cloud_sync,
            cloud_migrate::cloud_enable,
            // v3.27.0 第五批·上（sync_migrate.rs）：同步配置面 + 凭据保险箱 6 通道
            //   命名 gitsync_ 前缀：sync_config_get/set 已被 v3.13.0 局域网随身同步占用
            sync_migrate::gitsync_config_get,
            sync_migrate::gitsync_config_set,
            sync_migrate::gitsync_token_set,
            sync_migrate::gitsync_token_clear,
            sync_migrate::gitsync_password_set,
            sync_migrate::gitsync_password_clear,
            // v3.28.0 第五批·下（sync_engine.rs）：sync 引擎收口——sync 家族 11/11
            //   test（REST 连通性）/ now（§5.1 状态机 + 4005 重试）/ status（展示性状态）/
            //   history（提交历史）/ conflict:resolve（冲突三选；无此通道 6001 即「入口断」）。
            //   架构拍板：统一系统 git CLI + 环境变量凭据注入（remote URL 恒净、凭据不进 .git/config）
            sync_engine::gitsync_test,
            sync_engine::gitsync_now,
            sync_engine::gitsync_status,
            sync_engine::gitsync_history,
            sync_engine::gitsync_conflict_resolve,
            // v3.29.0 图床 3 通道（uploadImage 2 + listImageRepo 1，迁移第六批·上）
            sync_engine::imageupload_file,
            sync_engine::imageupload_data,
            sync_engine::imagelist,
            // v3.30.0 scene 2 通道（迁移第六批·下·上）：scene:export / scene:import
            //   写动作必过审批闸（glean.scene_export / glean.scene_import）；
            //   导入先全量校验再一次性写 settings.userScenes；云端分支 fail-closed。
            scene_migrate::scene_export,
            scene_migrate::scene_import,
            // v3.31.0 迁移收官（ai_mcp_migrate.rs）：aiMcp 5 通道
            //   get（§6.2 视图）/ set（白名单 4 字段写 settings.mcpServer）/
            //   ensureShim（glean-mcp.cmd 生成，force 才覆盖）/ copyConfig（只回文本）/
            //   probe（子进程 --glean-mcp 真实 stdio 握手自检）
            ai_mcp_migrate::ai_mcp_server_get,
            ai_mcp_migrate::ai_mcp_server_set,
            ai_mcp_migrate::ai_mcp_server_ensure_shim,
            ai_mcp_migrate::ai_mcp_server_copy_config,
            ai_mcp_migrate::ai_mcp_server_probe,
            // v3.32.0 阅读会话指标（sessions_migrate.rs）：track 埋点落盘 / stats 聚合
            sessions_migrate::session_track,
            sessions_migrate::session_stats,
            // v3.33.0 年度阅读挑战：challenge 当年聚合派生 / challengeGoal 目标落盘
            sessions_migrate::session_challenge,
            sessions_migrate::session_challenge_goal,
            // v3.37.0 跨设备续读（reading_migrate.rs）：load 读回库内位置 / save 合并写一条
            reading_migrate::reading_load,
            reading_migrate::reading_save,
            // v3.39.0：划线库（全库高亮聚合，只读）
            marks_migrate::marks_list,
            // v3.49.0：划线批注（只写库内 .glean-marks/notes.json，正文不改）
            marks_migrate::marks_note_set,
            // v3.52.0 线索沉淀（收藏/改名/取消，只写库内 .glean-marks/threads.json）
            marks_migrate::marks_thread_set,
            // v3.54.0 回看账（漫游把这次真看过的批量上报，只写库内 .glean-marks/review.json）
            marks_migrate::marks_review_set,
            take_pending_open,
        ])
        .build(context)
        .expect("error while building Glean Tauri PoC");
    #[cfg(desktop)]
    if headless {
        // 主线程跑 stdio 循环直到 EOF（不进事件循环）；退出码即 run_headless 返回值
        // （exposed=false 拒服务 → 3；正常 EOF → 0）
        let code = mcp_server::run_headless(app.handle());
        app.cleanup_before_exit();
        std::process::exit(code);
    }
    app.run(|_app_handle: &tauri::AppHandle, _event| {});
}
