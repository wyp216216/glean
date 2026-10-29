mod commands;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Glean Tauri PoC");
}
