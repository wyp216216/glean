// Tauri 迁移：基础面 command 全量落地（替代 main.js 的 36 个顶层 ipcMain.handle 中
// 「不依赖 JS 模块引擎 / 不依赖 Electron 专有渲染（BrowserWindow printToPDF）」的子集）。
//
// 架构决策（与 Electron 版的关键差异）：
//   · 渲染计算（marked/katex/highlight 的 Markdown 渲染、export:html 的 body 拼装）下沉前端 WebView，
//     不再由 Rust 主进程做——Tauri 的 renderer 就是 WebView，这是标准薄后端模式。
//   · 仅 IO / 窗口控制 / 对话框 / DB 聚合 / 子进程 留在 Rust。
//   · stats:* 与 DB 索引层依赖 SQLite（rusqlite），需 C 工具链，故放在 #[cfg(feature="real-db")] 隔离，
//     默认纯 Rust 编译可过；启用 --features real-db 后在你机器出包验证。
//
// 全部 command 统一约定：前端 bridge 以 `{ args: [...] }` 透传位置参数（与 Electron preload 一致），
//   Rust 侧从 `args: Vec<Value>` 按下标取参，避免逐个命名导致的迁移漂移。

use base64::Engine as _;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

// =====================================================================
// 通用：配置目录 / settings 持久化 / 路径收口
// =====================================================================
fn config_dir(app: &AppHandle) -> PathBuf {
    match app.path().app_config_dir() {
        Ok(dir) => dir,
        Err(_) => std::env::temp_dir().join("glean-tauri"),
    }
}

fn settings_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("settings.json")
}

fn load_settings(app: &AppHandle) -> Value {
    let p = settings_path(app);
    match fs::read_to_string(&p) {
        Ok(s) if !s.is_empty() => serde_json::from_str(&s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

fn save_settings(app: &AppHandle, v: &Value) {
    let dir = config_dir(app);
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(settings_path(app), serde_json::to_string_pretty(v).unwrap_or_default());
}

// 路径收口：root 为库根，rel 为相对路径；越界一律拒（对齐 main.js safeJoin）。
fn safe_join(root: &str, rel: &str) -> Result<PathBuf, String> {
    let base = Path::new(root).canonicalize().unwrap_or_else(|_| PathBuf::from(root));
    let full = if rel.is_empty() {
        base.clone()
    } else {
        base.join(rel)
    };
    let full = full.clean();
    if full != base && !full.starts_with(base.join("")) {
        return Err("路径越界，已拒绝".into());
    }
    Ok(full)
}

// Path 清洗（折叠 ./ 与 ../），不依赖 unstable clean。
trait Clean {
    fn clean(&self) -> PathBuf;
}
impl Clean for PathBuf {
    fn clean(&self) -> PathBuf {
        let mut out: PathBuf = PathBuf::new();
        for comp in self.components() {
            use std::path::Component::*;
            match comp {
                CurDir => {}
                ParentDir => {
                    if !out.pop() {
                        out.push("..");
                    }
                }
                Normal(c) => out.push(c),
                RootDir => out.push("/"),
                Prefix(p) => out.push(p.as_os_str()),
            }
        }
        out
    }
}

fn to_rel(root: &str, abs: &Path) -> String {
    let base = Path::new(root);
    abs.strip_prefix(base).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default()
}

fn active_lib(app: &AppHandle) -> Option<Value> {
    let s = load_settings(app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let active_id = s.get("activeLibraryId").and_then(|v| v.as_str()).unwrap_or("");
    libs.into_iter().find(|l| l.get("id").and_then(|v| v.as_str()) == Some(active_id))
}

fn find_lib(app: &AppHandle, id: &str) -> Option<Value> {
    let s = load_settings(app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    libs.into_iter().find(|l| l.get("id").and_then(|v| v.as_str()) == Some(id))
}

fn lib_path_of(lib: &Value) -> Option<String> {
    lib.get("path").and_then(|v| v.as_str()).map(|s| s.to_string())
}

// =====================================================================
// 窗口控制 + 全屏 + 标题栏 overlay（替代 win:* / app:toggle-fullscreen / app:titlebar-overlay）
// =====================================================================
fn main_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("main")
}

#[tauri::command]
pub fn win_minimize(app: AppHandle, _args: Vec<Value>) -> Value {
    if let Some(w) = main_window(&app) {
        let _ = w.minimize();
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn win_maximize_restore(app: AppHandle, _args: Vec<Value>) -> Value {
    if let Some(w) = main_window(&app) {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn win_close(app: AppHandle, _args: Vec<Value>) -> Value {
    if let Some(w) = main_window(&app) {
        let _ = w.close();
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn app_toggle_fullscreen(app: AppHandle, _args: Vec<Value>) -> Value {
    if let Some(w) = main_window(&app) {
        let fs = !w.is_fullscreen().unwrap_or(false);
        let _ = w.set_fullscreen(fs);
        return json!({ "ok": true, "fullscreen": fs });
    }
    json!({ "ok": false })
}

// V3.6 R5：titleBarOverlay 已退役，Tauri 下自绘标题栏由前端 .win-controls 接管；
// 本通道保留为 no-op（渲染层不再消费，老探针兼容）。
#[tauri::command]
pub fn app_titlebar_overlay(_app: AppHandle, _args: Vec<Value>) -> Value {
    json!({ "ok": false, "note": "titleBarOverlay 在 Tauri 下由前端自绘标题栏接管" })
}

// =====================================================================
// 设置读写（替代 settings:get / settings:set）
// =====================================================================
#[tauri::command]
pub fn settings_get(app: AppHandle, _args: Vec<Value>) -> Value {
    load_settings(&app)
}

#[tauri::command]
pub fn settings_set(app: AppHandle, args: Vec<Value>) -> Value {
    let mut cur = load_settings(&app);
    if let (Value::Object(c), Some(Value::Object(pa))) = (&mut cur, args.get(0)) {
        for (k, v) in pa {
            c.insert(k.clone(), v.clone());
        }
    }
    save_settings(&app, &cur);
    cur
}

// 诊断回传（替代 diag:append）
#[tauri::command]
pub fn diag_append(_app: AppHandle, args: Vec<Value>) -> Value {
    let kind = args.get(0).and_then(|v| v.as_str()).unwrap_or("");
    let detail = args.get(1).and_then(|v| v.as_str()).unwrap_or("");
    eprintln!("[glean-renderer {}] {}", kind, detail);
    json!(true)
}

// =====================================================================
// 库管理（替代 library:*）
// =====================================================================
const LIB_SCENE_KEYS: [&str; 6] = ["daily", "collect", "office", "project", "conference", "write"];

fn scene_projection(scene: Option<&str>) -> (String, bool) {
    match scene {
        Some(s) if LIB_SCENE_KEYS.contains(&s) => (s.to_string(), true),
        _ => ("daily".to_string(), false),
    }
}

#[tauri::command]
pub fn library_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let s = load_settings(&app);
    let libs = s.get("libraries").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let active_id = s.get("activeLibraryId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let libraries: Vec<Value> = libs
        .iter()
        .map(|l| {
            let path = lib_path_of(l).unwrap_or_default();
            let scene_raw = l.get("scene").and_then(|v| v.as_str());
            let (scene, declared) = scene_projection(scene_raw);
            json!({
                "id": l.get("id"),
                "name": l.get("name"),
                "path": path,
                "exists": Path::new(&path).exists(),
                "scene": scene,
                "sceneDeclared": declared,
            })
        })
        .collect();
    json!({ "libraries": libraries, "activeId": active_id })
}

#[tauri::command]
pub fn library_add(app: AppHandle, args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let mut s = load_settings(&app);
    let libs = s.get("libraries").cloned().unwrap_or_else(|| json!([]));
    let mut libs_arr = libs.as_array().cloned().unwrap_or_default();

    // 分支 A：{ create: { parentPath?, name, scene? } }（对齐 main.js create 分支）
    if let Some(Value::Object(o)) = args.get(0) {
        if let Some(Value::Object(c)) = o.get("create") {
            let name = c.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            if name.is_empty() {
                return json!({ "ok": false, "error": "名称不能为空" });
            }
            if name.contains('\\') || name.contains('/') {
                return json!({ "ok": false, "error": "名称不能含 \\ /" });
            }
            let parent = c
                .get("parentPath")
                .and_then(|v| v.as_str())
                .filter(|p| !p.trim().is_empty())
                .map(|p| p.to_string())
                .or_else(|| active_lib(&app).and_then(|l| lib_path_of(&l)).map(|p| Path::new(&p).parent().map(|x| x.to_string_lossy().to_string()).unwrap_or_default()))
                .unwrap_or_else(|| config_dir(&app).join("libraries").to_string_lossy().to_string());
            let target = Path::new(&parent).join(&name);
            // 重名则复用
            for l in &libs_arr {
                if let Some(p) = lib_path_of(l) {
                    if Path::new(&p).canonicalize().unwrap_or_default() == target.canonicalize().unwrap_or_default() {
                        s["activeLibraryId"] = l.get("id").cloned().unwrap_or(Value::Null);
                        save_settings(&app, &s);
                        return json!({ "ok": true, "activeId": l.get("id"), "reused": true });
                    }
                }
            }
            let _ = fs::create_dir_all(&target);
            write_lib_skeleton(&target);
            let scene = c
                .get("scene")
                .and_then(|v| v.as_str())
                .filter(|s| LIB_SCENE_KEYS.contains(s))
                .unwrap_or("daily");
            let id = format!("lib-{}", now_ms());
            libs_arr.push(json!({
                "id": id, "name": name, "path": target.to_string_lossy(),
                "scene": scene, "sceneDeclared": LIB_SCENE_KEYS.contains(&scene),
            }));
            s["libraries"] = Value::Array(libs_arr);
            s["activeLibraryId"] = Value::String(id.clone());
            save_settings(&app, &s);
            return json!({ "ok": true, "activeId": id, "created": true });
        }
    }

    // 分支 B：弹目录选择器（对齐 main.js 零参路径）
    if let Some(p) = app.dialog().file().blocking_pick_folder() {
        let picked = p.to_string();
        for l in &libs_arr {
            if let Some(pp) = lib_path_of(l) {
                if Path::new(&pp).canonicalize().unwrap_or_default() == Path::new(&picked).canonicalize().unwrap_or_default() {
                    s["activeLibraryId"] = l.get("id").cloned().unwrap_or(Value::Null);
                    save_settings(&app, &s);
                    return json!({ "ok": true, "activeId": l.get("id"), "reused": true });
                }
            }
        }
        let id = format!("lib-{}", now_ms());
        libs_arr.push(json!({ "id": id, "name": Path::new(&picked).file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(), "path": picked }));
        s["libraries"] = Value::Array(libs_arr);
        s["activeLibraryId"] = Value::String(id.clone());
        save_settings(&app, &s);
        return json!({ "ok": true, "activeId": id });
    }
    json!({ "ok": false, "canceled": true })
}

#[tauri::command]
pub fn library_remove(app: AppHandle, args: Vec<Value>) -> Value {
    let mut s = load_settings(&app);
    let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let libs = s.get("libraries").cloned().unwrap_or_else(|| json!([]));
    let arr = libs.as_array().cloned().unwrap_or_default();
    let kept: Vec<Value> = arr.into_iter().filter(|l| l.get("id").and_then(|v| v.as_str()) != Some(&id)).collect();
    s["libraries"] = Value::Array(kept.clone());
    if s.get("activeLibraryId").and_then(|v| v.as_str()) == Some(&id) {
        s["activeLibraryId"] = kept.first().and_then(|l| l.get("id").cloned()).unwrap_or(Value::Null);
    }
    save_settings(&app, &s);
    json!({ "activeId": s.get("activeLibraryId") })
}

#[tauri::command]
pub fn library_set_active(app: AppHandle, args: Vec<Value>) -> Value {
    let mut s = load_settings(&app);
    let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if find_lib(&app, &id).is_some() {
        s["activeLibraryId"] = Value::String(id);
        save_settings(&app, &s);
    }
    json!({ "activeId": s.get("activeLibraryId") })
}

#[tauri::command]
pub fn library_rename(app: AppHandle, args: Vec<Value>) -> Value {
    let mut s = load_settings(&app);
    let id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = args.get(1).and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if !name.is_empty() {
        if let Some(Value::Array(libs)) = s.get_mut("libraries") {
            for l in libs.iter_mut() {
                if l.get("id").and_then(|v| v.as_str()) == Some(&id) {
                    l["name"] = Value::String(name.clone());
                }
            }
        }
        save_settings(&app, &s);
    }
    json!({ "ok": true })
}

fn write_lib_skeleton(dir: &Path) {
    for (nm, content) in [("作品.md", "# 作品\n\n"), ("大纲.md", "# 大纲\n\n"), ("设定.md", "# 设定\n\n")] {
        let _ = fs::write(dir.join(nm), content);
    }
    let _ = fs::create_dir_all(dir.join("正文"));
    let _ = fs::create_dir_all(dir.join("glean-ai"));
    let _ = fs::write(dir.join("glean-ai").join("README.md"), "# glean-ai\n\n本目录存放 AI 代理与技能。\n");
}

fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

// =====================================================================
// 目录树扫描 + 列表（替代 tree:list / excerpts:list）
// 纯文件系统，不依赖 DB（与 main.js 一致：excerpts:list 读文件元信息，DB 只加速聚合）。
// =====================================================================
const SKIP_DIRS: [&str; 5] = ["node_modules", ".git", ".workbuddy", "$RECYCLE.BIN", "投稿"];
const MAX_SCAN_DEPTH: u32 = 8;

fn is_text_ext(name: &str) -> bool {
    let n = name.to_lowercase();
    n.ends_with(".md") || n.ends_with(".markdown") || n.ends_with(".txt")
}
fn is_binary_ext(name: &str) -> bool {
    let n = name.to_lowercase();
    n.ends_with(".pdf")
        || matches!(n.as_str(), x if x.ends_with(".png") || x.ends_with(".jpg") || x.ends_with(".jpeg") || x.ends_with(".gif") || x.ends_with(".webp") || x.ends_with(".bmp") || x.ends_with(".avif") || x.ends_with(".svg") || x.ends_with(".ico"))
        || matches!(n.as_str(), x if x.ends_with(".docx") || x.ends_with(".xlsx") || x.ends_with(".pptx") || x.ends_with(".doc") || x.ends_with(".xls") || x.ends_with(".ppt"))
}

fn parse_file_name(name: &str) -> Option<(String, String)> {
    let n = name.trim_end_matches(".md");
    let caps = regex::Regex::new(r"^(\d{4}-\d{2}-\d{2})_(.+)$").ok()?;
    caps.captures(n).map(|c| (c[1].to_string(), c[2].to_string()))
}

fn scan_tree(root: &Path, rel: &str, depth: u32) -> Vec<Value> {
    let abs = if rel.is_empty() { root.to_path_buf() } else { root.join(rel) };
    let entries = match fs::read_dir(&abs) {
        Ok(e) => e,
        Err(_) => return vec![],
    };
    let mut dirs = vec![];
    let mut files = vec![];
    for ent in entries.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let child_rel = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
        let ftype = match ent.file_type() {
            Ok(t) => t,
            Err(_) => continue,
        };
        if ftype.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            let children = if depth < MAX_SCAN_DEPTH { scan_tree(root, &child_rel, depth + 1) } else { vec![] };
            dirs.push(json!({ "kind": "dir", "name": name, "rel": child_rel, "children": children }));
        } else if is_text_ext(&name) {
            let stat = ent.metadata().ok();
            let (date, title) = parse_file_name(&name).unwrap_or_else(|| ("".into(), name.replace(".md", "")));
            files.push(json!({
                "kind": "file", "name": name, "rel": child_rel,
                "size": stat.as_ref().map(|m| m.len()).unwrap_or(0),
                "mtime": stat.map(|m| m.modified().map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0)).unwrap_or(0.0),
                "date": date, "title": title, "binary": false
            }));
        } else if is_binary_ext(&name) {
            let stat = ent.metadata().ok();
            files.push(json!({
                "kind": "file", "name": name, "rel": child_rel,
                "size": stat.as_ref().map(|m| m.len()).unwrap_or(0),
                "mtime": stat.map(|m| m.modified().map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0)).unwrap_or(0.0),
                "date": "", "title": name, "binary": true
            }));
        }
    }
    dirs.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    files.sort_by(|a, b| {
        let da = a["date"].as_str().unwrap_or("");
        let db = b["date"].as_str().unwrap_or("");
        if !da.is_empty() && !db.is_empty() {
            return db.cmp(da);
        }
        if da.is_empty() != db.is_empty() {
            return if da.is_empty() { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Less };
        }
        a["name"].as_str().cmp(&b["name"].as_str())
    });
    let mut out = dirs;
    out.extend(files);
    out
}

fn flatten(nodes: &[Value], dir_rel: &str) -> Vec<Value> {
    let mut out = vec![];
    for n in nodes {
        if n["kind"].as_str() == Some("file") {
            let mut m = n.clone();
            m["dirRel"] = Value::String(dir_rel.to_string());
            out.push(m);
        } else if let Some(children) = n["children"].as_array() {
            let rel = n["rel"].as_str().unwrap_or("");
            out.extend(flatten(children, rel));
        }
    }
    out
}

#[tauri::command]
pub fn tree_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "library": null, "tree": [], "flat": [] }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "library": null, "tree": [], "flat": [] }),
    };
    if !Path::new(&path).exists() {
        return json!({ "library": json!({"id": lib.get("id"), "name": lib.get("name"), "path": path, "exists": false}), "tree": [], "flat": [] });
    }
    let tree = scan_tree(Path::new(&path), "", 0);
    json!({
        "library": json!({"id": lib.get("id"), "name": lib.get("name"), "path": path, "exists": true}),
        "tree": tree,
        "flat": flatten(&tree, "")
    })
}

fn parse_author(raw: &str) -> String {
    regex::Regex::new(r"\*\*作者：\*\*\s*(.+)")
        .ok()
        .and_then(|re| re.captures(&raw[..raw.len().min(600)]))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_default()
}

fn parse_tags(raw: &str) -> Vec<String> {
    if let Some(c) = regex::Regex::new(r"\*\*标签：\*\*\s*(.+)")
        .ok()
        .and_then(|re| re.captures(&raw[..raw.len().min(600)]))
        .and_then(|c| c.get(1))
    {
        return c
            .as_str()
            .split(|c| matches!(c, '、' | ',' | '，' | ';' | '；'))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .take(10)
            .collect();
    }
    vec![]
}

fn parse_book_title(raw: &str) -> String {
    regex::Regex::new(r"\*\*书名：\*\*\s*(.+)")
        .ok()
        .and_then(|re| re.captures(&raw[..raw.len().min(600)]))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_default()
}

fn classify_type(author: &str) -> String {
    if author.is_empty() {
        return "".to_string();
    }
    if author.chars().any(|c| c.is_ascii_alphabetic()) {
        return "中外文学经典".to_string();
    }
    let foreign = ["奥地利", "法国", "美国", "英国", "爱尔兰", "黎巴嫩", "印度", "德国", "俄国", "俄罗斯", "意大利", "西班牙", "日本", "挪威", "丹麦", "捷克", "匈牙利", "波兰", "阿根廷", "哥伦比亚"];
    if foreign.iter().any(|k| author.contains(k)) {
        return "中外文学经典".to_string();
    }
    let classical = ["唐", "宋", "元", "明", "清", "战国", "先秦", "五代", "南北朝", "汉", "魏", "晋", "唐宋八大家", "北宋", "南宋", "唐代", "元代", "明末", "清末", "元曲", "《诗经》"];
    if classical.iter().any(|k| author.contains(k)) {
        return "古典诗词文赋".to_string();
    }
    "现代散文随笔".to_string()
}

#[tauri::command]
pub fn excerpts_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "dir": null, "items": [] }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "dir": null, "items": [] }),
    };
    if !Path::new(&path).exists() {
        return json!({ "dir": Value::Null, "items": [] });
    }
    let tree = scan_tree(Path::new(&path), "", 0);
    let flat = flatten(&tree, "");
    let items: Vec<Value> = flat
        .iter()
        .filter(|f| f["binary"].as_bool() != Some(true))
        .map(|f| {
            let rel = f["rel"].as_str().unwrap_or("").to_string();
            let abs = Path::new(&path).join(&rel);
            let raw = fs::read_to_string(&abs).unwrap_or_default();
            let author = parse_author(&raw);
            let tags = parse_tags(&raw);
            let book = parse_book_title(&raw);
            let words = raw.chars().filter(|c| !c.is_whitespace()).count();
            let title = f["title"].as_str().unwrap_or("").to_string();
            let date = f["date"].as_str().unwrap_or("").to_string();
            let r#type = if !tags.is_empty() {
                tags[0].clone()
            } else {
                classify_type(&author)
            };
            json!({
                "file": rel, "name": f["name"], "dirRel": f["dirRel"], "date": date, "title": title,
                "binary": false, "author": author, "book": book, "tags": tags, "words": words, "type": r#type
            })
        })
        .collect();
    json!({ "dir": path, "items": items })
}

// =====================================================================
// 全文搜索（替代 excerpts:search）—— 纯文件正则扫描，不依赖 DB
// =====================================================================
#[tauri::command]
pub fn excerpts_search(app: AppHandle, args: Vec<Value>) -> Value {
    let q = args.get(0).cloned().unwrap_or(Value::Null);
    let (kw, use_re, flags) = if let Value::Object(o) = &q {
        (
            o.get("kw").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            o.get("regex").and_then(|v| v.as_bool()).unwrap_or(false),
            o.get("flags").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        )
    } else {
        (q.as_str().unwrap_or("").to_string(), false, "gi".to_string())
    };
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!([]),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!([]),
    };
    if kw.is_empty() || !Path::new(&path).exists() {
        return json!([]);
    }
    if kw.len() > 200 {
        return json!({ "error": "BAD_QUERY: 关键词/正则过长（上限 200 字符）" });
    }
    let mut pattern = if use_re {
        kw.clone()
    } else {
        regex::escape(&kw)
    };
    let mut inline = String::new();
    if flags.contains('i') {
        inline.push('i');
    }
    if flags.contains('s') {
        inline.push('s');
    }
    if flags.contains('m') {
        inline.push('m');
    }
    if !inline.is_empty() {
        pattern = format!("(?{}){}", inline, pattern);
    }
    let re = match regex::Regex::new(&pattern) {
        Ok(r) => r,
        Err(e) => return json!({ "error": format!("BAD_REGEX: {}", e) }),
    };
    let tree = scan_tree(Path::new(&path), "", 0);
    let flat = flatten(&tree, "");
    let mut out = vec![];
    let mut hit_total = 0usize;
    let max_files = 60;
    let max_per_file = 200;
    let max_hits = 1000;
    let ctx = 30;
    for f in &flat {
        if f["binary"].as_bool() == Some(true) {
            continue;
        }
        let rel = f["rel"].as_str().unwrap_or("").to_string();
        let abs = Path::new(&path).join(&rel);
        let raw = match fs::read_to_string(&abs) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let mtime = f["mtime"].as_f64().unwrap_or(0.0);
        let mut snippets = vec![];
        let mut count = 0usize;
        let mut truncated = false;
        let mut cur_line = 1usize;
        let mut scanned = 0usize;
        for m in re.find_iter(&raw) {
            while scanned < m.start() {
                if raw.as_bytes()[scanned] == b'\n' {
                    cur_line += 1;
                }
                scanned += 1;
            }
            count += 1;
            if snippets.len() < max_per_file {
                let s = m.start();
                let e = m.end();
                snippets.push(json!({
                    "line": cur_line, "index": s, "length": e - s, "text": &raw[s..e],
                    "before": raw[s.saturating_sub(ctx)..s].split_whitespace().collect::<Vec<_>>().join(" "),
                    "after": raw[e..(e + ctx).min(raw.len())].split_whitespace().collect::<Vec<_>>().join(" ")
                }));
            } else {
                truncated = true;
            }
            if count >= 5000 {
                truncated = true;
                break;
            }
        }
        if count == 0 {
            continue;
        }
        let first = &snippets[0];
        out.push(json!({
            "file": rel, "title": f["title"], "date": f["date"], "mtime": mtime,
            "snippet": format!("{}{}{}", first["before"].as_str().unwrap_or(""), first["text"].as_str().unwrap_or(""), first["after"].as_str().unwrap_or("")).trim(),
            "matchCount": count, "snippets": snippets, "truncated": truncated
        }));
        hit_total += count;
        if out.len() >= max_files || hit_total >= max_hits {
            break;
        }
    }
    Value::Array(out)
}

// =====================================================================
// 待办扫描 + 勾选回写（替代 todo:scan / todo:toggle）—— 纯文件解析
// =====================================================================
fn scan_checkbox_lines(raw: &str) -> Vec<Value> {
    let all: Vec<&str> = raw.split('\n').collect();
    let todo_re = regex::Regex::new(r"^\s*[-*]\s+\[( |x|X)\]\s+").unwrap();
    let head_re = regex::Regex::new(r"^(#{1,6})\s*").unwrap();
    let section_re = regex::Regex::new(r"^#{1,6}\s*(待办|待办事项|Action|TODO)").unwrap();
    let task_re = regex::Regex::new(r"^#{1,6}\s*(任务|任务清单|Task|Tasks)").unwrap();
    let due_re = regex::Regex::new(r"截止\s*(\d{4}-\d{2}-\d{2})").unwrap();
    let mention_re = regex::Regex::new(r"@([^\s@，。、,;；]+)").unwrap();
    let mut hits = vec![];
    let mut people = vec![];
    let mut seen = std::collections::HashSet::new();
    let mut in_section = false;
    let mut section_level = 0u32;
    let mut in_task = false;
    let mut task_level = 0u32;
    let mut fence = false;
    for (i, ln) in all.iter().enumerate() {
        if regex::Regex::new(r"^\s*(```|~~~)").unwrap().is_match(ln) {
            fence = !fence;
        }
        if !fence {
            if let Some(h) = head_re.captures(ln) {
                let lv = h[1].len() as u32;
                if section_re.is_match(ln) {
                    in_section = true;
                    section_level = lv;
                } else if in_section && lv <= section_level {
                    in_section = false;
                }
                if task_re.is_match(ln) {
                    in_task = true;
                    task_level = lv;
                } else if in_task && lv <= task_level {
                    in_task = false;
                }
                continue;
            }
        }
        let mm = match todo_re.captures(ln) {
            Some(m) => m,
            None => continue,
        };
        let text = todo_re.replace(ln, "");
        let done = mm[1].to_lowercase() == "x";
        let scope = if in_task {
            "plan_task"
        } else if in_section {
            "meeting_todo_section"
        } else {
            "body"
        };
        let due = due_re.captures(&text).map(|c| c[1].to_string());
        hits.push(json!({ "line": i + 1, "text": text, "done": done, "scope": scope, "dueDate": due }));
        for m in mention_re.captures_iter(&text) {
            let who = m[1].trim().to_string();
            if !who.is_empty() && seen.insert(who.clone()) {
                people.push(who);
            }
        }
    }
    hits
}

#[tauri::command]
pub fn todo_scan(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let lib = if let Value::Object(o) = &a {
        if let Some(lid) = o.get("libraryId").and_then(|v| v.as_str()) {
            find_lib(&app, lid)
        } else {
            active_lib(&app)
        }
    } else {
        active_lib(&app)
    };
    let lib = match lib {
        Some(l) => l,
        None => return json!({ "items": [], "scannedFiles": 0, "durationMs": 0, "truncated": false }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "items": [], "scannedFiles": 0, "durationMs": 0, "truncated": false }),
    };
    if !Path::new(&path).exists() {
        return json!({ "items": [], "scannedFiles": 0, "durationMs": 0, "truncated": false });
    }
    let tree = scan_tree(Path::new(&path), "", 0);
    let flat = flatten(&tree, "");
    let mut items = vec![];
    let mut truncated = false;
    for f in &flat {
        if f["binary"].as_bool() == Some(true) {
            continue;
        }
        let rel = f["rel"].as_str().unwrap_or("").to_string();
        let abs = Path::new(&path).join(&rel);
        let raw = match fs::read_to_string(&abs) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let file_title = regex::Regex::new(r"^\s*#\s+(.+)")
            .ok()
            .and_then(|re| re.captures(&raw[..raw.len().min(400)]))
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().trim().to_string())
            .unwrap_or_else(|| f["name"].as_str().unwrap_or("").replace(".md", ""));
        let lines = scan_checkbox_lines(&raw);
        if lines.is_empty() {
            continue;
        }
        for it in &lines {
            if items.len() >= 2000 {
                truncated = true;
                break;
            }
            items.push(json!({
                "rel": rel, "line": it["line"], "text": it["text"], "done": it["done"],
                "scope": it["scope"], "dueDate": it["dueDate"], "fileTitle": file_title,
                "mtime": f["mtime"]
            }));
        }
        if truncated {
            break;
        }
    }
    json!({ "items": items, "scannedFiles": flat.len(), "durationMs": 0, "truncated": truncated })
}

#[tauri::command]
pub fn todo_toggle(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let (rel, line, done, text, _mtime) = if let Value::Object(o) = &a {
        (
            o.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            o.get("line").and_then(|v| v.as_i64()).unwrap_or(0) as usize,
            o.get("done").and_then(|v| v.as_bool()).unwrap_or(false),
            o.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            o.get("mtime").and_then(|v| v.as_f64()).unwrap_or(0.0),
        )
    } else {
        return json!({ "ok": false, "error": "IO" });
    };
    let lib = active_lib(&app);
    let path = match lib.as_ref().and_then(lib_path_of) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "IO" }),
    };
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(_) => return json!({ "ok": false, "error": "IO" }),
    };
    if !abs.exists() {
        return json!({ "ok": false, "error": "IO" });
    }
    let raw = match fs::read_to_string(&abs) {
        Ok(r) => r,
        Err(_) => return json!({ "ok": false, "error": "IO" }),
    };
    let todo_re = regex::Regex::new(r"^\s*[-*]\s+\[( |x|X)\]\s+").unwrap();
    let mut lines: Vec<String> = raw.split('\n').map(|s| s.to_string()).collect();
    let target0 = line.saturating_sub(1);
    let strip: Box<dyn Fn(&str) -> String> = Box::new(|s: &str| todo_re.replace(s, "").to_string());
    let idx: i64;
    if target0 < lines.len() && todo_re.is_match(&lines[target0]) && strip(&lines[target0]) == text {
        idx = target0 as i64;
    } else {
        let lo = target0.saturating_sub(5);
        let hi = (target0 + 5).min(lines.len().saturating_sub(1));
        let mut found = vec![];
        for i in lo..=hi {
            if todo_re.is_match(&lines[i]) && strip(&lines[i]) == text {
                found.push(i);
            }
        }
        if found.len() == 1 {
            idx = found[0] as i64;
        } else {
            return json!({ "ok": false, "error": "LINE_MOVED", "mtime": 0 });
        }
    }
    if idx < 0 {
        return json!({ "ok": false, "error": "IO" });
    }
    let i = idx as usize;
    lines[i] = regex::Regex::new(r"\[( |x|X)\]").unwrap().replace(&lines[i], if done { "[x]" } else { "[ ]" }).to_string();
    if fs::write(&abs, lines.join("\n")).is_err() {
        return json!({ "ok": false, "error": "IO" });
    }
    let mtime_after = fs::metadata(&abs).ok().and_then(|m| m.modified().ok()).map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0);
    json!({ "ok": true, "line": i + 1, "mtime": mtime_after, "mtimeChanged": false, "statsDelta": null })
}

// =====================================================================
// 文件读写 / 创建 / 重命名 / 删除 / 移动（替代 file:*）
// 注意：file:read / file:preview 仅返回原文 raw；Markdown 渲染（marked/katex/highlight）
//   下沉前端 WebView（见 README「架构决策」）。返回 docKind + mtime 供前端渲染。
// =====================================================================
fn validate_name(name: &str) -> Result<String, String> {
    let n = name.trim();
    if n.is_empty() {
        return Err("名称不能为空".into());
    }
    if n.contains('\\') || n.contains('/') || n.contains(':') || n.contains('*') || n.contains('?') || n.contains('"') || n.contains('<') || n.contains('>') || n.contains('|') {
        return Err("名称不能含 \\ / : * ? \" < > |".into());
    }
    if n == "." || n == ".." {
        return Err("名称不合法".into());
    }
    Ok(n.to_string())
}

#[tauri::command]
pub fn file_read(app: AppHandle, args: Vec<Value>) -> Value {
    let rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !abs.exists() {
        return json!({ "ok": false, "error": "文件不存在" });
    }
    let raw = match fs::read_to_string(&abs) {
        Ok(r) => r,
        Err(e) => return json!({ "ok": false, "error": e.to_string() }),
    };
    let mtime = fs::metadata(&abs).ok().and_then(|m| m.modified().ok()).map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0);
    let is_txt = rel.to_lowercase().ends_with(".txt");
    json!({ "ok": true, "raw": raw, "html": "", "docKind": if is_txt { "txt" } else { "md" }, "mtime": mtime, "rel": rel })
}

#[tauri::command]
pub fn file_preview(_app: AppHandle, args: Vec<Value>) -> Value {
    // 渲染计算下沉前端；此处仅回显原文，前端用自带 marked/katex 渲染。
    let content = if let Value::Object(o) = args.get(0).cloned().unwrap_or(Value::Null) {
        o.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string()
    } else {
        args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string()
    };
    json!({ "ok": true, "html": "", "raw": content })
}

#[tauri::command]
pub fn file_write(app: AppHandle, args: Vec<Value>) -> Value {
    let rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let content = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if let Some(Value::Object(o)) = args.get(2) {
        if let Some(expect) = o.get("expectMtime").and_then(|v| v.as_f64()) {
            if expect > 0.0 {
                let cur = fs::metadata(&abs).ok().and_then(|m| m.modified().ok()).map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0);
                if cur > 0.0 && (cur - expect).abs() > 1.0 {
                    return json!({ "ok": false, "error": "MTIME_CHANGED", "mtime": cur });
                }
            }
        }
    }
    if let Some(parent) = abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::write(&abs, content).is_err() {
        return json!({ "ok": false, "error": "写入失败" });
    }
    let mtime = fs::metadata(&abs).ok().and_then(|m| m.modified().ok()).map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)).unwrap_or(0.0);
    json!({ "ok": true, "mtime": mtime })
}

#[tauri::command]
pub fn file_create(app: AppHandle, args: Vec<Value>) -> Value {
    let parent_rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let kind = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_name(&name) {
        Ok(n) => n,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let dir_abs = match safe_join(&path, &parent_rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !dir_abs.exists() {
        return json!({ "ok": false, "error": "目标文件夹不存在" });
    }
    if kind == "dir" {
        let abs = dir_abs.join(&v);
        if abs.exists() {
            return json!({ "ok": false, "error": "同名文件夹已存在" });
        }
        let _ = fs::create_dir_all(&abs);
        return json!({ "ok": true, "rel": to_rel(&path, &abs), "kind": "dir" });
    }
    let file_name = if is_text_ext(&v) || v.to_lowercase().ends_with(".txt") {
        v.clone()
    } else {
        format!("{}.md", v)
    };
    let abs = dir_abs.join(&file_name);
    if abs.exists() {
        return json!({ "ok": false, "error": "同名文件已存在" });
    }
    let now = chrono_now();
    let content = format!("# {}\n\n**创建日期：** {}\n\n---\n\n", v, now);
    let _ = fs::write(&abs, content);
    json!({ "ok": true, "rel": to_rel(&path, &abs), "kind": "file" })
}

#[tauri::command]
pub fn file_rename(app: AppHandle, args: Vec<Value>) -> Value {
    let rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let new_name = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_name(&new_name) {
        Ok(n) => n,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !abs.exists() {
        return json!({ "ok": false, "error": "条目不存在" });
    }
    let is_dir = abs.is_dir();
    let target = if !is_dir && !(is_text_ext(&v) || v.to_lowercase().ends_with(".txt")) {
        format!("{}.md", v)
    } else {
        v.clone()
    };
    let dest = abs.parent().unwrap().join(&target);
    if dest.exists() && dest.canonicalize().unwrap_or_default() != abs.canonicalize().unwrap_or_default() {
        return json!({ "ok": false, "error": "同名条目已存在" });
    }
    if fs::rename(&abs, &dest).is_err() {
        return json!({ "ok": false, "error": "重命名失败" });
    }
    json!({ "ok": true, "rel": to_rel(&path, &dest) })
}

#[tauri::command]
pub fn file_delete(app: AppHandle, args: Vec<Value>) -> Value {
    let rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !abs.exists() {
        return json!({ "ok": false, "error": "条目不存在" });
    }
    if !abs.is_file() {
        return json!({ "ok": false, "error": "仅支持删除文件（目录请在文件管理器中处理）" });
    }
    // 注意：生产应改用 trash crate 进回收站；此处先直删（PoC 阶段，需用户在设置里确认）。
    if fs::remove_file(&abs).is_err() {
        return json!({ "ok": false, "error": "删除失败" });
    }
    json!({ "ok": true })
}

#[tauri::command]
pub fn file_move(app: AppHandle, args: Vec<Value>) -> Value {
    let src_rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let dest_dir_rel = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let src_abs = match safe_join(&path, &src_rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let dest_dir_abs = match safe_join(&path, &dest_dir_rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !src_abs.exists() {
        return json!({ "ok": false, "error": "源条目不存在" });
    }
    if !dest_dir_abs.exists() {
        return json!({ "ok": false, "error": "目标文件夹不存在" });
    }
    let dest_abs = dest_dir_abs.join(src_abs.file_name().unwrap());
    if dest_abs.canonicalize().unwrap_or_default() == src_abs.canonicalize().unwrap_or_default() {
        return json!({ "ok": true, "rel": src_rel, "unchanged": true });
    }
    if dest_abs.exists() {
        return json!({ "ok": false, "error": "目标位置已有同名条目" });
    }
    if src_abs.is_dir() && dest_abs.starts_with(&src_abs) {
        return json!({ "ok": false, "error": "不能移动到自身子目录" });
    }
    if fs::rename(&src_abs, &dest_abs).is_err() {
        return json!({ "ok": false, "error": "移动失败" });
    }
    json!({ "ok": true, "rel": to_rel(&path, &dest_abs) })
}

// =====================================================================
// 日记确保（替代 diary:ensure）
// =====================================================================
#[tauri::command]
pub fn diary_ensure(app: AppHandle, args: Vec<Value>) -> Value {
    let date_iso = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let template = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let caps = match regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").ok().and_then(|re| re.captures(&date_iso)) {
        Some(c) => c,
        None => return json!({ "ok": false, "error": "日期不合法" }),
    };
    let y = &caps[1];
    let m = &caps[2];
    let rel = format!("日记/{}/{}-{}/{}.md", y, y, m, date_iso);
    let abs = match safe_join(&path, &rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !abs.exists() {
        let y: i64 = caps[1].parse().unwrap_or(1970);
        let mo: u32 = caps[2].parse().unwrap_or(1);
        let da: u32 = caps[3].parse().unwrap_or(1);
        let wd_idx = chrono_weekday(y, mo, da);
        let wd = ["日", "一", "二", "三", "四", "五", "六"][wd_idx];
        let content = template.replace("{{date}}", &date_iso).replace("{{weekday}}", &format!("周{}", wd));
        if let Some(parent) = abs.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(&abs, content);
    }
    json!({ "ok": true, "rel": rel })
}

// =====================================================================
// 阅读背景（替代 app:pick-background）—— 对话框 + 复制 + base64 dataURL
// =====================================================================
#[tauri::command]
pub fn app_pick_background(app: AppHandle, args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let existing = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !existing.is_empty() {
        if !Path::new(&existing).exists() {
            return json!({ "ok": false, "expired": true });
        }
        return bg_info(&existing);
    }
    if let Some(f) = app
        .dialog()
        .file()
        .blocking_pick_file()
    {
        let src = f.to_string();
        let dir = config_dir(&app).join("backgrounds");
        let _ = fs::create_dir_all(&dir);
        let ext = Path::new(&src).extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase();
        let dest = dir.join(format!("bg.{}", ext));
        if fs::copy(&src, &dest).is_err() {
            return json!({ "ok": false, "error": "复制失败" });
        }
        return bg_info(&dest.to_string_lossy());
    }
    json!({ "ok": false, "canceled": true })
}

fn bg_info(abs: &str) -> Value {
    let mime = if abs.to_lowercase().ends_with(".png") {
        "image/png"
    } else if abs.to_lowercase().ends_with(".jpg") || abs.to_lowercase().ends_with(".jpeg") {
        "image/jpeg"
    } else if abs.to_lowercase().ends_with(".webp") {
        "image/webp"
    } else if abs.to_lowercase().ends_with(".gif") {
        "image/gif"
    } else if abs.to_lowercase().ends_with(".avif") {
        "image/avif"
    } else {
        "image/png"
    };
    let bytes = fs::read(abs).unwrap_or_default();
    let data_url = format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(&bytes));
    json!({ "ok": true, "path": abs, "name": Path::new(abs).file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_default(), "size": bytes.len(), "dataUrl": data_url })
}

// =====================================================================
// 导出存档（替代 export:html/pdf/mindmap 的「保存对话框 + 写盘」部分）
// 渲染计算下沉前端：前端算好 html/svg/png 后调用本命令存档。
//   export:html / export:pdf -> export_save_text（带 .html/.pdf 扩展）
//   export:mindmap        -> export_save_bytes（svg 文本 / png base64）
// =====================================================================
#[tauri::command]
pub fn export_save_text(app: AppHandle, args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let default_name = args.get(0).and_then(|v| v.as_str()).unwrap_or("导出").to_string();
    let ext = args.get(1).and_then(|v| v.as_str()).unwrap_or("html").to_string();
    let content = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if let Some(p) = app
        .dialog()
        .file()
        .set_title("导出")
        .set_file_name(&default_name)
        .add_filter("导出", &[&ext])
        .blocking_save_file()
    {
        let path = p.to_string();
        let path = if path.to_lowercase().ends_with(&format!(".{}", ext)) {
            path
        } else {
            format!("{}.{}", path, ext)
        };
        if fs::write(&path, content).is_err() {
            return json!({ "ok": false, "error": "写入失败" });
        }
        return json!({ "ok": true, "path": path });
    }
    json!({ "ok": false, "canceled": true })
}

#[tauri::command]
pub fn export_save_bytes(app: AppHandle, args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let default_name = args.get(0).and_then(|v| v.as_str()).unwrap_or("导出").to_string();
    let ext = args.get(1).and_then(|v| v.as_str()).unwrap_or("svg").to_string();
    let base64 = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    if let Some(p) = app
        .dialog()
        .file()
        .set_title("导出")
        .set_file_name(&default_name)
        .add_filter("导出", &[&ext])
        .blocking_save_file()
    {
        let path = p.to_string();
        let path = if path.to_lowercase().ends_with(&format!(".{}", ext)) {
            path
        } else {
            format!("{}.{}", path, ext)
        };
        match base64::engine::general_purpose::STANDARD.decode(&base64) {
            Ok(bytes) => {
                if fs::write(&path, bytes).is_err() {
                    return json!({ "ok": false, "error": "写入失败" });
                }
            }
            Err(e) => return json!({ "ok": false, "error": e.to_string() }),
        }
        return json!({ "ok": true, "path": path });
    }
    json!({ "ok": false, "canceled": true })
}

// =====================================================================
// 打开 / 目录选择（替代 preload openPath / openExternal / pickDirectory）
// =====================================================================
#[tauri::command]
pub fn open_path(app: AppHandle, args: Vec<Value>) -> Value {
    let target = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    open_target(&app, target)
}

#[tauri::command]
pub fn open_external(app: AppHandle, args: Vec<Value>) -> Value {
    let target = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    open_target(&app, target)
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

#[tauri::command]
pub fn pick_directory(app: AppHandle, _args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    match app.dialog().file().blocking_pick_folder() {
        Some(p) => json!({ "path": p.to_string() }),
        None => json!(null),
    }
}

// =====================================================================
// 模板（替代 templates:list / file:createFromTemplate）—— 骨架版
// 完整三层模板引擎（templates/index.js：front-matter 解析 / 变量声明 / 内嵌兜底 8 套 AI 模板）
//   属 JS 模块，需在 Tauri 下另立 Rust 模板层或保留为前端能力；此处给最小可用实现：
//   · templates:list 返回内嵌兜底 7 套（与 main.js TEMPLATES 同源的子集）+ 用户级目录扫描
//   · file:createFromTemplate 解析给定模板 body 的 {{title}}/{{date}}/{{time}} 占位符并落盘
//   完整保真（source 分类 / 变量必填校验 / 三层覆盖）列入 Px 模板层迁移。
// =====================================================================
const BUILTIN_TEMPLATES: &str = include_str!("templates_builtin.json");

#[tauri::command]
pub fn templates_list(app: AppHandle, _args: Vec<Value>) -> Value {
    let mut list: Vec<Value> = match serde_json::from_str::<Value>(BUILTIN_TEMPLATES) {
        Ok(Value::Array(a)) => a,
        _ => vec![],
    };
    // 用户级模板：<config>/templates/*.md
    let dir = config_dir(&app).join("templates");
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.ends_with(".md") {
                list.push(json!({ "id": format!("user:{}", name), "name": name, "source": "user", "type": "", "body": "" }));
            }
        }
    }
    json!(list)
}

#[tauri::command]
pub fn file_create_from_template(app: AppHandle, args: Vec<Value>) -> Value {
    let parent_rel = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let template_id = args.get(2).and_then(|v| v.as_str()).unwrap_or("blank").to_string();
    let v = match validate_name(&name) {
        Ok(n) => n,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let lib = match active_lib(&app) {
        Some(l) => l,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "error": "未选择文档库" }),
    };
    let dir_abs = match safe_join(&path, &parent_rel) {
        Ok(p) => p,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if !dir_abs.exists() {
        let _ = fs::create_dir_all(&dir_abs);
    }
    let body: String = match serde_json::from_str::<Value>(BUILTIN_TEMPLATES) {
        Ok(Value::Array(a)) => a
            .iter()
            .find(|t| t.get("id").and_then(|x| x.as_str()) == Some(&template_id))
            .and_then(|t| t.get("body").and_then(|x| x.as_str()))
            .unwrap_or("# {{title}}\n\n")
            .to_string(),
        _ => "# {{title}}\n\n".to_string(),
    };
    let file_name = if is_text_ext(&v) || v.to_lowercase().ends_with(".txt") {
        v.clone()
    } else {
        format!("{}.md", v)
    };
    let abs = dir_abs.join(&file_name);
    if abs.exists() {
        return json!({ "ok": false, "error": "同名文件已存在" });
    }
    let now = chrono_now();
    let content = body
        .replace("{{title}}", &v)
        .replace("{{date}}", &now)
        .replace("{{time}}", &now);
    if fs::write(&abs, content).is_err() {
        return json!({ "ok": false, "error": "写入失败" });
    }
    json!({ "ok": true, "rel": to_rel(&path, &abs), "kind": "file", "templateId": template_id })
}

// =====================================================================
// 日期辅助（不引 chrono，手算，覆盖迁移期足够）
// =====================================================================
fn chrono_now() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (y, m, d, _hh, _mm) = civil_from_unix(secs);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn chrono_weekday(y: i64, m: u32, d: u32) -> usize {
    // 蔡勒公式（Gregorian）：返回 0=周日 .. 6=周六
    let (yy, mm) = if m <= 2 {
        (y - 1, (m + 12) as i64)
    } else {
        (y, m as i64)
    };
    let j = yy / 100;
    let k = yy % 100;
    let h = (d as i64 + (13 * (mm + 1) / 5) + k + (k / 4) + (j / 4) + 5 * j) % 7;
    ((h + 6) % 7) as usize // 蔡勒 h: 0=周六..6=周五 → 转到 0=周日
}

fn civil_from_unix(secs: u64) -> (i64, u32, u32, u32, u32) {
    let days = (secs / 86400) as i64;
    let mut y = 1970i64;
    let mut rem = days;
    loop {
        let ly = is_leap(y);
        let yd = if ly { 366 } else { 365 };
        if rem < yd {
            break;
        }
        rem -= yd;
        y += 1;
    }
    let (_, month, day) = day_of_year(y, rem);
    let hh = (secs / 3600) % 24;
    let mm = (secs / 60) % 60;
    (y, month, day, hh as u32, mm as u32)
}

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn day_of_year(y: i64, mut day: i64) -> (i64, u32, u32) {
    let month_days = [31, if is_leap(y) { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut m = 0usize;
    while m < 12 && day >= month_days[m] as i64 {
        day -= month_days[m] as i64;
        m += 1;
    }
    (y, (m + 1) as u32, (day + 1) as u32)
}

// =====================================================================
// DB 聚合（stats:*）—— 仅在 --features real-db 下编译（需 C 工具链）。
// 默认（纯 Rust）返回「降级」结构，对齐 main.js 的 { ok:false, error:'INDEX_UNAVAILABLE' }。
// 完整 rusqlite 实现（索引层 / FTS / 聚合）列入 DB 层迁移阶段。
// =====================================================================
#[tauri::command]
pub fn stats_words_series(_app: AppHandle, _args: Vec<Value>) -> Value {
    #[cfg(feature = "real-db")]
    {
        return json!({ "ok": false, "error": "stats 聚合在 --features real-db 下待实装（见 db.rs）" });
    }
    #[cfg(not(feature = "real-db"))]
    {
        json!({ "ok": false, "error": "INDEX_UNAVAILABLE" })
    }
}

#[tauri::command]
pub fn stats_source_dist(_app: AppHandle, _args: Vec<Value>) -> Value {
    #[cfg(feature = "real-db")]
    {
        return json!({ "ok": false, "error": "stats 聚合在 --features real-db 下待实装（见 db.rs）" });
    }
    #[cfg(not(feature = "real-db"))]
    {
        json!({ "ok": false, "error": "INDEX_UNAVAILABLE" })
    }
}

#[tauri::command]
pub fn stats_todo_rate(_app: AppHandle, _args: Vec<Value>) -> Value {
    #[cfg(feature = "real-db")]
    {
        return json!({ "ok": false, "error": "stats 聚合在 --features real-db 下待实装（见 db.rs）" });
    }
    #[cfg(not(feature = "real-db"))]
    {
        json!({ "ok": false, "error": "INDEX_UNAVAILABLE" })
    }
}

#[tauri::command]
pub fn stats_overview(_app: AppHandle, _args: Vec<Value>) -> Value {
    #[cfg(feature = "real-db")]
    {
        return json!({ "ok": false, "error": "stats 聚合在 --features real-db 下待实装（见 db.rs）" });
    }
    #[cfg(not(feature = "real-db"))]
    {
        json!({ "ok": false, "error": "INDEX_UNAVAILABLE" })
    }
}

// 占位：让 real-db feature 下仍引用 rusqlite（避免未使用依赖告警）；生产接入 db.rs 时移除。
#[cfg(feature = "real-db")]
#[allow(dead_code)]
fn _ensure_rusqlite_linked() {
    let _ = rusqlite::version();
}
