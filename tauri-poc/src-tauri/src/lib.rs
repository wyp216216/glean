mod commands;

// 生产迁移时，这里会引入更多模块：
//   mod db;          // rusqlite 数据层（替代 node-sqlite3-wasm 主进程侧）
//   mod fs_ops;      // 文件/目录读写（替代 main.js 的 fs 调用）
//   mod git_sync;    // 系统 git CLI 封装（替代 sync/gitcli.js 的 spawn）
//   mod mcp;         // 独立 MCP stdio 服务的重新落地方式
//   mod tray_menu;   // 托盘 / 菜单（替代 main.js 的 Menu/Notification）

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::settings_get,
            commands::settings_set,
            commands::pick_directory,
            commands::open_path,
            commands::open_external,
            commands::excerpts_list,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Glean Tauri PoC");
}
