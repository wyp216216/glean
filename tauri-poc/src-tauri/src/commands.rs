use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// 应用配置目录（替代 Electron app.getPath('userData') / config）。
fn config_dir(app: &AppHandle) -> PathBuf {
    match app.path().app_config_dir() {
        Ok(dir) => dir,
        Err(_) => std::env::temp_dir().join("glean-poc"),
    }
}

// ------------------------------------------------------------------
// 1) 设置读写（替代 preload settings:get / settings:set + main.js fs）
//    证明：AppHandle 注入 + fs + JSON 持久化
// ------------------------------------------------------------------
#[tauri::command]
pub fn settings_get(_app: AppHandle, _args: Vec<Value>) -> Value {
    let dir = config_dir(&_app);
    let _ = fs::create_dir_all(&dir);
    let p = dir.join("settings.json");
    match fs::read_to_string(&p) {
        Ok(s) if !s.is_empty() => serde_json::from_str(&s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

#[tauri::command]
pub fn settings_set(app: AppHandle, args: Vec<Value>) -> Value {
    let dir = config_dir(&app);
    let _ = fs::create_dir_all(&dir);
    let patch = args.get(0).cloned().unwrap_or_else(|| json!({}));
    let p = dir.join("settings.json");
    let mut cur: Value = if p.exists() {
        serde_json::from_str(&fs::read_to_string(&p).unwrap_or_default()).unwrap_or_else(|_| json!({}))
    } else {
        json!({})
    };
    if let (Value::Object(c), Value::Object(pa)) = (&mut cur, &patch) {
        for (k, v) in pa {
            c.insert(k.clone(), v.clone());
        }
    }
    let _ = fs::write(&p, serde_json::to_string_pretty(&cur).unwrap_or_default());
    cur
}

// ------------------------------------------------------------------
// 2) 目录选择对话框（替代 main.js dialog.showOpenDialog / library:add）
//    证明：tauri-plugin-dialog 阻塞 API
// ------------------------------------------------------------------
#[tauri::command]
pub fn pick_directory(app: AppHandle, _args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    match app.dialog().file().blocking_pick_folder() {
        Some(p) => json!({ "path": p.to_string() }),
        None => json!(null),
    }
}

// ------------------------------------------------------------------
// 3) 打开文件 / 打开外部 URL（替代 main.js shell.openPath / shell.openExternal）
//    证明：tauri-plugin-shell open API
// ------------------------------------------------------------------
#[tauri::command]
pub fn open_path(app: AppHandle, args: Vec<Value>) -> Value {
    let path = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    open_target(&app, path)
}

#[tauri::command]
pub fn open_external(app: AppHandle, args: Vec<Value>) -> Value {
    let url = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    open_target(&app, url)
}

fn open_target(app: &AppHandle, target: String) -> Value {
    use tauri_plugin_opener::OpenerExt;
    let res = if target.starts_with("http://") || target.starts_with("https://") {
        app.opener().open_url(target, None::<String>)
    } else {
        app.opener().open_path(target, None::<String>)
    };
    match res {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

// ------------------------------------------------------------------
// 4) 摘录列表（DB 操作）—— 迁移面里最重的一项
//    默认（feature 关闭）：返回桩，证明「FS 支撑的结构化数据命令」模式。
//    生产（--features real-db）：rusqlite 接管，等价于 db/db.js 的 node-sqlite3-wasm。
// ------------------------------------------------------------------
#[tauri::command]
pub fn excerpts_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let db_path = config_dir(&app).join("glean-poc.db");
    #[cfg(feature = "real-db")]
    {
        list_excerpts_sqlite(&db_path)
    }
    #[cfg(not(feature = "real-db"))]
    {
        if !db_path.exists() {
            return json!({
                "rows": [],
                "note": "spike-stub: 启用 --features real-db（需 C 工具链）即走 rusqlite 真实路径"
            });
        }
        json!({ "rows": [], "path": db_path.to_string_lossy() })
    }
}

#[cfg(feature = "real-db")]
fn list_excerpts_sqlite(db_path: &std::path::Path) -> Value {
    use rusqlite::Connection;
    let conn = match Connection::open(db_path) {
        Ok(c) => c,
        Err(e) => return json!({ "error": e.to_string() }),
    };
    let mut stmt = match conn.prepare(
        "SELECT id, title, updated_at FROM excerpts ORDER BY updated_at DESC LIMIT 50",
    ) {
        Ok(s) => s,
        Err(e) => return json!({ "error": e.to_string() }),
    };
    let rows = match stmt.query_map([], |r| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "title": r.get::<_, String>(1)?,
            "updated_at": r.get::<_, i64>(2)?,
        }))
    }) {
        Ok(r) => r,
        Err(e) => return json!({ "error": e.to_string() }),
    };
    let mut out = Vec::new();
    for row in rows.flatten() {
        out.push(row);
    }
    json!({ "rows": out })
}
