// Tauri 迁移：基础面 command 全量落地（替代 main.js 的 36 个顶层 ipcMain.handle 中
// 「不依赖 JS 模块引擎 / 不依赖 Electron 专有渲染（BrowserWindow printToPDF）」的子集）。
//
// 架构决策（与 Electron 版的关键差异）：
//   · 渲染计算（marked/katex/highlight 的 Markdown 渲染、export:html 的 body 拼装）下沉前端 WebView，
//     不再由 Rust 主进程做——Tauri 的 renderer 就是 WebView，这是标准薄后端模式。
//   · 仅 IO / 窗口控制 / 对话框 / 统计聚合 / 子进程 留在 Rust。
//   · stats:* 用纯 Rust 派生索引（md 为真源），不依赖 SQLite/C 编译器，在 Rust 主进程直接聚合。
//
// 全部 command 统一约定：前端 bridge 以 `{ args: [...] }` 透传位置参数（与 Electron preload 一致），
//   Rust 侧从 `args: Vec<Value>` 按下标取参，避免逐个命名导致的迁移漂移。

use base64::Engine as _;
use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone, Timelike, Utc};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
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
    if let Some(lid) = lib.as_ref().and_then(|l| l.get("id").and_then(|v| v.as_str())) {
        let delta = if done { 1i64 } else { -1i64 };
        record_daily(&app, lid, &DailyRec { todos_done: delta, ..Default::default() });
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
    if let Some(lid) = lib.get("id").and_then(|v| v.as_str()) {
        record_daily(&app, lid, &DailyRec { docs_opened: 1, ..Default::default() });
    }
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
    let old_words = if abs.exists() {
        fs::read_to_string(&abs).map(|s| s.chars().filter(|c| !c.is_whitespace()).count() as i64).unwrap_or(0)
    } else { 0 };
    let new_words = content.chars().filter(|c| !c.is_whitespace()).count() as i64;
    // 自动版本快照（best-effort）：覆盖写且内容有变时，先对旧内容打快照（回滚可撤）
    if abs.exists() {
        if let Ok(old) = fs::read_to_string(&abs) {
            if old != content {
                if let Some(lid) = lib.get("id").and_then(|v| v.as_str()) {
                    auto_snapshot(&app, lid, &rel, &old);
                }
            }
        }
    }
    if fs::write(&abs, content).is_err() {
        return json!({ "ok": false, "error": "写入失败" });
    }
    if let Some(lid) = lib.get("id").and_then(|v| v.as_str()) {
        record_daily(&app, lid, &DailyRec { docs_saved: 1, words_added: new_words - old_words, ..Default::default() });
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
// =====================================================================
// 统计聚合（纯 Rust 派生索引：md 为真源，索引为派生缓存；不依赖 SQLite/C）
// 解析口径严格对齐 main.js indexDocRowInner / db/stats.js：
//   · doc_type = 标签首值 > 作者分类；book/author 取「**书名：/作者：**」行
//   · word_count = 去空白字符数（与状态栏一致）；title = 首个 H1，否则文件名去扩展名
//   · date 桶在 Rust 里分桶 + 补 0（不依赖 SQLite strftime），口径与 stats.js 一致
//   · 时间桶：day/week(ISO 周)/month；ISO 周与周一为一周起点，跨年周归含周四那年
// =====================================================================

// ---------- 类型键 ⇄ 落库值（唯一映射，对齐 db/stats.js TYPE_KEY_TO_DOC_TYPES）----------
fn doc_type_values(doc_type: Option<&str>) -> Option<Vec<String>> {
    match doc_type {
        None | Some("") => None,
        Some(k) => match k {
            "diary" => Some(vec!["日记".to_string()]),
            "note" => Some(vec![
                "摘抄笔记".to_string(),
                "现代散文随笔".to_string(),
                "古典诗词文赋".to_string(),
                "中外文学经典".to_string(),
            ]),
            "meeting" => Some(vec!["会议周报".to_string()]),
            "todo" => Some(vec!["待办事项".to_string()]),
            _ => Some(vec![k.to_string()]),
        },
    }
}
fn doc_type_match(doc_type: &str, filter: Option<&str>) -> bool {
    match doc_type_values(filter) {
        None => true,
        Some(vals) => vals.iter().any(|v| v == doc_type),
    }
}
fn lib_match(doc_lib: &str, filter: &Option<String>) -> bool {
    match filter {
        None => true,
        Some(f) => doc_lib == f,
    }
}

// ---------- 日期工具（本地时区，周一为一周起点；纯 Gregorian 日序，避免时区漂移）----------
const DAY_MS: i64 = 86_400_000;
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}
fn civil_from_days(z0: i64) -> (i64, i64, i64) {
    let z = z0 + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    ((if m <= 2 { y + 1 } else { y }), m, d)
}
fn parse_day(s: &str) -> Option<i64> {
    let caps = regex::Regex::new(r"^(\d{4})-(\d{2})-(\d{2})$").ok()?.captures(s.trim())?;
    let y: i64 = caps[1].parse().ok()?;
    let m: i64 = caps[2].parse().ok()?;
    let d: i64 = caps[3].parse().ok()?;
    if m < 1 || m > 12 || d < 1 || d > 31 {
        return None;
    }
    Some(days_from_civil(y, m, d))
}
fn day_iso_from_num(n: i64) -> String {
    let (y, m, d) = civil_from_days(n);
    format!("{:04}-{:02}-{:02}", y, m, d)
}
fn weekday_from_day(z: i64) -> i64 {
    ((z % 7) + 7) % 7 // 0=周一 … 6=周日（0001-01-01 为周一）
}
fn is_day(s: &str) -> bool {
    parse_day(s).is_some()
}
fn day_iso_today() -> String {
    let now = Local::now();
    format!("{:04}-{:02}-{:02}", now.year(), now.month(), now.day())
}
fn add_days_str(s: &str, n: i64) -> Option<String> {
    parse_day(s).map(|d| day_iso_from_num(d + n))
}
fn monday_of(s: &str) -> Option<String> {
    let d = parse_day(s)?;
    let off = weekday_from_day(d);
    Some(day_iso_from_num(d - off))
}
fn iso_week(s: &str) -> Option<String> {
    let d = parse_day(s)?;
    let thursday = d - weekday_from_day(d) + 3;
    let (ty, _, _) = civil_from_days(thursday);
    let jan4 = days_from_civil(ty, 1, 4);
    let fw = weekday_from_day(jan4);
    // 取「含 Jan4 那一周的周四」，要求 |偏移| ≤ 3（落同一周）
    let mut off = (3 - fw + 7) % 7;
    if off > 3 {
        off -= 7;
    }
    let first_thu = jan4 + off;
    let week = 1 + (thursday - first_thu) / 7;
    Some(format!("{:04}-W{:02}", ty, week))
}
fn month_key(s: &str) -> String {
    s.get(..7).unwrap_or("").to_string()
}
fn bucket_key_for(day: &str, dim: &str) -> String {
    if dim == "week" {
        iso_week(day).unwrap_or_default()
    } else if dim == "month" {
        month_key(day)
    } else {
        day.to_string()
    }
}
fn parse_month(s: &str) -> (i64, i64) {
    let caps = regex::Regex::new(r"^(\d{4})-(\d{2})").ok().and_then(|re| re.captures(s));
    match caps {
        Some(c) => (c[1].parse().unwrap_or(0), c[2].parse().unwrap_or(1)),
        None => (0, 1),
    }
}
fn resolve_range(from: Option<&str>, to: Option<&str>, def_days: i64) -> Result<(String, String), String> {
    let t = if let Some(t) = to {
        if is_day(t) { t.to_string() } else { day_iso_today() }
    } else {
        day_iso_today()
    };
    let f = if let Some(f) = from {
        if is_day(f) {
            f.to_string()
        } else {
            add_days_str(&t, -(def_days - 1)).unwrap_or_else(|| t.clone())
        }
    } else {
        add_days_str(&t, -(def_days - 1)).unwrap_or_else(|| t.clone())
    };
    if f > t {
        return Err("BAD_RANGE".to_string());
    }
    Ok((f, t))
}
fn bucket_seq(from: &str, to: &str, dim: &str) -> Vec<String> {
    let mut out = vec![];
    if parse_day(from).is_none() || parse_day(to).is_none() || from > to {
        return out;
    }
    if dim == "month" {
        let (mut y, mut m) = parse_month(from);
        let (ey, em) = parse_month(to);
        let mut guard = 0;
        while (y < ey || (y == ey && m <= em)) && guard < 600 {
            out.push(format!("{:04}-{:02}", y, m));
            m += 1;
            if m > 12 {
                m = 1;
                y += 1;
            }
            guard += 1;
        }
    } else if dim == "week" {
        let mut cur = monday_of(from).unwrap_or_default();
        let end = monday_of(to).unwrap_or_default();
        let mut guard = 0;
        while cur <= end && guard < 600 {
            out.push(iso_week(&cur).unwrap_or_default());
            cur = add_days_str(&cur, 7).unwrap_or_default();
            guard += 1;
        }
    } else {
        let mut cur = from.to_string();
        let mut guard = 0;
        while cur <= to.to_string() && guard < 1200 {
            out.push(cur.clone());
            cur = add_days_str(&cur, 1).unwrap_or_default();
            guard += 1;
        }
    }
    out
}

// ---------- 派生索引结构 ----------
#[derive(Clone)]
#[allow(dead_code)]
struct DocRec {
    library_id: String,
    rel: String,
    dir_rel: String,
    name: String,
    title: String,
    doc_date: Option<String>,
    fallback_day: String, // doc_date 缺失时回退（文件 mtime 日期），对齐「doc_date || indexed_at」口径
    author: String,
    book_title: String,
    doc_type: String,
    word_count: u32,
    tags: Vec<String>,
    people: Vec<String>,
}
#[derive(Clone)]
#[allow(dead_code)]
struct TodoRec {
    doc_idx: usize,
    line_no: usize,
    text: String,
    done: bool,
    due_date: Option<String>,
    scope: String,
}
#[derive(Clone, Default)]
struct DailyRec {
    docs_opened: i64,
    docs_saved: i64,
    words_added: i64,
    todos_done: i64,
}
#[allow(dead_code)]
struct StatsIndex {
    docs: Vec<DocRec>,
    todos: Vec<TodoRec>,
    daily: HashMap<(String, String), DailyRec>,
    epoch_day: Option<String>,
}

fn todo_file_title(raw: &str, name: &str) -> String {
    let re = regex::Regex::new(r"(?m)^\s*#\s+(.+)$").unwrap();
    if let Some(m) = re.captures(&raw[..raw.len().min(400)]) {
        return m[1].trim().to_string();
    }
    name.trim_end_matches(".md")
        .trim_end_matches(".markdown")
        .to_string()
}
fn parse_meeting_people(raw: &str) -> Vec<String> {
    let head = &raw[..raw.len().min(4000)];
    let re1 = regex::Regex::new(r"(?m)^\|\s*参与人\s*\|\s*(.+?)\s*\|\s*$").unwrap();
    let re2 = regex::Regex::new(r"(?m)^\*{0,2}(?:参与人|参会人|与会人)\*{0,2}\s*[：:]\s*(.+)").unwrap();
    let m = re1.captures(head).or_else(|| re2.captures(head));
    match m {
        Some(c) => c[1]
            .split(|c| matches!(c, '、' | ',' | '，' | ';' | '；' | '/' | ' '))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect(),
        None => vec![],
    }
}

/// 扫描活动库 → 派生索引（md 为真源；本函数即「索引构建」，对齐 main.js indexLibrary 的解析口径）
fn build_stats_index(app: &AppHandle, a: &Value) -> Result<StatsIndex, String> {
    let lib = match a
        .get("libraryId")
        .and_then(|v| v.as_str())
        .and_then(|id| find_lib(app, id))
        .or_else(|| active_lib(app))
    {
        Some(l) => l,
        None => return Err("NO_LIB".to_string()),
    };
    let path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return Err("NO_LIB".to_string()),
    };
    let root = Path::new(&path);
    if !root.exists() {
        return Err("NO_LIB".to_string());
    }
    let lib_id = lib.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let lib_id_for_filter = if lib_id.is_empty() { None } else { Some(lib_id.clone()) };
    let tree = scan_tree(root, "", 0);
    let flat = flatten(&tree, "");
    let today = day_iso_today();
    let mut docs: Vec<DocRec> = vec![];
    let mut todos: Vec<TodoRec> = vec![];
    for f in &flat {
        if f.get("binary").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let rel = f.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let name = f.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let dir_rel = f.get("dirRel").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let p = root.join(&rel);
        let raw = match fs::read_to_string(&p) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let parsed = parse_file_name(&name);
        let tags = parse_tags(&raw);
        let author = parse_author(&raw);
        let book = parse_book_title(&raw);
        let doc_type = if !tags.is_empty() {
            tags[0].clone()
        } else {
            classify_type(&author)
        };
        let title = todo_file_title(&raw, &name);
        let word_count = raw.chars().filter(|c| !c.is_whitespace()).count() as u32;
        let doc_date = parsed.as_ref().map(|(d, _)| d.clone());
        // 回退日：文件 mtime（对齐 doc_date || indexed_at_ms），mtime 为 0 时落今天
        let fallback_day = f
            .get("mtime")
            .and_then(|v| v.as_f64())
            .filter(|m| *m > 0.0)
            .map(|m| day_iso_from_num((m / DAY_MS as f64) as i64))
            .unwrap_or_else(|| today.clone());
        let people = parse_meeting_people(&raw);
        let idx = docs.len();
        docs.push(DocRec {
            library_id: lib_id.clone(),
            rel,
            dir_rel,
            name,
            title,
            doc_date,
            fallback_day,
            author,
            book_title: book,
            doc_type,
            word_count,
            tags,
            people,
        });
        let scan = scan_checkbox_lines(&raw);
        for t in &scan {
                let line_no = t.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                let text = t.get("text").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let done = t.get("done").and_then(|v| v.as_bool()).unwrap_or(false);
                let scope = t
                    .get("scope")
                    .and_then(|v| v.as_str())
                    .unwrap_or("body")
                    .to_string();
                let due = t.get("dueDate").and_then(|v| v.as_str()).map(|s| s.to_string());
                todos.push(TodoRec {
                    doc_idx: idx,
                    line_no,
                    text,
                    done,
                    due_date: due,
                    scope,
                });
            }
    }
    let (daily, epoch_day) = load_daily(app);
    let _ = lib_id_for_filter;
    Ok(StatsIndex {
        docs,
        todos,
        daily,
        epoch_day,
    })
}

// ---------- ① bucket_documents（字数/篇数时间序列）----------
fn bucket_documents(idx_docs: &[DocRec], library_id: &Option<String>, a: &Value) -> Value {
    let dim = a.get("dim").and_then(|v| v.as_str()).unwrap_or("day");
    let dim = if matches!(dim, "day" | "week" | "month") {
        dim
    } else {
        "day"
    };
    let def = if dim == "month" { 365 } else { 90 };
    let range = resolve_range(
        a.get("from").and_then(|v| v.as_str()),
        a.get("to").and_then(|v| v.as_str()),
        def,
    )
    .unwrap_or_else(|_| (day_iso_today(), day_iso_today()));
    let seq = bucket_seq(&range.0, &range.1, dim);
    let mut map: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    for k in &seq {
        map.insert(k.clone(), (0, 0));
    }
    let doc_type = a.get("docType").and_then(|v| v.as_str());
    let filtered: Vec<&DocRec> = idx_docs
        .iter()
        .filter(|d| lib_match(&d.library_id, library_id) && doc_type_match(&d.doc_type, doc_type))
        .collect();
    let mut in_range = 0i64;
    let mut words_total = 0i64;
    for d in &filtered {
        let day = d.doc_date.clone().unwrap_or_else(|| d.fallback_day.clone());
        if day >= range.0 && day <= range.1 {
            let k = bucket_key_for(&day, dim);
            if let Some(b) = map.get_mut(&k) {
                b.0 += d.word_count as i64;
                b.1 += 1;
            }
            in_range += 1;
            words_total += d.word_count as i64;
        }
    }
    let buckets: Vec<Value> = seq
        .iter()
        .map(|k| {
            let (w, c) = map.get(k).copied().unwrap_or((0, 0));
            json!({ "key": k, "words": w, "docs": c })
        })
        .collect();
    let x_axis: Vec<String> = seq.clone();
    let words_data: Vec<i64> = buckets.iter().map(|b| b["words"].as_i64().unwrap()).collect();
    let docs_data: Vec<i64> = buckets.iter().map(|b| b["docs"].as_i64().unwrap()).collect();
    let single = a.get("single").and_then(|v| v.as_str());
    let series = if single == Some("words") {
        json!([{ "name": a.get("name").and_then(|v| v.as_str()).unwrap_or("字数"), "type": "bar", "data": words_data }])
    } else if single == Some("docs") {
        json!([{ "name": a.get("name").and_then(|v| v.as_str()).unwrap_or("篇数"), "type": "bar", "data": docs_data }])
    } else {
        json!([
            { "name": a.get("name").and_then(|v| v.as_str()).unwrap_or("字数"), "type": "bar", "data": words_data },
            { "name": "篇数", "type": "line", "yAxisIndex": 1, "smooth": true, "data": docs_data }
        ])
    };
    json!({
        "xAxis": x_axis,
        "series": series,
        "buckets": buckets,
        "totals": { "docs": in_range, "words": words_total },
        "meta": { "dim": dim, "docType": doc_type, "from": range.0, "to": range.1, "units": { "字数": "字", "篇数": "篇" } }
    })
}

// ---------- ② distribute（来源/类型/作者/标签/会议类型分布）----------
fn dist_label(by: &str) -> &'static str {
    match by {
        "type" => "类型分布",
        "book" => "来源书分布",
        "author" => "作者分布",
        "tag" => "标签分布",
        "meetingTag" => "会议类型",
        _ => "分布",
    }
}
fn dist_empty(by: &str) -> &'static str {
    match by {
        "book" | "author" => "未标注",
        _ => "未分类",
    }
}
fn distribute(idx_docs: &[DocRec], _idx_todos: &[TodoRec], library_id: &Option<String>, a: &Value) -> Value {
    let by = a.get("by").and_then(|v| v.as_str()).unwrap_or("type");
    let by = if matches!(by, "type" | "book" | "author" | "tag" | "meetingTag") {
        by
    } else {
        "type"
    };
    let limit = a.get("limit").and_then(|v| v.as_i64()).unwrap_or(0);
    let limit = if limit > 0 { limit as usize } else { if by == "book" { 10 } else { 12 } };
    let doc_type = a.get("docType").and_then(|v| v.as_str());
    let mut counter: BTreeMap<String, i64> = BTreeMap::new();
    let bump = |counter: &mut BTreeMap<String, i64>, k: &str, n: i64| {
        *counter.entry(k.to_string()).or_insert(0) += n;
    };
    match by {
        "tag" => {
            for d in idx_docs.iter().filter(|d| lib_match(&d.library_id, library_id) && doc_type_match(&d.doc_type, doc_type)) {
                for t in &d.tags {
                    bump(&mut counter, t, 1);
                }
            }
        }
        "meetingTag" => {
            let empty = dist_empty("meetingTag");
            for d in idx_docs.iter().filter(|d| lib_match(&d.library_id, library_id) && doc_type_match(&d.doc_type, Some("meeting"))) {
                let tags: Vec<&String> = d.tags.iter().filter(|t| t.as_str() != "会议周报").collect();
                if tags.is_empty() {
                    bump(&mut counter, empty, 1);
                } else {
                    for t in tags {
                        bump(&mut counter, t, 1);
                    }
                }
            }
        }
        _ => {
            let col: fn(&DocRec) -> &str = match by {
                "book" => |d| &d.book_title,
                "author" => |d| &d.author,
                _ => |d| &d.doc_type,
            };
            let empty = dist_empty(by);
            for d in idx_docs.iter().filter(|d| lib_match(&d.library_id, library_id) && doc_type_match(&d.doc_type, doc_type)) {
                let k = col(d);
                let k = if k.trim().is_empty() { empty } else { k };
                bump(&mut counter, k, 1);
            }
        }
    }
    let drop_list: Vec<String> = if a.get("dropEmpty").and_then(|v| v.as_bool()).unwrap_or(false) {
        vec![dist_empty(by).to_string()]
    } else {
        vec![]
    };
    let mut pairs: Vec<Value> = counter
        .into_iter()
        .filter(|(k, v)| *v > 0 && !drop_list.contains(k))
        .map(|(k, v)| json!({ "name": k, "value": v }))
        .collect();
    pairs.sort_by(|a, b| {
        let va = b["value"].as_i64().unwrap();
        let vb = a["value"].as_i64().unwrap();
        va.cmp(&vb).then_with(|| a["name"].as_str().cmp(&b["name"].as_str()))
    });
    let total: i64 = pairs.iter().map(|p| p["value"].as_i64().unwrap()).sum();
    let mut others = 0i64;
    if pairs.len() > limit {
        others = pairs[limit..].iter().map(|p| p["value"].as_i64().unwrap()).sum();
        pairs.truncate(limit);
        if others > 0 {
            pairs.push(json!({ "name": "其他", "value": others }));
        }
    }
    let series = json!([{
        "name": dist_label(by),
        "type": "pie",
        "radius": ["40%", "70%"],
        "avoidLabelOverlap": true,
        "data": pairs
    }]);
    json!({
        "ok": true,
        "series": series,
        "pairs": pairs,
        "meta": { "by": by, "total": total, "limit": limit, "mergedOthers": others, "docType": doc_type, "dropEmpty": a.get("dropEmpty").and_then(|v| v.as_bool()).unwrap_or(false) }
    })
}

// ---------- ③ todo_stats（待办 KPI + 日趋势 + 来源文档）----------
fn todo_stats(
    idx_docs: &[DocRec],
    idx_todos: &[TodoRec],
    daily: &HashMap<(String, String), DailyRec>,
    library_id: &Option<String>,
    a: &Value,
) -> Value {
    let range = resolve_range(
        a.get("from").and_then(|v| v.as_str()),
        a.get("to").and_then(|v| v.as_str()),
        30,
    )
    .unwrap_or_else(|_| (day_iso_today(), day_iso_today()));
    let total = idx_todos.len() as i64;
    let done = idx_todos.iter().filter(|t| t.done).count() as i64;
    let today = day_iso_today();
    let overdue = idx_todos
        .iter()
        .filter(|t| {
            !t.done
                && t.due_date.as_deref().map(|d| d < today.as_str()).unwrap_or(false)
        })
        .count() as i64;
    // 趋势：起点 = epoch_day；X 轴从起点起，缺日补 0
    let epoch = match &idx_epoch(daily, library_id) {
        Some(e) => e.clone(),
        None => today.clone(),
    };
    let from = if range.0 > epoch { range.0.clone() } else { epoch.clone() };
    let seq = if from <= range.1 {
        bucket_seq(&from, &range.1, "day")
    } else {
        vec![]
    };
    let day_map: HashMap<String, i64> = daily
        .iter()
        .filter(|((d, l), _)| {
            d.as_str() >= from.as_str()
                && d.as_str() <= range.1.as_str()
                && lib_match(l, library_id)
        })
        .map(|((d, _), v)| (d.clone(), v.todos_done))
        .collect();
    let daily_vec: Vec<i64> = seq.iter().map(|d| day_map.get(d).copied().unwrap_or(0)).collect();
    let mut acc = 0i64;
    let cumulative: Vec<i64> = daily_vec
        .iter()
        .map(|v| {
            acc += v;
            if acc < 0 {
                0
            } else {
                acc
            }
        })
        .collect();
    // 按来源文档分布 Top 8（全部条数；标签用文档标题）
    let mut by_src: Vec<(String, String, i64, i64)> = vec![];
    let mut by_src_open: Vec<(String, String, i64)> = vec![];
    for t in idx_todos.iter() {
        if !lib_match(&idx_docs[t.doc_idx].library_id, library_id) {
            continue;
        }
        let doc = &idx_docs[t.doc_idx];
        let title = if doc.title.is_empty() {
            doc.rel.clone()
        } else {
            doc.title.clone()
        };
        // 聚合到 by_src
        if let Some(e) = by_src.iter_mut().find(|x| x.0 == title && x.1 == doc.rel) {
            e.2 += 1;
            if t.done {
                e.3 += 1;
            }
        } else {
            by_src.push((title.clone(), doc.rel.clone(), 1, if t.done { 1 } else { 0 }));
        }
        by_src_open.push((title.clone(), doc.rel.clone(), 1 - if t.done { 1 } else { 0 }));
    }
    by_src.sort_by(|a, b| b.2.cmp(&a.2));
    by_src.truncate(8);
    by_src_open.sort_by(|a, b| b.2.cmp(&a.2));
    by_src_open.truncate(8);
    let by_source_doc = json!({
        "xAxis": by_src.iter().map(|x| x.0.clone()).collect::<Vec<_>>(),
        "series": [{ "name": "待办数", "type": "bar", "data": by_src.iter().map(|x| x.2).collect::<Vec<_>>() }],
        "rows": by_src.iter().map(|x| json!({ "title": x.0, "rel": x.1, "count": x.2, "done": x.3, "openCount": x.2 - x.3 })).collect::<Vec<_>>()
    });
    let by_source_doc_open = json!({
        "xAxis": by_src_open.iter().map(|x| x.0.clone()).collect::<Vec<_>>(),
        "series": [{ "name": "未完成", "type": "bar", "data": by_src_open.iter().map(|x| x.2).collect::<Vec<_>>() }]
    });
    json!({
        "ok": true,
        "kpi": { "total": total, "done": done, "undone": total - done, "rate": if total > 0 { done as f64 / total as f64 } else { 0.0 }, "overdue": overdue, "openCount": total - done },
        "xAxis": seq,
        "series": [
            { "name": "当日净完成", "type": "line", "data": daily_vec },
            { "name": "累计完成", "type": "line", "smooth": true, "data": cumulative }
        ],
        "bySourceDoc": by_source_doc,
        "bySourceDocOpen": by_source_doc_open,
        "daily": daily_vec,
        "meta": { "statsEpochDay": epoch, "from": from, "to": range.1, "note": "趋势自建库之日起记录；此前已完成的待办只计入完成率，不计入历史趋势" }
    })
}
fn idx_epoch(daily: &HashMap<(String, String), DailyRec>, library_id: &Option<String>) -> Option<String> {
    // stats_epoch_day 简化：取该库 daily 记录中最早的一天；无则 None（调用方回落今天）
    let mut best: Option<String> = None;
    for ((d, l), _) in daily.iter() {
        if lib_match(l, library_id) {
            match &best {
                Some(b) => if d < b { best = Some(d.clone()); },
                None => best = Some(d.clone()),
            }
        }
    }
    best
}

// ---------- 持久化：stats_daily（todos_done / 打开 / 保存 净额记账）----------
fn daily_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("stats_daily.json")
}
fn load_daily(app: &AppHandle) -> (HashMap<(String, String), DailyRec>, Option<String>) {
    let p = daily_path(app);
    let mut map: HashMap<(String, String), DailyRec> = HashMap::new();
    let mut epoch = None;
    if let Ok(s) = fs::read_to_string(&p) {
        if let Ok(v) = serde_json::from_str::<Value>(&s) {
            if let Some(rows) = v.get("rows").and_then(|x| x.as_array()) {
                for r in rows {
                    let day = r.get("day").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    let lib = r.get("libraryId").and_then(|x| x.as_str()).unwrap_or("").to_string();
                    let e = map.entry((day, lib)).or_default();
                    e.docs_opened = r.get("docsOpened").and_then(|x| x.as_i64()).unwrap_or(0);
                    e.docs_saved = r.get("docsSaved").and_then(|x| x.as_i64()).unwrap_or(0);
                    e.words_added = r.get("wordsAdded").and_then(|x| x.as_i64()).unwrap_or(0);
                    e.todos_done = r.get("todosDone").and_then(|x| x.as_i64()).unwrap_or(0);
                }
            }
            epoch = v.get("epochDay").and_then(|x| x.as_str()).map(|s| s.to_string());
        }
    }
    (map, epoch)
}
fn save_daily(app: &AppHandle, daily: &HashMap<(String, String), DailyRec>, epoch: &Option<String>) {
    let rows: Vec<Value> = daily
        .iter()
        .map(|((d, l), v)| {
            json!({
                "day": d,
                "libraryId": l,
                "docsOpened": v.docs_opened,
                "docsSaved": v.docs_saved,
                "wordsAdded": v.words_added,
                "todosDone": v.todos_done
            })
        })
        .collect();
    let payload = json!({ "epochDay": epoch, "rows": rows });
    if let Some(dir) = daily_path(app).parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(daily_path(app), serde_json::to_string_pretty(&payload).unwrap_or_default());
}
/// 净额制记账（对齐 main.js recordDaily / recordTodoToggle）：状态跃迁才计 todos_done
fn record_daily(app: &AppHandle, library_id: &str, patch: &DailyRec) {
    let (mut daily, mut epoch) = load_daily(app);
    let day = day_iso_today();
    if epoch.is_none() {
        epoch = Some(day.clone());
    }
    let key = (day.clone(), library_id.to_string());
    let e = daily.entry(key).or_default();
    e.docs_opened += patch.docs_opened;
    e.docs_saved += patch.docs_saved;
    e.words_added += patch.words_added;
    e.todos_done += patch.todos_done;
    save_daily(app, &daily, &epoch);
}

// ---------- 四个 stats 通道（对齐 main.js statsShell 的「库解析 + 降级 + 错误收敛」）----------
fn stats_dispatch(app: &AppHandle, args: &[Value], f: impl Fn(&StatsIndex, &Value) -> Value) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let idx = match build_stats_index(app, &a) {
        Ok(x) => x,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    let out = f(&idx, &a);
    // 注入 ok:true（聚合函数内部不保证，降级路径已早返）
    let mut v = out;
    if v.get("ok").is_none() {
        v["ok"] = json!(true);
    }
    v
}

#[tauri::command]
pub fn stats_words_series(app: AppHandle, args: Vec<Value>) -> Value {
    stats_dispatch(&app, &args, |idx, a| {
        bucket_documents(&idx.docs, &idx.docs.first().map(|d| d.library_id.clone()), a)
    })
}
#[tauri::command]
pub fn stats_source_dist(app: AppHandle, args: Vec<Value>) -> Value {
    stats_dispatch(&app, &args, |idx, a| {
        distribute(&idx.docs, &idx.todos, &idx.docs.first().map(|d| d.library_id.clone()), a)
    })
}
#[tauri::command]
pub fn stats_todo_rate(app: AppHandle, args: Vec<Value>) -> Value {
    stats_dispatch(&app, &args, |idx, a| {
        todo_stats(
            &idx.docs,
            &idx.todos,
            &idx.daily,
            &idx.docs.first().map(|d| d.library_id.clone()),
            a,
        )
    })
}
#[tauri::command]
pub fn stats_overview(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let idx = match build_stats_index(&app, &a) {
        Ok(x) => x,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    // overview 当前聚焦 todo 档（最常用）+ 各类型总量摘要；后续可扩 diary/note/meeting 子图
    let todo = todo_stats(
        &idx.docs,
        &idx.todos,
        &idx.daily,
        &idx.docs.first().map(|d| d.library_id.clone()),
        &a,
    );
    let mut summaries = serde_json::Map::new();
    summaries.insert("todo".to_string(), todo.get("kpi").cloned().unwrap_or(Value::Null));
    let mut charts = serde_json::Map::new();
    charts.insert("todoRate".to_string(), todo);
    json!({ "ok": true, "summaries": Value::Object(summaries), "charts": Value::Object(charts), "meta": { "source": "rust-derived-index" } })
}

// 让 lib_id 真正生效：四个通道用 docs[0].library_id 作过滤，等价于「按当前活动库」——
// 因为 build_stats_index 已按 a.libraryId / 活动库扫描，docs 全部来自同一库。

// =====================================================================
// 文档版本快照（替代 history:*；纯文件 IO，零外部依赖，数据模型对齐 history/index.js）
//   存储布局：<app_data_dir>/snapshots/<libraryId>/<encodeURIComponent(rel)>/<id>.md
//   元数据全从 statSync 派生（不建 index.json）；id=本地时间 YYYYMMDD-HHmmss-SSS（-n 退避）
//   越界拦截由 validate_rel_history 在编码之前完成（snap_dir_name 只负责生成安全目录名）
// =====================================================================
const SNAP_MAX_BYTES: u64 = 2 * 1024 * 1024; // 单文件 > 2MB 不打快照（静默跳过）
const SNAP_KEEP_MAX: usize = 50; // 每篇最多保留 50 个快照

/// 快照目录名 = encodeURIComponent(rel) 整体编成一个目录名（天然无路径分隔符）。
fn snap_dir_name(rel: &str) -> String {
    let mut out = String::with_capacity(rel.len() * 3);
    for &b in rel.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// rel 合法性（纯字符串判定）：拒绝 空/含 NUL/以 / 或 \ 开头/盘符(C:)/任一段 === '..'。
/// 判据是「按 / 与 \ 切段后任一段 === '..'」，不是子串匹配（否则 a..b.md 合法名被误伤）。
fn validate_rel_history(rel: &str) -> Option<String> {
    let s = rel.trim();
    if s.is_empty() || s.contains('\0') {
        return None;
    }
    let b = s.as_bytes();
    if b[0] == b'/' || b[0] == b'\\' {
        return None;
    }
    if s.len() >= 2 && b[1] == b':' {
        return None; // Windows 盘符
    }
    if s.split(['/', '\\']).any(|seg| seg == "..") {
        return None;
    }
    Some(s.to_string())
}

/// 本地时间 id：YYYYMMDD-HHmmss-SSS（毫秒补 3 位；n>1 时追加 -n）。
fn snap_id(d: chrono::DateTime<Local>, n: u32) -> String {
    let date = d.date_naive();
    let time = d.time();
    let base = format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}-{:03}",
        date.year(),
        date.month(),
        date.day(),
        time.hour(),
        time.minute(),
        time.second(),
        time.nanosecond() / 1_000_000
    );
    if n > 1 {
        format!("{}-{}", base, n)
    } else {
        base
    }
}

/// 快照 id 合法性：^[0-9]{8}-[0-9]{6}-[0-9]{3}(-[0-9]+)?$
fn is_valid_snap_id(id: &str) -> bool {
    let b = id.as_bytes();
    if b.len() < 19 {
        return false;
    }
    for i in 0..19 {
        if i == 8 || i == 15 {
            if b[i] != b'-' {
                return false;
            }
        } else if !b[i].is_ascii_digit() {
            return false;
        }
    }
    if b.len() == 19 {
        return true;
    }
    // 后缀必须是 '-' + 至少一位数字（"-" 后无数字不算合法，对齐正则 (-[0-9]+)?）
    if b[19] != b'-' || b.len() < 21 {
        return false;
    }
    b[20..].iter().all(|c| c.is_ascii_digit())
}

/// 时间序比较：前 19 位为本地时间戳，相同则比 -n 后缀（数值）→ 裁剪/排序按时间序稳定。
fn compare_snap_id(a: &str, b: &str) -> std::cmp::Ordering {
    let ba = &a[..19.min(a.len())];
    let bb = &b[..19.min(b.len())];
    if ba != bb {
        return ba.cmp(bb);
    }
    let na: u32 = if a.len() > 19 { a[20..].parse().unwrap_or(1) } else { 1 };
    let nb: u32 = if b.len() > 19 { b[20..].parse().unwrap_or(1) } else { 1 };
    na.cmp(&nb)
}

/// 快照目录绝对路径；libraryId 含分隔符/为 '..' 或 rel 非法 → None（越界拦截在此完成）。
fn snap_dir_of(user_data_dir: &Path, library_id: &str, rel: &str) -> Option<PathBuf> {
    if library_id.is_empty() || library_id.contains('\\') || library_id.contains('/') || library_id == ".." {
        return None;
    }
    let v = validate_rel_history(rel)?;
    Some(user_data_dir.join("snapshots").join(library_id).join(snap_dir_name(&v)))
}

fn ts_millis(m: &fs::Metadata) -> i64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 列快照（纯 statSync 派生；倒序 = 新→旧）。
fn list_snap_items(dir: &Path) -> Vec<(String, i64, u64)> {
    let mut items = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return items,
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".md") {
            continue;
        }
        let id = name[..name.len() - 3].to_string();
        if !is_valid_snap_id(&id) {
            continue;
        }
        match entry.metadata() {
            Ok(m) if m.is_file() => items.push((id, ts_millis(&m), m.len())),
            _ => {}
        }
    }
    items.sort_by(|a, b| compare_snap_id(&b.0, &a.0)); // 新→旧
    items
}

/// 裁剪：仅保留最新 SNAP_KEEP_MAX 个（按 id 时间序从最旧删）；删除失败不阻断（best-effort）。
fn trim_snap_items(dir: &Path) {
    let items = list_snap_items(dir); // 新→旧
    for item in items.into_iter().skip(SNAP_KEEP_MAX) {
        let _ = fs::remove_file(dir.join(format!("{}.md", item.0)));
    }
}

/// 写一个快照；返回 (id, dedup, skipped_too_large)。
///   · > SNAP_MAX_BYTES → 静默跳过（不落盘）
///   · 最新快照逐字节相同 → 复用既有 id（不新建）
fn write_snapshot(user_data_dir: &Path, library_id: &str, rel: &str, text: &str) -> (String, bool, bool) {
    let bytes = text.len() as u64;
    if bytes > SNAP_MAX_BYTES {
        return (String::new(), false, true);
    }
    let dir = match snap_dir_of(user_data_dir, library_id, rel) {
        Some(d) => d,
        None => return (String::new(), false, true),
    };
    let _ = fs::create_dir_all(&dir);
    trim_snap_items(&dir); // 先自愈超限
    let latest = list_snap_items(&dir).first().map(|x| x.0.clone());
    if let Some(latest_id) = latest {
        if let Ok(prev) = fs::read_to_string(dir.join(format!("{}.md", latest_id))) {
            if prev == text {
                return (latest_id, true, false);
            }
        }
    }
    let now = Local::now();
    let base = snap_id(now, 1);
    let mut id = base.clone();
    let mut n: u32 = 1;
    while dir.join(format!("{}.md", id)).exists() {
        n += 1;
        id = format!("{}-{}", base, n);
    }
    let _ = fs::write(dir.join(format!("{}.md", id)), text);
    trim_snap_items(&dir); // 新增后可能 51 → 再裁一次
    (id, false, false)
}

/// 自动快照当前磁盘内容（best-effort，绝不打断保存）；覆盖写且内容有变时由 file_write 调用。
fn auto_snapshot(app: &AppHandle, library_id: &str, rel: &str, old_text: &str) {
    if library_id.is_empty() || rel.is_empty() {
        return;
    }
    let udd = app_data_dir(app);
    let _ = write_snapshot(&udd, library_id, rel, old_text);
}

fn app_data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_default()
}

fn count_words(text: &str) -> usize {
    text.chars().filter(|c| !c.is_whitespace()).count()
}

// ==================== history:list ====================
#[tauri::command]
pub fn history_list(app: AppHandle, args: Vec<Value>) -> Value {
    let library_id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_rel_history(&rel) {
        Some(s) => s,
        None => return json!({ "ok": false, "code": 1001, "message": "rel 不合法" }),
    };
    if find_lib(&app, &library_id).is_none() {
        return json!({ "ok": false, "code": 1003, "message": "文档库不存在" });
    }
    let udd = app_data_dir(&app);
    let dir = match snap_dir_of(&udd, &library_id, &v) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1006, "message": "路径越界，已拒绝" }),
    };
    let items: Vec<Value> = list_snap_items(&dir)
        .into_iter()
        .take(SNAP_KEEP_MAX)
        .map(|(id, ts, bytes)| json!({ "id": id, "ts": ts, "bytes": bytes }))
        .collect();
    json!({ "ok": true, "code": 0, "message": "成功", "data": { "rel": v, "items": items } })
}

// ==================== history:read ====================
#[tauri::command]
pub fn history_read(app: AppHandle, args: Vec<Value>) -> Value {
    let library_id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_rel_history(&rel) {
        Some(s) => s,
        None => return json!({ "ok": false, "code": 1001, "message": "rel 不合法" }),
    };
    if find_lib(&app, &library_id).is_none() {
        return json!({ "ok": false, "code": 1003, "message": "文档库不存在" });
    }
    if !is_valid_snap_id(&id) {
        return json!({ "ok": false, "code": 1001, "message": "快照 id 不合法" });
    }
    let udd = app_data_dir(&app);
    let dir = match snap_dir_of(&udd, &library_id, &v) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1006, "message": "路径越界，已拒绝" }),
    };
    let file = dir.join(format!("{}.md", id));
    if !file.is_file() {
        return json!({ "ok": false, "code": 4003, "message": "该版本不存在" });
    }
    let text = match fs::read_to_string(&file) {
        Ok(t) => t,
        Err(_) => return json!({ "ok": false, "code": 1003, "message": "版本读取失败" }),
    };
    json!({ "ok": true, "code": 0, "message": "成功", "data": { "id": id, "text": text, "bytes": text.len() as u64, "words": count_words(&text) } })
}

// ==================== history:restore ====================
// 顺序（门禁断言点）：先把「当前磁盘内容」打一次快照（保证回滚本身可撤），再写回该版本。
#[tauri::command]
pub fn history_restore(app: AppHandle, args: Vec<Value>) -> Value {
    let library_id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let id = args.get(2).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_rel_history(&rel) {
        Some(s) => s,
        None => return json!({ "ok": false, "code": 1001, "message": "rel 不合法" }),
    };
    let lib = match find_lib(&app, &library_id) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1003, "message": "文档库不存在" }),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "code": 1003, "message": "文档库不存在" }),
    };
    let abs = match safe_join(&lib_path, &v) {
        Ok(p) => p,
        Err(_) => return json!({ "ok": false, "code": 1006, "message": "路径越界，已拒绝" }),
    };
    if !is_valid_snap_id(&id) {
        return json!({ "ok": false, "code": 1001, "message": "快照 id 不合法" });
    }
    let udd = app_data_dir(&app);
    let dir = match snap_dir_of(&udd, &library_id, &v) {
        Some(d) => d,
        None => return json!({ "ok": false, "code": 1006, "message": "路径越界，已拒绝" }),
    };
    let file = dir.join(format!("{}.md", id));
    if !file.is_file() {
        return json!({ "ok": false, "code": 4003, "message": "该版本不存在" });
    }
    let text = match fs::read_to_string(&file) {
        Ok(t) => t,
        Err(_) => return json!({ "ok": false, "code": 1003, "message": "版本读取失败" }),
    };
    // (1) 先快照当前磁盘内容（回滚可撤；失败不阻断本次回滚）
    if abs.is_file() {
        if let Ok(old) = fs::read_to_string(&abs) {
            let _ = write_snapshot(&udd, &library_id, &v, &old);
        }
    }
    // (2) 再写回该版本
    if let Some(parent) = abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::write(&abs, &text).is_err() {
        return json!({ "ok": false, "code": 1003, "message": "文档写入失败" });
    }
    let mtime = fs::metadata(&abs)
        .ok()
        .and_then(|m| m.modified().ok())
        .map(|t| t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0))
        .unwrap_or(0.0);
    json!({ "ok": true, "code": 0, "message": "成功", "data": { "mtime": mtime, "bytes": text.len() as u64 } })
}

// ==================== history:snapshot（手动） ====================
#[tauri::command]
pub fn history_snapshot(app: AppHandle, args: Vec<Value>) -> Value {
    let library_id = args.get(0).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = args.get(1).and_then(|v| v.as_str()).unwrap_or("").to_string();
    let v = match validate_rel_history(&rel) {
        Some(s) => s,
        None => return json!({ "ok": false, "code": 1001, "message": "rel 不合法" }),
    };
    let lib = match find_lib(&app, &library_id) {
        Some(l) => l,
        None => return json!({ "ok": false, "code": 1003, "message": "文档库不存在" }),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return json!({ "ok": false, "code": 1003, "message": "文档库不存在" }),
    };
    let abs = match safe_join(&lib_path, &v) {
        Ok(p) => p,
        Err(_) => return json!({ "ok": false, "code": 1006, "message": "路径越界，已拒绝" }),
    };
    if !abs.is_file() {
        return json!({ "ok": false, "code": 4003, "message": "文档不存在" });
    }
    let text = match fs::read_to_string(&abs) {
        Ok(t) => t,
        Err(_) => return json!({ "ok": false, "code": 1003, "message": "文档读取失败" }),
    };
    let udd = app_data_dir(&app);
    let (id, _dedup, skipped) = write_snapshot(&udd, &library_id, &v, &text);
    if skipped {
        return json!({ "ok": false, "code": 1001, "message": "文档过大，未创建快照" });
    }
    json!({ "ok": true, "code": 0, "message": "成功", "data": { "id": id } })
}

// =====================================================================
// workbench（固定工作台入口区，替代 workbench:* 共 8 条通道）
//
// 对齐 workbench/index.js：每类型（日记 / 摘抄笔记 / 会议周报 / 待办）绑定一个
//   **固定绝对路径**（不随当前库切换），并可读写该目录内的文件。
//   通道：get / set / pick / browse / read / write / create / reveal
//
// ★★ 路径守卫**不复用 safe_join**：它的前缀比较是**大小写敏感**的，而 Windows 文件系统
//   大小写不敏感（`d:\` vs `D:\` 会被误判「路径越界」）。绑定路径是人手填/系统返回的，
//   必踩。这里改 case_fold + 前缀判定，与 workbench/index.js 的 isInside 同口径。
//
// ★ 已知降级（登记）：原版 workbench:get 的 todo 档查 SQLite `tasks` 表（v3.4 REQ#8）。
//   Tauri 侧无 SQLite（本机无 C 编译器，rusqlite 不可用）→ 回落 **md checkbox 扫描**，
//   与 stats 的 todo 派生口径一致（同源自洽）。接通 tasks 表须等 SQLite 赛道决策。
//
// 失败口径：{ ok:false, code:<E.*>, error:'<短码>', message }（E 码同 sync/errors.js）
// =====================================================================
const WB_KEYS: [&str; 4] = ["diary", "note", "meeting", "todo"];
// 扫描口径沿用 main.js 的 SKIP_DIRS / MAX_SCAN_DEPTH（与 workbench/index.js 一致）
const WB_SKIP_DIRS: [&str; 4] = ["node_modules", ".git", ".workbuddy", "$RECYCLE.BIN"];
const WB_MAX_SCAN_DEPTH: usize = 8;
const WB_MAX_FILES: usize = 500;

const WB_E_PARAM: i64 = 1001;
const WB_E_LOCAL_IO: i64 = 1003;
const WB_E_PATH_ESCAPE: i64 = 1006;
const WB_E_FILE_NOT_FOUND: i64 = 4003;
/// 保留以对齐 sync/errors.js 的错误码全集（当前所有失败路径都已显式带码，暂无兜底调用点）
#[allow(dead_code)]
const WB_E_UNKNOWN: i64 = 9001;

fn wb_label(k: &str) -> &'static str {
    match k {
        "diary" => "日记",
        "note" => "摘抄笔记",
        "meeting" => "会议周报",
        "todo" => "待办事项",
        _ => "",
    }
}

/// 未绑定时的回落目录名（相对当前库根）——与 renderer 的 TYPE_DEFS[].defPath 同源
fn wb_def_path(k: &str) -> &'static str {
    match k {
        "diary" => "日记",
        "note" => "笔记",
        "meeting" => "会议",
        "todo" => "待办",
        _ => "",
    }
}

fn wb_fail(code: i64, error: &str, message: &str) -> Value {
    json!({ "ok": false, "code": code, "error": error, "message": message })
}

fn wb_is_key(k: &str) -> bool {
    WB_KEYS.contains(&k)
}

/// Windows 下大小写归一（文件系统大小写不敏感）；其他平台保持原样。
fn wb_case_fold(p: &str) -> String {
    if cfg!(windows) {
        p.to_lowercase()
    } else {
        p.to_string()
    }
}

/// 绝对化 + 折叠 `./` `../`（等价 Node 的 path.resolve 的最小可用版）
fn wb_abs(p: &str) -> PathBuf {
    let t = p.trim();
    let pb = PathBuf::from(t).clean();
    if pb.is_absolute() {
        pb
    } else {
        std::env::current_dir()
            .map(|c| c.join(&pb).clean())
            .unwrap_or(pb)
    }
}

/// abs 是否落在 base 之下（含相等）——大小写不敏感 + 分隔符归一后的前缀判定。
fn wb_is_inside(base: &Path, abs: &Path) -> bool {
    let sep = if cfg!(windows) { "\\" } else { "/" };
    let norm = |p: &Path| -> String {
        let s = wb_case_fold(&p.to_string_lossy()).replace('/', sep);
        s.trim_end_matches(sep).to_string()
    };
    let fb = norm(base);
    let fa = norm(abs);
    if fa == fb || fb.is_empty() {
        return true;
    }
    fa.starts_with(&(fb + sep))
}

/// rel 合法性（纯字符串判定）：拒绝 空 / NUL / 以分隔符开头 / 盘符 / 任一段为 `..`。
/// 判据是「按 / 与 \ 切段后任一段 === '..'」，不是子串匹配（`a..b.md` 是合法名）。
fn wb_validate_rel(rel: &str) -> Result<String, &'static str> {
    let s = rel.trim();
    if s.is_empty() {
        return Err("empty");
    }
    if s.contains('\0') {
        return Err("escape");
    }
    if s.starts_with('/') || s.starts_with('\\') {
        return Err("escape");
    }
    let b = s.as_bytes();
    if b.len() >= 2 && b[1] == b':' {
        return Err("escape"); // Windows 盘符
    }
    if s.split(|c: char| c == '/' || c == '\\').any(|seg| seg == "..") {
        return Err("escape");
    }
    Ok(s.to_string())
}

struct WbDir {
    name: String,
    path: PathBuf,
    rel: String,
}

struct WbFile {
    name: String,
    rel: String,
    abs: PathBuf,
    size: u64,
    mtime: i64,
}

struct WbScan {
    dirs: Vec<WbDir>,
    files: Vec<WbFile>,
    truncated: bool,
}

fn wb_is_doc_name(n: &str) -> bool {
    let l = n.to_lowercase();
    l.ends_with(".md") || l.ends_with(".markdown") || l.ends_with(".txt")
}

/// 递归扫描目录（深度 ≤8、文件数 ≤500）：只收子目录 + md/markdown/txt；跳过 SKIP_DIRS 与 `.` 开头项。
/// 排序用字节序（JS 侧是 localeCompare('zh')，只影响展示顺序，集合一致）。
fn wb_scan_dir(root: &Path) -> WbScan {
    fn rec(dir: &Path, rel: &str, depth: usize, sc: &mut WbScan) {
        if sc.truncated || depth > WB_MAX_SCAN_DEPTH {
            return;
        }
        let rd = match fs::read_dir(dir) {
            Ok(r) => r,
            Err(_) => return,
        };
        let mut subdirs: Vec<(PathBuf, String)> = Vec::new();
        for entry in rd.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let child_rel = if rel.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", rel, name)
            };
            let ft = match entry.file_type() {
                Ok(t) => t,
                Err(_) => continue,
            };
            if ft.is_dir() {
                if WB_SKIP_DIRS.iter().any(|s| *s == name) {
                    continue;
                }
                let dabs = dir.join(&name);
                sc.dirs.push(WbDir { name: name.clone(), path: dabs.clone(), rel: child_rel.clone() });
                subdirs.push((dabs, child_rel));
            } else if ft.is_file() && wb_is_doc_name(&name) {
                let meta = entry.metadata().ok();
                let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let mtime = meta.as_ref().map(ts_millis).unwrap_or(0);
                let fabs = dir.join(&name);
                sc.files.push(WbFile { name, rel: child_rel, abs: fabs, size, mtime });
                if sc.files.len() >= WB_MAX_FILES {
                    sc.truncated = true;
                    return;
                }
            }
        }
        subdirs.sort_by(|a, b| a.1.cmp(&b.1));
        for (d, r) in subdirs {
            if sc.truncated {
                return;
            }
            rec(&d, &r, depth + 1, sc);
        }
    }
    let mut sc = WbScan { dirs: Vec::new(), files: Vec::new(), truncated: false };
    rec(root, "", 0, &mut sc);
    sc.dirs.sort_by(|a, b| a.rel.cmp(&b.rel));
    sc.files.sort_by(|a, b| a.rel.cmp(&b.rel));
    sc
}

/// 从文件名取日期（首个 `YYYY-MM-DD` 窗口；月/日越界 → None，与 JS DATE_RE 口径一致）。
fn wb_day_from_name(name: &str) -> Option<NaiveDate> {
    let b = name.as_bytes();
    if b.len() < 10 {
        return None;
    }
    for i in 0..=(b.len() - 10) {
        let s = &b[i..i + 10];
        if s[4] != b'-' || s[7] != b'-' {
            continue;
        }
        if !s[0..4].iter().all(|c| c.is_ascii_digit())
            || !s[5..7].iter().all(|c| c.is_ascii_digit())
            || !s[8..10].iter().all(|c| c.is_ascii_digit())
        {
            continue;
        }
        let y: i32 = std::str::from_utf8(&s[0..4]).ok()?.parse().ok()?;
        let mo: u32 = std::str::from_utf8(&s[5..7]).ok()?.parse().ok()?;
        let d: u32 = std::str::from_utf8(&s[8..10]).ok()?.parse().ok()?;
        if mo < 1 || mo > 12 || d < 1 || d > 31 {
            return None;
        }
        return NaiveDate::from_ymd_opt(y, mo, d);
    }
    None
}

/// 文件日期：优先文件名日期，回落 mtime（本地自然日）
fn wb_day_of_file(name: &str, mtime_ms: i64) -> Option<NaiveDate> {
    if let Some(d) = wb_day_from_name(name) {
        return Some(d);
    }
    if mtime_ms > 0 {
        return Local.timestamp_millis_opt(mtime_ms).single().map(|dt| dt.date_naive());
    }
    None
}

/// GFM 任务列表行 `^\s*[-*+]\s+\[([ xX])\]` → Some(true)=已完成 / Some(false)=未完成 / None=不是任务行
fn wb_todo_mark(line: &str) -> Option<bool> {
    let t = line.trim_start();
    let mut it = t.chars();
    let bullet = it.next()?;
    if bullet != '-' && bullet != '*' && bullet != '+' {
        return None;
    }
    let rest = it.as_str();
    if !rest.chars().next().map(|c| c.is_whitespace()).unwrap_or(false) {
        return None;
    }
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('[')?;
    let mut it2 = rest.chars();
    let mark = it2.next()?;
    if mark != ' ' && mark != 'x' && mark != 'X' {
        return None;
    }
    if it2.next()? != ']' {
        return None;
    }
    Some(mark != ' ')
}

/// 四类计数口径的**唯一实现**（对齐 computeCount）：
///   todo    : 目录内所有 .md 的 GFM 任务行 → { open, done }
///   diary   : 是否存在「今天」这一篇（文件名日期 或 文件头 400 字内出现 today 串）→ { today, total }
///   meeting : 本周（周一 ~ 下周一）命中文件数（文件名日期 或 mtime）→ { week, total }
///   note    : 文档总数 → { total }
fn wb_compute_count(key: &str, dir: Option<&Path>, today: NaiveDate) -> Value {
    let empty = match key {
        "diary" => json!({ "today": false, "total": 0 }),
        "note" => json!({ "total": 0 }),
        "meeting" => json!({ "week": 0, "total": 0 }),
        "todo" => json!({ "open": 0, "done": 0 }),
        _ => json!({}),
    };
    if !wb_is_key(key) {
        return empty;
    }
    let d = match dir {
        Some(d) => d,
        None => return empty,
    };
    if !d.is_dir() {
        return empty;
    }
    let sc = wb_scan_dir(d);
    let total = sc.files.len();

    match key {
        "note" => json!({ "total": total }),
        "todo" => {
            let mut open = 0i64;
            let mut done = 0i64;
            for f in sc.files.iter().filter(|f| f.name.to_lowercase().ends_with(".md")) {
                let raw = match fs::read_to_string(&f.abs) {
                    Ok(r) => r,
                    Err(_) => continue,
                };
                for line in raw.split('\n') {
                    match wb_todo_mark(line.trim_end_matches('\r')) {
                        Some(true) => done += 1,
                        Some(false) => open += 1,
                        None => {}
                    }
                }
            }
            json!({ "open": open, "done": done })
        }
        "diary" => {
            let today_s = today.format("%Y-%m-%d").to_string();
            let mut has = false;
            for f in &sc.files {
                if let Some(day) = wb_day_from_name(&f.name) {
                    if day == today {
                        has = true;
                        break;
                    }
                }
                let head: String = fs::read_to_string(&f.abs)
                    .map(|s| s.chars().take(400).collect())
                    .unwrap_or_default();
                if head.contains(&today_s) {
                    has = true;
                    break;
                }
            }
            json!({ "today": has, "total": total })
        }
        "meeting" => {
            let wd = today.weekday().num_days_from_monday() as i64;
            let start = today - Duration::days(wd);
            let end = start + Duration::days(7);
            let mut week = 0i64;
            for f in &sc.files {
                if let Some(day) = wb_day_of_file(&f.name, f.mtime) {
                    if day >= start && day < end {
                        week += 1;
                    }
                }
            }
            json!({ "week": week, "total": total })
        }
        _ => empty,
    }
}

/// 已绑定的绝对路径（settings.workbenchPaths[key] 非空 string）
fn wb_bound(settings: &Value, key: &str) -> Option<String> {
    settings
        .get("workbenchPaths")
        .and_then(|v| v.get(key))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 绑定路径唯一真源：已绑定 → 该绝对路径；未绑定 → 当前库 + typePaths[key] || DEF_PATH[key]
fn wb_path_of(app: &AppHandle, settings: &Value, key: &str) -> Option<PathBuf> {
    if let Some(b) = wb_bound(settings, key) {
        return Some(wb_abs(&b));
    }
    let lib = active_lib(app)?;
    let lib_path = lib_path_of(&lib)?;
    let tp = settings
        .get("typePaths")
        .and_then(|v| v.get(key))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let rel = tp.unwrap_or_else(|| wb_def_path(key).to_string());
    Some(wb_abs(&Path::new(&lib_path).join(rel).to_string_lossy()))
}

/// allowed roots：已登记库根 + 已绑定目录（去重、绝对化、大小写折叠后比对）
fn wb_allowed_roots(settings: &Value) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let push = |raw: &str, out: &mut Vec<PathBuf>, seen: &mut Vec<String>| {
        let t = raw.trim();
        if t.is_empty() {
            return;
        }
        let r = wb_abs(t);
        let k = wb_case_fold(&r.to_string_lossy());
        if seen.iter().any(|x| *x == k) {
            return;
        }
        seen.push(k);
        out.push(r);
    };
    if let Some(libs) = settings.get("libraries").and_then(|v| v.as_array()) {
        for l in libs {
            if let Some(p) = l.get("path").and_then(|v| v.as_str()) {
                push(p, &mut out, &mut seen);
            }
        }
    }
    for k in WB_KEYS {
        if let Some(p) = settings.get("workbenchPaths").and_then(|v| v.get(k)).and_then(|v| v.as_str()) {
            push(p, &mut out, &mut seen);
        }
    }
    out
}

fn wb_inside_any_root(settings: &Value, abs: &Path) -> bool {
    wb_allowed_roots(settings).iter().any(|r| wb_is_inside(r, abs))
}

/// 该绝对路径落在哪个已登记库内（无则 null）
fn wb_find_lib_containing(settings: &Value, abs: &Path) -> Value {
    if let Some(libs) = settings.get("libraries").and_then(|v| v.as_array()) {
        for l in libs {
            if let Some(p) = l.get("path").and_then(|v| v.as_str()) {
                if wb_is_inside(&wb_abs(p), abs) {
                    return json!({
                        "id": l.get("id").cloned().unwrap_or(Value::Null),
                        "name": l.get("name").cloned().unwrap_or(Value::Null)
                    });
                }
            }
        }
    }
    Value::Null
}

/// 解析 {key, rel} → 落点 abs（isInside + insideAnyRoot 双守卫）
fn wb_resolve(app: &AppHandle, settings: &Value, key: &str, rel: &str) -> Result<PathBuf, Value> {
    if !wb_is_key(key) {
        return Err(wb_fail(WB_E_PARAM, "BAD_KEY", "未知工作台类型"));
    }
    let base = match wb_path_of(app, settings, key) {
        Some(b) => b,
        None => return Err(wb_fail(WB_E_PARAM, "NO_BASE", "未绑定且无当前库")),
    };
    let v = match wb_validate_rel(rel) {
        Ok(s) => s,
        Err("empty") => return Err(wb_fail(WB_E_PARAM, "BAD_REL", "rel 不能为空")),
        Err(_) => return Err(wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝")),
    };
    let abs = base.join(&v).clean();
    if !wb_is_inside(&base, &abs) {
        return Err(wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝"));
    }
    if !wb_inside_any_root(settings, &abs) {
        return Err(wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝")); // 双保险
    }
    Ok(abs)
}

// ==================== workbench:get ====================
#[tauri::command]
pub fn workbench_get(app: AppHandle, _args: Vec<Value>) -> Value {
    let settings = load_settings(&app);
    let today = Local::now().date_naive();
    let items: Vec<Value> = WB_KEYS
        .iter()
        .map(|key| {
            let p = wb_path_of(&app, &settings, key);
            let exists = p.as_ref().map(|x| x.exists()).unwrap_or(false);
            let is_dir = p.as_ref().map(|x| x.is_dir()).unwrap_or(false);
            let inside_lib = match &p {
                Some(pp) if exists => wb_find_lib_containing(&settings, pp),
                _ => Value::Null,
            };
            let count = wb_compute_count(key, p.as_deref(), today);
            json!({
                "key": key,
                "label": wb_label(key),
                "path": p.map(|x| x.to_string_lossy().to_string()),
                "exists": exists,
                "isDir": is_dir,
                "insideLib": inside_lib,
                "fallback": wb_bound(&settings, key).is_none(),
                "count": count
            })
        })
        .collect();
    json!({ "ok": true, "items": items })
}

// ==================== workbench:set ====================
#[tauri::command]
pub fn workbench_set(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let key = a.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !wb_is_key(&key) {
        return wb_fail(WB_E_PARAM, "BAD_KEY", "未知工作台类型");
    }
    let mut settings = load_settings(&app);
    if !settings.is_object() {
        settings = json!({});
    }
    if !matches!(settings.get("workbenchPaths"), Some(Value::Object(_))) {
        settings["workbenchPaths"] = json!({});
    }
    let raw = a.get("path");
    let clear = match raw {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => s.is_empty(),
        _ => false,
    };
    if clear {
        settings["workbenchPaths"][key.as_str()] = Value::Null; // null = 恢复回落
        save_settings(&app, &settings);
        return json!({ "ok": true, "settings": settings });
    }
    let p = raw.and_then(|v| v.as_str()).unwrap_or("").to_string();
    if !Path::new(&p).is_absolute() {
        return wb_fail(WB_E_PARAM, "BAD_PATH", "必须是绝对路径");
    }
    let st = match fs::metadata(&p) {
        Ok(m) => m,
        Err(_) => return wb_fail(WB_E_PARAM, "BAD_PATH", "路径不存在"),
    };
    if !st.is_dir() {
        return wb_fail(WB_E_PARAM, "BAD_PATH", "必须是目录");
    }
    let resolved = wb_abs(&p);
    settings["workbenchPaths"][key.as_str()] = json!(resolved.to_string_lossy().to_string());
    save_settings(&app, &settings);
    json!({ "ok": true, "settings": settings })
}

// ==================== workbench:pick ====================
#[tauri::command]
pub fn workbench_pick(app: AppHandle, args: Vec<Value>) -> Value {
    use tauri_plugin_dialog::DialogExt;
    let start = args
        .get(0)
        .and_then(|v| v.get("startPath"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let mut b = app.dialog().file().set_title("选择工作台目录");
    if let Some(s) = start {
        b = b.set_directory(s);
    }
    match b.blocking_pick_folder() {
        Some(p) => json!({ "ok": true, "path": p.to_string() }),
        None => json!({ "ok": true, "path": null }),
    }
}

// ==================== workbench:browse ====================
#[tauri::command]
pub fn workbench_browse(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let raw = a.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if raw.is_empty() || !Path::new(&raw).is_absolute() {
        return wb_fail(WB_E_PARAM, "BAD_PATH", "需要绝对路径");
    }
    let settings = load_settings(&app);
    let abs = wb_abs(&raw);
    if !wb_inside_any_root(&settings, &abs) {
        return wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝"); // 只放行 allowed roots 之下
    }
    match fs::metadata(&abs) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return wb_fail(WB_E_PARAM, "BAD_PATH", "不是目录"),
        Err(_) => return wb_fail(WB_E_FILE_NOT_FOUND, "FILE_NOT_FOUND", "目录不存在"),
    }
    let sc = wb_scan_dir(&abs);
    json!({
        "ok": true,
        "dirs": sc.dirs.iter().map(|d| json!({
            "name": d.name, "path": d.path.to_string_lossy().to_string(), "rel": d.rel
        })).collect::<Vec<_>>(),
        "files": sc.files.iter().map(|f| json!({
            "name": f.name, "rel": f.rel, "abs": f.abs.to_string_lossy().to_string(),
            "size": f.size, "mtime": f.mtime as f64
        })).collect::<Vec<_>>(),
        "truncated": sc.truncated
    })
}

// ==================== workbench:read ====================
#[tauri::command]
pub fn workbench_read(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let key = a.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let settings = load_settings(&app);
    let abs = match wb_resolve(&app, &settings, &key, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    if !abs.is_file() {
        return wb_fail(WB_E_FILE_NOT_FOUND, "FILE_NOT_FOUND", "文件不存在");
    }
    match fs::read_to_string(&abs) {
        Ok(c) => json!({ "ok": true, "content": c }),
        Err(_) => wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "文件读取失败"),
    }
}

// ==================== workbench:write ====================
#[tauri::command]
pub fn workbench_write(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let key = a.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let content = a.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let settings = load_settings(&app);
    let abs = match wb_resolve(&app, &settings, &key, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    if let Some(parent) = abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if fs::write(&abs, &content).is_err() {
        return wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "文件写入失败");
    }
    let mtime = fs::metadata(&abs).map(|m| ts_millis(&m)).unwrap_or(0);
    json!({ "ok": true, "mtime": mtime as f64 })
}

// ==================== workbench:create ====================
#[tauri::command]
pub fn workbench_create(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let key = a.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let content = a.get("content").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let settings = load_settings(&app);
    let abs = match wb_resolve(&app, &settings, &key, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    if abs.exists() {
        return wb_fail(WB_E_PARAM, "EXISTS", "文件已存在");
    }
    if let Some(parent) = abs.parent() {
        let _ = fs::create_dir_all(parent);
    }
    // create_new = 不覆盖（原子），对齐 fs.writeFileSync flag:'wx'
    match fs::OpenOptions::new().write(true).create_new(true).open(&abs) {
        Ok(mut f) => {
            use std::io::Write;
            if f.write_all(content.as_bytes()).is_err() {
                return wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "文件创建失败");
            }
        }
        Err(e) => {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                return wb_fail(WB_E_PARAM, "EXISTS", "文件已存在");
            }
            return wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "文件创建失败");
        }
    }
    json!({ "ok": true })
}

// ==================== workbench:reveal ====================
// 只做「定位」，不改任何文件：
//   文件 → reveal_item_in_dir（资源管理器选中 / Finder reveal）
//   目录 → open_path（打开为窗口）
//   ★ 失败文案一律固定串，绝不回传系统原文（原文含用户绝对路径，会经 toast/日志外泄）。
#[tauri::command]
pub fn workbench_reveal(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let key = a.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let settings = load_settings(&app);

    let abs = if wb_is_key(&key) {
        match wb_resolve(&app, &settings, &key, &rel) {
            Ok(x) => x,
            Err(e) => return e,
        }
    } else {
        // 库内普通文档：以当前库为根，复用同一套守卫
        let lib = match active_lib(&app) {
            Some(l) => l,
            None => return wb_fail(WB_E_PARAM, "NO_BASE", "未打开文档库"),
        };
        let lib_path = match lib_path_of(&lib) {
            Some(p) => p,
            None => return wb_fail(WB_E_PARAM, "NO_BASE", "未打开文档库"),
        };
        let v = match wb_validate_rel(&rel) {
            Ok(s) => s,
            Err("empty") => return wb_fail(WB_E_PARAM, "BAD_REL", "rel 不能为空"),
            Err(_) => return wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝"),
        };
        let base = wb_abs(&lib_path);
        let abs = base.join(&v).clean();
        if !wb_is_inside(&base, &abs) || !wb_inside_any_root(&settings, &abs) {
            return wb_fail(WB_E_PATH_ESCAPE, "PATH_ESCAPE", "路径越界，已拒绝");
        }
        abs
    };

    let is_file = abs.is_file();
    let is_dir = abs.is_dir();
    if !is_file && !is_dir {
        return wb_fail(WB_E_FILE_NOT_FOUND, "FILE_NOT_FOUND", "文件或文件夹不存在");
    }
    if is_dir {
        use tauri_plugin_opener::OpenerExt;
        return match app.opener().open_path(abs.to_string_lossy().to_string(), None::<String>) {
            Ok(_) => json!({ "ok": true, "kind": "dir" }),
            Err(_) => wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "打开文件夹失败"),
        };
    }
    match tauri_plugin_opener::reveal_item_in_dir(&abs) {
        Ok(_) => json!({ "ok": true }),
        Err(_) => wb_fail(WB_E_LOCAL_IO, "LOCAL_IO", "打开所在文件夹失败"),
    }
}

// =====================================================================
// prompts（自定义 Prompt 模板，替代 prompts:list / save / delete 3 通道）
//
// 存储：<app_data_dir>/prompts.json —— 数组，元素 { id, name, text, createdAt, updatedAt }
//   · id = <ms 的 base36> + 3 位 base36 随机（同毫秒防撞）
//   · 上限 50 条：新增超限**报错**（不静默丢弃）；按 id 更新不计入上限
// 响应：{ ok, prompts } / { ok, prompt, prompts } / { ok:false, error }
// 说明：name/text 长度按 Unicode 字符计（JS 侧是 UTF-16 码元，仅 emoji 场景有 ±1 差异）。
// =====================================================================
const PP_NAME_MAX: usize = 30;
const PP_TEXT_MAX: usize = 2000;
const PP_PROMPT_MAX: usize = 50;

fn pp_str(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

fn pp_base36(mut n: u64) -> String {
    const D: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".to_string();
    }
    let mut out: Vec<u8> = Vec::new();
    while n > 0 {
        out.push(D[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// std 内可用的随机源（RandomState 每实例带随机种子），避免为一个 id 引入 rand crate。
fn pp_rand_u64() -> u64 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut h = RandomState::new().build_hasher();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    h.write_u64(nanos);
    h.finish()
}

/// 生成不与 existing 冲突的 id
fn pp_new_id(existing: &[Value]) -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let base = pp_base36(ms);
    for _ in 0..50 {
        let r = pp_rand_u64() % 46656;
        let cand = format!("{}{:0>3}", base, pp_base36(r));
        let clash = existing
            .iter()
            .any(|p| p.get("id").and_then(|v| v.as_str()) == Some(cand.as_str()));
        if !clash {
            return cand;
        }
    }
    format!("{}-{}", base, pp_base36(pp_rand_u64()))
}

/// 入参校验：name 去空白后 1..30；text 去首尾空白后非空且 ≤2000（正文原样保留）
fn pp_validate(input: &Value) -> Result<(String, String), String> {
    let name = pp_str(input.get("name")).trim().to_string();
    let text = pp_str(input.get("text"));
    if name.is_empty() {
        return Err("名称不能为空".to_string());
    }
    if name.chars().count() > PP_NAME_MAX {
        return Err(format!("名称最多 {} 个字", PP_NAME_MAX));
    }
    if text.trim().is_empty() {
        return Err("内容不能为空".to_string());
    }
    if text.chars().count() > PP_TEXT_MAX {
        return Err(format!("内容最多 {} 个字", PP_TEXT_MAX));
    }
    Ok((name, text))
}

/// 归一持久化列表：丢非对象/缺 id 项，字段强制字符串，截断到上限（防手改 json 撑爆）
fn pp_normalize(raw: &Value) -> Vec<Value> {
    let arr = match raw.as_array() {
        Some(a) => a,
        None => return Vec::new(),
    };
    arr.iter()
        .filter(|p| p.is_object())
        .filter(|p| p.get("id").and_then(|v| v.as_str()).map(|s| !s.is_empty()).unwrap_or(false))
        .map(|p| {
            json!({
                "id": pp_str(p.get("id")),
                "name": pp_str(p.get("name")),
                "text": pp_str(p.get("text")),
                "createdAt": pp_str(p.get("createdAt")),
                "updatedAt": pp_str(p.get("updatedAt")),
            })
        })
        .take(PP_PROMPT_MAX)
        .collect()
}

fn pp_now_iso() -> String {
    Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// 新增或按 id 更新 → (list, prompt) 或 Err(错误文案)
fn pp_upsert(list: &[Value], input: &Value, now_iso: &str) -> Result<(Vec<Value>, Value), String> {
    let (name, text) = pp_validate(input)?;
    let mut arr: Vec<Value> = list.to_vec();
    let id = input
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if !id.is_empty() {
        let idx = arr
            .iter()
            .position(|p| p.get("id").and_then(|v| v.as_str()) == Some(id.as_str()));
        let idx = match idx {
            Some(i) => i,
            None => return Err(format!("Prompt 不存在：{}", id)),
        };
        let created = arr
            .get(idx)
            .and_then(|p| p.get("createdAt"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| now_iso.to_string());
        let next = json!({
            "id": id, "name": name, "text": text,
            "createdAt": created, "updatedAt": now_iso
        });
        arr[idx] = next.clone();
        return Ok((arr, next));
    }
    if arr.len() >= PP_PROMPT_MAX {
        return Err(format!("最多保存 {} 条 Prompt，请先删除后再新增", PP_PROMPT_MAX));
    }
    let next = json!({
        "id": pp_new_id(&arr), "name": name, "text": text,
        "createdAt": now_iso, "updatedAt": now_iso
    });
    arr.push(next.clone());
    Ok((arr, next))
}

/// 按 id 删除
fn pp_delete(list: &[Value], id: &str) -> Result<Vec<Value>, String> {
    let mut arr: Vec<Value> = list.to_vec();
    let idx = arr
        .iter()
        .position(|p| p.get("id").and_then(|v| v.as_str()) == Some(id));
    let idx = match idx {
        Some(i) => i,
        None => return Err(format!("Prompt 不存在：{}", id)),
    };
    arr.remove(idx);
    Ok(arr)
}

fn pp_file(app: &AppHandle) -> PathBuf {
    app_data_dir(app).join("prompts.json")
}

fn pp_read(app: &AppHandle) -> Vec<Value> {
    match fs::read_to_string(pp_file(app)) {
        Ok(s) => match serde_json::from_str::<Value>(&s) {
            Ok(v) => pp_normalize(&v),
            Err(_) => Vec::new(), // 坏 JSON = 空列表（不崩）
        },
        Err(_) => Vec::new(), // 无文件 = 空列表
    }
}

fn pp_write(app: &AppHandle, list: &[Value]) -> Result<(), String> {
    let p = pp_file(app);
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(&Value::Array(list.to_vec())).map_err(|e| e.to_string())?;
    fs::write(&p, body).map_err(|e| e.to_string())
}

// ==================== prompts:list ====================
#[tauri::command]
pub fn prompts_list(app: AppHandle, _args: Vec<Value>) -> Value {
    json!({ "ok": true, "prompts": pp_read(&app) })
}

// ==================== prompts:save ====================
#[tauri::command]
pub fn prompts_save(app: AppHandle, args: Vec<Value>) -> Value {
    let input = args.get(0).cloned().unwrap_or(Value::Null);
    let input = if input.is_object() { input } else { json!({}) };
    let now = pp_now_iso();
    let (list, prompt) = match pp_upsert(&pp_read(&app), &input, &now) {
        Ok(x) => x,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if let Err(e) = pp_write(&app, &list) {
        return json!({ "ok": false, "error": format!("保存失败：{}", e) });
    }
    json!({ "ok": true, "prompt": prompt, "prompts": list })
}

// ==================== prompts:delete ====================
#[tauri::command]
pub fn prompts_delete(app: AppHandle, args: Vec<Value>) -> Value {
    // 兼容两种入参：'<id>'（字符串）或 { id }（对象）
    let raw = args.get(0).cloned().unwrap_or(Value::Null);
    let id = match &raw {
        Value::String(s) => s.clone(),
        v if v.is_object() => v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string(),
        _ => String::new(),
    };
    let list = match pp_delete(&pp_read(&app), &id) {
        Ok(x) => x,
        Err(e) => return json!({ "ok": false, "error": e }),
    };
    if let Err(e) = pp_write(&app, &list) {
        return json!({ "ok": false, "error": format!("删除失败：{}", e) });
    }
    json!({ "ok": true, "prompts": list })
}

// =====================================================================
// storyboard（AI 素材产出目录，替代 storyboard:outputs / ensureDir / openOutput 3 通道）
//
// 目录布局：`<库>/素材/<分镜名>/`（分镜名 = 分镜卡标题，**不是**文档 rel）
// 响应：{ ok, code, message, data }（错误码同 sync/errors.js）
//   outputs   → data:{ dir, files:[{name,size,mtimeMs}] }；目录不存在 → 空数组（不是错误）
//   ensureDir → data:{ dir, created, generate }；建目录 + 目录内自写 .gitignore（一行 `*`）
//   openOutput→ data:{ path }；交系统默认程序打开
//
// ★ 已知降级（登记）：原版 ensureDir 带 adapter 时经 `ctx.gateInvoke` 调
//   `glean.storyboard_generate`（AI 审批闸门 + 提示词编译）。Tauri 侧无 AI 链路 →
//   **fail-closed**：返回 NOT_CONFIGURED，且**零副作用**（不建目录），与原版
//   「先闸门、后落盘」的拒绝语义一致。
// =====================================================================
const SB_ROOT: &str = "素材";
const SB_GITIGNORE: &str = ".gitignore";
const SB_GITIGNORE_BODY: &str = "*\n";
const SB_NAME_MAX: usize = 80;

const SB_E_PARAM: i64 = 1001;
const SB_E_NOT_CONFIGURED: i64 = 1002;
const SB_E_LOCAL_IO: i64 = 1003;
const SB_E_PATH_ESCAPE: i64 = 1006;
const SB_E_FILE_NOT_FOUND: i64 = 4003;

fn sb_ok(data: Value) -> Value {
    json!({ "ok": true, "code": 0, "message": "成功", "data": data })
}

fn sb_fail(code: i64, message: &str) -> Value {
    json!({ "ok": false, "code": code, "message": message, "data": Value::Null })
}

/// 分镜名净化：非法字符 → `_`，去尾点尾空格，超长截断。**判定顺序是契约的一部分**：
///   trim → 非法字符替换 → 纯 `.`/`..` 判穿越（必须早于去尾点）→ 去尾点空格 → trim → 截断再削尾。
fn sb_sanitize(title: &str) -> Result<(String, bool), &'static str> {
    let mut s = title.trim().to_string();
    if s.is_empty() {
        return Err("empty");
    }
    // Windows 九个非法字符 + C0 控制字符
    s = s
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) < 0x20 {
                '_'
            } else {
                c
            }
        })
        .collect();
    if s == "." || s == ".." {
        return Err("escape");
    }
    s = s.trim_end_matches(|c| c == '.' || c == ' ').to_string();
    s = s.trim().to_string();
    if s.is_empty() {
        return Err("empty");
    }
    let mut truncated = false;
    if s.chars().count() > SB_NAME_MAX {
        s = s.chars().take(SB_NAME_MAX).collect::<String>();
        s = s.trim_end_matches(|c| c == '.' || c == ' ').to_string();
        truncated = true;
        if s.is_empty() {
            return Err("empty");
        }
    }
    Ok((s, truncated))
}

/// 分镜名 → 库内相对目录（`素材/<分镜名>`）
fn sb_material_rel(name: &str) -> String {
    format!("{}/{}", SB_ROOT, name)
}

/// 列目录：不存在 / 不是目录 → 空数组（不是错误）；只收普通文件；跳过自写的 .gitignore
fn sb_list_files(dir: &Path) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let rd = match fs::read_dir(dir) {
        Ok(r) => r,
        Err(_) => return out,
    };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name == SB_GITIGNORE {
            continue; // 记账文件，不是「素材产出」
        }
        match e.file_type() {
            Ok(t) if t.is_file() => {}
            _ => continue,
        }
        if let Ok(m) = e.metadata() {
            out.push(json!({
                "name": name,
                "size": m.len(),
                "mtimeMs": ts_millis(&m) as f64
            }));
        }
    }
    out.sort_by(|a, b| {
        a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or(""))
    });
    out
}

/// 公共前置：分镜名净化 + 库存在 + 落在库内（safe_join 归一后判定）
fn sb_resolve(app: &AppHandle, lib_id: &str, rel: &str) -> Result<(String, PathBuf), Value> {
    let (name, _truncated) = match sb_sanitize(rel) {
        Ok(x) => x,
        Err("empty") => {
            return Err(sb_fail(SB_E_PARAM, "分镜名为空（分镜卡标题必须是有效字符），已拒绝"))
        }
        Err(_) => return Err(sb_fail(SB_E_PARAM, "分镜名不合法（疑似目录穿越），已拒绝")),
    };
    let lib = match find_lib(app, lib_id) {
        Some(l) => l,
        None => return Err(sb_fail(SB_E_LOCAL_IO, "文档库不存在")),
    };
    let lib_path = match lib_path_of(&lib) {
        Some(p) => p,
        None => return Err(sb_fail(SB_E_LOCAL_IO, "文档库不存在")),
    };
    let dir = match safe_join(&lib_path, &sb_material_rel(&name)) {
        Ok(d) => d,
        Err(_) => return Err(sb_fail(SB_E_PATH_ESCAPE, "路径越界，已拒绝")),
    };
    Ok((name, dir))
}

// ==================== storyboard:outputs ====================
#[tauri::command]
pub fn storyboard_outputs(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let lib_id = a.get("libId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (_name, dir) = match sb_resolve(&app, &lib_id, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    sb_ok(json!({
        "dir": dir.to_string_lossy().to_string(),
        "files": sb_list_files(&dir)
    }))
}

// ==================== storyboard:ensureDir ====================
#[tauri::command]
pub fn storyboard_ensure_dir(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let lib_id = a.get("libId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (_name, dir) = match sb_resolve(&app, &lib_id, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let adapter = a
        .get("adapter")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if !adapter.is_empty() {
        // ★ 先闸门、后落盘：Tauri 侧无 AI 审批链路 → 直接拒，且不建目录（零副作用）
        let mut v = sb_fail(
            SB_E_NOT_CONFIGURED,
            "该平台 API 未接入（Tauri 侧无 AI 审批链路）：未编译提示词、未创建素材目录",
        );
        v["denied"] = json!(false);
        return v;
    }
    let existed = dir.exists();
    if fs::create_dir_all(&dir).is_err() {
        return sb_fail(SB_E_LOCAL_IO, "素材目录创建失败");
    }
    // git 隔离 ①：只在本分镜目录内写 .gitignore（内容一行 `*`），库根 .gitignore 不碰
    if fs::write(dir.join(SB_GITIGNORE), SB_GITIGNORE_BODY).is_err() {
        return sb_fail(
            SB_E_LOCAL_IO,
            "素材目录已建，但 .gitignore 写入失败（素材可能被提交）",
        );
    }
    sb_ok(json!({
        "dir": dir.to_string_lossy().to_string(),
        "created": !existed,
        "generate": Value::Null
    }))
}

// ==================== storyboard:openOutput ====================
#[tauri::command]
pub fn storyboard_open_output(app: AppHandle, args: Vec<Value>) -> Value {
    let a = args.get(0).cloned().unwrap_or(Value::Null);
    let lib_id = a.get("libId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let rel = a.get("rel").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let (_name, dir) = match sb_resolve(&app, &lib_id, &rel) {
        Ok(x) => x,
        Err(e) => return e,
    };
    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    if name.is_empty() {
        return sb_fail(SB_E_PARAM, "素材文件名不能为空");
    }
    // 文件名必须是**单段**：分隔符 / NUL / `.` / `..` 一律拒 —— 打开文件的路径不猜
    if name.contains('\0') || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return sb_fail(SB_E_PATH_ESCAPE, "路径越界，已拒绝");
    }
    let abs = match safe_join(&dir.to_string_lossy(), &name) {
        Ok(p) => p,
        Err(_) => return sb_fail(SB_E_PATH_ESCAPE, "路径越界，已拒绝"),
    };
    // 二次收口：解析后必须仍在分镜目录内（Path 组件级比较，比字符串前缀可靠）
    let root_abs = dir.clean();
    let file_abs = abs.clean();
    if file_abs != root_abs && !file_abs.starts_with(&root_abs) {
        return sb_fail(SB_E_PATH_ESCAPE, "路径越界，已拒绝");
    }
    if !file_abs.is_file() {
        return sb_fail(SB_E_FILE_NOT_FOUND, "素材文件不存在");
    }
    use tauri_plugin_opener::OpenerExt;
    match app
        .opener()
        .open_path(file_abs.to_string_lossy().to_string(), None::<String>)
    {
        Ok(_) => sb_ok(json!({ "path": file_abs.to_string_lossy().to_string() })),
        Err(_) => sb_fail(SB_E_LOCAL_IO, "系统播放器无法打开"),
    }
}

#[cfg(test)]
mod stats_tests {
    use super::*;
    fn mk_doc(id: &str, day: &str, dtype: &str, words: u32, lib: &str) -> DocRec {
        DocRec {
            library_id: lib.to_string(),
            rel: format!("{}/{}", id, day),
            dir_rel: String::new(),
            name: format!("{}.md", day),
            title: id.to_string(),
            doc_date: Some(day.to_string()),
            fallback_day: day.to_string(),
            author: String::new(),
            book_title: String::new(),
            doc_type: dtype.to_string(),
            word_count: words,
            tags: vec![],
            people: vec![],
        }
    }
    fn mk_todo(done: bool, due: Option<&str>) -> TodoRec {
        TodoRec {
            doc_idx: 0,
            line_no: 1,
            text: "x".to_string(),
            done,
            due_date: due.map(|s| s.to_string()),
            scope: "body".to_string(),
        }
    }
    #[test]
    fn test_bucket_day() {
        let docs = vec![
            mk_doc("a", "2026-01-01", "日记", 100, "lib-1"),
            mk_doc("b", "2026-01-02", "日记", 50, "lib-1"),
            mk_doc("c", "2026-02-01", "摘抄笔记", 200, "lib-1"),
        ];
        let a = json!({ "dim": "day", "from": "2026-01-01", "to": "2026-01-31", "docType": "diary" });
        let lib = Some("lib-1".to_string());
        let r = bucket_documents(&docs, &lib, &a);
        assert_eq!(r["totals"]["docs"].as_i64().unwrap(), 2);
        assert_eq!(r["totals"]["words"].as_i64().unwrap(), 150);
        // 桶补 0：1 月应有 31 天
        assert_eq!(r["xAxis"].as_array().unwrap().len(), 31);
    }
    #[test]
    fn test_bucket_month() {
        let docs = vec![mk_doc("a", "2026-01-15", "日记", 10, "lib-1"), mk_doc("b", "2026-03-15", "日记", 20, "lib-1")];
        let a = json!({ "dim": "month", "from": "2026-01-01", "to": "2026-03-31" });
        let r = bucket_documents(&docs, &Some("lib-1".to_string()), &a);
        assert_eq!(r["xAxis"].as_array().unwrap().len(), 3);
        assert_eq!(r["totals"]["docs"].as_i64().unwrap(), 2);
    }
    #[test]
    fn test_distribute_type() {
        let docs = vec![
            mk_doc("a", "2026-01-01", "日记", 10, "lib-1"),
            mk_doc("b", "2026-01-02", "摘抄笔记", 10, "lib-1"),
            mk_doc("c", "2026-01-03", "摘抄笔记", 10, "lib-1"),
        ];
        let a = json!({ "by": "type" });
        let r = distribute(&docs, &[], &Some("lib-1".to_string()), &a);
        let pairs = r["pairs"].as_array().unwrap();
        let note = pairs.iter().find(|p| p["name"].as_str() == Some("摘抄笔记")).unwrap();
        assert_eq!(note["value"].as_i64().unwrap(), 2);
        let diary = pairs.iter().find(|p| p["name"].as_str() == Some("日记")).unwrap();
        assert_eq!(diary["value"].as_i64().unwrap(), 1);
    }
    #[test]
    fn test_todo_stats_kpi() {
        let docs = vec![mk_doc("a", "2026-01-01", "待办事项", 10, "lib-1")];
        let todos = vec![mk_todo(true, None), mk_todo(false, None), mk_todo(false, Some("2020-01-01"))];
        let mut daily = HashMap::new();
        daily.insert(("2026-01-01".to_string(), "lib-1".to_string()), DailyRec { todos_done: 5, ..Default::default() });
        let a = json!({ "from": "2026-01-01", "to": "2026-01-03" });
        let r = todo_stats(&docs, &todos, &daily, &Some("lib-1".to_string()), &a);
        assert_eq!(r["kpi"]["total"].as_i64().unwrap(), 3);
        assert_eq!(r["kpi"]["done"].as_i64().unwrap(), 1);
        assert_eq!(r["kpi"]["overdue"].as_i64().unwrap(), 1);
        assert_eq!(r["kpi"]["rate"].as_f64().unwrap(), 1.0 / 3.0);
        // 累计趋势：起始日 2026-01-01，todos_done=5
        assert_eq!(r["series"][1]["data"][0].as_i64().unwrap(), 5);
    }
    #[test]
    fn test_iso_week() {
        // 2026-01-01 是周四 → 其 ISO 周应含该周四，归 2026 年
        assert_eq!(iso_week("2026-01-01").unwrap(), "2026-W01");
    }
}

#[cfg(test)]
mod history_tests {
    use super::*;
    use std::fs;

    fn tmp_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("glean_hist_{}_{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&p);
        let _ = fs::create_dir_all(&p);
        p
    }

    #[test]
    fn test_validate_rel_history() {
        assert!(validate_rel_history("a/b.md").is_some());
        assert!(validate_rel_history("note/2026.md").is_some());
        assert!(validate_rel_history("a..b.md").is_some()); // 合法文件名（非 '..' 段）
        assert!(validate_rel_history("").is_none());
        assert!(validate_rel_history("  ").is_none());
        assert!(validate_rel_history("/abs").is_none());
        assert!(validate_rel_history("\\abs").is_none());
        assert!(validate_rel_history("C:/x").is_none());
        assert!(validate_rel_history("a/../b").is_none());
        assert!(validate_rel_history("..").is_none());
    }

    #[test]
    fn test_snap_dir_name() {
        assert_eq!(snap_dir_name("a/b.md"), "a%2Fb.md");
        assert_eq!(snap_dir_name("笔记/2026.md"), "%E7%AC%94%E8%AE%B0%2F2026.md");
        assert_eq!(snap_dir_name("a-b_c.d"), "a-b_c.d");
        // 反斜杠也被编码（天然无路径分隔符）
        assert_eq!(snap_dir_name("a\\b.md"), "a%5Cb.md");
    }

    #[test]
    fn test_is_valid_snap_id() {
        assert!(is_valid_snap_id("20260101-120000-000"));
        assert!(is_valid_snap_id("20260101-120000-000-2"));
        assert!(is_valid_snap_id("20260101-120000-000-12"));
        assert!(!is_valid_snap_id("x"));
        assert!(!is_valid_snap_id("20260101-120000-00")); // 毫秒只 2 位
        assert!(!is_valid_snap_id("20260101-120000-000-")); // 尾横杠无数字
        assert!(!is_valid_snap_id("20260101_120000_000")); // 分隔符错
    }

    #[test]
    fn test_compare_snap_id() {
        use std::cmp::Ordering;
        assert_eq!(compare_snap_id("20260101-120000-000", "20260101-120000-001"), Ordering::Less);
        assert_eq!(compare_snap_id("20260101-120000-000", "20260101-120000-000-2"), Ordering::Less);
        assert_eq!(compare_snap_id("20260102-000000-000", "20260101-120000-000"), Ordering::Greater);
        assert_eq!(compare_snap_id("20260101-120000-000", "20260101-120000-000"), Ordering::Equal);
    }

    #[test]
    fn test_write_list_dedup_trim() {
        let tmp = tmp_root("wl");
        // 首次写
        let (id1, dedup1, skip1) = write_snapshot(&tmp, "lib1", "note/a.md", "hello");
        assert!(!skip1 && !dedup1 && !id1.is_empty());
        assert!(is_valid_snap_id(&id1));
        // 同内容 → 去重复用
        let (id2, dedup2, _) = write_snapshot(&tmp, "lib1", "note/a.md", "hello");
        assert!(dedup2);
        assert_eq!(id1, id2);
        // 不同内容 → 新 id
        let (id3, dedup3, _) = write_snapshot(&tmp, "lib1", "note/a.md", "world");
        assert!(!dedup3 && id3 != id1);
        let dir = snap_dir_of(&tmp, "lib1", "note/a.md").unwrap();
        let items = list_snap_items(&dir);
        assert_eq!(items.len(), 2); // hello 去重只留 1 + world 1
        // 倒序：最新在前
        assert_eq!(items[0].0, id3);

        // 裁剪：写 60 个不同内容 → 保留 50
        let tmp2 = tmp_root("trim");
        for i in 0..60 {
            let _ = write_snapshot(&tmp2, "lib2", "x.md", &format!("v{}", i));
        }
        let dir2 = snap_dir_of(&tmp2, "lib2", "x.md").unwrap();
        assert_eq!(list_snap_items(&dir2).len(), SNAP_KEEP_MAX);
        let _ = fs::remove_dir_all(&tmp);
        let _ = fs::remove_dir_all(&tmp2);
    }

    #[test]
    fn test_too_large_skipped() {
        let tmp = tmp_root("big");
        let big = "x".repeat((SNAP_MAX_BYTES + 1) as usize);
        let (_id, _dedup, skipped) = write_snapshot(&tmp, "lib1", "big.md", &big);
        assert!(skipped);
        let dir = snap_dir_of(&tmp, "lib1", "big.md").unwrap();
        assert!(!dir.exists() || list_snap_items(&dir).is_empty());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_bad_library_id_rejected() {
        let tmp = tmp_root("lib");
        // libraryId 含分隔符 / 为 '..' → None（越界拦截）
        assert!(snap_dir_of(&tmp, "a/b", "x.md").is_none());
        assert!(snap_dir_of(&tmp, "..", "x.md").is_none());
        assert!(snap_dir_of(&tmp, "", "x.md").is_none());
        assert!(snap_dir_of(&tmp, "ok", "x.md").is_some());
    }
}

#[cfg(test)]
mod workbench_tests {
    use super::*;
    use std::fs;

    fn wb_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("glean_wb_{}_{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&p);
        let _ = fs::create_dir_all(&p);
        p
    }

    #[test]
    fn test_wb_validate_rel() {
        assert_eq!(wb_validate_rel("").unwrap_err(), "empty");
        assert_eq!(wb_validate_rel("   ").unwrap_err(), "empty");
        assert_eq!(wb_validate_rel("/etc/passwd").unwrap_err(), "escape");
        assert_eq!(wb_validate_rel("\\windows").unwrap_err(), "escape");
        assert_eq!(wb_validate_rel("C:secret").unwrap_err(), "escape");
        assert_eq!(wb_validate_rel("a/../b.md").unwrap_err(), "escape");
        assert_eq!(wb_validate_rel("..\\x.md").unwrap_err(), "escape");
        assert_eq!(wb_validate_rel("a\0b.md").unwrap_err(), "escape");
        // 合法：名字含两个点但不是 `..` 段
        assert_eq!(wb_validate_rel("a..b.md").unwrap(), "a..b.md");
        assert_eq!(wb_validate_rel(" 日记/2026-10-29.md ").unwrap(), "日记/2026-10-29.md");
    }

    #[test]
    fn test_wb_is_inside() {
        let base = wb_abs("D:/docs/lib");
        assert!(wb_is_inside(&base, &wb_abs("D:/docs/lib")));
        assert!(wb_is_inside(&base, &wb_abs("D:/docs/lib/a/b.md")));
        assert!(!wb_is_inside(&base, &wb_abs("D:/docs/libx/a.md"))); // 前缀陷阱
        assert!(!wb_is_inside(&base, &wb_abs("D:/docs")));
        // Windows 大小写不敏感：盘符/目录大小写不一致不应误判越界
        if cfg!(windows) {
            assert!(wb_is_inside(&base, &wb_abs("d:/DOCS/Lib/a.md")));
        }
    }

    #[test]
    fn test_wb_todo_mark() {
        assert_eq!(wb_todo_mark("- [ ] 未完成"), Some(false));
        assert_eq!(wb_todo_mark("- [x] 完成"), Some(true));
        assert_eq!(wb_todo_mark("* [X] 完成"), Some(true));
        assert_eq!(wb_todo_mark("  + [ ] 缩进的"), Some(false));
        assert_eq!(wb_todo_mark("- [] 缺空格"), None);
        assert_eq!(wb_todo_mark("- 普通列表"), None);
        assert_eq!(wb_todo_mark("正文 - [ ] 不在行首不算"), None);
        assert_eq!(wb_todo_mark("- [-] 非法标记"), None);
    }

    #[test]
    fn test_wb_day_from_name() {
        assert_eq!(wb_day_from_name("2026-10-29.md"), NaiveDate::from_ymd_opt(2026, 10, 29));
        assert_eq!(wb_day_from_name("周记 2026-01-01 初稿.md"), NaiveDate::from_ymd_opt(2026, 1, 1));
        assert_eq!(wb_day_from_name("2026-13-01.md"), None); // 月越界
        assert_eq!(wb_day_from_name("无日期.md"), None);
        assert_eq!(wb_day_from_name("2026-1-1.md"), None); // 非两位
    }

    #[test]
    fn test_wb_scan_filters() {
        let root = wb_root("scan");
        let _ = fs::create_dir_all(root.join("子目录"));
        let _ = fs::create_dir_all(root.join("node_modules"));
        let _ = fs::create_dir_all(root.join(".hidden"));
        fs::write(root.join("a.md"), "x").unwrap();
        fs::write(root.join("b.txt"), "x").unwrap();
        fs::write(root.join("c.png"), "x").unwrap();
        fs::write(root.join("子目录/d.markdown"), "x").unwrap();
        fs::write(root.join("node_modules/e.md"), "x").unwrap();
        let sc = wb_scan_dir(&root);
        let rels: Vec<String> = sc.files.iter().map(|f| f.rel.clone()).collect();
        assert_eq!(rels, vec!["a.md", "b.txt", "子目录/d.markdown"]);
        assert!(sc.dirs.iter().any(|d| d.name == "子目录"));
        assert!(!sc.dirs.iter().any(|d| d.name == "node_modules"));
        assert!(!sc.dirs.iter().any(|d| d.name == ".hidden"));
        assert!(!sc.truncated);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_wb_compute_count_note_todo() {
        let root = wb_root("count");
        fs::write(root.join("a.md"), "- [ ] 甲\n- [x] 乙\n正文\n- [ ] 丙\n").unwrap();
        fs::write(root.join("b.md"), "* [X] 丁\n").unwrap();
        fs::write(root.join("c.txt"), "- [ ] 不算（非 md）\n").unwrap();
        let today = Local::now().date_naive();

        let note = wb_compute_count("note", Some(&root), today);
        assert_eq!(note["total"].as_i64().unwrap(), 3);

        let todo = wb_compute_count("todo", Some(&root), today);
        assert_eq!(todo["open"].as_i64().unwrap(), 2);
        assert_eq!(todo["done"].as_i64().unwrap(), 2);

        // 目录不存在 / 未绑定 → 空计数（不 panic）
        let none = wb_compute_count("todo", None, today);
        assert_eq!(none["open"].as_i64().unwrap(), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_wb_compute_count_diary_meeting() {
        let root = wb_root("dm");
        let today = Local::now().date_naive();
        let name = format!("{}.md", today.format("%Y-%m-%d"));
        fs::write(root.join(&name), "今天").unwrap();
        fs::write(root.join("旧文档.md"), "无日期").unwrap();

        let diary = wb_compute_count("diary", Some(&root), today);
        assert!(diary["today"].as_bool().unwrap());
        assert_eq!(diary["total"].as_i64().unwrap(), 2);

        // meeting：文件名日期 = 今天 → 命中；「旧文档.md」无日期 → 回落 mtime（= 今天）→ 也命中
        //   （口径对齐 dateOfFile：文件名日期优先，回落 mtime）
        let meeting = wb_compute_count("meeting", Some(&root), today);
        assert_eq!(meeting["week"].as_i64().unwrap(), 2);

        // 未来日期不进本周
        let far = today + Duration::days(30);
        let meeting2 = wb_compute_count("meeting", Some(&root), far);
        assert_eq!(meeting2["week"].as_i64().unwrap(), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_wb_allowed_roots_dedup() {
        let s = json!({
            "libraries": [
                { "id": "l1", "path": "D:/docs/lib" },
                { "id": "l2", "path": "D:/docs/lib/" }
            ],
            "workbenchPaths": { "diary": "E:/diary", "note": null }
        });
        let roots = wb_allowed_roots(&s);
        assert_eq!(roots.len(), 2); // 重复库路径按 case_fold 归一后去重；null 不计
        assert!(wb_inside_any_root(&s, &wb_abs("E:/diary/sub")));
        assert!(!wb_inside_any_root(&s, &wb_abs("E:/other")));
    }
}

#[cfg(test)]
mod prompts_tests {
    use super::*;

    #[test]
    fn test_pp_validate() {
        assert_eq!(pp_validate(&json!({ "name": "", "text": "x" })).unwrap_err(), "名称不能为空");
        assert_eq!(pp_validate(&json!({ "name": "  ", "text": "x" })).unwrap_err(), "名称不能为空");
        assert!(pp_validate(&json!({ "name": "a".repeat(31), "text": "x" })).is_err());
        assert_eq!(pp_validate(&json!({ "name": "n", "text": "   " })).unwrap_err(), "内容不能为空");
        assert!(pp_validate(&json!({ "name": "n", "text": "x".repeat(2001) })).is_err());
        let (n, t) = pp_validate(&json!({ "name": "  我的模板  ", "text": " 正文 " })).unwrap();
        assert_eq!(n, "我的模板"); // name 折叠首尾空白
        assert_eq!(t, " 正文 ");   // text 原样保留（仅校验时 trim）
    }

    #[test]
    fn test_pp_normalize() {
        assert!(pp_normalize(&json!("not-array")).is_empty());
        let raw = json!([
            { "id": "a", "name": 1, "text": null },
            { "name": "缺 id" },
            "不是对象",
            { "id": "", "name": "空 id" },
            { "id": "b", "name": "B", "text": "t", "createdAt": "c", "updatedAt": "u" }
        ]);
        let out = pp_normalize(&raw);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["id"].as_str().unwrap(), "a");
        assert_eq!(out[0]["name"].as_str().unwrap(), "1"); // 数字强转字符串
        assert_eq!(out[0]["text"].as_str().unwrap(), "");
        assert_eq!(out[1]["id"].as_str().unwrap(), "b");
        // 截断到上限
        let big: Vec<Value> = (0..60).map(|i| json!({ "id": format!("id{}", i) })).collect();
        assert_eq!(pp_normalize(&Value::Array(big)).len(), PP_PROMPT_MAX);
    }

    #[test]
    fn test_pp_upsert_new_and_update() {
        let now = "2026-10-29T09:00:00.000Z";
        let (list, p) = pp_upsert(&[], &json!({ "name": "甲", "text": "内容" }), now).unwrap();
        assert_eq!(list.len(), 1);
        let id = p["id"].as_str().unwrap().to_string();
        assert!(!id.is_empty());
        assert_eq!(p["createdAt"].as_str().unwrap(), now);

        let later = "2026-10-30T09:00:00.000Z";
        let (list2, p2) = pp_upsert(&list, &json!({ "id": id, "name": "甲改", "text": "新内容" }), later).unwrap();
        assert_eq!(list2.len(), 1);
        assert_eq!(p2["name"].as_str().unwrap(), "甲改");
        assert_eq!(p2["createdAt"].as_str().unwrap(), now); // createdAt 保留
        assert_eq!(p2["updatedAt"].as_str().unwrap(), later);

        // 更新不存在的 id → 报错
        assert!(pp_upsert(&list, &json!({ "id": "nope", "name": "x", "text": "y" }), now).is_err());
    }

    #[test]
    fn test_pp_upsert_limit() {
        let list: Vec<Value> = (0..PP_PROMPT_MAX)
            .map(|i| json!({ "id": format!("id{}", i), "name": "n", "text": "t" }))
            .collect();
        let err = pp_upsert(&list, &json!({ "name": "新", "text": "x" }), "now").unwrap_err();
        assert!(err.contains("最多保存"));
        // 按 id 更新不计入上限
        assert!(pp_upsert(&list, &json!({ "id": "id0", "name": "改名", "text": "t" }), "now").is_ok());
    }

    #[test]
    fn test_pp_delete() {
        let list = vec![json!({ "id": "a", "name": "甲", "text": "t" }), json!({ "id": "b", "name": "乙", "text": "t" })];
        let out = pp_delete(&list, "a").unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["id"].as_str().unwrap(), "b");
        assert!(pp_delete(&list, "zzz").is_err());
    }

    #[test]
    fn test_pp_new_id_unique() {
        let mut list: Vec<Value> = Vec::new();
        for _ in 0..20 {
            let id = pp_new_id(&list);
            assert!(!list.iter().any(|p| p["id"].as_str() == Some(id.as_str())), "id 撞了: {}", id);
            list.push(json!({ "id": id }));
        }
    }
}

#[cfg(test)]
mod storyboard_tests {
    use super::*;
    use std::fs;

    #[test]
    fn test_sb_sanitize() {
        assert_eq!(sb_sanitize("S01-山巅月下").unwrap(), ("S01-山巅月下".to_string(), false));
        // 非法字符逐个替换
        assert_eq!(sb_sanitize("a<b>c:d\"e|f?g*h").unwrap().0, "a_b_c_d_e_f_g_h");
        assert_eq!(sb_sanitize("S01/山巅").unwrap().0, "S01_山巅");
        // 尾点 / 尾空格削掉
        assert_eq!(sb_sanitize("S01...").unwrap().0, "S01");
        assert_eq!(sb_sanitize("  S01  ").unwrap().0, "S01");
        // 纯 . / .. → escape（必须早于去尾点，否则 '..' 会先被削成空串、原因变成 empty）
        assert_eq!(sb_sanitize(".").unwrap_err(), "escape");
        assert_eq!(sb_sanitize("..").unwrap_err(), "escape");
        // 空
        assert_eq!(sb_sanitize("").unwrap_err(), "empty");
        assert_eq!(sb_sanitize("   ").unwrap_err(), "empty");
        assert_eq!(sb_sanitize("...").unwrap_err(), "empty");
        // 超长截断
        let long = "啊".repeat(SB_NAME_MAX + 10);
        let (s, tr) = sb_sanitize(&long).unwrap();
        assert!(tr);
        assert_eq!(s.chars().count(), SB_NAME_MAX);
    }

    #[test]
    fn test_sb_material_rel() {
        assert_eq!(sb_material_rel("S01-山巅月下"), "素材/S01-山巅月下");
    }

    #[test]
    fn test_sb_list_files() {
        let root = std::env::temp_dir().join(format!("glean_sb_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::create_dir_all(root.join("子目录"));
        fs::write(root.join("b.png"), "xx").unwrap();
        fs::write(root.join("a.mp4"), "xxx").unwrap();
        fs::write(root.join(SB_GITIGNORE), SB_GITIGNORE_BODY).unwrap();

        let files = sb_list_files(&root);
        let names: Vec<&str> = files.iter().map(|f| f["name"].as_str().unwrap()).collect();
        // .gitignore 不列；子目录不列；按名排序
        assert_eq!(names, vec!["a.mp4", "b.png"]);
        assert_eq!(files[0]["size"].as_u64().unwrap(), 3);

        // 目录不存在 → 空数组（不是错误）
        assert!(sb_list_files(&root.join("不存在")).is_empty());
        let _ = fs::remove_dir_all(&root);
    }
}
