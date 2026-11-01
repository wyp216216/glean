mod commands;

use std::sync::Mutex;
use tauri::Emitter;
use tauri::Manager;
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

pub fn run() {
    // 首启携带的外部文件（双击 .md / 打开方式 / 拖到 exe 上）：先暂存，前端 ready 后拉取。
    let boot_pending = parse_open_arg(std::env::args());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(single_instance_init(|app, argv, _cwd| {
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
        .manage(AppState { pending_open: Mutex::new(boot_pending) })
        .invoke_handler(tauri::generate_handler![
            // 设置 / 诊断
            commands::settings_get,
            commands::settings_set,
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
            take_pending_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Glean Tauri PoC");
}
